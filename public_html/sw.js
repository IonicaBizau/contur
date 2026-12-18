'use strict';
// Contur service worker: makes the app installable on a phone and, without internet, opens a page with the business card
// (the details saved by the app the last time it was opened). Data is never cached: every request goes to the server as usual.
const CACHE = 'contur-offline-2';
const scope = self.registration.scope;
const OFFLINE = new URL('assets/offline.html', scope).href;
const FILES = [OFFLINE, new URL('assets/offline.js', scope).href, new URL('assets/app.css', scope).href, new URL('assets/icon.svg', scope).href];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
    event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.mode === 'navigate') {
        // Shown at the address that was asked for (e.g. /card): <base> keeps its styles and script pointing at assets/.
        event.respondWith(fetch(request).catch(async () => {
            const page = await caches.match(OFFLINE);
            const html = (await page.text()).replace('<head>', '<head><base href="' + new URL('assets/', scope).href + '">');
            return new Response(html, {headers:{'Content-Type':'text/html; charset=utf-8'}});
        }));
    } else if (FILES.includes(request.url)) {
        event.respondWith(fetch(request).catch(() => caches.match(request.url)));
    }
});
