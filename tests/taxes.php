<?php
declare(strict_types=1);
// Annual taxes: what the assistant sees, how its answer is checked, and that the result is kept for the page.

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';
require ROOT . '/src/scout.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA', 'vat_payer' => 'Nu'])]);
$client = saveStandard($db, 'clients', ['title' => 'Client SRL', 'taxid' => '87654321', 'country' => 'RO', 'type' => 'Firmă'], null);
$invoice = writeRecord($db, 'invoices', ['status' => 'Emisă', 'title' => 'WEB-7', 'client' => $client['id'], 'client_name' => 'Client SRL', 'date' => '2026-12-10', 'due' => '2026-12-28',
    'currency' => 'RON', 'total' => '3000', 'rate' => '1', 'ron' => '3000', 'lines' => []]);
writeRecord($db, 'transactions', ['type' => 'Încasare', 'title' => 'Plata WEB-6', 'date' => '2026-06-02', 'amount' => '60000', 'currency' => 'RON', 'rate' => '1', 'ron' => '60000', 'method' => 'Bancă']);
writeRecord($db, 'transactions', ['type' => 'Plată', 'title' => 'Hosting', 'category' => 'Software și abonamente', 'date' => '2026-11-05', 'amount' => '100', 'currency' => 'RON', 'rate' => '1', 'ron' => '100', 'deductible' => '100', 'method' => 'Bancă']);
writeRecord($db, 'transactions', ['type' => 'Plată', 'title' => 'ANAF D212 anticipat CASS', 'date' => '2026-05-20', 'amount' => '2430', 'currency' => 'RON', 'rate' => '1', 'ron' => '2430', 'deductible' => '0', 'method' => 'Bancă']);

$now = new DateTimeImmutable('2026-12-22 10:00');
$context = taxContext(records($db), ['vat_payer' => 'Nu'], $now);
foreach (['încasări 60000.00 lei', 'WEB-7 · scadentă 2026-12-28 · rest 3000.00 lei', 'ANAF D212 anticipat CASS · 2430.00 lei', 'Software și abonamente 100.00 lei', 'Luni rămase după luna curentă: 0'] as $expected) {
    if (!str_contains($context, $expected)) $fail('Contextul nu conține: ' . $expected . "\n" . $context);
}
if (str_contains($context, '87654321')) $fail('Contextul nu are nevoie de codurile fiscale ale clienților.');

// Without a key there is no request.
try { taxPrefill($db, [], $now); $fail('Fără cheie API nu se cere nimic.'); } catch (DomainException $error) { if (!str_contains($error->getMessage(), 'cheia API')) $fail($error->getMessage()); }
saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'sk-ant-' . str_repeat('x', 40), 'searches' => '8']);

// The answer is checked: unknown answers become "Nu știu", bad amounts are dropped, a source counts only if it was opened.
$answer = ['fields' => ['cas_exempt' => ['value' => 'Poate', 'why' => 'Nu reiese.'], 'cass_exception' => ['value' => 'Nu', 'why' => 'Nu are salariu în date.'],
    'income_exempt' => ['value' => 'Nu știu', 'why' => 'Întreabă.'], 'loss' => ['value' => '0', 'why' => 'Anul trecut fără pierdere.'], 'elected' => ['value' => '0', 'why' => ''],
    'paid' => ['value' => '2.430,00', 'why' => 'Plata ANAF din mai.'], 'income' => ['value' => '3000', 'why' => 'WEB-7, scadentă pe 28.'], 'costs' => ['value' => '-5', 'why' => 'greșit']],
    'summary' => 'Ești aproape de pragul de 12 salarii minime.',
    'optimizations' => [['title' => 'Plătește abonamentul pe 2027 acum', 'text' => 'Cheltuiala se deduce în anul plății.', 'saving' => '230', 'action' => 'Plătește până pe 31.', 'deadline' => '2026-12-31', 'source' => 'https://static.anaf.ro/ghid'],
        ['title' => 'Metodă fără sursă deschisă', 'text' => 'T', 'saving' => 'mult', 'source' => 'https://inventat.ro/x'], ['text' => 'fără titlu']]];
$asked = '';
$http = static function (string $url, array $headers, string $body) use ($answer, &$asked): array {
    $asked = $body;
    $seen = ['type' => 'web_search_tool_result', 'content' => [['type' => 'web_search_result', 'url' => 'https://static.anaf.ro/ghid', 'title' => 'Ghid']]];
    return [200, json_encode(['model' => 'claude-opus-5-5', 'stop_reason' => 'end_turn', 'content' => [$seen, ['type' => 'text', 'text' => "```json\n" . json_encode($answer, JSON_UNESCAPED_UNICODE) . "\n```"]],
        'usage' => ['input_tokens' => 10, 'output_tokens' => 5]])];
};
$result = taxPrefill($db, ['cas_exempt' => 'Nu', 'paid' => '', 'income_exempt' => 'Nu știu'], $now, $http);
$sent = json_decode($asked, true);
preg_match('/Ce a completat deja în formular[^:]*: (\{.*\})/', $sent['messages'][0]['content'], $given);
if (($given[1] ?? '') !== '{"cas_exempt":"Nu"}') $fail('Se trimit doar răspunsurile deja date, fără „Nu știu” și câmpuri goale: ' . ($given[1] ?? '—'));
if (($sent['tools'][0]['max_uses'] ?? 0) !== 4) $fail('Cel mult 4 căutări.');
if (!str_contains($sent['messages'][0]['content'], 'abonament sport')) $fail('Promptul cere și oportunitățile cu plafon (abonament sport etc.).');
$fields = $result['fields'];
if ($fields['cas_exempt']['value'] !== 'Nu știu' || $fields['cass_exception']['value'] !== 'Nu') $fail('Întrebările: ' . json_encode($fields));
if ($fields['paid']['value'] !== '2430.00' || $fields['income']['value'] !== '3000.00' || $fields['costs']['value'] !== '' || $fields['elected']['value'] !== '48600.00' || $fields['loss']['value'] !== '0.00') $fail('Sumele: ' . json_encode($fields));
if (count($result['optimizations']) !== 2 || $result['optimizations'][0]['source'] !== 'https://static.anaf.ro/ghid' || $result['optimizations'][1]['source'] !== '' || $result['optimizations'][1]['saving'] !== '') $fail('Metodele: ' . json_encode($result['optimizations']));
if ($result['optimizations'][0]['saving'] !== '230.00' || $result['optimizations'][0]['deadline'] !== '2026-12-31') $fail('Economia și termenul.');
if (json_decode(setting($db, 'tax_prefill'), true)['fields']['income']['value'] !== '3000.00') $fail('Rezultatul se păstrează pentru pagină.');
// Run in the background: the page gets "running" first, then the result or the error from the saved state.
$seenState = null;
taxPrefillRun($db, [], $now, static function () use ($db, &$seenState): void { $seenState = taxPrefillState($db); }, $http);
if ($seenState['job']['status'] !== 'running') $fail('Pagina primește întâi starea „running”: ' . json_encode($seenState));
if (taxPrefillState($db)['job']['status'] !== 'done' || taxPrefillState($db)['prefill']['fields']['income']['value'] !== '3000.00') $fail('Apoi rezultatul.');
$broken = static fn(): array => [500, '{"error":{"message":"overloaded"}}'];
try { taxPrefillRun($db, [], $now, null, $broken); $fail('Eroarea se transmite.'); } catch (DomainException) {}
$state = taxPrefillState($db);
if ($state['job']['status'] !== 'failed' || $state['job']['error'] === '') $fail('Eroarea rămâne pentru pagină: ' . json_encode($state['job']));
query($db, 'UPDATE settings SET value = ? WHERE name = ?', [json(['status' => 'running', 'started' => time()]), 'tax_prefill_job']);
try { taxPrefillRun($db, [], $now, null, $http); $fail('Nu pornește de două ori.'); } catch (DomainException $error) { if (!str_contains($error->getMessage(), 'deja')) $fail($error->getMessage()); }
if (taxPrefillState($db, time() + TAX_PREFILL_MAX_SECONDS + 1)['job']['status'] !== 'failed') $fail('O rulare oprită de server nu rămâne „running” la nesfârșit.');
if (!str_contains($fields['elected']['why'], '12 × 4.050 lei = 48.600 lei')) $fail('Baza CAS se explică: ' . $fields['elected']['why']);
// The CAS base: computed by the app from the expected net income, 12 or 24 minimum wages; a higher chosen base stays.
$wage = minimumWage('2026');
$base = static fn(float $net, string $elected = '', string $income = '', string $costs = ''): string => taxElected(['elected' => ['value' => $elected], 'income' => ['value' => $income], 'costs' => ['value' => $costs]], $net, $wage)['value'];
if ($base(40000) !== '' || $base(48600) !== '48600.00' || $base(97200) !== '97200.00' || $base(90000, '', '10000', '1000') !== '97200.00' || $base(60000, '60000') !== '60000.00' || $base(60000, '1000') !== '48600.00') $fail('Baza CAS după praguri.');
// The minimum wage of the income year: on 1 January (a raise in July counts from the next year), with its act.
foreach (['2023' => 3000, '2024' => 3300, '2025' => 4050, '2026' => 4050, '2027' => 4325] as $year => $lei) {
    if (minimumWage((string) $year)['lei'] !== $lei || !minimumWage((string) $year)['confirmed']) $fail('Salariul minim ' . $year);
}
if (minimumWage('2030')['confirmed'] || minimumWage('2030')['lei'] !== 4325) $fail('Un an necunoscut ia ultimul salariu, neconfirmat.');
if (cassMaximumWages('2024') !== 60 || cassMaximumWages('2025') !== 72 || cassMaximumWages('2026') !== 72) $fail('Plafonul CASS.');
// Your own data: kept apart from the profile, a valid CNP, the rest optional; a form that leaves a field out keeps it.
foreach (['1800101221144' => true, '2960229123459' => false, '1800101221145' => false, '123' => false, '5010101400010' => true] as $cnp => $valid) {
    if (cnpValid((string) $cnp) !== $valid) $fail('CNP ' . $cnp);
}
if (holder($db)['cnp'] !== '') $fail('Fără date la început.');
$holder = saveHolder($db, ['name' => ' Popescu  Ion ', 'cnp' => '1800101 221144', 'address' => 'Str. Lalelelor 5', 'county' => 'CJ', 'postal' => '400001']);
if ($holder['name'] !== 'Popescu Ion' || $holder['cnp'] !== '1800101221144' || $holder['city'] !== '') $fail('Datele tale: ' . json_encode($holder));
if (saveHolder($db, ['phone' => '0722 000 000'])['cnp'] !== '1800101221144') $fail('Un câmp lipsă din formular rămâne.');
foreach ([['cnp' => '1800101221145'], ['county' => 'XX'], ['postal' => '12'], ['email' => 'nu']] as $bad) {
    try { saveHolder($db, $bad); $fail('Acceptat: ' . json_encode($bad)); } catch (DomainException) {}
}
if (str_contains(taxContext(records($db), json_decode(setting($db, 'profile') ?: '{}', true) ?: [], $now), '1800101221144')) $fail('CNP-ul nu ajunge la asistent.');
// D212 sheet: the figures of a year from the records, and only valid corrections are kept.
$sheet = d212Data($db, '2026');
if ($sheet['summary']['income'] !== '60000.00' || $sheet['minimum'] !== 4050 || $sheet['wage']['act'] !== 'HG 1506/2024' || $sheet['cassMaximum'] !== 72 || $sheet['saved'] !== []) $fail('Fișa D212: ' . json_encode($sheet));
$sheet = d212Save($db, '2026', ['caen' => '6201', 'chelt_deduc' => '1.234,50', 'cass_exceptie' => 'Da', 'cas_exempt' => 'Poate', 'necunoscut' => 'x', 'data_incep' => '']);
if ($sheet['saved'] !== ['chelt_deduc' => '1234.50', 'caen' => '6201', 'cass_exceptie' => 'Da']) $fail('Corecturile D212: ' . json_encode($sheet['saved']));
foreach ([['caen' => '62'], ['venit_brut' => 'mult'], ['data_incep' => '31.02.2026']] as $bad) {
    try { d212Save($db, '2026', $bad); $fail('Valoare invalidă acceptată: ' . json_encode($bad)); } catch (DomainException) {}
}
try { d212Data($db, '2999'); $fail('An din viitor.'); } catch (DomainException) {}
// The payroll example on the Employees and Payroll pages (payrollMath() in app.js) uses these same figures.
$pay = estimatePayroll(['period' => '2026-12', 'gross' => '4325']);
if ([$pay['cas'], $pay['cass'], $pay['tax'], $pay['cam'], $pay['net'], $pay['total']] != [1081, 433, 281, 97, 2530, 4422]) $fail('Calculul salarial: ' . json_encode($pay));
// In another interface language the assistant is told to write in it; in Romanian nothing is added.
if (aiLanguageNote($db) !== '' || uiLanguage($db) !== 'ro') $fail('Implicit: română.');
query($db, 'INSERT INTO settings VALUES (?, ?)', ['ui_language', 'es']);
if (uiLanguage($db) !== 'es' || !str_contains(aiLanguageNote($db), 'Spanish') || !str_contains(aiLanguageNote($db), 'fixed lists')) $fail('Nota de limbă: ' . aiLanguageNote($db));
query($db, 'UPDATE settings SET value = ? WHERE name = ?', ['xx', 'ui_language']);
if (uiLanguage($db) !== 'ro') $fail('O limbă necunoscută devine română.');
echo "Annual taxes assistant tests passed.\n";
