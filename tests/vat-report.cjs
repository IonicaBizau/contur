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
  {id:'c-de', kind:'clients', title:'Kunde GmbH', country:'DE', taxid:'HRB 1', vat_code:'DE123456789', vies_status:'valid', type:'Firmă'},
  {id:'c-gr', kind:'clients', title:'Hellas AE', country:'GR', taxid:'EL999', type:'Firmă'},
  {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-1', client:'c-de', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'123456789', type:'Firmă'}, date:'2026-11-03', currency:'EUR', total:'100', rate:'5', ron:'500.40', lines:[], vat_regime:'reverse', vies_at_issue:{status:'valid', vat_code:'DE123456789'}},
  {id:'i2', kind:'invoices', status:'Emisă', title:'WEB-2', client:'c-de', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'123456789', type:'Firmă'}, date:'2026-11-20', currency:'EUR', total:'200', rate:'5', ron:'1000.30', lines:[], vat_regime:'reverse', vies_at_issue:{status:'valid', vat_code:'DE123456789'}},
  {id:'i3', kind:'invoices', status:'Emisă', title:'WEB-3', client:'c-gr', client_name:'Hellas AE', client_snapshot:{country:'GR', taxid:'999', type:'Firmă'}, date:'2026-11-21', currency:'EUR', total:'10', rate:'5', ron:'50', lines:[], vat_regime:'reverse', vies_at_issue:{status:'valid', vat_code:'EL999'}},
  {id:'i4', kind:'invoices', status:'Emisă', title:'WEB-4', client:'x', client_name:'Client RO', client_snapshot:{country:'RO', taxid:'1'}, date:'2026-11-21', currency:'RON', total:'999', rate:'1', ron:'999', lines:[]},
  {id:'i5', kind:'invoices', status:'Emisă', title:'WEB-5', client:'y', client_name:'Hans', client_snapshot:{country:'DE', type:'Persoană fizică'}, date:'2026-11-21', currency:'EUR', total:'10', rate:'5', ron:'50', lines:[], vat_regime:'exempt_310', vies_at_issue:{status:'invalid'}},
  {id:'i6', kind:'invoices', status:'Emisă', title:'WEB-6', client:'z', client_name:'Fără Cod BV', client_snapshot:{country:'NL', type:'Firmă'}, date:'2026-11-22', currency:'EUR', total:'20', rate:'5', ron:'100', lines:[], vat_regime:'exempt_310', vies_at_issue:{status:'invalid'}},
  {id:'i7', kind:'invoices', status:'Emisă', title:'WEB-7', client:'c-de', client_name:'Kunde GmbH', client_snapshot:{country:'DE', taxid:'123456789', type:'Firmă'}, date:'2026-10-30', currency:'EUR', total:'999', rate:'5', ron:'4995', lines:[]},
  {id:'s-ie', kind:'suppliers', title:'Google Ireland', country:'IE', taxid:'IE6388047V'},
  {id:'s-us', kind:'suppliers', title:'Figma Inc', country:'US', taxid:''},
  {id:'p1', kind:'purchases', title:'Google Workspace', supplier:'s-ie', date:'2026-11-01', amount:'12', currency:'EUR', rate:'5', ron:'60'},
  {id:'p2', kind:'purchases', title:'Figma', supplier:'s-us', date:'2026-11-05', amount:'15', currency:'USD', rate:'4.5', ron:'67.5'},
]}`);
const report = JSON.parse(JSON.stringify(run("vatReport('2026-11')")));
const p = report.rows.filter(row => row.type === 'P');
assert.deepEqual(p.map(row => [row.code,row.base,row.documents.length]), [['DE123456789',1501,2],['EL999',50,1]], 'P rows grouped per partner, rounded: only reverse charge');
assert.equal(report.services, 1551);
assert.deepEqual(report.excluded.map(item => item.title), ['WEB-5','WEB-6'], 'EU invoices without reverse charge are listed apart');
assert.match(report.excluded[1].reason, /nu avea cod TVA valid în VIES/);
assert.match(report.excluded[0].reason, /Persoană fizică/);
assert.deepEqual(report.rows.filter(row => row.type === 'S').map(row => [row.code,row.base]), [['IE6388047V',60]]);
assert.equal(report.outsideBase, 68, 'non-EU purchases count only for D301');
assert.equal(report.d301Base, 128);
assert.equal(report.d301Vat, 27, '21% of 128, rounded');
assert.equal(run("euVatCode('GR','123')"), 'EL123');
assert.equal(run("euVatCode('DE','de 123.456')"), 'DE123456');
const csv = run("vatCsv(vatReport('2026-11'))");
assert.match(csv, /^"Tip";"Țară";"Cod TVA"/);
assert.match(csv, /"P";"DE";"DE123456789";"Kunde GmbH";"1501";"WEB-1 WEB-2"/);
const page = run("vatPage('2026-11')");
assert.match(page, /TVA intracomunitar · noiembrie 2026/);
assert.match(page, /Descarcă CSV/);
assert.match(page, /type=D390/);
assert.match(page, /Facturi către UE care nu intră în D390/);
const empty = run("vatPage('2026-09')");
assert.match(empty, /nu depui D390/);
assert.match(empty, /nu depui D301/);

// The clients of the request: only the Lithuanian invoice goes into D390. Issued before the regime existed, an invoice
// counts only if it carried "Taxare inversă" and its client is valid in VIES now.
run(`data.rows = [
  {id:'lt', kind:'clients', title:'Data troops', country:'LT', taxid:'LT100014934011', vat_code:'LT100014934011', vies_status:'valid', type:'Firmă'},
  {id:'pl', kind:'clients', title:'Polska', country:'PL', taxid:'5260250274', vat_code:'', vies_status:'invalid', type:'Firmă'},
  {id:'pt', kind:'clients', title:'Portugal', country:'PT', taxid:'501234567', vat_code:'', vies_status:'invalid', type:'Firmă'},
  ...['GB','US','EC'].map(country => ({id:country, kind:'clients', title:country + ' Ltd', country, taxid:'1', vies_status:'nu se aplică', type:'Firmă'})),
  {id:'ro', kind:'clients', title:'Client RO', country:'RO', taxid:'14399840', type:'Firmă'},
]`);
run(`data.rows.push(...['lt','pl','pt','GB','US','EC','ro'].map((client, index) => {
  const row = data.rows.find(item => item.id === client);
  return {id:'f' + index, kind:'invoices', status:'Emisă', title:'F-' + (index + 1), client, client_name:row.title, client_snapshot:row, date:'2026-12-0' + (index + 1),
    currency:'EUR', total:'100', rate:'5', ron:'500', lines:[{title:'Dev', quantity:'1', price:'100', vat:'0', total:'100'}], ...regimeFor(row, {vat_payer:'Nu'}),
    vies_at_issue:{status:row.vies_status || '', vat_code:row.vat_code || ''}};
}))`);
const december = JSON.parse(JSON.stringify(run("vatReport('2026-12')")));
assert.deepEqual(december.rows.filter(row => row.type === 'P').map(row => [row.code, row.documents.map(item => item.title)]), [['LT100014934011',['F-1']]], 'D390: only the LT invoice');
assert.deepEqual(december.excluded.map(item => item.title), ['F-2','F-3'], 'PL and PT are listed as excluded; GB, US, EC and RO are not EU operations');
assert.deepEqual(JSON.parse(JSON.stringify(run("data.rows.filter(row => row.kind === 'invoices').map(row => row.vat_regime)"))), ['reverse','exempt_310','exempt_310','outside_eu','outside_eu','outside_eu','ro']);
// Issued before the regime was saved (no vat_regime): LT with reverse charge still counts, PL with reverse charge is excluded and asks for a correction.
run("data.profile.vat = 'RO123'");
run("data.rows = data.rows.map(row => row.kind === 'invoices' ? Object.fromEntries(Object.entries(row).filter(([key]) => !['vat_regime','vat_mention','vat_mention_en','vies_at_issue'].includes(key))) : row)");
run("data.rows = data.rows.map(row => row.kind === 'invoices' ? {...row, issuer:{vat:'RO123'}, client_snapshot:{...row.client_snapshot, taxid:row.client_snapshot.vat_code || row.client_snapshot.taxid}} : row)");
run("data.rows.find(row => row.id === 'pl').vat_code = ''; data.rows.find(row => row.id === 'f1').client_snapshot.taxid = 'PL5260250274'");
const legacy = JSON.parse(JSON.stringify(run("vatReport('2026-12')")));
assert.deepEqual(legacy.rows.filter(row => row.type === 'P').map(row => row.code), ['LT100014934011']);
assert.equal(legacy.rows[0].documents[0].inferred, true);
assert.match(legacy.excluded.find(item => item.title === 'F-2').reason, /Corectează mențiunea/);
assert.ok(run("regimeMismatch(data.rows.find(row => row.id === 'f1'))"), 'PL with reverse charge: offer the correction');
assert.equal(run("regimeMismatch(data.rows.find(row => row.id === 'f0'))"), null, 'LT is right');
console.log('VAT report tests passed.');
