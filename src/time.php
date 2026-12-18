<?php
declare(strict_types=1);

// Time tracking: projects, time entries (timer or manual) and the live report shared with a client.
// Both are stored as records: kind 'projects' and kind 'time'. Durations are whole minutes, so totals always add up.

const TIME_LANGUAGES = ['Română' => 'ro', 'Engleză' => 'en'];

function timeRecord(PDO $db, string $kind, string $id): array
{
    $row = record($db, $id);
    if ($row['kind'] !== $kind) {
        throw new DomainException($kind === 'projects' ? 'Alege un proiect.' : 'Intervalul nu există.');
    }
    return $row;
}

function timeValues(array $row): array
{
    return array_diff_key($row, array_flip(['id', 'kind', 'revision']));
}

function timeText(array $input, string $key, int $limit): string
{
    $value = $input[$key] ?? '';
    if (!is_string($value) || mb_strlen($value) > $limit) {
        throw new DomainException('Un câmp depășește dimensiunea permisă.');
    }
    return trim($value);
}

function timeRevision(array $row, array $input): void
{
    if ($row['revision'] !== (int) ($input['revision'] ?? 0)) {
        throw new DomainException('Înregistrarea s-a modificat. Reîncarcă pagina.');
    }
}

// Accepts 1:30, 1.5 or 1,5 (hours), 2h, 45m, 1h 30m. Returns minutes.
function timeDuration(string $value): int
{
    $value = strtolower(trim($value));
    if (preg_match('/^(\d{1,2}):([0-5]\d)$/D', $value, $m)) {
        $minutes = (int) $m[1] * 60 + (int) $m[2];
    } elseif (preg_match('/^(\d{1,2}(?:[.,]\d{1,4})?)\s*(?:h|ore|oră|ora)?$/Du', $value, $m)) {
        $minutes = (int) round((float) str_replace(',', '.', $m[1]) * 60);
    } elseif (preg_match('/^(?:(\d{1,2})\s*h)?\s*(\d{1,4})\s*(?:m|min)$/D', $value, $m)) {
        $minutes = (int) $m[1] * 60 + (int) $m[2];
    } else {
        throw new DomainException('Scrie durata ca 1:30, 1.5 (ore) sau 45m.');
    }
    if ($minutes < 1 || $minutes > 1440) {
        throw new DomainException('Durata trebuie să fie între un minut și 24 de ore.');
    }
    return $minutes;
}

function saveProject(PDO $db, array $input): array
{
    $existing = empty($input['id']) ? null : timeRecord($db, 'projects', (string) $input['id']);
    if ($existing) {
        timeRevision($existing, $input);
    }
    $values = ['title' => timeText($input, 'title', 200), 'client' => timeText($input, 'client', 32), 'currency' => strtoupper(timeText($input, 'currency', 3)) ?: 'RON'];
    if ($values['title'] === '') {
        throw new DomainException('Completează numele proiectului.');
    }
    if ($values['client'] !== '' && record($db, $values['client'])['kind'] !== 'clients') {
        throw new DomainException('Alege un client din listă.');
    }
    if (!preg_match('/^[A-Z]{3}$/D', $values['currency'])) {
        throw new DomainException('Moneda este invalidă.');
    }
    foreach (['rate' => 'Tariful pe oră', 'budget' => 'Bugetul de ore'] as $key => $label) {
        $value = str_replace(',', '.', timeText($input, $key, 20));
        if ($value !== '' && !preg_match('/^\d{1,7}(?:\.\d{1,2})?$/D', $value)) {
            throw new DomainException($label . ' trebuie să fie un număr pozitiv (de exemplu 40 sau 37.50).');
        }
        $values[$key] = (float) $value > 0 ? $value : '';
    }
    $language = timeText($input, 'language', 20) ?: 'Română';
    if (!isset(TIME_LANGUAGES[$language])) {
        throw new DomainException('Alege limba raportului.');
    }
    $values += ['language' => $language, 'language_switch' => empty($input['language_switch']) ? '0' : '1', 'show_amounts' => empty($input['show_amounts']) ? '0' : '1', 'show_budget' => empty($input['show_budget']) ? '0' : '1',
        'show_invoices' => empty($input['show_invoices']) ? '0' : '1', 'show_requests' => empty($input['show_requests']) ? '0' : '1', 'show_services' => empty($input['show_services']) ? '0' : '1', 'show_all' => empty($input['show_all']) ? '0' : '1',
        'archived' => empty($input['archived']) ? '0' : '1', 'share' => $existing['share'] ?? '', 'shared_at' => $existing['shared_at'] ?? ''];
    if ($values['archived'] === '1' && $existing) {
        foreach (records($db, 'time') as $entry) {
            if ($entry['project'] === $existing['id'] && !empty($entry['running'])) {
                throw new DomainException('Oprește cronometrul înainte de a arhiva proiectul.');
            }
        }
    }
    return writeRecord($db, 'projects', $values, $existing);
}

// on: creates the link if there is none · renew: replaces it, the old one stops working · off: closes it.
function shareProject(PDO $db, string $id, string $mode): array
{
    $project = timeRecord($db, 'projects', $id);
    if (!in_array($mode, ['on', 'renew', 'off'], true)) {
        throw new DomainException('Acțiunea nu există.');
    }
    if ($mode === 'on' && $project['share'] !== '') {
        return $project;
    }
    $share = $mode === 'off' ? '' : bin2hex(random_bytes(20));
    return writeRecord($db, 'projects', ['share' => $share, 'shared_at' => $share === '' ? '' : date('Y-m-d')] + timeValues($project), $project);
}

function stopTimer(PDO $db, array $entry, ?string $title, int $now): array
{
    if (empty($entry['running'])) {
        throw new DomainException('Cronometrul este deja oprit.');
    }
    $minutes = max(1, (int) round(($now - $entry['started']) / 60));
    return writeRecord($db, 'time', ['running' => false, 'minutes' => $minutes, 'title' => $title ?? $entry['title']] + timeValues($entry), $entry);
}

// Only one timer runs at a time: starting another one stops and saves the current one.
function startTimer(PDO $db, array $input, int $now): array
{
    $project = timeRecord($db, 'projects', (string) ($input['project'] ?? ''));
    if ($project['archived'] === '1') {
        throw new DomainException('Proiectul este arhivat.');
    }
    $title = timeText($input, 'title', 500);
    // One timer at a time, unless the owner turned on timers in parallel: then the others keep running, but never two on one project.
    $parallel = setting($db, 'time_parallel') === '1';
    foreach (records($db, 'time') as $entry) {
        if (empty($entry['running'])) {
            continue;
        }
        if (!$parallel) {
            stopTimer($db, $entry, null, $now);
        } elseif ($entry['project'] === $project['id']) {
            throw new DomainException('Cronometrul merge deja pe acest proiect.');
        }
    }
    return writeRecord($db, 'time', ['project' => $project['id'], 'title' => $title, 'date' => date('Y-m-d', $now), 'minutes' => 0,
        'billable' => '1', 'running' => true, 'started' => $now, 'created' => $now]);
}

function saveTimeEntry(PDO $db, array $input, int $now): array
{
    $existing = empty($input['id']) ? null : timeRecord($db, 'time', (string) $input['id']);
    if ($existing) {
        timeRevision($existing, $input);
        if (!empty($existing['running'])) {
            throw new DomainException('Oprește cronometrul înainte de a modifica intervalul.');
        }
    }
    $date = timeText($input, 'date', 10);
    if (!dateValue($date) || $date > date('Y-m-d', $now)) {
        throw new DomainException('Alege o dată validă, cel târziu azi.');
    }
    $project = timeRecord($db, 'projects', (string) ($input['project'] ?? ''));
    $values = ['project' => $project['id'], 'title' => timeText($input, 'title', 500), 'date' => $date, 'minutes' => timeDuration(timeText($input, 'duration', 20)),
        'billable' => empty($input['billable']) ? '0' : '1', 'running' => false, 'started' => $existing['started'] ?? 0, 'created' => $existing['created'] ?? $now];
    return writeRecord($db, 'time', $values, $existing);
}

function deleteTimeRecord(PDO $db, array $row): void
{
    query($db, 'DELETE FROM records WHERE id = ?', [$row['id']]);
    audit($db, $row['id'], 'deleted', json(timeValues($row)));
}

// All the time-* API actions. Runs inside a transaction opened by the caller.
function timeAction(PDO $db, string $action, array $input, ?int $now = null): array
{
    $now ??= time();
    // Serialize changes, so two browser tabs cannot leave two timers running.
    query($db, 'UPDATE settings SET value = value WHERE name = ?', ['profile']);
    $id = (string) ($input['id'] ?? '');
    switch ($action) {
        case 'time-project':
            return ['record' => saveProject($db, $input)];
        case 'time-share':
            return ['record' => shareProject($db, $id, (string) ($input['mode'] ?? ''))];
        case 'time-client-report':
            return ['clientReports' => (object) saveClientReport($db, $input)];
        case 'time-parallel':
            query($db, 'DELETE FROM settings WHERE name = ?', ['time_parallel']);
            query($db, 'INSERT INTO settings VALUES (?, ?)', ['time_parallel', empty($input['on']) ? '0' : '1']);
            return ['parallel' => !empty($input['on'])];
        case 'time-start':
            return ['record' => startTimer($db, $input, $now)];
        case 'time-stop':
            return ['record' => stopTimer($db, timeRecord($db, 'time', $id), isset($input['title']) ? timeText($input, 'title', 500) : null, $now)];
        case 'time-note':
            $entry = timeRecord($db, 'time', $id);
            return ['record' => writeRecord($db, 'time', ['title' => timeText($input, 'title', 500)] + timeValues($entry), $entry)];
        case 'time-save':
            return ['record' => saveTimeEntry($db, $input, $now)];
        case 'time-delete':
            $entry = timeRecord($db, 'time', $id);
            deleteTimeRecord($db, $entry);
            return ['ok' => true];
        case 'time-project-delete':
            $project = timeRecord($db, 'projects', $id);
            timeRevision($project, $input);
            foreach (records($db, 'time') as $entry) {
                if ($entry['project'] === $project['id']) {
                    deleteTimeRecord($db, $entry);
                }
            }
            deleteTimeRecord($db, $project);
            return ['ok' => true];
    }
    throw new DomainException('Acțiunea nu există.');
}

// ---------- Public report ----------

function sharedProject(PDO $db, string $token): ?array
{
    if (!preg_match('/^[a-f0-9]{40}$/D', $token)) {
        return null;
    }
    foreach (records($db, 'projects') as $project) {
        if ($project['share'] !== '' && hash_equals($project['share'], $token)) {
            return $project;
        }
    }
    // A client's report: all their projects behind one link.
    foreach (clientReports($db) as $clientId => $settings) {
        if (($settings['share'] ?? '') !== '' && hash_equals($settings['share'], $token)) {
            return clientReportProject($db, (string) $clientId, $settings);
        }
    }
    return null;
}

// ---------- One report per client: settings and link, kept apart from the client's card (its form keeps only its own fields) ----------

const CLIENT_REPORT_FLAGS = ['language_switch', 'show_amounts', 'show_budget', 'show_invoices', 'show_requests', 'show_services'];

function clientReports(PDO $db): array
{
    return json_decode(setting($db, 'client_reports') ?: '{}', true) ?: [];
}

// The settings a client's report starts with: the language from the client's country, invoices, budget and request buttons shown.
function clientReportDefaults(array $client): array
{
    return ['share' => '', 'shared_at' => '', 'language' => strtoupper((string) ($client['country'] ?? 'RO')) === 'RO' || ($client['country'] ?? '') === '' ? 'Română' : 'Engleză',
        'language_switch' => '0', 'show_amounts' => '0', 'show_budget' => '1', 'show_invoices' => '1', 'show_requests' => '1', 'show_services' => '0', 'budget' => ''];
}

// mode: save (settings only), on (creates the link if there is none), renew (a new link, the old one stops), off (closes it).
function saveClientReport(PDO $db, array $input): array
{
    $clientId = (string) ($input['client'] ?? '');
    $client = timeRecordOfKind($db, 'clients', $clientId, 'Alege un client.');
    $mode = (string) ($input['mode'] ?? 'save');
    if (!in_array($mode, ['save', 'on', 'renew', 'off'], true)) {
        throw new DomainException('Acțiunea nu există.');
    }
    $all = clientReports($db);
    $settings = ($all[$clientId] ?? []) + clientReportDefaults($client);
    if ($mode === 'save') {
        $language = (string) ($input['language'] ?? $settings['language']);
        if (!isset(TIME_LANGUAGES[$language])) {
            throw new DomainException('Alege limba raportului.');
        }
        $settings['language'] = $language;
        // Hours for all the client's projects together, beside each project's own budget.
        $budget = str_replace(',', '.', trim((string) ($input['budget'] ?? '')));
        if ($budget !== '' && !preg_match('/^\d{1,7}(?:\.\d{1,2})?$/D', $budget)) {
            throw new DomainException('Bugetul de ore al clientului trebuie să fie un număr pozitiv (de exemplu 40 sau 37.50).');
        }
        $settings['budget'] = (float) $budget > 0 ? $budget : '';
        foreach (CLIENT_REPORT_FLAGS as $flag) {
            $settings[$flag] = empty($input[$flag]) ? '0' : '1';
        }
    } elseif ($mode === 'off') {
        $settings['share'] = $settings['shared_at'] = '';
    } elseif ($mode === 'renew' || $settings['share'] === '') {
        $settings['share'] = bin2hex(random_bytes(20));
        $settings['shared_at'] = date('Y-m-d');
    }
    $all[$clientId] = $settings;
    query($db, 'DELETE FROM settings WHERE name = ?', ['client_reports']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['client_reports', json($all)]);
    return $all;
}

function timeRecordOfKind(PDO $db, string $kind, string $id, string $message): array
{
    try {
        $row = record($db, $id);
    } catch (DomainException) {
        $row = ['kind' => ''];
    }
    if ($row['kind'] !== $kind) {
        throw new DomainException($message);
    }
    return $row;
}

// The client's report seen as one project, so timeReport() and reportRequest() serve it: the client's settings apply to all their projects.
function clientReportProject(PDO $db, string $clientId, array $settings): ?array
{
    try {
        $client = record($db, $clientId);
    } catch (DomainException) {
        return null;
    }
    return ['id' => 'client:' . $clientId, 'title' => (string) $client['title'], 'client' => $clientId, 'share' => $settings['share'], 'shared_at' => $settings['shared_at'],
        'language' => $settings['language'], 'rate' => '', 'currency' => 'RON', 'budget' => '', 'archived' => '0', 'show_all' => '1', 'client_report' => true,
        'show_requests' => $settings['show_requests'], 'show_services' => $settings['show_services'], 'show_amounts' => $settings['show_amounts'],
        'show_budget' => $settings['show_budget'], 'show_invoices' => $settings['show_invoices'], 'language_switch' => $settings['language_switch']];
}

// The issued invoices of one client, newest first, with what is still unpaid. Same rules as invoiceState() in app.js.
// Drafts, notes, bank and tax details stay private.
function clientInvoices(PDO $db, string $clientId, bool $english, string $today): array
{
    $paid = [];
    foreach (records($db, 'transactions') as $row) {
        if ($row['type'] === 'Încasare' && !empty($row['invoice'])) {
            $key = $row['invoice'] . $row['currency'];
            $paid[$key] = bcadd($paid[$key] ?? '0', $row['amount'], 2);
        }
    }
    $issued = array_filter(records($db, 'invoices'), static fn(array $row): bool => $row['status'] === 'Emisă');
    $corrected = array_filter(array_column($issued, 'correction'));
    $invoices = [];
    foreach ($issued as $row) {
        if ($row['client'] !== $clientId) {
            continue;
        }
        $received = $paid[$row['id'] . $row['currency']] ?? '0';
        $left = bcsub($row['total'], $received, 2);
        $status = bccomp($row['total'], '0', 2) <= 0 ? 'credit' : (in_array($row['title'], $corrected, true) ? 'cancelled'
            : (bccomp($left, '0', 2) <= 0 ? 'paid' : (($row['due'] ?? '') !== '' && $row['due'] < $today ? 'overdue' : (bccomp($received, '0', 2) > 0 ? 'partial' : 'due'))));
        $text = static fn(array $line, string $key): string => (string) (($english ? ($line[$key . '_en'] ?? '') : '') ?: ($line[$key] ?? ''));
        $invoices[] = ['title' => $row['title'], 'number' => (int) ($row['number'] ?? 0), 'date' => $row['date'], 'due' => $row['due'] ?? '', 'currency' => $row['currency'], 'total' => $row['total'],
            'status' => $status, 'left' => in_array($status, ['due', 'partial', 'overdue'], true) ? $left : '0', 'corrects' => $row['correction'] ?? '',
            'lines' => array_map(static fn(array $line): array => ['title' => $text($line, 'title'), 'quantity' => $line['quantity'], 'unit' => $text($line, 'unit'), 'total' => $line['total'] ?? '0'], $row['lines'])];
    }
    usort($invoices, static fn(array $a, array $b): int => [$b['date'], $b['number']] <=> [$a['date'], $a['number']]);
    return $invoices;
}

// Everything the client can see. Anything not listed here never leaves the server: no ids, other projects,
// tax data, and no rate, budget or invoices unless the owner chose to show them.
// $language is the visitor's choice; it counts only when the project allows switching.
function timeReport(PDO $db, array $project, ?int $now = null, string $language = ''): array
{
    $now ??= time();
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $logo = logoSettings($db);
    $client = $clientEmail = '';
    if ($project['client'] !== '') {
        try {
            $clientRow = record($db, $project['client']);
            $client = (string) $clientRow['title'];
            // Filled in by default in the request form: the client's own address, from their card.
            $clientEmail = filter_var($clientRow['email'] ?? '', FILTER_VALIDATE_EMAIL) ? (string) $clientRow['email'] : '';
        } catch (DomainException) {
        }
    }
    $allEntries = records($db, 'time');
    $entriesOf = static function (string $id) use ($allEntries): array {
        $entries = array_values(array_filter($allEntries, static fn(array $entry): bool => $entry['project'] === $id));
        usort($entries, static fn(array $a, array $b): int => [$b['date'], $b['created']] <=> [$a['date'], $a['created']]);
        return array_map(static fn(array $entry): array => ['date' => $entry['date'], 'title' => $entry['title'], 'minutes' => (int) $entry['minutes'],
            'billable' => $entry['billable'] === '1', 'started' => empty($entry['running']) ? 0 : (int) $entry['started']], $entries);
    };
    $entries = $entriesOf($project['id']);
    // All the client's projects, each with its own settings for rate and budget: this one first, then the rest by latest work. Archived ones only if they have hours.
    $projects = [];
    if (($project['show_all'] ?? '1') === '1' && $project['client'] !== '') {
        foreach (records($db, 'projects') as $other) {
            if ($other['client'] !== $project['client']) {
                continue;
            }
            $list = $other['id'] === $project['id'] ? $entries : $entriesOf($other['id']);
            if (($other['archived'] ?? '0') === '1' && !$list) {
                continue;
            }
            $settings = !empty($project['client_report']) ? $project : $other;
            $shows = ($settings['show_amounts'] ?? '0') === '1' && ($other['rate'] ?? '') !== '';
            $projects[] = ['key' => 'p' . substr(hash('sha256', $other['id'] . $project['share']), 0, 10), 'title' => $other['title'], 'current' => $other['id'] === $project['id'],
                'archived' => ($other['archived'] ?? '0') === '1', 'rate' => $shows ? $other['rate'] : '', 'currency' => $shows ? $other['currency'] : '',
                'budget' => ($settings['show_budget'] ?? '0') === '1' ? (string) ($other['budget'] ?? '') : '', 'entries' => $list];
        }
        usort($projects, static fn(array $a, array $b): int => [$b['current'], $b['entries'][0]['date'] ?? ''] <=> [$a['current'], $a['entries'][0]['date'] ?? '']);
        if (count($projects) < 2) {
            // A client report with one project: that project, as a single-project report.
            if (!empty($project['client_report']) && $projects) {
                [$only] = $projects;
                $project = ['title' => $only['title'], 'rate' => $only['rate'], 'currency' => $only['currency'] ?: 'RON', 'budget' => $only['budget'], 'show_amounts' => $only['rate'] !== '' ? '1' : '0', 'show_budget' => $only['budget'] !== '' ? '1' : '0'] + $project;
                $entries = $only['entries'];
            }
            $projects = [];
        }
    }
    // The client's hour budget, for all their projects: shown with the hours worked on any of them.
    $clientBudget = $clientUsed = '';
    if ($project['client'] !== '' && ($project['show_budget'] ?? '0') === '1') {
        $clientBudget = (string) ((clientReports($db)[$project['client']] ?? [])['budget'] ?? '');
        if ($clientBudget !== '') {
            $theirs = array_column(array_filter(records($db, 'projects'), static fn(array $other): bool => $other['client'] === $project['client']), 'id', 'id');
            $clientUsed = 0;
            foreach ($allEntries as $entry) {
                $clientUsed += isset($theirs[$entry['project']]) ? (int) $entry['minutes'] : 0;
            }
        }
    }
    $switch = ($project['language_switch'] ?? '0') === '1';
    $language = $switch && in_array($language, TIME_LANGUAGES, true) ? $language : (TIME_LANGUAGES[$project['language']] ?? 'ro');
    $today = date('Y-m-d', $now);
    $amounts = $project['show_amounts'] === '1' && $project['rate'] !== '';
    return [
        'title' => $project['title'], 'client' => $client, 'owner' => (string) ($profile['name'] ?? ''), 'logo' => $logo['mode'] === 'image' ? $logo['image'] : '',
        'language' => $language, 'language_switch' => $switch, 'now' => $now, 'today' => $today,
        'rate' => $amounts ? $project['rate'] : '', 'currency' => $amounts ? $project['currency'] : '',
        'invoices' => $project['show_invoices'] === '1' && $project['client'] !== '' ? clientInvoices($db, $project['client'], $language === 'en', $today) : [],
        'budget' => $project['show_budget'] === '1' ? $project['budget'] : '',
        'entries' => $entries, 'projects' => $projects, 'client_budget' => $clientBudget, 'client_used' => $clientUsed,
        // Buttons for asking more (new idea, more hours, a fix, a call), and the catalog's services if the owner chose to show them. On by default.
        'requests' => ($project['show_requests'] ?? '1') === '1' ? ['email' => $clientEmail, 'services' => ($project['show_services'] ?? '0') === '1' ? array_values(array_map(static fn(array $item): array => [
            'title' => $language === 'en' && ($item['title_en'] ?? '') !== '' ? $item['title_en'] : $item['title'], 'unit' => $language === 'en' && ($item['unit_en'] ?? '') !== '' ? $item['unit_en'] : (string) ($item['unit'] ?? ''),
            'price' => $amounts ? (string) ($item['price'] ?? '') : '', 'currency' => $amounts ? (string) ($item['currency'] ?? 'RON') : ''],
            array_slice(array_filter(records($db, 'products'), static fn(array $item): bool => ($item['type'] ?? 'Serviciu') !== 'Produs'), 0, 6))) : []] : null,
    ];
}

const REPORT_REQUEST_TYPES = ['idea' => 'O idee nouă', 'hours' => 'Mai multe ore', 'fix' => 'Ceva de reparat', 'call' => 'O discuție', 'service' => 'Un serviciu din catalog', 'feedback' => 'Feedback'];

// A request sent by the client from the live report: saved, e-mailed to the owner (who replies straight to the client) and shown in the app.
// The page is public, so: only a valid link, a hidden field robots fill in, a few seconds on the page, a few requests per hour and per day.
function reportRequest(PDO $db, array $project, array $input, ?int $now = null, ?callable $mailHttp = null): array
{
    $now ??= time();
    if (($project['show_requests'] ?? '1') !== '1') {
        throw new DomainException('off');    // codes: the report page says them in its own language
    }
    if (trim((string) ($input['website'] ?? '')) !== '') {
        return ['ok' => true];    // a robot: answered as if all went well, nothing kept
    }
    if ((int) ($input['shown'] ?? 0) < 3000) {
        throw new DomainException('wait');
    }
    $type = (string) ($input['type'] ?? '');
    $text = static fn(string $key, int $max): string => mb_substr(trim(str_replace("
", '', is_string($input[$key] ?? null) ? $input[$key] : '')), 0, $max);
    $message = $text('message', 2000);
    $email = strtolower($text('email', 200));
    // Feedback: a rating from 1 to 5, the comment and the e-mail are optional. Requests: a message and an address to reply to.
    $feedback = $type === 'feedback';
    $rating = (int) ($input['rating'] ?? 0);
    if (!isset(REPORT_REQUEST_TYPES[$type]) || ($feedback ? $rating < 1 || $rating > 5 || ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL))
        : mb_strlen($message) < 5 || !filter_var($email, FILTER_VALIDATE_EMAIL))) {
        throw new DomainException('invalid');
    }
    $log = json_decode(setting($db, 'report_requests') ?: '{}', true) ?: [];
    $recent = array_values(array_filter($log[$project['id']] ?? [], static fn(int $at): bool => $at > $now - 86400));
    if (count($recent) >= 10 || count(array_filter($recent, static fn(int $at): bool => $at > $now - 3600)) >= 3) {
        throw new DomainException('limit');
    }
    $recent[] = $now;
    $log[$project['id']] = $recent;
    // Asked while looking at another of the client's projects in the same report: the request goes to that one. Same key as in timeReport().
    $link = $project;
    $key = is_string($input['project'] ?? null) ? $input['project'] : '';
    if ($key !== '' && ($project['show_all'] ?? '1') === '1' && $project['client'] !== '') {
        foreach (records($db, 'projects') as $other) {
            if ($other['client'] === $project['client'] && 'p' . substr(hash('sha256', $other['id'] . $link['share']), 0, 10) === $key) {
                $project = $other;
            }
        }
    }
    // Asked from a client's report while looking at all projects: it goes to the project worked on most recently.
    if (!empty($project['client_report'])) {
        $latest = [];
        foreach (records($db, 'time') as $entry) {
            $latest[$entry['project']] = max($latest[$entry['project']] ?? '', (string) $entry['date']);
        }
        $theirs = array_values(array_filter(records($db, 'projects'), static fn(array $other): bool => $other['client'] === $link['client']));
        usort($theirs, static fn(array $a, array $b): int => ($latest[$b['id']] ?? '') <=> ($latest[$a['id']] ?? ''));
        if (!$theirs) {
            throw new DomainException('off');
        }
        $project = $theirs[0];
    }
    query($db, 'DELETE FROM settings WHERE name = ?', ['report_requests']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['report_requests', json($log)]);
    $client = '';
    try {
        $client = $project['client'] !== '' ? (string) record($db, $project['client'])['title'] : '';
    } catch (DomainException) {
    }
    $request = writeRecord($db, 'requests', ['title' => REPORT_REQUEST_TYPES[$type] . ($client !== '' ? ' · ' . $client : ''), 'project' => $project['id'], 'client' => $project['client'], 'type' => $type,
        'service' => $text('service', 200), 'message' => $message, 'name' => $text('name', 100), 'email' => $email, 'rating' => $feedback ? $rating : 0, 'date' => date('Y-m-d', $now), 'status' => 'Nouă'], null);
    $stars = $feedback ? str_repeat('★', $rating) . str_repeat('☆', 5 - $rating) : '';
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    try {
        $mail = emailTemplate(($feedback ? 'Feedback de la ' : 'Cerere nouă de la ') . ($client ?: $request['name'] ?: $email ?: 'client'), 'Din raportul live al proiectului „' . $project['title'] . '”. Răspunde la acest e-mail ca să-i scrii direct clientului.',
            [['title' => REPORT_REQUEST_TYPES[$type] . ($request['service'] !== '' ? ': ' . $request['service'] : '') . ($stars !== '' ? ' ' . $stars : ''), 'items' => [['title' => ($request['name'] !== '' ? $request['name'] . ' · ' : '') . ($email ?: 'fără e-mail'),
                'detail' => $message !== '' ? $message : 'Fără comentariu.', 'url' => 'time/' . rawurlencode($project['id']) . '#requests', 'action' => 'Vezi în Contur']]]], (string) setting($db, 'app_url'));
        sendOwnerEmail($db, $profile, ['to' => (string) ($profile['notification_email'] ?? ''), 'subject' => ($feedback ? 'Feedback ' . $stars : 'Cerere nouă: ' . REPORT_REQUEST_TYPES[$type]) . ($client !== '' ? ' · ' . $client : ''),
            'html' => $mail['html'], 'text' => $mail['text'], 'reply_to' => $email, 'tag' => 'contur-request'], $mailHttp);
    } catch (Throwable $error) {
        error_log('Cerere din raport, e-mail netrimis: ' . $error->getMessage());    // it is in the app anyway
    }
    return ['ok' => true];
}

function requestDone(PDO $db, string $id, bool $done = true): array
{
    $request = record($db, $id);
    if ($request['kind'] !== 'requests') {
        throw new DomainException('Cererea nu există.');
    }
    return writeRecord($db, 'requests', ['status' => $done ? 'Rezolvată' : 'Nouă'] + array_diff_key($request, ['id' => 1, 'kind' => 1, 'revision' => 1]), $request);
}

// Serves /report/TOKEN (page, with an optional ?lang=en or ?lang=ro) and /report/TOKEN?format=json (data); links sent before use ?report=TOKEN. No session or login: the token is the key.
function serveTimeReport(string $token, bool $asJson, string $language = ''): never
{
    header('X-Robots-Tag: noindex, nofollow');
    $project = null;
    $status = 404;
    try {
        $config = connectionConfig();
        $db = $config === null ? null : db($config);
        $project = $db ? sharedProject($db, $token) : null;
        $report = $project ? timeReport($db, $project, null, $language) : null;
    } catch (Throwable $error) {
        error_log($error::class . ' in ' . basename($error->getFile()) . ':' . $error->getLine());
        $project = null;
        $status = 503;
    }
    http_response_code($project ? 200 : $status);
    if ($asJson) {
        header('Content-Type: application/json; charset=utf-8');
        echo json($project ? $report : ['error' => $status === 404 ? 'closed' : 'unavailable']);
        exit;
    }
    $english = !$project || $report['language'] === 'en';
    $lang = $english ? 'en' : 'ro';
    $version = (string) max((int) @filemtime(PUBLIC_DIR . '/assets/report.js'), (int) @filemtime(PUBLIC_DIR . '/assets/report.css'));
    $title = h($project ? $report['title'] . ' · ' . ($english ? 'Time report' : 'Raport de ore') : 'Time report');
    $body = $project
        ? '<main id="report" aria-busy="true"></main><noscript><p class="closed">' . ($english ? 'Please enable JavaScript to view this report.' : 'Activează JavaScript pentru a vedea raportul.') . '</p></noscript>'
        : '<main class="closed"><h1>' . ($status === 404 ? 'This report is not available' : 'This report cannot be loaded right now') . '</h1><p>'
            . ($status === 404 ? 'The link was closed or replaced. Ask the person who sent it for a new one.' : 'Please try again in a few minutes.')
            . '</p><p lang="ro">' . ($status === 404 ? 'Linkul a fost închis sau înlocuit. Cere unul nou persoanei care ți l-a trimis.' : 'Încearcă din nou peste câteva minute.') . '</p></main>';
    $script = $project ? '<script defer src="' . h(basePath()) . 'assets/report.js?v=' . $version . '"></script>' : '';
    echo '<!doctype html><html lang="' . $lang . '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">'
        . '<title>' . $title . '</title>' . iconLinks() . '<link rel="stylesheet" href="' . h(basePath()) . 'assets/report.css?v=' . $version . '">' . $script . '</head><body>' . $body . '</body></html>';
    exit;
}
