'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:'?page=tutorials'}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext(`data = {profile:{name:'Test'},today:'2026-12-02',rows:[],modules:{inventory:['Stoc și inventar','Mișcare de stoc',{title:'Articol',type:['Mișcare','Intrare','Ieșire','Inventar'],quantity:'Cantitate'}]}}`,context);

const index = vm.runInContext("tutorialsPage('')",context);
for (const key of ['km','stoc','bon','incasare','storno','laptop']) assert.match(index, new RegExp('id=' + key));
const km = vm.runInContext("tutorialsPage('km')",context);
assert.match(km, /nu există „X lei pe km”/);
assert.match(km, /page=vehicles&amp;id=new&amp;type=Comodat|page=vehicles&id=new&type=Comodat/);
assert.match(km, /deductible=50/);
assert.match(km, /Exemplu din viața reală/);
const stock = vm.runInContext("explainer('inventory')",context);
assert.match(stock, /Ce înseamnă asta\?/);
assert.match(stock, /Intrare 50/);
assert.match(stock, /id=stoc/);
assert.equal(vm.runInContext("explainer('nothing')",context), '');
assert.match(vm.runInContext("list('inventory')",context), /class="explainer"/);
console.log('Tutorial tests passed.');
