'use strict';
// Invoice lines: the description is free text; the catalog is an optional searchable select next to it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({
    document: {
        body:{dataset:{state:'login',local:'true'}},
        querySelector(selector) {
            if (selector === '#app') return {addEventListener() {}};
            if (selector === 'meta[name="csrf"]') return {content:'test'};
            if (selector === '#auth') return {};
            return null;
        },
    },
    window:{addEventListener() {}}, URLSearchParams, setTimeout, clearTimeout,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext(`data = {rows:[
    {id:'p1', kind:'products', title:'Mentenanță site', title_en:'Website maintenance', unit:'lună', price:'300'},
    {id:'p2', kind:'products', title:'Audit', unit:'buc', price:'900'},
    {id:'c1', kind:'clients', title:'Zeta SRL', taxid:'RO1'}, {id:'c2', kind:'clients', title:'Alfa SRL', taxid:'RO2'},
    {id:'s1', kind:'series', title:'WEB'}, {id:'i1', kind:'invoices', series:'OLD', title:'OLD-1'}],
    countries:[{id:'DE', label:'Germania'}, {id:'RO', label:'România'}]}`,context);

const typed = vm.runInContext(`linePicker({title:'Ceva scris de mână'})`,context);
assert.match(typed,/<input name="title" value="Ceva scris de mână"/);
assert.match(typed,/<select data-kind="products" data-product>/);
assert.match(typed,/<option value="p1">Mentenanță site · Website maintenance<\/option>/);
assert.doesNotMatch(typed,/selected/);

const known = vm.runInContext(`linePicker({title:'mentenanta site'})`,context);
assert.match(known,/<option value="p1" selected>/, 'a line with a catalog name shows the catalog entry');

const clients = vm.runInContext(`searchPicker('client','Client','clients','c9','Client șters')`,context);
assert.match(clients,/name="client"/);
assert.ok(clients.indexOf('Alfa SRL') < clients.indexOf('Zeta SRL'), 'clients are sorted by name');
assert.match(clients,/<option value="c9" selected>Client șters<\/option>/, 'a missing value is kept');

const countries = vm.runInContext(`searchPicker('country','Țară','countries','DE')`,context);
assert.ok(countries.indexOf('România') < countries.indexOf('Germania'), 'România comes first');
assert.match(countries,/<option value="DE" selected>Germania<\/option>/);

const series = vm.runInContext(`pickerOptions('series').map(option => option.id).join(',')`,context);
assert.equal(series,'WEB,PFA,OLD');
console.log('Invoice description tests passed.');
