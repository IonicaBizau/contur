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
const plain = value => JSON.parse(JSON.stringify(value));

// Dates
for (const [input,expected] of [
    ['2026-11-30','2026-11-30'], ['2026-11-30 10:22:11','2026-11-30'], ['2026-11-30T10:22:11Z','2026-11-30'], ['30.11.2026','2026-11-30'],
    ['30/11/2026','2026-11-30'], ['1-2-2026','2026-02-01'], ['2026/1/5','2026-01-05'], ['30 nov 2026','2026-11-30'], ['30 noiembrie 2026','2026-11-30'],
    ['5 Mai 2026','2026-05-05'], ['31.02.2026',''], ['ieri',''], ['',''],
]) assert.equal(run(`importDate(${JSON.stringify(input)})`), expected, 'importDate ' + input);

// Amounts
for (const [input,expected] of [
    ['1234.56','1234.56'], ['-1234.56','-1234.56'], ['1,234.56','1234.56'], ['1.234,56','1234.56'], ['1 234,56','1234.56'], ['-50','-50'],
    ['(50.00)','-50.00'], ['+1234 RON','1234'], ['12,5','12.5'], ['1,234','1234'], ['1.234.567','1234567'], ['50-','-50'], ['0','0'], ['-0.00','0.00'], ['abc',''], ['',''],
]) assert.equal(run(`importAmount(${JSON.stringify(input)})`), expected, 'importAmount ' + input);

// Column detection for real bank formats
const guess = headers => plain(run(`guessColumns(${JSON.stringify(headers)})`));
assert.deepEqual(guess(['Type','Product','Started Date','Completed Date','Description','Amount','Fee','Currency','State','Balance']),
    {date:'3', title:'4', amount:'5', currency:'7', fee:'6', state:'8', type:'0'}, 'Revolut personal');
const business = guess(['Date started (UTC)','Date completed (UTC)','ID','Type','State','Description','Reference','Payer','Card number','Orig currency','Orig amount','Payment currency','Amount','Fee','Balance']);
assert.equal(business.date, '1'); assert.equal(business.title, '5'); assert.equal(business.amount, '12'); assert.equal(business.currency, '11');
assert.equal(business.reference, '6'); assert.equal(business.fee, '13'); assert.equal(business.state, '4'); assert.equal(business.type, '3');
const bt = guess(['Data tranzactie','Data valuta','Descriere','Referinta tranzactiei','Debit','Credit','Sold contabil']);
assert.equal(bt.date, '0'); assert.equal(bt.title, '2'); assert.equal(bt.debit, '4'); assert.equal(bt.credit, '5'); assert.equal(bt.amount, undefined); assert.equal(bt.reference, '3');
const ing = guess(['Data','Detalii tranzactie','Debit','Credit']);
assert.equal(ing.date, '0'); assert.equal(ing.title, '1'); assert.equal(ing.debit, '2'); assert.equal(ing.credit, '3');

// Rows: Revolut statement with an invoice payment, an exchange, a declined card payment, a fee and a duplicate
run(`data = {profile:{name:'PFA'}, today:'2026-12-02', rows:[
    {id:'c1',kind:'clients',title:'Kowalski Sp. z o.o.'},
    {id:'i1',kind:'invoices',status:'Emisă',title:'WEB-12',client:'c1',client_name:'Kowalski Sp. z o.o.',currency:'PLN',total:'4000.00',date:'2026-11-01',due:'2026-11-30',lines:[]},
    {id:'i2',kind:'invoices',status:'Emisă',title:'WEB-13',client:'c2',client_name:'Pixel SRL',currency:'RON',total:'500.00',date:'2026-11-05',due:'2026-11-30',lines:[]},
    {id:'i3',kind:'invoices',status:'Emisă',title:'WEB-14',client:'c3',client_name:'Alt Client SRL',currency:'RON',total:'500.00',date:'2026-11-06',due:'2026-11-30',lines:[]},
    {id:'t0',kind:'transactions',type:'Plată',title:'Google Workspace',date:'2026-11-03',amount:'60.00',currency:'RON'},
  ]}`);
const columns = {date:'3', title:'4', amount:'5', currency:'7', fee:'6', state:'8', type:'0'};
const csv = [
    ['TRANSFER','Current','2026-11-20 09:00:00','2026-11-20 09:01:00','Payment from Kowalski Sp. z o.o.','4000.00','0.00','PLN','COMPLETED','4000'],
    ['EXCHANGE','Current','2026-11-21 10:00:00','2026-11-21 10:00:00','Exchanged to RON','-1000.00','5.00','PLN','COMPLETED','2995'],
    ['CARD_PAYMENT','Current','2026-11-22 11:00:00','','Restaurant','-80.00','0.00','RON','DECLINED','0'],
    ['CARD_PAYMENT','Current','2026-11-03 08:00:00','2026-11-03 08:00:00','Google Workspace','-60.00','0.00','RON','COMPLETED','0'],
    ['TRANSFER','Current','2026-11-25 08:00:00','2026-11-25 08:00:00','Plata factura WEB 13','500.00','0.00','RON','COMPLETED','0'],
    ['TRANSFER','Current','2026-11-26 08:00:00','2026-11-26 08:00:00','Transfer','500.00','0.00','RON','COMPLETED','0'],
    ['CARD_PAYMENT','Current','2026-11-27 08:00:00','2026-11-27 08:00:00','Figma','-15.00','0.50','EUR','COMPLETED','0'],
];
const rows = plain(run(`importRows(${JSON.stringify(csv)}, ${JSON.stringify(columns)}).map(row => ({...row, invoice: row.invoice && row.invoice.title, duplicate: row.duplicate && row.duplicate.id}))`));
const [kowalski, exchange, declined, duplicate, byNumber, ambiguous, figma] = rows;
assert.equal(kowalski.type, 'Încasare'); assert.equal(kowalski.date, '2026-11-20'); assert.equal(kowalski.invoice, 'WEB-12', 'client name + amount');
assert.equal(kowalski.suggested, true);
assert.equal(exchange.suggested, false); assert.match(exchange.notes[0][1], /Schimb valutar/);
assert.equal(declined.suggested, false); assert.match(declined.notes.map(note => note[1]).join(' '), /Neefectuată/);
assert.equal(duplicate.duplicate, 't0'); assert.equal(duplicate.suggested, false);
assert.equal(byNumber.invoice, 'WEB-13', 'invoice number in description wins over equal amounts');
assert.equal(ambiguous.invoice, null, 'two invoices with the same amount: no automatic match');
assert.equal(figma.type, 'Plată'); assert.equal(figma.amount, '15.00'); assert.equal(figma.fee, '0.50'); assert.equal(figma.currency, 'EUR'); assert.equal(figma.invoice, null);

// Separate debit / credit columns and identical rows in one file
const btRows = plain(run(`importRows(${JSON.stringify([
    ['30.11.2026','30.11.2026','Comision administrare','','12,50','',''],
    ['30.11.2026','30.11.2026','Incasare','','','1.250,00',''],
    ['30.11.2026','30.11.2026','Comision administrare','','12,50','',''],
])}, {date:'0', title:'2', debit:'4', credit:'5'})`));
assert.deepEqual(btRows.map(row => [row.type,row.amount]), [['Plată','12.50'],['Încasare','1250.00'],['Plată','12.50']]);
assert.equal(btRows[0].key, btRows[2].key); assert.deepEqual([btRows[0].occurrence, btRows[2].occurrence], [1, 2], 'identical rows stay distinct');
assert.equal(btRows[0].currency, 'RON');
const bad = plain(run(`importRows([['ieri','x','10']], {date:'0', title:'1', amount:'2'})`))[0];
assert.equal(bad.blocked, true); assert.match(bad.notes[0][1], /nu a fost recunoscută/);
// BT/BCR style: "0,00" in the empty debit or credit column
const zeros = JSON.parse(JSON.stringify(run(`importRows(${JSON.stringify([
    ['01.11.2026','Plata chirie','1.500,00','0,00'],
    ['02.11.2026','Incasare client','0,00','2.000,00'],
    ['03.11.2026','Rand gol','0,00','0,00'],
])}, {date:'0', title:'1', debit:'2', credit:'3'})`)));
assert.deepEqual(zeros.map(row => [row.type,row.amount,row.blocked]), [['Plată','1500.00',false],['Încasare','2000.00',false],['Încasare','',true]]);
console.log('Bank import tests passed.');
