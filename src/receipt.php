<?php
declare(strict_types=1);

// A photo of a receipt or invoice, read by the AI assistant: supplier, tax ID, date, total, number and category.
// Only fills in the purchase form; the owner checks it and saves it like any purchase.

const RECEIPT_MAX_BYTES = 6_000_000;    // the photo, after the page has shrunk it

function receiptRead(PDO $db, string $image, array $categories, ?callable $http = null): array
{
    $settings = scoutSettings($db);
    if ($settings['api_key'] === '') {
        throw new DomainException('Adaugă mai întâi cheia API pentru Claude sau OpenAI, în Asistent AI → Setări.');
    }
    if (!preg_match('#^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$#D', $image, $match) || strlen($match[2]) > RECEIPT_MAX_BYTES * 4 / 3) {
        throw new DomainException('Poza nu a putut fi citită. Încearcă una JPEG sau PNG, mai mică.');
    }
    [, $mime, $data] = $match;
    $categories = array_values(array_slice(array_filter(array_map(static fn($name): string => is_string($name) ? mb_substr(trim($name), 0, 60) : '', $categories)), 0, 40));
    $system = 'Citești bonuri fiscale și facturi din România pentru evidența unui PFA. Scrii doar ce se vede pe document; ce nu se citește clar lași gol. Răspunzi DOAR cu un obiect JSON valid.';
    $prompt = "Citește documentul din poză și completează:\n"
        . '{"supplier":"denumirea emitentului","supplier_taxid":"CUI-ul emitentului, de exemplu RO1590082 sau 1590082","date":"YYYY-MM-DD","total":"totalul plătit, cu punct zecimal","currency":"RON",'
        . '"reference":"numărul bonului sau al facturii","title":"explicație scurtă pentru evidență, de exemplu Carburant sau Abonament internet","category":"una din listă sau gol",'
        . '"buyer_taxid":"CUI-ul cumpărătorului (CIF client) dacă apare pe document, altfel gol","liters":"litri de carburant, dacă e cazul","readable":"da|parțial|nu","note":"ce nu se citește clar, pe scurt"}' . "\n"
        . 'Categorii: ' . ($categories ? implode('; ', $categories) : '—') . ".\nPe bonurile fiscale, CUI-ul cumpărătorului apare de obicei ca „CIF client” sau „CUI cumpărător”. Nu ghici cifre.";
    $content = $settings['provider'] === 'openai'
        ? [['type' => 'input_image', 'image_url' => 'data:' . $mime . ';base64,' . $data], ['type' => 'input_text', 'text' => $prompt]]
        : [['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => $mime, 'data' => $data]], ['type' => 'text', 'text' => $prompt]];
    [$text, , $usage] = scoutAsk(['searches' => '0'] + $settings, $system, [['role' => 'user', 'content' => $content]], $http);
    $db = dbAlive($db);
    usageRecord($db, 'Bon citit din poză', $usage);
    $answer = scoutParse($text);
    $clean = static fn(string $key, int $max = 200): string => mb_substr(trim(is_scalar($answer[$key] ?? null) ? (string) $answer[$key] : ''), 0, $max);
    $digits = static fn(string $value): string => preg_replace('/\D+/', '', $value);
    $total = str_replace(',', '.', $clean('total', 20));
    $date = $clean('date', 10);
    $currency = strtoupper($clean('currency', 10));
    $currency = ['LEI' => 'RON', 'EURO' => 'EUR', '' => 'RON'][$currency] ?? $currency;
    $taxid = strtoupper(preg_replace('/[^A-Z0-9]/i', '', $clean('supplier_taxid', 20)));
    $result = [
        'supplier' => $clean('supplier', 160), 'supplier_taxid' => preg_match('/^(RO)?\d{2,10}$/D', $taxid) ? $taxid : '',
        'date' => dateValue($date) && $date <= date('Y-m-d') ? $date : '', 'amount' => preg_match('/^\d{1,9}(\.\d{1,2})?$/D', $total) && (float) $total > 0 ? $total : '',
        'currency' => preg_match('/^[A-Z]{3}$/D', $currency) ? $currency : 'RON', 'reference' => $clean('reference', 60), 'title' => $clean('title', 120),
        'category' => in_array($clean('category', 60), $categories, true) ? $clean('category', 60) : '', 'liters' => preg_match('/^\d{1,4}([.,]\d{1,3})?$/D', $clean('liters', 10)) ? str_replace(',', '.', $clean('liters', 10)) : '',
        'readable' => in_array($clean('readable', 10), ['da', 'parțial', 'nu'], true) ? $clean('readable', 10) : 'parțial', 'note' => $clean('note', 300), 'supplier_id' => '', 'warnings' => [],
    ];
    // The supplier already in the app, by tax ID.
    if ($result['supplier_taxid'] !== '') {
        foreach (records($db, 'suppliers') as $supplier) {
            if ($digits((string) ($supplier['taxid'] ?? '')) === $digits($result['supplier_taxid'])) {
                $result['supplier_id'] = $supplier['id'];
                break;
            }
        }
    }
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $buyer = $digits($clean('buyer_taxid', 20));
    if ($digits((string) ($profile['taxid'] ?? '')) !== '' && $buyer !== $digits((string) $profile['taxid'])) {
        $result['warnings'][] = $buyer === '' ? 'Pe bon nu se vede CUI-ul PFA-ului tău. Fără el, de obicei cheltuiala nu este deductibilă: cere bonul cu CIF-ul tău data viitoare.'
            : 'CUI-ul cumpărătorului de pe bon (' . $buyer . ') nu este al PFA-ului tău.';
    }
    if ($result['readable'] !== 'da' || $result['amount'] === '' || $result['date'] === '') {
        $result['warnings'][] = 'Unele date nu s-au citit clar' . ($result['note'] !== '' ? ': ' . $result['note'] : '') . '. Verifică-le cu bonul.';
    }
    return $result;
}

// English wording for a catalog item, for bilingual invoices. Only fills in the form; the owner checks and saves.
function catalogTranslate(PDO $db, array $input, ?callable $http = null): array
{
    $settings = scoutSettings($db);
    if ($settings['api_key'] === '') {
        throw new DomainException('Adaugă mai întâi cheia API pentru Claude sau OpenAI, în Asistent AI → Setări.');
    }
    $text = static fn(string $key, int $max): string => mb_substr(trim(is_string($input[$key] ?? null) ? $input[$key] : ''), 0, $max);
    $source = ['title' => $text('title', 300), 'unit' => $text('unit', 40), 'description' => $text('description', 3000)];
    if ($source['title'] === '') {
        throw new DomainException('Scrie întâi denumirea în română.');
    }
    $system = 'Traduci în engleză texte de pe facturile unui freelancer din România, pentru clienți străini. Engleză de afaceri, scurtă și firească, cu majuscule doar unde e nevoie; '
        . 'nu adaugi și nu scoți nimic, iar numele proprii și termenii tehnici rămân cum sunt. Răspunzi DOAR cu un obiect JSON valid.';
    $user = "Tradu:\n" . json($source) . "\nUnitatea se scrie la singular, ca pe o factură (lună → month, oră → hour, buc → pcs). Câmpurile goale rămân goale.\n"
        . 'Răspunde cu: {"title_en":"","unit_en":"","description_en":""}';
    [$answer, , $usage] = scoutAsk(['searches' => '0'] + $settings, $system, $user, $http);
    usageRecord(dbAlive($db), 'Traduceri', $usage);
    $data = scoutParse($answer);
    $clean = static fn(string $key, int $max, string $from): string => $source[$from] === '' ? '' : mb_substr(trim(is_string($data[$key] ?? null) ? $data[$key] : ''), 0, $max);
    return ['title_en' => $clean('title_en', 300, 'title'), 'unit_en' => $clean('unit_en', 40, 'unit'), 'description_en' => $clean('description_en', 3000, 'description')];
}
