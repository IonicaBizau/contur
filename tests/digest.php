<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$profile = ['name' => 'Popescu PFA', 'vat' => 'RO123'];
$rows = [
    ['id' => 'c1', 'kind' => 'clients', 'title' => 'Kunde GmbH'],
    ['id' => 'i1', 'kind' => 'invoices', 'status' => 'Emisă', 'title' => 'WEB-7', 'client_name' => 'Kunde GmbH', 'client_snapshot' => ['country' => 'DE', 'type' => 'Firmă'],
        'date' => '2026-11-10', 'due' => '2026-11-24', 'currency' => 'EUR', 'total' => '1000', 'rate' => '5', 'ron' => '5000'],
    ['id' => 'i2', 'kind' => 'invoices', 'status' => 'Emisă', 'title' => 'WEB-8', 'client_name' => 'Client RO', 'client_snapshot' => ['country' => 'RO'],
        'date' => '2026-11-15', 'due' => '2026-11-30', 'currency' => 'RON', 'total' => '2000', 'rate' => '1', 'ron' => '2000'],
    ['id' => 't1', 'kind' => 'transactions', 'type' => 'Încasare', 'invoice' => 'i1', 'date' => '2026-11-20', 'amount' => '1000', 'currency' => 'EUR', 'rate' => '5.1', 'ron' => '5100'],
    ['id' => 't2', 'kind' => 'transactions', 'type' => 'Plată', 'date' => '2026-11-03', 'amount' => '60', 'currency' => 'RON', 'rate' => '1', 'ron' => '60'],
    ['id' => 's1', 'kind' => 'suppliers', 'title' => 'Google Ireland', 'country' => 'IE'],
    ['id' => 'p1', 'kind' => 'purchases', 'supplier' => 's1', 'date' => '2026-11-01', 'amount' => '12', 'currency' => 'EUR', 'rate' => '5', 'ron' => '60'],
];
$digest = monthlyDigest($rows, $profile, new DateTimeImmutable('2026-12-02'));
foreach (['Rezumat Contur pentru noiembrie 2026 · Popescu PFA', 'Încasări: 5.100,00 lei', 'Plăți: 60,00 lei', 'Facturi emise: 2',
    'Facturi restante (1):', 'WEB-8 · Client RO · scadentă 2026-11-30 · rest 2.000,00 RON', 'De depus D390 până pe 25 decembrie: o factură către firme din UE și servicii cumpărate din străinătate.',
    'De depus D301 până pe 25 decembrie: servicii din străinătate 60,00 lei, TVA 13,00 lei.'] as $expected) {
    if (!str_contains($digest, $expected)) $fail('Lipsește: ' . $expected . "\n" . $digest);
}
if (str_contains($digest, 'WEB-7 ·')) $fail('WEB-7 e încasată, nu restantă.');
if (monthlyDigest([], $profile, new DateTimeImmutable('2026-12-02')) !== null) $fail('Fără activitate nu se trimite nimic.');
$noVat = monthlyDigest($rows, ['name' => 'X'], new DateTimeImmutable('2026-12-02'));
if (str_contains($noVat, 'D301')) $fail('Fără cod de TVA nu se cere D301.');
$january = monthlyDigest(array_map(static fn(array $row): array => isset($row['date']) ? ['date' => str_replace('2026-11', '2026-12', $row['date'])] + $row : $row, $rows), $profile, new DateTimeImmutable('2027-01-03'));
if (!str_contains($january, 'decembrie 2026') || !str_contains($january, '25 ianuarie')) $fail('Trecerea în anul următor: ' . $january);
echo "Monthly digest tests passed.\n";
