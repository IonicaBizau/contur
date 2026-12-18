'use strict';
// Without internet: the business card saved by the app (localStorage "contur-card"), one tap copies a row.
const saved = (() => { try { return JSON.parse(localStorage.getItem('contur-card') || 'null'); } catch { return null; } })();
const card = document.getElementById('offline-card');
const toast = text => {
    const item = document.createElement('div');
    item.className = 'toast';
    item.textContent = text;
    document.querySelector('.toasts').append(item);
    setTimeout(() => item.remove(), 2500);
};
const copy = async (text, label) => {
    try { await navigator.clipboard.writeText(text); toast(label + ' copiat'); }
    catch { toast('Ține apăsat pe text ca să-l copiezi.'); }
};
document.getElementById('offline-retry').onclick = () => location.reload();
if (saved && Array.isArray(saved.fields)) {
    if (saved.theme) document.documentElement.dataset.theme = saved.theme;
    card.querySelector('.business-name').textContent = saved.name || '';
    const list = card.querySelector('dl');
    for (const field of saved.fields) {
        const row = document.createElement('div'), label = document.createElement('dt'), value = document.createElement('dd'), button = document.createElement('button');
        label.textContent = field.label;
        button.type = 'button';
        button.className = 'card-copy';
        button.textContent = field.label.startsWith('IBAN') ? field.value.replace(/(.{4})/g, '$1 ').trim() : field.value;
        button.onclick = () => copy(field.value, field.label);
        value.append(button);
        row.append(label, value);
        list.append(row);
    }
    card.hidden = false;
    const all = document.getElementById('offline-all');
    all.hidden = false;
    all.onclick = () => copy([saved.name, ...saved.fields.map(field => field.label + ': ' + field.value)].join('\n'), 'Datele firmei');
} else {
    document.getElementById('offline-note').textContent = 'Aplicația are nevoie de internet. Datele firmei apar aici după ce deschizi aplicația o dată cu conexiune.';
}
