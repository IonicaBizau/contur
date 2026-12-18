<?php
declare(strict_types=1);

// Encrypted backups: the database and the attached documents in one file. Two kinds:
// CONTUR01, made by hand (php src/backup.php export), encrypted with a passphrase;
// CONTUR02, made by the cron job, encrypted with a public key derived once from the owner's passphrase.
// The server keeps only the public key, so it can write backups it cannot read: only the passphrase opens them.

const BACKUP_TABLES = ['settings', 'records', 'invoice_numbers', 'imported_lines', 'audit_log'];
const BACKUP_KEEP_MAX = 30;

function backupSodium(): void
{
    if (!function_exists('sodium_crypto_box_seal')) {
        throw new DomainException('Backupul criptat are nevoie de extensia PHP sodium. Activeaz-o din hPanel → Configurație PHP.');
    }
}

// Everything to keep: the tables and the attached documents.
function backupPayload(PDO $db): string
{
    $rows = $files = [];
    $db->beginTransaction();
    try {
        foreach (BACKUP_TABLES as $table) {
            $rows[$table] = query($db, "SELECT * FROM $table")->fetchAll();
        }
        $db->commit();
    } catch (Throwable $error) {
        $db->rollBack();
        throw $error;
    }
    foreach ($rows['records'] as $item) {
        foreach (json_decode($item['payload'], true, 512, JSON_THROW_ON_ERROR)['attachments'] ?? [] as $attachment) {
            $contents = file_get_contents(DATA . '/attachments/' . $attachment['id']);
            if ($contents === false) {
                throw new DomainException('Lipsește un document atașat: ' . $attachment['id'] . '.');
            }
            $files[$attachment['id']] = base64_encode($contents);
        }
    }
    return json(compact('rows', 'files'));
}

function backupPasswordKey(string $password, string $salt): string
{
    return sodium_crypto_pwhash(SODIUM_CRYPTO_SECRETBOX_KEYBYTES, $password, $salt, SODIUM_CRYPTO_PWHASH_OPSLIMIT_INTERACTIVE, SODIUM_CRYPTO_PWHASH_MEMLIMIT_INTERACTIVE);
}

// The key pair behind automatic backups: the same passphrase and salt always give the same pair.
function backupKeyPair(string $passphrase, string $salt): string
{
    return sodium_crypto_box_seed_keypair(sodium_crypto_pwhash(SODIUM_CRYPTO_BOX_SEEDBYTES, $passphrase, $salt,
        SODIUM_CRYPTO_PWHASH_OPSLIMIT_INTERACTIVE, SODIUM_CRYPTO_PWHASH_MEMLIMIT_INTERACTIVE));
}

function backupEncryptWithPassword(string $plain, string $password): string
{
    $salt = random_bytes(SODIUM_CRYPTO_PWHASH_SALTBYTES);
    $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    return 'CONTUR01' . $salt . $nonce . sodium_crypto_secretbox($plain, $nonce, backupPasswordKey($password, $salt));
}

function backupEncryptWithPublicKey(string $plain, string $salt, string $publicKey): string
{
    return 'CONTUR02' . $salt . sodium_crypto_box_seal($plain, $publicKey);
}

function backupDecrypt(string $archive, string $password): array
{
    backupSodium();
    $salt = substr($archive, 8, SODIUM_CRYPTO_PWHASH_SALTBYTES);
    if (str_starts_with($archive, 'CONTUR01') && strlen($archive) >= 64) {
        $nonce = substr($archive, 8 + strlen($salt), SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        $plain = sodium_crypto_secretbox_open(substr($archive, 8 + strlen($salt) + strlen($nonce)), $nonce, backupPasswordKey($password, $salt));
    } elseif (str_starts_with($archive, 'CONTUR02') && strlen($archive) >= 64) {
        $plain = sodium_crypto_box_seal_open(substr($archive, 8 + strlen($salt)), backupKeyPair($password, $salt));
    } else {
        throw new DomainException('Arhiva este invalidă.');
    }
    if ($plain === false) {
        throw new DomainException('Parola este greșită sau arhiva este deteriorată.');
    }
    return json_decode($plain, true, 512, JSON_THROW_ON_ERROR);
}

function backupWrite(string $path, string $bytes): void
{
    $file = @fopen($path, 'xb');
    if (!$file || fwrite($file, $bytes) !== strlen($bytes)) {
        throw new DomainException('Copia nu a putut fi scrisă în ' . $path . '.');
    }
    fclose($file);
    chmod($path, 0600);
}

// Restores a backup into a clean installation (no records yet).
function backupRestore(PDO $db, array $backup): void
{
    $created = [];
    $db->beginTransaction();
    try {
        foreach (array_slice(BACKUP_TABLES, 1) as $table) {
            if ((int) query($db, "SELECT COUNT(*) FROM $table")->fetchColumn() !== 0) {
                throw new DomainException('Restaurarea cere o instalare curată.');
            }
        }
        query($db, 'DELETE FROM settings');
        $dir = DATA . '/attachments';
        if (!is_dir($dir) && !mkdir($dir, 0700, true)) {
            throw new DomainException('Directorul pentru documente nu poate fi creat.');
        }
        foreach ($backup['files'] as $id => $contents) {
            if (!preg_match('/^[a-f0-9]{32}$/D', (string) $id)) {
                throw new DomainException('Identificator invalid în arhivă.');
            }
            $decoded = base64_decode($contents, true);
            if ($decoded === false) {
                throw new DomainException('Fișierul din arhivă este deteriorat.');
            }
            backupWrite($dir . '/' . $id, $decoded);
            $created[] = $dir . '/' . $id;
        }
        foreach (BACKUP_TABLES as $table) {
            foreach ($backup['rows'][$table] as $row) {
                query($db, "INSERT INTO $table VALUES (" . implode(', ', array_fill(0, count($row), '?')) . ')', array_values($row));
            }
        }
        $db->commit();
    } catch (Throwable $error) {
        $db->rollBack();
        foreach ($created as $file) {
            @unlink($file);
        }
        throw $error;
    }
}

// ---------- Automatic backups from the cron job ----------

function autoBackupSettings(PDO $db): array
{
    return (json_decode(setting($db, 'auto_backup') ?: '{}', true) ?: []) + ['frequency' => 'off', 'keep' => '8', 'salt' => '', 'public_key' => '', 'last' => '', 'last_error' => ''];
}

function backupSettingsStore(PDO $db, array $settings): void
{
    query($db, 'DELETE FROM settings WHERE name = ?', ['auto_backup']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['auto_backup', json($settings)]);
}

function backupDir(): string
{
    return DATA . '/backups';
}

function backupFiles(): array
{
    $files = glob(backupDir() . '/contur-*.contur') ?: [];
    rsort($files);
    return array_map(static fn(string $path): array => ['name' => basename($path), 'size' => (int) filesize($path), 'date' => date(DATE_ATOM, (int) filemtime($path))], $files);
}

function autoBackupPublic(PDO $db): array
{
    $settings = autoBackupSettings($db);
    return ['frequency' => $settings['frequency'], 'keep' => $settings['keep'], 'ready' => $settings['public_key'] !== '', 'last' => $settings['last'], 'error' => $settings['last_error'],
        'files' => backupFiles(), 'sodium' => function_exists('sodium_crypto_box_seal')];
}

// A new passphrase makes a new key pair; the passphrase itself is not kept.
function saveAutoBackup(PDO $db, array $input): array
{
    $settings = autoBackupSettings($db);
    $frequency = (string) ($input['frequency'] ?? $settings['frequency']);
    if (!in_array($frequency, ['off', 'daily', 'weekly'], true)) {
        throw new DomainException('Alege cât de des se face backupul.');
    }
    $keep = (string) ($input['keep'] ?? $settings['keep']);
    if (!preg_match('/^\d{1,2}$/D', $keep) || (int) $keep < 1 || (int) $keep > BACKUP_KEEP_MAX) {
        throw new DomainException('Păstrează între 1 și ' . BACKUP_KEEP_MAX . ' copii.');
    }
    $passphrase = (string) ($input['passphrase'] ?? '');
    if ($passphrase !== '') {
        backupSodium();
        if (strlen($passphrase) < 16) {
            throw new DomainException('Parola backupului trebuie să aibă cel puțin 16 caractere.');
        }
        if ($passphrase !== (string) ($input['passphrase_again'] ?? '')) {
            throw new DomainException('Parolele nu se potrivesc.');
        }
        $salt = random_bytes(SODIUM_CRYPTO_PWHASH_SALTBYTES);
        $settings['salt'] = base64_encode($salt);
        $settings['public_key'] = base64_encode(sodium_crypto_box_publickey(backupKeyPair($passphrase, $salt)));
    }
    if ($frequency !== 'off' && $settings['public_key'] === '') {
        throw new DomainException('Alege o parolă pentru backup: fără ea, copiile nu pot fi criptate.');
    }
    $settings['frequency'] = $frequency;
    $settings['keep'] = (string) (int) $keep;
    backupSettingsStore($db, $settings);
    return autoBackupPublic($db);
}

function autoBackupDue(array $settings, DateTimeImmutable $now): bool
{
    if ($settings['frequency'] === 'off' || $settings['public_key'] === '') {
        return false;
    }
    $last = $settings['last'] !== '' ? new DateTimeImmutable($settings['last']) : null;
    return !$last || $now->getTimestamp() - $last->getTimestamp() >= ($settings['frequency'] === 'daily' ? 20 * 3600 : 6.5 * 86400);
}

// Writes a backup when due (or now, with $force) and keeps the newest ones. Returns the file name, or '' when not due.
function runAutoBackup(PDO $db, DateTimeImmutable $now, bool $force = false): string
{
    $settings = autoBackupSettings($db);
    if (!$force && !autoBackupDue($settings, $now)) {
        return '';
    }
    if ($settings['public_key'] === '') {
        throw new DomainException('Backupul automat nu are o parolă aleasă.');
    }
    try {
        backupSodium();
        if (!is_dir(backupDir()) && !mkdir(backupDir(), 0700, true)) {
            throw new DomainException('Directorul pentru copii nu poate fi creat.');
        }
        $name = 'contur-' . $now->format('Y-m-d-His') . '.contur';
        backupWrite(backupDir() . '/' . $name, backupEncryptWithPublicKey(backupPayload($db), base64_decode($settings['salt']), base64_decode($settings['public_key'])));
        foreach (array_slice(backupFiles(), (int) $settings['keep']) as $old) {
            @unlink(backupDir() . '/' . $old['name']);
        }
        $settings['last'] = $now->format(DATE_ATOM);
        $settings['last_error'] = '';
    } catch (Throwable $error) {
        $settings['last_error'] = mb_substr($error instanceof DomainException ? $error->getMessage() : 'Backupul nu a reușit.', 0, 300);
        backupSettingsStore(dbAlive($db), $settings);
        throw $error;
    }
    backupSettingsStore($db, $settings);
    return $name;
}
