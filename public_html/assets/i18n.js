'use strict';
// The interface in English or Spanish. The pages are written in Romanian; this layer translates what is shown,
// right after it reaches the page (before it is painted), from assets/i18n/<lang>.json:
//   "Romanian text": "translation"           exact text of an element, or of a placeholder, title or label
//   "Ai {0} facturi": "You have {0} invoices"  a template: {n} is a value filled in by the page, kept as it is
// Saved data (categories, statuses, notes) stays Romanian; only how it is shown changes. Invoices, documents and
// client reports keep their own language: anything inside translate="no" is left alone.

globalThis.conturI18n = (() => {
    const uiLang = ['en','es'].includes(document.documentElement.lang) ? document.documentElement.lang : 'ro';
    const uiLocale = {ro:'ro-RO', en:'en-GB', es:'es-ES'}[uiLang];
    const exact = new Map(), byWord = new Map(), loose = [], cache = new Map(), written = new WeakMap();
    const ATTRIBUTES = ['placeholder','title','aria-label','alt'];
    const SKIP = new Set(['SCRIPT','STYLE','TEXTAREA','CODE','PRE','svg']);
    const norm = text => String(text).replace(/\s+/g,' ').trim();
    const firstWord = text => (text.match(/^[^\s{]+/) || [''])[0];
    // Romanian words that a name, a number or an English or Spanish text would not have: a value with them is a sentence still to translate.
    const ROMANIAN = /[ăâîșțĂÂÎȘȚ]|(^|\s)(și|sau|pentru|din|cu|pe|nu|ai|să|mai)(\s|$)/u;
    const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

    function add(key, value) {
        key = norm(key);
        if (!/\{\d+\}/.test(key)) { if (!exact.has(key)) exact.set(key, value); return; }
        const parts = key.split(/\{(\d+)\}/), order = [];
        let source = '^';
        parts.forEach((part, i) => {
            // A value may be empty: a part of the page that shows nothing in this case.
            if (i % 2) { order.push(Number(part)); source += '(.*?)'; } else source += escape(part);
        });
        const template = {pattern:new RegExp(source + '$','su'), order, value, weight:parts.filter((part, i) => !(i % 2)).join('').trim().length};
        // Found by its first word only when that word is whole (not glued to a value, as in "−{0} lei").
        const word = /^[^\s{]+\s/.test(key) ? firstWord(key) : '';
        if (word) { if (!byWord.has(word)) byWord.set(word,[]); byWord.get(word).push(template); } else loose.push(template);
    }
    function load(dictionary) {
        // "🩺 Medical" or "· updated on {0}" is also shown without its icon or separator.
        const lead = /^[^\p{L}\p{N}„"({]+(?=[\p{L}{])/u;
        for (const [key, value] of Object.entries(dictionary)) {
            if (typeof value !== 'string' || !value) continue;
            add(key, value);
            if (lead.test(key)) add(key.replace(lead,''), value.replace(lead,''));
        }
        for (const list of [...byWord.values(), loose]) list.sort((a,b) => b.weight - a.weight);
    }

    // A template fits when its own words are most of the text, or when what fills it is a number, a date or
    // another known text; otherwise a short template such as "{0} în {1}" would cut a sentence it does not know.
    function fill(core, depth) {
        for (const template of [...(byWord.get(firstWord(core)) || []), ...loose]) {
            const match = template.pattern.exec(core);
            if (!match) continue;
            const values = {}, known = {};
            template.order.forEach((index, i) => { values[index] = match[i + 1]; });
            for (const [index, value] of Object.entries(values)) known[index] = /\p{L}{2}/u.test(value) ? translate(value, depth + 1) : value;
            if (template.weight < core.length * 0.4 && Object.entries(known).some(([index, value]) => value === null && ROMANIAN.test(values[index]))) continue;
            return template.value.replace(/\{(\d+)\}/g, (all, index) => known[index] ?? values[index] ?? '');
        }
        return null;
    }
    // Texts joined by the page: "A · B", an arrow or an icon around a known text.
    function pieces(core, depth) {
        if (core.includes(' · ')) {
            const parts = core.split(' · '), done = parts.map(part => translate(part, depth + 1));
            if (done.some(part => part !== null)) return done.map((part, i) => part ?? parts[i]).join(' · ');
        }
        if (core.includes(', ') && depth < 2) {
            const parts = core.split(', '), done = parts.map(part => translate(part, depth + 1));
            if (done.every(part => part !== null)) return done.map((part, i) => part ?? parts[i]).join(', ');
        }
        // "3 facturi neîncasate": a count before a known text.
        const counted = core.match(/^([−+-]?[\d.,]+)\s+(.+)$/su);
        if (counted) {
            const rest = translate(counted[2], depth + 1);
            if (rest !== null) return counted[1] + ' ' + rest;
        }
        const peeled = core.match(/^([^\p{L}\p{N}„"(]*)(.*?)([\s→←↗✓…:.!?)·]*)$/su);
        if (peeled && (peeled[1] || peeled[3]) && peeled[2]) {
            const inner = translate(peeled[2], depth + 1);
            if (inner !== null) return peeled[1] + inner + peeled[3];
        }
        return null;
    }
    // The translation of a whole text, or null when there is none.
    function translate(text, depth = 0) {
        const core = norm(text);
        if (!core || !/\p{L}/u.test(core)) return null;
        if (exact.has(core)) return exact.get(core);
        if (depth > 3) return null;
        if (!depth && cache.has(core)) return cache.get(core);
        // A known text with an arrow or an icon added by the page wins over a template that would only fit around it.
        const bare = core.match(/^([^\p{L}\p{N}„"(]*)(.*?)([\s→←↗✓…:.!?·]*)$/su);
        const found = (bare && (bare[1] || bare[3]) && exact.has(bare[2]) ? bare[1] + exact.get(bare[2]) + bare[3] : null) ?? fill(core, depth) ?? pieces(core, depth);
        if (!depth) { if (cache.size > 5000) cache.clear(); cache.set(core, found); }
        return found;
    }
    // Keeps the spaces around a text, which the layout may rely on.
    function swap(text) {
        const found = translate(text);
        if (found === null) return null;
        return text.match(/^\s*/)[0] + found + text.match(/\s*$/)[0];
    }

    // Text inside these is not translated; their own placeholder, title or label still is.
    const skipped = element => SKIP.has(element.nodeName) || element.isContentEditable || element.closest('[translate="no"]');
    const kept = element => element.closest('[translate="no"]') || ['SCRIPT','STYLE'].includes(element.nodeName);
    function textNode(node) {
        if (written.get(node) === node.data) return;
        const parent = node.parentElement;
        if (!parent || skipped(parent)) return;
        const found = swap(node.data);
        if (found !== null && found !== node.data) { node.data = found; written.set(node, found); }
    }
    function attributes(element) {
        for (const name of ATTRIBUTES) {
            const value = element.getAttribute(name);
            if (!value) continue;
            const found = translate(value);
            if (found !== null && found !== value) element.setAttribute(name, found);
        }
        // An <input type="submit|button" value="…"> shows its value.
        if (element.nodeName === 'INPUT' && ['submit','button'].includes(element.type) && element.value) {
            const found = translate(element.value);
            if (found !== null) element.value = found;
        }
    }
    function walk(root) {
        if (root.nodeType === 3) { textNode(root); return; }
        if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
        if (root.nodeType === 1) { if (kept(root)) return; attributes(root); if (skipped(root)) return; }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
            acceptNode: node => node.nodeType === 1 && skipped(node) ? (kept(node) ? NodeFilter.FILTER_REJECT : (attributes(node), NodeFilter.FILTER_REJECT)) : NodeFilter.FILTER_ACCEPT
        });
        for (let node = walker.nextNode(); node; node = walker.nextNode()) node.nodeType === 3 ? textNode(node) : attributes(node);
    }

    let observer = null;
    const ready = uiLang === 'ro' ? Promise.resolve() : fetch((document.body?.dataset?.base || '/') + 'assets/i18n/' + uiLang + '.json?v=' + (document.documentElement.dataset.version || ''))
        .then(response => response.ok ? response.json() : {})
        .catch(() => ({}))
        .then(dictionary => {
            load(dictionary);
            walk(document.documentElement);
            observer = new MutationObserver(records => {
                for (const record of records) {
                    if (record.type === 'childList') record.addedNodes.forEach(walk);
                    else if (record.type === 'characterData') textNode(record.target);
                    else if (record.target.nodeType === 1 && !kept(record.target)) attributes(record.target);
                }
            });
            observer.observe(document.documentElement, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:ATTRIBUTES});
        });
    // For text that does not go through the page (window titles, the clipboard, files): translated when there is one.
    const t = text => uiLang === 'ro' ? text : (swap(String(text)) ?? text);
    return {lang:uiLang, locale:uiLocale, ready, t, translate:text => translate(text)};
})();
