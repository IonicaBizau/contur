<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA', 'taxid' => '123', 'address' => 'Str. A 1', 'due_days' => '14'])]);
$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$client = saveStandard($db, 'clients', ['title' => 'Client lunar'], null);
$input = ['client' => $client['id'], 'series' => 'WEB', 'currency' => 'EUR', 'rate' => '5', 'rate_date' => '2026-10-15', 'rate_source' => 'BNR',
    'language' => 'Engleză', 'date' => '2026-10-15', 'due' => '2026-10-29', 'notes' => 'Perioada: {luna}',
    'lines' => [['title' => 'Mentenanță · {luna}', 'title_en' => 'Maintenance · {month}', 'unit' => 'lună', 'quantity' => '1', 'price' => '300', 'vat' => '0']]];
$invoice = saveInvoice($db, $input, saveInvoice($db, $input, null, false), true);

try { saveRecurring($db, ['id' => $invoice['id'], 'active' => true, 'day' => 31]); $fail('Ziua 31 trebuie refuzată.'); } catch (DomainException) {}
$settings = saveRecurring($db, ['id' => $invoice['id'], 'active' => true, 'day' => 5]);
if ($settings[$invoice['id']] !== ['day' => 5, 'client' => $client['id'], 'last' => '2026-10']) $fail('Setarea nu a fost salvată: ' . json_encode($settings));

if (runRecurring($db, new DateTimeImmutable('2026-10-20')) !== []) $fail('Luna modelului nu generează nimic.');
if (runRecurring($db, new DateTimeImmutable('2026-11-04')) !== []) $fail('Înainte de ziua aleasă nu se generează.');
$created = runRecurring($db, new DateTimeImmutable('2026-11-05'));
if (count($created) !== 1) $fail('Trebuia generată o ciornă.');
$draft = $created[0];
if ($draft['status'] !== 'Ciornă' || $draft['client'] !== $client['id'] || $draft['currency'] !== 'EUR' || $draft['series'] !== 'WEB' || $draft['language'] !== 'Engleză') $fail('Ciorna nu copiază antetul.');
if ($draft['date'] !== '2026-11-05' || $draft['due'] !== '2026-11-19') $fail('Data/scadența greșite: ' . $draft['date'] . ' ' . $draft['due']);
if ($draft['lines'][0]['title'] !== 'Mentenanță · noiembrie 2026' || $draft['lines'][0]['title_en'] !== 'Maintenance · November 2026') $fail('Înlocuirea {luna}/{month}: ' . json_encode($draft['lines'][0]));
if ($draft['notes'] !== 'Perioada: noiembrie 2026' || $draft['total'] !== '300.00') $fail('Mențiuni sau total greșite.');
if (runRecurring($db, new DateTimeImmutable('2026-11-28')) !== []) $fail('O singură ciornă pe lună.');
if ($db->inTransaction()) $fail('runRecurring trebuie să închidă tranzacția proprie.');
$drafts = array_filter(records($db, 'invoices'), static fn(array $row): bool => $row['status'] === 'Ciornă' && str_starts_with($row['date'], '2026-11'));
if (count($drafts) !== 1) $fail('Exact o ciornă pentru noiembrie: ' . count($drafts));
if (count(runRecurring($db, new DateTimeImmutable('2027-01-10'))) !== 1) $fail('Luna următoare (după o pauză) generează o ciornă.');

// One template per client: activating another invoice replaces the first.
$second = saveInvoice($db, ['date' => '2026-12-01', 'due' => '2026-12-15'] + $input, saveInvoice($db, ['date' => '2026-12-01', 'due' => '2026-12-15'] + $input, null, false), true);
$settings = saveRecurring($db, ['id' => $second['id'], 'active' => true, 'day' => 1]);
if (isset($settings[$invoice['id']]) || !isset($settings[$second['id']])) $fail('Un singur model per client.');
$settings = saveRecurring($db, ['id' => $second['id'], 'active' => false]);
if ($settings !== []) $fail('Oprirea șterge modelul.');
try { saveRecurring($db, ['id' => $draft['id'], 'active' => true, 'day' => 1]); $fail('O ciornă nu poate fi model.'); } catch (DomainException) {}
echo "Recurring invoice tests passed.\n";
