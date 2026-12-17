<?php
declare(strict_types=1);

$storage = sys_get_temp_dir() . '/contur-export-test-' . bin2hex(random_bytes(4));
mkdir($storage . '/attachments', 0700, true);
putenv('PFA_STORAGE=' . $storage);
require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';

$fail = static function (string $message) use ($storage): never { fwrite(STDERR, $message . "\n"); exit(1); };
if (!class_exists('ZipArchive')) { echo "Zip extension missing, skipping export test.\n"; exit(0); }
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
efSchema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA', 'taxid' => '12345678', 'address' => 'Str. A 1', 'city' => 'Cluj-Napoca', 'county' => 'CJ'])]);
$client = saveStandard($db, 'clients', ['title' => '=HYPERLINK("x")', 'taxid' => '87654321', 'country' => 'RO', 'address' => 'Str. B 2', 'city' => 'Cluj-Napoca', 'county' => 'CJ', 'type' => 'Firmă'], null);
$input = ['client' => $client['id'], 'series' => 'WEB', 'currency' => 'RON', 'date' => '2026-11-10', 'due' => '2026-11-24',
    'lines' => [['title' => 'Serviciu', 'unit' => 'buc', 'quantity' => '1', 'price' => '1000', 'vat' => '0']]];
$older = saveInvoice($db, ['date' => '2026-10-05', 'due' => '2026-10-20'] + $input, saveInvoice($db, ['date' => '2026-10-05', 'due' => '2026-10-20'] + $input, null, false), true);
$invoice = saveInvoice($db, $input, saveInvoice($db, $input, null, false), true);
try {
    saveInvoice($db, ['date' => '2026-11-01', 'due' => '2026-11-20'] + $input, saveInvoice($db, ['date' => '2026-11-01', 'due' => '2026-11-20'] + $input, null, false), true);
    $fail('O factură datată înaintea ultimei din serie trebuie refuzată.');
} catch (DomainException $error) {
    if (!str_contains($error->getMessage(), 'înaintea ultimei facturi')) $fail($error->getMessage());
}
$storno = ['date' => '2026-11-12', 'due' => '2026-11-12', 'lines' => [['title' => 'Storno', 'unit' => 'buc', 'quantity' => '1', 'price' => '-250', 'vat' => '0']]] + $input;
saveInvoice($db, $storno, saveInvoice($db, $storno, null, false), true);
$payment = saveStandard($db, 'transactions', ['title' => 'Încasare WEB-2', 'type' => 'Încasare', 'date' => '2026-11-20', 'amount' => '1000', 'currency' => 'RON', 'method' => 'Bancă', 'invoice' => $invoice['id']], null);
file_put_contents($storage . '/attachments/file1', '%PDF-1.4 bon');
file_put_contents($storage . '/attachments/file2', '%PDF-1.4 al doilea');
writeRecord($db, 'transactions', ['attachments' => [['id' => 'file1', 'name' => 'bon.pdf', 'mime' => 'application/pdf'], ['id' => 'file2', 'name' => 'bon.pdf', 'mime' => 'application/pdf']]]
    + array_diff_key($payment, ['id' => 1, 'kind' => 1, 'revision' => 1]), $payment);
saveStandard($db, 'assets', ['title' => 'Laptop', 'date' => '2026-03-15', 'amount' => '6000', 'life' => '36'], null);

$zipPath = $storage . '/out.zip';
$summary = accountantExport($db, '2026-11', $zipPath);
if ($summary['invoices'] !== 2 || $summary['transactions'] !== 1 || $summary['assets'] !== 1 || $summary['xml'] !== 2 || $summary['documents'] !== 2) $fail('Rezumat: ' . json_encode($summary));
$zip = new ZipArchive();
$zip->open($zipPath);
$names = [];
for ($index = 0; $index < $zip->numFiles; $index++) $names[] = $zip->getNameIndex($index);
sort($names);
$expected = ['CITESTE-MA.txt', 'achizitii.csv', 'documente/transactions/2026-11-20 Încasare-WEB-2-bon (2).pdf', 'documente/transactions/2026-11-20 Încasare-WEB-2-bon.pdf',
    'efactura/WEB-2.xml', 'efactura/WEB-3.xml', 'facturi-emise.csv', 'incasari-plati.csv', 'mijloace-fixe.csv', 'registru-incasari-plati.csv'];
if ($names !== $expected) $fail('Fișiere: ' . json_encode($names, JSON_UNESCAPED_UNICODE));
$invoices = $zip->getFromName('facturi-emise.csv');
if (!str_contains($invoices, "WEB-2;2026-11-10") || str_contains($invoices, 'WEB-1;')) $fail('Doar facturile din noiembrie.');
if (!str_contains($invoices, ';-250.00;') || str_contains($invoices, "'-250")) $fail('Sumele negative (storno) rămân numere: ' . $invoices);
if (!str_contains($invoices, "'=HYPERLINK")) $fail('Formulele din CSV trebuie neutralizate.');
if (!str_contains($zip->getFromName('incasari-plati.csv'), ';WEB-2')) $fail('Încasarea trebuie legată de factură.');
if (!str_contains($zip->getFromName('registru-incasari-plati.csv'), '1;2026-11-20;;"Încasare WEB-2";;1000.00;;')) $fail('Registrul: ' . $zip->getFromName('registru-incasari-plati.csv'));
if (str_contains($zip->getFromName('CITESTE-MA.txt'), 'LA SFÂRȘITUL ANULUI')) $fail('Lista de tipărit doar în pachetul anual.');
if (!str_contains($zip->getFromName('mijloace-fixe.csv'), 'Laptop;2026-03-15;6000.00;36;1500.03')) $fail('Amortizarea anului: ' . $zip->getFromName('mijloace-fixe.csv'));
if ($zip->getFromName('documente/transactions/2026-11-20 Încasare-WEB-2-bon.pdf') !== '%PDF-1.4 bon') $fail('Documentul atașat.');
if ($zip->getFromName('documente/transactions/2026-11-20 Încasare-WEB-2-bon (2).pdf') !== '%PDF-1.4 al doilea') $fail('Al doilea document cu același nume.');
if (!str_contains($zip->getFromName('efactura/WEB-2.xml'), '<cbc:ID>WEB-2</cbc:ID>')) $fail('XML e-Factura.');
$zip->close();
$year = accountantExport($db, '2026', $zipPath);
if ($year['invoices'] !== 3) $fail('Anul conține toate facturile.');
$zip->open($zipPath);
if (!str_contains($zip->getFromName('CITESTE-MA.txt'), 'Registrul-inventar la 31.12.2026')) $fail('Pachetul anual spune ce se tipărește.');
$zip->close();
try { accountantExport($db, '2026-1', $zipPath); $fail('Perioadă invalidă.'); } catch (DomainException) {}
array_map('unlink', glob($storage . '/attachments/*'));
rmdir($storage . '/attachments');
@unlink($zipPath);
rmdir($storage);
echo "Accountant export tests passed.\n";
