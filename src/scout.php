<?php
declare(strict_types=1);

// AI growth assistant: with the owner's Claude (Anthropic) or OpenAI API key, it reads a summary of the activity,
// searches the web for work opportunities (projects, tenders, jobs, grants, potential clients) that match it,
// e-mails the owner, and can write to the contacts it found. Runs from the cron job, or on demand from the app.

const SCOUT_PROVIDERS = [
    'anthropic' => ['label' => 'Claude (Anthropic)', 'model' => 'claude-opus-5-5', 'url' => 'https://api.anthropic.com/v1/messages'],
    'openai' => ['label' => 'OpenAI (Codex / GPT)', 'model' => 'gpt-6.3-astra', 'url' => 'https://api.openai.com/v1/responses'],
];
// Claude models that accept the server-side fallback on a declined request.
const SCOUT_FALLBACK_MODELS = ['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'];
// Countries that Claude's web search rejects as a search location. The prompt names the location in any case.
const SCOUT_NO_LOCATION = ['RO'];
const SCOUT_DEFAULT_SOURCES = "e-licitatie.ro (licitații publice SEAP)\nmalt.com\nupwork.com\nlinkedin.com/jobs\nejobs.ro\nfreelancer.com\nfonduri-ue.ro (granturi)\nanunțuri ale firmelor locale și știri economice din zonă";
const SCOUT_TYPES = ['Proiect', 'Licitație', 'Job / contract', 'Grant / finanțare', 'Client potențial', 'Eveniment / networking', 'Altceva'];
const SCOUT_STATUSES = ['Nou', 'Interesant', 'Contactat', 'Aplicat', 'Câștigat', 'Ignorat'];
const SCOUT_KEEP = 300;

// ---------- Settings ----------

function scoutDefaults(): array
{
    return [
        'provider' => 'anthropic', 'model' => '', 'api_key' => '', 'frequency' => 'off', 'hour' => '8', 'weekday' => '1', 'interval' => '6',
        'activity' => '', 'keywords' => '', 'city' => '', 'country' => 'RO', 'remote' => '1', 'markets' => 'România, Uniunea Europeană, remote',
        'sources' => SCOUT_DEFAULT_SOURCES, 'exclude' => '', 'types' => SCOUT_TYPES, 'min_score' => '7', 'max_results' => '8', 'searches' => '8',
        'language' => 'ro', 'pitch' => '', 'signature' => '', 'auto_contact' => '0', 'contact_score' => '8', 'daily_limit' => '3',
    ];
}

function scoutSettings(PDO $db): array
{
    return (json_decode(setting($db, 'scout') ?: '{}', true) ?: []) + scoutDefaults();
}

function scoutState(PDO $db): array
{
    return (json_decode(setting($db, 'scout_state') ?: '{}', true) ?: []) + ['last_run' => '', 'last_error' => '', 'ideas' => [], 'summary' => '',
        'opportunities' => [], 'contacted' => [], 'usage' => []];
}

function scoutStore(PDO $db, string $name, array $value): void
{
    query($db, 'DELETE FROM settings WHERE name = ?', [$name]);
    query($db, 'INSERT INTO settings VALUES (?, ?)', [$name, json($value)]);
}

// What the browser sees: everything except the key.
function scoutPublic(PDO $db): array
{
    $settings = scoutSettings($db);
    $state = scoutState($db);
    unset($settings['api_key']);
    return ['settings' => $settings, 'hasKey' => scoutSettings($db)['api_key'] !== '', 'providers' => array_map(static fn(array $p): array => ['label' => $p['label'], 'model' => $p['model']], SCOUT_PROVIDERS),
        'types' => SCOUT_TYPES, 'statuses' => SCOUT_STATUSES, 'lastRun' => $state['last_run'], 'error' => $state['last_error'], 'summary' => $state['summary'],
        'ideas' => $state['ideas'], 'opportunities' => $state['opportunities'], 'usage' => $state['usage'],
        'contactedToday' => count(array_filter($state['contacted'], static fn(array $item): bool => str_starts_with((string) ($item['at'] ?? ''), date('Y-m-d'))))];
}

function saveScoutSettings(PDO $db, array $input): array
{
    $current = scoutSettings($db);
    $text = static fn(string $key, int $max = 2000): string => mb_substr(trim(str_replace("\r", '', (string) ($input[$key] ?? $current[$key]))), 0, $max);
    $number = static function (string $key, int $min, int $max) use ($input, $current): string {
        $value = (string) ($input[$key] ?? $current[$key]);
        if (!preg_match('/^\d{1,3}$/D', $value) || (int) $value < $min || (int) $value > $max) {
            throw new DomainException('Valoare invalidă pentru „' . $key . '”: alege un număr între ' . $min . ' și ' . $max . '.');
        }
        return (string) (int) $value;
    };
    $provider = (string) ($input['provider'] ?? $current['provider']);
    if (!isset(SCOUT_PROVIDERS[$provider])) {
        throw new DomainException('Alege Claude sau OpenAI.');
    }
    $frequency = (string) ($input['frequency'] ?? $current['frequency']);
    if (!in_array($frequency, ['off', 'instant', 'daily', 'weekly'], true)) {
        throw new DomainException('Alege cât de des să caute asistentul.');
    }
    $key = trim((string) ($input['api_key'] ?? ''));
    if (!empty($input['remove_key'])) {
        $key = '';
    } elseif ($key === '') {
        $key = $provider === $current['provider'] ? $current['api_key'] : '';
    } elseif (!preg_match('/^[\x21-\x7E]{20,400}$/D', $key)) {
        throw new DomainException('Cheia API nu pare validă. Copiaz-o din consola Claude (platform.claude.com) sau OpenAI (platform.openai.com).');
    }
    $model = $text('model', 80);
    if ($model !== '' && !preg_match('/^[A-Za-z0-9._:-]{3,80}$/D', $model)) {
        throw new DomainException('Numele modelului conține caractere nepermise.');
    }
    $country = strtoupper($text('country', 2));
    if ($country !== '' && !preg_match('/^[A-Z]{2}$/D', $country)) {
        throw new DomainException('Țara trebuie să fie un cod din două litere, de exemplu RO.');
    }
    $types = array_values(array_intersect(SCOUT_TYPES, (array) ($input['types'] ?? $current['types'])));
    $flag = static fn(string $key): string => !empty($input[$key]) && $input[$key] !== '0' ? '1' : '0';
    $settings = [
        'provider' => $provider, 'model' => $model, 'api_key' => $key, 'frequency' => $frequency,
        'hour' => $number('hour', 0, 23), 'weekday' => $number('weekday', 1, 7), 'interval' => $number('interval', 1, 168),
        'activity' => $text('activity'), 'keywords' => $text('keywords', 500), 'city' => $text('city', 80), 'country' => $country,
        'remote' => array_key_exists('remote', $input) ? $flag('remote') : $current['remote'], 'markets' => $text('markets', 300), 'sources' => $text('sources'), 'exclude' => $text('exclude', 1000),
        'types' => $types ?: SCOUT_TYPES, 'min_score' => $number('min_score', 1, 10), 'max_results' => $number('max_results', 1, 20), 'searches' => $number('searches', 1, 30),
        'language' => in_array($input['language'] ?? $current['language'], ['ro', 'en'], true) ? (string) ($input['language'] ?? $current['language']) : 'ro',
        'pitch' => $text('pitch'), 'signature' => $text('signature', 600),
        'auto_contact' => array_key_exists('auto_contact', $input) ? $flag('auto_contact') : $current['auto_contact'],
        'contact_score' => $number('contact_score', 1, 10), 'daily_limit' => $number('daily_limit', 0, 20),
    ];
    if ($settings['auto_contact'] === '1' && $settings['signature'] === '') {
        throw new DomainException('Pentru contactarea automată completează semnătura (nume, telefon, site), ca destinatarii să știe cine le scrie.');
    }
    scoutStore($db, 'scout', $settings);
    return scoutPublic($db);
}

// ---------- When to run ----------

function scoutDue(array $settings, array $state, DateTimeImmutable $now): bool
{
    if ($settings['api_key'] === '' || $settings['frequency'] === 'off') {
        return false;
    }
    $last = $state['last_run'] !== '' ? new DateTimeImmutable($state['last_run']) : null;
    if ($settings['frequency'] === 'instant') {
        return !$last || $now->getTimestamp() - $last->getTimestamp() >= (int) $settings['interval'] * 3600 - 300;
    }
    if ((int) $now->format('G') < (int) $settings['hour']) {
        return false;
    }
    if ($settings['frequency'] === 'daily') {
        return !$last || $last->format('Y-m-d') !== $now->format('Y-m-d');
    }
    return (int) $now->format('N') === (int) $settings['weekday'] && (!$last || $now->getTimestamp() - $last->getTimestamp() > 6 * 86400);
}

// ---------- What the assistant knows about the activity ----------

// Aggregated figures only: no client names, tax IDs, addresses or amounts per client leave the server.
function scoutActivity(array $rows, array $profile, array $settings, DateTimeImmutable $now): string
{
    $since = $now->modify('-365 days')->format('Y-m-d');
    $corrected = array_flip(array_filter(array_map(static fn(array $row): string => (string) ($row['correction'] ?? ''), $rows)));
    $invoices = array_filter($rows, static fn(array $row): bool => $row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Emisă'
        && (float) ($row['total'] ?? 0) > 0 && !isset($corrected[$row['title'] ?? '']) && ($row['date'] ?? '') > $since);
    $ron = static fn(array $row): float => (float) ($row['ron'] ?? 0) ?: (float) $row['total'] * (float) ($row['rate'] ?? 1);
    $total = array_sum(array_map($ron, $invoices));
    $services = $units = $countries = [];
    $clients = [];
    foreach ($invoices as $invoice) {
        $clients[$invoice['client'] ?? ''] = ($clients[$invoice['client'] ?? ''] ?? 0) + $ron($invoice);
        $country = strtoupper((string) ($invoice['client_snapshot']['country'] ?? 'RO')) ?: 'RO';
        $countries[$country] = ($countries[$country] ?? 0) + $ron($invoice);
        $lines = $invoice['lines'] ?? [];
        $sum = array_sum(array_map(static fn(array $line): float => (float) ($line['quantity'] ?? 1) * (float) ($line['price'] ?? 0), $lines)) ?: 1;
        foreach ($lines as $line) {
            $title = trim((string) ($line['title'] ?? ''));
            if ($title === '') {
                continue;
            }
            $share = $ron($invoice) * (float) ($line['quantity'] ?? 1) * (float) ($line['price'] ?? 0) / $sum;
            $services[$title] = ($services[$title] ?? 0) + $share;
            $units[$title] = trim((string) ($line['unit'] ?? ''));
        }
    }
    arsort($services);
    arsort($countries);
    arsort($clients);
    $percent = static fn(float $value): string => $total > 0 ? round($value / $total * 100) . '%' : '—';
    $lines = [];
    $lines[] = 'Activitatea, în cuvintele titularului: ' . ($settings['activity'] !== '' ? $settings['activity'] : '(necompletată; deduce din serviciile facturate)');
    if ($settings['keywords'] !== '') {
        $lines[] = 'Cuvinte-cheie și competențe: ' . $settings['keywords'];
    }
    $lines[] = 'Formă de organizare: PFA (persoană fizică autorizată) în România' . (($profile['county'] ?? '') !== '' ? ', județul ' . $profile['county'] : '') . '.';
    $lines[] = 'Venit facturat în ultimele 12 luni: aproximativ ' . number_format(round($total, -3), 0, ',', '.') . ' lei, ' . count($invoices) . ' facturi, '
        . count($clients) . ' clienți' . ($clients ? ' (cel mai mare client: ' . $percent((float) reset($clients)) . ' din venit)' : '') . '.';
    if ($services) {
        $lines[] = 'Servicii facturate (pondere din venit, unitate): ' . implode('; ', array_map(static fn(string $title, float $value): string => $title . ' ' . $percent($value) . ($units[$title] !== '' ? ' / ' . $units[$title] : ''),
            array_slice(array_keys($services), 0, 8), array_slice(array_values($services), 0, 8))) . '.';
    }
    if ($countries) {
        $lines[] = 'Țările clienților (pondere): ' . implode(', ', array_map(static fn(string $code, float $value): string => $code . ' ' . $percent($value), array_keys($countries), array_values($countries))) . '.';
    }
    $catalog = array_slice(array_map(static fn(array $row): string => trim((string) $row['title']) . (($row['price'] ?? '') !== '' ? ' (' . $row['price'] . ' ' . ($row['currency'] ?? 'RON') . ' / ' . ($row['unit'] ?? 'buc') . ')' : ''),
        array_filter($rows, static fn(array $row): bool => $row['kind'] === 'products')), 0, 12);
    if ($catalog) {
        $lines[] = 'Catalogul de servicii și prețuri: ' . implode('; ', $catalog) . '.';
    }
    return implode("\n", $lines);
}

function scoutPrompt(array $settings, string $activity, array $known, DateTimeImmutable $now): array
{
    $location = trim(implode(', ', array_filter([$settings['city'], $settings['country']])));
    $system = 'Ești consultantul de dezvoltare a afacerii pentru un freelancer din România (PFA). Cauți pe internet oportunități de lucru reale, actuale și concrete '
        . 'pe care le poate obține în următoarele săptămâni, și dai idei practice de creștere bazate pe datele lui. Ești sceptic: preferi 3 oportunități bune în locul a 10 vagi.';
    $user = "Data de azi: " . $now->format('Y-m-d') . ".\n\nDESPRE ACTIVITATE\n" . $activity . "\n\nCE SĂ CAUȚI\n"
        . '- Tipuri de oportunități: ' . implode(', ', $settings['types']) . ".\n"
        . '- Locație: ' . ($location !== '' ? $location : 'România') . ($settings['remote'] === '1' ? '; acceptă și lucru de la distanță' : '; doar local') . ".\n"
        . '- Piețe țintă: ' . ($settings['markets'] !== '' ? $settings['markets'] : 'România') . ".\n"
        . "- Surse de verificat (caută și în altele relevante):\n" . $settings['sources'] . "\n"
        . ($settings['exclude'] !== '' ? '- Exclude aceste firme, site-uri sau subiecte: ' . $settings['exclude'] . "\n" : '')
        . ($known ? "- Ai găsit deja aceste adrese; nu le repeta:\n" . implode("\n", array_slice($known, 0, 60)) . "\n" : '')
        . "\nREGULI\n"
        . "- Include doar oportunități pe care le-ai văzut în rezultatele căutării, cu adresa paginii exacte. Nu inventa adrese, firme, sume sau termene.\n"
        . "- Termenul limită trebuie să fie în viitor. Sari peste anunțurile expirate.\n"
        . "- Completează contact_email doar dacă adresa apare public pe pagina sursă; altfel lasă câmpul gol. Nu ghici adrese.\n"
        . '- Maximum ' . $settings['max_results'] . " oportunități, ordonate după potrivire. Scorul (1-10) arată cât de bine se potrivește și cât de realist e să fie câștigată.\n"
        . '- Pentru fiecare, scrie un mesaj scurt de prezentare (maximum 120 de cuvinte) în limba ' . ($settings['language'] === 'en' ? 'engleză' : 'potrivită destinatarului (română pentru firme din România)')
        . ', personalizat pe anunț, fără promisiuni pe care datele nu le susțin.' . ($settings['pitch'] !== '' ? ' Despre titular, pentru mesaj: ' . $settings['pitch'] : '') . "\n"
        . "- Adaugă 2-4 idei de creștere (preț, pachete, nișe, parteneriate) legate de cifrele de mai sus.\n\n"
        . "La final, răspunde DOAR cu un obiect JSON valid, fără text în jurul lui, cu forma:\n"
        . '{"summary":"2-3 fraze","opportunities":[{"title":"","type":"' . implode('|', SCOUT_TYPES) . '","organization":"","url":"","source":"","location":"","deadline":"YYYY-MM-DD sau gol",'
        . '"value":"buget estimat sau gol","why":"de ce se potrivește","next_step":"ce faci concret","contact_name":"","contact_email":"","score":7,"outreach_subject":"","outreach_message":""}],'
        . '"ideas":[{"title":"","text":""}]}';
    return [$system, $user];
}

// ---------- Calling the providers ----------

function scoutHttp(string $url, array $headers, string $body): array
{
    $handle = curl_init($url);
    curl_setopt_array($handle, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 600, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => $headers, CURLOPT_POSTFIELDS => $body]);
    $result = curl_exec($handle);
    if (!is_string($result)) {
        throw new DomainException('Serviciul AI nu răspunde: ' . curl_error($handle));
    }
    return [(int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE), $result];
}

// Every URL anywhere in a response (search results, citations, fetched pages): what the model actually saw.
function scoutUrls(mixed $value, array &$urls): void
{
    if (is_array($value)) {
        foreach ($value as $key => $item) {
            if ($key === 'url' && is_string($item)) {
                $urls[scoutUrlKey($item)] = true;
            } else {
                scoutUrls($item, $urls);
            }
        }
    }
}

function scoutUrlKey(string $url): string
{
    $parts = parse_url(trim($url)) ?: [];
    return strtolower(preg_replace('/^www\./', '', (string) ($parts['host'] ?? ''))) . rtrim((string) ($parts['path'] ?? ''), '/') . (isset($parts['query']) ? '?' . $parts['query'] : '');
}

function scoutError(string $provider, int $status, string $body): DomainException
{
    $error = json_decode($body, true)['error'] ?? [];
    $message = is_array($error) ? (string) ($error['message'] ?? '') : (string) $error;
    $hint = match (true) {
        $status === 401 || $status === 403 => ' Verifică cheia API.',
        $status === 429 => ' Limită de utilizare atinsă; încearcă mai târziu.',
        $status === 400 && str_contains(strtolower($message), 'credit') => ' Contul nu are credit; adaugă din consola furnizorului.',
        default => '',
    };
    return new DomainException(SCOUT_PROVIDERS[$provider]['label'] . ' (' . $status . '): ' . mb_substr($message !== '' ? $message : 'răspuns neașteptat', 0, 300) . $hint);
}

// Returns [text, urls seen, usage].
function scoutAsk(array $settings, string $system, string $user, ?callable $http = null): array
{
    $http ??= 'scoutHttp';
    $provider = $settings['provider'];
    $model = $settings['model'] !== '' ? $settings['model'] : SCOUT_PROVIDERS[$provider]['model'];
    $location = array_filter(['type' => 'approximate', 'city' => $settings['city'], 'country' => $settings['country'], 'timezone' => $settings['country'] === 'RO' ? 'Europe/Bucharest' : '']);
    $urls = [];
    if ($provider === 'openai') {
        $tool = ['type' => 'web_search'] + (count($location) > 1 ? ['user_location' => $location] : []);
        $payload = ['model' => $model, 'instructions' => $system, 'input' => $user, 'tools' => [$tool]];
        [$status, $body] = $http(SCOUT_PROVIDERS['openai']['url'], ['Authorization: Bearer ' . $settings['api_key'], 'Content-Type: application/json'],
            json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
        if ($status !== 200) {
            throw scoutError('openai', $status, $body);
        }
        $response = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
        $text = '';
        foreach ($response['output'] ?? [] as $item) {
            if (($item['type'] ?? '') === 'message') {
                foreach ($item['content'] ?? [] as $part) {
                    if (($part['type'] ?? '') === 'output_text') {
                        $text .= $part['text'] . "\n";
                    } elseif (($part['type'] ?? '') === 'refusal') {
                        throw new DomainException('OpenAI a refuzat cererea: ' . mb_substr((string) ($part['refusal'] ?? ''), 0, 200));
                    }
                }
            }
        }
        scoutUrls($response['output'] ?? [], $urls);
        $searches = count(array_filter($response['output'] ?? [], static fn(array $item): bool => ($item['type'] ?? '') === 'web_search_call'));
        return [$text, $urls, ['input' => (int) ($response['usage']['input_tokens'] ?? 0), 'output' => (int) ($response['usage']['output_tokens'] ?? 0), 'searches' => $searches, 'model' => $model]];
    }

    $headers = ['x-api-key: ' . $settings['api_key'], 'anthropic-version: 2026-10-21', 'content-type: application/json'];
    $fallback = in_array($model, SCOUT_FALLBACK_MODELS, true);
    if ($fallback) {
        $headers[] = 'anthropic-beta: server-side-fallback-2026-07-01';
    }
    $payload = ['model' => $model, 'max_tokens' => 16000, 'system' => $system, 'output_config' => ['effort' => 'medium'],
        'tools' => [['type' => 'web_search_20260318', 'name' => 'web_search', 'max_uses' => (int) $settings['searches']] + (count($location) > 1 && !in_array($settings['country'], SCOUT_NO_LOCATION, true) ? ['user_location' => $location] : []),
            ['type' => 'web_fetch_20260318', 'name' => 'web_fetch', 'max_uses' => 6]],
        'messages' => [['role' => 'user', 'content' => $user]]] + ($fallback ? ['fallbacks' => 'default'] : []);
    $usage = ['input' => 0, 'output' => 0, 'searches' => 0, 'model' => $model];
    $text = '';
    // The server-side search loop can pause; send the paused turn back unchanged to let it continue.
    for ($attempt = 0; $attempt < 6; $attempt++) {
        [$status, $body] = $http(SCOUT_PROVIDERS['anthropic']['url'], $headers, json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
        if ($status === 400 && isset($payload['tools'][0]['user_location']) && preg_match('/country code \w+ is not supported/i', $body)) {
            // Another country the search does not know: ask again without the location.
            unset($payload['tools'][0]['user_location']);
            [$status, $body] = $http(SCOUT_PROVIDERS['anthropic']['url'], $headers, json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
        }
        if ($status !== 200) {
            throw scoutError('anthropic', $status, $body);
        }
        $response = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
        $usage['input'] += (int) ($response['usage']['input_tokens'] ?? 0);
        $usage['output'] += (int) ($response['usage']['output_tokens'] ?? 0);
        $usage['searches'] += (int) ($response['usage']['server_tool_use']['web_search_requests'] ?? 0);
        $usage['model'] = (string) ($response['model'] ?? $model);
        scoutUrls($response['content'] ?? [], $urls);
        foreach ($response['content'] ?? [] as $block) {
            if (($block['type'] ?? '') === 'text') {
                $text .= $block['text'];
            }
        }
        if (($response['stop_reason'] ?? '') === 'refusal') {
            throw new DomainException('Claude a refuzat cererea' . (isset($response['stop_details']['explanation']) ? ': ' . mb_substr((string) $response['stop_details']['explanation'], 0, 200) : '.'));
        }
        if (($response['stop_reason'] ?? '') !== 'pause_turn') {
            return [$text, $urls, $usage];
        }
        $payload['messages'][] = ['role' => 'assistant', 'content' => $response['content']];
        if (isset($response['container']['id'])) {
            $payload['container'] = $response['container']['id'];
        }
    }
    throw new DomainException('Căutarea nu s-a încheiat după mai multe reluări. Încearcă din nou sau scade numărul de căutări.');
}

// The JSON object at the end of the answer, with or without a ```json fence.
function scoutParse(string $text): array
{
    if (preg_match_all('/```(?:json)?\s*(\{.*?\})\s*```/s', $text, $fenced) && $fenced[1]) {
        $candidate = end($fenced[1]);
    } else {
        $start = strpos($text, '{');
        $end = strrpos($text, '}');
        $candidate = $start !== false && $end !== false ? substr($text, $start, $end - $start + 1) : '';
    }
    $data = json_decode($candidate, true);
    if (!is_array($data)) {
        throw new DomainException('Răspunsul asistentului nu a putut fi citit. Încearcă din nou.');
    }
    return $data;
}

// ---------- One run ----------

function scoutRun(PDO $db, DateTimeImmutable $now, bool $force = false, ?callable $http = null, ?callable $mailHttp = null): array
{
    $settings = scoutSettings($db);
    $state = scoutState($db);
    if (!$force && !scoutDue($settings, $state, $now)) {
        return ['ran' => false];
    }
    if ($settings['api_key'] === '') {
        throw new DomainException('Adaugă mai întâi cheia API pentru Claude sau OpenAI.');
    }
    $state['last_run'] = $now->format(DATE_ATOM);
    try {
        $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
        $known = array_map(static fn(array $item): string => (string) $item['url'], $state['opportunities']);
        [$system, $user] = scoutPrompt($settings, scoutActivity(records($db), $profile, $settings, $now), $known, $now);
        [$text, $seen, $usage] = scoutAsk($settings, $system, $user, $http);
        $answer = scoutParse($text);
        $existing = array_flip(array_map(static fn(array $item): string => scoutUrlKey((string) $item['url']), $state['opportunities']));
        $excluded = array_filter(array_map('trim', preg_split('/[,\n]+/', strtolower($settings['exclude']))));
        $added = [];
        foreach (array_slice((array) ($answer['opportunities'] ?? []), 0, (int) $settings['max_results']) as $item) {
            $url = trim((string) ($item['url'] ?? ''));
            $key = scoutUrlKey($url);
            // Only links the model really saw: guards against invented pages.
            if (!preg_match('~^https?://~i', $url) || isset($existing[$key]) || ($seen && !isset($seen[$key]))) {
                continue;
            }
            $haystack = strtolower($url . ' ' . ($item['organization'] ?? '') . ' ' . ($item['title'] ?? ''));
            if (array_filter($excluded, static fn(string $word): bool => $word !== '' && str_contains($haystack, $word))) {
                continue;
            }
            $email = strtolower(trim((string) ($item['contact_email'] ?? '')));
            $clean = static fn(string $field, int $max = 400): string => mb_substr(trim((string) ($item[$field] ?? '')), 0, $max);
            $deadline = preg_match('/^\d{4}-\d{2}-\d{2}$/D', (string) ($item['deadline'] ?? '')) ? (string) $item['deadline'] : '';
            if ($deadline !== '' && $deadline < $now->format('Y-m-d')) {
                continue;
            }
            $opportunity = ['id' => substr(hash('sha256', $key), 0, 12), 'found' => $now->format('Y-m-d H:i'), 'status' => 'Nou', 'url' => $url,
                'title' => $clean('title', 200), 'type' => in_array($item['type'] ?? '', SCOUT_TYPES, true) ? $item['type'] : 'Altceva',
                'organization' => $clean('organization', 160), 'source' => $clean('source', 120), 'location' => $clean('location', 120), 'deadline' => $deadline,
                'value' => $clean('value', 120), 'why' => $clean('why', 600), 'next_step' => $clean('next_step', 400), 'contact_name' => $clean('contact_name', 120),
                'contact_email' => filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : '', 'score' => max(1, min(10, (int) ($item['score'] ?? 5))),
                'subject' => $clean('outreach_subject', 200), 'message' => $clean('outreach_message', 2000), 'contacted' => ''];
            if ($opportunity['title'] === '') {
                continue;
            }
            $existing[$key] = true;
            $added[] = $opportunity;
        }
        usort($added, static fn(array $a, array $b): int => $b['score'] <=> $a['score']);
        $state['opportunities'] = array_slice(array_merge($added, $state['opportunities']), 0, SCOUT_KEEP);
        $state['summary'] = mb_substr(trim((string) ($answer['summary'] ?? '')), 0, 1000);
        $state['ideas'] = array_slice(array_values(array_filter(array_map(static fn($idea): array => ['title' => mb_substr(trim((string) ($idea['title'] ?? '')), 0, 160),
            'text' => mb_substr(trim((string) ($idea['text'] ?? '')), 0, 800)], (array) ($answer['ideas'] ?? [])), static fn(array $idea): bool => $idea['title'] !== '')), 0, 6);
        $state['usage'] = $usage + ['at' => $now->format(DATE_ATOM)];
        $state['last_error'] = '';
        scoutStore($db, 'scout_state', $state);

        $contacted = $settings['auto_contact'] === '1' ? scoutAutoContact($db, $added, $now, $mailHttp) : [];
        $notified = scoutNotify($db, $settings, $added, $contacted, $profile, $mailHttp);
        return ['ran' => true, 'added' => count($added), 'contacted' => count($contacted), 'notified' => $notified];
    } catch (Throwable $failure) {
        $state['last_error'] = mb_substr($failure->getMessage(), 0, 500);
        scoutStore($db, 'scout_state', $state);
        throw $failure;
    }
}

// E-mail to the owner with the new opportunities worth a look (score at or above the threshold).
function scoutNotify(PDO $db, array $settings, array $added, array $contacted, array $profile, ?callable $mailHttp = null): bool
{
    $recipient = (string) ($profile['notification_email'] ?? '');
    $worth = array_values(array_filter($added, static fn(array $item): bool => $item['score'] >= (int) $settings['min_score']));
    if (!filter_var($recipient, FILTER_VALIDATE_EMAIL) || !$worth) {
        return false;
    }
    $state = scoutState($db);
    $items = array_map(static fn(array $item): array => ['title' => $item['score'] . '/10 · ' . $item['title'],
        'detail' => implode(' · ', array_filter([$item['type'], $item['organization'], $item['location'], $item['deadline'] !== '' ? 'termen ' . $item['deadline'] : '', $item['value']]))
            . ($item['why'] !== '' ? "\n" . $item['why'] : '') . (in_array($item['id'], $contacted, true) ? "\nContactat automat la " . $item['contact_email'] . '.' : ''),
        'url' => 'scout#' . $item['id'], 'action' => 'Vezi și răspunde'], $worth);
    $groups = [['title' => 'Oportunități noi', 'items' => $items]];
    if ($state['ideas']) {
        $groups[] = ['title' => 'Idei de creștere', 'items' => array_map(static fn(array $idea): array => ['title' => $idea['title'], 'detail' => $idea['text']], $state['ideas'])];
    }
    $mail = emailTemplate(count($worth) === 1 ? 'O oportunitate nouă pentru tine' : count($worth) . ' oportunități noi pentru tine',
        $state['summary'] !== '' ? $state['summary'] : 'Asistentul AI a găsit oportunități potrivite activității tale.', $groups, (string) setting($db, 'app_url'),
        'Primești acest e-mail pentru că ai activat asistentul AI în Contur → Asistent AI. Verifică fiecare anunț la sursă înainte să aplici.');
    $subject = count($worth) === 1 ? 'Oportunitate: ' . $worth[0]['title'] : 'Contur: ' . count($worth) . ' oportunități noi (cea mai bună: ' . $worth[0]['score'] . '/10)';
    sendOwnerEmail($db, $profile, ['to' => $recipient, 'subject' => mb_substr($subject, 0, 150), 'html' => $mail['html'], 'text' => $mail['text']], $mailHttp);
    return true;
}

// ---------- Contacting ----------

// A message from the owner to the contact of an opportunity, with a signature and a way to opt out.
function scoutSend(PDO $db, array $opportunity, string $subject, string $body, ?callable $mailHttp = null): void
{
    $settings = scoutSettings($db);
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $to = strtolower(trim((string) $opportunity['contact_email']));
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) {
        throw new DomainException('Oportunitatea nu are o adresă de e-mail de contact.');
    }
    $subject = trim(preg_replace('/[\r\n]+/', ' ', $subject));
    $body = trim(str_replace("\r", '', $body));
    if ($subject === '' || $body === '') {
        throw new DomainException('Completează subiectul și mesajul.');
    }
    $english = $settings['language'] === 'en';
    $optOut = $english ? 'If you would rather not receive messages like this, reply "no" and I will not write again.'
        : 'Dacă nu doriți să mai primiți mesaje de acest fel, răspundeți „nu” și nu vă voi mai scrie.';
    $text = $body . "\n\n" . ($settings['signature'] !== '' ? $settings['signature'] : (string) ($profile['name'] ?? '')) . "\n\n--\n" . $optOut . "\n"
        . ($english ? 'Regarding: ' : 'Referitor la: ') . $opportunity['url'] . "\n";
    $html = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2933">'
        . nl2br(htmlspecialchars($text, ENT_QUOTES | ENT_HTML5, 'UTF-8')) . '</div>';
    sendOwnerEmail($db, $profile, ['to' => $to, 'subject' => $subject, 'html' => $html, 'text' => $text, 'from_name' => (string) ($profile['name'] ?? ''),
        'reply_to' => (string) ($profile['notification_email'] ?? ''), 'tag' => 'contur-outreach'], $mailHttp);
    $state = scoutState($db);
    $state['contacted'][] = ['email' => $to, 'id' => $opportunity['id'], 'at' => date(DATE_ATOM)];
    $state['contacted'] = array_slice($state['contacted'], -500);
    foreach ($state['opportunities'] as &$item) {
        if ($item['id'] === $opportunity['id']) {
            $item['status'] = 'Contactat';
            $item['contacted'] = date('Y-m-d H:i') . ' · ' . $to;
            $item['subject'] = $subject;
            $item['message'] = $body;
        }
    }
    unset($item);
    scoutStore($db, 'scout_state', $state);
}

// Writes automatically to new, strong matches: never twice to the same address or domain, within the daily limit.
function scoutAutoContact(PDO $db, array $added, DateTimeImmutable $now, ?callable $mailHttp = null): array
{
    $settings = scoutSettings($db);
    $state = scoutState($db);
    $today = $now->format('Y-m-d');
    $sentToday = count(array_filter($state['contacted'], static fn(array $item): bool => str_starts_with((string) $item['at'], $today)));
    $domain = static fn(string $email): string => substr(strrchr($email, '@') ?: '', 1);
    $used = array_flip(array_merge(array_column($state['contacted'], 'email'), array_map($domain, array_column($state['contacted'], 'email'))));
    $sent = [];
    foreach ($added as $item) {
        if ($sentToday >= (int) $settings['daily_limit']) {
            break;
        }
        $email = $item['contact_email'];
        if ($email === '' || $item['score'] < (int) $settings['contact_score'] || $item['subject'] === '' || $item['message'] === ''
            || isset($used[$email]) || isset($used[$domain($email)])) {
            continue;
        }
        try {
            scoutSend($db, $item, $item['subject'], $item['message'], $mailHttp);
            $used[$email] = $used[$domain($email)] = true;
            $sent[] = $item['id'];
            $sentToday++;
        } catch (DomainException) {
            // the next run retries nothing: the owner sees the opportunity and can write by hand
        }
    }
    return $sent;
}

function scoutUpdate(PDO $db, string $id, string $status): array
{
    if (!in_array($status, SCOUT_STATUSES, true)) {
        throw new DomainException('Stare necunoscută.');
    }
    $state = scoutState($db);
    $found = false;
    foreach ($state['opportunities'] as &$item) {
        if ($item['id'] === $id) {
            $item['status'] = $status;
            $found = true;
        }
    }
    unset($item);
    if (!$found) {
        throw new DomainException('Oportunitatea nu mai există.');
    }
    scoutStore($db, 'scout_state', $state);
    return scoutPublic($db);
}

function scoutOpportunity(PDO $db, string $id): array
{
    foreach (scoutState($db)['opportunities'] as $item) {
        if ($item['id'] === $id) {
            return $item;
        }
    }
    throw new DomainException('Oportunitatea nu mai există.');
}
