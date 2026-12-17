'use strict';
// Opens an HTML page in headless Chrome from a small local server and returns the final DOM.
// The server answers every address with the same page, like the app, so pathnames can be tested.

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');

module.exports = async function dumpDom(chrome, html, budget) {
    const server = http.createServer((request, response) => { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(html); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'contur-chrome-'));
    // Chrome sometimes exits non-zero after printing the page, so the output is used either way.
    const dom = await new Promise(resolve => execFile(chrome, ['--headless', '--disable-gpu', '--user-data-dir=' + profile, '--virtual-time-budget=' + budget, '--dump-dom',
        'http://127.0.0.1:' + server.address().port + '/'], {encoding:'utf8', maxBuffer:64 * 1024 * 1024, timeout:90000}, (error, stdout) => resolve(String(stdout || ''))));
    server.close();
    server.closeAllConnections();
    fs.rmSync(profile, {recursive:true, force:true, maxRetries:5, retryDelay:200});
    return dom;
};
