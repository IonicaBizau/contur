<?php
declare(strict_types=1);

// The assistant's e-mail as a short newsletter for the owner: what changed (in force, adopted or only a draft) and what it means for them,
// suggestions from their own figures, the idea of the week and the opportunities found. Numbered editions, one-click feedback that
// the next run takes into account. Colours follow the theme chosen in Settings → Aspect.

const NEWS_STATUS = ['în vigoare', 'adoptată, nepublicată', 'proiect', 'anunț oficial', 'termen'];
// [brand, dark, light background, line] for each theme in app.css.
const EMAIL_THEMES = [
    'salvie' => ['#285138', '#173826', '#f3f6f0', '#e2e7de'], 'menta' => ['#015250', '#023837', '#edf7f7', '#dbe8e7'], 'cer' => ['#124b71', '#0b334e', '#eef6fd', '#dbe7f0'],
    'lavanda' => ['#4d3a73', '#342750', '#f6f3fe', '#e6e3f1'], 'roz' => ['#6b2f4c', '#4b1f34', '#fdf1f6', '#f0e0e6'], 'piersica' => ['#6b3711', '#4b250a', '#fdf3ed', '#f0e2da'],
    'vanilie' => ['#594400', '#3e2e00', '#f9f5ea', '#ebe5d6'],
];
const NEWSLETTER_FEEDBACK = ['good' => 'Foarte utilă', 'meh' => 'Poate fi mai bună', 'idea' => 'Am o sugestie'];

// Text from the model, safe for HTML, with **bold** kept.
function newsletterInline(string $text): string
{
    return preg_replace('/\*\*(.+?)\*\*/u', '<strong>$1</strong>', htmlspecialchars($text, ENT_QUOTES | ENT_HTML5, 'UTF-8'));
}

function newsletterDate(string $date): string
{
    return dateValue($date) ? (int) substr($date, 8, 2) . ' ' . MONTHS_RO[(int) substr($date, 5, 2) - 1] . ' ' . substr($date, 0, 4) : $date;
}

// $parts: news, advice (suggestions from the figures), growth (ideas), opportunities, summary, edition, date, name.
function newsletterEmail(array $parts, string $appUrl, string $theme): array
{
    [$brand, $dark, $soft, $line] = EMAIL_THEMES[$theme] ?? EMAIL_THEMES[array_key_first(EMAIL_THEMES)];
    $e = static fn(string $text): string => htmlspecialchars($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $link = static fn(string $path): string => $appUrl !== '' ? $appUrl . $path : '';
    $font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    $p = 'margin:0 0 14px;font-size:15px;line-height:1.6;color:#1f2933';
    $list = static fn(array $items): string => '<ul style="margin:0 0 14px;padding-left:20px">' . implode('', array_map(static fn(string $item): string => '<li style="margin:0 0 6px;font-size:15px;line-height:1.55;color:#1f2933">' . newsletterInline($item) . '</li>', $items)) . '</ul>';
    $button = static fn(string $url, string $label, bool $primary = false): string => $url === '' ? '' : '<a href="' . $e($url) . '" style="display:inline-block;margin:0 6px 8px 0;padding:8px 14px;border-radius:7px;font-size:14px;font-weight:600;text-decoration:none;'
        . ($primary ? 'background:' . $brand . ';color:#ffffff' : 'background:#ffffff;color:' . $brand . ';border:1px solid ' . $line) . '">' . $e($label) . '</a>';
    $section = static fn(string $title, string $body): string => '<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' . $soft . ';border:1px solid ' . $line . ';border-radius:12px">'
        . '<tr><td style="padding:22px 24px 10px"><h2 style="margin:0 0 14px;font-size:17px;color:' . $brand . '">' . $title . '</h2>' . $body . '</td></tr></table></td></tr>';
    $pill = static function (string $status): string {
        [$background, $color] = match ($status) { 'în vigoare' => ['#e1f2e5', '#1d5b31'], 'adoptată, nepublicată' => ['#e3edfb', '#1d4b80'], 'proiect' => ['#fdf0d6', '#7a4b00'], 'termen' => ['#fbe4df', '#8a2c1d'], default => ['#eceff1', '#46525e'] };
        return '<span style="display:inline-block;padding:2px 9px;border-radius:20px;font-size:12px;font-weight:700;background:' . $background . ';color:' . $color . '">' . htmlspecialchars(mb_strtoupper($status), ENT_QUOTES, 'UTF-8') . '</span>';
    };
    $news = $parts['news'];
    $text = [];

    // Pe scurt
    $brief = array_map(static fn(array $item): string => trim(($item['update'] ?? null ? 'Update: ' : '') . ($item['brief'] ?: $item['title']) . ' ' . ($item['emoji'] ?? '')), $news);
    if ($parts['advice'] || $parts['growth']) {
        $count = count($parts['advice']) + count($parts['growth']);
        $brief[] = ($count === 1 ? 'O idee nouă' : $count . ' idei noi') . ' pentru afacerea ta, din cifrele tale 📈';
    }
    if ($parts['opportunities']) {
        $brief[] = (count($parts['opportunities']) === 1 ? 'O oportunitate nouă' : count($parts['opportunities']) . ' oportunități noi') . ', cea mai bună cu scor ' . $parts['opportunities'][0]['score'] . '/10 🎯';
    }
    $body = $section('🔍 Pe scurt', ($parts['summary'] !== '' ? '<p style="' . $p . '">' . $e($parts['summary']) . '</p>' : '')
        . '<ul style="margin:0 0 14px;padding-left:20px">' . implode('', array_map(static fn(string $item): string => '<li style="margin:0 0 6px;font-size:15px;line-height:1.5;font-weight:700;color:#1f2933">' . htmlspecialchars($item, ENT_QUOTES, 'UTF-8') . '</li>', $brief)) . '</ul>');
    $text[] = "PE SCURT\n" . ($parts['summary'] !== '' ? $parts['summary'] . "\n" : '') . implode("\n", array_map(static fn(string $item): string => '- ' . $item, $brief));

    // Ce s-a schimbat
    if ($news) {
        $html = '';
        foreach ($news as $index => $item) {
            $paragraphs = array_filter(array_map('trim', preg_split('/\n{2,}/', (string) ($item['context'] ?? '') ?: (string) $item['summary'])));
            $meta = implode(' · ', array_filter([$item['source'], newsletterDate($item['date']), ($item['deadline'] ?? '') !== '' ? 'termen ' . newsletterDate($item['deadline']) : '']));
            $html .= ($index ? '<hr style="border:0;border-top:1px solid ' . $brand . ';opacity:.35;margin:22px 0">' : '')
                . '<h3 style="margin:0 0 8px;font-size:16px;line-height:1.4;color:#1f2933">' . (($item['update'] ?? null) ? 'Update: ' : '') . $e($item['title']) . ' ' . $e((string) ($item['emoji'] ?? '')) . '</h3>'
                . '<p style="margin:0 0 12px;font-size:13px;color:#52606d">' . (($item['rule'] ?? '') !== '' ? $pill($item['rule']) . ' &nbsp;' : '') . $e($meta) . '</p>'
                . (($item['update'] ?? null) ? '<p style="' . $p . ';color:#52606d"><em>Continuă „' . $e($item['update']['title']) . '”, din ' . $e(newsletterDate($item['update']['date'])) . '.</em></p>' : '')
                . implode('', array_map(static fn(string $paragraph): string => '<p style="' . $p . '">' . newsletterInline($paragraph) . '</p>', $paragraphs))
                . (($item['facts'] ?? []) ? '<p style="' . $p . ';margin-bottom:8px"><strong>Ce trebuie să știi:</strong></p>' . $list($item['facts']) : '')
                . ($item['impact'] !== '' ? '<p style="' . $p . '"><strong>Pentru tine:</strong> ' . newsletterInline($item['impact']) . '</p>' : '')
                . (($item['actions'] ?? []) ? '<p style="' . $p . ';margin-bottom:8px"><strong>📌 Ce faci acum:</strong></p>' . $list($item['actions']) : '')
                . '<p style="margin:4px 0 6px">' . $button($item['url'], 'Citește sursa ↗') . $button($link('scout#' . $item['id']), 'Întreabă asistentul') . '</p>';
            $text[] = mb_strtoupper(($item['update'] ?? null ? 'Update: ' : '') . $item['title']) . "\n" . (($item['rule'] ?? '') !== '' ? '[' . $item['rule'] . '] ' : '') . $meta . "\n\n"
                . implode("\n\n", $paragraphs) . (($item['facts'] ?? []) ? "\n\nCe trebuie să știi:\n" . implode("\n", array_map(static fn(string $fact): string => '- ' . str_replace('**', '', $fact), $item['facts'])) : '')
                . ($item['impact'] !== '' ? "\n\nPentru tine: " . $item['impact'] : '') . (($item['actions'] ?? []) ? "\n\nCe faci acum:\n" . implode("\n", array_map(static fn(string $action): string => '- ' . str_replace('**', '', $action), $item['actions'])) : '')
                . "\nSursa: " . $item['url'];
        }
        $body .= $section('📋 Ce s-a schimbat', $html);
    }

    // Din cifrele tale
    if ($parts['advice']) {
        $body .= $section('📈 Din cifrele tale', implode('', array_map(static fn(array $item): string => '<p style="' . $p . ';margin-bottom:4px"><strong>' . $e($item['title']) . '</strong></p>'
            . '<p style="' . $p . '">' . newsletterInline($item['text']) . ($item['basis'] !== '' ? '<br><span style="font-size:13px;color:#52606d">Pornește de la: ' . $e($item['basis']) . '</span>' : '') . '</p>'
            . '<p style="margin:0 0 16px">' . $button($link($item['page'] !== '' ? $item['page'] : 'scout#' . $item['id']), $item['page'] !== '' ? 'Fă-o în Contur' : 'Vezi sugestia') . $button($link('scout#' . $item['id']), 'Întreabă asistentul') . '</p>', $parts['advice'])));
        $text[] = "DIN CIFRELE TALE\n" . implode("\n\n", array_map(static fn(array $item): string => $item['title'] . "\n" . $item['text'] . ($item['basis'] !== '' ? "\nPornește de la: " . $item['basis'] : ''), $parts['advice']));
    }

    // Sfatul săptămânii: the first growth idea, the others in a short list.
    if ($parts['growth']) {
        $first = $parts['growth'][0];
        $body .= $section('💡 Ideea săptămânii', '<p style="' . $p . ';margin-bottom:4px"><strong>' . $e($first['title']) . '</strong>' . ($first['effort'] !== '' ? ' <span style="font-size:13px;color:#52606d">· efort: ' . $e($first['effort']) . '</span>' : '') . '</p>'
            . '<p style="' . $p . '">' . newsletterInline($first['text']) . '</p>' . ($first['step'] !== '' ? '<p style="' . $p . '"><strong>Primul pas:</strong> ' . newsletterInline($first['step']) . '</p>' : '')
            . (count($parts['growth']) > 1 ? '<p style="' . $p . ';margin-bottom:6px">Și încă:</p>' . $list(array_map(static fn(array $item): string => '**' . $item['title'] . '** · ' . ($item['step'] ?: $item['text']), array_slice($parts['growth'], 1))) : '')
            . '<p style="margin:0 0 8px">' . $button($link('scout#' . $first['id']), 'Discută ideea cu asistentul') . '</p>');
        $text[] = "IDEEA SĂPTĂMÂNII\n" . $first['title'] . "\n" . $first['text'] . ($first['step'] !== '' ? "\nPrimul pas: " . $first['step'] : '');
    }

    if ($parts['opportunities']) {
        $body .= $section('🎯 Oportunități pentru tine', implode('', array_map(static fn(array $item): string => '<p style="' . $p . ';margin-bottom:4px"><strong>' . $e($item['score'] . '/10 · ' . $item['title']) . '</strong></p>'
            . '<p style="margin:0 0 6px;font-size:13px;color:#52606d">' . $e(implode(' · ', array_filter([$item['type'], $item['organization'], $item['location'], $item['deadline'] !== '' ? 'termen ' . newsletterDate($item['deadline']) : '', $item['value']]))) . '</p>'
            . ($item['why'] !== '' ? '<p style="' . $p . '">' . $e($item['why']) . '</p>' : '') . (in_array($item['id'], $parts['contacted'] ?? [], true) ? '<p style="' . $p . '">✉ Contactat automat la ' . $e($item['contact_email']) . '.</p>' : '')
            . '<p style="margin:0 0 16px">' . $button($item['url'], 'Vezi anunțul ↗') . $button($link('scout#' . $item['id']), 'Răspunde din Contur', true) . '</p>', $parts['opportunities'])));
        $text[] = "OPORTUNITĂȚI\n" . implode("\n\n", array_map(static fn(array $item): string => $item['score'] . '/10 · ' . $item['title'] . "\n" . $item['why'] . "\n" . $item['url'], $parts['opportunities']));
    }

    $feedback = $appUrl !== '' ? '<tr><td align="center" style="padding:8px 0 20px"><p style="margin:0 0 10px;font-size:15px;font-weight:700;color:#1f2933">💬 Ți-a fost utilă ediția de azi?</p>'
        . implode('', array_map(static fn(string $vote, string $label): string => $button($link('scout?feedback=' . $vote . '&edition=' . $parts['edition']), ['good' => '🙌 ', 'meh' => '😐 ', 'idea' => '📝 '][$vote] . $label), array_keys(NEWSLETTER_FEEDBACK), NEWSLETTER_FEEDBACK))
        . '</td></tr>' : '';
    $title = 'Ce contează pentru PFA-ul tău';
    $subtitle = 'Contur · ediția ' . $parts['edition'] . ' · ' . newsletterDate($parts['date']);
    $html = '<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>' . $e($title) . '</title></head>'
        . '<body style="margin:0;padding:0;background:#ffffff;' . $font . ';color:#1f2933">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:24px 12px"><tr><td align="center">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px">'
        . '<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' . $brand . ';border-radius:12px"><tr><td align="center" style="padding:26px 24px">'
        . '<span style="display:inline-block;width:40px;height:40px;line-height:40px;border-radius:10px;background:#ffffff;color:' . $dark . ';font-weight:800;font-size:22px;font-family:Georgia,serif">C</span>'
        . '<h1 style="margin:12px 0 4px;font-size:26px;line-height:1.25;color:#ffffff">' . $e($title) . '</h1>'
        . '<p style="margin:0;font-size:15px;color:#ffffff;opacity:.85">' . $e(($parts['name'] !== '' ? $parts['name'] . ' · ' : '') . $subtitle) . '</p></td></tr></table></td></tr>'
        . $body . $feedback
        . '<tr><td align="center" style="padding:6px 16px 8px;font-size:12px;line-height:1.6;color:#7b8794">Rezumate făcute de asistentul AI din Contur, cu sursa fiecărei informații. Citește sursa și confirmă regulile fiscale cu contabilul înainte să acționezi.<br>'
        . 'Primești acest e-mail pentru că ai pornit asistentul AI.' . ($appUrl !== '' ? ' <a href="' . $e($link('scout#scout-settings')) . '" style="color:#52606d">Schimbă ce primești sau cât de des</a>.' : '') . '</td></tr>'
        . '</table></td></tr></table></body></html>';
    $plain = $title . "\n" . $subtitle . "\n\n" . implode("\n\n----\n\n", $text) . "\n\n--\nRezumate făcute de asistentul AI din Contur. Citește sursa și confirmă cu contabilul."
        . ($appUrl !== '' ? "\nSchimbă ce primești: " . $link('scout#scout-settings') : '') . "\n";
    return ['html' => $html, 'text' => $plain];
}

// One click from the e-mail: how useful an edition was. The next run reads the last answers.
function newsletterFeedback(PDO $db, int $edition, string $vote, string $note = ''): array
{
    if (!isset(NEWSLETTER_FEEDBACK[$vote]) || $edition < 1) {
        throw new DomainException('Răspuns necunoscut.');
    }
    $state = adviceState($db);
    $feedback = array_values(array_filter($state['feedback'] ?? [], static fn(array $item): bool => $item['edition'] !== $edition));
    array_unshift($feedback, ['edition' => $edition, 'vote' => $vote, 'note' => mb_substr(trim($note), 0, 500), 'at' => date('Y-m-d')]);
    $state['feedback'] = array_slice($feedback, 0, 12);
    adviceStore($db, $state);
    return scoutPublic($db);
}
