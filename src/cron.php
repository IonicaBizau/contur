<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/bootstrap.php';
require __DIR__ . '/service.php';
require __DIR__ . '/efactura.php';

try {
    $db = db(connectionConfig() ?? throw new RuntimeException('Aplicația nu este instalată.'));
    $lock = fopen(DATA . '/cron.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        exit;
    }
    if (efPublic($db)['connected']) {
        try {
            efSync($db);
        } catch (DomainException $failure) {
            $config = efConfig($db);
            $config['last_error'] = $failure->getMessage();
            efStore($db, $config);
        }
    }
    runRecurring($db);
    $profile = json_decode(setting($db, 'profile') ?: '{}', true, 512, JSON_THROW_ON_ERROR);
    $recipient = $profile['notification_email'] ?? '';
    $today = date('Y-m-d');
    $cutoff = (new DateTimeImmutable('+7 days'))->format('Y-m-d');
    $closed = ['Finalizat', 'Acceptată'];
    $due = array_filter(calendarItems(records($db)), static fn(array $item): bool =>
        $item['type'] === 'Obligatoriu' && !in_array($item['status'], $closed, true)
        && $item['date'] !== '' && $item['date'] <= $cutoff);
    if ($due && filter_var($recipient, FILTER_VALIDATE_EMAIL) && setting($db, 'last_email') !== $today) {
        $dates = array_count_values(array_column($due, 'date'));
        $message = "Ai sarcini obligatorii deschise. Intră în Contur și deschide Calendarul pentru detalii.\n\n";
        foreach ($dates as $date => $count) {
            $message .= "$date · $count\n";
        }
        if (!mail($recipient, 'Contur - termene apropiate sau depasite', $message, "Content-Type: text/plain; charset=UTF-8\r\n")) {
            throw new RuntimeException('Serverul nu a acceptat e-mailul.');
        }
        query($db, 'DELETE FROM settings WHERE name = ?', ['last_email']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['last_email', $today]);
    }
    // Monthly summary for the owner, once, in the first days of the month.
    $thisMonth = date('Y-m');
    if (filter_var($recipient, FILTER_VALIDATE_EMAIL) && (int) date('j') <= 10 && setting($db, 'last_digest') !== $thisMonth) {
        $digest = monthlyDigest(records($db), $profile, new DateTimeImmutable('today'));
        if ($digest !== null && !mail($recipient, 'Contur - rezumatul lunii', $digest, "Content-Type: text/plain; charset=UTF-8\r\n")) {
            throw new RuntimeException('Serverul nu a acceptat e-mailul cu rezumatul.');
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
