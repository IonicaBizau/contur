'use strict';
// Loads the real app in headless Chrome with a fake server, imports a Revolut CSV and checks what is saved.
// Usage: node tests/bank-import-browser.cjs   (skips when Chrome is not installed)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(fs.existsSync);
if (!chrome) { console.log('Chrome not found, skipping bank import browser test.'); process.exit(0); }

const root = path.join(__dirname, '..');
const catalog = JSON.parse(execFileSync('php', ['-r', 'require "' + path.join(root, 'src/catalog.php') + '"; echo json_encode(["modules"=>MODULES,"guides"=>GUIDES,"hiring"=>HIRING]);']));
const data = {...catalog, profile:{name:'Test PFA', taxid:'1', address:'A'}, today:'2026-12-02', calendar:[], todoDone:{}, efacturaMessages:[], efactura:{}, logo:{mode:'initial'},
    summary:{income:'0', expense:'0', net:'0', months:Array.from({length:12}, () => ({income:0, expense:0}))},
    rows:[
        {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-12', client:'c1', client_name:'Kowalski Sp. z o.o.', currency:'PLN', total:'4000.00', date:'2026-11-01', due:'2026-11-30', lines:[]},
        {id:'t0', kind:'transactions', type:'Plată', title:'Google Workspace', date:'2026-11-03', amount:'60.00', currency:'RON'},
    ]};
const csv = [
    'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
    'TRANSFER,Current,2026-11-20 09:00:00,2026-11-20 09:01:00,Payment from Kowalski Sp. z o.o.,4000.00,0.00,PLN,COMPLETED,4000',
    'EXCHANGE,Current,2026-11-21 10:00:00,2026-11-21 10:00:00,Exchanged to RON,-1000.00,5.00,PLN,COMPLETED,2995',
    'CARD_PAYMENT,Current,2026-11-03 08:00:00,2026-11-03 08:00:00,Google Workspace,-60.00,0.00,RON,COMPLETED,0',
    'CARD_PAYMENT,Current,2026-11-27 08:00:00,2026-11-27 08:00:00,Figma,-15.00,0.50,EUR,COMPLETED,0',
].join('\n');

const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="csrf" content="t"><style>${fs.readFileSync(path.join(root, 'public_html/assets/app.css'), 'utf8')}</style></head>
<body data-state="app"><div id="app"></div><pre id="out"></pre>
<script>
const saved = [], rateCalls = [];
const DATA = ${JSON.stringify(data)};
window.fetch = async (url, options = {}) => {
  const params = new URL(url, location.href).searchParams;
  const api = params.get('api');
  let body;
  if (api === 'data') body = DATA;
  else if (api === 'rate') { rateCalls.push(params.get('currency') + '@' + params.get('date')); body = {rate: params.get('currency') === 'PLN' ? '1.1650' : '4.9750', date: params.get('date'), source: 'BNR'}; }
  else if (api === 'save') { const payload = JSON.parse(options.body); saved.push(payload); body = {record: {...payload, id: 'n' + saved.length, revision: 1}}; }
  else body = {error: 'unexpected ' + api};
  return new Response(JSON.stringify(body), {status: body.error ? 400 : 200, headers: {'Content-Type': 'application/json'}});
};
</script>
<script>${fs.readFileSync(path.join(root, 'public_html/assets/app.js'), 'utf8').replace(/<\/script/g, '<\\/script')}</script>
<script>
const out = [];
const check = (name, ok, detail = '') => out.push((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' ' + detail));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  history.replaceState(null, '', '?page=transactions&id=import');
  for (let i = 0; i < 50 && !document.getElementById('csv'); i++) { await wait(20); if (typeof render === 'function' && typeof data !== 'undefined' && data) render(); }
  const input = document.getElementById('csv');
  check('import page rendered', Boolean(input));
  const transfer = new DataTransfer();
  transfer.items.add(new File([${JSON.stringify(csv)}], 'revolut.csv', {type: 'text/csv'}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
  for (let i = 0; i < 50 && !document.querySelector('[data-import-save]'); i++) await wait(20);
  await wait(200);
  const rows = [...document.querySelectorAll('.import-table tbody tr')];
  check('4 rows shown', rows.length === 4, rows.length);
  const boxes = [...document.querySelectorAll('[name=selected]')].map(box => box.checked);
  check('only Kowalski and Figma pre-selected', JSON.stringify(boxes) === '[true,false,false,true]', JSON.stringify(boxes));
  check('rates fetched once per date+currency', rateCalls.sort().join() === 'EUR@2026-11-27,PLN@2026-11-20,PLN@2026-11-21', rateCalls.join());
  check('PLN rate filled', document.querySelector('[name="rate-0"]').value === '1.1650');
  check('invoice matched', document.querySelector('[name="invoice-0"]').value === 'i1');
  check('summary', /2 bifate · 1 legate automat/.test(document.querySelector('.import-summary').textContent), document.querySelector('.import-summary').textContent);
  document.querySelector('[data-import-save]').click();
  for (let i = 0; i < 50 && saved.length < 3; i++) await wait(20);
  await wait(100);
  check('3 records saved (payment, card payment, fee)', saved.length === 3, saved.length);
  const [income, figma, fee] = saved;
  check('income linked to invoice at receipt-day rate', income && income.type === 'Încasare' && income.invoice === 'i1' && income.rate === '1.1650' && income.currency === 'PLN' && income.amount === '4000.00' && income.date === '2026-11-20' && income.category === 'Venituri', JSON.stringify(income));
  check('card payment in EUR', figma && figma.type === 'Plată' && figma.rate === '4.9750' && figma.amount === '15.00', JSON.stringify(figma));
  check('fee saved separately, 100% deductible', fee && fee.title.startsWith('Comision bancar') && fee.amount === '0.50' && fee.deductible === '100', JSON.stringify(fee));
  check('content-based fingerprints', saved.every(item => /^[a-f0-9]{64}$/.test(item.fingerprint)) && new Set(saved.map(item => item.fingerprint)).size === 3);
  check('rows marked done', document.querySelectorAll('.import-done').length === 2);
  check('status message', /3 tranzacții salvate, 1 legate de facturi/.test(document.querySelector('.import-status').textContent), document.querySelector('.import-status').textContent);
  document.getElementById('out').textContent = out.join('\\n') + '\\nDONE';
})().catch(error => { document.getElementById('out').textContent = 'FAIL exception ' + error.message + '\\nDONE'; });
</script></body></html>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-'));
const file = path.join(dir, 'import.html');
fs.writeFileSync(file, page);
let dom;
try { dom = execFileSync(chrome, ['--headless', '--disable-gpu', '--virtual-time-budget=15000', '--dump-dom', 'file://' + file], {encoding:'utf8', stdio:['ignore','pipe','ignore'], maxBuffer: 64 * 1024 * 1024}); }
catch (error) { dom = String(error.stdout || ''); }   // Chrome sometimes exits non-zero after printing the page
fs.rmSync(dir, {recursive:true, force:true});
const result = (dom.match(/<pre id="out">([\s\S]*?)<\/pre>/) || [])[1] || 'FAIL no output';
const failures = result.split('\n').filter(line => line.startsWith('FAIL'));
if (!result.includes('DONE') || failures.length) { console.error(result); process.exit(1); }
console.log('Bank import browser test passed (' + result.split('\n').filter(line => line.startsWith('PASS')).length + ' checks).');
