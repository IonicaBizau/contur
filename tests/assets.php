<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };

foreach ([['amount' => '0', 'life' => '36'], ['amount' => '6000', 'life' => '6'], ['amount' => 'abc', 'life' => '36'], ['amount' => '6000', 'life' => '36', 'date' => '']] as $bad) {
    try { saveStandard($db, 'assets', $bad + ['title' => 'X', 'date' => '2026-03-15'], null); $fail('Trebuia refuzat: ' . json_encode($bad)); } catch (DomainException) {}
}
$laptop = saveStandard($db, 'assets', ['title' => 'Laptop', 'date' => '2026-03-15', 'amount' => '6000', 'life' => '36'], null);
$schedule = depreciationSchedule($laptop);
if ($schedule !== ['2026' => '1500.03', '2027' => '2000.04', '2028' => '2000.04', '2029' => '499.89']) $fail('Plan greșit: ' . json_encode($schedule));
if (array_sum(array_map('floatval', $schedule)) !== 6000.0) $fail('Totalul trebuie să fie valoarea de intrare.');

$income = saveStandard($db, 'transactions', ['title' => 'Încasare', 'type' => 'Încasare', 'date' => '2026-05-01', 'amount' => '10000', 'currency' => 'RON', 'method' => 'Bancă'], null);
$payment = saveStandard($db, 'transactions', ['title' => 'Plată laptop', 'type' => 'Plată', 'date' => '2026-03-15', 'amount' => '6000', 'currency' => 'RON', 'method' => 'Bancă', 'deductible' => '0'], null);
$summary = summary(records($db), '2026');
if ($summary['depreciation'] !== '1500.03' || $summary['deductible'] !== '1500.03' || $summary['net'] !== '8499.97') $fail('Rezumat: ' . json_encode($summary));
if (summary(records($db), '2030')['depreciation'] !== '0.00') $fail('După amortizare nu mai rămâne nimic.');
echo "Fixed asset tests passed.\n";
