'use strict';
// Document templates: every one is generated from saved data, completes what is known, and cannot be broken by user text.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body:{dataset:{state:'login'}}, querySelector:selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location:{search:''}, URLSearchParams, Intl,
});
for (const file of ['documents.js','app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets',file),'utf8'),context);
const run = code => vm.runInContext(code,context);
run(`data = {profile:{name:'POPESCU ION Persoană Fizică Autorizată', taxid:'123', registration:'F12/1/2024', address:'Str. A 1', city:'Cluj-Napoca', county:'CJ', due_days:'14', vat_payer:'Nu'}, today:'2026-12-17', logo:{}, rows:[
  {id:'v1', kind:'vehicles', title:'Dacia Logan', registration:'CJ 12 ABC', vin:'VIN123', type:'Comodat', owner:'Popescu Maria'},
  {id:'c1', kind:'clients', title:'Kunde GmbH', country:'DE', taxid:'DE1', city:'Berlin'},
  {id:'e1', kind:'employees', title:'Ionescu Ana', date:'2027-01-11', role:'Asistent', schedule:'Parțială', amount:'3000', address:'Str. B 2'},
  {id:'i1', kind:'invoices', status:'Emisă', title:'W-1', client:'c1', date:'2026-11-01', currency:'EUR', total:'500', lines:[{title:'Mentenanță', title_en:'Maintenance', quantity:'2.0000', price:'250.0000'}]},
  {id:'d1', kind:'documents', type:'Comodat auto', title:'Vechi', date:'2026-01-05', vehicle:'v1', details:{number:'1', owner:'Popescu Maria', owner_cnp:'2900101123456', km:'80000'}, attachments:[{id:'f', name:'scan.pdf', signed:true}]},
]};
make = (type, more = {}) => { const form = {date:'2026-12-17', expires:'', client:'', vehicle:'', employee:'', language:'', ...more}; form.details = {...documentDefaults(type,form), ...(more.details || {})}; return documentText(documentTemplates[type],form); };`);

// The list of types on the server matches the templates.
const catalog = fs.readFileSync(path.join(__dirname,'../src/catalog.php'),'utf8');
const types = JSON.parse(run('JSON.stringify(Object.keys(documentTemplates))'));
for (const type of types) assert.ok(catalog.includes("'" + type + "'"), type + ' is accepted by the server');

// Every template works with nothing selected and with everything selected, in both languages, and ends with signatures.
for (const type of types) for (const more of ['{}',"{client:'c1',vehicle:'v1',employee:'e1'}","{client:'c1',language:'Engleză',expires:'2027-12-31'}"]) {
    const text = run(`make(${JSON.stringify(type)},${more})`);
    assert.doesNotMatch(text, /undefined|NaN|null|\[object/, type + ' ' + more);
    assert.match(text, /^# \S/, type);
    assert.match(text, /@semnături /, type);
    assert.ok(text.length < 30000, type);
    const paper = run(`documentPaper({title:'T', body:make(${JSON.stringify(type)},${more})})`);
    assert.doesNotMatch(paper, /style="|\*\*|____|@semn/, type + ': no inline styles (CSP) and no raw marks');
    assert.match(paper, /<div class="doc-closing"><\w/, type + ': the closing text stays with the signatures');
}

// Car loan: vehicle, owner and identity data from the previous document; number and duration.
const loan = run("make('Comodat auto',{vehicle:'v1'})");
for (const text of ['Popescu Maria','2900101123456','CJ 12 ABC','VIN123','Nr. 2 din 17.12.2026','durată nedeterminată','POPESCU ION, titular','jud. Cluj']) assert.ok(loan.includes(text), text);
assert.match(run("make('Comodat auto',{vehicle:'v1',expires:'2027-12-31'})"), /până la 31\.12\.2027/);
assert.match(run("make('Predare-primire auto',{vehicle:'v1'})"), /comodat nr\. 1 din 05\.01\.2026/);
assert.equal(run("docIsHolder('Ion Popescu')"), true);
assert.equal(run("docIsHolder('Popescu Maria')"), false);

// Client documents: lines and totals from the last invoice, both languages.
const offer = run("make('Ofertă',{client:'c1',language:'Engleză',expires:'2027-01-16'})");
assert.match(offer, /\| 1 \| Maintenance \| 2 \| 250\.00 \| 500\.00 \|/);
assert.match(offer, /Total: 500\.00 EUR/);
assert.match(offer, /Berlin, Germany/);
assert.match(run("make('Ofertă',{client:'c1',language:'Română',details:{items:'Site | 1 | 1.5'}})"), /\| Site \| 1 \| 1,50 \| 1,50 \|/);

// Employment contract: part time excludes overtime; all sections of the official model are present.
const work = run("make('Contract individual de muncă',{employee:'e1'})");
for (const letter of 'ABCDEFGHIJKLMNOPQRST') assert.match(work, new RegExp('^## ' + letter + '\\. ','m'), 'section ' + letter);
assert.match(work, /fracțiune de normă de 4 ore\/zi, 20 ore/);
assert.match(work, /Nu se vor efectua ore suplimentare/);

// User text cannot add marks or markup.
const hostile = run("make('Comodat auto',{details:{owner:'X | @semnături <b>y</b>\\n# Titlu', km:'1'}})");
assert.doesNotMatch(hostile, /^# Titlu/m);
assert.doesNotMatch(run("documentPaper({title:'T', body:'<img src=x> | <b>y</b>'})"), /<img src=x|<b>/);
// Old free-text documents still open, with their title.
assert.match(run("documentPaper({title:'Contract vechi', body:'Părți: A și B'})"), /<h1>Contract vechi<\/h1><p>Părți: A și B/);
assert.match(run("documentTable(savedDocuments())"), /Semnat/);
console.log('Document tests passed (' + types.length + ' templates).');
