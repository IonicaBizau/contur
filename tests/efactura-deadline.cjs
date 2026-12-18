'use strict';
// e-Factura deadline: 5 working days without weekends and public holidays (OUG 89/2025), 5 calendar days before 2026.
// The page (app.js) and the server (service.php) must agree on every day.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'public_html/assets/app.js'), 'utf8');
const piece = name => { const start = source.indexOf('function ' + name + '('); return source.slice(start, source.indexOf('\n}\n', start) + 2); };
const context = vm.createContext({});
vm.runInContext(['publicHolidays', 'efacturaDeadline', 'addInvoiceDays'].map(piece).join('\n'), context);
const page = date => vm.runInContext('efacturaDeadline(' + JSON.stringify(date) + ')', context);

const known = {
    '2025-12-30': '2026-01-04',    // issued in 2025: 5 calendar days
    '2026-01-02': '2026-01-13',    // 6 and 7 January are holidays
    '2026-04-09': '2026-04-20',    // Orthodox Easter 2026: Good Friday 10 April, Easter Monday 13 April
    '2026-05-27': '2026-06-04',    // Pentecost Monday and Children's Day, 1 June
    '2026-12-22': '2026-12-30',    // Christmas
    '2027-04-28': '2027-05-07',    // Easter 2027 (2 May) and 1 May
};
for (const [issued, due] of Object.entries(known)) assert.equal(page(issued), due, 'page ' + issued);

const days = [];
for (let day = new Date(Date.UTC(2025, 11, 1)); day < new Date(Date.UTC(2028, 0, 1)); day = new Date(day.getTime() + 86400000)) days.push(day.toISOString().slice(0, 10));
const server = JSON.parse(execFileSync('php', ['-r', 'require $argv[1]; require $argv[2]; echo json_encode(array_map("efacturaDeadline", json_decode($argv[3], true)));',
    path.join(root, 'src/bootstrap.php'), path.join(root, 'src/service.php'), JSON.stringify(days)]));
days.forEach((day, index) => assert.equal(page(day), server[index], 'page and server differ for ' + day));
for (const [issued, due] of Object.entries(known)) assert.equal(server[days.indexOf(issued)], due, 'server ' + issued);
console.log('e-Factura deadline tests passed (' + days.length + ' days).');
