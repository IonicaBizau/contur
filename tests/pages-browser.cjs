'use strict';
// Smoke test: loads the real app in headless Chrome with a fake server and opens every page.
// Usage: node tests/pages-browser.cjs   (skips when Chrome is not installed)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(fs.existsSync);
if (!chrome) { console.log('Chrome not found, skipping page smoke test.'); process.exit(0); }

const root = path.join(__dirname, '..');
const catalog = JSON.parse(execFileSync('php', ['-r', 'require "' + path.join(root, 'src/catalog.php') + '"; echo json_encode(["modules"=>MODULES,"guides"=>GUIDES,"hiring"=>HIRING,"features"=>FEATURES,"featuresOff"=>[]]);']));
const countries = JSON.parse(fs.readFileSync(path.join(root, 'src/countries.json'), 'utf8'));
const scout = {settings:{provider:'anthropic', model:'', frequency:'daily', hour:'8', weekday:'1', interval:'6', activity:'Web', keywords:'', city:'Cluj-Napoca', country:'RO', remote:'1',
    markets:'România', sources:'malt.com', exclude:'', types:['Proiect','Licitație'], min_score:'7', max_results:'8', searches:'8', language:'ro', pitch:'', signature:'Ion', auto_contact:'0', contact_score:'8', daily_limit:'3', do_opportunities:'1', do_advice:'1', do_growth:'1', do_news:'1', news_topics:'TVA', news_searches:'6'},
  hasKey:true, costs:{month:'2026-12', current:{requests:5, input:9000, output:800, searches:3, cost:1.234, unknown:0, by:{'Conversații':4, 'Bon citit din poză':1}}, previous:{cost:3.5}, projected:2.5}, providers:{anthropic:{label:'Claude (Anthropic)', model:'claude-opus-5-5'}, openai:{label:'OpenAI (Codex / GPT)', model:'gpt-6.3-astra'}},
  types:['Proiect','Licitație','Job / contract','Grant / finanțare','Client potențial','Eveniment / networking','Altceva'], statuses:['Nou','Interesant','Contactat','Aplicat','Câștigat','Ignorat'],
  lastRun:'2026-12-02T08:00:00+02:00', error:'', summary:'Un proiect bun.', adviceSummary:'Pe scurt.', advice:[{id:'ad1', found:'2026-12-02 08:00', status:'Nou', title:'Crește tariful', text:'Cere 55 EUR.', basis:'50 EUR pe oră', area:'Prețuri', page:'products'},
    {id:'gr1', kind:'growth', found:'2026-12-02 08:00', status:'Nou', title:'Alege o nișă', text:'Prezintă-te ca specialist.', basis:'', step:'Scrie o frază despre cine ești.', effort:'sub o oră', area:'Poziționare', page:''}],
  news:[{id:'nw1', found:'2026-12-02 08:00', status:'Nou', title:'Prag nou <CASS>', url:'https://anaf.ro/1', source:'ANAF', date:'2026-11-30', summary:'S-a schimbat pragul.', impact:'Plătești mai puțin.', deadline:'', importance:'mare', emoji:'💰', rule:'adoptată, nepublicată', context:'Primul **paragraf**.\n\nAl doilea.', facts:['**Când:** din 2027'], actions:['Păstrează <actele>.'], update:{id:'nw0', title:'Propunerea inițială', date:'2026-11-02'}}], usage:{searches:5, input:12000, output:900, model:'claude-opus-5-5', at:'x'}, contactedToday:0,
  opportunities:[{id:'op1', found:'2026-12-02 08:00', status:'Nou', url:'https://anunturi.ro/1', title:'Magazin online', type:'Proiect', organization:'Cafea SRL', source:'anunturi.ro', location:'Cluj', deadline:'2027-01-10',
    value:'5.000 lei', why:'Potrivit', next_step:'Scrie azi', contact_name:'Ana', contact_email:'ana@cafea.ro', score:9, subject:'Magazin online', message:'Bună ziua', contacted:''}]};
const data = {...catalog, countries, scout, profile:{name:'Test PFA', taxid:'123', address:'Str. A 1', vat:'RO123', registration:'F12/34/2020', city:'Cluj-Napoca', county:'CJ', iban:'RO49AAAA1B31007593840000', phone:'0722 000 000'}, today:'2026-12-02', calendar:[], todoDone:{}, efacturaMessages:[], efactura:{},
    logo:{mode:'initial'}, recurring:{i1:{day:5, client:'c1', last:'2026-11'}}, lastCron:'', twoFactor:false, theme:'salvie', themes:{salvie:'Salvie', roz:'Roz'}, app:{version:'1.2.3', updated:'2026-12-01'},
    summary:{income:'5100', expense:'100', net:'3499.97', deductible:'1600.03', depreciation:'1500.03', months:Array.from({length:12}, () => ({income:0, expense:0}))},
    rows:[
        {id:'c1', kind:'clients', title:'Kunde GmbH', country:'DE', taxid:'DE123', vat_code:'DE123', vies_status:'valid', vies_checked_at:'2026-12-01T10:00:00+02:00', vies_proof:{request_id:'WAPI1'}, type:'Firmă', email:'ap@kunde.de'},
        {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-1', series:'WEB', number:1, client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'DE123', type:'Firmă'},
            issuer:{name:'Test PFA', taxid:'123', address:'Str. A 1', vat:'RO123'}, date:'2026-11-15', due:'2026-11-29', currency:'EUR', total:'1000', rate:'5', rate_date:'2026-11-14', rate_source:'BNR', ron:'5000', lines:[{title:'Dev', quantity:'1', unit:'oră', price:'1000', vat:'0', total:'1000'}]},
        {id:'t1', kind:'transactions', type:'Încasare', title:'Plata WEB-1', invoice:'i1', date:'2026-11-20', amount:'1000', currency:'EUR', rate:'5.1', ron:'5100', method:'Bancă'},
        {id:'pr1', kind:'products', title:'Mentenanță site', title_en:'Website maintenance', unit:'lună', unit_en:'month', price:'300', currency:'EUR'},
        {id:'a1', kind:'assets', title:'Laptop', date:'2026-03-15', amount:'6000.00', life:'36'},
        {id:'pj1', kind:'projects', revision:1, title:'Magazin online', client:'c1', rate:'40', currency:'EUR', budget:'20', language:'Engleză', show_amounts:'0', show_budget:'1', show_invoices:'1', archived:'0', share:'a'.repeat(40), shared_at:'2026-12-01'},
        {id:'tm1', kind:'time', revision:1, project:'pj1', title:'Pagina de produs', date:'2026-12-01', minutes:90, billable:'1', running:false, started:0, created:1},
        {id:'s1', kind:'suppliers', title:'Google Ireland', country:'IE', taxid:'IE6388047V'},
        {id:'p1', kind:'purchases', title:'Workspace', supplier:'s1', date:'2026-11-01', amount:'12', currency:'EUR', rate:'5', ron:'60'},
        {id:'p2', kind:'purchases', title:'Revizie', date:'2026-11-20', amount:'300.00', currency:'RON', rate:'1', ron:'300.00', category:'Întreținere auto', deductible:'50.00'},
    ]};
const pages = ['home','settings','card','partners','reminders','reminders&id=new','products&id=pr1','products&id=new','time','time&id=pj1','scout','yearend','yearend&id=2025','invoices','invoices&id=i1','invoices&id=i1&edit=1','invoices&id=new','clients','clients&id=c1','transactions','transactions&id=import','purchases','growth','reports','reports&id=2026','reports&id=2026-04','reports&id=2026-T2',
    'tutorials','tutorials&id=km','documents','documents&id=new','documents&id=new&free=1','documents&id=new&type=Comodat auto','documents&id=new&type=Ofertă&client=c1','clients&id=c1','employees','payroll','payroll&id=estimate','guides','guides&id=f150','vat','vat&id=2026-11','efactura','filings','taxes','calendar','suppliers','products',
    'series','inventory','assets','assets&id=a1','assets&id=new','vehicles','trips','settings','search&q=kunde','purchases&id=new&bon=1','purchases&id=p2','transactions&id=new'];

// UI_LANG=en|es: opens every page in that language and lists the texts left in Romanian instead of running the steps.
const uiLanguage = ['en','es'].includes(process.env.UI_LANG) ? process.env.UI_LANG : '';
const dictionary = uiLanguage ? fs.readFileSync(path.join(root, 'public_html/assets/i18n/' + uiLanguage + '.json'), 'utf8') : '{}';
const page = `<!doctype html><html${uiLanguage ? ' lang="' + uiLanguage + '"' : ''}><head><meta charset="utf-8"><meta name="csrf" content="t"></head>
<body data-state="app"><div id="app"></div><pre id="out"></pre>
<script>
const errors = [];
window.addEventListener('error', event => errors.push(event.message));
window.addEventListener('unhandledrejection', event => errors.push(String(event.reason && event.reason.message || event.reason)));
const DATA = ${JSON.stringify(data)};
const calls = [];
let CHAT = null;
const WORLD = ${JSON.stringify(fs.readFileSync(path.join(root, 'public_html/assets/world.svg'), 'utf8'))};
const COR = ${fs.readFileSync(path.join(root, 'public_html/assets/cor.json'), 'utf8')};
const ISCO = ${fs.readFileSync(path.join(root, 'public_html/assets/isco.json'), 'utf8')};
const DICTIONARY = ${dictionary};
window.fetch = async (url, options = {}) => {
  if (String(url).includes('assets/i18n/')) return new Response(JSON.stringify(DICTIONARY));
  if (String(url).includes('assets/world.svg')) return new Response(WORLD);
  if (String(url).includes('assets/cor.json')) return new Response(JSON.stringify(COR));
  if (String(url).includes('assets/isco.json')) return new Response(JSON.stringify(ISCO));
  const api = new URL(url, location.href).searchParams.get('api');
  const sent = options.body ? JSON.parse(options.body) : null;
  calls.push({api, body:sent});
  const body = api === 'data' ? DATA : api === 'lookup' ? {options: []} : api === 'rate' ? {rate:'5', date:'2026-11-20', source:'BNR'}
    : api === 'company' ? {company:{title:'EXEMPLU DIGITAL SRL', taxid:'12345678', registration:'J40/1/2020', address:'Str. Exemplu nr. 5', city:'Sector 3', county:'B', country:'RO', type:'Firmă', vat:true, inactive:false, efactura:true, source:'ANAF'}}
    : api === 'recurring' ? {recurring:{[sent.id]:{day:Number(sent.day), client:'c1', last:'2026-11'}}}
    : api === 'amend' ? {record:{...DATA.rows.find(row => row.id === sent.id), ...sent, kind:'invoices', status:'Emisă', title:'WEB-1', amendments:1, amended_at:'2026-12-02T18:00:00+02:00'}}
    : api === 'scout-run' ? {scout:{...DATA.scout, error:'', running:true}} : api === 'scout-state' ? {scout:{...DATA.scout, error:'', running:false, added:{opportunities:2, advice:1, news:0}}}
    : api === 'chat-list' ? {chats:CHAT ? [{id:CHAT.id, title:CHAT.title, updated:CHAT.updated, pending:false, topic:CHAT.topic}] : []}
    : api === 'chat-send' ? (CHAT = {id:'c000000000001', title:'Crește tariful', topic:sent.topic ? {...sent.topic, label:'Sugestie', title:'Crește tariful'} : null, created:'', updated:'2026-12-02T10:00:00+02:00',
        access:sent.access, pending:false, error:'', messages:[{role:'user', text:sent.message, at:''}, {role:'assistant', at:'', text:'Uite **ce** propun:\\n- unu\\n- doi\\n\\n<script>x<\\/script> [Catalog](app:products) [rău](javascript:alert(1))',
        changes:[{n:0, action:'update', kind:'products', id:'pr1', title:'Mentenanță site', fields:{price:'350'}, before:{price:'300'}, reason:'Inflație', status:'proposed', error:''}]}]}, {chat:CHAT})
    : api === 'chat-apply' ? {chat:(CHAT = {...CHAT, messages:[CHAT.messages[0], {...CHAT.messages[1], changes:[{...CHAT.messages[1].changes[0], status:'applied'}]}]}), records:[{...DATA.rows.find(row => row.id === 'pr1'), price:'350', revision:2}]}
    : api === 'd212' ? {d212:{year:'2026', summary:{income:'100000.00', deductible:'10000.00'}, minimum:4050, profile:{address:'Str. Exemplu 5, București', registration:'F40/1/2020'}, saved:sent ? sent.values : {}}}
    : api === 'holder' ? {holder:{name:'', cnp:'', address:'', city:'', county:'', postal:'', id_doc:'', phone:'', email:'', ...sent}}
    : api === 'tax-prefill' ? {job:{status:'running', error:''}, prefill:null}
    : api === 'tax-prefill-state' ? {job:{status:'done', error:''}, prefill:{at:'2026-12-02T10:00:00+02:00', summary:'Gata.', fields:{income:{value:'1234.00', why:'Facturi neîncasate.'}}, optimizations:[]}}
    : api === 'features' ? {featuresOff:sent.off}
    : api === 'delete' ? {ok:true}
    : api === 'catalog-translate' ? {translation:{title_en:'Hosting', unit_en:'year', description_en:''}}
    : api === 'reminder-done' ? {record:{...DATA.rows.find(row => row.id === sent.id), date:'2027-12-05', done_at:'2026-12-02', revision:2}}
    : api === 'backup-settings' ? (sent.passphrase === sent.passphrase_again ? {backup:{...DATA.backup, frequency:sent.frequency, keep:sent.keep, ready:true}} : {error:'Parolele nu se potrivesc.'})
    : api === 'chat-undo' ? {chat:(CHAT = {...CHAT, messages:[CHAT.messages[0], {...CHAT.messages[1], changes:[{...CHAT.messages[1].changes[0], status:'undone'}]}]}), record:{...DATA.rows.find(row => row.id === 'pr1'), revision:3}, deleted:''}
    : api === 'odometer' ? {odometer:{[sent.vehicle]:{[sent.month]:{start:sent.start, end:sent.end}}}}
    : api === 'receipt-read' ? (sent.image.startsWith('data:image/jpeg;base64,') && sent.categories.includes('Combustibil') ? {receipt:{supplier:'Benzinăria Nouă SRL', supplier_taxid:'RO123456', date:'2026-11-30', amount:'250.40', currency:'RON',
        reference:'BF 42', title:'Carburant', category:'Combustibil', liters:'33.5', readable:'da', note:'', supplier_id:'', warnings:['Pe bon nu se vede CUI-ul PFA-ului tău.']}} : {error:'bad image'})
    : api === 'theme' ? (sent.theme === 'roz' ? {theme:'roz'} : {error:'Nu s-a salvat'})
    : api === 'efactura-purchase' ? {query:{page:'purchases', id:'new', title:'Factură PANTANO SRL BHPNT/ 506676', date:'2026-12-18', reference:'BHPNT/ 506676', amount:'72.32', currency:'RON', efactura_message:sent.message}}
    : api === 'save' ? {record:{...sent, id:'new1', revision:1}}
    : api === 'time-parallel' ? {parallel:Boolean(sent.on)}
    : api === 'time-client-report' ? {clientReports:{c1:{share:sent.mode === 'off' ? '' : 'b'.repeat(40), shared_at:'2026-12-18', language:sent.language || 'Română', show_invoices:'1', show_budget:'1', show_requests:'1', budget:sent.budget || ''}}}
    : api === 'time-save' ? {record:{...(DATA.rows.find(row => row.id === sent.id) || {}), id:sent.id || 'tnew', kind:'time', project:sent.project, title:sent.title, date:sent.date, billable:sent.billable ? '1' : '0', running:false,
        minutes:sent.duration.includes(':') ? Number(sent.duration.split(':')[0]) * 60 + Number(sent.duration.split(':')[1]) : Math.round(parseFloat(sent.duration) * 60), revision:Number(sent.revision || 0) + 1}}
    : api && api.startsWith('time-') ? {record:{}, ok:true}
    : api && api.startsWith('scout-') ? {scout:DATA.scout}
    : {error:'unexpected ' + api};
  return new Response(JSON.stringify(body), {status: body.error ? 400 : 200, headers: {'Content-Type': 'application/json'}});
};
</script>
<script>${fs.readFileSync(path.join(root, 'public_html/assets/i18n.js'), 'utf8').replace(/<\/script/g, '<\\/script')}</script>
<script>${fs.readFileSync(path.join(root, 'public_html/assets/documents.js'), 'utf8').replace(/<\/script/g, '<\\/script')}</script>
<script>${fs.readFileSync(path.join(root, 'public_html/assets/app.js'), 'utf8').replace(/<\/script/g, '<\\/script')}</script>
<script>
// 'invoices&id=i1&edit=1' → '/invoices/i1?edit=1'
const address = target => { const [page, ...rest] = target.split('&'); const params = new URLSearchParams(rest.join('&')); const id = params.get('id'); params.delete('id'); return '/' + page + (id ? '/' + id : '') + (String(params) ? '?' + params : ''); };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const out = [];
  for (let i = 0; i < 50 && !(typeof data !== 'undefined' && data); i++) await wait(20);
  for (const target of ${JSON.stringify(pages)}) {
    const before = errors.length;
    try {
      history.replaceState(null, '', address(target));
      render();
      await wait(30);
      const heading = document.querySelector('#app h1');
      const missing = /Pagina nu există/.test(document.getElementById('app').textContent);
      if (${JSON.stringify(uiLanguage)}) {
        const walker = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.parentElement.closest('[translate="no"],script,style,textarea,code,pre,svg')) continue;
          const text = node.data.replace(/\\s+/g, ' ').trim();
          if (/[ăâîșțĂÂÎȘȚ]|\\b(și|pentru|sau|din|cu|nu|pe|ai|este|în|să)\\b/.test(text)) out.push('MISS ' + target + ' · ' + text);
        }
        for (const element of document.querySelectorAll('#app [placeholder], #app [title], #app [aria-label]'))
          for (const name of ['placeholder','title','aria-label']) { const value = element.getAttribute(name) || ''; if (/[ăâîșțĂÂÎȘȚ]|\\b(și|pentru|sau|din|cu|nu|pe|este|în|să)\\b/.test(value)) out.push('MISS ' + target + ' · @' + name + ' ' + value); }
      }
      out.push((heading && !missing && errors.length === before ? 'PASS ' : 'FAIL ') + target + ' · ' + (heading ? heading.textContent.trim().slice(0, 50) : 'no h1') + (errors.length > before ? ' · ' + errors.slice(before).join(' | ') : ''));
    } catch (error) { out.push('FAIL ' + target + ' · ' + error.message); }
  }
  if (${JSON.stringify(uiLanguage)}) { document.getElementById('out').textContent = out.join('\\n') + '\\nDONE'; return; }
  // Interactions on the issued invoice: e-mail dialog, recurring, edit + preview + save.
  const step = async (name, work) => {
    const before = errors.length;
    try { const ok = await work(); out.push((ok !== false && errors.length === before ? 'PASS ' : 'FAIL ') + name + (errors.length > before ? ' · ' + errors.slice(before).join(' | ') : '')); }
    catch (error) { out.push('FAIL ' + name + ' · ' + error.message); }
  };
  const click = selector => { const element = document.querySelector(selector); if (!element) throw new Error('missing ' + selector); element.click(); };
  await step('invoice overview switches the period and filters the list', async () => {
    history.replaceState(null, '', '/invoices'); render(); await wait(30);
    const card = document.querySelector('#invoice-overview');
    if (!card || !/Anul 2026/.test(card.textContent) || !card.querySelector('.line-invoiced')) return false;
    document.querySelector('[data-invoice-period=month]').click(); await wait(10);    // December 2026: no invoice
    if (!/Decembrie 2026|decembrie 2026/.test(card.textContent) || document.querySelector('#list').textContent.includes('WEB-1')) return false;
    document.querySelector('[data-invoice-step="-1"]').click(); await wait(10);    // November: WEB-1
    if (!/noiembrie 2026/.test(card.textContent) || !document.querySelector('#list').textContent.includes('WEB-1') || !/5\.000,00/.test(card.textContent)) return false;
    document.querySelector('[data-invoice-period=all]').click(); await wait(10);
    const ok = card.querySelector('.bar-invoiced') && !card.querySelector('[data-invoice-step]');
    document.querySelector('[data-invoice-period=year]').click(); await wait(10);
    const frame = card.querySelector('.invoice-chart svg').getBoundingClientRect();
    card.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, clientX:frame.right - 2, clientY:frame.top + frame.height / 2}));    // December: WEB-1 (November) so far
    const tip = card.querySelector('.chart-tip');
    if (tip.hidden || !/decembrie 2026/i.test(tip.textContent) || !/5\.000,00 lei/.test(tip.textContent) || card.querySelector('.hover-mark').getAttribute('visibility') !== 'visible') return false;
    card.dispatchEvent(new PointerEvent('pointerleave'));
    if (!tip.hidden) return false;
    invoicePeriod = null;
    return Boolean(ok);
  });
  await step('employee: the occupation is picked from the COR list', async () => {
    history.replaceState(null, '', '/employees/new'); render(); await wait(60);
    const select = document.querySelector('#record-form select[name=role]');
    if (!select || select.options.length < 4000) throw new Error('COR options: ' + (select && select.options.length));
    const wrapper = select.closest('.sselect');
    wrapper.querySelector('.sselect-trigger').click(); await wait(10);
    if (!wrapper.querySelector('.sselect-more')) throw new Error('long list not capped');
    const search = wrapper.querySelector('.sselect-search');
    search.value = 'software engineer'; search.dispatchEvent(new Event('input', {bubbles:true})); await wait(10);
    const english = [...wrapper.querySelectorAll('[role=option]')].map(item => item.textContent);
    if (!english.some(text => /programator · 251202/.test(text))) throw new Error('search in English: ' + english.slice(0,5).join(' | '));
    search.value = '251202'; search.dispatchEvent(new Event('input', {bubbles:true})); await wait(10);
    const items = [...wrapper.querySelectorAll('[role=option]')];
    if (items.length !== 1 || !/programator · 251202 · Software Developers/.test(items[0].textContent)) throw new Error('search by code: ' + items.map(item => item.textContent).join(' | '));
    items[0].dispatchEvent(new MouseEvent('click', {bubbles:true})); await wait(10);
    search.value = 'programator'; search.dispatchEvent(new Event('input', {bubbles:true}));
    return select.value === 'programator · 251202';
  });
  await step('payroll: explained, and the amounts filled from the gross', async () => {
    history.replaceState(null, '', '/payroll'); render(); await wait(20);
    if (!/Cum funcționează, pe scurt/.test(document.querySelector('#content').textContent)) return false;
    history.replaceState(null, '', '/payroll/new'); render(); await wait(20);
    const form = document.querySelector('#record-form');
    form.elements.gross.value = '4325';
    document.querySelector('[data-action=payroll-fill]').click(); await wait(10);
    return form.elements.cas.value === '1081.00' && form.elements.cass.value === '433.00' && form.elements.tax.value === '281.00' && form.elements.cam.value === '97.00';
  });
  await step('email dialog opens prefilled', async () => {
    history.replaceState(null, '', '/invoices/i1'); render(); await wait(30);
    click('[data-action=email-invoice]'); await wait(30);
    const dialog = document.querySelector('dialog[open]');
    const ok = dialog && dialog.querySelector('[name=to]').value === 'ap@kunde.de' && /Invoice WEB-1/.test(dialog.querySelector('[name=subject]').value);
    dialog?.close();
    return ok;
  });
  await step('overdue task opens the reminder', async () => {
    history.replaceState(null, '', '/invoices/i1?remind=1'); render(); await wait(30);
    const dialog = document.querySelector('dialog[open]');
    const ok = dialog && /Trimite reminder de plată/.test(dialog.textContent) && /Payment reminder/.test(dialog.querySelector('[name=subject]').value) && !location.search.includes('remind');
    dialog?.close();
    return ok;
  });
  await step('recurring card activates', async () => {
    history.replaceState(null, '', '/invoices/i1'); data.recurring = {}; render(); await wait(30);
    click('[data-action=recurring-on]'); await wait(60);
    return calls.some(call => call.api === 'recurring' && call.body.active === true) && /pe data de/.test(document.getElementById('recurring').textContent);
  });
  await step('client form fills from ANAF', async () => {
    history.replaceState(null, '', '/clients/new'); render(); await wait(30);
    const form = document.getElementById('record-form');
    form.elements.taxid.value = '12345678';
    click('[data-action=company-lookup]'); await wait(80);
    const status = form.querySelector('.company-status');
    if (form.elements.title.value !== 'EXEMPLU DIGITAL SRL') throw new Error('title=' + form.elements.title.value + ' status=' + status.textContent);
    if (form.elements.taxid.value !== 'RO12345678' || form.elements.city.value !== 'Sector 3' || form.elements.county.value !== 'B') throw new Error('fields ' + form.elements.taxid.value + ' ' + form.elements.city.value + ' ' + form.elements.county.value);
    if (!/plătitor de TVA/.test(status.textContent) || !status.classList.contains('ok')) throw new Error('status ' + status.textContent);
    return calls.some(call => call.api === 'company');
  });
  await step('lookup warns about an existing client with the same CUI', async () => {
    data.rows.push({id:'c9', kind:'clients', title:'Exemplu existent', taxid:'RO12345678'});
    history.replaceState(null, '', '/clients/new'); render(); await wait(30);
    const form = document.getElementById('record-form');
    form.elements.taxid.value = '12345678';
    click('[data-action=company-lookup]'); await wait(80);
    data.rows = data.rows.filter(row => row.id !== 'c9');
    const status = form.querySelector('.company-status');
    if (!/există deja Exemplu existent/.test(status.textContent) || !status.classList.contains('warn')) throw new Error(status.textContent);
    return true;
  });
  // Purchases: deductible recommendation, receipts, "paid", and choosing the purchase on a payment.
  const fill = (form, name, value, type = 'input') => { form.elements[name].value = value; form.elements[name].dispatchEvent(new Event(type, {bubbles:true})); };
  await step('to-do link with only the e-Factura message opens the form filled from the XML', async () => {
    history.replaceState(null, '', '/purchases/new?efactura_message=900'); render(); await wait(80);
    const form = document.getElementById('record-form');
    if (!form || !calls.some(call => call.api === 'efactura-purchase' && call.body.message === '900')) throw new Error('no prefill');
    return form.elements.amount.value === '72.32' && form.elements.reference.value === 'BHPNT/ 506676' && form.elements.date.value === '2026-12-18'
      && form.elements.efactura_message.value === '900';
  });
  await step('receipt recommends 50% for fuel', async () => {
    history.replaceState(null, '', '/purchases/new?bon=1'); render(); await wait(30);
    const form = document.getElementById('record-form');
    const hint = form.querySelector('.deductible-hint').textContent;
    if (form.elements.deductible.value !== '50' || !/Recomandat: 50% · Combustibil/.test(hint)) throw new Error(form.elements.deductible.value + ' ' + hint);
    if (!form.elements.paid.checked || form.querySelector('[data-pay-fields]').hidden) throw new Error('paid not ticked');
    click('[data-bon-category="Întreținere auto"]'); await wait(10);
    return form.elements.title.value === 'Service' && form.elements.category.value === 'Întreținere auto' && form.elements.deductible.value === '50';
  });
  await step('receipt saves paid with category and share', async () => {
    const form = document.getElementById('record-form');
    fill(form, 'amount', '180');
    const before = calls.length;
    form.requestSubmit(); await wait(80);
    const sent = calls.slice(before).find(call => call.api === 'save')?.body;
    if (!sent) throw new Error('no save');
    return sent.paid === '1' && sent.pay_method === 'Bancă' && sent.category === 'Întreținere auto' && sent.deductible === '50' && sent.amount === '180' && !('document' in sent);
  });
  await step('typing the explanation recommends; your own share stays', async () => {
    history.replaceState(null, '', '/purchases/new'); render(); await wait(30);
    const form = document.getElementById('record-form');
    if (form.elements.paid.checked || !form.querySelector('[data-pay-fields]').hidden) throw new Error('paid ticked by default');
    fill(form, 'title', 'Abonament GitHub');
    if (form.elements.category.value !== 'Software și abonamente' || form.elements.deductible.value !== '100') throw new Error(form.elements.category.value + ' ' + form.elements.deductible.value);
    fill(form, 'deductible', '30');
    fill(form, 'title', 'Bon OMV');
    return form.elements.category.value === 'Combustibil' && form.elements.deductible.value === '30';
  });
  await step('paid purchase shows the remaining payment link', async () => {
    data.rows.push({id:'t9', kind:'transactions', type:'Plată', purchase:'p2', title:'Avans', date:'2026-11-21', amount:'100.00', currency:'RON', ron:'100.00', method:'Bancă', deductible:'50.00'});
    history.replaceState(null, '', '/purchases/p2'); render(); await wait(30);
    data.rows = data.rows.filter(row => row.id !== 't9');
    const section = document.getElementById('purchase-payments');
    return section && /Plătită parțial/.test(section.textContent) && section.textContent.includes('restul plății (200,00 RON)') && !document.querySelector('[name=paid]');
  });
  await step('payment picks the unpaid purchase with the same amount', async () => {
    history.replaceState(null, '', '/transactions/new'); render(); await wait(30);
    const form = document.getElementById('record-form');
    fill(form, 'type', 'Încasare', 'change');
    if (!form.elements.purchase.closest('[data-lookup]').hidden) throw new Error('purchase shown for income');
    fill(form, 'type', 'Plată', 'change');
    fill(form, 'amount', '300');
    await wait(10);
    const picker = form.elements.purchase.closest('[data-lookup]');
    if (form.elements.purchase.value !== 'p2') throw new Error('purchase=' + form.elements.purchase.value);
    if (!/Aleasă automat/.test(picker.textContent) || !/Revizie/.test(picker.querySelector('.sselect-value').textContent)) throw new Error(picker.textContent);
    return form.elements.title.value === 'Revizie' && form.elements.category.value === 'Întreținere auto' && form.elements.deductible.value === '50';
  });
  await step('no autocomplete inputs are left', async () => {
    for (const target of ['invoices&id=new', 'clients&id=new', 'transactions&id=new', 'purchases&id=new', 'suppliers&id=new']) {
      history.replaceState(null, '', address(target)); render(); await wait(30);
      const left = document.querySelectorAll('#content input[list], #content datalist, #content input[role=combobox]');
      if (left.length) throw new Error(target + ': ' + left[0].outerHTML);
    }
    return true;
  });
  await step('client country is a searchable select with România first', async () => {
    history.replaceState(null, '', '/clients/new'); render(); await wait(30);
    const country = document.getElementById('record-form').elements.country;
    return country instanceof HTMLSelectElement && country.value === 'RO' && country.closest('.sselect') && country.options[1].value === 'RO';
  });
  await step('catalog select fills the invoice line', async () => {
    history.replaceState(null, '', '/invoices/new'); render(); await wait(30);
    const form = document.getElementById('invoice-form');
    form.elements.currency.value = 'EUR';
    const line = form.querySelector('.invoice-line');
    const product = line.querySelector('select[data-product]');
    if (!product.closest('.sselect')) throw new Error('catalog is not a searchable select');
    product.value = 'pr1';
    product.dispatchEvent(new Event('change', {bubbles:true}));
    await wait(10);
    const get = name => line.querySelector('[name=' + name + ']').value;
    if (get('title') !== 'Mentenanță site' || get('title_en') !== 'Website maintenance' || get('unit') !== 'lună' || get('price') !== '300') throw new Error([get('title'), get('title_en'), get('unit'), get('price')].join('|'));
    line.querySelector('[name=title]').value = 'Altceva, scris de mână';
    return line.querySelector('[name=title]').value === 'Altceva, scris de mână';
  });
  await step('time tracking: value, share link, start and manual entry', async () => {
    history.replaceState(null, '', '/time/pj1'); render(); await wait(30);
    if (!/1h 30m/.test(document.querySelector('.metrics').textContent) || !/60,00 EUR/.test(document.querySelector('.metrics').textContent)) throw new Error('totals');
    // A project with a client: the report is the client's, the project's old link can be stopped.
    if (document.getElementById('share-url') || !/link vechi/.test(document.querySelector('.old-link').textContent)) throw new Error('project link');
    click('.project-overview [data-client-report=c1]'); await wait(20);
    click('dialog[open] [data-client-link=on]'); await wait(80);
    const made = calls.filter(call => call.api === 'time-client-report');
    if (made.map(call => call.body.mode).join() !== 'save,on' || !document.querySelector('dialog[open] #client-report-url')?.value.endsWith('/report/' + 'b'.repeat(40))) throw new Error('client link ' + JSON.stringify(made.map(call => call.body)));
    const budgetForm = document.querySelector('dialog[open] form');
    budgetForm.elements.budget.value = '40'; budgetForm.requestSubmit(); await wait(80);
    if (calls.filter(call => call.api === 'time-client-report').pop().body.budget !== '40' || document.querySelector('dialog[open]')) throw new Error('client budget saved');
    history.replaceState(null, '', '/time'); render(); await wait(20);
    if (!/Buget client: [0-9]+% din 40h/.test(document.querySelector('.client-budget')?.textContent || '') || !document.querySelector('.client-budget progress')) throw new Error('client budget bar');
    const group = document.querySelector('.client-group');
    if (!group || !group.querySelector('.project-row [data-project]') || !group.querySelector('[data-time=project][data-client=c1]') || !/Raport activ/.test(group.querySelector('[data-client-report]').textContent)) throw new Error('grouped by client');
    delete data.clientReports;
    history.replaceState(null, '', '/time/pj1'); render(); await wait(30);
    document.getElementById('timer-title').value = 'Coș'; click('[data-time=start]'); await wait(60);
    if (!calls.some(call => call.api === 'time-start' && call.body.project === 'pj1' && call.body.title === 'Coș')) throw new Error('start');
    click('[data-time=add]'); await wait(20);
    const form = document.querySelector('dialog[open] form');
    form.elements.duration.value = '1:15'; form.requestSubmit(); await wait(60);
    const saved = calls.find(call => call.api === 'time-save');
    return saved && saved.body.project === 'pj1' && saved.body.duration === '1:15' && saved.body.billable === '1' && !document.querySelector('dialog[open]');
  });
  await step('documents: live preview, own text is kept, save and print', async () => {
    data.holder = {name:'Popescu Ion', cnp:'', address:'', city:'', county:'', postal:'', id_doc:'', phone:'', email:''};
    history.replaceState(null, '', '/documents/new?type=' + encodeURIComponent('Comodat auto')); render(); await wait(30);
    // You are the owner (your name typed): your data are asked for, and once saved they fill the contract.
    fill(document.getElementById('document-form'), 'd_owner', 'Ion Popescu', 'change'); await wait(20);
    const ask = document.querySelector('dialog[open]');
    if (!ask || !ask.querySelector('[name=id_doc]')) throw new Error('your data not asked for');
    for (const [name, value] of Object.entries({cnp:'1800101221144', address:'Str. Lalelelor 5', city:'Cluj-Napoca', id_doc:'CI CJ 123456'})) ask.querySelector('[name=' + name + ']').value = value;
    ask.querySelector('form').requestSubmit(); await wait(60);
    if (document.querySelector('dialog[open]')) throw new Error('dialog stays open');
    const filled = document.getElementById('document-form');
    if (filled.elements.d_owner_cnp.value !== '1800101221144' || filled.elements.d_owner_id.value !== 'CI CJ 123456' || !/Str\. Lalelelor 5/.test(filled.elements.d_owner_address.value)) throw new Error('not filled: ' + filled.elements.d_owner_cnp.value);
    if (!document.querySelector('.doc-paper').textContent.includes('1800101221144')) throw new Error('not in the preview');
    delete data.holder;
    const form = document.getElementById('document-form'), paper = () => document.querySelector('.doc-paper').textContent;
    fill(form, 'd_owner', 'Popescu Maria');
    if (!paper().includes('Popescu Maria')) throw new Error('preview');
    fill(form, 'body', '# Textul meu');
    fill(form, 'd_owner', 'Altcineva');
    if (paper().includes('Altcineva') || document.getElementById('document-custom').hidden) throw new Error('own text was replaced');
    let printed = false;
    window.print = () => { printed = true; };
    click('[data-document=pdf]'); await wait(80);
    const sent = calls.filter(call => call.api === 'save').pop().body;
    return printed && sent.kind === 'documents' && sent.details.owner === 'Altcineva' && sent.body === '# Textul meu' && sent.custom === '1';
  });
  await step('AI assistant: settings, status and outreach', async () => {
    history.replaceState(null, '', '/scout'); render(); await wait(30);
    if (!/Magazin online/.test(document.getElementById('op1').textContent) || !/Un proiect bun/.test(document.getElementById('content').textContent)) throw new Error('page content');
    if (document.getElementById('scout-settings').open || !document.querySelector('#scout-settings summary').textContent.includes('Claude (Anthropic) · rulează zilnic')) throw new Error('settings folded with a summary');
    click('[data-scout=settings]');
    if (!document.getElementById('scout-settings').open) throw new Error('settings button opens them');
    const form = document.getElementById('scout-form');
    if (form.elements.api_key.value !== '' || /sk-ant-/.test(form.elements.api_key.value)) throw new Error('key shown');
    form.querySelector('[name=types][value="Grant / finanțare"]').checked = true;
    form.requestSubmit(); await wait(40);
    const saved = calls.filter(call => call.api === 'scout-settings').pop();
    if (!saved || JSON.stringify(saved.body.types) !== JSON.stringify(['Proiect','Licitație','Grant / finanțare']) || saved.body.remote !== '1' || saved.body.auto_contact !== '0') throw new Error('settings ' + JSON.stringify(saved && saved.body));
    if (document.getElementById('scout-settings').open) throw new Error('settings stay open after saving');
    const status = document.querySelector('[data-scout-status=op1]');
    status.value = 'Interesant'; status.dispatchEvent(new Event('change', {bubbles:true})); await wait(30);
    if (!calls.some(call => call.api === 'scout-status' && call.body.id === 'op1' && call.body.status === 'Interesant')) throw new Error('status');
    document.querySelector('[data-scout=write]').click(); await wait(20);
    const dialog = document.querySelector('dialog[open]');
    if (dialog.querySelector('[name=subject]').value !== 'Magazin online') throw new Error('subject');
    dialog.querySelector('[name=message]').value = 'Bună ziua, mesaj editat';
    dialog.querySelector('form').requestSubmit(); await wait(40);
    const contact = calls.find(call => call.api === 'scout-contact');
    return contact && contact.body.id === 'op1' && contact.body.message === 'Bună ziua, mesaj editat' && !document.querySelector('dialog[open]');
  });
  await step('theme picker and version footer', async () => {
    history.replaceState(null, '', '/settings'); render(); await wait(30);
    if (!document.querySelector('.app-footer').textContent.includes('1.2.3 · actualizată la 01.12.2026')) throw new Error('footer');
    click('[name=theme][value=roz]'); await wait(40);
    if (document.documentElement.dataset.theme !== 'roz' || data.theme !== 'roz') throw new Error('not applied');
    click('[name=theme][value=salvie]'); await wait(40);
    return document.documentElement.dataset.theme === 'roz' && document.querySelector('[name=theme]:checked').value === 'roz' && document.querySelector('#theme-card [role=alert]').textContent === 'Nu s-a salvat';
  });
  await step('navigation uses pathnames', async () => {
    history.replaceState(null, '', '/'); render(); await wait(30);
    click('nav a[href="/invoices"]'); await wait(30);
    if (location.pathname !== '/invoices' || location.search) throw new Error(location.href);
    click('main a[href="/invoices/i1"]'); await wait(30);
    if (location.pathname !== '/invoices/i1' || !document.querySelector('#app h1').textContent.includes('WEB-1')) throw new Error(location.href);
    const old = [...document.querySelectorAll('a[href]')].find(link => link.getAttribute('href').includes('page='));
    if (old) throw new Error('old link ' + old.outerHTML);
    history.back(); await wait(60);
    return location.pathname === '/invoices' && document.querySelector('nav a[aria-current]').getAttribute('href') === '/invoices';
  });
  await step('AI assistant: the search runs in the background', async () => {
    DATA.scout = {...DATA.scout, error:'Eroare veche'}; data.scout = DATA.scout;
    history.replaceState(null, '', '/scout'); render(); await wait(30);
    if (!document.querySelector('[data-scout-error]')) throw new Error('error not shown');
    click('[data-scout=run]'); await wait(60);
    if (document.querySelector('[data-scout-error]') || !document.querySelector('[data-scout=run]').disabled) throw new Error('not searching');
    history.replaceState(null, '', '/invoices'); render(); history.replaceState(null, '', '/scout'); render();
    if (!document.querySelector('[data-scout-status-line]').textContent.startsWith('Caută pe internet')) throw new Error('state lost');
    await wait(5200);
    return !document.querySelector('[data-scout=run]').disabled && !document.querySelector('[data-scout-error]') && /2 oportunități noi, 1 sfat/.test(document.querySelector('.toasts').textContent);
  });
  await step('assistant: suggestions and news can be answered', async () => {
    history.replaceState(null, '', '/'); render();
    if (!document.querySelector('a[href="/scout#nw1"]')) throw new Error('not on the home page');
    history.replaceState(null, '', '/scout'); render(); await wait(30);
    if (!document.querySelector('#nw1 h3').textContent.includes('Prag nou <CASS>') || !document.querySelector('#ad1 a[href="/products"]') || !/Primul pas: Scrie o frază.*Efort: sub o oră/.test(document.querySelector('#growth #gr1').textContent) || document.querySelector('#advice #gr1')) throw new Error('cards');
    const card = document.getElementById('nw1');
    if (!/^Update: Prag nou <CASS> ↗ 💰/.test(card.querySelector('h3').textContent) || !card.querySelector('.badge.rule-adoptată') || card.querySelector('.news-more p strong')?.textContent !== 'paragraf'
      || card.querySelectorAll('.news-more p').length < 3 || !/Păstrează <actele>\./.test(card.querySelector('.news-actions').textContent) || !/Continuă „Propunerea inițială”/.test(card.textContent)) throw new Error('news card ' + card.innerHTML);
    click('#ad1 [data-status="Nu mi se potrivește"]'); await wait(30);
    const sent = calls.filter(call => call.api === 'scout-advice').pop();
    return sent.body.id === 'ad1' && sent.body.status === 'Nu mi se potrivește';
  });
  await step('chat: ask about a suggestion, read the answer, apply a proposed change', async () => {
    history.replaceState(null, '', '/scout'); render(); await wait(30);
    if (!document.querySelector('.chat-launcher')) throw new Error('no launcher');
    click('#ad1 [data-chat-topic=advice]'); await wait(60);
    const panel = document.getElementById('chat-panel');
    if (panel.hidden || !/Crește tariful/.test(panel.querySelector('.chat-topic').textContent) || !panel.querySelector('[data-chat-starter]')) throw new Error('topic panel');
    panel.querySelector('[name=access][value=products]').click(); await wait(10);
    const input = panel.querySelector('#chat-input'); input.value = 'Cât să cer?';
    input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); await wait(60);
    const sent = calls.filter(call => call.api === 'chat-send').pop();
    if (!sent || sent.body.message !== 'Cât să cer?' || sent.body.topic.id !== 'ad1' || JSON.stringify(sent.body.access) !== '["products"]') throw new Error('sent ' + JSON.stringify(sent && sent.body));
    const answer = panel.querySelector('.chat-message.assistant');
    if (!answer.querySelector('strong') || answer.querySelectorAll(':scope > ul > li').length !== 2 || answer.querySelector('script') || !answer.querySelector('a[data-chat-nav][href="/products"]') || answer.querySelector('a[href^="javascript"]')) throw new Error('markdown ' + answer.innerHTML);
    if (!/300.*350/.test(panel.querySelector('.chat-change').textContent)) throw new Error('diff');
    panel.querySelector('[data-chat=decide][data-decision=apply]').click(); await wait(60);
    const applied = calls.filter(call => call.api === 'chat-apply').pop();
    if (!applied || applied.body.changes[0] !== 0 || applied.body.at !== 1 || applied.body.decision !== 'apply') throw new Error('apply ' + JSON.stringify(applied && applied.body));
    if (data.rows.find(row => row.id === 'pr1').price !== '350' || !/Aplicată/.test(panel.querySelector('.chat-change').textContent)) throw new Error('not applied');
    panel.querySelector('[data-chat=undo]').click(); await wait(60);
    const undo = calls.filter(call => call.api === 'chat-undo').pop();
    if (!undo || undo.body.at !== 1 || undo.body.change !== 0 || data.rows.find(row => row.id === 'pr1').price !== '300' || !/Anulată/.test(panel.querySelector('.chat-change').textContent) || panel.querySelector('[data-chat=undo]')) throw new Error('undo ' + JSON.stringify(undo && undo.body));
    panel.querySelector('a[data-chat-nav][href="/products"]').click(); await wait(30);
    // On a narrow screen the panel closes to show the page; on a wide one it stays open.
    if (location.pathname !== '/products' || panel.hidden !== (innerWidth <= 760)) throw new Error('navigation from the chat ' + location.pathname + ' ' + panel.hidden + ' ' + innerWidth);
    if (panel.hidden) { click('.chat-launcher'); await wait(20); }
    panel.querySelector('[data-chat=home]').click(); await wait(40);
    if (!panel.querySelector('[data-chat-open="c000000000001"]')) throw new Error('list');
    panel.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); await wait(10);
    return panel.hidden && !document.body.classList.contains('chat-open');
  });
  await step('to-do: each task appears when it is time for it', async () => {
    const extra = [
      {id:'i-oct', kind:'invoices', status:'Emisă', title:'WEB-0', client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'DE123', type:'Firmă'}, date:'2026-10-10', due:'2026-10-20', currency:'EUR', total:'100', rate:'5', ron:'500', lines:[]},
      {id:'i-dec', kind:'invoices', status:'Emisă', title:'WEB-2', client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'DE123', type:'Firmă'}, date:'2026-12-01', due:'2026-12-15', currency:'EUR', total:'100', rate:'5', ron:'500', lines:[]},
      {id:'i-ro', kind:'invoices', status:'Emisă', title:'WEB-3', client:'c2', client_name:'Client RO', client_snapshot:{country:'RO', type:'Firmă'}, date:'2026-11-30', due:'2026-12-30', currency:'RON', total:'100', rate:'1', ron:'100', lines:[], efactura:{status:'Validată'}},
    ];
    data.rows.push(...extra);
    data.efacturaMessages = [{id:'900', type:'FACTURA PRIMITA', cif:'111', created:'202611280900', summary:{supplier:'Furnizor SRL', number:'F-77', date:'2026-11-27', total:'119', currency:'RON'}},
      {id:'901', type:'FACTURA PRIMITA', cif:'222', created:'202611200900', summary:{supplier:'Deja Adăugat SRL', number:'X-1', date:'2026-11-19', total:'10', currency:'RON'}}];
    data.rows.push({id:'p-ef', kind:'purchases', title:'Deja', reference:'X-1', date:'2026-11-19', amount:'10', currency:'RON', rate:'1', ron:'10'});
    const received = todos().filter(item => item.key.startsWith('ef-received:'));
    data.rows = data.rows.filter(row => row.id !== 'p-ef');
    data.efacturaMessages = [];
    if (received.length !== 1 || received[0].due !== '2026-12-10' || !received[0].href.endsWith('/purchases/new?efactura_message=900') || !/Furnizor SRL · F-77/.test(received[0].title)) throw new Error('received ' + JSON.stringify(received));
    const keys = () => todos().map(item => item.key);
    const first = keys();
    const late = todos().find(item => item.key === 'd390:2026-10');
    if (!first.includes('d390:2026-11') || !first.includes('d301:2026-11') || first.includes('d390:2026-12')) throw new Error('VAT months ' + first.join(','));
    if (!late || late.due !== '2026-11-25' || !/Termenul a trecut/.test(late.detail)) throw new Error('missed month ' + JSON.stringify(late));
    if (first.includes('efactura:i-ro') || first.some(key => key.startsWith('backup:') || key.startsWith('d212:'))) throw new Error('too early or done ' + first.join(','));
    history.replaceState(null, '', '/'); render(); await wait(30);
    const card = document.getElementById('todo');
    const sections = [...card.querySelectorAll('.todo-section')].map(item => item.textContent);
    if (sections[0] !== 'Termen depășit' || !/Urmează: D390 pentru decembrie 2026, din 1 ianuarie \\(termen 25\\)/.test(card.querySelector('.todo-upcoming').textContent)) throw new Error('card ' + sections.join('|') + ' · ' + card.querySelector('.todo-upcoming')?.textContent);
    data.rows.push({id:'f-oct', kind:'filings', type:'D390', status:'Depusă', period:'2026-10', title:'D390 octombrie'});
    const filedNow = keys();
    data.rows = data.rows.filter(row => !extra.includes(row) && row.id !== 'f-oct');
    return !filedNow.includes('d390:2026-10');
  });
  await step('business card: reachable from the top bar, one tap copies', async () => {
    history.replaceState(null, '', '/invoices'); render(); await wait(20);
    click('.topbar a.card-trigger'); await wait(30);
    if (location.pathname !== '/card') throw new Error('not opened ' + location.pathname);
    const rows = [...document.querySelectorAll('.business-card dt')].map(item => item.textContent);
    if (rows.join('|') !== 'CUI|Cod TVA|Nr. Reg. Com.|Sediu|IBAN|Telefon' || !/RO49 AAAA 1B31/.test(document.querySelector('.business-card').textContent)) throw new Error('rows ' + rows.join('|'));
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async text => { copied = text; }}});
    click('[data-card-copy="0"]'); await wait(20);
    if (copied !== '123' || !/CUI copiat/.test(document.querySelector('.toasts').textContent)) throw new Error('copy ' + copied);
    click('[data-card=all]'); await wait(20);
    const vcard = decodeURIComponent(document.querySelector('a[download$=".vcf"]').getAttribute('href').split(',')[1]);
    return copied.startsWith('Test PFA\\nCUI: 123\\nCod TVA: RO123') && copied.includes('IBAN: RO49AAAA1B31007593840000') && /TEL;TYPE=WORK:0722 000 000/.test(vcard) && /NOTE:CUI: 123/.test(vcard);
  });
  await step('trip log: one tap for a usual drive, the month proposed from work days', async () => {
    const extra = [
      {id:'v1', kind:'vehicles', title:'Dacia Logan', registration:'CJ 12 ABC', type:'Comodat', consumption:'6.5'},
      {id:'tr1', kind:'trips', vehicle:'v1', date:'2026-11-03', route:'Cluj → Turda → Cluj', quantity:'64', title:'Montaj'},
      {id:'tr2', kind:'trips', vehicle:'v1', date:'2026-11-10', route:'Cluj → Turda → Cluj', quantity:'64', title:'Montaj'},
      {id:'tr3', kind:'trips', vehicle:'v1', date:'2026-10-05', route:'Cluj → Florești → Cluj', quantity:'20', title:'La client', client:'c1'},
    ];
    data.rows.push(...extra);
    try {
      tripMonth = ''; history.replaceState(null, '', '/trips'); render(); await wait(30);
      const chips = [...document.querySelectorAll('[data-trip-route]')].map(chip => chip.textContent);
      if (chips[0] !== 'Cluj → Turda → Cluj 64 km' || !/noiembrie 2026/.test(document.querySelector('#trip-sheet h2').textContent)) throw new Error('chips ' + chips.join('|'));
      data.odometer = {v1:{'2026-11':{start:'1000', end:'1200'}}}; render(); await wait(20);
      const verdict = document.querySelector('.odometer-verdict').textContent;
      if (!/72 km nu sunt în foaia de parcurs \\(ai condus 200 km, foaia are 128 km\\)/.test(verdict)) throw new Error('odometer ' + verdict);
      const odometer = document.querySelector('.odometer-form');
      odometer.elements.end.value = '1130'; odometer.elements.end.dispatchEvent(new Event('change', {bubbles:true})); await wait(60);
      const reading = calls.filter(call => call.api === 'odometer').pop().body;
      if (reading.vehicle !== 'v1' || reading.month !== '2026-11' || reading.start !== '1000' || reading.end !== '1130' || !/se potrivesc/.test(document.querySelector('.odometer-verdict').textContent)) throw new Error('odometer save ' + JSON.stringify(reading));
      data.odometer = {};
      const rules = document.querySelector('.trip-rules');
      if (!rules || rules.open || !/50% deductibil, fără foi de parcurs/.test(rules.textContent) || !/128 km · ≈ 8 l carburant justificați/.test(document.querySelector('#trip-sheet').textContent)) throw new Error('rules or fuel ' + document.querySelector('#trip-sheet .card-head').textContent);
      click('[data-trip-route="0"]');
      const form = document.getElementById('trip-form');
      form.elements.route.value = 'Cluj → Turda'; form.elements.quantity.value = '32'; form.elements.round.checked = true;
      form.requestSubmit(); await wait(60);
      const saved = calls.filter(call => call.api === 'save').pop().body;
      if (saved.kind !== 'trips' || saved.quantity !== '64' || saved.route !== 'Cluj → Turda → Cluj' || saved.reference !== '6,5 l/100 km' || saved.vehicle !== 'v1' || saved.title !== 'Montaj') throw new Error('quick ' + JSON.stringify(saved));
      data.rows = data.rows.filter(row => row.id !== 'new1');
      const auto = document.getElementById('trip-auto-form');
      auto.elements.month.value = '2026-12'; auto.requestSubmit(); await wait(30);
      const shown = [...document.querySelectorAll('.trip-proposals li')].map(item => item.textContent);
      if (shown.length !== 2 || !shown.some(text => /Florești.*Ai lucrat pentru Kunde GmbH/.test(text)) || !shown.some(text => /Turda.*fiecare marți/.test(text))) throw new Error('proposals ' + shown.join(' | '));
      const before = calls.length;
      document.getElementById('trip-pick').requestSubmit(); await wait(80);
      const added = calls.slice(before).filter(call => call.api === 'save').map(call => call.body);
      if (added.length !== 2 || added.some(trip => trip.date !== '2026-12-01' || trip.reference !== '6,5 l/100 km') || !added.some(trip => trip.client === 'c1')) throw new Error('added ' + JSON.stringify(added));
      click('[data-chat-with]'); await wait(60);
      const panel = document.getElementById('chat-panel');
      const access = [...panel.querySelectorAll('[name=access]:checked')].map(input => input.value).join(',');
      const ok = !panel.hidden && access === 'clients,vehicles,trips' && /Adaugă drumurile/.test(panel.querySelector('#chat-input').value);
      panel.querySelector('[data-chat=close]').click();
      chatState.current = null;
      return ok || (() => { throw new Error('assistant ' + access); })();
    } finally {
      data.rows = data.rows.filter(row => !extra.includes(row) && row.id !== 'new1');
    }
  });
  await step('settings: features can be turned off and on', async () => {
    history.replaceState(null, '', '/settings'); render(); await wait(30);
    const card = document.getElementById('features-card');
    for (const key of ['vehicles','scout']) card.querySelector('[value=' + key + ']').click();
    await wait(80);
    const sent = calls.filter(call => call.api === 'features').pop();
    if (!sent || JSON.stringify(sent.body.off) !== '["scout","vehicles"]') throw new Error('sent ' + JSON.stringify(sent && sent.body));
    if (document.querySelector('nav a[href="/trips"]') || document.querySelector('nav a[href="/scout"]') || !document.querySelector('nav a[href="/invoices"]')) throw new Error('menu');
    if (!document.querySelector('.chat-launcher').hidden) throw new Error('chat button still shown');
    if (searchItems(searchIndex(),'foaie parcurs').length || searchItems(searchIndex(),'deplasare').length) throw new Error('search ' + searchItems(searchIndex(),'foaie parcurs').concat(searchItems(searchIndex(),'deplasare')).map(item => item.group + ':' + item.label + ':' + item.url).join(' | '));
    history.replaceState(null, '', '/trips'); render(); await wait(20);
    if (!/Funcția este dezactivată/.test(document.getElementById('content').textContent)) throw new Error('page');
    history.replaceState(null, '', '/settings'); render(); await wait(20);
    for (const key of ['vehicles','scout']) document.querySelector('#features-card [value=' + key + ']').click();
    await wait(80);
    return data.featuresOff.length === 0 && Boolean(document.querySelector('nav a[href="/trips"]')) && !document.querySelector('.chat-launcher').hidden;
  });
  await step('receipt photo: the assistant fills in the purchase, the owner saves', async () => {
    DATA.scout.costs.current.by = {'Conversații':{requests:4, cost:1}, 'Bon citit din poză':{requests:1, cost:0.234}}; data.scout = DATA.scout;
    history.replaceState(null, '', '/scout'); render(); await wait(20);
    const cost = document.querySelector('.ai-cost')?.textContent || '';
    if (!/Cost estimat în decembrie: ~1,23 USD, spre ~2,50 USD până la final de lună · 5 cereri \\(Conversații 4, Bon citit din poză 1\\) · luna trecută ~3,50 USD/.test(cost)) throw new Error('cost ' + cost);
    history.replaceState(null, '', '/purchases/new?bon=1'); render(); await wait(30);
    const form = document.getElementById('record-form'), input = form.querySelector('[data-receipt-photo]');
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 400;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer(); files.items.add(new File([blob], 'bon.png', {type:'image/png'})); input.files = files.files;
    // Decoding the photo runs outside the test's virtual time (it works in a normal browser), so the shrinking is replaced here.
    const shrink = shrinkPhoto;
    shrinkPhoto = async () => 'data:image/jpeg;base64,AAAA';
    try { input.dispatchEvent(new Event('change', {bubbles:true})); await wait(80); } finally { shrinkPhoto = shrink; }
    const status = form.querySelector('[data-receipt-status]').textContent;
    if (form.elements.amount.value !== '250.40' || form.elements.date.value !== '2026-11-30' || form.elements.category.value !== 'Combustibil' || form.elements.title.value !== 'Carburant · 33,5 l'
      || form.elements.reference.value !== 'BF 42' || form.elements.document.files[0]?.name !== 'bon.png' || !/Furnizor nou: Benzinăria Nouă SRL \\(RO123456\\)/.test(status) || !/CUI-ul PFA-ului/.test(status)) throw new Error('form ' + status + ' ' + form.elements.amount.value + ' ' + form.elements.title.value);
    form.querySelector('[data-receipt-supplier]').click(); await wait(60);
    const supplier = calls.filter(call => call.api === 'save').pop().body;
    data.rows = data.rows.filter(row => row.id !== 'new1');
    return supplier.kind === 'suppliers' && supplier.title === 'Benzinăria Nouă SRL' && supplier.taxid === 'RO123456' && form.elements.supplier.value === 'new1';
  });
  await step('backup: settings, copies to download, the monthly task follows', async () => {
    data.backup = DATA.backup = {frequency:'daily', keep:'8', ready:true, last:'2026-12-02T03:00:00+02:00', error:'', sodium:true, files:[{name:'contur-2026-12-02-030000.contur', size:2400000, date:'2026-12-02T03:00:00+02:00'}]};
    history.replaceState(null, '', '/settings'); render(); await wait(20);
    const link = document.querySelector('#backup-card a[href*="backup-file"]');
    if (!link || !link.href.includes('name=contur-2026-12-02-030000.contur') || !/2,3 MB/.test(document.querySelector('.backup-files').textContent)) throw new Error('files');
    const form = document.getElementById('backup-form');
    form.elements.frequency.value = 'weekly'; form.elements.passphrase.value = 'o parolă lungă de test'; form.elements.passphrase_again.value = 'o parolă lungă de test';
    form.requestSubmit(); await wait(60);
    const sent = calls.filter(call => call.api === 'backup-settings').pop().body;
    if (sent.frequency !== 'weekly' || sent.passphrase !== 'o parolă lungă de test' || data.backup.frequency !== 'weekly') throw new Error('save ' + JSON.stringify(sent));
    const today = data.today; data.today = '2026-12-22';
    const task = todos().find(item => item.key === 'backup:2026-12');
    data.backup = {...data.backup, error:'Directorul pentru copii nu poate fi creat.'};
    const failed = todos().find(item => item.key.startsWith('backup-error:'));
    data.today = today; data.backup = DATA.backup = {};
    return /în afara serverului/.test(task.title) && failed && failed.detail === 'Directorul pentru copii nu poate fi creat.';
  });
  await step('reminders: due in the to-do list, invoice prepared, done moves it on', async () => {
    const reminder = {id:'rm1', kind:'reminders', revision:1, title:'Facturează reînnoirea domeniului', date:'2026-12-05', repeat:'Anual', lead:'14', client:'c1', invoice:'i1', body:'89 lei', status:'Activ'};
    DATA.rows.push(reminder); data.rows.push(reminder);
    try {
      history.replaceState(null, '', '/'); render(); await wait(20);
      const item = todos().find(entry => entry.key === 'reminder:rm1');
      if (!item || item.href !== '/invoices/new?from=i1' || item.cta !== 'Pregătește factura' || !/Kunde GmbH · anual · 89 lei/.test(item.detail)) throw new Error('task ' + JSON.stringify(item));
      const dismiss = [...document.querySelectorAll('#todo [data-key="reminder:rm1"]')].pop();
      dismiss.click(); await wait(60);
      if (!calls.some(call => call.api === 'reminder-done' && call.body.id === 'rm1') || data.rows.find(row => row.id === 'rm1').date !== '2027-12-05' || todos().some(entry => entry.key === 'reminder:rm1')) throw new Error('done');
      return true;
    } finally {
      DATA.rows = DATA.rows.filter(row => row.id !== 'rm1'); data.rows = data.rows.filter(row => row.id !== 'rm1');
    }
  });
  await step('catalog: an item can be deleted; the assistant proposes deletions shown as such', async () => {
    history.replaceState(null, '', '/products/pr1'); render(); await wait(20);
    click('[data-action=delete-product]'); await wait(30);
    const dialog = document.querySelector('dialog[open]');
    if (!dialog || !/Facturile emise rămân exact cum sunt/.test(dialog.textContent)) throw new Error('confirm');
    dialog.querySelector('button.primary').click(); await wait(80);
    const sent = calls.filter(call => call.api === 'delete').pop();
    if (!sent || sent.body.id !== 'pr1' || location.pathname !== '/products') throw new Error('delete ' + JSON.stringify(sent && sent.body) + ' ' + location.pathname);
    const html = chatChanges({changes:[{n:0, action:'delete', kind:'products', id:'pr1', title:'Mentenanță site', fields:{}, before:{title:'Mentenanță site', price:'300'}, reason:'Dublură', status:'proposed', error:''}]}, 1);
    const box = document.createElement('div'); box.innerHTML = html;
    return /Șterge: Mentenanță site/.test(box.textContent) && box.querySelectorAll('del').length === 2 && box.querySelector('[data-decision=apply]');
  });
  await step('catalog form: language tabs, invoice preview, translation', async () => {
    history.replaceState(null, '', '/products/pr1'); render(); await wait(20);
    const form = document.getElementById('record-form');
    const preview = () => form.querySelector('[data-product-preview]').textContent;
    if (form.querySelector('#panel-ro').hidden || !form.querySelector('#panel-en').hidden || !/Mentenanță site \\/ Website maintenance/.test(preview()) || !/1 lună \\/ month × 300,00 EUR/.test(preview())
      || !form.querySelector('.lang-missing').hidden || form.querySelector('input[name=type][value=Serviciu]').checked !== true) throw new Error('initial ' + preview());
    form.querySelector('#tab-en').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft', bubbles:true}));
    form.querySelector('#tab-ro').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}));
    if (form.querySelector('#panel-en').hidden || form.querySelector('#tab-en').getAttribute('aria-selected') !== 'true') throw new Error('arrow keys');
    form.elements.title_en.value = ''; form.elements.title_en.dispatchEvent(new Event('input', {bubbles:true}));
    if (form.querySelector('.lang-missing').hidden) throw new Error('missing badge');
    form.elements.title.value = ''; form.requestSubmit(); await wait(20);
    if (form.querySelector('#panel-ro').hidden) throw new Error('invalid field tab');
    history.replaceState(null, '', '/products/new'); render(); await wait(20);
    const fresh = document.getElementById('record-form');
    fresh.elements.title.value = 'Găzduire'; fresh.elements.unit.value = 'an'; fresh.elements.price.value = '250';
    fresh.querySelector('[data-product=translate]').click(); await wait(60);
    if (fresh.elements.title_en.value !== 'Hosting' || fresh.elements.unit_en.value !== 'year' || !/Găzduire \\/ Hosting/.test(fresh.querySelector('[data-product-preview]').textContent)) throw new Error('translate');
    fresh.querySelector('input[name=type][value=Produs]').click();
    fresh.requestSubmit(); await wait(60);
    const saved = calls.filter(call => call.api === 'save').pop().body;
    data.rows = data.rows.filter(row => row.id !== 'new1');
    return saved.kind === 'products' && saved.title === 'Găzduire' && saved.title_en === 'Hosting' && saved.unit_en === 'year' && saved.type === 'Produs' && saved.price === '250' && saved.currency === 'RON';
  });
  await step('reminders from invoice lines: proposed without AI, chosen by hand, invoice prepared with those lines', async () => {
    const lines = [{title:'Domeniu pixel.ro', quantity:'1', unit:'an', price:'60', total:'60'}, {title:'Dezvoltare pagină', quantity:'10', unit:'oră', price:'50', total:'500'}, {title:'Suport tehnic', quantity:'1', unit:'buc', price:'100', total:'100'}];
    const extra = [
      {id:'i-old', kind:'invoices', status:'Emisă', title:'WEB-0', client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE', type:'Firmă'}, date:'2025-11-28', currency:'EUR', total:'100', rate:'5', ron:'500', lines:[{title:'Suport tehnic', quantity:'1', unit:'buc', price:'100'}]},
      {id:'i-new', kind:'invoices', status:'Emisă', title:'WEB-9', client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE', type:'Firmă'}, issuer:{name:'Test PFA'}, date:'2026-11-30', due:'2026-12-10', currency:'EUR', total:'660', rate:'5', ron:'3300', lines},
    ];
    data.rows.push(...extra); DATA.rows.push(...extra);
    try {
      const found = reminderLines(extra[1]);
      if (!found[0].suggested || found[0].repeat !== 'Anual' || found[0].date !== '2027-11-30' || !/domeniu/.test(found[0].reason) || found[1].suggested
        || !found[2].suggested || found[2].repeat !== 'Anual' || !/ai facturat-o și pe/.test(found[2].reason)) throw new Error('detect ' + JSON.stringify(found.map(item => [item.suggested, item.repeat, item.reason])));
      const question = todos().find(item => item.key === 'suggest:i-new');
      if (!question || !/Memento pentru „Domeniu pixel.ro” și încă 1\?/.test(question.title) || question.href !== '/invoices/i-new#reminder-card') throw new Error('question ' + JSON.stringify(question));
      history.replaceState(null, '', '/invoices/i-new'); render(); await wait(20);
      const form = document.getElementById('reminder-lines');
      const checked = [...form.querySelectorAll('[name=pick]:checked')].map(input => input.value).join(',');
      if (checked !== '0,2' || !document.querySelector('#reminder-card.is-asking')) throw new Error('card ' + checked);
      form.querySelector('[name=pick][value="2"]').click();
      form.elements['repeat-0'].value = 'La 6 luni'; form.elements['repeat-0'].dispatchEvent(new Event('change', {bubbles:true}));
      if (form.elements['date-0'].value !== '2027-05-30') throw new Error('date follows repeat ' + form.elements['date-0'].value);
      const before = calls.length;
      form.requestSubmit(); await wait(80);
      const created = calls.slice(before).filter(call => call.api === 'save').map(call => call.body);
      const closed = calls.slice(before).find(call => call.api === 'todo');
      if (created.length !== 1 || created[0].title !== 'Facturează din nou: Domeniu pixel.ro' || created[0].lines !== '0' || created[0].invoice !== 'i-new' || created[0].repeat !== 'La 6 luni'
        || created[0].date !== '2027-05-30' || created[0].lead !== '14' || created[0].client !== 'c1' || !closed || closed.body.key !== 'suggest:i-new') throw new Error('created ' + JSON.stringify(created));
      data.rows = data.rows.filter(row => row.id !== 'new1');
      history.replaceState(null, '', '/invoices/new?from=i-new&lines=0'); render(); await wait(30);
      const titles = [...document.querySelectorAll('#invoice-form [name=title]')].map(input => input.value);
      if (titles.join('|') !== 'Domeniu pixel.ro') throw new Error('prefill ' + titles.join('|'));
      history.replaceState(null, '', '/reminders/new?invoice=i-new&lines=0'); render(); await wait(20);
      const reminder = document.getElementById('record-form');
      reminder.querySelector('[data-line="2"]').click();
      return reminder.elements.lines.value === '0,2' && reminder.querySelectorAll('[data-line]').length === 3;
    } finally {
      data.rows = data.rows.filter(row => !extra.includes(row)); DATA.rows = DATA.rows.filter(row => !extra.includes(row));
    }
  });
  await step('growth: clients on a world map and in a table per country', async () => {
    history.replaceState(null, '', '/growth'); render(); await wait(120);
    const card = document.getElementById('clienti-lume');
    const rows = [...card.querySelectorAll('tbody tr')].map(row => row.dataset.country + ':' + row.querySelector('[data-label=Clienți]').textContent);
    const germany = card.querySelector('path[data-code=DE]');
    if (rows.join(',') !== 'DE:1' || !germany || !germany.classList.contains('w-4') || card.querySelector('path[data-code=FR]').classList.contains('has-clients')) throw new Error('map ' + rows.join(',') + ' ' + germany?.getAttribute('class'));
    const svg = card.querySelector('svg');
    if (svg.getAttribute('viewBox') !== svg.dataset.europe) throw new Error('Europe first for European clients');
    card.querySelector('[data-world-view=world]').click();
    if (svg.getAttribute('viewBox') !== svg.dataset.world) throw new Error('world view');
    germany.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, clientX:100, clientY:100}));
    const tip = card.querySelector('.world-tip');
    return !tip.hidden && /Germania/.test(tip.textContent) && card.querySelector('tr[data-country=DE]').classList.contains('is-hover');
  });
  await step('partners: clients and suppliers together, the same company once', async () => {
    const both = {id:'s-both', kind:'suppliers', title:'Kunde GmbH (furnizor)', taxid:'DE 123', country:'DE'};
    const bought = {id:'p-both', kind:'purchases', title:'Licență', supplier:'s-both', date:'2026-11-25', amount:'100', currency:'EUR', rate:'5', ron:'500'};
    data.rows.push(both, bought);
    try {
      partnerFilter = 'all'; history.replaceState(null, '', '/partners'); render(); await wait(20);
      const rows = () => [...document.querySelectorAll('#partner-list tbody tr')].map(row => row.querySelector('[data-label=Partener] a').textContent + '|' + row.querySelector('[data-label=Rol]').textContent);
      const all = rows();
      const kunde = [...document.querySelectorAll('#partner-list tbody tr')].find(row => row.textContent.includes('Kunde GmbH'));
      if (all.length !== 2 || all[0] !== 'Kunde GmbH|Client și furnizor' || all[1] !== 'Google Ireland|Furnizor' || !/5\.000,00 lei/.test(kunde.querySelector('[data-label=Facturat]').textContent)
        || !/500,00 lei/.test(kunde.querySelector('[data-label=Cumpărat]').textContent) || !/−500,00 de plătit/.test(kunde.querySelector('[data-label=Deschis]').textContent)) throw new Error('rows ' + all.join(' / ') + ' ' + kunde?.textContent);
      document.querySelector('[data-partner-filter=client]').click();
      if (rows().join() !== 'Kunde GmbH|Client și furnizor') throw new Error('clients filter ' + rows());
      document.querySelector('[data-partner-filter=all]').click();
      const search = document.getElementById('partner-filter'); search.value = 'irlanda'; search.dispatchEvent(new Event('input'));
      return rows().join() === 'Google Ireland|Furnizor' && document.querySelector('nav a[href="/partners"]');
    } finally { data.rows = data.rows.filter(row => row !== both && row !== bought); partnerFilter = 'all'; }
  });
  await step('VAT page: says clearly what to file, also when not a VAT payer', async () => {
    history.replaceState(null, '', '/vat/2026-11'); render(); await wait(20);
    const duties = () => [...document.querySelectorAll('.vat-duty')].map(item => item.textContent);
    const [d390, d301] = duties();
    if (!/Depui D390 până pe 25 decembrie 2026/.test(d390) || !/Ai facturat servicii unor firme din UE: 5\\.000 lei · Kunde GmbH \\(DE\\)/.test(d390) || !/Ai cumpărat servicii de la firme din UE: 60 lei · Google Ireland \\(IE\\)/.test(d390)
      || !/obligatorie și dacă nu ești plătitor de TVA/.test(d390) || !/Depui D301 și plătești 13 lei TVA/.test(d301) || !/tocmai pentru că nu ești plătitor de TVA/.test(d301)) throw new Error('non-payer ' + duties().join(' || '));
    if (document.querySelector('.vat-duties .notice.warn')) throw new Error('code warning with a code');
    const profile = data.profile;
    data.profile = {...profile, vat:''}; render(); await wait(10);
    if (!/nu are cod special de TVA/.test(document.querySelector('.vat-duties .notice.warn')?.textContent || '')) throw new Error('missing code warning');
    data.profile = {...profile, vat_payer:'Da'}; render(); await wait(10);
    const payer = duties();
    const payerTask = todos().some(item => item.key === 'd301:2026-11');
    data.profile = profile;
    history.replaceState(null, '', '/vat/2026-09'); render(); await wait(10);
    const empty = duties();
    return /Nu depui D301: ești plătitor de TVA/.test(payer[1]) && /Depui D390/.test(payer[0]) && !payerTask && /Nu depui D390/.test(empty[0]) && /Nu există D390 „cu zero”/.test(empty[0]) && /Nu depui D301/.test(empty[1])
      || (() => { throw new Error('payer/empty ' + payer.join(' | ') + ' // ' + empty.join(' | ') + ' task ' + payerTask); })();
  });
  await step('timesheet: edit time entries in a table, cell by cell', async () => {
    history.replaceState(null, '', '/time'); render(); await wait(20);
    click('[data-time-view=table]'); await wait(20);
    const table = document.querySelector('table.timesheet');
    const rows = () => [...table.querySelectorAll('tbody tr')];
    if (!table || rows().length !== 2 || rows()[0].dataset.id !== '' || rows()[1].dataset.id !== 'tm1' || rows()[1].querySelector('[name=duration]').value !== '1:30') throw new Error('table ' + rows().length);
    const existing = rows()[1], hours = existing.querySelector('[name=duration]');
    hours.value = '2'; hours.dispatchEvent(new Event('change', {bubbles:true})); await wait(40);
    const saved = calls.filter(call => call.api === 'time-save').pop().body;
    if (saved.id !== 'tm1' || saved.revision !== '1' || saved.duration !== '2' || saved.project !== 'pj1' || hours.value !== '2:00' || existing.querySelector('.sheet-state').textContent !== '✓'
      || !/2h 00m/.test(table.querySelector('[data-sheet-total]').textContent)) throw new Error('edit ' + JSON.stringify(saved) + ' ' + hours.value);
    const fresh = rows()[0], savesBefore = calls.filter(call => call.api === 'time-save').length;
    fresh.querySelector('[name=title]').value = 'Coș de cumpărături';
    fresh.querySelector('[name=title]').dispatchEvent(new Event('change', {bubbles:true})); await wait(20);
    if (calls.filter(call => call.api === 'time-save').length !== savesBefore) throw new Error('saved before duration');
    fresh.querySelector('[name=duration]').value = '1:15';
    fresh.querySelector('[name=duration]').dispatchEvent(new Event('change', {bubbles:true})); await wait(60);
    const created = calls.filter(call => call.api === 'time-save').pop().body;
    const after = document.querySelector('table.timesheet');
    if (created.id || created.title !== 'Coș de cumpărături' || created.duration !== '1:15' || after.querySelectorAll('tbody tr').length !== 3 || after.querySelector('tbody tr').dataset.id !== '') throw new Error('create ' + JSON.stringify(created));
    after.querySelector('tr[data-id=tnew] [data-sheet=delete]').click(); await wait(20);
    document.querySelector('dialog[open] button.primary').click(); await wait(80);
    const removed = calls.filter(call => call.api === 'time-delete').pop();
    const card = chatChanges({changes:[{n:0, action:'update', kind:'time', id:'tm1', title:'', fields:{minutes:'120', project:'pj1'}, before:{minutes:'90'}, reason:'', status:'proposed', error:''}]}, 1);
    data.rows = data.rows.filter(row => row.id !== 'tnew'); timeView = 'list';
    try { localStorage.removeItem('contur-time-view'); } catch {}
    const box = document.createElement('div'); box.innerHTML = card;
    return removed && removed.body.id === 'tnew' && !document.querySelector('tr[data-id=tnew]') && /1h 30m → 2h 00m/.test(box.textContent) && /Proiect.*Magazin online/.test(box.textContent)
      || (() => { throw new Error('delete/chat ' + box.textContent); })();
  });
  await step('time: values per client, in a chosen currency', async () => {
    history.replaceState(null, '', '/time'); render(); await wait(20);
    const before = document.querySelector('.client-money')?.textContent || '';
    const pick = document.querySelector('[data-time-currency]');
    pick.value = 'USD'; pick.dispatchEvent(new Event('change')); await wait(80);
    const asked = calls.filter(call => call.api === 'rate').map(call => call.params && call.params.currency || '');
    const after = document.querySelector('.client-money')?.textContent || '';
    const strip = document.querySelector('.time-strip').textContent;
    const kept = localStorage.getItem('contur-time-currency');
    const back = document.querySelector('[data-time-currency]'); back.value = ''; back.dispatchEvent(new Event('change')); await wait(20);
    return /EUR/.test(before) && /≈ [0-9.,]+ USD/.test(after) && /USD/.test(strip) && kept === 'USD' && !/USD/.test(document.querySelector('.client-money').textContent)
      || (() => { throw new Error([before, after, strip, kept, asked].join(' | ')); })();
  });
  await step('timers in parallel, each with its live value', async () => {
    const now = Math.floor(Date.now() / 1000);
    const extra = [{id:'pj2', kind:'projects', revision:1, title:'Mentenanță', client:'c1', rate:'', currency:'RON', archived:'0'},
      {id:'run1', kind:'time', revision:1, project:'pj1', title:'Coș', date:data.today, minutes:0, billable:'1', running:true, started:now - 3600, created:1},
      {id:'run2', kind:'time', revision:1, project:'pj2', title:'Backup', date:data.today, minutes:0, billable:'1', running:true, started:now - 600, created:2}];
    data.rows.push(...extra); data.timeParallel = true;
    try {
      history.replaceState(null, '', '/time'); render(); await wait(20);
      const items = [...document.querySelectorAll('.timer-running')];
      const money = items.map(item => item.querySelector('.timer-money')?.textContent || '');
      if (items.length !== 2 || !/^≈ 40,0[0-9] EUR$/.test(money[0]) || money[1] !== '' || !document.querySelector('.timer-overlap') || !/2 cronometre/.test(document.querySelector('.topbar .timer-chip')?.textContent || '') || document.querySelector('#timer-title')) throw new Error('timers ' + money.join('|') + ' items=' + items.length + ' overlap=' + Boolean(document.querySelector('.timer-overlap')) + ' chips=' + document.querySelectorAll('.topbar .timer-chip').length + ' start=' + Boolean(document.querySelector('#timer-title')));
      const toggle = document.querySelector('[data-time-parallel]');
      toggle.checked = false; toggle.dispatchEvent(new Event('change')); await wait(40);
      if (calls.filter(call => call.api === 'time-parallel').pop().body.on !== false || data.timeParallel !== false) throw new Error('switch');
      const note = document.querySelector('.timer-note[data-running=run2]'); note.value = 'Backup complet';
      document.querySelector('[data-time=stop][data-id=run2]').click(); await wait(60);
      const stopped = calls.filter(call => call.api === 'time-stop').pop().body;
      return stopped.id === 'run2' && stopped.title === 'Backup complet';
    } finally { data.rows = data.rows.filter(row => !extra.includes(row)); data.timeParallel = false; }
  });
  await step('catalog list shows the price and unit', async () => {
    history.replaceState(null, '', '/products'); render(); await wait(20);
    const cell = [...document.querySelectorAll('#list tbody tr')].find(row => row.textContent.includes('Mentenanță site'))?.querySelector('[data-label="Preț"]');
    const headers = [...document.querySelectorAll('#list thead th')].map(th => th.textContent).join('|');
    history.replaceState(null, '', '/clients'); render(); await wait(20);
    const client = [...document.querySelectorAll('#list tbody tr')].find(row => row.textContent.includes('Kunde GmbH'))?.textContent || '';
    return cell && cell.textContent === '300,00 EUR / lună' && headers === 'Denumire|Denumire în engleză|Preț|Tip' && /DE123/.test(client) && /Germania/.test(client) && !/—.*—.*—/.test(client) || (() => { throw new Error(headers + ' / ' + client); })();
  });
  await step('payments without a category are marked', async () => {
    const payment = (id, more) => ({id, kind:'transactions', type:'Plată', title:'Plata ' + id, date:'2026-11-21', amount:'10', currency:'RON', rate:'1', ron:'10', deductible:'100', method:'Bancă', ...more});
    const added = [payment('x1',{}), payment('x2',{category:'Utilități'}), payment('x3',{purchase:'p2'})];
    data.rows.push(...added);
    history.replaceState(null, '', '/transactions'); render(); await wait(30);
    click('[data-filter=uncategorised]'); await wait(20);
    const shown = [...document.querySelectorAll('#list tbody tr')].map(row => row.textContent);
    data.rows = data.rows.filter(row => !added.includes(row));
    return shown.length === 1 && /Plata x1.*Fără categorie/.test(shown[0]);
  });
  await step('D212 sheet: the rows of the form, recalculated and saved', async () => {
    history.replaceState(null, '', '/taxes/d212?year=2026'); render(); await wait(30);
    // Your CNP and address are missing: a dialog asks for them once, and „Mai târziu” leaves the sheet usable.
    const ask = document.querySelector('dialog[open]');
    if (!ask || !/Completează datele tale/.test(ask.textContent) || !ask.querySelector('[name=cnp]')) throw new Error('no dialog for your data');
    ask.querySelector('.dialog-cancel').click(); await wait(20);
    if (document.querySelector('dialog[open]')) throw new Error('dialog still open');
    if (!/lipsește/.test(document.querySelector('#content').textContent)) throw new Error('missing data not marked');
    render(); await wait(20);
    if (document.querySelector('dialog[open]')) throw new Error('asked twice');
    const form = document.querySelector('#d212-form');
    if (!form) throw new Error('no sheet: ' + document.querySelector('#content').textContent.slice(0, 200));
    const out = key => form.querySelector('[data-d212="' + key + '"]').textContent;
    if (out('net') !== '90.000,00' || out('cas') !== '12.150,00' || out('cass') !== '9.000,00' || out('impozit') !== '6.885,00' || out('total') !== '28.035,00')
      throw new Error('figures: ' + ['net','cas','cass','impozit','total'].map(out).join(' | '));
    if (form.elements.doc_nr.value !== 'F40/1/2020') throw new Error('registration not prefilled');
    form.elements.chelt_deduc.value = '50000'; form.dispatchEvent(new Event('input', {bubbles:true}));
    if (out('net') !== '50.000,00' || !/între 12 salarii/.test(out('band-text'))) throw new Error('not recalculated: ' + out('net'));
    form.elements.caen.value = '6201';
    form.requestSubmit(); await wait(30);
    const sent = calls.filter(call => call.api === 'd212' && call.body).pop();
    if (!sent || JSON.stringify(sent.body.values) !== JSON.stringify({caen:'6201', chelt_deduc:'50000'})) throw new Error('saved: ' + JSON.stringify(sent && sent.body));
    return /corectat de tine/.test(document.querySelector('#d212-form').textContent);
  });
  await step('taxes: the assistant runs in the background and fills the form', async () => {
    history.replaceState(null, '', '/taxes'); render(); await wait(20);
    click('[data-action=tax-prefill]'); await wait(20);
    if (!/1-3 minute/.test(document.querySelector('[data-tax-ai-status]').textContent)) throw new Error('no waiting message');
    await wait(4300);
    if (!calls.some(call => call.api === 'tax-prefill-state')) throw new Error('state not asked');
    return document.querySelector('#tax-form [name=income]').value === '1234.00' && /Facturi neîncasate/.test(document.querySelector('#content').textContent);
  });
  await step('confirmation dialog resolves', async () => {
    let answer = 'pending';
    confirmAction('Test?', 'Mesaj', 'Da').then(value => { answer = value; });
    await wait(20);
    document.querySelector('dialog[open] button.primary').click();
    await wait(100);
    if (answer !== true) throw new Error('confirmAction answered ' + answer);
    return true;
  });
  await step('edit mode: preview and save', async () => {
    history.replaceState(null, '', '/invoices/i1?edit=1'); render(); await wait(50);
    click('[data-action=preview]'); await wait(30);
    const preview = document.querySelector('dialog[open] #invoice-preview');
    document.querySelector('dialog[open]')?.close();
    click('[data-action=amend]'); await wait(30);
    const confirm = document.querySelector('dialog[open] button.primary');
    if (!confirm) throw new Error('no confirmation dialog · dialogs: ' + [...document.querySelectorAll('dialog')].map(item => item.open + ':' + item.textContent.slice(0, 40)).join(' | '));
    const confirmDialog = confirm.closest('dialog');
    confirm.click(); await wait(200);
    if (!calls.some(call => call.api === 'amend')) throw new Error('after confirm: open=' + confirmDialog.open + ' value=' + confirmDialog.returnValue + ' saveDisabled=' + document.querySelector('[data-action=amend]')?.disabled + ' state=' + document.getElementById('save-state')?.textContent + ' last=' + calls.slice(-2).map(call => call.api).join(',') + ' dialog=' + confirmDialog.textContent.slice(0, 70) + ' stillOpen=' + [...document.querySelectorAll('dialog[open]')].map(item => item.textContent.slice(0, 30)).join(' | '));
    if (!preview) throw new Error('preview dialog missing');
    if (!calls.some(call => call.api === 'amend' && call.body.id === 'i1')) throw new Error('amend not sent · ' + (document.querySelector('#invoice-form [role=alert]')?.textContent || 'no alert'));
    return true;
  });
  document.getElementById('out').textContent = out.join('\\n') + '\\nDONE';
})();
</script></body></html>`;

(async () => {
const dom = await require('./support/browser.cjs')(chrome, page, 20000);
const result = (dom.match(/<pre id="out">([\s\S]*?)<\/pre>/) || [])[1] || 'FAIL no output';
const failures = result.split('\n').filter(line => line.startsWith('FAIL'));
if (!result.includes('DONE') || failures.length) { console.error(result); process.exit(1); }
if (uiLanguage) {
    const misses = [...new Set(result.split('\n').filter(line => line.startsWith('MISS')).map(line => line.replace(/^MISS [^·]+· /, '')))];
    if (process.env.UI_MISSES) fs.writeFileSync(process.env.UI_MISSES, JSON.stringify(misses, null, 1));
    console.log(misses.length + ' texts left in Romanian (' + uiLanguage + ').');
}
console.log('Page smoke test passed (' + pages.length + ' pages).');
})();
