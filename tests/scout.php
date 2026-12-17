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
    'country' => 'ro', 'activity' => 'Dezvoltare web și magazine online', 'exclude' => 'concurent.ro', 'min_score' => '7']);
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
], 'ideas' => [['title' => 'Pachet de mentenanță', 'text' => 'Abonament lunar.']]], JSON_UNESCAPED_UNICODE);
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
if ($state['usage']['searches'] !== 5 || $state['usage']['input'] !== 1500 || $state['summary'] !== 'Două proiecte bune.' || count($state['ideas']) !== 1) $fail('Stare: ' . json_encode($state['usage']));
if ($result !== ['ran' => true, 'added' => 2, 'contacted' => 0, 'notified' => true]) $fail('Rezultat: ' . json_encode($result));
if (count($mails) !== 1 || $mails[0]['to'][0]['email'] !== 'eu@exemplu.ro' || !str_contains($mails[0]['subject'], 'Magazin online pentru o cafenea')
    || str_contains($mails[0]['text'], 'Mentenanță pentru un ONG') || !str_contains($mails[0]['text'], 'Pachet de mentenanță')) $fail('E-mail către titular: ' . json_encode($mails[0] ?? null, JSON_UNESCAPED_UNICODE));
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
if (scoutParse("text\n{\"a\":1}")['a'] !== 1) $fail('JSON fără bloc de cod.');
echo "AI assistant tests passed.\n";
