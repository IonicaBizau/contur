<?php
declare(strict_types=1);
// Reminders: next dates, "done", validation, the e-mail alerts and the calendar.

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
foreach ([['2026-01-31', 'Lunar', '2026-02-28'], ['2026-03-15', 'La 3 luni', '2026-06-15'], ['2026-08-31', 'La 6 luni', '2027-02-28'], ['2028-02-29', 'Anual', '2029-02-28'],
    ['2026-12-20', 'Anual', '2027-12-20'], ['2026-12-20', 'O singură dată', '']] as [$date, $repeat, $next]) {
    if (reminderNext($date, $repeat) !== $next) $fail('Data următoare pentru ' . $date . ' ' . $repeat . ': ' . reminderNext($date, $repeat));
}
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
$client = saveStandard($db, 'clients', ['title' => 'Pixel Pirați SRL'], null);
foreach ([['title' => 'X'], ['title' => 'X', 'date' => '2026-12-20', 'lead' => '400'], ['title' => 'X', 'date' => '2026-12-20', 'repeat' => 'Săptămânal']] as $bad) {
    try { saveStandard($db, 'reminders', $bad, null); $fail('Acceptat: ' . json_encode($bad)); } catch (DomainException) {}
}
$domain = saveStandard($db, 'reminders', ['title' => 'Facturează reînnoirea domeniului exemplu.ro', 'date' => '2026-12-28', 'repeat' => 'Anual', 'lead' => '14', 'client' => $client['id'], 'invoice' => 'inv1', 'body' => '89 lei'], null);
$once = saveStandard($db, 'reminders', ['title' => 'Sună contabilul', 'date' => '2026-12-18'], null);
if ($once['repeat'] !== 'O singură dată' || $once['lead'] !== '7' || $once['status'] !== 'Activ') $fail('Valori implicite: ' . json_encode($once, JSON_UNESCAPED_UNICODE));

// The notice day e-mails once, the day itself once more; nothing before the notice.
$keys = static fn(string $day): array => array_values(array_filter(array_column(collectAlerts(records($db), [], [], '', new DateTimeImmutable($day)), 'key'), static fn(string $key): bool => str_starts_with($key, 'reminder:')));
if (array_filter($keys('2026-12-13'), static fn(string $key): bool => str_contains($key, $domain['id'])) || $keys('2026-12-10') !== []) $fail('Prea devreme: ' . json_encode($keys('2026-12-13')));
$notice = array_values(array_filter(collectAlerts(records($db), [], [], '', new DateTimeImmutable('2026-12-14')), static fn(array $alert): bool => str_starts_with($alert['key'], 'reminder:' . $domain['id'])))[0] ?? null;
if (!$notice || $notice['url'] !== 'invoices/new?from=inv1' || $notice['action'] !== 'Pregătește factura' || !str_contains($notice['title'], 'Pixel Pirați SRL') || !str_contains($notice['detail'], 'se repetă anual')) $fail('Anunțul: ' . json_encode($notice, JSON_UNESCAPED_UNICODE));
if ($keys('2026-12-28') !== ['reminder:' . $once['id'] . ':2026-12-18:day', 'reminder:' . $domain['id'] . ':2026-12-28:day'] && $keys('2026-12-28') !== ['reminder:' . $domain['id'] . ':2026-12-28:day', 'reminder:' . $once['id'] . ':2026-12-18:day']) $fail('În ziua lor: ' . json_encode($keys('2026-12-28')));
if ($keys('2026-12-14') === [] || array_filter(collectAlerts(records($db), [], [], '', new DateTimeImmutable('2026-12-28'), ['reminders']), static fn(array $alert): bool => str_starts_with($alert['key'], 'reminder:'))) $fail('Funcția oprită.');

// Done: the yearly one moves on a year, the one-time one ends and stops alerting.
$moved = reminderDone($db, $domain['id'], new DateTimeImmutable('2026-12-20'));
$ended = reminderDone($db, $once['id']);
if ($moved['date'] !== '2027-12-28' || $moved['done_at'] !== '2026-12-20' || $moved['status'] !== 'Activ' || $ended['status'] !== 'Finalizat') $fail('Gata: ' . json_encode([$moved, $ended], JSON_UNESCAPED_UNICODE));
if ($keys('2026-12-28') !== []) $fail('După „gata” nu mai anunță.');
if (saveStandard($db, 'reminders', ['title' => 'Sună contabilul', 'date' => '2026-12-18'], record($db, $once['id']))['status'] !== 'Finalizat') $fail('Starea rămâne la editare.');
try { reminderDone($db, $client['id']); $fail('Gata pe altceva decât un memento.'); } catch (DomainException) {}

// Calendar: active reminders, not the finished ones.
$calendar = array_values(array_filter(calendarItems(records($db), new DateTimeImmutable('2026-12-20')), static fn(array $item): bool => ($item['source'] ?? '') === 'reminder'));
if (count($calendar) !== 1 || $calendar[0]['date'] !== '2027-12-28' || $calendar[0]['target_kind'] !== 'reminders') $fail('Calendar: ' . json_encode($calendar, JSON_UNESCAPED_UNICODE));
// Only some lines of the invoice: kept on the reminder and in the e-mail link.
try { saveStandard($db, 'reminders', ['title' => 'X', 'date' => '2027-01-10', 'lines' => '0;2'], null); $fail('Linii invalide.'); } catch (DomainException) {}
$line = saveStandard($db, 'reminders', ['title' => 'Facturează din nou: Domeniu', 'date' => '2027-01-10', 'repeat' => 'Anual', 'lead' => '14', 'client' => $client['id'], 'invoice' => 'inv2', 'lines' => '0,2'], null);
$alert = array_values(array_filter(collectAlerts(records($db), [], [], '', new DateTimeImmutable('2026-12-28')), static fn(array $item): bool => str_contains($item['key'], $line['id'])))[0] ?? null;
if ($line['lines'] !== '0,2' || ($alert['url'] ?? '') !== 'invoices/new?from=inv2&lines=0,2') $fail('Liniile în e-mail: ' . json_encode($alert, JSON_UNESCAPED_UNICODE));
echo "Reminder tests passed.\n";
