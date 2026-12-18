'use strict';
// Deleting attached documents and purchases over real HTTP, on a temporary SQLite database (PFA_STORAGE).
// Usage: node tests/delete-http.cjs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

const root = path.join(__dirname, '..');
const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'contur-delete-'));
const port = 19000 + Math.floor(Math.random() * 1000);
const base = 'http://127.0.0.1:' + port + '/';
const server = spawn('php', ['-S', '127.0.0.1:' + port, '-t', path.join(root, 'public_html'), path.join(root, 'public_html/index.php')],
    {env:{...process.env, PFA_STORAGE:storage}, stdio:['ignore','ignore','pipe']});
let serverLog = '';
server.stderr.on('data', chunk => { serverLog += chunk; });

let cookie = '', csrf = '';
async function page() {
    const response = await fetch(base, {headers:{cookie}});
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    csrf = ((await response.text()).match(/name="csrf" content="([^"]+)"/) || [])[1] || '';
}
async function api(action, payload) {
    const body = payload instanceof FormData ? payload : JSON.stringify(payload);
    const headers = {cookie, 'X-CSRF-Token':csrf, ...(payload instanceof FormData ? {} : {'Content-Type':'application/json'})};
    const response = await fetch(base + '?api=' + action, {method:'POST', headers, body});
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return response.json();
}
const ok = async (action, payload) => {
    const result = await api(action, payload);
    assert.ok(!result.error, action + ': ' + result.error);
    return result;
};
const attach = async record => {
    const form = new FormData();
    form.set('id', record.id);
    form.set('revision', String(record.revision));
    form.set('file', new Blob(['%PDF-1.4\n%test\n'], {type:'application/pdf'}), 'factura.pdf');
    return (await ok('attach', form)).record;
};
const stored = id => fs.existsSync(path.join(storage, 'attachments', id));

(async () => {
    for (let i = 0; i < 50; i++) { try { await fetch(base); break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
    await page();
    await ok('setup', {driver:'sqlite', name:'POPESCU ION PFA', password:'parola-foarte-lunga-1'});
    await page();
    await ok('login', {password:'parola-foarte-lunga-1'});
    await page();

    // Delete one attached document: the record keeps the others, the file is removed from disk.
    let purchase = (await ok('save', {kind:'purchases', title:'Găzduire', date:'2026-12-01', amount:'100', currency:'RON'})).record;
    purchase = await attach(purchase);
    purchase = await attach(purchase);
    const [first, second] = purchase.attachments;
    assert.ok(stored(first.id) && stored(second.id));
    assert.match((await api('detach', {id:purchase.id, revision:purchase.revision - 1, file:first.id})).error, /modificat/);
    assert.match((await api('detach', {id:purchase.id, revision:purchase.revision, file:'0'.repeat(32)})).error, /nu există/);
    purchase = (await ok('detach', {id:purchase.id, revision:purchase.revision, file:first.id})).record;
    assert.deepEqual(purchase.attachments.map(file => file.id), [second.id]);
    assert.ok(!stored(first.id) && stored(second.id));

    // Delete the purchase: its documents go too.
    await ok('delete', {id:purchase.id, revision:purchase.revision});
    assert.ok(!stored(second.id));
    assert.match((await api('delete', {id:purchase.id, revision:purchase.revision})).error || '', /./);

    // Other records still cannot be deleted.
    const supplier = (await ok('save', {kind:'suppliers', title:'Furnizor SRL'})).record;
    assert.match((await api('delete', {id:supplier.id, revision:supplier.revision})).error, /Doar ciornele/);

    // Catalog items can be deleted (invoices keep their own copy of the lines), only at the current revision.
    const product = (await ok('save', {kind:'products', title:'Serviciu vechi', type:'Serviciu', price:'50', currency:'RON'})).record;
    assert.match((await api('delete', {id:product.id, revision:product.revision + 1})).error, /s-a modificat/);
    await ok('delete', {id:product.id, revision:product.revision});
    assert.match((await api('delete', {id:product.id, revision:product.revision})).error || '', /./);

    console.log('Delete tests passed.');
})().catch(error => {
    console.error(error);
    if (serverLog) console.error(serverLog.slice(-2000));
    process.exitCode = 1;
}).finally(() => {
    server.kill();
    fs.rmSync(storage, {recursive:true, force:true});
});
