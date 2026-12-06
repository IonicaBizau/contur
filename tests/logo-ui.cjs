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
const png = 'data:image/png;base64,iVBORw0KGgo=';
const paper = logo => vm.runInContext(`data = {profile:{name:'Popescu PFA',taxid:'1'}, rows:[], today:'2026-12-02', logo:${JSON.stringify(logo)}};
    invoicePaper({title:'W',currency:'RON',issuer:{name:'Popescu PFA'},client_snapshot:{},client_name:'C',total:'1',lines:[]})`,context);

assert.match(paper(undefined), /<span class="inv-mark" aria-hidden="true">P<\/span>/);
assert.match(paper({mode:'initial',image:png}), /inv-mark/);
assert.match(paper({mode:'image',image:png}), new RegExp('<img class="inv-logo" src="' + png.replace(/[+/]/g,'\\$&') + '" alt="Logo">'));
assert.doesNotMatch(paper({mode:'image',image:png}), /inv-mark/);
const none = paper({mode:'none',image:png});
assert.doesNotMatch(none, /inv-mark|inv-logo/);
assert.match(none, /<div class="inv-brand"><div><p class="inv-issuer">Popescu PFA/);
assert.match(paper({mode:'image',image:'javascript:alert(1)'}), /inv-mark/, 'only image data URLs are used');

const card = vm.runInContext("data.logo = {mode:'initial', image:''}; logoCard()",context);
assert.match(card, /value="image" disabled/);
assert.match(card, /value="initial" checked/);
assert.doesNotMatch(card, /logo-remove/);
const withImage = vm.runInContext(`data.logo = {mode:'image', image:${JSON.stringify(png)}}; logoCard()`,context);
assert.match(withImage, /value="image" checked/);
assert.match(withImage, /data-action="logo-remove"/);
assert.match(withImage, /Înlocuiește imaginea/);
assert.match(vm.runInContext("data.rows=[]; data.todoDone={}; data.calendar=[]; data.modules={}; data.guides={}; settings()",context), /id="logo-card"/);
console.log('Logo UI tests passed.');
