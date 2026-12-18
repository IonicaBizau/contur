<?php
declare(strict_types=1);
// Encrypted backups: automatic copies from the cron job (public key, the passphrase is never stored), copies by hand,
// keeping the newest ones, and restoring both kinds into a clean installation through the command line.

$root = dirname(__DIR__);
$work = sys_get_temp_dir() . '/contur-backup-' . bin2hex(random_bytes(4));
mkdir($work . '/data/attachments', 0700, true);
putenv('PFA_STORAGE=' . $work . '/data');
require $root . '/src/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/backups.php';

$fail = static function (string $message) use ($work): never { fwrite(STDERR, $message . "\n"); exec('rm -rf ' . escapeshellarg($work)); exit(1); };
if (!function_exists('sodium_crypto_box_seal')) { echo "Sodium missing, skipping backup tests.\n"; exit(0); }
$config = ['dsn' => 'sqlite:' . $work . '/data/pfa.sqlite'];
file_put_contents($work . '/data/connection.json', json($config));
$db = db($config);
schema($db);
query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json(['name' => 'Popescu PFA'])]);
$client = saveStandard($db, 'clients', ['title' => 'Client SRL'], null);
$file = bin2hex(random_bytes(16));
file_put_contents(DATA . '/attachments/' . $file, 'contract semnat');
writeRecord($db, 'documents', ['title' => 'Contract', 'attachments' => [['id' => $file, 'name' => 'contract.pdf', 'mime' => 'application/pdf']]], null);
$passphrase = 'o parolă lungă pentru backup';

// Settings: a passphrase is needed, long enough and typed twice; only a public key is kept.
foreach ([['frequency' => 'daily'], ['frequency' => 'daily', 'passphrase' => 'scurtă', 'passphrase_again' => 'scurtă'], ['passphrase' => $passphrase, 'passphrase_again' => 'alta' . $passphrase],
    ['frequency' => 'lunar'], ['keep' => '0']] as $bad) {
    try { saveAutoBackup($db, $bad); $fail('Acceptat: ' . json_encode($bad)); } catch (DomainException) {}
}
$public = saveAutoBackup($db, ['frequency' => 'daily', 'keep' => '2', 'passphrase' => $passphrase, 'passphrase_again' => $passphrase]);
$stored = (string) setting($db, 'auto_backup');
if (!$public['ready'] || str_contains($stored, $passphrase) || str_contains($stored, base64_encode($passphrase)) || isset($public['public_key'])) $fail('Se păstrează doar cheia publică: ' . $stored);

// Due once a day; the newest copies are kept.
$now = new DateTimeImmutable('2026-12-18 03:00');
$first = runAutoBackup($db, $now);
if ($first === '' || runAutoBackup($db, $now->modify('+2 hours')) !== '') $fail('Zilnic: o dată pe zi.');
runAutoBackup($db, $now->modify('+1 day'));
runAutoBackup($db, $now->modify('+2 days'));
$files = array_column(backupFiles(), 'name');
if ($files !== ['contur-2026-12-20-030000.contur', 'contur-2026-12-19-030000.contur'] || decoct(fileperms(backupDir() . '/' . $files[0]) & 0777) !== '600') $fail('Copii păstrate: ' . json_encode($files));
$archive = file_get_contents(backupDir() . '/' . $files[0]);
if (!str_starts_with($archive, 'CONTUR02') || str_contains($archive, 'Client SRL')) $fail('Copia nu e criptată.');
try { backupDecrypt($archive, 'parola greșită, dar lungă'); $fail('Parolă greșită acceptată.'); } catch (DomainException) {}
$opened = backupDecrypt($archive, $passphrase);
if (count($opened['rows']['records']) !== 2 || base64_decode($opened['files'][$file]) !== 'contract semnat') $fail('Conținutul copiei.');

// A new passphrase applies to the next copies only; the older ones keep theirs.
saveAutoBackup($db, ['passphrase' => 'încă o parolă destul de lungă', 'passphrase_again' => 'încă o parolă destul de lungă']);
$newer = runAutoBackup($db, $now->modify('+3 days'));
backupDecrypt(file_get_contents(backupDir() . '/' . $newer), 'încă o parolă destul de lungă');
backupDecrypt($archive, $passphrase);

// Command line: a copy by hand, then both kinds restored into clean installations.
$run = static function (array $args, string $input, string $storage) use ($root): array {
    $process = proc_open(array_merge([PHP_BINARY, $root . '/src/backup.php'], $args), [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, null, ['PFA_STORAGE' => $storage] + getenv());
    fwrite($pipes[0], $input . "\n");
    fclose($pipes[0]);
    $out = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]);
    return [proc_close($process), $out];
};
[$code, $out] = $run(['export', $work . '/manual.contur'], 'parola mea de mână, lungă', $work . '/data');
if ($code !== 0 || !str_starts_with((string) file_get_contents($work . '/manual.contur'), 'CONTUR01')) $fail('Export manual: ' . $out);
foreach (['manual' => [$work . '/manual.contur', 'parola mea de mână, lungă'], 'auto' => [backupDir() . '/' . $files[0], $passphrase]] as $kind => [$path, $password]) {
    $clean = $work . '/clean-' . $kind;
    mkdir($clean, 0700, true);
    $target = ['dsn' => 'sqlite:' . $clean . '/pfa.sqlite'];
    file_put_contents($clean . '/connection.json', json($target));
    schema(db($target));
    [$code, $out] = $run(['restore', $path], 'parola greșită, dar destul de lungă', $clean);
    if ($code === 0) $fail('Restaurare cu parolă greșită: ' . $kind);
    [$code, $out] = $run(['restore', $path], $password, $clean);
    $restored = db($target);
    if ($code !== 0 || (int) query($restored, 'SELECT COUNT(*) FROM records')->fetchColumn() !== 2 || file_get_contents($clean . '/attachments/' . $file) !== 'contract semnat'
        || !str_contains((string) setting($restored, 'profile'), 'Popescu PFA')) $fail('Restaurare ' . $kind . ': ' . $out);
    [$code] = $run(['restore', $path], $password, $clean);
    if ($code === 0) $fail('Restaurare peste date existente: ' . $kind);
}

// The cron job makes the copy when it is due.
saveAutoBackup($db, ['frequency' => 'weekly']);
backupSettingsStore($db, ['last' => '2026-01-01T00:00:00+02:00'] + autoBackupSettings($db));
$before = count(backupFiles());
exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/src/cron.php') . ' 2>&1', $output, $code);
if ($code !== 0 || count(backupFiles()) !== min(2, $before + 1) || autoBackupSettings($db)['last'] === '2026-01-01T00:00:00+02:00') $fail('Cron: ' . implode("\n", $output));
exec('rm -rf ' . escapeshellarg($work));
echo "Backup tests passed.\n";
