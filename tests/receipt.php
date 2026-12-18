<?php
declare(strict_types=1);
// A receipt read from a photo (faked provider) and what the AI assistant costs each month.

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';
require ROOT . '/src/scout.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA', 'taxid' => '45123456'])]);
$omv = saveStandard($db, 'suppliers', ['title' => 'OMV Petrom', 'taxid' => 'RO1590082', 'country' => 'RO'], null);
$photo = 'data:image/jpeg;base64,' . base64_encode('fake-jpeg');
$categories = ['Combustibil', 'Întreținere auto', 'Software și abonamente'];

try { receiptRead($db, $photo, $categories); $fail('Fără cheie.'); } catch (DomainException) {}
saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'sk-ant-' . str_repeat('x', 40)]);
try { receiptRead($db, 'data:text/html;base64,PGI+', $categories); $fail('Fișier care nu e poză.'); } catch (DomainException) {}

$requests = [];
$answer = ['supplier' => 'OMV PETROM SA', 'supplier_taxid' => '1590082', 'date' => '2026-12-17', 'total' => '250,40', 'currency' => 'ron', 'reference' => 'BF 0042', 'title' => 'Carburant',
    'category' => 'Combustibil', 'buyer_taxid' => 'RO45123456', 'liters' => '33,5', 'readable' => 'da', 'note' => ''];
$claude = static function (string $url, array $headers, string $body) use (&$requests, &$answer): array {
    $requests[] = json_decode($body, true);
    return [200, json_encode(['model' => 'claude-opus-5-5', 'stop_reason' => 'end_turn', 'content' => [['type' => 'text', 'text' => json_encode($answer)]],
        'usage' => ['input_tokens' => 2000, 'output_tokens' => 200, 'cache_read_input_tokens' => 0]])];
};
$read = receiptRead($db, $photo, $categories, $claude);
$sent = $requests[0];
if ($sent['messages'][0]['content'][0] !== ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => 'image/jpeg', 'data' => base64_encode('fake-jpeg')]]
    || isset($sent['tools']) || !str_contains($sent['messages'][0]['content'][1]['text'], 'Combustibil; Întreținere auto')) $fail('Cererea: ' . json_encode($sent));
if ($read['supplier_id'] !== $omv['id'] || $read['amount'] !== '250.40' || $read['currency'] !== 'RON' || $read['date'] !== '2026-12-17' || $read['category'] !== 'Combustibil'
    || $read['liters'] !== '33.5' || $read['warnings'] !== []) $fail('Bonul citit: ' . json_encode($read, JSON_UNESCAPED_UNICODE));

// Without the PFA's tax ID, unreadable parts, invented values.
$answer = ['supplier' => 'Magazin', 'supplier_taxid' => 'abc', 'date' => '2099-01-01', 'total' => '-5', 'currency' => 'DOLARI', 'category' => 'Vacanță', 'buyer_taxid' => '', 'readable' => 'parțial', 'note' => 'colț rupt'];
$read = receiptRead($db, $photo, $categories, $claude);
if ($read['supplier_taxid'] !== '' || $read['date'] !== '' || $read['amount'] !== '' || $read['currency'] !== 'RON' || $read['category'] !== '' || $read['supplier_id'] !== ''
    || count($read['warnings']) !== 2 || !str_contains($read['warnings'][0], 'CUI-ul PFA-ului') || !str_contains($read['warnings'][1], 'colț rupt')) $fail('Bon necitet: ' . json_encode($read, JSON_UNESCAPED_UNICODE));

// OpenAI: the photo as an input image.
saveScoutSettings($db, ['provider' => 'openai', 'api_key' => 'sk-proj-' . str_repeat('y', 40)]);
$openai = static function (string $url, array $headers, string $body) use (&$requests): array {
    $requests[] = json_decode($body, true);
    return [200, json_encode(['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => '{"total":"10","readable":"da","date":"2026-12-01","buyer_taxid":"45123456"}']]]], 'usage' => ['input_tokens' => 100, 'output_tokens' => 10]])];
};
$read = receiptRead($db, $photo, $categories, $openai);
if (end($requests)['input'][0]['content'][0] !== ['type' => 'input_image', 'image_url' => $photo] || $read['amount'] !== '10' || $read['warnings'] !== []) $fail('OpenAI: ' . json_encode(end($requests)));

// English wording for a catalog item.
saveScoutSettings($db, ['provider' => 'anthropic', 'api_key' => 'sk-ant-' . str_repeat('x', 40)]);
$answer = ['title_en' => 'Website maintenance', 'unit_en' => 'month', 'description_en' => 'Invented text'];
try { catalogTranslate($db, ['title' => ' '], $claude); $fail('Fără denumire.'); } catch (DomainException) {}
$translated = catalogTranslate($db, ['title' => 'Mentenanță site', 'unit' => 'lună', 'description' => ''], $claude);
if ($translated !== ['title_en' => 'Website maintenance', 'unit_en' => 'month', 'description_en' => ''] || isset(end($requests)['tools']) || !str_contains(end($requests)['messages'][0]['content'], 'Mentenanță site')) $fail('Traducerea: ' . json_encode($translated));
saveScoutSettings($db, ['provider' => 'openai', 'api_key' => 'sk-proj-' . str_repeat('y', 40)]);

// What it costs: Claude by its price list, OpenAI counted without a price.
if (abs(usageCost(['model' => 'claude-opus-5-5', 'input' => 1_000_000, 'output' => 100_000, 'cache_read' => 1_000_000, 'cache_write' => 0, 'searches' => 10]) - (4 + 2 + 0.2 + 0.1)) > 0.0001) $fail('Prețul Opus 5.5.');
if (usageCost(['model' => 'gpt-6.3-astra', 'input' => 10]) !== null) $fail('Preț necunoscut.');
$month = usageSummary($db)['current'];
if ($month['requests'] !== 4 || $month['unknown'] !== 1 || abs($month['cost'] - 3 * (2000 * 4 + 200 * 20) / 1_000_000) > 0.0001 || $month['by']['Bon citit din poză']['requests'] !== 3 || $month['by']['Traduceri']['requests'] !== 1) $fail('Costul lunii: ' . json_encode($month));
usageRecord($db, 'Conversații', ['model' => 'claude-opus-5-5', 'input' => 1000, 'output' => 0], new DateTimeImmutable('first day of last month'));
if (usageSummary($db)['previous']['requests'] !== 1 || usageSummary($db)['projected'] < $month['cost']) $fail('Luna trecută și estimarea.');
echo "Receipt and cost tests passed.\n";
