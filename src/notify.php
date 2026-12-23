<?php
declare(strict_types=1);

// Notifications for the PFA owner: alerts about things to do (new e-Factura invoices, rejections, deadlines,
// unpaid invoices, recurring drafts), sent through MailerSend when configured, otherwise through PHP mail().

const MAILERSEND_API = 'https://api.mailersend.com/v1/email';

// ---------- Settings ----------

function mailerSendToken(PDO $db): string
{
    return (string) ((json_decode(setting($db, 'mailersend') ?: '{}', true) ?: [])['token'] ?? '');
}

function notifyPublic(PDO $db): array
{
    return ['mailersend' => mailerSendToken($db) !== '', 'lastAlert' => setting($db, 'last_alert') ?? ''];
}

// Saves (or, with remove, deletes) the MailerSend API token. An empty token keeps the saved one.
function saveMailerSend(PDO $db, array $input): array
{
    $token = trim((string) ($input['token'] ?? ''));
    if (!empty($input['remove'])) {
        $token = '';
    } elseif ($token === '') {
        return notifyPublic($db);
    } elseif (!preg_match('/^[\x21-\x7E]{20,300}$/D', $token)) {
        throw new DomainException('Tokenul MailerSend nu pare valid. Copiază-l din MailerSend → Integrations → API tokens.');
    }
    query($db, 'DELETE FROM settings WHERE name = ?', ['mailersend']);
    if ($token !== '') {
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['mailersend', json(['token' => $token])]);
    }
    return notifyPublic($db);
}

// The address the app is served from, remembered by the web app so the cron job can put links in e-mails.
function rememberAppUrl(PDO $db): void
{
    $host = $_SERVER['HTTP_HOST'] ?? '';
    if (!preg_match('/^[A-Za-z0-9.-]+(?::\d+)?$/D', $host)) {
        return;
    }
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $url = $scheme . '://' . $host . basePath();
    if (setting($db, 'app_url') !== $url) {
        query($db, 'DELETE FROM settings WHERE name = ?', ['app_url']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['app_url', $url]);
    }
}

// ---------- E-mail template ----------

// One layout for every message: a heading, a short introduction, groups of items (each with an optional
// button-like link) and a footer. Returns both the HTML and the plain-text version.
function emailTemplate(string $heading, string $intro, array $groups, string $appUrl = '', string $footer = ''): array
{
    $link = static fn(string $path): string => $appUrl !== '' && $path !== '' ? $appUrl . $path : '';
    $e = static fn(string $text): string => htmlspecialchars($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $footer = $footer !== '' ? $footer : 'Primești acest e-mail pentru că ai completat adresa de notificări în Contur → Setări.';
    $html = '<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="color-scheme" content="light"><title>' . $e($heading) . '</title></head>'
        . '<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#1f2933">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;border:1px solid #e4e7eb">'
        . '<tr><td style="padding:20px 28px;border-bottom:1px solid #e4e7eb"><span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:8px;background:#1f2933;color:#fff;font-weight:700">C</span>'
        . ' <strong style="font-size:16px;vertical-align:middle;margin-left:6px">Contur</strong></td></tr>'
        . '<tr><td style="padding:28px 28px 8px"><h1 style="margin:0 0 10px;font-size:20px;line-height:1.3">' . $e($heading) . '</h1>'
        . '<p style="margin:0;font-size:15px;line-height:1.55;color:#52606d">' . $e($intro) . '</p></td></tr>';
    $text = $heading . "\n" . str_repeat('=', mb_strlen($heading)) . "\n\n" . $intro . "\n";
    foreach ($groups as $group) {
        $html .= '<tr><td style="padding:20px 28px 4px"><h2 style="margin:0 0 8px;font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:#7b8794">' . $e($group['title']) . '</h2>'
            . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">';
        $text .= "\n" . mb_strtoupper($group['title']) . "\n";
        foreach ($group['items'] as $item) {
            $url = $link((string) ($item['url'] ?? ''));
            $html .= '<tr><td style="padding:12px 14px;border:1px solid #e4e7eb;border-radius:8px;background:#fafbfc">'
                . '<div style="font-size:15px;font-weight:600;line-height:1.4">' . $e($item['title']) . '</div>'
                . (($item['detail'] ?? '') !== '' ? '<div style="font-size:14px;color:#52606d;line-height:1.5;margin-top:2px">' . $e($item['detail']) . '</div>' : '')
                . ($url !== '' ? '<div style="margin-top:10px"><a href="' . $e($url) . '" style="display:inline-block;background:#1f2933;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:8px 14px;border-radius:6px">'
                    . $e($item['action'] ?? 'Deschide în Contur') . ' →</a></div>' : '')
                . '</td></tr><tr><td style="height:8px;line-height:8px;font-size:0">&nbsp;</td></tr>';
            $text .= '  · ' . $item['title'] . (($item['detail'] ?? '') !== '' ? "\n    " . $item['detail'] : '') . ($url !== '' ? "\n    " . $url : '') . "\n";
        }
        $html .= '</table></td></tr>';
    }
    $html .= '<tr><td style="padding:16px 28px 28px;font-size:12px;line-height:1.5;color:#9aa5b1;border-top:1px solid #e4e7eb">' . $e($footer)
        . ($appUrl !== '' ? '<br><a href="' . $e($appUrl) . '" style="color:#7b8794">' . $e($appUrl) . '</a>' : '') . '</td></tr>'
        . '</table></td></tr></table></body></html>';
    $text .= "\n--\n" . $footer . ($appUrl !== '' ? "\n" . $appUrl : '') . "\n";
    return ['html' => $html, 'text' => $text];
}

// ---------- Sending ----------

// Sends one message. $message: to, subject, html, text, attachments ([filename, content]); optional from_name
// (defaults to "Contur · <PFA>"), reply_to and tag (for messages to other people, such as outreach).
// MailerSend when a token is saved (the sender must be on a domain verified there), otherwise PHP mail().
function sendOwnerEmail(PDO $db, array $profile, array $message, ?callable $http = null): string
{
    $from = trim((string) ($profile['mail_from'] ?? '')) ?: trim((string) ($profile['notification_email'] ?? ''));
    if (!filter_var($from, FILTER_VALIDATE_EMAIL) || !filter_var($message['to'], FILTER_VALIDATE_EMAIL)) {
        throw new DomainException('Completează în Setări adresa pentru notificări și expeditorul.');
    }
    $subject = trim(preg_replace('/[\r\n]+/', ' ', (string) $message['subject']));
    $name = trim(preg_replace('/[\r\n]+/', ' ', (string) ($profile['name'] ?? ''))) ?: 'Contur';
    $fromName = trim(preg_replace('/[\r\n]+/', ' ', (string) ($message['from_name'] ?? ''))) ?: 'Contur · ' . $name;
    $replyTo = filter_var($message['reply_to'] ?? '', FILTER_VALIDATE_EMAIL) ? (string) $message['reply_to'] : '';
    $token = mailerSendToken($db);
    if ($token !== '') {
        $payload = ['from' => ['email' => $from, 'name' => $fromName], 'to' => [['email' => $message['to']]],
            'subject' => $subject, 'html' => $message['html'], 'text' => $message['text'], 'tags' => [$message['tag'] ?? 'contur-alert']]
            + ($replyTo !== '' ? ['reply_to' => ['email' => $replyTo]] : []);
        foreach ($message['attachments'] ?? [] as [$file, $content]) {
            $payload['attachments'][] = ['filename' => $file, 'content' => base64_encode($content), 'disposition' => 'attachment'];
        }
        $http ??= static fn(string $url, array $headers, string $body): array => efHttp('POST', $url, $headers, $body, 30);
        [$status, $body] = $http(MAILERSEND_API, ['Authorization: Bearer ' . $token, 'Content-Type: application/json', 'Accept: application/json', 'X-Requested-With: XMLHttpRequest'],
            json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
        if ($status !== 202) {
            $error = json_decode($body, true) ?: [];
            $detail = implode(' ', array_merge(...array_values(array_map(static fn($list): array => (array) $list, (array) ($error['errors'] ?? []))))) ?: (string) ($error['message'] ?? '');
            throw new DomainException('MailerSend (' . $status . '): ' . mb_substr($detail !== '' ? $detail : 'răspuns neașteptat', 0, 300));
        }
        return 'mailersend';
    }
    $boundary = 'contur-' . bin2hex(random_bytes(12));
    $alternative = 'alt-' . $boundary;
    $body = '--' . $boundary . "\r\nContent-Type: multipart/alternative; boundary=\"" . $alternative . "\"\r\n\r\n"
        . '--' . $alternative . "\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($message['text']))
        . '--' . $alternative . "\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($message['html']))
        . '--' . $alternative . "--\r\n";
    foreach ($message['attachments'] ?? [] as [$file, $content]) {
        $file = preg_replace('/[^A-Za-z0-9._-]+/', '-', $file);
        $body .= '--' . $boundary . "\r\nContent-Type: application/octet-stream; name=\"" . $file . "\"\r\nContent-Transfer-Encoding: base64\r\n"
            . 'Content-Disposition: attachment; filename="' . $file . "\"\r\n\r\n" . chunk_split(base64_encode($content));
    }
    $body .= '--' . $boundary . "--\r\n";
    $headers = "MIME-Version: 1.0\r\nFrom: =?UTF-8?B?" . base64_encode($fromName) . '?= <' . $from . ">\r\n" . ($replyTo !== '' ? 'Reply-To: ' . $replyTo . "\r\n" : '')
        . "Content-Type: multipart/mixed; boundary=\"" . $boundary . "\"\r\nX-Mailer: Contur";
    if (!mail($message['to'], '=?UTF-8?B?' . base64_encode($subject) . '?=', $body, $headers, '-f' . $from)) {
        throw new DomainException('Serverul nu a acceptat e-mailul.');
    }
    return 'mail';
}

// ---------- Alerts ----------

// Everything the owner has to act on today. Each alert has a stable key, so it is e-mailed once.
// $messages: e-Factura messages (efMessages); $ef: e-Factura config; $since: alerts only for messages fetched after it;
// $off: features turned off in Settings; $done: tasks marked as done on the home page.
function collectAlerts(array $rows, array $messages, array $ef, string $since, DateTimeImmutable $today, array $off = [], array $done = [], array $profile = []): array
{
    $alerts = [];
    $efactura = !in_array('efactura', $off, true);
    if (!$efactura) {
        [$messages, $ef] = [[], []];
    }
    $day = $today->format('Y-m-d');
    $money = static fn($value, string $currency): string => number_format((float) $value, 2, ',', '.') . ' ' . ($currency ?: 'RON');

    // New invoices received through e-Factura.
    foreach ($messages as $message) {
        if (($message['type'] ?? '') !== 'FACTURA PRIMITA' || ($message['fetched'] ?? '') <= $since) {
            continue;
        }
        $sm = (array) ($message['summary'] ?? []);
        $alerts[] = ['key' => 'ef-in:' . $message['id'], 'group' => 'received', 'message' => $message['id'],
            'title' => ($sm['supplier'] ?? ('CIF ' . $message['cif'])) . (isset($sm['number']) ? ' · ' . $sm['number'] : ''),
            'detail' => implode(' · ', array_filter([isset($sm['date']) ? 'emisă ' . $sm['date'] : '', isset($sm['total']) ? $money($sm['total'], $sm['currency'] ?? '') : '',
                isset($sm['due']) ? 'scadentă ' . $sm['due'] : ''])),
            'url' => 'purchases/new?efactura_message=' . rawurlencode((string) $message['id']), 'action' => 'Adaugă la achiziții'];
    }

    // Own invoices rejected by ANAF.
    foreach ($rows as $row) {
        if ($row['kind'] === 'invoices' && $efactura && in_array($row['efactura']['status'] ?? '', ['Respinsă', 'Eroare'], true)) {
            $alerts[] = ['key' => 'ef-rejected:' . $row['id'] . ':' . ($row['efactura']['checked_at'] ?? ''), 'group' => 'todo',
                'title' => 'Factura ' . $row['title'] . ' a fost respinsă în e-Factura',
                'detail' => mb_substr((string) ($row['efactura']['message'] ?? ''), 0, 300) ?: 'Corectează datele și transmite din nou.',
                'url' => 'invoices/' . rawurlencode($row['id']), 'action' => 'Corectează factura'];
        }
    }

    // e-Factura access about to expire, or sync failing.
    if (($ef['refresh_token'] ?? '') !== '' && (int) ($ef['refresh_expires_at'] ?? 0) > 0) {
        $left = (int) floor(((int) $ef['refresh_expires_at'] - $today->getTimestamp()) / 86400);
        if ($left <= 14) {
            $alerts[] = ['key' => 'ef-reconnect:' . $ef['refresh_expires_at'] . ':' . ($left < 0 ? 'expired' : 'soon'), 'group' => 'todo',
                'title' => $left < 0 ? 'Accesul la e-Factura a expirat' : 'Accesul la e-Factura expiră în ' . max($left, 0) . ' zile',
                'detail' => 'Apasă „Reconectează” și autentifică-te cu certificatul digital, altfel facturile nu mai pot fi transmise sau descărcate.',
                'url' => 'efactura', 'action' => 'Reconectează'];
        }
    }
    if (($ef['last_error'] ?? '') !== '') {
        $alerts[] = ['key' => 'ef-error:' . $day, 'group' => 'todo', 'title' => 'Sincronizarea cu SPV nu a reușit',
            'detail' => mb_substr((string) $ef['last_error'], 0, 300), 'url' => 'efactura', 'action' => 'Verifică e-Factura'];
    }

    // Reminders set by the owner (an invoice to issue, a domain to renew): when the notice starts, and on the day.
    foreach (in_array('reminders', $off, true) ? [] : remindersDue($rows, $today) as [$reminder, $from]) {
        $client = array_values(array_filter($rows, static fn(array $row): bool => $row['id'] === ($reminder['client'] ?? '')))[0]['title'] ?? '';
        $onDay = $reminder['date'] <= $day;
        $alerts[] = ['key' => 'reminder:' . $reminder['id'] . ':' . $reminder['date'] . ($onDay ? ':day' : ''), 'group' => 'todo',
            'title' => $reminder['title'] . ($client !== '' ? ' · ' . $client : ''),
            'detail' => ($onDay ? ($reminder['date'] === $day ? 'Azi' : 'De pe ' . $reminder['date']) : 'Pe ' . $reminder['date']) . (($reminder['body'] ?? '') !== '' ? ' · ' . mb_substr((string) $reminder['body'], 0, 300) : '')
                . (($reminder['repeat'] ?? '') !== '' && $reminder['repeat'] !== 'O singură dată' ? ' · se repetă ' . mb_strtolower((string) $reminder['repeat']) : ''),
            'url' => ($reminder['invoice'] ?? '') !== '' ? 'invoices/new?from=' . rawurlencode($reminder['invoice']) . (($reminder['lines'] ?? '') !== '' ? '&lines=' . $reminder['lines'] : '') : (($reminder['client'] ?? '') !== '' ? 'invoices/new?client=' . rawurlencode($reminder['client']) : 'reminders/' . rawurlencode($reminder['id'])),
            'action' => ($reminder['invoice'] ?? '') !== '' || ($reminder['client'] ?? '') !== '' ? 'Pregătește factura' : 'Deschide'];
    }

    // Mandatory deadlines: a week before, the day before and once overdue.
    foreach (calendarItems($rows, $today, $off, $done, $profile) as $item) {
        if ($item['type'] !== 'Obligatoriu' || in_array($item['status'], ['Finalizat', 'Acceptată'], true) || !dateValue((string) $item['date'])) {
            continue;
        }
        $days = (int) $today->diff(new DateTimeImmutable($item['date']))->format('%r%a');
        $stage = $days < 0 ? 'overdue' : ($days <= 1 ? 'now' : ($days <= 7 ? 'week' : ''));
        if ($stage === '') {
            continue;
        }
        $alerts[] = ['key' => 'due:' . ($item['id'] ?? $item['title']) . ':' . $item['title'] . ':' . $item['date'] . ':' . $stage, 'group' => 'todo',
            'title' => $item['title'],
            'detail' => match ($stage) { 'overdue' => 'Termen depășit: ' . $item['date'], 'now' => ($days === 0 ? 'Termen azi: ' : 'Termen mâine: ') . $item['date'], default => 'Termen: ' . $item['date'] . ' (în ' . $days . ' zile)' },
            'url' => isset($item['target_kind'], $item['id']) ? $item['target_kind'] . '/' . rawurlencode((string) $item['id']) : 'calendar',
            'action' => str_starts_with($item['title'], 'Transmite în e-Factura') ? 'Transmite factura' : (($item['source'] ?? '') === 'declaration' ? 'Vezi declarația' : 'Deschide')];
    }

    // Issued invoices past their due date and not fully paid: once, the day after the due date.
    $paid = [];
    foreach ($rows as $row) {
        if ($row['kind'] === 'transactions' && ($row['type'] ?? '') === 'Încasare' && !empty($row['invoice'])) {
            $paid[$row['invoice']] = ($paid[$row['invoice']] ?? 0) + (float) $row['amount'];
        }
    }
    foreach ($rows as $row) {
        $left = (float) ($row['total'] ?? 0) - ($paid[$row['id']] ?? 0);
        if ($row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Emisă' && (float) ($row['total'] ?? 0) > 0 && dateValue((string) ($row['due'] ?? ''))
            && $row['due'] < $day && $left > 0.005) {
            $alerts[] = ['key' => 'unpaid:' . $row['id'] . ':' . $row['due'], 'group' => 'todo',
                'title' => 'Factura ' . $row['title'] . ' nu a fost încasată',
                'detail' => ($row['client_name'] ?? '') . ' · scadentă ' . $row['due'] . ' · rest ' . $money($left, (string) ($row['currency'] ?? '')),
                'url' => 'invoices/' . rawurlencode($row['id']) . '?remind=1', 'action' => 'Trimite un reminder'];
        }
    }

    // Drafts created by recurring invoices, waiting to be checked and issued.
    foreach ($rows as $row) {
        if ($row['kind'] === 'invoices' && ($row['status'] ?? '') === 'Ciornă' && !empty($row['recurring_from'])) {
            $alerts[] = ['key' => 'draft:' . $row['id'], 'group' => 'todo', 'title' => 'Factură recurentă pregătită pentru ' . ($row['client_name'] ?? 'client'),
                'detail' => 'Ciornă din ' . ($row['date'] ?? '') . ' · ' . $money($row['total'] ?? 0, (string) ($row['currency'] ?? '')) . '. Verific-o și emite-o.',
                'url' => 'invoices/' . rawurlencode($row['id']), 'action' => 'Verifică și emite'];
        }
    }
    return $alerts;
}

// Builds the e-mail for a list of new alerts.
function alertEmail(array $alerts, array $profile, string $appUrl): array
{
    $received = array_values(array_filter($alerts, static fn(array $alert): bool => $alert['group'] === 'received'));
    $todo = array_values(array_filter($alerts, static fn(array $alert): bool => $alert['group'] !== 'received'));
    if (count($alerts) === 1 && $received) {
        $subject = 'Factură nouă în e-Factura: ' . $received[0]['title'];
    } elseif (!$todo) {
        $subject = count($received) . ' facturi noi în e-Factura';
    } else {
        $subject = 'Contur: ' . (count($alerts) === 1 ? $alerts[0]['title'] : count($alerts) . ' lucruri de făcut');
    }
    $groups = [];
    if ($received) {
        $groups[] = ['title' => count($received) === 1 ? 'Factură primită în SPV' : 'Facturi primite în SPV', 'items' => $received];
    }
    if ($todo) {
        $groups[] = ['title' => 'De făcut', 'items' => $todo];
    }
    $intro = $received && !$todo
        ? 'Ai primit ' . (count($received) === 1 ? 'o factură nouă' : count($received) . ' facturi noi') . ' prin RO e-Factura. Adaug-o la achiziții ca să apară în cheltuieli și în pachetul pentru contabil.'
        : 'Iată ce are nevoie de atenția ta în Contur' . (($profile['name'] ?? '') !== '' ? ' pentru ' . $profile['name'] : '') . '.';
    if ($received && count($received) < count($alerts)) {
        $intro .= ' Facturile primite trebuie adăugate la achiziții.';
    }
    return ['subject' => $subject] + emailTemplate($received && !$todo ? 'Factură nouă în e-Factura' : 'Ai lucruri de făcut', $intro, $groups, $appUrl);
}

// Called by the cron job: e-mails the alerts not sent before, in a single message. Returns how many were sent.
function runAlerts(PDO $db, ?DateTimeImmutable $today = null, ?callable $http = null): int
{
    $today ??= new DateTimeImmutable('today');
    $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
    $recipient = (string) ($profile['notification_email'] ?? '');
    if (!filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
        return 0;
    }
    // Messages already in the database when alerts are first enabled are not e-mailed.
    $since = setting($db, 'alerts_since');
    if ($since === null) {
        $since = date(DATE_ATOM);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['alerts_since', $since]);
    }
    efSchema($db);
    $messages = array_map(static fn(array $row): array => ['id' => $row['id'], 'cif' => $row['cif'], 'type' => $row['type'], 'fetched' => $row['fetched_at'],
        'summary' => json_decode($row['summary'] ?: '{}', true) ?: []], query($db, 'SELECT * FROM efactura_messages')->fetchAll());
    $sent = json_decode(setting($db, 'alerts_sent') ?: '{}', true) ?: [];
    $alerts = array_values(array_filter(collectAlerts(records($db), $messages, efConfig($db), $since, $today, featuresOff($db), json_decode(setting($db, 'todo_done') ?: '{}', true) ?: [], $profile),
        static fn(array $alert): bool => !isset($sent[$alert['key']])));
    if (!$alerts) {
        return 0;
    }
    $mail = alertEmail($alerts, $profile, (string) setting($db, 'app_url'));
    $attachments = [];
    foreach ($alerts as $alert) {
        $zip = isset($alert['message']) ? DATA . '/efactura/' . $alert['message'] . '.zip' : '';
        if ($zip !== '' && is_file($zip) && filesize($zip) < 5_000_000) {
            $attachments[] = ['efactura-' . $alert['message'] . '.zip', (string) file_get_contents($zip)];
        }
    }
    sendOwnerEmail($db, $profile, ['to' => $recipient, 'subject' => $mail['subject'], 'html' => $mail['html'], 'text' => $mail['text'], 'attachments' => $attachments], $http);
    foreach ($alerts as $alert) {
        $sent[$alert['key']] = $today->format('Y-m-d');
    }
    // Forget keys older than a year; they can no longer repeat.
    $cutoff = $today->modify('-1 year')->format('Y-m-d');
    $sent = array_filter($sent, static fn($date): bool => is_string($date) && $date >= $cutoff);
    query($db, 'DELETE FROM settings WHERE name = ?', ['alerts_sent']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['alerts_sent', json($sent)]);
    query($db, 'DELETE FROM settings WHERE name = ?', ['last_alert']);
    query($db, 'INSERT INTO settings VALUES (?, ?)', ['last_alert', date(DATE_ATOM)]);
    return count($alerts);
}

// The monthly summary (plain text from monthlyDigest) in the same layout as the alerts.
function digestEmail(string $digest, string $appUrl): array
{
    $lines = array_values(array_filter(array_map('trim', explode("\n", $digest)), static fn(string $line): bool => $line !== ''));
    $intro = array_shift($lines) ?? '';
    $items = array_map(static fn(string $line): array => ['title' => ltrim($line, '· ')], $lines);
    return emailTemplate('Rezumatul lunii', $intro, [['title' => 'Pe scurt', 'items' => $items]], $appUrl);
}
