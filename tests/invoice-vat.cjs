'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:''}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext("data = {profile:{name:'Test'},rows:[],today:'2026-12-02'}",context);
const view = (issuer, client, vat = '0', extra = {}) => vm.runInContext(`invoiceView(${JSON.stringify({
    id:'i', title:'WEB-1', currency:'EUR', issuer:{name:'PFA',taxid:'12345678',...issuer}, client_snapshot:client, client_name:'Kunde GmbH',
    rate:'5', rate_date:'2026-12-01', rate_source:'BNR', ron:'500', total:'100', status:'Emisă',
    lines:[{title:'Dev',quantity:'1',unit:'h',price:'100',vat,total:'100',base:'100',tax:'0'}], ...extra,
})})`,context);

const special = view({vat:'RO12345678'},{country:'DE',taxid:'123456789',type:'Firmă'});
assert.match(special, /VAT ID.*RO12345678/s);
assert.match(special, /<dd>DE123456789<\/dd>/);
assert.match(special, /class="inv-reverse"/);
assert.match(special, /Reverse charge/);
assert.doesNotMatch(special, /notice warn/);

assert.match(view({vat:'RO12345678'},{country:'GR',taxid:'999999999',type:'Firmă'}), /<dd>EL999999999<\/dd>/);
assert.match(view({vat_payer:'Da'},{country:'FR',taxid:'FR12345678901',type:'Firmă'}), /<dd>RO12345678<\/dd>/);

const noCode = view({},{country:'DE',taxid:'123456789',type:'Firmă'});
assert.doesNotMatch(noCode, /class="inv-reverse"/);
assert.match(noCode, /nu are cod de TVA/);

const noClientCode = view({vat:'RO12345678'},{country:'DE',taxid:'',type:'Firmă'});
assert.match(noClientCode, /fără cod de TVA/);

const romanian = view({vat:'RO12345678'},{country:'RO',taxid:'87654321',type:'Firmă'});
assert.doesNotMatch(romanian, /class="inv-reverse"|notice warn/);
assert.match(romanian, /Tax ID.*87654321/s);

const consumer = view({vat:'RO12345678'},{country:'DE',taxid:'',type:'Persoană fizică'});
assert.doesNotMatch(consumer, /class="inv-reverse"|notice warn/);
const hidden = view({vat:'RO12345678'},{country:'DE',taxid:'123456789',type:'Firmă'},'0',{no_reverse:'Da'});
assert.doesNotMatch(hidden, /class="inv-reverse"|Reverse charge|notice warn/);
assert.match(hidden, /<dd>DE123456789<\/dd>/);
assert.doesNotMatch(view({},{country:'DE',taxid:'',type:'Firmă'},'0',{no_reverse:'Da'}), /notice warn/);
console.log('Invoice VAT tests passed.');
