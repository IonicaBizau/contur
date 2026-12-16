<?php
declare(strict_types=1);

// Purchases and their payments: "paid" records the payment, payments inherit the category and deductible share,
// and the supplier remembers them for the next purchase.
require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Test PFA'])]);
$payments = static fn(string $purchase): array => array_values(array_filter(records($db, 'transactions'), static fn(array $row): bool => ($row['purchase'] ?? '') === $purchase));

// A receipt for fuel, paid in cash: the payment is created with the purchase's category and 50%.
$supplier = saveStandard($db, 'suppliers', ['title' => 'OMV Petrom'], null);
$fuel = saveStandard($db, 'purchases', ['title' => 'Carburant', 'supplier' => $supplier['id'], 'date' => '2026-12-05', 'amount' => '250', 'currency' => 'RON',
    'category' => 'Combustibil', 'deductible' => '50', 'paid' => '1', 'pay_date' => '2026-12-05', 'pay_method' => 'Numerar', 'save_note' => '1'], null);
$paid = $payments($fuel['id']);
if (count($paid) !== 1) $fail('Bifa „Am plătit-o” trebuia să creeze o plată.');
[$payment] = $paid;
if ($payment['type'] !== 'Plată' || $payment['method'] !== 'Numerar' || $payment['amount'] !== '250.00' || $payment['category'] !== 'Combustibil'
    || $payment['deductible'] !== '50.00' || $payment['date'] !== '2026-12-05' || $payment['ron'] !== '250.00') $fail('Plata creată: ' . json_encode($payment));
if (summary(records($db), '2026')['deductible'] !== '125.00') $fail('Cheltuiala deductibilă: ' . summary(records($db), '2026')['deductible']);

// Saving again with the box ticked does not pay twice.
saveStandard($db, 'purchases', ['title' => 'Carburant', 'date' => '2026-12-05', 'amount' => '250', 'currency' => 'RON', 'category' => 'Combustibil', 'deductible' => '50', 'paid' => '1'], record($db, $fuel['id']));
if (count($payments($fuel['id'])) !== 1) $fail('Plata nu trebuie dublată.');

// The supplier remembers the explanation, category and share.
$remembered = record($db, $supplier['id']);
if ($remembered['note'] !== 'Carburant' || $remembered['category'] !== 'Combustibil' || $remembered['deductible'] !== '50.00') $fail('Furnizorul: ' . json_encode($remembered));

// Without the box: no payment, no expense. Paid later in EUR from the transaction form: category and share come from the purchase.
$laptop = saveStandard($db, 'purchases', ['title' => 'Licență IDE', 'date' => '2026-12-01', 'amount' => '100', 'currency' => 'EUR', 'rate' => '5', 'category' => 'Software și abonamente', 'deductible' => '100'], null);
if ($payments($laptop['id'])) $fail('Fără bifă nu se creează plată.');
$later = saveStandard($db, 'transactions', ['title' => 'Card JetBrains', 'date' => '2026-12-10', 'type' => 'Plată', 'amount' => '100', 'currency' => 'EUR', 'rate' => '5.1',
    'method' => 'Bancă', 'purchase' => $laptop['id']], null);
if ($later['category'] !== 'Software și abonamente' || $later['deductible'] !== '100.00' || $later['ron'] !== '510.00') $fail('Plata ulterioară: ' . json_encode($later));
$own = saveStandard($db, 'transactions', ['title' => 'Parțial personal', 'date' => '2026-12-10', 'type' => 'Plată', 'amount' => '1', 'currency' => 'EUR', 'rate' => '5',
    'method' => 'Bancă', 'purchase' => $laptop['id'], 'category' => 'Altceva', 'deductible' => '20'], null);
if ($own['category'] !== 'Altceva' || $own['deductible'] !== '20.00') $fail('Valorile alese pe plată au prioritate.');

// Only payments can be linked; the purchase must exist.
try { saveStandard($db, 'transactions', ['title' => 'X', 'date' => '2026-12-10', 'type' => 'Încasare', 'amount' => '1', 'currency' => 'RON', 'method' => 'Bancă', 'purchase' => $laptop['id']], null); $fail('Încasare legată de achiziție.'); } catch (DomainException) {}
try { saveStandard($db, 'transactions', ['title' => 'X', 'date' => '2026-12-10', 'type' => 'Plată', 'amount' => '1', 'currency' => 'RON', 'method' => 'Bancă', 'purchase' => 'lipsa'], null); $fail('Achiziție inexistentă acceptată.'); } catch (DomainException) {}
try { saveStandard($db, 'purchases', ['title' => 'X', 'date' => '2026-12-10', 'amount' => '1', 'currency' => 'RON', 'deductible' => '150'], null); $fail('Procent peste 100 acceptat.'); } catch (DomainException) {}

// A payment whose purchase was deleted can still be edited; the link is dropped.
query($db, 'DELETE FROM records WHERE id = ?', [$laptop['id']]);
$edited = saveStandard($db, 'transactions', ['title' => 'Card JetBrains', 'date' => '2026-12-10', 'type' => 'Plată', 'amount' => '100', 'currency' => 'EUR', 'rate' => '5.1',
    'method' => 'Bancă', 'purchase' => $later['purchase'], 'category' => 'Software și abonamente', 'deductible' => '100'], record($db, $later['id']));
if ($edited['purchase'] !== '') $fail('Legătura cu achiziția ștearsă trebuia eliminată.');

// Purchases can be searched in the payment form.
$options = lookupOptions($db, 'purchases', 'carb');
if (count($options) !== 1 || $options[0]['id'] !== $fuel['id'] || !str_contains($options[0]['detail'], '250.00 RON')) $fail('Căutare achiziții: ' . json_encode($options));
echo "Purchase payment tests passed.\n";
