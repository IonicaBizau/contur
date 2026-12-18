'use strict';
// Installable app and the business card without internet: the manifest, then in headless Chrome the service worker
// is installed, the network is cut, and an app page shows the card saved on the phone.
// Usage: node tests/offline-browser.cjs   (skips when Chrome is not installed)

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(fs.existsSync);
if (!chrome) { console.log('Chrome not found, skipping offline test.'); process.exit(0); }
const root = path.join(__dirname, '..', 'public_html');

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.start_url, './');
assert.deepEqual(manifest.shortcuts.map(item => item.url), ['card', 'trips', 'purchases/new?bon=1', 'invoices/new']);
for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, icon.src)), icon.src);

// Like Apache with the .htaccess: real files as they are, every other address is the app page. Here the "app page"
// only saves a card in localStorage and registers the service worker, as app.js does.
const page = `<!doctype html><meta charset="utf-8"><title>Contur</title><body>app<script src="/test-setup.js"></script>`;
const setup = `localStorage.setItem('contur-card', JSON.stringify({name:'Popescu PFA', theme:'roz', fields:[{label:'CUI', value:'45123456'}, {label:'IBAN', value:'RO49AAAA1B31007593840000'}]}));
navigator.serviceWorker.register('/sw.js', {scope:'/'});`;
const types = {'.js':'text/javascript', '.css':'text/css', '.html':'text/html; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.webmanifest':'application/manifest+json'};
const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://x').pathname;
    if (url === '/test-setup.js') { response.setHeader('Content-Type', 'text/javascript'); return response.end(setup); }
    const file = path.join(root, path.normalize(url).replace(/^(\.\.[/\\])+/, ''));
    if (url !== '/' && fs.existsSync(file) && fs.statSync(file).isFile()) { response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); return response.end(fs.readFileSync(file)); }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(page);
});

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/';
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'contur-offline-'));
    const browser = spawn(chrome, ['--headless', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], {stdio:['ignore', 'ignore', 'pipe']});
    const endpoint = await new Promise((resolve, reject) => {
        let text = '';
        browser.stderr.on('data', chunk => { text += chunk; const match = text.match(/ws:\/\/[^\s]+/); if (match) resolve(match[0]); });
        setTimeout(() => reject(new Error('Chrome did not start')), 20000);
    });
    const targets = await (await fetch(endpoint.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json'))).json();
    const socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve));
    let id = 0;
    const send = (method, params = {}) => new Promise(resolve => {
        const call = ++id;
        const listen = event => { const message = JSON.parse(event.data); if (message.id === call) { socket.removeEventListener('message', listen); resolve(message.result); } };
        socket.addEventListener('message', listen);
        socket.send(JSON.stringify({id:call, method, params}));
    });
    const evaluate = async expression => (await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true})).result.value;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    try {
        await send('Page.enable');
        await send('Network.enable');
        await send('Page.navigate', {url:base});
        let ready = false;
        for (let i = 0; i < 100 && !ready; i++) { await wait(100); ready = await evaluate("navigator.serviceWorker && navigator.serviceWorker.ready.then(r => Boolean(r.active)).catch(() => false)"); }
        assert.ok(ready, 'the service worker is active');
        assert.equal(await evaluate("caches.keys().then(keys => keys.join(','))"), 'contur-offline-2');

        // Online, pages still come from the server.
        await send('Page.navigate', {url:base + 'invoices'});
        await wait(500);
        assert.equal(await evaluate('document.body.textContent'), 'app');

        // No connection (the server is gone): an app page shows the saved card, in the saved theme.
        server.close();
        server.closeAllConnections();
        await send('Page.navigate', {url:base + 'card'});
        let text = '';
        for (let i = 0; i < 50 && !/45123456/.test(text); i++) { await wait(100); text = await evaluate("document.body ? document.body.innerText : ''"); }
        assert.match(text, /Fără conexiune la internet/);
        assert.match(text, /Popescu PFA/);
        assert.match(text, /RO49 AAAA 1B31 0075 9384 0000/);
        assert.equal(await evaluate('document.documentElement.dataset.theme'), 'roz');
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.business-card')).backgroundImage.startsWith('linear-gradient')"), true, 'styles cached');
        console.log('Offline test passed.');
    } finally {
        socket.close();
        browser.kill();
        server.close();
        server.closeAllConnections();
        await wait(300);
        fs.rmSync(profile, {recursive:true, force:true, maxRetries:5, retryDelay:200});
    }
})().catch(error => { console.error(error); process.exit(1); });
