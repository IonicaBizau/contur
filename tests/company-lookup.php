<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
// Synthetic answers with the structure of ANAF PlatitorTvaRest v9 and VIES REST.
$anaf = ['found' => [[
    'date_generale' => ['cui' => 12345678, 'denumire' => 'EXEMPLU DIGITAL SRL', 'adresa' => 'MUNICIPIUL BUCUREŞTI, SECTOR 3, STR. EXEMPLU, NR.5', 'nrRegCom' => 'J40/1/2020', 'statusRO_e_Factura' => true],
    'inregistrare_scop_Tva' => ['scpTVA' => true],
    'stare_inactiv' => ['statusInactivi' => false],
    'adresa_sediu_social' => ['sdenumire_Localitate' => 'Sector 3 Mun. Bucureşti', 'sdenumire_Strada' => 'Str. Exemplu', 'snumar_Strada' => '5', 'scod_JudetAuto' => 'B', 'sdetalii_Adresa' => 'Bl. A, Ap. 2'],
]], 'notFound' => []];
$company = parseAnafCompany($anaf);
$expected = ['title' => 'EXEMPLU DIGITAL SRL', 'taxid' => '12345678', 'registration' => 'J40/1/2020', 'address' => 'Str. Exemplu nr. 5 Bl. A, Ap. 2', 'city' => 'Sector 3',
    'county' => 'B', 'country' => 'RO', 'type' => 'Firmă', 'vat' => true, 'inactive' => false, 'efactura' => true, 'source' => 'ANAF'];
if ($company !== $expected) $fail('ANAF: ' . json_encode($company, JSON_UNESCAPED_UNICODE));
$cluj = $anaf;
$cluj['found'][0]['adresa_sediu_social'] = ['sdenumire_Localitate' => 'Mun. Cluj-Napoca', 'sdenumire_Strada' => 'Str. Memorandumului', 'snumar_Strada' => '1', 'scod_JudetAuto' => 'CJ'];
$cluj['found'][0]['stare_inactiv']['statusInactivi'] = true;
$cluj['found'][0]['date_generale']['denumire'] = 'FIRMĂ CU ŞI ŢĂ SRL';
$other = parseAnafCompany($cluj);
if ($other['city'] !== 'Mun. Cluj-Napoca' || $other['county'] !== 'CJ' || !$other['inactive'] || $other['title'] !== 'FIRMĂ CU ȘI ȚĂ SRL') $fail('ANAF Cluj: ' . json_encode($other, JSON_UNESCAPED_UNICODE));
if (parseAnafCompany(['found' => [], 'notFound' => [99]]) !== null) $fail('CUI inexistent.');

// VIES check-vat-number (official answer shape, as returned on 2026-12-22).
$vies = parseViesCheck(['countryCode' => 'LT', 'vatNumber' => '100014934011', 'requestDate' => '2026-12-22T04:59:34.428Z', 'valid' => true, 'requestIdentifier' => 'WAPIAAAAW1',
    'name' => 'UAB  "Data troops"', 'address' => "Švitrigailos g. 32,\nVilniaus m.", 'traderName' => '---']);
if ($vies !== ['valid' => true, 'request_date' => '2026-12-22T04:59:34.428Z', 'request_id' => 'WAPIAAAAW1', 'name' => 'UAB "Data troops"', 'address' => 'Švitrigailos g. 32, Vilniaus m.', 'code' => 'LT100014934011']) $fail('VIES: ' . json_encode($vies, JSON_UNESCAPED_UNICODE));
$hidden = parseViesCheck(['countryCode' => 'EL', 'vatNumber' => '999', 'valid' => false, 'requestIdentifier' => '', 'name' => '---', 'address' => '---']);
if ($hidden['valid'] !== false || $hidden['name'] !== '' || $hidden['request_id'] !== '' || $hidden['code'] !== 'EL999') $fail('VIES invalid / fără date.');
try { parseViesCheck(['actionSucceed' => false, 'errorWrappers' => [['error' => 'MS_UNAVAILABLE']]]); $fail('O eroare VIES nu înseamnă cod invalid.'); }
catch (DomainException $error) { if (!str_contains($error->getMessage(), 'MS_UNAVAILABLE')) $fail('Mesajul erorii VIES: ' . $error->getMessage()); }
if (euVatCode('100014934011', 'LT') !== 'LT100014934011' || euVatCode('lt 1000-1493-4011', 'LT') !== 'LT100014934011' || euVatCode('123', 'GR') !== 'EL123') $fail('Prefixul codului TVA UE.');
if (euCountry('GB') || euCountry('RO') || !euCountry('LT') || euCountry('US')) $fail('GB și RO nu sunt „alt stat UE”.');
echo "Company lookup tests passed.\n";
