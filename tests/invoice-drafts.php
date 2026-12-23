<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';

$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA', 'taxid' => '123', 'address' => 'Test'])]);
$client = saveStandard($db, 'clients', ['title' => 'Client test'], null);
$input = [
    'client' => $client['id'], 'date' => '2026-01-10', 'due' => '2026-01-20',
    'currency' => 'EUR', 'rate' => '4.', 'rate_date' => '2026-01-10', 'rate_source' => 'BNR',
    'lines' => [
        ['title' => 'Serviciu incomplet', 'unit' => '', 'quantity' => '', 'price' => '12.', 'vat' => '0'],
        ['title' => '', 'unit' => 'buc', 'quantity' => '1', 'price' => '', 'vat' => '0'],
        ['title' => 'Serviciu complet', 'unit' => 'buc', 'quantity' => '2', 'price' => '10.50', 'vat' => '0'],
    ],
];
$draft = saveInvoice($db, $input, null, false);
$stored = record($db, $draft['id']);
if ($stored['lines'] !== $input['lines'] || $stored['rate'] !== '4.' || $stored['total'] !== '21.00') {
    throw new RuntimeException('Pozițiile incomplete sau totalul ciornei nu au fost păstrate corect.');
}
try {
    saveInvoice($db, $input, $draft, true);
    throw new RuntimeException('O factură incompletă nu trebuie emisă.');
} catch (DomainException $expected) {
}
$input['rate'] = '4.9';
try {
    saveInvoice($db, $input, $draft, true);
    throw new RuntimeException('O factură cu poziții incomplete nu trebuie emisă.');
} catch (DomainException $expected) {
}
$input['currency'] = 'RON';
$input['lines'] = [['title' => 'Serviciu complet', 'unit' => 'buc', 'quantity' => '2', 'price' => '10.50', 'vat' => '0']];
$issued = saveInvoice($db, $input, $draft, true);
if ($issued['status'] !== 'Emisă' || $issued['total'] !== '21.00' || $issued['number'] !== 1) {
    throw new RuntimeException('Emiterea facturii complete a eșuat.');
}
$input['series'] = 'WEB';
$newer = saveInvoice($db, $input, null, false);
$ordered = records($db, 'invoices');
if ($ordered[0]['id'] !== $newer['id'] || $ordered[0]['series'] !== 'WEB') {
    throw new RuntimeException('Facturile nu sunt ordonate după ultima salvare.');
}
$input['series'] = 'PFA';
$updated = saveInvoice($db, $input, $newer, false);
$ordered = records($db, 'invoices');
if ($ordered[0]['id'] !== $updated['id'] || $ordered[0]['series'] !== 'PFA') {
    throw new RuntimeException('Seria ultimei facturi salvate nu a fost actualizată.');
}
$product = saveStandard($db, 'products', ['title' => 'Mentenanță site', 'title_en' => 'Website maintenance', 'description' => 'Backup zilnic',
    'description_en' => 'Daily backups', 'type' => 'Serviciu', 'unit' => 'lună', 'unit_en' => 'month', 'price' => '300', 'currency' => 'RON'], null);
$saved = record($db, $product['id']);
if (($saved['title_en'] ?? '') !== 'Website maintenance' || ($saved['unit_en'] ?? '') !== 'month' || ($saved['description_en'] ?? '') !== 'Daily backups') {
    throw new RuntimeException('Nomenclatorul nu păstrează traducerea.');
}
$input['lines'] = [['title' => 'Mentenanță site', 'title_en' => 'Website maintenance', 'description' => 'Backup zilnic', 'description_en' => 'Daily backups',
    'unit' => 'lună', 'quantity' => '1', 'price' => '300', 'vat' => '0']];
$bilingual = saveInvoice($db, $input, null, false);
if (($bilingual['lines'][0]['title_en'] ?? '') !== 'Website maintenance') {
    throw new RuntimeException('Ciorna nu păstrează traducerea.');
}
$bilingual = saveInvoice($db, $input, $bilingual, true);
if (($bilingual['lines'][0]['description_en'] ?? '') !== 'Daily backups' || isset($issued['lines'][0]['title_en'])) {
    throw new RuntimeException('Factura emisă nu păstrează corect traducerea.');
}
$xml = efUbl($db, ['issuer' => ['name' => 'Test PFA', 'taxid' => '123', 'address' => 'Str. A 1', 'city' => 'Cluj-Napoca', 'county' => 'CJ'],
    'client_snapshot' => ['title' => 'Client test', 'address' => 'Str. B 2', 'city' => 'Cluj-Napoca', 'county' => 'CJ', 'country' => 'RO']] + $bilingual);
if (!str_contains($xml, '<cbc:Name>Mentenanță site</cbc:Name>') || !str_contains($xml, '<cbc:Description>Backup zilnic | EN: Website maintenance | Daily backups</cbc:Description>')) {
    throw new RuntimeException('XML-ul e-Factura nu conține descrierea bilingvă.');
}
// Invoices issued before the regime was saved: reverse charge for an EU business client, unless turned off on the invoice.
$hidden = saveInvoice($db, ['no_reverse' => 'Da'] + $input, null, false);
if (($hidden['no_reverse'] ?? '') !== 'Da') {
    throw new RuntimeException('Ciorna nu păstrează opțiunea fără taxare inversă.');
}
$euInvoice = ['issuer' => ['name' => 'Test PFA', 'taxid' => '123', 'vat' => 'RO123', 'address' => 'Str. A 1', 'city' => 'Cluj-Napoca', 'county' => 'CJ'],
    'client_snapshot' => ['title' => 'Kunde GmbH', 'taxid' => 'DE123456789', 'address' => 'Musterstr. 1', 'city' => 'Berlin', 'country' => 'DE']]
    + array_diff_key($bilingual, array_flip(['vat_regime', 'vat_mention', 'vat_mention_en', 'vies_at_issue']));
if (!str_contains(efUbl($db, $euInvoice), 'VATEX-EU-AE') || str_contains(efUbl($db, ['no_reverse' => 'Da'] + $euInvoice), 'VATEX-EU-AE')) {
    throw new RuntimeException('XML-ul e-Factura nu respectă opțiunea de taxare inversă.');
}
echo "Invoice draft tests passed.\n";
