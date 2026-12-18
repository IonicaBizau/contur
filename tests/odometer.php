<?php
declare(strict_types=1);
// Odometer readings for the trip log: validation and storage per vehicle and month.

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
$car = saveStandard($db, 'vehicles', ['title' => 'Dacia', 'type' => 'Comodat', 'consumption' => '6.5'], null);
$client = saveStandard($db, 'clients', ['title' => 'Client'], null);
foreach ([['vehicle' => $client['id'], 'month' => '2026-11'], ['vehicle' => $car['id'], 'month' => '2026-13'], ['vehicle' => $car['id'], 'month' => '2026-11', 'start' => '12a'],
    ['vehicle' => $car['id'], 'month' => '2026-11', 'start' => '1000', 'end' => '900'], ['vehicle' => $car['id'], 'month' => '2026-11', 'end' => '3000000']] as $bad) {
    try { saveOdometer($db, $bad); $fail('Acceptat: ' . json_encode($bad)); } catch (DomainException) {}
}
saveOdometer($db, ['vehicle' => $car['id'], 'month' => '2026-11', 'start' => '154.230', 'end' => '']);
$all = saveOdometer($db, ['vehicle' => $car['id'], 'month' => '2026-12', 'start' => '155 010', 'end' => '155600']);
if ($all[$car['id']] !== ['2026-11' => ['start' => '154230', 'end' => ''], '2026-12' => ['start' => '155010', 'end' => '155600']] || odometers($db) !== $all) $fail('Salvate: ' . json_encode($all));
saveOdometer($db, ['vehicle' => $car['id'], 'month' => '2026-11', 'start' => '', 'end' => '']);
if (isset(odometers($db)[$car['id']]['2026-11'])) $fail('Golite.');
if (saveStandard($db, 'vehicles', ['title' => 'Dacia', 'consumption' => '7'], record($db, $car['id']))['consumption'] !== '7') $fail('Consumul vehiculului.');
echo "Odometer tests passed.\n";
