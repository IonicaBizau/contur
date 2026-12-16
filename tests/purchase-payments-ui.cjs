'use strict';
// Purchases ↔ payments in the browser code: deductible recommendations, purchase state, bank import matching,
// and the purchase / receipt forms. Usage: node tests/purchase-payments-ui.cjs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:'?page=purchases&id=new&bon=1'}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
const run = code => vm.runInContext(code,context);
run(`data = {profile:{name:'Test'}, today:'2026-12-11', modules:${require('node:child_process').execFileSync('php',['-r',
    "require 'src/bootstrap.php'; require 'src/catalog.php'; echo json_encode(MODULES);"],{cwd:path.join(__dirname,'..')}).toString()}, efacturaMessages:[], rows:[
    {id:'s1',kind:'suppliers',title:'OMV Petrom'},
    {id:'s2',kind:'suppliers',title:'Hetzner Online GmbH',category:'Software și abonamente',deductible:'100.00'},
    {id:'p1',kind:'purchases',title:'Server',supplier:'s2',reference:'R-2026-77',date:'2026-12-01',amount:'40.00',currency:'EUR',rate:'5',category:'Software și abonamente',deductible:'100.00'},
    {id:'p2',kind:'purchases',title:'Carburant',supplier:'s1',reference:'',date:'2026-12-05',amount:'250.00',currency:'RON',rate:'1'},
    {id:'p3',kind:'purchases',title:'Service',date:'2026-12-02',amount:'300.00',currency:'RON',rate:'1'},
    {id:'t1',kind:'transactions',type:'Plată',purchase:'p2',title:'Carburant',date:'2026-12-05',amount:'250.00',currency:'RON',ron:'250.00',method:'Numerar',deductible:'50.00'},
    {id:'t2',kind:'transactions',type:'Plată',purchase:'p3',title:'Avans service',date:'2026-12-02',amount:'100.00',currency:'RON',ron:'100.00',method:'Bancă',deductible:'50.00'},
]}`);

// Recommendations: supplier first, then words, then the chosen category; equipment over the limit is a fixed asset.
const advice = input => run('recommendDeductible(' + JSON.stringify(input) + ')');
assert.equal(advice({title:'Bon OMV 1234'}).deductible, '50');
assert.equal(advice({title:'Bon OMV 1234'}).category, 'Combustibil');
assert.match(advice({title:'motorină'}).reason, /50%/);
assert.equal(advice({title:'ITP Dacia'}).category, 'Întreținere auto');
assert.equal(advice({title:'Parcare centru'}).deductible, '50');
assert.equal(advice({title:'Abonament GitHub'}).deductible, '100');
assert.equal(advice({title:'Factură', supplier:{title:'Hetzner Online GmbH', category:'Software și abonamente', deductible:'100.00'}}).reason, 'Ce ai salvat pentru Hetzner Online GmbH.');
assert.equal(advice({title:'Laptop Lenovo', ron:1800}).category, 'Echipamente sub 2.500 lei');
assert.equal(advice({title:'Laptop Lenovo', ron:6000}).category, 'Mijloace fixe');
assert.equal(advice({title:'Laptop Lenovo', ron:6000}).deductible, '0');
assert.equal(advice({title:'Coffee shop'}), null, '"fee" must not match "coffee"');
assert.equal(advice({title:'Marca X'}), null, '"rca" must not match "marca"');
assert.equal(advice({title:'Ceva', category:'Personale (nedeductibile)'}).deductible, '0');

// Purchase state from linked payments.
assert.equal(run("purchaseState(data.rows.find(r => r.id === 'p1')).state"), 'Neplătită');
assert.equal(run("purchaseState(data.rows.find(r => r.id === 'p2')).state"), 'Plătită');
assert.equal(run("purchaseState(data.rows.find(r => r.id === 'p3')).state"), 'Plătită parțial');
assert.equal(run("purchaseState(data.rows.find(r => r.id === 'p3')).left"), 200);
assert.match(run("table(data.rows.filter(r => r.kind === 'purchases'),'purchases')"), /Neplătită[\s\S]*Plătită[\s\S]*Plătită parțial/);
assert.match(run("purchasePaymentLink(data.rows.find(r => r.id === 'p3'),200)"), /type=Plat%C4%83&purchase=p3&title=Service&amount=200.00&currency=RON/);

// Bank import: a payment matches the unpaid purchase by document number / amount / supplier; a payment
// already recorded from "Am plătit-o" (same amount, within a week) is not imported again.
const match = row => run('matchPurchase(' + JSON.stringify(row) + ')?.id ?? null');
assert.equal(match({title:'HETZNER ONLINE', reference:'R-2026-77', amount:'40.00', currency:'EUR'}), 'p1');
assert.equal(match({title:'Plata service auto', reference:'', amount:'200.00', currency:'RON'}), 'p3');
assert.equal(match({title:'Altceva', reference:'', amount:'13.00', currency:'RON'}), null);
assert.equal(match({title:'Plata', reference:'', amount:'250.00', currency:'RON'}), null, 'paid purchases are not offered');
const duplicate = row => run('importDuplicate(' + JSON.stringify(row) + ')?.id ?? null');
assert.equal(duplicate({date:'2026-12-07', title:'POS OMV 4411', reference:'', amount:'250.00', currency:'RON', type:'Plată'}), 't1');
assert.equal(duplicate({date:'2026-12-20', title:'POS OMV 4411', reference:'', amount:'250.00', currency:'RON', type:'Plată'}), null, 'more than a week later is another payment');
assert.equal(duplicate({date:'2026-12-03', title:'POS SERVICE', reference:'', amount:'100.00', currency:'RON', type:'Plată'}), null, 'payments typed by hand with their own text are not treated as copies');

// Receipt form: fuel by default, paid ticked, photo field, receipt types.
const bon = run("standardForm('purchases',{})");
assert.match(bon, /<h1>Bon fiscal<\/h1>/);
assert.match(bon, /name="title"[^>]*value="Carburant"/);
assert.match(bon, /name="category"[^>]*value="Combustibil"/);
assert.match(bon, /name="paid" value="1" checked/);
assert.match(bon, /Poza bonului/);
assert.match(bon, /data-bon-category="Întreținere auto"/);
// A paid purchase shows its payments instead of the checkbox.
const paid = run("standardForm('purchases',data.rows.find(r => r.id === 'p3'))");
assert.match(paid, /Plătită parțial/);
assert.match(paid, /Înregistrează restul plății \(200,00 RON\)/);
assert.doesNotMatch(paid, /name="paid"/);
// Payments can choose the purchase they pay.
assert.match(run("standardForm('transactions',{})"), /Achiziție plătită/);
console.log('Purchase payment UI tests passed.');
