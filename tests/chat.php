<?php
declare(strict_types=1);
// Chat with the AI assistant: conversations, follow-ups on suggestions, what is sent (faked provider), errors, storage limits,
// and changes to the data that the assistant proposes and the owner approves.

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';
require ROOT . '/src/scout.php';
require ROOT . '/src/time.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA', 'county' => 'CJ'])]);
$client = saveStandard($db, 'clients', ['title' => 'Client Secret SRL', 'taxid' => '87654321', 'country' => 'RO', 'type' => 'Firmă'], null);
writeRecord($db, 'invoices', ['status' => 'Emisă', 'title' => 'WEB-1', 'series' => 'WEB', 'number' => 1, 'client' => $client['id'], 'client_name' => 'Client Secret SRL',
    'client_snapshot' => ['country' => 'RO', 'taxid' => '87654321'], 'date' => '2026-11-10', 'currency' => 'RON', 'total' => '5000', 'rate' => '1', 'ron' => '5000',
    'lines' => [['title' => 'Dezvoltare web', 'unit' => 'oră', 'quantity' => '25', 'price' => '200']]], null);
$product = saveStandard($db, 'products', ['title' => 'mentenanta site', 'type' => 'Serviciu', 'unit' => 'luna', 'price' => '300', 'currency' => 'EUR'], null);
$purchase = saveStandard($db, 'purchases', ['title' => 'abonament', 'date' => '2026-11-01', 'amount' => '50', 'currency' => 'RON', 'category' => ''], null);
$now = new DateTimeImmutable('2026-12-18 10:00');

try { chatStart($db, '', 'Salut', '', '', $now); $fail('Fără cheie API.'); } catch (DomainException) {}
saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'sk-ant-' . str_repeat('x', 40), 'activity' => 'Dezvoltare web']);
$advice = ['id' => 'a1', 'kind' => 'advice', 'found' => '2026-12-17 08:00', 'status' => 'Nou', 'title' => 'Crește tariful orar', 'text' => 'Cere 250 lei pe oră.', 'basis' => '200 lei pe oră',
    'step' => 'Anunță clienții noi.', 'effort' => '', 'area' => 'Prețuri', 'page' => 'products'];
adviceStore($db, ['last_run' => '', 'advice' => [$advice], 'news' => []]);

// The fake provider answers with a fixed text, or with what the test puts in $reply.
$requests = [];
$reply = 'Cere 250 lei de la clienții noi. Vezi [Catalog](app:products).';
$claude = static function (string $url, array $headers, string $body) use (&$requests, &$reply): array {
    $requests[] = json_decode($body, true);
    if ($reply === 'eroare') return [529, json_encode(['error' => ['message' => 'Overloaded']])];
    return [200, json_encode(['model' => 'claude-opus-5-5', 'stop_reason' => 'end_turn', 'content' => [['type' => 'text', 'text' => $reply]], 'usage' => ['input_tokens' => 10, 'output_tokens' => 5]])];
};

// A follow-up on a suggestion: the topic is part of the context, which keeps the aggregated figures only.
try { chatStart($db, '', '', 'advice', 'a1', $now); $fail('Mesaj gol.'); } catch (DomainException) {}
try { chatStart($db, '', 'De ce?', 'advice', 'nu-exista', $now); $fail('Subiect inexistent.'); } catch (DomainException) {}
$chat = chatStart($db, '', 'De ce crezi că pot cere mai mult?', 'advice', 'a1', $now);
if (!chatPublic($chat, $now)['pending'] || $chat['title'] !== 'Crește tariful orar' || $chat['topic']['label'] !== 'Sugestie') $fail('Început: ' . json_encode(chatPublic($chat), JSON_UNESCAPED_UNICODE));
try { chatStart($db, $chat['id'], 'Încă una', '', '', $now); $fail('Al doilea mesaj în timp ce răspunde.'); } catch (DomainException) {}
$chat = chatAnswer($db, $chat['id'], $claude);
$request = $requests[0];
if ($request['system'] !== $chat['system'] || !str_contains($request['system'], 'Cere 250 lei pe oră.') || !str_contains($request['system'], 'Dezvoltare web 100% / oră')
    || str_contains($request['system'], 'Client Secret') || str_contains($request['system'], '87654321')) $fail('Contextul trimis: ' . $request['system']);
if (($request['cache_control']['type'] ?? '') !== 'ephemeral' || $request['tools'][0]['max_uses'] !== 3 || $request['messages'] !== [['role' => 'user', 'content' => 'De ce crezi că pot cere mai mult?']]) $fail('Cererea: ' . json_encode($request));
$public = chatPublic($chat, $now);
if ($public['pending'] || $public['error'] !== '' || count($public['messages']) !== 2 || $public['messages'][1]['text'] !== $reply || isset($public['system'])) $fail('Răspunsul: ' . json_encode($public, JSON_UNESCAPED_UNICODE));

// The next turn sends the whole conversation, with the same system prompt.
chatStart($db, $chat['id'], 'Și cum le spun?', '', '', $now->modify('+1 day'));
chatAnswer($db, $chat['id'], $claude);
$roles = array_column($requests[1]['messages'], 'role');
if ($roles !== ['user', 'assistant', 'user'] || $requests[1]['system'] !== $requests[0]['system']) $fail('Istoricul: ' . json_encode($requests[1]['messages'], JSON_UNESCAPED_UNICODE));

// A failed answer is shown in the conversation; retrying sends the same question again, and a new message replaces the unanswered one.
$reply = 'eroare';
$general = chatAnswer($db, chatStart($db, '', 'Cum stau cu taxele?', '', '', $now)['id'], $claude);
if (!str_contains(chatPublic($general)['error'], 'Overloaded') || count($general['messages']) !== 1 || $general['topic'] !== null) $fail('Eroarea: ' . json_encode(chatPublic($general), JSON_UNESCAPED_UNICODE));
$reply = 'Ai de plătit CASS.';
chatStart($db, $general['id'], '', '', '', $now, true);
$general = chatAnswer($db, $general['id'], $claude);
if (count($general['messages']) !== 2 || chatPublic($general)['error'] !== '') $fail('Reîncercarea.');
try { chatStart($db, $general['id'], '', '', '', $now, true); $fail('Reîncercare fără mesaj neanswered.'); } catch (DomainException) {}

// A server that stopped mid-answer: the conversation does not stay blocked.
$stuck = chatStart($db, '', 'Întrebare', '', '', $now);
if (!chatPublic(chatLoad($db, $stuck['id']))['error'] && chatPending(chatLoad($db, $stuck['id']), $now->modify('+' . (CHAT_MAX_SECONDS + 1) . ' seconds'))) $fail('Blocat după întrerupere.');
chatStart($db, $stuck['id'], 'Altă întrebare', '', '', $now->modify('+' . (CHAT_MAX_SECONDS + 1) . ' seconds'));
if (count(chatLoad($db, $stuck['id'])['messages']) !== 1) $fail('Mesajul fără răspuns trebuie înlocuit.');

// List, delete, and the limits of what is kept.
if (array_column(chatIndex($db), 'id') !== [$stuck['id'], $general['id'], $chat['id']]) $fail('Lista: ' . json_encode(chatIndex($db)));
chatDelete($db, $stuck['id']);
if (count(chatIndex($db)) !== 2 || setting($db, 'chat:' . $stuck['id']) !== null) $fail('Ștergerea.');
try { chatLoad($db, '../profile'); $fail('Id invalid.'); } catch (DomainException) {}
$long = chatLoad($db, $general['id']);
for ($i = 0; $i < 30; $i++) {
    $long['messages'][] = ['role' => 'user', 'text' => str_repeat('a', 2000), 'at' => ''];
    $long['messages'][] = ['role' => 'assistant', 'text' => str_repeat('b', 2000), 'at' => ''];
}
chatSave($db, $long);
if (strlen((string) setting($db, 'chat:' . $general['id'])) > CHAT_BYTES || chatLoad($db, $general['id'])['messages'][0]['role'] !== 'user') $fail('Limita de mărime.');
for ($i = 0; $i < CHAT_KEEP + 2; $i++) {
    chatSave($db, ['id' => 'c' . sprintf('%012x', $i), 'title' => 'x', 'topic' => null, 'created' => '', 'updated' => '', 'pending' => '', 'error' => '', 'messages' => [], 'system' => '']);
}
if (count(chatIndex($db)) !== CHAT_KEEP || setting($db, 'chat:' . $chat['id']) !== null) $fail('Conversațiile vechi trebuie șterse.');

// ---------- Changing data, with approval ----------

$block = static fn(array $changes): string => "Am pregătit modificările.\n```contur-modificari\n" . json_encode(['changes' => $changes], JSON_UNESCAPED_UNICODE) . "\n```";
$reply = $block([
    ['action' => 'update', 'kind' => 'products', 'id' => $product['id'], 'fields' => ['title' => 'Mentenanță site', 'unit' => 'lună', 'title_en' => 'Website maintenance', 'price' => '300'], 'reason' => 'Diacritice'],
    ['action' => 'create', 'kind' => 'products', 'fields' => ['title' => 'Audit SEO', 'type' => 'Serviciu', 'unit' => 'buc', 'price' => '1500', 'currency' => 'RON']],
    ['action' => 'update', 'kind' => 'purchases', 'id' => $purchase['id'], 'fields' => ['amount' => '5'], 'reason' => 'Sumă greșită'],
    ['action' => 'update', 'kind' => 'clients', 'id' => $client['id'], 'fields' => ['title' => 'Alt nume']],
    ['action' => 'update', 'kind' => 'products', 'id' => 'nu-exista', 'fields' => ['title' => 'X']],
    ['action' => 'update', 'kind' => 'products', 'id' => $product['id'], 'fields' => ['type' => 'Altceva']],
    ['action' => 'create', 'kind' => 'invoices', 'fields' => ['title' => 'F-1']],
    ['action' => 'update', 'kind' => 'products', 'id' => $product['id'], 'fields' => ['price' => '300']],
]);
$data = chatStart($db, '', 'Curăță-mi catalogul și pune categoria la achiziții.', '', '', $now, false, ['products', 'purchases', 'nimic']);
if (chatPublic($data, $now)['access'] !== ['products', 'purchases']) $fail('Accesul: ' . json_encode(chatPublic($data, $now)['access']));
$data = chatAnswer($db, $data['id'], $claude);
$sent = end($requests)['messages'][0]['content'];
if (!str_contains($sent, 'CATALOG (kind products, 1 înregistrări)') || !str_contains($sent, '"id":"' . $product['id'] . '"') || !str_contains($sent, 'mentenanta site')
    || !str_contains($sent, 'ACHIZIȚII') || str_contains($sent, 'Client Secret')) $fail('Datele trimise: ' . $sent);
if (str_contains($data['messages'][0]['text'], 'DATELE DIN APLICAȚIE')) $fail('Datele nu se salvează în conversație.');
$answer = end($data['messages']);
$changes = $answer['changes'];
if ($answer['text'] !== 'Am pregătit modificările.' || count($changes) !== 7) $fail('Propunerile: ' . json_encode($answer, JSON_UNESCAPED_UNICODE));
$status = array_column($changes, 'status');
if ($status !== ['proposed', 'proposed', 'failed', 'failed', 'failed', 'failed', 'failed']) $fail('Verificarea propunerilor: ' . json_encode($changes, JSON_UNESCAPED_UNICODE));
if ($changes[0]['fields'] !== ['title' => 'Mentenanță site', 'unit' => 'lună', 'title_en' => 'Website maintenance'] || $changes[0]['before'] !== ['title' => 'mentenanta site', 'unit' => 'luna', 'title_en' => '']) $fail('Diferența: ' . json_encode($changes[0], JSON_UNESCAPED_UNICODE));
if (record($db, $product['id'])['title'] !== 'mentenanta site' || count(records($db, 'products')) !== 1) $fail('Nimic nu se scrie fără aprobare.');
if (query($db, 'SELECT COUNT(*) FROM audit_log')->fetchColumn() != 4) $fail('Verificarea nu lasă urme în jurnal.');

// The owner applies one and rejects the other; the next turn tells the model what happened.
$at = count($data['messages']) - 1;
[$data, $saved] = chatDecide($db, $data['id'], $at, [0], true);
$row = record($db, $product['id']);
if ($row['title'] !== 'Mentenanță site' || $row['unit'] !== 'lună' || $row['price'] !== '300' || $row['currency'] !== 'EUR' || $saved[0]['id'] !== $product['id']) $fail('Aplicarea: ' . json_encode($row, JSON_UNESCAPED_UNICODE));
[$data] = chatDecide($db, $data['id'], $at, [1, 2], false);
if (array_column($data['messages'][$at]['changes'], 'status') !== ['applied', 'rejected', 'failed', 'failed', 'failed', 'failed', 'failed'] || count(records($db, 'products')) !== 1) $fail('Respingerea.');
[, $saved] = chatDecide($db, $data['id'], $at, [0], true);
if ($saved) $fail('O modificare aplicată nu se aplică de două ori.');
$reply = 'Bine.';
chatStart($db, $data['id'], 'Mulțumesc', '', '', $now);
chatAnswer($db, $data['id'], $claude);
$history = end($requests)['messages'];
if (!str_contains($history[1]['content'], '1 aplicate, 1 respinse, 5 eșuate') || !str_contains($history[2]['content'], 'Mentenanță site') || str_contains($history[0]['content'], 'DATELE')) $fail('Istoricul cu modificări: ' . json_encode($history, JSON_UNESCAPED_UNICODE));

// A change to an entry that was edited meanwhile is refused; a new entry is created.
$reply = $block([['action' => 'update', 'kind' => 'products', 'id' => $product['id'], 'fields' => ['price' => '350']],
    ['action' => 'create', 'kind' => 'products', 'fields' => ['title' => 'Audit SEO', 'type' => 'Serviciu', 'price' => '1500', 'currency' => 'RON']]]);
chatStart($db, $data['id'], 'Scumpește mentenanța și adaugă auditul.', '', '', $now);
$data = chatAnswer($db, $data['id'], $claude);
$at = count($data['messages']) - 1;
writeRecord($db, 'products', ['price' => '320'] + array_diff_key(record($db, $product['id']), array_flip(['id', 'kind', 'revision'])), record($db, $product['id']));
[$data, $saved] = chatDecide($db, $data['id'], $at, [0, 1], true);
$changes = $data['messages'][$at]['changes'];
if ($changes[0]['status'] !== 'proposed' || !str_contains($changes[0]['error'], 'modificat între timp') || record($db, $product['id'])['price'] !== '320') $fail('Conflictul: ' . json_encode($changes[0], JSON_UNESCAPED_UNICODE));
if ($changes[1]['status'] !== 'applied' || count($saved) !== 1 || $changes[1]['id'] !== $saved[0]['id'] || record($db, $saved[0]['id'])['title'] !== 'Audit SEO') $fail('Crearea: ' . json_encode($changes[1], JSON_UNESCAPED_UNICODE));

// Undo: an applied update gets its old values back; an added entry is deleted while unused; not once edited since.
$at = count($data['messages']) - 3;    // the first answer with changes: change 0 (product renamed) was applied
$data = chatLoad($db, $data['id']);
foreach ($data['messages'] as $index => $message) {
    if (($message['changes'][0]['status'] ?? '') === 'applied' && $message['changes'][0]['fields'] === ['title' => 'Mentenanță site', 'unit' => 'lună', 'title_en' => 'Website maintenance']) $at = $index;
}
[$undone, $restored] = chatUndo($db, $data['id'], $at, 0);
$row = record($db, $product['id']);
if ($row['title'] !== 'mentenanta site' || $row['unit'] !== 'luna' || $row['title_en'] !== '' || $row['price'] !== '320' || $restored['id'] !== $product['id'] || $undone['messages'][$at]['changes'][0]['status'] !== 'undone') $fail('Anularea modificării: ' . json_encode($row, JSON_UNESCAPED_UNICODE));
try { chatUndo($db, $data['id'], $at, 0); $fail('Anulare de două ori.'); } catch (DomainException) {}
$created = null;
foreach ($undone['messages'] as $index => $message) {
    foreach ($message['changes'] ?? [] as $change) {
        if ($change['action'] === 'create' && $change['status'] === 'applied') $created = [$index, $change];
    }
}
[$index, $change] = $created;
$invoice = writeRecord($db, 'invoices', ['status' => 'Ciornă', 'title' => 'Ciornă', 'lines' => [['product' => $change['id'], 'title' => 'Audit SEO']]], null);
try { chatUndo($db, $data['id'], $index, $change['n']); $fail('Șters deși e pe o factură.'); } catch (DomainException) {}
query($db, 'DELETE FROM records WHERE id = ?', [$invoice['id']]);
[, , $deleted] = chatUndo($db, $data['id'], $index, $change['n']);
if ($deleted !== $change['id'] || query($db, 'SELECT COUNT(*) FROM records WHERE id = ?', [$deleted])->fetchColumn() != 0) $fail('Anularea adăugării.');
$edited = saveStandard($db, 'products', ['title' => 'Schimbat de mână', 'type' => 'Serviciu', 'price' => '1', 'currency' => 'RON'], null);
$manual = chatLoad($db, $data['id']);
$manual['messages'][] = ['role' => 'assistant', 'text' => 'x', 'at' => '', 'changes' => [['n' => 0, 'action' => 'update', 'kind' => 'products', 'id' => $edited['id'], 'title' => '', 'fields' => ['title' => 'Alt titlu'],
    'before' => ['title' => 'Schimbat de mână'], 'reason' => '', 'status' => 'applied', 'error' => '']]];
chatSave($db, $manual);
try { chatUndo($db, $data['id'], count($manual['messages']) - 1, 0); $fail('Anulat peste o modificare făcută de mână.'); } catch (DomainException) {}
if (!str_contains(chatChangesNote(chatLoad($db, $data['id'])['messages'][$at]), 'anulate după aplicare')) $fail('Istoricul spune modelului ce s-a anulat.');

// Deleting from the catalog: proposed with the current values, applied with the owner's click, put back by undo under the same id.
$extra = saveStandard($db, 'products', ['title' => 'Serviciu vechi', 'type' => 'Serviciu', 'price' => '50', 'currency' => 'RON'], null);
$changed = saveStandard($db, 'products', ['title' => 'Se schimbă', 'type' => 'Serviciu', 'price' => '10', 'currency' => 'RON'], null);
$reply = $block([['action' => 'delete', 'kind' => 'products', 'id' => $extra['id'], 'reason' => 'Nu îl mai oferi'], ['action' => 'delete', 'kind' => 'clients', 'id' => $client['id']],
    ['action' => 'delete', 'kind' => 'products', 'id' => $changed['id']]]);
$cleanup = chatAnswer($db, chatStart($db, '', 'Scoate serviciile vechi.', '', '', $now, false, ['products', 'clients'])['id'], $claude);
$at = count($cleanup['messages']) - 1;
$changes = $cleanup['messages'][$at]['changes'];
if ($changes[0]['status'] !== 'proposed' || $changes[0]['title'] !== 'Serviciu vechi' || $changes[0]['before']['price'] !== '50' || $changes[0]['fields'] !== [] || $changes[1]['status'] !== 'failed') $fail('Propunerea de ștergere: ' . json_encode($changes, JSON_UNESCAPED_UNICODE));
saveStandard($db, 'products', ['title' => 'Se schimbă', 'type' => 'Serviciu', 'price' => '11', 'currency' => 'RON'], record($db, $changed['id']));
[$cleanup, $saved] = chatDecide($db, $cleanup['id'], $at, [0, 2], true);
if ($saved !== [['id' => $extra['id'], 'kind' => 'products', 'deleted' => true]] || query($db, 'SELECT COUNT(*) FROM records WHERE id = ?', [$extra['id']])->fetchColumn() != 0
    || $cleanup['messages'][$at]['changes'][2]['status'] !== 'proposed' || !str_contains($cleanup['messages'][$at]['changes'][2]['error'], 'modificat')) $fail('Ștergerea: ' . json_encode([$saved, $cleanup['messages'][$at]['changes'][2]], JSON_UNESCAPED_UNICODE));
if (query($db, 'SELECT action FROM audit_log WHERE record_id = ? ORDER BY rowid DESC LIMIT 1', [$extra['id']])->fetchColumn() !== 'deleted') $fail('Jurnalul ștergerii.');
[, $back] = chatUndo($db, $cleanup['id'], $at, 0);
$row = record($db, $extra['id']);
if ($back['id'] !== $extra['id'] || $row['title'] !== 'Serviciu vechi' || $row['price'] !== '50' || $row['kind'] !== 'products') $fail('Pus la loc: ' . json_encode($row, JSON_UNESCAPED_UNICODE));

// Time entries: the projects go with them; new, corrected and deleted entries go through the timesheet's own checks.
$project = writeRecord($db, 'projects', ['title' => 'Magazin online', 'client' => $client['id'], 'rate' => '50', 'currency' => 'EUR', 'archived' => '0'], null);
$entry = writeRecord($db, 'time', ['project' => $project['id'], 'title' => 'Pagina de produs', 'date' => '2026-12-15', 'minutes' => 90, 'billable' => '1', 'running' => false, 'started' => 0, 'created' => 1], null);
$extraEntry = writeRecord($db, 'time', ['project' => $project['id'], 'title' => 'Dublură', 'date' => '2026-12-15', 'minutes' => 30, 'billable' => '1', 'running' => false, 'started' => 0, 'created' => 2], null);
$reply = $block([['action' => 'create', 'kind' => 'time', 'fields' => ['project' => $project['id'], 'title' => 'Coș de cumpărături', 'date' => '2026-12-17', 'minutes' => '180', 'billable' => '1']],
    ['action' => 'update', 'kind' => 'time', 'id' => $entry['id'], 'fields' => ['minutes' => '120', 'title' => 'Pagina de produs și filtre']], ['action' => 'delete', 'kind' => 'time', 'id' => $extraEntry['id']],
    ['action' => 'create', 'kind' => 'time', 'fields' => ['project' => $project['id'], 'title' => 'În viitor', 'date' => '2099-01-01', 'minutes' => '60']],
    ['action' => 'create', 'kind' => 'time', 'fields' => ['project' => 'nu-exista', 'title' => 'X', 'date' => '2026-12-17', 'minutes' => '60']]]);
$timesheet = chatAnswer($db, chatStart($db, '', 'Ieri am lucrat 3 ore la coș.', '', '', $now, false, ['time'])['id'], $claude);
$sent = end($requests)['messages'][0]['content'];
if (!str_contains($sent, 'PROIECTE') || !str_contains($sent, '"title":"Magazin online"') || !str_contains($sent, 'TIMP LUCRAT (kind time') || !str_contains($sent, '"minutes":"90"')) $fail('Pontajul trimis: ' . $sent);
$at = count($timesheet['messages']) - 1;
$status = array_column($timesheet['messages'][$at]['changes'], 'status');
if ($status !== ['proposed', 'proposed', 'proposed', 'failed', 'failed']) $fail('Propuneri pontaj: ' . json_encode($timesheet['messages'][$at]['changes'], JSON_UNESCAPED_UNICODE));
[$timesheet, $saved] = chatDecide($db, $timesheet['id'], $at, [0, 1, 2], true);
$created = array_values(array_filter(records($db, 'time'), static fn(array $row): bool => $row['title'] === 'Coș de cumpărături'))[0] ?? null;
if (!$created || $created['minutes'] !== 180 || $created['project'] !== $project['id'] || record($db, $entry['id'])['minutes'] !== 120 || query($db, 'SELECT COUNT(*) FROM records WHERE id = ?', [$extraEntry['id']])->fetchColumn() != 0) $fail('Aplicat în pontaj: ' . json_encode($saved));
chatUndo($db, $timesheet['id'], $at, 1);
chatUndo($db, $timesheet['id'], $at, 2);
if (record($db, $entry['id'])['minutes'] !== 90 || record($db, $entry['id'])['title'] !== 'Pagina de produs' || record($db, $extraEntry['id'])['minutes'] !== 30) $fail('Anulat în pontaj.');

// Without the section opened, nothing can be proposed for it.
$reply = $block([['action' => 'update', 'kind' => 'products', 'id' => $product['id'], 'fields' => ['title' => 'Y']]]);
$closed = chatAnswer($db, chatStart($db, '', 'Schimbă', '', '', $now)['id'], $claude);
if (end($closed['messages'])['changes'][0]['status'] !== 'failed' || str_contains(end($requests)['messages'][0]['content'], 'DATELE')) $fail('Secțiune închisă.');

// OpenAI: the conversation goes as a list of messages.
saveScoutSettings($db, ['provider' => 'openai', 'api_key' => 'sk-proj-' . str_repeat('y', 40)]);
$openai = static function (string $url, array $headers, string $body) use (&$requests): array {
    $requests[] = json_decode($body, true);
    return [200, json_encode(['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => 'Răspuns OpenAI']]]], 'usage' => []])];
};
$other = chatAnswer($db, chatStart($db, '', 'Salut', '', '', $now)['id'], $openai);
if (end($requests)['input'] !== [['role' => 'user', 'content' => 'Salut']] || isset(end($requests)['cache_control']) || end($other['messages'])['text'] !== 'Răspuns OpenAI') $fail('OpenAI: ' . json_encode(end($requests)));

echo "Chat: OK\n";
