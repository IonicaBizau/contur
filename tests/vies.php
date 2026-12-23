<?php
declare(strict_types=1);
// EU VAT: VIES status on the client, the regime saved on the invoice at issue, the migration and "Corectează mențiunea".

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';

$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA', 'taxid' => '123', 'address' => 'Str. A 1', 'city' => 'Cluj-Napoca', 'county' => 'CJ',
    'vat_payer' => 'Nu', 'vat' => 'RO12345678', 'vat_since' => '2025-01-01'])]);
$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$client = static fn(array $fields): array => saveStandard($db, 'clients', $fields + ['type' => 'Firmă', 'address' => 'Str. 1', 'city' => 'X'], null);

// Clients as they were before the VIES fields: the migration gives them a status.
$old = static fn(array $fields): array => writeRecord($db, 'clients', $fields + ['type' => 'Firmă', 'address' => 'Str. 1', 'city' => 'X']);
$lt = $old(['title' => 'Data troops', 'country' => 'LT', 'taxid' => 'LT100014934011']);
$pl = $old(['title' => 'Polska', 'country' => 'PL', 'taxid' => '5260250274']);
$pt = $old(['title' => 'Portugal', 'country' => 'PT', 'taxid' => '501234567']);
$gb = $old(['title' => 'UK Ltd', 'country' => 'GB', 'taxid' => '12345678']);
$us = $old(['title' => 'US Inc', 'country' => 'US', 'taxid' => '12-3456789']);
$ec = $old(['title' => 'Ecuador SA', 'country' => 'EC', 'taxid' => '1790012345001']);
$ro = $old(['title' => 'Client RO', 'country' => 'RO', 'taxid' => '14399840', 'county' => 'CJ']);
migrateVies($db);
migrateVies($db);    // runs once
$status = static fn(array $row): string => record($db, $row['id'])['vies_status'] ?? '';
foreach ([[$lt, 'valid'], [$pl, 'invalid'], [$pt, 'invalid'], [$gb, 'nu se aplică'], [$us, 'nu se aplică'], [$ec, 'nu se aplică'], [$ro, '']] as [$row, $expected]) {
    if ($status($row) !== $expected) $fail('Migrare ' . $row['country'] . ': ' . $status($row) . ' în loc de ' . $expected);
}
if (record($db, $lt['id'])['vat_code'] !== 'LT100014934011' || record($db, $pl['id'])['vat_code'] !== '' || record($db, $pl['id'])['taxid'] !== '5260250274') $fail('Migrare: codul TVA UE separat de codul local.');

// Saving a client: changing the EU VAT code needs a new check; outside the EU there is nothing to check.
$de = $client(['title' => 'DE GmbH', 'country' => 'DE', 'taxid' => 'HRB 123', 'vat_code' => '123456789']);
if ($de['vat_code'] !== 'DE123456789' || $de['vies_status'] !== 'neverificat') $fail('Client nou UE: ' . json_encode($de));
$checked = recordViesCheck($db, $de, ['valid' => true, 'request_date' => '2026-12-22T05:00:00Z', 'request_id' => 'WAPI1', 'name' => 'DE GMBH', 'address' => 'Berlin', 'code' => 'DE123456789']);
if ($checked['vies_status'] !== 'valid' || $checked['vies_proof']['request_id'] !== 'WAPI1' || $checked['vies_checked_at'] === '') $fail('Dovada verificării VIES.');
$same = saveStandard($db, 'clients', array_diff_key($checked, array_flip(['id', 'kind', 'revision'])), $checked);
if ($same['vies_status'] !== 'valid') $fail('Salvarea fără schimbarea codului păstrează verificarea.');
$changed = saveStandard($db, 'clients', ['vat_code' => 'DE999999999'] + array_diff_key($same, array_flip(['id', 'kind', 'revision'])), $same);
if ($changed['vies_status'] !== 'neverificat' || $changed['vies_proof'] !== []) $fail('Codul schimbat cere o verificare nouă.');
if ($client(['title' => 'GB 2', 'country' => 'GB', 'vat_code' => 'GB123'])['vies_status'] !== 'nu se aplică') $fail('GB e în afara UE.');

// The regime of each invoice, decided at issue.
$lines = [['title' => 'Dezvoltare software', 'unit' => 'oră', 'quantity' => '10', 'price' => '50', 'vat' => '0']];
$issue = static function (array $client, string $date = '2026-12-10') use ($db, $lines): array {
    $input = ['client' => $client['id'], 'series' => 'WEB', 'currency' => $client['country'] === 'RO' ? 'RON' : 'EUR', 'rate' => '5', 'rate_date' => '2026-12-09', 'rate_source' => 'BNR',
        'date' => $date, 'due' => '2026-12-31', 'language' => 'Engleză', 'lines' => $lines];
    return saveInvoice($db, $input, saveInvoice($db, $input, null, false), true);
};
$mentions = invoiceMentions($db);
$invoices = [];
foreach (['LT' => [$lt, 'reverse'], 'PL' => [$pl, 'exempt_310'], 'PT' => [$pt, 'exempt_310'], 'GB' => [$gb, 'outside_eu'], 'US' => [$us, 'outside_eu'], 'EC' => [$ec, 'outside_eu'], 'RO' => [$ro, 'ro']] as $country => [$row, $regime]) {
    $invoice = $issue(record($db, $row['id']));
    $invoices[$country] = $invoice;
    if ($invoice['vat_regime'] !== $regime) $fail('Regim ' . $country . ': ' . $invoice['vat_regime'] . ' în loc de ' . $regime);
    if ($regime !== 'ro' && $invoice['vat_mention'] !== $mentions[$regime]) $fail('Mențiunea ' . $country . ': ' . $invoice['vat_mention']);
    if ($regime === 'ro' && $invoice['vat_mention'] !== '') $fail('România: fără mențiune nouă.');
}
if ($invoices['LT']['vies_at_issue']['status'] !== 'valid' || $invoices['LT']['vies_at_issue']['vat_code'] !== 'LT100014934011') $fail('Statusul VIES la emitere.');
if ($invoices['PL']['vies_at_issue']['status'] !== 'invalid') $fail('PL: status la emitere.');

// e-Factura: LT reverse charge with the client's EU VAT code; PL and GB outside the reverse charge, with their mention.
$xml = efUbl($db, $invoices['LT']);
if (!str_contains($xml, '<cbc:ID>AE</cbc:ID>') || !str_contains($xml, 'LT100014934011') || !str_contains($xml, h($mentions['reverse']))) $fail('XML LT: taxare inversă.');
$xml = efUbl($db, $invoices['PL']);
if (str_contains($xml, '<cbc:ID>AE</cbc:ID>') || !str_contains($xml, h($mentions['exempt_310']))) $fail('XML PL: fără taxare inversă, cu art. 310.');
if (!str_contains(efUbl($db, $invoices['GB']), h($mentions['outside_eu']))) $fail('XML GB: mențiunea pentru afara UE.');

// An issued invoice does not change when the client or the texts change later.
$lithuania = record($db, $lt['id']);
saveStandard($db, 'clients', ['vat_code' => '', 'country' => 'PL'] + array_diff_key($lithuania, array_flip(['id', 'kind', 'revision'])), $lithuania);
saveInvoiceMentions($db, ['reverse' => 'Text nou'] + $mentions);
$again = record($db, $invoices['LT']['id']);
if ($again['vat_regime'] !== 'reverse' || $again['vat_mention'] !== $mentions['reverse'] || $again['client_snapshot']['country'] !== 'LT') $fail('Factura emisă s-a schimbat după modificarea clientului.');
if (!str_contains(efUbl($db, $again), 'LT100014934011')) $fail('XML-ul facturii emise s-a schimbat.');
saveInvoiceMentions($db, $mentions);

// Corectează mențiunea: storno with the original's regime and reference, then a new invoice with today's regime. The original stays as it was.
$poland = record($db, $pl['id']);
$valid = recordViesCheck($db, saveStandard($db, 'clients', ['vat_code' => 'PL5260250274'] + array_diff_key($poland, array_flip(['id', 'kind', 'revision'])), $poland),
    ['valid' => true, 'request_date' => '', 'request_id' => '', 'name' => '', 'address' => '', 'code' => 'PL5260250274']);
$original = record($db, $invoices['PL']['id']);
$pair = correctRegime($db, $original);
if ($pair['storno']['correction'] !== $original['title'] || $pair['replacement']['replaces'] !== $original['title']) $fail('Corectare: legăturile.');
if (correctRegime($db, $original)['replacement']['id'] !== $pair['replacement']['id']) $fail('Corectarea de două ori creează aceleași ciorne.');
$stornoIssued = saveInvoice($db, $pair['storno'], $pair['storno'], true);
if ($stornoIssued['vat_regime'] !== 'exempt_310' || bccomp($stornoIssued['total'], '-' . $original['total'], 2) !== 0) $fail('Storno-ul repetă regimul și valorile, cu minus.');
if (!str_contains(efUbl($db, $stornoIssued), '<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>' . $original['title'])) $fail('Storno: referința la factura inițială în XML.');
$replacement = saveInvoice($db, $pair['replacement'], $pair['replacement'], true);
if ($replacement['vat_regime'] !== 'reverse' || $replacement['replaces'] !== $original['title'] || $replacement['vies_at_issue']['vat_code'] !== 'PL5260250274') $fail('Factura nouă: regim corect. ' . json_encode($replacement['vat_regime']));
if ($replacement['total'] !== $original['total']) $fail('Factura nouă are aceleași linii.');
if (record($db, $original['id']) != $original) $fail('Factura inițială nu se modifică.');
try { correctRegime($db, $original); $fail('După emiterea storno-ului nu se mai corectează.'); } catch (DomainException) {}

echo "VIES and VAT regime tests passed.\n";
