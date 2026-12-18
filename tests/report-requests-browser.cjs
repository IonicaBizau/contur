'use strict';
// The client's live report asks for more: the cards, the catalog's services, the short form and what is sent.
// Usage: node tests/report-requests-browser.cjs   (skips when Chrome is not installed)

const fs = require('node:fs');
const path = require('node:path');

const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(fs.existsSync);
if (!chrome) { console.log('Chrome not found, skipping report request test.'); process.exit(0); }
const root = path.join(__dirname, '..');

const report = {title:'Site cafenea', client:'Cafea SRL', owner:'Popescu PFA', logo:'', language:'en', language_switch:false, now:Math.floor(Date.now() / 1000), today:'2026-12-16',
    rate:'', currency:'', invoices:[], budget:'20', entries:[{date:'2026-12-15', title:'Design', minutes:90, billable:true, started:0}],
    requests:{email:'office@cafea.ro', services:[{title:'Monthly maintenance', unit:'month', price:'300', currency:'RON'}]}};

const page = (lang, data, answer) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"></head><body><main id="report"></main><pre id="out"></pre>
<script>
const sent = [];
window.fetch = async (url, options = {}) => {
  if (options.method === 'POST') { sent.push(JSON.parse(options.body)); return new Response(JSON.stringify(${JSON.stringify(answer)}), {status:${answer.error ? 422 : 200}}); }
  return new Response(JSON.stringify(${JSON.stringify(data)}));
};
</script>
<script>${fs.readFileSync(path.join(root, 'public_html/assets/report.js'), 'utf8').replace(/<\/script/g, '<\\/script')}</script>
<script>
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const out = [];
  try {
    for (let i = 0; i < 50 && !document.querySelector('.more'); i++) await wait(20);
    const cards = [...document.querySelectorAll('.more-card strong')].map(item => item.textContent);
    const chip = document.querySelector('.more-chip');
    out.push('cards=' + cards.join('|'));
    out.push('chip=' + (chip ? chip.textContent.trim() : ''));
    out.push('quick=' + [...document.querySelectorAll('.quick-button')].map(item => item.textContent.trim()).join('|'));
    document.querySelector('.quick [data-request=feedback]').click(); await wait(20);
    const feedback = document.querySelector('dialog[open]');
    out.push('feedback-email=' + feedback.querySelector('[name=email]').value);
    feedback.querySelector('button[value=send]').click(); await wait(20);
    out.push('no-rating=' + feedback.querySelector('.request-error').textContent);
    feedback.querySelector('[name=rating][value="4"]').click(); await wait(10);
    out.push('said=' + feedback.querySelector('.stars-said').textContent);
    feedback.querySelector('button[value=send]').click(); await wait(80);
    out.push('feedback-sent=' + JSON.stringify(sent.map(({shown, ...rest}) => rest)));
    feedback.querySelector('button[value=close]')?.click(); await wait(20);
    sent.length = 0;
    document.querySelector('[data-request=hours]').click(); await wait(20);
    const dialog = document.querySelector('dialog[open]');
    out.push('start=' + dialog.querySelector('textarea').value);
    out.push('email=' + dialog.querySelector('[name=email]').value);
    dialog.querySelector('[name=email]').value = 'ana@cafea.ro';
    dialog.querySelector('button[value=send]').click(); await wait(30);
    out.push('empty=' + dialog.querySelector('.request-error').textContent);
    dialog.querySelector('textarea').value += '10 more hours for the blog';
    dialog.querySelector('[name=name]').value = 'Ana';
    dialog.querySelector('button[value=send]').click(); await wait(80);
    out.push('sent=' + JSON.stringify(sent.map(({shown, ...rest}) => rest)));
    out.push('after=' + (document.querySelector('dialog[open] .request-done')?.textContent || document.querySelector('dialog[open] .request-error')?.textContent || ''));
  } catch (error) { out.push('error=' + error.message); }
  document.getElementById('out').textContent = out.join('\\n') + '\\nDONE';
})();
</script></body></html>`;

(async () => {
    const dump = require('./support/browser.cjs');
    const read = async html => ((await dump(chrome, html, 8000)).match(/<pre id="out">([\s\S]*?)<\/pre>/) || [])[1] || '';
    const english = await read(page('en', report, {ok:true}));
    const expect = (text, pattern, label) => { if (!pattern.test(text)) { console.error(label + '\n' + text); process.exit(1); } };
    expect(english, /cards=Got a new idea\?\|Add more hours\|Something to fix\?\|Let’s talk/, 'cards');
    expect(english, /chip=Monthly maintenance · 300 RON \/ month/, 'catalog service with price');
    expect(english, /start=Hi! I’d like to add more hours to the project: \n/, 'message started for the button');
    expect(english, /quick=💡 New idea\|⏱ More hours\|🛠 Fix something\|📅 Let’s talk\|💬 Feedback/, 'action bar at the top');
    expect(english, /feedback-email=office@cafea\.ro/, 'feedback e-mail from the client card');
    expect(english, /no-rating=Pick a rating/, 'a rating is needed');
    expect(english, /said=Good/, 'the rating said in words');
    expect(english, /feedback-sent=\[\{"type":"feedback","rating":4,"project":"","message":"","name":"","email":"office@cafea\.ro","website":""\}\]/, 'feedback sent');
    expect(english, /email=office@cafea\.ro/, 'request e-mail from the client card');
    expect(english, /empty=Please write a short message/, 'an untouched message is not sent');
    expect(english, /"type":"hours","service":"","project":"","message":"Hi! I’d like to add more hours to the project: 10 more hours for the blog","name":"Ana","email":"ana@cafea.ro","website":""/, 'what is sent');
    expect(english, /after=🙌Thank you!Your request is on its way\. Popescu PFA will reply to ana@cafea\.ro/, 'thank you');
    const romanian = await read(page('ro', {...report, language:'ro', requests:{services:[]}}, {error:'limit'}));
    expect(romanian, /cards=Ai o idee nouă\?\|Mai adaugă ore\|Ceva de reparat\?\|Hai să vorbim/, 'Romanian cards');
    expect(romanian, /chip=\n/, 'no services when the owner did not choose them');
    expect(romanian, /after=Mulțumesc! Ai trimis deja câteva cereri/, 'error code said in the report language');
    // All of the client's projects: a switch, the project's name on each line, the value per currency; a request carries the project looked at.
    const several = {...report, title:'Site cafenea', rate:'200', currency:'RON', client_budget:'7', client_used:210, projects:[
        {key:'pa', title:'Site cafenea', current:true, archived:false, rate:'200', currency:'RON', budget:'', entries:[{date:'2026-12-15', title:'Design', minutes:90, billable:true, started:0}]},
        {key:'pb', title:'Blog', current:false, archived:true, rate:'50', currency:'EUR', budget:'10', entries:[{date:'2026-12-14', title:'Articol', minutes:120, billable:true, started:0}]}]};
    const projectsPage = page('en', several, {ok:true}).replace(/const out = \[\];[\s\S]*?document\.getElementById\('out'\)/, `const out = [];
  try {
    for (let i = 0; i < 50 && !document.querySelector('.projects'); i++) await wait(20);
    const read = () => 'h1=' + document.querySelector('h1').textContent + ' chips=' + [...document.querySelectorAll('.project-chip')].map(chip => chip.textContent + (chip.getAttribute('aria-pressed') === 'true' ? '*' : '')).join('|')
      + ' budget=' + [...document.querySelectorAll('.budget strong')].map(item => item.textContent).join('|') + ' tags=' + [...document.querySelectorAll('.project-tag')].map(tag => tag.textContent).join(',') + ' value=' + ([...document.querySelectorAll('.tile')].find(tile => /Value/.test(tile.textContent))?.textContent || '');
    out.push('all ' + read());
    document.querySelector('[data-project=pb]').click(); await wait(20);
    out.push('one ' + read());
    document.querySelector('.quick [data-request=idea]').click(); await wait(20);
    const dialog = document.querySelector('dialog[open]');
    dialog.querySelector('textarea').value += 'recipes';
    dialog.querySelector('button[value=send]').click(); await wait(60);
    out.push('project=' + (sent[0] && sent[0].project));
  } catch (error) { out.push('error=' + error.message); }
  document.getElementById('out')`);
    const several_ = await read(projectsPage);
    expect(several_, /all h1=Cafea SRL chips=All projects 3h 30m\*\|Site cafenea 1h 30m\|Blog 2h done budget=3h 30m of 7h · 50% tags=Site cafenea,Blog value=Value300\.00 RON \+ 100\.00 EUR/, 'all projects');
    expect(several_, /one h1=Blog chips=All projects 3h 30m\|Site cafenea 1h 30m\|Blog 2h done\* budget=2h of 10h · 20%\|3h 30m of 7h · 50% tags= value=Value100\.00 EUR50\.00 EUR per hour/, 'one project');
    expect(several_, /project=pb/, 'request about the project looked at');
    console.log('Report request tests passed.');
})();
