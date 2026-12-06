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
const run = code => vm.runInContext(code,context);
run(`data = {profile:{name:'PFA', vat:'RO123'}, today:'2026-12-02', rows:[
  {id:'c-de', kind:'clients', title:'Kunde GmbH', country:'DE', taxid:'123456789', type:'Firmă'},
  {id:'c-gr', kind:'clients', title:'Hellas AE', country:'GR', taxid:'EL999', type:'Firmă'},
  {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-1', client:'c-de', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'123456789', type:'Firmă'}, date:'2026-11-03', currency:'EUR', total:'100', rate:'5', ron:'500.40', lines:[]},
  {id:'i2', kind:'invoices', status:'Emisă', title:'WEB-2', client:'c-de', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'123456789', type:'Firmă'}, date:'2026-11-20', currency:'EUR', total:'200', rate:'5', ron:'1000.30', lines:[]},
  {id:'i3', kind:'invoices', status:'Emisă', title:'WEB-3', client:'c-gr', client_name:'Hellas AE', client_snapshot:{country:'GR', taxid:'999', type:'Firmă'}, date:'2026-11-21', currency:'EUR', total:'10', rate:'5', ron:'50', lines:[]},
  {id:'i4', kind:'invoices', status:'Emisă', title:'WEB-4', client:'x', client_name:'Client RO', client_snapshot:{country:'RO', taxid:'1'}, date:'2026-11-21', currency:'RON', total:'999', rate:'1', ron:'999', lines:[]},
  {id:'i5', kind:'invoices', status:'Emisă', title:'WEB-5', client:'y', client_name:'Hans', client_snapshot:{country:'DE', type:'Persoană fizică'}, date:'2026-11-21', currency:'EUR', total:'10', rate:'5', ron:'50', lines:[]},
  {id:'i6', kind:'invoices', status:'Emisă', title:'WEB-6', client:'z', client_name:'Fără Cod BV', client_snapshot:{country:'NL', type:'Firmă'}, date:'2026-11-22', currency:'EUR', total:'20', rate:'5', ron:'100', lines:[]},
  {id:'i7', kind:'invoices', status:'Emisă', title:'WEB-7', client:'c-de', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'123456789', type:'Firmă'}, date:'2026-10-30', currency:'EUR', total:'999', rate:'5', ron:'4995', lines:[]},
  {id:'s-ie', kind:'suppliers', title:'Google Ireland', country:'IE', taxid:'IE6388047V'},
  {id:'s-us', kind:'suppliers', title:'Figma Inc', country:'US', taxid:''},
  {id:'p1', kind:'purchases', title:'Google Workspace', supplier:'s-ie', date:'2026-11-01', amount:'12', currency:'EUR', rate:'5', ron:'60'},
  {id:'p2', kind:'purchases', title:'Figma', supplier:'s-us', date:'2026-11-05', amount:'15', currency:'USD', rate:'4.5', ron:'67.5'},
]}`);
const report = JSON.parse(JSON.stringify(run("vatReport('2026-11')")));
const p = report.rows.filter(row => row.type === 'P');
assert.deepEqual(p.map(row => [row.code,row.base,row.documents.length]), [['DE123456789',1501,2],['EL999',50,1],['',100,1]], 'P rows grouped per partner, rounded');
assert.equal(report.services, 1651);
assert.deepEqual(report.rows.filter(row => row.type === 'S').map(row => [row.code,row.base]), [['IE6388047V',60]]);
assert.equal(report.outsideBase, 68, 'non-EU purchases count only for D301');
assert.equal(report.d301Base, 128);
assert.equal(report.d301Vat, 27, '21% of 128, rounded');
assert.match(report.issues.join(' '), /Fără Cod BV.*nu are cod de TVA/);
assert.equal(run("euVatCode('GR','123')"), 'EL123');
assert.equal(run("euVatCode('DE','de 123.456')"), 'DE123456');
const csv = run("vatCsv(vatReport('2026-11'))");
assert.match(csv, /^"Tip";"Țară";"Cod TVA"/);
assert.match(csv, /"P";"DE";"DE123456789";"Kunde GmbH";"1501";"WEB-1 WEB-2"/);
const page = run("vatPage('2026-11')");
assert.match(page, /TVA intracomunitar · noiembrie 2026/);
assert.match(page, /Descarcă CSV/);
assert.match(page, /type=D390/);
const empty = run("vatPage('2026-09')");
assert.match(empty, /nu depui D390/);
assert.match(empty, /nu depui D301/);
console.log('VAT report tests passed.');
