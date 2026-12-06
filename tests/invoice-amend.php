<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA', 'taxid' => '123', 'address' => 'Str. A 1'])]);
$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$client = saveStandard($db, 'clients', ['title' => 'Client test'], null);
$base = ['client' => $client['id'], 'series' => 'WEB', 'currency' => 'RON', 'due' => '2026-03-31', 'language' => 'Română',
    'lines' => [['title' => 'Serviciu', 'unit' => 'buc', 'quantity' => '1', 'price' => '100', 'vat' => '0']]];
$issue = static function (string $date) use ($db, $base): array {
    $draft = saveInvoice($db, ['date' => $date] + $base, null, false);
    return saveInvoice($db, ['date' => $date] + $base, $draft, true);
};
$first = $issue('2026-03-01');
$second = $issue('2026-03-10');
$third = $issue('2026-03-20');
if ([$first['title'], $second['title'], $third['title']] !== ['WEB-1', 'WEB-2', 'WEB-3']) $fail('Numerotare: ' . $second['title']);

// Plain save of an issued invoice is still refused.
try { saveInvoice($db, $base + ['date' => '2026-03-10'], $second, false); $fail('Salvarea simplă a unei facturi emise trebuie refuzată.'); } catch (DomainException) {}

// Amend: same number, new content, history kept.
$changed = ['date' => '2026-03-12', 'lines' => [['title' => 'Serviciu corectat', 'unit' => 'buc', 'quantity' => '2', 'price' => '150', 'vat' => '0']]] + $base;
$amended = saveInvoice($db, $changed, $second, false, true);
if ($amended['title'] !== 'WEB-2' || $amended['number'] !== 2 || $amended['status'] !== 'Emisă' || $amended['total'] !== '300.00' || $amended['ron'] !== '300.00') $fail('Modificarea nu păstrează numărul sau totalul.');
if ($amended['id'] !== $second['id'] || ($amended['amendments'] ?? 0) !== 1 || empty($amended['amended_at'])) $fail('Marcajul de modificare lipsește.');
if ((int) query($db, 'SELECT COUNT(*) FROM invoice_numbers WHERE series = ?', ['WEB'])->fetchColumn() !== 3) $fail('Nu trebuie alocat un număr nou.');
$history = query($db, 'SELECT snapshot FROM audit_log WHERE record_id = ? ORDER BY rowid', [$second['id']])->fetchAll(PDO::FETCH_COLUMN);
if (!array_filter($history, static fn(string $snapshot): bool => str_contains($snapshot, '"total":"100.00"') && str_contains($snapshot, '"status":"Emis'))) $fail('Versiunea anterioară lipsește din istoric.');

// Amending keeps the e-mail history.
$mailed = writeRecord($db, 'invoices', ['emails' => [['date' => '2026-03-12T10:00:00+02:00', 'to' => 'a@b.ro', 'kind' => 'invoice']]] + array_diff_key(record($db, $second['id']), ['id' => 1, 'kind' => 1, 'revision' => 1]), record($db, $second['id']));
if ((saveInvoice($db, $changed, $mailed, false, true)['emails'][0]['to'] ?? '') !== 'a@b.ro') $fail('Istoricul e-mailurilor se pierde la modificare.');

// Dates must stay between the neighbours in the series.
foreach (['2026-02-28', '2026-03-21'] as $date) {
    try { saveInvoice($db, ['date' => $date] + $changed, record($db, $second['id']), false, true); $fail('Data ' . $date . ' trebuie refuzată.'); }
    catch (DomainException $error) { if (!str_contains($error->getMessage(), 'cronologic')) $fail($error->getMessage()); }
}
// Series cannot be changed by sending another one.
$moved = saveInvoice($db, ['series' => 'ALT'] + $changed, record($db, $second['id']), false, true);
if ($moved['series'] !== 'WEB' || $moved['title'] !== 'WEB-2') $fail('Seria nu trebuie să se schimbe.');

// Locks: sent to e-Factura, or already reversed by storno.
$sent = writeRecord($db, 'invoices', ['efactura' => ['status' => 'Validată', 'index' => '55']] + record($db, $first['id']), record($db, $first['id']));
if (!str_contains((string) invoiceLock($db, $sent), 'e-Factura')) $fail('Factura validată trebuie blocată.');
try { saveInvoice($db, ['date' => '2026-03-01'] + $base, $sent, false, true); $fail('Factura validată nu se modifică.'); } catch (DomainException) {}
$pending = writeRecord($db, 'invoices', ['efactura' => ['status' => '', 'index' => '77']] + record($db, $third['id']), record($db, $third['id']));
if (invoiceLock($db, $pending) === null) $fail('O factură încărcată fără răspuns trebuie blocată.');
$rejected = writeRecord($db, 'invoices', ['efactura' => ['status' => 'Respinsă', 'index' => '77', 'message' => 'eroare']] + $pending, $pending);
if (invoiceLock($db, $rejected) !== null) $fail('Factura respinsă se poate corecta.');
$fixed = saveInvoice($db, ['date' => '2026-03-20'] + $base, $rejected, false, true);
if (isset($fixed['efactura'])) $fail('După corectarea unei facturi respinse, starea e-Factura se resetează.');
writeRecord($db, 'invoices', ['kind' => 'invoices', 'status' => 'Ciornă', 'title' => 'Storno WEB-2', 'correction' => 'WEB-2', 'lines' => []]);
if (!str_contains((string) invoiceLock($db, record($db, $second['id'])), 'storno')) $fail('Factura stornată trebuie blocată.');
echo "Invoice amend tests passed.\n";
