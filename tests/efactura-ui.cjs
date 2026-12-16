'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:'?page=efactura'}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext(`data = {profile:{name:'Test'},today:'2026-12-01',efactura:{connected:true,env:'test',clientId:'abcdefgh',hasSecret:true,redirectUri:'https://x.ro/?api=efactura-callback'},
    efacturaMessages:[{id:'301',type:'FACTURA PRIMITA',created:'202612011030',cif:'123',request:'9',details:'',summary:{number:'F-1',supplier:'Furnizor SRL',total:'119.00',currency:'RON',date:'2026-11-30'}}],
    rows:[{id:'i1',kind:'invoices',status:'Emisă',title:'PFA-1',date:'2026-11-30',due:'2026-11-30',currency:'RON',total:'10',client_snapshot:{country:'RO'},client_name:'C',lines:[]}]}`,context);
const page = vm.runInContext('efacturaPage()',context);
assert.match(page, /Furnizor SRL · F-1/);
assert.match(page, /api=efactura-pdf&amp;message=301|api=efactura-pdf&message=301/);
assert.match(page, /data-action="ef-purchase" data-message="301"/);
assert.match(page, /Facturi netransmise/);
assert.match(page, /efactura-callback/);
const card = vm.runInContext("efacturaCard(data.rows[0])",context);
assert.match(card, /data-action="ef-upload"/);
assert.match(card, /Netransmisă/);
const sent = vm.runInContext("efacturaCard({...data.rows[0],efactura:{status:'Validată',index:'55',download_id:'77'}})",context);
assert.doesNotMatch(sent, /data-action="ef-upload"/);
assert.match(sent, /efactura-download/);
assert.match(vm.runInContext("clientFields({})",context), /name="county"/);
// Existing purchase: the matching received invoice is preselected for attaching its PDF.
vm.runInContext(`data.efacturaMessages.push({id:'302',type:'FACTURA PRIMITA',created:'202612021030',cif:'999',request:'',details:'',summary:{number:'X-9',supplier:'Alt SRL',total:'5.00',currency:'RON'}});
    data.rows.push({id:'s1',kind:'suppliers',title:'Furnizor SRL',taxid:'RO123'});`,context);
const attach = vm.runInContext("efAttachCard({id:'p1',kind:'purchases',supplier:'s1',reference:'F-1',amount:'119.00',attachments:[]})",context);
assert.match(attach, /<option value="301" selected>Furnizor SRL · F-1 · 2026-11-30 · 119,00 RON ✓<\/option>/);
assert.match(attach, /value="302"/);
assert.match(attach, /data-action="ef-attach"/);
assert.match(vm.runInContext("efAttachCard({id:'p1',kind:'purchases',attachments:[{name:'efactura-F-1.pdf'}]})",context), /deja atașată/);
assert.equal(vm.runInContext("(() => { const saved = data.efacturaMessages; data.efacturaMessages = []; const html = efAttachCard({id:'p1'}); data.efacturaMessages = saved; return html; })()",context), '');
console.log('e-Factura UI tests passed.');
