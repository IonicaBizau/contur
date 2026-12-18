'use strict';
// Live time report opened by a client through /report/TOKEN (or the older ?report=TOKEN). Read-only: reloads its data every few seconds.

const root = document.getElementById('report');
const english = document.documentElement.lang === 'en';
const locale = english ? 'en-GB' : 'ro-RO';
const t = (en, ro) => english ? en : ro;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const POLL = 15000;
const oldToken = new URLSearchParams(location.search).get('report');
const address = params => location.pathname + '?' + new URLSearchParams({...(oldToken ? {report:oldToken} : {}), ...params});
const languageLink = (code, label, name) => '<a href="' + esc(address({lang:code})) + '" lang="' + code + '" hreflang="' + code + '" aria-label="' + name + '"' + (code === document.documentElement.lang ? ' aria-current="true"' : '') + '>' + label + '</a>';

let report = null;
let signature = '';
let clockOffset = 0;
let updatedAt = 0;
let offline = false;
let period = 'all';
const FIRST_DAYS = 5;    // keeps the invoice history within reach; the rest opens on demand
let dayLimit = FIRST_DAYS;
let renderedMinute = 0;
const openInvoices = new Set();

// ---------- Formatting ----------
const day = (date, options) => new Intl.DateTimeFormat(locale, {timeZone:'UTC', ...options}).format(new Date(date + 'T00:00:00Z'));
const capital = text => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
const monthName = month => capital(day(month + '-01', {month:'long', year:'numeric'}));
const duration = minutes => minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + String(minutes % 60).padStart(2,'0') + 'm' : '');
const money = (value, currency) => new Intl.NumberFormat(locale, {minimumFractionDigits:2, maximumFractionDigits:2}).format(value) + ' ' + currency;
const number = value => new Intl.NumberFormat(locale, {maximumFractionDigits:2}).format(value);
const plural = (count, one, many) => count + ' ' + (count === 1 ? one : !english && (count % 100 > 19 || (count && count % 100 === 0)) ? 'de ' + many : many);
const elapsed = started => Math.max(0, Math.floor(Date.now() / 1000 + clockOffset) - started);
const stopwatch = seconds => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part, index) => index ? String(part).padStart(2,'0') : part).join(':');
const minutesOf = entry => entry.started ? Math.floor(elapsed(entry.started) / 60) : entry.minutes;
const total = entries => entries.reduce((sum, entry) => sum + minutesOf(entry), 0);
const addDays = (date, count) => new Date(Date.parse(date + 'T00:00:00Z') + count * 86400000).toISOString().slice(0,10);
const weekStart = date => addDays(date, -(new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7);

function sumByCurrency(items, value) {
    const totals = {};
    for (const item of items) totals[item.currency] = (totals[item.currency] || 0) + value(item);
    return Object.entries(totals).filter(([,sum]) => Math.abs(sum) > 0.004).map(([currency, sum]) => money(sum, currency)).join(' + ');
}

// "2 years 9 months"
function timeTogether(from, to) {
    const months = (Number(to.slice(0,4)) - Number(from.slice(0,4))) * 12 + Number(to.slice(5,7)) - Number(from.slice(5,7)) - (to.slice(8) < from.slice(8) ? 1 : 0);
    if (months < 1) return '';
    const years = Math.floor(months / 12);
    return [years ? plural(years, t('year','an'), t('years','ani')) : '', months % 12 ? plural(months % 12, t('month','lună'), t('months','luni')) : ''].filter(Boolean).join(t(' ',' și '));
}

// ---------- Projects: all of the client's, or one ----------
let selected = 'all';
let shown = null;
const decorate = project => project.entries.map(entry => ({...entry, rate:project.rate, currency:project.currency, project:project.title}));
const allEntries = () => (report.projects?.length ? report.projects.flatMap(decorate) : report.entries);
// What the hours section shows: one project, or all of them together (each entry keeps its project's rate and name).
function view() {
    const list = report.projects || [];
    if (list.length < 2) return {multi:false, entries:report.entries.map(entry => ({...entry, rate:report.rate, currency:report.currency})), rate:report.rate, currency:report.currency, budget:report.budget, title:report.title};
    if (selected !== 'all' && !list.some(project => project.key === selected)) selected = 'all';
    if (selected === 'all') return {multi:true, all:true, entries:list.flatMap(decorate).sort((a,b) => b.date.localeCompare(a.date) || b.started - a.started), rate:'', currency:'', budget:'', title:report.client || report.title};
    const project = list.find(item => item.key === selected);
    return {multi:true, key:project.key, entries:decorate(project), rate:project.rate, currency:project.currency, budget:project.budget, title:project.title};
}

function projectSwitch() {
    if (!shown.multi) return '';
    const chip = (key, label, minutes, extra = '') => '<button type="button" class="project-chip" data-project="' + key + '" aria-pressed="' + (selected === key) + '">' + label + ' <span>' + duration(minutes) + '</span>' + extra + '</button>';
    return '<nav class="projects" aria-label="' + t('Projects','Proiecte') + '">' + chip('all', t('All projects','Toate proiectele'), total(allEntries()))
        + report.projects.map(project => chip(project.key, esc(project.title), total(project.entries), project.archived ? ' <em>' + t('done','încheiat') + '</em>' : '')).join('') + '</nav>';
}

// ---------- Sections ----------
const tile = (label, value, note = '', main = false) => '<div class="tile' + (main ? ' main' : '') + '"><dt>' + label + '</dt><dd>' + value + '</dd>' + (note ? '<dd class="note">' + note + '</dd>' : '') + '</div>';

function inPeriod() {
    return shown.entries.filter(entry => period === 'all' || entry.date.startsWith(period));
}

function hoursSection() {
    const entries = inPeriod();
    const months = [...new Set(shown.entries.map(entry => entry.date.slice(0,7)))];
    const worked = total(entries);
    const billable = total(entries.filter(entry => entry.billable));
    // Each entry at its own project's rate, per currency (only projects that show their rate count).
    const value = sumByCurrency(entries.filter(entry => entry.billable && Number(entry.rate)), entry => minutesOf(entry) / 60 * Number(entry.rate));
    const week = total(shown.entries.filter(entry => entry.date >= weekStart(report.today)));
    const all = total(shown.entries);
    const used = Number(shown.budget) ? all / 60 / Number(shown.budget) * 100 : 0;
    const days = {};
    for (const entry of entries) (days[entry.date] ||= []).push(entry);
    const dates = Object.keys(days);

    return '<section aria-labelledby="hours-title"><div class="section-head"><h2 id="hours-title">' + t('Hours','Ore lucrate') + '</h2>'
        + (months.length > 1 ? '<label class="period"><span>' + t('Period','Perioada') + '</span><select id="period"><option value="all">' + t('All time','Tot timpul') + '</option>'
            + months.map(month => '<option value="' + month + '"' + (month === period ? ' selected' : '') + '>' + monthName(month) + '</option>').join('') + '</select></label>' : '') + '</div>'
        + '<dl class="tiles">' + tile(period === 'all' ? t('Total time','Timp total') : monthName(period), duration(worked), billable !== worked ? duration(billable) + ' ' + t('billable','facturabile') : '', true)
        + tile(t('This week','Săptămâna aceasta'), duration(week)) + tile(t('This month','Luna aceasta'), duration(total(shown.entries.filter(entry => entry.date.startsWith(report.today.slice(0,7))))))
        + (value ? tile(t('Value','Valoare'), value, Number(shown.rate) ? money(Number(shown.rate), shown.currency) + t(' per hour',' pe oră') : '') : '') + '</dl>'
        + (used ? '<div class="budget"><div><span>' + t('Hour budget','Buget de ore') + '</span><strong>' + duration(all) + t(' of ',' din ') + number(shown.budget) + 'h · ' + Math.round(used) + '%</strong></div><progress max="100" value="' + Math.min(100, used) + '"></progress></div>' : '')
        // The client's budget, for all their projects together.
        + (Number(report.client_budget) ? (() => { const share = report.client_used / 60 / Number(report.client_budget) * 100; return '<div class="budget"><div><span>' + t('Hour budget, all projects','Buget de ore, toate proiectele') + '</span><strong>' + duration(report.client_used) + t(' of ',' din ') + number(report.client_budget) + 'h · ' + Math.round(share) + '%</strong></div><progress max="100" value="' + Math.min(100, share) + '"></progress></div>'; })() : '')
        + (shown.entries.length ? '<figure><figcaption id="chart-title"></figcaption><div id="chart"></div></figure>' : '')
        + (dates.length ? dates.slice(0, dayLimit).map(date => '<article class="day"><header><h3>' + capital(day(date, {weekday:'long', day:'numeric', month:'long', year:'numeric'})) + '</h3><strong>' + duration(total(days[date])) + '</strong></header><ul>'
            + days[date].map(entry => '<li><span class="what">' + (shown.all ? '<span class="project-tag">' + esc(entry.project) + '</span>' : '') + (esc(entry.title) || '<em>' + t('Work session','Sesiune de lucru') + '</em>') + '</span>'
                + (entry.billable ? '' : '<span class="tag">' + t('No charge','Gratuit') + '</span>')
                + '<span class="length">' + (entry.started ? '<i class="dot"></i> ' : '') + duration(minutesOf(entry)) + '</span></li>').join('') + '</ul></article>').join('')
            + (dates.length > dayLimit ? '<button type="button" id="more">' + t('Show earlier days','Arată zilele anterioare') + ' (' + (dates.length - dayLimit) + ')</button>' : '')
            : '<p class="empty">' + t('No time has been logged yet. It will appear here as soon as work starts.','Încă nu există ore înregistrate. Apar aici imediat ce începe lucrul.') + '</p>') + '</section>';
}

const invoiceStates = {
    paid:['✓', t('Paid','Plătită')], partial:['◐', t('Partly paid','Plătită parțial')], due:['○', t('Awaiting payment','De plătit')],
    overdue:['!', t('Past due','Scadență depășită')], credit:['↩', t('Credit note','Storno')], cancelled:['–', t('Cancelled','Stornată')],
};

function historySection() {
    const invoices = report.invoices;
    if (!invoices.length) return '';
    const first = [invoices.at(-1).date, ...allEntries().map(entry => entry.date)].filter(Boolean).sort()[0];
    const together = timeTogether(first, report.today);
    const regular = invoices.filter(invoice => !['credit','cancelled'].includes(invoice.status));
    const left = sumByCurrency(regular, invoice => Number(invoice.left));
    const years = {};
    for (const invoice of invoices) (years['y' + invoice.date.slice(0,4)] ||= []).push(invoice);

    return '<section class="history" aria-labelledby="history-title"><div class="section-head"><h2 id="history-title">' + t('Our work together','Colaborarea noastră') + '</h2></div>'
        + '<p class="since">' + t('Working together since ','Lucrăm împreună din ') + '<strong>' + day(first, {month:'long', year:'numeric'}) + '</strong>' + (together ? ' · ' + together : '') + '</p>'
        + '<dl class="tiles">' + tile(t('Total invoiced','Total facturat'), sumByCurrency(invoices, invoice => Number(invoice.total)) || '0', plural(regular.length, t('invoice','factură'), t('invoices','facturi')), true)
        + tile(t('Paid','Plătit'), sumByCurrency(regular, invoice => Number(invoice.total) - Number(invoice.left)) || '0')
        + tile(t('To pay','De plătit'), left || t('Nothing','Nimic'), left ? '' : t('All settled, thank you!','Totul este achitat, mulțumesc!')) + '</dl>'
        + '<ol class="timeline">' + Object.entries(years).map(([year, rows]) => '<li class="year"><header><h3>' + year.slice(1) + '</h3><span>' + sumByCurrency(rows, invoice => Number(invoice.total)) + '</span></header><ul>'
            + rows.map(invoice => {
                const [icon, label] = invoiceStates[invoice.status];
                const about = [...new Set(invoice.lines.map(line => line.title))].join(', ');
                return '<li><details data-invoice="' + esc(invoice.title) + '"' + (openInvoices.has(invoice.title) ? ' open' : '') + '><summary><span class="when">' + day(invoice.date, {day:'numeric', month:'short'}) + '</span>'
                    + '<span class="about"><strong>' + esc(about || invoice.title) + '</strong><small>' + t('Invoice ','Factura ') + esc(invoice.title) + '</small></span>'
                    + '<span class="state ' + invoice.status + '"><i aria-hidden="true">' + icon + '</i> ' + label + '</span><span class="sum">' + money(Number(invoice.total), esc(invoice.currency)) + '</span></summary>'
                    + '<div class="lines"><table><thead><tr><th>' + t('Description','Descriere') + '</th><th>' + t('Quantity','Cantitate') + '</th><th>' + t('Amount','Valoare') + '</th></tr></thead><tbody>'
                    + invoice.lines.map(line => '<tr><td>' + esc(line.title) + '</td><td>' + number(Number(line.quantity)) + ' ' + esc(line.unit) + '</td><td>' + money(Number(line.total), esc(invoice.currency)) + '</td></tr>').join('') + '</tbody></table><p>'
                    + [t('Issued ','Emisă ') + day(invoice.date, {day:'numeric', month:'long', year:'numeric'}), invoice.due ? t('due ','scadentă ') + day(invoice.due, {day:'numeric', month:'long', year:'numeric'}) : '',
                        invoice.status === 'partial' || (invoice.status === 'overdue' && Number(invoice.left) < Number(invoice.total)) ? t('left to pay ','rest de plată ') + money(Number(invoice.left), esc(invoice.currency)) : '',
                        invoice.corrects ? t('corrects invoice ','corectează factura ') + esc(invoice.corrects) : ''].filter(Boolean).join(' · ') + '</p></div></details></li>';
            }).join('') + '</ul></li>').join('') + '</ol></section>';
}

// ---------- Chart: hours per day ----------
function drawChart() {
    const host = document.getElementById('chart');
    if (!host) return;
    let first = period === 'all' ? addDays(report.today, -29) : period + '-01';
    let last = period === 'all' ? report.today : new Date(Date.UTC(Number(period.slice(0,4)), Number(period.slice(5)), 0)).toISOString().slice(0,10);
    const byDay = {};
    for (const entry of shown.entries) byDay[entry.date] = (byDay[entry.date] || 0) + minutesOf(entry);
    const dates = [];
    for (let date = first; date <= last; date = addDays(date, 1)) dates.push(date);
    document.getElementById('chart-title').textContent = t('Hours per day','Ore pe zi') + ' · ' + (period === 'all' ? t('last 30 days','ultimele 30 de zile') : monthName(period));

    const width = Math.max(260, host.clientWidth), height = 170, left = 30, bottom = 22, top = 8;
    const peak = Math.max(60, ...dates.map(date => byDay[date] || 0)) / 60;
    const step = [0.5, 1, 2, 3, 4, 6, 8, 12].find(size => peak / size <= 4) || 24;
    const ceiling = Math.ceil(peak / step) * step;
    const y = hours => top + (height - top - bottom) * (1 - hours / ceiling);
    const slot = (width - left) / dates.length, bar = Math.min(24, Math.max(3, slot - Math.max(2, slot * .3)));
    let svg = '';
    for (let hours = 0; hours <= ceiling + .001; hours += step) svg += '<line class="' + (hours ? 'grid' : 'base') + '" x1="' + left + '" x2="' + width + '" y1="' + y(hours) + '" y2="' + y(hours) + '"/><text x="' + (left - 6) + '" y="' + (y(hours) + 4) + '" text-anchor="end">' + number(hours) + 'h</text>';
    const every = Math.ceil(dates.length / Math.max(3, Math.floor((width - left) / 70)));
    dates.forEach((date, index) => {
        const hours = (byDay[date] || 0) / 60, x = left + index * slot, barX = x + (slot - bar) / 2, barTop = y(hours), size = y(0) - barTop, radius = Math.min(4, bar / 2, size);
        svg += '<g data-date="' + date + '">' + (hours ? '<path class="bar" d="M' + barX + ' ' + y(0) + 'V' + (barTop + radius) + 'q0 ' + -radius + ' ' + radius + ' ' + -radius + 'h' + (bar - 2 * radius) + 'q' + radius + ' 0 ' + radius + ' ' + radius + 'V' + y(0) + 'Z"/>' : '')
            + '<rect class="hit" x="' + x + '" y="0" width="' + slot + '" height="' + (height - bottom) + '"/></g>';
        if (index % every === 0) svg += '<text x="' + (x + slot / 2) + '" y="' + (height - 5) + '" text-anchor="middle">' + day(date, {day:'numeric', month:'short'}) + '</text>';
    });
    host.innerHTML = '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-labelledby="chart-title">' + svg + '</svg><div class="tooltip" hidden><strong></strong><span></span></div>';
    const tip = host.querySelector('.tooltip');
    host.onpointermove = event => {
        const group = event.target.closest('g[data-date]');
        host.querySelector('g.over')?.classList.remove('over');
        tip.hidden = !group;
        if (!group) return;
        group.classList.add('over');
        tip.children[0].textContent = duration(byDay[group.dataset.date] || 0);
        tip.children[1].textContent = day(group.dataset.date, {weekday:'short', day:'numeric', month:'long'});
        const hit = group.querySelector('.hit');
        tip.style.left = Math.min(width - tip.offsetWidth, Math.max(0, Number(hit.getAttribute('x')) + slot / 2 - tip.offsetWidth / 2)) + 'px';
        tip.style.top = Math.max(0, y((byDay[group.dataset.date] || 0) / 60) - tip.offsetHeight - 8) + 'px';
    };
    host.onpointerleave = () => { tip.hidden = true; host.querySelector('g.over')?.classList.remove('over'); };
}

// ---------- Asking for more: a new idea, more hours, a fix, a call, or a service from the owner's catalog ----------
const REQUESTS = [
    ['idea','💡',() => t('Got a new idea?','Ai o idee nouă?'),() => t('Tell me about it and I’ll send you a quote.','Povestește-mi și îți trimit o ofertă.'),() => t('Hi! I have an idea for the project: ','Salut! Am o idee pentru proiect: ')],
    ['hours','⏱',() => t('Add more hours','Mai adaugă ore'),() => shown?.budget ? t('Top up the budget whenever you need it.','Suplimentează bugetul când ai nevoie.') : t('Need more time on it? Just say how much.','Mai e nevoie de timp? Spune-mi cât.'),() => t('Hi! I’d like to add more hours to the project: ','Salut! Aș vrea să mai adăugăm ore la proiect: ')],
    ['fix','🛠',() => t('Something to fix?','Ceva de reparat?'),() => t('Spotted a bug or want a change? I’m on it.','Ai găsit o problemă sau vrei o schimbare? Mă ocup.'),() => t('Hi! Something needs fixing: ','Salut! Ceva trebuie reparat: ')],
    ['call','📅',() => t('Let’s talk','Hai să vorbim'),() => t('A quick call about what’s next.','O discuție scurtă despre pașii următori.'),() => t('Hi! Let’s talk about what’s next. I’m free on: ','Salut! Hai să vorbim despre pașii următori. Sunt disponibil: ')],
];
// Short labels for the action bar at the top of the report.
const QUICK = [['idea','💡',() => t('New idea','Idee nouă')],['hours','⏱',() => t('More hours','Mai multe ore')],['fix','🛠',() => t('Fix something','Ceva de reparat')],['call','📅',() => t('Let’s talk','Hai să vorbim')],['feedback','💬',() => t('Feedback','Feedback')]];
const STARS = () => [t('Not good','Deloc bine'),t('Could be better','Se poate mai bine'),t('OK','În regulă'),t('Good','Bine'),t('Excellent','Excelent')];

function quickActions() {
    if (!report.requests) return '';
    return '<nav class="quick" aria-label="' + t('Ask for more','Cere mai mult') + '"><span class="quick-label">' + t('Need something?','Ai nevoie de ceva?') + '</span>'
        + QUICK.map(([type,icon,label]) => '<button type="button" class="quick-button' + (type === 'feedback' ? ' is-feedback' : '') + '" data-request="' + type + '"><span aria-hidden="true">' + icon + '</span> ' + label() + '</button>').join('')
        + '</nav>';
}

const REQUEST_ERRORS = {wait:() => t('Take a moment to write your message, then send it.','Scrie-ți liniștit mesajul, apoi trimite-l.'), invalid:() => t('Please write a short message and a valid e-mail address.','Scrie un mesaj scurt și o adresă de e-mail validă.'),
    limit:() => t('Thank you! You’ve sent several requests already; please wait a little before the next one.','Mulțumesc! Ai trimis deja câteva cereri; așteaptă puțin înainte de următoarea.'),
    off:() => t('Requests are turned off for this report.','Cererile sunt oprite pentru acest raport.'), closed:() => t('This report is no longer available.','Raportul nu mai este disponibil.')};

function requestsSection() {
    if (!report.requests) return '';
    const services = report.requests.services || [];
    const money = item => item.price ? ' · ' + Number(item.price).toLocaleString(english ? 'en-GB' : 'ro-RO',{minimumFractionDigits:0, maximumFractionDigits:2}) + ' ' + esc(item.currency) + (item.unit ? ' / ' + esc(item.unit) : '') : '';
    return '<section class="more" aria-labelledby="more-title"><h2 id="more-title">' + t('What’s next?','Ce urmează?') + ' 🚀</h2><p class="more-lead">' + t('Need more? Pick one and ','Ai nevoie de mai mult? Alege una și ') + esc(report.owner || t('I','îți')) + t(' will get back to you.',' îți răspunde cât de repede poate.') + '</p>'
        + '<div class="more-grid">' + REQUESTS.map(([type,icon,title,text]) => '<button type="button" class="more-card" data-request="' + type + '"><span class="more-icon" aria-hidden="true">' + icon + '</span><strong>' + title() + '</strong><span>' + text() + '</span><em aria-hidden="true">→</em></button>').join('') + '</div>'
        + '<p class="more-feedback">' + t('How is the work going? A word from you helps a lot.','Cum merge colaborarea? Părerea ta contează mult.') + ' <button type="button" data-request="feedback">💬 ' + t('Leave feedback','Lasă un feedback') + '</button></p>'
        + (services.length ? '<h3 class="more-services-title">✨ ' + t('More I can do for you','Mai pot face pentru tine') + '</h3><div class="more-services">' + services.map((item,index) => '<button type="button" class="more-chip" data-request="service" data-service="' + index + '">' + esc(item.title) + money(item) + ' <span aria-hidden="true">＋</span></button>').join('') + '</div>' : '')
        + '</section>';
}

function openRequest(type, service) {
    if (type === 'feedback') return openFeedback();
    const kind = REQUESTS.find(([value]) => value === type);
    const start = type === 'service' ? t('Hi! I’m interested in: ','Salut! Mă interesează: ') + service.title + '. ' : kind[4]();
    const dialog = document.createElement('dialog');
    dialog.className = 'request-dialog';
    dialog.innerHTML = '<form method="dialog" novalidate><h2>' + (type === 'service' ? esc(service.title) : kind[1] + ' ' + kind[2]()) + '</h2>'
        + '<label><span>' + t('Your message','Mesajul tău') + '</span><textarea name="message" rows="5" maxlength="2000" required>' + esc(start) + '</textarea></label>'
        + '<div class="request-row"><label><span>' + t('Your name','Numele tău') + '</span><input name="name" maxlength="100" autocomplete="name"></label>'
        + '<label><span>' + t('E-mail for the reply','E-mailul pentru răspuns') + '</span><input name="email" type="email" maxlength="200" autocomplete="email" required value="' + esc(report.requests?.email || '') + '"></label></div>'
        + '<label class="request-trap" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>'
        + '<p class="request-error" role="alert"></p><div class="request-actions"><button value="cancel" formnovalidate>' + t('Cancel','Renunță') + '</button><button class="primary" value="send">' + t('Send request','Trimite cererea') + ' →</button></div></form>';
    document.body.append(dialog);
    dialog.addEventListener('close',() => dialog.remove());
    dialog.showModal();
    const form = dialog.querySelector('form'), message = form.elements.message;
    message.focus();
    message.setSelectionRange(message.value.length,message.value.length);
    form.addEventListener('submit',async event => {
        if (event.submitter?.value !== 'send') return;
        event.preventDefault();
        const error = form.querySelector('.request-error'), button = event.submitter;
        if (!form.elements.email.checkValidity() || message.value.trim().length < start.trim().length + 3) {
            error.textContent = REQUEST_ERRORS.invalid();
            return;
        }
        button.disabled = true;
        error.textContent = '';
        try {
            const response = await fetch(address({}), {method:'POST', credentials:'omit', headers:{'Content-Type':'application/json'}, body:JSON.stringify({type, service:service?.title || '', project:shown?.key || '',
                message:message.value, name:form.elements.name.value, email:form.elements.email.value, website:form.elements.website.value, shown:Math.round(performance.now())})});
            const result = await response.json().catch(() => ({error:'unavailable'}));
            if (!response.ok) throw new Error(result.error || 'unavailable');
            form.innerHTML = '<div class="request-done"><p class="request-big" aria-hidden="true">🙌</p><h2>' + t('Thank you!','Mulțumesc!') + '</h2><p>' + t('Your request is on its way. ','Cererea ta a plecat. ')
                + esc(report.owner || '') + t(' will reply to ',' îți răspunde la ') + '<strong>' + esc(form.elements.email.value) + '</strong>.</p><div class="request-actions"><button value="close" class="primary">' + t('Close','Închide') + '</button></div></div>';
            form.querySelector('button').focus();
        } catch (failure) {
            button.disabled = false;
            error.textContent = (REQUEST_ERRORS[failure.message] || (() => t('The request could not be sent. Please try again later.','Cererea nu a putut fi trimisă. Încearcă din nou mai târziu.')))();
        }
    });
}

// Feedback: one to five stars, a comment if they want one. The e-mail is filled in from the client's card and may be left empty.
function openFeedback() {
    const dialog = document.createElement('dialog');
    dialog.className = 'request-dialog';
    dialog.innerHTML = '<form method="dialog" novalidate><h2>💬 ' + t('How is it going?','Cum merge colaborarea?') + '</h2>'
        + '<fieldset class="stars"><legend>' + t('Your rating','Nota ta') + '</legend>' + STARS().map((label,index) => [label,index]).reverse().map(([label,index]) => '<label title="' + esc(label) + '"><input type="radio" name="rating" value="' + (index + 1) + '"><span aria-hidden="true">★</span><b class="star-text">' + (index + 1) + ' · ' + esc(label) + '</b></label>').join('') + '</fieldset>'
        + '<p class="stars-said" aria-live="polite"></p>'
        + '<label><span>' + t('Anything to add? (optional)','Vrei să adaugi ceva? (opțional)') + '</span><textarea name="message" rows="4" maxlength="2000" placeholder="' + t('What went well, what could be better…','Ce a mers bine, ce se poate face mai bine…') + '"></textarea></label>'
        + '<div class="request-row"><label><span>' + t('Your name (optional)','Numele tău (opțional)') + '</span><input name="name" maxlength="100" autocomplete="name"></label>'
        + '<label><span>' + t('E-mail (optional)','E-mail (opțional)') + '</span><input name="email" type="email" maxlength="200" autocomplete="email" value="' + esc(report.requests?.email || '') + '"></label></div>'
        + '<label class="request-trap" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>'
        + '<p class="request-error" role="alert"></p><div class="request-actions"><button value="cancel" formnovalidate>' + t('Cancel','Renunță') + '</button><button class="primary" value="send">' + t('Send feedback','Trimite') + ' →</button></div></form>';
    document.body.append(dialog);
    dialog.addEventListener('close',() => dialog.remove());
    dialog.showModal();
    const form = dialog.querySelector('form');
    form.querySelector('[name=rating][value="1"]').focus();    // drawn right to left, so that the stars before the chosen one light up
    form.addEventListener('change',event => { if (event.target.name === 'rating') form.querySelector('.stars-said').textContent = STARS()[Number(event.target.value) - 1]; });
    form.addEventListener('submit',async event => {
        if (event.submitter?.value !== 'send') return;
        event.preventDefault();
        const error = form.querySelector('.request-error'), button = event.submitter, rating = form.querySelector('[name=rating]:checked')?.value;
        if (!rating) { error.textContent = t('Pick a rating from one to five stars.','Alege o notă, de la o stea la cinci.'); return; }
        if (form.elements.email.value && !form.elements.email.checkValidity()) { error.textContent = REQUEST_ERRORS.invalid(); return; }
        button.disabled = true;
        error.textContent = '';
        try {
            const response = await fetch(address({}), {method:'POST', credentials:'omit', headers:{'Content-Type':'application/json'}, body:JSON.stringify({type:'feedback', rating:Number(rating), project:shown?.key || '',
                message:form.elements.message.value, name:form.elements.name.value, email:form.elements.email.value, website:form.elements.website.value, shown:Math.round(performance.now())})});
            const result = await response.json().catch(() => ({error:'unavailable'}));
            if (!response.ok) throw new Error(result.error || 'unavailable');
            form.innerHTML = '<div class="request-done"><p class="request-big" aria-hidden="true">🙏</p><h2>' + t('Thank you for the feedback!','Mulțumesc pentru feedback!') + '</h2><p>' + t('It really helps.','Chiar mă ajută.')
                + '</p><div class="request-actions"><button value="close" class="primary">' + t('Close','Închide') + '</button></div></div>';
            form.querySelector('button').focus();
        } catch (failure) {
            button.disabled = false;
            error.textContent = (REQUEST_ERRORS[failure.message] || (() => t('The feedback could not be sent. Please try again later.','Feedbackul nu a putut fi trimis. Încearcă din nou mai târziu.')))();
        }
    });
}

// ---------- Page ----------
function render() {
    shown = view();
    const running = allEntries().find(entry => entry.started);
    const focused = document.activeElement?.id;
    renderedMinute = running ? minutesOf(running) : 0;
    if (period !== 'all' && !shown.entries.some(entry => entry.date.startsWith(period))) period = 'all';
    root.innerHTML = '<header class="top"><div class="brand">' + (report.logo ? '<img src="' + esc(report.logo) + '" alt="">' : '<span class="mark" aria-hidden="true">' + esc((report.owner.trim()[0] || '•').toUpperCase()) + '</span>') + '<span>' + esc(report.owner) + '</span></div>'
        + '<div class="status"><i class="dot"></i><span id="updated"></span>' + (report.language_switch ? '<nav class="languages" aria-label="' + t('Language','Limba') + '">' + languageLink('en','EN','English') + languageLink('ro','RO','Română') + '</nav>' : '') + '<button type="button" id="print">' + t('Print / PDF','Printează / PDF') + '</button></div></header>'
        + '<div class="title"><p>' + (shown.multi ? t('Projects for ','Proiecte pentru ') + esc(report.client) + ' · ' + plural(report.projects.length, t('project','proiect'), t('projects','proiecte'))
            : t('Project report','Raport de proiect') + (report.client ? t(' for ',' pentru ') + esc(report.client) : '')) + '</p><h1>' + esc(shown.title) + '</h1></div>'
        + quickActions() + projectSwitch()
        + (running ? '<div class="now"><i class="dot"></i><div><small>' + t('Working on it right now','Se lucrează chiar acum') + (running.project && shown.multi ? ' · ' + esc(running.project) : '') + '</small><strong>' + (esc(running.title) || t('Work in progress','Lucru în desfășurare')) + '</strong></div><span id="clock">' + stopwatch(elapsed(running.started)) + '</span></div>' : '')
        + hoursSection() + historySection() + requestsSection()
        + '<footer class="foot">' + t('This page updates by itself. Keep the link private: anyone who has it can see this report.','Pagina se actualizează singură. Păstrează linkul privat: oricine îl are poate vedea raportul.') + '</footer>';
    root.removeAttribute('aria-busy');
    drawChart();
    tick();
    if (focused) document.getElementById(focused)?.focus({preventScroll:true});
}

function tick() {
    if (!report) return;
    const running = allEntries().find(entry => entry.started);
    if (running) {
        document.getElementById('clock').textContent = stopwatch(elapsed(running.started));
        if (minutesOf(running) !== renderedMinute && document.activeElement?.id !== 'period') return render();
    }
    const seconds = Math.round((Date.now() - updatedAt) / 1000);
    document.getElementById('updated').textContent = offline ? t('Offline, retrying…','Fără conexiune, se reîncearcă…') : 'Live · ' + (seconds < 20 ? t('updated just now','actualizat acum') : t('updated ','actualizat acum ') + seconds + t('s ago',' s'));
    root.querySelector('.status').classList.toggle('offline', offline);
}

function closed() {
    report = null;
    clearInterval(polling);
    root.className = 'closed';
    root.innerHTML = '<h1>' + t('This report is no longer available','Raportul nu mai este disponibil') + '</h1><p>' + t('The link was closed or replaced. Ask for a new one.','Linkul a fost închis sau înlocuit. Cere unul nou.') + '</p>';
}

async function load() {
    try {
        const response = await fetch(address({format:'json', lang:document.documentElement.lang}), {cache:'no-store', credentials:'omit'});
        if (response.status === 404) return closed();
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const fresh = await response.json();
        if (fresh.language !== document.documentElement.lang) return location.reload();    // the owner changed the report language
        const {now, ...content} = fresh;
        clockOffset = now - Date.now() / 1000;
        updatedAt = Date.now();
        offline = false;
        report = fresh;
        // Redraw only when something changed, so reading and scrolling are not interrupted.
        if (JSON.stringify(content) !== signature) { signature = JSON.stringify(content); render(); } else tick();
    } catch {
        offline = true;
        if (report) tick();
        else root.innerHTML = '<p class="closed">' + t('The report could not be loaded. Trying again…','Raportul nu a putut fi încărcat. Se reîncearcă…') + '</p>';
    }
}

root.addEventListener('change', event => { if (event.target.id === 'period') { period = event.target.value; dayLimit = FIRST_DAYS; render(); } });
root.addEventListener('click', event => {
    if (event.target.id === 'more') { dayLimit += 30; render(); }
    const chosen = event.target.closest('[data-project]');
    if (chosen) { selected = chosen.dataset.project; period = 'all'; dayLimit = FIRST_DAYS; render(); }
    if (event.target.id === 'print') window.print();
    const request = event.target.closest('[data-request]');
    if (request) openRequest(request.dataset.request, report.requests?.services?.[Number(request.dataset.service)]);
});
root.addEventListener('toggle', event => {
    const name = event.target.dataset?.invoice;
    if (name) openInvoices[event.target.open ? 'add' : 'delete'](name);
}, true);
let resizing;
window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (report) drawChart(); }, 120); });
// A printed report contains every day of the chosen period, not only the ones on screen.
window.addEventListener('beforeprint', () => { if (report) { dayLimit = Infinity; render(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - updatedAt > 5000) load(); });
const polling = setInterval(() => { if (!document.hidden) load(); }, POLL);
setInterval(tick, 1000);
load();
