'use strict';
// Documents: templates completed from the saved data, a live A4 preview, print as PDF and the signed copy.
// Loaded before app.js and uses its helpers (esc, api, data…) only when called.
//
// A document is stored as text with a few marks, so it can be edited by hand:
//   # title · > line under the title · ## section · - list · [ ] box to tick · | name | value | · **bold** · @semnături Rol: Nume | Rol: Nume
// Three or more underscores are a blank, highlighted on screen and left as a line to fill in by hand on paper.

const DOC_BLANK = '________';
const docDate = (date, english) => !date ? DOC_BLANK : english ? new Intl.DateTimeFormat('en-GB',{day:'numeric', month:'long', year:'numeric', timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z')) : date.split('-').reverse().join('.');
const docAmount = (value, english) => new Intl.NumberFormat(english ? 'en-GB' : 'ro-RO',{minimumFractionDigits:2, maximumFractionDigits:2}).format(value);
const docDecimal = value => Number(String(value ?? '').trim().replace(/\s/g,'').replace(',','.'));

// The person behind the PFA: the registered name without its legal form.
const docHolder = () => data.holder?.name || String(data.profile.name || '').replace(/\b(persoan[aă] fizic[aă] autorizat[aă]|[iî]ntreprindere individual[aă]|P\.?F\.?A\.?|I\.?I\.?)(?=\s|$|,)/gi,'').replace(/[\s,·-]+$/,'').replace(/^[\s,·-]+/,'').replace(/\s+/g,' ').trim();
// The same person in other words: „Popescu Ion”, „Ion Popescu (eu)” and „Popescu Ion Vasile” all name the holder
// „Ion Popescu”: every word of the shorter name is in the longer one (two words at least, or the whole name).
const docIsHolder = name => {
    const words = text => lookupNormalize(text).split(/[^a-z]+/).filter(word => word.length > 1);
    const holder = words(docHolder()), other = words(name);
    if (!holder.length || !other.length) return false;
    const common = holder.filter(word => other.includes(word)).length;
    return common === holder.length || (common === other.length && common >= 2) || (common >= 2 && common === Math.min(holder.length, other.length));
};
const docCountry = new Intl.DisplayNames(['en'],{type:'region'});
const docAddress = (party, english = false) => {
    const county = counties[party?.county] || party?.county || '';
    return [party?.address, party?.city, county && county !== party?.city ? (county === 'București' ? county : 'jud. ' + county) : '', party?.country && party.country !== 'RO' ? (/^[A-Z]{2}$/.test(party.country) ? (english ? docCountry : regionNames).of(party.country) : party.country) : ''].filter(Boolean).join(', ');
};
// Your own data from Settings (Datele tale), for the documents where you appear as a person: they win over the
// values remembered from older documents.
const docHolderFacts = () => Object.fromEntries(Object.entries({owner_address:data.holder?.address ? docAddress(data.holder) : '', owner_cnp:data.holder?.cnp || '', owner_id:data.holder?.id_doc || ''}).filter(([,value]) => value));
const docRow = (kind, id) => data.rows.find(row => row.kind === kind && row.id === id);
const savedDocuments = () => data.rows.filter(row => row.kind === 'documents').sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
const docSigned = row => (row.attachments || []).filter(file => file.signed);

// Identity data typed once (CNP, ID card, representative) is offered again in the next document for the same person.
function docRemember(match, keys) {
    const found = {};
    for (const row of savedDocuments()) {
        if (!row.details || !match(row)) continue;
        for (const key of keys) if (!found[key] && row.details[key]) found[key] = row.details[key];
    }
    return found;
}

function docVehicleDefaults(form) {
    const vehicle = docRow('vehicles',form.vehicle);
    // No owner written on the vehicle: yours (your car, or the one you lend to the PFA under a loan for use).
    const owner = vehicle?.owner || (vehicle && vehicle.type !== 'Drept de folosință' ? docHolder() : '');
    return {...docRemember(row => vehicle && row.vehicle === vehicle.id,['year','civ']),
        ...docRemember(row => owner && row.details.owner === owner,['owner_address','owner_cnp','owner_id']),
        ...(owner && docIsHolder(owner) ? docHolderFacts() : {}),
        car:vehicle?.title || '', plate:vehicle?.registration || '', vin:vehicle?.vin || '', owner};
}

function docClientDefaults(form) {
    const client = docRow('clients',form.client);
    return {...docRemember(row => client && row.client === client.id,['client_rep','client_role']), client_name:client?.title || '', client_taxid:client?.taxid || '', client_address:docAddress(client,form.language === 'Engleză')};
}

function docEmployeeDefaults(form) {
    const employee = docRow('employees',form.employee);
    return {...docRemember(row => employee && row.employee === employee.id,['employee_cnp','employee_id']), employee_name:employee?.title || '', employee_address:employee?.address || '',
        role:employee?.role || '', location:employee?.location || docAddress(data.profile)};
}

// Lines for offers and confirmations: "Description | quantity | unit price".
function docLastInvoice(client) {
    return data.rows.filter(row => row.kind === 'invoices' && row.status === 'Emisă' && row.client === client && client && Number(row.total) > 0).sort((a,b) => b.date.localeCompare(a.date))[0];
}
function docItemsFrom(form) {
    const invoice = docLastInvoice(form.client), english = form.language === 'Engleză';
    return invoice ? {currency:invoice.currency, items:(invoice.lines || []).map(line => [(english && line.title_en) || line.title, Number(line.quantity), Number(line.price)].join(' | ')).join('\n')} : {currency:'RON'};
}
function docItemsTable(d) {
    const rows = d.raw('items').split('\n').map(line => line.split('|').map(cell => cell.trim())).filter(cells => cells[0]);
    if (!rows.length) rows.push(['','','']);
    let total = 0, complete = true;
    const lines = rows.map(([title,quantity,price],index) => {
        const count = quantity ? docDecimal(quantity) : 1, unit = price ? docDecimal(price) : NaN, sum = count * unit;
        if (Number.isFinite(sum)) total += sum; else complete = false;
        return '| ' + [index + 1, title || DOC_BLANK, Number.isFinite(count) ? String(count).replace('.',d.en ? '.' : ',') : DOC_BLANK, Number.isFinite(unit) ? docAmount(unit,d.en) : DOC_BLANK, Number.isFinite(sum) ? docAmount(sum,d.en) : DOC_BLANK].join(' | ') + ' |';
    });
    return ['| ' + (d.en ? ['#','Description','Qty','Unit price','Amount (' + d('currency') + ')'] : ['Nr.','Descriere','Cantitate','Preț unitar','Valoare (' + d('currency') + ')']).join(' | ') + ' |', ...lines,
        '**' + (d.en ? 'Total' : 'Total') + ': ' + (complete ? docAmount(total,d.en) : DOC_BLANK) + ' ' + d('currency') + '**'].join('\n');
}

// ---------- Building blocks ----------
const docFacts = rows => rows.filter(([,value,optional]) => !(optional && (!value || value === DOC_BLANK))).map(([label,value]) => '| ' + label + ' | ' + (value || DOC_BLANK) + ' |').join('\n');
const docOwn = (en = false, holder = true, vat = true) => docFacts([[en ? 'Name' : 'Denumire',data.profile.name], [en ? 'Registered office' : 'Sediu profesional',docAddress(data.profile)], [en ? 'Tax ID' : 'CUI',data.profile.taxid],
    [en ? 'Trade register no.' : 'Nr. Registrul Comerțului',data.profile.registration], [en ? 'VAT ID' : 'Cod TVA',vat ? data.profile.vat : '',true], [en ? 'Represented by' : 'Reprezentată prin',docHolder() ? docHolder() + (en ? ', holder' : ', titular') : '']].slice(0,holder ? 6 : 5));
const docClientFacts = d => docFacts([[d.en ? 'Name' : 'Denumire',d('client_name')], [d.en ? 'Address' : 'Sediu / domiciliu',d('client_address')], [d.en ? 'Tax / VAT ID' : 'CUI / CNP / cod TVA',d('client_taxid')],
    [d.en ? 'Represented by' : 'Reprezentat prin',[d.raw('client_rep'), d.raw('client_role')].filter(Boolean).join(', '),true]]);
const docCar = d => docFacts([['Marcă și model',d('car')], ['Număr de înmatriculare',d('plate')], ['Serie șasiu (VIN)',d('vin')], ['An fabricație',d('year'),true], ['Seria cărții de identitate a vehiculului',d('civ'),true]]);
const docOwner = d => docFacts([['Nume și prenume',d('owner')], ['Domiciliu',d('owner_address')], ['CNP',d('owner_cnp')], ['Act de identitate',d('owner_id')]]);
const docList = (text, fallback = DOC_BLANK) => (text.split('\n').map(line => line.replace(/^[-•]\s*/,'').trim()).filter(Boolean).join('\n') || fallback).split('\n').map(line => '- ' + line).join('\n');
const docNumber = d => '> ' + (d.en ? 'No. ' : 'Nr. ') + d('number') + (d.en ? ' of ' : ' din ') + docDate(d.form.date,d.en);
const docVatNote = en => data.profile.vat_payer === 'Da' ? (en ? 'Prices do not include VAT, which is added as required by law.' : 'Prețurile nu includ TVA, care se adaugă potrivit legii.') : (en ? 'No Romanian VAT is added. Where the reverse charge applies, the customer accounts for VAT in its own country.' : 'Prestatorul nu este plătitor de TVA; la preț nu se adaugă TVA.');

const DOC_OWNER_FIELDS = ['Proprietarul mașinii',[['owner','Nume și prenume'], ['owner_address','Domiciliu'], ['owner_cnp','CNP'], ['owner_id','Act de identitate','text','CI seria CJ nr. 123456, eliberată de SPCLEP Cluj-Napoca la 01.02.2022']]];
const DOC_CAR_FIELDS = ['Mașina',[['car','Marcă și model'], ['plate','Număr de înmatriculare'], ['vin','Serie șasiu (VIN)'], ['year','An fabricație · Opțional'], ['civ','Seria cărții de identitate · Opțional']]];
const DOC_CLIENT_FIELDS = ['Clientul',[['client_name','Denumire'], ['client_taxid','CUI / CNP / cod TVA'], ['client_address','Adresă'], ['client_rep','Reprezentant · Opțional'], ['client_role','Funcția reprezentantului · Opțional','text','administrator']]];
const DOC_ITEMS_FIELD = ['items','Poziții: descriere | cantitate | preț unitar','area','Site de prezentare | 1 | 3500\nMentenanță lunară | 3 | 300'];

// ---------- Templates ----------
// uses: related records · fields: [section, [[key, label, type, placeholder or options]]] · body: the generated text.
const documentTemplates = {
    'Comodat auto': {group:'Mașină', icon:'🚗', text:'Proprietarul împrumută gratuit mașina PFA-ului.', heading:'Contract de comodat auto', uses:['vehicle'], expires:'Valabil până la · Gol = durată nedeterminată',
        title:d => 'Contract de comodat ' + (d.raw('plate') || d.raw('car') || 'auto'),
        fields:[DOC_OWNER_FIELDS, DOC_CAR_FIELDS, ['Condiții',[['start','Se folosește de la','date'], ['km','Kilometraj la predare'], ['purpose','Scopul folosirii','area'], ['insurance','RCA, ITP și impozitul local le plătește','select',['Comodantul (proprietarul)','Comodatarul (PFA)']],
            ['repairs','Reviziile și reparațiile curente le plătește','select',['Comodatarul (PFA)','Comodantul (proprietarul)']], ['notice','Preaviz la încetare (zile)']]]],
        defaults:form => ({...docVehicleDefaults(form), start:form.date, purpose:'deplasări în interesul activității PFA: la clienți, furnizori, instituții și pentru transportul materialelor și echipamentelor',
            insurance:'Comodantul (proprietarul)', repairs:'Comodatarul (PFA)', notice:'15'}),
        hint:form => docIsHolder(form.details.owner || '') ? 'Proprietarul este chiar titularul PFA. Unii contabili cer comodat și în acest caz, alții consideră că nu poți încheia un contract cu tine însuți și preferă o declarație de folosire. Întreabă contabilul tău. <a data-nav href="' + esc(newRecord('documents',{type:'Declarație folosire auto', ...(form.vehicle ? {vehicle:form.vehicle} : {})})) + '">Deschide declarația →</a>'
            : 'Semnați împreună și un proces-verbal de predare-primire. Dacă vrei dată certă, contractul se poate semna electronic calificat sau da la avocat ori notar.',
        body:d => { const payer = key => /^Comodantul/.test(d.raw(key)) ? 'comodant' : 'comodatar'; return `# Contract de comodat auto
${docNumber(d)}
## 1. Părțile
**Comodant** (proprietarul mașinii)
${docOwner(d)}
**Comodatar** (cel care folosește mașina)
${docOwn()}
## 2. Obiectul contractului
2.1. Comodantul dă comodatarului, spre folosință gratuită, autovehiculul:
${docCar(d)}
2.2. Folosința este gratuită, potrivit art. 2146 din Codul civil. Contractul nu transferă dreptul de proprietate, care rămâne al comodantului.
2.3. Comodantul declară că are dreptul să dea mașina în folosință și că aceasta nu este supusă unor drepturi ale altor persoane care să împiedice folosirea ei.
## 3. Scopul folosirii
3.1. Comodatarul folosește mașina pentru ${d('purpose')}.
## 4. Durata
4.1. Contractul se încheie ${d.form.expires ? 'pe perioadă determinată, de la ' + docDate(d.raw('start')) + ' până la ' + docDate(d.form.expires) : 'pe durată nedeterminată, începând cu ' + docDate(d.raw('start'))}.
4.2. ${d.form.expires ? 'Durata se poate prelungi prin act adițional semnat de ambele părți.' : 'Comodatarul restituie mașina la cererea comodantului, cu preavizul de la pct. 8.1.'}
## 5. Obligațiile comodatarului
- să păzească și să conserve mașina cu prudența și diligența unui bun proprietar;
- să o folosească numai potrivit destinației ei și scopului din contract;
- să nu permită unei alte persoane să o folosească fără acordul prealabil scris al comodantului;
- să suporte cheltuielile făcute pentru folosirea ei (combustibil, parcare, spălare, rovinietă), fără a cere rambursarea lor;
- să anunțe de îndată comodantul despre orice defecțiune, avarie sau accident;
- să restituie mașina la încetarea contractului, în starea în care a primit-o, cu excepția uzurii normale.
## 6. Obligațiile comodantului
- să predea mașina în stare de funcționare, cu documentele și cheile necesare;
- să nu împiedice folosirea mașinii pe durata contractului;
- să comunice comodatarului defectele ascunse pe care le cunoaște;
- să ramburseze cheltuielile necesare asupra mașinii care nu puteau fi prevăzute, în condițiile art. 2151 alin. (2) din Codul civil.
## 7. Predarea și cheltuielile
7.1. Mașina se predă prin proces-verbal de predare-primire. Kilometrajul la predare este ${d('km')} km.
7.2. Asigurarea RCA, inspecția tehnică periodică și impozitul local sunt plătite de ${payer('insurance')}.
7.3. Reviziile și reparațiile curente sunt plătite de ${payer('repairs')}.
## 8. Încetarea contractului
8.1. Contractul încetează ${d.form.expires ? 'la expirarea duratei, ' : ''}prin acordul părților sau prin notificarea scrisă a uneia dintre ele, cu un preaviz de ${d('notice')} zile.
8.2. Comodantul poate cere restituirea anticipată dacă are o nevoie urgentă și neprevăzută de mașină, dacă comodatarul decedează sau dacă acesta își încalcă obligațiile (art. 2156 din Codul civil).
## 9. Dispoziții finale
9.1. Contractul se completează cu art. 2146–2157 din Codul civil și se modifică numai prin act adițional scris.
9.2. Neînțelegerile se rezolvă pe cale amiabilă, iar în lipsa unui acord, de instanța competentă.
9.3. Încheiat azi, ${docDate(d.form.date)}, în două exemplare originale, câte unul pentru fiecare parte.
@semnături Comodant: ${d('owner')} | Comodatar: ${data.profile.name || DOC_BLANK}`; }},

    'Predare-primire auto': {group:'Mașină', icon:'🔑', text:'Starea mașinii, kilometrajul și ce se predă odată cu ea.', heading:'Proces-verbal de predare-primire auto', uses:['vehicle'],
        title:d => 'Predare-primire ' + (d.raw('plate') || d.raw('car') || 'auto'),
        fields:[['Predarea',[['direction','Ce se întâmplă','select',['Predarea mașinii către PFA','Restituirea mașinii către proprietar']], ['contract','Contractul de comodat'], ['km','Kilometraj'], ['fuel','Nivel combustibil','text','jumătate de rezervor'], ['state','Starea mașinii','area','Zgârietură pe ușa dreapta spate, 10 cm']]], DOC_OWNER_FIELDS, DOC_CAR_FIELDS],
        defaults:form => { const contract = savedDocuments().find(row => row.type === 'Comodat auto' && row.vehicle && row.vehicle === form.vehicle);
            return {...docVehicleDefaults(form), ...(contract?.details ? Object.fromEntries(['owner','owner_address','owner_cnp','owner_id','car','plate','vin','year','civ','km'].filter(key => contract.details[key]).map(key => [key,contract.details[key]])) : {}),
                direction:'Predarea mașinii către PFA', contract:contract ? 'nr. ' + (contract.details?.number || DOC_BLANK) + ' din ' + docDate(contract.date) : ''}; },
        body:d => { const back = /^Restituirea/.test(d.raw('direction')); return `# Proces-verbal de predare-primire auto
${docNumber(d)}
Încheiat în baza contractului de comodat ${d('contract')}, între:
**Proprietar** (comodant), care ${back ? 'primește' : 'predă'} mașina
${docOwner(d)}
**Utilizator** (comodatar), care ${back ? 'predă' : 'primește'} mașina
${docFacts([['Denumire',data.profile.name], ['CUI',data.profile.taxid], ['Sediu profesional',docAddress(data.profile)]])}
## Mașina
${docCar(d)}
${docFacts([['Kilometraj',d('km') + ' km'], ['Nivel combustibil',d('fuel')]])}
## Starea mașinii
${d.raw('state') ? d('state') : DOC_BLANK + '\n' + DOC_BLANK}
## Se predau odată cu mașina (bifează)
[ ] Chei: ____ bucăți
[ ] Certificat de înmatriculare
[ ] Cartea de identitate a vehiculului (copie)
[ ] Poliță RCA valabilă până la ________
[ ] Dovada ITP, valabilă până la ________
[ ] Roată de rezervă sau kit de pană, cric și cheie de roți
[ ] Trusă medicală, stingător, triunghiuri și vestă reflectorizantă
[ ] Altele: ________________
Primitorul confirmă că a verificat mașina și că a primit-o în starea descrisă mai sus. Încheiat în două exemplare, câte unul pentru fiecare parte.
@semnături ${back ? 'Am primit (proprietar)' : 'Am predat (proprietar)'}: ${d('owner')} | ${back ? 'Am predat (utilizator)' : 'Am primit (utilizator)'}: ${data.profile.name || DOC_BLANK}`; }},

    'Declarație folosire auto': {group:'Mașină', icon:'✍️', text:'Pentru mașina ta personală, folosită și pentru PFA.', heading:'Declarație de folosire a autoturismului personal', uses:['vehicle'],
        title:d => 'Declarație folosire ' + (d.raw('plate') || d.raw('car') || 'auto'),
        fields:[['Titularul PFA',[['owner','Nume și prenume'], ['owner_address','Domiciliu'], ['owner_cnp','CNP'], ['owner_id','Act de identitate']]], DOC_CAR_FIELDS, ['Folosirea',[['start','Începând cu','date'], ['purpose','Pentru ce o folosești','area']]]],
        defaults:form => ({...docVehicleDefaults(form), ...docRemember(row => docIsHolder(row.details.owner || ''),['owner_address','owner_cnp','owner_id']), ...docHolderFacts(), owner:docHolder(), start:form.date,
            purpose:'deplasări la clienți, furnizori și instituții și pentru transportul materialelor și echipamentelor'}),
        hint:() => 'Declarația arată că mașina ta este folosită și pentru activitate. Nu schimbă regulile de deducere (de regulă 50% când mașina nu este folosită exclusiv pentru activitate). Întreabă contabilul dacă îți este suficientă.',
        body:d => `# Declarație de folosire a autoturismului personal
${docNumber(d)}
Subsemnatul/Subsemnata:
${docOwner(d)}
titular/titulară al/a:
${docOwn(false,false)}
declar pe propria răspundere că:
1. Sunt proprietarul autovehiculului:
${docCar(d)}
2. Începând cu ${docDate(d.raw('start'))}, îl folosesc și în interesul activității desfășurate ca PFA, pentru ${d('purpose')}.
3. Autovehiculul nu este folosit exclusiv pentru activitate. Cheltuielile legate de el se deduc numai în limitele prevăzute de Codul fiscal.
4. Păstrez documentele justificative pentru cheltuielile înregistrate în evidența contabilă.
Cunosc faptul că falsul în declarații se pedepsește conform art. 326 din Codul penal.
@semnături Declarant: ${d('owner')}`},

    'Contract de servicii': {group:'Clienți', icon:'🤝', text:'Servicii, preț, plată, drepturi de autor și încetare.', heading:'Contract de prestări servicii', uses:['client'], bilingual:true, expires:'Valabil până la · Gol = până la finalizarea serviciilor',
        title:d => (d.en ? 'Services agreement ' : 'Contract de servicii ') + d.raw('client_name'),
        fields:[DOC_CLIENT_FIELDS, ['Serviciile',[['services','Servicii și livrabile (câte una pe rând)','area','Proiectarea și realizarea site-ului\nInstruirea echipei'], ['start','Data începerii','date']]],
            ['Plata',[['price','Preț','text','3.500'], ['currency','Monedă'], ['price_unit','Se plătește','select',['în total','pe oră','pe lună']], ['due','Termen de plată (zile)'], ['acceptance','Termen pentru observații la livrare (zile)'], ['notice','Preaviz la încetare (zile)']]]],
        defaults:form => { const project = timeProjects().find(item => item.client && item.client === form.client && item.archived !== '1' && Number(item.rate));
            return {...docClientDefaults(form), start:form.date, currency:project?.currency || docLastInvoice(form.client)?.currency || 'RON', price:project ? project.rate : '', price_unit:project ? 'pe oră' : 'în total',
                due:Number(data.profile.due_days) ? String(data.profile.due_days) : '15', acceptance:'5', notice:'15'}; },
        body:d => { const unit = {'pe oră':['per hour worked','pe oră lucrată'], 'pe lună':['per month','pe lună']}[d.raw('price_unit')] || ['in total','în total']; return d.en ? `# Services agreement
${docNumber(d)}
## 1. Parties
**Service provider**
${docOwn(true)}
**Client**
${docClientFacts(d)}
## 2. Services
2.1. The service provider will deliver the following services:
${docList(d.raw('services'),[DOC_BLANK,DOC_BLANK,DOC_BLANK].join('\n'))}
2.2. Work outside this list is agreed in writing, with its own price and deadline, before it starts.
## 3. Term
3.1. The agreement starts on ${docDate(d.raw('start'),true)} and ${d.form.expires ? 'ends on ' + docDate(d.form.expires,true) : 'remains in force until the services are completed'}.
## 4. Price and payment
4.1. The price is ${d('price')} ${d('currency')} ${unit[0]}. ${docVatNote(true)}
4.2. Invoices are payable within ${d('due')} days of their issue date, by bank transfer to the account shown on the invoice.
## 5. Delivery and acceptance
5.1. The client may send written remarks within ${d('acceptance')} working days of each delivery. Without remarks in this period, the delivery is considered accepted.
5.2. The service provider corrects, at no extra cost, anything that does not match the agreed services.
## 6. Obligations
- The service provider performs the work professionally, keeps the client informed and respects the agreed deadlines.
- The client provides in good time the information, materials, access and decisions needed for the work, and pays on time.
- The service provider works independently, organises its own schedule and tools, and may work for other clients.
## 7. Intellectual property
7.1. On full payment, the client receives the exclusive economic rights over the results created under this agreement, for their entire legal duration, worldwide, for any form of use.
7.2. Tools, libraries and materials that existed before the agreement or belong to third parties remain under their own licences.
## 8. Confidentiality and personal data
8.1. Each party keeps confidential the non-public information received from the other, during the agreement and for two years after it ends.
8.2. If the service provider processes personal data on behalf of the client, the parties sign a separate data processing agreement.
## 9. Termination
9.1. Either party may end the agreement with ${d('notice')} days' written notice. The work done until then is paid.
9.2. Either party may end it at once if the other does not fix a serious breach within 10 days of written notice.
## 10. Final provisions
10.1. The agreement is governed by Romanian law. Disputes are first settled amicably, then by the competent Romanian courts.
10.2. Changes are valid only in writing. Signed on ${docDate(d.form.date,true)}, in two originals or electronically.
@semnături Service provider: ${data.profile.name || DOC_BLANK} | Client: ${d('client_name')}` : `# Contract de prestări servicii
${docNumber(d)}
## 1. Părțile
**Prestator**
${docOwn()}
**Beneficiar**
${docClientFacts(d)}
## 2. Obiectul contractului
2.1. Prestatorul realizează pentru beneficiar următoarele servicii:
${docList(d.raw('services'),[DOC_BLANK,DOC_BLANK,DOC_BLANK].join('\n'))}
2.2. Lucrările care nu sunt în această listă se stabilesc în scris, cu preț și termen propriu, înainte de începere.
## 3. Durata
3.1. Contractul începe la ${docDate(d.raw('start'))} și ${d.form.expires ? 'este valabil până la ' + docDate(d.form.expires) : 'este valabil până la finalizarea serviciilor'}.
## 4. Prețul și plata
4.1. Prețul este de ${d('price')} ${d('currency')} ${unit[1]}. ${docVatNote(false)}
4.2. Facturile se plătesc în ${d('due')} zile de la emitere, prin transfer bancar, în contul de pe factură.
## 5. Livrarea și recepția
5.1. Beneficiarul poate trimite observații scrise în ${d('acceptance')} zile lucrătoare de la fiecare livrare. În lipsa lor, livrarea se consideră acceptată.
5.2. Prestatorul corectează, fără cost suplimentar, ceea ce nu corespunde serviciilor convenite.
## 6. Obligațiile părților
- Prestatorul execută serviciile cu profesionalism, informează beneficiarul despre stadiul lor și respectă termenele convenite.
- Beneficiarul pune la dispoziție la timp informațiile, materialele, accesul și deciziile necesare și plătește la termen.
- Prestatorul lucrează independent, își organizează singur programul și mijloacele de lucru și poate lucra și pentru alți clienți.
## 7. Drepturi de autor
7.1. La plata integrală, beneficiarul dobândește exclusiv drepturile patrimoniale asupra rezultatelor create în baza contractului, pe toată durata lor legală, la nivel mondial, pentru orice mod de utilizare.
7.2. Instrumentele, bibliotecile și materialele preexistente sau aparținând unor terți rămân sub licențele lor.
## 8. Confidențialitate și date personale
8.1. Fiecare parte păstrează confidențiale informațiile nepublice primite de la cealaltă, pe durata contractului și încă doi ani după încetare.
8.2. Dacă prestatorul prelucrează date personale în numele beneficiarului, părțile încheie separat un acord de prelucrare a datelor.
## 9. Încetarea
9.1. Oricare parte poate înceta contractul cu un preaviz scris de ${d('notice')} zile. Serviciile prestate până atunci se plătesc.
9.2. Oricare parte poate înceta contractul imediat, dacă cealaltă nu remediază o încălcare gravă în 10 zile de la notificarea scrisă.
## 10. Dispoziții finale
10.1. Contractul este guvernat de legea română. Neînțelegerile se rezolvă pe cale amiabilă, iar în lipsa unui acord, de instanțele române competente.
10.2. Modificările sunt valabile numai în scris. Încheiat la ${docDate(d.form.date)}, în două exemplare originale sau în format electronic.
@semnături Prestator: ${data.profile.name || DOC_BLANK} | Beneficiar: ${d('client_name')}`; }},

    'Anexă livrabile': {group:'Clienți', icon:'📎', text:'Ce livrezi, până când și cum se acceptă.', heading:'Anexă · Livrabile și termene', uses:['client'], bilingual:true,
        title:d => (d.en ? 'Deliverables annex ' : 'Anexă livrabile ') + d.raw('client_name'),
        fields:[DOC_CLIENT_FIELDS, ['Livrabile',[['contract','La contractul'], ['deliverables','Livrabile: descriere | termen','area','Design pagini principale | 15.01.2027\nSite publicat | 28.02.2027'], ['criteria','Criterii de acceptare (câte unul pe rând)','area','Site-ul funcționează pe telefon și pe calculator']]]],
        defaults:form => ({...docClientDefaults(form), contract:docContractOf(form)}),
        body:d => `# ${d.en ? 'Annex · Deliverables and deadlines' : 'Anexă · Livrabile și termene'}
${docNumber(d)}
${d.en ? 'Annex to the services agreement' : 'Anexă la contractul de prestări servicii'} ${d('contract')}
**${d.en ? 'Client' : 'Beneficiar'}**
${docClientFacts(d)}
## ${d.en ? '1. Deliverables' : '1. Livrabile'}
| ${d.en ? 'No. | Deliverable | Deadline' : 'Nr. | Livrabil | Termen'} |
${(d.raw('deliverables').split('\n').filter(line => line.trim()).map(line => line.split('|').map(cell => cell.trim())).concat(d.raw('deliverables').trim() ? [] : [['',''],['','']])).map(([name,deadline],index) => '| ' + (index + 1) + ' | ' + (name || DOC_BLANK) + ' | ' + (deadline || DOC_BLANK) + ' |').join('\n')}
## ${d.en ? '2. Acceptance criteria' : '2. Criterii de acceptare'}
${docList(d.raw('criteria'))}
## ${d.en ? '3. Other provisions' : '3. Alte prevederi'}
${d.en ? 'The other provisions of the agreement remain unchanged. This annex is part of the agreement and takes effect on the date it is signed.' : 'Celelalte prevederi ale contractului rămân neschimbate. Anexa face parte din contract și produce efecte de la data semnării.'}
@semnături ${d.en ? 'Service provider' : 'Prestator'}: ${data.profile.name || DOC_BLANK} | ${d.en ? 'Client' : 'Beneficiar'}: ${d('client_name')}`},

    'Proces-verbal de recepție': {group:'Clienți', icon:'✅', text:'Clientul confirmă că a primit lucrarea.', heading:'Proces-verbal de recepție', uses:['client'], bilingual:true,
        title:d => (d.en ? 'Acceptance report ' : 'Proces-verbal recepție ') + d.raw('client_name'),
        fields:[DOC_CLIENT_FIELDS, ['Recepția',[['contract','La contractul · Opțional'], ['services','Lucrări recepționate (câte una pe rând)','area'], ['result','Rezultat','select',['Acceptat fără observații','Acceptat cu observații']], ['remarks','Observații · Opțional','area']]]],
        defaults:form => ({...docClientDefaults(form), contract:docContractOf(form), services:(docLastInvoice(form.client)?.lines || []).map(line => (form.language === 'Engleză' && line.title_en) || line.title).join('\n'), result:'Acceptat fără observații'}),
        body:d => { const noted = /cu observații/.test(d.raw('result')); return `# ${d.en ? 'Acceptance report' : 'Proces-verbal de recepție'}
${docNumber(d)}
**${d.en ? 'Service provider' : 'Prestator'}**
${docOwn(d.en)}
**${d.en ? 'Client' : 'Beneficiar'}**
${docClientFacts(d)}
## ${d.en ? '1. Work received' : '1. Lucrări recepționate'}
${d.raw('contract') ? (d.en ? 'Under the services agreement ' : 'În baza contractului de prestări servicii ') + d('contract') + (d.en ? ', the' : ', ') : (d.en ? 'The' : '')}${d.en ? ' client has received:' : (d.raw('contract') ? 'b' : 'B') + 'eneficiarul a primit:'}
${docList(d.raw('services'))}
## ${d.en ? '2. Result' : '2. Rezultatul recepției'}
${noted ? (d.en ? 'The work is **accepted with the remarks below**.' : 'Lucrările sunt **acceptate cu observațiile de mai jos**.') : (d.en ? 'The work matches what was agreed and is **accepted without remarks**.' : 'Lucrările corespund celor convenite și sunt **acceptate fără observații**.')}
${noted || d.raw('remarks') ? d('remarks') : ''}
${d.en ? 'This report confirms the delivery and can support the related invoice. Signed in two originals or electronically.' : 'Procesul-verbal confirmă livrarea și poate justifica factura aferentă. Încheiat în două exemplare originale sau în format electronic.'}
@semnături ${d.en ? 'Delivered by' : 'Am predat'}: ${data.profile.name || DOC_BLANK} | ${d.en ? 'Received by' : 'Am primit'}: ${d('client_name')}`; }},

    'Ofertă': {group:'Clienți', icon:'💡', text:'Servicii, prețuri și valabilitate, gata de trimis.', heading:'Ofertă', uses:['client'], bilingual:true, expires:'Valabilă până la',
        title:d => (d.en ? 'Offer ' : 'Ofertă ') + d.raw('client_name'),
        fields:[DOC_CLIENT_FIELDS, ['Oferta',[['intro','Introducere','area'], DOC_ITEMS_FIELD, ['currency','Monedă'], ['delivery','Termen de livrare','text','4 săptămâni de la confirmare'], ['payment','Condiții de plată']]]],
        defaults:form => ({...docClientDefaults(form), ...docItemsFrom(form), intro:form.language === 'Engleză' ? 'Thank you for your interest. Here is our proposal for the services below.' : 'Vă mulțumim pentru interes. Vă propunem serviciile de mai jos.',
            payment:form.language === 'Engleză' ? 'within ' + (Number(data.profile.due_days) || 15) + ' days of the invoice date' : 'în ' + (Number(data.profile.due_days) || 15) + ' zile de la emiterea facturii'}),
        body:d => `# ${d.en ? 'Offer' : 'Ofertă'}
${docNumber(d)}
**${d.en ? 'Prepared for' : 'Către'}**
${docClientFacts(d)}
${d('intro')}
## ${d.en ? 'Services and prices' : 'Servicii și prețuri'}
${docItemsTable(d)}
${docVatNote(d.en)}
## ${d.en ? 'Conditions' : 'Condiții'}
${docFacts([[d.en ? 'Delivery' : 'Termen de livrare',d('delivery')], [d.en ? 'Payment' : 'Plata',d('payment')], [d.en ? 'Offer valid until' : 'Oferta este valabilă până la',docDate(d.form.expires,d.en)]])}
${d.en ? 'To accept the offer, sign below or reply in writing.' : 'Pentru acceptare, semnați mai jos sau răspundeți în scris.'}
@semnături ${d.en ? 'Offered by' : 'Ofertant'}: ${data.profile.name || DOC_BLANK} | ${d.en ? 'Accepted by' : 'Acceptat de'}: ${d('client_name')}`},

    'Confirmare comandă': {group:'Clienți', icon:'📦', text:'Confirmi ce s-a comandat, prețul și termenul.', heading:'Confirmare de comandă', uses:['client'], bilingual:true,
        title:d => (d.en ? 'Order confirmation ' : 'Confirmare comandă ') + d.raw('client_name'),
        fields:[DOC_CLIENT_FIELDS, ['Comanda',[['order','Comanda clientului (număr, dată sau e-mail)'], DOC_ITEMS_FIELD, ['currency','Monedă'], ['delivery','Termen de livrare'], ['payment','Condiții de plată']]]],
        defaults:form => ({...docClientDefaults(form), ...docItemsFrom(form), payment:form.language === 'Engleză' ? 'within ' + (Number(data.profile.due_days) || 15) + ' days of the invoice date' : 'în ' + (Number(data.profile.due_days) || 15) + ' zile de la emiterea facturii'}),
        body:d => `# ${d.en ? 'Order confirmation' : 'Confirmare de comandă'}
${docNumber(d)}
**${d.en ? 'Client' : 'Client'}**
${docClientFacts(d)}
${d.en ? 'Thank you for your order. We confirm the order' : 'Vă mulțumim pentru comandă. Confirmăm comanda'} ${d('order')}, ${d.en ? 'as follows:' : 'după cum urmează:'}
${docItemsTable(d)}
${docVatNote(d.en)}
## ${d.en ? 'Conditions' : 'Condiții'}
${docFacts([[d.en ? 'Delivery' : 'Termen de livrare',d('delivery')], [d.en ? 'Payment' : 'Plata',d('payment')]])}
@semnături ${d.en ? 'Supplier' : 'Furnizor'}: ${data.profile.name || DOC_BLANK} | Client: ${d('client_name')}`},

    'Contract individual de muncă': {group:'Angajați', icon:'👋', text:'După modelul-cadru oficial (Ordinul 2171/2022).', heading:'Contract individual de muncă', uses:['employee'], expires:'Valabil până la · Gol = durată nedeterminată',
        title:d => 'CIM ' + d.raw('employee_name'),
        fields:[['Salariatul',[['employee_name','Nume și prenume'], ['employee_address','Domiciliu'], ['employee_cnp','CNP'], ['employee_id','Act de identitate','text','CI seria CJ nr. 123456, eliberată de SPCLEP Cluj-Napoca la 01.02.2022']]],
            ['Munca',[['role','Funcție și cod COR'], ['location','Locul de muncă'], ['start','Prima zi de lucru','date'], ['probation','Perioadă de probă (zile calendaristice)'], ['norm','Normă','select',['Întreagă','Parțială']], ['hours_day','Ore pe zi'], ['hours_week','Ore pe săptămână'], ['schedule','Program','text','luni–vineri, 09:00–17:00']]],
            ['Salariu și concediu',[['salary','Salariu brut lunar (lei)'], ['payday','Ziua plății salariului'], ['paymethod','Metoda de plată'], ['overtime','Spor ore suplimentare necompensate (%)'], ['leave','Concediu anual (zile lucrătoare)'], ['notice_dismissal','Preaviz la concediere (zile lucrătoare)'], ['notice_resign','Preaviz la demisie (zile lucrătoare)']]],
            ['Altele',[['fixed_reason','Temeiul duratei determinate (art. 83) · Doar la durată determinată'], ['evaluation','Criterii de evaluare'], ['training','Formare profesională'], ['collective','Contract colectiv aplicabil']]]],
        defaults:form => { const employee = docRow('employees',form.employee), part = employee?.schedule === 'Parțială';
            return {...docEmployeeDefaults(form), start:employee?.date || '', salary:employee?.amount || '', norm:part ? 'Parțială' : 'Întreagă', hours_day:part ? '4' : '8', hours_week:part ? '20' : '40', schedule:part ? 'luni–vineri, 09:00–13:00' : 'luni–vineri, 09:00–17:00',
                probation:'90', payday:'', paymethod:'virament bancar', overtime:'75', leave:'20', notice_dismissal:'20', notice_resign:'20', evaluation:'calitatea lucrărilor, respectarea termenelor și a atribuțiilor din fișa postului', training:'instruire la locul de muncă', collective:'nu este cazul'}; },
        hint:() => 'Urmează structura modelului-cadru din Ordinul 2171/2022. Verifică valorile propuse (probă, preavize, sporuri) și compară cu <a target="_blank" rel="noopener" href="https://inspectiamuncii.ro">modelul de la Inspecția Muncii</a>. Semnați înainte de prima zi de lucru, iar contractul se transmite în REGES-ONLINE înainte de începerea activității.',
        body:d => `# Contract individual de muncă
> Încheiat la ${docDate(d.form.date)} și înregistrat în registrul general de evidență a salariaților cu nr. ________ din ________
## A. Părțile contractului
**Angajator**
${docOwn(false,true,false)}
**Salariat**
${docFacts([['Nume și prenume',d('employee_name')], ['Domiciliu',d('employee_address')], ['CNP',d('employee_cnp')], ['Act de identitate',d('employee_id')]])}
## B. Obiectul contractului
Prestarea muncii de către salariat, în funcția de la lit. F, în schimbul salariului.
## C. Durata contractului
${d.form.expires ? 'Determinată, începând cu ' + docDate(d.raw('start')) + ' și până la ' + docDate(d.form.expires) + ', în conformitate cu ' + d('fixed_reason') + ' din Legea nr. 53/2003 – Codul muncii.' : 'Nedeterminată, salariatul urmând să înceapă activitatea la ' + docDate(d.raw('start')) + '.'}
## D. Perioada de probă
${d('probation')} zile calendaristice.
## E. Locul de muncă
Activitatea se desfășoară la: ${d('location')}.
## F. Felul muncii
Funcția/ocupația: ${d('role')}, conform Clasificării ocupațiilor din România.
## G. Durata timpului de muncă și repartizarea acestuia
${/^Par/.test(d.raw('norm')) ? 'O fracțiune de normă' : 'O normă întreagă'} de ${d('hours_day')} ore/zi, ${d('hours_week')} ore/săptămână. Repartizarea programului: ${d('schedule')}.
Programul de muncă se poate modifica în condițiile regulamentului intern sau ale contractului colectiv de muncă aplicabil.${/^Par/.test(d.raw('norm')) ? '\nNu se vor efectua ore suplimentare, cu excepția cazurilor de forță majoră sau pentru alte lucrări urgente destinate prevenirii producerii unor accidente sau înlăturării consecințelor acestora.' : ''}
## H. Concediul
Durata concediului anual de odihnă este de ${d('leave')} zile lucrătoare, în raport cu perioada lucrată.
## I. Salariul
1. Salariul de bază lunar brut: ${d('salary')} lei.
2. Alte elemente constitutive (sporuri, indemnizații, prestații suplimentare, alte adaosuri): nu se acordă la data semnării.
3. ${/^Par/.test(d.raw('norm')) ? 'Salariatul are contract cu timp parțial și nu prestează ore suplimentare, în afara excepțiilor de la lit. G.' : 'Orele suplimentare se compensează cu ore libere plătite în următoarele 90 de zile calendaristice. Dacă acest lucru nu este posibil, se plătesc cu un spor de ' + d('overtime') + '% din salariul de bază.'}
4. Munca prestată în zilele de sărbători legale și în zilele libere plătite se compensează cu timp liber plătit sau cu un spor la salariu, conform Codului muncii.
5. Data la care se plătește salariul: ${d('payday')}.
6. Metoda de plată: ${d('paymethod')}.
## J. Alte clauze
a) Perioada de preaviz în cazul concedierii este de ${d('notice_dismissal')} zile lucrătoare, conform Codului muncii.
b) Perioada de preaviz în cazul demisiei este de ${d('notice_resign')} zile lucrătoare, conform Codului muncii.
c) Dacă salariatul urmează să își desfășoare activitatea în străinătate, informațiile prevăzute la art. 18 alin. (1) din Codul muncii se regăsesc și în contract.
## K. Atribuțiile postului
Atribuțiile postului sunt prevăzute în fișa postului, anexă la contractul individual de muncă.
## L. Riscurile specifice postului
Riscurile de accidentare și îmbolnăvire profesională sunt prevăzute în evaluările de risc ale locului de muncă și în fișa de identificare a factorilor de risc profesional.
## M. Criteriile de evaluare a activității profesionale
Salariatul este evaluat după: ${d('evaluation')}.
## N. Utilizarea semnăturii electronice
La încheierea, modificarea și încetarea contractului, părțile pot folosi semnătura electronică avansată sau calificată, în condițiile Codului muncii. Ambele părți folosesc același tip de semnătură.
## O. Formarea profesională
Se realizează prin: ${d('training')}, în conformitate cu prevederile actelor normative aplicabile.
## P. Condițiile de muncă
Activitatea se desfășoară în condiții normale de muncă, în conformitate cu prevederile legale.
## Q. Securitatea și sănătatea în muncă
Angajatorul asigură, în funcție de evaluarea riscurilor: echipament individual de protecție și de lucru, materiale igienico-sanitare, instruirea SSM și supravegherea medicală. Salariatul respectă instrucțiunile primite și semnalează orice pericol.
## R. Drepturile și obligațiile generale ale părților
**1. Salariatul are, în principal, următoarele drepturi:**
- dreptul la salarizare pentru munca depusă;
- dreptul la repaus zilnic și săptămânal;
- dreptul la concediu de odihnă anual;
- dreptul la egalitate de șanse și de tratament;
- dreptul la securitate și sănătate în muncă;
- dreptul la formare profesională;
- alte drepturi prevăzute de lege sau de contractele colective aplicabile.
**2. Salariatului îi revin, în principal, următoarele obligații:**
- de a realiza norma de muncă sau de a îndeplini atribuțiile din fișa postului;
- de a respecta disciplina muncii;
- de fidelitate față de angajator în executarea atribuțiilor de serviciu;
- de a respecta măsurile de securitate și sănătate a muncii;
- de a respecta confidențialitatea informațiilor și documentelor utilizate în serviciu;
- de a adera la un fond de pensii administrat privat, în conformitate cu art. 30 din Legea nr. 411/2004.
**3. Angajatorul are, în principal, următoarele drepturi:**
- să stabilească atribuțiile de serviciu și norma de muncă pentru fiecare salariat;
- să dea dispoziții cu caracter obligatoriu pentru salariat, sub rezerva legalității lor;
- să exercite controlul asupra modului de îndeplinire a sarcinilor de serviciu;
- să constate abaterile disciplinare și să aplice sancțiunile corespunzătoare, potrivit legii;
- să stabilească obiectivele de performanță individuală și criteriile de evaluare a realizării lor;
- să suporte asigurarea medicală privată sau contribuții suplimentare la pensia facultativă ori ocupațională, după caz;
- să acorde orice alte drepturi stabilite ca urmare a activității profesionale a salariatului.
**4. Angajatorului îi revin, în principal, următoarele obligații:**
- să înmâneze salariatului un exemplar din contract, anterior începerii activității;
- să înființeze registrul general de evidență a salariaților și să opereze înregistrările prevăzute de lege;
- să acorde salariatului toate drepturile ce decurg din contract, din contractul colectiv aplicabil și din lege;
- să asigure permanent condițiile tehnice, organizatorice și de muncă corespunzătoare;
- să informeze salariatul asupra condițiilor de muncă și a elementelor care privesc relațiile de muncă;
- să informeze salariatul cu privire la obligația de a adera la un fond de pensii administrat privat;
- să elibereze, la cerere, un document care să ateste calitatea de salariat, activitatea, durata, salariul și vechimea;
- să asigure confidențialitatea datelor cu caracter personal ale salariatului.
## S. Dispoziții finale
1. Contractul colectiv de muncă aplicabil (nivelul la care a fost încheiat): ${d('collective')}.
2. Contractul se completează cu dispozițiile Legii nr. 53/2003 – Codul muncii și ale contractului colectiv aplicabil. Orice modificare a clauzelor impune un act adițional, anterior producerii modificării, cu excepțiile prevăzute de lege.
## T. Conflicte de muncă
Conflictele în legătură cu încheierea, executarea, modificarea, suspendarea sau încetarea contractului pot fi soluționate pe cale amiabilă, prin procedura concilierii, sau de instanța judecătorească competentă material și teritorial, potrivit legii.
Încheiat în două exemplare, câte unul pentru fiecare parte. Salariatul confirmă prin semnătură că a primit un exemplar la data de ________.
@semnături Angajator: ${data.profile.name || DOC_BLANK} | Salariat (am primit un exemplar): ${d('employee_name')}`},

    'Fișa postului': {group:'Angajați', icon:'📋', text:'Atribuții, responsabilități și relații de lucru.', heading:'Fișa postului', uses:['employee'],
        title:d => 'Fișa postului ' + d.raw('employee_name'),
        fields:[['Postul',[['employee_name','Salariat'], ['role','Funcție și cod COR'], ['location','Locul de muncă'], ['contract','La contractul individual de muncă'], ['goal','Scopul postului','area','Organizează programul și comunicarea cu clienții'], ['studies','Studii și experiență'], ['skills','Abilități necesare']]],
            ['Atribuții',[['tasks','Atribuții (câte una pe rând)','area','Răspunde la mesajele clienților\nȚine evidența comenzilor'], ['duties','Responsabilități (câte una pe rând)','area']]]],
        defaults:form => { const contract = savedDocuments().find(row => row.type === 'Contract individual de muncă' && row.employee && row.employee === form.employee);
            return {...docEmployeeDefaults(form), contract:contract ? 'din ' + docDate(contract.date) : '', duties:'respectă termenele și calitatea lucrărilor\npăstrează confidențialitatea informațiilor\nfolosește corect echipamentele primite\nrespectă regulile de securitate și sănătate în muncă'}; },
        body:d => `# Fișa postului
> Anexă la contractul individual de muncă ${d('contract')}
## 1. Identificarea postului
${docFacts([['Salariat',d('employee_name')], ['Funcția / cod COR',d('role')], ['Locul de muncă',d('location')], ['Angajator',data.profile.name], ['Subordonare',(docHolder() || DOC_BLANK) + ', titular PFA']])}
## 2. Scopul postului
${d('goal')}
## 3. Cerințe
${docFacts([['Studii și experiență',d('studies')], ['Abilități',d('skills')]])}
## 4. Atribuții
${docList(d.raw('tasks'),[DOC_BLANK,DOC_BLANK,DOC_BLANK].join('\n'))}
## 5. Responsabilități
${docList(d.raw('duties'))}
## 6. Dispoziții finale
Fișa postului se actualizează, cu informarea salariatului, atunci când se schimbă atribuțiile. Încheiată la ${docDate(d.form.date)}, în două exemplare, câte unul pentru fiecare parte.
@semnături Angajator: ${data.profile.name || DOC_BLANK} | Am luat la cunoștință: ${d('employee_name')}`},
};

function docContractOf(form) {
    const contract = savedDocuments().find(row => row.type === 'Contract de servicii' && row.client && row.client === form.client), english = form.language === 'Engleză';
    return contract ? (english ? 'no. ' : 'nr. ') + (contract.details?.number || DOC_BLANK) + (english ? ' of ' : ' din ') + docDate(contract.date,english) : '';
}

function documentText(template, form) {
    // Values cannot break the marks: no table separators, and lines stay lines only where a list is expected.
    const raw = key => String(form.details[key] ?? '').trim();
    const d = key => raw(key).replace(/\s*\|\s*/g,' / ').replace(/\s*\n\s*/g,' ').replace(/^[#>@|]+/,'').trim() || DOC_BLANK;
    d.raw = raw;
    d.form = form;
    d.en = Boolean(template.bilingual) && form.language === 'Engleză';
    return template.body(d).replace(/\n{2,}/g,'\n').trim();
}

function documentTitle(template, form) {
    const d = key => form.details[key] || '';
    d.raw = key => String(form.details[key] ?? '').trim();
    d.en = Boolean(template.bilingual) && form.language === 'Engleză';
    return template.title(d).trim();
}

// ---------- The printed page ----------
function documentPaper(row) {
    const english = row.language === 'Engleză';
    const inline = text => esc(text).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/_{3,}/g,blank => '<span class="doc-blank' + (/^_+$/.test(text) ? ' line' : blank.length > 8 ? ' long' : blank.length < 8 ? ' short' : '') + '"></span>');
    const body = String(row.body || '');
    const lines = (/^# /m.test(body) ? body : '# ' + (row.title || 'Document') + '\n' + body).split('\n');
    let html = '', last = 0, section = 0, blocks = 0;
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index].trim();
        if (!line) continue;
        if (!/^@semn/i.test(line)) { last = html.length; blocks++; }
        if (line.startsWith('## ')) { section = html.length; blocks = 0; }
        if (line.startsWith('## ')) html += '<h2>' + inline(line.slice(3)) + '</h2>';
        else if (line.startsWith('# ')) html += '<h1>' + inline(line.slice(2)) + '</h1>';
        else if (line.startsWith('> ')) html += '<p class="doc-sub">' + inline(line.slice(2)) + '</p>';
        else if (line.startsWith('|')) {
            const rows = [];
            for (; index < lines.length && lines[index].trim().startsWith('|'); index++) rows.push(lines[index].trim().replace(/^\||\|$/g,'').split('|').map(cell => cell.trim()));
            index--;
            html += rows[0].length < 3 ? '<table class="doc-facts"><tbody>' + rows.map(([label,value]) => '<tr><th scope="row">' + inline(label) + '</th><td>' + inline(value || '') + '</td></tr>').join('') + '</tbody></table>'
                : '<table class="doc-table"><thead><tr>' + rows[0].map(cell => '<th scope="col">' + inline(cell) + '</th>').join('') + '</tr></thead><tbody>' + rows.slice(1).map(cells => '<tr>' + cells.map(cell => '<td>' + inline(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
        } else if (/^(- |\[ ?\] )/.test(line)) {
            const boxes = line.startsWith('[');
            const items = [];
            for (; index < lines.length && (boxes ? /^\[ ?\] / : /^- /).test(lines[index].trim()); index++) items.push(lines[index].trim().replace(/^(- |\[ ?\] )/,''));
            index--;
            html += '<ul class="' + (boxes ? 'doc-boxes' : 'doc-list') + '">' + items.map(item => '<li>' + inline(item) + '</li>').join('') + '</ul>';
        } else if (/^@semn[aă]turi /i.test(line)) {
            const signatures = '<div class="doc-signatures">' + line.replace(/^\S+\s+/,'').split('|').map(part => {
                const [, role, name = ''] = part.trim().match(/^([^:]*):?\s*(.*)$/);
                return '<div><p>' + inline(role) + '</p><strong>' + inline(name) + '</strong><span class="doc-sign"></span><small>' + (english ? 'Signature' : 'Semnătura') + '</small></div>';
            }).join('') + '</div>';
            // The closing section (or sentence, after a long section) stays on the page with the signatures, so nobody signs a blank sheet.
            if (section && blocks <= 4) last = section;
            html = html.slice(0,last) + '<div class="doc-closing">' + html.slice(last) + signatures + '</div>';
        } else html += '<p' + (/^\*\*[^*]+\*\*( \(.*)?$/.test(line) ? ' class="doc-lead"' : '') + '>' + inline(line) + '</p>';
    }
    const profile = data.profile;
    return '<article class="doc-paper" translate="no" lang="' + (english ? 'en' : 'ro') + '"><header class="doc-head">' + logoMark(profile.name) + '<div><strong>' + esc(profile.name) + '</strong><span>'
        + esc([profile.taxid ? (english ? 'Tax ID ' : 'CUI ') + profile.taxid : '', profile.registration, docAddress(profile)].filter(Boolean).join(' · ')) + '</span></div></header>' + html + '</article>';
}

// ---------- Pages ----------
function documentState(row) {
    return docSigned(row).length ? '<span class="badge success">Semnat</span>' : ['Ofertă','Confirmare comandă'].includes(row.type) ? '<span class="badge optional">Nesemnat</span>' : '<span class="badge pending">De semnat</span>';
}

function documentGallery(params = {}) {
    const sections = {};
    for (const [type,template] of Object.entries(documentTemplates)) (sections[template.group] ||= []).push([type,template]);
    return Object.entries(sections).map(([group,items]) => '<h3 class="doc-group">' + group + '</h3><div class="doc-gallery">' + items.map(([type,template]) =>
        '<a data-nav href="' + esc(newRecord('documents',{...params, type})) + '"><span aria-hidden="true">' + template.icon + '</span><strong>' + esc(type) + '</strong><small>' + esc(template.text) + '</small></a>').join('') + '</div>').join('')
        + '<p class="doc-free"><a data-nav href="' + esc(newRecord('documents',{...params, free:'1'})) + '">Sau pornește de la un document gol →</a></p>';
}

function documentTable(rows) {
    const party = row => docRow('clients',row.client)?.title || docRow('vehicles',row.vehicle)?.title || docRow('employees',row.employee)?.title || '—';
    return '<div class="table-wrap"><table class="records-table"><thead><tr><th>Document</th><th>Pentru</th><th>Data</th><th>Stare</th></tr></thead><tbody>' + rows.map(row => '<tr><td data-label="Document"><a data-nav href="' + href('documents',row.id) + '">' + esc(row.title) + '</a>'
        + (row.type && !lookupNormalize(row.title).includes(lookupNormalize(row.type)) ? '<span class="muted small">' + esc(row.type) + '</span>' : '') + '</td><td data-label="Pentru">' + esc(party(row)) + '</td><td data-label="Data">' + esc(row.date || '—')
        + (row.expires ? '<span class="small ' + (row.expires < data.today ? 'overdue-text' : 'muted') + '">' + (row.expires < data.today ? 'expirat la ' : 'până la ') + esc(row.expires) + '</span>' : '') + '</td><td data-label="Stare">' + documentState(row) + '</td></tr>').join('') + '</tbody></table></div>';
}

function documentsPage() {
    const rows = savedDocuments();
    return '<header class="page-head"><div><h1>Documente</h1><p class="muted">Alegi modelul, verifici datele completate automat, descarci PDF-ul, îl semnezi și încarci aici exemplarul semnat.</p></div></header>'
        + (rows.length ? '<section class="card"><header class="card-head"><h2>Documentele tale</h2></header><div class="list-tools"><input class="search" id="document-filter" type="search" placeholder="Caută document" aria-label="Caută document"></div><div id="document-list">' + documentTable(rows) + '</div></section>' : '')
        + '<section class="card"><h2>Creează un document</h2>' + documentGallery() + '</section>';
}

// Documents of a vehicle, client or employee, with the templates that fit it.
function relatedDocuments(row) {
    const key = {vehicles:'vehicle', clients:'client', employees:'employee'}[row.kind];
    const rows = savedDocuments().filter(item => item[key] === row.id);
    return '<section class="card"><h2>Contracte și documente</h2>' + (rows.length ? documentTable(rows) : '<p class="muted">Datele de aici se completează automat în document.</p>') + '<div class="actions">'
        + Object.entries(documentTemplates).filter(([,template]) => template.uses.includes(key)).map(([type,template]) => '<a class="secondary" data-nav href="' + esc(newRecord('documents',{type, [key]:row.id})) + '">' + template.icon + ' ' + esc(type) + '</a>').join('') + '</div></section>';
}

function signedCard(row) {
    const files = docSigned(row);
    const upload = '<form id="signed-form"><label class="field"><span>' + (files.length ? 'Adaugă alt fișier semnat' : 'Documentul semnat: PDF sau poze, maximum 10 MB fiecare') + '</span><input name="files" type="file" accept=".pdf,.jpg,.jpeg,.png" multiple required></label><button class="' + (files.length ? '' : 'primary') + '">⬆ Încarcă semnat</button><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form>';
    return '<section class="card signed-card' + (files.length ? ' is-signed' : '') + '" id="signed"><header class="card-head"><h2>Exemplarul semnat</h2>' + documentState(row) + '</header>'
        + (files.length ? '<ul class="plain-list">' + files.map(file => '<li><a href="' + esc(endpoint('file',{record:row.id, id:file.id})) + '">⬇ ' + esc(file.name) + '</a>' + (file.added ? ' <span class="muted">încărcat la ' + esc(file.added) + '</span>' : '') + ' '
            + button('Șterge','detach','class="text-button danger-text" data-file="' + esc(file.id) + '" data-name="' + esc(file.name) + '" aria-label="Șterge ' + esc(file.name) + '"') + '</li>').join('') + '</ul><details><summary>Adaugă alt fișier semnat</summary>' + upload + '</details>'
            : '<ol class="doc-steps"><li>Apasă „Descarcă PDF” și alege „Salvează ca PDF”.</li><li>Semnați documentul, pe hârtie sau electronic.</li><li>Încarcă aici scanarea, pozele sau PDF-ul semnat.</li></ol>' + upload) + '</section>';
}

function documentControl([key, label, type = 'text', extra = ''], value) {
    const name = 'd_' + key;
    if (type === 'area') return '<label class="field wide"><span>' + esc(label) + '</span><textarea name="' + name + '" rows="3" maxlength="3000" placeholder="' + esc(extra) + '">' + esc(value) + '</textarea></label>';
    if (type === 'select') return '<label class="field"><span>' + esc(label) + '</span><select name="' + name + '">' + extra.map(option => '<option' + (option === value ? ' selected' : '') + '>' + esc(option) + '</option>').join('') + '</select></label>';
    return '<label class="field"><span>' + esc(label) + '</span><input name="' + name + '" type="' + type + '" maxlength="500" value="' + esc(value) + '"' + (extra ? ' placeholder="Ex.: ' + esc(extra) + '"' : '') + '></label>';
}

// Values proposed for a new document; what is already saved or typed always wins.
function documentDefaults(type, form) {
    const year = String(form.date || data.today).slice(0,4);
    return {number:String(savedDocuments().filter(row => row.type === type && String(row.date || '').startsWith(year)).length + 1), ...documentTemplates[type].defaults(form)};
}

function documentForm(row) {
    const params = new URLSearchParams(location.search);
    const template = documentTemplates[row.type];
    if (!row.id && !template && !params.get('free')) {
        return '<a data-nav class="back" href="' + href('documents') + '">← Documente</a><header class="page-head"><h1>Ce document creezi?</h1></header><section class="card">' + documentGallery(Object.fromEntries(['client','vehicle','employee'].filter(key => row[key]).map(key => [key,row[key]]))) + '</section>';
    }
    const head = title => '<a data-nav class="back" href="' + href('documents') + '">← Documente</a><header class="page-head"><h1 id="document-heading">' + esc(title) + '</h1>';
    // A signed document is shown as it was signed; editing it is a deliberate step.
    if (docSigned(row).length && params.get('edit') !== '1') {
        return head(row.title) + '<div class="actions">' + button('⬇ Descarcă PDF nesemnat','print') + '<a class="secondary" data-nav href="' + href('documents',row.id) + '?edit=1">✎ Modifică</a></div></header>' + signedCard(row) + '<div class="doc-desk" id="document-preview">' + documentPaper(row) + '</div>'
            + attachments({...row, attachments:(row.attachments || []).filter(file => !file.signed)});
    }
    const isNew = !row.id;
    const form = {date:row.date || (isNew ? data.today : ''), expires:row.expires || '', client:row.client || '', vehicle:row.vehicle || '', employee:row.employee || '', language:row.language || '', details:{...(row.details || {})}};
    if (template && isNew) {
        // With a single vehicle or employee there is nothing to choose.
        for (const [key,kind] of [['vehicle','vehicles'],['employee','employees']]) {
            const options = data.rows.filter(item => item.kind === kind);
            if (template.uses.includes(key) && !form[key] && options.length === 1) form[key] = options[0].id;
        }
        if (template.bilingual && !form.language) form.language = (docRow('clients',form.client)?.country || 'RO') === 'RO' ? 'Română' : 'Engleză';
        if (row.type === 'Ofertă' && !form.expires) form.expires = new Date(Date.parse(form.date + 'T00:00:00Z') + 30 * 86400000).toISOString().slice(0,10);
        form.details = documentDefaults(row.type,form);
    }
    const custom = !template || row.custom === '1' || Boolean(row.body && !row.details);
    const body = custom ? row.body || '' : documentText(template,form);
    const title = row.title || (template ? documentTitle(template,form) : '');
    const picker = {client:['Client','clients'], vehicle:['Vehicul','vehicles'], employee:['Angajat','employees']};
    const dateField = (key, label, value) => '<label class="field"><span>' + esc(label) + '</span><input name="' + key + '" type="date" value="' + esc(value) + '"></label>';
    return head(row.title || (template ? template.heading : 'Document nou')) + '</header>'
        + (docSigned(row).length ? '<p class="notice warn">Documentul are un exemplar semnat. Modificările de aici nu îl schimbă; pentru un contract semnat se face de obicei un act adițional.</p>' : '')
        + '<div class="doc-editor"><section class="card"><form id="document-form" data-custom="' + (custom ? '1' : '0') + '"><input type="hidden" name="type" value="' + esc(row.type || '') + '">'
        + '<p class="doc-progress" id="document-missing" role="status"></p>' + (template?.hint ? '<p class="doc-hint" id="document-hint"></p>' : '')
        + '<div class="fields">' + (template ? template.uses : ['client','vehicle','employee']).map(key => related(key,picker[key][0] + (template ? ' · completează datele' : ' · Opțional'),picker[key][1],form[key])).join('')
        + (template?.bilingual ? '<label class="field"><span>Limba documentului</span><select name="language">' + ['Română','Engleză'].map(item => '<option' + (item === form.language ? ' selected' : '') + '>' + item + '</option>').join('') + '</select></label>' : '<input type="hidden" name="language" value="' + esc(form.language) + '">')
        + (template ? documentControl(['number','Număr'],form.details.number || '') : '') + dateField('date','Data documentului',form.date)
        + (!template || template.expires || form.expires ? dateField('expires',template?.expires || 'Expiră la · Opțional',form.expires) : '<input type="hidden" name="expires" value="">')
        + '<label class="field wide"><span>Titlu în listă</span><input name="title" required maxlength="300" value="' + esc(title) + '"></label></div>'
        + (template ? template.fields.map(([legend,fields]) => '<div class="profile-section"><h3>' + esc(legend) + '</h3><div class="fields">' + fields.map(item => documentControl(item,form.details[item[0]] ?? '')).join('') + '</div></div>').join('') : '')
        + '<details class="optional-fields"' + (custom ? ' open' : '') + '><summary>✎ Editează textul documentului</summary><p class="form-help">Poți schimba orice. Semne: <code># titlu</code>, <code>## secțiune</code>, <code>- listă</code>, <code>| nume | valoare |</code>, <code>**bold**</code>, <code>____</code> loc de completat, <code>@semnături Rol: Nume | Rol: Nume</code>.</p>'
        + (template ? '<p class="notice warn" id="document-custom"' + (custom ? '' : ' hidden') + '>Textul este modificat de tine, deci câmpurile de mai sus nu îl mai schimbă. <button type="button" class="text-button" data-document="reset">↺ Refă textul din câmpuri</button></p>' : '')
        + '<label class="field"><span class="visually-hidden">Textul documentului</span><textarea name="body" rows="18" maxlength="30000" spellcheck="true">' + esc(body) + '</textarea></label></details>'
        + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions doc-actions"><button' + (isNew ? '' : ' class="secondary"') + '>Salvează</button><button type="button" class="primary" data-document="pdf">⬇ Salvează și descarcă PDF</button></div></form></section>'
        + '<div class="doc-desk" id="document-preview" aria-label="Previzualizare">' + documentPaper({title, body, language:form.language}) + '</div></div>'
        + (row.id ? signedCard(row) + attachments({...row, attachments:(row.attachments || []).filter(file => !file.signed)}) : '');
}

// The PDF takes its file name from the page title, and only the document itself is printed (also with Ctrl+P).
function bindDocumentPrint() {
    if (bindDocumentPrint.done) return;
    bindDocumentPrint.done = true;
    let pageTitle = '';
    window.addEventListener('beforeprint',() => {
        const paper = q('#document-preview .doc-paper');
        if (!paper) return;
        const host = document.createElement('div');
        host.className = 'doc-print';
        host.append(paper.cloneNode(true));
        document.body.append(host);
        document.body.classList.add('printing-document');
        pageTitle = document.title;
        document.title = (q('#document-form')?.elements.title.value || q('#document-heading')?.textContent || 'Document').replace(/[\\/:*?"<>|]+/g,'-');
    });
    window.addEventListener('afterprint',() => {
        document.querySelectorAll('.doc-print').forEach(host => host.remove());
        document.body.classList.remove('printing-document');
        if (pageTitle) document.title = pageTitle;
        pageTitle = '';
    });
}

function bindDocuments(row) {
    bindDocumentPrint();
    if (q('#document-filter')) q('#document-filter').oninput = event => {
        const needle = lookupNormalize(event.target.value);
        q('#document-list').innerHTML = documentTable(savedDocuments().filter(item => lookupNormalize([item.title, item.type, item.date, docRow('clients',item.client)?.title, docRow('vehicles',item.vehicle)?.title, docRow('employees',item.employee)?.title].join(' ')).includes(needle)));
    };
    if (q('#signed-form')) q('#signed-form').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        await submitForm(form,async () => {
            let current = row;
            try {
                for (const file of form.elements.files.files) {
                    if (file.size > 10 * 1024 * 1024) throw new Error('„' + file.name + '” depășește 10 MB.');
                    const payload = new FormData();
                    payload.set('id',current.id);
                    payload.set('revision',current.revision);
                    payload.set('signed','1');
                    payload.set('file',file);
                    current = (await api('attach',payload)).record;
                }
            } finally { Object.assign(row,current); }
            await refresh('documents',row.id);
            toast('Exemplarul semnat a fost salvat');
        });
    };
    const form = q('#document-form');
    if (!form) return;
    const template = documentTemplates[form.elements.type.value];
    // Where you appear as a person (your car lent to the PFA, the statement): your CNP, address and ID card come from Settings,
    // into the fields still empty, also in a document saved before, and whenever the owner becomes you (vehicle, name typed).
    // What is missing in Settings is asked in the dialog; what you type in the document is never replaced.
    const holderHere = () => Boolean(form.elements.d_owner_cnp) && docIsHolder(form.elements.d_owner?.value || '');
    const fillHolder = () => {
        if (!holderHere()) return;
        for (const [key,value] of Object.entries(docHolderFacts())) {
            const control = form.elements['d_' + key];
            if (control && !control.value.trim()) control.value = value;
        }
    };
    const checkHolder = () => {
        fillHolder();
        if (holderHere() && (!data.holder?.cnp || !data.holder?.address || !data.holder?.id_doc)) {
            askHolderOnce('documents','Documentul are nevoie de CNP-ul, domiciliul și actul tău de identitate. Le completezi o singură dată, apoi apar singure în documente și în D212.',
                () => { fillHolder(); draw(); }, true);
        }
    };
    const read = () => {
        const fields = values(form), details = {};
        for (const [key,value] of Object.entries(fields)) if (key.startsWith('d_')) details[key.slice(2)] = value.trim();
        return {title:fields.title, type:fields.type, client:fields.client || row.client || '', vehicle:fields.vehicle || row.vehicle || '', employee:fields.employee || row.employee || '', date:fields.date, expires:fields.expires || '', language:fields.language || '', body:fields.body, details};
    };
    let proposed = template ? documentDefaults(template === documentTemplates[row.type] ? row.type : form.elements.type.value,read()) : {};
    if (row.id) proposed.number = undefined;
    let ownTitle = Boolean(row.title) && (!template || row.title !== documentTitle(template,read()));
    const draw = () => {
        const current = read();
        if (template && form.dataset.custom !== '1') {
            current.body = documentText(template,current);
            form.elements.body.value = current.body;
        }
        if (template && !ownTitle) current.title = form.elements.title.value = documentTitle(template,current);
        q('#document-preview').innerHTML = documentPaper(current);
        const blanks = (current.body.match(/_{3,}/g) || []).length;
        const missing = q('#document-missing');
        const profile = data.profile;
        missing.innerHTML = blanks ? blanks + (blanks === 1 ? ' loc de completat, marcat' : ' locuri de completat, marcate') + ' cu galben. Ce lași gol se poate scrie de mână.'
            + (profile.taxid && profile.address && profile.registration ? '' : ' Datele PFA care lipsesc se completează în <a data-nav href="' + href('settings') + '">Setări</a>.') : 'Toate datele sunt completate.';
        missing.classList.toggle('is-done',!blanks);
        if (template?.hint) q('#document-hint').innerHTML = template.hint(current);
        if (q('#document-custom')) q('#document-custom').hidden = form.dataset.custom !== '1';
    };
    // Choosing another vehicle, client, employee or language refreshes the proposed values, but never what you typed.
    const propose = () => {
        const next = documentDefaults(form.elements.type.value,read());
        if (row.id) next.number = undefined;
        for (const key of new Set([...Object.keys(proposed), ...Object.keys(next)])) {
            const control = form.elements['d_' + key];
            if (!control || (key === 'number' && row.id)) continue;
            const value = control.value.trim();
            if ((value === '' || value === String(proposed[key] ?? '')) && value !== String(next[key] ?? '')) {
                control.value = next[key] ?? '';
                if (control.tagName === 'SELECT') control.dispatchEvent(new Event('change',{bubbles:false}));
            }
        }
        proposed = next;
    };
    const save = async () => {
        const isNew = !row.id;
        const result = await api('save',{...read(), kind:'documents', custom:form.dataset.custom, id:row.id, revision:row.revision});
        Object.assign(row,result.record);
        await refresh('documents',row.id);
        return isNew;
    };
    form.addEventListener('input',event => {
        if (event.target.name === 'body') form.dataset.custom = '1';
        if (event.target.name === 'title') ownTitle = true;
        draw();
    });
    form.addEventListener('change',event => {
        const name = event.target.name;
        if (template && ['client','vehicle','employee','language','date'].includes(name)) {
            const client = name === 'client' && form.elements.language?.tagName === 'SELECT' ? docRow('clients',event.target.value) : null;
            if (client && !row.id) {
                form.elements.language.value = (client.country || 'RO') === 'RO' ? 'Română' : 'Engleză';
                form.elements.language.dispatchEvent(new Event('change',{bubbles:false}));
            }
            propose();
        }
        if (['vehicle','d_owner'].includes(name)) checkHolder();
        draw();
    });
    form.addEventListener('click',async event => {
        const action = event.target.closest('[data-document]')?.dataset.document;
        if (action === 'reset' && await confirmAction('Refaci textul?','Modificările făcute direct în text se pierd, iar documentul se generează din nou din câmpuri.','Refă textul')) {
            form.dataset.custom = '0';
            draw();
        }
        if (action === 'pdf' && form.reportValidity()) {
            let saved = false;
            await submitForm(form,async () => { await save(); saved = true; });
            if (saved) window.print();
        }
    });
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => toast(await save() ? 'Document salvat' : 'Modificările au fost salvate'));
    };
    checkHolder();
    draw();
}
