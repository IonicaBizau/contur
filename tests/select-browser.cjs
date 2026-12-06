'use strict';
// Runs the searchable-select component in headless Chrome and checks the behaviour.
// Usage: node tests/select-browser.cjs   (skips when Chrome is not installed)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(fs.existsSync);
if (!chrome) { console.log('Chrome not found, skipping select browser tests.'); process.exit(0); }

const app = fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8');
const component = app.slice(app.indexOf('// ---------- Searchable select ----------'), app.indexOf('// ---------- end searchable select ----------'));
const css = fs.readFileSync(path.join(__dirname,'../public_html/assets/app.css'),'utf8');

const page = `<!doctype html><meta charset="utf-8"><style>${css}</style><body>
<form id="f"><label class="field"><span>Tip</span><select name="type" required><option value="">Alege</option><option>Firmă</option><option>Persoană fizică</option></select></label>
<label class="field"><span>Monedă</span><select name="currency"><optgroup label="Uzuale"><option value="RON" selected>RON · leu românesc</option><option value="EUR">EUR · euro</option></optgroup>
<optgroup label="Altele"><option value="CHF">CHF · franc elvețian</option><option value="HUF">HUF · forint</option><option value="PLN">PLN · zlot</option><option value="SEK">SEK · coroană suedeză</option><option value="NOK">NOK · coroană norvegiană</option></optgroup></select></label></form>
<pre id="out"></pre>
<script>
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
${component}
const out = [];
const check = (name, ok) => out.push((ok ? 'PASS ' : 'FAIL ') + name);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const key = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles:true}));
(async () => {
  const form = document.getElementById('f');
  const [type, currency] = form.querySelectorAll('select');
  const tTrigger = type.parentElement.querySelector('.sselect-trigger');
  const cWrap = currency.parentElement, cTrigger = cWrap.querySelector('.sselect-trigger'), cSearch = cWrap.querySelector('.sselect-search');
  check('both selects enhanced', document.querySelectorAll('.sselect').length === 2);
  check('placeholder shown', tTrigger.classList.contains('placeholder') && tTrigger.textContent.includes('Alege'));
  check('initial value shown', cTrigger.textContent.includes('RON · leu românesc'));
  check('native select still in form', new FormData(form).get('currency') === 'RON');

  let changes = 0; currency.addEventListener('change', () => changes++);
  let inputs = 0; form.addEventListener('input', () => inputs++);
  cTrigger.click(); await tick();
  check('opens with search for long list', !cWrap.querySelector('.sselect-popup').hidden && !cSearch.hidden && document.activeElement === cSearch);
  check('optgroup headers', cWrap.querySelectorAll('.sselect-group').length === 2);
  cSearch.value = 'elvetian'; cSearch.dispatchEvent(new Event('input')); await tick();
  const found = [...cWrap.querySelectorAll('[role=option]')].map(li => li.textContent);
  check('search ignores diacritics', found.length === 1 && found[0].startsWith('CHF'));
  key(cSearch, 'Enter'); await tick();
  check('Enter selects', currency.value === 'CHF' && cTrigger.textContent.includes('CHF') && cWrap.querySelector('.sselect-popup').hidden);
  check('change + input events fire', changes === 1 && inputs === 1);
  check('focus returns to trigger', document.activeElement === cTrigger);

  cTrigger.click(); await tick();
  cSearch.value = 'zzz'; cSearch.dispatchEvent(new Event('input')); await tick();
  check('empty state', !cWrap.querySelector('.sselect-empty').hidden);
  key(cSearch, 'Escape'); await tick();
  check('Escape closes without change', cWrap.querySelector('.sselect-popup').hidden && currency.value === 'CHF' && changes === 1);

  key(cTrigger, 'ArrowDown'); await tick(); key(cSearch, 'ArrowDown'); key(cSearch, 'Enter'); await tick();
  check('arrow keys move', currency.value === 'HUF');

  currency.value = 'EUR'; await tick();
  check('programmatic value updates display', cTrigger.textContent.includes('EUR · euro'));
  currency.add(new Option('USD · dolar','USD')); currency.value = 'USD'; await tick();
  check('added options appear', cTrigger.textContent.includes('USD'));

  tTrigger.click(); await tick();
  check('short list has no search box', type.parentElement.querySelector('.sselect-search').hidden);
  key(tTrigger, 'ArrowDown'); await tick();
  check('active option announced on the focused trigger', /-[0-9]+$/.test(tTrigger.getAttribute('aria-activedescendant') || '') && !type.parentElement.querySelector('.sselect-search').hasAttribute('aria-activedescendant'));
  type.parentElement.querySelector('[role=option][data-index="2"]').click(); await tick();
  check('click selects', type.value === 'Persoană fizică');

  currency.disabled = true; await tick();
  check('disabled follows native', cTrigger.disabled);
  currency.disabled = false; await tick();

  form.reset(); await tick(); await tick();
  check('form reset updates display', type.value === '' && tTrigger.classList.contains('placeholder'));
  check('required validation still works', !form.checkValidity());

  const late = document.createElement('div');
  late.innerHTML = '<select name="late"><option>A</option><option selected>B</option></select>';
  document.body.append(late); await tick();
  check('selects added later are enhanced', late.querySelector('.sselect-trigger')?.textContent.includes('B'));

  tTrigger.click(); await tick();
  document.body.dispatchEvent(new MouseEvent('mousedown', {bubbles:true})); await tick();
  check('outside click closes', type.parentElement.querySelector('.sselect-popup').hidden);
  document.getElementById('out').textContent = out.join('\\n') + '\\nDONE';
})().catch(error => { document.getElementById('out').textContent = 'FAIL exception ' + error.message + '\\nDONE'; });
</script>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sselect-'));
const file = path.join(dir, 'select.html');
fs.writeFileSync(file, page);
let dom;
try { dom = execFileSync(chrome, ['--headless', '--disable-gpu', '--virtual-time-budget=5000', '--dump-dom', 'file://' + file], {encoding:'utf8', stdio:['ignore','pipe','ignore']}); }
catch (error) { dom = String(error.stdout || ''); }   // Chrome sometimes exits non-zero after printing the page
fs.rmSync(dir, {recursive:true, force:true});
const result = (dom.match(/<pre id="out">([\s\S]*?)<\/pre>/) || [])[1] || 'FAIL no output';
const failures = result.split('\n').filter(line => line.startsWith('FAIL'));
if (!result.includes('DONE') || failures.length) { console.error(result); process.exit(1); }
console.log('Searchable select browser tests passed (' + result.split('\n').filter(line => line.startsWith('PASS')).length + ' checks).');
