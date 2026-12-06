<?php
// Contur front controller (public_html/index.php).
// Kept syntax-compatible with old PHP versions on purpose: when the server is misconfigured
// it explains the problem instead of failing with a blank "500 Internal Server Error".

function contur_problem($title, $steps)
{
    if (!headers_sent()) {
        http_response_code(503);
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: no-store');
    }
    $items = '';
    foreach ($steps as $step) {
        $items .= '<li>' . $step . '</li>';
    }
    echo '<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<title>Contur · configurare server</title><style>body{margin:0;font:16px/1.55 system-ui,sans-serif;background:#fbfaf7;color:#242f29}'
        . 'main{max-width:40rem;margin:3rem auto;padding:1.5rem;background:#fff;border:1px solid #e2e7de;border-radius:.8rem}'
        . 'h1{font-size:1.35rem;margin:0 0 .75rem}code{background:#f1f4f0;padding:.1rem .35rem;border-radius:.3rem;word-break:break-all}'
        . 'pre{background:#f1f4f0;padding:.75rem;border-radius:.5rem;overflow:auto}li{margin:.45rem 0}</style></head><body><main>'
        . '<h1>' . $title . '</h1><ol>' . $items . '</ol><p style="color:#54635b">După corectare, reîncarcă pagina.</p></main></body></html>';
    exit;
}

$contur_public = __DIR__;
$contur_parent = dirname(__DIR__);
$contur_web = $contur_parent . '/src/web.php';

if (version_compare(PHP_VERSION, '8.1.0', '<')) {
    contur_problem('Versiunea PHP este prea veche', array(
        'Serverul folosește PHP <strong>' . htmlspecialchars(PHP_VERSION) . '</strong>. Contur are nevoie de PHP 8.1 sau mai nou (recomandat 8.3+).',
        'În hPanel deschide <strong>Site-uri web → Gestionează → Avansat → Configurație PHP</strong>, alege PHP 8.3 sau mai nou și salvează.',
    ));
}

if (!is_file($contur_web)) {
    $inside = is_file(__DIR__ . '/src/web.php');
    contur_problem($inside ? 'Directorul src este în locul greșit' : 'Lipsește directorul src', array(
        $inside
            ? 'Directorul <code>src</code> a fost încărcat <strong>în interiorul</strong> lui <code>public_html</code>. Pentru siguranță trebuie mutat cu un nivel mai sus, lângă <code>public_html</code>.'
            : 'Ai încărcat <code>public_html</code>, dar nu și directorul <code>src</code> cu codul aplicației.',
        'În hPanel → <strong>Manager de fișiere</strong>, pune <code>src</code> în directorul:<br><code>' . htmlspecialchars($contur_parent) . '</code>',
        'Structura corectă este:<pre>' . htmlspecialchars(basename($contur_parent)) . "/\n├── public_html/   (index.php, .htaccess, assets/)\n└── src/           (bootstrap.php, web.php, …)</pre>",
        'Cel mai simplu: încarcă arhiva <code>contur.zip</code> în <code>' . htmlspecialchars($contur_parent) . '</code> și dezarhiveaz-o acolo.',
    ));
}

$contur_missing = array();
foreach (array('pdo', 'mbstring', 'bcmath', 'json', 'session') as $contur_ext) {
    if (!extension_loaded($contur_ext)) {
        $contur_missing[] = $contur_ext;
    }
}
if ($contur_missing) {
    contur_problem('Lipsesc extensii PHP', array(
        'Activează extensiile: <strong>' . htmlspecialchars(implode(', ', $contur_missing)) . '</strong>.',
        'În hPanel: <strong>Avansat → Configurație PHP → Extensii PHP</strong>, bifează extensiile și salvează.',
    ));
}

define('PUBLIC_DIR', $contur_public);
require $contur_web;
