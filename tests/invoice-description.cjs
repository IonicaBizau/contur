'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
    return {
        value:'', hidden:false, attributes:{}, listeners:{},
        addEventListener(type, handler) { this.listeners[type] = handler; },
        setAttribute(name, value) { this.attributes[name] = value; },
        removeAttribute(name) { delete this.attributes[name]; },
        dispatchEvent() {},
    };
}

const search = element();
const value = element();
const toggle = element();
const popup = element();
const empty = element();
const list = element();
list.id = 'results';
list.children = [];
Object.defineProperty(list, 'innerHTML', {
    set(html) {
        this.children = [...html.matchAll(/<li role="option" id="([^"]+)"/g)].map(match => ({
            id:match[1], classList:{add() {}, remove() {}}, scrollIntoView() {},
        }));
    },
});
const elements = {'[role=combobox]':search, '[type=hidden]':value, '.country-toggle':toggle,
    '.country-popup':popup, '[role=listbox]':list, '.country-empty':empty};
const picker = {
    dataset:{lookup:'products'}, isConnected:true,
    querySelector(selector) { return elements[selector]; },
    hasAttribute(name) { return name === 'data-free-text'; },
    addEventListener() {},
};
const context = vm.createContext({
    document: {
        body:{dataset:{state:'login',local:'true'}},
        querySelector(selector) {
            if (selector === '#app') return {addEventListener() {}};
            if (selector === 'meta[name="csrf"]') return {content:'test'};
            if (selector === '#auth') return {};
            return null;
        },
    },
    window:{addEventListener() {}}, URLSearchParams, setTimeout, clearTimeout,
    CustomEvent:class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    picker,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
vm.runInContext("api = async (_action, _payload, params) => ({options: params.q === 'unmatched' ? [] : [{id:'1',label:'Catalog item'}]}); bindLookup(picker)",context);

function key(key) {
    search.listeners.keydown({key, preventDefault() {}});
}
async function type(text) {
    search.value = text;
    search.listeners.input();
    await new Promise(resolve => setTimeout(resolve,220));
}

(async () => {
    await type('Catalog');
    key('Enter');
    assert.equal(search.value,'Catalog');
    assert.equal(value.value,'');
    assert.equal(popup.hidden,true);

    await type('Catalog');
    key('ArrowDown');
    key('Enter');
    assert.equal(search.value,'Catalog item');
    assert.equal(value.value,'1');

    await type('unmatched');
    assert.equal(empty.textContent,'Poți folosi descrierea scrisă pe factură.');
    key('Enter');
    assert.equal(search.value,'unmatched');
    assert.equal(value.value,'');
    console.log('Invoice description tests passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
