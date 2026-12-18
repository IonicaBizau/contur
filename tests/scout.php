<?php
declare(strict_types=1);
// AI growth assistant: settings, schedule, provider requests (faked), parsing, link checks, e-mails and outreach limits.

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';
require ROOT . '/src/scout.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA', 'county' => 'CJ', 'notification_email' => 'eu@exemplu.ro', 'mail_from' => 'contact@exemplu.ro'])]);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['mailersend', json(['token' => str_repeat('m', 30)])]);
$client = saveStandard($db, 'clients', ['title' => 'Client Secret SRL', 'taxid' => '87654321', 'country' => 'RO', 'type' => 'Firmă'], null);
writeRecord($db, 'invoices', ['status' => 'Emisă', 'title' => 'WEB-1', 'series' => 'WEB', 'number' => 1, 'client' => $client['id'], 'client_name' => 'Client Secret SRL',
    'client_snapshot' => ['country' => 'RO', 'taxid' => '87654321'], 'date' => '2026-11-10', 'currency' => 'RON', 'total' => '5000', 'rate' => '1', 'ron' => '5000',
    'lines' => [['title' => 'Dezvoltare web', 'unit' => 'oră', 'quantity' => '25', 'price' => '200']]], null);

// Settings: the key is never returned, validation, keeping the key.
try { saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'scurt']); $fail('Cheie scurtă acceptată.'); } catch (DomainException) {}
try { saveScoutSettings($db, ['auto_contact' => '1', 'signature' => '']); $fail('Contactare automată fără semnătură.'); } catch (DomainException) {}
$public = saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'sk-ant-' . str_repeat('x', 40), 'frequency' => 'daily', 'hour' => '8', 'city' => 'Cluj-Napoca',
    'country' => 'ro', 'do_advice' => '0', 'do_growth' => '0', 'do_news' => '0', 'activity' => 'Dezvoltare web și magazine online', 'exclude' => 'concurent.ro', 'min_score' => '7']);
if (!$public['hasKey'] || isset($public['settings']['api_key']) || $public['settings']['country'] !== 'RO') $fail('Setări publice: ' . json_encode($public));
saveScoutSettings($db, ['activity' => 'Dezvoltare web, magazine online și mentenanță']);
if (scoutSettings($db)['api_key'] !== 'sk-ant-' . str_repeat('x', 40)) $fail('Cheia trebuie păstrată când câmpul e gol.');

// Schedule.
$settings = scoutSettings($db);
if (scoutDue($settings, scoutState($db), new DateTimeImmutable('2026-12-16 07:00'))) $fail('Zilnic: nu înainte de ora aleasă.');
if (!scoutDue($settings, scoutState($db), new DateTimeImmutable('2026-12-16 09:00'))) $fail('Zilnic: trebuie să ruleze după ora aleasă.');
if (scoutDue($settings, ['last_run' => '2026-12-16T08:30:00+02:00'] + scoutState($db), new DateTimeImmutable('2026-12-16 20:00'))) $fail('Zilnic: o singură dată pe zi.');
if (!scoutDue(['frequency' => 'instant', 'interval' => '6'] + $settings, ['last_run' => '2026-12-16T08:00:00+02:00'] + scoutState($db), new DateTimeImmutable('2026-12-16 14:00'))) $fail('La 6 ore.');
if (scoutDue(['frequency' => 'weekly', 'weekday' => '1'] + $settings, scoutState($db), new DateTimeImmutable('2026-12-16 09:00'))) $fail('Săptămânal: doar lunea.');
if (scoutDue(['frequency' => 'off'] + $settings, scoutState($db), new DateTimeImmutable('2026-12-16 09:00'))) $fail('Oprit.');

// What leaves the server: aggregated figures, no client names or tax IDs.
$activity = scoutActivity(records($db), ['county' => 'CJ'], scoutSettings($db), new DateTimeImmutable('2026-12-16'));
if (str_contains($activity, 'Client Secret') || str_contains($activity, '87654321')) $fail('Datele clienților nu trebuie trimise: ' . $activity);
if (!str_contains($activity, 'Dezvoltare web 100% / oră') || !str_contains($activity, 'magazine online')) $fail('Rezumatul activității: ' . $activity);

// Claude: request shape, pause_turn continuation, parsing, link check, dedupe.
$answer = json_encode(['summary' => 'Două proiecte bune.', 'opportunities' => [
    ['title' => 'Magazin online pentru o cafenea', 'type' => 'Proiect', 'organization' => 'Cafea SRL', 'url' => 'https://www.anunturi.ro/proiect/123', 'score' => 9,
        'contact_email' => 'Office@Cafea.ro', 'outreach_subject' => 'Magazin online', 'outreach_message' => 'Bună ziua, ...', 'deadline' => '2027-01-10'],
    ['title' => 'Pagină inventată', 'type' => 'Proiect', 'url' => 'https://inventat.ro/x', 'score' => 10],
    ['title' => 'Expirat', 'type' => 'Licitație', 'url' => 'https://e-licitatie.ro/a/1', 'deadline' => '2026-01-01', 'score' => 8],
    ['title' => 'La concurent', 'type' => 'Proiect', 'url' => 'https://concurent.ro/job', 'score' => 8],
    ['title' => 'Mentenanță pentru un ONG', 'type' => 'Client potențial', 'url' => 'https://ong.ro/despre', 'score' => 6, 'contact_email' => 'nu-un-email'],
]], JSON_UNESCAPED_UNICODE);
$requests = [];
$claude = static function (string $url, array $headers, string $body) use (&$requests, $answer): array {
    $requests[] = ['url' => $url, 'headers' => $headers, 'body' => json_decode($body, true)];
    $seen = ['type' => 'web_search_tool_result', 'content' => array_map(static fn(string $u): array => ['type' => 'web_search_result', 'url' => $u, 'title' => 't'],
        ['https://anunturi.ro/proiect/123/', 'https://e-licitatie.ro/a/1', 'https://concurent.ro/job', 'https://ong.ro/despre'])];
    if (count($requests) === 1) {
        return [200, json_encode(['model' => 'claude-opus-5-5', 'stop_reason' => 'pause_turn', 'container' => ['id' => 'cnt_1'], 'content' => [$seen],
            'usage' => ['input_tokens' => 1000, 'output_tokens' => 10, 'server_tool_use' => ['web_search_requests' => 3]]])];
    }
    return [200, json_encode(['model' => 'claude-opus-5-5', 'stop_reason' => 'end_turn', 'content' => [['type' => 'text', 'text' => "Iată:\n```json\n" . $answer . "\n```"]],
        'usage' => ['input_tokens' => 500, 'output_tokens' => 800, 'server_tool_use' => ['web_search_requests' => 2]]])];
};
$mails = [];
$mailer = static function (string $url, array $headers, string $body) use (&$mails): array { $mails[] = json_decode($body, true); return [202, '']; };
$result = scoutRun($db, new DateTimeImmutable('2026-12-16 09:00'), false, $claude, $mailer);
$first = $requests[0];
if ($first['url'] !== 'https://api.anthropic.com/v1/messages' || !in_array('anthropic-version: 2026-10-21', $first['headers'], true)
    || !in_array('anthropic-beta: server-side-fallback-2026-07-01', $first['headers'], true) || ($first['body']['fallbacks'] ?? '') !== 'default') $fail('Cerere Claude: ' . json_encode($first));
$search = $first['body']['tools'][0];
if ($search['type'] !== 'web_search_20260318' || isset($search['user_location']) || !str_contains($first['body']['messages'][0]['content'], 'Locație: Cluj-Napoca, RO')) $fail('Unealta de căutare: ' . json_encode($search));
if (isset($first['body']['thinking']) || $first['body']['model'] !== 'claude-opus-5-5') $fail('Model / thinking: ' . json_encode($first['body']));
$second = $requests[1]['body'];
if (count($second['messages']) !== 2 || $second['messages'][1]['role'] !== 'assistant' || ($second['container'] ?? '') !== 'cnt_1') $fail('Reluarea după pause_turn: ' . json_encode($second));
$state = scoutState($db);
$titles = array_column($state['opportunities'], 'title');
if ($titles !== ['Magazin online pentru o cafenea', 'Mentenanță pentru un ONG']) $fail('Oportunități păstrate: ' . json_encode($titles, JSON_UNESCAPED_UNICODE));
if ($state['opportunities'][0]['contact_email'] !== 'office@cafea.ro' || $state['opportunities'][1]['contact_email'] !== '') $fail('E-mailuri de contact.');
if ($state['usage']['searches'] !== 5 || $state['usage']['input'] !== 1500 || $state['summary'] !== 'Două proiecte bune.') $fail('Stare: ' . json_encode($state['usage']));
if ($result !== ['ran' => true, 'added' => 2, 'advice' => 0, 'news' => 0, 'contacted' => 0, 'notified' => true]) $fail('Rezultat: ' . json_encode($result) . ' · ' . scoutState($db)['last_error']);
if (count($mails) !== 1 || $mails[0]['to'][0]['email'] !== 'eu@exemplu.ro' || !str_contains($mails[0]['subject'], 'Magazin online pentru o cafenea')
    || str_contains($mails[0]['text'], 'Mentenanță pentru un ONG')) $fail('E-mail către titular: ' . json_encode($mails[0] ?? null, JSON_UNESCAPED_UNICODE));
if (scoutRun($db, new DateTimeImmutable('2026-12-16 15:00'), false, $claude, $mailer)['ran']) $fail('A doua rulare în aceeași zi.');

// The same links are not added twice.
$requests = [];
scoutRun($db, new DateTimeImmutable('2026-12-17 09:00'), false, $claude, $mailer);
if (count(scoutState($db)['opportunities']) !== 2) $fail('Duplicat adăugat.');
if (!str_contains($requests[0]['body']['messages'][0]['content'], 'https://www.anunturi.ro/proiect/123')) $fail('Adresele deja găsite trebuie trimise ca să nu se repete.');

// Manual contact: signature, opt-out, reply-to, status.
saveScoutSettings($db, ['signature' => "Ion Popescu\n0722 000 000"]);
$mails = [];
$opportunity = scoutState($db)['opportunities'][0];
scoutSend($db, $opportunity, 'Propunere', 'Bună ziua, vă pot ajuta.', $mailer);
$sent = $mails[0];
if ($sent['to'][0]['email'] !== 'office@cafea.ro' || $sent['from']['name'] !== 'Popescu PFA' || ($sent['reply_to']['email'] ?? '') !== 'eu@exemplu.ro'
    || !str_contains($sent['text'], '0722 000 000') || !str_contains($sent['text'], 'răspundeți „nu”') || $sent['tags'] !== ['contur-outreach']) $fail('Mesaj trimis: ' . json_encode($sent, JSON_UNESCAPED_UNICODE));
if (scoutOpportunity($db, $opportunity['id'])['status'] !== 'Contactat') $fail('Starea după contactare.');
try { scoutSend($db, scoutState($db)['opportunities'][1], 'S', 'M', $mailer); $fail('Fără adresă de contact.'); } catch (DomainException) {}
try { scoutUpdate($db, $opportunity['id'], 'Altă stare'); $fail('Stare invalidă.'); } catch (DomainException) {}
if (scoutUpdate($db, $opportunity['id'], 'Aplicat')['opportunities'][0]['status'] !== 'Aplicat') $fail('Schimbarea stării.');

// Automatic contact: only strong matches with a public address, never twice to the same domain, within the daily limit.
saveScoutSettings($db, ['auto_contact' => '1', 'contact_score' => '8', 'daily_limit' => '1']);
$item = static fn(string $id, string $email, int $score): array => ['id' => $id, 'contact_email' => $email, 'score' => $score, 'subject' => 'S', 'message' => 'M', 'url' => 'https://x.ro/' . $id,
    'title' => $id, 'status' => 'Nou', 'contacted' => ''];
$mails = [];
$sentIds = scoutAutoContact($db, [$item('a', 'alt@cafea.ro', 9), $item('b', 'x@nou.ro', 7), $item('c', 'y@nou2.ro', 9), $item('d', 'z@nou3.ro', 9)], new DateTimeImmutable('2030-01-15 09:00'), $mailer);
if ($sentIds !== ['c'] || count($mails) !== 1) $fail('Contactare automată: ' . json_encode($sentIds));

// OpenAI: Responses API with web search; the answer is read from the message item.
$openai = static function (string $url, array $headers, string $body) use (&$requests): array {
    $requests[] = ['url' => $url, 'headers' => $headers, 'body' => json_decode($body, true)];
    return [200, json_encode(['output' => [['type' => 'web_search_call', 'action' => ['type' => 'search']],
        ['type' => 'message', 'content' => [['type' => 'output_text', 'text' => '{"summary":"S","opportunities":[{"title":"Job","type":"Job / contract","url":"https://jobs.ro/1","score":8}],"ideas":[]}',
            'annotations' => [['type' => 'url_citation', 'url' => 'https://jobs.ro/1']]]]]], 'usage' => ['input_tokens' => 10, 'output_tokens' => 20]])];
};
saveScoutSettings($db, ['provider' => 'openai', 'api_key' => 'sk-proj-' . str_repeat('y', 40), 'auto_contact' => '0']);
$requests = [];
scoutRun($db, new DateTimeImmutable('2026-12-18 09:00'), true, $openai, $mailer);
$request = $requests[0];
if ($request['url'] !== 'https://api.openai.com/v1/responses' || !in_array('Authorization: Bearer sk-proj-' . str_repeat('y', 40), $request['headers'], true)
    || $request['body']['tools'][0]['type'] !== 'web_search' || ($request['body']['tools'][0]['user_location']['city'] ?? '') !== 'Cluj-Napoca') $fail('Cerere OpenAI: ' . json_encode($request));
if (scoutState($db)['opportunities'][0]['title'] !== 'Job' || scoutState($db)['usage']['searches'] !== 1) $fail('Răspuns OpenAI.');

// Claude's search rejects some countries: the request is repeated once without the location.
$requests = [];
$picky = static function (string $url, array $headers, string $body) use (&$requests): array {
    $requests[] = $sent = json_decode($body, true);
    return isset($sent['tools'][0]['user_location']) ? [400, json_encode(['error' => ['message' => 'tools.0.web_search_20260318: Country code MD is not supported.']])]
        : [200, json_encode(['stop_reason' => 'end_turn', 'content' => [['type' => 'text', 'text' => '{}']]])];
};
if (scoutAsk(['provider' => 'anthropic', 'country' => 'MD'] + scoutSettings($db), 'S', 'U', $picky)[0] !== '{}' || count($requests) !== 2
    || ($requests[0]['tools'][0]['user_location']['country'] ?? '') !== 'MD') $fail('Țară neacceptată: ' . json_encode($requests));

// Errors are kept for the settings page.
$broken = static fn(): array => [401, json_encode(['error' => ['message' => 'invalid x-api-key']])];
try { scoutRun($db, new DateTimeImmutable('2026-12-19 09:00'), true, $broken, $mailer); $fail('Eroarea trebuia aruncată.'); } catch (DomainException $error) {
    if (!str_contains(scoutState($db)['last_error'], 'Verifică cheia API')) $fail('Eroare salvată: ' . scoutState($db)['last_error']);
}
// A run cut by the server: the old error is gone, a second search waits, and after a while the page says what happened.
$cut = null;
$during = static function (string $url, array $headers, string $body) use ($db, &$cut, $openai): array {
    $cut = scoutState($db);
    if (!scoutPublic($db)['running'] || scoutPublic($db)['error'] !== '') throw new RuntimeException('Starea din timpul căutării.');
    try { scoutRun($db, new DateTimeImmutable(), true); throw new RuntimeException('Două căutări simultane.'); } catch (DomainException) {}
    scoutUpdate($db, $cut['opportunities'][0]['id'], 'Ignorat');
    return $openai($url, $headers, $body);
};
$answered = 0;
scoutRun($db, new DateTimeImmutable(), true, $during, $mailer, static function () use (&$answered): void { $answered++; });
if ($answered !== 1 || scoutPublic($db)['running'] || scoutState($db)['last_error'] !== '') $fail('Starea după căutare: ' . scoutState($db)['last_error']);
if (scoutState($db)['opportunities'][0]['status'] !== 'Ignorat') $fail('Modificările din timpul căutării se păstrează.');
scoutStore($db, 'scout_state', ['running' => (new DateTimeImmutable('-' . (SCOUT_MAX_SECONDS + 1) . ' seconds'))->format(DATE_ATOM)] + $cut);
if (scoutPublic($db)['running'] || !str_contains(scoutPublic($db)['error'], 'întreruptă')) $fail('Căutare întreruptă: ' . scoutPublic($db)['error']);
// Suggestions from how the owner works, and news for PFA.
require ROOT . '/src/time.php';
$project = writeRecord($db, 'projects', ['title' => 'Proiect Confidențial', 'client' => $client['id'], 'rate' => '50', 'currency' => 'EUR', 'budget' => '1', 'archived' => '0'], null);
foreach ([['2026-12-12', 600, '1'], ['2026-12-14', 120, '0']] as [$date, $minutes, $billable]) {
    writeRecord($db, 'time', ['project' => $project['id'], 'title' => 'Descriere secretă', 'date' => $date, 'minutes' => $minutes, 'billable' => $billable, 'running' => false, 'started' => 0], null);
}
writeRecord($db, 'transactions', ['title' => 'Plată lui Gheorghe', 'type' => 'Plată', 'date' => '2026-12-01', 'amount' => '300', 'currency' => 'RON', 'rate' => '1', 'ron' => '300', 'deductible' => '100', 'category' => '', 'method' => 'Bancă'], null);
$at = new DateTimeImmutable('2026-12-16 09:00');
$work = adviceWork(records($db), ['vat' => 'RO123'], $at);
foreach (['12 ore', 'facturabil 83%', 'în weekend 83%', 'zile cu peste 9 ore: 1', '50 EUR', 'peste bugetul de ore: 1', 'fără categorie 300 lei', 'cod special de TVA', 'cu contract salvat în aplicație 0'] as $expected) {
    if (!str_contains($work, $expected)) $fail('Felul de lucru, lipsește „' . $expected . '”: ' . $work);
}
foreach (['Client Secret', 'Confidențial', 'secretă', 'Gheorghe', 'RO123'] as $private) if (str_contains($work, $private)) $fail('Date trimise în plus: ' . $private);
if (adviceWork([], [], $at) === '') $fail('Fără date.');
if (!str_contains(adviceWork(records($db), [], $at, [$client['id'] => ['budget' => '5'], 'altul' => ['budget' => '']]), 'peste bugetul de ore: 1 proiecte, 1 clienți')) $fail('Clienți peste buget.');
saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'sk-ant-' . str_repeat('x', 40), 'do_opportunities' => '0', 'do_advice' => '1', 'do_news' => '1', 'news_searches' => '4', 'frequency' => 'instant']);
try { saveScoutSettings($db, ['do_opportunities' => '0', 'do_advice' => '0', 'do_news' => '0']); $fail('Nimic de făcut.'); } catch (DomainException) {}
$news = static fn(string $url, string $date, string $level = 'mare'): array => ['title' => 'Știre ' . $url, 'url' => $url, 'source' => 'ANAF', 'date' => $date, 'summary' => 'S', 'impact' => 'Plătești mai mult.', 'importance' => $level, 'deadline' => 'curând'];
$requests = $mails = [];
$adviser = static function (string $url, array $headers, string $body) use (&$requests, $news): array {
    $requests[] = json_decode($body, true);
    $seen = array_map(static fn(string $u): array => ['type' => 'web_search_result', 'url' => $u], ['https://anaf.ro/a', 'https://anaf.ro/vechi', 'https://anaf.ro/mic']);
    return [200, json_encode(['stop_reason' => 'end_turn', 'content' => [['type' => 'web_search_tool_result', 'content' => $seen], ['type' => 'text', 'text' => json_encode(['summary' => 'Pe scurt.',
        'advice' => [['title' => 'Crește tariful', 'text' => 'Cere 55 EUR.', 'basis' => '50 EUR', 'area' => 'Prețuri', 'page' => 'products'], ['title' => 'Crește  tariful!', 'text' => 'Dublură', 'page' => 'javascript:x'], 'text', ['title' => 'Scurt', 'text' => 'T', 'area' => 'X', 'page' => 'javascript:x']],
        'growth' => [['title' => 'Pachet lunar', 'text' => 'Venit recurent.', 'first_step' => 'Scrie o pagină de ofertă.', 'effort' => 'câteva ore', 'area' => 'Oferte și pachete']],
        'news' => [$news('https://anaf.ro/mic', '2026-12-10', 'mică'), $news('https://www.anaf.ro/a', '2026-12-01'), $news('https://inventat.ro/b', '2026-12-01'), $news('https://anaf.ro/vechi', '2025-01-01')]])]]])];
};
$result = scoutRun($db, $at, true, $adviser, $mailer);
$public = scoutPublic($db);
if ($result['advice'] !== 2 || $result['news'] !== 2 || count($requests) !== 1 || $requests[0]['tools'][0]['max_uses'] !== 4) $fail('Sugestii și noutăți: ' . json_encode([$result, $public['error']]));
if (array_column($public['news'], 'url') !== ['https://www.anaf.ro/a', 'https://anaf.ro/mic'] || $public['news'][0]['deadline'] !== '' || $public['advice'][1]['page'] !== '' || $public['advice'][1]['area'] !== 'Organizare') $fail('Curățarea răspunsului: ' . json_encode($public['news']));
if (count($mails) !== 1 || !str_contains($mails[0]['subject'], 'Noutate PFA') || !str_contains($mails[0]['text'], 'Pentru tine: Plătești mai mult.') || !str_contains($mails[0]['text'], 'Crește tariful') || str_contains($mails[0]['text'], 'anaf.ro/mic')) $fail('E-mail noutăți: ' . json_encode($mails));
adviceUpdate($db, $public['advice'][0]['id'], 'Nu mi se potrivește');
adviceUpdate($db, $public['news'][0]['id'], 'Citit');
try { adviceUpdate($db, $public['news'][0]['id'], 'Făcut'); $fail('Stare greșită pentru o noutate.'); } catch (DomainException) {}
scoutRun($db, $at->modify('+7 hours'), false, $adviser, $mailer);
if (count($requests) !== 1) $fail('Sugestiile se cer cel mult o dată pe zi.');
scoutRun($db, $at->modify('+30 hours'), false, $adviser, $mailer);
$prompt = $requests[1]['messages'][0]['content'];
if (!preg_match('/nu i se potrivesc[^\n]*Crește tariful/u', $prompt) || !str_contains($prompt, 'https://www.anaf.ro/a') || count(scoutPublic($db)['news']) !== 2 || count($mails) !== 1) $fail('A doua rulare: ' . $prompt);
// The newsletter: numbered editions, feedback in the next prompt, a news item that continues an earlier one, sections of the e-mail.
$edition = scoutState($db)['edition'];
if (!str_contains($mails[0]['html'], 'Ce contează pentru PFA-ul tău') || !str_contains($mails[0]['html'], 'ediția ' . $edition . ' ·') || !str_contains($mails[0]['html'], '📋 Ce s-a schimbat')
    || str_contains($mails[0]['html'], 'feedback=')) $fail('Ediția: ' . $mails[0]['html']);
try { newsletterFeedback($db, $edition, 'excelent'); $fail('Vot necunoscut.'); } catch (DomainException) {}
newsletterFeedback($db, $edition, 'meh', 'Prea lung');
query($db, 'INSERT INTO settings VALUES (?, ?)', ['app_url', 'https://pfa.exemplu.ro/']);
$adviser2 = static function (string $url, array $headers, string $body) use (&$requests): array {
    $requests[] = json_decode($body, true);
    $item = ['emoji' => '⏱️', 'title' => 'Legea a fost adoptată', 'brief' => 'Adoptată de deputați', 'url' => 'https://cdep.ro/lege', 'source' => 'Camera Deputaților', 'date' => '2026-12-17',
        'status' => 'adoptată, nepublicată', 'summary' => 'S', 'context' => "Primul paragraf cu **cifre**.\n\nAl doilea.", 'facts' => ['**Când:** din 2027', 7, ['x']], 'impact' => 'Te privește.',
        'actions' => ['Păstrează actele.'], 'importance' => 'mare', 'update_of' => 'https://anaf.ro/a'];
    $bad = ['emoji' => '<b>', 'title' => 'Altă știre', 'url' => 'https://anaf.ro/alta', 'source' => 'ANAF', 'date' => '2026-12-17', 'status' => 'zvon', 'summary' => 'S', 'impact' => '', 'importance' => 'medie', 'update_of' => 'https://inventat.ro/x'];
    $seen = array_map(static fn(string $u): array => ['type' => 'web_search_result', 'url' => $u], ['https://cdep.ro/lege', 'https://anaf.ro/alta']);
    return [200, json_encode(['stop_reason' => 'end_turn', 'content' => [['type' => 'web_search_tool_result', 'content' => $seen], ['type' => 'text', 'text' => json_encode(['summary' => 'Pe scurt.', 'news' => [$item, $bad]])]]])];
};
scoutRun($db, $at->modify('+60 hours'), false, $adviser2, $mailer);
$prompt = end($requests)['messages'][0]['content'];
if (!str_contains($prompt, 'ediția ' . $edition . ': Poate fi mai bună („Prea lung”)') || !str_contains($prompt, '2026-12-01 · Știre https://www.anaf.ro/a ·')) $fail('Prompt cu păreri și noutăți știute: ' . $prompt);
$stored = scoutPublic($db)['news'];
$update = $stored[0];
if ($update['rule'] !== 'adoptată, nepublicată' || $update['emoji'] !== '⏱️' || $update['facts'] !== ['**Când:** din 2027'] || ($update['update']['title'] ?? '') !== 'Știre https://www.anaf.ro/a' || $update['status'] !== 'Nou') $fail('Noutatea nouă: ' . json_encode($update, JSON_UNESCAPED_UNICODE));
if ($stored[1]['emoji'] !== '' || $stored[1]['rule'] !== '' || $stored[1]['update'] !== null) $fail('Câmpuri invalide: ' . json_encode($stored[1], JSON_UNESCAPED_UNICODE));
$mail = end($mails);
if (count($mails) !== 2 || !str_contains($mail['subject'], 'Noutate PFA: ⏱️ Adoptată de deputați și încă 1 noutate') || !str_contains($mail['html'], 'Update: Legea a fost adoptată')
    || !str_contains($mail['html'], 'ADOPTATĂ, NEPUBLICATĂ') || !str_contains($mail['html'], 'cu <strong>cifre</strong>') || !str_contains($mail['html'], 'ediția ' . ($edition + 1) . ' ·') || str_contains($mail['html'], '<b>') || !str_contains($mail['html'], 'https://pfa.exemplu.ro/scout?feedback=good&amp;edition=' . ($edition + 1))
    || !str_contains($mail['text'], 'Ce faci acum:') || scoutState($db)['edition'] !== $edition + 1) $fail('Ediția următoare: ' . $mail['subject'] . ' ' . $mail['text']);
// Room in the database: older news lose their long texts before anything is forgotten.
$state = adviceState($db);
$before = count($state['news']);
$state['news'] = array_merge($state['news'], array_map(static fn(int $i): array => ['id' => 'x' . $i, 'title' => 'T' . $i, 'url' => 'https://x.ro/' . $i, 'date' => '2026-01-01', 'status' => 'Citit', 'summary' => '', 'impact' => '', 'context' => str_repeat('a', 2400), 'facts' => [str_repeat('b', 400)]], range(1, 40)));
adviceStore($db, $state);
$kept = adviceState($db)['news'];
if (count($kept) !== $before + 40 || isset($kept[10]['context']) || ($kept[0]['context'] ?? '') === '') $fail('Spațiul: ' . count($kept));
// Only suggestions: no search tool. One part failing keeps the other.
saveScoutSettings($db, ['do_news' => '0', 'do_growth' => '1']);
$requests = array_slice($requests, 0, 2);
scoutRun($db, $at->modify('+60 hours'), true, $adviser, $mailer);
if (isset($requests[2]['tools'])) $fail('Sugestiile singure nu au nevoie de căutare.');
$growth = array_values(array_filter(scoutPublic($db)['advice'], static fn(array $item): bool => $item['kind'] === 'growth'));
if (count($growth) !== 1 || $growth[0]['step'] !== 'Scrie o pagină de ofertă.' || $growth[0]['effort'] !== 'câteva ore' || $growth[0]['area'] !== 'Oferte și pachete') $fail('Sfaturi de creștere: ' . json_encode($growth));
if (str_contains($requests[1]['messages'][0]['content'], 'CREȘTEREA AFACERII') || !str_contains($requests[2]['messages'][0]['content'], 'CREȘTEREA AFACERII')) $fail('Sfaturile de creștere se cer doar când sunt pornite.');
saveScoutSettings($db, ['do_opportunities' => '1']);
$half = static fn(string $url, array $headers, string $body): array => str_contains($body, 'SUGESTII PERSONALIZATE') ? $adviser($url, $headers, $body) : [500, json_encode(['error' => ['message' => 'supraîncărcat']])];
$result = scoutRun($db, $at->modify('+90 hours'), true, $half, $mailer);
if (!str_contains(scoutPublic($db)['error'], 'Oportunități: Claude') || !$result['ran'] || scoutPublic($db)['running']) $fail('Eroare parțială: ' . scoutPublic($db)['error']);
// The saved state always fits a MySQL TEXT value.
$big = scoutState($db);
$big['opportunities'] = array_map(static fn(int $i): array => ['id' => (string) $i, 'status' => $i === 1 ? 'Ignorat' : 'Nou', 'message' => str_repeat('ă', 1500)], range(0, 60));
scoutStore($db, 'scout_state', $big);
$kept = array_column(scoutState($db)['opportunities'], 'id');
if (strlen(setting($db, 'scout_state')) > 65535 || $kept[0] !== '0' || in_array('1', $kept, true)) $fail('Mărimea stării.');
if (scoutParse("text\n{\"a\":1}")['a'] !== 1) $fail('JSON fără bloc de cod.');
echo "AI assistant tests passed.\n";
