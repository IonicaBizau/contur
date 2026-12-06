'use strict';
// Recurring invoices, fixed assets, annual report and e-mail texts in the interface.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:''}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
const run = code => vm.runInContext(code,context);
run(`data = {profile:{name:'Popescu PFA', notification_email:'ion@ex.ro'}, today:'2026-12-02', recurring:{}, rows:[
  {id:'c1', kind:'clients', title:'Kunde GmbH', country:'DE', email:'ap@kunde.de'},
  {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-1', client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE'}, date:'2026-03-15', due:'2026-03-29', currency:'EUR', total:'1000', rate:'5', ron:'5000', iban:'RO49AAAA1B31007593840000', lines:[]},
  {id:'i2', kind:'invoices', status:'Emisă', title:'WEB-2', client:'c2', client_name:'Client RO', client_snapshot:{country:'RO'}, date:'2026-04-01', due:'2026-04-15', currency:'RON', total:'2000', rate:'1', ron:'2000', lines:[]},
  {id:'t1', kind:'transactions', type:'Încasare', title:'Plata WEB-1', invoice:'i1', date:'2026-04-02', amount:'1000', currency:'EUR', rate:'5.1', ron:'5100'},
  {id:'t2', kind:'transactions', type:'Încasare', title:'Plata WEB-2', invoice:'i2', date:'2026-04-20', amount:'2000', currency:'RON', rate:'1', ron:'2000'},
  {id:'t3', kind:'transactions', type:'Plată', title:'Hosting', date:'2026-05-01', amount:'100', currency:'RON', rate:'1', ron:'100', deductible:'100', category:'Software'},
  {id:'t4', kind:'transactions', type:'Plată', title:'Laptop', date:'2026-03-15', amount:'6000', currency:'RON', rate:'1', ron:'6000', deductible:'0'},
  {id:'a1', kind:'assets', title:'Laptop', date:'2026-03-15', amount:'6000.00', life:'36'},
]}`);

// Recurring card
const off = run("recurringCard(data.rows[1])");
assert.match(off, /data-action="recurring-on"/);
assert.match(off, /<option selected>15<\/option>/, 'defaults to the invoice day');
run("data.recurring = {i1:{day:5, client:'c1', last:'2026-11'}}");
const on = run("recurringCard(data.rows[1])");
assert.match(on, /pe data de <strong>5<\/strong>/);
assert.match(on, /Ultima generată: noiembrie 2026/);
assert.equal(run("recurringCard({...data.rows[1], total:'-100'})"), '', 'no recurring for storno');
assert.equal(run("recurringCard({...data.rows[1], status:'Ciornă'})"), '');

// Fixed assets in the asset page
assert.match(run("depreciationCard(data.rows.find(row => row.id === 'a1'))"), /166,67 lei pe lună/);

// Annual report
const report = JSON.parse(JSON.stringify(run("annualReport('2026')")));
assert.equal(report.totals.income, 7100);
assert.equal(report.totals.deductible, 100);
assert.equal(Math.round(report.totals.depreciation * 100) / 100, 1500.03);
assert.equal(Math.round(report.totals.net * 100) / 100, 5499.97);
assert.deepEqual(report.clients.map(item => [item.name, item.ron]), [['Kunde GmbH',5100],['Client RO',2000]]);
assert.deepEqual(report.currencies.map(item => [item.currency, item.amount, item.ron]), [['EUR',1000,5100],['RON',2000,2000]]);
assert.equal(report.fx.length, 1);
assert.equal(Math.round(report.fx[0].difference), 100, 'received 5100 vs 5000 at the invoice rate');
const page = run("reportsPage('2026')");
assert.match(page, /Raport anual · 2026/);
assert.match(page, /<progress class="share-bar" max="100" value="72"><\/progress>/);
assert.match(page, /\+100,00 lei/);
assert.doesNotMatch(page, /style="/, 'no inline styles (CSP)');

// E-mail texts follow the client: English for foreign clients, Romanian otherwise
const english = JSON.parse(JSON.stringify(run("invoiceEmailText(data.rows[1],'invoice')")));
assert.match(english.subject, /^Invoice WEB-1 · Popescu PFA$/);
assert.match(english.message, /1\.000,00 EUR, due on 2026-03-29/);
assert.match(english.message, /IBAN: RO49/);
const reminder = JSON.parse(JSON.stringify(run("invoiceEmailText(data.rows[2],'reminder')")));
assert.match(reminder.subject, /^Reamintire plată · factura WEB-2$/);
assert.match(run("invoiceView(data.rows[1])"), /data-action="email-invoice"/);
assert.match(run("emailHistory({emails:[{date:'2026-04-01T10:00:00+03:00', to:'ap@kunde.de', kind:'invoice'}]})"), /Trimisă la ap@kunde.de · 2026-04-01 10:00/);
// Invoice list totals per currency and client history
assert.equal(run("invoiceTotals(issuedInvoices())"), '2 facturi · 1.000,00 EUR + 2.000,00 RON ≈ <strong>7.000,00 lei</strong>');
run("invoiceYear = '2025'");
assert.equal(run("issuedInvoices().filter(inYearFilter).length"), 0);
run("invoiceYear = ''");
const history = run("clientHistory(data.rows[0])");
assert.match(history, /Facturat EUR · 2026/);
assert.match(history, /totul încasat/);
assert.match(history, /plătește în medie cu 4 zile întârziere/, 'WEB-1 due 2026-03-29, paid 2026-04-02');
assert.match(history, /＋ Factură pentru Kunde GmbH/);
assert.match(history, /&amp;client=c1&amp;from=i1|&client=c1&from=i1/);
// IBAN suggested from the last invoice in the same currency
assert.equal(run("ibanForCurrency('EUR')"), 'RO49AAAA1B31007593840000');
assert.equal(run("ibanForCurrency('PLN')"), '');
// The "no invoice" bucket is not a client for the 80% dependency warning
run("data.rows = data.rows.map(row => row.kind === 'transactions' ? {...row, invoice:''} : row)");
assert.doesNotMatch(run("reportsPage('2026')"), /vine de la Fără factură asociată/);
console.log('Feature UI tests passed.');
