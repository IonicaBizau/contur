'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:'?page=guides&id=f150'}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext(`data = {profile:{name:'Test',taxid:'12345678'},today:'2026-12-02',efactura:{connected:false},rows:[],
    guides:{f150:['Acces SPV pentru PFA · Formularul 150','https://www.anaf.ro/x',['a']],d700:['D700','https://x',['b']]}}`,context);

const guide = vm.runInContext("guides('f150')",context);
assert.match(guide, /Documentul de confirmare/);
assert.match(guide, /Cartea de identitate/);
assert.match(guide, /Rezoluția de la ONRC/);
assert.match(guide, /semnează electronic fiecare fișier/);
assert.match(guide, /new-f150/);
assert.match(guide, /12345678/);

const list = vm.runInContext("guides('')",context);
assert.match(list, /Pas inițial/);
assert.match(list, /\/guides\/f150/);

assert.match(vm.runInContext('gettingStarted()',context), /formularul 150 →/);
vm.runInContext("data.rows.push({id:'f1',kind:'filings',type:'F150',status:'Depusă'})",context);
assert.match(vm.runInContext('gettingStarted()',context), /Gata<\/span> Înregistrează PFA în SPV/);
console.log('Formular 150 guide tests passed.');
