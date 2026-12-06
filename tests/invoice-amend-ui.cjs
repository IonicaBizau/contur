'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const location = {search:''};
const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
const invoice = {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-2', series:'WEB', number:2, client:'c1', client_name:'Client', currency:'RON',
    date:'2026-03-10', due:'2026-03-31', total:'100', ron:'100', issuer:{name:'PFA'}, client_snapshot:{}, lines:[{title:'Serviciu',quantity:'1',unit:'buc',price:'100',vat:'0',total:'100'}]};
context.invoice = invoice;
vm.runInContext("data = {profile:{name:'PFA',taxid:'1',address:'A'}, today:'2026-03-15', rows:[invoice]}",context);

const view = vm.runInContext('invoiceView(data.rows[0])',context);
assert.match(view, /href="\?page=invoices&amp;id=i1&amp;edit=1"|href="\?page=invoices&id=i1&edit=1"/);
assert.match(view, /✎ Modifică factura/);

// Without ?edit=1 the issued invoice is shown read-only.
assert.doesNotMatch(vm.runInContext('invoiceForm(data.rows[0])',context), /id="invoice-form"/);
location.search = '?page=invoices&id=i1&edit=1';
const editor = vm.runInContext('invoiceForm(data.rows[0])',context);
assert.match(editor, /<h1>Modifici WEB-2<\/h1>/);
assert.match(editor, /data-amend="1"/);
assert.match(editor, /<strong>WEB-2<\/strong> · nu se schimbă/);
assert.match(editor, /name="series" value="WEB"/);
assert.match(editor, /data-action="amend"/);
assert.doesNotMatch(editor, /data-action="issue"|Salvează ciorna|delete-draft|data-lookup="series"/);
assert.match(editor, /Modificările se salvează doar când apeși/);

// Locked: sent to e-Factura, or reversed by storno -> read-only, no edit button.
vm.runInContext("data.rows[0].efactura = {status:'Validată', index:'5'}",context);
assert.doesNotMatch(vm.runInContext('invoiceForm(data.rows[0])',context), /id="invoice-form"/);
assert.doesNotMatch(vm.runInContext('invoiceView(data.rows[0])',context), /Modifică factura/);
vm.runInContext("data.rows[0].efactura = {status:'Respinsă', index:'5'}",context);
assert.match(vm.runInContext('invoiceForm(data.rows[0])',context), /se șterge, iar factura corectată se transmite din nou/);
vm.runInContext("data.rows.push({id:'s1',kind:'invoices',status:'Ciornă',title:'Storno WEB-2',correction:'WEB-2',lines:[]})",context);
assert.match(vm.runInContext('invoiceLock(data.rows[0])',context), /storno/);

vm.runInContext("data.rows = [{...invoice, amended_at:'2026-03-15T10:20:00+02:00', amendments:2}]",context);
assert.match(vm.runInContext('invoiceView(data.rows[0])',context), /Modificată de 2 ori, ultima dată 2026-03-15 10:20/);
console.log('Invoice amend UI tests passed.');
