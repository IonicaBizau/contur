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

$vies = parseVies(['isValid' => true, 'name' => 'EXAMPLE  GMBH', 'address' => "MUSTERSTR. 1\n10115 BERLIN", 'vatNumber' => '123456789'], 'DE');
if ($vies !== ['valid' => true, 'title' => 'EXAMPLE GMBH', 'address' => 'MUSTERSTR. 1 10115 BERLIN', 'country' => 'DE', 'taxid' => 'DE123456789', 'type' => 'Firmă', 'source' => 'VIES']) $fail('VIES: ' . json_encode($vies));
$hidden = parseVies(['isValid' => true, 'name' => '---', 'address' => '---', 'vatNumber' => '999'], 'GR');
if ($hidden['title'] !== '' || $hidden['taxid'] !== 'EL999') $fail('VIES fără date / Grecia.');
if (parseVies(['isValid' => false, 'vatNumber' => '1'], 'FR')['valid'] !== false) $fail('VIES invalid.');
if (parseVies(['error' => 'MS_UNAVAILABLE'], 'FR') !== null) $fail('VIES indisponibil.');
if (parseVies(['isValid' => false, 'userError' => 'MS_UNAVAILABLE', 'vatNumber' => '1'], 'FR') !== null) $fail('MS_UNAVAILABLE nu înseamnă cod invalid.');
if (parseVies(['isValid' => false, 'userError' => 'INVALID', 'vatNumber' => '1'], 'FR')['valid'] !== false) $fail('INVALID rămâne invalid.');
echo "Company lookup tests passed.\n";
