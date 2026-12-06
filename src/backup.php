<?php
declare(strict_types=1);

// Run from the command line. The passphrase is read from stdin.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/bootstrap.php';

function keyFor(string $password, string $salt): string
{
    return sodium_crypto_pwhash(
        SODIUM_CRYPTO_SECRETBOX_KEYBYTES, $password, $salt,
        SODIUM_CRYPTO_PWHASH_OPSLIMIT_INTERACTIVE, SODIUM_CRYPTO_PWHASH_MEMLIMIT_INTERACTIVE
    );
}

$tables = ['settings', 'records', 'invoice_numbers', 'imported_lines', 'audit_log'];
try {
    $action = $argv[1] ?? '';
    $path = $argv[2] ?? '';
    if (!in_array($action, ['export', 'restore'], true) || $path === '') {
        throw new RuntimeException('Utilizare: php src/backup.php export|restore fișier.contur');
    }
    $password = rtrim((string) fgets(STDIN), "\r\n");
    if (strlen($password) < 16) {
        throw new RuntimeException('Parola arhivei trebuie să aibă cel puțin 16 caractere.');
    }
    $db = db(connectionConfig() ?? throw new RuntimeException('Instalează aplicația înainte de backup sau restaurare.'));
    if ($action === 'export') {
        $rows = $files = [];
        $db->beginTransaction();
        foreach ($tables as $table) {
            $rows[$table] = query($db, "SELECT * FROM $table")->fetchAll();
        }
        foreach ($rows['records'] as $item) {
            foreach (json_decode($item['payload'], true, 512, JSON_THROW_ON_ERROR)['attachments'] ?? [] as $attachment) {
                $contents = file_get_contents(DATA . '/attachments/' . $attachment['id']);
                if ($contents === false) {
                    throw new RuntimeException('Lipsește un document din arhivă.');
                }
                $files[$attachment['id']] = base64_encode($contents);
            }
        }
        $db->commit();
        $salt = random_bytes(SODIUM_CRYPTO_PWHASH_SALTBYTES);
        $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        $cipher = sodium_crypto_secretbox(json(compact('rows', 'files')), $nonce, keyFor($password, $salt));
        $file = fopen($path, 'xb');
        if (!$file || fwrite($file, 'CONTUR01' . $salt . $nonce . $cipher) !== 8 + strlen($salt . $nonce . $cipher)) {
            throw new RuntimeException('Copia nu a putut fi scrisă. Alege un fișier nou.');
        }
        chmod($path, 0600);
        fclose($file);
    } else {
        $archive = file_get_contents($path);
        if (!is_string($archive) || !str_starts_with($archive, 'CONTUR01') || strlen($archive) < 64) {
            throw new RuntimeException('Arhiva este invalidă.');
        }
        $salt = substr($archive, 8, SODIUM_CRYPTO_PWHASH_SALTBYTES);
        $offset = 8 + strlen($salt);
        $nonce = substr($archive, $offset, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        $plain = sodium_crypto_secretbox_open(substr($archive, $offset + strlen($nonce)), $nonce, keyFor($password, $salt));
        if ($plain === false) {
            throw new RuntimeException('Parola este greșită sau arhiva este deteriorată.');
        }
        $backup = json_decode($plain, true, 512, JSON_THROW_ON_ERROR);
        $db->beginTransaction();
        foreach (array_slice($tables, 1) as $table) {
            if ((int) query($db, "SELECT COUNT(*) FROM $table")->fetchColumn() !== 0) {
                throw new RuntimeException('Restaurarea cere o instalare curată.');
            }
        }
        query($db, 'DELETE FROM settings');
        $dir = DATA . '/attachments';
        if (!is_dir($dir) && !mkdir($dir, 0700, true)) {
            throw new RuntimeException('Directorul pentru documente nu poate fi creat.');
        }
        $created = [];
        foreach ($backup['files'] as $id => $contents) {
            if (!preg_match('/^[a-f0-9]{32}$/D', $id)) {
                throw new RuntimeException('Identificator invalid în arhivă.');
            }
            $target = $dir . '/' . $id;
            $file = fopen($target, 'xb');
            if (!$file) {
                throw new RuntimeException('Fișierul nu poate fi restaurat.');
            }
            $created[] = $target;
            $decoded = base64_decode($contents, true);
            if ($decoded === false || fwrite($file, $decoded) !== strlen($decoded)) {
                throw new RuntimeException('Fișierul din arhivă este deteriorat.');
            }
            fclose($file);
            chmod($target, 0600);
        }
        foreach ($tables as $table) {
            foreach ($backup['rows'][$table] as $row) {
                $marks = implode(', ', array_fill(0, count($row), '?'));
                query($db, "INSERT INTO $table VALUES ($marks)", array_values($row));
            }
        }
        $db->commit();
    }
    fwrite(STDOUT, "Operațiune finalizată.\n");
} catch (Throwable $error) {
    if (isset($db) && $db->inTransaction()) {
        $db->rollBack();
    }
    foreach ($created ?? [] as $file) {
        unlink($file);
    }
    fwrite(STDERR, $error instanceof PDOException ? "Operațiunea asupra bazei a eșuat.\n" : $error->getMessage() . "\n");
    exit(1);
}
