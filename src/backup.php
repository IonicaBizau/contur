<?php
declare(strict_types=1);

// Backup by hand, from the command line: php src/backup.php export|restore file.contur, with the passphrase on stdin.
// Restore also opens the copies made automatically by the cron job (with the passphrase chosen in Settings).
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/bootstrap.php';
require __DIR__ . '/backups.php';

try {
    $action = $argv[1] ?? '';
    $path = $argv[2] ?? '';
    if (!in_array($action, ['export', 'restore'], true) || $path === '') {
        throw new DomainException('Utilizare: php src/backup.php export|restore fișier.contur');
    }
    backupSodium();
    $password = rtrim((string) fgets(STDIN), "\r\n");
    if (strlen($password) < 16) {
        throw new DomainException('Parola arhivei trebuie să aibă cel puțin 16 caractere.');
    }
    $db = db(connectionConfig() ?? throw new DomainException('Instalează aplicația înainte de backup sau restaurare.'));
    if ($action === 'export') {
        backupWrite($path, backupEncryptWithPassword(backupPayload($db), $password));
    } else {
        $archive = @file_get_contents($path);
        if (!is_string($archive)) {
            throw new DomainException('Arhiva nu poate fi citită.');
        }
        backupRestore($db, backupDecrypt($archive, $password));
    }
    fwrite(STDOUT, "Operațiune finalizată.\n");
} catch (Throwable $error) {
    fwrite(STDERR, $error instanceof PDOException ? "Operațiunea asupra bazei a eșuat.\n" : $error->getMessage() . "\n");
    exit(1);
}
