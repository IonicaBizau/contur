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
vm.runInContext("data = {profile:{name:'Test PFA',taxid:'123',address:'Str. A 1'},rows:[{id:'c1',kind:'clients',title:'Kunde GmbH',country:'DE',taxid:'DE123456789',type:'Firmă'}],today:'2026-12-02'}",context);

const line = {title:'Mentenanță site',title_en:'Website maintenance',description:'Backup zilnic',description_en:'Daily backups',quantity:'1',unit:'lună',price:'300',vat:'0',total:'300'};
const paper = vm.runInContext(`invoicePaper(${JSON.stringify({title:'WEB-1',currency:'RON',issuer:{name:'Test PFA'},client_snapshot:{},client_name:'C',total:'300',lines:[line]})})`,context);
assert.match(paper, /<span class="inv-line-title" lang="en">Website maintenance<\/span><span class="inv-line-title inv-ro" lang="ro">Mentenanță site<\/span>/);
assert.match(paper, /<span class="inv-line-desc" lang="en">Daily backups<\/span><span class="inv-line-desc inv-ro" lang="ro">Backup zilnic<\/span>/);

const plain = vm.runInContext(`invoicePaper(${JSON.stringify({title:'WEB-1',currency:'RON',issuer:{},client_snapshot:{},client_name:'C',total:'1',lines:[{title:'Simplu',quantity:'1',price:'1',total:'1'}]})})`,context);
assert.match(plain, /<td class="preserve">Simplu<\/td>/);

const editor = vm.runInContext(`invoiceLine(${JSON.stringify(line)})`,context);
assert.match(editor, /<details class="line-translation" open>/);
assert.match(editor, /name="title_en" value="Website maintenance"/);
assert.match(editor, /name="description_en"[^>]*>Daily backups<\/textarea>/);
assert.doesNotMatch(vm.runInContext('invoiceLine({})',context), /line-translation" open/);

// Preview: build an invoice from editor controls without saving.
const control = value => ({value});
const lineElement = {querySelector: selector => control({title:'Mentenanță site',title_en:'Website maintenance',description:'',description_en:'',quantity:'2',price:'150.50',unit:'lună',vat:'0'}[selector.match(/name=(\w+)/)[1]])};
vm.runInContext("values = () => ({client:'c1',series:'WEB',currency:'EUR',rate:'5',rate_date:'2026-12-01',rate_source:'BNR',language:'Engleză',date:'2026-12-02',due:'2026-12-16',iban:'',notes:''})",context);
context.fakeForm = {querySelectorAll: () => [lineElement]};
const draft = vm.runInContext('invoiceDraftFromForm(fakeForm)',context);
assert.equal(draft.total, 301);
assert.equal(draft.ron, 1505);
assert.equal(draft.client_name, 'Kunde GmbH');
assert.equal(draft.title, 'WEB-…');
const preview = vm.runInContext('invoicePaper(invoiceDraftFromForm(fakeForm),"invoice-preview")',context);
assert.match(preview, /id="invoice-preview"/);
assert.match(preview, /Website maintenance/);
assert.match(preview, /Reverse charge|DE123456789/);
assert.match(vm.runInContext("invoiceForm({})",context), /data-action="preview"/);
// Preview while amending keeps the real number and the storno heading
const amended = JSON.parse(JSON.stringify(vm.runInContext("invoiceDraftFromForm(fakeForm, {title:'WEB-12', correction:'WEB-9'})",context)));
assert.equal(amended.title, 'WEB-12');
assert.equal(amended.correction, 'WEB-9');
assert.match(vm.runInContext("invoicePaper(invoiceDraftFromForm(fakeForm, {title:'WEB-12', correction:'WEB-9'}))",context), /Credit invoice/);
// Units: automatic English for common units, explicit translation wins, Romanian-only shows one unit.
const unitPaper = (lines, language) => vm.runInContext(`invoicePaper(${JSON.stringify({title:'W',language,currency:'RON',issuer:{},client_snapshot:{},client_name:'C',total:'1',lines})})`,context);
const units = unitPaper([{title:'A',quantity:'1',unit:'lună',price:'1',total:'1'},{title:'B',quantity:'2',unit:'pagină',unit_en:'page (A4)',price:'1',total:'2'},{title:'C',quantity:'1',unit:'xyz',price:'1',total:'1'},{title:'D',quantity:'1',unit:'km',price:'1',total:'1'}]);
assert.match(units, /<small lang="en">month<\/small><small class="inv-unit-ro" lang="ro">lună<\/small>/);
assert.match(units, /<small lang="en">page \(A4\)<\/small><small class="inv-unit-ro" lang="ro">pagină<\/small>/);
assert.match(units, /1 <small>xyz<\/small>/);
assert.match(units, /1 <small>km<\/small>/);
assert.doesNotMatch(unitPaper([{title:'A',quantity:'1',unit:'lună',price:'1',total:'1'}],'Română'), /month/);
assert.match(vm.runInContext("invoiceLine({unit:'oră'})",context), /name="unit_en" value="" placeholder="Automat: hour"/);
console.log('Bilingual invoice tests passed.');
