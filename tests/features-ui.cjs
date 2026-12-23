'use strict';
// Recurring invoices, fixed assets, annual report and e-mail texts in the interface.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({
    document: {body: {dataset: {state:'login'}}, querySelector: selector => selector === 'meta[name="csrf"]' ? {content:'t'} : selector === '#app' ? {addEventListener() {}} : selector === '#auth' ? {} : null},
    window: {addEventListener() {}}, location: {search:''}, URLSearchParams, Intl,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public_html/assets/app.js'),'utf8'),context);
const run = code => vm.runInContext(code,context);
run(`data = {profile:{name:'Popescu PFA', notification_email:'ion@ex.ro'}, today:'2026-12-02', recurring:{}, rows:[
  {id:'c1', kind:'clients', title:'Kunde GmbH', country:'DE', email:'ap@kunde.de'},
  {id:'i1', kind:'invoices', status:'Emisă', title:'WEB-1', client:'c1', client_name:'Kunde GmbH', client_snapshot:{country:'DE'}, date:'2026-03-15', due:'2026-03-29', currency:'EUR', total:'1000', rate:'5', ron:'5000', iban:'RO49AAAA1B31007593840000', lines:[]},
  {id:'i2', kind:'invoices', status:'Emisă', title:'WEB-2', client:'c2', client_name:'Client RO', client_snapshot:{country:'RO'}, date:'2026-04-01', due:'2026-04-15', currency:'RON', total:'2000', rate:'1', ron:'2000', lines:[]},
  {id:'t1', kind:'transactions', type:'Încasare', title:'Plata WEB-1', invoice:'i1', date:'2026-04-02', amount:'1000', currency:'EUR', rate:'5.1', ron:'5100'},
  {id:'t2', kind:'transactions', type:'Încasare', title:'Plata WEB-2', invoice:'i2', date:'2026-04-20', amount:'2000', currency:'RON', rate:'1', ron:'2000'},
  {id:'t3', kind:'transactions', type:'Plată', title:'Hosting', date:'2026-05-01', amount:'100', currency:'RON', rate:'1', ron:'100', deductible:'100', category:'Software'},
  {id:'t4', kind:'transactions', type:'Plată', title:'Laptop', date:'2026-03-15', amount:'6000', currency:'RON', rate:'1', ron:'6000', deductible:'0'},
  {id:'a1', kind:'assets', title:'Laptop', date:'2026-03-15', amount:'6000.00', life:'36'},
]}`);

// Recurring card
const off = run("recurringCard(data.rows[1])");
assert.match(off, /data-action="recurring-on"/);
assert.match(off, /<option selected>15<\/option>/, 'defaults to the invoice day');
run("data.recurring = {i1:{day:5, client:'c1', last:'2026-11'}}");
const on = run("recurringCard(data.rows[1])");
assert.match(on, /pe data de <strong>5<\/strong>/);
assert.match(on, /Ultima generată: noiembrie 2026/);
assert.equal(run("recurringCard({...data.rows[1], total:'-100'})"), '', 'no recurring for storno');
assert.equal(run("recurringCard({...data.rows[1], status:'Ciornă'})"), '');

// Fixed assets in the asset page
assert.match(run("depreciationCard(data.rows.find(row => row.id === 'a1'))"), /166,67 lei pe lună/);

// Annual report
const report = JSON.parse(JSON.stringify(run("annualReport('2026')")));
assert.equal(report.totals.income, 7100);
assert.equal(report.totals.deductible, 100);
assert.equal(Math.round(report.totals.depreciation * 100) / 100, 1500.03);
assert.equal(Math.round(report.totals.net * 100) / 100, 5499.97);
assert.deepEqual(report.clients.map(item => [item.name, item.ron]), [['Kunde GmbH',5100],['Client RO',2000]]);
assert.deepEqual(report.currencies.map(item => [item.currency, item.amount, item.ron]), [['EUR',1000,5100],['RON',2000,2000]]);
assert.equal(report.fx.length, 1);
assert.equal(Math.round(report.fx[0].difference), 100, 'received 5100 vs 5000 at the invoice rate');
const page = run("reportsPage('2026')");
assert.match(page, /Raport anual · 2026/);
assert.match(page, /<progress class="share-bar" max="100" value="72"><\/progress>/);
assert.match(page, /\+100,00 lei/);
assert.doesNotMatch(page, /style="/, 'no inline styles (CSP)');
assert.match(page, /<h2>Pe luni<\/h2>/);
assert.doesNotMatch(page, /report-movements/, 'a year lists no movements (that is the year-end register)');

// Monthly and quarterly reports
assert.equal(run("reportPeriod('2026-T2').from + ' ' + reportPeriod('2026-T2').to + ' ' + reportPeriod('2026-T1').prev + ' ' + reportPeriod('2026-T4').next"), '2026-04 2026-06 2025-T4 2027-T1');
assert.equal(run("reportPeriod('2026-q3').key"), '2026-T3');
assert.equal(run("reportPeriod('2026-13').kind + ' ' + reportPeriod('junk').key"), 'year 2026');
const april = JSON.parse(JSON.stringify(run("periodReport(reportPeriod('2026-04'))")));
assert.equal(april.totals.income, 7100);
assert.equal(april.totals.invoiced, 2000, 'WEB-2 issued in April; WEB-1 in March');
assert.equal(Math.round(april.totals.depreciation * 100) / 100, 166.67);
const q2 = JSON.parse(JSON.stringify(run("periodReport(reportPeriod('2026-T2'))")));
assert.deepEqual(q2.months.map(item => [item.month, item.income, item.deductible]), [['2026-04',7100,0],['2026-05',0,100],['2026-06',0,0]]);
assert.equal(Math.round(q2.totals.depreciation * 100) / 100, 500.01);
const monthPage = run("reportsPage('2026-04')");
assert.match(monthPage, /Raport lunar · aprilie 2026/);
assert.match(monthPage, /report-movements/);
assert.match(monthPage, /Plata WEB-1/);
assert.match(monthPage, /1\.000,00 EUR/);
assert.match(monthPage, /Perioada: 1 aprilie 2026 – 30 aprilie 2026/);
assert.match(monthPage, /period=2026-04/);
const quarterPage = run("reportsPage('2026-T2')");
assert.match(quarterPage, /Raport trimestrial · II 2026/);
assert.match(quarterPage, /Perioada: 1 aprilie 2026 – 30 iunie 2026/);
assert.doesNotMatch(quarterPage, /endpoint|period=2026-T2/, 'no accountant package for a quarter');
assert.match(quarterPage, /aria-pressed="true">Trimestrial/);
assert.doesNotMatch(run("reportsPage('2026-12')"), /2027-01/, 'no link to a month that has not started');

// E-mail texts follow the client: English for foreign clients, Romanian otherwise
const english = JSON.parse(JSON.stringify(run("invoiceEmailText(data.rows[1],'invoice')")));
assert.match(english.subject, /^Invoice WEB-1 · Popescu PFA$/);
assert.match(english.message, /1\.000,00 EUR, due on 2026-03-29/);
assert.match(english.message, /IBAN: RO49/);
const reminder = JSON.parse(JSON.stringify(run("invoiceEmailText(data.rows[2],'reminder')")));
assert.match(reminder.subject, /^Reamintire plată · factura WEB-2$/);
assert.match(run("invoiceView(data.rows[1])"), /data-action="email-invoice"/);
assert.match(run("emailHistory({emails:[{date:'2026-04-01T10:00:00+03:00', to:'ap@kunde.de', kind:'invoice'}]})"), /Trimisă la ap@kunde.de · 2026-04-01 10:00/);
// Invoice list totals per currency and client history
assert.equal(run("invoiceTotals(issuedInvoices())"), '2 facturi · 1.000,00 EUR + 2.000,00 RON ≈ <strong>7.000,00 lei</strong>');
run("invoicePeriod = '2025'");
assert.equal(run("issuedInvoices().filter(inInvoicePeriod).length"), 0);
run("invoicePeriod = '2026-04'");
assert.deepEqual(JSON.parse(JSON.stringify(run("issuedInvoices().filter(inInvoicePeriod).map(row => row.title)"))), ['WEB-2']);
const aprilSummary = run("invoiceSummary()");
assert.match(aprilSummary, /<h2>Facturat și încasat<\/h2>/);
assert.match(aprilSummary, /Facturat<\/p><strong>2\.000,00 <small>lei/);
assert.match(aprilSummary, /Încasat<\/p><strong>7\.100,00 <small>lei/);
assert.match(aprilSummary, /title="Față de martie 2026: 5\.000,00 lei">▼ 60%<\/span> față de martie 2026</, 'April invoiced 2000 vs March 5000');
assert.match(aprilSummary, /class="line-invoiced"/);
assert.match(aprilSummary, /Încasat<\/p><strong>7\.100,00 <small>lei<\/small><\/strong><span class="muted small"><span class="trend up" title="Față de martie 2026: 0,00 lei">▲<\/span> față de martie 2026</);
assert.match(aprilSummary, /class="line-invoiced" d="M[^"]*C/, 'smooth curve');
assert.equal(run("smoothPath([[0,10],[1,10],[2,0],[3,0]])").includes('NaN'), false);
assert.equal(run("smoothPath([[0,10],[1,10],[2,0],[3,0]])"), 'M0.0 10.0C0.3 10.0 0.7 10.0 1.0 10.0C1.3 10.0 1.7 0.0 2.0 0.0C2.3 0.0 2.7 0.0 3.0 0.0', 'flat stretches stay flat');
assert.doesNotMatch(aprilSummary, /today-line/, 'April is over');
assert.doesNotMatch(aprilSummary, /style="/, 'no inline styles (CSP)');
run("invoicePeriod = null");
const year = run("invoiceSummary()");
assert.match(year, /aria-pressed="true">An/);
assert.match(year, /today-line/);
assert.match(year, /data-invoice-step="1" aria-label="Perioada următoare" disabled/);
run("invoicePeriod = ''");
assert.match(run("invoiceSummary()"), /class="bar-invoiced"/);
assert.equal(run("niceCeiling(7100)"), 10000);
assert.equal(run("niceCeiling(1800)"), 2000);
run("invoicePeriod = ''");
const history = run("clientHistory(data.rows[0])");
assert.match(history, /Facturat EUR · 2026/);
assert.match(history, /totul încasat/);
assert.match(history, /plătește în medie cu 4 zile întârziere/, 'WEB-1 due 2026-03-29, paid 2026-04-02');
assert.match(history, /＋ Factură pentru Kunde GmbH/);
assert.match(history, /\/invoices\/new\?client=c1&from=i1/);
// IBAN suggested from the last invoice in the same currency
assert.equal(run("ibanForCurrency('EUR')"), 'RO49AAAA1B31007593840000');
assert.equal(run("ibanForCurrency('PLN')"), '');
// The "no invoice" bucket is not a client for the 80% dependency warning
run("data.rows = data.rows.map(row => row.kind === 'transactions' ? {...row, invoice:''} : row)");
assert.doesNotMatch(run("reportsPage('2026')"), /vine de la Fără factură asociată/);
// Storno: one per invoice, linked both ways
assert.match(run("stornoAction(data.rows[1])"), /data-action="storno"/);
run("data.rows.push({id:'s1', kind:'invoices', status:'Ciornă', title:'Storno WEB-1', correction:'WEB-1', client:'c1', currency:'EUR', rate:'5', total:'-1000', lines:[{title:'Dev', quantity:'1', price:'-1000'}]})");
assert.match(run("stornoAction(data.rows[1])"), /Continuă ciorna storno/);
assert.match(run("stornoNotice(data.rows[1])"), /ciornă storno/);
assert.notEqual(run("invoiceState(data.rows[1])"), 'Stornată', 'a storno draft does not cancel the invoice yet');
const stornoDraft = run("invoiceForm(data.rows.find(row => row.id === 's1'))");
assert.match(stornoDraft, /Ciornă storno · WEB-1/);
assert.match(stornoDraft, /la cursul facturii originale \(5 lei\)/);
run("data.rows.find(row => row.id === 's1').status = 'Emisă'");
assert.equal(run("stornoAction(data.rows[1])"), '', 'already cancelled');
assert.match(run("stornoNotice(data.rows[1])"), /stornată prin <a [^>]*>Storno WEB-1/);
assert.equal(run("stornoAction(data.rows.find(row => row.id === 's1'))"), '', 'no storno of a storno');
assert.match(run("stornoNotice(data.rows.find(row => row.id === 's1'))"), /Storno pentru factura <a /);
run("data.rows = data.rows.filter(row => row.id !== 's1')");
// EU VAT regime on the invoice and VIES on the client
run("data.mentions = {reverse:'Taxare inversă <art. 278>', reverse_en:'Reverse charge', exempt_310:'Scutit art. 310', exempt_310_en:'Exempt 310', outside_eu:'Neimpozabil', outside_eu_en:'Not subject', vies_days:'30'}");
const savedRegime = run("invoicePaper({...data.rows[1], issuer:{name:'P', vat:'RO1'}, client_snapshot:{country:'LT', taxid:'LT-LOCAL', vat_code:'LT100014934011'}, vat_regime:'reverse', vat_mention:'Taxare <veche>', vat_mention_en:'Old EN', vies_at_issue:{vat_code:'LT100014934011'}})");
assert.match(savedRegime, /Taxare &lt;veche&gt;/, 'the saved mention, escaped, not today\'s text');
assert.match(savedRegime, /LT100014934011/);
assert.match(savedRegime, /LT-LOCAL/, 'the local tax code is shown next to the EU VAT code');
assert.match(run("invoicePaper({...data.rows[1], client_snapshot:{country:'US'}, vat_regime:'outside_eu', vat_mention:'Neimpozabil', vat_mention_en:'Not subject'})"), /Not subject/);
run("data.rows.push({id:'c-lt', kind:'clients', title:'Data troops', country:'LT', vat_code:'LT100014934011', vies_status:'valid', vies_checked_at:'2026-12-01T10:00:00Z', type:'Firmă'})");
assert.equal(run("regimeFor(data.rows.find(row => row.id === 'c-lt')).vat_regime"), 'reverse');
assert.equal(run("viesWarning(data.rows.find(row => row.id === 'c-lt'))"), '', 'checked yesterday');
run("data.rows.find(row => row.id === 'c-lt').vies_checked_at = '2026-10-01T10:00:00Z'");
assert.match(run("viesWarning(data.rows.find(row => row.id === 'c-lt'))"), /mai mult de 30 de zile/);
run("data.mentions.vies_days = '90'");
assert.equal(run("viesWarning(data.rows.find(row => row.id === 'c-lt'))"), '', 'the threshold is a setting');
assert.match(run("viesWarning({...data.rows.find(row => row.id === 'c-lt'), vies_status:'neverificat', vies_checked_at:''})"), /nu are o verificare VIES/);
assert.equal(run("viesWarning({country:'GB', title:'UK', vies_status:'nu se aplică'})"), '', 'GB is outside the EU');
const clientForm = run("clientFields(data.rows.find(row => row.id === 'c-lt'))");
assert.match(clientForm, /name="vat_code"[^>]*value="LT100014934011"/);
assert.match(clientForm, /Valid în VIES/);
assert.match(clientForm, /data-action="vies-check"/);
assert.doesNotMatch(run("invoiceForm({kind:'invoices', status:'Ciornă', lines:[]})"), /name="no_reverse"/, 'the regime is automatic');
assert.match(run("mentionsCard()"), /Textele implicite sunt de confirmat cu contabilul/);
run("data.rows = data.rows.filter(row => row.id !== 'c-lt'); delete data.mentions");
// Annual taxes: the assistant's values fill the form, with the reason; ways to pay less; CAS thresholds
run("data.taxPrefill = {at:'2026-12-22T10:00:00+02:00', summary:'Aproape de prag.', fields:{cas_exempt:{value:'Nu', why:'Nu ești pensionar.'}, cass_exception:{value:'Nu știu', why:'?'}, income_exempt:{value:'Nu', why:''}, loss:{value:'0.00', why:''}, elected:{value:'', why:''}, paid:{value:'2430.00', why:'Plata ANAF din mai.'}, income:{value:'3000.00', why:'WEB-7.'}, costs:{value:'', why:''}}, optimizations:[{title:'Plătește abonamentul acum', text:'Se deduce în anul plății.', saving:'230.00', action:'Plătește până pe 31.', deadline:'2026-12-31', source:'https://static.anaf.ro/ghid'}]}");
run("data.scout = {hasKey:true}");
const taxes = run("taxScreen()");
assert.match(taxes, /name="paid"[^>]*value="2430.00"/);
assert.match(taxes, /<option selected>Nu<\/option>/);
assert.match(taxes, /Plata ANAF din mai\./);
assert.match(taxes, /≈ 230,00 lei economie/);
assert.match(taxes, /href="https:\/\/static\.anaf\.ro\/ghid"/);
assert.match(taxes, /Precompletează din nou/);
assert.match(taxes, /Contează anul în care plătești/);
assert.match(taxes, /Abonament sport/);
assert.match(taxes, /CAEN 9311, 9312 sau 9313/);
assert.match(taxes, /Cheltuielile tale din 2026/);
run("data.rows.push({id:'t-sw', kind:'transactions', type:'Plată', title:'GitHub', date:'2026-06-01', amount:'100', currency:'RON', rate:'1', ron:'100', deductible:'100', category:'Software și abonamente'})");
assert.match(run("taxCostCheck()"), /Software și abonamente · <strong>100,00 lei/, 'a cost paid in 2026 is found');
run("data.rows = data.rows.filter(row => row.id !== 't-sw')");
assert.match(run("taxCostCheck()"), /<strong>Telefon și internet<\/strong>/, 'nothing for phone: shown as an opportunity');
assert.match(run("taxThresholdNote({minimum:4050, net:49000, casBase:48600})"), /doar <strong>400,00 lei<\/strong> peste pragul de 12 salarii minime \(48\.600,00 lei\)[^]*12\.150,00 lei<\/strong> mai puțin CAS/);
assert.match(run("taxThresholdNote({minimum:4050, net:98000, casBase:97200})"), /pragul de 24 de salarii minime|pragul de 24 salarii minime/);
assert.match(run("taxThresholdNote({minimum:4050, net:47000, casBase:0})"), /sub pragul CAS de 12/);
assert.equal(run("taxThresholdNote({minimum:4050, net:70000, casBase:48600})"), '');
run("delete data.taxPrefill; delete data.scout");
// Employees and payroll, explained (same figures as estimatePayroll() in tests/taxes.php)
assert.deepEqual(JSON.parse(JSON.stringify(run("payrollMath(4325)"))), {gross:4325, cas:1081, cass:433, tax:281, cam:97, net:2530, budget:1892, total:4422});
assert.match(run("payrollGuide()"), /salariatul primește <strong>2\.530,00 lei<\/strong> net/);
assert.match(run("payrollGuide()"), /până pe <strong>25 ale lunii următoare<\/strong>/);
assert.doesNotMatch(run("payrollGuide()"), /style="/, 'no inline styles (CSP)');
run("data.rows.push({id:'e1', kind:'employees', title:'Maria Ionescu', date:'2026-04-01', amount:'4325'}, {id:'pr-1', kind:'payroll', title:'Salariu noiembrie', employee:'e1', period:'2026-11', gross:'4325', cas:'1081', cass:'433', tax:'281', cam:'50', extra:'0', net:'2530', budget:'1845', total:'4375'})");
const breakdown = run("payrollBreakdown(data.rows.find(row => row.id === 'pr-1'))");
assert.match(breakdown, /2\.530,00 lei<\/strong> către Maria Ionescu/);
assert.match(breakdown, /până pe <strong>25 dec\. 2026<\/strong>/);
assert.match(breakdown, /CAM introdus 50,00 lei; după cota obișnuită ar fi 97,00 lei/, 'an unusual amount is pointed out');
assert.match(breakdown, /type=D112/);
const cost = run("employeeCostCard(data.rows.find(row => row.id === 'e1'))");
assert.match(cost, /Costul tău total e <strong>4\.422,00 lei<\/strong>/);
assert.match(cost, /payroll\/new\?employee=e1&amp;period=2026-12|payroll\/new\?employee=e1&period=2026-12/);
run("data.rows = data.rows.filter(row => !['e1','pr-1'].includes(row.id))");
// Tax opportunities on the home page, as tasks
run("data.taxMinimum = 4050; data.summary = {net:'49000'}; data.scout = {hasKey:true}");
run("data.taxPrefill = {at:'2026-12-22T10:00:00+02:00', fields:{}, optimizations:[{title:'Plătește abonamentele pe 2027', text:'T', saving:'1240.00', action:'Plătește până pe 31.', deadline:'2026-12-31', source:''}]}");
let chances = JSON.parse(JSON.stringify(run("taxOpportunities()")));
const titles = chances.map(item => item.title);
assert.ok(titles.includes('Plătește abonamentele pe 2027'), 'the assistant\'s method');
assert.match(chances.find(item => item.key.startsWith('tax-ai:')).detail, /≈ 1\.240,00 lei/);
assert.ok(titles.some(title => /peste pragul CAS de 12 salarii minime/.test(title)), 'the CAS threshold');
assert.ok(titles.some(title => /^Cheltuieli deductibile neînregistrate în 2026/.test(title)));
// Benefits with a cap: the caps come from the server (TAX_CAPS), the euro ones in lei at the latest EUR rate in the records.
run("data.taxCaps = " + require('child_process').execFileSync('php', ['-r', 'require "src/bootstrap.php"; require "src/catalog.php"; require "src/service.php"; echo json_encode(TAX_CAPS);'], {cwd:path.join(__dirname, '..')}).toString());
assert.ok(titles.includes('Abonament sport: verifică dacă poți deduce'), 'no EUR rate yet: only the check');
run("data.rows.push({id:'i-eur', kind:'invoices', status:'Emisă', title:'WEB-9', currency:'EUR', rate:'5', rate_date:'2026-12-01', date:'2026-12-01', total:'10'})");
const capsNow = () => JSON.parse(JSON.stringify(run("taxOpportunities()")));
let sport = capsNow().find(item => item.key === 'tax-cap:2026:abonament-sport');
assert.equal(sport.title, 'Abonament sport: mai poți deduce ≈ 500,00 lei în 2026');
assert.match(sport.detail, /echivalentul a 100 EUR \(≈ 500,00 lei\)/);
assert.match(sport.detail, /Curs EUR 5 din/);
const protocol = capsNow().find(item => item.key === 'tax-cap:2026:protocol');
assert.equal(protocol.title, 'Protocol: mai poți deduce ≈ 980,00 lei în 2026');
assert.equal(protocol.due, '2026-12-31');
assert.match(protocol.detail, /2% din baza de calcul/);
assert.ok(capsNow().every(item => item.group === 'Optimizare taxe' && item.key.includes(':2026')), 'per year, one group');
// Partly used: what is left. A train ticket ("transport") is not a sport subscription.
run("data.rows.push({id:'t-gym', kind:'transactions', type:'Plată', title:'Abonament World Class', date:'2026-03-01', amount:'300', currency:'RON', rate:'1', ron:'300'})");
run("data.rows.push({id:'t-cfr', kind:'transactions', type:'Plată', title:'Bilet transport', date:'2026-03-02', amount:'90', currency:'RON', rate:'1', ron:'90'})");
sport = capsNow().find(item => item.key === 'tax-cap:2026:abonament-sport');
assert.equal(sport.title, 'Abonament sport: mai poți deduce ≈ 200,00 lei în 2026');
assert.match(sport.detail, /Folosit în 2026: 300,00 lei din ≈ 500,00 lei/);
// Over the cap: a warning, not hidden among the low items.
run("data.rows.find(row => row.id === 't-gym').ron = '600'");
const over = capsNow().find(item => item.key === 'tax-cap-over:2026:sport');
assert.ok(over && !over.low && /plafon depășit cu 100,00 lei/.test(over.title));
assert.ok(!capsNow().some(item => item.key === 'tax-cap:2026:abonament-sport'));
// Protocol: 2% of the net income with the protocol added back, (49000 + 200) × 2% = 984.
run("data.rows.push({id:'t-prot', kind:'transactions', type:'Plată', title:'Masă de protocol cu clientul', date:'2026-04-01', amount:'200', currency:'RON', rate:'1', ron:'200'})");
assert.equal(capsNow().find(item => item.key === 'tax-cap:2026:protocol').title, 'Protocol: mai poți deduce ≈ 784,00 lei în 2026');
assert.equal(run("recommendDeductible({title:'Masă de protocol cu clientul'}).category"), 'Protocol');
assert.equal(run("recommendDeductible({title:'Abonament World Class'}).category"), 'Abonament sport');
// Every task key is one the server accepts when it is closed (the pattern of the todo action in web.php).
const todoKey = new RegExp(fs.readFileSync(path.join(__dirname, '../src/web.php'), 'utf8').match(/action === 'todo'[\s\S]*?preg_match\('\/(.+?)\/D'/)[1]);
capsNow().forEach(item => assert.match(item.key, todoKey));
// The Annual taxes page shows the same line under each benefit.
assert.match(run("taxMethodsCard(null)"), /Plafon depășit în 2026: ai plătit 600,00 lei/);
run("data.rows = data.rows.filter(row => !['t-gym','t-cfr','t-prot','i-eur'].includes(row.id)); delete data.taxCaps");
// No assistant run this year: an invitation to run it instead.
run("data.taxPrefill = null");
assert.ok(JSON.parse(JSON.stringify(run("taxOpportunities()"))).some(item => item.key === 'tax-prefill:2026'));
run("delete data.taxMinimum; delete data.summary; delete data.scout; delete data.taxPrefill");
// Home page: every suggestion from the assistant has its ✕; a closed one leaves the home page only, the next takes its place.
run("data.scout = {news:[{id:'n1', status:'Nou', importance:'mare', title:'Noutate 1'}], advice:[{id:'a1', status:'Nou', kind:'tax', area:'Taxe', title:'Sfat 1', text:'T'}, {id:'a2', status:'Nou', kind:'tax', area:'Taxe', title:'Sfat 2', text:'T'}]}; data.todoDone = {}");
let preview = run("assistantPreview()");
assert.match(preview, /data-news-read="n1"/);
assert.match(preview, /data-home-hide="a1"/);
assert.doesNotMatch(preview, /Sfat 2/);
run("data.todoDone = {'home:a1':'2026-12-23'}");
preview = run("assistantPreview()");
assert.doesNotMatch(preview, /Sfat 1/);
assert.match(preview, /data-home-hide="a2"/);
run("delete data.scout; data.todoDone = {}");
console.log('Feature UI tests passed.');
