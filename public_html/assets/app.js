'use strict';

// The interface language (assets/i18n.js); without it, Romanian.
const i18n = globalThis.conturI18n || {lang:'ro', locale:'ro-RO', ready:Promise.resolve(), t:text => text, translate:() => null};
const uiLang = i18n.lang, uiLocale = i18n.locale, t = i18n.t;
const app = document.querySelector('#app');
const csrf = document.querySelector('meta[name="csrf"]').content;
const q = (selector, root = document) => root.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[char]));
const format = value => new Intl.NumberFormat('ro-RO', {maximumFractionDigits: 2, minimumFractionDigits: 2}).format(Number(value) || 0);
// Addresses are <base><page>/<id>?…; the base is the folder the app is installed in, given by the server.
const appBase = document.body?.dataset?.base || '/';
const href = (page, id = '') => appBase + (page === 'home' ? '' : encodeURIComponent(page) + (id ? '/' + encodeURIComponent(id) : ''));
const route = () => {
    const params = new URLSearchParams(location.search), path = String(location.pathname || '');
    const [page, id] = path.startsWith(appBase) ? path.slice(appBase.length).split('/') : [];
    // ?page=…&id=… is the old form; the server redirects it, but it is still understood here.
    return page && page !== 'index.php' ? {page, id:decodeURIComponent(id || ''), params} : {page:params.get('page') || 'home', id:params.get('id') || '', params};
};
const endpoint = (api, params = {}) => appBase + '?' + new URLSearchParams({api, ...params});
// Features turned off in Settings → Funcții: their pages, menu entries, tasks and search results are hidden; the data stays.
const featureOff = key => (data?.featuresOff || []).includes(key);
const pageOff = page => Object.entries(data?.features || {}).some(([key,feature]) => featureOff(key) && feature[2].includes(page));
const pageOfHref = url => String(url || '').slice(appBase.length).split(/[/?#]/)[0] || 'home';
let data;
let invoiceQueue = Promise.resolve();
let flushInvoice;
let invoiceDirty = false;
let handlingHistory = false;
let invoiceLocation = '';

async function api(action, payload, params) {
    const options = payload === undefined ? {} : {
        method: 'POST',
        headers: {'X-CSRF-Token': csrf, ...(payload instanceof FormData ? {} : {'Content-Type': 'application/json'})},
        body: payload instanceof FormData ? payload : JSON.stringify(payload),
    };
    let response;
    try {
        response = await fetch(endpoint(action, params), options);
    } catch {
        throw new Error('Nu există conexiune la server. Verifică internetul și încearcă din nou.');
    }
    let result;
    try {
        result = await response.json();
    } catch {
        throw new Error('Răspunsul serverului nu a putut fi citit. Încearcă din nou.');
    }
    if (!response.ok) throw new Error(result.error || 'Cererea nu a putut fi finalizată.');
    if (result.now) result.clockOffset = result.now - Date.now() / 1000;    // the timer follows the server clock
    return result;
}

function field(key, label, value = '', type = 'text', required = false) {
    return '<label class="field"><span>' + esc(label) + (required ? ' <small class="required-mark">Obligatoriu</small>' : '') + '</span><input name="' + esc(key) + '" type="' + type
        + '" value="' + esc(value) + '"' + (required ? ' required' : '') + '></label>';
}

function select(key, label, options, value, required = false) {
    return '<label class="field"><span>' + esc(label) + (required ? ' <small class="required-mark">Obligatoriu</small>' : '')
        + '</span><select name="' + esc(key) + '"' + (required ? ' required' : '') + '><option value="">Alege</option>'
        + options.map(option => '<option' + (option === value ? ' selected' : '') + '>' + esc(option) + '</option>').join('') + '</select></label>';
}

function related(key, label, kind, value = '') {
    const current = data.rows.find(row => row.kind === kind && row.id === value);
    return searchPicker(key,label,kind,value,current?.title || value);
}

function values(form) {
    return Object.fromEntries(new FormData(form));
}

function error(message, root = app) {
    const target = q('[role="alert"]', root);
    if (target) target.textContent = message;
}

async function submitForm(form, work) {
    if (form.dataset.pending) return;
    form.dataset.pending = 'true';
    form.setAttribute('aria-busy','true');
    const buttons = Array.from(form.querySelectorAll('button:not([type]), button[type=submit]'));
    const states = buttons.map(button => button.disabled);
    buttons.forEach(button => { button.disabled = true; });
    const status = q('[data-form-status]',form);
    error('',form);
    if (status) status.textContent = 'Se procesează…';
    try {
        await work();
    } catch (failure) {
        if (status) status.textContent = '';
        error(failure.message,form);
    } finally {
        delete form.dataset.pending;
        form.removeAttribute('aria-busy');
        buttons.forEach((button,index) => { button.disabled = states[index]; });
        if (status?.textContent === 'Se procesează…') status.textContent = '';
    }
}

function openDialog(title, content) {
    const dialog = document.createElement('dialog');
    dialog.className = 'app-dialog';
    dialog.setAttribute('aria-labelledby','app-dialog-title');
    dialog.innerHTML = '<div class="dialog-content"><h2 id="app-dialog-title">' + esc(title) + '</h2>' + content + '</div>';
    document.body.append(dialog);
    dialog.addEventListener('close',() => dialog.remove(),{once:true});
    dialog.showModal();
    return dialog;
}

function confirmAction(title, message, action) {
    return new Promise(resolve => {
        const dialog = openDialog(title,'<p>' + esc(message) + '</p><form method="dialog" class="actions">'
            + '<button value="cancel" autofocus>Anulează</button><button class="primary" value="accept">' + esc(action) + '</button></form>');
        // Answer from the button itself; 'close' covers Esc. Resolving twice is harmless.
        q('form',dialog).addEventListener('submit',event => resolve(event.submitter?.value === 'accept'));
        dialog.addEventListener('close',() => resolve(dialog.returnValue === 'accept'),{once:true});
    });
}

// ---------- Your own data (the person behind the PFA): CNP, home address, ID card ----------
// Asked once, kept on the server apart from the PFA profile, never sent to the AI assistant; the D212 sheet and the
// documents take them from here. Where a page needs them and they are missing, it asks with this dialog.
const holderMissing = () => !data.holder?.cnp || !data.holder?.address;
const holderName = () => data.holder?.name || (typeof docHolder === 'function' ? docHolder() : '');

function askHolder(title = 'Datele tale', intro = '') {
    const h = data.holder || {};
    return new Promise(resolve => {
        const dialog = openDialog(title,'<form>' + (intro ? '<p class="form-help">' + esc(intro) + '</p>' : '')
            + '<div class="fields">' + field('name','Nume și prenume',h.name || holderName(),'text',true) + field('cnp','CNP',h.cnp)
            + field('address','Domiciliu: stradă, număr, bloc, scară, apartament',h.address) + field('city','Localitate',h.city)
            + countySelect('Județ',h.county || '') + field('postal','Cod poștal',h.postal)
            + field('id_doc','Act de identitate (ex.: CI RX 123456)',h.id_doc) + field('phone','Telefon',h.phone,'tel') + field('email','E-mail',h.email,'email')
            + '</div><p class="form-help">Rămân doar în aplicația ta: nu se trimit asistentului AI și nu apar pe facturi. Le poți schimba oricând din Setări.</p>'
            + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions"><button type="button" class="dialog-cancel">Mai târziu</button><button class="primary">Salvează</button></div></form>');
        const form = q('form',dialog);
        // Answered from the buttons themselves; 'close' (Esc) only covers the rest, as browsers fire it late.
        q('.dialog-cancel',dialog).onclick = () => { if (!form.dataset.pending) { resolve(false); dialog.close(); } };
        dialog.addEventListener('close',() => resolve(false),{once:true});
        form.onsubmit = async event => {
            event.preventDefault();
            await submitForm(form,async () => { data.holder = (await api('holder',values(form))).holder; resolve(true); dialog.close(); toast('Datele tale au fost salvate.'); });
        };
        form.elements.cnp.focus();
    });
}

// Once per visit of a page: after „Mai târziu” the dialog does not come back while you stay there (the page is drawn
// again often), only when you open the page again.
const holderAsked = new Set();
let holderPage = '';
// missing: the page already knows something it needs is missing (a document also needs the ID card); after: what the
// page does once they are saved (by default it is drawn again).
function askHolderOnce(place, intro, after = render, missing = holderMissing()) {
    if (!missing || holderAsked.has(place) || document.querySelector('dialog[open]')) return;
    holderAsked.add(place);
    askHolder('Completează datele tale',intro).then(saved => { if (saved) after(); });
}

function holderCard() {
    const h = data.holder || {}, county = counties[h.county] || h.county || '';
    const rows = [['Nume și prenume',h.name || holderName()], ['CNP',h.cnp], ['Domiciliu',[h.address, h.city, county && county !== h.city ? 'jud. ' + county : '', h.postal].filter(Boolean).join(', ')],
        ['Act de identitate',h.id_doc], ['Telefon',h.phone], ['E-mail',h.email]];
    return '<section class="card" id="holder"><header class="card-head"><h2>Datele tale · titularul PFA</h2>' + button(holderMissing() ? 'Completează' : 'Modifică','holder-edit') + '</header>'
        + '<p class="form-help">Pentru D212 și pentru documentele în care apari ca persoană fizică (declarații, comodat). Nu se trimit asistentului AI și nu apar pe facturi.</p>'
        + '<dl class="holder-list">' + rows.map(([label,value]) => '<div><dt>' + label + '</dt><dd>' + (value ? esc(value) : '<span class="muted">—</span>') + '</dd></div>').join('') + '</dl></section>';
}

app.addEventListener('click',event => {
    if (event.target.closest('[data-action=holder-edit]')) askHolder().then(saved => { if (saved) render(); });
});

function createCatalogEntry(line, currency) {
    const dialog = openDialog('Adaugă în nomenclator','<form><div class="fields">'
        + select('type','Tip',['Serviciu','Produs'],'Serviciu')
        + field('title','Denumire (română)',q('[name=title]',line).value,'text',true)
        + field('title_en','Denumire (engleză)',q('[name=title_en]',line).value)
        + field('unit','Unitate (română)',q('[name=unit]',line).value,'text',true)
        + field('unit_en','Unitate (engleză)',q('[name=unit_en]',line).value)
        + field('price','Preț unitar (' + currency + ')',q('[name=price]',line).value,'text',true)
        + '<label class="field wide"><span>Descriere detaliată (română)</span><textarea name="description" rows="2">' + esc(q('[name=description]',line).value) + '</textarea></label>'
        + '<label class="field wide"><span>Descriere detaliată (engleză)</span><textarea name="description_en" rows="2">' + esc(q('[name=description_en]',line).value) + '</textarea></label>'
        + '</div><p class="form-help">Data viitoare alegi serviciul din listă și se completează automat în ambele limbi.</p><p role="alert"></p><div class="actions"><button class="dialog-cancel" type="button">Anulează</button>'
        + '<button class="primary">Salvează și folosește</button></div></form>');
    const form = q('form',dialog);
    q('.dialog-cancel',dialog).onclick = () => { if (!form.dataset.pending) dialog.close(); };
    dialog.addEventListener('cancel',event => { if (form.dataset.pending) event.preventDefault(); });
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => {
            const result = await api('save',{...values(form),kind:'products',currency});
            const product = result.record;
            data.rows.unshift(product);
            if (line.isConnected) {
                line.dataset.product = product.id;
                const option = pickerText({label:product.title, detail:product.title_en});
                line.closest('form')?.querySelectorAll('select[data-product]').forEach(control => {
                    if (!Array.from(control.options).some(item => item.value === product.id)) control.add(new Option(option,product.id));
                });
                setPicker(q('select[data-product]',line),product.id,option);
                refreshCatalogButtons(line.parentElement || line);
            }
            dialog.close();
        });
    };
}

function createInvoiceClient(form) {
    const dialog = openDialog('Client nou','<p class="form-help">Introdu numele clientului. Celelalte date pot fi completate acum sau mai târziu.</p><form>'
        + clientFields({}) + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions">'
        + '<button type="button" class="dialog-cancel">Anulează</button><button class="primary">Salvează și folosește</button></div></form>');
    const clientForm = q('form',dialog);
    bindClientForm(clientForm);
    q('.dialog-cancel',dialog).onclick = () => { if (!clientForm.dataset.pending) dialog.close(); };
    dialog.addEventListener('cancel',event => { if (clientForm.dataset.pending) event.preventDefault(); });
    clientForm.onsubmit = async event => {
        event.preventDefault();
        await submitForm(clientForm,async () => {
            const result = await api('save',{...values(clientForm),kind:'clients'});
            const client = result.record;
            data.rows.unshift(client);
            if (form.isConnected) {
                setPicker(form.elements.client,client.id,pickerText({label:client.title, detail:client.taxid}));
            }
            dialog.close();
        });
    };
}

const setupState = {step:0, values:{dbhost:'localhost', driver:'mysql', vat_payer:'Nu'}, checks:null, result:null};

function setupWizard() {
    const local = document.body.dataset.local === 'true';
    const st = setupState;
    const v = st.values;
    const steps = ['Server','Bază de date','Date PFA','Administrator','Gata'];
    const input = (key, label, type = 'text', required = false, help = '', extra = '') => '<label class="field"><span>' + esc(label)
        + (required ? ' <small class="required-mark">Obligatoriu</small>' : '') + '</span><input name="' + key + '" type="' + type + '" value="' + esc(type === 'password' && key !== 'setup_key' && key !== 'dbpassword' ? '' : v[key] || '') + '"'
        + (required ? ' required' : '') + extra + '>' + (help ? '<small class="field-help">' + help + '</small>' : '') + '</label>';
    let body = '';
    if (st.step === 0) {
        const checks = st.checks;
        const blocking = checks ? checks.checks.filter(c => c.required && !c.ok) : [];
        body = '<h2>Verificarea serverului</h2><p class="muted">Contur verifică dacă găzduirea are tot ce îi trebuie.</p>'
            + (!checks ? '<p class="muted">Se verifică…</p>' : '<ul class="setup-checks">' + checks.checks.map(c => '<li class="' + (c.ok ? 'ok' : c.required ? 'bad' : 'warn') + '"><span aria-hidden="true">' + (c.ok ? '✓' : c.required ? '✕' : '!') + '</span><div><strong>' + esc(c.label) + '</strong>'
                + (c.ok ? '' : '<small>' + esc(c.help) + (c.required ? '' : ' (opțional)') + '</small>') + '</div></li>').join('') + '</ul>')
            + (checks && !checks.local ? '<div class="setup-key"><h3>Cheia de instalare</h3><p>Pentru a dovedi că serverul îți aparține, deschide <strong>hPanel → Fișiere → Manager de fișiere</strong>, intră în directorul care conține <code>public_html</code> și deschide fișierul:</p>'
                + '<p><code class="ef-code">' + esc(checks.keyPath) + '</code></p><p class="form-help">Copiază textul din fișier și lipește-l mai jos. Fișierul a fost generat automat și va fi șters după instalare.</p>'
                + input('setup_key','Cheia de instalare','password',true,'','autocomplete="off" spellcheck="false"') + '</div>' : '')
            + '<div class="actions">' + button('↻ Verifică din nou','setup-recheck')
            + '<button class="primary"' + (!checks || blocking.length ? ' disabled' : '') + '>Continuă →</button></div>'
            + (blocking.length ? '<p class="form-help">Rezolvă punctele marcate cu ✕, apoi apasă „Verifică din nou”.</p>' : '');
    } else if (st.step === 1) {
        const sqlite = v.driver === 'sqlite';
        body = '<h2>Baza de date</h2><div class="setup-choice" role="radiogroup" aria-label="Tip bază de date">'
            + '<label><input type="radio" name="driver" value="mysql"' + (sqlite ? '' : ' checked') + '><span><strong>MySQL / MariaDB</strong> · recomandat pe Hostinger<small>Creezi baza în hPanel; backup automat de la Hostinger.</small></span></label>'
            + '<label><input type="radio" name="driver" value="sqlite"' + (sqlite ? ' checked' : '') + '><span><strong>SQLite</strong> · cel mai simplu<small>Un singur fișier în directorul privat var. Potrivit pentru un singur utilizator.</small></span></label></div>'
            + '<div class="setup-mysql"' + (sqlite ? ' hidden' : '') + '><p class="form-help">În <strong>hPanel → Baze de date → Management</strong> creează o bază nouă. Hostinger adaugă un prefix (de exemplu <code>u123456789_contur</code>) atât la numele bazei, cât și la utilizator — copiază-le exact.</p><div class="fields">'
            + input('dbhost','Server MySQL','text',!sqlite,'De obicei <code>localhost</code>.') + input('dbname','Numele bazei','text',!sqlite,'','autocomplete="off"')
            + input('dbuser','Utilizator MySQL','text',!sqlite,'','autocomplete="off"') + input('dbpassword','Parolă MySQL','password',false,'','autocomplete="new-password"') + '</div></div>'
            + '<div class="actions">' + button('← Înapoi','setup-back') + '<button class="primary">Testează conexiunea și continuă →</button></div>';
    } else if (st.step === 2) {
        body = '<h2>Datele PFA</h2><p class="muted">Apar pe facturi. Doar denumirea este obligatorie acum; restul le poți completa oricând în Setări.</p><div class="fields">'
            + input('name','Denumirea PFA','text',true,'Exact ca în certificatul de înregistrare, de ex. „POPESCU ION PFA”.')
            + input('taxid','CUI','text',false,'Doar cifrele, fără RO.') + input('registration','Nr. registrul comerțului','text',false,'De ex. F12/123/2020.')
            + input('address','Sediu (stradă și număr)') + input('city','Localitate','text',false,'Pentru București: Sector 1–6.')
            + countySelect('Județ',v.county || '') + input('iban','IBAN','text',false,'Apare pe facturi pentru plată.')
            + '<label class="field"><span>Plătitor de TVA (art. 316)</span><select name="vat_payer"><option' + (v.vat_payer !== 'Da' ? ' selected' : '') + '>Nu</option><option' + (v.vat_payer === 'Da' ? ' selected' : '') + '>Da</option></select></label>'
            + input('notification_email','E-mail pentru termene','email',false,'Opțional. Primești un e-mail când apare o factură în e-Factura sau ai ceva de făcut.') + '</div>'
            + '<div class="actions">' + button('← Înapoi','setup-back') + '<button class="primary">Continuă →</button></div>';
    } else if (st.step === 3) {
        body = '<h2>Contul de administrator</h2><p class="muted">Cu această parolă intri în Contur. Folosește o parolă lungă, unică (12–72 de caractere). După instalare poți activa autentificarea în doi pași.</p><div class="fields">'
            + input('password','Parolă','password',true,'','autocomplete="new-password" minlength="12" maxlength="72"') + input('password_confirm','Repetă parola','password',true,'','autocomplete="new-password" minlength="12" maxlength="72"')
            + '</div><p class="setup-strength muted small" aria-live="polite"></p><div class="actions">' + button('← Înapoi','setup-back') + '<button class="primary">Instalează Contur</button></div>';
    } else {
        const r = st.result || {};
        body = '<h2>Contur este instalat 🎉</h2><p>Mai sunt câțiva pași recomandați:</p><ol class="setup-next">'
            + (r.rootKey ? '<li><strong>Șterge fișierul <code>setup.key</code></strong> din directorul de lângă public_html; nu mai este necesar.</li>' : '')
            + '<li><strong>Sarcina zilnică</strong> (termene pe e-mail și sincronizare e-Factura): în <strong>hPanel → Avansat → Cron Jobs</strong> adaugă o sarcină de tip PHP, o dată pe zi, cu fișierul:<br><code class="ef-code">' + esc(r.cron || '') + '</code>'
            + '<br><small class="muted">Sau, ca sarcină personalizată: <code>/usr/bin/php ' + esc(r.cron || '') + '</code></small></li>'
            + '<li><strong>Autentificare în doi pași</strong> din Setări → Securitate.</li>'
            + '<li><strong>e-Factura</strong>: conectează contul ANAF din meniul e-Factura (ghidul pas cu pas este acolo).</li>'
            + '<li>Adaugă primul client și emite prima factură.</li></ol>'
            + '<div class="actions"><button class="primary">Intră în aplicație →</button></div>';
    }
    app.innerHTML = '<main class="welcome setup"><section class="auth card setup-card"><div class="setup-brand"><span class="logo">C</span><div><h1>Instalare Contur</h1><p class="muted">Evidență PFA · configurare inițială</p></div></div>'
        + '<ol class="setup-steps">' + steps.map((label,index) => '<li class="' + (index < st.step ? 'done' : index === st.step ? 'current' : '') + '"' + (index === st.step ? ' aria-current="step"' : '') + '><span>' + (index < st.step ? '✓' : index + 1) + '</span>' + label + '</li>').join('') + '</ol>'
        + '<form id="setup-form" novalidate>' + body + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section></main>';
    const form = q('#setup-form');
    const remember = () => { for (const [key,value] of new FormData(form)) if (key !== 'password' && key !== 'password_confirm') v[key] = value; };
    form.querySelectorAll('[name=driver]').forEach(radio => radio.addEventListener('change',() => {
        remember();
        q('.setup-mysql',form).hidden = v.driver === 'sqlite';
        form.querySelectorAll('.setup-mysql [name=dbhost],.setup-mysql [name=dbname],.setup-mysql [name=dbuser]').forEach(control => { control.required = v.driver !== 'sqlite'; });
    }));
    const strength = q('.setup-strength',form);
    if (strength) form.addEventListener('input',() => {
        const a = form.elements.password.value, b = form.elements.password_confirm.value;
        strength.textContent = a.length && a.length < 12 ? 'Mai sunt necesare ' + (12 - a.length) + ' caractere.' : b && a !== b ? 'Parolele nu coincid.' : a.length >= 12 ? (a.length >= 16 ? 'Parolă puternică.' : 'Parolă acceptată.') : '';
    });
    form.addEventListener('click',async event => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'setup-back') { remember(); st.step--; setupWizard(); }
        if (action === 'setup-recheck') { remember(); st.checks = null; setupWizard(); loadChecks(); }
    });
    form.onsubmit = async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        remember();
        await submitForm(form,async () => {
            const payload = {...v, setup_key:(v.setup_key || '').trim()};
            if (st.step === 0) {
                if (local) v.driver = v.driver || 'sqlite';
                st.step = 1;
            } else if (st.step === 1) {
                const result = await api('setup-db',payload);
                if (result.existing && !await confirmAction('Baza de date conține deja date','Am găsit tabele Contur în această bază. Instalarea le păstrează, dar înlocuiește parola administratorului și datele PFA. Continui?','Continuă')) return;
                st.step = 2;
            } else if (st.step === 2) {
                st.step = 3;
            } else if (st.step === 3) {
                const password = form.elements.password.value;
                if (password !== form.elements.password_confirm.value) throw new Error('Parolele nu coincid.');
                if (password.length < 12 || password.length > 72) throw new Error('Alege o parolă între 12 și 72 de caractere.');
                st.result = await api('setup',{...payload,password,language:uiLang});
                st.step = 4;
            } else {
                document.body.dataset.state = 'app';
                history.replaceState(null,'',appBase);
                await load();
                return;
            }
            setupWizard();
            q('#setup-form input:not([type=hidden]):not([type=radio]), #setup-form select, #setup-form button.primary')?.focus();
        });
    };
}

async function loadChecks() {
    try {
        setupState.checks = await api('setup-check',undefined,document.body.dataset.local === 'true' ? {driver:'sqlite'} : {});
        if (setupState.checks.local) setupState.values.driver = 'sqlite';
    } catch (failure) {
        setupState.checks = {checks:[{label:'Verificarea serverului', ok:false, required:true, help:failure.message}], local:false, keyPath:''};
    }
    if (setupState.step === 0) setupWizard();
}

function auth(state) {
    if (state === 'setup') {
        setupWizard();
        loadChecks();
        return;
    }
    const setup = state === 'setup';
    const local = document.body.dataset.local === 'true';
    app.innerHTML = '<main class="welcome"><section class="auth card"><span class="logo">C</span><h1>'
        + (setup ? 'Configurează Contur' : 'Bine ai revenit') + '</h1><p class="muted">Spațiul tău de lucru pentru PFA.</p><form id="auth">'
        + (setup ? field('name', 'Denumirea PFA', '', 'text', true)
            + (local ? '<input type="hidden" name="driver" value="sqlite">' : field('setup_key', 'Cheia de instalare', '', 'password', true)
                + field('dbhost', 'Server MySQL', 'localhost', 'text', true) + field('dbname', 'Numele bazei', '', 'text', true)
                + field('dbuser', 'Utilizator MySQL', '', 'text', true) + field('dbpassword', 'Parolă MySQL', '', 'password')) : '')
        + field('password', setup ? 'Parolă administrator (minimum 12 caractere)' : 'Parola administratorului', '', 'password', true)
        + (setup ? '' : field('code','Cod din autentificator, dacă este activat'))
        + '<p class="form-help">' + (setup ? 'Completează câmpurile obligatorii. Alege o parolă între 12 și 72 de caractere.' : 'Introdu parola. Completează codul doar dacă ai activat autentificarea în doi pași.') + '</p>'
        + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><button class="primary">' + (setup ? 'Instalează aplicația' : 'Intră în aplicație') + '</button></form></section></main>';
    q('#auth').onsubmit = async event => {
        event.preventDefault();
        await submitForm(event.currentTarget,async () => {
            await api(setup ? 'setup' : 'login', Object.fromEntries(new FormData(event.currentTarget)));
            await load();
        });
    };
}

const groups = {
    'Activitate': [['home','Acasă','◈'], ['invoices','Facturi','▤'], ['reminders','Mementouri','⏰'], ['partners','Parteneri','⧉'], ['clients','Clienți','◎'], ['time','Timp lucrat','◷'], ['transactions','Încasări și plăți','⇄'], ['purchases','Achiziții','⊞'], ['growth','Creștere','↗'], ['scout','Asistent AI','✧'], ['reports','Rapoarte','▨'], ['yearend','Dosarul anului','▦'], ['tutorials','Tutoriale','✦']],
    'Administrare': [['card','Datele firmei','🪪'], ['documents','Documente','▱'], ['employees','Angajați','◉'], ['payroll','Salarizare','▥'], ['guides','Declarații ANAF','◇'], ['vat','TVA UE · D390','€'], ['efactura','e-Factura','⇪'], ['filings','Depuneri și recipise','▢'], ['taxes','Taxe anuale','◐'], ['calendar','Calendar','▦']],
    'Evidență': [['suppliers','Furnizori','◌'], ['products','Catalog','⊡'], ['series','Serii facturi','№'], ['inventory','Stoc și inventar','▧'], ['assets','Mijloace fixe','▣'], ['vehicles','Vehicule','▰'], ['trips','Foaie de parcurs','⇢'], ['settings','Setări','⚙']],
};

function button(label, action, extra = '') {
    return '<button type="button" data-action="' + action + '" ' + extra + '>' + label + '</button>';
}

function badge(label) {
    const variant = ['Obligatoriu','Restantă','Termen depășit','Respinsă','Eroare','Netransmisă'].includes(label) ? 'required'
        : ['Opțional','Ciornă','Storno','Stornată'].includes(label) ? 'optional'
        : ['Finalizat','Emisă','Încasată','Acceptată','Depusă','Încasare','Validată','Conectat'].includes(label) ? 'success'
        : ['Plătită'].includes(label) ? 'success'
        : ['De încasat','Încasată parțial','În prelucrare','Neplătită','Plătită parțial'].includes(label) ? 'pending' : '';
    return '<span class="badge ' + variant + '">' + esc(label) + '</span>';
}

function firstStep() {
    if (featureOff('vat') || (data.profile.vat && data.profile.vat_since)) return '';
    return '<section class="card"><header class="step-title"><h2>Codul special de TVA</h2>'
        + badge('După caz') + '</header><p>Pentru servicii B2B eligibile către firme din UE, verifică dacă trebuie să te înregistrezi înainte de prima prestare.</p>'
        + '<div class="actions"><a class="primary" data-nav href="' + href('guides','d700') + '">Începe cu ghidul D700</a>'
        + '<a data-nav href="' + href('settings') + '">Am deja codul</a></div></section>';
}

function gettingStarted() {
    const steps = [
        ['Înregistrează PFA în SPV cu formularul 150',spvReady(),href('guides','f150')],
        ['Completează CUI-ul și sediul PFA',Boolean(data.profile.taxid && data.profile.address),href('settings')],
        ['Adaugă un cont bancar pentru încasări',Boolean(data.profile.iban || String(data.profile.bank_accounts || '').trim()),href('settings')],
        ['Adaugă primul client',data.rows.some(row => row.kind === 'clients'),href('clients','new')],
        ['Creează prima factură',data.rows.some(row => row.kind === 'invoices'),href('invoices','new')],
    ];
    if (steps.every(([,done],index) => done || index === 2)) return '';
    return '<section class="card getting-started"><h2>Începe în câțiva pași</h2><p class="form-help">Poți reveni oricând. Contul bancar este util pentru încasări, dar nu este obligatoriu pentru emitere.</p><ol>'
        + steps.map(([label,done,url]) => '<li>' + (done ? '<span class="badge success">Gata</span> ' + esc(label)
            : '<a data-nav href="' + url + '">' + esc(label) + ' →</a>') + '</li>').join('') + '</ol></section>';
}

function dashboard() {
    const {income, expense, net, months} = data.summary;
    const peak = Math.max(1, ...months.flatMap(month => [month.income, month.expense]));
    const labels = ['Ian','Feb','Mar','Apr','Mai','Iun','Iul','Aug','Sep','Oct','Noi','Dec'];
    const current = Number(data.today.slice(5,7)) - 1;
    const chart = months.map((month, index) => '<g' + (index === current ? ' class="current"' : '') + '><rect x="' + (index * 52 + 10) + '" y="' + (165 - 150 * month.income / peak) + '" width="13" height="' + (150 * month.income / peak) + '" rx="3" class="bar-income"><title>' + labels[index] + ' · Încasări ' + format(month.income) + ' lei</title></rect><rect x="' + (index * 52 + 25) + '" y="' + (165 - 150 * month.expense / peak) + '" width="13" height="' + (150 * month.expense / peak) + '" rx="3" class="bar-expense"><title>' + labels[index] + ' · Plăți ' + format(month.expense) + ' lei</title></rect><text x="' + (index * 52 + 24) + '" y="191" text-anchor="middle">' + labels[index] + '</text></g>').join('');
    const recent = data.rows.filter(row => row.kind === 'transactions').sort((a,b) => b.date.localeCompare(a.date)).slice(0, 5);
    const receivable = issuedInvoices().filter(row => ['De încasat','Restantă','Încasată parțial'].includes(invoiceState(row)));
    const receivableRon = receivable.reduce((total,row) => total + outstandingOf(row) * Number(row.rate || 1),0);
    const thisMonth = issuedInvoices().filter(row => monthOf(row.date) === monthOf(data.today) && Number(row.total) > 0).reduce((total,row) => total + ronOf(row),0);
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Bună dimineața' : hour < 18 ? 'Bună ziua' : 'Bună seara';
    return '<div class="hero"><div><p class="eyebrow">' + esc(new Intl.DateTimeFormat(uiLocale,{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(data.today + 'T00:00:00Z'))) + '</p><h1>' + greeting + '</h1><p>' + esc(data.profile.name) + '</p></div>'
        + '<div class="hero-actions"><a class="primary" data-nav href="' + href('invoices','new') + '">＋ Factură nouă</a><a class="secondary" data-nav href="' + href('transactions','new') + '">＋ Tranzacție</a><a class="secondary" data-nav href="' + href('purchases','new') + '">＋ Cheltuială</a></div></div>'
        + gettingStarted() + todoCard() + firstStep() + assistantPreview()
        + '<div class="metrics">'
        + [['Încasări ' + data.today.slice(0,4),income,''],['Plăți ' + data.today.slice(0,4),expense,''],['Rezultat înainte de ajustări',net,''],
            ['Facturat luna aceasta',thisMonth,''],['De încasat',receivableRon,receivable.length ? receivable.length + (receivable.length === 1 ? ' factură deschisă' : ' facturi deschise') : 'Totul încasat']]
            .map(([label,value,note]) => '<article class="card metric"><p>' + esc(label) + '</p><strong>' + format(value) + ' <small>lei</small></strong>' + (note ? '<span class="muted small">' + esc(note) + '</span>' : '') + '</article>').join('') + '</div>'
        + '<div class="split"><section class="card chart"><header><div><h2>Flux de numerar</h2><p class="muted">Totaluri lunare în lei · ' + data.today.slice(0,4) + '</p></div><div class="legend"><span>Încasări</span><span>Plăți</span></div></header><svg viewBox="0 0 624 203" role="img" aria-label="Încasări și plăți pe lună"><path d="M0 165H624 M0 115H624 M0 65H624 M0 15H624" class="grid-line"/>' + chart + '</svg></section>'
        + growthPreview() + '</div>'
        + '<section class="card"><header class="card-head"><h2>Tranzacții recente</h2><a data-nav href="' + href('transactions') + '">Toate →</a></header>' + (recent.length ? table(recent, 'transactions') : '<p class="muted">Tranzacțiile confirmate vor apărea aici.</p><a data-nav href="' + href('transactions','import') + '">Importă un extras CSV</a>') + '</section>';
}

function invoiceTable(rows) {
    const order = {'Ciornă':0,'Restantă':1,'De încasat':2,'Încasată parțial':2};
    rows = [...rows].sort((a,b) => (order[invoiceState(a)] ?? 3) - (order[invoiceState(b)] ?? 3) || String(b.date).localeCompare(String(a.date)) || (b.number || 0) - (a.number || 0));
    return '<div class="table-wrap"><table class="records-table invoice-table"><thead><tr><th>Număr</th><th>Client</th><th>Emisă</th><th>Scadență</th><th class="num">Total</th><th>Stare</th></tr></thead><tbody>'
        + rows.map(row => {
            const state = invoiceState(row);
            const blank = row.status === 'Ciornă' && isBlankDraft(row);
            return '<tr' + (blank ? ' class="is-blank"' : '') + '><td data-label="Număr"><a data-nav href="' + href('invoices',row.id) + '">' + esc(row.status === 'Emisă' ? row.title : blank ? 'Ciornă goală' : 'Ciornă') + '</a>' + ((data.recurring || {})[row.id] ? ' <span class="row-mark" title="Model pentru facturare lunară automată">🔁</span>' : '') + (row.emails?.length ? ' <span class="row-mark" title="Trimisă pe e-mail">✉</span>' : '') + '</td>'
                + '<td data-label="Client">' + esc(row.client ? clientName(row) : '—') + '</td><td data-label="Emisă">' + esc(row.date || '—') + '</td>'
                + '<td data-label="Scadență">' + esc(row.due || '—') + (state === 'Restantă' ? ' <small class="overdue-text">' + esc(relativeDue(row.due)) + '</small>' : '') + '</td>'
                + '<td data-label="Total" class="num">' + format(row.total) + ' ' + esc(row.currency) + (state === 'Încasată parțial' ? '<small class="muted"> rest ' + format(outstandingOf(row)) + '</small>' : '') + '</td>'
                + '<td data-label="Stare">' + badge(state) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
}

// The category of a payment, or of the purchase it settles.
const paymentCategory = row => String(row.category || '').trim() || (row.purchase ? String(data.rows.find(item => item.kind === 'purchases' && item.id === row.purchase)?.category || '').trim() : '');
const missingCategory = row => row.kind === 'transactions' && row.type === 'Plată' && !paymentCategory(row);

// The amount shown in a list: the total or amount of a document, the unit price of a catalog item.
function listValue(row) {
    const value = row.total || row.amount || row.price;
    if (value === undefined || value === null || value === '') return '—';
    return format(value) + ' ' + esc(row.currency || (row.price !== undefined && !row.total && !row.amount ? 'RON' : 'lei')) + (row.price !== undefined && !row.total && !row.amount && row.unit ? ' / ' + esc(row.unit) : '');
}

// Lists without dates show what describes them instead: [header, cell] after the name. Others keep date, amount and state.
const listColumns = {
    products: [['Denumire în engleză', row => esc(row.title_en || '—')], ['Preț', listValue], ['Tip', row => row.type ? badge(row.type) : '—']],
    clients: [['CUI / cod TVA', row => esc(row.taxid || '—')], ['Localitate', row => esc([row.city, row.country && row.country !== 'RO' ? regionNames.of(row.country) : ''].filter(Boolean).join(', ') || '—')], ['Tip', row => row.type ? badge(row.type) : '—']],
    suppliers: [['CUI / cod TVA', row => esc(row.taxid || '—')], ['Categorie implicită', row => esc(row.category || '—')], ['Deductibil', row => row.deductible !== undefined && row.deductible !== '' ? esc(Number(row.deductible) + '%') : '—']],
    vehicles: [['Nr. înmatriculare', row => esc(row.registration || '—')], ['Consum normat', row => row.consumption ? esc(String(row.consumption).replace('.',',') + ' l/100 km') : '—'], ['Tip', row => row.type ? badge(row.type) : '—']],
    series: [['Primul număr', row => esc(row.start || '1')]],
};

function table(rows, kind) {
    if (kind === 'invoices') return invoiceTable(rows);
    const columns = listColumns[kind];
    if (columns) return '<div class="table-wrap"><table class="records-table"><thead><tr><th>Denumire</th>' + columns.map(([label]) => '<th>' + esc(label) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map(row => '<tr><td data-label="Denumire"><a data-nav href="' + href(kind,row.id) + '">' + esc(row.title) + '</a></td>'
            + columns.map(([label,cell]) => '<td data-label="' + esc(label) + '">' + cell(row) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
    return '<div class="table-wrap"><table class="records-table"><thead><tr><th>Denumire</th><th>Dată / perioadă</th><th>Valoare</th><th>Stare / tip</th></tr></thead><tbody>'
        + rows.map(row => '<tr><td data-label="Denumire"><a data-nav href="' + href(row.target_kind || kind,row.id) + '">' + esc(row.title) + '</a></td><td data-label="Dată / perioadă">'
            + esc(row.date || row.period || '—') + '</td><td data-label="Valoare">' + listValue(row)
            + '</td><td data-label="Stare / tip">' + (kind === 'purchases' ? badge(purchaseState(row).state) : row.status || row.type ? badge(row.status || row.type) : '—')
            + (kind === 'calendar' && row.date && row.date < data.today && !['Finalizat','Acceptată'].includes(row.status) ? ' ' + badge('Termen depășit') : '')
            + (missingCategory(row) ? ' <span class="badge pending">Fără categorie</span>' : '')
            + '</td></tr>').join('') + '</tbody></table></div>';
}

function invoiceChip(row, filter) {
    const state = invoiceState(row);
    return filter === 'all' || state === filter || (filter === 'open' && ['De încasat','Restantă','Încasată parțial'].includes(state));
}

function list(page) {
    const [title, singular] = data.modules[page];
    const rows = page === 'calendar' ? data.calendar : data.rows.filter(row => row.kind === page);
    return '<header class="page-head"><h1>' + title + '</h1><div class="actions">'
        + (page === 'transactions' ? '<a class="secondary" data-nav href="' + href(page, 'import') + '">Import CSV</a><a class="secondary" href="' + endpoint('register') + '">Registru CSV</a>' : '')
        + (page === 'payroll' ? '<a class="secondary" data-nav href="' + href(page, 'estimate') + '">Simulează costul · Opțional</a>' : '')
        + (page === 'purchases' ? '<a class="secondary" data-nav href="' + href(page, 'new') + '?bon=1">＋ Bon fiscal</a>' : '')
        + '<a data-nav class="primary" href="' + href(page, 'new') + '">＋ ' + singular + '</a></div></header>' + (['employees','payroll'].includes(page) ? payrollGuide(true) : explainer(page)) + (page === 'invoices' && rows.length ? '<section class="card invoice-overview" id="invoice-overview">' + invoiceSummary() + '</section>' : '') + '<section class="card">'
        + (rows.length ? '<div class="list-tools"><input class="search" id="filter" type="search" placeholder="Caută în listă  ( / )" aria-label="Caută în listă">'
            + (page === 'invoices' ? '<div class="chips" role="group" aria-label="Filtrează facturile">' + [['all','Toate'],['Ciornă','Ciorne'],['open','De încasat'],['Restantă','Restante'],['Încasată','Încasate']]
                .map(([value,label],index) => '<button type="button" class="chip" data-action="chip" data-filter="' + value + '" aria-pressed="' + (index === 0) + '">' + label
                    + ' <span>' + (value === 'all' ? rows.length : rows.filter(row => invoiceChip(row,value)).length) + '</span></button>').join('') + '</div>' : '')
            + (page === 'transactions' && rows.some(missingCategory) ? '<div class="chips" role="group" aria-label="Filtrează tranzacțiile">' + [['all','Toate',rows.length],['uncategorised','Plăți fără categorie',rows.filter(missingCategory).length]]
                .map(([value,label,count],index) => '<button type="button" class="chip" data-action="chip" data-filter="' + value + '" aria-pressed="' + (index === 0) + '">' + label + ' <span>' + count + '</span></button>').join('') + '</div>' : '')
            + '</div><div id="list">' + table(page === 'invoices' ? rows.filter(inInvoicePeriod) : rows, page) + '</div>'
            + (page === 'invoices' ? '<p id="list-totals" class="list-totals">' + invoiceTotals(rows.filter(inInvoicePeriod)) + '</p>' : '')
        : '<div class="empty"><h2>Nicio înregistrare</h2><p class="muted">Adaugă prima înregistrare pentru a începe.</p><a data-nav class="primary" href="' + href(page, 'new') + '">＋ ' + singular + '</a></div>') + '</section>';
}

const relation = {client:'clients',supplier:'suppliers',employee:'employees',vehicle:'vehicles',invoice:'invoices',purchase:'purchases'};

// ---------- Purchases and their payments ----------
// Only payments (Plată) count as deductible expenses; a purchase is the supporting document.
function purchasePayments(purchase) {
    return data.rows.filter(item => item.kind === 'transactions' && item.type === 'Plată' && item.purchase === purchase.id);
}

function purchaseState(purchase) {
    const payments = purchasePayments(purchase);
    const paid = payments.reduce((sum,item) => sum + (item.currency === purchase.currency ? Number(item.amount) : Number(item.ron || 0) / Number(purchase.rate || 1)),0);
    const left = Math.max(0,Number(purchase.amount || 0) - paid);
    return {payments, paid, left, state:!payments.length ? 'Neplătită' : left > 0.005 ? 'Plătită parțial' : 'Plătită'};
}

// Link to a new payment for (the rest of) a purchase.
function purchasePaymentLink(purchase, amount) {
    return href('transactions','new') + '?' + new URLSearchParams(Object.fromEntries(Object.entries({type:'Plată', purchase:purchase.id, title:purchase.title,
        amount:Number(amount).toFixed(2), currency:purchase.currency, reference:purchase.reference || '', category:purchase.category || '', deductible:purchase.deductible || ''}).filter(([,value]) => value !== '')));
}

const BON_TYPES = [['Carburant','Combustibil'], ['Service, piese, ITP, RCA','Întreținere auto'], ['Parcare, rovinietă','Parcare, rovinietă, taxe auto'], ['Altceva','']];

// iPhone photos are often HEIC (and some Android ones HEIF). Safari can open them, other browsers cannot, and the server
// keeps JPEG and PNG: they are turned into JPEG here. Where the browser cannot open them, the server tries (Imagick).
const isHeic = file => file instanceof Blob && (/^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || ''));

async function openImage(file) {
    try { return await createImageBitmap(file); }
    catch {
        const url = URL.createObjectURL(file), image = new Image();
        try { image.src = url; await image.decode(); return image; }
        finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    }
}

async function uploadable(file) {
    if (!isHeic(file)) return file;
    // Never longer than 15 seconds: the original then goes to the server as it is.
    return Promise.race([heicToJpeg(file), new Promise(resolve => setTimeout(() => resolve(file), 15000))]);
}

async function heicToJpeg(file) {
    try {
        const image = await openImage(file), width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
        const scale = Math.min(1, 4000 / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.9));
        return blob ? new File([blob], file.name.replace(/\.hei[cf]$/i,'') + '.jpg', {type:'image/jpeg'}) : file;
    } catch { return file; }
}

// A photo of a receipt read by the AI assistant: the form is filled in and the photo attached; the owner checks and saves.
async function shrinkPhoto(file, size = 1600) {
    const image = await openImage(file), width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const scale = Math.min(1, size / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',0.85);
}

async function readReceipt(form, input) {
    const file = input.files[0], status = q('[data-receipt-status]',form);
    if (!file) return;
    const button = input.closest('label');
    button.classList.add('is-busy');
    status.textContent = 'Citesc bonul… durează câteva secunde.';
    try {
        const image = await shrinkPhoto(file).catch(() => { throw new Error(isHeic(file) ? 'Poza e în format HEIC, pe care acest browser nu îl poate deschide. Deschide aplicația în Safari sau trimite poza ca JPEG.' : 'Poza nu a putut fi deschisă. Încearcă JPEG sau PNG.'); });
        const {receipt} = await api('receipt-read',{image, categories:expenseCategories.map(([name]) => name)});
        const set = (name, value) => { if (value && form.elements[name]) { form.elements[name].value = value; form.elements[name].dispatchEvent(new Event('input',{bubbles:true})); } };
        set('date',receipt.date);
        set('amount',receipt.amount);
        set('reference',receipt.reference);
        if (receipt.currency && form.elements.currency) { form.elements.currency.value = receipt.currency; form.elements.currency.dispatchEvent(new Event('change',{bubbles:true})); }
        if (receipt.title) set('title',receipt.title + (receipt.liters ? ' · ' + receipt.liters.replace('.',',') + ' l' : ''));
        if (receipt.supplier_id && form.elements.supplier) { setPicker(form.elements.supplier,receipt.supplier_id,data.rows.find(row => row.id === receipt.supplier_id)?.title || receipt.supplier); form.elements.supplier.dispatchEvent(new Event('change',{bubbles:true})); }
        if (receipt.category && form.elements.category) {
            form.elements.category.value = receipt.category;
            form.elements.category.dispatchEvent(new Event('change',{bubbles:true}));
            form.querySelectorAll('[data-bon-category]').forEach(chip => chip.setAttribute('aria-pressed',String(chip.dataset.bonCategory === receipt.category)));
        }
        // The photo goes with the purchase, as if chosen by hand.
        if (form.elements.document && typeof DataTransfer === 'function') { const files = new DataTransfer(); files.items.add(file); form.elements.document.files = files.files; }
        const newSupplier = !receipt.supplier_id && receipt.supplier;
        status.innerHTML = '<strong>✓ Am completat ce am citit.</strong> Verifică datele cu bonul înainte să salvezi.'
            + (newSupplier ? '<br>Furnizor nou: <strong>' + esc(receipt.supplier) + '</strong>' + (receipt.supplier_taxid ? ' (' + esc(receipt.supplier_taxid) + ')' : '')
                + ' <button type="button" class="text-button" data-receipt-supplier>＋ Adaugă-l</button>' : '')
            + receipt.warnings.map(text => '<br><span class="receipt-warning">⚠ ' + esc(text) + '</span>').join('');
        q('[data-receipt-supplier]',status)?.addEventListener('click',async event => {
            event.target.disabled = true;
            try {
                const {record} = await api('save',{kind:'suppliers', title:receipt.supplier, taxid:receipt.supplier_taxid, country:'RO', category:receipt.category});
                data.rows.push(record);
                setPicker(form.elements.supplier,record.id,record.title);
                event.target.replaceWith(document.createTextNode('✓ adăugat'));
            } catch (failure) { event.target.disabled = false; toast(failure.message,'error'); }
        });
    } catch (failure) {
        status.textContent = failure.message;
    } finally {
        button.classList.remove('is-busy');
        input.value = '';
    }
}

// The payment part of the purchase form: the payments already recorded, or the "paid" checkbox.
function purchasePaySection(row, bon) {
    const state = row.id ? purchaseState(row) : null;
    if (state?.payments.length) {
        return '<div class="profile-section" id="purchase-payments"><h3>Plată ' + badge(state.state) + '</h3><ul class="plain-list">'
            + state.payments.map(item => '<li><a data-nav href="' + href('transactions',item.id) + '">' + esc(item.date + ' · ' + format(item.amount) + ' ' + item.currency + ' · ' + item.method) + '</a>'
                + ' · ' + esc(Number(item.deductible) + '% deductibil') + '</li>').join('') + '</ul>'
            + (state.left > 0.005 ? '<p><a class="secondary" data-nav href="' + purchasePaymentLink(row,state.left) + '">Înregistrează restul plății (' + esc(format(state.left) + ' ' + row.currency) + ')</a></p>' : '') + '</div>';
    }
    return '<div class="profile-section purchase-pay"><label class="check"><input type="checkbox" name="paid" value="1"' + (bon ? ' checked' : '') + '> Am plătit-o: înregistrează plata, ca să intre la cheltuieli deductibile</label>'
        + '<div class="fields" data-pay-fields' + (bon ? '' : ' hidden') + '>' + field('pay_date','Data plății',row.date || data.today,'date')
        + select('pay_method','Mijloc de plată',['Bancă','Numerar'],'Bancă') + '</div>'
        + '<p class="form-help">Plata preia categoria și procentul deductibil de mai sus. Dacă importi extrasul bancar, plata nu se mai adaugă a doua oară.</p></div>';
}

const regionNames = new Intl.DisplayNames([uiLang], {type:'region'});
let pickerSequence = 0;

function countryPicker(value) {
    const label = /^[A-Z]{2}$/.test(value) ? regionNames.of(value) : value;
    return searchPicker('country','Țară','countries',value,label);
}

// Choices for a searchable select, from the data already loaded in the browser.
function pickerOptions(kind) {
    const byTitle = (a,b) => String(a.label).localeCompare(String(b.label),'ro');
    if (kind === 'countries') {
        // The names come in Romanian; in another interface language the browser names them.
        const name = id => { try { return uiLang === 'ro' ? '' : regionNames.of(id); } catch { return ''; } };
        const countries = (data.countries || []).map(({id,label}) => ({id,label:name(id) || label})).sort(uiLang === 'ro' ? () => 0 : byTitle);
        return [...countries.filter(item => item.id === 'RO'), ...countries.filter(item => item.id !== 'RO')];
    }
    if (kind === 'cor') {
        // Occupations (COR): the value is the text the documents use, „programator · 251202”.
        // The English title of the ISCO-08 group (the first four digits) is shown, and its examples are searchable too.
        return (corList || []).map(([code,name]) => {
            const [english = '', examples = ''] = iscoGroups?.[code.slice(0,4)] || [];
            return {id:name + ' · ' + code, label:name, detail:code + (english ? ' · ' + english : ''), search:examples};
        }).sort(byTitle);
    }
    if (kind === 'series') {
        const codes = [...data.rows.filter(row => row.kind === 'series').map(row => row.title), 'PFA',
            ...data.rows.filter(row => row.kind === 'invoices' && row.series).map(row => row.series)];
        return [...new Set(codes.map(code => String(code).trim()).filter(Boolean))].map(code => ({id:code, label:code}));
    }
    const rows = data.rows.filter(row => row.kind === kind);
    if (kind === 'purchases' || kind === 'invoices') {
        return rows.sort((a,b) => String(b.date || '').localeCompare(String(a.date || ''))).map(row => ({id:row.id, label:row.title,
            detail:[kind === 'invoices' ? clientName(row) : row.reference, row.date, (row.amount ?? row.total ?? '') + ' ' + (row.currency || '')].map(value => String(value ?? '').trim()).filter(Boolean).join(' · ')}));
    }
    return rows.map(row => ({id:row.id, label:row.title, detail:kind === 'products' ? row.title_en || '' : row.taxid || row.registration || row.type || ''})).sort(byTitle);
}

// The Romanian classification of occupations (COR), from the official list of the Ministry of Labour; loaded only when a form needs it.
// The English names come from ILO's ISCO-08, on which COR is built: {"2512":["Software Developers","Programmer analyst; …"]}.
let corList = null, iscoGroups = null;
const loadCor = () => {
    if (corList) return Promise.resolve(corList);
    const version = '?v=' + encodeURIComponent(data?.app?.version || '');
    return Promise.all([fetch(appBase + 'assets/cor.json' + version).then(response => response.json()),
        fetch(appBase + 'assets/isco.json' + version).then(response => response.json()).catch(() => ({}))])
        .then(([list,groups]) => { iscoGroups = groups; return (corList = list); });
};

// Fills the COR selects already on the page once the list has arrived, keeping what was chosen.
function fillCorSelects() {
    document.querySelectorAll('select[data-kind=cor]').forEach(select => {
        const value = select.value, label = select.selectedOptions[0]?.textContent || value;
        const options = pickerOptions('cor');
        if (value && !options.some(option => option.id === value)) options.unshift({id:value, label});
        select.innerHTML = '<option value="">Alege</option>' + options.map(pickerOption(value)).join('');
    });
}

const pickerText = option => option.label + (option.detail && option.detail !== option.label ? ' · ' + option.detail : '');
// One <option>; extra words to search by (not shown) go in data-search.
const pickerOption = value => option => '<option value="' + esc(option.id) + '"' + (option.id === value ? ' selected' : '') + (option.search ? ' data-search="' + esc(option.search) + '"' : '') + '>' + esc(pickerText(option)) + '</option>';

function pickerSelect(name, kind, value = '', selected = '', attributes = '') {
    const options = pickerOptions(kind);
    // Keep a value that is no longer in the list (a deleted client, an old series) instead of losing it.
    if (value && !options.some(option => option.id === value)) options.unshift({id:value, label:selected || value});
    return '<select' + (name ? ' name="' + esc(name) + '"' : '') + ' data-kind="' + esc(kind) + '"' + attributes + '><option value="">' + (kind === 'products' ? '— Fără nomenclator —' : 'Alege') + '</option>'
        + options.map(pickerOption(value)).join('') + '</select>';
}

function searchPicker(key, label, kind, value = '', selected = '') {
    return '<label class="field picker-field" data-lookup="' + esc(kind) + '"><span>' + esc(label) + '</span>' + pickerSelect(key,kind,value,selected) + '</label>';
}

// Sets a picker's value from code (a record created in a dialog, an automatic match) and notifies listeners.
function setPicker(control, id, label = id) {
    if (!control) return;
    if (id && !Array.from(control.options).some(option => option.value === id)) control.add(new Option(label,id));
    control.value = id;
    control.dispatchEvent(new Event('change',{bubbles:true}));
}

// Invoice line: free-text description, plus an optional pick from the catalog that fills the line.
function linePicker(line) {
    const title = lookupNormalize(String(line.title || '').trim());
    const product = title ? data.rows.find(row => row.kind === 'products' && lookupNormalize(String(row.title).trim()) === title)?.id || '' : '';
    return '<div class="line-title-row"><label class="field picker-field" data-lookup="products"><span>Din nomenclator · Opțional</span>' + pickerSelect('','products',product,line.title,' data-product') + '</label>'
        + '<label class="field"><span>Descriere (română)</span><input name="title" value="' + esc(line.title || '') + '" placeholder="Scrie descrierea sau alege din nomenclator"></label></div>';
}

const counties = {AB:'Alba',AG:'Argeș',AR:'Arad',B:'București',BC:'Bacău',BH:'Bihor',BN:'Bistrița-Năsăud',BR:'Brăila',BT:'Botoșani',BV:'Brașov',BZ:'Buzău',CJ:'Cluj',CL:'Călărași',CS:'Caraș-Severin',CT:'Constanța',CV:'Covasna',DB:'Dâmbovița',DJ:'Dolj',GJ:'Gorj',GL:'Galați',GR:'Giurgiu',HD:'Hunedoara',HR:'Harghita',IF:'Ilfov',IL:'Ialomița',IS:'Iași',MH:'Mehedinți',MM:'Maramureș',MS:'Mureș',NT:'Neamț',OT:'Olt',PH:'Prahova',SB:'Sibiu',SJ:'Sălaj',SM:'Satu Mare',SV:'Suceava',TL:'Tulcea',TM:'Timiș',TR:'Teleorman',VL:'Vâlcea',VN:'Vrancea',VS:'Vaslui'};

function countySelect(label, value) {
    return '<label class="field"><span>' + esc(label) + '</span><select name="county"><option value="">Alege</option>'
        + Object.entries(counties).sort((a,b) => a[1].localeCompare(b[1],'ro')).map(([code,name]) => '<option value="' + code + '"' + (code === value ? ' selected' : '') + '>' + esc(name) + '</option>').join('')
        + '</select></label>';
}

function clientFields(row) {
    const type = row.type || '';
    return '<div class="client-fields"><fieldset><legend>Identificare</legend><div class="fields">'
        + select('type','Tip client',['Firmă','Persoană fizică'],type)
        + field('title',type === 'Firmă' ? 'Denumire firmă' : 'Nume / denumire',row.title,'text',true)
        + field('taxid','Cod fiscal (CUI, NIP, NIF, EIN, Company No) · Opțional',row.taxid)
        + field('vat_code','Cod TVA UE, cu prefix (ex. LT100014934011) · doar clienți din alte state UE',row.vat_code)
        + '<div class="field company-lookup">' + button('🔎 Completează din ANAF / VIES','company-lookup') + '</div>'
        + '</div><p class="company-status" role="status"></p>' + viesBlock(row) + '</fieldset><fieldset><legend>Adresă și contact</legend>'
        + countryPicker(row.id ? row.country || '' : 'RO')
        + '<div class="fields">' + field('address','Stradă și număr · Opțional',row.address)
        + field('city','Localitate (pentru București: Sector 1–6) · Opțional',row.city)
        + countySelect('Județ (doar România) · Opțional',row.county || '')
        + field('email','E-mail · Opțional',row.email,'email') + '</div><p class="form-help">Pentru e-Factura sunt necesare adresa, localitatea și, la clienții din România, județul.</p></fieldset></div>';
}

// The VIES status of a saved client, with the proof of the last check.
function viesBlock(row) {
    if (!row.id || !row.vies_status) return '';
    const proof = row.vies_proof || {};
    const tone = {valid:'paid', invalid:'required', neverificat:'pending'}[row.vies_status] || '';
    const when = value => value ? new Intl.DateTimeFormat(uiLocale,{dateStyle:'medium', timeStyle:'short'}).format(new Date(value)) : '';
    return '<div class="vies-status"><p><span class="badge ' + tone + '">' + esc(viesNames[row.vies_status] || row.vies_status) + '</span>'
        + (row.vat_code ? ' <strong>' + esc(row.vat_code) + '</strong>' : '')
        + (row.vies_checked_at ? ' · verificat ' + esc(when(row.vies_checked_at)) : '') + (proof.request_id ? ' · nr. consultare <strong>' + esc(proof.request_id) + '</strong>' : '') + '</p>'
        + (proof.name ? '<p class="muted small">VIES: ' + esc(proof.name) + (proof.address ? ' · ' + esc(proof.address) : '') + (proof.request_date ? ' · ' + esc(when(proof.request_date)) : '') + '</p>' : '')
        + (proof.note ? '<p class="muted small">' + esc(proof.note) + '</p>' : '')
        + (viesEu(String(row.country || '').toUpperCase()) && row.vat_code ? button('✓ Verifică în VIES','vies-check') : '') + '</div>';
}

function bindClientForm(form) {
    const type = form.elements.type;
    const setNameLabel = () => {
        q('[name=title]',form).closest('label').querySelector('span').textContent = {
            'Firmă':'Denumire firmă', 'Persoană fizică':'Nume și prenume',
        }[type.value] || 'Nume / denumire';
        q('[name=title]',form).closest('label').querySelector('span').insertAdjacentHTML('beforeend',' <small class="required-mark">Obligatoriu</small>');
    };
    setNameLabel();
    type.addEventListener('change',setNameLabel);
    form.addEventListener('click',async event => {
        const trigger = event.target.closest('[data-action=company-lookup]');
        if (trigger) lookupCompany(form, trigger);
        const check = event.target.closest('[data-action=vies-check]');
        if (!check) return;
        const saved = data.rows.find(row => row.id === route().id);
        const typed = euVatCode(String(form.elements.country?.value || saved?.country || '').toUpperCase(), form.elements.vat_code.value);
        if (!saved || typed !== String(saved.vat_code || '') || String(form.elements.country?.value || '').toUpperCase() !== String(saved.country || '').toUpperCase()) {
            error('Salvează întâi clientul cu noul cod TVA UE, apoi verifică-l.',form); return;
        }
        check.disabled = true;
        try {
            const {record} = await api('vies-check',{id:saved.id});
            data.rows = data.rows.map(row => row.id === record.id ? record : row);
            render();
            toast(record.vies_status === 'valid' ? 'Cod TVA valid în VIES' : 'Codul nu este valid în VIES', record.vies_status === 'valid' ? undefined : 'error');
        } catch (failure) { check.disabled = false; error(failure.message,form); }
    });

}

// Common expense categories: the deductible share usually applied, why, and words that recognise them
// in the explanation or the supplier's name. A recommendation, to be checked case by case.
const expenseCategories = [
    ['Software și abonamente',100,'Servicii folosite pentru activitate: deductibile integral.',['software','abonament','licenta','hosting','domeniu','google','microsoft','adobe','github','jetbrains','figma','notion','openai','anthropic','slack','zoom','dropbox','hostinger','hetzner','digitalocean','cloudflare','aws','apple.com','canva']],
    ['Telefon și internet',100,'Abonamentul folosit pentru activitate: deductibil integral (proporțional, dacă îl folosești și personal).',['orange','vodafone','telekom','digi','rcs','rds','internet','telefon']],
    ['Comisioane bancare',100,'Costul contului folosit pentru activitate: deductibil integral.',['comision','commission','fee','taxa administrare']],
    ['Contabilitate și consultanță',100,'Servicii profesionale pentru activitate: deductibile integral.',['contabil','contabilitate','consultanta','avocat','expert','audit','notar']],
    ['Marketing și reclamă',100,'Promovarea activității: deductibilă integral.',['reclama','marketing','ads','facebook','meta platforms','linkedin','publicitate','tipografie']],
    ['Chirie birou / coworking',100,'Spațiu folosit pentru activitate: deductibil integral.',['chirie','coworking','birou']],
    ['Utilități',100,'Integral pentru un spațiu folosit doar pentru activitate; dacă lucrezi de acasă, doar partea aferentă suprafeței folosite.',['enel','engie','electrica','eon','e.on','hidroelectrica','apa nova','gaz','energie','curent']],
    ['Formare profesională',100,'Cursuri și cărți legate de activitate: deductibile integral.',['curs','training','udemy','coursera','conferinta','carte','carti','carturesti','elefant']],
    ['Rechizite și consumabile',100,'Consumabile pentru activitate: deductibile integral.',['papetarie','rechizite','toner','hartie','cartus']],
    ['Echipamente sub 2.500 lei',100,'Obiect de inventar sub 2.500 lei: se deduce integral, direct.',['laptop','monitor','tastatura','mouse','telefon mobil','imprimanta','casti','tableta','computer','calculator']],
    ['Transport și deplasări',100,'Deplasări în interes de serviciu: deductibile integral.',['uber','bolt','taxi','cfr','tarom','wizz','ryanair','bilet','metrorex','stb','flixbus']],
    ['Protocol',100,'Mese, tratații și cadouri pentru clienți și parteneri de afaceri: deductibile până la un plafon anual (vezi Taxe anuale). Notează cu cine și în ce scop.',['protocol']],
    ['Abonament sport',100,'Sală, piscină, fitness, cu factura pe PFA: deductibil până la un plafon anual (vezi Taxe anuale).',['abonament sala','fitness','gym','world class','18gym','piscina','abonament sport','7card']],
    ['Abonament medical',100,'Abonament la clinică sau asigurare voluntară de sănătate: deductibil până la un plafon anual (vezi Taxe anuale).',['regina maria','medlife','sanador','medicover','abonament medical','asigurare de sanatate','asigurare medicala']],
    ['Pensie facultativă',100,'Contribuții la pilonul III: deductibile până la un plafon anual (vezi Taxe anuale).',['pensie facultativa','pilon iii','pilonul iii','pensii facultative']],
    ['Cazare',100,'Cazare în deplasări de serviciu: deductibilă integral.',['booking','airbnb','hotel','cazare','pensiune']],
    ['Combustibil',50,'Mașina folosită și în scop personal: deducerea e limitată la 50%. 100% doar dacă o folosești exclusiv pentru activitate (cu foi de parcurs).',['omv','petrom','mol ','rompetrol','lukoil','socar','gazprom','benzina','motorina','carburant','combustibil','fuel','diesel','gpl']],
    ['Întreținere auto',50,'Mașina folosită și în scop personal: deducerea e limitată la 50%.',['service','anvelope','vulcanizare','itp','rca','casco','spalatorie','piese auto','revizie','ulei motor','autonom','dacia service']],
    ['Parcare, rovinietă, taxe auto',50,'Costuri ale mașinii folosite și în scop personal: deducerea e limitată la 50%.',['parcare','parking','rovinieta','peaj','taxa pod']],
    ['Mijloace fixe',0,'Peste 2.500 lei și folosit mai mult de un an: nu se deduce direct, ci prin amortizare (adaugă-l la Mijloace fixe).',[]],
    ['Taxe locale, avize, cotizații profesionale',100,'Taxe și cotizații legate de activitate: deductibile integral.',['taxa','impozit cladire','aviz','cotizatie','onrc','primaria']],
    ['Personale (nedeductibile)',0,'Cheltuieli care nu țin de activitate: nu se deduc.',['personal']],
];
const EQUIPMENT_LIMIT = 2500;

// Recommended category and deductible share for an expense: what you saved for the supplier, else words in the
// explanation or supplier name, else the category already chosen. Returns null when there is nothing to suggest.
function recommendDeductible({title = '', supplier = null, category = '', ron = 0}) {
    if (supplier && supplier.deductible !== undefined && supplier.deductible !== '') {
        return {category:supplier.category || category, deductible:String(Number(supplier.deductible)), reason:'Ce ai salvat pentru ' + supplier.title + '.'};
    }
    let found = expenseCategories.find(([name]) => name === category);
    if (!found) {
        // Words match at the start of a word: "fee" finds "fees", not "coffee"; "mol " only the whole word.
        const words = value => ' ' + lookupNormalize(value).replace(/[^a-z0-9]+/g,' ').trim() + ' ';
        const text = words(title + ' ' + (supplier?.title || ''));
        // The longest word found wins: „abonament sala” (sport) before „abonament” (software).
        const match = word => text.includes(word.endsWith(' ') ? words(word) : words(word).trimEnd());
        const length = ([, , , list]) => Math.max(0, ...list.filter(match).map(word => word.trim().length));
        found = expenseCategories.reduce((best,item) => length(item) > (best ? length(best) : 0) ? item : best, undefined);
    }
    if (!found) return null;
    // Equipment over the limit is a fixed asset: depreciated, not deducted at once.
    if (found[0] === 'Echipamente sub 2.500 lei' && ron >= EQUIPMENT_LIMIT) found = expenseCategories.find(([name]) => name === 'Mijloace fixe');
    return {category:found[0], deductible:String(found[1]), reason:found[2]};
}

function bindFinancialForm(form, page, row) {
    if (!['transactions','purchases'].includes(page)) return;
    const currency = form.elements.currency;
    const rate = form.elements.rate;
    const amount = form.elements.amount;
    const deductible = form.elements.deductible;
    if (!row.id) {
        // Keep values prefilled from the link (e.g. an e-Factura invoice); otherwise RON and today.
        currency.value = row.currency || 'RON';
        form.elements.date.value = row.date || data.today;
    }
    currency.placeholder = 'Ex.: RON sau EUR';
    amount.placeholder = 'Ex.: 125.50';
    rate.placeholder = 'Ex.: 4.9700';
    // Category: a searchable list of the usual categories, plus any you used before.
    if (form.elements.category && !(form.elements.category instanceof HTMLSelectElement)) {
        const current = form.elements.category.value;
        const shares = Object.fromEntries(expenseCategories.map(([name,share]) => [name,share]));
        const names = [...new Set([...expenseCategories.map(([name]) => name), 'Venituri',
            ...data.rows.filter(item => ['transactions','purchases'].includes(item.kind) && item.category).map(item => String(item.category).trim()), current].filter(Boolean))];
        form.elements.category.outerHTML = '<select name="category"><option value="">Fără categorie</option>' + names.map(name => '<option value="' + esc(name) + '"' + (name === current ? ' selected' : '') + '>'
            + esc(name + (name in shares ? ' · ' + shares[name] + '% deductibil' : '')) + '</option>').join('') + '</select>';
    }
    const category = form.elements.category;
    if (deductible) {
        deductible.placeholder = 'Ex.: 50';
        const helpId = 'field-help-' + ++pickerSequence;
        deductible.closest('.field').insertAdjacentHTML('beforeend','<small id="' + helpId + '" class="field-help">Procentul cheltuielii deductibile pentru activitatea PFA. Dacă este necompletat, se înregistrează 0%.</small>'
            + '<small class="field-help deductible-hint" aria-live="polite"></small>');
        deductible.setAttribute('aria-describedby',helpId);
        // Recommendation: from the supplier, the words in the explanation, or the category. Applied while
        // the fields are empty or still hold an earlier recommendation; a value you type yourself stays.
        const hint = q('.deductible-hint',deductible.closest('.field'));
        let applied = {category:'', deductible:''};
        const recommend = event => {
            if (page === 'transactions' && form.elements.type?.value === 'Încasare') { hint.textContent = ''; return; }
            const supplierId = form.elements.supplier?.value
                || data.rows.find(item => item.kind === 'purchases' && item.id === form.elements.purchase?.value)?.supplier;
            const supplier = data.rows.find(item => item.kind === 'suppliers' && item.id === supplierId) || null;
            const chosen = event?.target === category ? category.value : (category.value === applied.category ? '' : category.value);
            const ron = Number(amount.value || 0) * (currency.value.trim().toUpperCase() === 'RON' || !currency.value.trim() ? 1 : Number(rate.value || 0));
            const advice = recommendDeductible({title:form.elements.title?.value || '', supplier:event?.target === category ? null : supplier, category:chosen, ron});
            if (!advice) { hint.textContent = ''; return; }
            if (!category.value.trim() || category.value === applied.category) category.value = advice.category;
            if (!deductible.value.trim() || deductible.value === applied.deductible) {
                deductible.value = advice.deductible;
                deductible.dispatchEvent(new Event('input',{bubbles:true}));
            }
            applied = {category:advice.category, deductible:advice.deductible};
            hint.textContent = 'Recomandat: ' + advice.deductible + '% · ' + advice.category + '. ' + advice.reason;
        };
        const sources = [form.elements.title, category, amount, currency, rate, form.elements.type, form.elements.supplier, form.elements.purchase].filter(Boolean);
        sources.forEach(control => control.addEventListener('change',recommend));
        form.elements.title?.addEventListener('input',recommend);
        if (!row.id || !deductible.value) recommend();
    }
    const decimal = /^-?\d{1,12}(?:\.\d{1,8})?$/;
    const controls = [amount,rate,currency,...(deductible ? [deductible] : [])];
    function validate(control, show = false) {
        let message = '';
        const value = control.value.trim();
        if (control === currency && value && !/^[a-zA-Z]{3}$/.test(value)) message = 'Introdu codul monedei din 3 litere, de exemplu EUR.';
        if (control === amount && value && (!decimal.test(value) || Number(value) < 0.005)) message = 'Introdu o sumă pozitivă, cu punct pentru zecimale, de exemplu 125.50.';
        if (control === rate && !rate.closest('.field').hidden && value && (!decimal.test(value) || Number(value) < 0.00005)) message = 'Introdu un curs pozitiv, cu punct pentru zecimale.';
        if (control === deductible && value && (!decimal.test(value) || Number(value) < 0 || Number(value) > 100)) message = 'Introdu un procent între 0 și 100.';
        control.setCustomValidity(message);
        const wrapper = control.closest('.field');
        let feedback = q('.field-error',wrapper);
        if (!feedback) {
            feedback = document.createElement('small');
            feedback.className = 'field-error';
            feedback.id = 'field-error-' + ++pickerSequence;
            wrapper.append(feedback);
            control.setAttribute('aria-describedby',[control.getAttribute('aria-describedby'),feedback.id].filter(Boolean).join(' '));
        }
        if (show) control.dataset.validated = 'true';
        const visibleMessage = control.dataset.validated && !control.validity.valid ? (message || (control.validity.valueMissing ? 'Completează acest câmp.' : control.validationMessage)) : '';
        feedback.textContent = visibleMessage;
        if (visibleMessage) control.setAttribute('aria-invalid','true');
        else control.removeAttribute('aria-invalid');
    }
    function updateCurrency() {
        const foreign = currency.value.trim() !== '' && currency.value.trim().toUpperCase() !== 'RON';
        rate.closest('.field').hidden = !foreign;
        rate.required = foreign;
        validate(rate);
    }
    controls.forEach(control => {
        control.addEventListener('input',() => { if (control === currency) updateCurrency(); validate(control); });
        control.addEventListener('blur',() => validate(control,true));
        control.addEventListener('invalid',() => { control.closest('details')?.setAttribute('open',''); validate(control,true); });
    });
    updateCurrency();
}

const formGuides = {
    reminders: 'Scrie ce ai de făcut și când. Pentru o factură care se repetă (reînnoirea unui domeniu, un abonament), alege clientul și factura de copiat: la termen, butonul din „De făcut” o pregătește.',
    clients: 'Introdu numele clientului. Alege tipul și completează datele de identificare și contact dacă le ai.',
    suppliers: 'Introdu denumirea furnizorului. Completează datele fiscale și adresa dacă le ai; pentru țară folosește codul ISO, de exemplu RO.',
    products: 'Introdu denumirea în română și, pentru facturi bilingve, în engleză. Descrierile apar sub denumire pe factură. Data viitoare alegi serviciul din listă și se completează totul automat.',
    series: 'Introdu un cod din litere, cifre sau cratime. Primul număr este 1 dacă îl lași necompletat.',
    transactions: 'Introdu explicația, data, tipul, valoarea pozitivă și mijlocul de plată. Pentru altă monedă decât RON, completează și cursul în lei.',
    purchases: 'Introdu explicația, data facturii și valoarea pozitivă. Pentru altă monedă decât RON, completează și cursul în lei.',
    assets: 'Introdu echipamentul, data de la care îl folosești, valoarea de intrare și durata în luni. Planul de amortizare se calculează automat.',
    inventory: 'Introdu articolul și completează data, tipul mișcării și cantitatea. Adaugă documentul și valoarea, dacă sunt relevante.',
    vehicles: 'Introdu numele vehiculului și completează datele de identificare și dreptul de folosință.',
    trips: 'Introdu scopul deplasării, apoi alege vehiculul și completează data, traseul și kilometrii.',
    employees: 'Datele din contractul de muncă. După salvare apar pașii de angajare, cu termene (REGES cel târziu cu o zi înainte de prima zi), și cât te costă salariul lunar.',
    payroll: 'Un stat de plată = salariul unui angajat pentru o lună. Alege angajatul și luna, scrie brutul și apasă „Calculează din brut”: CAS, CASS, impozitul și CAM se completează după cotele obișnuite. Dacă ai statul de la contabil, trece sumele lui. Câmpurile goale sunt zero.',
    filings: 'Introdu denumirea declarației și completează formularul, perioada, termenul și starea cunoscută. Înregistrează separat suma plătită.',
    calendar: 'Introdu sarcina, apoi completează termenul, aplicabilitatea și starea, dacă sunt cunoscute.',
};
const optionalFields = {
    transactions: ['invoice','deductible','reference','category'],
    purchases: [],
    inventory: ['reference','amount'],
    vehicles: ['owner','reference','consumption'],
    assets: ['reference','body'],
    trips: ['client','reference'],
    reminders: ['invoice','body'],
    employees: ['address'],
    filings: ['amount','paid','reference','body'],
    calendar: ['body','status'],
};
const requiredFields = {
    transactions: ['date','type','amount','method'],
    purchases: ['date','amount'],
    payroll: ['period'],
    assets: ['date','amount','life'],
};

// Catalog item: type, price and currency, then the wording in two tabs (Romanian and English), and how the line looks on an invoice.
function productFields(row) {
    const type = row.type || 'Serviciu';
    const text = (name, label, value, extra = '') => '<label class="field"><span>' + esc(label) + '</span><input name="' + name + '" value="' + esc(value || '') + '"' + extra + '></label>';
    const area = (name, label, value) => '<label class="field wide"><span>' + esc(label) + '</span><textarea name="' + name + '" rows="3">' + esc(value || '') + '</textarea></label>';
    const translate = data.scout?.hasKey && !featureOff('scout') ? '<button type="button" class="text-button" data-product="translate">✨ Tradu cu asistentul</button>' : '';
    return '<div class="product-shared"><fieldset class="type-switch"><legend>Tip</legend>' + [['Serviciu','🛠'],['Produs','📦']].map(([value,icon]) =>
            '<label class="chip-radio"><input type="radio" name="type" value="' + value + '"' + (type === value ? ' checked' : '') + '> ' + icon + ' ' + value + '</label>').join('') + '</fieldset>'
        + '<div class="fields">' + text('price','Preț unitar',row.price,' inputmode="decimal" placeholder="Ex.: 300"') + text('currency','Monedă',row.currency || 'RON',' list="product-currencies" maxlength="3"') + '</div>'
        + '<datalist id="product-currencies">' + ['RON','EUR','USD','GBP','CHF'].map(code => '<option value="' + code + '">').join('') + '</datalist></div>'
        + '<div class="lang-tabs" role="tablist" aria-label="Limba textului">'
        + '<button type="button" role="tab" id="tab-ro" aria-controls="panel-ro" aria-selected="true">🇷🇴 Română</button>'
        + '<button type="button" role="tab" id="tab-en" aria-controls="panel-en" aria-selected="false" tabindex="-1">🇬🇧 English <span class="lang-missing"' + (row.title_en ? ' hidden' : '') + '>lipsește</span></button></div>'
        + '<div class="lang-panel" role="tabpanel" id="panel-ro" aria-labelledby="tab-ro"><div class="fields">' + text('title','Denumire',row.title,' required') + text('unit','Unitate',row.unit,' placeholder="Ex.: lună, oră, buc"')
        + area('description','Descriere detaliată · Opțional',row.description) + '</div></div>'
        + '<div class="lang-panel" role="tabpanel" id="panel-en" aria-labelledby="tab-en" hidden><p class="form-help">Apare pe facturile bilingve, sub textul în română. ' + translate + '</p><div class="fields">'
        + text('title_en','Name',row.title_en,' placeholder="Ex.: Website maintenance"') + text('unit_en','Unit',row.unit_en,' placeholder="Ex.: month, hour, pcs"')
        + area('description_en','Detailed description · Optional',row.description_en) + '</div></div>'
        + '<div class="product-preview"><p class="eyebrow">Așa apare pe factură</p><div data-product-preview aria-live="polite"></div></div>';
}

function bindProductForm(form) {
    const tabs = [...form.querySelectorAll('[role=tab]')];
    const show = tab => {
        tabs.forEach(other => { const on = other === tab; other.setAttribute('aria-selected',String(on)); other.tabIndex = on ? 0 : -1; q('#' + other.getAttribute('aria-controls'),form).hidden = !on; });
    };
    tabs.forEach((tab,index) => {
        tab.addEventListener('click',() => show(tab));
        tab.addEventListener('keydown',event => {
            if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
            const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
            show(next);
            next.focus();
        });
    });
    // A required field in the hidden tab: show that tab, so the browser can point at it.
    form.addEventListener('invalid',event => { const panel = event.target.closest('[role=tabpanel]'); if (panel?.hidden) show(q('#' + panel.getAttribute('aria-labelledby'),form)); },true);
    const preview = () => {
        const value = name => form.elements[name]?.value.trim() || '';
        const both = (ro, en) => esc(ro) + (en ? '<span class="preview-en"> / ' + esc(en) + '</span>' : '');
        const price = Number(value('price').replace(',','.'));
        q('[data-product-preview]',form).innerHTML = '<div class="preview-line"><div><strong>' + both(value('title') || 'Denumirea serviciului', value('title_en')) + '</strong>'
            + (value('description') || value('description_en') ? '<small>' + both(value('description'), value('description_en')) + '</small>' : '') + '</div>'
            + '<div class="num">1 ' + both(value('unit') || 'buc', value('unit_en')) + ' × ' + (price ? format(price) : '—') + ' ' + esc((value('currency') || 'RON').toUpperCase()) + '</div></div>';
        q('.lang-missing',form).hidden = Boolean(value('title_en'));
    };
    form.addEventListener('input',preview);
    preview();
    q('[data-product=translate]',form)?.addEventListener('click',async event => {
        const button = event.currentTarget;
        if (!form.elements.title.value.trim()) { show(tabs[0]); form.elements.title.focus(); return toast('Scrie întâi denumirea în română.','error'); }
        button.disabled = true;
        button.textContent = 'Traduc…';
        try {
            const {translation} = await api('catalog-translate',{title:form.elements.title.value, unit:form.elements.unit.value, description:form.elements.description.value});
            for (const name of ['title_en','unit_en','description_en']) if (translation[name]) form.elements[name].value = translation[name];
            preview();
            toast('Verifică traducerea, apoi salvează');
        } catch (failure) { toast(failure.message,'error'); }
        finally { button.disabled = false; button.textContent = '✨ Tradu cu asistentul'; }
    });
}

// In a reminder: which lines of the chosen invoice to copy (none ticked: the whole invoice).
function reminderLinesField(row) {
    const invoice = data.rows.find(item => item.kind === 'invoices' && item.id === row.invoice);
    const chosen = String(row.lines || '').split(',').filter(Boolean);
    return '<input type="hidden" name="lines" value="' + esc(row.lines || '') + '">' + (invoice?.lines?.length ? '<fieldset class="field wide reminder-pick"><legend>Ce linii copiez · fără bifă, toată factura</legend>'
        + invoice.lines.map((line,index) => '<label class="check"><input type="checkbox" data-line="' + index + '"' + (chosen.includes(String(index)) ? ' checked' : '') + '> ' + esc(line.title) + '</label>').join('') + '</fieldset>' : '');
}

function bindReminderLines(form) {
    form.addEventListener('change',event => {
        if (event.target.dataset.line !== undefined) form.elements.lines.value = [...form.querySelectorAll('[data-line]:checked')].map(input => input.dataset.line).join(',');
        // Another invoice chosen: its lines are unknown here, so the whole invoice until reopened.
        if (event.target.name === 'invoice') { form.elements.lines.value = ''; q('.reminder-pick',form)?.remove(); }
    });
}

function standardForm(page, row) {
    const [title,singular,fields] = data.modules[page];
    if (page === 'reminders' && !row.id) { row.repeat ||= 'Anual'; row.lead ||= '14'; }
    // A receipt ("＋ Bon fiscal"): fuel by default, paid, 50% deductible from the category.
    if (page === 'purchases' && !row.id && new URLSearchParams(location.search).get('bon') === '1') {
        row.title ||= 'Carburant';
        row.category ||= 'Combustibil';
    }
    const optional = optionalFields[page] || [];
    const control = ([key,label]) => {
        const val = row[key] ?? '';
        const required = key === 'title' || (requiredFields[page] || []).includes(key);
        if (Array.isArray(label)) return select(key,label[0],label.slice(1),val,required);
        if (relation[key]) return related(key,label,relation[key],val);
        if (page === 'employees' && key === 'role') return searchPicker('role','Funcție (ocupație din COR)','cor',val,val);
        if (key === 'body') return '<label class="field wide"><span>' + label + '</span><textarea name="body" rows="' + (page === 'reminders' ? 3 : 10) + '">' + esc(val) + '</textarea></label>';
        if (key === 'lines') return reminderLinesField(row);
        if (['description','description_en'].includes(key)) return '<label class="field wide"><span>' + label + '</span><textarea name="' + key + '" rows="3">' + esc(val) + '</textarea></label>';
        return field(key,label,val,['date','expires'].includes(key) ? 'date' : key === 'period' ? 'month' : 'text',required);
    };
    const entries = Object.entries(fields);
    const controls = page === 'clients' ? clientFields(row) : page === 'products' ? productFields(row) : '<div class="fields">'
        + entries.filter(([key]) => !optional.includes(key)).map(control).join('')
        + (page === 'suppliers' ? '<div class="field company-lookup">' + button('🔎 Completează din ANAF / VIES','company-lookup') + '</div>' : '') + '</div>'
        + (page === 'suppliers' ? '<p class="company-status" role="status"></p>' : '')
        + (optional.length ? '<details class="optional-fields"' + (optional.some(key => row[key]) ? ' open' : '') + '><summary>Detalii suplimentare · Opțional</summary><div class="fields">'
            + entries.filter(([key]) => optional.includes(key)).map(control).join('') + '</div></details>' : '');
    const bon = page === 'purchases' && !row.id && new URLSearchParams(location.search).get('bon') === '1';
    const remember = page === 'purchases' ? '<label class="check"><input type="checkbox" name="save_note" value="1"> Salvează explicația, categoria și procentul la furnizor, pentru achizițiile următoare de la el</label>'
        + purchasePaySection(row, bon)
        + (!row.id ? '<label class="field wide"><span>' + (bon ? 'Poza bonului' : 'Document (factură, bon)') + ' · Opțional</span><input name="document" type="file" accept="image/*,.pdf,.xml,.zip"></label>' : '')
        + (!row.id && /^\d+$/.test(row.efactura_message || '') ? '<input type="hidden" name="efactura_message" value="' + esc(row.efactura_message) + '"><p class="form-help">📎 La salvare, PDF-ul facturii din e-Factura se atașează automat la „Documente atașate”.</p>' : '') : '';
    const bonTypes = bon ? '<div class="chips bon-types" role="group" aria-label="Tipul bonului">' + BON_TYPES.map(([label,category],index) => '<button type="button" class="chip" data-bon-category="' + esc(category)
        + '" data-bon-title="' + esc(category ? label.split(',')[0] : '') + '" aria-pressed="' + (index === 0) + '">' + esc(label) + '</button>').join('') + '</div>' : '';
    return '<a data-nav class="back" href="' + href(page) + '">← ' + title + '</a><header class="page-head"><h1>' + esc(bon ? 'Bon fiscal' : row.title || (page === 'clients' ? 'Client nou' : singular)) + '</h1></header>'
        + (row.id ? (page === 'clients' ? clientHistory(row) : '') : explainer(page)) + '<section class="card"><p class="form-help">' + esc(formGuides[page]) + ' Câmpurile marcate sunt obligatorii.'
        + (['transactions','purchases'].includes(page) ? ' Verifică data propusă; moneda implicită este RON.' : '')
        + (['transactions','purchases','payroll'].includes(page) ? ' Pentru zecimale folosește punctul, de exemplu 125.50.' : '') + '</p><form id="record-form">'
        + (page === 'purchases' && !row.id && data.scout?.hasKey && !featureOff('scout') ? '<div class="receipt-read"><label class="secondary receipt-button">📷 ' + (bon ? 'Fotografiază bonul' : 'Citește din poză')
            + '<input type="file" accept="image/*" capture="environment" data-receipt-photo hidden></label><span class="muted small" data-receipt-status>Asistentul AI citește furnizorul, data și suma și completează formularul. Tu verifici și salvezi.</span></div>' : '')
        + bonTypes + controls + remember + (page === 'payroll' ? '<p class="payroll-fill">' + button('🧮 Calculează din brut','payroll-fill') + ' <span class="muted small">CAS 25%, CASS 10%, impozit 10% și CAM 2,25%, fără deducere personală. Verifică-le cu statul de la contabil.</span></p>' : '') + '<div class="actions">'
        + '<button class="primary">' + (page === 'clients' ? 'Salvează clientul' : 'Salvează') + '</button>'
        + (page === 'purchases' && row.id ? button('Șterge achiziția','delete-purchase','class="danger-text"') : '')
        + (page === 'products' && row.id ? button('Șterge din catalog','delete-product','class="danger-text"') : '')
        + (page === 'clients' ? '<a class="secondary" data-nav href="' + href(page) + '">Anulează</a>' : '')
        + '</div><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section>'
        + (page === 'employees' && row.id ? employeeCostCard(row) + hiring(row) : '')
        + (page === 'payroll' && row.id ? payrollBreakdown(row) : '')
        + (['employees','payroll'].includes(page) && !row.id ? payrollGuide(false) : '')
        + (page === 'assets' && row.id ? depreciationCard(row) : '')
        + (page === 'purchases' && row.id ? efAttachCard(row) : '')
        + (row.id && ['vehicles','clients','employees'].includes(page) ? relatedDocuments(row) : '')
        + (row.id ? attachments(row) : '');
}

// Attach the PDF of a received e-Factura invoice to an existing purchase. The likeliest invoice is preselected:
// same number, same supplier CUI, same amount.
function efAttachCard(row) {
    const received = (data.efacturaMessages || []).filter(m => m.type === 'FACTURA PRIMITA');
    if (!received.length) return '';
    const digits = value => String(value || '').replace(/\D+/g,'');
    const supplierCif = digits(data.rows.find(item => item.kind === 'suppliers' && item.id === row.supplier)?.taxid);
    const score = m => {
        const sm = m.summary || {};
        return (m.id === row.efactura_message ? 8 : 0) + (sm.number && row.reference && sm.number.trim() === row.reference.trim() ? 4 : 0)
            + (supplierCif && digits(sm.supplier_cif || m.cif) === supplierCif ? 2 : 0) + (sm.total && row.amount && Math.abs(Number(sm.total) - Number(row.amount)) < 0.005 ? 1 : 0);
    };
    const ranked = received.map(m => [score(m),m]).sort((a,b) => b[0] - a[0]);
    const attached = (row.attachments || []).some(file => /^efactura-/.test(file.name));
    const label = m => {
        const sm = m.summary || {};
        return [(sm.supplier || 'CIF ' + m.cif) + (sm.number ? ' · ' + sm.number : ''), sm.date, sm.total ? format(sm.total) + ' ' + (sm.currency || '') : ''].filter(Boolean).join(' · ');
    };
    return '<section class="card" id="ef-attach"><h2>Factura din e-Factura</h2>'
        + '<p class="form-help">' + (attached ? 'Factura din e-Factura este deja atașată mai jos. Poți atașa alta dacă ai ales-o greșit.'
            : ranked[0][0] >= 4 ? 'Am găsit factura potrivită după număr. Apasă „Atașează PDF-ul”.' : 'Alege factura primită în SPV care corespunde acestei achiziții.')
        + ' Dacă ANAF nu poate genera PDF-ul, se atașează arhiva ZIP originală.</p>'
        + '<div class="fields"><label class="field wide"><span>Factură primită</span><select name="ef-message">'
        + ranked.map(([points,m],index) => '<option value="' + esc(m.id) + '"' + (index === 0 && points >= 2 ? ' selected' : '') + '>' + esc(label(m)) + (points >= 4 ? ' ✓' : '') + '</option>').join('')
        + '</select></label></div><div class="actions">' + button('📎 Atașează PDF-ul','ef-attach','class="primary"') + '</div><p role="alert"></p></section>';
}

function attachments(row) {
    return '<section class="card" id="attachments"><h2>Documente atașate</h2>' + (row.attachments || []).map(file => '<p><a href="'
        + endpoint('file', {record: row.id, id: file.id}) + '">' + esc(file.name) + '</a> '
        + button('Șterge','detach','class="text-button danger-text" data-file="' + esc(file.id) + '" data-name="' + esc(file.name) + '" aria-label="Șterge ' + esc(file.name) + '"') + '</p>').join('')
        + '<form id="attach"><p class="form-help">Alege un fișier PDF, JPEG, PNG, HEIC (poze de pe iPhone), XML sau ZIP de maximum 10 MB, apoi apasă „Încarcă”.</p><label class="field"><span>Adaugă document</span><input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xml,.zip" required></label><button>Încarcă</button><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section>';
}

function hiring(row) {
    const previousDay = row.date ? new Date(Date.parse(row.date + 'T00:00:00Z') - 86400000).toISOString().slice(0,10) : '';
    const checks = row.checks || {};
    const next = Object.entries(data.hiring).find(([key, [, type]]) => (type === 'Obligatoriu' || checks[key]?.status === 'Obligatoriu') && checks[key]?.status !== 'Finalizat');
    return '<section class="card"><h2>Prima angajare</h2><p class="muted">' + (next ? 'Următorul pas: ' + esc(next[1][0]) : 'Pașii obligatorii confirmați sunt finalizați.') + '</p><div class="steps">'
        + Object.entries(data.hiring).map(([key,[title,type,description,source]], index) => {
            const status = checks[key]?.status;
            const label = status === 'Nu se aplică' ? status : status === 'Obligatoriu' ? status : type;
            const due = key === 'reges' && previousDay ? '<p><strong>Termen: ' + previousDay + '</strong></p>' : '';
            const relatedLink = key === 'model' ? '<a data-nav href="' + href('documents', 'new') + '">Deschide generatorul</a>' : '';
            return '<article class="step"><span class="step-number">' + (index + 1) + '</span><div><div class="step-title"><h3>' + title + '</h3>' + badge(label) + (status === 'Finalizat' || status === 'Sărit' ? badge(status) : '')
                + '</div><p>' + description + '</p>' + due
                + (key === 'reges' && status === 'Finalizat' ? '<p>Transmis la ' + esc(checks[key].date) + (previousDay && checks[key].date > previousDay ? ' · după termen' : '') + '</p>' : '')
                + (source ? '<a target="_blank" rel="noopener" href="' + source + '">Instrucțiuni oficiale ↗</a>' : relatedLink)
                + '<div class="actions">' + (key === 'reges' && status !== 'Finalizat' ? field('reges-date','Data transmiterii',data.today,'date') : '')
                + (['Finalizat','Sărit','Nu se aplică'].includes(status) ? checkButton(key,'Deschis','Redeschide')
                    : (type === 'După caz' && status !== 'Obligatoriu' ? checkButton(key,'Obligatoriu','Se aplică') + checkButton(key,'Nu se aplică','Nu se aplică')
                        : checkButton(key,'Finalizat',key === 'reges' ? 'Confirmă transmiterea' : 'Marchează finalizat'))
                    + (type === 'Opțional' ? checkButton(key,'Sărit','Sari peste') : ''))
                + '</div></div></article>';
        }).join('') + '</div><p role="alert"></p></section>';
}

function checkButton(key,status,label) {
    return button(label,'check','data-step="' + key + '" data-status="' + esc(status) + '"');
}

const commonCurrencies = ['RON','EUR','USD','GBP','CHF'];
const currencyNames = new Intl.DisplayNames([uiLang], {type:'currency'});
const currencyCodes = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : commonCurrencies;

function currencySelect(current) {
    const options = codes => codes.map(code => '<option value="' + esc(code) + '"' + (code === current ? ' selected' : '')
        + '>' + esc(code + ' · ' + currencyNames.of(code)) + '</option>').join('');
    const others = [...new Set([...currencyCodes,current])].filter(code => /^[A-Z]{3}$/.test(code) && !commonCurrencies.includes(code)).sort();
    return '<label class="field invoice-currency"><span>Monedă</span><select name="currency">'
        + '<optgroup label="Monede uzuale">' + options(commonCurrencies) + '</optgroup>'
        + '<optgroup label="Alte monede">' + options(others) + '</optgroup></select></label>';
}

function invoiceUsesVat(row) {
    return (row.issuer || data.profile).vat_payer === 'Da'
        || Boolean(row.lines?.some(line => {
            const vat = String(line.vat ?? '').trim();
            return (line.vat !== undefined && (!/^-?\d{1,12}(?:\.\d{1,8})?$/.test(vat) || Number(vat) !== 0)) || Number(line.tax);
        }));
}

// IBAN of the most recent issued invoice in this currency, if any.
function ibanForCurrency(currency) {
    return data.rows.filter(row => row.kind === 'invoices' && row.status === 'Emisă' && row.currency === currency && row.iban)
        .sort((a,b) => String(b.date).localeCompare(String(a.date)))[0]?.iban || '';
}

function bankControl(current, extra = []) {
    const accounts = [...new Set([data.profile.iban, ...String(data.profile.bank_accounts || '').split(/\r?\n/), ...extra, current]
        .map(account => account?.trim()).filter(Boolean))];
    return accounts.length ? select('iban','Cont de încasare (IBAN)',accounts,current)
        : field('iban','Cont de încasare (IBAN)',current);
}

const lineOptional = ['title_en','unit_en','description','description_en'];
const lineKeys = ['title','title_en','description','description_en','quantity','price','unit','unit_en','vat'];
// English names for common units; a unit saved in English on the line or in the catalog wins.
const unitNames = {buc:'pcs', 'bucată':'pc', 'bucăți':'pcs', 'oră':'hour', ore:'hours', h:'h', zi:'day', zile:'days', 'săptămână':'week', 'săptămâni':'weeks',
    'lună':'month', luni:'months', an:'year', ani:'years', proiect:'project', serviciu:'service', 'pagină':'page', 'pagini':'pages', pachet:'package',
    abonament:'subscription', 'licență':'licence', sesiune:'session', participant:'participant', set:'set', km:'km', kg:'kg', l:'l', m:'m', mp:'sq m', 'm²':'m²', cuvânt:'word', cuvinte:'words'};
const unitEnglish = line => String(line.unit_en ?? '').trim() || unitNames[String(line.unit ?? '').trim().toLowerCase()] || '';

// The catalog entry a line came from: picked from the list, or with the same Romanian name.
function linkedProduct(line) {
    const products = data.rows.filter(row => row.kind === 'products');
    const title = lookupNormalize(q('[name=title]',line)?.value.trim());
    return products.find(row => row.id === line.dataset.product) || (title ? products.find(row => lookupNormalize(String(row.title).trim()) === title) : undefined);
}

// Translations typed on the line that the catalog entry does not have yet.
function catalogChanges(line) {
    const product = linkedProduct(line);
    if (!product) return null;
    const changes = {};
    for (const key of lineOptional) {
        const value = q('[name=' + key + ']',line)?.value.trim() ?? '';
        if (value && value !== String(product[key] ?? '').trim()) changes[key] = value;
    }
    return Object.keys(changes).length ? {product, changes} : null;
}

function refreshCatalogButtons(root) {
    for (const line of root.querySelectorAll('.invoice-line')) {
        const add = q('[data-action=catalog-new]',line), update = q('[data-action=catalog-update]',line);
        if (!add || !update) continue;
        add.hidden = Boolean(linkedProduct(line));
        update.hidden = !catalogChanges(line);
    }
}

async function updateCatalogEntry(line) {
    const found = catalogChanges(line);
    if (!found) return;
    const {product, changes} = found;
    const {id, kind, revision, ...fields} = product;
    const result = await api('save',{...fields, ...changes, id, revision, kind:'products'});
    data.rows = data.rows.map(row => row.id === id ? result.record : row);
    line.dataset.product = id;
    refreshCatalogButtons(line.parentElement || line);
    toast('Traducerea a fost salvată în nomenclator');
}

function invoiceLine(line = {}, showVat = false) {
    const extra = lineOptional.some(key => String(line[key] ?? '').trim());
    return '<div class="invoice-line"><div class="invoice-line-main">'
        + linePicker(line)
        + '<details class="line-translation"' + (extra ? ' open' : '') + '><summary>🌐 Engleză și detalii · Opțional</summary><div class="fields">'
        + '<label class="field"><span>Denumire în engleză</span><input name="title_en" value="' + esc(line.title_en) + '" placeholder="Ex.: Website maintenance"></label>'
        + '<label class="field"><span>Unitate în engleză</span><input name="unit_en" value="' + esc(line.unit_en) + '" placeholder="' + esc(unitEnglish({unit:line.unit ?? 'buc'}) ? 'Automat: ' + unitEnglish({unit:line.unit ?? 'buc'}) : 'Ex.: month') + '"></label>'
        + '<label class="field wide"><span>Detalii (română)</span><textarea name="description" rows="2" placeholder="Ex.: Actualizări, backup și monitorizare, martie 2026">' + esc(line.description) + '</textarea></label>'
        + '<label class="field wide"><span>Detalii (engleză)</span><textarea name="description_en" rows="2" placeholder="Ex.: Updates, backups and monitoring, March 2026">' + esc(line.description_en) + '</textarea></label>'
        + '</div></details></div><div class="invoice-line-values">'
        + field('quantity','Cantitate',line.quantity ?? '1') + field('unit','Unitate',line.unit ?? 'buc')
        + field('price','Preț unitar',line.price)
        + (showVat ? field('vat','TVA %',line.vat ?? '0') : '<input type="hidden" name="vat" value="0">')
        + '<div class="field line-amount"><span>Total</span><output data-line-total>—</output></div></div>'
        + '<div class="invoice-line-actions">' + button('＋ Adaugă în nomenclator','catalog-new','class="text-button"')
        + button('💾 Salvează traducerea în nomenclator','catalog-update','class="text-button" hidden')
        + button('Elimină','remove-line','class="text-button line-remove" aria-label="Elimină serviciul sau produsul"') + '</div></div>';
}

// Same rule as efacturaDeadline() on the server: 5 working days without weekends and public holidays (5 calendar days before 2026).
function publicHolidays(year) {
    const d = (19 * (year % 19) + 15) % 30, e = (2 * (year % 4) + 4 * (year % 7) - d + 34) % 7;
    const easter = new Date(Date.UTC(year, Math.floor((d + e + 114) / 31) - 1, (d + e + 114) % 31 + 1 + 13));
    const shifted = days => new Date(easter.getTime() + days * 86400000).toISOString().slice(0,10);
    return new Set([...['01-01','01-02','01-06','01-07','01-24','05-01','06-01','08-15','11-30','12-01','12-25','12-26'].map(day => year + '-' + day), ...[-2,0,1,49,50].map(shifted)]);
}
function efacturaDeadline(issued) {
    if (!issued) return '';
    if (issued < '2026-01-01') return addInvoiceDays(issued,5);
    let day = issued;
    for (let left = 5; left > 0;) {
        day = addInvoiceDays(day,1);
        const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
        if (weekday !== 0 && weekday !== 6 && !publicHolidays(Number(day.slice(0,4))).has(day)) left--;
    }
    return day;
}

const dateValid = date => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) && Number.isFinite(Date.parse(date + 'T00:00:00Z'));

function addInvoiceDays(date, days) {
    if (!date) return '';
    const time = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(time)) return '';
    const result = new Date(time + Number(days) * 86400000);
    return result.getUTCFullYear() <= 9999 ? result.toISOString().slice(0,10) : '';
}

function duplicateInvoiceInput(row) {
    return {
        kind:'invoices', client:row.client, series:row.series, currency:row.currency,
        language:row.language, iban:row.iban, notes:row.notes, no_reverse:row.no_reverse || '',
        date:data.today, due:addInvoiceDays(data.today,data.profile.due_days ?? '0'),
        lines:row.lines.map(line => Object.fromEntries(
            lineKeys.filter(key => !lineOptional.includes(key) || String(line[key] ?? '') !== '').map(key => [key,line[key] ?? ''])
        )),
    };
}

// Mirrors invoiceLock() on the server: why an issued invoice can no longer be edited in place.
function invoiceLock(row) {
    if (row.status !== 'Emisă') return 'Doar facturile emise se modifică astfel.';
    const ef = row.efactura || {};
    if (['Validată','În prelucrare'].includes(ef.status) || (ef.index && !['Respinsă','Eroare'].includes(ef.status)))
        return 'Factura a fost transmisă în e-Factura' + (ef.status ? ' (' + ef.status + ')' : '') + ' și nu mai poate fi modificată. Corecteaz-o prin storno și o factură nouă.';
    if (data.rows.some(item => item.kind === 'invoices' && item.correction === row.title)) return 'Există deja o factură storno pentru ' + row.title + '.';
    return null;
}

function invoiceForm(row) {
    const amend = row.status === 'Emisă';
    if (amend && (new URLSearchParams(location.search).get('edit') !== '1' || invoiceLock(row))) return invoiceView(row);
    const showVat = invoiceUsesVat(row);
    const series = row.id ? row.series || 'PFA'
        : data.rows.find(item => item.kind === 'invoices' && item.series)?.series || 'PFA';
    const date = row.date ?? data.today;
    const due = row.due ?? addInvoiceDays(date,data.profile.due_days ?? '0');
    const priorAccounts = data.rows.filter(item => item.kind === 'invoices' && item.status === 'Emisă').map(item => item.iban);
    if (amend) return '<a data-nav class="back" href="' + href('invoices',row.id) + '">← ' + esc(row.title) + '</a><header class="page-head invoice-heading"><div><h1>Modifici ' + esc(row.title) + '</h1></div><div class="actions">' + badge('Emisă') + '</div></header>'
        + '<p class="notice warn">Numărul <strong>' + esc(row.title) + '</strong> rămâne același. Versiunea anterioară se păstrează în istoric. Dacă ai trimis deja factura clientului, trimite-i versiunea nouă după salvare.'
        + (row.efactura?.status ? ' Răspunsul ANAF anterior (' + esc(row.efactura.status) + ') se șterge, iar factura corectată se transmite din nou în e-Factura.' : '') + '</p>'
        + invoiceEditor(row,{amend:true, series:row.series, date:row.date, due:row.due, showVat:invoiceUsesVat(row),
            priorAccounts:data.rows.filter(item => item.kind === 'invoices' && item.status === 'Emisă').map(item => item.iban)});
    const original = row.correction ? issuedInvoices().find(item => item.title === row.correction) : null;
    return '<a data-nav class="back" href="' + href('invoices') + '">← Facturi</a><header class="page-head invoice-heading"><div><h1>'
        + esc(row.id ? (row.correction ? 'Ciornă storno · ' + row.correction : 'Ciornă' + (row.client ? ' · ' + clientName(row) : '')) : 'Factură nouă') + '</h1></div><div class="actions">' + badge('Ciornă')
        + button('Duplică factura','duplicate',row.id && !row.correction ? '' : 'hidden') + button('Șterge ciorna','delete-draft','class="danger-text"' + (row.id ? '' : ' hidden')) + '</div></header>'
        + (row.replaces ? '<p class="notice">Înlocuiește factura <strong>' + esc(row.replaces) + '</strong>, cu aceleași linii. La emitere primește mențiunea TVA după clientul de acum'
            + (invoiceRegimeOf(row)?.vat_mention ? ': „' + esc(invoiceRegimeOf(row).vat_mention) + '”' : '') + '. Emite întâi storno-ul facturii ' + esc(row.replaces) + ', apoi factura aceasta.</p>' : '')
        + (row.correction && data.rows.some(item => item.kind === 'invoices' && item.replaces === row.correction && item.status !== 'Emisă')
            ? '<p class="notice">Pasul 2, după emiterea storno-ului: <a data-nav href="' + href('invoices',data.rows.find(item => item.kind === 'invoices' && item.replaces === row.correction && item.status !== 'Emisă').id) + '">ciorna facturii noi</a>.</p>' : '')
        + (row.correction ? '<p class="notice">Anulează factura ' + (original ? '<a data-nav href="' + href('invoices',original.id) + '">' + esc(row.correction) + '</a>' : esc(row.correction))
            + ': aceleași rânduri, cu minus' + (row.currency && row.currency !== 'RON' ? ', la cursul facturii originale (' + esc(String(Number(row.rate)).replace('.',',')) + ' lei), ca suma în lei să se anuleze exact' : '') + '. '
            + 'Verifică data și apasă „Emite factura”. După emitere, ' + esc(row.correction) + ' apare ca stornată.</p>' : '')
        + invoiceEditor(row,{amend:false, series, date, due, showVat, priorAccounts});
}

function invoiceEditor(row, {amend, series, date, due, showVat, priorAccounts}) {
    return '<form id="invoice-form" class="invoice-editor"' + (amend ? ' data-amend="1"' : '') + '><p class="form-help">Alege clientul, adaugă cel puțin un serviciu sau produs și verifică datele și totalul. Pentru zecimale folosește punctul, de exemplu 125.50. ' + (amend ? 'Modificările se salvează doar când apeși „Salvează modificările”. ' : 'Ciorna se salvează automat; numărul se alocă doar la emitere. ') + 'Completează CUI-ul și adresa PFA în Setări înainte de emitere.</p><section class="card"><div class="invoice-section-head"><h2>Datele facturii</h2>'
        + (amend ? '' : '<a data-nav href="' + href('series','new') + '">Creează serie</a>') + '</div><div class="fields">'
        + (amend ? '<div class="field"><span>Serie și număr</span><p class="fixed-number"><strong>' + esc(row.title) + '</strong> · nu se schimbă</p><input type="hidden" name="series" value="' + esc(series) + '"></div>'
            : searchPicker('series','Serie','series',series,series))
        + currencySelect(row.currency || 'RON')
        + '<label class="field"><span>Limba facturii</span><select name="language">'
        + [['Engleză','Bilingvă · engleză + română'],['Română','Doar română']].map(([value,text]) => '<option value="' + value + '"' + ((row.language || 'Engleză') === value ? ' selected' : '') + '>' + text + '</option>').join('')
        + '</select></label>'
        + '</div><details class="optional-fields" id="invoice-dates"><summary>Date avansate · <span id="invoice-dates-summary"></span></summary>'
        + '<p class="form-help">Scadența implicită folosește termenul în zile din Setări. Poți modifica datele pentru această factură.</p><div class="fields">'
        + field('date','Data emiterii',date,'date') + field('due','Scadență',due,'date')
        + '</div></details></section><section class="card"><div class="invoice-section-head"><h2>Emitent și client</h2></div>'
        + '<div class="invoice-parties"><div class="invoice-party"><h3>Emitent</h3><p><strong>' + esc(data.profile.name) + '</strong></p>'
        + (data.profile.taxid ? '<p>CUI ' + esc(data.profile.taxid) + '</p>' : '')
        + (data.profile.address ? '<p>' + esc(data.profile.address) + '</p>' : '')
        + '<a data-nav href="' + href('settings') + '">Editează profilul PFA</a></div>'
        + '<div class="invoice-party"><div class="invoice-section-head"><h3>Client</h3>' + button('＋ Adaugă client','client-new','class="text-button"') + '</div>'
        + related('client','Alege clientul','clients',row.client) + '<p class="muted" id="invoice-client-details"></p></div></div></section>'
        + '<section class="card"><div class="invoice-section-head"><h2>Servicii / Produse</h2>'
        + button('Preia din ultima factură','reuse','class="text-button"') + '</div>'
        + '<div id="lines">' + (row.lines ?? [{}]).map(line => invoiceLine(line,showVat)).join('') + '</div>'
        + '<div class="invoice-summary">' + button('＋ Adaugă serviciu sau produs','line')
        + '<div><span>Total estimativ al pozițiilor complete</span><strong id="invoice-total"></strong></div></div></section>'
        + '<section class="card"><div class="invoice-section-head"><h2>Plată și mențiuni</h2></div>'
        + '<div id="invoice-fx" class="invoice-fx" hidden><p class="form-help">Pentru o monedă străină, preia cursul BNR sau introdu manual cursul, data și sursa înainte de emitere.</p><div class="fields">' + field('rate','Curs în lei',row.rate)
        + field('rate_date','Data cursului',row.rate_date,'date') + field('rate_source','Sursa cursului',row.rate_source)
        + '</div><div class="actions">' + button('Preia cursul BNR','rate') + '<output id="invoice-ron"></output></div></div>'
        + '<div class="fields">' + bankControl(row.iban ?? data.profile.iban,priorAccounts)
        + '<label class="field"><span>Mențiuni · Opțional</span><textarea name="notes" rows="2">' + esc(row.notes) + '</textarea></label></div>'
        + '<p class="form-help">Mențiunea de TVA (taxare inversă, scutire art. 310 sau neimpozabil în România) se stabilește automat la emitere, după țara clientului și statusul lui VIES, și rămâne pe factură. Textele se editează în <a data-nav href="' + href('settings') + '#mentions">Setări</a>.</p>'
        + '</section><footer class="card invoice-actions"><p role="alert"></p><div class="actions">'
        + '<span id="save-state" aria-live="polite"></span>' + button('👁 Previzualizează PDF','preview')
        + (amend ? '<a class="secondary" data-nav href="' + href('invoices',row.id) + '">Anulează</a>' + button('Salvează modificările','amend','class="primary"')
            : '<button>Salvează ciorna</button>' + button('Emite factura','issue','class="primary"')) + '</div></footer></form>';
}

const invoiceBilingual = row => row.language !== 'Română';

// Logo shown on invoices: uploaded image, the first letter of the name, or nothing.
function logoMark(name, logo = data.logo || {}) {
    if (logo.mode === 'none') return '';
    if (logo.mode === 'image' && /^data:image\/(png|jpeg|webp);base64,/.test(logo.image || '')) return '<img class="inv-logo" src="' + esc(logo.image) + '" alt="Logo">';
    return '<span class="inv-mark" aria-hidden="true">' + esc((name || 'C').trim().charAt(0)) + '</span>';
}

function logoCard() {
    const logo = data.logo || {mode:'initial', image:''};
    const option = (value, label, disabled = false) => '<label class="logo-option' + (disabled ? ' disabled' : '') + '"><input type="radio" name="logo-mode" value="' + value + '"'
        + (logo.mode === value ? ' checked' : '') + (disabled ? ' disabled' : '') + '><span>' + label + '</span></label>';
    return '<section class="card" id="logo-card"><h2>Logo pe factură</h2>'
        + '<p class="form-help">Apare în colțul din stânga sus al facturii, în previzualizare și în PDF. Se aplică tuturor facturilor afișate, inclusiv celor emise deja; logoul nu este o mențiune obligatorie.</p>'
        + '<div class="logo-settings"><div class="logo-preview" aria-label="Previzualizare antet factură"><div class="inv-brand">' + logoMark(data.profile.name,logo)
        + '<div><p class="inv-issuer">' + esc(data.profile.name || 'Denumire PFA') + '</p><p class="inv-sub">' + esc(data.profile.taxid ? 'CUI ' + data.profile.taxid : 'CUI') + '</p></div></div></div>'
        + '<fieldset class="logo-options"><legend>Ce afișez pe factură</legend>'
        + option('initial','Inițiala denumirii') + option('image','Imaginea mea' + (logo.image ? '' : ' (încarcă una mai jos)'),!logo.image) + option('none','Fără logo') + '</fieldset>'
        + '<label class="field"><span>' + (logo.image ? 'Înlocuiește imaginea' : 'Încarcă logo') + ' · PNG, JPG, WebP sau SVG</span><input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"></label>'
        + '<p class="form-help">Imaginea se micșorează automat (maximum 600 × 200 px). Pentru rezultat curat folosește un logo orizontal cu fundal transparent.</p>'
        + (logo.image ? '<div class="actions">' + button('Șterge imaginea','logo-remove','class="danger-text"') + '</div>' : '')
        + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p></div></section>';
}

// Reads an image file and shrinks it so it fits the server limit; keeps transparency when possible.
async function logoImage(file) {
    if (file.size > 5 * 1024 * 1024) throw new Error('Imaginea depășește 5 MB.');
    const source = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Imaginea nu poate fi citită.'));
        reader.readAsDataURL(file);
    });
    const image = new Image();
    await new Promise((resolve,reject) => { image.onload = resolve; image.onerror = () => reject(new Error('Formatul imaginii nu este acceptat.')); image.src = source; });
    const width = image.naturalWidth || 600, height = image.naturalHeight || 200;
    for (const [maxWidth,maxHeight] of [[600,200],[450,150],[300,100]]) {
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1,Math.round(width * scale));
        canvas.height = Math.max(1,Math.round(height * scale));
        const context = canvas.getContext('2d');
        context.drawImage(image,0,0,canvas.width,canvas.height);
        for (const [type,quality] of [['image/png'],['image/webp',0.92],['image/webp',0.8]]) {
            const result = canvas.toDataURL(type,quality);
            if (result.startsWith('data:' + type) && result.length <= 59000) return result;
        }
        context.globalCompositeOperation = 'destination-over';
        context.fillStyle = '#fff';
        context.fillRect(0,0,canvas.width,canvas.height);
        const jpeg = canvas.toDataURL('image/jpeg',0.85);
        if (jpeg.length <= 59000) return jpeg;
    }
    throw new Error('Imaginea este prea complexă chiar și micșorată. Încearcă un fișier mai simplu.');
}

async function saveLogoSettings(payload) {
    const card = q('#logo-card');
    error('',card);
    try {
        const result = await api('logo',payload);
        data.logo = result.logo;
        card.outerHTML = logoCard();
        bindLogoCard();
        q('#logo-card [data-form-status]').textContent = 'Logo salvat.';
        toast('Logo actualizat');
    } catch (failure) {
        error(failure.message,q('#logo-card'));
    }
}

function bindLogoCard() {
    const card = q('#logo-card');
    if (!card) return;
    card.querySelectorAll('[name=logo-mode]').forEach(radio => radio.addEventListener('change',() => saveLogoSettings({mode:radio.value})));
    q('#logo-file',card).addEventListener('change',async event => {
        const file = event.target.files[0];
        if (!file) return;
        q('[data-form-status]',card).textContent = 'Se pregătește imaginea…';
        try { await saveLogoSettings({mode:'image', image:await logoImage(file)}); }
        catch (failure) { q('[data-form-status]',card).textContent = ''; error(failure.message,card); }
    });
    q('[data-action=logo-remove]',card)?.addEventListener('click',async () => {
        if (await confirmAction('Ștergi imaginea logoului?','Facturile vor afișa inițiala denumirii. Poți încărca altă imagine oricând.','Șterge imaginea')) saveLogoSettings({mode:'initial', image:''});
    });
}

function invoicePaper(row, id = 'print-area') {
    const bilingual = invoiceBilingual(row);
    const label = (ro,en) => bilingual ? '<span lang="en">' + en + '</span><span class="inv-ro" lang="ro">' + ro + '</span>' : '<span lang="ro">' + ro + '</span>';
    const showVat = invoiceUsesVat(row);
    const issuer = row.issuer || {};
    const client = row.client_snapshot || {};
    const number = (value, maximumFractionDigits = 2, minimumFractionDigits = 2) =>
        new Intl.NumberFormat(bilingual ? 'en-GB' : 'ro-RO', {minimumFractionDigits,maximumFractionDigits}).format(Number(value) || 0);
    const fact = (heading,value,classes = '') => value ? '<div class="' + classes + '"><dt>' + heading
        + '</dt><dd>' + esc(value) + '</dd></div>' : '';
    const place = party => [party.city, party.county ? counties[party.county] || party.county : '',
        party.country && party.country !== 'RO' ? regionNames.of(party.country) : party.city ? 'România' : ''].filter(Boolean).join(', ');
    const iban = row.iban?.replace(/\s/g,'').replace(/(.{4})(?=.)/g,'$1 ');
    const foreign = row.currency !== 'RON';
    const subtotal = row.lines.reduce((sum,line) => sum + Number(line.base ?? line.total),0);
    const vatTotal = row.lines.reduce((sum,line) => sum + Number(line.tax || 0),0);
    const vatIds = invoiceVatIds(row);
    const party = (heading, name, p, extra, after = '') => '<section class="inv-party"><h3>' + heading + '</h3><p class="inv-party-name">' + esc(name) + '</p>'
        + (p.address ? '<p class="inv-address">' + esc(p.address) + '</p>' : '') + (place(p) ? '<p class="inv-address">' + esc(place(p)) + '</p>' : '')
        + '<dl class="inv-ids">' + extra + '</dl>' + after + '</section>';
    const payment = iban ? '<div class="inv-payment"><h4>' + label('Detalii de plată','Payment details') + '</h4><dl>' + fact('IBAN',iban,'inv-iban') + '</dl></div>' : '';
    const unitCell = line => {
        const english = bilingual ? unitEnglish(line) : '';
        return english && english.toLowerCase() !== String(line.unit ?? '').trim().toLowerCase()
            ? '<small lang="en">' + esc(english) + '</small><small class="inv-unit-ro" lang="ro">' + esc(line.unit) + '</small>' : '<small>' + esc(line.unit) + '</small>';
    };
    const lineText = line => {
        const text = key => String(line[key] ?? '').trim();
        const english = bilingual && text('title_en');
        const descriptions = (bilingual && text('description_en') ? '<span class="inv-line-desc" lang="en">' + esc(text('description_en')) + '</span>' : '')
            + (text('description') ? '<span class="inv-line-desc' + (bilingual && text('description_en') ? ' inv-ro' : '') + '" lang="ro">' + esc(text('description')) + '</span>' : '');
        if (!english && !descriptions) return esc(line.title);
        return (english ? '<span class="inv-line-title" lang="en">' + esc(text('title_en')) + '</span><span class="inv-line-title inv-ro" lang="ro">' + esc(line.title) + '</span>'
            : '<span class="inv-line-title">' + esc(line.title) + '</span>') + descriptions;
    };
    return '<article class="card invoice-paper inv' + (bilingual ? '' : ' inv-ro-only') + '" id="' + id + '" translate="no">'
        + '<header class="inv-head"><div class="inv-brand">' + logoMark(issuer.name) + '<div><p class="inv-issuer">' + esc(issuer.name) + '</p>'
        + '<p class="inv-sub">' + esc([issuer.taxid ? 'CUI ' + issuer.taxid : '', issuer.registration].filter(Boolean).join(' · ')) + '</p></div></div>'
        + '<div class="inv-title"><h2>' + label(row.correction ? 'Factură storno' : 'Factură', row.correction ? 'Credit invoice' : 'Invoice') + '</h2><p class="inv-number">' + esc(row.title) + '</p></div></header>'
        + '<dl class="inv-meta">' + fact(label('Data emiterii','Issue date'),row.date) + fact(label('Scadență','Due date'),row.due)
        + fact(label('Monedă','Currency'),row.currency) + (row.correction ? fact(label('Corectează factura','Corrects invoice'),row.correction) : '') + '</dl>'
        + '<div class="inv-parties">'
        + party(label('Furnizor','From'),issuer.name,issuer,fact(label('Cod fiscal','Tax ID'),issuer.taxid) + fact(label('Nr. Reg. Com.','Registration no.'),issuer.registration)
            + fact(label('Cod TVA','VAT ID'),vatIds.issuer),payment)
        + party(label('Client','Bill to'),row.client_name,client,(vatIds.regime
            ? fact(label('Cod TVA','VAT ID'),vatIds.client) + (client.taxid && client.taxid !== vatIds.client ? fact(label('Cod fiscal','Tax ID'),client.taxid) : '')
            : vatIds.client ? fact(label('Cod TVA','VAT ID'),vatIds.client) : fact(label('Cod fiscal','Tax ID'),client.taxid)) + fact('E-mail',client.email))
        + '</div>'
        + '<div class="table-wrap inv-items"><table><thead><tr><th scope="col" class="inv-idx">#</th><th scope="col">' + label('Descriere','Description') + '</th><th scope="col">'
        + label('Cantitate','Qty') + '</th><th scope="col">' + label('Preț unitar','Unit price') + '</th>'
        + (showVat ? '<th scope="col">' + label('TVA','VAT') + '</th>' : '') + '<th scope="col">' + label('Valoare','Amount') + '</th></tr></thead><tbody>'
        + row.lines.map((line,index) => '<tr><td class="inv-idx">' + (index + 1) + '</td><td class="preserve">' + lineText(line) + '</td><td>' + number(line.quantity,4,0) + ' ' + unitCell(line)
            + '</td><td>' + number(line.price,4,2) + '</td>' + (showVat ? '<td>' + number(line.tax) + ' <small>(' + number(line.vat,2,0) + '%)</small></td>' : '')
            + '<td>' + number(showVat ? line.base : line.total) + '</td></tr>').join('')
        + '</tbody></table></div>'
        + '<div class="inv-bottom"><div class="inv-info">'
        + (vatIds.regime ? (vatIds.regime.vat_regime !== 'ro' && vatIds.regime.vat_mention ? '<section class="inv-reverse"><h3>' + (vatIds.reverse ? label('Taxare inversă','Reverse charge') : label('TVA','VAT')) + '</h3><p>'
            + label(esc(vatIds.regime.vat_mention), esc(vatIds.regime.vat_mention_en || vatIds.regime.vat_mention)) + '</p></section>' : '')
        : vatIds.reverse ? '<section class="inv-reverse"><h3>' + label('Taxare inversă','Reverse charge') + '</h3><p>' + label('TVA datorată de beneficiar · art. 278 alin. (2) Cod fiscal · art. 196 Directiva 2006/112/CE','VAT to be accounted for by the customer · Art. 196 Directive 2006/112/EC') + '</p></section>' : '')
        + (row.notes ? '<section><h3>' + label('Mențiuni','Notes') + '</h3><p class="preserve">' + esc(row.notes) + '</p></section>' : '')
        + '</div><dl class="inv-totals">'
        + (showVat ? fact(label('Subtotal','Subtotal'),number(subtotal) + ' ' + row.currency) + fact(label('TVA','VAT'),number(vatTotal) + ' ' + row.currency) : '')
        + '<div class="inv-grand"><dt>' + label('Total de plată','Total due') + '</dt><dd>' + number(row.total) + ' <small>' + esc(row.currency) + '</small></dd></div>'
        + (foreign ? fact(label('Curs de schimb','Exchange rate'),'1 ' + row.currency + ' = ' + number(row.rate,6,2) + ' RON' + (row.rate_source || row.rate_date ? ' (' + [row.rate_source,row.rate_date].filter(Boolean).join(', ') + ')' : ''),'inv-fx')
            + fact(label('Echivalent în lei','RON equivalent'),number(row.ron) + ' RON','inv-fx') : '')
        + '</dl></div>'
        + '<footer class="inv-foot">' + esc([issuer.name, issuer.taxid ? 'CUI ' + issuer.taxid : '', issuer.address].filter(Boolean).join(' · ')) + '</footer>'
        + '</article>';
}

function invoiceView(row) {
    const paid = data.rows.filter(item => item.kind === 'transactions' && item.invoice === row.id && item.type === 'Încasare' && item.currency === row.currency)
        .reduce((total,item) => total + Number(item.amount),0);
    const state = invoiceState(row);
    const canPay = ['De încasat','Restantă','Încasată parțial'].includes(state);
    const vatIds = invoiceVatIds(row);
    const payments = data.rows.filter(item => item.kind === 'transactions' && item.invoice === row.id).sort((a,b) => a.date.localeCompare(b.date));
    return '<a data-nav class="back" href="' + href('invoices') + '">← Facturi</a><header class="page-head"><div class="title-row"><h1>' + esc(row.title) + '</h1>' + badge(state) + '</div><div class="actions">'
        + (canPay ? button('✓ Înregistrează încasarea','pay','class="primary"') : '')
        + (invoiceLock(row) ? '' : '<a class="secondary" data-nav href="' + href('invoices',row.id) + '?edit=1">✎ Modifică factura</a>')
        + button('✉ Trimite pe e-mail','email-invoice') + button('Tipărește / salvează PDF','print') + button('Duplică factura','duplicate') + stornoAction(row)
        + (reminderCardShown(row) ? button('⏰ Amintește-mi','scroll-reminders') : '')
        + '</div></header><p role="alert"></p>' + stornoNotice(row)
        + emailHistory(row)
        + (row.amended_at ? '<p class="muted small">Modificată ' + (row.amendments > 1 ? 'de ' + row.amendments + ' ori, ultima dată ' : '') + esc(String(row.amended_at).slice(0,16).replace('T',' ')) + '.</p>' : '')
        + (vatIds.warning ? '<p class="notice warn">' + vatIds.warning + '</p>' : '')
        + (state === 'Restantă' ? '<p class="notice warn">Scadența a trecut (' + esc(relativeDue(row.due)) + '). Rest de încasat: <strong>' + format(outstandingOf(row)) + ' ' + esc(row.currency) + '</strong>. ' + button('✉ Trimite reminder','email-reminder','class="text-button"') + '</p>' : '')
        + invoicePaper(row) + efacturaCard(row) + recurringCard(row) + invoiceRemindersCard(row)
        + '<section class="card"><header class="card-head"><h2>Încasări asociate</h2>' + (canPay ? button('＋ Înregistrează încasarea','pay','class="text-button"') : '') + '</header>'
        + (payments.length ? '<ul class="plain-list">' + payments.map(item => '<li><a data-nav href="' + href('transactions',item.id) + '">' + esc(item.date) + '</a> · ' + format(item.amount) + ' ' + esc(item.currency) + ' · ' + esc(item.method) + '</li>').join('') + '</ul>' : '')
        + '<p><strong>' + format(paid) + ' / ' + format(row.total) + ' ' + esc(row.currency) + '</strong> încasat</p><p role="alert"></p></section>' + attachments(row);
}

// Storno: an issued invoice is cancelled by a second one with the same lines in minus. One per invoice.
const stornoOf = invoice => data.rows.find(item => item.kind === 'invoices' && item.correction === invoice.title && item.id !== invoice.id);
const isStorno = invoice => Boolean(invoice.correction) || Number(invoice.total) < 0;

function stornoAction(row) {
    if (isStorno(row)) return '';
    if (regimeMismatch(row)) return button('⚖ Corectează mențiunea','correct-regime');
    const storno = stornoOf(row);
    if (!storno) return button('↩ Stornează factura','storno');
    return storno.status === 'Emisă' ? '' : '<a class="secondary" data-nav href="' + href('invoices',storno.id) + '">↩ Continuă ciorna storno</a>';
}

function stornoNotice(row) {
    const mismatch = regimeMismatch(row);
    if (mismatch) return '<p class="notice warn">Factura are <strong>' + esc(regimeNames[mismatch.printed]) + '</strong>, dar pentru clientul ' + esc(mismatch.client.title) + ' (' + esc(viesPhrase(mismatch.client.vies_status))
        + ') regimul de acum este <strong>' + esc(regimeNames[mismatch.now]) + '</strong>. „Corectează mențiunea” face un storno al ei și o factură nouă cu aceleași linii; factura aceasta rămâne neschimbată.</p>';
    if (isStorno(row)) {
        const original = issuedInvoices().find(item => item.title === row.correction);
        return row.correction ? '<p class="notice">Storno pentru factura ' + (original ? '<a data-nav href="' + href('invoices',original.id) + '">' + esc(row.correction) + '</a>' : esc(row.correction)) + '. '
            + 'Dacă trebuie o factură corectă în locul ei, deschide ' + esc(row.correction) + ' și apasă „Duplică factura”.</p>' : '';
    }
    const storno = stornoOf(row);
    if (!storno) return '';
    return storno.status === 'Emisă'
        ? '<p class="notice">Factura a fost stornată prin <a data-nav href="' + href('invoices',storno.id) + '">' + esc(storno.title) + '</a> și nu mai trebuie încasată.</p>'
        : '<p class="notice warn">Ai început o <a data-nav href="' + href('invoices',storno.id) + '">ciornă storno</a> pentru această factură. Factura rămâne valabilă până emiți storno-ul.</p>';
}

// Builds an unsaved invoice from the editor, exactly as it would look once issued.
function invoiceDraftFromForm(form, original = null) {
    const input = values(form);
    const client = data.rows.find(item => item.kind === 'clients' && item.id === input.client);
    const cents = value => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
    const lines = Array.from(form.querySelectorAll('.invoice-line')).map(line => {
        const item = Object.fromEntries(lineKeys.map(key => [key,q('[name=' + key + ']',line)?.value ?? '']));
        const base = cents(Number(item.quantity) * Number(item.price));
        const tax = cents(base * Number(item.vat || 0) / 100);
        return {...item, base, tax, total:cents(base + tax)};
    }).filter(line => String(line.title).trim());
    const total = cents(lines.reduce((sum,line) => sum + line.total,0));
    const rate = input.currency === 'RON' ? 1 : Number(input.rate) || 0;
    return {
        ...input, kind:'invoices', status:'Ciornă', lines, total, ron:cents(total * rate), rate:String(rate || ''),
        title:original ? original.title : (input.series || 'PFA') + '-…', correction:original?.correction || '', issuer:data.profile, client_snapshot:client || {}, client_name:client?.title || '—',
    };
}

function previewInvoice(form) {
    const original = form.dataset.amend === '1' ? data.rows.find(row => row.id === route().id) : null;
    const draft = invoiceDraftFromForm(form, original);
    const vatIds = invoiceVatIds(draft);
    const missing = [!draft.client && 'clientul', !draft.lines.length && 'cel puțin un serviciu', draft.currency !== 'RON' && !Number(draft.rate) && 'cursul valutar',
        !(data.profile.taxid && data.profile.address) && 'CUI-ul și sediul PFA (Setări)'].filter(Boolean);
    const dialog = openDialog('Previzualizare factură','<p class="form-help">' + (original ? 'Așa va arăta factura ' + esc(original.title) + ' după salvarea modificărilor; nimic nu a fost salvat încă.' : 'Așa va arăta factura după emitere. Numărul se alocă la emitere; nimic nu a fost salvat sau trimis.') + '</p>'
        + (missing.length ? '<p class="notice warn">Mai lipsește: ' + esc(missing.join(', ')) + '.</p>' : '')
        + (vatIds.warning ? '<p class="notice warn">' + vatIds.warning + '</p>' : '')
        + '<div class="preview-paper">' + invoicePaper(draft,'invoice-preview') + '</div>'
        + '<div class="actions"><button type="button" class="dialog-cancel">Închide</button><button type="button" class="primary" data-preview-print>Salvează ca PDF / tipărește</button></div>');
    dialog.classList.add('preview-dialog');
    q('.dialog-cancel',dialog).onclick = () => dialog.close();
    q('[data-preview-print]',dialog).onclick = () => {
        document.body.classList.add('printing-preview');
        const done = () => { document.body.classList.remove('printing-preview'); window.removeEventListener('afterprint',done); };
        window.addEventListener('afterprint',done);
        window.print();
    };
    return dialog;
}

// ---------- EU VAT regime: decided at issue from the client's VIES status (same rules as invoiceRegime() on the server) ----------
const viesEu = country => EU.includes(country) && country !== 'RO';    // GB is not in EU: outside the EU
const regimeNames = {reverse:'Taxare inversă', exempt_310:'Scutire art. 310 (fără VIES valid)', outside_eu:'Neimpozabil în România (în afara UE)', ro:'Regim obișnuit', none:'Fără mențiune TVA'};
const viesNames = {valid:'Valid în VIES', invalid:'Fără cod valid în VIES', neverificat:'Neverificat în VIES', 'nu se aplică':'Nu se aplică (în afara UE)'};
const viesPhrase = status => ({valid:'valid în VIES', invalid:'fără cod valid în VIES', neverificat:'neverificat în VIES', 'nu se aplică':'în afara UE'})[status] || 'fără status VIES';

function regimeFor(client, issuer = data.profile) {
    const mentions = data.mentions || {};
    const country = String(client?.country || 'RO').toUpperCase();
    const make = key => ({vat_regime:key, vat_mention:mentions[key] || '', vat_mention_en:mentions[key + '_en'] || ''});
    const plain = {vat_regime:'ro', vat_mention:'', vat_mention_en:''};
    if (country === 'RO') return plain;
    if (!viesEu(country)) return make('outside_eu');
    if (client.vies_status === 'valid' && client.vat_code && client.type !== 'Persoană fizică') return make('reverse');
    return (issuer || {}).vat_payer === 'Da' ? plain : make('exempt_310');
}

// The regime on an invoice: saved at issue; for a draft, what it will get (a storno repeats its original's); null before it was saved.
function invoiceRegimeOf(row) {
    const saved = item => ({vat_regime:item.vat_regime, vat_mention:item.vat_mention || '', vat_mention_en:item.vat_mention_en || ''});
    if (row.vat_regime) return saved(row);
    if (row.status === 'Emisă') return null;
    const original = row.correction && issuedInvoices().find(item => item.title === row.correction);
    if (original) return original.vat_regime ? saved(original) : null;
    return regimeFor(clientOf(row) || {});
}

// Before issuing to an EU client: a VIES check that is missing or older than the limit in Settings.
function viesWarning(client) {
    if (!client || !viesEu(String(client.country || '').toUpperCase()) || client.type === 'Persoană fizică') return '';
    const days = Number(data.mentions?.vies_days || 30);
    const at = client.vies_checked_at ? Date.parse(client.vies_checked_at) : NaN;
    const stale = !Number.isNaN(at) && (Date.parse(data.today + 'T23:59:59') - at) / 864e5 > days;
    if (client.vies_status === 'neverificat' || stale || (client.vies_status === 'valid' && Number.isNaN(at)))
        return 'Codul TVA UE al clientului ' + esc(client.title || '') + (stale ? ' a fost verificat în VIES acum mai mult de ' + (days === 1 ? 'o zi' : days + (days % 100 >= 20 || days % 100 === 0 ? ' de zile' : ' zile')) : ' nu are o verificare VIES')
            + '. Regimul facturii (taxare inversă sau nu) depinde de rezultat: <a data-nav href="' + href('clients',client.id) + '">verifică-l în VIES</a> înainte de emitere.';
    return '';
}

// An issued invoice whose VAT mention no longer matches its client (e.g. reverse charge without a valid VIES code).
function regimeMismatch(row) {
    if (row.status !== 'Emisă' || isStorno(row) || stornoOf(row)?.status === 'Emisă') return null;
    const client = clientOf(row);
    const country = String(row.client_snapshot?.country || client?.country || 'RO').toUpperCase();
    if (!client || country === 'RO' || !client.vies_status) return null;    // no VIES status yet: nothing to compare with
    const printed = row.vat_regime || (invoiceVatIds(row).reverse ? 'reverse' : 'none');
    const now = regimeFor(client).vat_regime;
    return printed === now ? null : {printed, now, client};
}

// Intra-community VAT IDs: issuer (RO + CUI or special art. 317 code) and EU business client.
function invoiceVatIds(row) {
    const issuer = row.issuer || data.profile || {};
    const client = row.client_snapshot || clientOf(row) || {};
    const regime = invoiceRegimeOf(row);
    if (regime) {
        const issuerCode = issuer.vat_payer === 'Da' ? 'RO' + String(issuer.taxid || '').replace(/\D/g,'') : String(issuer.vat || '').replace(/\s/g,'').toUpperCase();
        const reverse = regime.vat_regime === 'reverse';
        const current = row.status === 'Emisă' ? null : clientOf(row);
        const warning = !current ? '' : reverse && !issuerCode
            ? 'Client din UE cu cod valid în VIES, dar profilul PFA nu are cod de TVA. Pentru taxare inversă ai nevoie de codul special de TVA (D700): completează-l în <a data-nav href="' + href('settings') + '">Setări</a>.'
            : viesWarning(current);
        return {issuer:issuerCode, client:row.vies_at_issue?.vat_code || (current || client).vat_code || '', reverse, regime, warning};
    }
    const country = String(client.country || 'RO').toUpperCase();
    const eu = country !== 'RO' && EU.includes(country);
    const issuerVat = issuer.vat_payer === 'Da' ? 'RO' + String(issuer.taxid || '').replace(/\D/g,'') : String(issuer.vat || '').replace(/\s/g,'').toUpperCase();
    const raw = String(client.taxid || '').replace(/[\s.-]/g,'').toUpperCase();
    const prefix = country === 'GR' ? 'EL' : country;
    const clientVat = eu && raw ? (/^[A-Z]{2}/.test(raw) ? raw : prefix + raw) : '';
    const noVat = !row.lines.some(line => Number(line.vat || 0) > 0);
    const isFirm = client.type !== 'Persoană fizică';
    let warning = '';
    if (row.no_reverse === 'Da') return {issuer:issuerVat, client:clientVat, reverse:false, warning};   // turned off on this invoice
    if (eu && isFirm && noVat && !issuerVat) warning = 'Client din UE, dar profilul PFA nu are cod de TVA. Pentru servicii B2B către firme din UE ai nevoie de codul special de TVA (D700). Completează-l în <a data-nav href="' + href('settings') + '">Setări</a> înainte de emitere; pe facturile deja emise datele furnizorului rămân cele de la emitere.';
    else if (eu && isFirm && noVat && !clientVat) warning = 'Client din UE fără cod de TVA. Pentru taxare inversă completează codul de TVA al clientului (ex. DE123456789) și verifică-l în <a target="_blank" rel="noopener" href="https://ec.europa.eu/taxation_customs/vies/">VIES ↗</a>.';
    return {issuer:issuerVat, client:clientVat, reverse:Boolean(eu && isFirm && noVat && issuerVat && clientVat), warning};
}

function efacturaCard(row) {
    const ef = row.efactura || {};
    const status = ef.status || 'Netransmisă';
    const foreign = (row.client_snapshot?.country || 'RO') !== 'RO';
    const connected = data.efactura?.connected;
    const canSend = !['În prelucrare','Validată'].includes(ef.status || '');
    return '<section class="card ef-card" id="efactura"><header class="card-head"><h2>e-Factura ANAF</h2>' + badge(status) + '</header>'
        + (foreign ? '<p class="form-help">Client din afara României: transmiterea în e-Factura este opțională (se trimite cu mențiunea „extern”).</p>'
            : '<p class="form-help">Transmite factura în SPV în cel mult 5 zile lucrătoare de la emitere.</p>')
        + (ef.index ? '<p class="muted small">Index încărcare <strong>' + esc(ef.index) + '</strong>' + (ef.env === 'test' ? ' · mediu de test' : '') + (ef.uploaded_at ? ' · trimisă ' + esc(ef.uploaded_at.slice(0,16).replace('T',' ')) : '')
            + (ef.checked_at ? ' · verificată ' + esc(ef.checked_at.slice(0,16).replace('T',' ')) : '') + '</p>' : '')
        + (ef.message ? '<p class="notice warn preserve">' + esc(ef.message) + '</p>' : '')
        + (!connected ? '<p class="notice">Contul ANAF nu este conectat. <a data-nav href="' + href('efactura') + '">Configurează e-Factura →</a></p>' : '')
        + '<div class="actions">'
        + (canSend && connected ? button(ef.index ? 'Retransmite în e-Factura' : 'Trimite în e-Factura','ef-upload','class="primary"') : '')
        + (ef.index && connected && ef.status !== 'Validată' ? button('Verifică starea','ef-status') : '')
        + (ef.download_id ? '<a class="secondary" href="' + endpoint('efactura-download',{message:ef.download_id}) + '">Descarcă arhiva ANAF (ZIP)</a>' : '')
        + (ef.download_id && ef.status === 'Validată' ? '<a class="secondary" target="_blank" href="' + endpoint('efactura-pdf',{message:ef.download_id}) + '">PDF ANAF</a>' : '')
        + '<a class="secondary" href="' + endpoint('efactura-xml',{id:row.id}) + '">Previzualizează XML</a></div><p role="alert"></p></section>';
}

function efacturaPage() {
    const ef = data.efactura || {};
    const params = new URLSearchParams(location.search);
    const typeLabel = {'FACTURA TRIMISA':'Trimisă','FACTURA PRIMITA':'Primită','ERORI FACTURA':'Erori','MESAJ CUMPARATOR PRIMIT / MESAJ CUMPARATOR TRANSMIS':'Mesaj'};
    const messages = data.efacturaMessages || [];
    const when = value => /^\d{12}$/.test(value) ? value.slice(0,4) + '-' + value.slice(4,6) + '-' + value.slice(6,8) + ' ' + value.slice(8,10) + ':' + value.slice(10,12) : value;
    // The server reads the invoice XML (amount, number, supplier) and opens the purchase form prefilled.
    const purchaseLink = m => '<button type="button" class="text-button" data-action="ef-purchase" data-message="' + esc(m.id) + '">＋ Achiziție</button>';
    const rows = messages.map(m => {
        const sm = m.summary || {};
        const kind = typeLabel[m.type] || m.type;
        const invoice = m.type === 'FACTURA TRIMISA' ? data.rows.find(item => item.kind === 'invoices' && item.efactura?.index === m.request) : null;
        return '<tr data-type="' + esc(m.type) + '"><td data-label="Data">' + esc(when(m.created)) + '</td><td data-label="Tip">' + badge(kind) + '</td>'
            + '<td data-label="Detalii">' + (sm.number ? '<strong>' + esc((sm.supplier || '') + ' · ' + sm.number) + '</strong><br><span class="muted small">' + esc([sm.date, sm.total ? format(sm.total) + ' ' + (sm.currency || '') : ''].filter(Boolean).join(' · ')) + '</span>'
                : invoice ? '<a data-nav href="' + href('invoices',invoice.id) + '">' + esc(invoice.title) + '</a>' : '<span class="small">' + esc(m.details) + '</span>') + '</td>'
            + '<td data-label="Fișiere" class="ef-links"><a href="' + endpoint('efactura-download',{message:m.id}) + '">ZIP</a>'
            + (m.type === 'FACTURA PRIMITA' || m.type === 'FACTURA TRIMISA' ? ' · <a target="_blank" href="' + endpoint('efactura-pdf',{message:m.id}) + '">PDF</a>' : '')
            + (m.type === 'FACTURA PRIMITA' ? ' · ' + purchaseLink(m) : '')
            + (m.type === 'FACTURA PRIMITA' && !sm.number ? '<br><span class="muted small">Detaliile facturii nu au putut fi citite; sincronizează din nou sau deschide PDF-ul.</span>' : '') + '</td></tr>';
    }).join('');
    const pending = issuedInvoices().filter(item => (item.client_snapshot?.country || 'RO') === 'RO' && !['Validată','În prelucrare'].includes(item.efactura?.status || ''));
    return '<header class="page-head"><h1>e-Factura</h1><div class="actions">' + (ef.connected ? button('↻ Sincronizează cu SPV','ef-sync','class="primary"') : '') + '</div></header>'
        + (params.get('oauth') === 'connected' && ef.connected ? '<p class="notice">Contul ANAF a fost conectat.</p>' : '')
        + (ef.lastError ? '<p class="notice warn">' + esc(ef.lastError) + '</p>' : '')
        + '<p role="alert"></p>'
        + (pending.length ? '<section class="card"><h2>Facturi netransmise</h2><ul class="plain-list">' + pending.map(item => '<li><a data-nav href="' + href('invoices',item.id) + '#efactura">' + esc(item.title) + '</a> · ' + esc(clientName(item)) + ' · ' + esc(item.date) + ' ' + badge(item.efactura?.status || 'Netransmisă') + '</li>').join('') + '</ul></section>' : '')
        + '<section class="card"><header class="card-head"><h2>Mesaje SPV (ultimele 60 de zile)</h2>' + (ef.lastSync ? '<span class="muted small">Sincronizat ' + esc(ef.lastSync.slice(0,16).replace('T',' ')) + '</span>' : '') + '</header>'
        + (messages.length ? '<div class="table-wrap"><table class="records-table"><thead><tr><th>Data</th><th>Tip</th><th>Detalii</th><th>Fișiere</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
            : '<p class="muted">' + (ef.connected ? 'Apasă „Sincronizează cu SPV” pentru a descărca facturile primite și răspunsurile ANAF.' : 'Conectează contul ANAF pentru a vedea mesajele.') + '</p>') + '</section>'
        + '<section class="card" id="ef-connection"><header class="card-head"><h2>Conexiune ANAF</h2>' + badge(ef.connected ? 'Conectat' : 'Neconectat') + '</header>'
        + (ef.connected ? '<p>Conectat ' + esc((ef.connectedAt || '').slice(0,10)) + ' · token valabil până la ' + esc(ef.expiresAt || '—') + (ef.refreshExpiresAt ? ' · reînnoire automată până la ' + esc(ef.refreshExpiresAt) : '') + ' · mediu <strong>' + (ef.env === 'prod' ? 'producție' : 'test') + '</strong></p>' : '')
        + '<details class="ef-guide"' + (ef.connected ? '' : ' open') + '><summary>Cum obții accesul OAuth pentru e-Factura</summary>'
        + '<h3>Ce îți trebuie</h3><ul>'
        + '<li><strong>Certificat digital calificat</strong> (token USB sau certificat cloud de la certSIGN, DigiSign, Trans Sped, AlfaSign etc.), cu driverul instalat, astfel încât browserul să ți-l poată cere.</li>'
        + '<li><strong>Certificatul înrolat în SPV pentru CUI-ul PFA.</strong> Pe anaf.ro → Servicii online → Înregistrare utilizatori → <em>Persoane juridice și alte entități (inclusiv PFA)</em>, depui formularul 150 (titular) sau 151 (împuternicit) semnat cu certificatul — vezi <a data-nav href="' + href('guides','f150') + '">ghidul pas cu pas pentru formularul 150</a>. Fără acest pas, ANAF răspunde cu „nu aveți drept de acces pentru CIF”.</li>'
        + '<li>Aplicația publicată pe un domeniu cu <strong>HTTPS</strong> (adresa de callback trebuie să fie exact cea de mai jos).</li></ul>'
        + '<h3>1. Contul de dezvoltator ANAF</h3><ol class="ef-steps">'
        + '<li>Deschide <a href="https://www.anaf.ro/InregOauth/" target="_blank" rel="noopener">anaf.ro → Înregistrare dezvoltatori aplicații (OAuth) ↗</a> (pe anaf.ro: Servicii online → Înregistrare utilizatori → <em>Dezvoltatori aplicații</em>).</li>'
        + '<li>Completează formularul de înregistrare (nume utilizator, e-mail, parolă) și autentifică-te cu certificatul digital când browserul îl cere. Confirmă adresa de e-mail dacă primești un link de activare.</li></ol>'
        + '<h3>2. Înregistrează aplicația</h3><ol class="ef-steps">'
        + '<li>După autentificare, mergi la <strong>Profil → Editare profil OAuth</strong> și alege <strong>Adăugare aplicație</strong> (sau „Înregistrare aplicație nouă”).</li>'
        + '<li><strong>Denumire aplicație</strong>: de exemplu „Contur PFA”.</li>'
        + '<li><strong>Callback URL</strong> (copiază exact, inclusiv https și ?api=…):<br><code class="ef-code">' + esc(ef.redirectUri) + '</code></li>'
        + '<li><strong>Serviciu</strong>: bifează <strong>E-Factura</strong>.</li>'
        + '<li>Apasă <strong>Generează Client ID</strong> / Salvează. ANAF afișează <strong>Client ID</strong> și <strong>Client Secret</strong>. Copiază-le și păstrează secretul în siguranță; nu-l trimite nimănui.</li></ol>'
        + '<h3>3. Conectează aplicația</h3><ol class="ef-steps">'
        + '<li>Introdu Client ID și Client Secret în formularul de mai jos, alege mediul <em>Test</em> și salvează.</li>'
        + '<li>Apasă „Conectează cu certificatul”. Vei fi trimis la logincert.anaf.ro; alege certificatul înrolat în SPV pentru PFA și introdu PIN-ul. ANAF te întoarce aici, iar starea devine „Conectat”.</li>'
        + '<li>Trimite o factură de probă în mediul Test. Când totul este în regulă, schimbă mediul pe <em>Producție</em> și salvează (nu trebuie să te reconectezi; aceleași credențiale funcționează pentru ambele medii).</li></ol>'
        + '<h3>Bine de știut</h3><ul>'
        + '<li>Tokenul de acces este valabil 90 de zile și se reînnoiește automat; reînnoirea funcționează aproximativ un an. După aceea (sau dacă schimbi certificatul) apasă „Reconectează”.</li>'
        + '<li><em>redirect_uri invalid</em>: adresa de callback din profilul OAuth nu este identică cu cea de mai sus (verifică https, www și ?api=efactura-callback).</li>'
        + '<li>Browserul nu cere certificatul: conectează token-ul, instalează driverul/middleware-ul furnizorului și reîncearcă (eventual în alt browser).</li>'
        + '<li><em>403 / fără drept pentru CIF</em>: certificatul nu este înrolat în SPV pentru CUI-ul din Setări sau înrolarea nu a fost încă aprobată.</li>'
        + '<li>Meniurile de pe anaf.ro se mai schimbă; dacă nu găsești o opțiune, caută „OAuth” sau „Dezvoltatori aplicații” pe site.</li></ul></details>'
        + '<form id="ef-settings"><div class="fields">'
        + '<label class="field"><span>Mediu</span><select name="env"><option value="test"' + (ef.env !== 'prod' ? ' selected' : '') + '>Test (fără valoare fiscală)</option><option value="prod"' + (ef.env === 'prod' ? ' selected' : '') + '>Producție</option></select></label>'
        + field('client_id','Client ID',ef.clientId || '','text',true)
        + '<label class="field"><span>Client Secret' + (ef.hasSecret ? ' · salvat, lasă gol pentru a-l păstra' : ' <small class="required-mark">Obligatoriu</small>') + '</span><input name="client_secret" type="password" autocomplete="off"' + (ef.hasSecret ? '' : ' required') + '></label>'
        + '</div><div class="actions"><button>Salvează</button>'
        + (ef.clientId && ef.hasSecret ? '<a class="primary" href="' + endpoint('efactura-connect') + '">' + (ef.connected ? 'Reconectează' : 'Conectează cu certificatul') + '</a>' : '')
        + (ef.connected ? button('Deconectează','ef-disconnect') : '') + '</div><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section>';
}

// ---------- Exemple, explicații și tutoriale scurte ----------

const formExamples = {
    clients: {title:'Ex.: Pixel Pirați SRL', taxid:'Ex.: RO12345678, 5260250274 (NIP) sau 12-3456789 (EIN)', vat_code:'Ex.: LT100014934011', address:'Ex.: Str. Florilor nr. 7, ap. 3', city:'Ex.: Cluj-Napoca', email:'Ex.: facturi@pixelpirati.ro'},
    suppliers: {title:'Ex.: Papetăria Veselă SRL', taxid:'Ex.: RO12345678', country:'Ex.: RO', address:'Ex.: Bd. Muncii nr. 18, Cluj-Napoca'},
    products: {title:'Ex.: Mentenanță site · lunar', title_en:'Ex.: Website maintenance · monthly', unit:'Ex.: buc, oră, lună', unit_en:'Ex.: pcs, hour, month (completat automat pentru unitățile uzuale)', price:'Ex.: 300.00', currency:'Ex.: RON',
        description:'Ex.: Actualizări de securitate, backup zilnic, monitorizare și până la 2 ore de modificări.', description_en:'Ex.: Security updates, daily backups, monitoring and up to 2 hours of changes.'},
    series: {title:'Ex.: WEB', start:'Ex.: 1'},
    transactions: {title:'Ex.: Încasare WEB-12 de la Pixel Pirați', invoice:'', reference:'Ex.: OP 381 / extras martie', category:'Ex.: Combustibil, Software, Chirie'},
    purchases: {title:'Ex.: Abonament Figma martie', reference:'Ex.: FCT-004512'},
    assets: {title:'Ex.: Laptop MacBook Pro', amount:'Ex.: 6000.00', life:'Ex.: 36', reference:'Ex.: Factura EMAG 123456'},
    inventory: {title:'Ex.: Cană albă 330 ml', quantity:'Ex.: 24', reference:'Ex.: Factura furnizor FCT-118', amount:'Ex.: 180.00'},
    vehicles: {title:'Ex.: Dacia Logan gri', registration:'Ex.: CJ 12 ABC', vin:'Ex.: 17 caractere, din talon', owner:'Ex.: Ion Popescu (tu, ca persoană fizică)', reference:'Ex.: Comodat nr. 1 din 02.01.2026'},
    reminders: {title:'Ex.: Facturează reînnoirea domeniului exemplu.ro', lead:'Ex.: 14', body:'Ex.: 1 an, 89 lei; plătește înainte de 20 martie'},
    trips: {title:'Ex.: Montaj la client Pixel Pirați', route:'Ex.: Cluj-Napoca → Turda → Cluj-Napoca', quantity:'Ex.: 64', reference:'Ex.: 6,5 l/100 km'},
    employees: {title:'Ex.: Maria Ionescu', role:'Ex.: Asistent manager · 334302', location:'Ex.: Sediul PFA, Cluj-Napoca', amount:'Ex.: 4325', address:'Ex.: Str. Lalelelor nr. 2, Cluj-Napoca'},
    payroll: {title:'Ex.: Salariu martie · Maria'},
    filings: {title:'Ex.: D212 pentru 2025', reference:'Ex.: 1234567890', body:'Ex.: Depusă din SPV, recipisa e atașată mai jos.'},
    calendar: {title:'Ex.: Plătesc impozitul pe clădire', body:'Ex.: Plătesc pe ghiseul.ro și atașez dovada.'},
};

// [emoji, ce este, exemplu, tutorial asociat]
const explainers = {
    reminders: ['⏰','Mementourile te anunță la timp, în aplicație și pe e-mail: o factură de reînnoire (domeniu, găzduire, abonament), un contract care expiră, orice ai de ținut minte. Cele care se repetă trec singure la data următoare.','„Facturează reînnoirea domeniului exemplu.ro” · anual, pe 15 martie · anunță-mă cu 14 zile înainte · client Pixel Pirați.'],
    clients: ['🤝','Oamenii și firmele care te plătesc. Îi salvezi o dată, apoi îi alegi din listă pe fiecare factură.','Pixel Pirați SRL, CUI RO12345678, Cluj-Napoca. Pentru o firmă din UE treci codul de TVA cu prefixul țării, de exemplu DE123456789.'],
    suppliers: ['🏪','Cei de la care cumperi pentru PFA: magazine, programe, contabil, benzinărie.','Papetăria Veselă SRL, de la care iei hârtie și tonere.'],
    products: ['🍽️','Catalogul este „meniul” tău: ce vinzi, în ce unitate și la ce preț. Îl alegi din listă pe factură și nu mai scrii de fiecare dată.','„Mentenanță site” · lună · 300 lei. „Oră de consultanță” · oră · 150 lei.'],
    series: ['🔢','Seria este prefixul facturilor. Contur numerotează în continuare: WEB-1, WEB-2, WEB-3…','Faci site-uri și ții și cursuri? Folosește seria WEB pentru site-uri și seria CURS pentru cursuri.'],
    transactions: ['💸','Fiecare leu care intră sau iese, din cont sau în numerar. Din ele se face registrul de încasări și plăți, iar la PFA în sistem real impozitul se calculează pe bani încasați minus cheltuieli deductibile plătite.','Încasare: 2.000 lei de la Pixel Pirați pentru factura WEB-12. Plată: 200 lei benzină, deductibilă 50%.','km'],
    purchases: ['🛒','Facturile primite pentru lucruri cumpărate pentru PFA. Plata lor o înregistrezi separat, ca tranzacție.','Abonament Figma, 15 EUR, factura FCT-004512 din 3 martie.','laptop'],
    assets: ['💻','Echipamente scumpe (peste 2.500 lei) folosite mai mult de un an: laptop, telefon, aparat foto, mobilier, mașină. Nu se deduc deodată, ci treptat, lună de lună (amortizare).','Laptop de 6.000 lei pus în funcțiune pe 15 martie, amortizat în 36 de luni: 166,67 lei pe lună din aprilie, adică 1.500 lei deductibili în primul an.','laptop'],
    inventory: ['📦','Stocul înseamnă lucrurile de pe raft pe care le vinzi sau din care faci ce vinzi. Dacă vinzi doar servicii (programare, design, consultanță), probabil nu ai nevoie de el.','Faci căni personalizate. Cumperi 50 de căni albe: Intrare 50. Vinzi 12: Ieșire 12. La 31 decembrie numeri ce e pe raft: Inventar 38.','stoc'],
    vehicles: ['🚗','Mașina cu care umbli pentru PFA. Dacă e pe numele tău, o „împrumuți” PFA-ului printr-un contract de comodat.','Dacia Logan gri, CJ 12 ABC, tip Comodat, proprietar Ion Popescu.','km'],
    trips: ['🗺️','Foaia de parcurs este jurnalul mașinii: când, unde, de ce și câți km. Ea dovedește că bonurile de benzină țin de activitate.','14 martie · Cluj-Napoca → Turda → Cluj-Napoca · 64 km · montaj la client.','km'],
    employees: ['👋','Oamenii angajați cu contract de muncă la PFA. După salvare primești lista de pași pentru angajare.','Maria Ionescu, asistent manager, normă întreagă, de la 1 aprilie.'],
    payroll: ['🧮','Statul de plată lunar: cât primește omul și cât merge la stat.','Salariu martie · Maria · brut 4.325 lei.'],
    documents: ['📝','Contracte, oferte și procese-verbale completate automat din datele tale. Le salvezi ca PDF, le semnezi și încarci exemplarul semnat.','„Contract site web Pixel Pirați”, pornit din modelul „Contract de servicii”.'],
    filings: ['🗂️','Arhiva cu declarațiile depuse la ANAF: ce, când, indexul de încărcare și recipisa. Când întreabă cineva, ai răspunsul aici.','D212 pentru 2025 · Depusă · index 1234567890 · recipisa atașată.'],
    calendar: ['⏰','Sarcinile tale cu termen. Cele de rutină (declarații, extrase) apar automat; aici le adaugi pe ale tale.','„Plătesc impozitul pe clădire” · 31 martie · Obligatoriu.'],
};

const newRecord = (page, fields = {}) => href(page,'new') + (Object.keys(fields).length ? '?' + new URLSearchParams(fields) : '');

const tutorials = {
    km: {icon:'🚗', time:'3 min', title:'Decontez drumurile cu mașina',
        intro:'Spoiler: la PFA nu există „X lei pe km”, ca la angajați. Deduci <strong>cheltuielile reale</strong> (carburant, revizie, asigurare, rovinietă), iar foaia de parcurs arată că drumurile au fost pentru activitate.',
        steps:[
            ['Adaugă mașina în <em>Vehicule</em>. Dacă e pe numele tău, alege tipul <strong>Comodat</strong>.', 'Adaugă mașina', newRecord('vehicles',{type:'Comodat'})],
            ['În <em>Documente</em> creează un <strong>Comodat auto</strong> și un <strong>Predare-primire auto</strong>. Tu, ca persoană fizică, dai mașina gratuit PFA-ului. Semnează-le și trece numărul contractului la vehicul.', 'Creează comodatul', newRecord('documents',{type:'Comodat auto',title:'Comodat auto'})],
            ['După fiecare drum de serviciu, adaugă o deplasare în <em>Foaia de parcurs</em>: data, scopul, traseul, km și norma de consum. Drumurile obișnuite se adaugă apoi dintr-o atingere, iar luna se poate completa din zilele lucrate la clienți.', 'Deschide foaia de parcurs', href('trips')],
            ['La benzinărie cere <strong>bon cu CUI-ul PFA</strong> sau factură. Înregistrează-l ca <em>Plată</em>, cu categoria Combustibil și procentul deductibil, și atașează poza bonului.', 'Înregistrează bonul', newRecord('transactions',{title:'Carburant',type:'Plată',category:'Combustibil',deductible:'50'})],
            ['Procentul: <strong>50%</strong> dacă mașina e folosită și în scop personal; atunci foile de parcurs nu sunt obligatorii. <strong>100%</strong> doar dacă e folosită exclusiv pentru activitate (curse, livrări, agent comercial etc.), iar atunci foaia de parcurs este obligatorie: ea dovedește că nu ai drumuri personale.'],
            ['La final de lună, compară: km × normă ≈ litri din bonuri. Dacă bonurile sunt de două ori mai multe decât drumurile, ceva nu se leagă.'],
        ],
        example:'<strong>Martie:</strong> 3 drumuri la clienți, 410 km, normă 6,5 l/100 km → aproximativ 27 l justificați. Bonuri: 2 × 200 lei. Mașina merge și la munte în weekend, deci deduci 50%: <strong>200 lei</strong>.'},
    stoc: {icon:'📦', time:'2 min', title:'Ce e stocul și am nevoie de el?',
        intro:'Stocul înseamnă lucrurile pe care le ții ca să le vinzi sau din care faci ce vinzi: marfă, materii prime, ambalaje. Laptopul, imprimanta sau programele nu sunt stoc.',
        steps:[
            ['Vinzi doar servicii? Atunci <strong>nu ai nevoie de stoc</strong>. Poți trece peste acest tutorial. 🎉'],
            ['Când cumperi marfă: înregistrezi factura la <em>Achiziții</em> și o <strong>Intrare</strong> în stoc cu cantitatea.', 'Adaugă o intrare', newRecord('inventory',{type:'Intrare'})],
            ['Când vinzi: emiți factura și adaugi o <strong>Ieșire</strong> cu cantitatea vândută.', 'Adaugă o ieșire', newRecord('inventory',{type:'Ieșire'})],
            ['La <strong>31 decembrie</strong> numeri ce e fizic pe raft și treci un rând de tip <strong>Inventar</strong>. Dacă nu se potrivește cu intrările minus ieșirile, află de ce: spart, pierdut, dat cadou.', 'Fă inventarul', newRecord('inventory',{type:'Inventar',date:new Date().getFullYear() + '-12-31'})],
        ],
        example:'Faci căni personalizate. Cumperi 50 de căni albe (Intrare 50, 250 lei). Vinzi 12 (Ieșire 12). Spargi una 😬. La inventar găsești 37, nu 38. Notezi diferența la observații.'},
    bon: {icon:'🧾', time:'1 min', title:'Am un bon fiscal de la magazin',
        intro:'Bonul e documentul care justifică o cheltuială mică. Cel mai sigur este să ai pe el <strong>CUI-ul PFA</strong>: spune la casă „cu CUI, vă rog” înainte să plătești.',
        steps:[
            ['Adaugă o <em>Plată</em>: explicație clară, data de pe bon și suma.', 'Adaugă plata', newRecord('transactions',{type:'Plată',method:'Numerar'})],
            ['Completează procentul deductibil: 100% pentru lucruri folosite doar în activitate, mai puțin dacă le folosești și acasă.'],
            ['Salvează și <strong>atașează o poză a bonului</strong>. Hârtia termică se șterge în câteva luni, poza rămâne.'],
        ],
        example:'Bon Papetăria Veselă: 2 topuri de hârtie, 58 lei, cu CUI-ul PFA. Plată numerar, 100% deductibil, poza atașată.'},
    incasare: {icon:'✅', time:'1 min', title:'Am încasat o factură',
        intro:'Factura nu devine „Încasată” singură: legi banii primiți de factură.',
        steps:[
            ['Adaugă o <em>Încasare</em> cu suma primită și alege factura la „Factură asociată” (în Detalii suplimentare).', 'Adaugă încasarea', newRecord('transactions',{type:'Încasare',method:'Bancă'})],
            ['Ai multe încasări? Importă extrasul CSV de la bancă și bifează doar rândurile PFA.', 'Importă extrasul', href('transactions','import')],
            ['Plată în euro? Completează cursul în lei din ziua încasării.'],
        ],
        example:'Pixel Pirați plătește 2.000 lei pentru WEB-12. Încasare · Bancă · factura WEB-12, iar factura trece pe „Încasată”.'},
    storno: {icon:'↩️', time:'1 min', title:'Am greșit o factură deja emisă',
        intro:'O factură emisă nu se mai modifică și nu se șterge. Se anulează cu o <strong>factură storno</strong> (cu minus), apoi se emite una corectă.',
        steps:[
            ['Deschide factura greșită și apasă <strong>Stornează factura</strong>.', 'Deschide facturile', href('invoices')],
            ['Verifică ciorna (aceleași rânduri, cu minus; în valută, la cursul facturii originale) și emite-o.'],
            ['Apasă <strong>Duplică factura</strong> pe originală, corectează greșeala și emite factura bună.'],
            ['Client din România? Trimite în e-Factura atât storno-ul, cât și factura nouă.', 'Deschide e-Factura', href('efactura')],
        ],
        example:'WEB-12 a plecat cu 2.000 lei în loc de 1.800. Emiți WEB-13 storno (−2.000), apoi WEB-14 corectă (1.800).'},
    laptop: {icon:'💻', time:'2 min', title:'Mi-am cumpărat un laptop pentru PFA',
        intro:'Echipamentele scumpe nu sunt cheltuieli obișnuite: peste <strong>2.500 lei</strong> și cu durată de folosire de peste un an, devin <strong>mijloace fixe</strong> și se deduc treptat, prin amortizare.',
        steps:[
            ['Cere factură pe datele PFA și înregistreaz-o la <em>Achiziții</em>.', 'Adaugă achiziția', newRecord('purchases',{title:'Laptop pentru activitate'})],
            ['Înregistrează plata la <em>Încasări și plăți</em>.', 'Adaugă plata', newRecord('transactions',{title:'Plată laptop',type:'Plată',category:'Mijloace fixe'})],
            ['Sub 2.500 lei: e o cheltuială obișnuită, deductibilă la plată. Peste 2.500 lei: adaugă-l la <em>Mijloace fixe</em> cu durata în luni; Contur calculează amortizarea și o include la taxe. La plată pune 0% deductibil, ca să nu deduci totul deodată.', 'Adaugă mijlocul fix', newRecord('assets',{title:'Laptop'})],
        ],
        example:'Laptop de 6.000 lei, amortizat pe 3 ani: aproximativ 2.000 lei deductibili pe an, nu 6.000 în luna cumpărării.'},
    lunar: {icon:'🔁', time:'1 min', title:'Factura lunară, fără să o mai scriu',
        intro:'Ai un client căruia îi facturezi același lucru în fiecare lună? Contur pregătește singur ciorna, tu doar o verifici și o emiți.',
        steps:[
            ['Emite prima factură ca de obicei. În descriere poți scrie <code>{luna}</code> (sau <code>{month}</code> în engleză): se înlocuiește automat cu luna facturată.', 'Factură nouă', href('invoices','new')],
            ['Deschide factura emisă și, la <strong>🔁 Facturare lunară automată</strong>, alege ziua din lună și apasă <strong>Activează</strong>.'],
            ['În ziua aleasă apare o ciornă nouă în <em>Facturi</em> (și ca sarcină pe pagina principală). Verifică suma, apoi <strong>Emite factura</strong>. Nimic nu se emite fără tine.', 'Vezi facturile', href('invoices')],
        ],
        example:'„Mentenanță site · {luna}” emisă pe 5 noiembrie, cu facturare lunară pe 5: pe 5 decembrie găsești ciorna „Mentenanță site · decembrie 2026”, cu aceeași sumă și același client.'},
    email: {icon:'✉️', time:'2 min', title:'Trimit factura pe e-mail din aplicație',
        intro:'Factura pleacă direct către client, cu mesaj în limba lui, atașată ca pagină (se deschide în orice browser) și, când ANAF răspunde, și ca PDF oficial.',
        steps:[
            ['O singură dată: creează în hPanel → <em>E-mailuri</em> o adresă pe domeniul tău (de exemplu facturi@domeniul-tau.ro) și treci-o în Setări la <strong>Expeditor</strong>.', 'Deschide Setări', href('settings')],
            ['Completează e-mailul clientului (la Clienți), ca să fie precompletat.', 'Vezi clienții', href('clients')],
            ['Pe factura emisă apasă <strong>✉ Trimite pe e-mail</strong>, verifică mesajul și trimite. La facturile restante ai și <strong>✉ Trimite reminder</strong>.'],
        ],
        example:'Clientului din Germania îi pleacă „Invoice WEB-12 · Popescu Ion PFA” în engleză, cu IBAN-ul și scadența în mesaj. Pe factură rămâne notat: „Trimisă la ap@kunde.de · 2026-12-02 10:15”.'},
    lunarTva: {icon:'🗓️', time:'2 min', title:'Ce depun lunar când am cod de TVA (D390, D301)',
        intro:'Cu codul special de TVA (art. 317) rămâi neplătitor de TVA, dar ai două declarații lunare, doar în lunile în care ai avut operațiuni. Termen: 25 ale lunii următoare.',
        steps:[
            ['Facturile către firme din UE și achizițiile de servicii din străinătate se strâng automat în pagina <strong>TVA UE · D390</strong>.', 'Deschide TVA UE', href('vat')],
            ['<strong>D390</strong>: dacă ai facturat firmelor din UE sau ai cumpărat servicii de la firme din UE. Copiezi rândurile (P și S) în formularul ANAF sau descarci CSV-ul.'],
            ['<strong>D301</strong>: dacă ai cumpărat servicii din străinătate (Google, Adobe, Figma, hosting). Plătești TVA-ul de 21% pe ele, fără drept de deducere.'],
            ['După depunere, înregistrează-le la <em>Depuneri și recipise</em>, ca sarcinile să dispară din calendar.', 'Depuneri', href('filings')],
        ],
        example:'În noiembrie ai facturat 5.000 lei unui client din Germania și ai plătit Google Workspace 60 lei: D390 cu un rând P (5.000) și unul S (60); D301 cu bază 60 lei și TVA 13 lei de plătit până pe 25 decembrie.'},
};

const tutorialFor = {vat:'lunarTva', transactions:'km', purchases:'laptop', inventory:'stoc', vehicles:'km', trips:'km', invoices:'storno'};

function explainer(page) {
    const item = explainers[page];
    if (!item) return '';
    const [icon,what,example,tutorial] = item;
    return '<details class="explainer"><summary><span aria-hidden="true">' + icon + '</span> Ce înseamnă asta?</summary><p>' + what + '</p><p class="explainer-example"><strong>Exemplu:</strong> ' + example + '</p>'
        + (tutorial ? '<p><a data-nav href="' + href('tutorials',tutorial) + '">' + tutorials[tutorial].icon + ' Tutorial: ' + esc(tutorials[tutorial].title) + ' →</a></p>' : '') + '</details>';
}

function applyExamples(form, page) {
    const examples = formExamples[page] || {};
    for (const [name,text] of Object.entries(examples)) {
        const control = form.elements[name];
        if (text && control && 'placeholder' in control && !control.placeholder) control.placeholder = text;
    }
}

// Tutorials about a feature that was turned off are hidden with it.
const tutorialFeature = {km:'vehicles', stoc:'inventory', laptop:'assets', lunarTva:'vat'};
const shownTutorials = () => Object.entries(tutorials).filter(([key]) => !featureOff(tutorialFeature[key]));

function tutorialsPage(id) {
    const tutorial = tutorials[id];
    if (tutorial) {
        return '<a data-nav class="back" href="' + href('tutorials') + '">← Tutoriale</a>'
            + '<header class="page-head"><h1><span aria-hidden="true">' + tutorial.icon + '</span> ' + esc(tutorial.title) + '</h1><span class="badge">⏱ ' + tutorial.time + '</span></header>'
            + '<section class="card tutorial"><p class="tutorial-intro">' + tutorial.intro + '</p><ol class="tutorial-steps">'
            + tutorial.steps.map(([text,label,url]) => '<li><p>' + text + '</p>' + (label ? '<a class="secondary" data-nav href="' + url + '">' + esc(label) + ' →</a>' : '') + '</li>').join('')
            + '</ol><div class="tutorial-example"><p class="eyebrow">Exemplu din viața reală</p><p>' + tutorial.example + '</p></div>'
            + '<p class="form-help">Tutorialele simplifică regulile ca să te pună pe drumul bun. În situații speciale verifică regula oficială sau întreabă un contabil.</p></section>'
            + '<nav class="tutorial-next" aria-label="Alte tutoriale">' + shownTutorials().filter(([key]) => key !== id).slice(0,3)
                .map(([key,item]) => '<a data-nav href="' + href('tutorials',key) + '">' + item.icon + ' ' + esc(item.title) + '</a>').join('') + '</nav>';
    }
    return '<header class="page-head"><h1>Tutoriale scurte</h1></header><p class="form-help">Câte un minut sau trei. Fără jargon, cu exemple, și cu butoane care deschid direct formularul potrivit.</p>'
        + '<div class="tutorial-grid">' + shownTutorials().map(([key,item]) => '<a class="card tutorial-card" data-nav href="' + href('tutorials',key) + '"><span class="tutorial-icon" aria-hidden="true">' + item.icon + '</span><strong>' + esc(item.title)
            + '</strong><span class="muted small">⏱ ' + item.time + '</span></a>').join('')
        + '<a class="card tutorial-card" data-nav href="' + href('guides','f150') + '"><span class="tutorial-icon" aria-hidden="true">🔐</span><strong>Acces SPV cu formularul 150</strong><span class="muted small">⏱ 5 min · pas inițial</span></a></div>';
}

function guideCard([title,url,steps], key) {
    const detailed = ['f150','d700'].includes(key);
    return '<article class="card"><header class="step-title"><h2>' + esc(title) + '</h2>'
        + badge(key === 'f150' ? 'Pas inițial' : 'După caz') + '</header><ol>' + steps.map(step => '<li>' + esc(step) + '</li>').join('')
        + '</ol>' + (detailed ? '<p><a data-nav href="' + href('guides',key) + '">Ghid pas cu pas →</a></p>' : '') + (['d390','d301'].includes(key) ? '<p><a data-nav href="' + href('vat') + '">Calculat automat din facturi și achiziții →</a></p>' : '')
        + '<a target="_blank" rel="noopener" href="' + esc(url) + '">Formular și instrucțiuni oficiale ↗</a></article>';
}

function spvReady() {
    return Boolean(data.efactura?.connected) || data.rows.some(row => row.kind === 'filings' && row.type === 'F150' && ['Depusă','Acceptată'].includes(row.status));
}

function f150Guide() {
    const filing = data.rows.filter(row => row.kind === 'filings' && row.type === 'F150').sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')))[0];
    const li = items => items.map(item => '<li>' + item + '</li>').join('');
    return '<a data-nav class="back" href="' + href('guides') + '">← Declarații ANAF</a>'
        + '<header class="page-head"><h1>Formularul 150 · acces SPV pentru PFA</h1>' + badge(filing ? filing.status || 'De pregătit' : 'Pas inițial') + '</header>'
        + '<section class="card"><p>Formularul 150 este cererea prin care titularul PFA înregistrează PFA ca utilizator al Spațiului Privat Virtual (SPV). Se depune <strong>o singură dată</strong>, la început. După aprobare poți transmite și descărca facturi din RO e-Factura, poți conecta Contur la ANAF și primești în SPV mesajele pentru CUI-ul PFA.</p>'
        + '<p class="form-help">Dacă depui prin împuternicit, acesta folosește formularul 151, cu împuternicirea în locul documentelor de mai jos.</p></section>'
        + '<section class="card"><h2>1. Ce îți trebuie</h2><ol>' + li([
            '<strong>Certificat digital calificat</strong> pe numele tău (token USB sau certificat cloud), cu aplicația de semnare instalată.',
            '<strong>Adobe Acrobat Reader</strong> (formularul ANAF este un PDF inteligent și nu funcționează corect în browser sau în Previzualizare/Preview).',
            '<strong>CUI-ul PFA</strong>' + (data.profile.taxid ? ' (în Setări: <strong>' + esc(data.profile.taxid) + '</strong>)' : ' — completează-l în <a data-nav href="' + href('settings') + '">Setări</a>') + ' și o adresă de e-mail la care primești răspunsul ANAF.',
        ]) + '</ol></section>'
        + '<section class="card"><h2>2. Pregătește arhiva ZIP</h2><p>Scanează documentele în PDF, lizibil, apoi <strong>semnează electronic fiecare fișier</strong> cu certificatul calificat (în Adobe Reader: <em>Instrumente → Certificate → Semnează digital</em>, alege certificatul, introdu PIN-ul și salvează).</p>'
        + '<p>Arhiva trebuie să conțină exact aceste trei documente semnate:</p><ul>' + li([
            '<strong>Documentul de confirmare</strong> — semnat electronic.',
            '<strong>Cartea de identitate</strong> a titularului PFA — copie PDF, ambele fețe dacă este cazul, semnată electronic.',
            '<strong>Rezoluția de la ONRC</strong> privind înregistrarea PFA — semnată electronic.',
        ]) + '</ul><p class="form-help">Folosește nume simple, fără diacritice sau spații, de exemplu <code>confirmare.pdf</code>, <code>ci.pdf</code>, <code>rezolutie_onrc.pdf</code>. Pe Mac: selectează cele trei fișiere → clic dreapta → <em>Comprimă</em>; pe Windows: clic dreapta → <em>Trimite către → Folder comprimat (zip)</em>. Verifică după arhivare că fiecare PDF își păstrează semnătura (deschide-l din arhivă: Adobe arată banda „Semnat”).</p></section>'
        + '<section class="card"><h2>3. Completează, atașează și semnează formularul</h2><ol>' + li([
            'Descarcă formularul 150 de pe anaf.ro → Servicii online → <em>Înregistrare/înrolare persoane fizice/juridice</em> și deschide-l în Adobe Reader.',
            'Completează CUI-ul PFA, datele tale de identificare ca titular, adresa de e-mail și datele certificatului digital cu care vei accesa SPV.',
            'Atașează la formular arhiva ZIP pregătită la pasul 2.',
            'Apasă <em>Validare</em> și corectează erorile semnalate.',
            '<strong>Semnează formularul</strong> cu același certificat calificat și salvează PDF-ul semnat.',
        ]) + '</ol></section>'
        + '<section class="card"><h2>4. Depune și urmărește răspunsul</h2><ol>' + li([
            'Încarcă PDF-ul semnat la <em>Depunere declarații</em> (anaf.ro → Servicii online → Declarații electronice).',
            'Notează <strong>indexul de încărcare</strong> și descarcă recipisa. Înregistreaz-o mai jos ca depunere F150.',
            'ANAF verifică documentele și trimite răspunsul pe e-mail, de regulă în câteva zile lucrătoare. Dacă cererea este respinsă, corectează motivul indicat (de obicei un document nesemnat sau ilizibil) și depune din nou.',
            'După aprobare, intră în SPV cu certificatul și verifică dacă apare CUI-ul PFA. Apoi conectează Contur la e-Factura.',
        ]) + '</ol><div class="actions">'
        + (filing ? '<a class="secondary" data-nav href="' + href('filings',filing.id) + '">Vezi depunerea F150</a>'
            : '<a class="primary" data-nav href="' + href('filings','new-f150') + '">Înregistrează depunerea</a>')
        + '<a class="secondary" data-nav href="' + href('efactura') + '">Conectează e-Factura</a>'
        + '<a target="_blank" rel="noopener" href="https://www.anaf.ro/anaf/internet/ANAF/servicii_online/inregistrare_utilizatori">Pagina ANAF ↗</a></div></section>';
}

function guides(id) {
    if (id === 'f150') return f150Guide();
    if (id === 'd700') {
        return '<a data-nav class="back" href="' + href('guides') + '">← Declarații ANAF</a>'
            + '<header class="page-head"><h1>Solicită codul special de TVA</h1></header>'
            + guideCard(data.guides.d700,'d700')
            + '<section class="card"><h2>După depunere</h2><div class="actions">'
            + '<a class="secondary" data-nav href="' + href('filings','new-d700') + '">Înregistrează depunerea</a>'
            + '<a class="secondary" data-nav href="' + href('settings') + '">Salvează codul confirmat</a></div></section>';
    }
    return '<header class="page-head"><h1>Declarații ANAF</h1><a data-nav class="secondary" href="' + href('filings') + '">Depuneri și recipise</a></header><div class="guide-grid">'
        + Object.entries(data.guides).map(([key,guide]) => guideCard(guide,key)).join('') + '</div>';
}

// ---------- Employees and payroll, explained ----------
// Same rules as estimatePayroll() on the server: CAS 25%, CASS 10% and income tax 10% are withheld from the gross salary;
// CAM 2.25% is paid on top by the employer. A personal deduction lowers only the base of the income tax.
function payrollMath(gross, deduction = 0, exempt = 0) {
    const base = Number(gross || 0) - Number(exempt || 0);
    const cas = Math.round(base * .25), cass = Math.round(base * .10);
    const tax = Math.round(Math.max(0, base - cas - cass - Number(deduction || 0)) * .10), cam = Math.round(base * .0225);
    const net = Math.round((Number(gross || 0) - cas - cass - tax) * 100) / 100;
    return {gross:Number(gross || 0), cas, cass, tax, cam, net, budget:cas + cass + tax + cam, total:net + cas + cass + tax + cam};
}

// The whole cycle, from hiring to the monthly D112, in a few steps; shown on both pages.
function payrollGuide(open = true) {
    const example = payrollMath(4325);
    return '<details class="card payroll-guide"' + (open ? ' open' : '') + '><summary><h2>Cum funcționează, pe scurt</h2></summary>'
        + '<ol class="payroll-steps">'
        + '<li><strong>Angajarea, o singură dată.</strong> Înainte de prima zi: fișa de aptitudine de la medicina muncii, contractul semnat, apoi contractul transmis în REGES-ONLINE cel târziu cu o zi înainte. '
            + 'Pașii, cu termene și instrucțiuni oficiale, apar pe pagina fiecărui <a data-nav href="' + href('employees') + '">angajat</a> după salvare.</li>'
        + '<li><strong>În fiecare lună: statul de plată.</strong> Pornești de la <em>salariul brut</em> din contract (cel negociat) și de la zilele lucrate.</li>'
        + '<li><strong>Din brut se rețin trei sume</strong>, pe care tu le plătești statului în numele salariatului: '
            + '<abbr title="Contribuția de asigurări sociale">CAS</abbr> 25% (pensia), <abbr title="Contribuția de asigurări sociale de sănătate">CASS</abbr> 10% (sănătatea) '
            + 'și impozitul 10%, calculat din ce rămâne după CAS, CASS și deducerea personală. Ce rămâne este <em>netul</em>, banii pe care îi primește omul.</li>'
        + '<li><strong>Tu plătești în plus</strong> <abbr title="Contribuția asiguratorie pentru muncă">CAM</abbr> 2,25% din brut. Asta nu se scade din salariu: e costul tău de angajator.</li>'
        + '<li><strong>Plățile.</strong> Netul îl plătești salariatului (de obicei prin bancă, la data din contract). CAS, CASS, impozitul și CAM le declari în <strong>D112</strong> '
            + 'și le plătești la ANAF până pe <strong>25 ale lunii următoare</strong>. Aplicația îți amintește de stat și de D112 la Acasă.</li>'
        + '</ol>'
        + '<div class="payroll-example"><p><strong>Exemplu:</strong> brut ' + format(example.gross) + ' lei → salariatul primește <strong>' + format(example.net) + ' lei</strong> net; '
            + 'la stat merg ' + format(example.cas + example.cass + example.tax) + ' lei reținuți din salariu + ' + format(example.cam) + ' lei CAM; costul tău total: <strong>' + format(example.total) + ' lei</strong> pe lună.</p>'
            + payrollBar(example) + '<p class="muted small">Fără deducere personală și fără sumă neimpozabilă; pentru cifrele exacte folosește <a data-nav href="' + href('payroll','estimate') + '">simularea</a> sau contabilul.</p></div>'
        + '</details>';
}

// One bar: where each leu of the total cost goes (SVG, so the widths need no inline style).
function payrollBar(m) {
    const total = Number(m.total) || 1;
    const parts = [['net','Net pentru salariat',m.net],['cas','CAS',m.cas],['cass','CASS',m.cass],['tax','Impozit',m.tax],['cam','CAM',Number(m.cam || 0) + Number(m.extra || 0)]];
    let x = 0;
    const rects = parts.filter(([, , value]) => Number(value) > 0).map(([key,label,value]) => {
        const width = Number(value) / total * 100, rect = '<rect class="pay-' + key + '" x="' + x.toFixed(3) + '" y="0" width="' + width.toFixed(3) + '" height="10"><title>' + esc(label + ': ' + format(value) + ' lei') + '</title></rect>';
        x += width;
        return rect;
    }).join('');
    return '<svg class="payroll-bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="' + esc('Din costul total de ' + format(m.total) + ' lei: net ' + format(m.net) + ', CAS ' + format(m.cas) + ', CASS ' + format(m.cass) + ', impozit ' + format(m.tax) + ', CAM ' + format(m.cam)) + '">' + rects + '</svg>'
        + '<div class="legend payroll-legend"><span class="pay-net">Net salariat</span><span class="pay-cas">CAS 25%</span><span class="pay-cass">CASS 10%</span><span class="pay-tax">Impozit 10%</span><span class="pay-cam">CAM 2,25%</span></div>';
}

// A saved payroll: what each amount is, who gets it and by when, and whether the amounts match the usual rates.
function payrollBreakdown(row) {
    const m = {gross:Number(row.gross), cas:Number(row.cas), cass:Number(row.cass), tax:Number(row.tax), cam:Number(row.cam), extra:Number(row.extra || 0), net:Number(row.net), total:Number(row.total)};
    const expected = payrollMath(row.gross);
    const differs = ['cas','cass','cam'].filter(key => Math.abs(m[key] - expected[key]) > 1);
    const due = row.period ? shiftMonth(row.period,1) + '-25' : '';
    const employee = data.rows.find(item => item.id === row.employee);
    const filed = data.rows.some(item => item.kind === 'filings' && item.type === 'D112' && item.period === row.period && ['Depusă','Acceptată'].includes(item.status));
    const line = (label, value, note, sign = '') => '<tr><td>' + label + '<br><small class="muted">' + note + '</small></td><td class="num">' + sign + format(value) + ' lei</td></tr>';
    return '<section class="card payroll-breakdown"><h2>Ce înseamnă statul ' + (row.period ? 'pe ' + esc(monthLabel(row.period)) : '') + '</h2>'
        + '<div class="table-wrap"><table><tbody>'
        + line('Salariu brut', m.gross, 'Suma din contract pentru luna lucrată.')
        + line('CAS reținut', m.cas, 'Pensia salariatului, 25% din brut.', '− ') + line('CASS reținut', m.cass, 'Sănătatea salariatului, 10% din brut.', '− ')
        + line('Impozit reținut', m.tax, '10% din brut minus CAS, CASS și deducerea personală.', '− ')
        + '<tr class="subtotal"><td><strong>Net de plătit salariatului</strong></td><td class="num"><strong>' + format(m.net) + ' lei</strong></td></tr>'
        + line('CAM', m.cam, 'Plătită de tine, peste salariu: 2,25% din brut.', '+ ') + (m.extra ? line('Alte contribuții', m.extra, 'Suportate de tine.', '+ ') : '')
        + '<tr class="subtotal"><td><strong>Costul tău total</strong></td><td class="num"><strong>' + format(m.total) + ' lei</strong></td></tr>'
        + '</tbody></table></div>' + payrollBar(m)
        + '<h3>Cui plătești și până când</h3><ul class="payroll-pay">'
        + '<li><strong>' + format(m.net) + ' lei</strong> către ' + esc(employee?.title || 'salariat') + ', la data de plată din contract (de obicei prin transfer bancar).</li>'
        + '<li><strong>' + format(Number(row.budget)) + ' lei</strong> către ANAF (CAS + CASS + impozit + CAM' + (m.extra ? ' + alte contribuții' : '') + ')' + (due ? ', până pe <strong>' + esc(shortDate(due)) + ' ' + due.slice(0,4) + '</strong>' : '') + ', '
            + 'după ce depui D112 pentru ' + (row.period ? esc(monthLabel(row.period)) : 'lună') + '. ' + (filed ? badge('D112 depusă') : '<a data-nav href="' + href('guides','d112') + '">Ghid D112 →</a> · <a data-nav href="' + href('filings','new') + '?type=D112&title=' + encodeURIComponent('D112 ' + (row.period ? monthLabel(row.period) : '')) + '&period=' + esc(row.period || '') + '">Înregistrează depunerea</a>') + '</li></ul>'
        + (differs.length ? '<p class="notice">' + differs.map(key => key.toUpperCase() + ' introdus ' + format(m[key]) + ' lei; după cota obișnuită ar fi ' + format(expected[key]) + ' lei').join('; ')
            + '. Diferența poate fi corectă (sumă neimpozabilă, scutiri, zile lucrate); verifică cu statul de la contabil.</p>' : '')
        + '</section>';
}

// On an employee: what the salary means every month, and the next step.
function employeeCostCard(row) {
    if (!Number(row.amount)) return '';
    const m = payrollMath(row.amount), period = data.today.slice(0,7);
    const query = new URLSearchParams({employee:row.id, period, title:'Salariu ' + monthLabel(period) + ' · ' + row.title, gross:String(m.gross), cas:String(m.cas), cass:String(m.cass), tax:String(m.tax), cam:String(m.cam)});
    return '<section class="card"><h2>Cât te costă lunar</h2><p>Din brutul de <strong>' + format(m.gross) + ' lei</strong>, ' + esc(row.title) + ' primește aproximativ <strong>' + format(m.net) + ' lei</strong> net. '
        + 'Costul tău total e <strong>' + format(m.total) + ' lei</strong> pe lună (cu CAM), iar ' + format(m.budget) + ' lei din el merg la stat, prin D112.</p>' + payrollBar(m)
        + '<p class="muted small">Estimare fără deducere personală. Cifrele exacte le dă statul de plată.</p>'
        + '<div class="actions"><a class="primary" data-nav href="' + href('payroll','new') + '?' + query + '">＋ Stat de plată pentru ' + esc(monthLabel(period)) + '</a>'
        + '<a class="secondary" data-nav href="' + href('payroll','estimate') + '?gross=' + encodeURIComponent(m.gross) + '">Simulează cu deduceri</a></div></section>';
}

function payrollEstimate() {
    return '<header class="page-head"><h1>Simulare cost salarial</h1>' + badge('Opțional') + '</header>'
        + '<section class="card"><p>Estimare orientativă pentru condiții normale de muncă în 2026. Introdu deducerea personală, suma neimpozabilă și diferențele suportate de PFA după ce confirmi că se aplică.</p>'
        + '<p><a href="https://static.anaf.ro/static/10/Anaf/legislatie/OUG_89_2025.pdf" target="_blank" rel="noopener">Condiții pentru suma neimpozabilă ↗</a></p>'
        + '<form id="pay-estimate"><div class="fields">' + field('period','Luna',data.today.slice(0,7),'month',true)
        + field('gross','Brut (lei)',new URLSearchParams(location.search).get('gross') || '','text',true) + field('deduction','Deduceri confirmate (lei)')
        + field('exempt','Sumă neimpozabilă confirmată (lei)') + field('extra','Diferențe suportate de PFA (lei)')
        + '</div><p class="form-help">Alege o lună din 2026 și introdu salariul brut. Lasă celelalte sume goale dacă sunt zero. Pentru zecimale folosește punctul, de exemplu 125.50.</p><button class="primary">Calculează</button><p role="alert"></p><p class="form-status" data-form-status role="status"></p><div id="pay-result" aria-live="polite"></div></form></section>';
}

// ---------- Annual taxes: estimate, prefilled by the assistant, and ways to pay less ----------
const taxFieldNames = {cas_exempt:'Scutit de CAS', cass_exception:'Excepție de la CASS minim', income_exempt:'Scutit de impozit', loss:'Pierderi fiscale de recuperat',
    elected:'Bază CAS aleasă', paid:'Plăți deja făcute pentru D212', income:'Încasări până la 31 decembrie', costs:'Cheltuieli deductibile până la 31 decembrie'};

// General, always true for a PFA in the real system; the figures and the current limits come from the assistant, with sources.
const taxMethods = [
    ['Înregistrează toate cheltuielile activității','Orice cheltuială făcută pentru activitate, cu document pe numele PFA (factură, bon cu CUI), scade venitul net, deci și CASS-ul și impozitul. Verifică la Încasări și plăți că nu lipsește nimic.','transactions'],
    ['Contează anul în care plătești','În sistem real cheltuiala se deduce în anul plății. Ce oricum ai plăti la început de an (abonamente anuale, echipamente sub plafonul de mijloc fix) poți plăti până pe 31 decembrie.','purchases'],
    ['Atenție la pragurile CAS și CASS','CAS se calculează pe o bază fixă după praguri de salarii minime: puțin peste un prag, CAS crește cu mii de lei. Calculul de mai sus îți arată cât de aproape ești.',''],
    ['Echipamentele scumpe se amortizează','Peste plafonul de mijloc fix, echipamentul nu se deduce dintr-odată, ci lunar. Înregistrează-l la Mijloace fixe ca amortizarea să intre automat în calcul.','assets'],
    ['Pierderile din anii trecuți','O pierdere fiscală se recuperează din profitul anilor următori, în limitele legii. Completeaz-o mai sus dacă ai avut.',''],
    ['Redirecționează o parte din impozit','Prin D212 poți direcționa o parte din impozit către o organizație non-profit. Nu te costă nimic în plus; procentul actual îl găsești în instrucțiunile D212.',''],
];

// Benefits with a yearly cap: not counted automatically (the estimate would deduct them in full), only explained,
// with how much of the cap is used this year. The caps themselves are in one place, TAX_CAPS on the server (data.taxCaps).
const taxCapped = [
    {key:'sport', title:'🏋️ Abonament sport', text:cap => 'Abonamentul la sală, piscină sau fitness, la un furnizor cu cod CAEN 9311, 9312 sau 9313 și cu factura pe PFA: ghidurile fiscale actuale îl dau deductibil până la ' + cap + ' pe an de persoană. Pentru angajați îl poți oferi ca beneficiu, în aceeași limită și cel mult 33% din salariul de bază lunar.'},
    {key:'medical', title:'🩺 Abonament medical și asigurare voluntară de sănătate', text:cap => 'Abonamentele la clinici private și asigurările voluntare de sănătate sunt deductibile până la ' + cap + ' pe an de persoană.'},
    {key:'pension', title:'🏦 Pensie facultativă (pilonul III)', text:cap => 'Contribuțiile la un fond de pensii facultative sunt deductibile până la ' + cap + ' pe an. Banii rămân ai tăi, pentru pensie.'},
    {key:'home', title:'🏠 Biroul de acasă', text:() => 'Dacă sediul PFA e acasă, partea din chirie și utilități corespunzătoare suprafeței folosite pentru activitate e deductibilă. Păstrează un calcul simplu: metri pătrați de birou din total.'},
    {key:'car', title:'🚗 Mașina', text:() => 'Cu mașina folosită și personal se deduce 50% din combustibil, întreținere și taxe; 100% doar cu foaie de parcurs, dacă o folosești exclusiv pentru activitate.'},
    {key:'protocol', title:'🤝 Protocol', text:cap => 'Mesele, tratațiile și cadourile pentru clienți și parteneri de afaceri, cu factura pe PFA, sunt deductibile până la ' + cap + '. Notează pe document cu cine și în ce scop a fost întâlnirea.'},
];

// The latest euro rate in the records (invoices and payments in EUR), to show the caps given in euro in lei.
function eurRate() {
    const rows = data.rows.filter(row => row.currency === 'EUR' && Number(row.rate) > 0 && (row.rate_date || row.date));
    const last = rows.sort((a,b) => String(b.rate_date || b.date).localeCompare(String(a.rate_date || a.date)))[0];
    return last ? {rate:Number(last.rate), date:String(last.rate_date || last.date)} : null;
}

// How much of a cap is used this year: payments in its category or with its words; the cap in lei, what is left, what is over.
function taxCapUsage(key) {
    const cap = data.taxCaps?.[key];
    if (!cap) return null;
    const year = data.today.slice(0,4), words = cap.words || [];
    const paid = data.rows.filter(row => row.kind === 'transactions' && row.type === 'Plată' && String(row.date || '').startsWith(year)
        && (paymentCategory(row) === cap.category || words.some(word => selectNormalize([row.title, row.reference].join(' ')).includes(word))));
    const used = paid.reduce((sum,row) => sum + (Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1)),0);
    const rate = cap.eur ? eurRate() : null;
    // The percent cap applies to gross income minus the other deductible costs: the net income with this spending added back.
    const limit = cap.eur ? (rate ? Math.round(cap.eur * rate.rate * 100) / 100 : null) : Math.max(0, Number(data.summary?.net || 0) + used) * cap.percent / 100;
    return {cap, used, payments:paid.length, rate, limit, remaining:limit === null ? null : Math.max(0, limit - used), over:limit !== null && used > limit ? used - limit : 0};
}

// The cap as words: „echivalentul a 100 EUR (≈ 497,50 lei)” or „2% din baza de calcul (…)”.
function taxCapText(key) {
    const usage = taxCapUsage(key);
    if (!usage) return 'un plafon anual';
    if (usage.cap.percent) return usage.cap.percent + '% din baza de calcul (venitul brut minus celelalte cheltuieli deductibile)';
    return 'echivalentul a ' + usage.cap.eur + ' EUR' + (usage.limit !== null ? ' (≈ ' + format(usage.limit) + ' lei)' : '');
}

// One line: how much is used and how much is left this year.
function taxCapLine(key) {
    const usage = taxCapUsage(key);
    if (!usage) return '';
    const year = data.today.slice(0,4);
    if (usage.limit === null) return 'Folosit în ' + year + ': ' + format(usage.used) + ' lei. Plafonul e în euro: adaugă o factură sau o plată în EUR, cu cursul, ca să-l calculez în lei.';
    if (usage.over > 0) return 'Plafon depășit în ' + year + ': ai plătit ' + format(usage.used) + ' lei, plafonul e ≈ ' + format(usage.limit) + ' lei. Partea de ' + format(usage.over) + ' lei peste plafon nu se deduce: corectează procentul deductibil la plăți, ca estimarea să fie corectă.';
    return (usage.used > 0 ? 'Folosit în ' + year + ': ' + format(usage.used) + ' lei din ≈ ' + format(usage.limit) + ' lei. ' : 'Nimic folosit în ' + year + '. ') + 'Mai poți deduce ≈ ' + format(usage.remaining) + ' lei.'
        + (usage.rate ? ' Curs EUR ' + usage.rate.rate.toLocaleString('ro-RO',{maximumFractionDigits:4}) + ' din ' + shortDate(usage.rate.date) + ', ultimul din evidență.' : usage.cap.percent ? ' Calculat din venitul net de până acum.' : '');
}

// The usual deductible costs of a freelancer: what the records show this year, and what is missing.
function taxCostCheck() {
    const year = data.today.slice(0,4);
    const spent = {};
    data.rows.filter(row => row.kind === 'transactions' && row.type === 'Plată' && String(row.date || '').startsWith(year)).forEach(row => {
        const category = paymentCategory(row);
        spent[category] = (spent[category] || 0) + (Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1));
    });
    const usual = ['Software și abonamente','Telefon și internet','Utilități','Contabilitate și consultanță','Formare profesională','Echipamente sub 2.500 lei','Comisioane bancare','Transport și deplasări','Marketing și reclamă','Combustibil'];
    const found = usual.filter(name => spent[name] > 0), missing = usual.filter(name => !(spent[name] > 0));
    const hint = name => expenseCategories.find(([category]) => category === name)?.[2] || '';
    return '<h3>Cheltuielile tale din ' + year + '</h3>'
        + (found.length ? '<ul class="tax-costs">' + found.map(name => '<li><span class="badge paid">✓</span> ' + esc(name) + ' · <strong>' + format(spent[name]) + ' lei</strong></li>').join('') + '</ul>' : '')
        + (missing.length ? '<p class="form-help">Nicio plată înregistrată în ' + year + ' pentru categoriile de mai jos. Dacă ai avut astfel de costuri pentru activitate, cere factura pe PFA și înregistrează-le: fiecare leu deductibil scade CASS-ul și impozitul.</p>'
            + '<ul class="tax-costs missing">' + missing.map(name => '<li><strong>' + esc(name) + '</strong> · <span class="muted">' + esc(hint(name)) + '</span></li>').join('') + '</ul>'
            + '<p><a data-nav href="' + href('purchases','new') + '">＋ Adaugă o cheltuială</a></p>' : '');
}

function taxPrefillCard(p) {
    if (!p) return '';
    const when = new Intl.DateTimeFormat(uiLocale,{dateStyle:'medium', timeStyle:'short'}).format(new Date(p.at));
    const shown = value => value === '' ? '—' : /^\d/.test(value) ? format(value) + ' lei' : esc(value);
    return '<div class="tax-ai"><p class="muted small">Completat de asistent la ' + esc(when) + '. Verifică fiecare valoare: poți modifica orice câmp înainte de calcul.</p>'
        + (p.summary ? '<p>' + esc(p.summary) + '</p>' : '')
        + '<dl class="tax-why">' + Object.entries(p.fields || {}).map(([key,item]) => '<div><dt>' + esc(taxFieldNames[key] || key) + ' · <strong>' + shown(item.value) + '</strong></dt><dd>' + esc(item.why || '') + '</dd></div>').join('') + '</dl></div>';
}

function taxMethodsCard(p) {
    const personal = p?.optimizations || [];
    return '<section class="card" id="tax-methods"><h2>Cum plătești mai puțin, legal</h2>'
        + (personal.length ? '<h3>Pentru tine · de la asistent</h3><ol class="tax-methods personal">' + personal.map(item => '<li><p><strong>' + esc(item.title) + '</strong>'
                + (Number(item.saving) > 0 ? ' <span class="badge paid">≈ ' + format(item.saving) + ' lei economie</span>' : '') + (item.deadline ? ' <span class="badge pending">până pe ' + esc(shortDate(item.deadline)) + '</span>' : '') + '</p>'
                + '<p>' + esc(item.text) + '</p>' + (item.action ? '<p><strong>Ce faci acum:</strong> ' + esc(item.action) + '</p>' : '')
                + (item.source ? '<p class="muted small"><a href="' + esc(item.source) + '" target="_blank" rel="noopener noreferrer">Sursa ↗</a></p>' : '<p class="muted small">Fără sursă verificată: confirmă cu contabilul.</p>') + '</li>').join('') + '</ol>'
            : data.scout?.hasKey && !featureOff('scout') ? '<p class="form-help">Apasă „Precompletează cu asistentul” pentru metode calculate pe cifrele tale, cu economia estimată și sursa.</p>' : '')
        + taxCostCheck()
        + '<h3>Beneficii deductibile cu plafon</h3><ul class="tax-methods capped">' + taxCapped.map(({key,title,text}) => '<li><strong>' + esc(title) + '.</strong> ' + esc(text(taxCapText(key)))
            + (data.taxCaps?.[key] ? '<p class="tax-cap ' + (taxCapUsage(key).over > 0 ? 'over' : '') + '">' + esc(taxCapLine(key)) + '</p>' : '') + '</li>').join('')
        + '</ul><p class="notice">Plafoanele de mai sus sunt cele din ghidurile fiscale actuale, nu din textul legii verificat aici: confirmă-le cu contabilul pentru anul tău. Nu se scad automat în estimare.</p>'
        + '<h3>' + (personal.length ? 'Principii generale' : 'Principii') + '</h3><ul class="tax-methods">' + taxMethods.map(([title,text,page]) => '<li><strong>' + esc(title) + '.</strong> ' + esc(text)
            + (page ? ' <a data-nav href="' + href(page) + '">Deschide →</a>' : '') + '</li>').join('') + '</ul>'
        + '<p class="form-help">Optimizare înseamnă să folosești ce permite legea, nu să ascunzi venituri. Confirmă cu contabilul înainte de a acționa.</p></section>';
}

// Romanian numerals: „12 salarii”, „24 de salarii”.
const ofCount = (count, noun) => count + (count % 100 >= 20 || (count && count % 100 === 0) ? ' de ' : ' ') + noun;

// Near a CAS threshold: how much less income (or how much more paid deductible cost) keeps you under it, and what that saves.
function taxThresholdNote(item) {
    const minimum = Number(item.minimum || 0), net = Number(item.net || 0);
    if (!minimum || Number(item.casBase) === 0 && net < 12 * minimum * .9) return '';
    for (const [months, below] of [[24,12],[12,0]]) {
        const limit = months * minimum, over = net - limit;
        if (over >= 0 && over <= limit * .1) {
            const jump = (months - below) * minimum * .25;
            return '<p class="notice warn">Venitul net estimat (' + format(net) + ' lei) e cu doar <strong>' + format(over) + ' lei</strong> peste pragul de ' + ofCount(months,'salarii minime') + ' (' + format(limit) + ' lei). '
                + 'Sub prag, baza CAS ar fi ' + (below ? ofCount(below,'salarii minime') : 'zero (CAS opțional)') + ': cu aproximativ <strong>' + format(jump) + ' lei</strong> mai puțin CAS. '
                + 'Cheltuielile deductibile plătite până pe 31 decembrie te pot aduce sub prag; verifică cu contabilul.</p>';
        }
        if (over < 0 && -over <= limit * .1) return '<p class="notice">Ești cu ' + format(-over) + ' lei sub pragul CAS de ' + ofCount(months,'salarii minime') + ' (' + format(limit) + ' lei). O încasare în plus până pe 31 decembrie te poate trece peste el.</p>';
    }
    return '';
}

function taxScreen() {
    const p = data.taxPrefill, value = key => p?.fields?.[key]?.value ?? '';
    // The CAS base the law asks for at the net income expected at the end of the year (the records, plus what the assistant
    // expects still to come in and go out); a base the assistant or the owner chose stays.
    const minimum = Number(data.taxMinimum || 0), net = Number(data.summary?.net || 0) + Number(value('income') || 0) - Number(value('costs') || 0);
    const required = !minimum ? '' : net >= 24 * minimum ? String(24 * minimum) : net >= 12 * minimum ? String(12 * minimum) : '';
    const assistant = data.scout?.hasKey && !featureOff('scout');
    return '<header class="page-head"><h1>Taxe anuale</h1><div class="actions"><a class="secondary" data-nav href="' + href('taxes','d212') + '">📄 Fișa de completare D212</a>'
        + (assistant ? button(p ? '✨ Precompletează din nou' : '✨ Precompletează cu asistentul','tax-prefill','class="primary"') : '') + '</div></header>'
        + '<section class="card"><h2>Estimare · venituri din ' + data.today.slice(0,4) + '</h2>'
        + '<p>Calcul pentru o singură sursă PFA în sistem real. Alte surse de venit pot schimba contribuțiile. Verifică și corectează înregistrările înainte de calcul.</p>'
        + '<p><a href="https://static.anaf.ro/static/10/Iasi/material_informativ_23-11-2026.pdf" target="_blank" rel="noopener">Reguli și exemple ANAF pentru anul 2026 ↗</a></p>'
        + (assistant ? '<p class="form-help" data-tax-ai-status>Asistentul citește evidența (încasări, cheltuieli, plăți către ANAF, facturi neîncasate) și completează formularul, cu motivul fiecărei valori.</p>'
            : '<p class="form-help">Cu o cheie API în <a data-nav href="' + href('scout') + '">Asistent AI</a>, formularul se poate completa automat din evidență.</p>')
        + taxPrefillCard(p)
        + '<form id="tax-form"><div class="fields">'
        + select('cas_exempt','Ești scutit de CAS (de exemplu pensionar)?',['Da','Nu','Nu știu'],value('cas_exempt') || 'Nu știu')
        + select('cass_exception','Se aplică o excepție de la completarea CASS până la pragul minim?',['Da','Nu','Nu știu'],value('cass_exception') || 'Nu știu')
        + select('income_exempt','Ești scutit de impozit pentru această activitate?',['Da','Nu','Nu știu'],value('income_exempt') || 'Nu știu')
        + field('loss','Pierderi fiscale eligibile · Opțional',value('loss'))
        + field('elected','Bază CAS aleasă în lei · Opțional',value('elected') || required)
        + field('paid','Plăți deja efectuate pentru D212 · Opțional',value('paid'))
        + field('income','Încasări viitoare în lei · Opțional',value('income'))
        + field('costs','Cheltuieli deductibile viitoare în lei · Opțional',value('costs'))
        + '</div><p class="form-help">Răspunde la cele trei întrebări. Completează sumele suplimentare doar dacă se aplică; câmpurile goale sunt considerate zero.' + (minimum ? ' Baza CAS e precompletată cu minimul legal (12 sau 24 de salarii minime de ' + format(minimum).replace(/,00$/,'') + ' lei); o poți mări voluntar.' : '') + ' Pentru zecimale folosește punctul, de exemplu 125.50.</p><button class="primary">Calculează</button><p role="alert"></p><p class="form-status" data-form-status role="status"></p><div id="tax-result" aria-live="polite"></div></form></section>'
        + taxMethodsCard(p);
}

// ---------- D212 fill-in sheet: the rows of the official form, with the figures of a year; editable, kept, printable ----------
// Row numbers and labels from the official ANAF structure (structura_D212_2025_v1.0.3_01082025.pdf). The form for a later year
// may number them differently: the sheet says so. Calculations as in estimate2026() on the server.
const D212_SOURCE = 'https://static.anaf.ro/static/10/Anaf/Declaratii_R/declaratie_unica.html';
const d212Cache = {};

function d212DefaultYear() {
    const year = Number(data.today.slice(0,4));
    return String(data.today.slice(5,7) <= '05' ? year - 1 : year);
}

// The Annual taxes answers (yours or the assistant's) as the sheet's starting point: only a clear Da counts.
const d212Answer = key => data.taxPrefill?.fields?.[key]?.value === 'Da' ? 'Da' : 'Nu';

// What the records give, before the owner's corrections.
function d212Defaults(sheet) {
    return {venit_brut:String(Number(sheet.summary?.income || 0)), chelt_deduc:String(Number(sheet.summary?.deductible || 0)), pierdere_precedenta:'0', cas_ales:'', anticipat:'0',
        minimum:String(sheet.minimum || data.taxMinimum || ''), cas_exempt:d212Answer('cas_exempt'), cass_exceptie:d212Answer('cass_exception'), cass_max:String(sheet.cassMaximum || 72), caen:'', sediu:sheet.profile?.address || '', doc_nr:sheet.profile?.registration || '',
        doc_data:'', data_incep:'', data_sf:''};
}

function d212Compute(values) {
    const n = key => Math.max(0, Number(String(values[key] ?? '').replace(',','.')) || 0);
    const brut = n('venit_brut'), chelt = n('chelt_deduc'), m = n('minimum');
    const net = Math.max(0, brut - chelt), pierdere = Math.max(0, chelt - brut);
    const compensata = Math.min(n('pierdere_precedenta'), Math.round(net * 70) / 100);    // at most 70% of the net income (TODO: de confirmat cu contabilul)
    const recalculat = net - compensata;
    const band = net >= 24 * m ? 2 : net >= 12 * m ? 1 : 0;
    const chosen = n('cas_ales');
    const casBase = values.cas_exempt === 'Da' ? 0 : Math.max(band === 2 ? 24 * m : band === 1 ? 12 * m : 0, chosen > 0 ? Math.max(chosen, 12 * m) : 0);
    const cas = Math.round(casBase * .25);
    const top = Number(values.cass_max) || 72;
    const cassFromNet = Math.round(Math.min(net, top * m) * .10);
    const cassBase = net > 0 ? Math.min(values.cass_exceptie === 'Da' ? net : Math.max(net, 6 * m), top * m) : 0;
    const cass = Math.round(cassBase * .10);
    const impozabil = Math.max(0, recalculat - cas - cassFromNet);
    const impozit = Math.round(impozabil * .10), anticipat = n('anticipat');
    const plus = Math.max(0, impozit - anticipat), minus = Math.max(0, anticipat - impozit);
    return {brut, chelt, net, pierdere, prec:n('pierdere_precedenta'), compensata, recalculat, impozit11:Math.round(recalculat * .10), band, casBase, cas,
        cassBase, cass, cassFromNet, impozabil, impozit, anticipat, plus, minus, total:plus + cas + cass, minimum:m};
}

function d212Page() {
    const year = new URLSearchParams(location.search).get('year') || d212DefaultYear();
    const current = Number(data.today.slice(0,4));
    const years = [current, current - 1, current - 2].map(String);
    const head = '<header class="page-head"><div><a class="back" data-nav href="' + href('taxes') + '">← Taxe anuale</a><h1>D212 · fișă de completare</h1></div>'
        + '<div class="actions"><label class="field compact"><span>Veniturile din</span><select id="d212-year">' + years.map(item => '<option' + (item === year ? ' selected' : '') + '>' + item + '</option>').join('') + '</select></label>'
        + button('🖨 Tipărește / PDF','print') + '</div></header>';
    const sheet = d212Cache[year];
    if (!sheet) {
        api('d212',undefined,{year}).then(result => { d212Cache[year] = result.d212; }, failure => { d212Cache[year] = {error:failure.message}; }).then(() => { if (location.pathname.endsWith('/d212')) render(); });
        return head + '<section class="card"><p class="muted">Se încarcă cifrele din ' + esc(year) + '…</p></section>';
    }
    if (sheet.error) return head + '<section class="card"><p class="form-error">' + esc(sheet.error) + '</p></section>';
    const values = {...d212Defaults(sheet), ...sheet.saved};
    const r = d212Compute(values);
    const lei = key => '<output data-d212="' + key + '">' + format(r[key]) + '</output> lei';
    const input = (key, type = 'text', extra = '') => '<input name="' + key + '" value="' + esc(values[key] ?? '') + '"' + (type === 'date' ? ' type="date"' : ' inputmode="decimal"') + extra + '>';
    const choice = (key, options) => '<select name="' + key + '">' + options.map(option => '<option' + (option === values[key] ? ' selected' : '') + '>' + option + '</option>').join('') + '</select>';
    const changed = key => sheet.saved[key] !== undefined ? ' <span class="badge pending">corectat de tine</span>' : '';
    const row = (nr, label, value, note = '') => '<tr><td class="d212-nr">' + nr + '</td><td><span class="d212-label">' + label + '</span>' + (note ? '<small class="muted">' + note + '</small>' : '') + '</td><td class="d212-value">' + value + '</td></tr>';
    const section = (title, subtitle, rows) => '<section class="card d212-section"><h2>' + title + '</h2>' + (subtitle ? '<p class="d212-subtitle">' + subtitle + '</p>' : '')
        + '<div class="table-wrap"><table class="d212-table"><thead><tr><th>Rd.</th><th>Denumire în formular · de unde vine</th><th>Valoare</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div></section>';
    const due = (Number(year) + 1) + '-05-25', dueText = new Intl.DateTimeFormat(uiLocale,{dateStyle:'long'}).format(new Date(due + 'T12:00:00'));
    return head
        + '<section class="card"><p>Rândurile urmează formularul oficial D212, capitol cu capitol, pentru un PFA în <strong>sistem real</strong>, cu venituri doar din România. '
        + 'Valorile vin din evidența ta din ' + esc(year) + '; poți corecta orice câmp alb, iar rezultatele se recalculează pe loc. Salvează ca să le regăsești data viitoare, apoi copiază-le în formularul ANAF.</p>'
        + '<p class="form-help">Numerotarea e cea din structura oficială ANAF a D212 (versiunea din august 2025). Formularul pentru veniturile din ' + esc(year) + ' poate avea mici diferențe: urmează denumirea rândului. '
        + 'Termen de depunere: <strong>' + esc(dueText) + '</strong>. Cifrele sunt o estimare: verifică-le cu contabilul. <a href="' + D212_SOURCE + '" target="_blank" rel="noopener">Formularul și structura la ANAF ↗</a></p>'
        + (year === String(current) ? '<p class="form-help"><strong>Anul ' + esc(year) + ' nu s-a încheiat:</strong> cifrele mai cresc până pe 31 decembrie.</p>' : '')
        + (Number(year) < 2023 ? '<p class="notice warn">Până în 2022, CAS și CASS pentru PFA se calculau după alte reguli (baze alese la estimare, CASS la 12 salarii minime). Calculul de aici urmează regulile din 2023 încoace: pentru ' + esc(year) + ' verifică cu contabilul.</p>' : '')
        + '</section>' + d212Identity() + d212WageCard(sheet) + '<form id="d212-form" data-year="' + esc(year) + '">'
        + section('Capitolul I · Secțiunea 1 · Subsecțiunea 1','Date privind impozitul pe veniturile realizate din România, impuse în sistem real',[
            '<tr class="d212-part"><td colspan="3"><strong>A. Date privind activitatea desfășurată</strong></td></tr>',
            row('1','Categoria de venit','Activități independente', 'cod 1016'),
            row('2','Determinarea venitului net','Sistem real'),
            row('3','Forma de organizare','Individual'),
            row('','Obiectul principal de activitate (cod CAEN)' + changed('caen'),input('caen','text',' maxlength="4" placeholder="Ex.: 6201"'),'Codul din certificatul de înregistrare'),
            row('','Sediul' + changed('sediu'),input('sediu'),'Din Setări → Profil PFA'),
            row('','Nr. document autorizare' + changed('doc_nr'),input('doc_nr'),'Numărul de înregistrare la Registrul Comerțului'),
            row('','Data document autorizare' + changed('doc_data'),input('doc_data','date')),
            row('','Data începerii activității' + changed('data_incep'),input('data_incep','date'),'Doar dacă ai început în ' + esc(year)),
            row('','Data încetării activității' + changed('data_sf'),input('data_sf','date'),'Doar dacă ai închis în ' + esc(year)),
            '<tr class="d212-part"><td colspan="3"><strong>B. Date privind impozitul anual datorat</strong></td></tr>',
            row('1','Venitul brut' + changed('venit_brut'),input('venit_brut'),'Încasările din ' + esc(year) + ', din Încasări și plăți'),
            row('2','Cheltuieli deductibile, potrivit legii' + changed('chelt_deduc'),input('chelt_deduc'),'Partea deductibilă a plăților, plus amortizarea mijloacelor fixe'),
            row('3','Venit net anual (rd.1 − rd.2)',lei('net')),
            row('4','Pierdere fiscală anuală (rd.2 − rd.1)',lei('pierdere')),
            row('5','Pierderi fiscale reportate din anii precedenți' + changed('pierdere_precedenta'),input('pierdere_precedenta'),'Din declarațiile anilor trecuți'),
            row('6','Pierdere fiscală compensată în anul de raportare',lei('compensata'),'Cel mult 70% din venitul net'),
            row('7','Venit net anual impozabil (rd.3 − rd.6)',lei('recalculat')),
            row('9','Impozit pe venitul net anual impozabil datorat (rd.7 × 10%)',lei('impozit11'),'Impozitul final se stabilește în Secțiunea 4, după deducerea CAS și CASS'),
        ])
        + section('Capitolul I · Secțiunea 3 · Subsecțiunea 1','Date privind contribuția de asigurări sociale (CAS) datorată',[
            row('','Ești scutit de CAS (de exemplu pensionar)?' + changed('cas_exempt'),choice('cas_exempt',['Nu','Da'])),
            row('','Salariul minim brut pentru praguri' + changed('minimum'),input('minimum'),d212WageNote(sheet)),
            row('','Bifa „Venituri realizate”','<output data-d212="band-text">' + d212Band(r) + '</output>'),
            row('1','Total venituri anuale realizate din activități independente',lei('net'),'Venitul net de la rd.3'),
            row('2','Bază anuală de calcul a CAS (venit ales pentru plata CAS)',lei('casBase')),
            row('','Venit ales voluntar, peste prag · opțional' + changed('cas_ales'),input('cas_ales','text',' placeholder="Gol: minimul legal"'),'Gol înseamnă minimul legal de la rd.2. Scrie o sumă mai mare doar dacă vrei o pensie mai mare.'),
            row('3','CAS datorată (rd.2 × 25%)',lei('cas')),
        ])
        + section('Capitolul I · Secțiunea 3 · Subsecțiunea 2.1','CASS datorată pentru veniturile din activități independente',[
            row('','Excepție de la baza minimă de 6 salarii (ai și salariu, ești pensionar)?' + changed('cass_exceptie'),choice('cass_exceptie',['Nu','Da'])),
            row('1','Total venituri anuale realizate din activități independente',lei('net')),
            row('2','Bază anuală de calcul al CASS',lei('cassBase'),'Venitul net, cel puțin 6 și cel mult ' + ofCount(Number(values.cass_max) || 72,'salarii minime')),
            row('3','CASS datorată (rd.2 × 10%)',lei('cass')),
        ])
        + section('Capitolul I · Secțiunea 4','Stabilirea impozitului anual datorat pe venitul net anual impozabil realizat din activități independente, impuse în sistem real',[
            row('1','Suma veniturilor nete recalculate (rd.7 de la 1.1.B)',lei('recalculat')),
            row('2','CAS deductibilă (rd.5, subsecțiunea 4.1)',lei('cas')),
            row('3','CASS deductibilă (rd.6, subsecțiunea 4.2)',lei('cassFromNet'),'CASS calculată pe venitul net'),
            row('4','Venit net anual impozabil (rd.1 − rd.2 − rd.3)',lei('impozabil')),
            row('6','Total impozit anual datorat (rd.4 × 10%)',lei('impozit')),
        ])
        + section('Capitolul I · Secțiunea 7','Sumarul obligațiilor privind impozitul pe venitul realizat și contribuțiile sociale datorate',[
            '<tr class="d212-part"><td colspan="3"><strong>Subsecțiunea 1 · Impozitul pe venitul realizat</strong></td></tr>',
            row('1','Impozit pe venitul anual',lei('impozit')),
            row('2','Plăți anticipate' + changed('anticipat'),input('anticipat'),'Doar dacă ANAF ți-a stabilit plăți anticipate și le-ai plătit'),
            row('3','Diferențe de impozit în plus (rd.1 − rd.2)',lei('plus')),
            row('4','Diferențe de impozit în minus (rd.2 − rd.1)',lei('minus')),
            '<tr class="d212-part"><td colspan="3"><strong>Subsecțiunea 2 · CAS</strong></td></tr>',
            row('1','Diferența stabilită în plus',lei('cas')),
            '<tr class="d212-part"><td colspan="3"><strong>Subsecțiunea 3 · CASS</strong></td></tr>',
            row('1','Diferența stabilită în plus pentru veniturile din activități independente',lei('cass')),
        ])
        + '<section class="card d212-total"><p>Total de plată până pe <strong>' + esc(dueText) + '</strong>: <strong class="d212-sum">' + lei('total') + '</strong> (impozit, CAS și CASS).</p>'
        + '<p class="form-help">Redirecționarea a până la 3,5% din impozit nu se face din D212, ci cu formularul 230.</p>'
        + '<p role="alert" class="form-error"></p><div class="actions no-print"><button class="primary">Salvează fișa</button>' + button('Revino la cifrele din evidență','d212-reset') + '</div><p data-form-status class="form-help"></p></section></form>';
}

// Chapter „Date de identificare”: your own data, from Settings (asked for in a dialog when missing).
function d212Identity() {
    const h = data.holder || {}, county = counties[h.county] || h.county || '';
    const parts = String(h.name || holderName()).trim().split(/\s+/).filter(Boolean), last = parts[0] || '', first = parts.slice(1);    // „Popescu Ion”: family name first
    const row = (label, value, note = '') => '<tr><td><span class="d212-label">' + label + '</span>' + (note ? '<small class="muted">' + note + '</small>' : '') + '</td><td class="d212-value">' + (value ? esc(value) : note ? '<span class="muted">—</span>' : '<span class="badge required">lipsește</span>') + '</td></tr>';
    return '<section class="card d212-section"><header class="card-head"><h2>Date de identificare a persoanei fizice</h2>' + button(holderMissing() ? 'Completează' : 'Modifică','holder-edit','class="no-print"') + '</header>'
        + '<p class="d212-subtitle">Din Setări → Datele tale. Numele e împărțit presupunând că numele de familie e primul: verifică în formular.</p>'
        + '<div class="table-wrap"><table class="d212-table"><tbody>'
        + row('Nume',last) + row('Prenume',first.join(' ')) + row('Cod de identificare fiscală (CNP)',h.cnp)
        + row('Domiciliul fiscal · stradă, număr, bloc, apartament',h.address) + row('Localitate',h.city) + row('Județ / sector',county) + row('Cod poștal',h.postal,'Opțional')
        + row('Telefon',h.phone,'Opțional') + row('E-mail',h.email,'Opțional')
        + '</tbody></table></div></section>';
}

// The minimum wage of the year, where it comes from, and the thresholds it gives, in lei.
function d212WageNote(sheet) {
    const wage = sheet.wage;
    if (!wage) return 'Pragurile: 12 și 24 de salarii minime';
    return 'Salariul în vigoare la 1 ianuarie ' + esc(wage.year) + ', stabilit prin ' + esc(wage.act) + (wage.confirmed ? '' : ' (ultimul cunoscut: verifică dacă s-a schimbat)');
}

function d212WageCard(sheet) {
    const wage = sheet.wage;
    if (!wage) return '';
    const m = Number(wage.lei), top = Number(sheet.cassMaximum || 72), lei = value => format(value).replace(/,00$/,'') + ' lei';
    const line = (label, count, rate, note) => '<tr><td>' + label + '</td><td>' + count + ' × ' + lei(m) + ' = <strong>' + lei(count * m) + '</strong></td><td>' + (rate ? lei(Math.round(count * m * rate)) : '') + '</td><td><small class="muted">' + note + '</small></td></tr>';
    return '<section class="card"><h2>Salariul minim pentru veniturile din ' + esc(wage.year) + ': ' + lei(m) + '</h2>'
        + '<p class="form-help">Pragurile CAS și CASS din D212 se calculează cu salariul minim brut în vigoare la 1 ianuarie al anului în care ai avut veniturile (' + esc(wage.act) + '). '
        + 'O creștere din timpul anului contează abia de la anul următor.</p>'
        + (wage.confirmed ? '' : '<p class="notice warn">Pentru ' + esc(wage.year) + ' nu am încă hotărârea de Guvern: e folosit ultimul salariu cunoscut.</p>')
        + '<div class="table-wrap"><table><thead><tr><th>Prag</th><th>Venit net</th><th>Contribuție</th><th>Ce înseamnă</th></tr></thead><tbody>'
        + line('CAS · 12 salarii',12,.25,'De aici CAS e obligatorie, la baza de 12 salarii')
        + line('CAS · 24 de salarii',24,.25,'De aici baza CAS e 24 de salarii')
        + line('CASS · minim',6,.10,'Sub acest venit plătești totuși CASS la 6 salarii, dacă nu ai o excepție')
        + line('CASS · maxim',top,.10,'Peste acest venit CASS nu mai crește')
        + '</tbody></table></div></section>';
}

function d212Band(r) {
    return r.band === 2 ? 'Am realizat venituri cel puțin egale cu 24 salarii minime brute' : r.band === 1 ? 'Am realizat venituri între 12 salarii minime brute, inclusiv, și 24 salarii minime brute'
        : 'Sub 12 salarii minime: CAS nu e obligatorie' + (r.casBase > 0 ? ' (ai ales o bază)' : '');
}

// Only what differs from the records is kept, so the fields left alone still follow later payments.
const D212_NUMBERS = ['venit_brut','chelt_deduc','pierdere_precedenta','cas_ales','anticipat','minimum'];
function d212Changes(form, sheet) {
    const defaults = d212Defaults(sheet), changes = {};
    Object.entries(values(form)).forEach(([key,raw]) => {
        const value = String(raw).trim(), base = String(defaults[key] ?? '').trim();
        if (value === '' && base === '') return;
        const same = D212_NUMBERS.includes(key) ? value !== '' && Number(value.replace(',','.')) === Number(base || 0) : value === base;
        if (!same) changes[key] = value;
    });
    return changes;
}

function bindD212() {
    const form = q('#d212-form');
    if (q('#d212-year')) q('#d212-year').onchange = event => { history.pushState(null,'',href('taxes','d212') + '?year=' + event.target.value); render(); };
    if (!form) return;
    const year = form.dataset.year, sheet = d212Cache[year];
    askHolderOnce('d212','D212 cere CNP-ul și domiciliul tău. Le completezi o singură dată, apoi apar pe fișă și în documente.');
    form.oninput = () => {
        const r = d212Compute({...d212Defaults(sheet), ...values(form)});
        form.querySelectorAll('[data-d212]').forEach(output => { output.textContent = output.dataset.d212 === 'band-text' ? d212Band(r) : format(r[output.dataset.d212]); });
    };
    const save = async changes => {
        d212Cache[year] = (await api('d212',{year, values:changes})).d212;
        render();
        toast('Fișa D212 pentru ' + year + ' a fost salvată.');
    };
    form.onsubmit = event => { event.preventDefault(); submitForm(form,() => save(d212Changes(form,sheet))); };
    if (q('[data-action=d212-reset]')) q('[data-action=d212-reset]').onclick = async () => {
        if (await confirmAction('Revii la cifrele din evidență?','Corecturile tale din fișa pentru ' + year + ' se șterg.','Da, revino')) save({}).catch(failure => error(failure.message,form));
    };
}

function settings() {
    const profile = data.profile;
    return '<header class="page-head"><h1>Setări</h1></header><section class="card"><h2>Profil PFA</h2><p class="form-help">Introdu denumirea PFA. Completează CUI-ul și sediul pentru a putea emite facturi; adaugă conturile și datele TVA care se aplică.</p><form id="profile">'
        + '<div class="profile-section"><h3>Identificare și adresă</h3><div class="fields">'
        + field('name','Denumire PFA',profile.name,'text',true) + field('taxid','CUI',profile.taxid)
        + field('registration','Nr. registrul comerțului',profile.registration) + field('address','Sediu profesional (stradă și număr)',profile.address)
        + field('city','Localitate (București: Sector 1–6)',profile.city) + countySelect('Județ',profile.county || '')
        + '</div></div><div class="profile-section"><h3>Contact · pentru cartea de vizită</h3><div class="fields">'
        + field('phone','Telefon · Opțional',profile.phone,'tel') + field('email','E-mail de contact · Opțional',profile.email,'email') + field('website','Site · Opțional',profile.website)
        + '</div></div><div class="profile-section"><h3>Conturi bancare</h3><div class="fields">'
        + field('iban','IBAN principal',profile.iban)
        + '<label class="field"><span>Alte IBAN-uri · Opțional</span><textarea name="bank_accounts" rows="3" placeholder="Un IBAN pe fiecare rând">'
        + esc(profile.bank_accounts) + '</textarea></label></div></div><div class="profile-section"><h3>Facturi</h3>'
        + '<p class="form-help">Termenul se adaugă la data emiterii pentru facturile noi. Folosește 0 pentru scadență în aceeași zi (maximum 3650 de zile).</p><div class="fields">'
        + '<label class="field"><span>Termen de plată implicit (zile)</span><input name="due_days" type="number" min="0" max="3650" step="1" required value="' + esc(profile.due_days ?? '0') + '"></label>'
        + '</div></div><div class="profile-section"><h3>TVA și notificări</h3><div class="fields">'
        + select('vat_payer','Înregistrat normal în scopuri de TVA (art. 316)',['Da','Nu'],profile.vat_payer || 'Nu')
        + field('vat','Cod special TVA (art. 317)',profile.vat) + field('vat_since','Valabil de la',profile.vat_since,'date')
        + field('notification_email','E-mail pentru notificări · Opțional',profile.notification_email,'email')
        + field('mail_from','Expeditor e-mail (facturi și notificări) · Opțional',profile.mail_from,'email')
        + '</div></div><button class="primary">Salvează profilul</button><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section>'
        + holderCard()
        + mentionsCard() + themeCard() + featuresCard() + backupCard()
        + notifyCard()
        + logoCard()
        + '<section class="card"><h2>Sarcini programate</h2><p>Ultima rulare: ' + esc(data.lastCron || 'Nicio rulare confirmată') + '</p></section>'
        + '<section class="card" id="security"><h2>Autentificare în doi pași</h2>'
        + (data.twoFactor ? '<p>Activă</p>' : '<p>Adaugă o cheie de configurare în aplicația ta de autentificare. Păstrează cheia într-un loc sigur pentru recuperare.</p>'
        + button('Configurează','totp') + '<div id="totp-form"></div><p role="alert"></p>') + '</section>';
}

// The VAT mentions printed on invoices; saved on each invoice when it is issued, so a change applies only to new invoices.
function mentionsCard() {
    const m = data.mentions || {};
    const area = (key, label) => '<label class="field wide"><span>' + esc(label) + '</span><textarea name="' + key + '" rows="2" maxlength="500">' + esc(m[key] || '') + '</textarea></label>';
    return '<section class="card" id="mentions"><h2>Mențiuni TVA pe factură</h2>'
        + '<p class="form-help">Se aleg automat la emitere: <strong>taxare inversă</strong> pentru clienți din UE cu cod valid în VIES (factura intră în D390, cu codul tău special de TVA), '
        + '<strong>scutire art. 310</strong> pentru clienți din UE fără cod valid în VIES (locul prestării e România, fără D390) și <strong>neimpozabil în România</strong> pentru clienți din afara UE (fără D390). '
        + 'Facturile emise își păstrează textul de la emitere.</p><p class="notice warn">Textele implicite sunt de confirmat cu contabilul (TODO), apoi ajustează-le aici.</p>'
        + '<form id="mentions-form"><div class="fields">'
        + area('reverse','Taxare inversă · română') + area('reverse_en','Taxare inversă · engleză')
        + area('exempt_310','Client UE fără VIES valid (art. 310) · română') + area('exempt_310_en','Client UE fără VIES valid (art. 310) · engleză')
        + area('outside_eu','Client din afara UE · română') + area('outside_eu_en','Client din afara UE · engleză')
        + '<label class="field"><span>Reverifică VIES după (zile)</span><input name="vies_days" type="number" min="1" max="9999" step="1" required value="' + esc(m.vies_days || '30') + '"></label>'
        + '</div><button class="primary">Salvează mențiunile</button><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section>';
}

// Every sample carries its own data-theme, so it shows the real colours of that theme.
function themeCard() {
    return '<section class="card" id="theme-card"><h2>Aspect</h2><p class="form-help">Tema se aplică imediat, pe toate dispozitivele tale. Facturile, documentele și rapoartele pentru clienți își păstrează culorile.</p>'
        + '<fieldset class="theme-options"><legend>Tema de culori</legend>' + Object.entries(data.themes || {}).map(([key,label]) =>
            '<label class="theme-option" data-theme="' + esc(key) + '"><span class="theme-sample" aria-hidden="true"><i></i><b></b></span><span class="theme-name"><input type="radio" name="theme" value="' + esc(key) + '"'
            + (key === data.theme ? ' checked' : '') + '>' + esc(label) + '</span></label>').join('')
        + '</fieldset><label class="field language-field"><span>Limba interfeței · Language · Idioma</span><select name="language" translate="no">'
        + Object.entries(data.languages || {ro:'Română'}).map(([code,label]) => '<option value="' + esc(code) + '" lang="' + esc(code) + '"' + (code === (data.language || 'ro') ? ' selected' : '') + '>' + esc(label) + '</option>').join('')
        + '</select></label><p class="form-help">Facturile își păstrează limba aleasă pentru fiecare client. Asistentul AI răspunde în limba interfeței.</p><p role="alert"></p></section>';
}

// Automatic encrypted backups: the passphrase makes a key pair; the server keeps only the public half, so it cannot read its own copies.
function backupCard() {
    const b = data.backup || {}, option = (value, label) => '<option value="' + value + '"' + (b.frequency === value ? ' selected' : '') + '>' + label + '</option>';
    const size = bytes => bytes > 1048576 ? (bytes / 1048576).toLocaleString('ro-RO',{maximumFractionDigits:1}) + ' MB' : Math.max(1,Math.round(bytes / 1024)) + ' KB';
    return '<section class="card" id="backup-card"><h2>Backup automat</h2>'
        + (b.sodium === false ? '<p class="notice warn">Serverul nu are extensia PHP sodium, necesară pentru criptare. Activeaz-o din hPanel → Configurație PHP.</p>' : '')
        + '<p class="form-help">Sarcina programată (cron) face o copie criptată a bazei și a documentelor și le păstrează pe cele mai noi în directorul privat. '
        + 'Copiile se deschid doar cu parola aleasă aici: serverul nu o păstrează, deci <strong>dacă o pierzi, copiile nu mai pot fi deschise</strong>. Restaurarea: <code>php src/backup.php restore fișier.contur</code>.</p>'
        + '<form id="backup-form"><div class="fields"><label class="field"><span>Cât de des</span><select name="frequency">' + option('off','Oprit') + option('daily','Zilnic') + option('weekly','Săptămânal') + '</select></label>'
        + '<label class="field"><span>Copii păstrate</span><input name="keep" type="number" min="1" max="30" value="' + esc(b.keep || '8') + '"></label>'
        + '<label class="field"><span>' + (b.ready ? 'Parolă nouă · Opțional' : 'Parola backupului') + '</span><input name="passphrase" type="password" autocomplete="new-password" minlength="16" placeholder="cel puțin 16 caractere"></label>'
        + '<label class="field"><span>Parola, încă o dată</span><input name="passphrase_again" type="password" autocomplete="new-password"></label></div>'
        + '<p class="form-help">' + (b.ready ? 'O parolă nouă se aplică doar copiilor următoare; cele vechi rămân cu parola veche.' : 'Notează parola într-un loc sigur, de exemplu în managerul de parole.') + '</p>'
        + '<div class="actions"><button class="primary">Salvează</button>' + (b.ready ? '<button type="button" data-backup="run">⟳ Fă un backup acum</button>' : '') + '</div><p role="alert"></p></form>'
        + (b.error ? '<p class="notice warn">Ultimul backup nu a reușit: ' + esc(b.error) + '</p>' : '')
        + (b.files?.length ? '<h3>Copii pe server</h3><ul class="plain-list backup-files">' + b.files.map(file => '<li><a href="' + endpoint('backup-file',{name:file.name}) + '">⬇ ' + esc(file.name) + '</a> <span class="muted small">'
            + esc(shortDate(file.date.slice(0,10)) + ' ' + file.date.slice(11,16) + ' · ' + size(file.size)) + '</span></li>').join('') + '</ul><p class="form-help">Descarcă din când în când una și păstreaz-o în afara serverului.</p>'
            : (b.ready ? '<p class="muted">Nicio copie încă. Prima se face la următoarea rulare a sarcinii programate sau cu „Fă un backup acum”.</p>' : ''))
        + '</section>';
}

function bindBackupCard() {
    const form = q('#backup-form');
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => {
            data.backup = (await api('backup-settings',values(form))).backup;
            render();
            q('#backup-card')?.scrollIntoView({block:'start'});
            toast('Setările backupului au fost salvate');
        });
    };
    q('[data-backup=run]',form)?.addEventListener('click',async event => {
        event.target.disabled = true;
        q('[role=alert]',form).textContent = '';
        try { data.backup = (await api('backup-run',{})).backup; render(); q('#backup-card')?.scrollIntoView({block:'start'}); toast('Backup făcut'); }
        catch (failure) { event.target.disabled = false; q('[role=alert]',form).textContent = failure.message; }
    });
}

function featureOffPage(page) {
    const [key, feature] = Object.entries(data.features).find(([key,feature]) => featureOff(key) && feature[2].includes(page));
    return '<header class="page-head"><h1>' + esc(feature[0]) + '</h1></header><section class="card"><h2>Funcția este dezactivată</h2><p>' + esc(feature[1])
        + ' Datele tale sunt păstrate și reapar când o activezi.</p><div class="actions"><a class="primary" data-nav href="' + href('settings') + '#features-card">Activează din Setări</a></div></section>';
}

// Turn features on or off: saved at once, the menu and the rest of the app follow.
function featuresCard() {
    return '<section class="card" id="features-card"><h2>Funcții</h2><p class="form-help">Debifează ce nu folosești: dispare din meniu, din căutare, de pe prima pagină și din „De făcut”, iar sincronizările programate se opresc. '
        + 'Datele rămân și reapar când activezi funcția din nou. Facturile, clienții, încasările, achizițiile și setările rămân mereu.</p><div class="feature-list">'
        + Object.entries(data.features || {}).map(([key,[label,detail]]) => '<label class="check feature-option"><input type="checkbox" name="feature" value="' + esc(key) + '"' + (featureOff(key) ? '' : ' checked') + '> <span><strong>'
            + esc(label) + '</strong><small class="muted">' + esc(detail) + '</small></span></label>').join('') + '</div><p role="alert"></p></section>';
}

function bindFeaturesCard() {
    const card = q('#features-card');
    let saving = Promise.resolve();
    card.addEventListener('change',() => {
        const off = [...card.querySelectorAll('[name=feature]:not(:checked)')].map(input => input.value);
        const before = data.featuresOff;
        data.featuresOff = off;
        q('[role=alert]',card).textContent = '';
        const scroll = window.scrollY;
        saving = saving.then(async () => {
            try {
                data.featuresOff = (await api('features',{off})).featuresOff;
                toast('Funcțiile au fost actualizate');
            } catch (failure) {
                data.featuresOff = before;
                card.querySelectorAll('[name=feature]').forEach(input => { input.checked = !featureOff(input.value); });
                q('[role=alert]',card).textContent = failure.message;
            }
            const focused = document.activeElement?.value;
            render();
            chatMount();
            window.scrollTo(0,scroll);
            if (focused) q('#features-card [value="' + focused + '"]')?.focus();
        });
    });
}

function bindThemeCard() {
    const card = q('#theme-card');
    let saving = Promise.resolve();
    const show = theme => { document.documentElement.dataset.theme = theme; };
    card.addEventListener('change',async event => {
        if (event.target.name === 'language') {
            try {
                await api('language',{language:event.target.value});
                location.reload();
            } catch (failure) { q('[role=alert]',card).textContent = failure.message; }
            return;
        }
        if (event.target.name !== 'theme') return;
        const theme = event.target.value;
        show(theme);
        q('[role=alert]',card).textContent = '';
        // One at a time, so the last theme chosen is also the last one saved.
        saving = saving.then(async () => {
            try {
                data.theme = (await api('theme',{theme})).theme;
            } catch (failure) {
                if (q('[name=theme]:checked',card).value !== theme) return;
                show(data.theme);
                q('[name=theme][value="' + data.theme + '"]',card).checked = true;
                q('[role=alert]',card).textContent = failure.message;
            }
        });
    });
}

function appFooter() {
    const info = data.app || {};
    return info.version ? '<footer class="app-footer">Contur · versiunea ' + esc(info.version) + (info.updated ? ' · actualizată la ' + esc(info.updated.split('-').reverse().join('.')) : '') + '</footer>' : '';
}

// Alerts by e-mail: new e-Factura invoices and anything that needs action, sent through MailerSend when a token is saved.
function notifyCard() {
    const n = data.notify || {}, profile = data.profile;
    const sender = profile.mail_from || profile.notification_email;
    return '<section class="card" id="notifications"><h2>Notificări pe e-mail</h2>'
        + '<p class="form-help">Sarcina zilnică îți trimite un e-mail la <strong>' + esc(profile.notification_email || 'adresa pentru notificări (completeaz-o mai sus)') + '</strong> când primești o factură nouă în e-Factura '
        + '(cu arhiva ANAF atașată) și când ai ceva de făcut: o factură respinsă de ANAF, un termen în următoarele 7 zile sau depășit, o factură emisă neîncasată după scadență, '
        + 'o ciornă recurentă de emis sau accesul la e-Factura care expiră. Fiecare alertă se trimite o singură dată. Pentru facturile primite mai repede, rulează sarcina din oră în oră.</p>'
        + '<p class="form-help">Cu un token <strong>MailerSend</strong>, e-mailurile pleacă prin MailerSend de la ' + esc(sender || 'expeditorul de mai sus') + ' (domeniul trebuie verificat în MailerSend → Domains). '
        + 'Fără token se folosește funcția PHP mail() a găzduirii. Facturile trimise clienților pleacă în continuare prin mail(), pentru că MailerSend nu acceptă atașamente HTML.</p>'
        + (n.error ? '<p class="notice warn">Ultima trimitere a eșuat: ' + esc(n.error) + '</p>' : '')
        + (n.lastAlert ? '<p class="muted small">Ultima alertă trimisă: ' + esc(n.lastAlert) + '</p>' : '')
        + '<form id="mailersend"><div class="fields"><label class="field"><span>Token API MailerSend' + (n.mailersend ? ' · salvat, lasă gol pentru a-l păstra' : ' · Opțional')
        + '</span><input name="token" type="password" autocomplete="off" placeholder="mlsn.…"></label></div>'
        + '<div class="actions"><button>Salvează tokenul</button>' + button('Trimite un e-mail de test','notify-test') + (n.mailersend ? button('Șterge tokenul','mailersend-remove') : '')
        + '</div><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></section>';
}

function parseCsv(text, delimiter) {
    const rows = [];
    let row = [], value = '', quoted = false;
    text = text.replace(/^\uFEFF/, '');
    for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (char === '"') {
            if (quoted && text[index + 1] === '"') { value += '"'; index++; }
            else quoted = !quoted;
        } else if (!quoted && (char === delimiter || char === '\n')) {
            row.push(value.replace(/\r$/, ''));
            value = '';
            if (char === '\n') { rows.push(row); row = []; }
        } else value += char;
    }
    if (quoted) throw new Error('Fișierul CSV conține un câmp neterminat.');
    if (row.length || value) rows.push([...row,value.replace(/\r$/, '')]);
    return rows.filter(item => item.some(cell => cell.trim()));
}


// ---------- D390 / D301: intra-community operations ----------
const VAT_RATE = 21;   // standard VAT rate in Romania from 1 August 2025

// Normalised VAT code of an EU partner (prefix EL for Greece), or '' when missing.
function euVatCode(country, taxid) {
    const raw = String(taxid || '').replace(/[\s.-]/g,'').toUpperCase();
    if (!raw) return '';
    const prefix = country === 'GR' ? 'EL' : country;
    return /^[A-Z]{2}/.test(raw) ? raw : prefix + raw;
}

// Operations for one month: P = services supplied to EU businesses, S = services bought from EU businesses.
function vatReport(month) {
    const partners = {};
    const issues = [];
    const add = (type, key, partner, base, document) => {
        const id = type + '|' + key;
        partners[id] ??= {type, ...partner, base:0, documents:[]};
        partners[id].base += base;
        partners[id].documents.push(document);
    };
    const excluded = [];
    for (const invoice of issuedInvoices().filter(row => monthOf(row.date) === month)) {
        const client = invoice.client_snapshot || clientOf(invoice) || {};
        const country = String(client.country || 'RO').toUpperCase();
        if (!viesEu(country)) continue;
        const base = Number(invoice.ron || 0) || Number(invoice.total) * Number(invoice.rate || 1);
        const document = {title:invoice.title, url:href('invoices',invoice.id)};
        const leave = reason => excluded.push({title:invoice.title, url:document.url, name:clientName(invoice), country, base:Math.round(base), reason});
        if (invoice.vat_regime === 'reverse') {
            const code = invoice.vies_at_issue?.vat_code || client.vat_code;
            add('P', code, {name:clientName(invoice), country, code}, base, document);
        } else if (invoice.vat_regime) {
            const status = invoice.vies_at_issue?.status;
            leave(invoice.vat_regime === 'exempt_310' ? (client.type === 'Persoană fizică' ? 'Persoană fizică: locul prestării e România (art. 310).'
                : 'La emitere clientul nu avea cod TVA valid în VIES (' + viesPhrase(status) + '): locul prestării e România, cu mențiunea de scutire art. 310.')
                : 'Regim obișnuit de TVA: clientul nu avea cod valid în VIES.');
        } else {
            // Issued before the regime was saved on invoices: counted only if it carried "Taxare inversă" and the client is valid in VIES now.
            const now = clientOf(invoice);
            const printed = invoiceVatIds(invoice).reverse;
            if (printed && now?.vies_status === 'valid' && now.vat_code) add('P', now.vat_code, {name:clientName(invoice), country, code:now.vat_code}, base, {...document, inferred:true});
            else leave(printed ? 'Emisă înainte de salvarea regimului, cu „Taxare inversă”, dar clientul nu are acum cod valid în VIES. Corectează mențiunea din pagina facturii.'
                : 'Emisă înainte de salvarea regimului, fără „Taxare inversă”.');
        }
    }
    for (const purchase of data.rows.filter(row => row.kind === 'purchases' && monthOf(row.date) === month)) {
        const supplier = data.rows.find(row => row.id === purchase.supplier) || {};
        const country = String(supplier.country || '').toUpperCase();
        if (!country || country === 'RO' || !EU.includes(country)) continue;
        const code = euVatCode(country, supplier.taxid);
        if (!code) issues.push('Furnizorul ' + (supplier.title || '?') + ' nu are cod de TVA în aplicație: completează-l în Furnizori (firmele din UE îl au, verifică-l în VIES). Fără un cod valid, achiziția intră doar în D301, nu și în D390.');
        add('S', code || purchase.supplier, {name:supplier.title || '—', country, code}, Number(purchase.ron || 0) || Number(purchase.amount) * Number(purchase.rate || 1),
            {title:purchase.title || purchase.reference, url:href('purchases',purchase.id)});
    }
    const rows = Object.values(partners).map(row => ({...row, base:Math.round(row.base)}));
    const total = type => rows.filter(row => row.type === type).reduce((sum,row) => sum + row.base,0);
    const outside = data.rows.filter(row => row.kind === 'purchases' && monthOf(row.date) === month).filter(row => {
        const country = String(data.rows.find(item => item.id === row.supplier)?.country || '').toUpperCase();
        return country && country !== 'RO' && !EU.includes(country);
    });
    const outsideBase = Math.round(outside.reduce((sum,row) => sum + (Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1)),0));
    const d301Base = total('S') + outsideBase;
    return {month, rows, issues, excluded, services:total('P'), purchases:total('S'), outsideBase, d301Base, d301Vat:Math.round(d301Base * VAT_RATE / 100)};
}

function vatCsv(report) {
    const lines = [['Tip','Țară','Cod TVA','Denumire','Bază impozabilă (lei)','Documente']]
        .concat(report.rows.map(row => [row.type, row.country, row.code, row.name, String(row.base), row.documents.map(item => item.title).join(' ')]));
    return lines.map(cells => cells.map(cell => '"' + String(cell ?? '').replace(/"/g,'""') + '"').join(';')).join('\r\n');
}

// What to file for a month, and why, from the month's invoices and purchases. The rules (Codul fiscal art. 278, 307, 316, 317, 326):
// - services billed to companies in the EU: D390 (P), also when not a VAT payer, with the special VAT code (art. 317), invoice without VAT, "Taxare inversă";
// - services bought from companies in the EU: D390 (S) and, when not a VAT payer, D301 with the VAT paid (no deduction);
// - services bought from outside the EU: D301 on the tax ID, no D390, when not a VAT payer;
// - a VAT payer (art. 316) reports the purchases by reverse charge in D300 instead of D301. No operations: nothing to file, there is no "zero" return.
function vatObligations(report, month) {
    const payer = data.profile.vat_payer === 'Da', due = '25 ' + monthLabel(shiftMonth(month,1));
    const names = type => report.rows.filter(row => row.type === type).slice(0,3).map(row => row.name + ' (' + row.country + ')').join(', ') + (report.rows.filter(row => row.type === type).length > 3 ? '…' : '');
    const d390 = report.rows.length ? {form:'D390', file:true, title:'Depui D390 până pe ' + due, why:[
            report.services ? 'Ai facturat servicii unor firme din UE: ' + report.services.toLocaleString('ro-RO') + ' lei · ' + names('P') + ' (rânduri P).' : '',
            report.purchases ? 'Ai cumpărat servicii de la firme din UE: ' + report.purchases.toLocaleString('ro-RO') + ' lei · ' + names('S') + ' (rânduri S).' : ''].filter(Boolean),
            note:payer ? 'O depui pe lângă decontul de TVA.' : 'Este obligatorie și dacă nu ești plătitor de TVA: o depui cu codul special de TVA (art. 317).'}
        : {form:'D390', file:false, title:'Nu depui D390', why:['În ' + monthLabel(month) + ' nu ai facturat servicii firmelor din UE și nu ai cumpărat servicii de la ele.'], note:'Nu există D390 „cu zero”: se depune doar pentru lunile cu astfel de operațiuni.'};
    const d301 = !report.d301Base ? {form:'D301', file:false, title:'Nu depui D301', why:['În ' + monthLabel(month) + ' nu ai cumpărat servicii din străinătate (sau nu le-ai înregistrat la Achiziții, cu țara furnizorului).'], note:''}
        : payer ? {form:'D301', file:false, title:'Nu depui D301: ești plătitor de TVA', why:['Achizițiile de servicii din străinătate (' + report.d301Base.toLocaleString('ro-RO') + ' lei) intră prin taxare inversă în decontul de TVA D300.'], note:''}
        : {form:'D301', file:true, title:'Depui D301 și plătești ' + report.d301Vat.toLocaleString('ro-RO') + ' lei TVA până pe ' + due, why:[
            report.purchases ? 'Servicii cumpărate din UE: ' + report.purchases.toLocaleString('ro-RO') + ' lei.' : '',
            report.outsideBase ? 'Servicii cumpărate din afara UE: ' + report.outsideBase.toLocaleString('ro-RO') + ' lei (pentru acestea D301 se depune pe CUI, fără D390).' : '',
            'TVA ' + VAT_RATE + '% din ' + report.d301Base.toLocaleString('ro-RO') + ' lei = ' + report.d301Vat.toLocaleString('ro-RO') + ' lei, fără drept de deducere.'].filter(Boolean),
            note:'O depui tocmai pentru că nu ești plătitor de TVA: furnizorul nu ți-a pus TVA pe factură, așa că îl plătești tu.'};
    const intra = report.services || report.purchases;
    const missingCode = intra && !payer && !data.profile.vat;
    return {items:[d390, d301], missingCode};
}

function vatObligationsCard(report, month) {
    const {items, missingCode} = vatObligations(report, month);
    return '<section class="card vat-duties"><h2>Ce depui pentru ' + esc(monthLabel(month)) + '</h2><div class="vat-duty-list">' + items.map(item => '<article class="vat-duty ' + (item.file ? 'is-due' : 'is-free') + '">'
            + '<p class="vat-duty-title"><span aria-hidden="true">' + (item.file ? '📌' : '✓') + '</span> <strong>' + esc(item.title) + '</strong></p><ul>' + item.why.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>'
            + (item.note ? '<p class="vat-duty-note">' + esc(item.note) + '</p>' : '') + '</article>').join('') + '</div>'
        + (missingCode ? '<p class="notice warn"><strong>Ai operațiuni cu firme din UE, dar profilul nu are cod special de TVA.</strong> Ca neplătitor ai nevoie de el (art. 317, formularul D700) înainte de astfel de servicii; cu el depui D390 și D301. '
            + '<a data-nav href="' + href('guides','d700') + '">Ghid D700</a> · <a data-nav href="' + href('settings') + '">Am deja codul</a></p>' : '')
        + '<details class="vat-rules"><summary>Regula pe scurt: ce depun ca PFA ' + (data.profile.vat_payer === 'Da' ? 'plătitor' : 'neplătitor') + ' de TVA?</summary><table class="vat-rules-table"><thead><tr><th>Ce ai făcut în lună</th><th>Neplătitor de TVA (cu cod special art. 317)</th><th>Plătitor de TVA (art. 316)</th></tr></thead><tbody>'
        + '<tr><th>Ai facturat servicii unei firme din UE</th><td>Factură fără TVA, cu „Taxare inversă” și codul TVA al clientului (verificat în VIES). <strong>D390</strong>, rând P.</td><td>La fel: factură cu „Taxare inversă”, <strong>D390</strong> și decontul D300.</td></tr>'
        + '<tr><th>Ai cumpărat servicii de la o firmă din UE (Google Ireland, Meta, Adobe Irlanda)</th><td><strong>D301</strong>: plătești tu TVA 21%, fără deducere. <strong>D390</strong>, rând S.</td><td>Taxare inversă în <strong>D300</strong> și <strong>D390</strong>.</td></tr>'
        + '<tr><th>Ai cumpărat servicii din afara UE (SUA, Marea Britanie, Elveția)</th><td><strong>D301</strong> pe CUI: plătești TVA 21%. Fără D390.</td><td>Taxare inversă în <strong>D300</strong>. Fără D390.</td></tr>'
        + '<tr><th>Ai vândut doar în România sau unor persoane fizice</th><td>Nimic din acestea.</td><td>Doar decontul D300.</td></tr></tbody></table>'
        + '<p class="form-help">Termenul e 25 ale lunii următoare, iar TVA-ul din D301 se plătește tot până atunci. Nu se depun declarații „cu zero”. Sunt regulile pentru servicii; bunurile cumpărate din UE sau importate au alte reguli și praguri. '
        + 'Pe scurt după Codul fiscal (art. 278, 307, 316, 317, 326); regulile se schimbă, așa că verifică cu contabilul situația ta.</p></details></section>';
}

function vatPage(month) {
    const current = /^\d{4}-\d{2}$/.test(month) ? month : shiftMonth(monthOf(data.today),-1);
    const report = vatReport(current);
    const table = type => {
        const rows = report.rows.filter(row => row.type === type);
        return rows.length ? '<div class="table-wrap"><table><thead><tr><th>Țară</th><th>Cod TVA</th><th>Partener</th><th class="num">Bază (lei)</th><th>Documente</th></tr></thead><tbody>'
            + rows.map(row => '<tr><td>' + esc(row.country) + '</td><td>' + (row.code ? esc(row.code) : '<span class="badge required">Lipsește</span>') + '</td><td>' + esc(row.name)
                + '</td><td class="num">' + row.base.toLocaleString('ro-RO') + '</td><td>' + row.documents.map(item => '<a data-nav href="' + item.url + '">' + esc(item.title) + '</a>'
                    + (item.inferred ? ' <small class="muted" title="Emisă înainte de salvarea regimului: inclusă pentru că avea „Taxare inversă” și clientul e valid acum în VIES">(dedusă)</small>' : '')).join(', ') + '</td></tr>').join('')
            + '</tbody></table></div>' : '<p class="muted">Nicio operațiune.</p>';
    };
    const csv = 'data:text/csv;charset=utf-8,' + encodeURIComponent('﻿' + vatCsv(report));
    const filedD390 = data.rows.some(row => row.kind === 'filings' && row.type === 'D390' && row.period === current);
    return '<a data-nav class="back" href="' + href('guides') + '">← Declarații ANAF</a><header class="page-head"><h1>TVA intracomunitar · ' + esc(monthLabel(current)) + '</h1>'
        + '<div class="actions"><a class="secondary" data-nav href="' + href('vat',shiftMonth(current,-1)) + '">← ' + esc(monthLabel(shiftMonth(current,-1))) + '</a>'
        + (current < monthOf(data.today) ? '<a class="secondary" data-nav href="' + href('vat',shiftMonth(current,1)) + '">' + esc(monthLabel(shiftMonth(current,1))) + ' →</a>' : '') + '</div></header>'
        + vatObligationsCard(report, current)
        + report.issues.map(issue => '<p class="notice warn">' + esc(issue) + '</p>').join('')
        + '<div class="metrics"><article class="card metric"><p>D390 · servicii prestate (P)</p><strong>' + report.services.toLocaleString('ro-RO') + ' <small>lei</small></strong></article>'
        + '<article class="card metric"><p>D390 · servicii achiziționate (S)</p><strong>' + report.purchases.toLocaleString('ro-RO') + ' <small>lei</small></strong></article>'
        + '<article class="card metric"><p>D301 · TVA de plată (' + VAT_RATE + '%)</p><strong>' + report.d301Vat.toLocaleString('ro-RO') + ' <small>lei</small></strong><span class="muted small">bază ' + report.d301Base.toLocaleString('ro-RO') + ' lei</span></article></div>'
        + '<section class="card"><h2>D390 · Declarație recapitulativă</h2>'
        + (report.rows.length ? '<p class="form-help">Copiază rândurile în formularul D390 (soft J/PDF ANAF) sau folosește CSV-ul. Bazele sunt în lei, rotunjite, la cursul folosit pe documente. Termen: 25 ' + esc(monthLabel(shiftMonth(current,1))) + '.</p>'
            : '<p class="form-help">Nicio operațiune intracomunitară în această lună, deci <strong>nu depui D390</strong>.</p>')
        + '<h3>P · Prestări de servicii către clienți din UE</h3><p class="form-help">Doar facturile emise cu „Taxare inversă”, către clienți cu cod TVA valid în VIES la emitere.</p>' + table('P')
        + '<h3>S · Achiziții de servicii de la furnizori din UE</h3>' + table('S')
        + (report.excluded.length ? '<h3>Facturi către UE care nu intră în D390</h3><div class="table-wrap"><table><thead><tr><th>Factură</th><th>Client</th><th>Țară</th><th class="num">Bază (lei)</th><th>De ce nu intră</th></tr></thead><tbody>'
            + report.excluded.map(item => '<tr><td><a data-nav href="' + item.url + '">' + esc(item.title) + '</a></td><td>' + esc(item.name) + '</td><td>' + esc(item.country) + '</td><td class="num">'
                + item.base.toLocaleString('ro-RO') + '</td><td>' + esc(item.reason) + '</td></tr>').join('') + '</tbody></table></div>' : '')
        + '<div class="actions">' + (report.rows.length ? '<a class="secondary" download="D390-' + current + '.csv" href="' + csv + '">⬇ Descarcă CSV</a>' : '')
        + '<a class="secondary" target="_blank" rel="noopener" href="https://static.anaf.ro/static/10/Anaf/Declaratii_R/390.html">Formular D390 oficial ↗</a>'
        + '<a class="secondary" href="' + endpoint('export',{period:current}) + '">⬇ Pachet pentru contabil · ' + esc(monthLabel(current)) + '</a>' + button('🖨 Tipărește','print')
        + (report.rows.length && !filedD390 ? '<a class="primary" data-nav href="' + href('filings','new') + '?type=D390&title=' + encodeURIComponent('D390 ' + monthLabel(current)) + '&period=' + current + '&status=' + encodeURIComponent('Depusă') + '">Înregistrează depunerea</a>' : '')
        + (filedD390 ? badge('Depusă') : '') + '</div></section>'
        + '<section class="card"><h2>D301 · Decont special de TVA</h2>'
        + (report.d301Base && data.profile.vat_payer === 'Da' ? '<p class="form-help">Ești plătitor de TVA: aceste achiziții (' + report.d301Base.toLocaleString('ro-RO') + ' lei) le treci prin taxare inversă în decontul D300, nu în D301.</p>'
        : report.d301Base ? '<p>Achiziții de servicii din străinătate în ' + esc(monthLabel(current)) + ': bază <strong>' + report.d301Base.toLocaleString('ro-RO') + ' lei</strong>'
            + (report.outsideBase ? ' (din care ' + report.outsideBase.toLocaleString('ro-RO') + ' lei din afara UE)' : '') + ', TVA de plată <strong>' + report.d301Vat.toLocaleString('ro-RO') + ' lei</strong>. Depui D301 și plătești TVA-ul până pe 25.</p>'
            + '<p class="form-help">Ca neplătitor de TVA nu poți deduce acest TVA; îl plătești din contul PFA. Verifică dacă furnizorul nu ți-a facturat deja TVA (atunci nu se aplică taxarea inversă).</p>'
            : '<p class="form-help">Nicio achiziție de servicii din străinătate înregistrată, deci nu depui D301 pentru această lună. Abonamentele (Google, Adobe, hosting) se înregistrează la Achiziții, cu furnizorul și țara lui.</p>')
        + '<a target="_blank" rel="noopener" href="https://static.anaf.ro/static/10/Anaf/Declaratii_R/301.html">Formular D301 oficial ↗</a></section>';
}

// ---------- Recurring invoices ----------
function recurringCard(row) {
    if (row.status !== 'Emisă' || Number(row.total) <= 0) return '';
    const entry = (data.recurring || {})[row.id];
    const other = Object.entries(data.recurring || {}).find(([id,item]) => id !== row.id && item.client === row.client);
    const days = Array.from({length:28},(_,index) => String(index + 1));
    return '<section class="card recurring-card" id="recurring" data-invoice="' + row.id + '"><header class="card-head"><h2>🔁 Facturare lunară automată</h2>' + (entry ? badge('Activă') : '') + '</header>'
        + (entry
            ? '<p>În fiecare lună, pe data de <strong>' + entry.day + '</strong>, apare automat o <strong>ciornă</strong> nouă pentru ' + esc(clientName(row)) + ', cu aceleași poziții. Tu doar o verifici și o emiți.'
                + (entry.last ? ' Ultima generată: ' + esc(monthLabel(entry.last)) + '.' : '') + '</p><div class="actions">' + button('Oprește','recurring-off','class="danger-text"') + '</div>'
            : '<p class="form-help">Creează automat, în fiecare lună, o ciornă după această factură (aceleași poziții, monedă și limbă; data și scadența se actualizează). Nu se emite nimic fără tine.'
                + (other ? ' Înlocuiește modelul actual al clientului (' + esc(data.rows.find(item => item.id === other[0])?.title || 'altă factură') + ').' : '') + '</p>'
                + '<div class="recurring-form"><label class="field"><span>Ziua din lună</span><select name="recurring-day">' + days.map(day => '<option' + (day === String(Math.min(28, Number(String(row.date || '').slice(8,10)) || 1)) ? ' selected' : '') + '>' + day + '</option>').join('') + '</select></label>'
                + button('Activează','recurring-on','class="primary"') + '</div>')
        + '<p class="form-help">Sfat: scrie <code>{luna}</code> sau <code>{month}</code> în descrierea pozițiilor (de exemplu „Mentenanță site · {luna}”) și se înlocuiește cu luna facturată.</p><p role="alert"></p></section>';
}

async function setRecurring(card, active) {
    try {
        const result = await api('recurring',{id:card.dataset.invoice, active, day:q('[name=recurring-day]',card)?.value || '1'});
        data.recurring = result.recurring;
        card.outerHTML = recurringCard(data.rows.find(row => row.id === card.dataset.invoice));
        bindRecurring();
        toast(active ? 'Facturarea lunară a fost activată' : 'Facturarea lunară a fost oprită');
    } catch (failure) { error(failure.message,card); }
}

function bindRecurring() {
    const card = q('#recurring');
    if (!card) return;
    q('[data-action=recurring-on]',card)?.addEventListener('click',() => setRecurring(card,true));
    q('[data-action=recurring-off]',card)?.addEventListener('click',async () => {
        if (await confirmAction('Oprești facturarea lunară?','Nu se mai creează ciorne automat. Facturile existente rămân neschimbate.','Oprește')) setRecurring(card,false);
    });
}

// ---------- Fixed assets ----------
// Mirrors depreciationSchedule() on the server: linear, from the month after the asset is put into use.
// Monthly depreciation in bani, from the month after the asset was put in use; the last month takes the rounding.
function depreciationMonths(asset) {
    const months = Number(asset.life), value = Math.round(Number(asset.amount) * 100);
    if (!months || !value || !/^\d{4}-\d{2}/.test(asset.date || '')) return [];
    const monthly = Math.round(value / months);
    return Array.from({length:months}, (_, index) => ({month:shiftMonth(asset.date.slice(0,7), index + 1), amount:index === months - 1 ? value - monthly * (months - 1) : monthly}));
}

function depreciationSchedule(asset) {
    const value = Math.round(Number(asset.amount) * 100);
    const rows = {};
    for (const {month, amount} of depreciationMonths(asset)) {
        const year = month.slice(0,4);
        rows[year] ??= {year, months:0, amount:0};
        rows[year].months++;
        rows[year].amount += amount;
    }
    let remaining = value;
    return Object.values(rows).map(row => { remaining -= row.amount; return {...row, amount:row.amount / 100, remaining:remaining / 100}; });
}

function depreciationCard(row) {
    const schedule = depreciationSchedule(row);
    if (!schedule.length) return '';
    const year = data.today.slice(0,4);
    const end = shiftMonth(row.date.slice(0,7), Number(row.life));
    return '<section class="card"><h2>Plan de amortizare</h2><p>Amortizare liniară: <strong>' + format(Number(row.amount) / Number(row.life)) + ' lei pe lună</strong>, din '
        + esc(monthLabel(shiftMonth(row.date.slice(0,7),1))) + ' până în ' + esc(monthLabel(end)) + '. Suma anuală intră automat la cheltuieli deductibile în Taxe anuale.</p>'
        + '<div class="table-wrap"><table><thead><tr><th>An</th><th class="num">Luni</th><th class="num">Amortizare deductibilă</th><th class="num">Valoare rămasă la final de an</th></tr></thead><tbody>'
        + schedule.map(item => '<tr' + (item.year === year ? ' class="current-row"' : '') + '><td>' + item.year + '</td><td>' + item.months + '</td><td class="num">' + format(item.amount) + ' lei</td><td class="num">' + format(item.remaining) + ' lei</td></tr>').join('')
        + '</tbody></table></div><p class="form-help">Plata facturii se înregistrează cu 0% deductibil, ca să nu deduci valoarea de două ori. Durate uzuale (HG 2139/2004): calculatoare 2–4 ani, mobilier 9–15 ani, autoturisme 4–6 ani.</p></section>';
}

// ---------- Reports: a month, a quarter or a year · income by client and currency, expenses, exchange differences ----------
const quarterNames = ['I','II','III','IV'];
const quarterOf = month => Math.ceil(Number(month.slice(5,7)) / 3);

// "2026" (year), "2026-T2" (quarter, T for trimestru) or "2026-05" (month). Anything else: the current year.
function reportPeriod(id) {
    const text = String(id || '');
    let match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
    if (match) return {kind:'month', key:text, year:match[1], from:text, to:text, label:monthLabel(text), title:'Raport lunar · ' + monthLabel(text), prev:shiftMonth(text,-1), next:shiftMonth(text,1)};
    match = /^(\d{4})-[TQ]([1-4])$/i.exec(text);
    if (match) {
        const year = match[1], quarter = Number(match[2]), from = year + '-' + String(quarter * 3 - 2).padStart(2,'0');
        const label = 'trimestrul ' + quarterNames[quarter - 1] + ' ' + year;
        return {kind:'quarter', key:year + '-T' + quarter, year, from, to:shiftMonth(from,2), label, title:'Raport trimestrial · ' + quarterNames[quarter - 1] + ' ' + year,
            prev:quarter === 1 ? (Number(year) - 1) + '-T4' : year + '-T' + (quarter - 1), next:quarter === 4 ? (Number(year) + 1) + '-T1' : year + '-T' + (quarter + 1)};
    }
    const year = /^\d{4}$/.test(text) ? text : data.today.slice(0,4);
    return {kind:'year', key:year, year, from:year + '-01', to:year + '-12', label:'anul ' + year, title:'Raport anual · ' + year, prev:String(Number(year) - 1), next:String(Number(year) + 1)};
}

const periodMonths = period => { const months = []; for (let month = period.from; month <= period.to; month = shiftMonth(month,1)) months.push(month); return months; };

function periodReport(period) {
    const inPeriod = row => { const month = String(row.date || '').slice(0,7); return month >= period.from && month <= period.to; };
    const transactions = data.rows.filter(row => row.kind === 'transactions' && inPeriod(row))
        .sort((a,b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
    const ron = row => Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1);
    const income = transactions.filter(row => row.type === 'Încasare');
    const payments = transactions.filter(row => row.type === 'Plată');
    const byClient = {}, byCurrency = {};
    for (const row of income) {
        const invoice = data.rows.find(item => item.id === row.invoice);
        const name = invoice ? clientName(invoice) : 'Fără factură asociată';
        byClient[name] ??= {name, ron:0, count:0};
        byClient[name].ron += ron(row);
        byClient[name].count++;
        byCurrency[row.currency] ??= {currency:row.currency, amount:0, ron:0};
        byCurrency[row.currency].amount += Number(row.amount);
        byCurrency[row.currency].ron += ron(row);
    }
    // Exchange differences: what was received (at the BNR rate of the payment day) vs the invoice's RON value.
    const fx = issuedInvoices().filter(invoice => invoice.currency !== 'RON' && Number(invoice.total) > 0).map(invoice => {
        const paid = income.filter(row => row.invoice === invoice.id && row.currency === invoice.currency);
        if (!paid.length) return null;
        const amount = paid.reduce((sum,row) => sum + Number(row.amount),0);
        const received = paid.reduce((sum,row) => sum + ron(row),0);
        const expected = amount * Number(invoice.rate || 0);
        return {invoice, amount, received, expected, difference:received - expected};
    }).filter(Boolean);
    const issued = issuedInvoices().filter(inPeriod);
    const assets = data.rows.filter(row => row.kind === 'assets');
    const depreciationIn = (from, to) => assets.reduce((sum,asset) => sum + depreciationMonths(asset).filter(item => item.month >= from && item.month <= to).reduce((total,item) => total + item.amount,0),0) / 100;
    const totals = {income:income.reduce((sum,row) => sum + ron(row),0), payments:payments.reduce((sum,row) => sum + ron(row),0),
        deductible:payments.reduce((sum,row) => sum + ron(row) * Number(row.deductible || 0) / 100,0),
        depreciation:depreciationIn(period.from, period.to),
        invoiced:issued.reduce((sum,invoice) => sum + (Number(invoice.ron || 0) || Number(invoice.total) * Number(invoice.rate || 1)),0)};
    totals.net = totals.income - totals.deductible - totals.depreciation;
    const byCategory = {};
    for (const row of payments) {
        const name = paymentCategory(row) || 'Fără categorie';
        byCategory[name] ??= {name, ron:0, deductible:0, count:0};
        byCategory[name].ron += ron(row);
        byCategory[name].deductible += ron(row) * Number(row.deductible || 0) / 100;
        byCategory[name].count++;
    }
    const months = periodMonths(period).map(month => {
        const rows = transactions.filter(row => row.date.startsWith(month));
        const sum = (type, share = () => 1) => rows.filter(row => row.type === type).reduce((total,row) => total + ron(row) * share(row),0);
        const line = {month, income:sum('Încasare'), payments:sum('Plată'), deductible:sum('Plată',row => Number(row.deductible || 0) / 100), depreciation:depreciationIn(month,month)};
        return {...line, net:line.income - line.deductible - line.depreciation};
    });
    return {year:period.year, period, totals, months, transactions, ron, categories:Object.values(byCategory).sort((a,b) => b.ron - a.ron), clients:Object.values(byClient).sort((a,b) => b.ron - a.ron), currencies:Object.values(byCurrency).sort((a,b) => b.ron - a.ron),
        fx, fxTotal:fx.reduce((sum,item) => sum + item.difference,0), uncategorised:payments.filter(missingCategory).length};
}

const annualReport = year => periodReport(reportPeriod(year));

const topClient = report => report.clients.find(item => item.name !== 'Fără factură asociată');

function reportsPage(id) {
    const period = reportPeriod(id), current = period.key, report = periodReport(period);
    const thisMonth = data.today.slice(0,7), anchor = period.to < thisMonth ? period.to : period.from > thisMonth ? period.from : thisMonth;
    const money = value => format(value) + ' lei';
    const csv = 'data:text/csv;charset=utf-8,' + encodeURIComponent('﻿' + [['Client','Încasări (lei)','Plăți primite']]
        .concat(report.clients.map(item => [item.name, item.ron.toFixed(2), item.count]))
        .map(cells => cells.map(cell => '"' + String(cell).replace(/"/g,'""') + '"').join(';')).join('\r\n'));
    const share = value => report.totals.income ? Math.round(value / report.totals.income * 100) : 0;
    const shortName = key => { const other = reportPeriod(key); return other.kind === 'year' ? key : other.kind === 'month' ? monthLabel(key) : 'T' + key.slice(-1) + ' ' + other.year; };
    const kinds = [['month','Lunar',anchor],['quarter','Trimestrial',anchor.slice(0,4) + '-T' + quarterOf(anchor)],['year','Anual',anchor.slice(0,4)]];
    const lastDay = new Date(Date.UTC(Number(period.to.slice(0,4)), Number(period.to.slice(5,7)), 0)).toISOString().slice(0,10);
    const longDate = date => new Intl.DateTimeFormat(uiLocale,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z'));
    const exportable = period.kind !== 'quarter';    // the accountant package is by month or by year
    const blank = text => '<p class="muted">' + text + ' în ' + esc(period.label) + '.</p>';
    return '<header class="page-head"><h1>' + esc(period.title) + '</h1><div class="actions">'
        + (period.kind === 'year' ? '<a class="secondary" data-nav href="' + href('yearend',current) + '">🗂 Dosarul anului</a>' : '')
        + (exportable ? '<a class="secondary" href="' + endpoint('export',{period:current}) + '">⬇ Pachet pentru contabil</a>' : '') + button('🖨 Tipărește / PDF','print') + '</div></header>'
        + '<div class="report-switch"><div class="chips" role="group" aria-label="Perioada raportului">' + kinds.map(([kind,label,key]) => '<a class="chip" data-nav href="' + href('reports',key) + '" aria-pressed="' + (period.kind === kind) + '">' + label + '</a>').join('') + '</div>'
        + '<div class="chips"><a class="chip" data-nav href="' + href('reports',period.prev) + '">← ' + esc(shortName(period.prev)) + '</a>'
        + (period.to < thisMonth ? '<a class="chip" data-nav href="' + href('reports',period.next) + '">' + esc(shortName(period.next)) + ' →</a>' : '') + '</div></div>'
        + '<div class="report-print-head"><div><strong>' + esc(data.profile.name || '') + '</strong>' + (data.profile.taxid ? '<br>CUI ' + esc(data.profile.taxid) + (data.profile.registration ? ' · ' + esc(data.profile.registration) : '') : '')
        + (data.profile.address ? '<br>' + esc(data.profile.address) : '') + '</div><div>Perioada: ' + esc(longDate(period.from + '-01')) + ' – ' + esc(longDate(lastDay)) + '<br>Generat la ' + esc(longDate(data.today)) + '</div></div>'
        + '<div class="metrics">'
        + [['Încasat (venit brut)',report.totals.income],['Facturat',report.totals.invoiced],['Cheltuieli deductibile',report.totals.deductible],['Amortizare',report.totals.depreciation],['Venit net estimat',report.totals.net]]
            .map(([label,value]) => '<article class="card metric"><p>' + label + '</p><strong>' + format(value) + ' <small>lei</small></strong></article>').join('') + '</div>'
        + (period.kind !== 'month' ? '<section class="card"><h2>Pe luni</h2><div class="table-wrap"><table class="report-months"><thead><tr><th>Luna</th><th class="num">Încasat</th><th class="num">Plătit</th><th class="num">Deductibil</th><th class="num">Amortizare</th><th class="num">Net</th></tr></thead><tbody>'
            + report.months.map(item => '<tr><td><a data-nav href="' + href('reports',item.month) + '">' + esc(monthLabel(item.month)) + '</a></td><td class="num">' + money(item.income) + '</td><td class="num">' + money(item.payments) + '</td><td class="num">' + money(item.deductible) + '</td><td class="num">' + money(item.depreciation) + '</td><td class="num">' + money(item.net) + '</td></tr>').join('')
            + '</tbody><tfoot><tr><th>Total</th><th class="num">' + money(report.totals.income) + '</th><th class="num">' + money(report.totals.payments) + '</th><th class="num">' + money(report.totals.deductible) + '</th><th class="num">' + money(report.totals.depreciation) + '</th><th class="num">' + money(report.totals.net) + '</th></tr></tfoot></table></div></section>' : '')
        + '<section class="card"><header class="card-head"><h2>Încasări pe client</h2>' + (report.clients.length ? '<a class="secondary" download="incasari-clienti-' + current + '.csv" href="' + csv + '">⬇ CSV</a>' : '') + '</header>'
        + (report.clients.length ? '<div class="table-wrap"><table><thead><tr><th>Client</th><th class="num">Încasat</th><th class="num">Pondere</th><th class="num">Plăți</th></tr></thead><tbody>'
            + report.clients.map(item => '<tr><td>' + esc(item.name) + '</td><td class="num">' + money(item.ron) + '</td><td><progress class="share-bar" max="100" value="' + share(item.ron) + '"></progress> ' + share(item.ron) + '%</td><td class="num">' + item.count + '</td></tr>').join('')
            + '</tbody></table></div>' + (period.kind === 'year' && topClient(report) && share(topClient(report).ron) >= 80 ? '<p class="notice warn">Peste 80% din venit vine de la ' + esc(topClient(report).name) + '. Verifică criteriile de independență a activității (art. 7 Cod fiscal), mai ales dacă lucrezi după programul și la sediul clientului.</p>' : '')
            : blank('Nicio încasare înregistrată')) + '</section>'
        + '<section class="card"><h2>Încasări pe monedă</h2>' + (report.currencies.length ? '<div class="table-wrap"><table><thead><tr><th>Monedă</th><th class="num">Suma în monedă</th><th class="num">Echivalent la cursul zilei încasării</th></tr></thead><tbody>'
            + report.currencies.map(item => '<tr><td>' + esc(item.currency) + '</td><td class="num">' + format(item.amount) + ' ' + esc(item.currency) + '</td><td class="num">' + money(item.ron) + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="muted">—</p>')
        + '</section><section class="card"><h2>Diferențe de curs pe facturile în valută</h2>'
        + (report.fx.length ? '<p class="form-help">Venitul impozabil al PFA este suma încasată, la cursul BNR din ziua încasării. Diferența față de valoarea în lei de pe factură este informativă.</p>'
            + '<div class="table-wrap"><table><thead><tr><th>Factură</th><th class="num">Încasat</th><th class="num">La cursul facturii</th><th class="num">La cursul încasării</th><th class="num">Diferență</th></tr></thead><tbody>'
            + report.fx.map(item => '<tr><td><a data-nav href="' + href('invoices',item.invoice.id) + '">' + esc(item.invoice.title) + '</a> · ' + esc(clientName(item.invoice)) + '</td><td class="num">' + format(item.amount) + ' ' + esc(item.invoice.currency)
                + '</td><td class="num">' + money(item.expected) + '</td><td class="num">' + money(item.received) + '</td><td class="num ' + (item.difference >= 0 ? 'positive' : 'negative') + '">' + (item.difference >= 0 ? '+' : '') + money(item.difference) + '</td></tr>').join('')
            + '</tbody><tfoot><tr><th colspan="4">Total</th><th class="num">' + (report.fxTotal >= 0 ? '+' : '') + money(report.fxTotal) + '</th></tr></tfoot></table></div>'
            : blank('Nicio factură în valută încasată')) + '</section>'
        + '<section class="card"><h2>Cheltuieli pe categorii</h2>' + (report.categories.length ? '<div class="table-wrap"><table><thead><tr><th>Categorie</th><th class="num">Plătit</th><th class="num">Deductibil</th><th class="num">Plăți</th></tr></thead><tbody>'
            + report.categories.map(item => '<tr><td>' + esc(item.name) + '</td><td class="num">' + money(item.ron) + '</td><td class="num">' + money(item.deductible) + '</td><td class="num">' + item.count + '</td></tr>').join('')
            + '</tbody></table></div>' : blank('Nicio plată înregistrată')) + '</section>'
        // A month or a quarter is short enough to list every movement; for a year that is the register in the year-end file.
        + (period.kind !== 'year' && report.transactions.length ? '<section class="card report-movements"><h2>Încasări și plăți</h2><div class="table-wrap"><table class="print-table"><thead><tr><th>Data</th><th>Document</th><th>Explicații</th><th class="num">Încasare</th><th class="num">Plată</th></tr></thead><tbody>'
            + report.transactions.map(row => {
                const document = row.reference || data.rows.find(item => item.id === row.invoice)?.title || data.rows.find(item => item.id === row.purchase)?.reference || '';
                const amount = money(report.ron(row)) + (row.currency && row.currency !== 'RON' ? '<br><small class="muted">' + format(row.amount) + ' ' + esc(row.currency) + '</small>' : '');
                return '<tr><td class="date">' + esc(row.date) + '</td><td>' + esc(document) + '</td><td>' + esc(row.title || '') + '</td><td class="num">' + (row.type === 'Încasare' ? amount : '') + '</td><td class="num">' + (row.type === 'Plată' ? amount : '') + '</td></tr>';
            }).join('') + '</tbody><tfoot><tr><th colspan="3">Total</th><th class="num">' + money(report.totals.income) + '</th><th class="num">' + money(report.totals.payments) + '</th></tr></tfoot></table></div></section>' : '')
        + (report.uncategorised ? '<p class="notice">' + report.uncategorised + ' plăți din ' + esc(period.label) + ' nu au categorie. <a data-nav href="' + href('transactions') + '">Completează-le</a> pentru un raport mai clar.</p>' : '')
        + '<p class="form-help">' + (period.kind === 'year' ? 'Pentru declarația unică (D212) vezi și <a data-nav href="' + href('taxes') + '">Taxe anuale</a>.' : 'Venitul net al unei luni sau al unui trimestru este informativ: impozitul și contribuțiile se calculează pe tot anul, în declarația unică (D212).') + '</p>';
}

// ---------- Year-end file: what to print, what to keep ----------
// One printable page per year: a checklist, checks before printing, and print-ready registers.
const yearEndSections = [
    ['cover','Copertă și cuprins','O pagină cu datele PFA și lista documentelor din dosar.',true],
    ['register','Registrul de încasări și plăți','Toate încasările și plățile anului, cu totaluri lunare și cumulate.',true],
    ['inventory','Registrul-inventar la 31 decembrie','Mijloace fixe, stocuri, facturi neîncasate, datorii și disponibilități.',true],
    ['assets','Fișele mijloacelor fixe','Planul de amortizare pentru fiecare mijloc fix.',true],
    ['summary','Situația anuală pentru D212','Venit brut, cheltuieli deductibile, amortizare și venit net, pe categorii.',true],
    ['invoices','Lista facturilor emise','Opțional: un opis al facturilor, ca să le găsești ușor în arhivă.',false],
    ['purchases','Lista achizițiilor','Opțional: un opis al facturilor primite și al bonurilor.',false],
];

function yearEndData(year) {
    const end = year + '-12-31';
    const inYear = row => String(row.date || '').startsWith(year);
    const ron = row => Number(row.ron || 0) || Number(row.amount ?? row.total) * Number(row.rate || 1);
    const transactions = data.rows.filter(row => row.kind === 'transactions' && inYear(row))
        .sort((a,b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
    const invoices = issuedInvoices().filter(inYear).sort((a,b) => String(a.date).localeCompare(String(b.date)) || String(a.title).localeCompare(String(b.title)));
    const purchases = data.rows.filter(row => row.kind === 'purchases' && inYear(row)).sort((a,b) => String(a.date).localeCompare(String(b.date)));
    const assets = data.rows.filter(row => row.kind === 'assets' && String(row.date || '') <= end);
    const corrected = new Set(issuedInvoices().map(row => row.correction).filter(Boolean));
    // Receivables at 31.12: issued up to year end, minus payments received up to year end.
    const receivables = issuedInvoices().filter(row => row.date <= end && Number(row.total) > 0 && !corrected.has(row.title)).map(row => {
        const paid = data.rows.filter(item => item.kind === 'transactions' && item.type === 'Încasare' && item.invoice === row.id && item.currency === row.currency && item.date <= end)
            .reduce((sum,item) => sum + Number(item.amount),0);
        const left = Number(row.total) - paid;
        return {row, left, ron:left * Number(row.rate || 1)};
    }).filter(item => item.left > .005);
    const payables = data.rows.filter(row => row.kind === 'purchases' && String(row.date || '') <= end).map(row => {
        const paid = purchasePayments(row).filter(item => item.date <= end)
            .reduce((sum,item) => sum + (item.currency === row.currency ? Number(item.amount) : Number(item.ron || 0) / Number(row.rate || 1)),0);
        const left = Number(row.amount || 0) - paid;
        return {row, left, ron:left * Number(row.rate || 1)};
    }).filter(item => item.left > .005);
    const stock = new Map();
    data.rows.filter(row => row.kind === 'inventory' && String(row.date || '') <= end).sort((a,b) => String(a.date).localeCompare(String(b.date))).forEach(row => {
        const key = String(row.title || '').trim();
        const item = stock.get(key) || {title:key, quantity:0, value:0, counted:false, date:''};
        const quantity = Number(row.quantity || 0);
        if (row.type === 'Inventar') { item.quantity = quantity; item.value = Number(row.amount || item.value); item.counted = row.date === end || row.date >= year + '-12-01'; item.date = row.date; }
        else if (row.type === 'Ieșire') item.quantity -= quantity;
        else { item.quantity += quantity; item.value += Number(row.amount || 0); }
        stock.set(key,item);
    });
    const cash = {in:0, out:0}, bank = {in:0, out:0};
    transactions.forEach(row => { const target = row.method === 'Numerar' ? cash : bank; target[row.type === 'Încasare' ? 'in' : 'out'] += ron(row); });
    const filings = data.rows.filter(row => row.kind === 'filings' && (String(row.period || '').includes(year) || inYear(row)));
    const missingDocs = purchases.filter(row => !(row.attachments || []).length);
    const checks = [
        [transactions.filter(row => row.type === 'Încasare' && !row.invoice).length, 'încasări fără factură asociată', 'Leagă fiecare încasare de factura ei, ca registrul să arate documentul justificativ.', href('transactions')],
        [transactions.filter(row => !String(row.reference || '').trim() && !row.invoice && !row.purchase).length, 'tranzacții fără document', 'Fiecare rând din registru trebuie să aibă un document (factură, bon, extras, chitanță).', href('transactions')],
        [transactions.filter(row => missingCategory(row)).length, 'plăți fără categorie', 'Fără categorie nu se vede cât e deductibil.', href('transactions')],
        [missingDocs.length, 'achiziții fără documentul atașat', 'Atașează poza sau PDF-ul facturii; originalele pe hârtie le păstrezi în dosar.', href('purchases')],
        [invoices.filter(row => (row.client_snapshot?.country || 'RO') === 'RO' && Number(row.total) > 0 && row.efactura?.status !== 'Validată').length, 'facturi către clienți din România fără confirmare e-Factura', 'Verifică starea în SPV înainte de închiderea anului.', href('efactura')],
        [[...stock.values()].filter(item => item.quantity && !item.counted).length, 'articole de stoc fără inventar în decembrie', 'Numără ce e pe raft și adaugă un rând de tip Inventar la 31 decembrie.', href('inventory')],
    ].filter(([count]) => count > 0);
    return {year, end, transactions, invoices, purchases, assets, receivables, payables, stock:[...stock.values()].filter(item => item.quantity), cash, bank, filings, checks, missingDocs, report:annualReport(year),
        open:data.today <= end};
}

function yearEndPage(year) {
    const current = /^\d{4}$/.test(year) ? year : String(Number(data.today.slice(0,4)) - (data.today.slice(5) < '03-01' ? 1 : 0));
    const y = yearEndData(current);
    const money = value => format(value);
    const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    const pages = {cover:1, register:Math.max(1,Math.ceil((y.transactions.length + 24) / 32)), inventory:Math.max(1,Math.ceil((y.assets.length + y.receivables.length + y.payables.length + y.stock.length + 12) / 30)),
        assets:Math.max(0,Math.ceil(y.assets.length / 3)), summary:1, invoices:Math.ceil(y.invoices.length / 35), purchases:Math.ceil(y.purchases.length / 35)};
    const details = {cover:'1 pagină', register:count(y.transactions.length,'înregistrare','înregistrări'), inventory:count(y.receivables.length,'factură neîncasată','facturi neîncasate') + ', ' + count(y.assets.length,'mijloc fix','mijloace fixe'),
        assets:y.assets.length ? count(y.assets.length,'fișă','fișe') : 'nu ai mijloace fixe', summary:'1 pagină', invoices:count(y.invoices.length,'factură','facturi'), purchases:count(y.purchases.length,'document','documente')};
    const empty = {assets:!y.assets.length, invoices:!y.invoices.length, purchases:!y.purchases.length};
    const sign = '<div class="sign-line"><span>Întocmit: ' + esc(data.profile.name || '') + '</span><span>Data: ____________</span><span>Semnătura: ____________</span></div>';
    const sheet = (key, title, body) => '<section class="print-sheet" data-sheet="' + key + '"><header class="sheet-head"><div><strong>' + esc(data.profile.name || '') + '</strong>'
        + (data.profile.taxid ? ' · CUI ' + esc(data.profile.taxid) : '') + '</div><div>Anul ' + current + '</div></header><h2>' + esc(title) + '</h2>' + body + '</section>';

    // Register with monthly subtotals and running totals.
    let index = 0;
    const running = [0,0,0,0];
    const months = [...new Set(y.transactions.map(row => monthOf(row.date)))];
    const cell = value => '<td class="num">' + (value ? money(value) : '') + '</td>';
    const registerRows = months.map(month => {
        const totals = [0,0,0,0];
        const lines = y.transactions.filter(row => monthOf(row.date) === month).map(row => {
            const value = Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1);
            const column = (row.type === 'Încasare' ? 0 : 2) + (row.method === 'Numerar' ? 0 : 1);
            totals[column] += value; running[column] += value;
            const invoice = row.invoice && data.rows.find(item => item.id === row.invoice);
            const purchase = row.purchase && data.rows.find(item => item.id === row.purchase);
            return '<tr><td>' + ++index + '</td><td class="date">' + esc(row.date) + '</td><td>' + esc(row.reference || invoice?.title || purchase?.reference || '') + '</td><td>' + esc(row.title) + '</td>'
                + [0,1,2,3].map(position => cell(position === column ? value : 0)).join('') + '</tr>';
        }).join('');
        return lines + '<tr class="subtotal"><td colspan="4">Total ' + esc(monthLabel(month)) + '</td>' + totals.map(cell).join('') + '</tr>'
            + '<tr class="subtotal muted-row"><td colspan="4">Cumulat de la 1 ianuarie</td>' + running.map(cell).join('') + '</tr>';
    }).join('');
    const register = y.transactions.length ? '<p class="register-unit">Toate sumele sunt în lei (RON). Încasările și plățile în valută sunt trecute în lei, la cursul înregistrat la fiecare tranzacție.</p><div class="table-wrap"><table class="print-table"><thead><tr><th>Nr.</th><th>Data</th><th>Document</th><th>Explicații</th><th class="num">Încasări numerar (lei)</th><th class="num">Încasări bancă (lei)</th><th class="num">Plăți numerar (lei)</th><th class="num">Plăți bancă (lei)</th></tr></thead><tbody>'
        + registerRows + '</tbody><tfoot><tr><th colspan="4">Total ' + current + '</th>' + running.map(value => '<th class="num">' + money(value) + '</th>').join('') + '</tr></tfoot></table></div>' + sign
        : '<p class="muted">Nicio încasare sau plată în ' + current + '.</p>';

    const assetLine = asset => {
        const schedule = depreciationSchedule(asset);
        const done = schedule.filter(item => item.year <= current).reduce((sum,item) => sum + item.amount,0);
        return {done, left:Number(asset.amount) - done, year:schedule.find(item => item.year === current)?.amount || 0};
    };
    const table = (head, rows, foot = '') => '<div class="table-wrap"><table class="print-table"><thead><tr>' + head.map(([label,num]) => '<th' + (num ? ' class="num"' : '') + '>' + label + '</th>').join('') + '</tr></thead><tbody>' + rows + '</tbody>' + foot + '</table></div>';
    const none = text => '<p class="muted">' + text + '</p>';
    const receivableTotal = y.receivables.reduce((sum,item) => sum + item.ron,0), payableTotal = y.payables.reduce((sum,item) => sum + item.ron,0);
    const inventory = '<p class="form-help">Situația elementelor de activ și de pasiv la ' + shortDate(y.end) + ' ' + current + '. Sumele în valută sunt evaluate la cursul din document; contabilul le poate reevalua la cursul BNR din 31 decembrie.</p>'
        + '<h3>1. Mijloace fixe</h3>' + (y.assets.length ? table([['Denumire'],['Pus în funcțiune'],['Valoare de intrare',1],['Amortizare cumulată',1],['Valoare rămasă',1]],
            y.assets.map(asset => { const line = assetLine(asset); return '<tr><td>' + esc(asset.title) + '</td><td>' + esc(asset.date) + '</td>' + cell(Number(asset.amount)) + cell(line.done) + '<td class="num">' + money(line.left) + '</td></tr>'; }).join('')) : none('Nu există mijloace fixe.'))
        + '<h3>2. Stocuri</h3>' + (y.stock.length ? table([['Articol'],['Cantitate',1],['Valoare (lei)',1],['Inventariat']],
            y.stock.map(item => '<tr><td>' + esc(item.title) + '</td><td class="num">' + item.quantity + '</td>' + cell(item.value) + '<td>' + (item.counted ? esc(item.date) : '<strong>de numărat</strong>') + '</td></tr>').join('')) : none('Nu există stocuri.'))
        + '<h3>3. Creanțe · facturi emise neîncasate</h3>' + (y.receivables.length ? table([['Factură'],['Data'],['Client'],['Rest de încasat',1],['Lei',1]],
            y.receivables.map(item => '<tr><td>' + esc(item.row.title) + '</td><td class="date">' + esc(item.row.date) + '</td><td>' + esc(clientName(item.row)) + '</td><td class="num">' + money(item.left) + ' ' + esc(item.row.currency) + '</td>' + cell(item.ron) + '</tr>').join(''),
            '<tfoot><tr><th colspan="4">Total creanțe</th><th class="num">' + money(receivableTotal) + '</th></tr></tfoot>') : none('Toate facturile emise până la 31 decembrie sunt încasate.'))
        + '<h3>4. Datorii · achiziții neplătite</h3>' + (y.payables.length ? table([['Document'],['Data'],['Furnizor'],['Rest de plată',1],['Lei',1]],
            y.payables.map(item => '<tr><td>' + esc(item.row.reference || item.row.title) + '</td><td class="date">' + esc(item.row.date) + '</td><td>' + esc(data.rows.find(row => row.id === item.row.supplier)?.title || item.row.title || '') + '</td><td class="num">' + money(item.left) + ' ' + esc(item.row.currency) + '</td>' + cell(item.ron) + '</tr>').join(''),
            '<tfoot><tr><th colspan="4">Total datorii</th><th class="num">' + money(payableTotal) + '</th></tr></tfoot>') : none('Nicio achiziție neplătită la 31 decembrie.'))
        + '<h3>5. Disponibilități</h3>' + table([['Cont'],['Încasări în an',1],['Plăți în an',1],['Sold la 31.12 conform extrasului / numărării',1]],
            '<tr><td>Bancă (toate conturile)</td>' + cell(y.bank.in) + cell(y.bank.out) + '<td class="num fill-in">______________</td></tr><tr><td>Casierie (numerar)</td>' + cell(y.cash.in) + cell(y.cash.out) + '<td class="num fill-in">______________</td></tr>')
        + '<p class="form-help">Completează de mână soldul din extrasul de cont la 31 decembrie și numerarul numărat.</p>' + sign;

    const assetsSheets = y.assets.map(asset => '<div class="asset-card"><h3>' + esc(asset.title) + '</h3><p class="muted">Pus în funcțiune: ' + esc(asset.date) + ' · Valoare de intrare: ' + money(Number(asset.amount)) + ' lei · Durată: ' + esc(asset.life) + ' luni · Amortizare liniară'
        + (asset.reference ? ' · Document: ' + esc(asset.reference) : '') + '</p>'
        + table([['An'],['Luni',1],['Amortizare',1],['Valoare rămasă',1]], depreciationSchedule(asset).map(item => '<tr' + (item.year === current ? ' class="subtotal"' : '') + '><td>' + item.year + '</td><td class="num">' + item.months + '</td>' + cell(item.amount) + '<td class="num">' + money(item.remaining) + '</td></tr>').join('')) + '</div>').join('');

    const r = y.report;
    const summary = table([['Indicator'],['Lei',1]], [['Venit brut (încasări)',r.totals.income],['Plăți totale',r.totals.payments],['Cheltuieli deductibile',r.totals.deductible],['Amortizare fiscală',r.totals.depreciation],['Venit net estimat',r.totals.net]]
            .map(([label,value],position) => '<tr' + (position === 4 ? ' class="subtotal"' : '') + '><td>' + label + '</td><td class="num">' + money(value) + '</td></tr>').join(''))
        + (r.categories.length ? '<h3>Cheltuieli pe categorii</h3>' + table([['Categorie'],['Plătit',1],['Deductibil',1]], r.categories.map(item => '<tr><td>' + esc(item.name) + '</td>' + cell(item.ron) + cell(item.deductible) + '</tr>').join('')) : '')
        + (r.clients.length ? '<h3>Încasări pe client</h3>' + table([['Client'],['Încasat',1]], r.clients.map(item => '<tr><td>' + esc(item.name) + '</td>' + cell(item.ron) + '</tr>').join('')) : '')
        + '<p class="form-help">Estimare pentru declarația unică (D212). Verifică cifrele cu contabilul înainte de depunere.</p>' + sign;

    const invoiceList = table([['Nr.'],['Număr'],['Data'],['Client'],['Total',1],['Lei',1],['e-Factura']], y.invoices.map((row,position) => '<tr><td>' + (position + 1) + '</td><td>' + esc(row.title) + '</td><td class="date">' + esc(row.date) + '</td><td>' + esc(clientName(row)) + '</td><td class="num">' + money(row.total) + ' ' + esc(row.currency) + '</td>' + cell(ronOf(row)) + '<td>' + esc(row.efactura?.index || row.efactura?.status || '—') + '</td></tr>').join(''));
    const purchaseList = table([['Nr.'],['Data'],['Furnizor'],['Document'],['Sumă',1],['Lei',1],['Atașat']], y.purchases.map((row,position) => '<tr><td>' + (position + 1) + '</td><td class="date">' + esc(row.date) + '</td><td>' + esc(data.rows.find(item => item.id === row.supplier)?.title || '') + '</td><td>' + esc(row.reference || row.title || '') + '</td><td class="num">' + money(row.amount) + ' ' + esc(row.currency || 'RON') + '</td>' + cell(Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1)) + '<td>' + ((row.attachments || []).length ? 'da' : '<strong>nu</strong>') + '</td></tr>').join(''));

    const included = yearEndSections.filter(([key,,,on]) => on && !empty[key]);
    const cover = '<div class="cover"><p class="eyebrow">Dosarul anului</p><h1>' + current + '</h1><p><strong>' + esc(data.profile.name || '') + '</strong></p>'
        + (data.profile.taxid ? '<p>CUI ' + esc(data.profile.taxid) + (data.profile.registration ? ' · ' + esc(data.profile.registration) : '') + '</p>' : '') + (data.profile.address ? '<p>' + esc(data.profile.address) + '</p>' : '')
        + '<h3>Cuprins</h3><ol class="cover-toc">' + yearEndSections.filter(([key]) => key !== 'cover').map(([key,title]) => '<li data-toc="' + key + '">' + esc(title) + '</li>').join('')
        + '<li>Anexe: facturile primite și bonurile originale, extrasele de cont, recipisele declarațiilor</li></ol><p class="muted">Generat cu Contur la ' + esc(data.today) + '.</p></div>';

    const keepDigital = [
        ['Facturile emise', count(y.invoices.length,'factură','facturi') + '. Originalul este XML-ul din SPV, deci nu e nevoie să le tipărești. Sunt în pachetul pentru contabil.', endpoint('export',{period:current}), '⬇ Pachet ZIP'],
        ['Facturile primite și bonurile', count(y.purchases.length,'document','documente') + (y.purchases.length ? ', din care ' + count(y.missingDocs.length,'fără atașament','fără atașament') : '') + '. Păstrează originalele pe hârtie într-un dosar, în ordinea datei.', href('purchases'), 'Vezi achizițiile'],
        ['Extrasele de cont', 'Descarcă din internet banking extrasele lunare (PDF) pentru ' + current + ', pentru toate conturile folosite de PFA.', '', ''],
        ['Declarațiile și recipisele', y.filings.length ? count(y.filings.length,'depunere înregistrată','depuneri înregistrate') + ' pentru ' + current + '. Păstrează recipisele cu indexul de încărcare.' : 'Nicio depunere înregistrată pentru ' + current + '. Adaugă D212, D390 etc. cu recipisele.', href('filings'), 'Deschide depunerile'],
        ['Contractele și procesele-verbale', 'Contractele cu clienții și furnizorii, semnate. Le găsești la Documente, dacă le-ai încărcat.', href('documents'), 'Vezi documentele'],
    ];
    return '<div class="yearend">'
        + '<header class="page-head no-print"><div><p class="eyebrow">Închiderea anului</p><h1>Dosarul anului · ' + current + '</h1><p class="muted">Ce tipărești, ce păstrezi digital și ce verifici înainte. Bifează ce vrei să tipărești și apasă butonul: fiecare document începe pe o pagină nouă.</p></div>'
        + '<div class="actions">' + button('🖨 Tipărește selecția','print') + '<a class="secondary" href="' + endpoint('export',{period:current}) + '">⬇ Pachet pentru contabil</a>'
        + '<a class="secondary" data-nav href="' + href('yearend',String(Number(current) - 1)) + '">← ' + (Number(current) - 1) + '</a>'
        + (current < data.today.slice(0,4) ? '<a class="secondary" data-nav href="' + href('yearend',String(Number(current) + 1)) + '">' + (Number(current) + 1) + ' →</a>' : '') + '</div></header>'
        + (y.open ? '<p class="notice warn no-print">Anul ' + current + ' nu s-a încheiat. Documentele sunt provizorii: tipărește-le definitiv după 31 decembrie, după ce înregistrezi toate încasările și plățile.</p>' : '')
        + '<div class="split no-print"><section class="card"><h2>1. Tipărește și semnează</h2><p class="form-help">Recomandat: numerotează paginile, semnează ultima pagină din fiecare registru și păstrează dosarul cel puțin 10 ani. Confirmă cu contabilul ce cere pentru situația ta.</p>'
        + '<ul class="print-picks">' + yearEndSections.map(([key,title,text,on]) => '<li><label class="check"><input type="checkbox" data-sheet-toggle="' + key + '"' + (on && !empty[key] ? ' checked' : '') + (empty[key] ? ' disabled' : '') + '>'
            + '<span><strong>' + esc(title) + '</strong><small>' + esc(text) + '</small></span></label><span class="pick-meta">' + esc(details[key]) + (pages[key] ? ' · ~' + count(pages[key],'pagină','pagini') : '') + '</span></li>').join('')
        + '</ul><p class="muted small" data-print-total>Selectat: ~' + count(included.reduce((sum,[key]) => sum + pages[key],0),'pagină','pagini') + '</p></section>'
        + '<section class="card"><h2>2. Verifică înainte</h2>' + (y.checks.length ? '<ul class="insight-list">' + y.checks.map(([n,label,text,link]) => '<li class="insight warn"><strong>' + n + ' ' + esc(label) + '</strong><p>' + esc(text) + '</p><a data-nav href="' + link + '">Rezolvă →</a></li>').join('') + '</ul>'
            : '<p class="notice">Totul arată în ordine pentru ' + current + '.</p>') + '</section></div>'
        + '<section class="card no-print"><h2>3. Păstrează digital (fără să tipărești)</h2><ul class="keep-list">' + keepDigital.map(([title,text,link,cta]) => '<li><div><strong>' + esc(title) + '</strong><p>' + esc(text) + '</p></div>'
            + (link ? '<a ' + (link.includes('api=') ? '' : 'data-nav ') + 'href="' + link + '">' + esc(cta) + (link.includes('api=') ? '' : ' →') + '</a>' : '') + '</li>').join('') + '</ul></section>'
        + '<h2 class="section-title no-print">Previzualizare</h2>'
        + '<div class="print-pack">'
        + sheet('cover','',cover).replace('<h2></h2>','')
        + sheet('register','Registrul de încasări și plăți · ' + current,register)
        + sheet('inventory','Registrul-inventar · 31 decembrie ' + current,inventory)
        + (y.assets.length ? sheet('assets','Fișele mijloacelor fixe',assetsSheets) : '')
        + sheet('summary','Situația veniturilor și cheltuielilor · ' + current,summary)
        + (y.invoices.length ? sheet('invoices','Opisul facturilor emise · ' + current,invoiceList) : '')
        + (y.purchases.length ? sheet('purchases','Opisul achizițiilor · ' + current,purchaseList) : '')
        + '</div></div>';
}

function syncYearEndSheets() {
    const pack = q('.print-pack');
    if (!pack) return;
    let total = 0;
    app.querySelectorAll('[data-sheet-toggle]').forEach(input => {
        const key = input.dataset.sheetToggle;
        const on = input.checked && !input.disabled;
        pack.querySelectorAll('[data-sheet="' + key + '"]').forEach(sheet => sheet.classList.toggle('skip-print',!on));
        pack.querySelectorAll('[data-toc="' + key + '"]').forEach(item => item.hidden = !on);
        if (on) total += Number((input.closest('li').querySelector('.pick-meta').textContent.match(/~(\d+)/) || [])[1] || 0);
    });
    const note = q('[data-print-total]');
    if (note) note.textContent = 'Selectat: ~' + total + (total === 1 ? ' pagină' : ' pagini');
}

// ---------- Sending invoices by e-mail ----------
function invoiceEmailText(row, kind) {
    const english = invoiceBilingual(row) && (row.client_snapshot?.country || 'RO') !== 'RO';
    const amount = format(kind === 'reminder' ? outstandingOf(row) : row.total) + ' ' + row.currency;
    const name = data.profile.name || '';
    const iban = row.iban ? (english ? '\nIBAN: ' : '\nIBAN: ') + row.iban : '';
    if (kind === 'reminder') return english
        ? {subject:'Payment reminder · invoice ' + row.title, message:'Hello,\n\nThis is a friendly reminder that invoice ' + row.title + ' (' + amount + ' outstanding) was due on ' + row.due + '. If you have already paid, please ignore this message.' + iban + '\n\nThank you,\n' + name}
        : {subject:'Reamintire plată · factura ' + row.title, message:'Bună ziua,\n\nVă reamintim că factura ' + row.title + ' (rest de plată ' + amount + ') avea scadența pe ' + row.due + '. Dacă ați plătit deja, vă rugăm să ignorați acest mesaj.' + iban + '\n\nMulțumesc,\n' + name};
    return english
        ? {subject:'Invoice ' + row.title + ' · ' + name, message:'Hello,\n\nPlease find attached invoice ' + row.title + ' for ' + amount + ', due on ' + row.due + '.' + iban + '\n\nThank you,\n' + name}
        : {subject:'Factura ' + row.title + ' · ' + name, message:'Bună ziua,\n\nVă trimit atașat factura ' + row.title + ' în valoare de ' + amount + ', cu scadența pe ' + row.due + '.' + iban + '\n\nMulțumesc,\n' + name};
}

function emailInvoice(row, kind = 'invoice') {
    const client = data.rows.find(item => item.id === row.client) || row.client_snapshot || {};
    const text = invoiceEmailText(row, kind);
    const sender = data.profile.mail_from || data.profile.notification_email;
    const dialog = openDialog(kind === 'reminder' ? 'Trimite reminder de plată' : 'Trimite factura pe e-mail', '<form>'
        + (sender ? '' : '<p class="notice warn">Completează mai întâi în <a data-nav href="' + href('settings') + '">Setări</a> adresa expeditorului (de exemplu facturi@domeniul-tau.ro, creată în hPanel → E-mailuri).</p>')
        + '<div class="fields">' + field('to','Către',client.email || '','text',true) + field('subject','Subiect',text.subject,'text',true) + '</div>'
        + '<label class="field wide"><span>Mesaj</span><textarea name="message" rows="9" required>' + esc(text.message) + '</textarea></label>'
        + '<label class="check"><input type="checkbox" name="pdf" checked> Atașează și PDF-ul generat de ANAF din factura electronică</label>'
        + '<p class="form-help">Se atașează întotdeauna factura ca pagină HTML (se deschide în orice browser și se poate tipări). Expeditor: ' + esc(sender || '—') + '; răspunsurile vin la ' + esc(data.profile.notification_email || sender || '—') + '.</p>'
        + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions"><button type="button" class="dialog-cancel">Anulează</button><button class="primary">Trimite</button></div></form>');
    const form = q('form',dialog);
    q('.dialog-cancel',dialog).onclick = () => { if (!form.dataset.pending) dialog.close(); };
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => {
            q('[data-form-status]',form).textContent = 'Se trimite…';
            const html = invoicePaper(row,'invoice-email');
            const result = await api('invoice-email',{id:row.id, kind, to:form.elements.to.value, subject:form.elements.subject.value, message:form.elements.message.value, pdf:form.elements.pdf.checked, html});
            data.rows = data.rows.map(item => item.id === row.id ? result.record : item);
            dialog.close();
            toast((kind === 'reminder' ? 'Reminder trimis' : 'Factura a fost trimisă') + (form.elements.pdf.checked && !result.pdf ? ' (fără PDF ANAF: serviciul nu a răspuns)' : ''));
            render();
        });
    };
}

function emailHistory(row) {
    const log = row.emails || [];
    if (!log.length) return '';
    return '<p class="muted small email-log">✉ ' + log.slice(-3).map(item => (item.kind === 'reminder' ? 'Reminder' : 'Trimisă') + ' la ' + esc(item.to) + ' · ' + esc(String(item.date).slice(0,16).replace('T',' '))).join(' · ') + '</p>';
}

// ---------- Client details from ANAF / VIES ----------
// Fills the client form from a company found by CUI (ANAF) or EU VAT number (VIES).
function fillClientFromCompany(form, company) {
    const set = (name, value) => { const control = form.elements[name]; if (control && value) control.value = value; };
    set('type','Firmă');
    form.elements.type?.dispatchEvent(new Event('change',{bubbles:true}));
    set('title',company.title);
    if (company.source === 'ANAF') set('taxid',(company.vat ? 'RO' : '') + company.taxid);
    else if (form.elements.vat_code) set('vat_code',company.vat_code);    // clients: the EU VAT code has its own field
    else set('taxid',company.vat_code);
    set('address',company.address);
    set('city',company.city);
    if (company.county && form.elements.county) form.elements.county.value = company.county;
    const country = form.elements.country;
    if (country instanceof HTMLSelectElement && company.country) setPicker(country,company.country,regionNames.of(company.country));
    else set('country',company.country);    // suppliers: plain ISO code field
}

function companyStatus(company) {
    if (company.source === 'VIES') return company.valid
        ? ['ok','✓ Cod de TVA valid în VIES' + (company.title ? ': ' + company.title : '') + '. Poți aplica taxarea inversă.']
        : ['warn','✗ Codul nu este valid în VIES. Nu aplica taxarea inversă până nu e confirmat (clientul trebuie să fie înregistrat pentru operațiuni intracomunitare).'];
    return company.inactive
        ? ['warn','⚠ ' + company.title + ' este contribuabil INACTIV la ANAF. Verifică situația înainte de a lucra cu el.']
        : ['ok','✓ Găsit la ANAF: ' + company.title + (company.registration ? ' · ' + company.registration : '') + ' · ' + (company.vat ? 'plătitor de TVA' : 'neplătitor de TVA')
            + (company.efactura ? ' · înregistrat în RO e-Factura' : '') + '.'];
}

async function lookupCompany(form, trigger) {
    const status = q('.company-status',form);
    const typedCountry = String(form.elements.country?.value || 'RO').trim().toUpperCase();
    const code = (form.elements.vat_code && viesEu(typedCountry) && form.elements.vat_code.value.trim()) || form.elements.taxid.value.trim();
    if (!code) { status.className = 'company-status warn'; status.textContent = 'Scrie mai întâi CUI-ul (de ex. 12345678 sau RO12345678) sau codul de TVA UE (de ex. DE123456789).'; form.elements.taxid.focus(); return; }
    trigger.disabled = true;
    status.className = 'company-status';
    status.textContent = 'Se caută…';
    try {
        const typed = String(form.elements.country?.value || '').trim().toUpperCase();
        const country = /^[A-Za-z]{2}/.test(code) && !/^RO/i.test(code) ? '' : (/^[A-Z]{2}$/.test(typed) ? typed : 'RO');
        const {company} = await api('company',undefined,{code, country});
        if (company.source === 'ANAF' || company.valid) fillClientFromCompany(form, company);
        const [level, text] = companyStatus(company);
        // Warn about an existing client or supplier with the same tax ID (ignoring the RO prefix).
        const digits = value => String(value || '').toUpperCase().replace(/^RO/,'').replace(/[^A-Z0-9]/g,'');
        const kind = q('[data-lookup=countries]',form) ? 'clients' : 'suppliers';
        const current = route().id;
        const twin = data.rows.find(row => row.kind === kind && row.id !== current && digits(row.taxid) && digits(row.taxid) === digits(company.taxid));
        status.className = 'company-status ' + (twin ? 'warn' : level);
        status.textContent = text + (twin ? ' Atenție: există deja ' + twin.title + ' cu același cod; evită dublurile.' : '');
    } catch (failure) {
        status.className = 'company-status warn';
        status.textContent = failure.message;
    } finally { trigger.disabled = false; }
}

// ---------- Client history ----------
function clientHistory(client) {
    const invoices = issuedInvoices().filter(row => row.client === client.id).sort((a,b) => String(b.date).localeCompare(String(a.date)) || (b.number || 0) - (a.number || 0));
    const drafts = data.rows.filter(row => row.kind === 'invoices' && row.status === 'Ciornă' && row.client === client.id && !isBlankDraft(row));
    const year = data.today.slice(0,4);
    const totals = {};
    for (const invoice of invoices) {
        const item = totals[invoice.currency] ??= {currency:invoice.currency, invoiced:0, open:0, year:0};
        item.invoiced += Number(invoice.total);
        item.open += outstandingOf(invoice);
        if (String(invoice.date).startsWith(year)) item.year += Number(invoice.total);
    }
    const overdue = invoices.filter(row => invoiceState(row) === 'Restantă');
    const paidLate = invoices.filter(row => Number(row.total) > 0 && invoiceState(row) === 'Încasată').map(row => {
        const last = data.rows.filter(item => item.kind === 'transactions' && item.invoice === row.id).map(item => item.date).sort().pop();
        return last && row.due ? daysBetween(row.due,last) : null;
    }).filter(days => days !== null);
    const average = paidLate.length ? Math.round(paidLate.reduce((sum,days) => sum + days,0) / paidLate.length) : null;
    const recurring = Object.entries(data.recurring || {}).find(([,entry]) => entry.client === client.id);
    return '<section class="card client-history"><header class="card-head"><h2>Istoric facturare</h2><a class="primary" data-nav href="' + href('invoices','new') + '?client=' + client.id
        + (invoices[0] ? '&from=' + invoices[0].id : '') + '">＋ Factură pentru ' + esc(client.title) + '</a></header>'
        + (invoices.length
            ? '<div class="metrics">' + Object.values(totals).map(item => '<article class="metric"><p>Facturat ' + esc(item.currency) + ' · ' + year + '</p><strong>' + format(item.year) + ' <small>' + esc(item.currency) + '</small></strong>'
                + '<span class="muted small">' + (item.open > 0.005 ? 'de încasat ' + format(item.open) + ' ' + esc(item.currency) : 'totul încasat') + '</span></article>').join('') + '</div>'
              + '<p class="muted small">' + invoices.length + (invoices.length === 1 ? ' factură emisă' : ' facturi emise')
                + (average !== null ? ' · plătește în medie ' + (average <= 0 ? 'la timp' : 'cu ' + average + (average === 1 ? ' zi' : ' zile') + ' întârziere') : '')
                + (recurring ? ' · 🔁 facturare lunară automată pe ' + recurring[1].day : '') + (drafts.length ? ' · ' + drafts.length + (drafts.length === 1 ? ' ciornă' : ' ciorne') : '') + '</p>'
              + (overdue.length ? '<p class="notice warn">' + overdue.length + (overdue.length === 1 ? ' factură restantă' : ' facturi restante') + ': ' + overdue.map(row => '<a data-nav href="' + href('invoices',row.id) + '">' + esc(row.title) + '</a>').join(', ') + '.</p>' : '')
              + '<div class="table-wrap"><table><thead><tr><th>Factură</th><th>Data</th><th class="num">Total</th><th>Stare</th></tr></thead><tbody>'
              + invoices.slice(0,12).map(row => '<tr><td><a data-nav href="' + href('invoices',row.id) + '">' + esc(row.title) + '</a></td><td>' + esc(row.date) + '</td><td class="num">' + format(row.total) + ' ' + esc(row.currency) + '</td><td>' + badge(invoiceState(row)) + '</td></tr>').join('')
              + '</tbody></table></div>' + (invoices.length > 12 ? '<p class="muted small">Ultimele 12 din ' + invoices.length + '.</p>' : '')
            : '<p class="muted">Nicio factură emisă încă pentru acest client.</p>')
        + '</section>';
}

// ---------- Bank statement import ----------
const importMonths = {ian:1,jan:1,feb:2,mar:3,apr:4,mai:5,may:5,iun:6,jun:6,iul:7,jul:7,aug:8,sep:9,oct:10,noi:11,nov:11,dec:12};

// Accepts 2026-11-30, 2026-11-30 10:22:11, 30.11.2026, 30/11/2026, 30-11-2026, 2026/11/30, 30 nov 2026 / 30 noiembrie 2026.
function importDate(value) {
    const text = lookupNormalize(String(value ?? '').trim());
    const valid = (year, month, day) => {
        const date = new Date(Date.UTC(year, month - 1, day));
        return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0,10) : '';
    };
    let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ t])/);
    if (match) return valid(+match[1], +match[2], +match[3]);
    match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:$|\s)/);
    if (match) return valid(+match[3], +match[2], +match[1]);
    match = text.match(/^(\d{1,2})[\s.-]+([a-z]{3})[a-z]*\.?[\s.-]+(\d{4})/);
    if (match && importMonths[match[2]]) return valid(+match[3], importMonths[match[2]], +match[1]);
    return '';
}

// Accepts 1234.56, 1,234.56, 1.234,56, 1 234,56, -50, (50.00), +1234 RON. Returns a signed decimal string or ''.
function importAmount(value) {
    let text = String(value ?? '').replace(/[\s  ']/g,'').replace(/[A-Za-z€$£]/g,'');
    let sign = '';
    if (/^\(.*\)$/.test(text)) { sign = '-'; text = text.slice(1,-1); }
    if (/^[+-]/.test(text)) { sign = text[0] === '-' ? '-' : ''; text = text.slice(1); }
    if (/-$/.test(text)) { sign = '-'; text = text.slice(0,-1); }
    if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return '';
    const comma = text.lastIndexOf(','), dot = text.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) {
        const decimal = comma > dot ? ',' : '.';
        text = text.split(decimal === ',' ? '.' : ',').join('').replace(decimal,'.');
    } else if (comma >= 0) {
        text = /^\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g,'') : text.replace(',','.');
    } else if (/^\d{1,3}(\.\d{3}){2,}$/.test(text)) {
        text = text.replace(/\./g,'');
    }
    if (!/^\d+(\.\d+)?$/.test(text)) return '';
    return (Number(text) === 0 ? '' : sign) + text;
}

// Header names banks use for each field, most specific first.
const importFields = {
    date:['Data', ['completed date','date completed','data finalizarii','booking date','data inregistrarii','data contabila','data tranzactiei','transaction date','data operatiunii','data','date','started date','date started']],
    title:['Explicație', ['description','descriere','detalii','explicatie','beneficiar','ordonator','counterparty','payee','merchant','details','tranzactie']],
    amount:['Sumă cu semn', ['amount','suma','valoare','total amount']],
    credit:['Încasări (credit)', ['credit','incasari','intrari','money in','paid in']],
    debit:['Plăți (debit)', ['debit','plati','iesiri','money out','paid out']],
    currency:['Monedă', ['payment currency','currency','moneda','valuta']],
    reference:['Referință', ['reference','referinta','nr. document']],
    fee:['Comision', ['fee','fees','comision']],
    state:['Stare', ['state','stare','status']],
    type:['Tip', ['type','tip tranzactie','tip','transaction type']],
};

// Picks the most likely column for each field from the header names.
function guessColumns(headers) {
    const names = headers.map(header => lookupNormalize(String(header).trim()));
    const used = new Set();
    const result = {};
    for (const [key,[,words]] of Object.entries(importFields)) {
        let best = -1, rank = Infinity;
        names.forEach((name,index) => {
            if (used.has(index)) return;
            words.forEach((word,position) => {
                const exact = name === word, prefix = name.startsWith(word + ' ') || name.startsWith(word + ' (');
                const score = exact ? position : prefix ? position + 0.5 : ['date','title'].includes(key) && name.includes(word) ? position + 20 : Infinity;
                if (score < rank) { rank = score; best = index; }
            });
        });
        if (best >= 0) { result[key] = String(best); used.add(best); }
    }
    if (result.amount !== undefined) { delete result.credit; delete result.debit; }
    return result;
}

// Builds transaction candidates from CSV rows and the chosen columns.
function importRows(rows, columns) {
    const has = key => columns[key] !== undefined && columns[key] !== '';
    const cell = (cells, key) => has(key) ? String(cells[columns[key]] ?? '').trim() : '';
    const seen = {};
    return rows.map((cells,index) => {
        let amount = importAmount(cell(cells,'amount'));
        if (!has('amount')) {
            const credit = importAmount(cell(cells,'credit')), debit = importAmount(cell(cells,'debit'));
            amount = Number(credit) > 0 ? credit : Math.abs(Number(debit)) > 0 ? '-' + debit.replace(/^-/,'') : Number(credit) < 0 ? credit : '';
        }
        const row = {index, date:importDate(cell(cells,'date')), rawDate:cell(cells,'date'), title:cell(cells,'title') || cell(cells,'type') || 'Tranzacție',
            currency:(cell(cells,'currency') || 'RON').toUpperCase().slice(0,3), reference:cell(cells,'reference'), fee:importAmount(cell(cells,'fee')).replace(/^-/,''),
            state:cell(cells,'state'), kindLabel:cell(cells,'type')};
        row.type = amount.startsWith('-') ? 'Plată' : 'Încasare';
        row.amount = amount.replace(/^-/,'');
        const key = [row.date,amount,row.currency,lookupNormalize(row.title),row.reference].join('|');
        row.occurrence = seen[key] = (seen[key] || 0) + 1;
        row.key = key;
        row.notes = [];
        if (!row.date) row.notes.push(['warn','Data „' + row.rawDate + '” nu a fost recunoscută']);
        if (!Number(row.amount)) row.notes.push(['warn','Fără sumă']);
        if (row.state && !/^(completed|finalizat[a]?|efectuat[a]?|booked|procesat[a]?|ok)$/.test(lookupNormalize(row.state))) row.notes.push(['skip','Neefectuată (' + row.state + ')']);
        if (/exchange/i.test(row.kindLabel) || /^(exchanged? (to|from)|schimb valutar|conversie valutara)/.test(lookupNormalize(row.title))) row.notes.push(['skip','Schimb valutar între conturile tale: nu e venit sau cheltuială']);
        row.duplicate = row.date && row.amount ? importDuplicate(row) : null;
        if (row.duplicate) row.notes.push(['skip',row.duplicate.purchase && lookupNormalize(row.duplicate.title) !== lookupNormalize(row.title)
            ? 'Plată deja înregistrată din achiziția „' + row.duplicate.title + '” (' + row.duplicate.date + ')' : 'Deja înregistrată: ' + row.duplicate.title]);
        row.invoice = row.type === 'Încasare' && row.amount ? matchInvoice(row) : null;
        row.purchase = row.type === 'Plată' && row.amount && !row.duplicate ? matchPurchase(row) : null;
        row.blocked = !row.date || !Number(row.amount);
        row.suggested = !row.blocked && !row.notes.some(([level]) => level === 'skip');
        return row;
    });
}

// An existing transaction with the same date, amount, currency and description (or reference). A payment
// recorded from a purchase ("Am plătit-o") has its own text and maybe a slightly different date: same amount
// within a week counts too.
function importDuplicate(row) {
    const days = date => Math.abs(Date.parse(date) - Date.parse(row.date)) / 86400000;
    return data.rows.find(item => item.kind === 'transactions' && item.currency === row.currency
        && Math.abs(Number(item.amount) - Number(row.amount)) < 0.005 && item.type === row.type
        && ((item.date === row.date && (lookupNormalize(item.title) === lookupNormalize(row.title) || (row.reference && item.reference === row.reference)))
            || (item.purchase && days(item.date) <= 7 && lookupNormalize(item.title) === lookupNormalize(data.rows.find(other => other.id === item.purchase)?.title || '')))) || null;
}

// The unpaid purchase a bank payment most likely pays: amount left, document number and supplier name.
function matchPurchase(row) {
    const text = lookupNormalize(row.title + ' ' + row.reference);
    const scored = data.rows.filter(item => item.kind === 'purchases' && item.currency === row.currency && purchaseState(item).state !== 'Plătită').map(purchase => {
        let score = 0;
        if (Math.abs(purchaseState(purchase).left - Number(row.amount)) < 0.01) score += 3;
        const reference = lookupNormalize(purchase.reference || '').replace(/[^a-z0-9]/g,'');
        if (reference.length >= 3 && text.replace(/[^a-z0-9]/g,'').includes(reference)) score += 5;
        const supplier = data.rows.find(item => item.kind === 'suppliers' && item.id === purchase.supplier);
        const words = lookupNormalize(supplier?.title || '').split(/[^a-z0-9]+/).filter(word => word.length > 2 && !['srl','sa','pfa','gmbh','ltd','llc','inc','romania'].includes(word));
        if (words.some(word => text.includes(word))) score += 2;
        return {purchase, score};
    }).sort((a,b) => b.score - a.score);
    const [best, second] = scored;
    if (!best || best.score < 3 || (second && second.score === best.score)) return null;
    return best.purchase;
}

// Finds the open invoice an incoming payment most likely pays.
function matchInvoice(row) {
    const text = lookupNormalize(row.title + ' ' + row.reference);
    const open = issuedInvoices().filter(invoice => outstandingOf(invoice) > 0.005 && invoice.currency === row.currency);
    const scored = open.map(invoice => {
        let score = 0;
        // "WEB-13" also matches "WEB 13", "web13", "WEB_013", but not "WEB-130".
        const parts = lookupNormalize(invoice.title).match(/^([a-z0-9]*?)[\s_-]*0*(\d+)$/);
        if (parts && new RegExp('(^|[^a-z0-9])' + parts[1] + '[\\s_-]*0*' + parts[2] + '($|[^0-9])').test(text)) score += 5;
        if (Math.abs(outstandingOf(invoice) - Number(row.amount)) < 0.01) score += 3;
        else if (Math.abs(Number(invoice.total) - Number(row.amount)) < 0.01) score += 2;
        const words = lookupNormalize(clientName(invoice)).split(/[^a-z0-9]+/).filter(word => word.length > 2 && !['srl','pfa','gmbh','ltd','llc','sas','inc','zoo'].includes(word));
        if (words.some(word => text.includes(word))) score += 2;
        return {invoice, score};
    }).sort((a,b) => b.score - a.score);
    const [best, second] = scored;
    if (!best || best.score < 3) return null;
    // Two invoices that fit equally well: let the user choose.
    if (second && second.score === best.score) return null;
    return best.invoice;
}

async function sha256(text) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2,'0')).join('');
}

function importForm() {
    return '<header class="page-head"><h1>Import extras bancar</h1></header><section class="card">'
        + '<ol class="import-steps"><li>Exportă extrasul ca <strong>CSV</strong> din aplicația băncii (Revolut: contul → Extras → CSV; BT, ING, BCR: Extras → Export CSV).</li>'
        + '<li>Alege fișierul. Coloanele se recunosc automat; le poți verifica la „Coloane recunoscute”.</li>'
        + '<li>Verifică rândurile bifate. Cursul BNR se completează singur, iar încasările se leagă de facturi când se potrivesc.</li></ol>'
        + '<p class="form-help">Fișierul se citește doar în browser (maximum 5 MB); numai rândurile bifate ajung pe server. Tranzacțiile deja înregistrate, schimburile valutare și plățile neefectuate nu sunt bifate. Debifează plățile personale.</p>'
        + '<label class="field"><span>Extras CSV</span><input id="csv" type="file" accept=".csv,text/csv"></label>'
        + '<div id="csv-preview"></div><p role="alert"></p></section>';
}

function bindImport() {
    q('#csv').onchange = async event => {
        const preview = q('#csv-preview');
        error('');
        preview.innerHTML = '';
        try {
            const file = event.target.files[0];
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) throw new Error('Fișierul poate avea cel mult 5 MB.');
            const bytes = await file.arrayBuffer();
            let text = new TextDecoder('utf-8').decode(bytes);
            if (text.includes('�')) text = new TextDecoder('windows-1250').decode(bytes);   // older Romanian bank exports
            text = text.replace(/^﻿/,'');
            const first = text.split(/\r?\n/).find(line => line.trim()) || '';
            const separator = [';','\t',','].sort((a,b) => first.split(b).length - first.split(a).length)[0];
            const table = parseCsv(text, separator).filter(cells => cells.some(value => String(value).trim()));
            // Some banks put a few title lines before the real header: use the first row with 3+ filled cells.
            const start = Math.max(0, table.findIndex(cells => cells.filter(value => String(value).trim()).length >= 3));
            const [headers, ...rows] = table.slice(start);
            if (!headers || !rows.length) throw new Error('Fișierul nu conține tranzacții.');
            const signature = 'contur-import:' + headers.map(header => lookupNormalize(header).trim()).join('|');
            let remembered = null;
            try { remembered = JSON.parse(localStorage.getItem(signature) || 'null'); } catch {}
            const columns = remembered || guessColumns(headers);
            const ready = columns.date && columns.title && (columns.amount || columns.credit || columns.debit);
            preview.innerHTML = '<form id="mapping"><details class="optional-fields"' + (ready ? '' : ' open') + '>'
                + '<summary>Coloane recunoscute · ' + Object.keys(columns).length + ' din ' + headers.length + (remembered ? ' (ca la importul anterior)' : '') + '</summary><div class="fields">'
                + Object.entries(importFields).map(([key,[label]]) => '<label class="field"><span>' + label + '</span><select name="' + key + '"><option value="">—</option>'
                    + headers.map((header,index) => '<option value="' + index + '"' + (columns[key] === String(index) ? ' selected' : '') + '>' + esc(header) + '</option>').join('') + '</select></label>').join('')
                + '</div><p class="form-help">Obligatorii: data, explicația și fie „Sumă cu semn”, fie coloanele de încasări și plăți.</p></details><div id="mapped"></div></form>';
            const mappingForm = q('#mapping');
            const draw = () => {
                const chosen = Object.fromEntries(Array.from(new FormData(mappingForm)).filter(([key,value]) => key in importFields && value !== ''));
                if (!chosen.date || !chosen.title || !(chosen.amount || chosen.credit || chosen.debit)) {
                    q('#mapped').innerHTML = '<p class="notice warn">Alege coloanele pentru dată, explicație și sumă (sau încasări și plăți).</p>';
                    return;
                }
                try { localStorage.setItem(signature, JSON.stringify(chosen)); } catch {}
                renderImportPreview(importRows(rows, chosen), file.name);
            };
            mappingForm.addEventListener('change',event => { if (event.target.closest('details')) draw(); });
            draw();
        } catch (failure) { error(failure.message); }
    };
}

function renderImportPreview(rows, fileName) {
    const target = q('#mapped');
    const open = issuedInvoices().filter(invoice => outstandingOf(invoice) > 0.005);
    const unpaid = data.rows.filter(item => item.kind === 'purchases' && purchaseState(item).state !== 'Plătită');
    const matched = rows.filter(row => (row.invoice || row.purchase) && row.suggested).length;
    target.innerHTML = '<p class="import-summary">' + rows.length + ' rânduri în <strong>' + esc(fileName) + '</strong> · ' + rows.filter(row => row.suggested).length + ' bifate'
        + (matched ? ' · ' + matched + ' legate automat de facturi sau achiziții' : '') + '</p>'
        + '<div class="table-wrap"><table class="import-table"><thead><tr><th><input type="checkbox" id="import-all" aria-label="Selectează toate rândurile"></th><th>Data</th><th>Explicație</th><th>Sumă</th><th>Curs BNR</th><th>Factură / achiziție</th></tr></thead><tbody>'
        + rows.map(row => {
            const candidates = open.filter(invoice => invoice.currency === row.currency);
            return '<tr class="' + (row.suggested ? '' : 'import-muted') + '"><td><input type="checkbox" name="selected" value="' + row.index + '"' + (row.suggested ? ' checked' : '') + (row.blocked ? ' disabled' : '')
                + ' aria-label="Importă rândul ' + (row.index + 1) + '"></td><td>' + esc(row.date || row.rawDate) + '</td><td>' + esc(row.title)
                + row.notes.map(([level,text]) => '<small class="import-note ' + level + '">' + esc(text) + '</small>').join('')
                + (Number(row.fee) > 0 ? '<label class="import-fee"><input type="checkbox" name="fee" value="' + row.index + '"' + (row.suggested ? ' checked' : '') + '> și comisionul de ' + esc(format(row.fee) + ' ' + row.currency) + ' ca plată separată</label>' : '')
                + '</td><td class="import-amount ' + (row.type === 'Încasare' ? 'in' : 'out') + '">' + (row.type === 'Încasare' ? '+' : '−') + (row.amount ? format(row.amount) : '—') + ' ' + esc(row.currency) + '</td>'
                + '<td>' + (row.currency !== 'RON' ? '<input class="import-rate" name="rate-' + row.index + '" inputmode="decimal" placeholder="…" aria-label="Curs BNR rândul ' + (row.index + 1) + '" data-date="' + esc(row.date) + '" data-currency="' + esc(row.currency) + '">' : '<span class="muted">1</span>') + '</td>'
                + '<td>' + (row.type === 'Încasare' && candidates.length ? '<select name="invoice-' + row.index + '" aria-label="Factura pentru rândul ' + (row.index + 1) + '"><option value="">—</option>'
                    + candidates.map(invoice => '<option value="' + invoice.id + '"' + (row.invoice?.id === invoice.id ? ' selected' : '') + '>' + esc(invoice.title + ' · ' + clientName(invoice) + ' · ' + format(outstandingOf(invoice)) + ' ' + invoice.currency) + '</option>').join('')
                    + '</select>'
                : row.type === 'Plată' && unpaid.some(item => item.currency === row.currency) ? '<select name="purchase-' + row.index + '" aria-label="Achiziția plătită pe rândul ' + (row.index + 1) + '"><option value="">—</option>'
                    + unpaid.filter(item => item.currency === row.currency).map(item => '<option value="' + item.id + '"' + (row.purchase?.id === item.id ? ' selected' : '') + '>'
                        + esc(item.title + (item.reference ? ' · ' + item.reference : '') + ' · ' + format(purchaseState(item).left) + ' ' + item.currency) + '</option>').join('') + '</select>'
                : '<span class="muted">—</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        + '<div class="actions"><button type="button" class="primary" data-import-save>Importă rândurile bifate</button><span class="import-status" role="status"></span></div>';
    const all = q('#import-all',target);
    const boxes = () => Array.from(target.querySelectorAll('[name=selected]:not(:disabled)'));
    const sync = () => {
        const checked = boxes().filter(box => box.checked).length;
        all.checked = checked > 0 && checked === boxes().length;
        all.indeterminate = checked > 0 && checked < boxes().length;
    };
    all.onchange = () => { boxes().forEach(box => { box.checked = all.checked; }); };
    target.addEventListener('change',event => { if (event.target.name === 'selected') sync(); });
    sync();
    void fillImportRates(target);
    q('[data-import-save]',target).onclick = () => saveImport(rows, target);
}

// Fetches one BNR rate per (date, currency) pair and fills the rate inputs that are still empty.
async function fillImportRates(target) {
    const inputs = Array.from(target.querySelectorAll('.import-rate'));
    const pairs = [...new Set(inputs.filter(input => input.dataset.date).map(input => input.dataset.date + '|' + input.dataset.currency))];
    for (const pair of pairs) {
        const [date,currency] = pair.split('|');
        const matching = inputs.filter(input => input.dataset.date === date && input.dataset.currency === currency);
        try {
            const result = await api('rate',undefined,{date,currency});
            for (const input of matching.filter(input => !input.value)) {
                input.value = result.rate;
                input.title = 'Curs ' + result.source + ' din ' + result.date;
            }
        } catch {
            matching.forEach(input => { input.placeholder = 'manual'; });
        }
    }
}

async function saveImport(rows, target) {
    const status = q('.import-status',target);
    const button = q('[data-import-save]',target);
    const value = name => q('[name="' + name + '"]',target)?.value ?? '';
    const selected = Array.from(target.querySelectorAll('[name=selected]:checked:not(:disabled)')).map(box => Number(box.value));
    const fees = new Set(Array.from(target.querySelectorAll('[name=fee]:checked')).map(box => Number(box.value)));
    if (!selected.length) { status.textContent = 'Bifează cel puțin un rând.'; return; }
    const rateOf = index => rows[index].currency === 'RON' ? '1' : value('rate-' + index).trim().replace(',','.');
    const missing = selected.filter(index => !/^\d+(\.\d+)?$/.test(rateOf(index)) || Number(rateOf(index)) <= 0);
    if (missing.length) { status.textContent = 'Completează cursul pentru rândurile ' + missing.map(index => index + 1).join(', ') + '.'; return; }
    button.disabled = true;
    error('');
    let saved = 0, linked = 0, skipped = 0;
    for (const index of selected) {
        const row = rows[index];
        const invoice = data.rows.find(item => item.kind === 'invoices' && item.id === value('invoice-' + index));
        const purchase = row.type === 'Plată' ? value('purchase-' + index) : '';
        const entries = [{title:row.title, type:row.type, amount:row.amount, category:invoice ? 'Venituri' : '', invoice:invoice?.id || '', purchase,
            reference:row.reference || invoice?.title || '', deductible:'', key:row.key + '|' + row.occurrence}];
        if (fees.has(index) && Number(row.fee) > 0) entries.push({title:'Comision bancar · ' + row.title, type:'Plată', amount:row.fee, category:'Comisioane bancare',
            invoice:'', reference:row.reference, deductible:'100', key:row.key + '|' + row.occurrence + '|fee'});
        try {
            for (const {key, ...fields} of entries) {
                try {
                    await api('save',{kind:'transactions', date:row.date, currency:row.currency, rate:rateOf(index), method:'Bancă', ...fields, fingerprint:await sha256('import:' + key)});
                    saved++;
                    if (fields.invoice || fields.purchase) linked++;
                } catch (failure) {
                    if (/deja importat/i.test(failure.message)) skipped++;
                    else throw failure;
                }
            }
            const box = q('[name=selected][value="' + index + '"]',target);
            box.checked = false;
            box.disabled = true;
            box.closest('tr').classList.add('import-done');
        } catch (failure) { error('Rândul ' + (index + 1) + ': ' + failure.message); break; }
    }
    button.disabled = false;
    status.textContent = saved + ' tranzacții salvate' + (linked ? ', ' + linked + ' legate de facturi sau achiziții' : '') + (skipped ? ', ' + skipped + ' sărite (importate deja)' : '') + '.';
    if (saved) toast(status.textContent);
    try { data = await api('data'); }
    catch (failure) { error('Tranzacțiile au fost salvate, dar lista nu s-a putut actualiza: ' + failure.message); }
}

// ---------- Date helpers ----------
const EU = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','EL','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','SK','SI','ES','SE'];
const dayMs = 86400000;
const monthOf = date => String(date || '').slice(0,7);
function shiftMonth(month, offset) {
    const [year, index] = month.split('-').map(Number);
    const value = new Date(Date.UTC(year, index - 1 + offset, 1));
    return value.toISOString().slice(0,7);
}
const monthEnd = month => new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 0)).toISOString().slice(0,10);
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / dayMs);
const monthLabel = month => new Intl.DateTimeFormat(uiLocale,{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month + '-01T00:00:00Z'));
const shortDate = date => date ? new Intl.DateTimeFormat(uiLocale,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z')) : '';

function relativeDue(date) {
    if (!date) return '';
    const days = daysBetween(data.today, date);
    if (days < 0) return 'depășit cu ' + (-days === 1 ? 'o zi' : -days + ' zile');
    if (days === 0) return 'astăzi';
    if (days === 1) return 'mâine';
    if (days < 14) return 'în ' + days + ' zile';
    return 'până la ' + shortDate(date);
}

// ---------- Invoice money helpers ----------
const issuedInvoices = () => data.rows.filter(row => row.kind === 'invoices' && row.status === 'Emisă');
const clientOf = invoice => data.rows.find(row => row.kind === 'clients' && row.id === invoice.client) || invoice.client_snapshot || {};
const clientName = invoice => invoice.client_name || clientOf(invoice).title || 'Fără client';

function paidAmount(invoice) {
    return data.rows.filter(item => item.kind === 'transactions' && item.invoice === invoice.id && item.type === 'Încasare' && item.currency === invoice.currency)
        .reduce((total,item) => total + Number(item.amount),0);
}

function invoiceState(invoice) {
    if (invoice.status !== 'Emisă') return 'Ciornă';
    if (Number(invoice.total) <= 0) return 'Storno';
    if (issuedInvoices().some(item => item.correction === invoice.title)) return 'Stornată';
    const outstanding = Number(invoice.total) - paidAmount(invoice);
    if (outstanding <= 0.005) return 'Încasată';
    if (invoice.due && invoice.due < data.today) return 'Restantă';
    return paidAmount(invoice) > 0 ? 'Încasată parțial' : 'De încasat';
}
const outstandingOf = invoice => Math.max(0, Number(invoice.total) - paidAmount(invoice));
const ronOf = invoice => Number(invoice.ron || 0) || Number(invoice.total) * Number(invoice.rate || 1);
const isBlankDraft = invoice => !(invoice.lines || []).some(line => String(line.title || '').trim() || String(line.price || '').trim());

// ---------- To-do engine ----------
function todos() {
    const items = [];
    const today = data.today;
    const month = monthOf(today);
    const previous = shiftMonth(month,-1);
    const year = today.slice(0,4);
    const day25 = month + '-25';
    const filed = (type, period) => data.rows.some(row => row.kind === 'filings' && row.type === type
        && ['Depusă','Acceptată'].includes(row.status) && String(row.period || '').includes(period));
    const add = item => items.push({manual:true, ...item});
    const invoices = data.rows.filter(row => row.kind === 'invoices');
    const issued = issuedInvoices();

    // Drafts waiting to be issued
    const drafts = invoices.filter(row => row.status === 'Ciornă');
    const blank = drafts.filter(isBlankDraft);
    drafts.filter(row => !isBlankDraft(row)).forEach(row => add({
        key:'draft:' + row.id, manual:false, group:'Facturare',
        title:'Emite ciorna pentru ' + clientName(row),
        detail:(Number(row.total) ? format(row.total) + ' ' + row.currency + ' · ' : '') + 'creată ' + shortDate(row.date),
        href:href('invoices',row.id), cta:'Deschide ciorna',
    }));
    if (blank.length) add({
        key:'blank-drafts', manual:false, group:'Facturare',
        title:(blank.length === 1 ? 'O ciornă goală' : blank.length + ' ciorne goale') + ' în lista de facturi',
        detail:'Nu conțin servicii sau produse. Le poți șterge în siguranță; nu consumă numere de factură.',
        action:'delete-blank', cta:'Șterge ciornele goale',
    });

    // Recurring clients: billed last month but not yet this month
    const clientsLastMonth = new Set(issued.filter(row => monthOf(row.date) === previous && Number(row.total) > 0).map(row => row.client));
    clientsLastMonth.forEach(client => {
        if (!client || invoices.some(row => row.client === client && monthOf(row.date) === month && (row.status === 'Emisă' || !isBlankDraft(row)))) return;
        if (Object.values(data.recurring || {}).some(entry => entry.client === client)) return;   // handled automatically
        const last = previousInvoice(client);
        add({
            key:'recurring:' + client + ':' + month, group:'Facturare',
            title:'Factura lunară pentru ' + (last ? clientName(last) : 'client'),
            detail:'Ai facturat în ' + monthLabel(previous) + (last ? ' · ultima: ' + last.title + ', ' + format(last.total) + ' ' + last.currency : '') + '. Pornește de la aceleași poziții.',
            due:monthEnd(month), href:href('invoices','new') + (last ? '?from=' + last.id : ''), cta:'Pregătește factura',
            dismiss:'Nu e cazul luna aceasta',
        });
    });

    // Reminders the owner set: from the notice day on, until marked done (a repeating one then moves to its next date).
    data.rows.filter(row => row.kind === 'reminders' && row.status !== 'Finalizat' && row.date && addInvoiceDays(row.date,-Number(row.lead ?? 7)) <= today).forEach(row => {
        const client = row.client && data.rows.find(item => item.id === row.client)?.title;
        const source = row.invoice && data.rows.find(item => item.id === row.invoice && item.kind === 'invoices');
        add({
            key:'reminder:' + row.id, group:'Mementouri', title:row.title,
            detail:[client, row.repeat && row.repeat !== 'O singură dată' ? row.repeat.toLowerCase() : '', row.body].filter(Boolean).join(' · ') || 'Memento',
            due:row.date, href:source ? href('invoices','new') + '?from=' + encodeURIComponent(source.id) + (row.lines ? '&lines=' + row.lines : '') : row.client ? href('invoices','new') + '?client=' + encodeURIComponent(row.client) : href('reminders',row.id),
            cta:source || row.client ? 'Pregătește factura' : 'Deschide', dismiss:row.repeat && row.repeat !== 'O singură dată' ? '✓ Gata, până data viitoare' : '✓ Gata',
        });
    });

    // Lines of recent invoices that look like they come back: a reminder is proposed once, until created or declined.
    issued.filter(row => daysBetween(row.date,today) <= 30 && reminderCardShown(row) && !(data.recurring || {})[row.id]).forEach(row => {
        const proposed = reminderLines(row).filter(item => item.suggested);
        if (!proposed.length) return;
        add({
            key:'suggest:' + row.id, group:'Mementouri', low:true,
            title:'Memento pentru „' + proposed[0].line.title + '”' + (proposed.length > 1 ? ' și încă ' + (proposed.length - 1) : '') + '?',
            detail:clientName(row) + ' · ' + row.title + ' · ' + proposed.map(item => item.reason).filter(Boolean).join('; ') + '. Te anunț când trebuie facturat din nou.',
            href:href('invoices',row.id) + '#reminder-card', cta:'Vezi propunerea', dismiss:'Nu e cazul',
        });
    });

    // Requests clients sent from their live report.
    data.rows.filter(row => row.kind === 'requests' && row.status === 'Nouă').forEach(row => add({
        key:'request:' + row.id, manual:false, group:'Clienți',
        title:row.type === 'feedback' ? 'Feedback ' + ratingStars(row.rating) + ' de la ' + (data.rows.find(item => item.id === row.client)?.title || row.name || 'client')
            : 'Cerere de la ' + (data.rows.find(item => item.id === row.client)?.title || row.name || row.email) + ': ' + (REQUEST_LABELS[row.type] || row.title).replace(/^\S+ /,'').toLowerCase() + (row.service ? ' · ' + row.service : ''),
        detail:[String(row.message || 'Fără comentariu').slice(0,180) + (String(row.message || '').length > 180 ? '…' : ''), row.email].filter(Boolean).join(' · '),
        href:href('time',row.project) + '#requests', cta:'Vezi cererea',
    }));

    // Unpaid issued invoices past due
    issued.filter(row => invoiceState(row) === 'Restantă').forEach(row => add({
        key:'unpaid:' + row.id, manual:false, group:'Încasări',
        title:'Urmărește plata ' + row.title + ' · ' + clientName(row),
        detail:'Rest de încasat ' + format(outstandingOf(row)) + ' ' + row.currency + '. '
            + ((row.emails || []).filter(item => item.kind === 'reminder').length ? 'Ultimul reminder: ' + String((row.emails || []).filter(item => item.kind === 'reminder').pop().date).slice(0,10) + '. ' : '')
            + 'Trimite un reminder sau înregistrează încasarea.',
        due:row.due, href:href('invoices',row.id) + '?remind=1', cta:'Trimite reminder',
    }));

    // RO e-Factura upload for domestic clients (5 calendar days)
    issued.filter(row => (row.client_snapshot?.country || clientOf(row).country) === 'RO' && Number(row.total) !== 0 && daysBetween(row.date,today) <= 45
        && !['Validată','În prelucrare'].includes(row.efactura?.status))
        .forEach(row => add({
            key:'efactura:' + row.id, group:'Conformitate',
            title:'Transmite ' + row.title + ' în RO e-Factura',
            detail:'Client din România: factura se transmite în SPV în 5 zile lucrătoare de la emitere (fără weekend și sărbători legale).',
            due:efacturaDeadline(row.date), external:'https://www.anaf.ro/anaf/internet/ANAF/servicii_online/servicii_e-factura', cta:'Deschide SPV',
        }));

    // Invoices received in e-Factura (synced by the cron job) that are not yet among the purchases.
    const purchases = data.rows.filter(row => row.kind === 'purchases');
    (data.efacturaMessages || []).filter(m => m.type === 'FACTURA PRIMITA').forEach(m => {
        const sm = m.summary || {}, created = String(m.created || '');
        const date = sm.date || (/^\d{8}/.test(created) ? created.slice(0,4) + '-' + created.slice(4,6) + '-' + created.slice(6,8) : '');
        if (!date || daysBetween(date,today) > 60) return;
        if (purchases.some(row => row.efactura_message === m.id || (sm.number && String(row.reference || '').trim() === String(sm.number).trim()))) return;
        add({
            key:'ef-received:' + m.id, group:'Evidență',
            title:'Adaugă la achiziții factura de la ' + (sm.supplier || 'CIF ' + m.cif) + (sm.number ? ' · ' + sm.number : ''),
            detail:'Primită în e-Factura' + (sm.date ? ', emisă ' + shortDate(sm.date) : '') + (sm.total ? ', ' + format(sm.total) + ' ' + (sm.currency || 'RON') : '') + '. Datele și PDF-ul se completează din SPV.',
            due:shiftMonth(monthOf(date),1) + '-10', href:href('purchases','new') + '?efactura_message=' + encodeURIComponent(m.id), cta:'Adaugă achiziția', dismiss:'Nu e pentru PFA',
        });
    });

    // Bookkeeping for the previous month
    const prevTransactions = data.rows.filter(row => row.kind === 'transactions' && monthOf(row.date) === previous).length;
    add({
        key:'bank:' + previous, group:'Evidență',
        title:'Înregistrează extrasul bancar pentru ' + monthLabel(previous),
        detail:(prevTransactions ? (prevTransactions === 1 ? 'O tranzacție înregistrată' : prevTransactions + ' tranzacții înregistrate') + ' până acum. ' : 'Nicio tranzacție înregistrată pentru luna aceasta. ')
            + 'Importă CSV-ul și asociază încasările cu facturile.',
        due:month + '-10', href:href('transactions','import'), cta:'Importă extrasul',
    });
    add({
        key:'receipts:' + previous, group:'Evidență',
        title:'Adaugă bonurile și facturile de cheltuieli din ' + monthLabel(previous),
        detail:'Atașează documentele justificative pentru cheltuielile deductibile.',
        due:month + '-10', href:href('purchases','new'), cta:'Adaugă achiziție',
    });

    // Monthly declarations. A month's declarations appear once the month is over (from the 1st of the next month) and are due on the 25th.
    // The last six finished months are checked, so one that was missed stays on the list, marked late, until it is filed or dismissed.
    const employeesBy = period => data.rows.filter(row => row.kind === 'employees' && row.date && row.date <= monthEnd(period));
    for (const period of Array.from({length:6},(_,index) => shiftMonth(month,index - 6))) {
        const due = shiftMonth(period,1) + '-25', label = monthLabel(period), late = due < today;
        const vat = vatReport(period);
        if (vat.rows.length && !filed('D390', period)) add({
            key:'d390:' + period, group:'Declarații',
            title:'Depune D390 pentru ' + label,
            detail:'În ' + label + ' ai avut operațiuni cu firme din UE: ' + [vat.services ? 'servicii facturate ' + vat.services.toLocaleString('ro-RO') + ' lei (P)' : '', vat.purchases ? 'servicii cumpărate ' + vat.purchases.toLocaleString('ro-RO') + ' lei (S)' : '']
                .filter(Boolean).join(', ') + '. ' + (vat.issues.length ? vat.issues.length + ' parteneri fără cod de TVA: completează-l înainte.' : 'Rândurile sunt calculate; verifică codurile TVA în VIES.')
                + (data.profile.vat_payer === 'Da' ? '' : ' Obligatorie și dacă nu ești plătitor de TVA.') + (late ? ' Termenul a trecut: depune cât mai repede.' : ''),
            due, href:href('vat',period), cta:'Vezi D390 calculat', dismiss:'Am depus-o deja',
        });
        if (vat.d301Base && data.profile.vat_payer !== 'Da' && !filed('D301', period)) add({
            key:'d301:' + period, group:'Declarații',
            title:'Depune D301 pentru ' + label + ' și plătește ' + vat.d301Vat.toLocaleString('ro-RO') + ' lei TVA',
            detail:'În ' + label + ' ai cumpărat servicii din străinătate: bază ' + vat.d301Base.toLocaleString('ro-RO') + ' lei, TVA ' + VAT_RATE + '%, fără deducere. O depui tocmai pentru că nu ești plătitor de TVA.' + (late ? ' Termenul a trecut: depune și plătește cât mai repede.' : ''),
            due, href:href('vat',period), cta:'Vezi D301 calculat', dismiss:'Am depus-o deja',
        });
        const staff = employeesBy(period);
        if (!staff.length) continue;
        if (!data.rows.some(row => row.kind === 'payroll' && row.period === period)) add({
            key:'payroll:' + period, manual:false, group:'Salarii',
            title:'Statul de plată pentru ' + label,
            detail:staff.length + (staff.length === 1 ? ' angajat' : ' angajați') + ' în ' + label + '. Din stat se calculează și D112.', due, href:href('payroll','new'), cta:'Creează statul',
        });
        if (!filed('D112', period)) add({
            key:'d112:' + period, group:'Declarații', title:'Depune D112 pentru ' + label,
            detail:'Salariile și contribuțiile din ' + label + '; plata lor are același termen.' + (late ? ' Termenul a trecut.' : ''), due, href:href('guides','d112'), cta:'Ghid D112', dismiss:'Am depus-o deja',
        });
    }

    // A foreign subscription paid every month but missing last month: its invoice was probably not recorded (and it may need D301).
    const suppliers = new Map(data.rows.filter(row => row.kind === 'suppliers').map(row => [row.id,row]));
    const foreign = id => { const country = String(suppliers.get(id)?.country || 'RO').toUpperCase(); return country !== 'RO' ? country : ''; };
    const boughtIn = (id, period) => data.rows.some(row => row.kind === 'purchases' && row.supplier === id && monthOf(row.date) === period);
    new Set(data.rows.filter(row => row.kind === 'purchases' && row.supplier && foreign(row.supplier)).map(row => row.supplier)).forEach(id => {
        const earlier = [2,3,4].filter(back => boughtIn(id,shiftMonth(month,-back))).length;
        if (earlier < 2 || boughtIn(id,previous)) return;
        add({
            key:'missing:' + id + ':' + previous, group:'Evidență',
            title:'Lipsește factura de la ' + suppliers.get(id).title + ' pentru ' + monthLabel(previous) + '?',
            detail:'Ai înregistrat achiziții de la ei în lunile dinainte, dar nu și în ' + monthLabel(previous) + '. Dacă abonamentul a continuat, adaug-o'
                + (data.profile.vat ? ': intră în D390 și D301, cu termen pe 25.' : '.'),
            due:day25, href:href('purchases','new') + '?supplier=' + encodeURIComponent(id), cta:'Adaugă factura', dismiss:'Nu am avut',
        });
    });

    // Annual D212
    const lastYear = String(Number(year) - 1);
    const hadActivity = data.rows.some(row => ['transactions','invoices'].includes(row.kind) && String(row.date || '').startsWith(lastYear));
    if (hadActivity && !filed('D212', lastYear) && today >= year + '-03-01') add({
        key:'d212:' + lastYear, group:'Declarații',
        title:'Declarația unică D212 pentru veniturile din ' + lastYear,
        detail:'Depui declarația pentru venitul din ' + lastYear + ' și plătești impozitul, CAS și CASS. Poți începe de acum: plata integrală până la termen poate aduce bonificație.',
        due:year + '-05-25', href:href('taxes'), cta:'Estimează taxele',
    });

    // Year-end
    if (today.slice(5) >= '12-01') add({
        key:'inventory:' + year, group:'Evidență', title:'Inventarierea anuală · ' + year,
        detail:'Verifică stocurile, mijloacele fixe și soldurile la 31 decembrie.', due:year + '-12-31', href:href('inventory'), cta:'Deschide inventarul',
    });
    if (today.slice(5) >= '12-01') add({
        key:'yearend:' + year, group:'Evidență', title:'Pregătește dosarul anului ' + year,
        detail:'Vezi ce tipărești (registrul de încasări și plăți, registrul-inventar, fișele mijloacelor fixe) și ce verifici înainte.', due:year + '-12-31', href:href('yearend',year), cta:'Deschide dosarul',
    });
    if (today.slice(5) <= '01-31') add({
        key:'register:' + lastYear, group:'Evidență', title:'Descarcă și arhivează registrul de încasări și plăți ' + lastYear,
        detail:'Tipărește dosarul anului încheiat: registrul, registrul-inventar și fișele mijloacelor fixe, apoi păstrează-l împreună cu documentele.', due:year + '-01-31',
        href:href('yearend',lastYear), cta:'Deschide dosarul anului',
    });

    // Backups: a failed automatic one at once; otherwise, in the last days of the month, a copy kept off the server.
    const backup = data.backup || {};
    if (backup.error) add({
        key:'backup-error:' + today, manual:false, group:'Siguranță', title:'Backupul automat nu a reușit',
        detail:backup.error, due:today, href:href('settings') + '#backup-card', cta:'Verifică backupul',
    });
    else if (today >= month + '-20') add(backup.frequency && backup.frequency !== 'off' ? {
        key:'backup:' + month, group:'Siguranță', title:'Descarcă un backup și păstrează-l în afara serverului',
        detail:'Backupul automat rulează pe server; o copie pe calculatorul tău sau în cloud te apără dacă pățește ceva găzduirea.', due:monthEnd(month), low:true,
        href:href('settings') + '#backup-card', cta:'Descarcă ultima copie',
    } : {
        key:'backup:' + month, group:'Siguranță', title:'Backup criptat pentru ' + monthLabel(month),
        detail:'Pornește backupul automat din Setări (criptat, făcut de sarcina programată) sau rulează php src/backup.php export.', due:monthEnd(month), low:true,
        href:href('settings') + '#backup-card', cta:'Pornește backupul automat',
    });

    // Paying less tax, legally: every opportunity of the Taxes page, so it does not have to be looked for there.
    // Per year (a dismissed one comes back next year); the ones already used do not appear.
    taxOpportunities().forEach(add);

    // Calendar / filings deadlines in the next 21 days
    data.calendar.filter(item => !['Finalizat','Acceptată','Depusă'].includes(item.status) && item.date && daysBetween(today,item.date) <= 21 && item.target_kind !== 'invoices' && item.source !== 'declaration' && item.source !== 'reminder')
        .forEach(item => add({
            key:'cal:' + item.id, manual:false, group:'Termene', title:item.title,
            detail:item.type === 'Obligatoriu' ? 'Termen obligatoriu din calendar.' : 'Termen din calendar.',
            due:item.date, href:href(item.target_kind || 'calendar',item.id), cta:'Deschide',
        }));

    // Tasks of features turned off in Settings.
    const owner = {'reminder:':'reminders', 'efactura:':'efactura', 'ef-received:':'efactura', 'd390:':'vat', 'd301:':'vat', 'payroll:':'staff', 'd112:':'staff', 'inventory:':'inventory', 'yearend:':'yearend'};
    const shown = items.filter(item => !Object.entries(owner).some(([prefix,feature]) => item.key.startsWith(prefix) && featureOff(feature)) && !(item.href && pageOff(pageOfHref(item.href))));
    const done = data.todoDone || {};
    return shown.map(item => ({...item, done:Boolean(item.manual && done[item.key])}))
        .sort((a,b) => String(a.due || '9999').localeCompare(String(b.due || '9999')) || (a.low === b.low ? 0 : a.low ? 1 : -1));
}

// The opportunities to pay less tax, as tasks for the home page (same content as the Taxes page).
function taxOpportunities() {
    const year = data.today.slice(0,4), end = year + '-12-31', items = [];
    const slug = text => selectNormalize(text).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40);
    const base = {group:'Optimizare taxe', href:href('taxes') + '#tax-methods', cta:'Vezi pe pagina Taxe anuale', dismiss:'Nu se aplică'};
    const payments = data.rows.filter(row => row.kind === 'transactions' && row.type === 'Plată' && String(row.date || '').startsWith(year));
    const spent = name => payments.filter(row => paymentCategory(row) === name).reduce((sum,row) => sum + (Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1)),0);

    // What the assistant proposed this year, each with its saving and deadline.
    const prefill = data.taxPrefill;
    if (prefill?.at?.startsWith(year)) (prefill.optimizations || []).forEach(item => items.push({...base,
        key:'tax-ai:' + year + ':' + slug(item.title), title:item.title,
        detail:[Number(item.saving) > 0 ? 'Economie estimată ≈ ' + format(item.saving) + ' lei.' : '', item.action || item.text].filter(Boolean).join(' '),
        due:item.deadline || '', cta:'Vezi metoda'}));
    else if (data.scout?.hasKey && !featureOff('scout') && data.today >= year + '-09-01') items.push({...base,
        key:'tax-prefill:' + year, title:'Cere asistentului metodele de optimizare pentru ' + year,
        detail:'Completează estimarea taxelor din evidență și propune metode calculate pe cifrele tale, cu economia și sursa. Mai e timp până pe 31 decembrie.',
        due:end, href:href('taxes'), cta:'Deschide Taxe anuale', dismiss:'Nu acum'});

    // Close to a CAS threshold: a little less net income saves thousands of lei.
    const minimum = Number(data.taxMinimum || 0), net = Number(data.summary?.net || 0);
    for (const months of [24,12]) {
        const limit = months * minimum, over = net - limit;
        if (minimum && over >= 0 && over <= limit * .1) {
            items.push({...base, key:'tax-cas:' + year + ':' + months, title:'Ești cu ' + format(over) + ' lei peste pragul CAS de ' + ofCount(months,'salarii minime'),
                detail:'Sub prag, CAS ar fi cu aproximativ ' + format((months - (months === 24 ? 12 : 0)) * minimum * .25) + ' lei mai mic. Cheltuielile deductibile plătite până pe 31 decembrie te pot aduce sub el; verifică cu contabilul.',
                due:end, href:href('taxes'), cta:'Calculează în Taxe anuale', manual:true});
            break;
        }
    }

    // The usual deductible costs with nothing recorded this year.
    const usual = ['Software și abonamente','Telefon și internet','Utilități','Contabilitate și consultanță','Formare profesională','Echipamente sub 2.500 lei','Comisioane bancare','Transport și deplasări','Marketing și reclamă','Combustibil'];
    const missing = usual.filter(name => !(spent(name) > 0));
    if (missing.length && data.today >= year + '-06-01') items.push({...base, key:'tax-costs:' + year, low:true,
        title:'Cheltuieli deductibile neînregistrate în ' + year + ': ' + missing.length,
        detail:missing.join(', ') + '. Dacă ai avut astfel de costuri pentru activitate, cere factura pe PFA și înregistrează-le: scad CASS-ul și impozitul.',
        due:end, href:href('purchases','new'), cta:'Adaugă o cheltuială'});

    // Benefits with a yearly cap: how much is left this year, or a warning when the payments went over it.
    taxCapped.forEach(({key,title,text}) => {
        const name = title.replace(/^\S+\s/,''), usage = taxCapUsage(key);
        if (usage) {
            if (usage.over > 0) items.push({...base, key:'tax-cap-over:' + year + ':' + key, title:name + ': plafon depășit cu ' + format(usage.over) + ' lei',
                detail:taxCapLine(key), href:href('transactions'), cta:'Vezi plățile', dismiss:'Am corectat'});
            else if (usage.remaining === null || usage.remaining > 0) items.push({...base, key:'tax-cap:' + year + ':' + slug(title), low:true, due:end,
                title:usage.remaining === null ? name + ': verifică dacă poți deduce' : name + ': mai poți deduce ≈ ' + format(usage.remaining) + ' lei în ' + year,
                detail:(usage.used > 0 ? '' : text(taxCapText(key)) + ' ') + taxCapLine(key)});
            return;
        }
        if (key === 'home' && spent('Utilități') > 0 || key === 'car' && (spent('Combustibil') > 0 || featureOff('vehicles'))) return;
        items.push({...base, key:'tax-cap:' + year + ':' + slug(title), low:true, title:name + ': verifică dacă poți deduce', detail:text(taxCapText(key))});
    });
    return items;
}

function todoCard() {
    const all = todos();
    const open = all.filter(item => !item.done);
    const done = all.filter(item => item.done);
    const overdue = open.filter(item => item.due && item.due < data.today).length;
    const row = item => {
        const tone = item.due && item.due < data.today ? 'overdue' : item.due && daysBetween(data.today,item.due) <= 5 ? 'soon' : '';
        const link = item.href ? '<a class="todo-cta" data-nav href="' + item.href + '">' + esc(item.cta || 'Deschide') + ' →</a>'
            : item.external ? '<a class="todo-cta" target="_blank" rel="noopener" href="' + esc(item.external) + '">' + esc(item.cta) + ' ↗</a>'
            : item.download ? '<a class="todo-cta" href="' + item.download + '">' + esc(item.cta) + ' ↓</a>'
            : item.action ? '<button type="button" class="text-button todo-cta" data-action="' + item.action + '">' + esc(item.cta) + '</button>' : '';
        return '<li class="todo-item ' + tone + (item.done ? ' is-done' : '') + (item.low ? ' is-low' : '') + '">'
            + (item.manual ? '<button type="button" class="todo-check" data-action="todo" data-key="' + esc(item.key) + '" data-done="' + (item.done ? '' : '1')
                + '" aria-label="' + (item.done ? 'Redeschide: ' : 'Marchează ca făcut: ') + esc(item.title) + '">' + (item.done ? '✓' : '') + '</button>'
                : '<span class="todo-check auto" title="Se bifează automat când termini acțiunea" aria-hidden="true"></span>')
            + '<div class="todo-body"><div class="todo-title"><strong>' + esc(item.title) + '</strong>'
            + (item.due ? '<span class="todo-due">' + esc(relativeDue(item.due)) + '</span>' : '') + '</div>'
            + (item.done ? '' : '<p>' + esc(item.detail) + '</p><div class="todo-actions"><span class="todo-group">' + esc(item.group) + '</span>' + link
                + (item.manual && item.dismiss ? '<button type="button" class="text-button muted-button" data-action="todo" data-key="' + esc(item.key) + '" data-done="1">' + esc(item.dismiss) + '</button>' : '') + '</div>')
            + '</div></li>';
    };
    // Grouped by when they are due, so what is late or close stands out.
    const when = item => !item.due ? 'Fără termen' : item.due < data.today ? 'Termen depășit' : daysBetween(data.today,item.due) <= 7 ? 'În următoarele 7 zile' : 'Mai încolo';
    const sectioned = items => {
        let last = '', html = '';
        for (const item of items) {
            if (when(item) !== last) { html += (html ? '</ul>' : '') + '<h3 class="todo-section">' + esc(last = when(item)) + '</h3><ul class="todo-list">'; }
            html += row(item);
        }
        return html + '</ul>';
    };
    // What this month will bring next month, so the declarations are no surprise.
    const month = monthOf(data.today), next = shiftMonth(month,1), report = vatReport(month);
    const upcoming = [report.rows.length ? 'D390 pentru ' + monthLabel(month) : '', report.d301Base ? 'D301 pentru ' + monthLabel(month) : '',
        data.rows.some(row => row.kind === 'employees' && row.date && row.date <= monthEnd(month)) ? 'D112 pentru ' + monthLabel(month) : '']
        .filter(Boolean).map((label,index,all) => index === all.length - 1 ? label + ', din 1 ' + monthLabel(next).split(' ')[0] + ' (termen 25)' : label);
    return '<section class="card todo-card" id="todo"><header class="todo-head"><div><p class="eyebrow">De făcut</p><h2>'
        + (open.length ? open.length + (open.length === 1 ? ' lucru te așteaptă' : ' lucruri te așteaptă') : 'Ești la zi')
        + '</h2></div><div class="todo-summary">' + (overdue ? '<span class="badge required">' + overdue + ' depășite</span>' : '')
        + '<span class="muted">' + esc(monthLabel(monthOf(data.today))) + '</span></div></header>'
        + (open.length ? sectioned(open.slice(0,6))
            + (open.length > 6 ? '<details class="todo-more"><summary>Arată încă ' + (open.length - 6) + '</summary>' + sectioned(open.slice(6)) + '</details>' : '') : '<p class="muted">Nicio sarcină deschisă. Bucură-te de timp pentru clienți noi.</p>')
        + (upcoming.length ? '<p class="todo-upcoming"><strong>Urmează:</strong> ' + upcoming.map(esc).join(' · ') + '</p>' : '')
        + (done.length ? '<details class="todo-done"><summary>Făcute în această perioadă (' + done.length + ')</summary><ul class="todo-list">' + done.map(row).join('') + '</ul></details>' : '')
        + '<p role="alert"></p></section>';
}

// ---------- Growth insights ----------
function growthData() {
    const today = data.today;
    const issued = issuedInvoices().filter(row => Number(row.total) > 0 && !issuedInvoices().some(item => item.correction === row.title));
    const clients = data.rows.filter(row => row.kind === 'clients');
    const between = (from, to) => issued.filter(row => row.date > from && row.date <= to);
    const minus = days => new Date(Date.parse(today + 'T00:00:00Z') - days * dayMs).toISOString().slice(0,10);
    const sum = rows => rows.reduce((total,row) => total + ronOf(row),0);
    const last12 = between(minus(365),today), prev12 = between(minus(730),minus(365));
    const last3 = between(minus(91),today), prev3 = between(minus(182),minus(91));
    const byClient = new Map();
    last12.forEach(row => {
        const entry = byClient.get(row.client) || {id:row.client, name:clientName(row), total:0, count:0, months:new Set(), last:''};
        entry.total += ronOf(row); entry.count++; entry.months.add(monthOf(row.date));
        if (row.date > entry.last) entry.last = row.date;
        byClient.set(row.client,entry);
    });
    const ranking = [...byClient.values()].sort((a,b) => b.total - a.total);
    const revenue12 = sum(last12);
    const lastByClient = new Map();
    issued.forEach(row => { if (!lastByClient.has(row.client) || lastByClient.get(row.client).date < row.date) lastByClient.set(row.client,row); });
    const dormant = [...lastByClient.values()].filter(row => daysBetween(row.date,today) > 75).sort((a,b) => b.date.localeCompare(a.date));
    const neverBilled = clients.filter(client => !issued.some(row => row.client === client.id));
    const payDays = issued.map(row => {
        const first = data.rows.filter(item => item.kind === 'transactions' && item.invoice === row.id && item.type === 'Încasare').map(item => item.date).sort()[0];
        return first ? daysBetween(row.date,first) : null;
    }).filter(value => value !== null);
    const offers = data.rows.filter(row => row.kind === 'documents' && row.type === 'Ofertă' && row.client
        && !issued.some(invoice => invoice.client === row.client && invoice.date >= (row.date || '0000')));
    const foreign = last12.filter(row => (row.client_snapshot?.country || 'RO') !== 'RO');
    const hourly = last12.flatMap(row => (row.lines || []).filter(line => /^(h|ore|or[ăa]|hour|hours|hr)$/i.test(String(line.unit).trim()))
        .map(line => Number(line.price) * Number(row.rate || 1)));
    const steadyPrice = ranking.filter(entry => {
        const rows = issued.filter(row => row.client === entry.id).sort((a,b) => a.date.localeCompare(b.date));
        if (rows.length < 2 || daysBetween(rows[0].date,today) < 300) return false;
        const first = rows[0].lines?.[0]?.price, last = rows.at(-1).lines?.[0]?.price;
        return first && first === last;
    });
    return {issued, revenue12, prev12:sum(prev12), revenue3:sum(last3), prev3:sum(prev3), ranking, dormant, neverBilled, payDays,
        offers, foreign, hourly, steadyPrice, average:last12.length ? revenue12 / last12.length : 0, invoices12:last12.length};
}

function change(current, previous) {
    if (!previous) return current ? '<span class="delta up">nou</span>' : '';
    const value = (current - previous) / previous * 100;
    return '<span class="delta ' + (value >= 0 ? 'up' : 'down') + '">' + (value >= 0 ? '▲ ' : '▼ ') + Math.abs(value).toFixed(0) + '%</span>';
}

function growthInsights(g) {
    const insights = [];
    const top = g.ranking[0];
    const share = top && g.revenue12 ? top.total / g.revenue12 : 0;
    if (top && share >= .5) insights.push({tone:'warn', title:'Depinzi de ' + top.name + ' pentru ' + Math.round(share * 100) + '% din venit',
        text:'Un singur client mare este un risc. Obiectiv: niciun client peste 40%. Rezervă 2–3 ore pe săptămână pentru prospectare până adaugi încă 1–2 clienți stabili.',
        href:href('growth') + '#analiza', cta:'Vezi analiza clienților'});
    g.ranking.filter(entry => entry.months.size >= 3).slice(0,2).forEach(entry => insights.push({tone:'good',
        title:entry.name + ' te plătește constant (' + entry.months.size + ' luni)',
        text:'Propune un abonament lunar (retainer) cu un volum fix de ore sau livrabile. Îți stabilizează venitul și justifică un preț mai bun pentru disponibilitate garantată.',
        href:href('documents','new') + '?type=' + encodeURIComponent('Ofertă') + '&client=' + entry.id, cta:'Scrie oferta de retainer'}));
    g.dormant.slice(0,3).forEach(row => insights.push({tone:'idea', title:'Reactivează ' + clientName(row),
        text:'Ultima factură acum ' + daysBetween(row.date,data.today) + ' zile (' + row.title + '). Un mesaj scurt — „Cum merge proiectul? Am o idee pentru…” — aduce adesea un proiect nou. Clienții existenți cumpără mai ușor decât cei noi.',
        href:href('clients',row.client), cta:'Deschide clientul'}));
    g.offers.slice(0,3).forEach(doc => insights.push({tone:'idea', title:'Urmărește oferta „' + doc.title + '”',
        text:'Oferta nu are încă o factură asociată. Revino cu un follow-up la 3, 7 și 14 zile; majoritatea proiectelor se închid după al doilea mesaj.',
        href:href('documents',doc.id), cta:'Vezi oferta'}));
    g.neverBilled.slice(0,2).forEach(client => insights.push({tone:'idea', title:client.title + ' nu a fost facturat niciodată',
        text:'Transformă contactul într-un proiect: trimite o ofertă mică, cu termen clar (un audit, un prototip, o zi de lucru).',
        href:href('documents','new') + '?type=' + encodeURIComponent('Ofertă') + '&client=' + client.id, cta:'Creează ofertă'}));
    g.steadyPrice.slice(0,2).forEach(entry => insights.push({tone:'idea', title:'Același preț pentru ' + entry.name + ' de peste 10 luni',
        text:'Anunță o ajustare anuală de 8–15% cu 30 de zile înainte, legată de inflație și de rezultatele livrate. Clienții mulțumiți acceptă de obicei.',
        href:href('clients',entry.id), cta:'Deschide clientul'}));
    if (g.payDays.length >= 2) {
        const average = g.payDays.reduce((a,b) => a + b,0) / g.payDays.length;
        if (average > 20) insights.push({tone:'warn', title:'Clienții plătesc în medie în ' + Math.round(average) + ' de zile',
            text:'Cere avans de 30–50% la proiecte noi, scurtează termenul implicit de plată și trimite remindere automate la scadență.',
            href:href('settings'), cta:'Schimbă termenul implicit'});
    }
    if (g.hourly.length) {
        const average = g.hourly.reduce((a,b) => a + b,0) / g.hourly.length;
        insights.push({tone:'idea', title:'Tariful tău mediu orar: ' + format(average) + ' lei',
            text:'Facturarea la oră plafonează venitul. Împachetează serviciile recurente în pachete cu preț fix (de ex. „Mentenanță lunară”) și vinde rezultatul, nu timpul.',
            href:href('products','new'), cta:'Creează un pachet'});
    }
    if (g.revenue12 && g.foreign.length / Math.max(1,g.invoices12) >= .5) insights.push({tone:'good', title:'Lucrezi deja cu clienți internaționali',
        text:'Ai un avantaj de cost și fus orar pentru clienții din UE. Fă-ți vizibil profilul pe platforme precum Malt, Toptal, Contra sau LinkedIn, cu studii de caz în engleză.',
        href:href('growth'), cta:'Vezi tacticile'});
    return insights;
}

const playbook = [
    ['Cere recomandări la momentul potrivit','După ce un client plătește și e mulțumit, trimite: „Cunoști pe cineva care are nevoie de ceva similar?” Recomandările se închid cel mai ușor.'],
    ['Transformă proiectele în studii de caz','Pentru fiecare proiect încheiat: problema, ce ai făcut, rezultatul în cifre. Publică pe site și LinkedIn și atașează la oferte.'],
    ['Cere un testimonial după fiecare factură încasată','Două fraze și permisiunea de a folosi logo-ul clientului cresc rata de conversie a ofertelor.'],
    ['Nișează-te','„Dezvoltator web” concurează cu toată lumea. „Magazine Shopify pentru producători locali” are mai puțină concurență și tarife mai mari.'],
    ['Creează o ofertă de intrare','Un serviciu mic, cu preț fix (audit, consultanță de 2 ore, prototip) reduce riscul pentru clienții noi și deschide proiecte mai mari.'],
    ['Parteneriate cu agenții','Agențiile au mai mult de lucru decât oameni. Oferă-te ca subcontractor cu disponibilitate clară și tarif de partener.'],
    ['Prospectare constantă, nu doar când e liniște','Blochează 2 ore pe săptămână: 5 mesaje personalizate către firme potrivite, 1 postare utilă, 1 follow-up la oferte vechi.'],
    ['Crește tarifele anual','În ianuarie anunță noile tarife pentru clienții existenți. Pentru clienții noi folosește direct tariful nou.'],
];

// ---------- Client analytics ----------
const chartPalette = ['#285138','#c6a779','#5f8fa3','#a4584a','#8aa37a','#7a6a9a'];
const chartOther = '#cfd6cc';
// An SVG, because the security policy blocks inline styles.
const swatch = color => '<svg class="swatch" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2.5" fill="' + color + '"/></svg>';
const regionName = code => { try { return new Intl.DisplayNames([uiLang],{type:'region'}).of(code === 'EL' ? 'GR' : code) || code; } catch { return code; } };
const pct = (part, whole) => whole ? part / whole * 100 : 0;
const shortMonth = month => new Intl.DateTimeFormat(uiLocale,{month:'short',timeZone:'UTC'}).format(new Date(month + '-01T00:00:00Z')).replace('.','');

function pricingModel(unit) {
    const value = String(unit || '').trim().toLowerCase();
    if (/^(h|ore|or[ăa]|hour|hours|hr)$/.test(value)) return 'La oră';
    if (/^(zi|zile|day|days)$/.test(value)) return 'La zi';
    if (/^(lun[ăa]|luni|lunar|month|months|abonament)$/.test(value)) return 'Abonament lunar';
    return 'Preț fix / bucată';
}

// Splits each invoice's RON value across its lines, so services and pricing models get their share.
function invoiceLineShares(row) {
    const lines = (row.lines || []).map(line => ({line, amount:Number(line.total) || Number(line.quantity || 1) * Number(line.price || 0)}));
    const sum = lines.reduce((total,item) => total + item.amount,0);
    return sum > 0 ? lines.filter(item => item.amount > 0).map(item => ({...item, ron:ronOf(row) * item.amount / sum}))
        : [{line:{title:row.title, unit:''}, amount:0, ron:ronOf(row)}];
}

function clientAnalytics(g) {
    const today = data.today;
    const year = today.slice(0,4);
    const minus = days => new Date(Date.parse(today + 'T00:00:00Z') - days * dayMs).toISOString().slice(0,10);
    const from12 = minus(365), from24 = minus(730);
    const last12 = g.issued.filter(row => row.date > from12 && row.date <= today);
    const prev12 = g.issued.filter(row => row.date > from24 && row.date <= from12);
    const clients = new Map();
    g.issued.forEach(row => {
        const entry = clients.get(row.client) || {id:row.client, name:clientName(row), country:(row.client_snapshot?.country || clientOf(row).country || 'RO').toUpperCase(),
            revenue12:0, revenueAll:0, invoices:0, invoices12:0, first:row.date, last:row.date, payDays:[], outstanding:0, overdue:0, services:new Set(), months:new Set()};
        const ron = ronOf(row);
        entry.revenueAll += ron; entry.invoices++;
        if (row.date < entry.first) entry.first = row.date;
        if (row.date > entry.last) { entry.last = row.date; entry.name = clientName(row); }
        if (row.date > from12) { entry.revenue12 += ron; entry.invoices12++; entry.months.add(monthOf(row.date)); }
        const paid = data.rows.filter(item => item.kind === 'transactions' && item.invoice === row.id && item.type === 'Încasare').map(item => item.date).sort()[0];
        if (paid) entry.payDays.push(daysBetween(row.date,paid));
        const open = outstandingOf(row) * Number(row.rate || 1);
        entry.outstanding += open;
        if (row.due && row.due < today) entry.overdue += open;
        (row.lines || []).forEach(line => { const title = String(line.title || '').trim().toLowerCase(); if (title) entry.services.add(title); });
        clients.set(row.client,entry);
    });
    const list = [...clients.values()].map(entry => {
        const silent = daysBetween(entry.last,today);
        const status = daysBetween(entry.first,today) <= 90 ? 'Nou' : silent > 180 ? 'Pierdut' : silent > 75 ? 'Adormit' : 'Activ';
        // What the client brought in the 12 months before their last invoice: the value at stake if they come back.
        const before = g.issued.filter(row => row.client === entry.id && row.date > new Date(Date.parse(entry.last + 'T00:00:00Z') - 365 * dayMs).toISOString().slice(0,10))
            .reduce((total,row) => total + ronOf(row),0);
        return {...entry, status, silent, yearBefore:before,
            payAverage:entry.payDays.length ? entry.payDays.reduce((a,b) => a + b,0) / entry.payDays.length : null};
    }).sort((a,b) => b.revenue12 - a.revenue12 || b.revenueAll - a.revenueAll);

    const revenue12 = last12.reduce((total,row) => total + ronOf(row),0);
    const active = list.filter(entry => entry.revenue12 > 0);
    const hhi = revenue12 ? active.reduce((total,entry) => total + (entry.revenue12 / revenue12) ** 2,0) : 0;
    const prevClients = new Set(prev12.map(row => row.client));
    const kept = [...prevClients].filter(id => last12.some(row => row.client === id)).length;

    const services = new Map(), models = new Map(), countries = new Map();
    last12.forEach(row => {
        const country = (row.client_snapshot?.country || clientOf(row).country || 'RO').toUpperCase();
        countries.set(country,(countries.get(country) || 0) + ronOf(row));
        invoiceLineShares(row).forEach(({line,ron}) => {
            const key = String(line.title || 'Fără denumire').trim().toLowerCase();
            const service = services.get(key) || {label:String(line.title || 'Fără denumire').trim(), value:0, clients:new Set(), units:new Map(), quantity:0};
            service.value += ron; service.clients.add(row.client);
            service.units.set(String(line.unit || '').trim(),(service.units.get(String(line.unit || '').trim()) || 0) + Number(line.quantity || 0));
            services.set(key,service);
            const model = pricingModel(line.unit);
            models.set(model,(models.get(model) || 0) + ron);
        });
    });
    const months = Array.from({length:12},(_,index) => shiftMonth(monthOf(today),index - 11));
    return {list, active, revenue12, months, last12,
        effective:hhi ? 1 / hhi : 0,
        top3:pct(active.slice(0,3).reduce((total,entry) => total + entry.revenue12,0),revenue12),
        newThisYear:list.filter(entry => entry.first.startsWith(year)).length,
        retention:prevClients.size ? pct(kept,prevClients.size) : null, previousClients:prevClients.size,
        services:[...services.values()].sort((a,b) => b.value - a.value),
        models:[...models.entries()].map(([label,value]) => ({label,value})).sort((a,b) => b.value - a.value),
        countries:[...countries.entries()].map(([code,value]) => ({label:regionName(code), code, value})).sort((a,b) => b.value - a.value)};
}

function groupTop(entries, limit = 5) {
    const sorted = entries.filter(entry => entry.value > 0).sort((a,b) => b.value - a.value);
    if (sorted.length <= limit + 1) return sorted;
    return [...sorted.slice(0,limit), {label:'Alții (' + (sorted.length - limit) + ')', value:sorted.slice(limit).reduce((total,entry) => total + entry.value,0), other:true}];
}

function donutChart(title, subtitle, entries, center) {
    const total = entries.reduce((sum,entry) => sum + entry.value,0);
    if (!total) return '<section class="card donut-card"><h3>' + esc(title) + '</h3><p class="muted">Apare după primele facturi emise.</p></section>';
    let offset = 0;
    const parts = entries.map((entry,index) => {
        const share = entry.value / total * 100;
        const color = entry.other ? chartOther : chartPalette[index % chartPalette.length];
        const arc = '<circle r="15.9155" cx="21" cy="21" fill="none" stroke="' + color + '" stroke-width="5.5" stroke-dasharray="' + share.toFixed(3) + ' ' + (100 - share).toFixed(3)
            + '" stroke-dashoffset="' + (25 - offset).toFixed(3) + '"><title>' + esc(entry.label) + ' · ' + format(entry.value) + ' lei · ' + share.toFixed(0) + '%</title></circle>';
        offset += share;
        return {arc, color, share, entry};
    });
    return '<section class="card donut-card"><h3>' + esc(title) + '</h3><p class="muted small">' + esc(subtitle) + '</p><div class="donut">'
        + '<svg viewBox="0 0 42 42" role="img" aria-label="' + esc(title + ': ' + parts.map(part => part.entry.label + ' ' + part.share.toFixed(0) + '%').join(', ')) + '">'
        + '<circle r="15.9155" cx="21" cy="21" fill="none" stroke="#edf1ea" stroke-width="5.5"/>' + parts.map(part => part.arc).join('')
        + '<text x="21" y="20.5" text-anchor="middle" class="donut-value">' + esc(center[0]) + '</text><text x="21" y="25.5" text-anchor="middle" class="donut-label">' + esc(center[1]) + '</text></svg>'
        + '<ul class="donut-legend">' + parts.map(part => '<li>' + swatch(part.color) + '<span>' + esc(part.entry.label) + '</span><strong>' + part.share.toFixed(0) + '%</strong></li>').join('') + '</ul>'
        + '</div></section>';
}

function clientMonthsChart(a) {
    const top = a.active.slice(0,4);
    const keys = [...top.map(entry => entry.id),'other'];
    const values = a.months.map(month => {
        const totals = {};
        a.last12.filter(row => monthOf(row.date) === month).forEach(row => {
            const key = top.some(entry => entry.id === row.client) ? row.client : 'other';
            totals[key] = (totals[key] || 0) + ronOf(row);
        });
        return totals;
    });
    const peak = Math.max(1,...values.map(totals => Object.values(totals).reduce((sum,value) => sum + value,0)));
    const color = key => key === 'other' ? chartOther : chartPalette[top.findIndex(entry => entry.id === key)];
    const name = key => key === 'other' ? 'Alți clienți' : top.find(entry => entry.id === key).name;
    const bars = a.months.map((month,index) => {
        let y = 165;
        const stack = keys.filter(key => values[index][key]).map(key => {
            const height = 150 * values[index][key] / peak;
            y -= height;
            return '<rect x="' + (index * 52 + 11) + '" y="' + y.toFixed(1) + '" width="30" height="' + Math.max(.5,height).toFixed(1) + '" fill="' + color(key) + '"><title>'
                + esc(shortMonth(month) + ' · ' + name(key) + ' · ' + format(values[index][key]) + ' lei') + '</title></rect>';
        }).join('');
        return '<g' + (index === 11 ? ' class="current"' : '') + '>' + stack + '<text x="' + (index * 52 + 26) + '" y="191" text-anchor="middle">' + esc(shortMonth(month)) + '</text></g>';
    }).join('');
    const legend = keys.filter(key => key !== 'other' || values.some(totals => totals.other))
        .map(key => '<span>' + swatch(color(key)) + esc(name(key)) + '</span>').join('');
    return '<section class="card chart"><header><div><h2>Facturat pe lună, pe clienți</h2><p class="muted">Ultimele 12 luni, în lei · vezi cine aduce venitul în fiecare lună</p></div></header>'
        + '<svg viewBox="0 0 624 203" role="img" aria-label="Venit lunar pe clienți"><path d="M0 165H624 M0 115H624 M0 65H624 M0 15H624" class="grid-line"/>' + bars + '</svg>'
        + '<div class="chart-legend">' + legend + '</div></section>';
}

function clientTable(a) {
    if (!a.list.length) return '';
    const tone = {Activ:'success', Nou:'optional', Adormit:'', Pierdut:'required'};
    const rows = a.list.slice(0,15).map(entry => '<tr><td data-label="Client"><a data-nav href="' + href('clients',entry.id) + '">' + esc(entry.name) + '</a><span class="muted small">' + esc(regionName(entry.country)) + ' · din ' + esc(shortDate(entry.first)) + ' ' + entry.first.slice(0,4) + '</span></td>'
        + '<td data-label="Venit 12 luni" class="num">' + format(entry.revenue12) + '<span class="muted small">' + pct(entry.revenue12,a.revenue12).toFixed(0) + '% din total</span></td>'
        + '<td data-label="Facturi" class="num">' + entry.invoices12 + ' <span class="muted">/ ' + entry.invoices + '</span></td>'
        + '<td data-label="Factură medie" class="num">' + format(entry.revenueAll / entry.invoices) + '</td>'
        + '<td data-label="Plătește în" class="num">' + (entry.payAverage === null ? '—' : Math.round(entry.payAverage) + ' zile') + '</td>'
        + '<td data-label="De încasat" class="num">' + (entry.outstanding > .005 ? format(entry.outstanding) + (entry.overdue > .005 ? '<span class="small overdue-text">' + format(entry.overdue) + ' restant</span>' : '') : '—') + '</td>'
        + '<td data-label="Ultima factură">' + esc(relativePast(entry.silent)) + '</td>'
        + '<td data-label="Stare"><span class="badge ' + tone[entry.status] + '">' + entry.status + '</span></td></tr>').join('');
    return '<section class="card"><header class="card-head"><h2>Fișa clienților</h2><span class="muted small">Facturi: ultimele 12 luni / total · sume în lei</span></header>'
        + '<div class="table-wrap"><table class="records-table client-stats"><thead><tr><th>Client</th><th class="num">Venit 12 luni</th><th class="num">Facturi</th><th class="num">Factură medie</th><th class="num">Plătește în</th><th class="num">De încasat</th><th>Ultima factură</th><th>Stare</th></tr></thead><tbody>'
        + rows + '</tbody></table></div>' + (a.list.length > 15 ? '<p class="muted small">Primii 15 din ' + a.list.length + ' clienți.</p>' : '') + '</section>';
}

const relativePast = days => days <= 0 ? 'azi' : days === 1 ? 'ieri' : days < 60 ? 'acum ' + days + ' zile' : 'acum ' + Math.round(days / 30) + ' luni';

// ---------- Step-by-step plan: understand the business, then pick new income ----------
function moneyIdeas(g, a) {
    const ideas = [];
    const topService = a.services[0];
    const sellers = a.services.filter(service => service.value > 0);
    const steady = a.list.filter(entry => g.steadyPrice.some(item => item.id === entry.id));
    const raiseBase = (steady.length ? steady : a.active.slice(0,3)).reduce((total,entry) => total + entry.revenue12,0);
    if (raiseBase > 0) ideas.push({impact:raiseBase * .1, title:'Crește tariful cu 10% la ' + (steady.length ? 'clienții cu același preț de peste 10 luni' : 'primii 3 clienți'),
        text:'Cel mai rapid bani noi: nu cer muncă în plus. Anunță cu 30 de zile înainte, legat de inflație și de rezultatele livrate.',
        first:'Scrie azi un e-mail de 5 rânduri cu noul tarif, aplicabil de luna viitoare.', href:href('clients',(steady[0] || a.active[0]).id), cta:'Deschide clientul'});
    const dormant = a.list.filter(entry => ['Adormit','Pierdut'].includes(entry.status) && entry.yearBefore > 0).slice(0,5);
    const dormantValue = dormant.reduce((total,entry) => total + entry.yearBefore,0);
    if (dormant.length) ideas.push({impact:dormantValue * .3, title:'Reactivează ' + dormant.length + (dormant.length === 1 ? ' client vechi' : ' clienți vechi'),
        text:dormant.map(entry => entry.name).join(', ') + ' au adus împreună ' + format(dormantValue) + ' lei în anul dinaintea pauzei. Estimarea presupune că revine cam o treime din acest venit.',
        first:'Trimite fiecăruia un mesaj personal: „Cum merge proiectul? Am o idee pentru…”', href:href('clients',dormant[0].id), cta:'Deschide primul client'});
    const loyal = a.active.filter(entry => entry.months.size >= 3);
    if (loyal.length) ideas.push({impact:loyal.reduce((total,entry) => total + entry.revenue12,0) * .1, title:'Transformă ' + loyal.length + (loyal.length === 1 ? ' client constant' : ' clienți constanți') + ' în abonamente lunare',
        text:'Un retainer (ore sau livrabile fixe pe lună) îți stabilizează venitul și justifică un preț cu ~10% mai mare pentru disponibilitate garantată.',
        first:'Propune un pachet lunar egal cu media lor lunară, plus o oră de prioritate.', href:href('documents','new') + '?type=' + encodeURIComponent('Ofertă') + '&client=' + loyal[0].id, cta:'Scrie oferta'});
    const oneOff = a.list.filter(entry => entry.invoices === 1 && entry.status !== 'Nou');
    if (oneOff.length) ideas.push({impact:oneOff.reduce((total,entry) => total + entry.revenueAll,0) * .15, title:oneOff.length + (oneOff.length === 1 ? ' client a cumpărat' : ' clienți au cumpărat') + ' o singură dată',
        text:'După un proiect încheiat, oferă mentenanță, suport sau o a doua etapă. Estimarea: 15% din valoarea primului proiect, recurent.',
        first:'Creează în catalog un serviciu „Mentenanță lunară” cu preț fix și trimite-l acestor clienți.', href:href('products','new'), cta:'Adaugă serviciul'});
    if (sellers.length >= 2) {
        const single = a.active.filter(entry => entry.services.size === 1);
        if (single.length) ideas.push({impact:single.reduce((total,entry) => total + entry.revenue12,0) * .1, title:single.length + (single.length === 1 ? ' client folosește' : ' clienți folosesc') + ' un singur serviciu de-al tău',
            text:'Vinzi ' + sellers.length + ' servicii diferite, dar unii clienți cunosc doar unul. Vânzarea încrucișată către clienți existenți e mult mai ușoară decât un client nou.',
            first:'Trimite-le lista serviciilor tale, cu un exemplu concret pentru fiecare.', href:href('clients',single[0].id), cta:'Deschide clientul'});
    }
    const overdue = a.list.reduce((total,entry) => total + entry.overdue,0);
    if (overdue > .005) ideas.push({impact:overdue, once:true, title:'Încasează ' + format(overdue) + ' lei restanți',
        text:'Bani deja câștigați, dar neîncasați. Cere avans de 30–50% la proiectele noi și scurtează termenul de plată.',
        first:'Trimite reminder pentru fiecare factură restantă, azi.', href:href('invoices'), cta:'Vezi facturile'});
    ideas.sort((x,y) => y.impact - x.impact);
    const skill = topService ? '„' + topService.label + '”' : 'serviciul tău principal';
    const foreignShare = pct(a.countries.filter(entry => entry.code !== 'RO').reduce((total,entry) => total + entry.value,0),a.revenue12);
    const extra = [
        {title:'Împachetează ' + skill + ' într-un produs cu preț fix', text:'Un pachet cu nume, livrabile și preț clar („Audit în 5 zile”, „Mentenanță lunară”) se vinde mai ușor și te scoate din plafonul orelor facturate.',
            first:'Scrie pe o pagină: pentru cine e, ce primește, în cât timp și cât costă.', href:href('products','new'), cta:'Creează pachetul'},
        foreignShare < 25
            ? {title:'Vinde și în afara României', text:'Doar ' + foreignShare.toFixed(0) + '% din venit vine din alte țări. Clienții din UE plătesc frecvent tarife mai mari, iar facturarea cu taxare inversă e deja pregătită în aplicație.',
                first:'Creează un profil pe Malt sau Contra și traduce 2 studii de caz în engleză.', href:href('vat'), cta:'Vezi TVA UE'}
            : {title:'Extinde-te pe o piață nouă', text:foreignShare.toFixed(0) + '% din venit vine deja din străinătate. Țintește o țară nouă sau o nișă în care ai deja un client mulțumit ca referință.',
                first:'Alege o țară și o industrie, apoi contactează 10 firme similare cu cel mai bun client al tău.', href:href('clients','new'), cta:'Adaugă un prospect'},
        {title:'Predă ce știi', text:'Workshopuri, mentorat sau un curs scurt despre ' + skill + '. Același know-how, vândut de mai multe ori, fără să depinzi de un singur client.',
            first:'Anunță un workshop online de 2 ore pentru 5–10 persoane și vezi câți se înscriu.', href:href('documents','new') + '?type=' + encodeURIComponent('Ofertă'), cta:'Schițează oferta'},
        {title:'Creează un produs digital', text:'Șabloane, checklist-uri, pluginuri sau ghiduri din munca pe care o repeți. Se vând fără timpul tău și aduc și clienți noi.',
            first:'Notează ce ai făcut de cel puțin 3 ori anul acesta: acela e primul produs.', href:href('products','new'), cta:'Adaugă în catalog'},
        {title:'Parteneriate și comisioane de recomandare', text:'Freelancerii și agențiile complementare (design, marketing, contabilitate) au clienți care au nevoie de tine. Oferă 10% comision pentru recomandări.',
            first:'Fă o listă cu 5 oameni cu servicii complementare și propune-le un schimb de recomandări.', href:href('clients','new'), cta:'Adaugă un partener'},
    ];
    return [...ideas, ...extra];
}

function planSteps(g, a) {
    const top = a.active[0];
    const service = a.services[0];
    const services3 = pct(a.services.slice(0,3).reduce((total,entry) => total + entry.value,0),a.revenue12);
    const model = a.models[0];
    const recurring = a.active.filter(entry => entry.months.size >= 3).length;
    const payDays = g.payDays.length ? Math.round(g.payDays.reduce((x,y) => x + y,0) / g.payDays.length) : null;
    const foreign = pct(a.countries.filter(entry => entry.code !== 'RO').reduce((total,entry) => total + entry.value,0),a.revenue12);
    const overdue = a.list.reduce((total,entry) => total + entry.overdue,0);
    const dormant = a.list.filter(entry => ['Adormit','Pierdut'].includes(entry.status));
    const verdict = a.effective >= 4 ? ['success','Diversificat'] : a.effective >= 2.5 ? ['','Moderat'] : ['required','Concentrat'];
    const ideas = moneyIdeas(g,a);
    const steps = [
        ['Înțelege ce vinzi', 'Primul pas e să știi din ce faci bani, nu din ce crezi că faci bani.',
            service ? '<p><strong>' + pct(service.value,a.revenue12).toFixed(0) + '%</strong> din venitul ultimelor 12 luni vine din „' + esc(service.label) + '”'
                + (a.services.length > 1 ? '; primele ' + Math.min(3,a.services.length) + ' servicii aduc <strong>' + services3.toFixed(0) + '%</strong>.' : '.') + '</p>'
                + '<ol class="plan-facts">' + a.services.slice(0,3).map(entry => '<li>' + esc(entry.label) + ' · <strong>' + format(entry.value) + ' lei</strong> · ' + entry.clients.size + (entry.clients.size === 1 ? ' client' : ' clienți') + '</li>').join('') + '</ol>'
            : '<p class="muted">Emite facturi cu denumiri clare pe rânduri (din catalog) ca să vezi ce servicii aduc banii.</p>',
            'Întreabă-te: serviciul care aduce cei mai mulți bani e și cel pe care vrei să-l faci? Dacă nu, acolo începe schimbarea.', href('products'), 'Vezi catalogul'],
        ['Vezi cui vinzi', 'Clienții și piețele tale arată cât de stabil e venitul.',
            top ? '<p>Ai <strong>' + a.active.length + (a.active.length === 1 ? ' client activ' : ' clienți activi') + '</strong> în ultimele 12 luni. Cel mai mare, ' + esc(top.name) + ', aduce <strong>' + pct(top.revenue12,a.revenue12).toFixed(0)
                + '%</strong>. Diversificare: <span class="badge ' + verdict[0] + '">' + verdict[1] + '</span> (echivalentul a ' + a.effective.toFixed(1) + ' clienți egali; țintă: 4+).</p>'
                + '<p>' + foreign.toFixed(0) + '% din venit vine din afara României' + (a.retention === null ? '.' : '; ai păstrat <strong>' + a.retention.toFixed(0) + '%</strong> din clienții de anul trecut.') + '</p>'
            : '<p class="muted">Nicio factură în ultimele 12 luni.</p>',
            'Regulă simplă: niciun client peste 40% din venit. Dacă îl pierzi mâine, cât timp rezisti?', href('clients'), 'Vezi clienții'],
        ['Verifică cum ești plătit', 'Modul de facturare decide cât de mult poți crește.',
            model ? '<p>' + a.models.map(entry => esc(entry.label) + ': <strong>' + pct(entry.value,a.revenue12).toFixed(0) + '%</strong>').join(' · ') + '</p>'
                + '<p>' + recurring + (recurring === 1 ? ' client te plătește' : ' clienți te plătesc') + ' în cel puțin 3 luni diferite' + (payDays === null ? '.' : '; încasezi în medie în <strong>' + payDays + ' zile</strong>.') + '</p>'
            : '<p class="muted">Apare după primele facturi.</p>',
            'Venitul la oră e plafonat de ore. Pachetele cu preț fix și abonamentele lunare cresc fără să muncești mai mult.', href('settings'), 'Termen de plată implicit'],
        ['Găsește banii lăsați pe masă', 'Înainte de clienți noi, recuperează ce e deja aproape.',
            '<ul class="plan-facts">'
                + '<li>' + (overdue > .005 ? '<strong>' + format(overdue) + ' lei</strong> restanți de încasat' : 'Nicio factură restantă') + '</li>'
                + '<li>' + (dormant.length ? '<strong>' + dormant.length + '</strong> ' + (dormant.length === 1 ? 'client inactiv' : 'clienți inactivi') + ' de peste 75 de zile: ' + esc(dormant.slice(0,3).map(entry => entry.name).join(', ')) : 'Toți clienții sunt activi') + '</li>'
                + '<li>' + (g.steadyPrice.length ? '<strong>' + g.steadyPrice.length + '</strong> ' + (g.steadyPrice.length === 1 ? 'client cu același preț' : 'clienți cu același preț') + ' de peste 10 luni' : 'Prețurile au fost actualizate în ultimul an') + '</li>'
                + '<li>' + (g.offers.length ? '<strong>' + g.offers.length + '</strong> ' + (g.offers.length === 1 ? 'ofertă fără răspuns' : 'oferte fără răspuns') : 'Nicio ofertă în așteptare') + '</li></ul>',
            'Fiecare rând de mai sus se rezolvă cu un singur e-mail. Fă-le pe toate săptămâna aceasta.', href('invoices'), 'Vezi facturile'],
        ['Alege 1–2 surse noi de venit', 'Ordonate după impactul estimat din datele tale. Începe cu prima, nu cu toate.',
            '<ol class="money-ideas">' + ideas.map(idea => '<li><div class="idea-head"><strong>' + esc(idea.title) + '</strong>' + (idea.impact ? '<span class="delta up">≈ +' + format(Math.round(idea.impact)) + (idea.once ? ' lei, o dată' : ' lei/an') + '</span>' : '') + '</div>'
                + '<p>' + esc(idea.text) + '</p><p class="idea-first"><span>Primul pas:</span> ' + esc(idea.first) + '</p>'
                + '<a data-nav href="' + idea.href + '">' + esc(idea.cta) + ' →</a></li>').join('') + '</ol>',
            'Pune prima idee în calendar ca sarcină săptămânală și revino aici peste o lună să vezi ce s-a schimbat în cifre.', href('calendar','new'), 'Programează în calendar'],
    ];
    return '<section class="card plan" id="plan"><header class="card-head"><div><p class="eyebrow">Plan în 5 pași</p><h2>Ce faci acum și cum poți câștiga mai mult</h2></div></header>'
        + steps.map(([title,lead,body,tip,link,cta],index) => '<article class="step"><span class="step-number">' + (index + 1) + '</span><div><div class="step-title"><h3>' + esc(title) + '</h3></div>'
            + '<p class="muted">' + esc(lead) + '</p>' + body + '<p class="plan-tip">' + esc(tip) + '</p><a data-nav href="' + link + '">' + esc(cta) + ' →</a></div></article>').join('') + '</section>';
}

function clientAnalyticsSection(g) {
    const a = clientAnalytics(g);
    if (!a.list.length) return '<section class="card"><h2>Analiza clienților</h2><p class="muted">Graficele și planul apar după ce emiți primele facturi.</p></section>';
    const top = a.active[0];
    return '<h2 class="section-title" id="analiza">Analiza clienților</h2>'
        + '<div class="metrics">'
        + '<article class="card metric"><p>Clienți activi</p><strong>' + a.active.length + '</strong><span class="muted small">' + a.newThisYear + ' noi în ' + data.today.slice(0,4) + '</span></article>'
        + '<article class="card metric"><p>Top 3 clienți</p><strong>' + a.top3.toFixed(0) + '%</strong><span class="muted small">din venitul pe 12 luni</span></article>'
        + '<article class="card metric"><p>Diversificare</p><strong>' + a.effective.toFixed(1) + '</strong><span class="muted small">clienți „egali” echivalenți · țintă 4+</span></article>'
        + '<article class="card metric"><p>Clienți păstrați</p><strong>' + (a.retention === null ? '—' : a.retention.toFixed(0) + '%') + '</strong><span class="muted small">' + (a.previousClients ? 'din ' + a.previousClients + ' clienți din anul anterior' : 'fără date pentru anul anterior') + '</span></article>'
        + '</div><div class="donut-grid">'
        + donutChart('Venit pe clienți','Ultimele 12 luni',groupTop(a.active.map(entry => ({label:entry.name, value:entry.revenue12}))),[top ? pct(top.revenue12,a.revenue12).toFixed(0) + '%' : '—','cel mai mare'])
        + donutChart('Venit pe servicii','Rândurile facturilor, ultimele 12 luni',groupTop(a.services.map(entry => ({label:entry.label, value:entry.value}))),[String(a.services.length),a.services.length === 1 ? 'serviciu' : 'servicii'])
        + donutChart('Venit pe țări','După țara clientului',groupTop(a.countries.map(entry => ({label:entry.label, value:entry.value})),4),[String(a.countries.length),a.countries.length === 1 ? 'țară' : 'țări'])
        + donutChart('Mod de facturare','Oră, zi, abonament sau preț fix',a.models,[a.models[0] ? pct(a.models[0].value,a.revenue12).toFixed(0) + '%' : '—','cel mai folosit'])
        + '</div>' + worldSection(a) + clientMonthsChart(a) + clientTable(a) + planSteps(g,a);
}

function growthPage() {
    const g = growthData();
    const newOpportunities = (data.scout?.opportunities || []).filter(item => item.status === 'Nou').length;
    const insights = growthInsights(g);
    const concentration = g.ranking.slice(0,5).map(entry => {
        const pct = g.revenue12 ? entry.total / g.revenue12 * 100 : 0;
        return '<li><div class="bar-label"><span>' + esc(entry.name) + '</span><strong>' + format(entry.total) + ' lei · ' + pct.toFixed(0) + '%</strong></div>'
            + '<progress class="bar" max="100" value="' + Math.max(2,pct).toFixed(1) + '" aria-label="' + esc(entry.name) + ' ' + pct.toFixed(0) + '%"></progress></li>';
    }).join('');
    const average = g.payDays.length ? Math.round(g.payDays.reduce((a,b) => a + b,0) / g.payDays.length) + ' zile' : '—';
    return '<header class="page-head"><div><p class="eyebrow">Creștere</p><h1>Proiecte noi și clienți</h1><p class="muted">Recomandări calculate din facturile și clienții tăi, plus tactici dovedite pentru freelanceri.</p></div>'
        + '<div class="actions"><a class="secondary" data-nav href="' + href('scout') + '">✧ Asistent AI' + (newOpportunities ? ' · ' + newOpportunities + (newOpportunities === 1 ? ' nouă' : ' noi') : '') + '</a>'
        + '<a class="primary" data-nav href="' + href('documents','new') + '?type=' + encodeURIComponent('Ofertă') + '">＋ Ofertă nouă</a></div></header>'
        + '<div class="metrics">'
        + '<article class="card metric"><p>Facturat ultimele 12 luni</p><strong>' + format(g.revenue12) + ' <small>lei</small></strong>' + change(g.revenue12,g.prev12) + '</article>'
        + '<article class="card metric"><p>Ultimele 3 luni</p><strong>' + format(g.revenue3) + ' <small>lei</small></strong>' + change(g.revenue3,g.prev3) + '</article>'
        + '<article class="card metric"><p>Factură medie</p><strong>' + format(g.average) + ' <small>lei</small></strong><span class="muted small">' + g.invoices12 + ' facturi emise</span></article>'
        + '<article class="card metric"><p>Timp mediu de încasare</p><strong>' + average + '</strong><span class="muted small">de la emitere la prima plată</span></article>'
        + '</div><div class="split">'
        + '<section class="card"><h2>Ce poți face acum</h2>' + (insights.length ? '<ul class="insight-list">' + insights.map(item => '<li class="insight ' + item.tone + '"><strong>' + esc(item.title) + '</strong><p>' + esc(item.text) + '</p>'
            + (item.href ? '<a data-nav href="' + item.href + '">' + esc(item.cta) + ' →</a>' : '') + '</li>').join('') + '</ul>'
            : '<p class="muted">Emite câteva facturi și înregistrează încasările; recomandările personalizate apar automat.</p>') + '</section>'
        + '<section class="card"><h2>Venit pe clienți</h2><p class="muted">Ultimele 12 luni, în lei</p>' + (concentration ? '<ul class="bars">' + concentration + '</ul>' : '<p class="muted">Nicio factură emisă în ultimele 12 luni.</p>') + '</section>'
        + '</div>' + clientAnalyticsSection(g) + '<section class="card"><h2>Tactici pentru proiecte noi</h2><div class="playbook">' + playbook.map(([title,text],index) => '<article><span>' + (index + 1) + '</span><div><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p></div></article>').join('') + '</div></section>';
}

function growthPreview() {
    if (featureOff('growth')) return '';
    const g = growthData();
    const insights = growthInsights(g).slice(0,3);
    return '<section class="card"><header class="card-head"><h2>Creștere</h2><a data-nav href="' + href('growth') + '">Toate recomandările →</a></header>'
        + '<p class="metric-inline"><span>Ultimele 12 luni</span><strong>' + format(g.revenue12) + ' lei</strong>' + change(g.revenue12,g.prev12) + '</p>'
        + (insights.length ? '<ul class="insight-list compact">' + insights.map(item => '<li class="insight ' + item.tone + '"><strong>' + esc(item.title) + '</strong>'
            + (item.href ? ' <a data-nav href="' + item.href + '">' + esc(item.cta) + ' →</a>' : '') + '</li>').join('') + '</ul>'
            : '<p class="muted">' + esc(playbook[new Date(data.today).getUTCDate() % playbook.length][1]) + '</p>') + '</section>';
}

// ---------- AI assistant: opportunities found online, settings, outreach ----------
function scoutSuggestion() {
    const a = clientAnalytics(growthData());
    const services = a.services.slice(0,5).map(service => service.label).join(', ');
    const countries = a.countries.slice(0,3).map(entry => entry.label).join(', ');
    return services ? 'Servicii: ' + services + '.' + (countries ? ' Clienți din: ' + countries + '.' : '') : '';
}

function scoutOpportunity(item) {
    const tone = item.score >= 8 ? 'success' : item.score >= 6 ? 'pending' : '';
    return '<article class="opportunity' + (item.status === 'Nou' ? ' is-new' : '') + '" id="' + esc(item.id) + '" data-status="' + esc(item.status) + '">'
        + '<header><span class="badge ' + tone + '" title="Potrivire">' + item.score + '/10</span><span class="muted small">' + esc(item.type) + ' · găsit ' + esc(item.found) + '</span></header>'
        + '<h3><a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(item.title) + ' ↗</a></h3>'
        + '<p class="muted small">' + esc([item.organization, item.location, item.source, item.value, item.deadline ? 'termen ' + item.deadline : ''].filter(Boolean).join(' · ')) + '</p>'
        + (item.why ? '<p>' + esc(item.why) + '</p>' : '') + (item.next_step ? '<p class="idea-first"><span>Pasul următor:</span> ' + esc(item.next_step) + '</p>' : '')
        + (item.contacted ? '<p class="muted small">Contactat: ' + esc(item.contacted) + '</p>' : '')
        + '<div class="opportunity-actions"><label class="field compact"><span class="visually-hidden">Stare</span><select data-scout-status="' + esc(item.id) + '">'
        + data.scout.statuses.map(status => '<option' + (status === item.status ? ' selected' : '') + '>' + esc(status) + '</option>').join('') + '</select></label>'
        + (item.contact_email ? '<button type="button" data-scout="write" data-id="' + esc(item.id) + '">✉ Scrie lui ' + esc(item.contact_name || item.contact_email) + '</button>'
            : '<span class="muted small">Fără e-mail public: aplică direct din anunț.</span>') + chatAsk('opportunity',item.id) + '</div></article>';
}

const scoutFresh = list => (list || []).filter(item => item.status === 'Nou');

function adviceCard(item) {
    return '<li class="insight' + (item.status === 'Nou' ? ' idea' : '') + '" id="' + esc(item.id) + '"><span class="badge">' + esc(item.area) + '</span> <strong>' + esc(item.title) + '</strong><p>' + esc(item.text) + '</p>'
        + (item.basis ? '<p class="muted small">Pe baza: ' + esc(item.basis) + '</p>' : '')
        + (item.step ? '<p><strong>Primul pas:</strong> ' + esc(item.step) + '</p>' : '') + (item.effort ? '<p class="muted small">Efort: ' + esc(item.effort) + '</p>' : '')
        + '<div class="advice-actions">' + (item.page ? '<a data-nav href="' + href(item.page) + '">Deschide ' + esc(pageTitle(item.page)) + ' →</a>' : '') + chatAsk('advice',item.id)
        + (item.status === 'Nou' ? '<button type="button" data-scout="advice" data-id="' + esc(item.id) + '" data-status="Făcut">✓ Am făcut</button><button type="button" data-scout="advice" data-id="' + esc(item.id) + '" data-status="Nu mi se potrivește">Nu mi se potrivește</button>'
            : '<span class="muted small">' + esc(item.status) + '</span><button type="button" class="text-button" data-scout="advice" data-id="' + esc(item.id) + '" data-status="Nou">Adu înapoi</button>') + '</div></li>';
}

const pageTitle = key => Object.values(groups).flat().find(([page]) => page === key)?.[1] || key;

function adviceSection(s, kind = 'advice') {
    const growth = kind === 'growth', list = s.advice.filter(item => (item.kind || 'advice') === kind);
    if (s.settings[growth ? 'do_growth' : 'do_advice'] === '0' && !list.length) return '';
    const active = scoutFresh(list), handled = list.filter(item => item.status !== 'Nou');
    return '<section class="card" id="' + kind + '"><header class="card-head"><h2>' + (growth ? 'Creșterea afacerii' : 'Sugestii pentru tine') + '</h2><span class="muted small">'
        + (growth ? 'Idei pentru următoarele luni, alese după activitatea ta.' : 'Din facturile, orele și cheltuielile tale. Răspunsurile tale le fac mai potrivite data viitoare.') + '</span></header>'
        + (s.adviceSummary && !growth ? '<p>' + esc(s.adviceSummary) + '</p>' : '')
        + (active.length ? '<ul class="insight-list">' + active.map(adviceCard).join('') + '</ul>' : '<p class="muted">' + (list.length ? 'Le-ai parcurs pe toate. Altele apar la următoarea rulare.' : 'Apar aici după prima rulare.') + '</p>')
        + (handled.length ? '<details class="todo-more"><summary>Parcurse (' + handled.length + ')</summary><ul class="insight-list">' + handled.map(adviceCard).join('') + '</ul></details>' : '') + '</section>';
}

const newsInline = text => esc(text).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');

function newsCard(item) {
    const tone = {mare:'required', medie:'pending'}[item.importance] || '';
    return '<article class="opportunity' + (item.status === 'Nou' ? ' is-new' : '') + '" id="' + esc(item.id) + '"><header><span class="badge ' + tone + '">Importanță ' + esc(item.importance) + '</span><span class="muted small">'
        + esc([item.source, shortDate(item.date), item.deadline ? 'termen ' + shortDate(item.deadline) : ''].filter(Boolean).join(' · ')) + '</span></header>'
        + '<h3>' + (item.update ? 'Update: ' : '') + '<a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(item.title) + ' ↗</a> ' + esc(item.emoji || '') + '</h3>'
        + (item.rule ? '<p><span class="badge rule-' + esc(item.rule.split(',')[0].replace(/\s+/g,'-')) + '">' + esc(item.rule) + '</span></p>' : '')
        + (item.update ? '<p class="muted small">Continuă „' + esc(item.update.title) + '”, din ' + esc(shortDate(item.update.date)) + '.</p>' : '')
        + (item.summary ? '<p>' + esc(item.summary) + '</p>' : '')
        + (item.context || item.facts?.length ? '<details class="news-more"><summary>Citește tot</summary>' + String(item.context || '').split(/\n{2,}/).filter(Boolean).map(text => '<p>' + newsInline(text) + '</p>').join('')
            + (item.facts?.length ? '<p><strong>Ce trebuie să știi:</strong></p><ul>' + item.facts.map(fact => '<li>' + newsInline(fact) + '</li>').join('') + '</ul>' : '') + '</details>' : '')
        + (item.impact ? '<p class="idea-first"><span>Pentru tine:</span> ' + esc(item.impact) + '</p>' : '')
        + (item.actions?.length ? '<p><strong>📌 Ce faci acum:</strong></p><ul class="news-actions">' + item.actions.map(action => '<li>' + newsInline(action) + '</li>').join('') + '</ul>' : '')
        + '<div class="opportunity-actions">' + (item.status === 'Nou' ? '<button type="button" data-scout="advice" data-id="' + esc(item.id) + '" data-status="Citit">✓ Am citit</button>' : '') + chatAsk('news',item.id) + '</div></article>';
}

function newsSection(s) {
    if (s.settings.do_news === '0' && !s.news.length) return '';
    const fresh = scoutFresh(s.news), read = s.news.filter(item => item.status !== 'Nou');
    return '<section class="card" id="news"><header class="card-head"><h2>Noutăți pentru PFA' + (fresh.length ? ' · ' + fresh.length + (fresh.length === 1 ? ' nouă' : ' noi') : '') + '</h2><span class="muted small">Rezumat făcut de AI: citește sursa și confirmă cu contabilul înainte să acționezi.</span></header>'
        + (fresh.length ? '<div class="opportunity-list">' + fresh.map(newsCard).join('') + '</div>' : '<p class="muted">' + (s.news.length ? 'Nimic necitit.' : 'Apar aici după prima rulare.') + '</p>')
        + (read.length ? '<details class="todo-more"><summary>Citite (' + read.length + ')</summary><div class="opportunity-list">' + read.map(newsCard).join('') + '</div></details>' : '') + '</section>';
}

// On the home page: the latest few, only when there is something unread.
function assistantPreview() {
    if (featureOff('scout')) return '';
    const s = data.scout || {};
    // A suggestion closed with ✕ leaves only the home page (the next one takes its place); on the assistant page it stays new.
    const advice = scoutFresh(s.advice).filter(item => !data.todoDone?.['home:' + item.id]);
    const items = [...scoutFresh(s.news).filter(item => item.importance !== 'mică').slice(0,2).map(item => [item,'Noutate']), ...[advice.find(item => item.kind !== 'growth'), advice.find(item => item.kind === 'growth')].filter(Boolean).map(item => [item,item.area])].slice(0,4);
    return items.length ? '<section class="card"><header class="card-head"><h2>De la asistentul tău</h2><a data-nav href="' + href('scout') + '">Toate →</a></header><ul class="insight-list">'
        + items.map(([item,label]) => '<li class="insight idea">' + (label === 'Noutate' ? '<button type="button" class="insight-close" data-news-read="' + esc(item.id) + '" title="Am citit" aria-label="Am citit: ' + esc(item.title) + '">✕</button>'
            : '<button type="button" class="insight-close" data-home-hide="' + esc(item.id) + '" title="Ascunde de aici" aria-label="Ascunde de aici: ' + esc(item.title) + '">✕</button>') + '<span class="badge">' + esc(label) + '</span> <a data-nav href="' + href('scout') + '#' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong></a><p>' + esc(item.impact || item.text || item.summary) + '</p>'
            + chatAsk(label === 'Noutate' ? 'news' : 'advice',item.id) + '</li>').join('') + '</ul></section>' : '';
}

// What the assistant cost this month (runs, conversations, receipts), estimated from the provider's prices.
function aiCostLine(costs) {
    const current = costs?.current;
    if (!current) return '';
    const usd = value => value < 0.01 ? 'sub 0,01 USD' : '~' + value.toLocaleString('ro-RO',{minimumFractionDigits:2, maximumFractionDigits:2}) + ' USD';
    const parts = Object.entries(current.by || {}).map(([label,item]) => label + ' ' + item.requests);
    const known = current.requests > current.unknown;
    return '<p class="ai-cost"><strong>Cost estimat în ' + esc(monthLabel(costs.month).split(' ')[0]) + ':</strong> ' + (known ? usd(current.cost) + (costs.projected > current.cost ? ', spre ' + usd(costs.projected) + ' până la final de lună' : '') : 'fără estimare pentru acest model')
        + ' · ' + current.requests + (current.requests === 1 ? ' cerere' : ' cereri') + ' (' + esc(parts.join(', ')) + ')'
        + (current.unknown && known ? ' · ' + current.unknown + ' fără preț cunoscut' : '')
        + (costs.previous ? ' · luna trecută ' + usd(costs.previous.cost) : '')
        + '<br><span class="muted small">Orientativ, după prețurile publice ale furnizorului; factura exactă o vezi în consola lui.</span></p>';
}

let scoutSettingsOpen = false;    // kept open across redraws while being edited; closed after saving

function scoutPage() {
    const s = data.scout || {settings:{}, providers:{}, opportunities:[], advice:[], news:[], types:[], statuses:[]};
    const o = s.settings;
    const active = s.opportunities.filter(item => item.status !== 'Ignorat');
    const ignored = s.opportunities.length - active.length;
    const fresh = active.filter(item => item.status === 'Nou').length;
    const provider = s.providers[o.provider] || {};
    const option = (value, label, current) => '<option value="' + esc(value) + '"' + (String(current) === String(value) ? ' selected' : '') + '>' + esc(label) + '</option>';
    const number = (key, label, min, max, help = '') => '<label class="field"><span>' + esc(label) + '</span><input name="' + key + '" type="number" min="' + min + '" max="' + max + '" step="1" required value="' + esc(o[key]) + '">'
        + (help ? '<small class="field-help">' + esc(help) + '</small>' : '') + '</label>';
    const check = (key, label) => '<input type="hidden" name="' + key + '" value="0"><label class="check"><input type="checkbox" name="' + key + '" value="1"' + (o[key] === '1' ? ' checked' : '') + '> ' + esc(label) + '</label>';
    const area = (key, label, rows, help = '', placeholder = '') => '<label class="field wide"><span>' + esc(label) + '</span><textarea name="' + key + '" rows="' + rows + '"' + (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') + '>' + esc(o[key]) + '</textarea>'
        + (help ? '<small class="field-help">' + esc(help) + '</small>' : '') + '</label>';
    const schedule = {off:'oprit', instant:'la fiecare ' + o.interval + ' ore, cu e-mail imediat', daily:'zilnic după ora ' + o.hour, weekly:'săptămânal'}[o.frequency] || 'oprit';
    const usage = s.usage && s.usage.at ? 'Ultima căutare: ' + (s.usage.searches || 0) + ' căutări web, ' + format((s.usage.input || 0) / 1000).replace(/,00$/,'') + 'k tokeni intrare, '
        + format((s.usage.output || 0) / 1000).replace(/,00$/,'') + 'k ieșire · ' + esc(s.usage.model || '') : '';

    return '<header class="page-head"><div><p class="eyebrow">Creștere · asistent AI</p><h1>Asistentul tău</h1><p class="muted">Se uită la felul în care lucrezi și îți sugerează ce merită schimbat, urmărește noutățile pentru PFA din România și caută pe internet proiecte '
        + 'și clienți potriviți. Tu decizi ce faci cu ele.</p></div><div class="actions">'
        + '<button type="button" class="primary" data-scout="run"' + (s.hasKey && !s.running ? '' : ' disabled') + '>⌕ Rulează acum</button>' + (s.hasKey ? '<button type="button" data-chat-panel>💬 Discută</button>' : '') + '<button type="button" data-scout="settings">⚙ Setări</button></div></header>'
        + '<p class="muted small" data-scout-status-line>' + (s.running ? scoutSearching : s.hasKey ? 'Conectat la ' + esc(provider.label || o.provider) + ' · rulează ' + esc(schedule) + (s.lastRun ? ' · ultima rulare ' + esc(s.lastRun.slice(0,16).replace('T',' ')) : ' · nu a rulat încă') : 'Adaugă o cheie API în setările de mai jos ca să pornești asistentul.')
        + (usage ? '<br>' + usage : '') + '</p>' + aiCostLine(s.costs) + '<p role="alert"></p>'
        + (s.error && !s.running ? '<p class="notice warn" data-scout-error>Ultima rulare a eșuat: ' + esc(s.error) + '</p>' : '')
        + (!s.hasKey ? '<section class="card"><h2>Cum îl pornești</h2><ol class="plan-facts">'
            + '<li>Creează o cheie API: <strong>Claude</strong> în <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a> sau <strong>OpenAI</strong> în <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com</a>. Plata se face direct la furnizor, după utilizare.</li>'
            + '<li>Descrie-ți activitatea, locația și sursele în setări. Din aplicație pleacă doar totaluri (facturat, ore, întârzieri la plată, cheltuieli pe categorii), denumirile și prețurile serviciilor tale și ce scrii în setări. Numele, CUI-urile și adresele clienților și titlurile proiectelor nu sunt trimise.</li>'
            + '<li>Alege cât de des caută și pragul de la care primești e-mail. Căutarea rulează din sarcina programată (cron); o poți porni și manual.</li></ol></section>' : '')
        + adviceSection(s) + adviceSection(s,'growth') + newsSection(s)
        + '<section class="card"><header class="card-head"><h2>Oportunități' + (fresh ? ' · ' + fresh + (fresh === 1 ? ' nouă' : ' noi') : '') + '</h2><span class="muted small">Verifică fiecare anunț la sursă înainte să aplici.</span></header>'
        + (s.summary ? '<p>' + esc(s.summary) + '</p>' : '')
        + (active.length ? '<div class="opportunity-list">' + active.map(scoutOpportunity).join('') + '</div>' : '<p class="muted">' + (s.hasKey ? 'Nicio oportunitate încă. Apasă „Rulează acum”.' : 'Apar aici după prima căutare.') + '</p>')
        + (ignored ? '<details class="todo-more"><summary>Ignorate (' + ignored + ')</summary><div class="opportunity-list">' + s.opportunities.filter(item => item.status === 'Ignorat').map(scoutOpportunity).join('') + '</div></details>' : '')
        + '</section>'
        // Open while there is no key yet; afterwards folded, with a one-line summary, and opened by "⚙ Setări" or a link to #scout-settings.
        + '<details class="card scout-settings" id="scout-settings"' + (s.hasKey && !scoutSettingsOpen ? '' : ' open') + '><summary><h2>Setări asistent</h2>'
        + (s.hasKey ? '<span class="muted small">' + esc([provider.label || o.provider, 'rulează ' + schedule, [o.do_advice === '1' ? 'sugestii' : '', o.do_growth === '1' ? 'creștere' : '', o.do_news === '1' ? 'noutăți' : '', o.do_opportunities === '1' ? 'oportunități' : ''].filter(Boolean).join(', ')].join(' · ')) + '</span>' : '')
        + '</summary><form id="scout-form">'
        + '<div class="profile-section"><h3>1. Conexiune AI</h3><div class="fields">'
        + '<label class="field"><span>Furnizor</span><select name="provider">' + Object.entries(s.providers).map(([key,value]) => option(key,value.label,o.provider)).join('') + '</select></label>'
        + '<label class="field"><span>Cheie API' + (s.hasKey ? ' · salvată, lasă gol pentru a o păstra' : '') + '</span><input name="api_key" type="password" autocomplete="off" spellcheck="false" placeholder="' + (o.provider === 'openai' ? 'sk-proj-…' : 'sk-ant-…') + '"></label>'
        + '<label class="field"><span>Model · Opțional</span><input name="model" value="' + esc(o.model) + '" placeholder="Implicit: ' + esc(provider.model || '') + '"><small class="field-help">Lasă gol pentru modelul recomandat.</small></label>'
        + '</div>' + (s.hasKey ? '<button type="button" class="text-button danger-text" data-scout="remove-key">Șterge cheia</button>' : '')
        + '<p class="form-help">Cheia rămâne pe serverul tău și nu este afișată în pagină. Cost orientativ cu Claude: 10 USD la 1.000 de căutări web, plus tokenii; o rulare completă (oportunități, sugestii și noutăți) costă orientativ 1–2 USD. Sugestiile și noutățile se actualizează automat cel mult o dată pe zi.</p></div>'
        + '<div class="profile-section"><h3>De ce se ocupă</h3><div class="fields">'
        + '<div class="field wide">' + check('do_advice','Sugestii din felul în care lucrez') + check('do_growth','Sfaturi pentru creșterea afacerii') + check('do_news','Noutăți pentru PFA din România') + check('do_opportunities','Oportunități: proiecte, licitații, clienți') + '</div>'
        + area('news_topics','Subiecte pentru noutăți',3,'Ce te interesează, separat prin virgulă.')
        + number('news_searches','Căutări web pentru noutăți (maximum)',1,20)
        + '</div></div>'
        + '<div class="profile-section"><h3>2. Când caută și când îți scrie</h3><div class="fields">'
        + '<label class="field"><span>Frecvență</span><select name="frequency">' + [['off','Oprit'],['instant','Imediat · caută la câteva ore, e-mail pe loc'],['daily','Zilnic'],['weekly','Săptămânal']].map(([v,l]) => option(v,l,o.frequency)).join('') + '</select></label>'
        + number('hour','Ora (pentru zilnic / săptămânal)',0,23)
        + '<label class="field"><span>Ziua (pentru săptămânal)</span><select name="weekday">' + ['Luni','Marți','Miercuri','Joi','Vineri','Sâmbătă','Duminică'].map((day,index) => option(index + 1,day,o.weekday)).join('') + '</select></label>'
        + number('interval','La câte ore (pentru „Imediat”)',1,168)
        + number('min_score','Trimite e-mail de la scorul',1,10,'Din 10. Doar pentru oportunități. Noutățile importante vin separat, iar sugestiile însoțesc e-mailul sau vin săptămânal.')
        + '</div><p class="form-help">E-mailurile pleacă la ' + esc(data.profile.notification_email || 'adresa pentru notificări din Setări') + '. Sarcina programată (cron) trebuie să ruleze cel puțin o dată pe oră.</p></div>'
        + '<div class="profile-section"><h3>3. Ce oportunități caută</h3><div class="fields">'
        + area('activity','Ce faci, pe scurt',3,'Domeniu, servicii, tipul de clienți pe care îi vrei, ce nu vrei.', scoutSuggestion() || 'Ex.: dezvoltare web și magazine online pentru firme mici; mentenanță lunară')
        + '<div class="field wide"><button type="button" class="text-button" data-scout="suggest">↺ Completează din facturile mele</button></div>'
        + '<label class="field"><span>Cuvinte-cheie și competențe</span><input name="keywords" value="' + esc(o.keywords) + '" placeholder="Ex.: WordPress, Shopify, React, SEO"></label>'
        + '<label class="field"><span>Oraș</span><input name="city" value="' + esc(o.city || data.profile.city || '') + '" placeholder="Ex.: Cluj-Napoca"></label>'
        + searchPicker('country','Țară','countries',o.country || 'RO')
        + '<label class="field"><span>Piețe țintă</span><input name="markets" value="' + esc(o.markets) + '" placeholder="Ex.: România, Germania, remote UE"></label>'
        + '<div class="field wide">' + check('remote','Acceptă și proiecte de la distanță') + '</div>'
        + '<fieldset class="field wide type-picks"><legend>Tipuri de oportunități</legend>' + s.types.map(type => '<label class="check"><input type="checkbox" name="types" value="' + esc(type) + '"' + ((o.types || []).includes(type) ? ' checked' : '') + '> ' + esc(type) + '</label>').join('') + '</fieldset>'
        + area('sources','Surse (una pe rând)',6,'Site-uri, platforme sau tipuri de surse. Asistentul le verifică pe acestea și caută și în altele relevante.')
        + area('exclude','Exclude · Opțional',2,'Firme, site-uri sau cuvinte de evitat, separate prin virgulă.')
        + number('max_results','Oportunități pe rulare (maximum)',1,20) + number('searches','Căutări web pe rulare (maximum)',1,30,'Mai multe căutări înseamnă rezultate mai bune, dar cost mai mare.')
        + '</div></div>'
        + '<div class="profile-section"><h3>4. Contactare</h3><div class="fields">'
        + '<label class="field"><span>Limba mesajelor</span><select name="language">' + option('ro','Română (engleză pentru firmele din afară)',o.language) + option('en','Engleză',o.language) + '</select></label>'
        + area('pitch','Despre tine, pentru mesaje',3,'Experiență, rezultate, linkuri către portofoliu. Asistentul le folosește în mesajele de prezentare.')
        + area('signature','Semnătură',3,'Nume, telefon, site. Apare sub fiecare mesaj trimis.')
        + '<div class="field wide">' + check('auto_contact','Contactează automat oportunitățile potrivite') + '<small class="field-help">Trimite mesajul propus doar când anunțul are o adresă de e-mail publică și scorul e cel puțin cel de mai jos; '
        + 'niciodată de două ori aceleiași adrese sau firme și cel mult numărul zilnic ales. Fiecare mesaj are semnătura ta și o opțiune de dezabonare, iar răspunsurile vin la adresa ta de notificări. '
        + 'Mesajele nesolicitate trebuie să respecte GDPR: scrie doar firmelor, pe subiectul anunțului lor.</small></div>'
        + number('contact_score','Contactează automat de la scorul',1,10) + number('daily_limit','Mesaje automate pe zi (maximum)',0,20)
        + '</div><p class="muted small">Trimise automat azi: ' + (s.contactedToday || 0) + '.</p></div>'
        + '<div class="actions"><button class="primary">Salvează setările</button></div><p role="alert"></p><p class="form-status" data-form-status role="status"></p></form></details>';
}

// The search runs on the server; the page asks for news until it ends, also after leaving and coming back.
const scoutSearching = 'Caută pe internet… durează de obicei câteva minute. Poți folosi aplicația între timp.';
let scoutTimer = 0;
function watchScout() {
    clearTimeout(scoutTimer);
    scoutTimer = setTimeout(async () => {
        try { scoutFinished((await api('scout-state')).scout); }
        catch { watchScout(); }    // no connection for a moment: keep asking
    },5000);
}
function scoutFinished(scout) {
    data.scout = scout;
    if (scout.running) return watchScout();
    if (route().page === 'scout') render();
    if (scout.error) toast('Căutarea nu a reușit: ' + scout.error,'error');
    else {
        const added = scout.added || {}, parts = [[added.opportunities,'oportunitate nouă','oportunități noi'],[added.advice,'sfat','sfaturi'],[added.news,'noutate','noutăți']]
            .filter(([count]) => count).map(([count,one,many]) => count + ' ' + (count === 1 ? one : many));
        toast(parts.length ? parts.join(', ') : 'Nimic nou de data aceasta');
    }
}

function bindScoutPage() {
    if (data.scout?.running) watchScout();
    const form = q('#scout-form');
    if (!form) return;
    const refreshScout = scout => { data.scout = scout; render(); };
    // Links from the e-mail open the page at one opportunity (scout#id).
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target?.id === 'scout-settings') { target.open = true; scoutSettingsOpen = true; }
    if (target && !form.dataset.scrolled) { form.dataset.scrolled = '1'; target.scrollIntoView({block:target.id === 'scout-settings' ? 'start' : 'center'}); target.classList.add('highlight'); }
    q('#scout-settings').addEventListener('toggle',event => { scoutSettingsOpen = event.target.open && data.scout?.hasKey; });
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => {
            const fields = values(form);
            fields.types = new FormData(form).getAll('types');
            const saved = (await api('scout-settings',fields)).scout;
            scoutSettingsOpen = false;    // saved: fold the settings away
            refreshScout(saved);
            toast('Setările asistentului au fost salvate');
        });
    };
    const page = q('#content');
    page.addEventListener('change',async event => {
        const control = event.target.closest('[data-scout-status]');
        if (!control) return;
        try { refreshScout((await api('scout-status',{id:control.dataset.scoutStatus, status:control.value})).scout); toast('Stare actualizată'); }
        catch (failure) { error(failure.message); }
    });
    page.addEventListener('click',async event => {
        const trigger = event.target.closest('[data-scout]');
        if (!trigger) return;
        const action = trigger.dataset.scout;
        if (action === 'settings') { const settings = q('#scout-settings'); settings.open = true; scoutSettingsOpen = true; settings.scrollIntoView({block:'start', behavior:'smooth'}); }
        else if (action === 'suggest') {
            const suggestion = scoutSuggestion();
            if (suggestion) form.elements.activity.value = suggestion;
            else toast('Emite câteva facturi ca să pot descrie activitatea.','error');
        } else if (action === 'remove-key' && await confirmAction('Ștergi cheia API?','Asistentul se oprește până adaugi o cheie nouă.','Șterge')) {
            await submitForm(form,async () => refreshScout((await api('scout-settings',{remove_key:true})).scout));
        } else if (action === 'run') {
            trigger.disabled = true;
            const line = q('[data-scout-status-line]');
            line.textContent = scoutSearching;
            q('[data-scout-error]')?.remove();
            try {
                scoutFinished((await api('scout-run',{})).scout);
            } catch (failure) {
                // The connection may have been cut while the search goes on.
                const scout = await api('scout-state').then(result => result.scout,() => null);
                if (scout?.running) return scoutFinished(scout);
                trigger.disabled = false;
                line.textContent = '';
                error(failure.message);
            }
        } else if (action === 'advice') {
            trigger.disabled = true;
            try { refreshScout((await api('scout-advice',{id:trigger.dataset.id, status:trigger.dataset.status})).scout); }
            catch (failure) { trigger.disabled = false; error(failure.message); }
        } else if (action === 'write') {
            const item = data.scout.opportunities.find(entry => entry.id === trigger.dataset.id);
            if (!item) return;
            const dialog = openDialog('Scrie lui ' + (item.contact_name || item.contact_email),'<form><p class="form-help">Către <strong>' + esc(item.contact_email) + '</strong> · despre <a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(item.title) + '</a>. '
                + 'Semnătura și opțiunea de dezabonare se adaugă automat; răspunsurile vin la ' + esc(data.profile.notification_email || 'adresa ta') + '.</p>'
                + '<div class="fields">' + field('subject','Subiect',item.subject,'text',true) + '</div>'
                + '<label class="field wide"><span>Mesaj</span><textarea name="message" rows="10" required>' + esc(item.message) + '</textarea></label>'
                + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions"><button type="button" class="dialog-cancel">Anulează</button><button class="primary">Trimite</button></div></form>');
            const message = q('form',dialog);
            q('.dialog-cancel',dialog).onclick = () => { if (!message.dataset.pending) dialog.close(); };
            message.onsubmit = async submit => {
                submit.preventDefault();
                await submitForm(message,async () => {
                    const result = await api('scout-contact',{id:item.id, ...values(message)});
                    dialog.close();
                    refreshScout(result.scout);
                    toast('Mesaj trimis către ' + item.contact_email);
                });
            };
        }
    });
}

// ---------- Chat with the assistant: from any page, or about one of its suggestions, news or opportunities ----------
// The panel lives outside #app, so it stays open while moving between pages. The answers come from the server, which asks the AI.
const CHAT_SECTIONS = [['products','Catalog'],['clients','Clienți'],['suppliers','Furnizori'],['purchases','Achiziții'],['transactions','Încasări și plăți'],['assets','Mijloace fixe'],['vehicles','Vehicule'],['trips','Foaie de parcurs'],['time','Timp lucrat']];
const CHAT_STARTERS = {
    general:[['Cum îmi pot crește venitul în anul care vine?'],['Ce am de plătit la stat și până când?'],['Curăță-mi catalogul: denumiri unitare, diacritice și traducerile în engleză.',['products']]],
    advice:[['De ce crezi că mi se potrivește?'],['Cum fac primul pas, concret?'],['Ce riscuri are?']],
    news:[['Ce am de făcut concret?'],['Cum mă afectează pe mine?'],['Până când trebuie să fac ceva?']],
    opportunity:[['Merită să aplic?'],['Scrie-mi un mesaj de prezentare mai bun.'],['Cât să cer pentru un proiect ca ăsta?']],
};
const chatState = {list:null, current:null, timer:0, failed:''};
const chatSection = kind => CHAT_SECTIONS.find(([key]) => key === kind)?.[1] || kind;
const chatTime = stamp => stamp ? shortDate(stamp.slice(0,10)) + ' ' + stamp.slice(11,16) : '';

// A button for the cards the assistant made: opens the conversation about that item.
const chatAsk = (kind, id) => data.scout?.hasKey && !featureOff('scout') ? '<button type="button" class="text-button" data-chat-topic="' + kind + '" data-id="' + esc(id) + '">💬 Întreabă</button>' : '';

function chatTopicItem(kind, id) {
    const s = data.scout || {};
    const item = (kind === 'opportunity' ? s.opportunities : s[kind])?.find(entry => entry.id === id);
    return item ? {kind, id, title:item.title, label:kind === 'news' ? 'Noutate' : kind === 'opportunity' ? 'Oportunitate' : item.kind === 'growth' ? 'Creștere' : 'Sugestie'} : null;
}

// Answers are plain text with a little Markdown: paragraphs, lists, bold, links. Escaped first, so nothing from the answer runs as HTML.
function chatMarkdown(text) {
    const inline = line => line
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(all,label,url) => {
            const raw = url.replace(/&amp;/g,'&');
            if (/^app:[a-z]+$/.test(raw) && (data.modules[raw.slice(4)] || pageTitle(raw.slice(4)) !== raw.slice(4))) return '<a data-chat-nav href="' + href(raw.slice(4)) + '">' + label + '</a>';
            return /^https?:\/\//i.test(raw) ? '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + ' ↗</a>' : label;
        })
        .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
        .replace(/`([^`]+)`/g,'<code>$1</code>')
        .replace(/(^|[\s(])_([^_]+)_(?=$|[\s).,;:])/g,'$1<em>$2</em>');
    const kinds = [[/^\s*[-*•]\s+/,'ul'],[/^\s*\d+[.)]\s+/,'ol']];
    let html = '', list = '', paragraph = [];
    const flush = () => {
        if (paragraph.length) html += '<p>' + paragraph.map(inline).join('<br>') + '</p>';
        if (list) html += '</' + list + '>';
        paragraph = [];
        list = '';
    };
    for (const line of esc(text).split('\n')) {
        const [pattern, tag] = kinds.find(([pattern]) => pattern.test(line)) || [];
        if (!line.trim()) flush();
        else if (tag) {
            if (paragraph.length || list !== tag) { flush(); html += '<' + tag + '>'; list = tag; }
            html += '<li>' + inline(line.replace(pattern,'')) + '</li>';
        } else {
            if (list) flush();
            paragraph.push(line.replace(/^#{1,6}\s+/,''));
        }
    }
    flush();
    return html;
}

// Changes to the data proposed in one answer: before → after, applied only with the owner's click.
function chatChanges(message, at) {
    const open = message.changes.filter(change => change.status === 'proposed');
    const timeLabels = {title:'Ce ai lucrat', project:'Proiect', date:'Data', minutes:'Durată', billable:'Facturabil'};
    const label = (kind, key) => { if (kind === 'time') return timeLabels[key] || key; const value = data.modules[kind]?.[2]?.[key]; return Array.isArray(value) ? value[0] : value || key; };
    // Time entries: the project's name and a readable duration instead of an id and minutes.
    const shown = (kind, key, text) => kind !== 'time' ? text : key === 'project' ? data.rows.find(row => row.id === text)?.title || text : key === 'minutes' && /^\d+$/.test(text) ? duration(Number(text))
        : key === 'billable' ? (text === '0' ? 'nu' : 'da') : text;
    const value = (text, kind = '', key = '') => text === '' ? '<span class="muted">gol</span>' : esc(shown(kind,key,String(text)));
    return '<div class="chat-changes"><header><strong>Modificări propuse · ' + message.changes.length + '</strong>'
        + (open.length > 1 ? '<span><button type="button" class="small-button" data-chat="decide" data-decision="apply" data-at="' + at + '" data-n="all">✓ Aplică toate (' + open.length + ')</button>'
            + '<button type="button" class="text-button small-button" data-chat="decide" data-decision="reject" data-at="' + at + '" data-n="all">Respinge toate</button></span>' : '') + '</header><ul>'
        + message.changes.map(change => '<li class="chat-change is-' + change.status + '"><p><span class="badge">' + esc(chatSection(change.kind)) + '</span> <strong>' + (change.action === 'create' ? 'Nou: ' : change.action === 'delete' ? 'Șterge: ' : '')
            + (change.status === 'applied' && change.id ? '<a data-chat-nav href="' + href(change.kind,change.id) + '">' + esc(change.title || '(fără denumire)') + '</a>' : esc(change.title || '(fără denumire)')) + '</strong></p>'
            + '<dl>' + (change.action === 'delete' ? Object.entries(change.before || {}).map(([key,before]) => '<div><dt>' + esc(label(change.kind,key)) + '</dt><dd><del>' + value(before,change.kind,key) + '</del></dd></div>').join('') : '')
            + Object.entries(change.fields).map(([key,after]) => '<div><dt>' + esc(label(change.kind,key)) + '</dt><dd>'
                + (change.action === 'update' ? '<del>' + value(change.before[key] ?? '',change.kind,key) + '</del> → ' : '') + '<ins>' + value(after,change.kind,key) + '</ins></dd></div>').join('') + '</dl>'
            + (change.reason ? '<p class="muted small">' + esc(change.reason) + '</p>' : '')
            + (change.error ? '<p class="chat-change-error small">' + (change.status === 'failed' ? 'Nu poate fi aplicată: ' : '') + esc(change.error) + '</p>' : '')
            + '<div class="chat-change-actions">' + (change.status === 'proposed'
                ? '<button type="button" class="small-button" data-chat="decide" data-decision="apply" data-at="' + at + '" data-n="' + change.n + '">✓ Aplică</button><button type="button" class="text-button small-button" data-chat="decide" data-decision="reject" data-at="' + at + '" data-n="' + change.n + '">Respinge</button>'
                : '<span class="muted small">' + ({applied:change.action === 'delete' ? '✓ Ștearsă' : '✓ Aplicată', rejected:'Respinsă', failed:'Neaplicabilă', undone:'↶ Anulată'}[change.status] || '') + '</span>'
                    + (change.status === 'applied' ? '<button type="button" class="text-button small-button" data-chat="undo" data-at="' + at + '" data-n="' + change.n + '">↶ Anulează</button>' : '')) + '</div></li>').join('')
        + '</ul></div>';
}

function chatDraw() {
    const panel = chatPanel();
    if (panel.hidden) return;
    const s = data.scout || {}, c = chatState.current;
    const typed = q('#chat-input',panel)?.value || '';
    const head = '<header class="chat-head">' + (c ? '<button type="button" class="text-button" data-chat="home" aria-label="Toate conversațiile">←</button>' : '<span class="chat-mark" aria-hidden="true">✧</span>')
        + '<h2 id="chat-title">' + esc(c ? c.title || 'Conversație nouă' : 'Asistentul tău') + '</h2><button type="button" class="text-button" data-chat="close" aria-label="Închide asistentul">✕</button></header>';
    if (!s.hasKey) {
        panel.innerHTML = head + '<div class="chat-body"><p>Ca să vorbești cu asistentul, adaugă o cheie API pentru Claude sau OpenAI.</p><p><a data-chat-nav href="' + href('scout') + '#scout-settings">Deschide setările asistentului →</a></p></div>';
        return;
    }
    const starters = list => '<div class="chat-starters">' + list.map(([text,access]) => '<button type="button" class="chip" data-chat-starter="' + esc(text) + '"' + (access ? ' data-access="' + access.join(' ') + '"' : '') + '>' + esc(text) + '</button>').join('') + '</div>';
    const access = c?.access || [];
    const composer = '<form class="chat-form">'
        + '<details class="chat-access"' + (access.length ? ' open' : '') + '><summary>Date din aplicație' + (access.length ? ' · ' + access.map(chatSection).join(', ') : '') + '</summary>'
        + '<p class="field-help">Bifează ce poate citi asistentul în această conversație, ca să răspundă sau să propună modificări. Se trimit înregistrările complete (cu nume și CUI-uri) la '
        + esc(s.providers?.[s.settings?.provider]?.label || 'furnizorul AI') + '. Nicio modificare nu se face fără ca tu să o aprobi.</p><div class="chat-access-list">'
        + CHAT_SECTIONS.filter(([key]) => !pageOff(key)).map(([key,label]) => '<label class="check"><input type="checkbox" name="access" value="' + key + '"' + (access.includes(key) ? ' checked' : '') + '> ' + esc(label) + '</label>').join('') + '</div></details>'
        + '<div class="chat-compose"><label class="visually-hidden" for="chat-input">Mesaj pentru asistent</label><textarea id="chat-input" name="message" rows="2" maxlength="4000" placeholder="Scrie-i asistentului… (Enter trimite, Shift+Enter rând nou)"></textarea>'
        + '<button class="primary"' + (c?.pending ? ' disabled' : '') + '>Trimite</button></div><p role="alert" class="chat-alert">' + esc(chatState.failed) + '</p></form>';
    let body;
    if (!c) {
        const list = chatState.list;
        body = '<div class="chat-body"><p class="muted">Întreabă-l orice despre afacerea ta: prețuri, taxe, clienți, organizare. Îți cunoaște cifrele (totaluri, fără numele clienților) și ce ți-a sugerat deja.</p>'
            + starters(CHAT_STARTERS.general)
            + '<h3>Conversații</h3>' + (list === null ? '<p class="muted small">Se încarcă…</p>' : list.length ? '<ul class="chat-list">' + list.map(item => '<li><button type="button" data-chat-open="' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong><span class="muted small">'
                + esc([item.topic?.label, chatTime(item.updated), item.pending ? 'răspunde…' : ''].filter(Boolean).join(' · ')) + '</span></button><button type="button" class="text-button" data-chat-delete="' + esc(item.id) + '" aria-label="Șterge conversația ' + esc(item.title) + '">✕</button></li>').join('') + '</ul>'
                : '<p class="muted small">Nicio conversație încă. Poți începe și de la o sugestie a asistentului, cu „💬 Întreabă”.</p>') + '</div>';
    } else {
        const topic = c.topic ? '<p class="chat-topic"><span class="badge">' + esc(c.topic.label) + '</span> <a data-chat-nav href="' + href('scout') + '#' + esc(c.topic.id) + '">' + esc(c.topic.title) + '</a></p>' : '';
        body = '<div class="chat-body" aria-live="polite">' + topic
            + c.messages.map((message,at) => '<div class="chat-message ' + message.role + '">' + (message.role === 'user' ? '<p>' + esc(message.text).replace(/\n/g,'<br>') + '</p>' : chatMarkdown(message.text))
                + (message.changes?.length ? chatChanges(message,at) : '') + '</div>').join('')
            + (c.pending ? '<div class="chat-message assistant pending"><p><span class="chat-dots" aria-hidden="true"><i></i><i></i><i></i></span> Se gândește… dacă verifică pe internet, durează până la un minut. Poți folosi aplicația între timp.</p></div>' : '')
            + (c.error && !c.pending ? '<div class="notice warn"><p>' + esc(c.error) + '</p>' + (c.messages.at(-1)?.role === 'user' ? '<button type="button" class="small-button" data-chat="retry">↻ Încearcă din nou</button>' : '') + '</div>' : '')
            + (!c.messages.length ? starters(CHAT_STARTERS[c.topic?.kind] || CHAT_STARTERS.general) : '') + '</div>';
    }
    panel.innerHTML = head + body + composer;
    q('#chat-input',panel).value = typed;
    const scroller = q('.chat-body',panel);
    if (c) scroller.scrollTop = scroller.scrollHeight;
}

function chatPanel() {
    let panel = q('#chat-panel');
    if (panel) return panel;
    panel = document.createElement('section');
    panel.id = 'chat-panel';
    panel.className = 'chat-panel';
    panel.hidden = true;
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-labelledby','chat-title');
    document.body.append(panel);
    panel.addEventListener('click',chatClick);
    panel.addEventListener('change',event => {
        if (event.target.name !== 'access') return;
        const access = Array.from(panel.querySelectorAll('[name=access]:checked')).map(input => input.value);
        chatState.current = {...(chatState.current || chatDraft()), access};
        const summary = q('.chat-access summary',panel);
        summary.textContent = 'Date din aplicație' + (access.length ? ' · ' + access.map(chatSection).join(', ') : '');
    });
    panel.addEventListener('submit',event => {
        event.preventDefault();
        const input = q('#chat-input',panel), text = input.value.trim();
        if (!text || chatState.current?.pending) return;
        input.value = '';
        chatSend(text);
    });
    panel.addEventListener('keydown',event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target.id === 'chat-input') { event.preventDefault(); q('.chat-form',panel).requestSubmit(); }
        if (event.key === 'Escape' && !q('dialog[open]')) { event.preventDefault(); chatClose(); }
    });
    return panel;
}

function chatMount() {
    q('.chat-launcher')?.toggleAttribute('hidden',featureOff('scout'));
    if (featureOff('scout')) { if (q('#chat-panel') && !q('#chat-panel').hidden) chatClose(); return; }
    if (q('.chat-launcher')) return;
    const launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.className = 'chat-launcher';
    launcher.setAttribute('aria-controls','chat-panel');
    launcher.setAttribute('aria-expanded','false');
    launcher.innerHTML = '<span aria-hidden="true">✧</span> Întreabă asistentul';
    launcher.onclick = () => chatPanel().hidden ? chatOpen() : chatClose();
    document.body.append(launcher);
}

const chatDraft = (topic = null) => ({id:'', title:topic?.title || '', topic, messages:[], access:[], pending:false, error:''});

async function chatOpen(id) {
    const panel = chatPanel(), launcher = q('.chat-launcher');
    panel.hidden = false;
    document.body.classList.add('chat-open');
    launcher?.setAttribute('aria-expanded','true');
    launcher?.classList.remove('has-news');
    chatState.failed = '';
    if (id) {
        chatState.current = {...chatDraft(), id, title:chatState.list?.find(item => item.id === id)?.title || ''};
        chatDraw();
        try { chatUpdate((await api('chat-get',undefined,{id})).chat); }
        catch (failure) { chatState.current = null; chatState.failed = failure.message; chatDraw(); }
    } else chatDraw();
    q('#chat-input',panel)?.focus();
    if (!chatState.current) chatRefreshList();
}

function chatClose() {
    const panel = chatPanel();
    panel.hidden = true;
    document.body.classList.remove('chat-open');
    const launcher = q('.chat-launcher');
    launcher?.setAttribute('aria-expanded','false');
    launcher?.focus();
}

async function chatRefreshList() {
    try { chatState.list = (await api('chat-list')).chats; }
    catch (failure) { chatState.list ??= []; chatState.failed = failure.message; }
    if (!chatState.current) chatDraw();
}

// From a card: the conversation already started about it, or a new one.
async function chatOpenTopic(kind, id) {
    if (!chatState.list) await chatRefreshList();
    const existing = chatState.list?.find(item => item.topic?.kind === kind && item.topic?.id === id);
    if (existing) return chatOpen(existing.id);
    const topic = chatTopicItem(kind,id);
    if (!topic) return toast('Elementul nu mai există. Reîncarcă pagina.','error');
    chatState.current = chatDraft(topic);
    chatOpen();
}

function chatUpdate(chat) {
    const entry = {id:chat.id, title:chat.title, updated:chat.updated, pending:chat.pending, topic:chat.topic ? {kind:chat.topic.kind, id:chat.topic.id, label:chat.topic.label} : null};
    chatState.list = [entry, ...(chatState.list || []).filter(item => item.id !== chat.id)];
    const current = chatState.current;
    if (current && (current.id === chat.id || (!current.id && current.pending))) chatState.current = chat;
    chatDraw();
    if (chat.pending) chatWatch(chat.id);
    else if (chatPanel().hidden) { q('.chat-launcher')?.classList.add('has-news'); toast('Asistentul ți-a răspuns'); }
}

// The answer is written on the server; the page asks for it until it is there, also with the panel closed.
function chatWatch(id) {
    clearTimeout(chatState.timer);
    chatState.timer = setTimeout(async () => {
        try { chatUpdate((await api('chat-get',undefined,{id})).chat); }
        catch { chatWatch(id); }
    },2500);
}

async function chatSend(text, retry = false) {
    const before = chatState.current || chatDraft();
    const messages = retry ? before.messages : [...before.messages.filter((message,index,all) => !(index === all.length - 1 && message.role === 'user')), {role:'user', text, at:''}];
    chatState.current = {...before, title:before.title || text.slice(0,80), messages, pending:true, error:''};
    chatState.failed = '';
    chatDraw();
    try {
        chatUpdate((await api('chat-send',{id:before.id, message:text, retry, access:before.access || [], ...(before.id || !before.topic ? {} : {topic:{kind:before.topic.kind, id:before.topic.id}})})).chat);
    } catch (failure) {
        chatState.current = before.id || before.topic || before.messages.length ? before : null;
        chatState.failed = failure.message;
        chatDraw();
        const input = q('#chat-input');
        if (input && !retry) input.value = text;
    }
}

async function chatDecide(trigger) {
    const c = chatState.current, at = Number(trigger.dataset.at), apply = trigger.dataset.decision === 'apply';
    const changes = c?.messages[at]?.changes || [];
    const numbers = trigger.dataset.n === 'all' ? changes.filter(change => change.status === 'proposed').map(change => change.n) : [Number(trigger.dataset.n)];
    if (trigger.dataset.n === 'all' && apply && !await confirmAction('Aplici ' + numbers.length + ' modificări?','Se salvează în aplicație ca și cum le-ai fi făcut tu din formulare. Le poți corecta apoi de mână.','Aplică toate')) return;
    chatPanel().querySelectorAll('[data-chat=decide]').forEach(button => { button.disabled = true; });
    try {
        const result = await api('chat-apply',{id:c.id, at, changes:numbers, decision:apply ? 'apply' : 'reject'});
        for (const record of result.records) {
            const index = data.rows.findIndex(row => row.id === record.id);
            if (record.deleted) data.rows = data.rows.filter(row => row.id !== record.id);
            else if (index >= 0) data.rows[index] = record; else data.rows.push(record);
        }
        chatUpdate(result.chat);
        const failed = result.chat.messages[at].changes.filter(change => numbers.includes(change.n) && change.status === 'proposed').length;
        if (apply) toast(result.records.length ? (result.records.length === 1 ? 'O modificare aplicată' : result.records.length + ' modificări aplicate') + (failed ? ', ' + failed + ' nu au putut fi aplicate' : '') : 'Modificarea nu a putut fi aplicată',
            failed ? 'error' : 'success');
        if (result.records.length && !route().id) render();    // lists show the new values; an open form is left as it is
    } catch (failure) {
        chatState.failed = failure.message;
        chatDraw();
    }
}

async function chatClick(event) {
    const link = event.target.closest('a[data-chat-nav]');
    if (link) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        if (flushInvoice && await flushInvoice() === false) return;
        history.pushState(null,'',link.href);
        render();
        if (window.matchMedia?.('(max-width: 760px)').matches) chatClose();
        const target = location.hash && document.getElementById(location.hash.slice(1));
        if (target) { target.scrollIntoView({block:'center'}); target.classList.add('highlight'); } else window.scrollTo(0,0);
        return;
    }
    const starter = event.target.closest('[data-chat-starter]');
    if (starter) {
        if (starter.dataset.access) chatState.current = {...(chatState.current || chatDraft()), access:[...new Set([...(chatState.current?.access || []), ...starter.dataset.access.split(' ')])]};
        return chatSend(starter.dataset.chatStarter);
    }
    const open = event.target.closest('[data-chat-open]');
    if (open) return chatOpen(open.dataset.chatOpen);
    const remove = event.target.closest('[data-chat-delete]');
    if (remove) {
        const item = chatState.list.find(entry => entry.id === remove.dataset.chatDelete);
        if (!item || !await confirmAction('Ștergi conversația?','„' + item.title + '” se șterge definitiv. Modificările deja aplicate rămân.','Șterge')) return;
        try { chatState.list = (await api('chat-delete',{id:item.id})).chats; chatDraw(); }
        catch (failure) { chatState.failed = failure.message; chatDraw(); }
        return;
    }
    const action = event.target.closest('[data-chat]')?.dataset.chat;
    if (action === 'close') chatClose();
    if (action === 'home') { chatState.current = null; chatState.failed = ''; chatDraw(); chatRefreshList(); }
    if (action === 'retry') chatSend('',true);
    if (action === 'decide') chatDecide(event.target.closest('[data-chat]'));
    if (action === 'undo') {
        const trigger = event.target.closest('[data-chat]');
        trigger.disabled = true;
        try {
            const result = await api('chat-undo',{id:chatState.current.id, at:Number(trigger.dataset.at), change:Number(trigger.dataset.n)});
            if (result.record) data.rows = data.rows.some(row => row.id === result.record.id) ? data.rows.map(row => row.id === result.record.id ? result.record : row) : [...data.rows, result.record];
            if (result.deleted) data.rows = data.rows.filter(row => row.id !== result.deleted);
            chatUpdate(result.chat);
            toast(result.deleted ? 'Înregistrarea adăugată a fost ștearsă' : 'Am pus la loc ce era înainte');
            if (!route().id) render();
        } catch (failure) { trigger.disabled = false; chatState.failed = failure.message; chatDraw(); }
    }
}

// The ✕ on a news item on the home page: marks it read, so it leaves the preview (it stays under "Citite" on the assistant page).
// The ✕ on a suggestion: hidden from the home page only; it stays among the new ones on the assistant page.
app.addEventListener('click',async event => {
    const close = event.target.closest('[data-home-hide]');
    if (!close) return;
    close.disabled = true;
    try { data.todoDone = (await api('todo',{key:'home:' + close.dataset.homeHide, done:true})).todoDone; render(); }
    catch (failure) { close.disabled = false; error(failure.message); }
});

app.addEventListener('click',async event => {
    const close = event.target.closest('[data-news-read]');
    if (!close) return;
    close.disabled = true;
    try { data.scout = (await api('scout-advice',{id:close.dataset.newsRead, status:'Citit'})).scout; render(); }
    catch (failure) { close.disabled = false; error(failure.message); }
});

app.addEventListener('click',event => {
    const trigger = event.target.closest('[data-chat-topic]');
    if (trigger) chatOpenTopic(trigger.dataset.chatTopic,trigger.dataset.id);
    if (event.target.closest('[data-chat-panel]')) { chatState.current = null; chatOpen(); }
    const helper = event.target.closest('[data-chat-with]');
    if (helper) {
        // A new conversation with these sections opened and a message to complete (not sent).
        chatState.current = {...chatDraft(), access:helper.dataset.chatWith.split(' ')};
        chatOpen().then(() => { const input = q('#chat-input'); if (input) { input.value = helper.dataset.chatDraft || ''; input.focus(); input.setSelectionRange(input.value.indexOf('…'),input.value.indexOf('…') + 1); } });
    }
});

// ---------- Time tracking: projects, timer, entries and the live report shared with a client ----------
const timeProjects = () => data.rows.filter(row => row.kind === 'projects').sort((a,b) => a.title.localeCompare(b.title,'ro'));
const timeEntries = project => data.rows.filter(row => row.kind === 'time' && (!project || row.project === project))
    .sort((a,b) => b.date.localeCompare(a.date) || b.created - a.created);
const runningEntry = () => data.rows.find(row => row.kind === 'time' && row.running);
// What a running timer is worth so far, at the project's hourly rate: shown live next to the clock.
const timerMoney = (started, rate, currency) => '≈ ' + format(elapsedSeconds(started) / 3600 * Number(rate)) + ' ' + currency;
const timerEarned = (entry, small = false) => {
    const project = projectOf(entry);
    if (!Number(project.rate) || entry.billable === '0') return '';
    return '<span class="timer-money' + (small ? ' small' : '') + '" data-earned="' + esc(entry.started) + '" data-rate="' + esc(project.rate) + '" data-currency="' + esc(project.currency || 'RON') + '" title="La ' + esc(format(project.rate) + ' ' + (project.currency || 'RON')) + ' pe oră">'
        + timerMoney(entry.started,project.rate,project.currency || 'RON') + '</span>';
};
const runningEntries = () => data.rows.filter(row => row.kind === 'time' && row.running).sort((a,b) => Number(a.started) - Number(b.started));
const projectOf = entry => data.rows.find(row => row.kind === 'projects' && row.id === entry.project) || {title:'Proiect șters', rate:'', currency:'RON'};
const timeClient = project => data.rows.find(row => row.kind === 'clients' && row.id === project.client)?.title || '';
const elapsedSeconds = started => Math.max(0,Math.floor(Date.now() / 1000 + (data.clockOffset || 0)) - Number(started));
const entryMinutes = entry => entry.running ? Math.floor(elapsedSeconds(entry.started) / 60) : Number(entry.minutes || 0);
const timeTotal = entries => entries.reduce((sum,entry) => sum + entryMinutes(entry),0);
const duration = minutes => minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h ' + String(minutes % 60).padStart(2,'0') + 'm';
const stopwatch = seconds => Math.floor(seconds / 3600) + ':' + String(Math.floor(seconds / 60) % 60).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0');
const reportLink = project => location.origin + appBase + 'report/' + project.share;

function weekStart(date) {
    const day = new Date(date + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    return day.toISOString().slice(0,10);
}

// Billable value of some entries, per currency: "1.200,00 EUR + 300,00 RON".
// The currency the values on the Time page are shown in: '' keeps each project's own; otherwise all are converted through lei at today's BNR rate.
let timeCurrency = (() => { try { return localStorage.getItem('contur-time-currency') || ''; } catch { return ''; } })();
const fxRates = {RON:1};
const fxAsked = new Set();
function fxRate(currency) {
    if (fxRates[currency]) return fxRates[currency];
    if (!fxAsked.has(currency)) {
        fxAsked.add(currency);
        api('rate',undefined,{date:data.today,currency}).then(result => {
            if (!Number(result.rate)) return;
            fxRates[currency] = Number(result.rate);
            // Redrawn once the rate is here, unless something is being typed.
            if (route().page === 'time' && !document.activeElement?.matches('input:not([type=checkbox]), textarea')) render();
        }).catch(() => {});
    }
    return 0;
}
const timeCurrencies = () => [...new Set(['RON','EUR','USD', ...timeProjects().map(project => project.currency || 'EUR')])];

function timeValue(entries) {
    const totals = {};
    for (const entry of entries) {
        const project = projectOf(entry);
        if (entry.billable === '1' && Number(project.rate)) totals[project.currency] = (totals[project.currency] || 0) + entryMinutes(entry) / 60 * Number(project.rate);
    }
    const original = () => Object.entries(totals).map(([currency,total]) => format(total) + ' ' + esc(currency)).join(' + ');
    const currencies = Object.keys(totals);
    if (!timeCurrency || !currencies.length || currencies.every(currency => currency === timeCurrency)) return original();
    const target = fxRate(timeCurrency);
    const rates = currencies.map(fxRate);
    if (!target || rates.some(rate => !rate)) return original();
    const sum = currencies.reduce((total,currency,index) => total + totals[currency] * rates[index] / target, 0);
    return '<span title="' + esc(original() + ' · la cursul BNR') + '">≈ ' + format(sum) + ' ' + esc(timeCurrency) + '</span>';
}

// Shown in the top bar on every page while the timer runs.
function timerChip() {
    if (featureOff('time')) return '';
    const running = runningEntries(), first = running[0];
    if (!first) return '';
    // Several timers: one chip with how many and the oldest clock, so the bar keeps its room.
    if (running.length > 1) return '<a class="timer-chip" data-nav href="' + href('time') + '" title="' + esc(running.map(entry => projectOf(entry).title).join(', ')) + '"><i class="live-dot"></i><em>' + running.length + ' cronometre</em>'
        + '<span data-elapsed="' + first.started + '">' + stopwatch(elapsedSeconds(first.started)) + '</span></a>';
    return '<a class="timer-chip" data-nav href="' + href('time',first.project) + '" title="' + esc(projectOf(first).title) + '"><i class="live-dot"></i><span data-elapsed="' + first.started + '">' + stopwatch(elapsedSeconds(first.started)) + '</span>' + timerEarned(first,true) + '</a>';
}

function timerCard(project) {
    const running = runningEntries().filter(entry => !project || entry.project === project.id || data.timeParallel);
    const projects = timeProjects().filter(item => item.archived !== '1');
    // One timer at a time by default; with timers in parallel, another can start while these run (not on a project that already runs).
    const free = projects.filter(item => !runningEntries().some(entry => entry.project === item.id));
    const canStart = (!running.length || data.timeParallel) && free.length && project?.archived !== '1' && !(project && running.some(entry => entry.project === project.id));
    const busy = running.filter(entry => entry.billable !== '0');
    const items = running.map(entry => '<div class="timer-running"><div class="timer-main"><p class="eyebrow"><i class="live-dot"></i> Lucrezi la <a data-nav href="' + href('time',entry.project) + '">' + esc(projectOf(entry).title) + '</a></p>'
        + '<input class="timer-note" data-running="' + esc(entry.id) + '" maxlength="500" value="' + esc(entry.title) + '" placeholder="La ce lucrezi acum?" aria-label="La ce lucrezi acum la ' + esc(projectOf(entry).title) + '"></div>'
        + '<div class="timer-figures"><strong class="timer-clock" data-elapsed="' + entry.started + '">' + stopwatch(elapsedSeconds(entry.started)) + '</strong>' + timerEarned(entry) + '</div>'
        + '<button type="button" class="timer-stop" data-time="stop" data-id="' + esc(entry.id) + '">■ Oprește</button></div>').join('');
    const last = project?.id || free.find(item => item.id === timeEntries()[0]?.project)?.id || free[0]?.id;
    const starter = canStart ? '<div class="timer-start-row"><div class="timer-main"><input id="timer-title" maxlength="500" placeholder="' + (running.length ? 'La ce mai lucrezi, în paralel?' : 'La ce lucrezi?') + '" aria-label="La ce lucrezi"></div>'
        + (project ? '<input type="hidden" id="timer-project" value="' + esc(project.id) + '">'
            : '<label class="timer-project"><span class="visually-hidden">Proiect</span><select id="timer-project">' + free.map(item => '<option value="' + esc(item.id) + '"' + (item.id === last ? ' selected' : '') + '>' + esc(item.title) + '</option>').join('') + '</select></label>')
        + '<button type="button" class="primary timer-start" data-time="start">▶ Pornește</button></div>' : '';
    if (!items && !starter) return '';
    return '<section class="card timer' + (running.length ? ' is-running' : '') + '">' + items + starter
        + (busy.length > 1 ? '<p class="timer-overlap">Merg ' + busy.length + ' cronometre facturabile: aceeași oră apare la mai mulți clienți. Dacă unul doar așteaptă (o randare, o migrare), fă-l nefacturabil din pontaj.</p>' : '')
        + '<p role="alert"></p></section>';
}

function timeMetrics(entries) {
    const month = entries.filter(entry => monthOf(entry.date) === monthOf(data.today));
    const tiles = [['Azi',entries.filter(entry => entry.date === data.today)], ['Săptămâna aceasta',entries.filter(entry => entry.date >= weekStart(data.today))], ['Luna aceasta',month], ['Total',entries]];
    return '<div class="card metrics time-strip">' + tiles.map(([label,rows]) => '<div class="time-stat"><span>' + label + '</span><strong>' + duration(timeTotal(rows)) + '</strong>' + (timeValue(rows) ? '<small>' + timeValue(rows) + '</small>' : '') + '</div>').join('') + '</div>';
}

function timeEntryList(entries, withProject) {
    const days = {};
    for (const entry of entries) (days[entry.date] ||= []).push(entry);
    const dayLabel = date => new Intl.DateTimeFormat(uiLocale,{weekday:'long', day:'numeric', month:'long', year:'numeric', timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z'));
    return Object.entries(days).map(([date,rows]) => '<section class="time-day"><header><h3>' + dayLabel(date) + '</h3><strong>' + duration(timeTotal(rows)) + '</strong></header><ul>'
        + rows.map(entry => '<li><div class="time-text">' + (entry.title ? esc(entry.title) : '<span class="muted">Fără descriere</span>')
            + (withProject ? '<a class="small" data-nav href="' + href('time',entry.project) + '">' + esc(projectOf(entry).title) + '</a>' : '') + (entry.billable === '1' ? '' : ' <span class="badge optional">Nefacturabil</span>') + '</div>'
            + (entry.running ? '<span class="time-length"><i class="live-dot"></i> în curs</span>'
                : '<span class="time-length">' + duration(entryMinutes(entry)) + '</span><button type="button" class="text-button" data-time="edit" data-id="' + esc(entry.id) + '" aria-label="Modifică intervalul">✎</button>'
                    + '<button type="button" class="text-button" data-time="delete" data-id="' + esc(entry.id) + '" aria-label="Șterge intervalul">✕</button>') + '</li>').join('') + '</ul></section>').join('');
}

function budgetBar(project, minutes) {
    if (!Number(project.budget)) return '';
    const used = minutes / 60 / Number(project.budget) * 100;
    return '<div class="time-budget"><progress class="bar" max="100" value="' + Math.min(100,used) + '"></progress><span class="small' + (used > 100 ? ' overdue-text' : ' muted') + '">' + Math.round(used) + '% din ' + esc(Number(project.budget)) + ' ore</span></div>';
}

function projectCard(project) {
    const entries = timeEntries(project.id);
    const running = runningEntries().some(entry => entry.project === project.id);
    const month = timeTotal(entries.filter(entry => monthOf(entry.date) === monthOf(data.today)));
    const used = Number(project.budget) ? timeTotal(entries) / 60 / Number(project.budget) * 100 : 0;
    return '<li class="project-row' + (running ? ' is-running' : '') + (project.archived === '1' ? ' is-archived' : '') + '">'
        + (running ? '<span class="row-live" title="Cronometrul merge"><i class="live-dot"></i></span>' : project.archived === '1' ? '<span class="row-live" aria-hidden="true">·</span>'
            : '<button type="button" class="round-play" data-time="start" data-project="' + esc(project.id) + '" aria-label="Pornește cronometrul pentru ' + esc(project.title) + '">▶</button>')
        + '<div class="row-name"><a data-nav href="' + href('time',project.id) + '">' + esc(project.title) + '</a><small>' + (project.rate ? format(Number(project.rate)) + ' ' + esc(project.currency || 'EUR') + ' / oră' : 'fără tarif')
            + (!project.client && project.share ? ' · 🔗 raport' : '') + '</small></div>'
        + '<div class="row-num"><strong>' + (month ? duration(month) : '—') + '</strong><small>' + (timeValue(entries.filter(entry => monthOf(entry.date) === monthOf(data.today))) || 'luna aceasta') + '</small></div>'
        + '<div class="row-num"><strong>' + duration(timeTotal(entries)) + '</strong><small>' + (timeValue(entries) || 'total') + '</small></div>'
        + '<div class="row-budget">' + (used ? '<progress class="bar" max="100" value="' + Math.min(100,used) + '"></progress><small class="' + (used > 100 ? 'overdue-text' : '') + '">' + Math.round(used) + '% din ' + esc(Number(project.budget)) + 'h</small>' : '') + '</div>'
        + '<button type="button" class="icon-button" data-time="project" data-id="' + esc(project.id) + '" aria-label="Modifică ' + esc(project.title) + '" title="Modifică proiectul">✎</button></li>';
}

// Budgets and the client's report on one line: the project's budget, the client's (all projects), the report link.
function projectOverview(project, entries) {
    const parts = [];
    if (Number(project.budget)) parts.push('<div class="overview-item"><span>Buget proiect</span>' + budgetBar(project,timeTotal(entries)) + '</div>');
    if (project.client && clientBudget(project.client)) parts.push('<div class="overview-item"><span>Buget client · toate proiectele</span>' + clientBudgetBar(project.client) + '</div>');
    if (!project.client) return (parts.length ? '<section class="card project-overview">' + parts.join('') + '</section>' : '') + shareCard(project);
    const settings = clientReportOf(project.client);
    parts.push('<div class="overview-item overview-report"><span>Raport pentru ' + esc(timeClient(project)) + '</span><div class="overview-actions">'
        + (settings?.share ? '<span class="badge success">Activ</span> ' : '<small class="muted">un link pentru toate proiectele</small>')
        + '<button type="button" class="small-button" data-client-report="' + esc(project.client) + '">🔗 ' + (settings?.share ? 'Linkul' : 'Raport și buget') + '</button></div></div>');
    return '<section class="card project-overview">' + parts.join('') + '</section>'
        + (project.share ? '<p class="form-help old-link">Proiectul are și un link vechi, doar al lui, încă activ. <button type="button" class="text-button danger-text" data-time="share" data-mode="off">Oprește linkul vechi</button></p><p role="alert"></p>' : '');
}

function shareCard(project) {
    // A project with a client is shared through the client's report; an older link of the project itself still works until stopped.
    if (project.client) {
        const settings = clientReportOf(project.client);
        return '<section class="card share-card' + (settings?.share ? ' is-shared' : '') + '"><header class="card-head"><h2>Raport live pentru client</h2>' + (settings?.share ? '<span class="badge success">Activ</span>' : '') + '</header>'
            + '<p>Raportul se trimite pe client: <strong>' + esc(timeClient(project)) + '</strong> primește un singur link cu toate proiectele lui, inclusiv acesta.</p>'
            + '<div class="actions"><button type="button" class="primary" data-client-report="' + esc(project.client) + '">🔗 Raportul clientului</button></div>'
            + (project.share ? '<p class="form-help">Acest proiect are și un link vechi, doar al lui, încă activ (' + esc(reportLink(project)) + '). <button type="button" class="text-button danger-text" data-time="share" data-mode="off">Oprește linkul vechi</button></p>' : '')
            + '<p role="alert"></p></section>';
    }
    if (!project.share) {
        return '<section class="card share-card"><h2>Raport live pentru client</h2><p>Creează un link unic pe care îl trimiți clientului. Vede orele pe acest proiect, actualizate în timp real, fără cont și fără parolă.</p>'
            + '<div class="actions"><button type="button" class="primary" data-time="share" data-mode="on">🔗 Creează linkul</button></div><p role="alert"></p></section>';
    }
    const visible = ['orele și descrierile', project.show_invoices === '1' && project.client ? 'toate facturile emise către ' + timeClient(project) : '', project.show_amounts === '1' && project.rate ? 'tariful și valoarea orelor' : '',
        project.show_budget === '1' && project.budget ? 'bugetul de ore' : ''].filter(Boolean).join(', ');
    return '<section class="card share-card is-shared"><header class="card-head"><h2>Raport live pentru client</h2>' + '<span class="badge success">Activ din ' + esc(shortDate(project.shared_at)) + '</span></header>'
        + '<div class="share-link"><input id="share-url" readonly value="' + esc(reportLink(project)) + '" aria-label="Linkul raportului"><button type="button" class="primary" data-time="copy">Copiază</button>'
        + '<a class="secondary" href="' + esc(reportLink(project)) + '" target="_blank" rel="noopener">Deschide ↗</a></div>'
        + '<p class="form-help">Oricine are linkul vede: ' + esc(visible) + '. Se deschide în ' + (project.language === 'Engleză' ? 'engleză' : 'română') + (project.language_switch === '1' ? ', iar clientul poate schimba limba din pagină' : '') + '. Alegi limba și ce apare din „Modifică proiectul”.</p>'
        + '<div class="actions"><button type="button" class="text-button" data-time="share" data-mode="renew">↻ Înlocuiește linkul</button><button type="button" class="text-button danger-text" data-time="share" data-mode="off">Oprește partajarea</button></div><p role="alert"></p></section>';
}

// Requests the client sent from the live report: the newest first, open ones on top.
const REQUEST_LABELS = {idea:'💡 O idee nouă', hours:'⏱ Mai multe ore', fix:'🛠 Ceva de reparat', call:'📅 O discuție', service:'✨ Un serviciu', feedback:'💬 Feedback'};
const ratingStars = rating => Number(rating) ? '★'.repeat(Number(rating)) + '☆'.repeat(5 - Number(rating)) : '';
function projectRequests(project) {
    const requests = data.rows.filter(row => row.kind === 'requests' && row.project === project.id).sort((a,b) => (a.status === 'Nouă' ? 0 : 1) - (b.status === 'Nouă' ? 0 : 1) || String(b.date).localeCompare(String(a.date)));
    if (!requests.length) return '';
    return '<section class="card" id="requests"><header class="card-head"><h2>Cereri de la client</h2><span class="muted small">Trimise din raportul live</span></header><ul class="request-list">'
        + requests.map(item => '<li class="' + (item.status === 'Nouă' ? 'is-new' : 'is-done') + '"><p><strong>' + esc(REQUEST_LABELS[item.type] || item.title) + (item.service ? ': ' + esc(item.service) : '') + '</strong>'
            + (item.rating ? ' <span class="request-stars" title="' + item.rating + ' din 5">' + ratingStars(item.rating) + '</span>' : '') + ' <span class="muted small">'
            + esc([item.name, shortDate(item.date) + ' ' + String(item.date).slice(0,4)].filter(Boolean).join(' · ')) + '</span></p>' + (item.message ? '<p class="request-message">' + esc(item.message).replace(/\n/g,'<br>') + '</p>' : '')
            + '<div class="actions">' + (item.email ? '<a class="secondary small-button" href="mailto:' + esc(item.email) + '?subject=' + encodeURIComponent('Re: ' + project.title) + '">✉ Răspunde la ' + esc(item.email) + '</a>' : '')
            + (item.status === 'Nouă' ? '<button type="button" class="small-button" data-request-done="' + esc(item.id) + '">✓ Rezolvată</button>' : '<span class="muted small">✓ Rezolvată</span> <button type="button" class="text-button small-button" data-request-done="' + esc(item.id) + '" data-undo="1">Redeschide</button>')
            + '</div></li>').join('') + '</ul></section>';
}

function timePage(id) {
    const projects = timeProjects();
    const project = projects.find(item => item.id === id);
    if (id && !project) return '<h1>Proiectul nu există</h1><p><a data-nav href="' + href('time') + '">← Timp lucrat</a></p>';
    if (project) {
        const entries = timeEntries(project.id);
        return '<a class="back" data-nav href="' + href('time') + '">← Timp lucrat</a><header class="page-head"><div><h1>' + esc(project.title) + '</h1><p class="muted">'
            + [timeClient(project) ? '<a data-nav href="' + href('clients',project.client) + '">' + esc(timeClient(project)) + '</a>' : 'Fără client', Number(project.rate) ? format(project.rate) + ' ' + esc(project.currency) + ' / oră' : ''].filter(Boolean).join(' · ')
            + (project.archived === '1' ? ' ' + badge('Arhivat') : '') + '</p></div><div class="actions"><button type="button" data-time="project" data-id="' + esc(project.id) + '">✎ Modifică proiectul</button>'
            + '<button type="button" data-time="add" data-project="' + esc(project.id) + '">＋ Interval manual</button></div></header>'
            + timerCard(project) + timeMetrics(entries) + projectOverview(project, entries)
            + projectRequests(project)
            + '<section class="card"><header class="card-head"><h2>Ore lucrate</h2>' + timeViewSwitch() + '</header>' + (timeView === 'table' ? timesheet(project.id) : timeEntryList(entries,false) || '<p class="muted">Pornește cronometrul sau adaugă un interval manual.</p>') + '</section>'
            + '<button type="button" class="text-button danger-text" data-time="project-delete" data-id="' + esc(project.id) + '">Șterge proiectul</button>';
    }
    const entries = timeEntries();
    const active = projects.filter(item => item.archived !== '1'), archived = projects.filter(item => item.archived === '1');
    return '<header class="page-head"><div><h1>Timp lucrat</h1><p class="muted">Proiectele, pe clienți. Un raport live pentru fiecare client.</p></div><div class="actions">'
        + (active.length > 1 ? '<label class="check parallel-switch"><input type="checkbox" data-time-parallel' + (data.timeParallel ? ' checked' : '') + '> Cronometre în paralel</label>' : '')
        + (projects.some(item => Number(item.rate)) ? '<label class="time-currency"><span>Valori în</span><select data-time-currency><option value="">moneda proiectelor</option>' + timeCurrencies().map(currency => '<option' + (currency === timeCurrency ? ' selected' : '') + '>' + esc(currency) + '</option>').join('') + '</select></label>' : '')
        + (active.length ? '<button type="button" data-time="add">＋ Interval manual</button>' : '') + '<button type="button" class="' + (active.length ? '' : 'primary') + '" data-time="project">＋ Proiect</button></div></header>'
        + (!projects.length ? '<section class="card empty"><h2>Adaugă primul proiect</h2><p class="muted">Alege clientul și, dacă vrei, tariful pe oră. Apoi pornești cronometrul dintr-un click și îi trimiți clientului un link cu orele lucrate și facturile lui.</p><button type="button" class="primary" data-time="project">＋ Proiect</button></section>' : '')
        + timerCard() + (projects.length ? timeMetrics(entries) : '')
        + (active.length ? projectGroups(active) : '')
        + (archived.length ? '<details class="todo-more archived-projects"><summary>Proiecte arhivate (' + archived.length + ')</summary><ul class="project-rows card">' + archived.map(projectCard).join('') + '</ul></details>' : '')
        + (projects.length ? '<section class="card"><header class="card-head"><h2>' + (timeView === 'table' ? 'Pontaj' : 'Intervale recente') + '</h2>' + timeViewSwitch() + '</header>'
            + (timeView === 'table' ? timesheet() : entries.length ? timeEntryList(entries.slice(0,30),true) : '<p class="muted">Pornește cronometrul sau adaugă un interval manual.</p>') + '</section>' : '');
}

function timeDialog(title, content, submit, work) {
    const dialog = openDialog(title,'<form>' + content + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions"><button type="button" class="dialog-cancel">Anulează</button><button class="primary">' + submit + '</button></div></form>');
    const form = q('form',dialog);
    q('.dialog-cancel',dialog).onclick = () => { if (!form.dataset.pending) dialog.close(); };
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => { await work(values(form)); dialog.close(); });
    };
    return form;
}

async function refreshTime(id) {
    data = await api('data');
    if (id !== undefined) history.pushState(null,'',href('time',id));
    render();
}

function projectDialog(project = {}) {
    const isNew = !project.id;
    const check = (key, label, on) => '<label class="check"><input type="checkbox" name="' + key + '" value="1"' + (on ? ' checked' : '') + '> ' + label + '</label>';
    const form = timeDialog(isNew ? 'Proiect nou' : 'Modifică proiectul','<div class="fields">' + field('title','Nume proiect',project.title,'text',true) + searchPicker('client','Client','clients',project.client || '')
        + field('rate','Tarif pe oră · Opțional',project.rate) + currencyInput(project.currency || 'EUR') + field('budget','Buget de ore · Opțional',project.budget)
        + '<label class="field" data-own-report><span>Limba raportului</span><select name="language">' + ['Română','Engleză'].map(item => '<option' + (item === project.language ? ' selected' : '') + '>' + item + '</option>').join('') + '</select></label></div>'
        + '<p class="form-help" data-client-report-note hidden>Raportul pentru client se setează pe client: un singur link cu toate proiectele lui, din „🔗 Raport pentru client” de pe pagina Timp lucrat.</p>'
        + '<div class="profile-section" data-own-report><h3>Ce vede clientul în raport</h3><p class="form-help">Orele și descrierile apar mereu. În plus:</p>'
        + check('language_switch','Butonul EN / RO, ca să poată schimba limba. Nebifat: raportul este doar în limba aleasă mai sus',project.language_switch === '1')
        + check('show_invoices','Istoricul facturilor: toate facturile emise către acest client, cu pozițiile și starea plății',isNew || project.show_invoices === '1')
        + check('show_amounts','Tariful și valoarea orelor',project.show_amounts === '1') + check('show_budget','Bugetul de ore și cât s-a folosit',isNew || project.show_budget === '1')
        + check('show_all','Toate proiectele acestui client, nu doar acesta (fiecare cu setările lui pentru tarif și buget)',isNew || project.show_all !== '0')
        + check('show_requests','Butoane prin care clientul îți cere mai mult: o idee nouă, ore în plus, ceva de reparat, o discuție. Primești cererea pe e-mail și în „De făcut”',isNew || project.show_requests !== '0')
        + check('show_services','Și serviciile din catalog (cu preț doar dacă arăți tariful), ca idei de cerut',project.show_services === '1') + '</div>'
        + (isNew ? '' : '<div class="profile-section">' + check('archived','Arhivează proiectul (linkul rămâne activ)',project.archived === '1') + '</div>'),'Salvează',async fields => {
        const result = await api('time-project',{...fields, id:project.id, revision:project.revision});
        await refreshTime(result.record.id);
        toast(isNew ? 'Proiect creat' : 'Proiect salvat');
    });
    // With a client, the report is the client's: this project's own report settings are hidden.
    const ownReport = () => { const withClient = Boolean(form.elements.client.value); form.querySelectorAll('[data-own-report]').forEach(item => { item.hidden = withClient; }); q('[data-client-report-note]',form).hidden = !withClient; };
    form.elements.client.addEventListener('change',ownReport);
    ownReport();
    // A new project takes the report language from the client's country.
    if (isNew) form.elements.client.addEventListener('change',() => {
        const client = data.rows.find(row => row.id === form.elements.client.value);
        if (!client) return;
        form.elements.language.value = (client.country || 'RO') === 'RO' ? 'Română' : 'Engleză';
        form.elements.language.dispatchEvent(new Event('change',{bubbles:true}));
    });
}

const currencyInput = current => '<label class="field"><span>Monedă</span><select name="currency">' + [...new Set([current, ...commonCurrencies, ...currencyCodes])].map(code => '<option' + (code === current ? ' selected' : '') + '>' + esc(code) + '</option>').join('') + '</select></label>';

function entryDialog(entry = {}, projectId = '') {
    const chosen = entry.project || projectId || timeEntries()[0]?.project;
    const projects = timeProjects().filter(item => item.archived !== '1' || item.id === chosen);
    timeDialog(entry.id ? 'Modifică intervalul' : 'Interval manual','<div class="fields"><label class="field"><span>Proiect</span><select name="project" required>'
        + projects.map(item => '<option value="' + esc(item.id) + '"' + (item.id === chosen ? ' selected' : '') + '>' + esc(item.title) + '</option>').join('') + '</select></label>'
        + field('date','Data',entry.date || data.today,'date',true)
        + '<label class="field"><span>Durată</span><input name="duration" required placeholder="1:30, 1.5 sau 45m" value="' + (entry.id ? Math.floor(entry.minutes / 60) + ':' + String(entry.minutes % 60).padStart(2,'0') : '') + '"></label></div>'
        + '<label class="field wide"><span>Ce ai lucrat</span><textarea name="title" rows="2" maxlength="500" placeholder="Clientul vede această descriere în raport">' + esc(entry.title) + '</textarea></label>'
        + '<label class="check"><input type="checkbox" name="billable" value="1"' + (entry.billable === '0' ? '' : ' checked') + '> Facturabil</label>','Salvează',async fields => {
        await api('time-save',{...fields, id:entry.id, revision:entry.revision});
        await refreshTime();
        toast(entry.id ? 'Interval modificat' : 'Interval adăugat');
    });
}

// The description of the running timer is saved as soon as you leave the field, so the live report shows it.
let timerNote = Promise.resolve();
function bindTimePage() {
    bindTimesheet();
    const currency = document.querySelector('[data-time-currency]');
    if (currency) currency.onchange = () => {
        timeCurrency = currency.value;
        try { localStorage.setItem('contur-time-currency', timeCurrency); } catch {}
        render();
    };
    document.querySelectorAll('[data-client-report]').forEach(button => button.onclick = () => clientReportDialog(button.dataset.clientReport));
    document.querySelectorAll('[data-request-done]').forEach(button => button.onclick = async () => {
        button.disabled = true;
        try {
            const {record} = await api('request-done',{id:button.dataset.requestDone, done:!button.dataset.undo});
            data.rows = data.rows.map(row => row.id === record.id ? record : row);
            render();
            toast(button.dataset.undo ? 'Cererea a fost redeschisă' : 'Cerere rezolvată');
        } catch (failure) { button.disabled = false; toast(failure.message,'error'); }
    });
    const parallel = q('[data-time-parallel]');
    if (parallel) parallel.onchange = async () => {
        try {
            data.timeParallel = (await api('time-parallel',{on:parallel.checked})).parallel;
            render();
            toast(data.timeParallel ? 'Poți porni mai multe cronometre deodată' : 'Un singur cronometru odată: cel nou îl oprește pe cel care merge');
        } catch (failure) { parallel.checked = !parallel.checked; toast(failure.message,'error'); }
    };
    // The description of each running timer is saved as soon as you leave its field, so the live report shows it.
    document.querySelectorAll('.timer-note').forEach(note => {
        note.addEventListener('change',() => {
            const row = data.rows.find(item => item.id === note.dataset.running);
            timerNote = timerNote.then(async () => { Object.assign(row,(await api('time-note',{id:row.id, title:note.value})).record); }).catch(failure => toast(failure.message,'error'));
        });
        note.addEventListener('keydown',event => { if (event.key === 'Enter') note.blur(); });
    });
    q('#timer-title')?.addEventListener('keydown',event => { if (event.key === 'Enter') q('.timer-start')?.click(); });
}

async function copyText(input) {
    try { await navigator.clipboard.writeText(input.value); }
    catch { input.select(); if (!document.execCommand('copy')) throw new Error('Selectează linkul și copiază-l manual.'); }
}

app.addEventListener('click',async event => {
    const trigger = event.target.closest('[data-time]');
    if (!trigger || trigger.disabled) return;
    const action = trigger.dataset.time;
    const row = data.rows.find(item => item.id === trigger.dataset.id);
    const project = data.rows.find(item => item.kind === 'projects' && item.id === route().id);
    if (action === 'project') return projectDialog(row || (trigger.dataset.client ? {client:trigger.dataset.client} : undefined));
    if (action === 'add') return entryDialog({},trigger.dataset.project);
    if (action === 'edit') return entryDialog(row);
    trigger.disabled = true;
    try {
        if (action === 'start') {
            const id = trigger.dataset.project || q('#timer-project').value;
            await timerNote;
            await api('time-start',{project:id, title:trigger.dataset.project ? '' : q('#timer-title').value});
            await refreshTime();
            q('#timer-title')?.focus({preventScroll:true});
        }
        if (action === 'stop') {
            const title = q('.timer-note[data-running="' + row.id + '"]')?.value ?? row.title;
            await timerNote;
            const {record:stopped} = await api('time-stop',{id:row.id, title});
            await refreshTime();
            if (stopped.minutes > 600) {
                toast('Cronometrul a mers ' + duration(stopped.minutes) + '. Verifică durata.','error');
                entryDialog(stopped);
            } else toast(duration(stopped.minutes) + ' salvate la ' + projectOf(stopped).title);
        }
        if (action === 'delete' && await confirmAction('Ștergi intervalul?',duration(entryMinutes(row)) + ' din ' + row.date + (row.title ? ' · ' + row.title : '') + '. Dispare și din raportul clientului.','Șterge')) {
            await api('time-delete',{id:row.id});
            await refreshTime();
            toast('Interval șters');
        }
        if (action === 'project-delete') {
            const entries = timeEntries(row.id);
            if (await confirmAction('Ștergi proiectul?','„' + row.title + '” și ' + (entries.length === 1 ? 'un interval' : entries.length + ' intervale') + ' (' + duration(timeTotal(entries)) + ') vor fi șterse definitiv, iar linkul clientului nu va mai funcționa.','Șterge proiectul')) {
                await api('time-project-delete',{id:row.id, revision:row.revision});
                await refreshTime('');
                toast('Proiect șters');
            }
        }
        if (action === 'share') {
            const mode = trigger.dataset.mode;
            if (mode === 'renew' && !await confirmAction('Înlocuiești linkul?','Linkul actual nu va mai funcționa. Va trebui să trimiți clientului linkul nou.','Înlocuiește')) return;
            if (mode === 'off' && !await confirmAction('Oprești partajarea?','Clientul nu va mai putea deschide raportul.','Oprește')) return;
            await api('time-share',{id:project.id, mode});
            await refreshTime();
            toast(mode === 'off' ? 'Partajarea a fost oprită' : 'Linkul este gata de trimis');
        }
        if (action === 'copy') {
            await copyText(q('#share-url'));
            toast('Link copiat');
        }
    } catch (failure) {
        toast(failure.message,'error');
    } finally {
        trigger.disabled = false;
    }
});

if (typeof setInterval === 'function') setInterval(() => {
    if (data) document.querySelectorAll('[data-elapsed]').forEach(item => { item.textContent = stopwatch(elapsedSeconds(item.dataset.elapsed)); });
    if (data) document.querySelectorAll('[data-earned]').forEach(item => { item.textContent = timerMoney(item.dataset.earned,item.dataset.rate,item.dataset.currency); });
},1000);

// ---------- Business card: the PFA's details for when someone asks for the CUI or the IBAN. One tap copies a row. ----------
function cardFields() {
    const p = data.profile;
    const ibans = [...new Set([p.iban, ...String(p.bank_accounts || '').split(/\r?\n/)].map(value => String(value || '').replace(/\s+/g,'').toUpperCase()).filter(Boolean))];
    const address = [p.address, p.city, p.county === 'B' ? 'București' : p.county ? 'jud. ' + p.county : ''].filter(Boolean).join(', ');
    return [
        ['CUI', p.taxid], ['Cod TVA', p.vat_payer === 'Da' && p.taxid ? 'RO' + p.taxid : p.vat], ['Nr. Reg. Com.', p.registration], ['Sediu', address],
        ...ibans.map((iban,index) => [ibans.length > 1 ? 'IBAN ' + (index + 1) : 'IBAN', iban]),
        ['Telefon', p.phone], ['E-mail', p.email], ['Site', p.website],
    ].filter(([,value]) => value).map(([label,value]) => ({label, value:String(value)}));
}
const cardText = () => [data.profile.name, ...cardFields().map(field => field.label + ': ' + field.value)].join('\n');
function cardVcard() {
    const p = data.profile, clean = value => String(value || '').replace(/\\/g,'\\\\').replace(/\n/g,'\\n').replace(/([,;])/g,'\\$1');
    const notes = cardFields().filter(field => !['Sediu','Telefon','E-mail','Site'].includes(field.label)).map(field => field.label + ': ' + field.value).join('\n');
    return ['BEGIN:VCARD','VERSION:3.0','FN:' + clean(p.name),'ORG:' + clean(p.name), p.phone ? 'TEL;TYPE=WORK:' + clean(p.phone) : '', p.email ? 'EMAIL;TYPE=WORK:' + clean(p.email) : '',
        p.website ? 'URL:' + clean(p.website) : '', p.address || p.city ? 'ADR;TYPE=WORK:;;' + clean(p.address) + ';' + clean(p.city) + ';' + clean(p.county) + ';;România' : '', notes ? 'NOTE:' + clean(notes) : '', 'END:VCARD']
        .filter(Boolean).join('\r\n');
}

function businessCard() {
    const p = data.profile, fields = cardFields();
    const shown = field => field.label.startsWith('IBAN') ? field.value.replace(/(.{4})/g,'$1 ').trim() : field.value;
    return '<header class="page-head"><div><p class="eyebrow">Carte de vizită</p><h1>Datele firmei</h1><p class="muted">Atinge un rând ca să-l copiezi, de exemplu când îți cere cineva CUI-ul sau contul.</p></div></header>'
        + '<section class="business-card" aria-label="Carte de vizită"><p class="business-name">' + esc(p.name) + '</p>'
        + (fields.length ? '<dl>' + fields.map((field,index) => '<div><dt>' + esc(field.label) + '</dt><dd><button type="button" class="card-copy" data-card-copy="' + index + '" aria-label="Copiază ' + esc(field.label) + ': ' + esc(field.value) + '">'
            + '<span>' + esc(shown(field)) + '</span><small aria-hidden="true">⧉</small></button></dd></div>').join('') + '</dl>'
            : '<p>Completează CUI-ul, sediul și IBAN-ul în <a data-nav href="' + href('settings') + '">Setări</a>.</p>') + '</section>'
        + '<div class="actions card-actions">' + (fields.length ? '<button type="button" class="primary" data-card="all">⧉ Copiază toate datele</button>'
            + (navigator.share ? '<button type="button" data-card="share">↗ Trimite</button>' : '')
            + '<a class="secondary" download="' + esc(String(p.name || 'firma').replace(/[^\p{L}\p{N}]+/gu,'-')) + '.vcf" href="data:text/vcard;charset=utf-8,' + encodeURIComponent(cardVcard()) + '">⬇ Salvează în contacte</a>' : '')
        + '<a class="secondary" data-nav href="' + href('settings') + '">✎ Modifică datele</a>'
        + (installPrompt ? '<button type="button" data-card="install">📲 Instalează aplicația</button>' : '') + '</div>'
        + '<p class="muted small">Ajungi aici de oriunde cu butonul 🪪 din bara de sus. Pe telefon, instalează aplicația (sau, în browser, „Adaugă pe ecranul principal”): ținând apăsat pe iconiță ajungi direct aici, și merge chiar fără internet.</p>';
}

async function cardCopy(text, label) {
    try { await navigator.clipboard.writeText(text); }
    catch {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.append(area);
        area.select();
        const copied = document.execCommand('copy');
        area.remove();
        if (!copied) return toast('Nu am putut copia. Ține apăsat pe text și copiază-l manual.','error');
    }
    toast(label + ' copiat');
}

app.addEventListener('click',async event => {
    const row = event.target.closest('[data-card-copy]');
    if (row) { const field = cardFields()[Number(row.dataset.cardCopy)]; if (field) cardCopy(field.value,field.label); return; }
    const action = event.target.closest('[data-card]')?.dataset.card;
    if (action === 'all') cardCopy(cardText(),'Datele firmei');
    if (action === 'share') { try { await navigator.share({title:data.profile.name, text:cardText()}); } catch {} }
    if (action === 'install' && installPrompt) { installPrompt.prompt(); installPrompt = null; render(); }
});

// ---------- Trip log (foaie de parcurs): one tap for a usual drive, and the month filled in from the days worked for clients ----------
const tripRows = () => data.rows.filter(row => row.kind === 'trips').sort((a,b) => String(b.date).localeCompare(String(a.date)));
const tripVehicles = () => data.rows.filter(row => row.kind === 'vehicles');
const tripClient = id => data.rows.find(row => row.kind === 'clients' && row.id === id)?.title || '';
const tripNorm = vehicleId => { const value = data.rows.find(row => row.kind === 'vehicles' && row.id === vehicleId)?.consumption; return value ? String(value).replace('.',',') + ' l/100 km' : ''; };
const tripKey = trip => [String(trip.route || '').trim().toLowerCase(), String(trip.title || '').trim().toLowerCase(), trip.client || ''].join('|');

// The usual drives, learned from the ones already recorded: most frequent first.
function tripRoutes() {
    const routes = new Map();
    for (const trip of tripRows()) {
        if (!trip.route) continue;
        const entry = routes.get(tripKey(trip)) || {route:trip.route, title:trip.title, client:trip.client || '', quantity:trip.quantity, vehicle:trip.vehicle, count:0, last:trip.date};
        entry.count++;
        routes.set(tripKey(trip),entry);
    }
    return [...routes.values()].sort((a,b) => b.count - a.count || String(b.last).localeCompare(String(a.last))).slice(0,8);
}

// Drives the month probably had, from what the app already knows. Nothing is saved until the owner picks them.
function tripProposals(month, vehicle) {
    const trips = tripRows();
    const known = new Set(trips.map(trip => trip.date + '|' + String(trip.route || '').trim().toLowerCase()));
    const byClient = new Map();
    [...trips].reverse().forEach(trip => { if (trip.client && trip.route) byClient.set(trip.client,trip); });
    const proposals = new Map(), missing = new Map();
    const propose = (date, trip, source) => {
        const key = date + '|' + String(trip.route).trim().toLowerCase();
        if (date > data.today || known.has(key) || proposals.has(key)) return;
        proposals.set(key,{date, route:trip.route, quantity:String(trip.quantity || ''), title:trip.title, client:trip.client || '', vehicle:vehicle || trip.vehicle, source});
    };
    // Days with hours for a client the owner has driven to before.
    const projects = new Map(data.rows.filter(row => row.kind === 'projects').map(row => [row.id,row]));
    data.rows.filter(row => row.kind === 'time' && !row.running && monthOf(row.date) === month).forEach(entry => {
        const client = projects.get(entry.project)?.client;
        if (!client) return;
        const trip = byClient.get(client);
        if (trip) propose(entry.date,trip,'Ai lucrat pentru ' + tripClient(client));
        else missing.set(client,tripClient(client));
    });
    // Drives repeated on the same weekday last month (at least twice): proposed on the same weekdays.
    const previous = shiftMonth(month,-1), weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
    const repeated = new Map();
    trips.filter(trip => monthOf(trip.date) === previous && trip.route).forEach(trip => {
        const key = weekday(trip.date) + '#' + tripKey(trip);
        repeated.set(key,{trip, day:weekday(trip.date), count:(repeated.get(key)?.count || 0) + 1});
    });
    const days = ['duminică','luni','marți','miercuri','joi','vineri','sâmbătă'];
    for (const {trip, day, count} of repeated.values()) {
        if (count < 2) continue;
        for (let date = month + '-01'; monthOf(date) === month; date = addInvoiceDays(date,1)) {
            if (weekday(date) === day) propose(date,trip,'Drum făcut în fiecare ' + days[day] + ' în ' + monthLabel(previous).split(' ')[0]);
        }
    }
    return {proposals:[...proposals.values()].sort((a,b) => a.date.localeCompare(b.date)), missing:[...missing].map(([id,title]) => ({id, title}))};
}

let tripMonth = '';
function tripsPage() {
    const vehicles = tripVehicles(), trips = tripRows();
    const month = tripMonth || (Number(data.today.slice(8,10)) <= 10 ? shiftMonth(monthOf(data.today),-1) : monthOf(data.today));
    tripMonth = month;
    const lastVehicle = trips[0]?.vehicle || vehicles[0]?.id || '';
    const vehicleName = id => vehicles.find(row => row.id === id)?.title || '';
    const routes = tripRoutes();
    const inMonth = trips.filter(trip => monthOf(trip.date) === month).sort((a,b) => String(a.date).localeCompare(String(b.date)));
    const total = inMonth.reduce((sum,trip) => sum + (Number(trip.quantity) || 0),0);
    const vehicleControl = name => vehicles.length > 1 ? '<label class="field"><span>Vehicul</span><select name="' + name + '">' + vehicles.map(row => '<option value="' + esc(row.id) + '"' + (row.id === lastVehicle ? ' selected' : '') + '>'
        + esc(row.title + (row.registration ? ' · ' + row.registration : '')) + '</option>').join('') + '</select></label>' : '<input type="hidden" name="' + name + '" value="' + esc(lastVehicle) + '">';
    const helper = data.scout?.hasKey && !featureOff('scout') ? '<button type="button" data-chat-with="trips vehicles clients" data-chat-draft="Am fost cu mașina la …, pe …. Adaugă drumurile în foaia de parcurs.">💬 Spune-i asistentului unde ai fost</button>' : '';
    const norm = Number(String(vehicles.find(row => row.id === lastVehicle)?.consumption || '').replace(',','.')) || 0;
    const rules = '<details class="card trip-rules no-print"' + (trips.length ? '' : ' open') + '><summary><h2>Sunt obligatorii foile de parcurs?</h2></summary>'
        + '<p>Nu în general. Ele contează pentru <strong>cât din cheltuielile cu mașina deduci</strong> (carburant, revizii, asigurare, rovinietă, leasing):</p><ul>'
        + '<li><strong>50% deductibil, fără foi de parcurs</strong>: autoturismul (cel mult 3,5 tone și 9 locuri) e folosit și în scop personal. Este situația cea mai des întâlnită.</li>'
        + '<li><strong>100% deductibil, cu foi de parcurs</strong>: mașina e folosită <em>exclusiv</em> pentru activitate, iar foaia de parcurs o dovedește: data, traseul, scopul, km și consumul normat pentru fiecare drum. Un singur drum personal (concediu, cumpărături) contrazice folosirea exclusivă.</li>'
        + '<li><strong>Integral, fără limita de 50%</strong>, prin excepție: vehicule folosite pentru intervenții, pază, curierat, transport de persoane cu plată, închiriere, școli de șoferi sau de agenți de vânzări. Și aici foaia de parcurs ajută la control.</li></ul>'
        + '<p>Dacă mașina e pe numele tău, o dai PFA-ului printr-un <a data-nav href="' + href('tutorials','km') + '">contract de comodat</a>; fără el, cheltuielile nu țin de PFA. Chiar și la 50%, o foaie de parcurs ținută ușor arată la un control că drumurile au fost pentru activitate.</p>'
        + '<p class="form-help">Pe scurt, după Codul fiscal (limitarea de 50% pentru vehiculele care nu sunt folosite exclusiv în activitate, aplicată și PFA). Regulile se schimbă: confirmă cu contabilul pentru situația ta.</p></details>';
    return '<header class="page-head"><div><p class="eyebrow">Evidență · mașină</p><h1>Foaie de parcurs</h1><p class="muted">Un drum obișnuit se adaugă dintr-o atingere; luna se completează din zilele în care ai lucrat pentru clienți. Tu alegi ce rămâne.</p></div>'
        + '<div class="actions">' + helper + '<a class="secondary" data-nav href="' + href('trips','new') + '">＋ Formular complet</a></div></header>'
        + (!vehicles.length ? '<section class="card"><h2>Adaugă întâi mașina</h2><p>Foaia de parcurs se ține pe vehicul. Dacă mașina e pe numele tău, alege tipul „Comodat” și trece consumul normat: se completează singur la fiecare drum.</p>'
            + '<a class="primary" data-nav href="' + newRecord('vehicles',{type:'Comodat'}) + '">＋ Adaugă mașina</a></section>' + rules
        : '<section class="card no-print" id="trip-quick"><h2>Drum nou</h2>'
            + (routes.length ? '<p class="form-help">Drumurile tale obișnuite: atinge unul, verifică data și salvează.</p><div class="chat-starters trip-routes">' + routes.map((route,index) => '<button type="button" class="chip" data-trip-route="' + index + '">'
                + esc(route.route) + ' <span>' + esc(route.quantity || '?') + ' km</span></button>').join('') + '</div>' : '<p class="form-help">După primele drumuri, cele obișnuite apar aici ca scurtături.</p>')
            + '<form id="trip-form"><div class="fields">' + vehicleControl('vehicle')
            + '<label class="field"><span>Data</span><input name="date" type="date" required value="' + esc(data.today) + '"></label>'
            + '<label class="field"><span>Traseu</span><input name="route" required list="trip-route-list" placeholder="Ex.: Cluj-Napoca → Turda → Cluj-Napoca"></label>'
            + '<label class="field"><span>Kilometri</span><input name="quantity" type="number" min="1" max="5000" step="1" required inputmode="numeric"></label>'
            + '<label class="field"><span>Scop</span><input name="title" required placeholder="Ex.: Întâlnire la client"></label>'
            + related('client','Client · Opțional','clients','')
            + '</div><datalist id="trip-route-list">' + [...new Set(trips.map(trip => trip.route).filter(Boolean))].slice(0,40).map(route => '<option value="' + esc(route) + '">').join('') + '</datalist>'
            + '<label class="check"><input type="checkbox" name="round"> ↔ Dus-întors: dublează km și adaugă întoarcerea la traseu</label>'
            + '<div class="actions"><button class="primary">Salvează drumul</button></div><p role="alert"></p></form></section>'
        + '<section class="card no-print" id="trip-auto"><h2>Completează luna</h2><p class="form-help">Propun drumuri din zilele cu ore lucrate pentru clienții la care ai mai fost și din drumurile repetate săptămânal luna trecută. Bifează-le pe cele făcute.</p>'
            + '<form id="trip-auto-form"><div class="fields"><label class="field"><span>Luna</span><input name="month" type="month" required value="' + esc(month) + '" max="' + esc(monthOf(data.today)) + '"></label>'
            + vehicleControl('auto_vehicle') + '</div><div class="actions"><button class="secondary">⌕ Propune drumurile</button></div></form><div id="trip-proposals"></div></section>' + rules)
        + '<section class="card" id="trip-sheet"><header class="card-head"><h2>Foaia pentru ' + esc(monthLabel(month)) + '</h2><span class="muted">' + inMonth.length + ' drumuri · ' + total.toLocaleString('ro-RO') + ' km'
            + (norm && total ? ' · ≈ ' + Math.round(total * norm / 100).toLocaleString('ro-RO') + ' l carburant justificați' : '') + '</span></header>'
        + (inMonth.length ? '<div class="table-wrap"><table class="records-table"><thead><tr><th>Data</th><th>Traseu</th><th>Scop</th><th>Km</th>' + (vehicles.length > 1 ? '<th>Vehicul</th>' : '') + '<th>Normă</th></tr></thead><tbody>'
            + inMonth.map(trip => '<tr><td data-label="Data"><a data-nav href="' + href('trips',trip.id) + '">' + esc(shortDate(trip.date)) + '</a></td><td data-label="Traseu">' + esc(trip.route) + '</td><td data-label="Scop">' + esc(trip.title)
                + (trip.client ? ' <span class="muted small">· ' + esc(tripClient(trip.client)) + '</span>' : '') + '</td><td data-label="Km">' + esc(trip.quantity) + '</td>' + (vehicles.length > 1 ? '<td data-label="Vehicul">' + esc(vehicleName(trip.vehicle)) + '</td>' : '')
                + '<td data-label="Normă">' + esc(trip.reference) + '</td></tr>').join('') + '</tbody></table></div>'
            + '<div class="actions no-print"><button type="button" data-action="print">⎙ Tipărește foaia lunii</button></div>'
            : '<p class="muted">Niciun drum în această lună.</p>')
        + odometerBlock(month, vehicles, inMonth)
        + '<p class="field-help no-print">Alege altă lună din „Completează luna”.</p></section>';
}

// Odometer at the start and end of the month, per vehicle: the km driven against the km in the trip log.
function odometerBlock(month, vehicles, inMonth) {
    if (!vehicles.length) return '';
    const readings = data.odometer || {};
    const number = value => Number(value).toLocaleString('ro-RO');
    return '<div class="odometers">' + vehicles.map(vehicle => {
        const reading = readings[vehicle.id]?.[month] || {}, previous = readings[vehicle.id]?.[shiftMonth(month,-1)]?.end || '';
        const recorded = inMonth.filter(trip => trip.vehicle === vehicle.id || (vehicles.length === 1 && !trip.vehicle)).reduce((sum,trip) => sum + (Number(trip.quantity) || 0),0);
        const start = reading.start || previous, driven = reading.end && start ? Number(reading.end) - Number(start) : null;
        const gap = driven === null ? null : driven - recorded;
        const verdict = driven === null ? '<span class="muted">Trece km de la bord de la începutul și sfârșitul lunii ca să vezi dacă foaia acoperă toate drumurile.</span>'
            : Math.abs(gap) <= Math.max(5, driven * 0.02) ? '✓ Ai condus ' + number(driven) + ' km, iar foaia are ' + number(recorded) + ' km: se potrivesc.'
            : gap > 0 ? '<strong>⚠ ' + number(gap) + ' km nu sunt în foaia de parcurs</strong> (ai condus ' + number(driven) + ' km, foaia are ' + number(recorded) + ' km). Dacă au fost drumuri pentru activitate, adaugă-le; dacă au fost personale, mașina nu e folosită exclusiv pentru activitate, iar cheltuielile se deduc 50%.'
            : '<strong>⚠ Foaia are cu ' + number(-gap) + ' km mai mult decât ai condus</strong> (' + number(recorded) + ' km în foaie, ' + number(driven) + ' km la bord). Verifică kilometrii drumurilor sau kilometrajul.';
        return '<form class="odometer-form" data-vehicle="' + esc(vehicle.id) + '"><p class="odometer-title"><strong>Kilometraj la bord' + (vehicles.length > 1 ? ' · ' + esc(vehicle.title) : '') + '</strong></p><div class="fields">'
            + '<label class="field"><span>La început de lună</span><input name="start" inputmode="numeric" value="' + esc(reading.start || '') + '" placeholder="' + esc(previous || 'ex. 154230') + '"></label>'
            + '<label class="field"><span>La sfârșit de lună</span><input name="end" inputmode="numeric" value="' + esc(reading.end || '') + '" placeholder="ex. 155010"></label></div>'
            + '<p class="odometer-verdict' + (gap !== null && Math.abs(gap) > Math.max(5, driven * 0.02) ? ' warn' : '') + '" aria-live="polite">' + verdict + '</p><p role="alert"></p></form>';
    }).join('') + '</div>';
}

function bindTripsPage() {
    const form = q('#trip-form'), auto = q('#trip-auto-form');
    // Saved when leaving a field; the verdict is computed again.
    document.querySelectorAll('.odometer-form').forEach(odometer => {
        odometer.onsubmit = event => event.preventDefault();
        odometer.addEventListener('change',async () => {
            const start = odometer.elements.start.value || (odometer.elements.start.placeholder.match(/^\d+$/) ? odometer.elements.start.placeholder : '');
            try {
                data.odometer = (await api('odometer',{vehicle:odometer.dataset.vehicle, month:tripMonth, start, end:odometer.elements.end.value})).odometer;
                const focused = document.activeElement?.name, vehicle = odometer.dataset.vehicle;
                render();
                if (focused) q('.odometer-form[data-vehicle="' + vehicle + '"] [name=' + focused + ']')?.focus();
            } catch (failure) { q('[role=alert]',odometer).textContent = failure.message; }
        });
    });
    const routes = tripRoutes();
    q('#trip-quick')?.addEventListener('click',event => {
        const chip = event.target.closest('[data-trip-route]');
        if (!chip) return;
        const route = routes[Number(chip.dataset.tripRoute)];
        form.elements.route.value = route.route;
        form.elements.quantity.value = route.quantity || '';
        form.elements.title.value = route.title || '';
        form.elements.round.checked = false;
        if (route.client) setPicker(form.elements.client,route.client,tripClient(route.client));
        if (route.vehicle && form.elements.vehicle.tagName === 'SELECT') form.elements.vehicle.value = route.vehicle;
        form.querySelectorAll('[data-trip-route]').forEach(other => other.setAttribute('aria-pressed',String(other === chip)));
        form.elements.date.focus();
    });
    if (form) form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => {
            const fields = values(form);
            const round = form.elements.round.checked;
            const start = fields.route.split('→')[0].trim();
            const record = {kind:'trips', vehicle:fields.vehicle, date:fields.date, title:fields.title, client:fields.client || '', reference:tripNorm(fields.vehicle),
                route:round && start ? fields.route.trim() + ' → ' + start : fields.route.trim(), quantity:String(round ? Number(fields.quantity) * 2 : Number(fields.quantity))};
            const result = await api('save',record);
            data.rows.push(result.record);
            tripMonth = monthOf(record.date);
            render();
            toast('Drum salvat: ' + record.quantity + ' km');
        });
    };
    if (auto) auto.onsubmit = event => {
        event.preventDefault();
        const month = auto.elements.month.value, vehicle = auto.elements.auto_vehicle.value;
        const {proposals, missing} = tripProposals(month,vehicle);
        tripProposalsShown = proposals;
        q('#trip-proposals').innerHTML = (proposals.length ? '<form id="trip-pick"><ul class="trip-proposals">' + proposals.map((trip,index) => '<li><label class="check"><input type="checkbox" name="pick" value="' + index + '" checked> <strong>'
                + esc(shortDate(trip.date)) + '</strong> · ' + esc(trip.route) + ' · ' + esc(trip.title) + '</label><label class="trip-km"><span class="visually-hidden">Kilometri</span><input name="km-' + index + '" type="number" min="1" max="5000" value="' + esc(trip.quantity) + '"> km</label>'
                + '<small class="muted">' + esc(trip.source) + '</small></li>').join('') + '</ul><div class="actions"><button class="primary">＋ Adaugă drumurile bifate</button></div><p role="alert"></p></form>'
            : '<p class="muted">Nimic de propus pentru ' + esc(monthLabel(month)) + '. Adaugă drumurile de mai sus; cele obișnuite vor fi propuse de acum.</p>')
            + (missing.length ? '<p class="form-help">Ai lucrat și pentru ' + missing.map(client => '<strong>' + esc(client.title) + '</strong>').join(', ') + ', dar nu am un drum la ei. Dacă ai fost cu mașina, adaugă unul o dată (cu clientul ales) și îl propun automat.</p>' : '');
        const pick = q('#trip-pick');
        if (pick) pick.onsubmit = async submit => {
            submit.preventDefault();
            await submitForm(pick,async () => {
                const chosen = [...pick.querySelectorAll('[name=pick]:checked')].map(input => Number(input.value));
                if (!chosen.length) throw new Error('Bifează cel puțin un drum.');
                for (const index of chosen) {
                    const trip = tripProposalsShown[index];
                    const result = await api('save',{kind:'trips', vehicle:trip.vehicle, date:trip.date, title:trip.title, client:trip.client, route:trip.route,
                        quantity:String(pick.elements['km-' + index].value || trip.quantity), reference:tripNorm(trip.vehicle)});
                    data.rows.push(result.record);
                }
                tripMonth = month;
                render();
                toast(chosen.length === 1 ? 'Un drum adăugat' : chosen.length + ' drumuri adăugate');
            });
        };
    };
}
let tripProposalsShown = [];

// ---------- Reminders from invoice lines: chosen by hand, or proposed when a line looks like it comes back ----------
// No AI: words and units on the line (domains, hosting, licences, subscriptions, "anual", "lună"), and the history of the same line for the same client.
const REMINDER_LEADS = {'Lunar':5, 'La 3 luni':7, 'La 6 luni':14, 'Anual':14};
const REMINDER_MONTHS = {'Lunar':1, 'La 3 luni':3, 'La 6 luni':6, 'Anual':12};
const REMINDER_HINTS = [
    [/\b[a-z0-9][a-z0-9-]*\.(ro|com|net|org|eu|io|dev|app|info|biz|shop|online|store|co|md)\b/i, 'Anual', 'pare un domeniu'],
    [/domeni|domain/i, 'Anual', 'domeniu'],
    [/\bssl\b|certificat/i, 'Anual', 'certificat SSL'],
    [/g[aă]zduire|hosting/i, '', 'găzduire'],
    [/licen[țţt][aăe]|licen[cs]e/i, '', 'licență'],
    [/abonament|subscription/i, '', 'abonament'],
    [/mentenan[țţt]|maintenance|retainer/i, '', 'mentenanță'],
    [/re[îi]nnoire|renewal|prelungire/i, '', 'reînnoire'],
];
const reminderPeriodIn = (text, unit) => {
    const words = lookupNormalize(text), measure = lookupNormalize(unit);
    if (/\b(anual|annual|yearly|per year|pe an|12 luni|12 months)\b/.test(words) || /\b(an|ani|year|years)\b/.test(measure)) return 'Anual';
    if (/\b(semestr\w*|6 luni|6 months)\b/.test(words)) return 'La 6 luni';
    if (/\b(trimestr\w*|quarter\w*|3 luni|3 months)\b/.test(words)) return 'La 3 luni';
    if (/\b(lunar|monthly|per month|pe luna)\b/.test(words) || /\b(luna|luni|month|months)\b/.test(measure)) return 'Lunar';
    return '';
};
const sameLine = (a, b) => lookupNormalize(a) === lookupNormalize(b);

function nextInvoiceDate(date, repeat) {
    const month = shiftMonth(date.slice(0,7),REMINDER_MONTHS[repeat] || 12), last = monthEnd(month);
    return month + '-' + String(Math.min(Number(date.slice(8,10)),Number(last.slice(8,10)))).padStart(2,'0');
}

// For each line of an issued invoice: proposed or not, the repetition and why, and whether a reminder already covers it.
function reminderLines(invoice) {
    const reminders = data.rows.filter(row => row.kind === 'reminders' && row.status !== 'Finalizat');
    const earlier = issuedInvoices().filter(row => row.client === invoice.client && row.id !== invoice.id && row.date < invoice.date && Number(row.total) > 0);
    return (invoice.lines || []).map((line, index) => {
        const text = [line.title, line.title_en, line.description].filter(Boolean).join(' ');
        const hint = REMINDER_HINTS.find(([pattern]) => pattern.test(text));
        // The same line billed before: the gap gives the rhythm.
        const before = earlier.filter(row => (row.lines || []).some(item => sameLine(item.title,line.title))).sort((a,b) => b.date.localeCompare(a.date))[0];
        const gap = before ? daysBetween(before.date,invoice.date) : 0;
        const rhythm = gap >= 23 && gap <= 38 ? 'Lunar' : gap >= 76 && gap <= 106 ? 'La 3 luni' : gap >= 160 && gap <= 205 ? 'La 6 luni' : gap >= 335 && gap <= 395 ? 'Anual' : '';
        const repeat = rhythm || reminderPeriodIn(text,line.unit) || hint?.[1] || 'Anual';
        const covered = reminders.find(row => (row.invoice === invoice.id && (!row.lines || row.lines.split(',').includes(String(index))))
            || (row.client === invoice.client && lookupNormalize(row.title).includes(lookupNormalize(line.title))));
        const reason = rhythm ? 'ai facturat-o și pe ' + shortDate(before.date) + ' ' + before.date.slice(0,4) : hint ? hint[2] + (reminderPeriodIn(text,line.unit) ? ', ' + reminderPeriodIn(text,line.unit).toLowerCase() : '') : '';
        return {index, line, repeat, reason, suggested:Boolean(rhythm || hint) && !covered, covered, date:nextInvoiceDate(invoice.date,repeat)};
    });
}

const reminderCardShown = invoice => invoice.status === 'Emisă' && dateValid(invoice.date) && Number(invoice.total) > 0 && !invoice.correction && !pageOff('reminders') && (invoice.lines || []).length > 0;

function invoiceRemindersCard(invoice) {
    if (!reminderCardShown(invoice)) return '';
    const lines = reminderLines(invoice), proposed = lines.filter(item => item.suggested), asked = proposed.length && !(data.todoDone || {})['suggest:' + invoice.id];
    const option = (value, current) => '<option' + (value === current ? ' selected' : '') + '>' + value + '</option>';
    return '<section class="card reminder-card' + (asked ? ' is-asking' : '') + '" id="reminder-card"><header class="card-head"><h2>⏰ Mementouri din această factură</h2></header>'
        + '<p class="form-help">' + (asked ? '<strong>' + (proposed.length === 1 ? 'O linie pare să se repete' : proposed.length + ' linii par să se repete') + '.</strong> Vrei să-ți amintesc când trebuie facturate din nou? Le-am bifat; schimbă ce nu se potrivește.'
            : 'Bifează liniile pe care le vei factura din nou (reînnoiri, abonamente) și primești un memento la timp, cu factura pregătită doar cu ele.') + '</p>'
        + '<form id="reminder-lines"><ul class="reminder-lines">' + lines.map(item => '<li' + (item.covered ? ' class="is-covered"' : '') + '><label class="check"><input type="checkbox" name="pick" value="' + item.index + '"'
            + (item.suggested && asked ? ' checked' : '') + (item.covered ? ' disabled' : '') + '> <span><strong>' + esc(item.line.title) + '</strong><small class="muted">'
            + esc([format(item.line.price) + ' ' + invoice.currency + (item.line.unit ? ' / ' + item.line.unit : ''), item.covered ? 'are deja memento' : item.reason].filter(Boolean).join(' · ')) + '</small></span></label>'
            + (item.covered ? '<a class="small" data-nav href="' + href('reminders',item.covered.id) + '">Vezi mementoul</a>'
                : '<label class="visually-hidden" for="repeat-' + item.index + '">Repetare</label><select id="repeat-' + item.index + '" name="repeat-' + item.index + '">' + Object.keys(REMINDER_MONTHS).map(value => option(value,item.repeat)).join('') + '</select>'
                + '<label class="visually-hidden" for="date-' + item.index + '">Data</label><input type="date" id="date-' + item.index + '" name="date-' + item.index + '" value="' + item.date + '">') + '</li>').join('') + '</ul>'
        + '<div class="actions"><button class="primary">⏰ Creează mementourile</button>' + (asked ? '<button type="button" class="text-button" data-reminder="dismiss">Nu e cazul</button>' : '') + '</div><p role="alert"></p></form></section>';
}

function bindInvoiceReminders(invoice) {
    const form = q('#reminder-lines');
    if (!form) return;
    // A new date follows the repetition chosen, until changed by hand.
    form.addEventListener('change',event => {
        const match = event.target.name?.match(/^repeat-(\d+)$/);
        if (match) form.elements['date-' + match[1]].value = nextInvoiceDate(invoice.date,event.target.value);
    });
    form.onsubmit = async event => {
        event.preventDefault();
        const picked = [...form.querySelectorAll('[name=pick]:checked')].map(input => Number(input.value));
        if (!picked.length) return error('Bifează cel puțin o linie.',form);
        await submitForm(form,async () => {
            for (const index of picked) {
                const line = invoice.lines[index], repeat = form.elements['repeat-' + index].value;
                const {record} = await api('save',{kind:'reminders', title:'Facturează din nou: ' + line.title, date:form.elements['date-' + index].value, repeat, lead:String(REMINDER_LEADS[repeat] || 14),
                    client:invoice.client || '', invoice:invoice.id, lines:String(index), body:[format(line.price) + ' ' + invoice.currency + (line.unit ? ' / ' + line.unit : ''), line.description].filter(Boolean).join(' · ')});
                data.rows.push(record);
            }
            data.todoDone = (await api('todo',{key:'suggest:' + invoice.id, done:true})).todoDone;
            render();
            q('#reminder-card')?.scrollIntoView({block:'center'});
            toast(picked.length === 1 ? 'Memento creat' : picked.length + ' mementouri create');
        });
    };
    q('[data-reminder=dismiss]',form)?.addEventListener('click',async () => {
        data.todoDone = (await api('todo',{key:'suggest:' + invoice.id, done:true})).todoDone;
        render();
        toast('Bine, nu mai întreb pentru această factură');
    });
}

// ---------- Clients around the world: a map coloured by the share of revenue, and the same figures in a table ----------
// Sequential scale in the theme's colour (light → dark); countries without clients stay grey. Small countries get a dot.
const WORLD_STEPS = [[5,'sub 5%'],[15,'5–15%'],[35,'15–35%'],[101,'peste 35%']];
let worldSvg = null, worldView = '';
const flag = code => /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map(letter => 127397 + letter.charCodeAt(0))) : '';

function clientCountries(a) {
    const countries = new Map();
    for (const client of a.list) {
        const entry = countries.get(client.country) || {code:client.country, label:regionName(client.country), clients:0, invoices:0, revenue12:0, revenueAll:0, last:''};
        entry.clients++;
        entry.invoices += client.invoices;
        entry.revenue12 += client.revenue12;
        entry.revenueAll += client.revenueAll;
        if (client.last > entry.last) entry.last = client.last;
        countries.set(client.country,entry);
    }
    const total12 = a.revenue12, totalAll = a.list.reduce((sum,client) => sum + client.revenueAll,0);
    // The map colours by the last 12 months, or by all invoices when there is nothing recent.
    const basis = total12 > 0 ? 'revenue12' : 'revenueAll', total = total12 > 0 ? total12 : totalAll;
    return {basis, total, totalAll, list:[...countries.values()].map(entry => ({...entry, share:total ? entry[basis] / total * 100 : 0}))
        .sort((x,y) => y.revenue12 - x.revenue12 || y.revenueAll - x.revenueAll)};
}

function worldSection(a) {
    const world = clientCountries(a);
    if (!world.list.length) return '';
    const european = world.list.every(entry => EU.includes(entry.code) || ['RO','GB','CH','NO','IS','MD','UA','RS','AL','BA','ME','MK','XK','TR','BY','LI','MC','SM','AD','VA'].includes(entry.code));
    worldView ||= european ? 'europe' : 'world';
    const totalClients = world.list.reduce((sum,entry) => sum + entry.clients,0);
    return '<section class="card world-card" id="clienti-lume"><header class="card-head"><div><h2>Clienți în lume</h2><p class="muted small">' + world.list.length + (world.list.length === 1 ? ' țară' : ' țări') + ' · ' + totalClients
            + (totalClients === 1 ? ' client' : ' clienți') + ' · culoarea arată ponderea din venit ' + (world.basis === 'revenue12' ? 'în ultimele 12 luni' : 'de la început') + '</p></div>'
        + '<div class="chips" role="group" aria-label="Zona hărții">' + [['europe','Europa'],['world','Lume']].map(([value,label]) => '<button type="button" class="chip" data-world-view="' + value + '" aria-pressed="' + (worldView === value) + '">' + label + '</button>').join('') + '</div></header>'
        + '<div class="world-map" data-world role="img" aria-label="Harta clienților: ' + esc(world.list.slice(0,6).map(entry => entry.label + ' ' + entry.share.toFixed(0) + '%').join(', ')) + '"><p class="muted small">Se încarcă harta…</p></div>'
        + '<div class="world-tip" role="tooltip" hidden></div>'
        + '<ul class="world-legend" aria-hidden="true"><li><i class="w-none"></i>fără clienți</li>' + WORLD_STEPS.map(([,label],index) => '<li><i class="w-' + (index + 1) + '"></i>' + label + '</li>').join('') + '</ul>'
        + '<div class="table-wrap"><table class="records-table world-table"><thead><tr><th>Țară</th><th class="num">Clienți</th><th class="num">Facturi</th><th class="num">Ultimele 12 luni</th><th class="num">Pondere</th><th class="num">De la început</th><th>Ultima factură</th></tr></thead><tbody>'
        + world.list.map(entry => '<tr data-country="' + esc(entry.code) + '"><td data-label="Țară"><span aria-hidden="true">' + flag(entry.code) + '</span> ' + esc(entry.label) + '</td><td data-label="Clienți" class="num">' + entry.clients + '</td>'
            + '<td data-label="Facturi" class="num">' + entry.invoices + '</td><td data-label="Ultimele 12 luni" class="num">' + format(entry.revenue12) + ' lei</td><td data-label="Pondere" class="num">' + entry.share.toFixed(entry.share < 1 && entry.share > 0 ? 1 : 0) + '%</td>'
            + '<td data-label="De la început" class="num">' + format(entry.revenueAll) + ' lei</td><td data-label="Ultima factură">' + esc(shortDate(entry.last) + ' ' + entry.last.slice(0,4)) + '</td></tr>').join('')
        + '</tbody><tfoot><tr><th>Total</th><td class="num">' + totalClients + '</td><td class="num">' + world.list.reduce((sum,entry) => sum + entry.invoices,0) + '</td><td class="num">' + format(a.revenue12) + ' lei</td><td class="num">100%</td>'
            + '<td class="num">' + format(world.totalAll) + ' lei</td><td></td></tr></tfoot></table></div></section>';
}

async function bindWorldMap() {
    const box = q('[data-world]');
    if (!box) return;
    const world = clientCountries(clientAnalytics(growthData())), byCode = new Map(world.list.map(entry => [entry.code,entry]));
    try {
        worldSvg ??= await fetch(appBase + 'assets/world.svg').then(response => { if (!response.ok) throw new Error(); return response.text(); });
    } catch { box.innerHTML = '<p class="muted small">Harta nu a putut fi încărcată; cifrele sunt în tabelul de mai jos.</p>'; return; }
    if (!document.body.contains(box)) return;
    box.innerHTML = worldSvg;
    const svg = q('svg',box);
    svg.setAttribute('aria-hidden','true');
    const step = share => WORLD_STEPS.findIndex(([limit]) => share < limit) + 1;
    svg.querySelectorAll('[data-code]').forEach(shape => {
        const entry = byCode.get(shape.dataset.code);
        if (!entry) return;
        shape.classList.add('has-clients','w-' + Math.max(1,step(entry.share)));
        if (shape.tagName === 'circle' && shape.dataset.small) shape.setAttribute('r',worldView === 'europe' ? 2.2 : 5.5);
    });
    const show = () => svg.setAttribute('viewBox',svg.dataset[worldView] || svg.dataset.world);
    show();
    document.querySelectorAll('[data-world-view]').forEach(button => button.onclick = () => {
        worldView = button.dataset.worldView;
        document.querySelectorAll('[data-world-view]').forEach(other => other.setAttribute('aria-pressed',String(other === button)));
        svg.querySelectorAll('circle.has-clients[data-small]').forEach(dot => dot.setAttribute('r',worldView === 'europe' ? 2.2 : 5.5));
        show();
    });
    // Hover: the country, its clients and its share; the matching table row lights up.
    const tip = q('.world-tip'), card = box.closest('.world-card');
    const highlight = code => card.querySelectorAll('tr[data-country]').forEach(row => row.classList.toggle('is-hover',row.dataset.country === code));
    svg.addEventListener('pointermove',event => {
        const shape = event.target.closest?.('.has-clients'), entry = shape && byCode.get(shape.dataset.code);
        if (!entry) { tip.hidden = true; highlight(''); return; }
        tip.innerHTML = '<strong>' + flag(entry.code) + ' ' + esc(entry.label) + '</strong><br>' + entry.clients + (entry.clients === 1 ? ' client' : ' clienți') + ' · ' + entry.invoices + (entry.invoices === 1 ? ' factură' : ' facturi')
            + '<br>' + format(entry.revenue12) + ' lei în 12 luni · ' + entry.share.toFixed(0) + '%';
        const area = card.getBoundingClientRect();
        tip.style.left = Math.min(event.clientX - area.left + 14, area.width - 230) + 'px';
        tip.style.top = (event.clientY - area.top + 14) + 'px';
        tip.hidden = false;
        highlight(entry.code);
    });
    svg.addEventListener('pointerleave',() => { tip.hidden = true; highlight(''); });
}

// ---------- Partners: clients and suppliers in one place ----------
// The same company as client and supplier (same tax ID) is one row. Amounts in lei: invoiced to them, bought from them, still open.
let partnerFilter = 'all';
const taxDigits = value => String(value || '').replace(/\D+/g,'');

function partnerRows() {
    const partners = new Map();
    const entry = (record, role) => {
        const key = taxDigits(record.taxid) ? 'tax:' + taxDigits(record.taxid) + ':' + String(record.country || 'RO').toUpperCase() : role + ':' + record.id;
        const item = partners.get(key) || {key, title:record.title, taxid:record.taxid || '', country:String(record.country || 'RO').toUpperCase(), client:null, supplier:null,
            invoiced:0, bought:0, receivable:0, payable:0, invoices:0, purchases:0, last:''};
        item[role] = record;
        if (role === 'client') item.title = record.title;
        partners.set(key,item);
        return item;
    };
    const byRecord = new Map();
    data.rows.filter(row => row.kind === 'clients').forEach(row => byRecord.set(row.id,entry(row,'client')));
    data.rows.filter(row => row.kind === 'suppliers').forEach(row => byRecord.set(row.id,entry(row,'supplier')));
    issuedInvoices().forEach(row => {
        const item = byRecord.get(row.client);
        if (!item) return;
        item.invoiced += ronOf(row); item.invoices++;
        item.receivable += outstandingOf(row) * Number(row.rate || 1);
        if (row.date > item.last) item.last = row.date;
    });
    data.rows.filter(row => row.kind === 'purchases').forEach(row => {
        const item = byRecord.get(row.supplier);
        if (!item) return;
        item.bought += Number(row.ron || 0) || Number(row.amount || 0) * Number(row.rate || 1); item.purchases++;
        item.payable += purchaseState(row).left * Number(row.rate || 1);
        if (row.date > item.last) item.last = row.date;
    });
    return [...partners.values()].map(item => ({...item, role:item.client && item.supplier ? 'both' : item.client ? 'client' : 'supplier'}))
        .sort((a,b) => (b.invoiced + b.bought) - (a.invoiced + a.bought) || a.title.localeCompare(b.title,'ro'));
}

const PARTNER_ROLES = {client:'Client', supplier:'Furnizor', both:'Client și furnizor'};

function partnersTable(rows) {
    if (!rows.length) return '<p class="muted">Niciun partener pentru acest filtru.</p>';
    const money = value => value > 0.005 ? format(value) + ' lei' : '—';
    return '<div class="table-wrap"><table class="records-table partners-table"><thead><tr><th>Partener</th><th>Rol</th><th>CUI / cod TVA</th><th class="num">Facturat</th><th class="num">Cumpărat</th><th class="num">Deschis</th><th>Ultima operațiune</th></tr></thead><tbody>'
        + rows.map(item => {
            const link = item.client ? href('clients',item.client.id) : href('suppliers',item.supplier.id);
            const open = [item.receivable > 0.005 ? '<span class="partner-in">+' + format(item.receivable) + ' de încasat</span>' : '', item.payable > 0.005 ? '<span class="partner-out">−' + format(item.payable) + ' de plătit</span>' : ''].filter(Boolean).join('<br>');
            return '<tr><td data-label="Partener"><a data-nav href="' + link + '">' + esc(item.title) + '</a>' + (item.country !== 'RO' ? ' <span class="muted small">' + flag(item.country) + ' ' + esc(regionName(item.country)) + '</span>' : '')
                + (item.role === 'both' ? '<br><span class="muted small">Fișe: <a data-nav href="' + href('clients',item.client.id) + '">client</a> · <a data-nav href="' + href('suppliers',item.supplier.id) + '">furnizor</a></span>' : '') + '</td>'
                + '<td data-label="Rol"><span class="badge partner-' + item.role + '">' + PARTNER_ROLES[item.role] + '</span></td><td data-label="CUI / cod TVA">' + esc(item.taxid || '—') + '</td>'
                + '<td data-label="Facturat" class="num">' + money(item.invoiced) + (item.invoices ? '<small class="muted"> · ' + item.invoices + (item.invoices === 1 ? ' factură' : ' facturi') + '</small>' : '') + '</td>'
                + '<td data-label="Cumpărat" class="num">' + money(item.bought) + (item.purchases ? '<small class="muted"> · ' + item.purchases + (item.purchases === 1 ? ' achiziție' : ' achiziții') + '</small>' : '') + '</td>'
                + '<td data-label="Deschis" class="num">' + (open || '—') + '</td><td data-label="Ultima operațiune">' + (item.last ? esc(shortDate(item.last) + ' ' + item.last.slice(0,4)) : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
}

function partnersShown(all) {
    const needle = lookupNormalize(q('#partner-filter')?.value || '');
    return all.filter(item => (partnerFilter === 'all' || item.role === partnerFilter || (partnerFilter !== 'both' && item.role === 'both'))
        && (!needle || lookupNormalize([item.title, item.taxid, regionName(item.country), PARTNER_ROLES[item.role]].join(' ')).includes(needle)));
}

function partnersPage() {
    const all = partnerRows();
    const count = role => all.filter(item => role === 'all' || item.role === role || (role !== 'both' && item.role === 'both')).length;
    const sum = key => all.reduce((total,item) => total + item[key],0);
    return '<header class="page-head"><div><p class="eyebrow">Activitate</p><h1>Parteneri</h1><p class="muted">Clienții și furnizorii tăi, la un loc. O firmă care îți e și client, și furnizor (același CUI) apare o singură dată.</p></div>'
        + '<div class="actions"><a class="secondary" data-nav href="' + href('suppliers','new') + '">＋ Furnizor</a><a class="primary" data-nav href="' + href('clients','new') + '">＋ Client</a></div></header>'
        + '<div class="metrics"><article class="card metric"><p>Parteneri</p><strong>' + all.length + '</strong><span class="muted small">' + count('client') + ' clienți · ' + count('supplier') + ' furnizori</span></article>'
        + '<article class="card metric"><p>Facturat</p><strong>' + format(sum('invoiced')) + ' <small>lei</small></strong><span class="muted small">de la început</span></article>'
        + '<article class="card metric"><p>De încasat</p><strong>' + format(sum('receivable')) + ' <small>lei</small></strong></article>'
        + '<article class="card metric"><p>De plătit</p><strong>' + format(sum('payable')) + ' <small>lei</small></strong></article></div>'
        + '<section class="card">' + (all.length ? '<div class="list-tools"><input class="search" id="partner-filter" type="search" placeholder="Caută după nume, CUI sau țară" aria-label="Caută parteneri">'
            + '<div class="chips" role="group" aria-label="Filtrează partenerii">' + [['all','Toți'],['client','Clienți'],['supplier','Furnizori'],['both','Ambele']].map(([value,label]) =>
                '<button type="button" class="chip" data-partner-filter="' + value + '" aria-pressed="' + (partnerFilter === value) + '">' + label + ' <span>' + count(value) + '</span></button>').join('') + '</div></div>'
            + '<div id="partner-list">' + partnersTable(partnersShown(all)) + '</div>'
            : '<div class="empty"><h2>Niciun partener</h2><p class="muted">Adaugă primul client sau furnizor.</p></div>') + '</section>';
}

function bindPartnersPage() {
    const all = partnerRows(), list = q('#partner-list');
    if (!list) return;
    const draw = () => { list.innerHTML = partnersTable(partnersShown(all)); };
    q('#partner-filter').oninput = draw;
    document.querySelectorAll('[data-partner-filter]').forEach(chip => chip.onclick = () => {
        partnerFilter = chip.dataset.partnerFilter;
        document.querySelectorAll('[data-partner-filter]').forEach(other => other.setAttribute('aria-pressed',String(other === chip)));
        draw();
    });
}

// ---------- Timesheet: the entries of a month in an editable table; each cell is saved when you leave it ----------
let timeView = (() => { try { return localStorage.getItem('contur-time-view') || 'list'; } catch { return 'list'; } })();
let sheetMonth = '';
const hm = minutes => Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2,'0');

function timeViewSwitch() {
    return '<div class="chips" role="group" aria-label="Cum arăt orele">' + [['list','Listă'],['table','Tabel']].map(([value,label]) =>
        '<button type="button" class="chip" data-time-view="' + value + '" aria-pressed="' + (timeView === value) + '">' + label + '</button>').join('') + '</div>';
}

function timesheet(projectId = '') {
    const month = sheetMonth || monthOf(data.today);
    const projects = timeProjects();
    const rows = timeEntries(projectId).filter(entry => monthOf(entry.date) === month);
    const defaultProject = projectId || timeEntries()[0]?.project || projects.find(item => item.archived !== '1')?.id || '';
    const options = current => projects.filter(item => item.archived !== '1' || item.id === current).map(item => '<option value="' + esc(item.id) + '"' + (item.id === current ? ' selected' : '') + '>' + esc(item.title) + '</option>').join('');
    const row = entry => entry.running
        ? '<tr class="is-running"><td>' + esc(shortDate(entry.date)) + '</td><td>' + esc(projectOf(entry).title) + '</td><td>' + esc(entry.title || '') + '</td><td><i class="live-dot"></i> în curs</td><td></td><td></td></tr>'
        : '<tr data-id="' + esc(entry.id || '') + '" data-revision="' + esc(entry.revision || '') + '">'
            + '<td><input type="date" name="date" value="' + esc(entry.date || data.today) + '" max="' + data.today + '" aria-label="Data"></td>'
            + '<td><select name="project" aria-label="Proiect">' + options(entry.project || defaultProject) + '</select></td>'
            + '<td><input name="title" value="' + esc(entry.title || '') + '" maxlength="500" placeholder="' + (entry.id ? '' : 'Ce ai lucrat') + '" aria-label="Ce ai lucrat"></td>'
            + '<td><input name="duration" value="' + (entry.id ? hm(entry.minutes) : '') + '" placeholder="1:30" inputmode="decimal" aria-label="Durată"></td>'
            + '<td class="sheet-check"><input type="checkbox" name="billable" aria-label="Facturabil"' + (entry.billable === '0' ? '' : ' checked') + '></td>'
            + '<td class="sheet-actions"><span class="sheet-state" aria-live="polite">' + (entry.id ? '' : '＋') + '</span>' + (entry.id ? '<button type="button" class="text-button" data-sheet="delete" aria-label="Șterge intervalul">✕</button>' : '') + '</td></tr>';
    const total = timeTotal(rows), billable = timeTotal(rows.filter(entry => entry.billable !== '0'));
    return '<div class="sheet-tools"><label class="field"><span>Luna</span><input type="month" data-sheet-month value="' + month + '" max="' + monthOf(data.today) + '"></label>'
        + '<p class="form-help">Fiecare celulă se salvează când ieși din ea. Durata: 1:30, 1.5 sau 45m. Enter te duce pe rândul următor. Primul rând e pentru un interval nou.</p></div>'
        + (projects.length ? '<div class="table-wrap"><table class="timesheet" data-project="' + esc(projectId) + '"><thead><tr><th>Data</th><th>Proiect</th><th>Ce ai lucrat</th><th>Durată</th><th>Facturabil</th><th><span class="visually-hidden">Acțiuni</span></th></tr></thead><tbody>'
            + (month === monthOf(data.today) || !rows.length ? row({date:month === monthOf(data.today) ? data.today : month + '-01', project:defaultProject}) : '')
            + rows.map(row).join('') + '</tbody><tfoot><tr><th colspan="3">Total ' + esc(monthLabel(month)) + '</th><td data-sheet-total>' + duration(total) + '</td><td data-sheet-billable>' + duration(billable) + ' facturabil</td><td></td></tr></tfoot></table></div>'
            : '<p class="muted">Adaugă întâi un proiect.</p>');
}

function bindTimesheet() {
    document.querySelectorAll('[data-time-view]').forEach(chip => chip.onclick = () => {
        timeView = chip.dataset.timeView;
        try { localStorage.setItem('contur-time-view',timeView); } catch {}
        render();
    });
    const month = q('[data-sheet-month]');
    if (month) month.onchange = () => { sheetMonth = month.value || monthOf(data.today); render(); };
    const table = q('table.timesheet');
    if (!table) return;
    const totals = () => {
        const rows = timeEntries(table.dataset.project).filter(entry => monthOf(entry.date) === (sheetMonth || monthOf(data.today)));
        q('[data-sheet-total]',table).textContent = duration(timeTotal(rows));
        q('[data-sheet-billable]',table).textContent = duration(timeTotal(rows.filter(entry => entry.billable !== '0'))) + ' facturabil';
    };
    const save = async tr => {
        const field = name => q('[name=' + name + ']',tr);
        if (!tr.dataset.id && !field('duration').value.trim()) return;    // a new row waits for its duration
        const state = q('.sheet-state',tr);
        state.textContent = '…';
        state.title = '';
        tr.classList.remove('has-error');
        try {
            const {record} = await api('time-save',{id:tr.dataset.id, revision:tr.dataset.revision, date:field('date').value, project:field('project').value, title:field('title').value,
                duration:field('duration').value, billable:field('billable').checked ? '1' : ''});
            const index = data.rows.findIndex(item => item.id === record.id);
            if (index >= 0) data.rows[index] = record; else data.rows.push(record);
            if (!tr.dataset.id) {
                // A new entry: the table is drawn again, with a fresh empty row to keep typing.
                render();
                q('table.timesheet tbody tr:not(.is-running) [name=title]')?.focus();
                return toast('Interval adăugat');
            }
            tr.dataset.revision = record.revision;
            field('duration').value = hm(record.minutes);
            state.textContent = '✓';
            totals();
        } catch (failure) {
            tr.classList.add('has-error');
            state.textContent = '⚠';
            state.title = failure.message;
            toast(failure.message,'error');
        }
    };
    table.addEventListener('change',event => { const tr = event.target.closest('tr[data-id]'); if (tr) save(tr); });
    table.addEventListener('keydown',event => {
        if (event.key !== 'Enter' || event.target.tagName === 'SELECT') return;
        event.preventDefault();
        const name = event.target.name, rows = [...table.querySelectorAll('tbody tr[data-id]')], index = rows.indexOf(event.target.closest('tr'));
        event.target.blur();
        q('[name=' + name + ']',rows[index + 1] || rows[0])?.focus();
    });
    table.addEventListener('click',async event => {
        if (!event.target.closest('[data-sheet=delete]')) return;
        const tr = event.target.closest('tr');
        if (!await confirmAction('Ștergi intervalul?','Intervalul din ' + shortDate(q('[name=date]',tr).value) + ' se șterge definitiv.','Șterge')) return;
        try {
            await api('time-delete',{id:tr.dataset.id});
            data.rows = data.rows.filter(item => item.id !== tr.dataset.id);
            tr.remove();
            totals();
            toast('Interval șters');
        } catch (failure) { toast(failure.message,'error'); }
    });
}

// ---------- One report per client: the projects grouped under their client, one link for all of them ----------
const clientReportOf = clientId => (data.clientReports || {})[clientId] || null;
const clientReportLink = settings => location.origin + appBase + 'report/' + settings.share;
// The client's hour budget, for all their projects together (each project may also have its own).
const clientBudget = clientId => Number(clientReportOf(clientId)?.budget) || 0;
const clientMinutes = clientId => timeTotal(timeProjects().filter(project => project.client === clientId).flatMap(project => timeEntries(project.id)));
const clientBudgetBar = clientId => clientBudget(clientId) ? budgetBar({budget:clientBudget(clientId)}, clientMinutes(clientId)) : '';

function projectGroups(projects) {
    const groups = new Map();
    for (const project of projects) {
        const key = project.client || '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(project);
    }
    const monthMinutes = list => timeTotal(list.flatMap(project => timeEntries(project.id)).filter(entry => monthOf(entry.date) === monthOf(data.today)));
    return [...groups.entries()].sort(([a],[b]) => (a ? 0 : 1) - (b ? 0 : 1) || (data.rows.find(row => row.id === a)?.title || '').localeCompare(data.rows.find(row => row.id === b)?.title || '','ro'))
        .map(([clientId, list]) => {
            const client = data.rows.find(row => row.id === clientId);
            const settings = clientReportOf(clientId);
            const budget = client ? clientBudget(client.id) : 0;
            const used = budget ? clientMinutes(client.id) / 60 / budget * 100 : 0;
            return '<section class="card client-group"><header class="client-group-head"><div class="client-name"><h2>' + (client ? '<a data-nav href="' + href('clients',client.id) + '">' + esc(client.title) + '</a>' : 'Fără client') + '</h2>'
                + '<small>' + (list.length === 1 ? 'un proiect' : list.length + ' proiecte') + ' · ' + duration(monthMinutes(list)) + ' luna aceasta</small></div>'
                + (() => { const all = list.flatMap(project => timeEntries(project.id)), month = timeValue(all.filter(entry => monthOf(entry.date) === monthOf(data.today))), total = timeValue(all);
                    return total ? '<div class="client-money"><div><strong>' + (month || '—') + '</strong><small>luna aceasta</small></div><div><strong>' + total + '</strong><small>total</small></div></div>' : ''; })()
                + (budget ? '<div class="client-budget" title="Bugetul clientului, pe toate proiectele"><progress class="bar" max="100" value="' + Math.min(100,used) + '"></progress><small class="' + (used > 100 ? 'overdue-text' : '') + '">Buget client: ' + Math.round(used) + '% din ' + esc(budget) + 'h</small></div>' : '')
                + '<div class="client-actions">' + (client ? '<button type="button" class="small-button' + (settings?.share ? ' is-shared' : '') + '" data-client-report="' + esc(client.id) + '">' + (settings?.share ? '🔗 Raport activ' : '🔗 Raport și buget') + '</button>' : '')
                + '<button type="button" class="small-button" data-time="project" data-client="' + esc(clientId) + '" aria-label="Proiect nou' + (client ? ' pentru ' + esc(client.title) : '') + '">＋ Proiect</button></div></header>'
                + '<ul class="project-rows">' + list.map(projectCard).join('') + '</ul></section>';
        }).join('');
}

// The link and what the client sees, for all their projects.
function clientReportDialog(clientId) {
    const client = data.rows.find(row => row.id === clientId);
    const settings = clientReportOf(clientId) || {language:(client?.country || 'RO') === 'RO' ? 'Română' : 'Engleză', show_budget:'1', show_invoices:'1', show_requests:'1'};
    const check = (key, label) => '<label class="check"><input type="checkbox" name="' + key + '" value="1"' + (settings[key] === '1' ? ' checked' : '') + '> ' + label + '</label>';
    const projects = timeProjects().filter(project => project.client === clientId);
    const dialog = openDialog('Raport și buget · ' + (client?.title || 'client'),'<div class="client-report">'
        + '<p class="form-help">Un singur link pentru toate proiectele clientului (' + projects.map(project => esc(project.title)).join(', ') + '): orele, actualizate live, fără cont și fără parolă.</p>'
        + (settings.share ? '<div class="share-link"><input id="client-report-url" readonly value="' + esc(clientReportLink(settings)) + '" aria-label="Linkul raportului"><button type="button" class="primary" data-client-link="copy">Copiază</button>'
            + '<a class="secondary" href="' + esc(clientReportLink(settings)) + '" target="_blank" rel="noopener">Deschide ↗</a></div>'
            + '<p class="muted small">Activ din ' + esc(shortDate(settings.shared_at)) + '. <button type="button" class="text-button" data-client-link="renew">↻ Înlocuiește linkul</button> <button type="button" class="text-button danger-text" data-client-link="off">Oprește partajarea</button></p>'
            : '<div class="actions"><button type="button" class="primary" data-client-link="on">🔗 Creează linkul</button></div>')
        + '<form><div class="profile-section"><h3>Buget de ore</h3><p class="form-help">Pentru toate proiectele clientului la un loc, pe lângă bugetul fiecărui proiect. Acum: ' + duration(clientMinutes(clientId)) + ' lucrate.</p><div class="fields">'
        + field('budget','Buget de ore pe client · Opțional',settings.budget || '') + '</div></div>'
        + '<div class="profile-section"><h3>Ce vede clientul</h3><p class="form-help">Orele și descrierile apar mereu. În plus:</p><div class="fields"><label class="field"><span>Limba raportului</span><select name="language">'
        + ['Română','Engleză'].map(item => '<option' + (item === settings.language ? ' selected' : '') + '>' + item + '</option>').join('') + '</select></label></div>'
        + check('language_switch','Butonul EN / RO, ca să poată schimba limba') + check('show_invoices','Istoricul facturilor, cu pozițiile și starea plății')
        + check('show_amounts','Tariful și valoarea orelor, pe fiecare proiect') + check('show_budget','Bugetele de ore: al clientului și al fiecărui proiect')
        + check('show_requests','Butoane prin care îți cere mai mult (idee nouă, ore în plus, ceva de reparat, o discuție, feedback)') + check('show_services','Și serviciile din catalog') + '</div>'
        + '<p role="alert"></p><div class="actions"><button type="button" class="dialog-cancel">Închide</button><button class="primary">Salvează</button></div></form></div>');
    const save = async payload => {
        data.clientReports = (await api('time-client-report',{client:clientId, ...payload})).clientReports;
        render();
    };
    q('.dialog-cancel',dialog).onclick = () => dialog.close();
    const form = q('form',dialog);
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => { await save({mode:'save', ...values(form)}); dialog.close(); toast('Salvat'); });
    };
    dialog.addEventListener('click',async event => {
        const mode = event.target.closest('[data-client-link]')?.dataset.clientLink;
        if (!mode) return;
        if (mode === 'copy') { await copyText(q('#client-report-url',dialog)); return toast('Link copiat'); }
        if (mode === 'renew' && !await confirmAction('Înlocuiești linkul?','Linkul actual nu va mai funcționa. Va trebui să trimiți clientului linkul nou.','Înlocuiește')) return;
        if (mode === 'off' && !await confirmAction('Oprești partajarea?','Clientul nu va mai putea deschide raportul.','Oprește')) return;
        try {
            // Settings changed in the form are kept: saved first, then the link.
            await api('time-client-report',{client:clientId, mode:'save', ...values(form)});
            await save({mode});
            dialog.close();
            clientReportDialog(clientId);
            toast(mode === 'off' ? 'Partajarea a fost oprită' : 'Linkul este gata de trimis');
        } catch (failure) { toast(failure.message,'error'); }
    });
}

// ---------- Toasts ----------
function toast(message, tone = 'success') {
    let host = document.querySelector('.toasts');
    if (!host) {
        host = document.createElement('div');
        host.className = 'toasts';
        host.setAttribute('role','status');
        host.setAttribute('aria-live','polite');
        document.body.append(host);
    }
    const item = document.createElement('div');
    item.className = 'toast ' + tone;
    item.textContent = message;
    host.append(item);
    setTimeout(() => { item.classList.add('leaving'); setTimeout(() => item.remove(),250); },3200);
}

// ---------- Record a payment for an invoice ----------
function recordPayment(invoice) {
    const outstanding = outstandingOf(invoice).toFixed(2);
    const foreign = invoice.currency !== 'RON';
    const dialog = openDialog('Înregistrează încasarea','<p class="form-help">Factura ' + esc(invoice.title) + ' · ' + esc(clientName(invoice)) + '. Suma propusă este restul de încasat.</p><form><div class="fields">'
        + field('date','Data încasării',data.today,'date',true) + field('amount','Sumă (' + invoice.currency + ')',outstanding,'text',true)
        + select('method','Mijloc',['Bancă','Numerar'],'Bancă',true)
        + (foreign ? field('rate','Curs BNR în lei','','text',true) : '')
        + '</div>' + (foreign ? '<p class="form-help" data-rate-note>Se preia cursul BNR pentru data încasării…</p>' : '')
        + '<p role="alert"></p><p class="form-status" data-form-status role="status"></p><div class="actions"><button type="button" class="dialog-cancel">Anulează</button><button class="primary">Salvează încasarea</button></div></form>');
    const form = q('form',dialog);
    q('.dialog-cancel',dialog).onclick = () => { if (!form.dataset.pending) dialog.close(); };
    const loadRate = async () => {
        if (!foreign) return;
        const note = q('[data-rate-note]',form);
        try {
            const result = await api('rate',undefined,{date:form.elements.date.value,currency:invoice.currency});
            form.elements.rate.value = result.rate;
            note.textContent = 'Curs ' + result.source + ' din ' + result.date + '. Îl poți modifica.';
        } catch (failure) { note.textContent = failure.message; }
    };
    form.elements.date.addEventListener('change',loadRate);
    void loadRate();
    form.onsubmit = async event => {
        event.preventDefault();
        await submitForm(form,async () => {
            await api('save',{kind:'transactions', title:'Încasare ' + invoice.title + ' · ' + clientName(invoice), type:'Încasare',
                date:form.elements.date.value, amount:form.elements.amount.value.replace(',','.'), currency:invoice.currency,
                rate:foreign ? form.elements.rate.value.replace(',','.') : '1', method:form.elements.method.value,
                invoice:invoice.id, reference:invoice.title, deductible:'', category:'Venituri'});
            dialog.close();
            toast('Încasare înregistrată pentru ' + invoice.title);
            await refresh('invoices',invoice.id);
        });
    };
}

// ---------- Searchable select ----------
// Every native <select> gets a searchable dropdown on top. The native select stays in the form
// (visually hidden), so values, FormData, validation and change events work as before.
const selectNormalize = value => String(value ?? '').toLocaleLowerCase('ro').normalize('NFD').replace(/[̀-ͯ]/g,'');
let selectSequence = 0;
let openSelect = null;

function enhanceSelect(select) {
    if (select.dataset.enhanced || select.multiple || select.closest('[data-native-select]')) return;
    select.dataset.enhanced = 'true';
    const id = 'sselect-' + ++selectSequence;
    const wrapper = document.createElement('div');
    wrapper.className = 'sselect';
    select.parentNode.insertBefore(wrapper,select);
    wrapper.append(select);
    select.tabIndex = -1;
    select.setAttribute('aria-hidden','true');
    const label = select.closest('label')?.querySelector('span')?.textContent.replace(/(Obligatoriu|Required|Obligatorio)$/,'').trim() || select.name;
    wrapper.insertAdjacentHTML('beforeend','<button type="button" class="sselect-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="' + id + '-list" aria-label="' + esc(label) + '">'
        + '<span class="sselect-value"></span><span class="sselect-arrow" aria-hidden="true">⌄</span></button>'
        + '<div class="sselect-popup" hidden><input class="sselect-search" type="search" autocomplete="off" placeholder="Caută…" aria-label="Caută în ' + esc(label) + '" aria-controls="' + id + '-list">'
        + '<ul class="sselect-list" role="listbox" id="' + id + '-list" aria-label="' + esc(label) + '"></ul><p class="sselect-empty" hidden>Niciun rezultat</p></div>');
    const trigger = wrapper.querySelector('.sselect-trigger');
    const popup = wrapper.querySelector('.sselect-popup');
    const search = wrapper.querySelector('.sselect-search');
    const list = wrapper.querySelector('.sselect-list');
    const empty = wrapper.querySelector('.sselect-empty');
    let shown = [], active = -1;

    const sync = () => {
        const option = select.options[select.selectedIndex];
        const text = option ? option.textContent : '';
        const placeholder = !option || (option.value === '' && /^(Alege|—)/.test(text));
        trigger.querySelector('.sselect-value').textContent = text || 'Alege';
        trigger.classList.toggle('placeholder',placeholder);
        trigger.disabled = select.disabled;
        wrapper.hidden = select.hidden;
        wrapper.className = 'sselect' + (select.className ? ' ' + select.className : '');
    };
    // Keep the display in sync when code sets select.value or selectedIndex.
    for (const property of ['value','selectedIndex']) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,property);
        Object.defineProperty(select,property,{configurable:true, get() { return descriptor.get.call(this); }, set(value) { descriptor.set.call(this,value); sync(); }});
    }
    const draw = () => {
        const needle = selectNormalize(search.value.trim());
        const options = Array.from(select.options).filter(option => !option.hidden);
        shown = options.filter(option => !needle || selectNormalize(option.textContent + ' ' + option.value + ' ' + (option.dataset.search || '')).includes(needle));
        let html = '', group = null;
        const limit = 300;    // long lists (COR has ~4.500 occupations): the first matches, the rest after typing
        shown.slice(0,limit).forEach((option,index) => {
            const parent = option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : null;
            if (parent !== group && parent && !needle) html += '<li class="sselect-group" role="presentation">' + esc(parent) + '</li>';
            group = parent;
            html += '<li role="option" id="' + id + '-' + index + '" data-index="' + index + '" aria-selected="' + (option.selected) + '"' + (option.disabled ? ' aria-disabled="true"' : '')
                + (index === active ? ' class="active"' : '') + '>' + esc(option.textContent) + '</li>';
        });
        if (shown.length > limit) html += '<li class="sselect-more" role="presentation">Încă ' + (shown.length - limit).toLocaleString('ro-RO') + ' rezultate: scrie ca să restrângi.</li>';
        list.innerHTML = html;
        empty.hidden = shown.length > 0;
        if (!popup.hidden) place();
        const focusTarget = search.hidden ? trigger : search;
        (search.hidden ? search : trigger).removeAttribute('aria-activedescendant');
        if (active >= 0 && shown[active]) {
            focusTarget.setAttribute('aria-activedescendant',id + '-' + active);
            const item = list.querySelector('.active');
            if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop - 4;
            else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 4;
        } else focusTarget.removeAttribute('aria-activedescendant');
    };
    // Opens below the field, or above it when there is clearly more room there; never leaves the screen.
    const place = () => {
        const rect = trigger.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom - 10, above = rect.top - 10;
        const up = below < 220 && above > below;
        popup.style.maxHeight = Math.max(120, Math.min(320, up ? above : below)) + 'px';
        popup.style.width = Math.min(Math.max(rect.width, 220), window.innerWidth - 16) + 'px';
        popup.style.left = '0px'; popup.style.top = '0px';
        const origin = popup.getBoundingClientRect();          // corrects for transformed ancestors (dialogs)
        const left = Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8);
        popup.style.left = (Math.max(8,left) - origin.left) + 'px';
        popup.style.top = ((up ? rect.top - popup.offsetHeight - 4 : rect.bottom + 4) - origin.top) + 'px';
    };
    const open = () => {
        if (select.disabled || !popup.hidden) return;
        if (openSelect && openSelect !== close) openSelect();
        openSelect = close;
        search.value = '';
        search.hidden = select.options.length <= 6;
        active = Math.max(0,Array.from(select.options).filter(option => !option.hidden).indexOf(select.options[select.selectedIndex]));
        popup.hidden = false;
        trigger.setAttribute('aria-expanded','true');
        draw();
        place();
        (search.hidden ? trigger : search).focus({preventScroll:true});
    };
    function close(focus = false) {
        if (popup.hidden) return;
        popup.hidden = true;
        trigger.setAttribute('aria-expanded','false');
        if (openSelect === close) openSelect = null;
        if (focus) trigger.focus({preventScroll:true});
    }
    const choose = index => {
        const option = shown[index];
        if (!option || option.disabled) return;
        const changed = select.value !== option.value || select.options[select.selectedIndex] !== option;
        option.selected = true;
        sync();
        close(true);
        if (changed) {
            select.dispatchEvent(new Event('input',{bubbles:true}));
            select.dispatchEvent(new Event('change',{bubbles:true}));
        }
    };
    const keys = event => {
        if (popup.hidden) {
            if (['ArrowDown','ArrowUp','Enter',' '].includes(event.key)) { event.preventDefault(); open(); }
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (shown.length) active = (active + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
            draw();
        } else if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault(); active = event.key === 'Home' ? 0 : shown.length - 1; draw();
        } else if (event.key === 'Enter' || (event.key === ' ' && event.target === trigger)) {
            event.preventDefault(); choose(active);
        } else if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation(); close(true);
        } else if (event.key === 'Tab') {
            close();
        } else if (event.target === trigger && event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
            // Type-ahead for short lists without a search box.
            const index = shown.findIndex(option => selectNormalize(option.textContent).startsWith(selectNormalize(event.key)));
            if (index >= 0) { active = index; draw(); }
        }
    };
    // The hidden native select is the first control of its <label>: a click on the label (or bubbling up to it from the
    // button) would focus it, and some browsers (Safari on iPhone, Chrome) then open the native list too. The label only
    // moves the focus to our button.
    trigger.addEventListener('click',event => { event.preventDefault(); popup.hidden ? open() : close(true); });
    wrapper.closest('label')?.addEventListener('click',event => {
        if (event.target === search) return;
        event.preventDefault();    // also for a click on an item of our list, which would otherwise reach the label
        if (!wrapper.contains(event.target)) trigger.focus({preventScroll:true});
    });
    select.addEventListener('mousedown',event => { event.preventDefault(); trigger.focus(); open(); });
    trigger.addEventListener('keydown',keys);
    search.addEventListener('keydown',keys);
    search.addEventListener('input',() => { active = 0; draw(); });
    list.addEventListener('mousedown',event => event.preventDefault());
    list.addEventListener('click',event => { const item = event.target.closest('[data-index]'); if (item) choose(Number(item.dataset.index)); });
    list.addEventListener('mousemove',event => {
        const item = event.target.closest('[data-index]');
        if (item && Number(item.dataset.index) !== active) { active = Number(item.dataset.index); list.querySelector('.active')?.classList.remove('active'); item.classList.add('active'); }
    });
    wrapper.addEventListener('focusout',event => { if (!wrapper.contains(event.relatedTarget)) close(); });
    select.addEventListener('focus',() => trigger.focus());
    select.addEventListener('change',sync);
    select.addEventListener('invalid',() => { trigger.classList.add('invalid'); trigger.focus(); });
    select.addEventListener('change',() => trigger.classList.remove('invalid'));
    wrapper.sselectSync = sync;
    sync();
}

function enhanceSelects(root = document) {
    if (typeof HTMLSelectElement === 'undefined' || !root.querySelectorAll) return;
    if (root instanceof HTMLSelectElement) return enhanceSelect(root);
    root.querySelectorAll('select').forEach(enhanceSelect);
}

if (typeof MutationObserver !== 'undefined' && typeof document.addEventListener === 'function') {
    new MutationObserver(records => {
        for (const record of records) {
            if (record.type === 'attributes') {
                const select = record.target;
                if (select instanceof HTMLSelectElement && select.dataset.enhanced) select.parentElement?.sselectSync?.();
                continue;
            }
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.tagName === 'OPTION' || node.tagName === 'OPTGROUP') node.closest('.sselect')?.sselectSync?.();
                else enhanceSelects(node);
            }
        }
    }).observe(document.body,{childList:true, subtree:true, attributes:true, attributeFilter:['disabled','hidden']});
    document.addEventListener('reset',event => setTimeout(() => event.target.querySelectorAll?.('.sselect').forEach(wrapper => wrapper.sselectSync?.())),true);
    document.addEventListener('mousedown',event => { if (openSelect && !event.target.closest('.sselect')) openSelect(); });
    window.addEventListener('resize',() => openSelect?.());
    document.addEventListener('scroll',event => { if (openSelect && !event.target.closest?.('.sselect-popup')) openSelect(); },true);
    enhanceSelects();
}
// ---------- end searchable select ----------

// ---------- Global search ----------
const lookupNormalize = value => String(value ?? '').toLocaleLowerCase('ro').normalize('NFD').replace(/[̀-ͯ]/g,'');
const stripTags = value => String(value ?? '').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();

// Extra words people may type for a page, besides its name.
const pageKeywords = {
    partners:'parteneri clienti furnizori vanzatori firme cui sold de incasat de platit agenda contacte',
    reminders:'memento amintire reminder reinnoire domeniu gazduire hosting abonament anual lunar factura de emis termen client',
    card:'cui cif cod fiscal cod tva iban cont bancar date firma carte de vizita registrul comertului sediu adresa telefon copiaza',
    home:'acasa dashboard rezumat sarcini', invoices:'factura facturi emise ciorne storno incasari restante', clients:'client clienti cumparator beneficiar',
    transactions:'banca extras plata incasare registru numerar csv', purchases:'cheltuieli achizitii furnizor bon factura primita',
    time:'pontaj cronometru timer ore lucrate proiecte proiect raport client link partajare timp time tracking',
    growth:'crestere oferte prospect retainer', scout:'asistent ai claude openai codex chatgpt oportunitati proiecte licitatii joburi granturi clienti noi cautare internet contactare automata sugestii personalizate sfaturi afacere crestere marketing nisa noutati legislatie stiri pfa anaf', reports:'raport anual venit client moneda diferente de curs d212 statistici', yearend:'dosar inchidere an tiparire printare registru incasari plati registru inventar fise mijloace fixe arhiva sfarsit de an', tutorials:'ajutor help ghid cum fac', documents:'contract oferta proces verbal comodat model',
    employees:'angajat salariat reges', payroll:'salariu stat de plata', guides:'declaratii anaf d212 d301 d390 d700 d112 formular 150 spv',
    efactura:'efactura e-factura spv anaf xml upload oauth', filings:'recipisa depuneri index incarcare', taxes:'impozit cas cass d212 calcul taxe',
    calendar:'termene sarcini', vat:'d390 d301 tva intracomunitar recapitulativa taxare inversa achizitii servicii ue vies', suppliers:'furnizori', products:'catalog nomenclator servicii produse traducere engleza unitate',
    series:'serie numerotare numar factura', assets:'mijloace fixe amortizare laptop echipament durata', inventory:'stoc inventar marfa', vehicles:'masina auto vehicul comodat', trips:'foaie de parcurs km deplasare',
    settings:'setari tema culori aspect profil cui iban tva cod special parola autentificare 2fa totp notificari sediu judet',
};
const settingsTopics = [
    ['Profil PFA: denumire, CUI, sediu, județ','cui cod fiscal adresa sediu localitate judet registrul comertului'],
    ['Conturi bancare și IBAN','iban banca cont bancar'],
    ['Cod special TVA și plătitor de TVA','tva cod special art 317 intracomunitar vies platitor'],
    ['Scadența implicită a facturilor','scadenta zile termen plata'],
    ['Notificări pe e-mail','email notificari'],
    ['Aspect: tema de culori','tema teme culori aspect pastel fundal verde roz mov albastru lavanda'],
    ['Logo pe factură','logo sigla imagine antet elimina sterge'],
    ['Expeditor pentru facturi trimise pe e-mail','email expeditor trimitere factura smtp mail from'],
    ['Autentificare în doi pași (2FA)','2fa totp autentificare securitate parola'],
];

function searchIndex() {
    const items = [];
    const add = (group, label, detail, url, fields = []) => items.push({group, label:String(label || ''), detail:String(detail || ''), url, fields:fields.map(String).filter(Boolean)});
    const money = (value, currency) => value !== undefined && value !== '' ? [String(value), format(value) + ' ' + (currency || 'lei')] : [];
    // Actions
    for (const [label,url,words] of [
        ['＋ Factură nouă',href('invoices','new'),'emite factura'], ['＋ Client nou',href('clients','new'),''], ['＋ Încasare sau plată',href('transactions','new'),'tranzactie'],
        ['＋ Achiziție / cheltuială',href('purchases','new'),'bon cheltuiala'], ['＋ Bon fiscal (carburant, mașină)',href('purchases','new') + '?bon=1','bon benzina motorina carburant masina parcare'], ['＋ Ofertă nouă',href('documents','new') + '?type=' + encodeURIComponent('Ofertă'),''],
        ['＋ Serviciu în catalog',href('products','new'),'nomenclator produs'], ['＋ Deplasare (foaie de parcurs)',href('trips','new'),'km masina'],
        ['Import extras CSV',href('transactions','import'),'banca'], ['▶ Pornește cronometrul',href('time'),'timp lucrat pontaj ore proiect'], ['Sincronizează e-Factura',href('efactura'),'spv'],
    ]) add('Acțiuni',label,'Acțiune',url,[words]);
    // Pages
    for (const [key,label] of Object.values(groups).flat()) add('Pagini',label,'Pagină',href(key),[pageKeywords[key], explainers[key]?.[1]]);
    for (const [label,words] of settingsTopics) add('Pagini','Setări · ' + label,'Setări',href('settings'),[words]);
    // Records
    for (const row of data.rows) {
        const module = data.modules[row.kind];
        if (!module) continue;
        const linked = ['client','supplier','vehicle','employee','invoice'].map(key => row[key] && data.rows.find(item => item.id === row[key])?.title);
        if (row.kind === 'invoices') {
            const lines = (row.lines || []).flatMap(line => [line.title, line.title_en, line.description, line.description_en]);
            add('Facturi',(row.status === 'Emisă' ? row.title : 'Ciornă') + ' · ' + clientName(row),[invoiceState(row), row.date, format(row.total) + ' ' + (row.currency || '')].filter(Boolean).join(' · '),
                href('invoices',row.id),[...lines, row.notes, row.client_snapshot?.taxid, row.efactura?.index, ...money(row.total,row.currency)]);
            continue;
        }
        const fields = Object.keys(module[2]).filter(key => !['title','client','supplier','vehicle','employee','invoice'].includes(key)).map(key => row[key]);
        const detail = [module[1], row.date || row.period, row.amount || row.price ? format(row.amount || row.price) + ' ' + (row.currency || 'lei') : '', row.status].filter(Boolean).join(' · ');
        add(module[0],row.title || module[1],detail,href(row.kind,row.id),[...fields, ...linked, ...money(row.amount,row.currency), ...(row.attachments || []).map(file => file.name)]);
    }
    for (const project of timeProjects()) add('Proiecte',project.title,['Proiect', timeClient(project), duration(timeTotal(timeEntries(project.id)))].filter(Boolean).join(' · '),href('time',project.id),
        timeEntries(project.id).map(entry => entry.title));
    // Received e-Factura invoices
    for (const message of data.efacturaMessages || []) {
        const summary = message.summary || {};
        add('e-Factura',(summary.supplier || message.cif || 'Mesaj SPV') + (summary.number ? ' · ' + summary.number : ''),[message.type, summary.date, summary.total ? summary.total + ' ' + (summary.currency || '') : ''].filter(Boolean).join(' · '),
            href('efactura'),[message.cif, message.id, summary.total, message.details]);
    }
    // Help: tutorials, guides, explanations, tasks
    for (const [key,item] of shownTutorials()) add('Ajutor',item.icon + ' ' + item.title,'Tutorial · ' + item.time,href('tutorials',key),[stripTags(item.intro), ...item.steps.map(([text]) => stripTags(text)), stripTags(item.example)]);
    for (const [key,[title,,steps]] of Object.entries(data.guides || {})) add('Ajutor',title,'Ghid ANAF',href('guides',['f150','d700'].includes(key) ? key : ''),steps);
    for (const [key,[icon,what,example]] of Object.entries(explainers)) add('Ajutor',icon + ' Ce înseamnă: ' + data.modules[key]?.[0],'Explicație',href(key),[stripTags(what), stripTags(example)]);
    for (const item of todos().filter(todo => !todo.done)) add('Sarcini',item.title,'Sarcină' + (item.due ? ' · termen ' + item.due : ''),item.href || href('home'),[item.detail, item.group]);
    for (const item of items) {
        item.labelKey = lookupNormalize(item.label);
        item.key = lookupNormalize([item.label, item.detail, ...item.fields].join(' '));
    }
    return items.filter(item => !pageOff(pageOfHref(item.url)));
}

// Your own records come before tasks and help texts.
const searchRank = group => ({'Acțiuni':0, 'Pagini':1, 'Facturi':2, 'Clienți':3, 'e-Factura':5, 'Sarcini':6, 'Ajutor':7})[group] ?? 4;

// All words must match; label matches rank above content matches.
function searchItems(index, query, limit = Infinity) {
    const tokens = lookupNormalize(query).split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    return index.filter(item => tokens.every(token => item.key.includes(token)))
        .map(item => ({item, score:tokens.reduce((score,token) => score + (item.labelKey.startsWith(token) ? 6 : item.labelKey.includes(token) ? 3 : 0),0)
            + (item.group === 'Acțiuni' || item.group === 'Pagini' ? 0.5 : 0)}))
        .sort((a,b) => b.score - a.score || searchRank(a.item.group) - searchRank(b.item.group))
        .slice(0,limit).map(({item}) => ({...item, snippet:searchSnippet(item,tokens)}));
}

// Shows where the match happened when it is not in the title.
function searchSnippet(item, tokens) {
    if (tokens.every(token => item.labelKey.includes(token))) return '';
    const weight = text => tokens.reduce((sum,token) => sum + (lookupNormalize(text).includes(token) ? token.length : 0),0);
    const field = item.fields.reduce((best,text) => weight(text) > weight(best || '') ? text : best,'');
    if (!field) return '';
    const text = String(field).replace(/\s+/g,' ');
    const longest = [...tokens].sort((a,b) => b.length - a.length).find(token => lookupNormalize(text).includes(token));
    const at = Math.max(0,lookupNormalize(text).indexOf(longest));
    const start = Math.max(0,at - 40);
    return (start ? '…' : '') + text.slice(start,at + 80) + (at + 80 < text.length ? '…' : '');
}

// Escapes text and wraps the matched words in <mark>, ignoring diacritics.
function highlight(text, query) {
    const value = String(text ?? '');
    const tokens = lookupNormalize(query).split(/\s+/).filter(Boolean);
    if (!tokens.length) return esc(value);
    let normalized = '';
    const map = [];
    for (let index = 0; index < value.length; index++) {
        const part = lookupNormalize(value[index]);
        for (const char of part) { normalized += char; map.push(index); }
    }
    const marked = new Array(value.length).fill(false);
    for (const token of tokens) {
        let from = normalized.indexOf(token);
        while (from >= 0) {
            for (let index = from; index < from + token.length; index++) marked[map[index]] = true;
            from = normalized.indexOf(token,from + token.length);
        }
    }
    let html = '', open = false;
    for (let index = 0; index < value.length; index++) {
        if (marked[index] && !open) { html += '<mark>'; open = true; }
        if (!marked[index] && open) { html += '</mark>'; open = false; }
        html += esc(value[index]);
    }
    return html + (open ? '</mark>' : '');
}

function searchPage(query) {
    const results = searchItems(searchIndex(),query);
    const grouped = {};
    for (const item of results) (grouped[item.group] ??= []).push(item);
    return '<header class="page-head"><h1>Căutare</h1></header>'
        + '<form id="search-form" class="card search-form" role="search"><input name="q" type="search" value="' + esc(query) + '" placeholder="Caută în facturi, clienți, plăți, documente, ghiduri…" aria-label="Caută peste tot" autofocus><button class="primary">Caută</button></form>'
        + (!query.trim() ? '<p class="muted">Scrie un nume, un CUI, o sumă, un număr de factură sau o întrebare, de exemplu „km”, „iban” sau „D390”.</p>'
            : !results.length ? '<section class="card empty"><h2>Niciun rezultat pentru „' + esc(query) + '”</h2><p class="muted">Încearcă un singur cuvânt sau verifică scrierea. Căutarea ignoră diacriticele.</p></section>'
            : '<p class="muted">' + results.length + (results.length === 1 ? ' rezultat' : ' rezultate') + ' pentru „' + esc(query) + '”</p>'
                + Object.entries(grouped).sort(([a],[b]) => searchRank(a) - searchRank(b)).map(([group,items]) => '<section class="card search-group"><h2>' + esc(group) + ' <span class="muted small">' + items.length + '</span></h2><ul class="search-results">'
                    + items.map(item => '<li><a data-nav href="' + item.url + '"><span class="search-title">' + highlight(item.label,query) + '</span><small>' + esc(item.detail) + '</small>'
                        + (item.snippet ? '<span class="search-snippet">' + highlight(item.snippet,query) + '</span>' : '') + '</a></li>').join('') + '</ul></section>').join(''));
}

function commandPalette() {
    if (document.querySelector('.palette')) return;
    const index = searchIndex();
    const starters = index.filter(item => item.group === 'Acțiuni').slice(0,6);
    const dialog = openDialog('Caută peste tot','<input class="palette-input" type="search" role="combobox" aria-expanded="true" aria-controls="palette-results" aria-autocomplete="list" placeholder="Factură, client, CUI, sumă, pagină, „km”…" aria-label="Caută" autocomplete="off"><ul class="palette-results" id="palette-results" role="listbox" aria-label="Rezultate"></ul><p class="palette-hint muted">↑ ↓ navigare · Enter deschide · Esc închide · caută în facturi, plăți, documente, ghiduri și setări</p>');
    dialog.classList.add('palette');
    const input = q('.palette-input',dialog), list = q('.palette-results',dialog);
    let results = [], active = 0;
    const draw = () => {
        const query = input.value;
        const found = query.trim() ? searchItems(index,query) : starters;
        results = found.slice(0,10);
        if (query.trim() && found.length) results.push({label:'Vezi toate cele ' + found.length + ' rezultate pentru „' + query.trim() + '”', detail:'Toate', url:href('search') + '?q=' + encodeURIComponent(query.trim()), all:true});
        active = Math.min(active,Math.max(0,results.length - 1));
        list.innerHTML = results.map((item,i) => '<li role="option" id="palette-option-' + i + '" data-index="' + i + '" aria-selected="' + (i === active) + '"' + (item.all ? ' class="palette-all"' : '') + '><div><span>' + (item.all ? esc(item.label) : highlight(item.label,query)) + '</span>'
            + (item.snippet ? '<em>' + highlight(item.snippet,query) + '</em>' : '') + '</div><small>' + esc(item.group && !item.all ? item.group : item.detail) + '</small></li>').join('')
            || '<li class="muted">Niciun rezultat. Încearcă alt cuvânt.</li>';
        if (results[active]) input.setAttribute('aria-activedescendant','palette-option-' + active);
        else input.removeAttribute('aria-activedescendant');
    };
    const go = i => {
        const item = results[i];
        if (!item) return;
        dialog.close();
        const link = document.createElement('a');
        link.href = item.url; link.dataset.nav = '';
        app.append(link); link.click(); link.remove();
    };
    input.addEventListener('input',() => { active = 0; draw(); });
    input.addEventListener('keydown',event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            active = (active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(1,results.length);
            draw();
            list.children[active]?.scrollIntoView({block:'nearest'});
        } else if (event.key === 'Enter') { event.preventDefault(); go(active); }
    });
    list.addEventListener('click',event => { const option = event.target.closest('[data-index]'); if (option) go(Number(option.dataset.index)); });
    draw();
    input.focus();
}


// A link that names only the e-Factura message (e.g. from the to-do list): the server reads the invoice XML
// (supplier, number, date, total) and the form opens prefilled, as from the e-Factura page.
let efPrefilling = '';
async function efPrefillPurchase(message) {
    efPrefilling = message;
    try {
        const result = await api('efactura-purchase',{message});
        data = await api('data');
        const {page:target, id:targetId, ...fields} = result.query;
        history.replaceState(null,'',href(target,targetId) + '?' + new URLSearchParams(fields));
        efPrefilling = '';
    } catch (failure) {
        // Keep the guard: the plain form opens and the PDF is still attached on save.
        toast(failure.message,'error');
    }
    render();
}

function render() {
    flushInvoice = undefined;
    if (location.pathname + location.search !== holderPage) { holderPage = location.pathname + location.search; holderAsked.clear(); }
    const {page, id, params} = route();
    const efMessage = page === 'purchases' && id === 'new' && !params.has('title') ? params.get('efactura_message') || '' : '';
    if (/^\d{1,30}$/.test(efMessage) && efPrefilling !== efMessage) {
        efPrefillPurchase(efMessage);
        app.innerHTML = '<main id="content" class="loading"><p class="muted">Se citește factura din e-Factura…</p></main>';
        return;
    }
    let row = data.rows.find(item => item.id === id && item.kind === page)
        || (page === 'filings' && id === 'new-d700' ? {title:'Cod special de TVA',type:'D700',status:'Depusă'}
            : page === 'filings' && id === 'new-f150' ? {title:'Înregistrare PFA în SPV',type:'F150',status:'Depusă',date:data.today} : {});
    if (id === 'new' && data.modules[page]) {
        const source = page === 'invoices' && data.rows.find(item => item.kind === 'invoices' && item.id === params.get('from'));
        if (source) {
            const {kind, ...copy} = duplicateInvoiceInput(source);
            // From a reminder about some lines: only those.
            const only = (params.get('lines') || '').split(',').filter(value => /^\d+$/.test(value)).map(Number);
            if (only.length) copy.lines = copy.lines.filter((line,index) => only.includes(index));
            row = copy;
        }
        const allowed = Object.keys(data.modules[page][2]).concat(page === 'invoices' ? ['client'] : page === 'purchases' ? ['efactura_message'] : []);
        for (const [key,value] of params) if (allowed.includes(key) && !['page','id'].includes(key)) row[key] = value;
    }
    const openTodos = todos().filter(item => !item.done);
    const urgent = openTodos.filter(item => item.due && daysBetween(data.today,item.due) <= 5).length;
    const overdueInvoices = issuedInvoices().filter(item => invoiceState(item) === 'Restantă').length;
    const counts = {home:openTodos.length ? [openTodos.length, urgent ? 'hot' : ''] : null, invoices:overdueInvoices ? [overdueInvoices,'hot'] : null};
    const nav = Object.entries(groups).map(([group,links]) => [group,links.filter(([key]) => !pageOff(key))]).filter(([,links]) => links.length).map(([group,links]) => '<section><p>' + group + '</p>' + links.map(([key,label,icon]) =>
        '<a data-nav href="' + href(key) + '"' + (page === key ? ' aria-current="page"' : '') + '><span>' + icon + '</span>' + label
        + (counts[key] ? '<em class="nav-count ' + counts[key][1] + '">' + counts[key][0] + '</em>' : '') + '</a>').join('') + '</section>').join('');
    const content = pageOff(page) ? featureOffPage(page) : page === 'home' ? dashboard() : page === 'card' ? businessCard() : page === 'partners' ? partnersPage() : page === 'trips' && !id ? tripsPage() : page === 'growth' ? growthPage() : page === 'scout' ? scoutPage() : page === 'time' ? timePage(id) : page === 'documents' ? (id ? documentForm(row) : documentsPage()) : page === 'guides' ? guides(id) : page === 'tutorials' ? tutorialsPage(id) : page === 'vat' ? vatPage(id) : page === 'reports' ? reportsPage(id) : page === 'yearend' ? yearEndPage(id) : page === 'search' ? searchPage(params.get('q') || '') : page === 'taxes' ? (id === 'd212' ? d212Page() : taxScreen()) : page === 'settings' ? settings() : page === 'efactura' ? efacturaPage()
        : data.modules[page] ? (id === 'import' && page === 'transactions' ? importForm() : id === 'estimate' && page === 'payroll' ? payrollEstimate() : id ? (page === 'invoices' ? invoiceForm(row) : standardForm(page,row)) : list(page))
        : '<h1>Pagina nu există</h1>';
    app.innerHTML = '<div class="layout"><aside id="main-navigation"><button type="button" data-action="menu" class="menu-close" aria-label="Închide meniul" aria-controls="main-navigation" aria-expanded="false">✕</button><a class="brand" data-nav href="' + href('home') + '"><span class="logo">C</span> Contur</a><nav>' + nav
        + '</nav></aside><div class="workspace"><button type="button" data-action="menu" class="menu-backdrop" aria-label="Închide meniul" tabindex="-1"></button><header class="topbar"><button type="button" data-action="menu" class="menu" aria-label="Meniu" aria-controls="main-navigation" aria-expanded="false">☰</button>'
        + '<button type="button" class="palette-trigger" data-action="palette" aria-keyshortcuts="Control+K Meta+K"><span>⌕ Caută sau sari la…</span><kbd>' + (/Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl') + ' K</kbd></button><a class="card-trigger" data-nav href="' + href('card') + '"' + (page === 'card' ? ' aria-current="page"' : '') + ' title="Datele firmei: CUI, IBAN" aria-label="Datele firmei: CUI, IBAN"><span aria-hidden="true">🪪</span> CUI</a>'
        + '<div class="topbar-actions">' + timerChip() + '<a class="primary small-button" data-nav href="' + href('invoices','new') + '">＋ Factură</a><span class="topbar-name">' + esc(data.profile.name) + '</span>'
        + button('Ieși','logout','class="text-button"') + '</div></header><main id="content" tabindex="-1" data-page="' + esc(page) + '">' + content + '</main>' + appFooter() + '</div></div>';
    if (q('#filter')) q('#filter').oninput = () => filterList(page);
    if (page === 'invoices') bindInvoiceSummary();
    if (page === 'yearend') syncYearEndSheets();
    if (pageOff(page)) return;
    if (page === 'scout') bindScoutPage();
    if (page === 'growth') bindWorldMap();
    if (page === 'partners') bindPartnersPage();
    if (page === 'trips' && !id) bindTripsPage();
    if (page === 'time') bindTimePage();
    if (page === 'documents') bindDocuments(row);
    if (page === 'clients' && q('#record-form')) bindClientForm(q('#record-form'));
    if (page === 'transactions' && q('#record-form')) {
        const form = q('#record-form');
        const purchase = form.elements.purchase, picker = purchase?.closest('[data-lookup]');
        const note = document.createElement('small');
        note.className = 'field-help';
        note.setAttribute('aria-live','polite');
        picker?.append(note);
        const update = () => {
            const payment = form.elements.type.value === 'Plată';
            if (picker) picker.hidden = !payment;
            if (!payment || !purchase || purchase.value) return;
            // The only unpaid purchase with exactly this amount and currency is most likely the one paid.
            const amount = Number(form.elements.amount.value), currency = form.elements.currency.value.trim().toUpperCase() || 'RON';
            const matches = amount > 0 ? data.rows.filter(item => item.kind === 'purchases' && item.currency === currency
                && purchaseState(item).state !== 'Plătită' && Math.abs(purchaseState(item).left - amount) < 0.005) : [];
            if (matches.length === 1) {
                setPicker(purchase,matches[0].id);
                note.textContent = 'Aleasă automat: singura achiziție neplătită cu această sumă. Schimb-o dacă nu e cea corectă.';
            }
        };
        // Choosing a purchase fills in what is still empty: explanation, amount left, currency, document.
        purchase?.addEventListener('change',event => {
            const chosen = data.rows.find(item => item.kind === 'purchases' && item.id === purchase.value);
            note.textContent = '';
            if (!chosen) return;
            const set = (name, value) => { if (form.elements[name] && !form.elements[name].value.trim() && value) form.elements[name].value = value; };
            set('title', chosen.title);
            set('amount', purchaseState(chosen).left.toFixed(2));
            set('reference', chosen.reference);
            if (!form.elements.amount.value || form.elements.currency.value === 'RON') form.elements.currency.value = chosen.currency;
            form.elements.currency.dispatchEvent(new Event('input',{bubbles:true}));
        });
        ['change','input'].forEach(type => form.elements.amount.addEventListener(type,update));
        form.elements.type.addEventListener('change',update);
        form.elements.currency.addEventListener('change',update);
        update();
    }
    if (page === 'products' && q('#record-form')) bindProductForm(q('#record-form'));
    if (page === 'invoices' && q('#reminder-card')) bindInvoiceReminders(row);
    if (page === 'reminders' && q('#record-form')) bindReminderLines(q('#record-form'));
    if (page === 'purchases' && q('#record-form')) {
        const form = q('#record-form');
        // "Paid": show the payment date and method; the payment date follows the purchase date until changed.
        const paid = form.elements.paid, payDate = form.elements.pay_date;
        if (paid) {
            const toggle = () => { q('[data-pay-fields]',form).hidden = !paid.checked; payDate.required = paid.checked; };
            paid.addEventListener('change',toggle);
            toggle();
            let follow = true;
            payDate.addEventListener('input',() => { follow = false; });
            form.elements.date.addEventListener('change',() => { if (follow) payDate.value = form.elements.date.value; });
        }
        // Receipt types: set the explanation and the category (the deductible share follows the category).
        form.querySelectorAll('[data-bon-category]').forEach(chip => chip.addEventListener('click',() => {
            form.querySelectorAll('[data-bon-category]').forEach(other => other.setAttribute('aria-pressed',String(other === chip)));
            const titles = BON_TYPES.map(([label,category]) => category ? label.split(',')[0] : '');
            if (!form.elements.title.value.trim() || titles.includes(form.elements.title.value)) form.elements.title.value = chip.dataset.bonTitle;
            form.elements.category.value = chip.dataset.bonCategory;
            form.elements.category.dispatchEvent(new Event('change',{bubbles:true}));
            (chip.dataset.bonCategory ? form.elements.amount : form.elements.title).focus();
        }));
        form.querySelector('[data-receipt-photo]')?.addEventListener('change',event => readReceipt(form,event.target));
        // Choosing a supplier fills in its saved explanation, unless you already typed your own.
        let filled = '';
        form.elements.supplier?.addEventListener('change',() => {
            const note = data.rows.find(item => item.kind === 'suppliers' && item.id === form.elements.supplier.value)?.note || '';
            const title = form.elements.title;
            if (note && (!title.value.trim() || title.value === filled || /^Factură /.test(title.value))) title.value = filled = note;
        });
    }
    if (page === 'suppliers' && q('#record-form')) q('#record-form').addEventListener('click',event => {
        const trigger = event.target.closest('[data-action=company-lookup]');
        if (trigger) lookupCompany(q('#record-form'), trigger);
    });
    if (q('#record-form')) bindFinancialForm(q('#record-form'),page,row);
    if (q('#record-form')) applyExamples(q('#record-form'),page);
    if (q('#record-form')) q('#record-form').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        await submitForm(form,async () => {
            const isNew = !row.id;
            const {document: file, ...fields} = values(form);
            const result = await api('save',{...fields,kind:page,id:row.id,revision:row.revision});
            Object.assign(row,result.record);
            // A document chosen in the form (photo of the receipt, invoice PDF) is attached once the record exists.
            if (file instanceof File && file.size) {
                const upload = new FormData();
                upload.set('id',result.record.id);
                upload.set('revision',result.record.revision);
                upload.set('file',await uploadable(file));
                try { await api('attach',upload); }
                catch (failure) { result.attachError = 'Salvat, dar documentul nu a putut fi atașat: ' + failure.message; }
            }
            await refresh(page,result.record.id);
            if (result.attachError) toast(result.attachError,'error');
            else toast(isNew ? data.modules[page][1] + ' salvat' + (values(form).efactura_message ? ', cu factura atașată' : '') : 'Modificările au fost salvate');
        });
    };
    if (q('#attach')) q('#attach').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const payload = new FormData(form);
        payload.set('id',row.id);
        payload.set('revision',row.revision);
        await submitForm(form,async () => {
            if (payload.get('file') instanceof File) payload.set('file',await uploadable(payload.get('file')));
            const result = await api('attach',payload);
            Object.assign(row,result.record);
            form.reset();
            await refresh(page,row.id);
        });
    };
    bindLogoCard();
    bindRecurring();
    if (page === 'invoices' && params.get('remind') === '1' && row.status === 'Emisă') {
        history.replaceState(null,'',href('invoices',row.id));     // open the dialog only once
        emailInvoice(row,'reminder');
    }
    if (q('#search-form')) q('#search-form').onsubmit = event => {
        event.preventDefault();
        history.pushState(null,'',href('search') + '?q=' + encodeURIComponent(event.currentTarget.elements.q.value.trim()));
        render();
    };
    if (q('#theme-card')) bindThemeCard();
    if (q('#features-card')) bindFeaturesCard();
    if (q('#backup-card')) bindBackupCard();
    if (q('#profile')) q('#profile').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        await submitForm(form,async () => {
            await api('profile',values(form));
            data = await api('data');
            q('[data-form-status]',form).textContent = 'Profil salvat.';
            toast('Profil salvat');
        });
    };
    if (q('#mentions-form')) {
        const form = q('#mentions-form');
        form.onsubmit = async event => {
            event.preventDefault();
            await submitForm(form,async () => {
                data.mentions = (await api('mentions',values(form))).mentions;
                toast('Mențiunile au fost salvate. Se aplică facturilor emise de acum înainte.');
            });
        };
    }
    if (q('#mailersend')) {
        const form = q('#mailersend');
        form.onsubmit = async event => {
            event.preventDefault();
            await submitForm(form,async () => {
                data.notify = (await api('mailersend',values(form))).notify;
                render();
                toast('Tokenul MailerSend a fost salvat');
            });
        };
        form.addEventListener('click',async event => {
            const action = event.target.closest('[data-action]')?.dataset.action;
            if (action === 'notify-test') await submitForm(form,async () => {
                const result = await api('notify-test',{});
                q('[data-form-status]',form).textContent = 'E-mail de test trimis prin ' + (result.via === 'mailersend' ? 'MailerSend' : 'PHP mail()') + '.';
            });
            if (action === 'mailersend-remove' && await confirmAction('Ștergi tokenul MailerSend?','Notificările vor fi trimise prin funcția mail() a găzduirii.','Șterge')) await submitForm(form,async () => {
                data.notify = (await api('mailersend',{remove:true})).notify;
                render();
            });
        });
    }
    if (q('#ef-settings')) q('#ef-settings').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        await submitForm(form,async () => {
            const result = await api('efactura-settings',values(form));
            data.efactura = result.efactura;
            render();
            toast('Setările e-Factura au fost salvate');
        });
    };
    if (q('select[data-kind=cor]') && !corList) loadCor().then(fillCorSelects).catch(() => {});
    if (page === 'payroll' && q('#record-form [data-action=payroll-fill]')) {
        const form = q('#record-form');
        // Picking an employee brings the gross salary from the contract, if the field is still empty.
        form.elements.employee?.addEventListener('change',() => {
            const employee = data.rows.find(item => item.id === form.elements.employee.value);
            if (employee?.amount && !form.elements.gross.value) form.elements.gross.value = employee.amount;
        });
        q('[data-action=payroll-fill]',form).onclick = () => {
            const gross = Number(String(form.elements.gross.value).replace(',','.'));
            if (!(gross > 0)) { error('Scrie întâi salariul brut.',form); form.elements.gross.focus(); return; }
            const m = payrollMath(gross);
            for (const key of ['cas','cass','tax','cam']) form.elements[key].value = m[key].toFixed(2);
            toast('Sumele au fost calculate: net ' + format(m.net) + ' lei, cost total ' + format(m.total) + ' lei.');
        };
    }
    if (q('#pay-estimate')) q('#pay-estimate').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        await submitForm(form,async () => {
            q('#pay-result').innerHTML = '';
            const result = await api('payroll-estimate',values(form));
            const notes = {net:'Banii pe care îi primește salariatul.', cas:'25% din brut, pentru pensia lui; îl reții și îl plătești tu la ANAF.', cass:'10% din brut, pentru sănătatea lui; tot prin tine.',
                tax:'10% din brut minus CAS, CASS și deducere.', cam:'2,25% din brut, plătită de tine peste salariu.', extra:'Diferențele pe care le-ai trecut ca suportate de PFA.',
                budget:'Tot ce declari în D112 și plătești la ANAF până pe 25 a lunii următoare.', total:'Net + ce merge la stat: cât scoți tu din buzunar.'};
            q('#pay-result').innerHTML = '<dl class="pay-explained">' + Object.entries({net:'Net pentru salariat',cas:'CAS reținut',cass:'CASS reținut',
                tax:'Impozit reținut',cam:'CAM suportată de PFA',extra:'Alte diferențe suportate de PFA',budget:'Total către buget',total:'Cost total PFA'})
                .filter(([key]) => key !== 'extra' || Number(result.extra))
                .map(([key,label]) => '<div><dt>' + label + ' <strong>' + format(result[key]) + ' lei</strong></dt><dd>' + notes[key] + '</dd></div>').join('') + '</dl>' + payrollBar(result)
                + '<p><a class="secondary" data-nav href="' + href('payroll','new') + '?' + new URLSearchParams({period:form.elements.period.value, gross:String(result.gross), cas:String(result.cas), cass:String(result.cass),
                    tax:String(result.tax), cam:String(result.cam), extra:String(result.extra || 0), title:'Salariu ' + monthLabel(form.elements.period.value)}) + '">＋ Creează statul de plată din acest calcul</a></p>';
            q('[data-form-status]',form).textContent = 'Calcul finalizat.';
        });
    };
    if (q('[data-action=tax-prefill]')) {
        const trigger = q('[data-action=tax-prefill]'), status = q('[data-tax-ai-status]');
        // The server answers at once and the assistant works in the background: ask for the state until it is done.
        const wait = async state => {
            trigger.disabled = true;
            status.textContent = 'Asistentul citește evidența și caută regulile actuale… durează de obicei 1-3 minute. Poți lăsa pagina deschisă.';
            const started = Date.now();
            while (state.job?.status === 'running' && Date.now() - started < 35 * 60000) {
                await new Promise(resolve => setTimeout(resolve,4000));
                if (!document.body.contains(trigger)) return;    // the page was left; the result waits on the server
                state = await api('tax-prefill-state').catch(() => state);
            }
            data.taxPrefillJob = state.job;
            if (state.job?.status === 'failed' || state.job?.status === 'running') throw new Error(state.job.error || 'Asistentul nu a terminat. Încearcă din nou.');
            data.taxPrefill = state.prefill;
            render();
            q('#tax-form')?.requestSubmit();
            toast('Formular completat de asistent. Verifică valorile.');
        };
        const failed = failure => { trigger.disabled = false; status.textContent = ''; error(failure.message,q('#tax-form') || app); };
        trigger.onclick = () => api('tax-prefill',values(q('#tax-form'))).then(wait).catch(failed);
        if (data.taxPrefillJob?.status === 'running') wait({job:data.taxPrefillJob}).catch(failed);
    }
    bindD212();
    if (q('#tax-form')) q('#tax-form').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        await submitForm(form,async () => {
            q('#tax-result').innerHTML = '';
            const result = await api('estimate',values(form));
            const details = (label,item) => '<section class="card"><h3>' + label + '</h3>'
                + [['Venit net fiscal estimat',item.net],['Bază CAS',item.casBase],['CAS',item.cas],
                    ['Bază CASS înainte de completarea la minim',item.cassBase],['CASS',item.cass],
                    ['Venit impozabil după deduceri',item.taxable],['Impozit',item.tax],
                    ['Total estimat',item.total],['Rămas după plăți',item.remaining]].map(([name,value]) =>
                    '<p>' + name + ' <strong>' + format(value) + ' lei</strong></p>').join('') + '</section>';
            q('#tax-result').innerHTML = taxThresholdNote(result.forecast) + (result.assumptions ? '<p><strong>De verificat</strong> · Pentru răspunsurile „Nu știu”, estimarea presupune că nu se aplică scutiri sau excepții.</p>' : '')
                + (Number(data.summary?.depreciation) > 0 ? '<p class="form-help">Venitul net include amortizarea mijloacelor fixe: <strong>' + format(data.summary.depreciation) + ' lei</strong> deductibili în ' + data.today.slice(0,4) + ' (<a data-nav href="' + href('assets') + '">Mijloace fixe</a>).</p>' : '')
                + '<div class="fields">' + details('Pe baza evidenței',result.actual) + details('Prognoză la final de an',result.forecast) + '</div>';
            q('[data-form-status]',form).textContent = 'Calcul finalizat.';
        });
    };
    if (q('#csv')) bindImport();
    if (q('#invoice-form')) bindInvoice(row);
}

// Invoice list: the period shown (a month, a year or everything; kept while navigating) and how it is going.
let invoicePeriod = null;    // 'YYYY-MM', 'YYYY' or '' for everything; null until chosen: the current year
const shownInvoicePeriod = () => invoicePeriod ?? data.today.slice(0,4);
const inInvoicePeriod = row => { const period = shownInvoicePeriod(); return !period || String(row.date || '').startsWith(period) || (row.status !== 'Emisă' && !row.date); };
const monthShort = Array.from({length:12},(_, index) => new Intl.DateTimeFormat(uiLocale,{month:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2026,index,1))).replace('.','').toLowerCase());
const compactLei = value => new Intl.NumberFormat('ro-RO',{notation:'compact', maximumFractionDigits:1}).format(value);

// Days of a month or months of a year, as date prefixes.
function periodBuckets(period) {
    if (period.length === 4) return monthShort.map((_, index) => period + '-' + String(index + 1).padStart(2,'0'));
    const days = new Date(Date.UTC(Number(period.slice(0,4)), Number(period.slice(5,7)), 0)).getUTCDate();
    return Array.from({length:days}, (_, index) => period + '-' + String(index + 1).padStart(2,'0'));
}

function invoicePeriodStep(period, step) {
    return period.length === 4 ? String(Number(period) + step) : shiftMonth(period, step);
}

function invoiceSummary() {
    const period = shownInvoicePeriod(), kind = !period ? 'all' : period.length === 4 ? 'year' : 'month', today = data.today;
    const invoices = issuedInvoices().filter(row => row.date);
    const income = data.rows.filter(row => row.kind === 'transactions' && row.type === 'Încasare' && row.date);
    const received = row => Number(row.ron || 0) || Number(row.amount) * Number(row.rate || 1);
    const invoicedIn = prefix => invoices.filter(row => row.date.startsWith(prefix)).reduce((sum,row) => sum + ronOf(row),0);
    const collectedIn = prefix => income.filter(row => row.date.startsWith(prefix)).reduce((sum,row) => sum + received(row),0);
    const inPeriod = invoices.filter(row => row.date.startsWith(period));
    const openRows = inPeriod.filter(row => Number(row.total) > 0 && outstandingOf(row) > .005);
    const open = openRows.reduce((sum,row) => sum + outstandingOf(row) * Number(row.rate || 1),0);
    const overdue = openRows.filter(row => invoiceState(row) === 'Restantă').reduce((sum,row) => sum + outstandingOf(row) * Number(row.rate || 1),0);
    const overdueElsewhere = period ? invoices.filter(row => !row.date.startsWith(period) && invoiceState(row) === 'Restantă').length : 0;
    const totals = {invoiced:invoicedIn(period), collected:collectedIn(period)};
    const label = kind === 'all' ? 'Toate facturile' : kind === 'year' ? 'Anul ' + period : monthLabel(period);
    const current = period && today.startsWith(period);
    const controls = '<div class="overview-controls"><div class="chips" role="group" aria-label="Perioada">' + [['month','Lună'],['year','An'],['all','Tot']]
        .map(([value,text]) => '<button type="button" class="chip" data-invoice-period="' + value + '" aria-pressed="' + (kind === value) + '">' + text + '</button>').join('') + '</div>'
        + (period ? '<div class="period-step"><button type="button" class="chip" data-invoice-step="-1" aria-label="Perioada anterioară">←</button><strong>' + esc(label) + '</strong>'
            + '<button type="button" class="chip" data-invoice-step="1" aria-label="Perioada următoare"' + (current || period > today ? ' disabled' : '') + '>→</button></div>' : '') + '</div>';

    // Compared with the previous month or year, up to the same day (or month) while the period is still running.
    const W = overviewWidth, H = 150, left = 64, right = 8, top0 = 8, bottom = 22, plot = H - top0 - bottom;
    let compare = () => '', chart;
    if (kind === 'all') {
        const years = [...new Set([...invoices, ...income].map(row => row.date.slice(0,4)))].sort();
        const values = years.map(year => [year, invoicedIn(year), collectedIn(year)]);
        const top = niceCeiling(Math.max(1, ...values.flatMap(([, a, b]) => [a, b])));
        const slot = (W - left - right) / Math.max(values.length, 1), bar = Math.min(18, slot / 3);
        const y = value => top0 + plot * (1 - Math.max(0, value) / top);
        chart = values.length ? '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Facturat și încasat pe ani">' + chartGrid(top, 0, y, left, W)
            + values.map(([year, invoiced, collected], index) => { const x = left + slot * index + slot / 2;
                return '<g class="bar-group' + (year === today.slice(0,4) ? ' current' : '') + '" data-hover="' + index + '">'
                    + '<rect class="bar-invoiced" x="' + (x - bar - 1).toFixed(1) + '" y="' + y(invoiced).toFixed(1) + '" width="' + bar.toFixed(1) + '" height="' + (y(0) - y(invoiced)).toFixed(1) + '" rx="3"/>'
                    + '<rect class="bar-collected" x="' + (x + 1).toFixed(1) + '" y="' + y(collected).toFixed(1) + '" width="' + bar.toFixed(1) + '" height="' + (y(0) - y(collected)).toFixed(1) + '" rx="3"/>'
                    + '<text x="' + x.toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle">' + year + '</text></g>'; }).join('') + '</svg>' : '';
        overviewHover = {width:W, points:values.map(([year, invoiced, collected], index) => ({x:left + slot * index + slot / 2, y:Math.min(y(invoiced), y(collected)), gap:bar + 10, title:'Anul ' + year,
            rows:[['invoiced','Facturat',invoiced], ['collected','Încasat',collected]], note:invoiced ? Math.round(collected / invoiced * 100) + '% din facturat a fost încasat' : ''}))};
    } else {
        const buckets = periodBuckets(period), previous = invoicePeriodStep(period,-1), before = periodBuckets(previous);
        const running = (keys, of) => { let sum = 0; return keys.map(key => sum += of(key)); };
        const lines = {invoiced:running(buckets, invoicedIn), collected:running(buckets, collectedIn), previous:running(before, invoicedIn), previousCollected:running(before, collectedIn)};
        const cut = current ? buckets.findIndex(key => today.startsWith(key) || key === today) : period > today ? -1 : buckets.length - 1;
        const at = (line, index) => line[Math.min(Math.max(index,0), line.length - 1)] || 0;
        const previousLabel = kind === 'year' ? previous : monthLabel(previous);
        // Short on the card; the whole sentence, with the earlier amount, on hover.
        compare = (now, line) => {
            const then = at(line, current ? cut : line.length - 1);
            if (!then && !now) return '';
            const change = then ? Math.round((now - then) / Math.abs(then) * 100) : null;
            const full = 'Față de ' + (current ? (kind === 'year' ? 'aceeași lună din ' : 'aceeași zi din ') : '') + previousLabel + ': ' + format(then) + ' lei';
            return '<span class="trend ' + (now >= then ? 'up' : 'down') + '" title="' + esc(full) + '">' + (change === null ? '▲' : (change >= 0 ? '▲ ' : '▼ ') + Math.abs(change) + '%') + '</span> față de ' + esc(previousLabel);
        };
        compare.invoiced = lines.previous; compare.collected = lines.previousCollected;
        const shown = cut + 1, all = [...lines.invoiced.slice(0,shown), ...lines.collected.slice(0,shown), ...lines.previous];
        const top = niceCeiling(Math.max(1, ...all)), low = Math.min(0, ...all), n = buckets.length;
        const x = index => left + (W - left - right) * (n === 1 ? 0 : index / (n - 1));
        const y = value => top0 + plot * (top - value) / (top - low);
        const path = (line, count) => smoothPath(line.slice(0,count).map((value,index) => [x(index), y(value)]));
        const ticks = kind === 'year' ? buckets.map((_, index) => index) : [0,9,19,n - 1];
        const base = y(Math.max(low,0)).toFixed(1);
        const pointTitle = index => kind === 'year' ? monthLabel(buckets[index]) : new Intl.DateTimeFormat(uiLocale,{weekday:'short', day:'numeric', month:'long', timeZone:'UTC'}).format(new Date(buckets[index] + 'T00:00:00Z'));
        const added = (line, index) => line[index] - (index ? line[index - 1] : 0);
        overviewHover = {width:W, points:buckets.map((_, index) => ({x:x(index), title:pointTitle(index), future:index >= shown,
            dots:{invoiced:index < shown ? y(lines.invoiced[index]) : null, collected:index < shown ? y(lines.collected[index]) : null, previous:index < lines.previous.length ? y(lines.previous[index]) : null},
            rows:[...(index < shown ? [['invoiced','Facturat',lines.invoiced[index],added(lines.invoiced,index)], ['collected','Încasat',lines.collected[index],added(lines.collected,index)]] : []),
                ...(index < lines.previous.length ? [['previous',previousLabel,lines.previous[index]]] : [])],
            note:index < shown ? '' : 'Încă nu a venit'}))};
        chart = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(label) + ': facturat ' + format(totals.invoiced) + ' lei, încasat ' + format(totals.collected) + ' lei">'
            + chartGrid(top, low, y, left, W)
            + ticks.map(index => '<text x="' + x(index).toFixed(1) + '" y="' + (H - 5) + '" text-anchor="' + (index === 0 ? 'start' : index === n - 1 ? 'end' : 'middle') + '">' + (kind === 'year' ? monthShort[index] : index + 1) + '</text>').join('')
            + '<path class="line-previous" d="' + path(lines.previous, n) + '"/>'
            + (shown > 0 ? '<path class="area-invoiced" d="' + path(lines.invoiced, shown) + 'L' + x(shown - 1).toFixed(1) + ' ' + base + 'L' + x(0).toFixed(1) + ' ' + base + 'Z"/>'
                + '<path class="line-invoiced" d="' + path(lines.invoiced, shown) + '"/><path class="line-collected" d="' + path(lines.collected, shown) + '"/>'
                + (current ? '<line class="today-line" x1="' + x(cut).toFixed(1) + '" x2="' + x(cut).toFixed(1) + '" y1="' + top0 + '" y2="' + y(low).toFixed(1) + '"/>' : '')
                + '<circle class="dot-invoiced" cx="' + x(cut).toFixed(1) + '" cy="' + y(lines.invoiced[cut]).toFixed(1) + '" r="3.5"/><circle class="dot-collected" cx="' + x(cut).toFixed(1) + '" cy="' + y(lines.collected[cut]).toFixed(1) + '" r="3.5"/>' : '')
            + '<g class="hover-mark" visibility="hidden"><line class="hover-line" y1="' + top0 + '" y2="' + (top0 + plot) + '"/><circle class="hover-dot dot-invoiced" r="5"/><circle class="hover-dot dot-collected" r="5"/><circle class="hover-dot dot-previous" r="4"/></g>'
            + '<rect class="hover-area" x="' + left + '" y="' + top0 + '" width="' + (W - left - right) + '" height="' + plot + '"/></svg>';
    }
    const count = inPeriod.length;
    const stat = (title, value, note, tone = '') => '<div class="summary-stat' + tone + '"><p>' + title + '</p><strong>' + format(value) + ' <small>lei</small></strong>' + (note ? '<span class="muted small">' + note + '</span>' : '') + '</div>';
    const openNote = openRows.length ? (openRows.length === 1 ? 'o factură' : openRows.length + ' facturi') + (overdue > .005 ? ' · <span class="overdue-text">' + format(overdue) + ' lei restante</span>' : '') : count ? 'totul încasat' : '';
    return '<header class="card-head"><h2>Facturat și încasat</h2>' + controls + '</header>'
        + '<div class="overview-body"><div class="summary-stats">'
        + stat('Facturat', totals.invoiced, count + (count === 1 ? ' factură' : ' facturi') + (compare.invoiced && compare(totals.invoiced, compare.invoiced) ? ' · ' + compare(totals.invoiced, compare.invoiced) : ''), ' key-invoiced')
        + stat('Încasat', totals.collected, compare.collected ? compare(totals.collected, compare.collected) : '', ' key-collected')
        + stat('De încasat', open, openNote)
        + '</div>'
        + (chart ? '<div class="chart invoice-chart">' + chart + '<div class="chart-tip" role="status" aria-live="polite" hidden></div><div class="legend invoice-legend"><span class="key-invoiced">Facturat</span><span class="key-collected">Încasat</span>'
            + (kind === 'all' ? '' : '<span class="key-previous">Facturat ' + esc(kind === 'year' ? invoicePeriodStep(period,-1) : monthLabel(invoicePeriodStep(period,-1))) + '</span><span class="muted">cumulat</span>') + '</div></div>' : '') + '</div>'
        + (overdueElsewhere ? '<p class="notice warn">' + (overdueElsewhere === 1 ? 'O factură restantă e' : overdueElsewhere + ' facturi restante sunt') + ' din altă perioadă. <button type="button" class="text-button" data-invoice-period="all">Arată tot</button></p>' : '');
}

// A smooth line through the points that never overshoots them (monotone cubic, Fritsch–Butland tangents): a running total stays flat where nothing happened.
function smoothPath(points) {
    if (!points.length) return '';
    const round = value => value.toFixed(1);
    if (points.length < 3) return points.map(([px,py],index) => (index ? 'L' : 'M') + round(px) + ' ' + round(py)).join('');
    const slopes = points.slice(1).map(([px,py],index) => (py - points[index][1]) / (px - points[index][0]));
    const tangents = points.map((_, index) => {
        if (index === 0) return slopes[0];
        if (index === points.length - 1) return slopes[index - 1];
        const a = slopes[index - 1], b = slopes[index];
        return a * b <= 0 ? 0 : 2 * a * b / (a + b);    // harmonic mean: flat next to a flat stretch, no overshoot
    });
    return 'M' + round(points[0][0]) + ' ' + round(points[0][1]) + points.slice(1).map(([px,py],index) => {
        const [qx,qy] = points[index], third = (px - qx) / 3;
        return 'C' + round(qx + third) + ' ' + round(qy + tangents[index] * third) + ' ' + round(px - third) + ' ' + round(py - tangents[index + 1] * third) + ' ' + round(px) + ' ' + round(py);
    }).join('');
}

// A round number just above the largest value, for the chart's scale.
function niceCeiling(value) {
    const power = 10 ** Math.floor(Math.log10(value));
    return [1,2,2.5,5,10].map(step => step * power).find(step => step >= value);
}

function chartGrid(top, low, y, left, width) {
    return [0,1,2].map(index => low + (top - low) * index / 2).map(value => '<path class="grid-line" d="M' + left + ' ' + y(value).toFixed(1) + 'H' + width + '"/>'
        + '<text class="axis" x="' + (left - 8) + '" y="' + (y(value) + 4).toFixed(1) + '" text-anchor="end">' + compactLei(value) + '</text>').join('');
}

function bindInvoiceSummary() {
    const card = q('#invoice-overview');
    if (!card) return;
    card.onclick = event => {
        const choice = event.target.closest('[data-invoice-period]'), step = event.target.closest('[data-invoice-step]');
        if (!choice && !step) return;
        const period = shownInvoicePeriod(), anchor = period || data.today.slice(0,4);
        const month = anchor.length === 7 ? anchor : anchor === data.today.slice(0,4) ? data.today.slice(0,7) : anchor + '-12';
        invoicePeriod = step ? invoicePeriodStep(period, Number(step.dataset.invoiceStep))
            : {month, year:anchor.slice(0,4), all:''}[choice.dataset.invoicePeriod];
        card.innerHTML = invoiceSummary();
        fitOverviewChart();
        filterList('invoices');
    };
    card.onpointermove = event => showOverviewTip(card, event);
    card.onpointerdown = event => showOverviewTip(card, event);
    card.onpointerleave = () => hideOverviewTip(card);
    fitOverviewChart();
}

// What the chart shows under the pointer: set by invoiceSummary(), read on hover.
let overviewHover = {width:0, points:[]};

function showOverviewTip(card, event) {
    const box = q('.invoice-chart',card), svg = box && q('svg',box), tip = box && q('.chart-tip',box);
    if (!svg || !tip || !overviewHover.points.length) return;
    const frame = svg.getBoundingClientRect(), scale = frame.width / overviewHover.width;
    const pointer = (event.clientX - frame.left) / scale;
    if (event.clientY < frame.top || event.clientY > frame.bottom || pointer < 0 || pointer > overviewHover.width) return hideOverviewTip(card);
    const point = overviewHover.points.reduce((best, item) => Math.abs(item.x - pointer) < Math.abs(best.x - pointer) ? item : best);
    const mark = q('.hover-mark',svg);
    if (mark) {
        mark.setAttribute('visibility','visible');
        q('.hover-line',mark).setAttribute('x1',point.x);
        q('.hover-line',mark).setAttribute('x2',point.x);
        for (const key of ['invoiced','collected','previous']) {
            const dot = q('.dot-' + key,mark), at = point.dots?.[key];
            dot.setAttribute('visibility',at === null || at === undefined ? 'hidden' : 'visible');
            if (at !== null && at !== undefined) { dot.setAttribute('cx',point.x); dot.setAttribute('cy',at); }
        }
    }
    svg.querySelectorAll('.bar-group').forEach(group => group.classList.toggle('is-hover',Number(group.dataset.hover) === overviewHover.points.indexOf(point)));
    tip.innerHTML = '<p class="chart-tip-title">' + esc(point.title) + '</p><dl>' + point.rows.map(([key,name,value,change]) => '<div class="tip-' + key + '"><dt>' + esc(name) + '</dt><dd>' + format(value) + ' lei'
        + (change ? '<small>' + (change > 0 ? '+' : '−') + format(Math.abs(change)) + '</small>' : '') + '</dd></div>').join('') + '</dl>'
        + (point.note ? '<p class="chart-tip-note">' + esc(point.note) + '</p>' : '');
    tip.hidden = false;
    const x = frame.left - box.getBoundingClientRect().left + point.x * scale;
    const flip = x + tip.offsetWidth + (point.gap || 12) * scale + 4 > box.clientWidth;
    tip.classList.toggle('flip',flip);
    tip.style.left = Math.round(Math.max(0, Math.min(box.clientWidth - tip.offsetWidth, flip ? x - tip.offsetWidth - (point.gap || 12) * scale : x + (point.gap || 12) * scale))) + 'px';
    tip.style.top = Math.round(Math.max(0, frame.top - box.getBoundingClientRect().top + ((point.dots ? Math.min(...Object.values(point.dots).filter(value => value !== null)) : point.y) || 0) * scale - tip.offsetHeight / 2)) + 'px';
}

function hideOverviewTip(card) {
    const tip = q('.chart-tip',card), mark = q('.hover-mark',card);
    if (tip) tip.hidden = true;
    mark?.setAttribute('visibility','hidden');
    card.querySelectorAll('.bar-group.is-hover').forEach(group => group.classList.remove('is-hover'));
}

// The chart is drawn at the width it is shown at, so its text stays 12px and its height 150px on any screen.
let overviewWidth = 720;
function fitOverviewChart() {
    const card = q('#invoice-overview'), box = card && q('.invoice-chart',card);
    const width = Math.round(box?.clientWidth || 0);
    if (width < 200 || Math.abs(width - overviewWidth) < 6) return;
    overviewWidth = width;
    card.innerHTML = invoiceSummary();
}
let overviewResize;
window.addEventListener('resize',() => { clearTimeout(overviewResize); overviewResize = setTimeout(fitOverviewChart,150); });

// Totals per currency under the list.
function invoiceTotals(rows) {
    const issued = rows.filter(row => row.status === 'Emisă');
    if (!issued.length) return '';
    const totals = {};
    let ron = 0;
    for (const row of issued) {
        totals[row.currency] = (totals[row.currency] || 0) + Number(row.total);
        ron += Number(row.ron || 0) || Number(row.total) * Number(row.rate || 1);
    }
    const open = issued.reduce((sum,row) => sum + outstandingOf(row) * Number(row.rate || 1),0);
    return issued.length + (issued.length === 1 ? ' factură' : ' facturi') + ' · ' + Object.entries(totals).map(([currency,total]) => format(total) + ' ' + esc(currency)).join(' + ')
        + (Object.keys(totals).some(currency => currency !== 'RON') ? ' ≈ <strong>' + format(ron) + ' lei</strong>' : '')
        + (open > 0.005 ? ' · de încasat ≈ ' + format(open) + ' lei' : '');
}

function filterList(page) {
    const needle = lookupNormalize(q('#filter')?.value || '');
    const chip = q('.chip[aria-pressed=true]')?.dataset.filter || 'all';
    const source = page === 'calendar' ? data.calendar : data.rows.filter(item => item.kind === page);
    const shown = source.filter(item => (chip !== 'uncategorised' || missingCategory(item)) && (page !== 'invoices' || (invoiceChip(item,chip) && inInvoicePeriod(item)))
        && lookupNormalize([item.title,item.date,item.status,item.type,item.period,item.taxid,item.reference,item.kind === 'invoices' ? clientName(item) : '',item.total,item.amount,item.price,item.title_en,item.registration,item.category,item.city].join(' ')).includes(needle));
    q('#list').innerHTML = table(shown,page);
    if (q('#list-totals')) q('#list-totals').innerHTML = invoiceTotals(shown);
}

async function refresh(page, id) {
    data = await api('data');
    history.replaceState(null,'',href(page,id));
    render();
}

function previousInvoice(client) {
    return data.rows.filter(item => item.kind === 'invoices' && item.status === 'Emisă' && item.client === client)
        .sort((a,b) => b.date.localeCompare(a.date) || b.number-a.number)[0];
}

function validateInvoice(form) {
    const fail = (control,message) => {
        error(message,form);
        control?.closest('details')?.setAttribute('open','');
        control?.setAttribute('aria-invalid','true');
        control?.focus();
        return false;
    };
    const decimal = /^-?\d{1,12}(?:\.\d{1,8})?$/;
    if (!data.profile.taxid || !data.profile.address) return fail(null,'Completează CUI-ul și adresa emitentului în Setări înainte de emitere.');
    if (!form.elements.client.value) return fail(q('[data-lookup=clients] [role=combobox]',form) || form.elements.client,'Alege un client înainte de emitere.');
    if (!form.elements.date.value) return fail(form.elements.date,'Alege data emiterii.');
    if (!form.elements.due.value || form.elements.due.value < form.elements.date.value) return fail(form.elements.due,'Alege o scadență egală sau ulterioară datei emiterii.');
    const lines = form.querySelectorAll('.invoice-line');
    if (!lines.length) return fail(q('[data-action=line]',form),'Adaugă cel puțin un serviciu sau produs.');
    for (const line of lines) {
        const title = q('[name=title]',line), quantity = q('[name=quantity]',line), price = q('[name=price]',line), vat = q('[name=vat]',line);
        if (!title.value.trim()) return fail(title,'Completează descrierea fiecărei poziții.');
        if (!decimal.test(quantity.value) || Number(quantity.value) < 0.00005) return fail(quantity,'Introdu o cantitate pozitivă, cu punct pentru zecimale.');
        if (!decimal.test(price.value)) return fail(price,'Introdu un preț valid, cu punct pentru zecimale.');
        if (!decimal.test(vat.value || '0') || Number(vat.value || '0') < 0 || Number(vat.value || '0') > 100) return fail(vat,'Introdu o cotă TVA între 0 și 100.');
    }
    if (form.elements.currency.value !== 'RON') {
        if (!decimal.test(form.elements.rate.value) || Number(form.elements.rate.value) < 0.0000005) return fail(form.elements.rate,'Introdu un curs pozitiv în lei.');
        if (!form.elements.rate_date.value) return fail(form.elements.rate_date,'Alege data cursului valutar.');
        if (!form.elements.rate_source.value.trim()) return fail(form.elements.rate_source,'Completează sursa cursului valutar.');
    }
    error('',form);
    return true;
}

function bindInvoiceHints(form) {
    const decimal = /^-?\d{1,12}(?:\.\d{1,8})?$/;
    function check(control, show) {
        if (!control.closest('.invoice-line') || !['title','quantity','price','vat'].includes(control.name)) return;
        if (show) control.dataset.touched = 'true';
        if (!control.dataset.touched) return;
        const value = control.value.trim();
        let message = '';
        if (control.name === 'title' && !value) message = 'Introdu descrierea serviciului sau produsului.';
        if (control.name === 'quantity' && (!decimal.test(value) || Number(value) < 0.00005)) message = 'Introdu o cantitate pozitivă, de exemplu 1 sau 1.5.';
        if (control.name === 'price' && !decimal.test(value)) message = 'Introdu prețul, de exemplu 125.50.';
        if (control.name === 'vat' && value && (!decimal.test(value) || Number(value) < 0 || Number(value) > 100)) message = 'Introdu o cotă între 0 și 100.';
        const wrapper = control.closest('.field');
        let feedback = q('.field-error',wrapper);
        if (!feedback) {
            feedback = document.createElement('small');
            feedback.className = 'field-error';
            feedback.id = 'field-error-' + ++pickerSequence;
            wrapper.append(feedback);
            control.setAttribute('aria-describedby',[control.getAttribute('aria-describedby'),feedback.id].filter(Boolean).join(' '));
        }
        feedback.textContent = message;
        if (message) control.setAttribute('aria-invalid','true');
        else control.removeAttribute('aria-invalid');
    }
    form.addEventListener('focusout',event => check(event.target,true));
    form.addEventListener('input',event => check(event.target,false));
}

// The invoice as sent to the server: header fields plus one object per line.
function invoiceInput(form) {
    const input = values(form);
    lineKeys.forEach(key => delete input[key]);
    input.lines = Array.from(form.querySelectorAll('.invoice-line')).map(line =>
        Object.fromEntries(lineKeys.map(key => [key,q('[name=' + key + ']',line).value]).filter(([key,value]) => value !== '' || !lineOptional.includes(key))));
    return input;
}

function bindInvoice(row) {
    const form = q('#invoice-form');
    let timer;
    let version = 0;
    let savedVersion = 0;
    let pending = 0;
    let lastSaveFailed = false;
    let autoDue = !row.id;
    let id = row.id;
    let revision = row.revision;
    invoiceQueue = Promise.resolve(true);
    invoiceDirty = false;
    invoiceLocation = location.href;
    const output = q('#save-state',form);
    const showVat = invoiceUsesVat(row);
    bindInvoiceHints(form);
    const updateDatesSummary = () => {
        q('#invoice-dates-summary',form).textContent = 'Emitere: ' + (form.elements.date.value || 'necompletată')
            + ' · Scadență: ' + (form.elements.due.value || 'necompletată');
    };
    const updateTotal = () => {
        const currency = form.elements.currency.value;
        const toCents = value => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);
        let total = 0;
        for (const line of form.querySelectorAll('.invoice-line')) {
            const price = q('[name=price]',line).value;
            const base = toCents(Number(q('[name=quantity]',line).value) * Number(price));
            const amount = base + toCents(base * Number(q('[name=vat]',line).value) / 10000);
            const quantity = q('[name=quantity]',line).value;
            const vat = q('[name=vat]',line).value;
            const decimal = /^-?\d{1,12}(?:\.\d{1,8})?$/;
            const valid = q('[name=title]',line).value.trim() && decimal.test(price) && decimal.test(quantity)
                && Number(quantity) > 0 && decimal.test(vat || '0') && Number(vat || '0') >= 0 && Number(vat || '0') <= 100 && Number.isFinite(amount);
            q('[data-line-total]',line).textContent = valid ? format(amount / 100) + ' ' + currency : '—';
            if (valid) total += amount;
        }
        q('#invoice-total',form).textContent = format(total / 100) + ' ' + currency;
        q('#invoice-fx',form).hidden = currency === 'RON';
        const rate = Number(form.elements.rate.value);
        q('#invoice-ron',form).textContent = currency !== 'RON' && rate > 0 ? format(total / 100 * rate) + ' RON' : '';
        const client = data.rows.find(item => item.kind === 'clients' && item.id === form.elements.client.value);
        q('#invoice-client-details',form).textContent = [client?.taxid,client?.address].filter(Boolean).join(' · ');
    };
    const blank = () => !form.elements.client.value && !Array.from(form.querySelectorAll('.invoice-line'))
        .some(line => q('[name=title]',line).value.trim() || q('[name=price]',line).value.trim());
    function save(issue = false) {
        clearTimeout(timer);
        timer = undefined;
        if (!issue && !id && blank()) {
            savedVersion = version;
            invoiceDirty = pending > 0;
            output.textContent = '';
            return invoiceQueue;
        }
        const snapshotVersion = version;
        const input = invoiceInput(form);
        pending++;
        invoiceDirty = true;
        invoiceQueue = invoiceQueue.then(async () => {
            output.textContent = issue ? 'Se emite factura…' : 'Se salvează ciorna…';
            try {
                const result = await api(issue ? 'issue' : 'save',{...input,id,revision,kind:'invoices'});
                id = result.record.id;
                revision = result.record.revision;
                data.rows = [result.record, ...data.rows.filter(item => item.id !== id)];
                invoiceLocation = new URL(href('invoices',id),location.href).href;
                if (form.isConnected && !handlingHistory) history.replaceState(null,'',invoiceLocation);
                if (form.isConnected) {
                    q('[data-action=duplicate]',app)?.removeAttribute('hidden');
                    q('[data-action=delete-draft]',app)?.removeAttribute('hidden');
                }
                savedVersion = snapshotVersion;
                lastSaveFailed = false;
                output.textContent = savedVersion === version && pending === 1 ? '✓ Ciornă salvată · ' + new Date().toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'}) : 'Modificări nesalvate…';
                if (issue) toast('Factura ' + result.record.title + ' a fost emisă');
                error('',form);
                if (issue && form.isConnected) {
                    try { await refresh('invoices',id); }
                    catch (failure) {
                        history.replaceState(null,'',invoiceLocation);
                        render();
                        error('Factura a fost emisă, dar datele nu s-au putut actualiza: ' + failure.message);
                    }
                }
                return true;
            } catch (failure) { lastSaveFailed = true; output.textContent = 'Salvare nereușită. Încearcă din nou.'; error(failure.message,form); return false; }
            finally {
                pending--;
                invoiceDirty = pending > 0 || lastSaveFailed || savedVersion !== version;
            }
        });
        return invoiceQueue;
    }
    async function fetchRate() {
        const currency = form.elements.currency.value.toUpperCase();
        const date = form.elements.date.value;
        if (!date || !/^[A-Z]{3}$/.test(currency) || currency === 'RON') return;
        try {
            const result = await api('rate',undefined,{date,currency});
            if (!form.isConnected || date !== form.elements.date.value || currency !== form.elements.currency.value.toUpperCase()
                || form.elements.rate.value) return;
            form.elements.rate.value = result.rate;
            form.elements.rate_date.value = result.date;
            form.elements.rate_source.value = result.source;
            schedule();
        } catch (failure) { if (form.isConnected) error(failure.message,form); }
    }
    const amend = form.dataset.amend === '1';
    const schedule = () => {
        version++; invoiceDirty = true; updateTotal(); output.textContent = 'Modificări nesalvate…';
        if (amend) return;      // an issued invoice changes only when the user confirms
        clearTimeout(timer); timer = setTimeout(() => { timer = undefined; save(); },650);
    };
    if (amend) flushInvoice = async () => {
        if (!invoiceDirty || !form.isConnected) return true;
        if (!await confirmAction('Renunți la modificări?','Modificările făcute la ' + row.title + ' nu au fost salvate. Factura rămâne cum era.','Renunță la modificări')) return false;
        invoiceDirty = false;
        return true;
    };
    else flushInvoice = async () => {
        if (timer) save();
        if (await invoiceQueue === false) return false;
        while (version !== savedVersion) {
            if (await save() === false) return false;
        }
        return true;
    };
    form.addEventListener('input',event => {
        if (event.target.name === 'due') autoDue = false;
        if (event.target.name === 'date' && autoDue) {
            form.elements.due.value = addInvoiceDays(form.elements.date.value,data.profile.due_days ?? '0');
        }
        if (['date','due'].includes(event.target.name)) updateDatesSummary();
        if (event.target.closest('.invoice-line')) refreshCatalogButtons(form);
        if (event.target.name === 'unit') {
            const english = unitEnglish({unit:event.target.value});
            const target = q('[name=unit_en]',event.target.closest('.invoice-line'));
            if (target) target.placeholder = english ? 'Automat: ' + english : 'Ex.: month';
        }
        if (!event.target.closest('.invoice-line')) event.target.removeAttribute('aria-invalid');
        if (!event.target.matches('[role=combobox]:not([name=title])')) schedule();
    });
    form.onchange = event => {
        const control = event.target;
        if (control.name === 'client') {
            const previous = previousInvoice(values(form).client);
            if (previous) {
                for (const key of ['currency','iban','language']) {
                    const control = form.elements[key];
                    const selected = previous[key] || control.value;
                    if (control instanceof HTMLSelectElement && !Array.from(control.options).some(option => option.value === selected)) {
                        control.add(new Option(selected,selected));
                    }
                    control.value = selected;
                }
                for (const key of ['rate','rate_date','rate_source']) form.elements[key].value = '';
            }
        }
        if (control.matches('[data-product]')) {
            const product = data.rows.find(row => row.kind === 'products' && row.id === control.value);
            const line = control.closest('.invoice-line');
            line.dataset.product = control.value;
            if (product) {
                q('[name=title]',line).value = product.title;
                for (const key of lineOptional) q('[name=' + key + ']',line).value = product[key] || '';
                if (lineOptional.some(key => product[key])) q('.line-translation',line).open = true;
                q('[name=unit]',line).value = product.unit || 'buc';
                const price = q('[name=price]',line);
                const currency = form.elements.currency.value;
                price.value = !product.currency || product.currency === currency ? product.price : '';
                if (!price.value && product.currency && product.currency !== currency) {
                    price.placeholder = 'Introdu prețul în ' + currency;
                } else {
                    price.removeAttribute('placeholder');
                }
            }
        }
        if (['currency','date'].includes(control.name)) {
            for (const key of ['rate','rate_date','rate_source']) form.elements[key].value = '';
        }
        if (control.name === 'currency') {
            // Suggest the account last used for this currency (e.g. a separate EUR IBAN).
            const iban = ibanForCurrency(control.value);
            if (iban && form.elements.iban && Array.from(form.elements.iban.options || [{value:iban}]).some(option => option.value === iban)) form.elements.iban.value = iban;
        }
        schedule();
        refreshCatalogButtons(form);
        if (['client','currency','date'].includes(control.name)) void fetchRate();
    };
    form.onsubmit = event => { event.preventDefault(); if (!amend) save(); };
    form.addEventListener('click',async event => {
        const active = event.target.closest('[data-action]');
        if (!active) return;
        const action = active.dataset.action;
        if (action === 'issue') {
            active.disabled = true;
            try {
                const client = data.rows.find(item => item.kind === 'clients' && item.id === form.elements.client?.value);
                const regime = invoiceRegimeOf({...row, status:'Ciornă', client:client?.id});
                const stale = viesWarning(client).replace(/<[^>]+>/g,'');
                if (!await confirmAction(stale ? 'Verificarea VIES lipsește sau e veche' : 'Emiți factura?','La emitere se alocă numărul din seria aleasă. Verifică datele și totalul înainte să continui.'
                    + (regime?.vat_mention ? ' Mențiunea TVA: „' + regime.vat_mention + '”.' : '') + (stale ? ' Atenție: ' + stale : ''), stale ? 'Emite oricum' : 'Emite factura')) return;
                if (!await flushInvoice() || !validateInvoice(form)) return;
                const request = save(true);
                const controls = Array.from(form.elements);
                const states = controls.map(control => control.disabled);
                controls.forEach(control => { control.disabled = true; });
                try { await request; }
                finally { controls.forEach((control,index) => { control.disabled = states[index]; }); }
            } finally {
                active.disabled = false;
            }
        } else if (action === 'rate') {
            for (const key of ['rate','rate_date','rate_source']) form.elements[key].value = '';
            await fetchRate();
        } else if (action === 'line') { q('#lines',form).insertAdjacentHTML('beforeend',invoiceLine({},showVat)); q('.invoice-line:last-child [name=title]',form).focus(); schedule(); }
        else if (action === 'catalog-new') createCatalogEntry(active.closest('.invoice-line'),form.elements.currency.value);
        else if (action === 'preview') previewInvoice(form);
        else if (action === 'amend') {
            if (!validateInvoice(form)) return;
            if (!await confirmAction('Salvezi modificările?','Factura ' + row.title + ' va fi actualizată, cu același număr. Versiunea anterioară rămâne în istoric.','Salvează modificările')) return;
            active.disabled = true;
            output.textContent = 'Se salvează…';
            try {
                const result = await api('amend',{...invoiceInput(form), id:row.id, revision:row.revision, kind:'invoices'});
                data.rows = [result.record, ...data.rows.filter(item => item.id !== row.id)];
                invoiceDirty = false;
                flushInvoice = undefined;
                history.replaceState(null,'',href('invoices',row.id));
                render();
                toast('Factura ' + row.title + ' a fost actualizată');
            } catch (failure) {
                output.textContent = '';
                error(failure.message,form);
            } finally { active.disabled = false; }
        }
        else if (action === 'catalog-update') {
            active.disabled = true;
            try { await updateCatalogEntry(active.closest('.invoice-line')); }
            catch (failure) { error(failure.message,form); }
            finally { active.disabled = false; }
        }
        else if (action === 'client-new') createInvoiceClient(form);
        else if (action === 'remove-line') { active.closest('.invoice-line').remove(); schedule(); }
        else if (action === 'reuse') {
            const previous = previousInvoice(values(form).client);
            if (!previous) return error('Clientul nu are o factură emisă.',form);
            if (form.querySelector('.invoice-line [name=title]')?.value && !await confirmAction('Preiei serviciile și produsele?','Liniile actuale ale ciornei vor fi înlocuite cu cele din ultima factură.','Înlocuiește liniile')) return;
            q('#lines',form).innerHTML = previous.lines.map(line => invoiceLine(line,showVat)).join('');
            refreshCatalogButtons(form);
            schedule();
        }
    });
    updateDatesSummary();
    updateTotal();
    refreshCatalogButtons(form);
}

app.addEventListener('change',event => { if (event.target.matches('[data-sheet-toggle]')) syncYearEndSheets(); });

app.addEventListener('click',async event => {
    const link = event.target.closest('a[data-nav]');
    if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
        event.preventDefault();
        if (flushInvoice && await flushInvoice() === false) return;
        history.pushState(null,'',link.href);
        render();
        q('#content')?.focus({preventScroll:true});
        const target = location.hash && document.getElementById(location.hash.slice(1));
        if (target) target.scrollIntoView({block:'start'}); else window.scrollTo(0,0);
        return;
    }
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    const action = trigger.dataset.action;
    const {page, id} = route();
    const row = data?.rows.find(item => item.id === id);
    try {
        if (action === 'menu') {
            const open = q('.layout').classList.toggle('show-nav');
            app.querySelectorAll('[aria-controls=main-navigation]').forEach(control => control.setAttribute('aria-expanded',String(open)));
            if (open) q('.menu-close').focus();
            else q('.menu').focus();
        }
        if (action === 'logout') {
            if (flushInvoice && await flushInvoice() === false) return;
            await api('logout',{});
            try { localStorage.removeItem('contur-card'); } catch {}
            location.assign(appBase);
        }
        if (action === 'print') window.print();
        if (action === 'palette') commandPalette();
        if (action === 'chip') {
            app.querySelectorAll('.chip').forEach(chip => chip.setAttribute('aria-pressed',String(chip === trigger)));
            filterList(page);
        }
        if (action === 'pay' && row) recordPayment(row);
        if (action === 'email-invoice' && row) emailInvoice(row,'invoice');
        if (action === 'email-reminder' && row) emailInvoice(row,'reminder');
        if (action === 'todo' && trigger.dataset.key.startsWith('reminder:')) {
            // A reminder done: it moves to its next date (or ends), instead of being ticked for this month.
            trigger.disabled = true;
            const {record} = await api('reminder-done',{id:trigger.dataset.key.slice(9)});
            data.rows = data.rows.map(item => item.id === record.id ? record : item);
            render();
            toast(record.status === 'Finalizat' ? 'Memento încheiat' : 'Următorul memento: ' + shortDate(record.date) + ' ' + record.date.slice(0,4));
        } else if (action === 'todo') {
            trigger.disabled = true;
            const result = await api('todo',{key:trigger.dataset.key,done:Boolean(trigger.dataset.done)});
            data.todoDone = result.todoDone;
            const scroll = window.scrollY;
            render();
            window.scrollTo(0,scroll);
            toast(trigger.dataset.done ? 'Marcat ca făcut' : 'Sarcina a fost redeschisă');
        }
        if (action === 'delete-blank') {
            const blank = data.rows.filter(item => item.kind === 'invoices' && item.status === 'Ciornă' && isBlankDraft(item) && !(item.attachments || []).length);
            if (!await confirmAction('Ștergi ciornele goale?','Vor fi șterse ' + blank.length + ' ciorne fără servicii sau produse. Nu se consumă numere de factură.','Șterge')) return;
            for (const item of blank) await api('delete',{id:item.id,revision:item.revision});
            toast(blank.length === 1 ? 'Ciorna goală a fost ștearsă' : blank.length + ' ciorne goale șterse');
            await refresh(page || 'home');
        }
        if (action === 'detach') {
            if (!await confirmAction('Ștergi documentul?','„' + trigger.dataset.name + '” va fi șters definitiv din Contur.','Șterge')) return;
            const current = data.rows.find(item => item.id === id);
            if (!current) return;
            try {
                await api('detach',{id:current.id,revision:current.revision,file:trigger.dataset.file});
                await refresh(page,current.id);
                toast('Documentul a fost șters');
            } catch (failure) {
                error(failure.message,q('#attachments'));
            }
        }
        if (action === 'scroll-reminders') { const card = q('#reminder-card'); card?.scrollIntoView({block:'center', behavior:'smooth'}); card?.classList.add('highlight'); q('[name=pick]:not(:disabled)',card)?.focus({preventScroll:true}); }
        if (action === 'delete-product') {
            const current = data.rows.find(item => item.kind === 'products' && item.id === id);
            if (!current || !await confirmAction('Ștergi din catalog?','„' + current.title + '” nu va mai apărea în catalog și la facturile noi. Facturile emise rămân exact cum sunt.','Șterge')) return;
            await api('delete',{id:current.id,revision:current.revision});
            toast('Articolul a fost șters din catalog');
            await refresh('products');
        }
        if (action === 'delete-purchase') {
            const current = data.rows.find(item => item.kind === 'purchases' && item.id === id);
            if (!current) return;
            const files = (current.attachments || []).length;
            if (!await confirmAction('Ștergi achiziția?','„' + current.title + '” va fi ștearsă definitiv' + (files ? ', împreună cu ' + (files === 1 ? 'documentul atașat' : 'cele ' + files + ' documente atașate') : '')
                + '. Plățile înregistrate în Încasări și plăți rămân.','Șterge achiziția')) return;
            await api('delete',{id:current.id,revision:current.revision});
            toast('Achiziția a fost ștearsă');
            await refresh('purchases');
        }
        if (action === 'delete-draft') {
            if (!await confirmAction('Ștergi ciorna?','Ciorna va fi ștearsă definitiv. Facturile emise nu pot fi șterse.','Șterge ciorna')) return;
            if (flushInvoice && await flushInvoice() === false) return;
            const current = data.rows.find(item => item.kind === 'invoices' && item.id === route().id);
            if (!current) return;
            await api('delete',{id:current.id,revision:current.revision});
            flushInvoice = undefined;
            invoiceDirty = false;
            toast('Ciorna a fost ștearsă');
            data = await api('data');
            history.pushState(null,'',href('invoices'));
            render();
        }
        if (action === 'duplicate') {
            if (trigger.disabled) return;
            trigger.disabled = true;
            try {
                if (flushInvoice && await flushInvoice() === false) return;
                if (!trigger.isConnected || route().id !== id) return;
                const sourceId = route().id;
                const source = data.rows.find(item => item.kind === 'invoices' && item.id === sourceId);
                if (!source) throw new Error('Factura nu a fost găsită. Reîncarcă pagina și încearcă din nou.');
                const sourceLocation = location.href;
                const form = q('#invoice-form');
                const controls = form ? Array.from(form.elements) : [];
                const states = controls.map(control => control.disabled);
                controls.forEach(control => { control.disabled = true; });
                try {
                    const result = await api('save',duplicateInvoiceInput(source));
                    data.rows = [result.record, ...data.rows];
                    if (!trigger.isConnected || location.href !== sourceLocation) {
                        q('#content').insertAdjacentHTML('afterbegin','<p role="status">Ciorna duplicată a fost salvată. <a data-nav href="'
                            + esc(href('invoices',result.record.id)) + '">Deschide ciorna</a></p>');
                        return;
                    }
                    history.pushState(null,'',href('invoices',result.record.id));
                    render();
                    q('#save-state').textContent = 'Ciornă duplicată. Verifică datele și cursul valutar înainte de emitere.';
                    q('#content')?.focus({preventScroll:true});
                    window.scrollTo(0,0);
                } finally {
                    controls.forEach((control,index) => { control.disabled = states[index]; });
                }
            } finally {
                trigger.disabled = false;
            }
        }
        if (action === 'ef-attach') {
            trigger.disabled = true;
            trigger.textContent = 'Se descarcă de la ANAF…';
            try {
                await api('efactura-attach',{id:row.id, message:q('#ef-attach [name=ef-message]').value});
                await refresh(page,row.id);
                toast('Factura a fost atașată');
            } catch (failure) {
                error(failure.message,q('#ef-attach'));
                trigger.disabled = false;
                trigger.textContent = '📎 Atașează PDF-ul';
            }
        }
        if (action === 'ef-purchase') {
            // The server reads the invoice, finds or creates the supplier and returns the prefilled purchase form.
            trigger.disabled = true;
            trigger.textContent = 'Se citește factura…';
            const result = await api('efactura-purchase',{message:trigger.dataset.message});
            data = await api('data');
            const {page:target, id:targetId, ...fields} = result.query;
            history.pushState(null,'',href(target,targetId) + (Object.keys(fields).length ? '?' + new URLSearchParams(fields) : ''));
            render();
        }
        if (action === 'totp') {
            const result = await api('totp-start',{});
            q('#totp-form').innerHTML = '<form id="confirm-totp"><p>Cheie de configurare <strong>' + esc(result.secret)
                + '</strong></p><p>Alege tipul bazat pe timp în autentificator.</p>'
                + field('password','Parola administratorului','','password',true) + field('code','Codul de șase cifre','','text',true)
                + '<button class="primary">Activează</button></form>';
            q('#confirm-totp').onsubmit = async submit => {
                submit.preventDefault();
                try { await api('totp-confirm',values(submit.currentTarget)); await refresh('settings'); }
                catch (failure) { error(failure.message,q('#security')); }
            };
        }
        if (['ef-upload','ef-status','ef-sync','ef-disconnect'].includes(action)) {
            if (action === 'ef-upload' && data.efactura?.env === 'prod' && !await confirmAction('Trimiți factura în e-Factura?','Factura ' + (row?.title || '') + ' va fi transmisă în SPV (producție). După validare nu mai poate fi modificată; corecțiile se fac prin storno.','Trimite')) return;
            if (action === 'ef-disconnect' && !await confirmAction('Deconectezi contul ANAF?','Tokenurile salvate vor fi șterse. Va trebui să te conectezi din nou cu certificatul.','Deconectează')) return;
            trigger.disabled = true;
            const original = trigger.textContent;
            trigger.textContent = 'Se comunică cu ANAF…';
            try {
                const endpointName = {'ef-upload':'efactura-upload','ef-status':'efactura-status','ef-sync':'efactura-sync','ef-disconnect':'efactura-disconnect'}[action];
                const result = await api(endpointName,{id});
                if (action === 'ef-sync') toast(result.added ? result.added + ' mesaje noi din SPV' : 'Nu există mesaje noi');
                else if (action === 'ef-upload') toast('Factura a fost trimisă. ANAF o validează de obicei în câteva minute.');
                else if (action === 'ef-status') toast('Stare e-Factura: ' + (result.record.efactura?.status || '—'), result.record.efactura?.status === 'Respinsă' ? 'error' : 'success');
                await refresh(page,id || undefined);
            } catch (failure) {
                data = await api('data').catch(() => data);
                render();
                const target = q('#efactura [role=alert]') || q('#content [role=alert]');
                if (target) target.textContent = failure.message;
                else toast(failure.message,'error');
                if (trigger.isConnected) { trigger.disabled = false; trigger.textContent = original; }
            }
        }
        if (action === 'correct-regime') {
            const mismatch = regimeMismatch(row);
            if (!await confirmAction('Corectezi mențiunea pe ' + row.title + '?','Se creează două ciorne: un storno al facturii ' + row.title + ' (aceleași linii, cu minus, cu trimitere la ea) și o factură nouă cu aceleași linii, care primește la emitere „'
                + (mismatch ? regimeNames[mismatch.now] : '') + '”. Le verifici și le emiți pe amândouă; apoi le poți trimite în e-Factura. ' + row.title + ' nu se modifică și nu se șterge.','Creează ciornele')) return;
            const result = await api('correct-regime',{id});
            await refresh(page,result.storno.id);
            return;
        }
        if (action === 'storno' && !await confirmAction('Stornezi factura ' + row.title + '?',
            'Se creează o ciornă storno: aceleași rânduri, cu minus, datată azi' + (row.currency !== 'RON' ? ', la cursul facturii originale' : '') + '. '
            + 'O verifici și o emiți; abia atunci ' + row.title + ' devine stornată. Dacă trebuie și o factură corectă, o faci apoi cu „Duplică factura”.','Creează ciorna storno')) return;
        if (action === 'storno' || action === 'check') {
            const result = await api(action,{id,revision:row.revision,step:trigger.dataset.step,status:trigger.dataset.status,
                date:q('[name=reges-date]')?.value});
            await refresh(page,result.record.id);
        }
    } catch (failure) {
        if (action === 'duplicate' && !trigger.isConnected) {
            const alert = document.createElement('p');
            alert.setAttribute('role','alert');
            alert.textContent = failure.message;
            q('#content').prepend(alert);
        } else error(failure.message,trigger.closest('.card') || app);
    }
});

window.addEventListener('beforeunload',event => {
    if (invoiceDirty) {
        event.preventDefault();
        event.returnValue = '';
    }
});
window.addEventListener('keydown',event => {
    if (event.key === 'Escape' && q('.show-nav')) q('.menu-close').click();
    if (!data) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); commandPalette(); }
    else if (!typing && event.key === '/' && q('#filter')) { event.preventDefault(); q('#filter').focus(); }
});
window.addEventListener('popstate',async () => {
    if (!data || handlingHistory) return;
    if (flushInvoice) {
        handlingHistory = true;
        try {
            if (await flushInvoice() === false) {
                history.pushState(null,'',invoiceLocation);
                return;
            }
        } finally {
            handlingHistory = false;
        }
    }
    render();
});
async function load() {
    [data] = await Promise.all([api('data'), i18n.ready]);
    render();
    chatMount();
    // A click on "Ți-a fost utilă ediția?" in the assistant's e-mail.
    const params = new URLSearchParams(location.search), vote = params.get('feedback'), edition = Number(params.get('edition'));
    if (vote && edition) {
        history.replaceState(null,'',location.pathname + location.hash);
        if (vote === 'idea') {
            chatState.current = chatDraft();
            chatOpen().then(() => { const input = q('#chat-input'); if (input) { input.value = 'Sugestie pentru e-mailul cu noutăți (ediția ' + edition + '): '; input.focus(); } });
        }
        api('scout-feedback',{edition, vote}).then(result => { data.scout = result.scout; if (vote !== 'idea') toast('Mulțumesc! Următoarele ediții țin cont de răspunsul tău.'); }, failure => toast(failure.message,'error'));
    }
    // The business card, for the page shown without internet (assets/offline.html); deleted when logging out.
    try { localStorage.setItem('contur-card',JSON.stringify({name:data.profile.name, fields:cardFields(), theme:data.theme, saved:data.today})); } catch {}
}
// Installable on a phone; without internet the service worker opens the business card.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost','127.0.0.1'].includes(location.hostname)))
    window.addEventListener('load',() => navigator.serviceWorker.register(appBase + 'sw.js',{scope:appBase}).catch(() => {}));
let installPrompt = null;
window.addEventListener('beforeinstallprompt',event => { event.preventDefault(); installPrompt = event; if (route().page === 'card') render(); });
if (document.body.dataset.state === 'app') {
    load().catch(failure => { app.innerHTML = '<main class="welcome"><p role="alert">' + esc(failure.message) + '</p></main>'; });
} else i18n.ready.then(() => auth(document.body.dataset.state));
