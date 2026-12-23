'use strict';
// Interface translations: the dictionaries are valid and the translation layer (assets/i18n.js) handles
// exact texts, templates, icons, counts, joined texts and does not cut Romanian sentences it does not know.
// Usage: node tests/i18n.cjs

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'public_html/assets/i18n.js'), 'utf8');
const placeholders = text => (text.match(/\{\d+\}/g) || []).sort().join();

for (const lang of ['en','es']) {
    const dictionary = JSON.parse(fs.readFileSync(path.join(root, 'public_html/assets/i18n/' + lang + '.json'), 'utf8'));
    assert.ok(Object.keys(dictionary).length > 3000, lang + ' has the whole interface');
    for (const [key, value] of Object.entries(dictionary)) {
        assert.equal(typeof value, 'string', key);
        assert.ok(value.trim(), 'empty translation for ' + key);
        assert.equal(placeholders(value), placeholders(key), lang + ': the values of “' + key + '” are kept');
    }
}

// The layer with a small dictionary, outside the browser.
async function layer(lang, dictionary) {
    const context = {
        document: {documentElement:{lang, dataset:{}}, body:{dataset:{base:'/'}}, createTreeWalker:() => ({nextNode:() => null})},
        NodeFilter:{}, MutationObserver:class { observe() {} },
        fetch: async () => ({ok:true, json:async () => dictionary}),
    };
    vm.createContext(context);
    vm.runInContext(source + ';globalThis.layer = {i18n:conturI18n, t:conturI18n.t, uiLang:conturI18n.lang, uiLocale:conturI18n.locale};', context);
    await context.layer.i18n.ready;
    return context.layer;
}

(async () => {
    const {i18n, t, uiLang, uiLocale} = await layer('en', {
        'Facturi': 'Invoices',
        'Salvează': 'Save',
        '🩺 Abonament medical': '🩺 Medical subscription',
        'Ai {0} facturi neîncasate de la {1}': 'You have {0} unpaid invoices from {1}',
        '{0} în {1}': '{0} in {1}',
        'Marchează ca făcut: {0}': 'Mark as done: {0}',
        'achiziții fără document': 'purchases without a document',
        '−{0} de plătit': '−{0} to pay',
        '· actualizată la {0}': '· updated on {0}',
        'Câmpurile marcate sunt obligatorii.{0}': 'Fields marked are required.{0}',
    });
    assert.equal(uiLang, 'en');
    assert.equal(uiLocale, 'en-GB');
    assert.equal(i18n.translate('Facturi'), 'Invoices');
    assert.equal(i18n.translate('  Facturi \n'), 'Invoices', 'spaces around do not matter');
    assert.equal(t('  Salvează '), '  Save ', 't() keeps the spaces around');
    assert.equal(i18n.translate('Ai 3 facturi neîncasate de la Kunde GmbH'), 'You have 3 unpaid invoices from Kunde GmbH');
    assert.equal(i18n.translate('Marchează ca făcut: 🩺 Abonament medical'), 'Mark as done: 🩺 Medical subscription', 'a known text inside a template is translated too');
    assert.equal(i18n.translate('Abonament medical'), 'Medical subscription', 'the same text without its icon');
    assert.equal(i18n.translate('2 achiziții fără document'), '2 purchases without a document', 'a count before a known text');
    assert.equal(i18n.translate('−60,00 de plătit'), '−60,00 to pay', 'a value glued to the first word');
    assert.equal(i18n.translate('Contur · versiunea 1.2.3 · actualizată la 01.12.2026'), 'Contur · versiunea 1.2.3 · updated on 01.12.2026', 'texts joined with ·');
    assert.equal(i18n.translate('Facturi →'), 'Invoices →', 'an arrow after a known text');
    assert.equal(i18n.translate('Câmpurile marcate sunt obligatorii.'), 'Fields marked are required.', 'an empty value');
    assert.equal(i18n.translate('Facturi, Salvează'), 'Invoices, Save', 'a list of known texts');
    assert.equal(i18n.translate('Facturi, ceva necunoscut'), null, 'a list is translated only whole');
    // A short template does not cut a Romanian sentence it does not know.
    assert.equal(i18n.translate('Pune actele într-un dosar și păstrează-le în ordinea datei'), null);
    assert.equal(i18n.translate('Kunde GmbH'), null, 'names stay as they are');
    assert.equal(i18n.translate('12,50'), null, 'numbers stay as they are');

    const romanian = await layer('ro', {});
    assert.equal(romanian.uiLang, 'ro');
    assert.equal(romanian.t('Salvează'), 'Salvează', 'in Romanian nothing changes');
    const other = await layer('de', {});
    assert.equal(other.uiLang, 'ro', 'an unknown language falls back to Romanian');

    // Every page script and the server know the same languages.
    const languages = fs.readFileSync(path.join(root, 'src/catalog.php'), 'utf8').match(/const LANGUAGES = \[(.*?)\];/)[1];
    for (const lang of ['ro','en','es']) assert.ok(languages.includes("'" + lang + "'"), lang + ' is offered in Settings');
    console.log('i18n tests passed.');
})().catch(error => { console.error(error); process.exit(1); });
