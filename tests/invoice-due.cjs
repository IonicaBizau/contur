'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = {innerHTML:'', addEventListener() {}};
const authForm = {};
const context = vm.createContext({
    document: {
        body: {dataset: {state:'login', local:'true'}},
        querySelector(selector) {
            if (selector === '#app') return app;
            if (selector === 'meta[name="csrf"]') return {content:'test'};
            if (selector === '#auth') return authForm;
            return null;
        },
    },
    window: {addEventListener() {}},
    URLSearchParams,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext("data = {profile:{name:'Test',due_days:'30'},rows:[],today:'2024-02-01'}",context);

assert.equal(vm.runInContext("addInvoiceDays('2024-02-01','30')",context),'2024-03-02');
assert.equal(vm.runInContext("addInvoiceDays('2026-12-25','14')",context),'2027-01-08');
assert.equal(vm.runInContext("addInvoiceDays('2026-11-30','0')",context),'2026-11-30');

const newInvoice = vm.runInContext('invoiceForm({})',context);
assert.match(newInvoice, /<details class="optional-fields" id="invoice-dates">/);
assert.match(newInvoice, /name="date" type="date" value="2024-02-01"/);
assert.match(newInvoice, /name="due" type="date" value="2024-03-02"/);
const existing = vm.runInContext("invoiceForm({id:'existing',date:'2023-12-01',due:'2023-12-05'})",context);
assert.match(existing, /name="due" type="date" value="2023-12-05"/);
const duplicate = vm.runInContext(`duplicateInvoiceInput({
    id:'original', revision:3, status:'Emisă', title:'WEB-42', number:42,
    client:'client', series:'WEB', currency:'EUR', language:'Engleză', iban:'RO123', notes:'Note', no_reverse:'Da',
    date:'2023-12-01', due:'2023-12-05', rate:'5', rate_date:'2023-12-01', rate_source:'BNR',
    correction:'old', attachments:[{id:'attachment'}],
    lines:[{title:'Incomplete',quantity:'',unit:'buc',price:'12.',vat:'19',total:'100'}],
})`,context);
assert.deepEqual(JSON.parse(JSON.stringify(duplicate)), {
    kind:'invoices', client:'client', series:'WEB', currency:'EUR', language:'Engleză', iban:'RO123', notes:'Note', no_reverse:'Da',
    date:'2024-02-01', due:'2024-03-02',
    lines:[{title:'Incomplete',quantity:'',unit:'buc',price:'12.',vat:'19'}],
});
assert.match(existing, /data-action="duplicate"/);
assert.match(newInvoice, /<select name="language"><option value="Engleză" selected>Bilingvă/);
assert.doesNotMatch(newInvoice, /Limba afișată prima/);

for (const language of ['Engleză', undefined]) {
    const invoice = vm.runInContext(`invoiceView({
        id:'issued', title:'WEB-1', language:${JSON.stringify(language)}, currency:'EUR',
        issuer:{name:'Issuer',taxid:'123'}, client_snapshot:{}, client_name:'Client',
        iban:'RO1234567890', rate:'5', rate_date:'2024-01-01', rate_source:'BNR', ron:'6172.50',
        total:'1234.50', lines:[{title:'Service',quantity:'1',unit:'buc',price:'1234.50',vat:'0',total:'1234.50'}]
    })`,context);
    assert.match(invoice, /<h2><span lang="en">Invoice<\/span><span class="inv-ro" lang="ro">Factură<\/span>/);
    assert.match(invoice, /1,234\.50 <small>EUR<\/small>/);
    const issuer = invoice.slice(invoice.indexOf('<div class="inv-parties">'), invoice.indexOf('<section class="inv-party"><h3><span lang="en">Bill to'));
    assert.match(issuer, /class="inv-payment"/);
    assert.match(issuer, /RO12 3456 7890/);
    assert.doesNotMatch(issuer, /Exchange rate|RON equivalent/);
    const summary = invoice.slice(invoice.indexOf('<dl class="inv-totals">'),invoice.indexOf('</article>'));
    assert.match(summary, /Total due.*Exchange rate.*BNR, 2024-01-01.*RON equivalent/);
    assert.match(summary, /1,234\.50 <small>EUR<\/small>/);
    assert.equal((invoice.match(/class="inv-payment"/g) || []).length,1);
}
const romanianOnly = vm.runInContext(`invoiceView({
    id:'issued', title:'WEB-1', language:'Română', currency:'RON', issuer:{name:'Issuer',taxid:'123'}, client_snapshot:{}, client_name:'Client',
    total:'10', lines:[{title:'Serviciu',title_en:'Service',description:'Detalii',description_en:'Details',quantity:'1',unit:'buc',price:'10',vat:'0',total:'10'}]
})`,context);
assert.match(romanianOnly, /<h2><span lang="ro">Factură<\/span><\/h2>/);
assert.doesNotMatch(romanianOnly, /Invoice|Service|Details/);
assert.match(romanianOnly, /<span class="inv-line-title">Serviciu<\/span><span class="inv-line-desc" lang="ro">Detalii<\/span>/);
const noPayment = vm.runInContext(`invoiceView({
    id:'issued', title:'WEB-2', currency:'RON', issuer:{name:'Issuer'}, client_snapshot:{},
    client_name:'Client', total:'0', lines:[]
})`,context);
assert.doesNotMatch(noPayment, /class="inv-payment"/);
assert.doesNotMatch(noPayment, /Exchange rate|RON equivalent/);
assert.match(noPayment, /<dl class="inv-totals">.*Total due/);
const foreignWithoutIban = vm.runInContext(`invoiceView({
    id:'issued', title:'WEB-3', currency:'EUR', issuer:{name:'Issuer'}, client_snapshot:{},
    client_name:'Client', rate:'5', rate_date:'2024-01-01', rate_source:'BNR', ron:'5', total:'1', lines:[]
})`,context);
assert.doesNotMatch(foreignWithoutIban, /class="inv-payment"/);
assert.match(foreignWithoutIban, /<dl class="inv-totals">.*Total due.*Exchange rate.*RON equivalent/);
console.log('Invoice due-date tests passed.');
