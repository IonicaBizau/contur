<?php
declare(strict_types=1);

// Purchase prefill from a received e-Factura invoice, also when the sync could not read the XML.
$storage = sys_get_temp_dir() . '/contur-test-' . bin2hex(random_bytes(4));
mkdir($storage . '/efactura', 0700, true);
putenv('PFA_STORAGE=' . $storage);
require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
efSchema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA'])]);
$supplier = saveStandard($db, 'suppliers', ['title' => 'Furnizor SRL', 'taxid' => 'RO 123456'], null);

$xml = '<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">'
    . '<cbc:ID>FS-77</cbc:ID><cbc:IssueDate>2026-12-03</cbc:IssueDate><cbc:DocumentCurrencyCode>RON</cbc:DocumentCurrencyCode>'
    . '<cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>RO123456</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>Furnizor SRL</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>'
    . '<cac:LegalMonetaryTotal><cbc:TaxInclusiveAmount currencyID="RON">238.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="RON">238.00</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>';
$zip = new ZipArchive();
$zip->open($storage . '/efactura/555.zip', ZipArchive::CREATE);
$zip->addFromString('555.xml', $xml);
$zip->addFromString('semnatura_555.xml', '<Signature/>');
$zip->close();

// Summary empty: the sync failed to read it. The prefill reads the ZIP now and saves the summary.
query($db, 'INSERT INTO efactura_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ['555', '123456', 'FACTURA PRIMITA', '202612031015', '', 'Factura cu id_incarcare=1', '[]', date(DATE_ATOM)]);
$query = efPurchasePrefill($db, '555');
$expected = ['page' => 'purchases', 'id' => 'new', 'title' => 'Factură Furnizor SRL FS-77', 'supplier' => $supplier['id'], 'date' => '2026-12-03', 'reference' => 'FS-77', 'amount' => '238.00', 'currency' => 'RON', 'efactura_message' => '555'];
if ($query !== $expected) $fail('Precompletare: ' . json_encode($query));
$saved = json_decode((string) query($db, 'SELECT summary FROM efactura_messages WHERE id = ?', ['555'])->fetchColumn(), true);
if (($saved['total'] ?? '') !== '238.00') $fail('Rezumatul nu a fost salvat.');

// Unknown supplier: created from the invoice (name, CUI, country, address).
$xml2 = str_replace(['FS-77', 'RO123456', 'Furnizor SRL', '</cac:PartyTaxScheme>'], ['NF-1', 'RO777', 'Nou Furnizor SRL',
    '</cac:PartyTaxScheme><cac:PostalAddress><cbc:StreetName>Str. Lungă 5</cbc:StreetName><cbc:CityName>Cluj-Napoca</cbc:CityName><cac:Country><cbc:IdentificationCode>RO</cbc:IdentificationCode></cac:Country></cac:PostalAddress>'], $xml);
$zip = new ZipArchive();
$zip->open($storage . '/efactura/557.zip', ZipArchive::CREATE);
$zip->addFromString('557.xml', $xml2);
$zip->close();
query($db, 'INSERT INTO efactura_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ['557', '777', 'FACTURA PRIMITA', '202612051000', '', '', '[]', date(DATE_ATOM)]);
$query = efPurchasePrefill($db, '557');
$created = array_values(array_filter(records($db, 'suppliers'), static fn(array $row): bool => $row['title'] === 'Nou Furnizor SRL'));
if (count($created) !== 1 || $created[0]['taxid'] !== 'RO777' || $created[0]['country'] !== 'RO' || $created[0]['address'] !== 'Str. Lungă 5, Cluj-Napoca') $fail('Furnizor creat: ' . json_encode($created));
if (($query['supplier'] ?? '') !== $created[0]['id'] || ($query['amount'] ?? '') !== '238.00') $fail('Precompletare furnizor nou: ' . json_encode($query));
efPurchasePrefill($db, '557');
if (count(array_filter(records($db, 'suppliers'), static fn(array $row): bool => $row['title'] === 'Nou Furnizor SRL')) !== 1) $fail('Furnizorul nu trebuie creat de două ori.');

// "Save the explanation at the supplier": the next purchase from it uses that text.
$purchase = saveStandard($db, 'purchases', ['title' => 'Găzduire web', 'supplier' => $created[0]['id'], 'date' => '2026-12-05', 'amount' => '238.00', 'currency' => 'RON', 'save_note' => '1'], null);
if (record($db, $created[0]['id'])['note'] !== 'Găzduire web') $fail('Explicația nu a fost salvată la furnizor.');
if (efPurchasePrefill($db, '557')['title'] !== 'Găzduire web') $fail('Explicația salvată nu este folosită.');
saveStandard($db, 'purchases', ['title' => 'Altceva', 'supplier' => $created[0]['id'], 'date' => '2026-12-06', 'amount' => '1.00', 'currency' => 'RON'], null);
if (record($db, $created[0]['id'])['note'] !== 'Găzduire web') $fail('Fără bifă, explicația furnizorului rămâne.');

// Saving the purchase attaches ANAF's PDF; when ANAF cannot render it, the original ZIP.
$withPdf = efAttachToPurchase($db, $purchase['id'], '557', static fn(): string => '%PDF-1.4 test');
$file = $withPdf['attachments'][0] ?? [];
if (($file['name'] ?? '') !== 'efactura-NF-1.pdf' || $file['mime'] !== 'application/pdf' || file_get_contents($storage . '/attachments/' . $file['id']) !== '%PDF-1.4 test'
    || ($withPdf['efactura_message'] ?? '') !== '557') $fail('PDF atașat: ' . json_encode($withPdf['attachments'] ?? []));
$withZip = efAttachToPurchase($db, $purchase['id'], '557', static fn(): string => throw new DomainException('ANAF indisponibil'));
$file = $withZip['attachments'][1] ?? [];
if (($file['name'] ?? '') !== 'efactura-NF-1.zip' || !str_starts_with((string) file_get_contents($storage . '/attachments/' . $file['id']), 'PK')) $fail('ZIP de rezervă: ' . json_encode($withZip['attachments']));
$edited = saveStandard($db, 'purchases', ['title' => 'Găzduire web', 'supplier' => $created[0]['id'], 'date' => '2026-12-05', 'amount' => '238.00', 'currency' => 'RON'], record($db, $purchase['id']));
if (count($edited['attachments']) !== 2 || ($edited['efactura_message'] ?? '') !== '557') $fail('Editarea păstrează atașamentele și legătura cu e-Factura.');

// Paid on the spot (shop receipt invoice): PayableAmount is 0.00, the total is TaxInclusiveAmount.
$xml3 = str_replace(['FS-77', '<cbc:PayableAmount currencyID="RON">238.00</cbc:PayableAmount>'], ['BHPNT/ 506676',
    '<cbc:PrepaidAmount currencyID="RON">238.00</cbc:PrepaidAmount><cbc:PayableAmount currencyID="RON">0.00</cbc:PayableAmount>'], $xml);
$summary = efSummary($xml3);
if (($summary['total'] ?? '') !== '238.00' || ($summary['paid'] ?? '') !== '238.00' || ($summary['number'] ?? '') !== 'BHPNT/ 506676') $fail('Factură plătită: ' . json_encode($summary));
// A summary saved by the old reader (total 0.00, no version) is read again from the ZIP: at prefill and when listing.
$zip = new ZipArchive();
$zip->open($storage . '/efactura/558.zip', ZipArchive::CREATE);
$zip->addFromString('558.xml', $xml3);
$zip->close();
$old = json(['number' => 'BHPNT/ 506676', 'supplier' => 'Furnizor SRL', 'supplier_country' => 'RO', 'total' => '0.00', 'currency' => 'RON']);
query($db, 'INSERT INTO efactura_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ['558', '123456', 'FACTURA PRIMITA', '202612181000', '', '', $old, date(DATE_ATOM)]);
if ((efPurchasePrefill($db, '558')['amount'] ?? '') !== '238.00') $fail('Precompletarea folosește totalul vechi.');
query($db, 'UPDATE efactura_messages SET summary = ? WHERE id = ?', [$old, '558']);
$listed = array_values(array_filter(efMessages($db), static fn(array $row): bool => $row['id'] === '558'));
if (($listed[0]['summary']['total'] ?? '') !== '238.00') $fail('Lista păstrează totalul vechi: ' . json_encode($listed));

// No XML at all (download impossible offline): still a usable form with the CIF and date of the message.
query($db, 'INSERT INTO efactura_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ['556', '999', 'FACTURA PRIMITA', '202612041200', '', '', '[]', date(DATE_ATOM)]);
$query = efPurchasePrefill($db, '556');
if (($query['title'] ?? '') !== 'Factură CIF 999' || ($query['date'] ?? '') !== '2026-12-04' || isset($query['amount']) || isset($query['supplier'])) $fail('Fără XML: ' . json_encode($query));
if (count(records($db, 'suppliers')) !== 2) $fail('Fără numele furnizorului nu se creează furnizor.');
try { efPurchasePrefill($db, 'nu-exista'); $fail('Mesaj inexistent acceptat.'); } catch (DomainException) {}
foreach (['efactura', 'attachments'] as $dir) {
    array_map('unlink', glob($storage . '/' . $dir . '/*'));
    @rmdir($storage . '/' . $dir);
}
rmdir($storage);
echo "e-Factura purchase prefill tests passed.\n";
