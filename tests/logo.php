<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';

$db = db(['dsn' => 'sqlite::memory:']);
schema($db);
$fail = static function (string $message): never { fwrite(STDERR, $message . "\n"); exit(1); };
$rejects = static function (array $input, string $message) use ($db, $fail): void {
    try { saveLogo($db, $input); } catch (DomainException) { return; }
    $fail($message);
};

if (logoSettings($db) !== ['mode' => 'initial', 'image' => '']) $fail('Implicit trebuie să fie inițiala.');
$png = 'data:image/png;base64,' . base64_encode(base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='));
$rejects(['mode' => 'image'], 'Modul imagine fără imagine trebuie respins.');
$rejects(['mode' => 'bogus'], 'Mod necunoscut.');
$rejects(['mode' => 'image', 'image' => 'data:image/svg+xml;base64,' . base64_encode('<svg onload="alert(1)"/>')], 'SVG nu se acceptă direct.');
$rejects(['mode' => 'image', 'image' => 'data:image/png;base64,' . base64_encode('not a png')], 'Conținut fals.');
$rejects(['mode' => 'image', 'image' => 'data:image/jpeg;base64,' . substr($png, 22)], 'Tipul declarat trebuie să corespundă.');
$rejects(['mode' => 'image', 'image' => 'data:image/png;base64,' . str_repeat('A', LOGO_MAX)], 'Limita de mărime.');

$saved = saveLogo($db, ['mode' => 'image', 'image' => $png]);
if ($saved !== ['mode' => 'image', 'image' => $png] || logoSettings($db) !== $saved) $fail('Imaginea nu a fost salvată.');
if (saveLogo($db, ['mode' => 'none'])['image'] !== $png) $fail('„Fără logo” păstrează imaginea pentru mai târziu.');
if (saveLogo($db, ['mode' => 'image'])['mode'] !== 'image') $fail('Revenirea la imagine.');
if (saveLogo($db, ['mode' => 'image', 'image' => '']) !== ['mode' => 'initial', 'image' => '']) $fail('Ștergerea imaginii revine la inițială.');
echo "Logo tests passed.\n";
