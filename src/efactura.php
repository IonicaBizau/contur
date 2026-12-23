<?php
declare(strict_types=1);

// RO e-Factura: OAuth2 ANAF, UBL 2.1 / CIUS-RO generation, upload, status, message list and download.

const EF_AUTHORIZE = 'https://logincert.anaf.ro/anaf-oauth2/v1/authorize';
const EF_TOKEN = 'https://logincert.anaf.ro/anaf-oauth2/v1/token';
const EF_TRANSFORM = 'https://webservicesp.anaf.ro/prod/FCTEL/rest/transformare/FACT1/DA';
// Bumped when efSummary reads the XML differently: older saved summaries are read again from the invoice.
const EF_SUMMARY_VERSION = 2;
const EF_EU = ['AT','BE','BG','CY','CZ','DE','DK','EE','EL','GR','ES','FI','FR','HR','HU','IE','IT','LT','LU','LV','MT','NL','PL','PT','RO','SE','SI','SK'];
const EF_COUNTIES = ['AB','AG','AR','B','BC','BH','BN','BR','BT','BV','BZ','CJ','CL','CS','CT','CV','DB','DJ','GJ','GL','GR','HD','HR','IF','IL','IS','MH','MM','MS','NT','OT','PH','SB','SJ','SM','SV','TL','TM','TR','VL','VN','VS'];

function efSchema(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS efactura_messages (
        id VARCHAR(40) PRIMARY KEY, cif VARCHAR(20) NOT NULL, type VARCHAR(60) NOT NULL,
        created VARCHAR(20) NOT NULL, request_id VARCHAR(40) NOT NULL, details TEXT NOT NULL,
        summary TEXT NOT NULL, fetched_at VARCHAR(32) NOT NULL
    )');
}

function efConfig(PDO $db): array
{
    $config = json_decode(setting($db, 'efactura') ?: '{}', true) ?: [];
    return $config + ['env' => 'test', 'client_id' => '', 'client_secret' => '', 'access_token' => '', 'refresh_token' => '',
        'expires_at' => 0, 'refresh_expires_at' => 0, 'connected_at' => '', 'last_sync' => '', 'last_error' => ''];
}

function efStore(PDO $db, array $config): void
{
    query($db, 'DELETE FROM settings WHERE name = ?', ['efactura']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['efactura', json($config)]);
}

function efRedirectUri(): string
{
    $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
    if (!preg_match('/^[A-Za-z0-9.-]+(?::\d+)?$/D', $host)) {
        throw new DomainException('Domeniul cererii este invalid.');
    }
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    return $scheme . '://' . $host . basePath() . '?api=efactura-callback';
}

function efPublic(PDO $db): array
{
    $config = efConfig($db);
    return [
        'env' => $config['env'], 'clientId' => $config['client_id'], 'hasSecret' => $config['client_secret'] !== '',
        'connected' => $config['refresh_token'] !== '' || $config['access_token'] !== '',
        'expiresAt' => $config['expires_at'] ? date('Y-m-d', (int) $config['expires_at']) : '',
        'refreshExpiresAt' => $config['refresh_expires_at'] ? date('Y-m-d', (int) $config['refresh_expires_at']) : '',
        'connectedAt' => $config['connected_at'], 'lastSync' => $config['last_sync'], 'lastError' => $config['last_error'],
        'redirectUri' => PHP_SAPI === 'cli' ? '' : efRedirectUri(),
    ];
}

function efMessages(PDO $db): array
{
    efSchema($db);
    efRefreshSummaries($db);
    $rows = query($db, 'SELECT * FROM efactura_messages ORDER BY created DESC, id DESC LIMIT 300')->fetchAll();
    return array_map(static fn(array $row): array => ['id' => $row['id'], 'cif' => $row['cif'], 'type' => $row['type'],
        'created' => $row['created'], 'request' => $row['request_id'], 'details' => $row['details'],
        'summary' => json_decode($row['summary'] ?: '{}', true) ?: (object) []], $rows);
}

function efHttp(string $method, string $url, array $headers = [], ?string $body = null, int $timeout = 30): array
{
    $handle = curl_init($url);
    $responseHeaders = [];
    curl_setopt_array($handle, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use (&$responseHeaders): int {
            $parts = explode(':', $line, 2);
            if (count($parts) === 2) {
                $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
            }
            return strlen($line);
        },
    ]);
    if ($body !== null) {
        curl_setopt($handle, CURLOPT_POSTFIELDS, $body);
    }
    $result = curl_exec($handle);
    if (!is_string($result)) {
        throw new DomainException('Serviciul ANAF nu răspunde. Încearcă din nou mai târziu.');
    }
    return [(int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE), $result, $responseHeaders['content-type'] ?? ''];
}

function efJwtExpiry(string $token, int $fallback): int
{
    $parts = explode('.', $token);
    if (count($parts) === 3) {
        $payload = json_decode(base64_decode(strtr($parts[1], '-_', '+/')) ?: '', true);
        if (is_array($payload) && is_int($payload['exp'] ?? null)) {
            return $payload['exp'];
        }
    }
    return time() + $fallback;
}

function efTokenRequest(PDO $db, array $config, array $params): array
{
    if ($config['client_id'] === '' || $config['client_secret'] === '') {
        throw new DomainException('Completează Client ID și Client Secret pentru e-Factura.');
    }
    [$status, $body] = efHttp('POST', EF_TOKEN, ['Content-Type: application/x-www-form-urlencoded', 'Accept: application/json'],
        http_build_query($params + ['client_id' => $config['client_id'], 'client_secret' => $config['client_secret'], 'token_content_type' => 'jwt']));
    $result = json_decode($body, true);
    if ($status !== 200 || !is_array($result) || empty($result['access_token'])) {
        $reason = is_array($result) ? (string) ($result['error_description'] ?? $result['error'] ?? '') : '';
        throw new DomainException('ANAF nu a emis tokenul de acces' . ($reason !== '' ? ': ' . mb_substr($reason, 0, 200) : '.') . ' Conectează din nou contul.');
    }
    $config['access_token'] = $result['access_token'];
    $config['refresh_token'] = $result['refresh_token'] ?? $config['refresh_token'];
    $config['expires_at'] = efJwtExpiry($result['access_token'], (int) ($result['expires_in'] ?? 7776000));
    if (!empty($result['refresh_token'])) {
        $config['refresh_expires_at'] = efJwtExpiry($result['refresh_token'], 365 * 86400);
    }
    $config['last_error'] = '';
    efStore($db, $config);
    return $config;
}

function efExchange(PDO $db, string $code, string $redirect): void
{
    $config = efTokenRequest($db, efConfig($db), ['grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => $redirect]);
    $config['connected_at'] = date(DATE_ATOM);
    efStore($db, $config);
}

function efAccessToken(PDO $db): string
{
    $config = efConfig($db);
    if ($config['access_token'] === '' && $config['refresh_token'] === '') {
        throw new DomainException('Conectează mai întâi contul ANAF în pagina e-Factura.');
    }
    if ($config['access_token'] !== '' && (int) $config['expires_at'] > time() + 7 * 86400) {
        return $config['access_token'];
    }
    if ($config['refresh_token'] === '') {
        throw new DomainException('Tokenul ANAF a expirat. Conectează din nou contul.');
    }
    return efTokenRequest($db, $config, ['grant_type' => 'refresh_token', 'refresh_token' => $config['refresh_token']])['access_token'];
}

function efBase(PDO $db): string
{
    return 'https://api.anaf.ro/' . (efConfig($db)['env'] === 'prod' ? 'prod' : 'test') . '/FCTEL/rest';
}

function efCall(PDO $db, string $method, string $path, ?string $body = null, array $headers = []): array
{
    $token = efAccessToken($db);
    [$status, $result, $type] = efHttp($method, efBase($db) . $path, array_merge(['Authorization: Bearer ' . $token], $headers), $body, 60);
    if ($status === 401 || $status === 403) {
        throw new DomainException('ANAF a refuzat accesul (' . $status . '). Verifică dacă certificatul are drept de reprezentare pentru CUI și conectează din nou contul.');
    }
    if ($status === 429) {
        throw new DomainException('ANAF limitează temporar numărul de cereri. Încearcă din nou peste câteva minute.');
    }
    if ($status >= 500) {
        throw new DomainException('Serviciul e-Factura are o problemă temporară (' . $status . ').');
    }
    return [$status, $result, $type];
}

function efXmlErrors(string $xml): array
{
    preg_match_all('/errorMessage="([^"]*)"/', $xml, $matches);
    return array_map(static fn(string $text): string => html_entity_decode($text, ENT_QUOTES | ENT_XML1, 'UTF-8'), $matches[1]);
}

function efDigits(string $value): string
{
    return preg_replace('/\D+/', '', $value);
}

function efCif(array $profile): string
{
    $cif = efDigits((string) ($profile['taxid'] ?? ''));
    if (!preg_match('/^\d{2,10}$/D', $cif)) {
        throw new DomainException('Completează CUI-ul PFA în Setări (doar cifre, fără RO).');
    }
    return $cif;
}

function efCity(string $city, string $county): string
{
    $city = trim($city);
    if ($county === 'B') {
        if (!preg_match('/(?:sector|sectorul)?\s*([1-6])\b/i', $city, $match)) {
            throw new DomainException('Pentru București, localitatea trebuie să fie sectorul (de exemplu „Sector 3”).');
        }
        return 'SECTOR' . $match[1];
    }
    return $city;
}

function efUnit(string $unit): string
{
    $key = lookupText($unit);
    $map = ['buc' => 'H87', 'bucata' => 'H87', 'bucati' => 'H87', 'pcs' => 'H87', 'piece' => 'H87', 'ora' => 'HUR', 'ore' => 'HUR',
        'h' => 'HUR', 'hr' => 'HUR', 'hour' => 'HUR', 'hours' => 'HUR', 'zi' => 'DAY', 'zile' => 'DAY', 'day' => 'DAY', 'days' => 'DAY',
        'luna' => 'MON', 'luni' => 'MON', 'month' => 'MON', 'months' => 'MON', 'an' => 'ANN', 'year' => 'ANN', 'km' => 'KMT', 'kg' => 'KGM',
        'l' => 'LTR', 'litru' => 'LTR', 'm' => 'MTR', 'mp' => 'MTK', 'm2' => 'MTK', 'set' => 'SET', 'pagina' => 'C62', 'serviciu' => 'C62', 'service' => 'C62'];
    if (preg_match('/^[A-Z0-9]{2,3}$/D', $unit) && !isset($map[$key])) {
        return $unit;
    }
    return $map[rtrim($key, '.')] ?? 'C62';
}

/** Builds the UBL 2.1 invoice (CIUS-RO 1.0.1) for an issued invoice. */
function efUbl(PDO $db, array $invoice): string
{
    if (($invoice['status'] ?? '') !== 'Emisă') {
        throw new DomainException('Doar facturile emise pot fi transmise în e-Factura.');
    }
    $current = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $issuer = ($invoice['issuer'] ?? []) + $current;
    foreach (['city', 'county'] as $key) {
        if (empty($issuer[$key])) {
            $issuer[$key] = $current[$key] ?? '';
        }
    }
    $client = $invoice['client_snapshot'] ?? [];
    try {
        $live = record($db, (string) ($invoice['client'] ?? ''));
        foreach (['city', 'county', 'country'] as $key) {
            if (empty($client[$key]) && !empty($live[$key])) {
                $client[$key] = $live[$key];
            }
        }
    } catch (DomainException) {
    }
    $cif = efCif($issuer);
    if (empty($issuer['city']) || !in_array($issuer['county'] ?? '', EF_COUNTIES, true)) {
        throw new DomainException('Completează localitatea și județul sediului în Setări pentru e-Factura.');
    }
    $buyerCountry = strtoupper((string) ($client['country'] ?? '') ?: 'RO');
    $buyerCountry = $buyerCountry === 'GR' ? 'EL' : $buyerCountry;
    if (!preg_match('/^[A-Z]{2}$/D', $buyerCountry)) {
        throw new DomainException('Alege țara clientului.');
    }
    if ($buyerCountry === 'RO' && (empty($client['city']) || !in_array($client['county'] ?? '', EF_COUNTIES, true))) {
        throw new DomainException('Completează localitatea și județul clientului (secțiunea Clienți), apoi încearcă din nou.');
    }
    if (trim((string) ($client['address'] ?? '')) === '' || ($buyerCountry !== 'RO' && trim((string) ($client['city'] ?? '')) === '')) {
        throw new DomainException('Completează adresa și localitatea clientului.');
    }

    $buyerTax = strtoupper(preg_replace('/\s+/', '', (string) ($client['taxid'] ?? '')));
    $buyerVat = $buyerLegal = '';
    if ($buyerCountry === 'RO') {
        if (str_starts_with($buyerTax, 'RO')) {
            $buyerVat = 'RO' . efDigits($buyerTax);
        }
        $buyerLegal = efDigits($buyerTax);
        if ($buyerLegal === '') {
            if (($client['type'] ?? '') === 'Firmă') {
                throw new DomainException('Completează CUI-ul clientului.');
            }
            $buyerLegal = '0000000000000';
        }
    } else {
        $buyerLegal = $buyerTax;
        if (isset($invoice['vat_regime'])) {
            // Saved at issue: the EU VAT code is a separate field; the local tax code stays the legal identifier.
            $buyerVat = $invoice['vat_regime'] === 'reverse' ? (string) ($invoice['vies_at_issue']['vat_code'] ?? $client['vat_code'] ?? '') : '';
            $buyerLegal = $buyerTax !== '' ? $buyerTax : $buyerVat;
        } elseif ($buyerTax !== '' && in_array($buyerCountry, EF_EU, true)) {
            $buyerVat = preg_match('/^[A-Z]{2}/', $buyerTax) ? $buyerTax : ($buyerCountry === 'GR' ? 'EL' : $buyerCountry) . $buyerTax;
        }
    }
    $payer = ($issuer['vat_payer'] ?? '') === 'Da';
    $special = strtoupper(preg_replace('/\s+/', '', (string) ($issuer['vat'] ?? '')));
    $sellerVat = $payer ? 'RO' . $cif : ($special !== '' ? (str_starts_with($special, 'RO') ? $special : 'RO' . efDigits($special)) : '');
    $euForeign = $buyerCountry !== 'RO' && in_array($buyerCountry, EF_EU, true);
    $noReverse = ($invoice['no_reverse'] ?? '') === 'Da';    // the user turned the reverse-charge mention off for this invoice
    $regime = (string) ($invoice['vat_regime'] ?? '');
    $mention = trim((string) ($invoice['vat_mention'] ?? ''));
    $zero = static function () use ($euForeign, $sellerVat, $buyerVat, $payer, $buyerCountry, $noReverse, $regime, $mention): array {
        // Invoices issued with a saved regime: its category and its mention, as printed on the invoice.
        if ($regime === 'reverse') {
            return ['AE', 'VATEX-EU-AE', $mention !== '' ? $mention : 'Taxare inversă / Reverse charge'];
        }
        if (in_array($regime, ['exempt_310', 'outside_eu'], true)) {
            return ['O', 'VATEX-EU-O', $mention !== '' ? $mention : ($payer ? 'Operațiune neimpozabilă în România' : 'Neplătitor de TVA')];
        }
        if ($euForeign && $sellerVat !== '' && $buyerVat !== '' && !$noReverse) {
            return ['AE', 'VATEX-EU-AE', 'Taxare inversă / Reverse charge'];
        }
        if ($payer && $buyerCountry === 'RO') {
            return ['E', '', 'Operațiune scutită de TVA'];
        }
        return ['O', 'VATEX-EU-O', $payer ? 'Operațiune neimpozabilă în România' : 'Neplătitor de TVA'];
    };

    $groups = [];
    $lines = '';
    $lineTotal = '0.00';
    $currency = $invoice['currency'];
    $money = static fn(string $tag, string $value) => '<cbc:' . $tag . ' currencyID="' . h($currency) . '">' . $value . '</cbc:' . $tag . '>';
    foreach (array_values($invoice['lines']) as $index => $line) {
        $rate = money($line['vat'] ?: '0');
        [$category, $code, $reason] = bccomp($rate, '0', 2) > 0 ? ['S', '', ''] : $zero();
        $price = $line['price'];
        $quantity = $line['quantity'];
        if (bccomp($price, '0', 4) < 0) {
            $price = bcmul($price, '-1', 4);
            $quantity = bcmul($quantity, '-1', 4);
        }
        $base = money(bcmul($price, $quantity, 8));
        $lineTotal = bcadd($lineTotal, $base, 2);
        $key = $category . '|' . $rate;
        $groups[$key] ??= ['category' => $category, 'rate' => $rate, 'code' => $code, 'reason' => $reason, 'base' => '0.00'];
        $groups[$key]['base'] = bcadd($groups[$key]['base'], $base, 2);
        $title = preg_replace('/\s+/u', ' ', trim($line['title']));
        $name = mb_substr($title, 0, 100);
        $clean = static fn(string $key): string => preg_replace('/\s+/u', ' ', trim((string) ($line[$key] ?? '')));
        $details = implode(' | ', array_filter([
            mb_strlen($title) > 100 ? $title : '', $clean('description'),
            $clean('title_en') !== '' ? 'EN: ' . $clean('title_en') : '', $clean('description_en'),
        ], static fn(string $part): bool => $part !== ''));
        $lines .= '<cac:InvoiceLine><cbc:ID>' . ($index + 1) . '</cbc:ID>'
            . (mb_strlen($title) > 200 ? '<cbc:Note>' . h(mb_substr($title, 200, 300)) . '</cbc:Note>' : '')
            . '<cbc:InvoicedQuantity unitCode="' . h(efUnit((string) $line['unit'])) . '">' . rtrim(rtrim($quantity, '0'), '.') . '</cbc:InvoicedQuantity>'
            . $money('LineExtensionAmount', $base)
            . '<cac:Item>' . ($details !== '' ? '<cbc:Description>' . h(mb_substr($details, 0, 200)) . '</cbc:Description>' : '')
            . '<cbc:Name>' . h($name) . '</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>' . $category . '</cbc:ID>'
            . ($category === 'O' ? '' : '<cbc:Percent>' . $rate . '</cbc:Percent>')
            . '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>'
            . '<cac:Price>' . $money('PriceAmount', $price) . '</cac:Price></cac:InvoiceLine>';
    }
    if ($lines === '') {
        throw new DomainException('Factura nu are poziții.');
    }
    $categories = array_unique(array_column($groups, 'category'));
    $notSubject = in_array('O', $categories, true);
    if ($notSubject && count($categories) > 1) {
        throw new DomainException('Factura combină poziții cu TVA și poziții neimpozabile. Emite facturi separate.');
    }
    $taxTotal = '0.00';
    $subtotals = '';
    foreach ($groups as $group) {
        $tax = money(bcdiv(bcmul($group['base'], $group['rate'], 6), '100', 6));
        $taxTotal = bcadd($taxTotal, $tax, 2);
        $subtotals .= '<cac:TaxSubtotal>' . $money('TaxableAmount', $group['base']) . $money('TaxAmount', $tax)
            . '<cac:TaxCategory><cbc:ID>' . $group['category'] . '</cbc:ID>'
            . ($group['category'] === 'O' ? '' : '<cbc:Percent>' . $group['rate'] . '</cbc:Percent>')
            . ($group['code'] !== '' ? '<cbc:TaxExemptionReasonCode>' . $group['code'] . '</cbc:TaxExemptionReasonCode>' : '')
            . ($group['reason'] !== '' ? '<cbc:TaxExemptionReason>' . h($group['reason']) . '</cbc:TaxExemptionReason>' : '')
            . '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>';
    }
    $total = bcadd($lineTotal, $taxTotal, 2);
    $foreign = $currency !== 'RON';

    $notes = [];
    if (trim((string) ($invoice['notes'] ?? '')) !== '') {
        $notes = array_merge($notes, mb_str_split(trim((string) $invoice['notes']), 300));
    }
    if ($foreign) {
        $notes[] = 'Curs ' . ($invoice['rate_source'] ?: '') . ' ' . ($invoice['rate_date'] ?: '') . ': 1 ' . $currency . ' = ' . $invoice['rate'] . ' RON. Total RON: ' . $invoice['ron'];
    }
    $address = static function (string $street, string $city, string $county, string $country): string {
        return '<cac:PostalAddress><cbc:StreetName>' . h(mb_substr(preg_replace('/\s+/u', ' ', trim($street)), 0, 150)) . '</cbc:StreetName>'
            . '<cbc:CityName>' . h(mb_substr($city, 0, 50)) . '</cbc:CityName>'
            . ($country === 'RO' ? '<cbc:CountrySubentity>RO-' . $county . '</cbc:CountrySubentity>' : '')
            . '<cac:Country><cbc:IdentificationCode>' . ($country === 'EL' ? 'GR' : $country) . '</cbc:IdentificationCode></cac:Country></cac:PostalAddress>';
    };
    $vatScheme = static fn(string $id): string => '<cac:PartyTaxScheme><cbc:CompanyID>' . h($id) . '</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>';
    $sellerName = (string) ($issuer['name'] ?? $issuer['title'] ?? '');
    $iban = preg_replace('/\s+/', '', (string) ($invoice['iban'] ?: ($issuer['iban'] ?? '')));

    $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n"
        . '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">'
        . '<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>'
        . '<cbc:ID>' . h($invoice['title']) . '</cbc:ID><cbc:IssueDate>' . $invoice['date'] . '</cbc:IssueDate>'
        . '<cbc:DueDate>' . $invoice['due'] . '</cbc:DueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>'
        . implode('', array_map(static fn(string $note): string => '<cbc:Note>' . h($note) . '</cbc:Note>', array_slice($notes, 0, 20)))
        . '<cbc:DocumentCurrencyCode>' . h($currency) . '</cbc:DocumentCurrencyCode>'
        . ($foreign ? '<cbc:TaxCurrencyCode>RON</cbc:TaxCurrencyCode>' : '')
        . (!empty($invoice['correction']) ? '<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>' . h($invoice['correction']) . '</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>' : '')
        . '<cac:AccountingSupplierParty><cac:Party>'
        . $address((string) $issuer['address'], efCity((string) $issuer['city'], (string) $issuer['county']), (string) $issuer['county'], 'RO')
        . ($sellerVat !== '' && !$notSubject ? $vatScheme($sellerVat) : '')
        . '<cac:PartyLegalEntity><cbc:RegistrationName>' . h($sellerName) . '</cbc:RegistrationName><cbc:CompanyID>' . $cif . '</cbc:CompanyID>'
        . (!empty($issuer['registration']) ? '<cbc:CompanyLegalForm>' . h('Nr. Reg. Com. ' . $issuer['registration']) . '</cbc:CompanyLegalForm>' : '')
        . '</cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>'
        . '<cac:AccountingCustomerParty><cac:Party>'
        . $address((string) $client['address'], $buyerCountry === 'RO' ? efCity((string) $client['city'], (string) $client['county']) : (string) $client['city'], (string) ($client['county'] ?? ''), $buyerCountry)
        . ($buyerVat !== '' && !$notSubject ? $vatScheme($buyerVat) : '')
        . '<cac:PartyLegalEntity><cbc:RegistrationName>' . h((string) ($invoice['client_name'] ?? $client['title'] ?? '')) . '</cbc:RegistrationName>'
        . ($buyerLegal !== '' ? '<cbc:CompanyID>' . h($buyerLegal) . '</cbc:CompanyID>' : '') . '</cac:PartyLegalEntity>'
        . (!empty($client['email']) ? '<cac:Contact><cbc:ElectronicMail>' . h($client['email']) . '</cbc:ElectronicMail></cac:Contact>' : '')
        . '</cac:Party></cac:AccountingCustomerParty>'
        . ($iban !== '' ? '<cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>' . h($iban) . '</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>' : '')
        . '<cac:TaxTotal>' . $money('TaxAmount', $taxTotal) . $subtotals . '</cac:TaxTotal>'
        . ($foreign ? '<cac:TaxTotal><cbc:TaxAmount currencyID="RON">' . money(bcmul($taxTotal, (string) $invoice['rate'], 8)) . '</cbc:TaxAmount></cac:TaxTotal>' : '')
        . '<cac:LegalMonetaryTotal>' . $money('LineExtensionAmount', $lineTotal) . $money('TaxExclusiveAmount', $lineTotal)
        . $money('TaxInclusiveAmount', $total) . $money('PayableAmount', $total) . '</cac:LegalMonetaryTotal>'
        . $lines . '</Invoice>';
    return $xml;
}

function efUpdateInvoice(PDO $db, string $id, array $changes): array
{
    $db->beginTransaction();
    try {
        $existing = record($db, $id);
        $values = array_diff_key($existing, array_flip(['id', 'kind', 'revision']));
        $values['efactura'] = $changes + ($existing['efactura'] ?? []);
        $saved = writeRecord($db, 'invoices', $values, $existing);
        $db->commit();
        return $saved;
    } catch (Throwable $error) {
        $db->rollBack();
        throw $error;
    }
}

function efUpload(PDO $db, string $id): array
{
    $invoice = record($db, $id);
    if ($invoice['kind'] !== 'invoices') {
        throw new DomainException('Alege o factură.');
    }
    $state = $invoice['efactura']['status'] ?? '';
    if (in_array($state, ['În prelucrare', 'Validată'], true)) {
        throw new DomainException('Factura a fost deja transmisă (' . $state . ').');
    }
    $xml = efUbl($db, $invoice);
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $country = strtoupper((string) (($invoice['client_snapshot']['country'] ?? '') ?: 'RO'));
    $query = ['standard' => 'UBL', 'cif' => efCif($invoice['issuer'] ?? $profile)];
    if ($country !== 'RO') {
        $query['extern'] = 'DA';
    }
    [$status, $body] = efCall($db, 'POST', '/upload?' . http_build_query($query), $xml, ['Content-Type: text/plain']);
    if (!preg_match('/index_incarcare="(\d+)"/', $body, $match)) {
        $errors = efXmlErrors($body) ?: ['Răspuns neașteptat de la ANAF (' . $status . ').'];
        efUpdateInvoice($db, $id, ['status' => 'Eroare', 'message' => mb_substr(implode(' ', $errors), 0, 2000), 'checked_at' => date(DATE_ATOM)]);
        throw new DomainException('ANAF a respins încărcarea: ' . mb_substr(implode(' ', $errors), 0, 500));
    }
    return efUpdateInvoice($db, $id, ['status' => 'În prelucrare', 'index' => $match[1], 'env' => efConfig($db)['env'],
        'uploaded_at' => date(DATE_ATOM), 'checked_at' => '', 'download_id' => '', 'message' => '']);
}

function efCheck(PDO $db, string $id): array
{
    $invoice = record($db, $id);
    $index = (string) ($invoice['efactura']['index'] ?? '');
    if ($index === '') {
        throw new DomainException('Factura nu a fost încă transmisă.');
    }
    [, $body] = efCall($db, 'GET', '/stareMesaj?' . http_build_query(['id_incarcare' => $index]));
    if (!preg_match('/stare="([^"]+)"/', $body, $match)) {
        throw new DomainException('ANAF nu a returnat starea: ' . mb_substr(implode(' ', efXmlErrors($body)) ?: 'răspuns necunoscut', 0, 400));
    }
    $download = preg_match('/id_descarcare="(\d+)"/', $body, $found) ? $found[1] : '';
    $changes = ['checked_at' => date(DATE_ATOM), 'download_id' => $download];
    $changes['status'] = match ($match[1]) {
        'ok' => 'Validată',
        'nok' => 'Respinsă',
        'in prelucrare' => 'În prelucrare',
        default => 'Eroare',
    };
    $changes['message'] = $match[1] === 'XML cu erori nepreluat de sistem' ? 'XML cu erori nepreluat de sistem. Verifică datele și transmite din nou.' : '';
    if ($changes['status'] === 'Respinsă' && $download !== '') {
        try {
            $zip = efDownload($db, $download);
            $changes['message'] = mb_substr(implode(' ', efZipErrors($zip)), 0, 2000);
        } catch (DomainException) {
        }
    }
    return efUpdateInvoice($db, $id, $changes);
}

function efDir(): string
{
    $dir = DATA . '/efactura';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new DomainException('Directorul pentru e-Factura nu poate fi creat.');
    }
    return $dir;
}

function efDownload(PDO $db, string $id): string
{
    if (!preg_match('/^\d{1,30}$/D', $id)) {
        throw new DomainException('Identificatorul de descărcare este invalid.');
    }
    $path = efDir() . '/' . $id . '.zip';
    if (is_file($path)) {
        return $path;
    }
    [$status, $body, $type] = efCall($db, 'GET', '/descarcare?' . http_build_query(['id' => $id]));
    if ($status !== 200 || !str_starts_with($body, "PK")) {
        $message = json_decode($body, true)['eroare'] ?? '';
        throw new DomainException($message !== '' ? 'ANAF: ' . mb_substr($message, 0, 300) : 'Fișierul nu poate fi descărcat de la ANAF.');
    }
    $temp = tempnam(efDir(), 'dl-');
    file_put_contents($temp, $body);
    chmod($temp, 0600);
    rename($temp, $path);
    return $path;
}

function efZipXml(string $zipPath): string
{
    if (!class_exists(ZipArchive::class)) {
        throw new DomainException('Extensia PHP zip nu este activă pe server. Descarcă arhiva ZIP.');
    }
    $zip = new ZipArchive();
    if ($zip->open($zipPath) !== true) {
        throw new DomainException('Arhiva ANAF nu poate fi deschisă.');
    }
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = (string) $zip->getNameIndex($i);
        if (str_ends_with(strtolower($name), '.xml') && !str_starts_with(strtolower(basename($name)), 'semnatura')) {
            $xml = (string) $zip->getFromIndex($i);
            $zip->close();
            return $xml;
        }
    }
    $zip->close();
    throw new DomainException('Arhiva nu conține factura XML.');
}

function efZipErrors(string $zipPath): array
{
    return efXmlErrors(efZipXml($zipPath)) ?: ['Factura a fost respinsă. Deschide arhiva ANAF pentru detalii.'];
}

function efSummary(string $xml): array
{
    // Compare with false: an element whose children all have a namespace prefix (cbc:, cac:) casts to false.
    $doc = @simplexml_load_string($xml, SimpleXMLElement::class, LIBXML_NONET);
    if ($doc === false) {
        return [];
    }
    $first = static function (string $path) use ($doc): string {
        $found = $doc->xpath($path);
        return $found ? trim((string) $found[0]) : '';
    };
    return array_filter([
        'number' => $first('/*/*[local-name()="ID"]'),
        'date' => $first('/*/*[local-name()="IssueDate"]'),
        'due' => $first('/*/*[local-name()="DueDate"]'),
        'currency' => $first('/*/*[local-name()="DocumentCurrencyCode"]'),
        'supplier' => $first('//*[local-name()="AccountingSupplierParty"]//*[local-name()="RegistrationName"]'),
        'supplier_cif' => $first('//*[local-name()="AccountingSupplierParty"]//*[local-name()="PartyTaxScheme"]/*[local-name()="CompanyID"]')
            ?: $first('//*[local-name()="AccountingSupplierParty"]//*[local-name()="PartyLegalEntity"]/*[local-name()="CompanyID"]'),
        'supplier_country' => $first('//*[local-name()="AccountingSupplierParty"]//*[local-name()="PostalAddress"]/*[local-name()="Country"]/*[local-name()="IdentificationCode"]'),
        'supplier_address' => implode(', ', array_filter([
            $first('//*[local-name()="AccountingSupplierParty"]//*[local-name()="PostalAddress"]/*[local-name()="StreetName"]'),
            $first('//*[local-name()="AccountingSupplierParty"]//*[local-name()="PostalAddress"]/*[local-name()="CityName"]'),
        ])),
        'customer' => $first('//*[local-name()="AccountingCustomerParty"]//*[local-name()="RegistrationName"]'),
        // The invoice total with VAT. PayableAmount is what is still owed: 0.00 for an invoice paid on the spot (PrepaidAmount).
        'total' => $first('//*[local-name()="LegalMonetaryTotal"]/*[local-name()="TaxInclusiveAmount"]')
            ?: $first('//*[local-name()="LegalMonetaryTotal"]/*[local-name()="PayableAmount"]'),
        'paid' => $first('//*[local-name()="LegalMonetaryTotal"]/*[local-name()="PrepaidAmount"]'),
        'v' => (string) EF_SUMMARY_VERSION,
    ], static fn(string $value): bool => $value !== '');
}

function efPdf(PDO $db, string $id): string
{
    $xml = efZipXml(efDownload($db, $id));
    if (!str_contains($xml, 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2')) {
        throw new DomainException('Mesajul nu conține o factură. Descarcă arhiva ZIP.');
    }
    [$status, $body] = efHttp('POST', EF_TRANSFORM, ['Content-Type: text/plain'], $xml, 60);
    if ($status !== 200 || !str_starts_with($body, '%PDF')) {
        throw new DomainException('ANAF nu a putut genera PDF-ul. Descarcă arhiva ZIP.');
    }
    return $body;
}

function efSync(PDO $db): array
{
    efSchema($db);
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $cif = efCif($profile);
    $checked = 0;
    foreach (records($db, 'invoices') as $invoice) {
        if (($invoice['efactura']['status'] ?? '') === 'În prelucrare') {
            efCheck($db, $invoice['id']);
            $checked++;
        }
    }
    [, $body] = efCall($db, 'GET', '/listaMesajeFactura?' . http_build_query(['zile' => 60, 'cif' => $cif]));
    $result = json_decode($body, true);
    if (!is_array($result)) {
        throw new DomainException('Lista de mesaje ANAF nu poate fi citită.');
    }
    if (isset($result['eroare']) && !str_contains(lookupText((string) $result['eroare']), 'nu exista mesaje')) {
        throw new DomainException('ANAF: ' . mb_substr((string) $result['eroare'], 0, 300));
    }
    $added = 0;
    foreach ($result['mesaje'] ?? [] as $message) {
        $id = (string) ($message['id'] ?? '');
        if (!preg_match('/^\d{1,30}$/D', $id) || query($db, 'SELECT 1 FROM efactura_messages WHERE id = ?', [$id])->fetchColumn()) {
            continue;
        }
        $summary = [];
        if (($message['tip'] ?? '') === 'FACTURA PRIMITA') {
            try {
                $summary = efSummary(efZipXml(efDownload($db, $id)));
            } catch (DomainException) {
            }
        }
        query($db, 'INSERT INTO efactura_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
            $id, mb_substr((string) ($message['cif'] ?? ''), 0, 20), mb_substr((string) ($message['tip'] ?? ''), 0, 60),
            mb_substr((string) ($message['data_creare'] ?? ''), 0, 20), mb_substr((string) ($message['id_solicitare'] ?? ''), 0, 40),
            mb_substr((string) ($message['detalii'] ?? ''), 0, 2000), json($summary), date(DATE_ATOM),
        ]);
        $added++;
    }
    // Received invoices whose XML could not be read at the first sync (download error, missing zip extension): try again.
    $missing = query($db, "SELECT id FROM efactura_messages WHERE type = 'FACTURA PRIMITA' AND summary IN ('[]', '{}', '') ORDER BY created DESC LIMIT 20")->fetchAll();
    foreach ($missing as $row) {
        try {
            $summary = efSummary(efZipXml(efDownload($db, (string) $row['id'])));
        } catch (DomainException) {
            continue;
        }
        if ($summary) {
            query($db, 'UPDATE efactura_messages SET summary = ? WHERE id = ?', [json($summary), $row['id']]);
        }
    }
    efRefreshSummaries($db);
    $config = efConfig($db);
    $config['last_sync'] = date(DATE_ATOM);
    $config['last_error'] = '';
    efStore($db, $config);
    return ['added' => $added, 'checked' => $checked];
}

// Summaries saved by an older reader (e.g. total 0.00 for an invoice paid on the spot) are read again
// from the ZIP kept on the server; nothing is downloaded, so ANAF's 60-day limit does not matter.
function efRefreshSummaries(PDO $db): void
{
    $stale = query($db, "SELECT id, summary FROM efactura_messages WHERE type = 'FACTURA PRIMITA' AND summary NOT IN ('[]', '{}', '') AND summary NOT LIKE ?",
        ['%"v":"' . EF_SUMMARY_VERSION . '"%'])->fetchAll();
    foreach ($stale as $row) {
        $path = efDir() . '/' . $row['id'] . '.zip';
        if (!preg_match('/^\d{1,30}$/D', (string) $row['id']) || !is_file($path)) {
            continue;
        }
        try {
            $summary = efSummary(efZipXml($path));
        } catch (DomainException) {
            continue;
        }
        if ($summary) {
            query($db, 'UPDATE efactura_messages SET summary = ? WHERE id = ?', [json($summary + (json_decode((string) $row['summary'], true) ?: [])), $row['id']]);
        }
    }
}

// Prefill for a new purchase from a received invoice. Reads the XML now if the sync could not, picks the supplier
// with the same CUI or creates it from the invoice, and uses the supplier's saved text as the explanation.
// Returns the query string for the purchase form.
function efPurchasePrefill(PDO $db, string $id): array
{
    efSchema($db);
    $message = query($db, 'SELECT * FROM efactura_messages WHERE id = ?', [$id])->fetch();
    if (!$message || $message['type'] !== 'FACTURA PRIMITA') {
        throw new DomainException('Mesajul nu este o factură primită.');
    }
    $summary = json_decode($message['summary'] ?: '{}', true) ?: [];
    if (empty($summary['number']) || empty($summary['total']) || (int) ($summary['v'] ?? 0) < EF_SUMMARY_VERSION) {
        try {
            $summary = efSummary(efZipXml(efDownload($db, $id))) + $summary;
            query($db, 'UPDATE efactura_messages SET summary = ? WHERE id = ?', [json($summary), $id]);
        } catch (DomainException) {
            // keep what the SPV message says; the form stays editable
        }
    }
    $cif = efDigits((string) ($summary['supplier_cif'] ?? $message['cif']));
    $supplier = null;
    foreach ($cif !== '' ? records($db, 'suppliers') : [] as $row) {
        if (efDigits((string) ($row['taxid'] ?? '')) === $cif) {
            $supplier = $row;
            break;
        }
    }
    if (!$supplier && ($summary['supplier'] ?? '') !== '') {
        $country = strtoupper((string) ($summary['supplier_country'] ?? '')) ?: 'RO';
        $taxid = (string) ($summary['supplier_cif'] ?? $message['cif']);
        $supplier = saveStandard($db, 'suppliers', ['title' => mb_substr((string) $summary['supplier'], 0, 300),
            'taxid' => $country === 'RO' ? $taxid : mb_substr($taxid, 0, 40), 'country' => $country,
            'address' => mb_substr((string) ($summary['supplier_address'] ?? ''), 0, 500)], null);
    }
    $note = trim((string) ($supplier['note'] ?? ''));
    $created = (string) $message['created'];
    return array_filter(['page' => 'purchases', 'id' => 'new',
        'title' => $note !== '' ? $note : 'Factură ' . ($summary['supplier'] ?? 'CIF ' . $message['cif']) . (isset($summary['number']) ? ' ' . $summary['number'] : ''),
        'supplier' => (string) ($supplier['id'] ?? ''), 'date' => $summary['date'] ?? (preg_match('/^\d{8}/', $created) ? substr($created, 0, 4) . '-' . substr($created, 4, 2) . '-' . substr($created, 6, 2) : ''),
        'reference' => $summary['number'] ?? '', 'amount' => $summary['total'] ?? '', 'currency' => $summary['currency'] ?? 'RON', 'efactura_message' => $id,
        'category' => (string) ($supplier['category'] ?? ''), 'deductible' => (string) ($supplier['deductible'] ?? '')],
        static fn(string $value): bool => $value !== '');
}

// Attaches the received invoice to a purchase: ANAF's PDF, or the original ZIP when ANAF cannot render it.
// $pdf renders the PDF (efPdf by default; replaceable in tests). Returns the updated purchase.
function efAttachToPurchase(PDO $db, string $purchaseId, string $messageId, ?callable $pdf = null): array
{
    $purchase = record($db, $purchaseId);
    if ($purchase['kind'] !== 'purchases') {
        throw new DomainException('Alege o achiziție.');
    }
    $summary = json_decode((string) query($db, 'SELECT summary FROM efactura_messages WHERE id = ? AND type = ?', [$messageId, 'FACTURA PRIMITA'])->fetchColumn() ?: '', true);
    if (!is_array($summary)) {
        throw new DomainException('Mesajul nu este o factură primită.');
    }
    $name = 'efactura-' . preg_replace('/[^A-Za-z0-9-]+/', '-', (string) ($summary['number'] ?? $messageId));
    try {
        [$content, $file, $mime] = [($pdf ?? 'efPdf')($db, $messageId), $name . '.pdf', 'application/pdf'];
    } catch (DomainException) {
        [$content, $file, $mime] = [(string) file_get_contents(efDownload($db, $messageId)), $name . '.zip', 'application/zip'];
    }
    $dir = DATA . '/attachments';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new DomainException('Spațiul pentru documente nu este disponibil.');
    }
    $fileId = bin2hex(random_bytes(16));
    file_put_contents($dir . '/' . $fileId, $content);
    chmod($dir . '/' . $fileId, 0600);
    $values = array_diff_key($purchase, array_flip(['id', 'kind', 'revision']));
    $values['attachments'][] = ['id' => $fileId, 'name' => $file, 'mime' => $mime];
    $values['efactura_message'] = $messageId;
    return writeRecord($db, 'purchases', $values, $purchase);
}
