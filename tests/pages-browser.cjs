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
const catalog = JSON.parse(execFileSync('php', ['-r', 'require "' + path.join(root, 'src/catalog.php') + '"; echo json_encode(["modules"=>MODULES,"guides"=>GUIDES,"hiring"=>HIRING]);']));
const countries = JSON.parse(fs.readFileSync(path.join(root, 'src/countries.json'), 'utf8'));
const scout = {settings:{provider:'anthropic', model:'', frequency:'daily', hour:'8', weekday:'1', interval:'6', activity:'Web', keywords:'', city:'Cluj-Napoca', country:'RO', remote:'1',
    markets:'România', sources:'malt.com', exclude:'', types:['Proiect','Licitație'], min_score:'7', max_results:'8', searches:'8', language:'ro', pitch:'', signature:'Ion', auto_contact:'0', contact_score:'8', daily_limit:'3'},
  hasKey:true, providers:{anthropic:{label:'Claude (Anthropic)', model:'claude-opus-5-5'}, openai:{label:'OpenAI (Codex / GPT)', model:'gpt-6.3-astra'}},
  types:['Proiect','Licitație','Job / contract','Grant / finanțare','Client potențial','Eveniment / networking','Altceva'], statuses:['Nou','Interesant','Contactat','Aplicat','Câștigat','Ignorat'],
  lastRun:'2026-12-02T08:00:00+02:00', error:'', summary:'Un proiect bun.', ideas:[{title:'Pachet', text:'Abonament lunar.'}], usage:{searches:5, input:12000, output:900, model:'claude-opus-5-5', at:'x'}, contactedToday:0,
  opportunities:[{id:'op1', found:'2026-12-02 08:00', status:'Nou', url:'https://anunturi.ro/1', title:'Magazin online', type:'Proiect', organization:'Cafea SRL', source:'anunturi.ro', location:'Cluj', deadline:'2027-01-10',
    value:'5.000 lei', why:'Potrivit', next_step:'Scrie azi', contact_name:'Ana', contact_email:'ana@cafea.ro', score:9, subject:'Magazin online', message:'Bună ziua', contacted:''}]};
const data = {...catalog, countries, scout, profile:{name:'Test PFA', taxid:'123', address:'Str. A 1', vat:'RO123'}, today:'2026-12-02', calendar:[], todoDone:{}, efacturaMessages:[], efactura:{},
    logo:{mode:'initial'}, recurring:{i1:{day:5, client:'c1', last:'2026-11'}}, lastCron:'', twoFactor:false, theme:'salvie', themes:{salvie:'Salvie', roz:'Roz'}, app:{version:'1.2.3', updated:'2026-12-01'},
    summary:{income:'5100', expense:'100', net:'3499.97', deductible:'1600.03', depreciation:'1500.03', months:Array.from({length:12}, () => ({income:0, expense:0}))},
    rows:[
        {id:'c1', kind:'clients', title:'Kunde GmbH', country:'DE', taxid:'DE123', type:'Firmă', email:'ap@kunde.de'},
        {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-1', series:'WEB', number:1, client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'DE123', type:'Firmă'},
            issuer:{name:'Test PFA', taxid:'123', address:'Str. A 1'}, date:'2026-11-15', due:'2026-11-29', currency:'EUR', total:'1000', rate:'5', rate_date:'2026-11-14', rate_source:'BNR', ron:'5000', lines:[{title:'Dev', quantity:'1', unit:'oră', price:'1000', vat:'0', total:'1000'}]},
        {id:'t1', kind:'transactions', type:'Încasare', title:'Plata WEB-1', invoice:'i1', date:'2026-11-20', amount:'1000', currency:'EUR', rate:'5.1', ron:'5100', method:'Bancă'},
        {id:'pr1', kind:'products', title:'Mentenanță site', title_en:'Website maintenance', unit:'lună', unit_en:'month', price:'300', currency:'EUR'},
        {id:'a1', kind:'assets', title:'Laptop', date:'2026-03-15', amount:'6000.00', life:'36'},
        {id:'pj1', kind:'projects', revision:1, title:'Magazin online', client:'c1', rate:'40', currency:'EUR', budget:'20', language:'Engleză', show_amounts:'0', show_budget:'1', show_invoices:'1', archived:'0', share:'a'.repeat(40), shared_at:'2026-12-01'},
        {id:'tm1', kind:'time', revision:1, project:'pj1', title:'Pagina de produs', date:'2026-12-01', minutes:90, billable:'1', running:false, started:0, created:1},
        {id:'s1', kind:'suppliers', title:'Google Ireland', country:'IE', taxid:'IE6388047V'},
        {id:'p1', kind:'purchases', title:'Workspace', supplier:'s1', date:'2026-11-01', amount:'12', currency:'EUR', rate:'5', ron:'60'},
        {id:'p2', kind:'purchases', title:'Revizie', date:'2026-11-20', amount:'300.00', currency:'RON', rate:'1', ron:'300.00', category:'Întreținere auto', deductible:'50.00'},
    ]};
const pages = ['home','time','time&id=pj1','scout','yearend','yearend&id=2025','invoices','invoices&id=i1','invoices&id=i1&edit=1','invoices&id=new','clients','clients&id=c1','transactions','transactions&id=import','purchases','growth','reports','reports&id=2026',
    'tutorials','tutorials&id=km','documents','documents&id=new','documents&id=new&free=1','documents&id=new&type=Comodat auto','documents&id=new&type=Ofertă&client=c1','clients&id=c1','employees','payroll','guides','guides&id=f150','vat','vat&id=2026-11','efactura','filings','taxes','calendar','suppliers','products',
    'series','inventory','assets','assets&id=a1','assets&id=new','vehicles','trips','settings','search&q=kunde','purchases&id=new&bon=1','purchases&id=p2','transactions&id=new'];

const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="csrf" content="t"></head>
<body data-state="app"><div id="app"></div><pre id="out"></pre>
<script>
const errors = [];
window.addEventListener('error', event => errors.push(event.message));
window.addEventListener('unhandledrejection', event => errors.push(String(event.reason && event.reason.message || event.reason)));
const DATA = ${JSON.stringify(data)};
const calls = [];
window.fetch = async (url, options = {}) => {
  const api = new URL(url, location.href).searchParams.get('api');
  const sent = options.body ? JSON.parse(options.body) : null;
  calls.push({api, body:sent});
  const body = api === 'data' ? DATA : api === 'lookup' ? {options: []} : api === 'rate' ? {rate:'5', date:'2026-11-20', source:'BNR'}
    : api === 'company' ? {company:{title:'EXEMPLU DIGITAL SRL', taxid:'12345678', registration:'J40/1/2020', address:'Str. Exemplu nr. 5', city:'Sector 3', county:'B', country:'RO', type:'Firmă', vat:true, inactive:false, efactura:true, source:'ANAF'}}
    : api === 'recurring' ? {recurring:{[sent.id]:{day:Number(sent.day), client:'c1', last:'2026-11'}}}
    : api === 'amend' ? {record:{...DATA.rows.find(row => row.id === sent.id), ...sent, kind:'invoices', status:'Emisă', title:'WEB-1', amendments:1, amended_at:'2026-12-02T18:00:00+02:00'}}
    : api === 'theme' ? (sent.theme === 'roz' ? {theme:'roz'} : {error:'Nu s-a salvat'})
    : api === 'save' ? {record:{...sent, id:'new1', revision:1}}
    : api && api.startsWith('time-') ? {record:{}, ok:true}
    : api && api.startsWith('scout-') ? {scout:DATA.scout}
    : {error:'unexpected ' + api};
  return new Response(JSON.stringify(body), {status: body.error ? 400 : 200, headers: {'Content-Type': 'application/json'}});
};
</script>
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
      out.push((heading && !missing && errors.length === before ? 'PASS ' : 'FAIL ') + target + ' · ' + (heading ? heading.textContent.trim().slice(0, 50) : 'no h1') + (errors.length > before ? ' · ' + errors.slice(before).join(' | ') : ''));
    } catch (error) { out.push('FAIL ' + target + ' · ' + error.message); }
  }
  // Interactions on the issued invoice: e-mail dialog, recurring, edit + preview + save.
  const step = async (name, work) => {
    const before = errors.length;
    try { const ok = await work(); out.push((ok !== false && errors.length === before ? 'PASS ' : 'FAIL ') + name + (errors.length > before ? ' · ' + errors.slice(before).join(' | ') : '')); }
    catch (error) { out.push('FAIL ' + name + ' · ' + error.message); }
  };
  const click = selector => { const element = document.querySelector(selector); if (!element) throw new Error('missing ' + selector); element.click(); };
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
    if (!document.getElementById('share-url').value.endsWith('/report/' + 'a'.repeat(40))) throw new Error('link');
    document.getElementById('timer-title').value = 'Coș'; click('[data-time=start]'); await wait(60);
    if (!calls.some(call => call.api === 'time-start' && call.body.project === 'pj1' && call.body.title === 'Coș')) throw new Error('start');
    click('[data-time=add]'); await wait(20);
    const form = document.querySelector('dialog[open] form');
    form.elements.duration.value = '1:15'; form.requestSubmit(); await wait(60);
    const saved = calls.find(call => call.api === 'time-save');
    return saved && saved.body.project === 'pj1' && saved.body.duration === '1:15' && saved.body.billable === '1' && !document.querySelector('dialog[open]');
  });
  await step('documents: live preview, own text is kept, save and print', async () => {
    history.replaceState(null, '', '/documents/new?type=' + encodeURIComponent('Comodat auto')); render(); await wait(30);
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
    const form = document.getElementById('scout-form');
    if (form.elements.api_key.value !== '' || /sk-ant-/.test(form.elements.api_key.value)) throw new Error('key shown');
    form.querySelector('[name=types][value="Grant / finanțare"]').checked = true;
    form.requestSubmit(); await wait(40);
    const saved = calls.filter(call => call.api === 'scout-settings').pop();
    if (!saved || JSON.stringify(saved.body.types) !== JSON.stringify(['Proiect','Licitație','Grant / finanțare']) || saved.body.remote !== '1' || saved.body.auto_contact !== '0') throw new Error('settings ' + JSON.stringify(saved && saved.body));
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
console.log('Page smoke test passed (' + pages.length + ' pages).');
})();
