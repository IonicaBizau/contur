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
vm.runInContext(`data = {profile:{}, today:'2026-12-02', rows:[
    {id:'p1',kind:'products',revision:2,title:'Mentenanță site',title_en:'',unit:'lună',price:'300',currency:'RON',type:'Serviciu'},
]}`,context);

// Minimal invoice line: inputs by name plus the two catalog buttons.
function makeLine(values, product) {
    const controls = Object.fromEntries(Object.entries(values).map(([name,value]) => [name,{name,value}]));
    const add = {hidden:false}, update = {hidden:true};
    return {dataset:product ? {product} : {}, controls, add, update,
        querySelector(selector) {
            if (selector === '[data-action=catalog-new]') return add;
            if (selector === '[data-action=catalog-update]') return update;
            return controls[selector.match(/name=(\w+)/)?.[1]] || null;
        },
        querySelectorAll() { return [this]; }};
}
const empty = {title_en:'',unit_en:'',description:'',description_en:''};

// Picked from the catalog, English typed on the invoice -> offer to save it back.
context.line = makeLine({title:'Mentenanță site', ...empty, title_en:'Website maintenance'}, 'p1');
vm.runInContext('refreshCatalogButtons(line)',context);
assert.equal(context.line.add.hidden, true);
assert.equal(context.line.update.hidden, false);
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('catalogChanges(line).changes',context))), {title_en:'Website maintenance'});

// Same Romanian name typed by hand (no diacritics) is also linked.
context.typed = makeLine({title:'mentenanta site', ...empty, description_en:'Daily backups'});
assert.equal(vm.runInContext('linkedProduct(typed).id',context), 'p1');

// Nothing new -> no button; unknown service -> only "Adaugă în nomenclator".
context.same = makeLine({title:'Mentenanță site', ...empty});
vm.runInContext('refreshCatalogButtons(same)',context);
assert.equal(context.same.update.hidden, true);
context.fresh = makeLine({title:'Logo nou', ...empty, title_en:'New logo'});
vm.runInContext('refreshCatalogButtons(fresh)',context);
assert.equal(context.fresh.add.hidden, false);
assert.equal(context.fresh.update.hidden, true);

// Saving keeps the other product fields and sends the revision.
let sent;
context.toast = () => {};
vm.runInContext('toast = (...args) => globalThis.toastCalls = args',context);
context.apiStub = async (action, payload) => { sent = {action, payload}; return {record:{...payload, revision:3}}; };
vm.runInContext('api = apiStub',context);
context.line.parentElement = context.line;
vm.runInContext('updateCatalogEntry(line)',context).then(() => {
    assert.equal(sent.action, 'save');
    assert.equal(sent.payload.id, 'p1');
    assert.equal(sent.payload.revision, 2);
    assert.equal(sent.payload.kind, 'products');
    assert.equal(sent.payload.title_en, 'Website maintenance');
    assert.equal(sent.payload.price, '300');
    assert.equal(vm.runInContext("data.rows[0].title_en",context), 'Website maintenance');
    assert.equal(context.line.update.hidden, true);
    console.log('Catalog translation tests passed.');
});
