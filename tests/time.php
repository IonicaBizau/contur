<?php
declare(strict_types=1);
// Time tracking: projects, the timer, manual entries, the share token and exactly what the client's report contains.

require dirname(__DIR__) . '/src/bootstrap.php';
foreach (['catalog', 'service', 'efactura', 'notify', 'time'] as $file) require ROOT . "/src/$file.php";

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$refused = static function (callable $work, string $message) use ($fail): void { try { $work(); } catch (DomainException) { return; } $fail($message); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA', 'taxid' => '99887766', 'notification_email' => 'privat@exemplu.ro'])]);
$now = strtotime('2026-12-16 10:00:00');
$act = static fn(string $action, array $input = [], int $after = 0): array => timeAction($db, $action, $input, $now + $after);

// Durations.
foreach (['1:30' => 90, '1.5' => 90, '1,25' => 75, '2h' => 120, '45m' => 45, '1h 30m' => 90, '0:05' => 5, '24:00' => 1440] as $text => $minutes) {
    if (timeDuration((string) $text) !== $minutes) $fail("Durata $text: " . timeDuration((string) $text));
}
foreach (['', '0', 'abc', '1:75', '-1', '25', '24:01'] as $bad) $refused(static fn() => timeDuration($bad), "Durată acceptată: $bad");

// Projects.
$client = saveStandard($db, 'clients', ['title' => 'Kunde GmbH', 'country' => 'DE', 'taxid' => 'DE555'], null);
$other = saveStandard($db, 'clients', ['title' => 'Alt Client SRL'], null);
$refused(static fn() => $act('time-project', ['title' => '']), 'Proiect fără nume.');
$refused(static fn() => $act('time-project', ['title' => 'X', 'rate' => '-5']), 'Tarif negativ.');
$refused(static fn() => $act('time-project', ['title' => 'X', 'language' => 'Franceză']), 'Limbă necunoscută.');
$base = ['title' => 'Magazin', 'client' => $client['id'], 'rate' => '45,50', 'currency' => 'eur', 'budget' => '10', 'language' => 'Engleză'];
$project = $act('time-project', $base)['record'];
$second = $act('time-project', ['title' => 'Proiect secret', 'client' => $client['id']])['record'];
if ($project['rate'] !== '45.50' || $project['currency'] !== 'EUR' || $project['share'] !== '') $fail('Proiect: ' . json_encode($project));

// Timer: one at a time, rounded to whole minutes, description editable while it runs.
$first = $act('time-start', ['project' => $project['id'], 'title' => 'Design'])['record'];
$act('time-note', ['id' => $first['id'], 'title' => 'Design coș']);
$next = $act('time-start', ['project' => $second['id'], 'title' => 'ASCUNS'], 3620)['record'];
$stopped = record($db, $first['id']);
if ($stopped['running'] || $stopped['minutes'] !== 60 || $stopped['title'] !== 'Design coș') $fail('Al doilea cronometru îl oprește pe primul: ' . json_encode($stopped));
if ($act('time-stop', ['id' => $next['id']], 3625)['record']['minutes'] !== 1) $fail('Minimum un minut.');
$refused(static fn() => $act('time-stop', ['id' => $next['id']]), 'Oprit de două ori.');
$refused(static fn() => $act('time-save', ['project' => $project['id'], 'date' => '2026-12-17', 'duration' => '1:00']), 'Dată în viitor.');
$refused(static fn() => $act('time-save', ['project' => $client['id'], 'date' => '2026-12-15', 'duration' => '1:00']), 'Client în loc de proiect.');
$entry = $act('time-save', ['project' => $project['id'], 'date' => '2026-12-15', 'duration' => '1:30', 'title' => 'Discuție'])['record'];
$refused(static fn() => $act('time-save', ['id' => $entry['id'], 'revision' => 9, 'project' => $project['id'], 'date' => '2026-12-15', 'duration' => '2:00']), 'Revizie veche.');

// Invoices: states, only this client, drafts hidden.
$invoice = static fn(string $title, string $total, array $extra = []): array => writeRecord($db, 'invoices', $extra + ['status' => 'Emisă', 'title' => $title, 'number' => 1, 'client' => $client['id'],
    'date' => '2026-11-01', 'due' => '2026-12-30', 'currency' => 'EUR', 'total' => $total, 'correction' => '', 'notes' => 'NOTA', 'iban' => 'IBAN1',
    'lines' => [['title' => 'Servicii', 'title_en' => 'Services', 'quantity' => '1.0000', 'unit' => 'buc', 'price' => $total, 'total' => $total]]]);
$pay = static fn(array $row, string $amount) => saveStandard($db, 'transactions', ['title' => 'x', 'date' => '2026-11-02', 'type' => 'Încasare', 'amount' => $amount, 'currency' => 'EUR', 'rate' => '5', 'method' => 'Bancă', 'invoice' => $row['id']], null);
$pay($invoice('A-1', '100.00'), '100');
$pay($invoice('A-2', '100.00'), '40');
$invoice('A-3', '100.00');
$invoice('A-4', '100.00', ['due' => '2026-12-01']);
$invoice('A-5', '100.00');
$invoice('A-6', '-100.00', ['correction' => 'A-5']);
$invoice('CIORNĂ', '100.00', ['status' => 'Ciornă']);
$invoice('B-1', '100.00', ['client' => $other['id']]);

// Sharing.
if (sharedProject($db, '') !== null || sharedProject($db, str_repeat('0', 40)) !== null) $fail('Token greșit acceptat.');
$shared = $act('time-share', ['id' => $project['id'], 'mode' => 'on'])['record'];
if (!preg_match('/^[a-f0-9]{40}$/D', $shared['share']) || sharedProject($db, $shared['share'])['id'] !== $project['id']) $fail('Tokenul nu deschide proiectul.');
if ($act('time-share', ['id' => $project['id'], 'mode' => 'on'])['record']['share'] !== $shared['share']) $fail('Linkul existent trebuie păstrat.');

$report = timeReport($db, record($db, $project['id']), $now + 7200);
if (array_column($report['entries'], 'minutes') !== [60, 90] || $report['client'] !== 'Kunde GmbH' || $report['language'] !== 'en') $fail('Raport: ' . json_encode($report));
if ($report['rate'] !== '' || $report['budget'] !== '' || $report['invoices'] !== []) $fail('Tariful, bugetul și facturile sunt ascunse implicit.');
$saved = $act('time-project', ['id' => $project['id'], 'revision' => $shared['revision'], 'show_invoices' => '1', 'show_amounts' => '1', 'show_budget' => '1'] + $base)['record'];
if ($saved['share'] !== $shared['share']) $fail('Modificarea proiectului păstrează linkul.');
$report = timeReport($db, $saved, $now + 7200);
$states = array_column($report['invoices'], 'status', 'title');
ksort($states);
if ($states !== ['A-1' => 'paid', 'A-2' => 'partial', 'A-3' => 'due', 'A-4' => 'overdue', 'A-5' => 'cancelled', 'A-6' => 'credit']) $fail('Stări facturi: ' . json_encode($states));
if (array_column($report['invoices'], 'left', 'title')['A-2'] !== '60.00' || $report['invoices'][0]['lines'][0]['title'] !== 'Services') $fail('Detalii factură.');
if (timeReport($db, $saved, $now, 'ro')['language'] !== 'en' || $report['language_switch']) $fail('Fără buton, limba este fixă.');
$saved['language_switch'] = '1';
$romanian = timeReport($db, $saved, $now, 'ro');
if ($romanian['language'] !== 'ro' || $romanian['invoices'][0]['lines'][0]['title'] !== 'Servicii' || timeReport($db, $saved, $now, 'xx')['language'] !== 'en') $fail('Schimbarea limbii.');
if ($report['rate'] !== '45.50' || $report['budget'] !== '10') $fail('Tarif și buget vizibile.');
foreach (['ASCUNS', 'Proiect secret', 'NOTA', 'IBAN1', 'DE555', '99887766', 'privat@', 'Alt Client', 'CIORN', $project['id'], $client['id']] as $private) {
    if (str_contains(json($report), $private)) $fail("Raportul conține date private: $private");
}

// Replacing and closing the link; deleting the project deletes its entries only.
$renewed = $act('time-share', ['id' => $project['id'], 'mode' => 'renew'])['record'];
if (sharedProject($db, $shared['share']) !== null || sharedProject($db, $renewed['share']) === null) $fail('Linkul vechi trebuie să se închidă.');
$closed = $act('time-share', ['id' => $project['id'], 'mode' => 'off'])['record'];
if (sharedProject($db, $renewed['share']) !== null) $fail('Linkul oprit este încă deschis.');
$act('time-project-delete', ['id' => $project['id'], 'revision' => $closed['revision']]);
if (count(records($db, 'time')) !== 1 || count(records($db, 'projects')) !== 1) $fail('Ștergerea proiectului.');
// Timers in parallel: off, a new timer stops the running one; on, they run together, but never two on one project.
$first = $act('time-project', ['title' => 'Proiect A', 'currency' => 'RON'])['record'];
$second = $act('time-project', ['title' => 'Proiect B', 'currency' => 'RON'])['record'];
$running = static fn(): array => array_values(array_map(static fn(array $entry): string => $entry['project'], array_filter(records($db, 'time'), static fn(array $entry): bool => !empty($entry['running']))));
foreach (records($db, 'time') as $entry) if (!empty($entry['running'])) stopTimer($db, $entry, null, $now + 100);
$act('time-start', ['project' => $first['id']], 200);
$act('time-start', ['project' => $second['id']], 300);
if ($running() !== [$second['id']]) $fail('Fără paralel, cronometrul nou îl oprește pe cel vechi.');
if ($act('time-parallel', ['on' => '1']) !== ['parallel' => true] || setting($db, 'time_parallel') !== '1') $fail('Setarea în paralel.');
$act('time-start', ['project' => $first['id']], 400);
$both = $running();
sort($both);
$expected = [$first['id'], $second['id']];
sort($expected);
if ($both !== $expected) $fail('În paralel merg amândouă: ' . json_encode($both));
$refused(static fn() => $act('time-start', ['project' => $first['id']], 500), 'Două cronometre pe același proiect.');
foreach (records($db, 'time') as $entry) if (!empty($entry['running'])) stopTimer($db, $entry, null, $now + 900);
$act('time-parallel', ['on' => '']);

// Requests from the live report: protected, saved, e-mailed to the owner with the client as reply-to, shown with the services the owner chose.
query($db, 'INSERT INTO settings VALUES (?, ?)', ['mailersend', json(['token' => str_repeat('m', 30)])]);
$client = saveStandard($db, 'clients', ['title' => 'Cafea SRL', 'email' => 'comenzi@cafea.ro'], null);
saveStandard($db, 'products', ['title' => 'Mentenanță lunară', 'title_en' => 'Monthly maintenance', 'type' => 'Serviciu', 'unit' => 'lună', 'unit_en' => 'month', 'price' => '300', 'currency' => 'RON'], null);
saveStandard($db, 'products', ['title' => 'Imprimantă', 'type' => 'Produs', 'price' => '900', 'currency' => 'RON'], null);
$open = $act('time-project', ['title' => 'Site cafenea', 'client' => $client['id'], 'currency' => 'RON', 'rate' => '200', 'language' => 'Engleză', 'show_requests' => '1', 'show_services' => '1'])['record'];
$open = $act('time-share', ['id' => $open['id'], 'mode' => 'on'])['record'];
$report = timeReport($db, $open, $now);
if ($report['requests'] !== ['email' => 'comenzi@cafea.ro', 'services' => [['title' => 'Monthly maintenance', 'unit' => 'month', 'price' => '', 'currency' => '']]]) $fail('Serviciile din raport: ' . json_encode($report['requests']));
$priced = timeReport($db, ['show_amounts' => '1'] + $open, $now)['requests']['services'][0];
if ($priced['price'] !== '300' || $priced['currency'] !== 'RON') $fail('Prețul doar cu tariful vizibil.');
if (timeReport($db, ['show_services' => '0'] + $open, $now)['requests'] !== ['email' => 'comenzi@cafea.ro', 'services' => []] || timeReport($db, ['show_requests' => '0'] + $open, $now)['requests'] !== null) $fail('Butoane oprite.');
$mails = [];
$mailer = static function (string $url, array $headers, string $body) use (&$mails): array { $mails[] = json_decode($body, true); return [202, '']; };
$ask = static fn(array $input, int $after = 0): array => reportRequest($db, $open, $input + ['type' => 'hours', 'message' => 'Mai vrem 10 ore pentru blog.', 'email' => 'Ana@Cafea.ro', 'name' => 'Ana', 'shown' => 8000], $now + $after, $mailer);
foreach ([['shown' => 900], ['type' => 'hack'], ['email' => 'nu-e-mail'], ['message' => 'hi']] as $bad) $refused(static fn() => $ask($bad), 'Cerere acceptată: ' . json_encode($bad));
if ($ask(['website' => 'http://spam']) !== ['ok' => true] || records($db, 'requests')) $fail('Robotul nu lasă urme.');
$ask([]);
$request = records($db, 'requests')[0] ?? null;
if (!$request || $request['email'] !== 'ana@cafea.ro' || $request['client'] !== $client['id'] || $request['status'] !== 'Nouă' || $request['type'] !== 'hours') $fail('Cererea salvată: ' . json_encode($request));
$mail = $mails[0] ?? null;
if (!$mail || $mail['to'][0]['email'] !== 'privat@exemplu.ro' || ($mail['reply_to']['email'] ?? '') !== 'ana@cafea.ro' || !str_contains($mail['subject'], 'Mai multe ore · Cafea SRL') || !str_contains($mail['text'], 'Mai vrem 10 ore')) $fail('E-mailul: ' . json_encode($mail));
$ask(['type' => 'idea'], 60);
$ask(['type' => 'service', 'service' => 'Monthly maintenance'], 120);
$refused(static fn() => $ask([], 180), 'Limita pe oră.');
$ask([], 3700);
if (count(records($db, 'requests')) !== 4) $fail('După o oră se poate din nou.');
// All of the client's projects in one report: each with its own settings; archived ones only with hours; a request goes to the project looked at.
$blog = $act('time-project', ['title' => 'Blog cafenea', 'client' => $client['id'], 'currency' => 'EUR', 'rate' => '50', 'budget' => '10', 'show_amounts' => '1', 'show_budget' => '1'])['record'];
$act('time-save', ['project' => $blog['id'], 'title' => 'Articol', 'date' => '2026-12-14', 'duration' => '2:00', 'billable' => '1']);
$act('time-project', ['title' => 'Vechi și gol', 'client' => $client['id'], 'currency' => 'RON', 'archived' => '1']);
$open = ['show_all' => '1'] + record($db, $open['id']);
$all = timeReport($db, $open, $now)['projects'];
if (array_column($all, 'title') !== ['Site cafenea', 'Blog cafenea'] || !$all[0]['current'] || $all[1]['rate'] !== '50' || $all[1]['currency'] !== 'EUR' || $all[1]['budget'] !== '10'
    || $all[0]['rate'] !== '' || $all[1]['entries'][0]['minutes'] !== 120 || !preg_match('/^p[a-f0-9]{10}$/D', $all[1]['key'])) $fail('Proiectele clientului: ' . json_encode($all, JSON_UNESCAPED_UNICODE));
if (timeReport($db, ['show_all' => '0'] + $open, $now)['projects'] !== []) $fail('Doar proiectul din link.');
reportRequest($db, $open, ['type' => 'idea', 'message' => 'Idee pentru blog: rețete.', 'email' => 'ana@cafea.ro', 'shown' => 8000, 'project' => $all[1]['key']], $now + 20000, $mailer);
reportRequest($db, $open, ['type' => 'idea', 'message' => 'Altă idee, cheie străină.', 'email' => 'ana@cafea.ro', 'shown' => 8000, 'project' => 'pdeadbeef00'], $now + 20100, $mailer);
$ideas = array_values(array_filter(records($db, 'requests'), static fn(array $row): bool => $row['type'] === 'idea' && $row['date'] === date('Y-m-d', $now + 20000)));
$byMessage = array_column($ideas, 'project', 'message');
if (($byMessage['Idee pentru blog: rețete.'] ?? '') !== $blog['id'] || ($byMessage['Altă idee, cheie străină.'] ?? '') !== $open['id'] || !str_contains(end($mails)['html'] ?? '', 'Site cafenea')) $fail('Cererea pe proiectul privit: ' . json_encode($byMessage));

// One report per client: its own settings for all projects, one link; renewing stops the old one.
$refused(static fn() => saveClientReport($db, ['client' => $open['id'], 'mode' => 'on']), 'Raport pe ceva ce nu e client.');
$reports = saveClientReport($db, ['client' => $client['id'], 'mode' => 'on']);
$settings = $reports[$client['id']];
if (!preg_match('/^[a-f0-9]{40}$/D', $settings['share']) || $settings['language'] !== 'Română' || $settings['show_invoices'] !== '1' || $settings['show_amounts'] !== '0') $fail('Raport client nou: ' . json_encode($settings));
$viaLink = sharedProject($db, $settings['share']);
if (!$viaLink || empty($viaLink['client_report']) || $viaLink['title'] !== 'Cafea SRL') $fail('Linkul clientului: ' . json_encode($viaLink));
$clientReport = timeReport($db, $viaLink, $now);
if ($clientReport['title'] !== 'Cafea SRL' || array_column($clientReport['projects'], 'title') !== ['Blog cafenea', 'Site cafenea'] || $clientReport['projects'][0]['rate'] !== '' || $clientReport['projects'][0]['budget'] !== '10') $fail('Raportul clientului: ' . json_encode($clientReport['projects'], JSON_UNESCAPED_UNICODE));
saveClientReport($db, ['client' => $client['id'], 'mode' => 'save', 'language' => 'Engleză', 'show_amounts' => '1', 'show_invoices' => '1', 'show_requests' => '1']);
$clientReport = timeReport($db, sharedProject($db, $settings['share']), $now);
if ($clientReport['language'] !== 'en' || $clientReport['projects'][0]['rate'] !== '50' || $clientReport['projects'][1]['rate'] !== '200' || $clientReport['projects'][0]['budget'] !== '') $fail('Setările clientului peste proiecte: ' . json_encode($clientReport['projects']));
reportRequest($db, sharedProject($db, $settings['share']), ['type' => 'call', 'message' => 'Putem vorbi luni?', 'email' => 'ana@cafea.ro', 'shown' => 8000], $now + 30000, $mailer);
$call = array_values(array_filter(records($db, 'requests'), static fn(array $row): bool => $row['type'] === 'call' && $row['message'] === 'Putem vorbi luni?'))[0] ?? null;
if (($call['project'] ?? '') !== $blog['id']) $fail('Cererea din raportul clientului merge la proiectul cel mai recent: ' . json_encode($call));
// The client's hour budget: all their projects together, beside each project's own budget.
$refused(static fn() => saveClientReport($db, ['client' => $client['id'], 'mode' => 'save', 'language' => 'Română', 'budget' => 'mult']), 'Buget client invalid.');
saveClientReport($db, ['client' => $client['id'], 'mode' => 'save', 'language' => 'Engleză', 'budget' => '20,5', 'show_budget' => '1', 'show_requests' => '1']);
$withBudget = timeReport($db, sharedProject($db, $settings['share']), $now);
$clientMinutes = array_sum(array_map(static fn(array $project): int => array_sum(array_column($project['entries'], 'minutes')), $withBudget['projects']));
if ($withBudget['client_budget'] !== '20.5' || $withBudget['client_used'] !== $clientMinutes || $withBudget['projects'][0]['budget'] !== '10') $fail('Bugetul clientului: ' . json_encode([$withBudget['client_budget'], $withBudget['client_used'], $clientMinutes]));
$viaProject = timeReport($db, ['show_budget' => '1'] + record($db, $blog['id']), $now);
if ($viaProject['client_budget'] !== '20.5' || $viaProject['budget'] !== '10') $fail('Bugetul clientului și din linkul proiectului.');
saveClientReport($db, ['client' => $client['id'], 'mode' => 'save', 'language' => 'Engleză', 'budget' => '20.5', 'show_requests' => '1']);
if (timeReport($db, sharedProject($db, $settings['share']), $now)['client_budget'] !== '') $fail('Bugetul ascuns.');
$renewed = saveClientReport($db, ['client' => $client['id'], 'mode' => 'renew'])[$client['id']]['share'];
if ($renewed === $settings['share'] || sharedProject($db, $settings['share']) !== null || sharedProject($db, $renewed) === null) $fail('Linkul înlocuit.');
saveClientReport($db, ['client' => $client['id'], 'mode' => 'off']);
if (sharedProject($db, $renewed) !== null) $fail('Linkul oprit.');
$solo = saveStandard($db, 'clients', ['title' => 'Solo GmbH', 'country' => 'DE'], null);
$soloProject = $act('time-project', ['title' => 'Logo', 'client' => $solo['id'], 'currency' => 'EUR', 'rate' => '60', 'budget' => '5'])['record'];
$act('time-save', ['project' => $soloProject['id'], 'title' => 'Schițe', 'date' => '2026-12-15', 'duration' => '1:00', 'billable' => '1']);
$soloLink = saveClientReport($db, ['client' => $solo['id'], 'mode' => 'on'])[$solo['id']];
saveClientReport($db, ['client' => $solo['id'], 'mode' => 'save', 'language' => $soloLink['language'], 'show_amounts' => '1', 'show_budget' => '1']);
$single = timeReport($db, sharedProject($db, $soloLink['share']), $now);
if ($soloLink['language'] !== 'Engleză' || $single['projects'] !== [] || $single['title'] !== 'Logo' || $single['rate'] !== '60' || $single['budget'] !== '5' || count($single['entries']) !== 1) $fail('Client cu un proiect: ' . json_encode($single));

// Feedback: a rating from 1 to 5; the comment and the e-mail may be left out.
$refused(static fn() => $ask(['type' => 'feedback', 'rating' => 6, 'message' => '', 'email' => ''], 7300), 'Notă peste 5.');
$refused(static fn() => $ask(['type' => 'feedback', 'rating' => 4, 'email' => 'nu-e-mail'], 7300), 'E-mail invalid la feedback.');
$ask(['type' => 'feedback', 'rating' => 4, 'message' => '', 'email' => '', 'name' => ''], 7400);
$feedback = array_values(array_filter(records($db, 'requests'), static fn(array $row): bool => $row['type'] === 'feedback'))[0] ?? null;
if (!$feedback || $feedback['rating'] !== 4 || $feedback['email'] !== '' || !str_contains(end($mails)['subject'], 'Feedback ★★★★☆ · Cafea SRL')) $fail('Feedbackul: ' . json_encode([$feedback, end($mails)['subject'] ?? '']));
$done = requestDone($db, $request['id']);
if ($done['status'] !== 'Rezolvată' || requestDone($db, $request['id'], false)['status'] !== 'Nouă') $fail('Rezolvată / redeschisă.');
$refused(static fn() => reportRequest($db, ['show_requests' => '0'] + $open, ['type' => 'idea', 'message' => 'Salutare!', 'email' => 'a@b.ro', 'shown' => 5000], $now), 'Cereri oprite.');

echo "Time tracking tests passed.\n";
