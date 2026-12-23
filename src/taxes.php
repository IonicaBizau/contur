<?php
declare(strict_types=1);

// ---------- Annual taxes: the assistant fills in the estimate and suggests ways to pay less, legally ----------
// It reads the figures of the year (the same as the estimate), answers the form's questions with a reason for each,
// and proposes methods with an estimated saving and a source. The owner checks everything before relying on it.

const TAX_ANSWERS = ['Da', 'Nu', 'Nu știu'];
const TAX_AMOUNTS = ['loss', 'elected', 'paid', 'income', 'costs'];

// What the assistant sees: the year's figures, payments that look like taxes, unpaid invoices, recurring costs.
function taxContext(array $rows, array $profile, DateTimeImmutable $now): string
{
    $year = $now->format('Y');
    $summary = summary($rows, $year);
    $previous = summary($rows, (string) ((int) $year - 1));
    $ron = static fn(array $row): float => (float) (($row['ron'] ?? '') !== '' ? $row['ron'] : (float) ($row['amount'] ?? $row['total'] ?? 0) * (float) (($row['rate'] ?? '') ?: 1));
    $lines = [];
    $lines[] = 'Azi: ' . $now->format('Y-m-d') . '. Anul fiscal: ' . $year . '. Luni rămase după luna curentă: ' . (12 - (int) $now->format('n')) . '.';
    $lines[] = 'PFA în sistem real. Plătitor de TVA: ' . (($profile['vat_payer'] ?? '') === 'Da' ? 'da' : 'nu') . '.';
    $lines[] = 'Din evidență, ' . $year . ': încasări ' . $summary['income'] . ' lei, plăți ' . $summary['expense'] . ' lei, cheltuieli deductibile ' . $summary['deductible']
        . ' lei (din care amortizare ' . $summary['depreciation'] . '), venit net ' . $summary['net'] . ' lei.';
    $lines[] = 'Anul trecut (' . ((int) $year - 1) . '): încasări ' . $previous['income'] . ' lei, cheltuieli deductibile ' . $previous['deductible'] . ' lei, venit net ' . $previous['net'] . ' lei'
        . ((float) $previous['net'] < 0 ? ' (pierdere fiscală)' : '') . '.';
    $taxes = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'transactions' && $row['type'] === 'Plată' && str_starts_with((string) $row['date'], $year)
        && preg_match('/\b(anaf|d212|impozit|cas|cass|contribu|declara[țt]ia unic)/iu', ($row['title'] ?? '') . ' ' . ($row['category'] ?? '') . ' ' . ($row['reference'] ?? '')));
    $lines[] = $taxes ? 'Plăți din ' . $year . ' care par impozite sau contribuții: ' . implode('; ', array_map(static fn(array $row): string => $row['date'] . ' · ' . ($row['title'] ?? '') . ' · ' . number_format($ron($row), 2, '.', '') . ' lei', $taxes)) . '.'
        : 'Nicio plată din ' . $year . ' care să pară impozit sau contribuție.';
    $paid = [];
    foreach ($rows as $row) {
        if ($row['kind'] === 'transactions' && $row['type'] === 'Încasare' && ($row['invoice'] ?? '') !== '') {
            $paid[$row['invoice']] = ($paid[$row['invoice']] ?? 0) + (float) $row['amount'];
        }
    }
    $open = [];
    foreach ($rows as $row) {
        if ($row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Emisă' && (float) $row['total'] > 0) {
            $left = (float) $row['total'] - ($paid[$row['id']] ?? 0);
            if ($left > .005) {
                $open[] = $row['title'] . ' · scadentă ' . ($row['due'] ?? '?') . ' · rest ' . number_format($left * (float) (($row['rate'] ?? '') ?: 1), 2, '.', '') . ' lei';
            }
        }
    }
    $lines[] = $open ? 'Facturi emise neîncasate: ' . implode('; ', array_slice($open, 0, 30)) . '.' : 'Nicio factură emisă neîncasată.';
    $drafts = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Ciornă' && (float) ($row['total'] ?? 0) > 0);
    if ($drafts) {
        $lines[] = 'Ciorne de facturi (încă neemise): ' . implode('; ', array_map(static fn(array $row): string => ($row['client_name'] ?? 'client') . ' · ' . $row['total'] . ' ' . ($row['currency'] ?? 'RON'), array_slice($drafts, 0, 10))) . '.';
    }
    // Costs by category over the last three months, to project what is still to be paid this year.
    $since = $now->modify('-3 months')->format('Y-m-d');
    $recent = [];
    foreach ($rows as $row) {
        if ($row['kind'] === 'transactions' && $row['type'] === 'Plată' && $row['date'] >= $since) {
            $key = ($row['category'] ?? '') ?: ($row['title'] ?? 'fără categorie');
            $recent[$key] = ($recent[$key] ?? 0) + $ron($row) * (float) (($row['deductible'] ?? '') ?: 0) / 100;
        }
    }
    arsort($recent);
    $lines[] = $recent ? 'Cheltuieli deductibile în ultimele 3 luni, pe categorii: ' . implode('; ', array_map(static fn(string $key, float $value): string => $key . ' ' . number_format($value, 2, '.', '') . ' lei', array_keys(array_slice($recent, 0, 12, true)), array_slice($recent, 0, 12, true))) . '.'
        : 'Nicio cheltuială în ultimele 3 luni.';
    $assets = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'assets');
    if ($assets) {
        $lines[] = 'Mijloace fixe: ' . implode('; ', array_map(static fn(array $row): string => ($row['title'] ?? '') . ' · ' . ($row['amount'] ?? '') . ' lei · din ' . ($row['date'] ?? '') . ' · ' . ($row['life'] ?? '') . ' luni', array_slice($assets, 0, 10))) . '.';
    }
    $filings = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'filings' && in_array($row['type'] ?? '', ['D212', 'D220'], true));
    if ($filings) {
        $lines[] = 'Declarații înregistrate: ' . implode('; ', array_map(static fn(array $row): string => ($row['type'] ?? '') . ' · ' . ($row['period'] ?? '') . ' · ' . ($row['status'] ?? '') . (($row['amount'] ?? '') !== '' ? ' · ' . $row['amount'] . ' lei' : ''), $filings)) . '.';
    }
    return implode("\n", $lines);
}

function taxPrefillPrompt(string $context, array $answers): array
{
    $system = 'Ești asistentul fiscal al unui PFA din România, în sistem real (venit net = încasări minus cheltuieli deductibile plătite). '
        . 'Completezi formularul de estimare a impozitului și contribuțiilor pentru anul curent, din cifrele primite, și propui metode legale de a plăti mai puțin. '
        . 'Nu inventezi cote, plafoane sau termene: le iei din surse oficiale sau de încredere găsite acum (ANAF, Codul fiscal, legislatie.just.ro) și dai adresa. '
        . 'La întrebările personale (pensionar, scutiri, alte venituri) răspunzi Da sau Nu: Da doar dacă datele arată asta, altfel Nu, situația obișnuită a unui PFA; în why spui ce trebuie verificat. „Nu știu” doar dacă datele se contrazic. '
        . 'Scrii în română, scurt și concret. Răspunzi DOAR cu un obiect JSON valid, fără text în afara lui.';
    $known = $answers ? "\nCe a completat deja în formular (păstrează dacă nu ai motiv clar să schimbi): " . json($answers) : '';
    $user = "Datele PFA:\n" . $context . $known . "\n\n"
        . "Completează câmpurile formularului:\n"
        . "- cas_exempt: e scutit de CAS (de exemplu pensionar)? Da / Nu / Nu știu.\n"
        . "- cass_exception: se aplică o excepție de la completarea CASS până la pragul minim (de exemplu are și salariu sau e pensionar)? Da / Nu / Nu știu.\n"
        . "- income_exempt: e scutit de impozit pentru activitate (de exemplu persoană cu handicap)? Da / Nu / Nu știu.\n"
        . "- loss: pierderi fiscale din anii anteriori încă de recuperat, în lei (0 dacă nu reiese din date).\n"
        . "- elected: baza CAS aleasă voluntar peste minimul legal, în lei (gol dacă nu reiese din date; minimul legal îl calculează aplicația).\n"
        . "- paid: plăți deja făcute în contul declarației unice pentru anul curent, în lei, din plățile care par impozite (anticipațiile).\n"
        . "- income: încasări în lei estimate de azi până la 31 decembrie (facturi neîncasate scadente până atunci, ciorne recurente), fără ce e deja încasat.\n"
        . "- costs: cheltuieli deductibile în lei estimate de azi până la 31 decembrie, după ritmul ultimelor luni.\n"
        . "Pentru fiecare: value și why (o frază: din ce date și ce trebuie verificat).\n\n"
        . "Apoi optimizations: 3-6 metode legale potrivite acestui PFA, ordonate după economia estimată. Pentru fiecare: title, text (2-3 fraze), "
        . "saving (economia estimată în lei pentru anul acesta, calculată din cifrele lui, sau gol dacă nu se poate estima), action (ce face acum), deadline (YYYY-MM-DD sau gol), source (adresa sursei).\n"
        . "Ține cont de pragurile de la care se schimbă CAS și CASS, de data plății cheltuielilor (contează anul plății), de amortizare și de pierderile reportate.\n"
        . "Verifică și oportunitățile pe care nu le vezi în cheltuieli: abonament sport (plafonul actual și condiția CAEN a furnizorului), abonamente medicale și asigurări voluntare de sănătate, "
        . "pensie facultativă (pilonul III), partea de birou din chiria și utilitățile casei, mașina (50%), cursuri, echipamente, telefon și internet. Propune-le doar dacă se potrivesc, cu plafonul actual și sursa.\n"
        . 'Format: {"fields":{"cas_exempt":{"value":"","why":""},"cass_exception":{"value":"","why":""},"income_exempt":{"value":"","why":""},"loss":{"value":"","why":""},'
        . '"elected":{"value":"","why":""},"paid":{"value":"","why":""},"income":{"value":"","why":""},"costs":{"value":"","why":""}},'
        . '"summary":"o frază","optimizations":[{"title":"","text":"","saving":"","action":"","deadline":"","source":""}]}';
    return [$system, $user];
}

// An amount written either way: 2430.50, 2,430.50 or the Romanian 2.430,50.
function taxAmount(string $raw): string
{
    $raw = preg_replace('/[\s\x{00A0}]|lei|ron/iu', '', $raw);
    $raw = preg_match('/,\d{1,2}$/', $raw) ? str_replace(['.', ','], ['', '.'], $raw) : str_replace(',', '', $raw);
    return preg_match('/^\d{1,12}(\.\d{1,2})?$/D', $raw) ? money($raw) : '';
}

// Only what fits the form: answers from the list, amounts as positive numbers, sources the assistant really opened.
function taxPrefillClean(array $answer, array $urls): array
{
    $text = static fn($value, int $max): string => mb_substr(trim(is_string($value) ? $value : (is_numeric($value) ? (string) $value : '')), 0, $max);
    $fields = [];
    foreach (['cas_exempt', 'cass_exception', 'income_exempt'] as $key) {
        $value = $text($answer['fields'][$key]['value'] ?? '', 20);
        $fields[$key] = ['value' => in_array($value, TAX_ANSWERS, true) ? $value : 'Nu știu', 'why' => $text($answer['fields'][$key]['why'] ?? '', 400)];
    }
    foreach (TAX_AMOUNTS as $key) {
        $value = taxAmount($text($answer['fields'][$key]['value'] ?? '', 30));
        $fields[$key] = ['value' => $value === '0.00' && $key === 'elected' ? '' : $value, 'why' => $text($answer['fields'][$key]['why'] ?? '', 400)];
    }
    $seen = $urls;    // keys from scoutUrls(): the pages the assistant really saw
    $methods = [];
    foreach (array_slice(is_array($answer['optimizations'] ?? null) ? $answer['optimizations'] : [], 0, 6) as $item) {
        if (!is_array($item) || $text($item['title'] ?? '', 160) === '') {
            continue;
        }
        $source = $text($item['source'] ?? '', 500);
        $saving = taxAmount($text($item['saving'] ?? '', 30));
        $deadline = $text($item['deadline'] ?? '', 10);
        $methods[] = ['title' => $text($item['title'], 160), 'text' => $text($item['text'] ?? '', 700), 'action' => $text($item['action'] ?? '', 300),
            'saving' => $saving, 'deadline' => dateValue($deadline) ? $deadline : '',
            // A source counts only if the assistant opened it in this run.
            'source' => preg_match('#^https://#', $source) && isset($seen[scoutUrlKey($source)]) ? $source : ''];
    }
    return ['fields' => $fields, 'summary' => $text($answer['summary'] ?? '', 400), 'optimizations' => $methods];
}

function taxPrefill(PDO $db, array $answers, DateTimeImmutable $now, ?callable $http = null): array
{
    $settings = scoutSettings($db);
    if ($settings['api_key'] === '') {
        throw new DomainException('Adaugă mai întâi cheia API pentru Claude sau OpenAI, în Asistent AI → Setări.');
    }
    $known = array_intersect_key(array_filter(array_map(static fn($value): string => is_string($value) ? trim($value) : '', $answers), static fn(string $value): bool => $value !== '' && $value !== 'Nu știu'),
        array_flip(['cas_exempt', 'cass_exception', 'income_exempt', ...TAX_AMOUNTS]));
    [$system, $user] = taxPrefillPrompt(taxContext(records($db), json_decode(setting($db, 'profile') ?: '{}', true) ?: [], $now), $known);
    // A few searches, for the current rules behind the methods; none if the searches are turned off.
    [$answer, $urls, $usage] = scoutAsk(['searches' => (string) min(4, (int) $settings['searches'])] + $settings, $system . aiLanguageNote($db), $user, $http);
    $db = dbAlive($db);    // the connection may have closed during the long call
    usageRecord($db, 'Taxe anuale', $usage);
    $result = taxPrefillClean(scoutParse($answer), $urls) + ['at' => $now->format(DATE_ATOM)];
    $result['fields']['elected'] = taxElected($result['fields'], (float) summary(records($db), $now->format('Y'))['net'], minimumWage($now->format('Y')));
    query($db, 'DELETE FROM settings WHERE name = ?', ['tax_prefill']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['tax_prefill', json($result)]);
    return $result;
}

// The assistant's run takes a minute or more, longer than the web server waits: the page starts it, the server
// answers at once and goes on in the background, and the page asks for the state until it is done (as for the search).
const TAX_PREFILL_MAX_SECONDS = AI_TIME_LIMIT + 120;    // a run still marked as running after this long was stopped by the server

function taxPrefillState(PDO $db, ?int $now = null): array
{
    $job = json_decode(setting($db, 'tax_prefill_job') ?: '{}', true) ?: [];
    if (($job['status'] ?? '') === 'running' && ($now ?? time()) - (int) ($job['started'] ?? 0) > TAX_PREFILL_MAX_SECONDS) {
        $job = ['status' => 'failed', 'error' => 'Asistentul nu a terminat la timp. Încearcă din nou.'];
    }
    return ['job' => ['status' => (string) ($job['status'] ?? ''), 'error' => (string) ($job['error'] ?? '')],
        'prefill' => json_decode(setting($db, 'tax_prefill') ?: 'null', true)];
}

function taxPrefillJob(PDO $db, array $job): void
{
    query($db, 'DELETE FROM settings WHERE name = ?', ['tax_prefill_job']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['tax_prefill_job', json($job)]);
}

// The CAS base to declare, computed here and not by the assistant: from the net income expected at the end of the year
// (the records, plus the receipts and minus the deductible costs still expected), 12 or 24 minimum wages of the year.
// A higher base the assistant found (chosen voluntarily) is kept.
function taxElected(array $fields, float $net, array $wage): array
{
    $amount = static fn(string $key): float => (float) ($fields[$key]['value'] ?? 0);
    $expected = $net + $amount('income') - $amount('costs');
    $minimum = (int) $wage['lei'];
    $required = casRequiredBase($expected, $minimum);
    $lei = static fn(float $value): string => number_format($value, 0, ',', '.') . ' lei';
    $basis = 'Venitul net estimat la final de an: ' . $lei($expected) . '. Salariul minim pentru ' . $wage['year'] . ': ' . $lei($minimum) . ' (' . $wage['act'] . ')'
        . ($wage['confirmed'] ? '' : ', ultimul cunoscut: verifică valoarea pentru ' . $wage['year']) . '. ';
    if ($amount('elected') > $required && $amount('elected') >= 12 * $minimum) {
        return ['value' => money((string) $amount('elected')), 'why' => $basis . 'Ai ales o bază peste minimul legal de ' . $lei($required) . '; CAS mai mare înseamnă pensie mai mare.'];
    }
    if ($required === 0) {
        return ['value' => '', 'why' => $basis . 'Sub 12 salarii minime (' . $lei(12 * $minimum) . ') CAS nu e obligatorie. Poți alege totuși o bază de cel puțin ' . $lei(12 * $minimum) . ', pentru stagiu de cotizare.'];
    }
    $months = $required / $minimum;
    return ['value' => money((string) $required), 'why' => $basis . ($months === 24 ? 'Peste 24 de salarii minime (' . $lei(24 * $minimum) . ')' : 'Între 12 și 24 de salarii minime (' . $lei(12 * $minimum) . ' – ' . $lei(24 * $minimum) . ')')
        . ', baza CAS minimă este ' . $months . ' × ' . $lei($minimum) . ' = ' . $lei($required) . '. O poți mări voluntar.'];
}

// Runs the assistant and records how it ended; $answer, when given, is called once the run is marked as started.
function taxPrefillRun(PDO $db, array $answers, DateTimeImmutable $now, ?callable $answer = null, ?callable $http = null): array
{
    if (taxPrefillState($db)['job']['status'] === 'running') {
        throw new DomainException('Asistentul completează deja formularul. Așteaptă să termine.');
    }
    if (scoutSettings($db)['api_key'] === '') {
        throw new DomainException('Adaugă mai întâi cheia API pentru Claude sau OpenAI, în Asistent AI → Setări.');
    }
    taxPrefillJob($db, ['status' => 'running', 'started' => time()]);
    if ($answer) {
        $answer();
    }
    try {
        $result = taxPrefill(dbAlive($db), $answers, $now, $http);
        taxPrefillJob(dbAlive($db), ['status' => 'done']);
        return $result;
    } catch (Throwable $failure) {
        $message = $failure instanceof DomainException ? $failure->getMessage() : 'Asistentul nu a putut completa formularul. Încearcă din nou.';
        if (!$failure instanceof DomainException) {
            error_log('Taxe anuale: ' . $failure->getMessage());
        }
        taxPrefillJob(dbAlive($db), ['status' => 'failed', 'error' => $message]);
        throw $failure instanceof DomainException ? $failure : new DomainException($message);
    }
}

// D212 fill-in sheet: the figures of a year from the records, with what the owner corrected, kept per year (setting d212:<year>).
// The rows follow the official ANAF structure (structura_D212_2025_v1.0.3_01082025.pdf); the calculation is done in the page.
const D212_TEXT = ['caen' => 4, 'sediu' => 250, 'doc_nr' => 15, 'doc_data' => 10, 'data_incep' => 10, 'data_sf' => 10];
const D212_AMOUNTS = ['venit_brut', 'chelt_deduc', 'pierdere_precedenta', 'cas_ales', 'anticipat', 'minimum'];
const D212_CHOICES = ['cass_exceptie' => ['Nu', 'Da'], 'cas_exempt' => ['Nu', 'Da']];

function d212Year(string $year, ?int $now = null): string
{
    $current = (int) date('Y', $now ?? time());
    if (!preg_match('/^\d{4}$/D', $year) || (int) $year > $current || (int) $year < $current - 5) {
        throw new DomainException('Alege un an din ultimii cinci.');
    }
    return $year;
}

function d212Data(PDO $db, string $year): array
{
    $year = d212Year($year);
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $wage = minimumWage($year);
    return ['year' => $year, 'summary' => summary(records($db), $year), 'minimum' => $wage['lei'], 'wage' => $wage, 'cassMaximum' => cassMaximumWages($year),
        'profile' => ['address' => trim(implode(', ', array_filter([(string) ($profile['address'] ?? ''), (string) ($profile['city'] ?? '')]))), 'registration' => (string) ($profile['registration'] ?? '')],
        'saved' => json_decode(setting($db, 'd212:' . $year) ?: '{}', true) ?: []];
}

// Keeps only the sheet's own fields: amounts as positive numbers, dates as YYYY-MM-DD, answers from the list; empty means "from the records".
function d212Save(PDO $db, string $year, array $values): array
{
    $year = d212Year($year);
    $saved = [];
    foreach (D212_AMOUNTS as $key) {
        $raw = trim((string) ($values[$key] ?? ''));
        if ($raw === '') {
            continue;
        }
        $amount = taxAmount($raw);
        if ($amount === '') {
            throw new DomainException('Suma de la „' . $key . '” nu este validă.');
        }
        $saved[$key] = $amount;
    }
    foreach (D212_TEXT as $key => $max) {
        $text = trim((string) ($values[$key] ?? ''));
        if ($text === '') {
            continue;
        }
        if (str_starts_with($key, 'data') || $key === 'doc_data' ? !dateValue($text) : mb_strlen($text) > $max || ($key === 'caen' && !preg_match('/^\d{4}$/D', $text))) {
            throw new DomainException($key === 'caen' ? 'Codul CAEN are 4 cifre.' : 'Câmpul „' . $key . '” nu este valid.');
        }
        $saved[$key] = $text;
    }
    foreach (D212_CHOICES as $key => $allowed) {
        $choice = (string) ($values[$key] ?? '');
        if ($choice !== '' && in_array($choice, $allowed, true)) {
            $saved[$key] = $choice;
        }
    }
    query($db, 'DELETE FROM settings WHERE name = ?', ['d212:' . $year]);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['d212:' . $year, json($saved)]);
    return d212Data($db, $year);
}
