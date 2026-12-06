'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:''}, URLSearchParams, Intl, navigator:{platform:'Mac'},
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
const catalog = JSON.parse(execFileSync('php',['-r','require "' + path.join(__dirname,'../src/catalog.php') + '"; echo json_encode(["modules"=>MODULES,"guides"=>GUIDES,"hiring"=>HIRING]);']));
context.catalog = catalog;
vm.runInContext(`data = {...catalog, profile:{name:'Test PFA'}, today:'2026-12-02', calendar:[], todoDone:{}, efacturaMessages:[
    {id:'301',type:'FACTURA PRIMITA',cif:'999',summary:{supplier:'Hosting Fericit SRL',number:'HF-77',total:'119.00',currency:'RON',date:'2026-11-30'}}],
  rows:[
    {id:'c1',kind:'clients',title:'Pixel Pirați SRL',taxid:'RO12345678',city:'Cluj-Napoca',email:'facturi@pixel.ro'},
    {id:'i1',kind:'invoices',status:'Emisă',title:'WEB-12',client:'c1',client_name:'Pixel Pirați SRL',date:'2026-11-30',due:'2026-12-30',currency:'EUR',total:'870.00',
     lines:[{title:'Mentenanță site',title_en:'Website maintenance',description:'Backup zilnic'}]},
    {id:'t1',kind:'transactions',title:'Benzină OMV',type:'Plată',amount:'200',currency:'RON',date:'2026-11-20',category:'Combustibil',reference:'Bon 4471'},
    {id:'v1',kind:'vehicles',title:'Dacia Logan',registration:'CJ 12 ABC'},
    {id:'d1',kind:'documents',title:'Contract site',type:'Contract de servicii',client:'c1',body:'Livrabile: pagină de prezentare și formular de contact.'},
  ]}`,context);

const search = query => vm.runInContext(`searchItems(searchIndex(), ${JSON.stringify(query)})`,context);
const labels = query => search(query).map(item => item.label);

assert.ok(labels('pixel').some(label => /WEB-12/.test(label)), 'factura după client');
assert.ok(labels('pirati').includes('Pixel Pirați SRL'), 'fără diacritice');
assert.ok(labels('RO12345678').includes('Pixel Pirați SRL'), 'după CUI');
assert.ok(labels('website maintenance').some(label => /WEB-12/.test(label)), 'după textul englez al liniei');
assert.ok(labels('backup').some(label => /WEB-12/.test(label)), 'după descrierea liniei');
assert.ok(labels('870').some(label => /WEB-12/.test(label)), 'după sumă');
assert.ok(labels('CJ 12').includes('Dacia Logan'), 'după numărul de înmatriculare');
assert.ok(labels('combustibil').includes('Benzină OMV'), 'după categorie');
assert.ok(labels('formular de contact').includes('Contract site'), 'în conținutul documentelor');
assert.ok(labels('hosting fericit').some(label => /HF-77/.test(label)), 'facturi primite în SPV');
assert.ok(labels('km').some(label => /Decontez drumurile/.test(label)), 'tutoriale');
assert.ok(labels('iban').some(label => /Setări/.test(label)), 'setări');
assert.ok(labels('d390').length > 0, 'ghiduri ANAF');
assert.ok(labels('stoc').some(label => label === 'Stoc și inventar'), 'pagini');
assert.equal(search('zzzqqq').length, 0);
assert.equal(search('pixel logan').length, 0, 'toate cuvintele trebuie să se potrivească');
assert.equal(search('pixel')[0].group === 'Clienți' || search('pixel')[0].group === 'Facturi', true, 'potrivirea în titlu e prima');

const snippet = search('formular de contact').find(item => item.label === 'Contract site').snippet;
assert.match(snippet, /formular de contact/);
assert.equal(vm.runInContext("highlight('Pixel Pirați', 'pirati')",context), 'Pixel <mark>Pirați</mark>');
assert.equal(vm.runInContext("highlight('<b>', 'b')",context), '&lt;<mark>b</mark>&gt;');

const page = vm.runInContext("searchPage('pixel')",context);
assert.match(page, /rezultate pentru „pixel”/);
assert.match(page, /<h2>Facturi/);
assert.match(vm.runInContext("searchPage('nimicnimic')",context), /Niciun rezultat/);
console.log('Search tests passed.');
