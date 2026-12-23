'use strict';
// End-to-end test over real HTTP: starts `php -S` on a temporary SQLite database (PFA_STORAGE), installs the app,
// logs in and exercises the main endpoints. Nothing touches var/; mail() goes to /usr/bin/true.
// Usage: node tests/http-e2e.cjs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

const root = path.join(__dirname, '..');
const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'contur-e2e-'));
const port = 18000 + Math.floor(Math.random() * 1000);
const base = 'http://127.0.0.1:' + port + '/';
const server = spawn('php', ['-d', 'sendmail_path=/usr/bin/true', '-S', '127.0.0.1:' + port, '-t', path.join(root, 'public_html'), path.join(root, 'public_html/index.php')],
    {env:{...process.env, PFA_STORAGE:storage}, stdio:['ignore','ignore','pipe']});
let serverLog = '';
server.stderr.on('data', chunk => { serverLog += chunk; });

let cookie = '', csrf = '';
async function page() {
    const response = await fetch(base, {headers:{cookie}});
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const html = await response.text();
    csrf = (html.match(/name="csrf" content="([^"]+)"/) || [])[1] || '';
    return html;
}
async function api(action, payload, params = {}) {
    const url = base + '?' + new URLSearchParams({api:action, ...params});
    const response = await fetch(url, payload === undefined ? {headers:{cookie}} : {method:'POST', headers:{cookie, 'X-CSRF-Token':csrf, 'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const body = await response.json().catch(() => ({error:'non-JSON response ' + response.status}));
    return {status:response.status, ...body};
}
const ok = async (action, payload, params) => {
    const result = await api(action, payload, params);
    assert.ok(!result.error, action + ': ' + result.error);
    return result;
};

(async () => {
    for (let i = 0; i < 50; i++) { try { await fetch(base); break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
    await page();
    // Install on SQLite, then log in.
    await ok('setup', {driver:'sqlite', name:'POPESCU ION PFA', password:'parola-foarte-lunga-1', taxid:'RO12345678', address:'Str. Florilor 7', city:'Cluj-Napoca', county:'CJ', iban:'RO49AAAA1B31007593840000', vat_payer:'Nu'});
    await page();
    const wrong = await api('login', {password:'gresita-dar-lunga'});
    assert.ok(wrong.error, 'wrong password is refused');
    await ok('login', {password:'parola-foarte-lunga-1'});
    await page();
    assert.ok(csrf, 'logged in page has a CSRF token');

    // Profile with special VAT code and sender address.
    await ok('profile', {name:'POPESCU ION PFA', taxid:'12345678', address:'Str. Florilor 7', city:'Cluj-Napoca', county:'CJ', iban:'RO49AAAA1B31007593840000', vat_payer:'Nu', vat:'RO12345678', vat_since:'2026-01-01', due_days:'14', notification_email:'ion@exemplu.ro', mail_from:'facturi@exemplu.ro'});
    const bad = await api('profile', {name:'X', mail_from:'nu-e-email'});
    assert.match(bad.error, /expeditorului/);

    // Client, invoice draft, issue.
    const client = (await ok('save', {kind:'clients', title:'Kunde GmbH', country:'DE', taxid:'HRB 12345', vat_code:'DE123456789', type:'Firmă', email:'ap@kunde.de', address:'Hauptstr. 5', city:'Berlin'})).record;
    const lines = [{title:'Mentenanță site · {luna}', title_en:'Website maintenance · {month}', unit:'lună', quantity:'1', price:'300', vat:'0'}];
    const header = {kind:'invoices', client:client.id, series:'WEB', currency:'EUR', rate:'4.9750', rate_date:'2026-11-14', rate_source:'BNR', language:'Engleză', date:'2026-11-15', due:'2026-11-29', iban:'RO49AAAA1B31007593840000', lines};
    let draft = (await ok('save', header)).record;
    const issued = (await ok('issue', {...header, id:draft.id, revision:draft.revision})).record;
    assert.equal(issued.title, 'WEB-1');
    assert.equal(issued.issuer.vat, 'RO12345678');
    // Not checked in VIES (no network here): no reverse charge; the regime is saved on the invoice.
    assert.equal(client.vies_status, 'neverificat');
    assert.equal(issued.vat_regime, 'exempt_310');
    assert.equal(issued.vies_at_issue.status, 'neverificat');

    // Plain save of an issued invoice is refused; amend keeps the number.
    assert.match((await api('save', {...header, id:issued.id, revision:issued.revision})).error, /Modifică factura|emisă/);
    const amended = (await ok('amend', {...header, id:issued.id, revision:issued.revision, lines:[{...lines[0], price:'350'}]})).record;
    assert.equal(amended.title, 'WEB-1');
    assert.equal(amended.total, '350.00');
    assert.equal(amended.amendments, 1);

    // e-Factura XML for an EU client without a valid VIES check: no reverse charge, the art. 310 mention.
    const xml = await (await fetch(base + '?api=efactura-xml&id=' + issued.id, {headers:{cookie}})).text();
    assert.doesNotMatch(xml, /<cbc:ID>AE<\/cbc:ID>/);
    assert.match(xml, /art\. 310/);
    assert.match(xml, /HRB12345/);
    // The VIES check needs the official service; refused for clients outside the EU.
    const usClient = (await ok('save', {kind:'clients', title:'US Inc', country:'US', taxid:'12-3456789', type:'Firmă'})).record;
    assert.equal(usClient.vies_status, 'nu se aplică');
    assert.match((await api('vies-check', {id:usClient.id})).error, /doar clienților din alte state UE/);
    // Mentions are settings; the vies_days threshold is validated.
    assert.match((await ok('mentions', {exempt_310:'Text test 310'})).mentions.exempt_310, /Text test 310/);
    assert.match((await api('mentions', {vies_days:'0'})).error, /zile/);
    await ok('mentions', {});
    // Tax tasks on the home page can be closed: their keys have a hyphen in the first part.
    for (const key of ['tax-cap:2026:abonament-sport', 'tax-cap-over:2026:sport', 'tax-ai:2026:plateste-abonamentele-pe-2027', 'tax-costs:2026', 'tax-cas:2026:12', 'tax-prefill:2026']) {
        await ok('todo', {key, done:true});
    }
    // D212 sheet: read, corrected, validated.
    const year = String(new Date().getFullYear());
    assert.equal((await ok('d212', undefined, {year})).d212.year, year);
    assert.equal((await ok('d212', {year, values:{caen:'6201', venit_brut:'1000'}})).d212.saved.caen, '6201');
    assert.match((await api('d212', {year, values:{caen:'62'}})).error, /CAEN/);
    assert.equal((await ok('d212', undefined, {year})).d212.saved.venit_brut, '1000.00');
    // Annual taxes: the assistant's state can be read; without an API key it does not start.
    assert.equal((await ok('tax-prefill-state')).job.status, '');
    assert.match((await api('tax-prefill', {})).error, /cheia API/);
    assert.equal((await ok('tax-prefill-state')).job.status, '');

    // E-mail (sendmail is /usr/bin/true): logged on the invoice.
    const html = '<article class="card invoice-paper inv">WEB-1</article>';
    const mailed = await ok('invoice-email', {id:issued.id, kind:'invoice', to:'ap@kunde.de', subject:'Invoice WEB-1', message:'Hello', pdf:false, html});
    assert.equal(mailed.record.emails.length, 1);
    assert.equal(mailed.record.emails[0].to, 'ap@kunde.de');
    assert.match((await api('invoice-email', {id:issued.id, to:'x', subject:'s', message:'m', html})).error, /adrese de e-mail/);

    // Recurring: activate, check it is exposed in data.
    await ok('recurring', {id:issued.id, active:true, day:5});
    let data = await ok('data');
    assert.equal(data.recurring[issued.id].day, 5);
    assert.ok(data.recurring[issued.id].last >= '2026-11');   // later months once the draft of the current month was created

    // Fixed asset counts in the summary of its year.
    await ok('save', {kind:'assets', title:'Laptop', date:new Date().getFullYear() + '-01-10', amount:'3600', life:'36'});
    data = await ok('data');
    assert.equal(data.summary.depreciation, '1100.00', '11 months of 100 lei in the first year');
    assert.match((await api('save', {kind:'assets', title:'X', date:'2026-01-01', amount:'100', life:'3'})).error, /luni/);

    // Logo: a 1x1 PNG.
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    assert.equal((await ok('logo', {mode:'image', image:png})).logo.mode, 'image');
    assert.match((await api('logo', {mode:'image', image:'data:image/png;base64,AAAA'})).error, /PNG/);

    // Storno locks further amendments.
    const stornoDraft = (await ok('storno', {id:issued.id, revision:mailed.record.revision})).record;
    assert.equal(stornoDraft.status, 'Ciornă');
    assert.equal(stornoDraft.correction, issued.title);
    assert.equal(Number(stornoDraft.lines[0].price), -Number(mailed.record.lines[0].price), 'same lines, in minus');
    assert.equal(Number(stornoDraft.rate), 4.975, 'foreign currency: the original rate, so the lei cancel exactly');
    assert.equal(stornoDraft.rate_date, '2026-11-14');
    assert.equal((await ok('storno', {id:issued.id, revision:mailed.record.revision})).record.id, stornoDraft.id, 'asking again reopens the same draft');
    data = await ok('data');
    const current = data.rows.find(row => row.id === issued.id);
    assert.match((await api('amend', {...header, id:issued.id, revision:current.revision})).error, /storno/);
    // Accountant package: a real ZIP over HTTP.
    const zip = await fetch(base + '?api=export&period=2026-11', {headers:{cookie}});
    assert.equal(zip.headers.get('content-type'), 'application/zip');
    const bytes = Buffer.from(await zip.arrayBuffer());
    assert.equal(bytes.subarray(0, 2).toString(), 'PK');
    assert.ok(bytes.includes(Buffer.from('facturi-emise.csv')));
    assert.match((await api('export', undefined, {period:'nope'})).error, /luna sau anul/);

    // The cron job runs cleanly on the same database (recurring drafts, monthly summary via the fake sendmail).
    const {execFileSync} = require('node:child_process');
    execFileSync('php', ['-d', 'sendmail_path=/usr/bin/true', path.join(root, 'src/cron.php')], {env:{...process.env, PFA_STORAGE:storage}, stdio:'pipe'});
    data = await ok('data');
    assert.ok(data.lastCron, 'cron records its last run');

    // Documents: the template's answers are stored, and the signed copy is marked as such.
    const loan = {kind:'documents', title:'Comodat', type:'Comodat auto', date:'2026-12-01', body:'# Contract\nă'.padEnd(20000, 'ă'), details:{owner:'Popescu Maria', number:'1'}, custom:'0'};
    const contract = (await ok('save', loan)).record;
    assert.equal(contract.details.owner, 'Popescu Maria');
    assert.match((await api('save', {...loan, details:{owner:['x']}})).error, /dimensiunea/);
    assert.match((await api('save', {...loan, body:'ă'.repeat(29900)})).error, /prea lung/);
    const signed = new FormData();
    for (const [key, value] of Object.entries({id:contract.id, revision:contract.revision, signed:'1'})) signed.set(key, value);
    signed.set('file', new Blob([Buffer.from(png.split(',')[1], 'base64')]), 'semnat.png');
    const uploaded = await (await fetch(base + '?api=attach', {method:'POST', headers:{cookie, 'X-CSRF-Token':csrf}, body:signed})).json();
    assert.equal(uploaded.record.attachments[0].signed, true);
    const edited = (await ok('save', {...loan, id:contract.id, revision:uploaded.record.revision, title:'Comodat 2'})).record;
    assert.equal(edited.attachments.length, 1, 'editing keeps the signed copy');
    assert.equal((await fetch(base + '?api=file&record=' + contract.id + '&id=' + edited.attachments[0].id, {headers:{cookie}})).headers.get('content-type'), 'image/png');
    // A HEIC photo from an iPhone (64 px): JPEG when the server's Imagick reads HEIC, otherwise a clear message.
    const heic = new FormData();
    for (const [key, value] of Object.entries({id:contract.id, revision:edited.revision})) heic.set(key, value);
    heic.set('file', new Blob([Buffer.from('AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAACB21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAABhaWluZgAAAAAAAwAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAClpbmZlAgAAAQADAABtaW1lAGFwcGxpY2F0aW9uL3JkZit4bWwAAAAAKGlyZWYAAAAAAAAADmNkc2MAAgABAAEAAAAOY2RzYwADAAEAAQAAAOVpcHJwAAAAxGlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcGh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAIkIBAQNwAAADALAAAAMAAAMAHqAUIEHBj4h7kWVTcCAgYAiiAAEACUQBwGFyyEBTJAAAABlpcG1hAAAAAAAAAAEAAQaBAgMFhoQAAAA6aWxvYwAAAABEAAADAAEAAAABAAAFNQAABHkAAgAAAAEAAAI7AAABIAADAAAAAQAAA1sAAAHaAAAAAW1kYXQAAAAAAAAHgwAAAAZFeGlmAABNTQAqAAAACAAKAQYAAwAAAAEAAgAAARIAAwAAAAEAAQAAARoABQAAAAEAAACGARsABQAAAAEAAACOASgAAwAAAAEAAgAAATEAAgAAACEAAACWATIAAgAAABQAAAC4AUIABAAAAAEAAAQAAUMABAAAAAEAAAQAh2kABAAAAAEAAADMAAAAAAAAAEgAAAABAAAASAAAAAFBZG9iZSBQaG90b3Nob3AgMjQuMCAoTWFjaW50b3NoKQAAMjAyNDowNToyMyAxNjozMDowOAAABJAEAAIAAAAUAAABAqABAAMAAAABAAEAAKACAAQAAAABAAAXgKADAAQAAAABAAAXgAAAAAAyMDI0OjAxOjI2IDIxOjEwOjMyADx4OnhtcG1ldGEgeG1sbnM6eD0iYWRvYmU6bnM6bWV0YS8iIHg6eG1wdGs9IlhNUCBDb3JlIDYuMC4wIj4KICAgPHJkZjpSREYgeG1sbnM6cmRmPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5LzAyLzIyLXJkZi1zeW50YXgtbnMjIj4KICAgICAgPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIKICAgICAgICAgICAgeG1sbnM6eG1wPSJodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvIj4KICAgICAgICAgPHhtcDpDcmVhdGVEYXRlPjIwMjQtMDEtMjZUMjE6MTA6MzI8L3htcDpDcmVhdGVEYXRlPgogICAgICAgICA8eG1wOkNyZWF0b3JUb29sPkFkb2JlIFBob3Rvc2hvcCAyNC4wIChNYWNpbnRvc2gpPC94bXA6Q3JlYXRvclRvb2w+CiAgICAgICAgIDx4bXA6TW9kaWZ5RGF0ZT4yMDI0LTA1LTIzVDE2OjMwOjA4PC94bXA6TW9kaWZ5RGF0ZT4KICAgICAgPC9yZGY6RGVzY3JpcHRpb24+CiAgIDwvcmRmOlJERj4KPC94OnhtcG1ldGE+CgAABHUoAa+hUnQaXjHqgtIZYTpN4WSim1rWd+Ln72/GNo3XFGqgWtB0QcNVycecTr5A3rq48Pbf/qacpD3t82ghqVaqqJggdj/BxK41RVcYE1+XVYAVB7jL0se9JSFEWWv1axmJ9BRIwylxDTR5oRF09Dgh/oq/5GNUAXWfIRkjtoXoTqVAOl113GuI0vIn5QmTUwLaVGOb1bWdPfr+plC6MfmUQqbewuXuiZoFXWZ1j/HEeLXlL5R/vCsovDHLbHkCexzwTckVFglO1epaECa6so5AQHeRcUjy5dw0Pauk0UgcKB72uyCbwnyWzSp96XCII8HkS/O5WvIw+RlPXGbzk4jY5ZmI+bNWpgkkfpgabcxlkdRme/36WzARVnfTXqS8sS/BoDx+k8wte++bVpj2feF6aLXQMHautWZR/fOT7vlavN6XdkUZH3HgO7jtILCCt72qcFoKDbdY3MwrqbvEPqefXQy3oyCrM0i+OWIe/sriOGC3T+q2Rg+wybPFqH41587+Je+j7q5jN2Qx/0Rk+OqqQzs+I5MGeT1QTCtwg5IUnbQ9ykyEY8VOn0je0q9OMeeQHdYdq1PbbEGjk8xmPCoyCUVwvNnDLmyOrBJNsEMW6rHI5qI1VRd2zRUyQK2yWQZb+VpeO9R3i5bLCarc0Gau3Qui6a5U9HKZqZ+0oKujU6vep0m0jGy+Jc+de3y4VTCIa0G2fYF2xboymdvRGChZlDBpyarwOwaczgkRcUl9C/mTxMNBroZcREBFRGl8BcAglUOMsX//3F9N/97oVb2Zhz75b/QzcWR2UQtO635d8narRHoIqepvGRto5KUD8VdNSSXQnplkWqxVrvHs+GSjvisT129xGMjrObttnix/d3fbNoh9GEwDBgI5WyjKrp76H8uYiAYFafVb1QH8oRJXxt2b22E4GOaRU5/5eJzbMamdosHixld8b441sP88gZ1jKPxEQAUAAV2iWoifDAG2NDpzuZDdYM6/+7/pbPFKzH9nWVDjC2zPpDricYohIo997bBnzMs2C7VLXkOm+aMtlQ/AaVk+TWr2Sl5J1+CX1AdK2wwGqr/PoHfX5mOv9JNlDztmQM9z/wa5jGwUTZAlt6zHOJgh2Xxw6vrS52/2f56pRZLHcrowktuYfnlO6bF0/F1V5W+Shhs5EZGTBufiiL/QZq3BJtRKBRPzJ5zM2HR1+9pSAYZ95+saGiCv9fnuVIxy46yoWtOn5FCXGqzJ28GgGzLZxDGaerEq0U+QORyH0yTVgXZj/OQyvHhqxXj0jjdwvUc5326cRaU9GvJUCGF/cS1X6Z5Uyhn1BGBK3YCbIRB4TFm76/U50jssQ7FcX7W1VyrnfeKQ11CNaKiaixScsHyjQDo4vyYS9uYgaaPxMkRjHFMynGhleFXcn2nOrJwsYab7DgkJEqqC3UVSUH4CQnAPBz2MHZEKMILUESo+qwRsCcZv4l3HO/YgYvXVwp3o4FP3p3jj1bjg7p7VfkbOoMwMmdk48+1lunK79GPzBv+A', 'base64')]), 'IMG_0001.HEIC');
    const photo = await (await fetch(base + '?api=attach', {method:'POST', headers:{cookie, 'X-CSRF-Token':csrf}, body:heic})).json();
    if (photo.record) assert.deepEqual([photo.record.attachments[1].name, photo.record.attachments[1].mime], ['IMG_0001.jpg', 'image/jpeg']);
    else assert.match(photo.error, /HEIC și nu am putut-o converti/);

    // Time tracking: the shared report opens without a login and closes when sharing stops.
    const project = (await ok('time-project', {title:'Magazin', client:client.id, rate:'40', currency:'EUR', language:'Engleză', show_invoices:'1', show_requests:'1'})).record;
    await ok('time-start', {project:project.id, title:'Coș'});
    await ok('time-save', {project:project.id, title:'Design', date:'2026-12-01', duration:'1:30', billable:'1'});
    const share = (await ok('time-share', {id:project.id, mode:'on'})).record.share;
    const visit = suffix => fetch(base + 'report/' + share + suffix.replace('&', '?'));
    assert.match(await (await fetch(base + '?report=' + share)).text(), /id="report"/, 'links sent before still work');
    const opened = await visit('');
    assert.equal(opened.status, 200);
    assert.equal(opened.headers.get('set-cookie'), null, 'the client gets no session');
    assert.match(opened.headers.get('x-robots-tag'), /noindex/);
    assert.match(opened.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(await opened.text(), /<html lang="en">/);
    assert.match(await (await visit('&lang=ro')).text(), /<html lang="en">/, 'the language is fixed unless switching is allowed');
    assert.equal((await visit('&lang[]=x')).status, 200);
    const report = await (await visit('&format=json')).json();
    assert.equal(report.entries.length, 2);
    assert.ok(report.entries.some(entry => entry.started > 0), 'the running timer is live');
    assert.ok(report.invoices.some(invoice => invoice.title === 'WEB-1' && invoice.status === 'overdue'));
    assert.ok(!JSON.stringify(report).includes('RO49AAAA'), 'no bank details');
    // The client asks for more from the report: no session, no CSRF token, the link is the key.
    assert.deepEqual(report.requests, {email:'ap@kunde.de', services:[]}, 'request buttons with the client\'s e-mail, without catalog services');
    const ask = (body, address = base + 'report/' + share) => fetch(address, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const asked = await ask({type:'call', message:'Can we talk on Monday?', email:'ana@client.de', name:'Ana', shown:6000});
    assert.equal(asked.status, 200);
    assert.equal(asked.headers.get('set-cookie'), null);
    assert.deepEqual(await asked.json(), {ok:true});
    assert.deepEqual(await (await ask({type:'call', message:'Hi', email:'x', shown:6000})).json(), {error:'invalid'});
    assert.equal((await ask({type:'call', message:'Can we talk?', email:'a@b.de', shown:6000}, base + 'report/' + '0'.repeat(40))).status, 404);
    const stored = (await (await fetch(base + '?api=data', {headers:{cookie}})).json()).rows.filter(row => row.kind === 'requests');
    assert.equal(stored.length, 1);
    assert.equal(stored[0].email, 'ana@client.de');
    assert.match((await fetch(base + '?api=data&report=' + share)).headers.get('content-type'), /^text\/html/, 'a token opens nothing but the report');
    const shared = (await ok('data')).rows.find(row => row.id === project.id);
    await ok('time-project', {...shared, language_switch:'1', show_amounts:'', show_budget:'', archived:''});
    assert.match(await (await visit('&lang=ro')).text(), /<html lang="ro">.*Raport de ore/);
    await ok('time-share', {id:project.id, mode:'off'});
    assert.equal((await visit('&format=json')).status, 404);

    // Theme: saved on the server and already in the page, also before login. The version is for the footer.
    assert.equal((await ok('data')).theme, 'salvie');
    await ok('theme', {theme:'lavanda'});
    assert.match((await api('theme', {theme:'"><script>'})).error, /temă/);
    assert.ok((await api('theme', {theme:['roz']})).error);
    const themed = await ok('data');
    assert.equal(themed.theme, 'lavanda');
    assert.match(themed.app.version, /^\d+\.\d+\.\d+$/);
    assert.match(themed.app.updated, /^\d{4}-\d{2}-\d{2}$/);
    const css = fs.readFileSync(path.join(root, 'public_html/assets/app.css'), 'utf8');
    for (const key of Object.keys(themed.themes)) assert.ok(css.includes('[data-theme=' + key + ']'), 'no colours for ' + key);
    assert.match(await page(), /data-theme="lavanda"/);
    // Interface language: Romanian until chosen; the page then loads the translations and the assistant writes in it.
    assert.equal(themed.language, 'ro');
    assert.deepEqual(Object.keys(themed.languages), ['ro','en','es']);
    assert.match(await page(), /<html lang="ro"/);
    assert.match((await api('language', {language:'de'})).error, /limbă/);
    await ok('language', {language:'en'});
    assert.equal((await ok('data')).language, 'en');
    const english = await page();
    assert.match(english, /<html lang="en"/);
    assert.match(english, /assets\/i18n\.js\?v=/);
    assert.match(english, /<title>Contur · PFA bookkeeping<\/title>/);
    await ok('language', {language:'ro'});
    assert.match(await page(), /<html lang="ro"/);
    assert.match(await (await fetch(base)).text(), /data-theme="lavanda"[\s\S]*data-state="login"/);
    // Pathnames: every page address opens the app, with absolute asset links; old addresses are redirected.
    const open = (address, options = {}) => fetch(base + address, {headers:{cookie}, redirect:'manual', ...options});
    for (const address of ['', 'invoices', 'invoices/new', 'invoices/' + issued.id + '?edit=1', 'vat/2026-11']) {
        const response = await open(address), html = await response.text();
        assert.equal(response.status, 200, address);
        assert.ok(html.includes('src="/assets/app.js?') && html.includes('data-base="/"'), address);
        for (const [, icon] of html.matchAll(/<link rel="[^"]*icon" href="\/([^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, 'public_html', icon)), icon);
    }
    for (const address of ['robots.txt', 'assets/lipsa.js', 'invoices/a/b', 'report/a/b']) assert.equal((await open(address)).status, 404, address);
    const moved = async address => { const response = await open(address); return [response.status, response.headers.get('location')]; };
    assert.deepEqual(await moved('?page=invoices&id=' + issued.id + '&remind=1'), [302, '/invoices/' + issued.id + '?remind=1']);
    assert.deepEqual(await moved('?page=home'), [302, '/']);
    assert.equal((await open('?page=//evil.com')).headers.get('location'), null);
    const callback = (await (await open('invoices/new?api=data')).json()).efactura.redirectUri;
    assert.equal(callback, base + '?api=efactura-callback', 'the ANAF callback does not depend on the open page');
    assert.equal((await fetch(base + 'report/' + 'a'.repeat(40))).status, 404);
    // CSRF is enforced.
    const forged = await fetch(base + '?api=save', {method:'POST', headers:{cookie, 'Content-Type':'application/json', 'X-CSRF-Token':'gresit'}, body:'{"kind":"clients","title":"X"}'});
    assert.equal(forged.status, 403);
    // Storno issued (last: WEB-1 is cancelled from here on), it cancels the invoice; a second storno or a storno of the storno is refused.
    const stornoIssued = (await ok('issue', {...header, ...stornoDraft, id:stornoDraft.id, revision:stornoDraft.revision})).record;
    assert.ok(Number(stornoIssued.total) < 0 && Math.abs(Number(stornoIssued.ron) + Number(current.ron)) < .01, 'lei cancel: ' + stornoIssued.ron + ' vs ' + current.ron);
    assert.match((await api('storno', {id:issued.id, revision:(await ok('data')).rows.find(row => row.id === issued.id).revision})).error, /deja stornată prin WEB-/);
    assert.match((await api('storno', {id:stornoIssued.id, revision:stornoIssued.revision})).error, /storno nu se mai stornează/);

    console.log('HTTP end-to-end test passed.');
})().catch(error => {
    console.error(error.message);
    if (serverLog.trim()) console.error(serverLog.split('\n').filter(line => !/Accepted|Closing|\[200\]|\[302\]/.test(line)).slice(-15).join('\n'));
    process.exitCode = 1;
}).finally(() => {
    server.kill();
    fs.rmSync(storage, {recursive:true, force:true});
});
