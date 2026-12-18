<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/bootstrap.php';
require __DIR__ . '/catalog.php';
require __DIR__ . '/service.php';
require __DIR__ . '/efactura.php';
require __DIR__ . '/notify.php';
require __DIR__ . '/scout.php';
require __DIR__ . '/backups.php';

try {
    $db = db(connectionConfig() ?? throw new RuntimeException('Aplicația nu este instalată.'));
    $lock = fopen(DATA . '/cron.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        exit;
    }
    if (featureOn($db, 'efactura') && efPublic($db)['connected']) {
        try {
            efSync($db);
        } catch (DomainException $failure) {
            $config = efConfig($db);
            $config['last_error'] = $failure->getMessage();
            efStore($db, $config);
        }
    }
    runRecurring($db);
    // Alerts: new e-Factura invoices, rejections, deadlines, unpaid invoices, recurring drafts.
    try {
        runAlerts($db);
        query($db, 'DELETE FROM settings WHERE name = ?', ['alert_error']);
    } catch (Throwable $failure) {
        query($db, 'DELETE FROM settings WHERE name = ?', ['alert_error']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['alert_error', mb_substr($failure->getMessage(), 0, 500)]);
        fwrite(STDERR, $failure->getMessage() . "\n");
    }
    // Encrypted backup, when its schedule says so; the newest copies are kept in var/backups.
    try {
        runAutoBackup($db, new DateTimeImmutable());
    } catch (Throwable $failure) {
        fwrite(STDERR, 'Backup: ' . $failure->getMessage() . "\n");
    }
    // AI growth assistant: searches for opportunities when its schedule says so (daily, weekly or every few hours).
    try {
        if (featureOn($db, 'scout')) {
            scoutRun($db, new DateTimeImmutable());
        }
    } catch (Throwable $failure) {
        fwrite(STDERR, 'Asistent AI: ' . $failure->getMessage() . "\n");
    }
    $db = dbAlive($db);
    // Monthly summary for the owner, once, in the first days of the month.
    $profile = json_decode(setting($db, 'profile') ?: '{}', true, 512, JSON_THROW_ON_ERROR);
    $recipient = $profile['notification_email'] ?? '';
    $thisMonth = date('Y-m');
    if (filter_var($recipient, FILTER_VALIDATE_EMAIL) && (int) date('j') <= 10 && setting($db, 'last_digest') !== $thisMonth) {
        $digest = monthlyDigest(records($db), $profile, new DateTimeImmutable('today'));
        if ($digest !== null) {
            sendOwnerEmail($db, $profile, ['to' => $recipient, 'subject' => 'Contur - rezumatul lunii'] + digestEmail($digest, (string) setting($db, 'app_url')));
        }
        query($db, 'DELETE FROM settings WHERE name = ?', ['last_digest']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['last_digest', $thisMonth]);
    }
    query($db, 'DELETE FROM settings WHERE name = ?', ['last_cron']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['last_cron', date(DATE_ATOM)]);
} catch (Throwable $error) {
    fwrite(STDERR, $error instanceof PDOException ? "Eroare bază de date.\n" : $error->getMessage() . "\n");
    exit(1);
}
