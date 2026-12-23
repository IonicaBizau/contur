<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$today = new DateTimeImmutable('2026-12-11');

// Template: escaping, links and plain-text version.
$mail = emailTemplate('Titlu <b>', 'Intro & detalii', [['title' => 'Grup', 'items' => [['title' => 'Furnizor "X" <SRL>', 'detail' => 'd', 'url' => 'efactura', 'action' => 'Fă ceva']]]], 'https://pfa.exemplu.ro/');
if (str_contains($mail['html'], '<SRL>') || !str_contains($mail['html'], 'Furnizor &quot;X&quot; &lt;SRL&gt;') || !str_contains($mail['html'], 'Titlu &lt;b&gt;')) $fail('HTML neescapat.');
if (!str_contains($mail['html'], 'href="https://pfa.exemplu.ro/efactura"') || !str_contains($mail['text'], 'https://pfa.exemplu.ro/efactura')) $fail('Linkul lipsește.');
if (str_contains(emailTemplate('T', 'I', [['title' => 'G', 'items' => [['title' => 'x', 'url' => 'a/b']]]])['html'], 'href="a/b"')) $fail('Fără adresa aplicației nu se pun linkuri relative.');

// Alerts.
$rows = [
    ['id' => 'c1', 'kind' => 'clients', 'title' => 'Client RO'],
    ['id' => 'i1', 'kind' => 'invoices', 'status' => 'Emisă', 'title' => 'WEB-1', 'client_name' => 'Client RO', 'client_snapshot' => ['country' => 'RO'],
        'date' => '2026-12-08', 'due' => '2026-12-10', 'currency' => 'RON', 'total' => '500', 'efactura' => ['status' => 'Respinsă', 'checked_at' => '2026-12-09T10:00:00+02:00', 'message' => 'BR-RO-010']],
    ['id' => 'i2', 'kind' => 'invoices', 'status' => 'Emisă', 'title' => 'WEB-2', 'client_name' => 'Client RO', 'client_snapshot' => ['country' => 'DE'],
        'date' => '2026-11-01', 'due' => '2026-11-15', 'currency' => 'EUR', 'total' => '100'],
    ['id' => 't1', 'kind' => 'transactions', 'type' => 'Încasare', 'invoice' => 'i2', 'date' => '2026-11-20', 'amount' => '100', 'currency' => 'EUR'],
    ['id' => 'i3', 'kind' => 'invoices', 'status' => 'Ciornă', 'title' => 'Ciornă', 'client_name' => 'Client RO', 'date' => '2026-12-05', 'total' => '300', 'currency' => 'EUR', 'recurring_from' => 'i0'],
    ['id' => 'k1', 'kind' => 'calendar', 'title' => 'D212', 'type' => 'Obligatoriu', 'status' => 'Deschis', 'date' => '2026-12-15'],
    ['id' => 'k2', 'kind' => 'calendar', 'title' => 'Departe', 'type' => 'Obligatoriu', 'status' => 'Deschis', 'date' => '2027-02-15'],
];
$messages = [
    ['id' => '100', 'cif' => '111', 'type' => 'FACTURA PRIMITA', 'fetched' => '2026-12-10T08:00:00+02:00', 'summary' => ['supplier' => 'Furnizor SRL', 'number' => 'F-9', 'date' => '2026-12-09', 'total' => '119.00', 'currency' => 'RON']],
    ['id' => '99', 'cif' => '111', 'type' => 'FACTURA PRIMITA', 'fetched' => '2026-11-01T08:00:00+02:00', 'summary' => []],
    ['id' => '101', 'cif' => '222', 'type' => 'FACTURA TRIMISA', 'fetched' => '2026-12-10T08:00:00+02:00', 'summary' => []],
];
$ef = ['refresh_token' => 'r', 'refresh_expires_at' => $today->modify('+10 days')->getTimestamp(), 'last_error' => ''];
$alerts = collectAlerts($rows, $messages, $ef, '2026-12-01T00:00:00+02:00', $today);
$keys = array_column($alerts, 'key');
$expect = ['ef-in:100', 'ef-rejected:i1:2026-12-09T10:00:00+02:00', 'unpaid:i1:2026-12-10', 'draft:i3', 'due:k1:D212:2026-12-15:week'];
foreach ($expect as $key) {
    if (!in_array($key, $keys, true)) $fail('Lipsește alerta ' . $key . ': ' . json_encode($keys));
}
foreach (['ef-in:99', 'ef-in:101', 'unpaid:i2:2026-11-15'] as $key) {
    if (in_array($key, $keys, true)) $fail('Alertă în plus: ' . $key);
}
if (!array_filter($keys, static fn(string $key): bool => str_starts_with($key, 'ef-reconnect:'))) $fail('Lipsește alerta de reconectare.');
if (array_filter($keys, static fn(string $key): bool => str_contains($key, 'Departe'))) $fail('Termenele îndepărtate nu se trimit.');
$received = $alerts[array_search('ef-in:100', $keys, true)];
if ($received['title'] !== 'Furnizor SRL · F-9' || !str_contains($received['detail'], '119,00 RON')) $fail('Alerta pentru factura primită: ' . json_encode($received));

$only = alertEmail([$received], ['name' => 'Popescu PFA'], 'https://x.ro/');
if ($only['subject'] !== 'Factură nouă în e-Factura: Furnizor SRL · F-9') $fail('Subiect: ' . $only['subject']);
$all = alertEmail($alerts, ['name' => 'Popescu PFA'], 'https://x.ro/');
if ($all['subject'] !== 'Contur: ' . count($alerts) . ' lucruri de făcut' || !str_contains($all['html'], 'Factură primită în SPV') || !str_contains($all['html'], 'De făcut')) $fail('E-mail combinat: ' . $all['subject']);

// runAlerts: MailerSend payload, sent once, messages from before the first run are skipped.
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
efSchema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA', 'notification_email' => 'eu@exemplu.ro', 'mail_from' => 'contur@exemplu.ro'])]);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['app_url', 'https://pfa.exemplu.ro/']);
saveMailerSend($db, ['token' => 'mlsn.' . str_repeat('a', 40)]);
$insert = static fn(string $id, string $fetched) => query($db, 'INSERT INTO efactura_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [$id, '111', 'FACTURA PRIMITA', '202612100800', '', '', json(['supplier' => 'Furnizor SRL', 'number' => 'F-' . $id]), $fetched]);
$insert('1', '2026-01-01T00:00:00+02:00');
$calls = [];
$http = static function (string $url, array $headers, string $body) use (&$calls): array { $calls[] = [$url, $headers, json_decode($body, true)]; return [202, '']; };
if (runAlerts($db, $today, $http) !== 0 || $calls) $fail('Mesajele vechi nu se trimit la prima rulare.');
$insert('2', date(DATE_ATOM, time() + 5));
if (runAlerts($db, $today, $http) !== 1 || count($calls) !== 1) $fail('Factura nouă trebuia trimisă.');
[$url, $headers, $payload] = $calls[0];
if ($url !== MAILERSEND_API || !in_array('Authorization: Bearer mlsn.' . str_repeat('a', 40), $headers, true)) $fail('Cerere MailerSend greșită.');
if ($payload['from']['email'] !== 'contur@exemplu.ro' || $payload['to'] !== [['email' => 'eu@exemplu.ro']] || $payload['subject'] !== 'Factură nouă în e-Factura: Furnizor SRL · F-2'
    || !str_contains($payload['html'], 'https://pfa.exemplu.ro/purchases/new?efactura_message=2') || $payload['text'] === '') $fail('Conținut MailerSend: ' . json_encode($payload));
if (runAlerts($db, $today, $http) !== 0 || count($calls) !== 1) $fail('O alertă se trimite o singură dată.');
$insert('3', date(DATE_ATOM, time() + 10));
$failing = static fn(): array => [422, json_encode(['message' => 'The given data was invalid.', 'errors' => ['from.email' => ['The from.email domain must be verified. #MS42207']]])];
try { runAlerts($db, $today, $failing); $fail('Eroarea MailerSend trebuia raportată.'); } catch (DomainException $error) {
    if (!str_contains($error->getMessage(), 'MS42207')) $fail('Mesaj de eroare: ' . $error->getMessage());
}
if (runAlerts($db, $today, $http) !== 1) $fail('După o eroare, alerta se trimite la următoarea rulare.');
if (saveMailerSend($db, ['remove' => true])['mailersend'] !== false || mailerSendToken($db) !== '') $fail('Tokenul nu a fost șters.');
try { saveMailerSend($db, ['token' => 'scurt']); $fail('Token invalid acceptat.'); } catch (DomainException) {}

$digest = digestEmail("Rezumat Contur pentru noiembrie 2026 · X\n\nÎncasări: 1,00 lei\n  · WEB-8 · restant\n", '');
if (!str_contains($digest['html'], 'Rezumat Contur pentru noiembrie 2026') || !str_contains($digest['text'], 'WEB-8 · restant')) $fail('Rezumatul lunar.');
// Monthly declarations: D390 for November (invoice to a German company) is e-mailed a week before 25 December,
// and not once it is filed, marked as filed on the home page, or the VAT feature is off. D112 with an employee.
$near = new DateTimeImmutable('2026-12-20');
$staff = [...$rows, ['id' => 'e1', 'kind' => 'employees', 'title' => 'Ana', 'date' => '2026-11-03']];
$declared = static fn(array $list, array $off = [], array $done = []): array => array_values(array_filter(array_column(collectAlerts($list, [], [], '', $near, $off, $done), 'title'),
    static fn(string $title): bool => str_starts_with($title, 'Depune')));
if ($declared($staff) !== ['Depune D390 pentru noiembrie 2026', 'Depune D112 pentru noiembrie 2026']) $fail('Declarațiile lunii: ' . json_encode($declared($staff), JSON_UNESCAPED_UNICODE));
$d390 = array_values(array_filter(collectAlerts($rows, [], [], '', $near), static fn(array $alert): bool => str_contains($alert['title'], 'D390')))[0];
if ($d390['url'] !== 'vat/2026-11' || $d390['action'] !== 'Vezi declarația' || !str_contains($d390['detail'], '2026-12-25')) $fail('Alerta D390: ' . json_encode($d390, JSON_UNESCAPED_UNICODE));
if ($declared([...$rows, ['id' => 'f1', 'kind' => 'filings', 'type' => 'D390', 'status' => 'Depusă', 'period' => '2026-11', 'title' => 'D390']])) $fail('Declarație depusă.');
if ($declared($rows, [], ['d390:2026-11' => true]) || $declared($rows, ['vat']) || $declared($staff, ['vat', 'staff'])) $fail('Marcată ca depusă sau funcție oprită.');
if (array_filter(collectAlerts($rows, $messages, $ef, '2026-12-01T00:00:00+02:00', $today, ['efactura']), static fn(array $alert): bool => str_starts_with($alert['key'], 'ef-'))) $fail('e-Factura oprită.');
// December is still running: its declarations come in January.
if (array_filter(calendarItems($rows, new DateTimeImmutable('2026-12-20')), static fn(array $item): bool => ($item['key'] ?? '') === 'd390:2026-12')) $fail('Luna curentă nu e încă de declarat.');

// D301 is for those not registered for VAT: a VAT payer (art. 316) reports these purchases in D300, so no D301 alert; D390 stays.
$abroad = [...$rows, ['id' => 'sx', 'kind' => 'suppliers', 'title' => 'Figma Inc', 'country' => 'US'], ['id' => 'px', 'kind' => 'purchases', 'title' => 'Figma', 'supplier' => 'sx', 'date' => '2026-11-10', 'amount' => '60', 'currency' => 'RON', 'rate' => '1', 'ron' => '60']];
$titles = static fn(array $profile): array => array_values(array_filter(array_column(collectAlerts($abroad, [], [], '', $near, [], [], $profile), 'title'), static fn(string $title): bool => str_starts_with($title, 'Depune')));
if ($titles([]) !== ['Depune D390 pentru noiembrie 2026', 'Depune D301 pentru noiembrie 2026 și plătește TVA-ul'] || $titles(['vat_payer' => 'Da']) !== ['Depune D390 pentru noiembrie 2026']) $fail('Plătitor de TVA: ' . json_encode([$titles([]), $titles(['vat_payer' => 'Da'])], JSON_UNESCAPED_UNICODE));

echo "Notification tests passed.\n";
