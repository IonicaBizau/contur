<?php
declare(strict_types=1);

// Web application. Loaded by public_html/index.php after environment checks.
if (!defined('PUBLIC_DIR')) {
    http_response_code(404);
    exit;
}

require __DIR__ . '/bootstrap.php';
require ROOT . '/src/catalog.php';
require ROOT . '/src/service.php';
require ROOT . '/src/efactura.php';
require ROOT . '/src/notify.php';
require ROOT . '/src/scout.php';
require ROOT . '/src/time.php';
require ROOT . '/src/backups.php';

$local = PHP_SAPI === 'cli-server' && in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true);
$secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
if (!$secure && !$local) {
    http_response_code(403);
    exit('Deschide aplicația prin HTTPS.');
}
function securityHeaders(): void
{
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: no-referrer');
    header("Content-Security-Policy: default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    header('Cache-Control: no-store');
}

$path = requestPath();
// Live report opened by a client: no session, no cookies, only the token in the link.
if (preg_match('#^report/([^/]+)/?$#D', $path, $match)) {
    $_GET['report'] = $match[1];
}
if (isset($_GET['report']) && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    // A request sent from the live report: the token is the key, no session.
    securityHeaders();
    header('Content-Type: application/json; charset=utf-8');
    try {
        $body = (string) file_get_contents('php://input', false, null, 0, 20000);
        $config = connectionConfig();
        $project = $config === null ? null : sharedProject($db = db($config), is_string($_GET['report']) ? $_GET['report'] : '');
        if ($project === null) {
            http_response_code(404);
            exit(json(['error' => 'closed']));
        }
        exit(json(reportRequest($db, $project, json_decode($body, true) ?: [])));
    } catch (DomainException $error) {
        http_response_code(422);
        exit(json(['error' => $error->getMessage()]));
    } catch (Throwable $error) {
        error_log('Cerere din raport: ' . $error->getMessage());
        http_response_code(503);
        exit(json(['error' => 'unavailable']));
    }
}
if (isset($_GET['report'])) {
    securityHeaders();
    serveTimeReport(is_string($_GET['report']) ? $_GET['report'] : '', ($_GET['format'] ?? '') === 'json', is_string($_GET['lang'] ?? '') ? $_GET['lang'] ?? '' : '');
}
if (!isset($_GET['api'])) {
    // Old addresses (bookmarks, e-mails already sent): ?page=invoices&id=… → invoices/…
    $page = $_GET['page'] ?? null;
    if ($path === '' && is_string($page) && preg_match('/^[a-z]+$/D', $page)) {
        $id = $_GET['id'] ?? '';
        $query = http_build_query(array_diff_key($_GET, ['page' => 1, 'id' => 1]));
        header('Location: ' . basePath() . ($page === 'home' ? '' : $page . (is_string($id) && $id !== '' ? '/' . rawurlencode($id) : '')) . ($query !== '' ? '?' . $query : ''), true, 302);
        exit;
    }
    // Missing files (an old asset, robots.txt) are not pages.
    if ($path !== '' && (str_starts_with($path, 'assets/') || !preg_match('#^[a-z]+(/[A-Za-z0-9_-]+)?/?$#D', $path))) {
        securityHeaders();
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        exit('Pagina nu există.');
    }
}
session_set_cookie_params(['secure' => $secure, 'httponly' => true, 'samesite' => 'Lax']);
ini_set('session.use_strict_mode', '1');
session_start();
$_SESSION['csrf'] ??= bin2hex(random_bytes(32));
securityHeaders();

function respond(array $value, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json($value);
    exit;
}

function theme(PDO $db): string
{
    $theme = (string) setting($db, 'theme');
    return isset(THEMES[$theme]) ? $theme : array_key_first(THEMES);
}

// Date of the newest application file, so the footer shows when the installed copy was last updated.
function appUpdated(): string
{
    $files = array_merge(glob(ROOT . '/src/*.php') ?: [], glob(PUBLIC_DIR . '/assets/*') ?: []);
    $times = array_filter(array_map(static fn(string $file): int => (int) @filemtime($file), $files));
    return $times ? date('Y-m-d', max($times)) : '';
}

function shellPage(string $state, ?array $config): never
{
    // The theme is part of the page, so it does not flash green first. The page must load even if the database does not.
    $theme = array_key_first(THEMES);
    $language = 'ro';
    try {
        $language = uiLanguage($config === null ? null : db($config));
        $theme = $config === null ? $theme : theme(db($config));
    } catch (Throwable) {
    }
    $csrf = h($_SESSION['csrf']);
    $local = PHP_SAPI === 'cli-server' ? 'true' : 'false';
    $base = h(basePath());
    $icons = iconLinks();
    $version = (string) max((int) @filemtime(PUBLIC_DIR . '/assets/app.js'), (int) @filemtime(PUBLIC_DIR . '/assets/documents.js'), (int) @filemtime(PUBLIC_DIR . '/assets/app.css'), (int) @filemtime(PUBLIC_DIR . '/assets/i18n.js'), (int) @filemtime(PUBLIC_DIR . '/assets/i18n/en.json'), (int) @filemtime(PUBLIC_DIR . '/assets/i18n/es.json'));
    $title = ['ro' => 'Contur · Evidență PFA', 'en' => 'Contur · PFA bookkeeping', 'es' => 'Contur · Contabilidad PFA'][$language];
    $noscript = ['ro' => 'Activează JavaScript pentru a folosi Contur.', 'en' => 'Turn on JavaScript to use Contur.', 'es' => 'Activa JavaScript para usar Contur.'][$language];
    echo <<<HTML
    <!doctype html><html lang="$language" data-theme="$theme" data-version="$version"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="csrf" content="$csrf"><title>$title</title>$icons
    <link rel="stylesheet" href="{$base}assets/app.css?v=$version"><script defer src="{$base}assets/i18n.js?v=$version"></script><script defer src="{$base}assets/documents.js?v=$version"></script><script defer src="{$base}assets/app.js?v=$version"></script></head>
    <body data-state="$state" data-local="$local" data-base="$base"><div id="app"></div><noscript>$noscript</noscript></body></html>
    HTML;
    exit;
}

function setupKey(): string
{
    $key = getenv('PFA_SETUP_KEY') ?: trim((string) @file_get_contents(ROOT . '/setup.key'));
    if ($key === '') {
        $key = trim((string) @file_get_contents(DATA . '/setup.key'));
    }
    if ($key === '' && (is_dir(DATA) || @mkdir(DATA, 0700, true))) {
        $file = @fopen(DATA . '/setup.key', 'x');
        if ($file) {
            $key = bin2hex(random_bytes(16));
            fwrite($file, $key . "\n");
            fclose($file);
            @chmod(DATA . '/setup.key', 0600);
        } else {
            $key = trim((string) @file_get_contents(DATA . '/setup.key'));
        }
    }
    return $key;
}

function setupChecks(bool $local): array
{
    $display = static fn(string $path): string => str_starts_with($path, ROOT . '/') ? substr($path, strlen(ROOT) + 1) : $path;
    $writable = (is_dir(DATA) || @mkdir(DATA, 0700, true)) && is_writable(DATA);
    $key = $local ? '' : setupKey();
    $source = getenv('PFA_SETUP_KEY') ? 'env' : (is_file(ROOT . '/setup.key') ? ROOT . '/setup.key' : DATA . '/setup.key');
    $docroot = realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? '')) ?: '';
    $srcInside = $docroot !== '' && str_starts_with(realpath(ROOT . '/src') ?: '', $docroot . '/');
    $ext = static fn(string $name): bool => extension_loaded($name);
    $checks = [
        ['PHP 8.1 sau mai nou (recomandat 8.3+)', version_compare(PHP_VERSION, '8.1.0', '>='), 'Versiune actuală: ' . PHP_VERSION . '. Schimb-o din hPanel → Avansat → Configurație PHP.', true],
        ['Conexiune HTTPS', $local || (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'), 'Activează SSL din hPanel → Securitate → SSL.', true],
        ['Director privat cu drept de scriere', $writable, 'Creează directorul ' . $display(DATA) . ' (lângă public_html) și dă-i permisiuni 700 sau 755.', true],
        ['Codul privat în afara public_html', !$srcInside, 'Mută directorul src lângă public_html, nu în interiorul lui.', true],
        ['PDO MySQL', $ext('pdo_mysql'), 'Necesar pentru baza MySQL.', false],
        ['PDO SQLite', $ext('pdo_sqlite'), 'Necesar doar dacă alegi baza SQLite.', false],
        ['BCMath', $ext('bcmath'), 'Calcule exacte pentru sume.', true],
        ['mbstring', $ext('mbstring'), 'Texte cu diacritice.', true],
        ['cURL', $ext('curl'), 'Curs BNR și e-Factura.', true],
        ['SimpleXML', $ext('simplexml'), 'Curs BNR și e-Factura.', true],
        ['Fileinfo', $ext('fileinfo'), 'Verificarea documentelor încărcate.', true],
        ['Zip', $ext('zip'), 'Deschiderea arhivelor e-Factura.', false],
        ['Sodium', $ext('sodium'), 'Backup criptat.', false],
    ];
    $checks = array_map(static fn(array $c): array => ['label' => $c[0], 'ok' => $c[1], 'help' => $c[2], 'required' => $c[3]], $checks);
    $checks[4]['required'] = !$ext('pdo_sqlite');
    return ['checks' => $checks, 'local' => $local, 'root' => ROOT, 'keyPath' => $local ? '' : ($source === 'env' ? 'variabila PFA_SETUP_KEY' : $display($source)),
        'keyReady' => $local || $key !== '', 'php' => PHP_VERSION];
}

$action = $_GET['api'] ?? '';
try {
    $config = connectionConfig();
    $state = $config === null ? 'setup' : (empty($_SESSION['authenticated']) ? 'login' : 'app');
    if (!$action) {
        shellPage($state, $config);
    }
    $method = $_SERVER['REQUEST_METHOD'];
    $input = [];
    if ($method === 'POST') {
        if (!hash_equals($_SESSION['csrf'], $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
            respond(['error' => 'Sesiunea a expirat. Reîncarcă pagina.'], 403);
        }
        if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 12 * 1024 * 1024) {
            respond(['error' => 'Fișierul depășește limita permisă.'], 413);
        }
        $input = isset($_FILES['file']) ? $_POST : json_decode(file_get_contents('php://input'), true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($input)) {
            throw new DomainException('Datele trimise sunt invalide.');
        }
    }
    if ($state === 'setup' && in_array($action, ['setup-check', 'setup-db', 'setup'], true)) {
        $localSetup = $local;
        if ($action === 'setup-check' && $method === 'GET') {
            respond(setupChecks($local));
        }
        if ($method !== 'POST') {
            respond(['error' => 'Acțiunea nu există.'], 404);
        }
        if (!$localSetup) {
            $setupKey = setupKey();
            if (strlen($setupKey) < 16 || !hash_equals($setupKey, trim((string) ($input['setup_key'] ?? '')))) {
                throw new DomainException('Cheia de instalare este incorectă. Copiaz-o din fișierul indicat la pasul 1.');
            }
        }
        $driver = ($input['driver'] ?? '') === 'sqlite' ? 'sqlite' : 'mysql';
        if ($driver === 'mysql') {
            foreach (['dbhost', 'dbname'] as $key) {
                if (!preg_match('/^[a-zA-Z0-9_.-]{1,100}$/D', (string) ($input[$key] ?? ''))) {
                    throw new DomainException('Verifică serverul și numele bazei de date.');
                }
            }
        }
        if ($driver === 'sqlite' && !extension_loaded('pdo_sqlite')) {
            throw new DomainException('Extensia PDO SQLite nu este activă. Alege MySQL.');
        }
        if (!is_dir(DATA) && !mkdir(DATA, 0700, true)) {
            throw new DomainException('Directorul privat nu poate fi creat.');
        }
        $config = $driver === 'sqlite' ? ['dsn' => 'sqlite:' . DATA . '/pfa.sqlite'] : [
            'dsn' => "mysql:host={$input['dbhost']};dbname={$input['dbname']};charset=utf8mb4",
            'user' => (string) ($input['dbuser'] ?? ''), 'password' => (string) ($input['dbpassword'] ?? ''),
        ];
        try {
            $db = db($config);
            $db->query('SELECT 1');
        } catch (PDOException $failure) {
            $code = (string) ($failure->errorInfo[1] ?? $failure->getCode());
            throw new DomainException(match ($code) {
                '1045' => 'Utilizatorul sau parola MySQL sunt greșite.',
                '1044', '1049' => 'Baza de date nu există sau utilizatorul nu are acces la ea. Verifică în hPanel → Baze de date MySQL.',
                '2002', '2005' => 'Serverul MySQL nu răspunde. Pe Hostinger folosește de obicei „localhost”.',
                default => 'Conexiunea la baza de date a eșuat (cod ' . $code . ').',
            });
        }
        if ($action === 'setup-db') {
            $tables = $driver === 'mysql' ? (int) query($db, 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', ['records'])->fetchColumn() : 0;
            respond(['ok' => true, 'existing' => $tables > 0]);
        }
        $name = trim((string) ($input['name'] ?? ''));
        $password = (string) ($input['password'] ?? '');
        if (!$name || strlen($password) < 12 || strlen($password) > 72) {
            throw new DomainException('Completează numele PFA și o parolă între 12 și 72 de caractere.');
        }
        $profile = ['name' => $name, 'title' => $name];
        foreach (['taxid', 'registration', 'address', 'city', 'county', 'iban', 'notification_email'] as $key) {
            $value = trim((string) ($input[$key] ?? ''));
            if (mb_strlen($value) > 300) {
                throw new DomainException('Un câmp depășește dimensiunea permisă.');
            }
            $profile[$key] = $value;
        }
        $profile['taxid'] = preg_replace('/^RO/i', '', str_replace(' ', '', $profile['taxid']));
        $profile['iban'] = strtoupper(str_replace(' ', '', $profile['iban']));
        if ($profile['county'] !== '' && !in_array($profile['county'], EF_COUNTIES, true)) {
            throw new DomainException('Alege județul din listă.');
        }
        if ($profile['notification_email'] !== '' && !filter_var($profile['notification_email'], FILTER_VALIDATE_EMAIL)) {
            throw new DomainException('Introdu o adresă de e-mail validă.');
        }
        $profile += ['vat_payer' => (string) ($input['vat_payer'] ?? '') === 'Da' ? 'Da' : 'Nu', 'vat' => '', 'vat_since' => '', 'bank_accounts' => '', 'due_days' => '0'];
        $lock = fopen(DATA . '/setup.lock', 'c');
        if (!$lock || !flock($lock, LOCK_EX)) {
            throw new DomainException('Instalarea nu poate obține acces exclusiv.');
        }
        if (connectionConfig() !== null) {
            respond(['error' => 'Aplicația este deja instalată.'], 409);
        }
        schema($db);
        efSchema($db);
        $db->beginTransaction();
        query($db, 'DELETE FROM settings WHERE name IN (?, ?)', ['admin', 'profile']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['admin', password_hash($password, PASSWORD_DEFAULT)]);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['profile', json($profile)]);
        $language = (string) ($input['language'] ?? '');
        if ($language !== 'ro' && isset(LANGUAGES[$language])) {
            query($db, 'DELETE FROM settings WHERE name = ?', ['ui_language']);
            query($db, 'INSERT INTO settings VALUES (?, ?)', ['ui_language', $language]);
        }
        $db->commit();
        $temp = tempnam(DATA, 'connection-');
        chmod($temp, 0600);
        if (file_put_contents($temp, json($config)) === false || !rename($temp, DATA . '/connection.json')) {
            throw new DomainException('Configurația nu poate fi salvată.');
        }
        if (is_file(DATA . '/setup.key')) {
            @unlink(DATA . '/setup.key');
        }
        session_regenerate_id(true);
        $_SESSION['authenticated'] = true;
        respond(['ok' => true, 'cron' => ROOT . '/src/cron.php', 'rootKey' => is_file(ROOT . '/setup.key')]);
    }
    if ($config === null) {
        respond(['error' => 'Instalează aplicația mai întâi.'], 403);
    }
    $db = db($config);
    if ($action === 'login' && $method === 'POST') {
        $lock = fopen(DATA . '/login-limit.json', 'c+');
        if (!$lock || !flock($lock, LOCK_EX)) {
            respond(['error' => 'Autentificarea este temporar indisponibilă.'], 503);
        }
        $attempts = json_decode(stream_get_contents($lock) ?: '[]', true) ?: [];
        $attempts = array_filter($attempts, static fn(array $value): bool => $value['until'] > time());
        $key = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '');
        $entry = $attempts[$key] ?? ['until' => time() + 300, 'count' => 0];
        if ($entry['count'] >= 8) {
            respond(['error' => 'Prea multe încercări. Încearcă peste cinci minute.'], 429);
        }
        $valid = password_verify((string) ($input['password'] ?? ''), setting($db, 'admin') ?: '');
        $secret = setting($db, 'totp');
        if ($valid && $secret) {
            $counter = totpInterval($secret, (string) ($input['code'] ?? ''));
            $valid = $counter !== null && query($db,
                'UPDATE settings SET value = ? WHERE name = ? AND value < ?',
                [sprintf('%012d', $counter), 'totp_counter', sprintf('%012d', $counter)])->rowCount() === 1;
        }
        if (!$valid) {
            $entry['count']++;
            $attempts[$key] = $entry;
        } else {
            unset($attempts[$key]);
        }
        rewind($lock);
        ftruncate($lock, 0);
        fwrite($lock, json($attempts));
        fclose($lock);
        if (!$valid) {
            respond(['error' => 'Parola sau codul de autentificare este incorect.'], 403);
        }
        session_regenerate_id(true);
        $_SESSION['authenticated'] = true;
        respond(['ok' => true]);
    }
    if ($state !== 'app') {
        respond(['error' => 'Autentificarea este necesară.'], 401);
    }
    if ($action === 'logout' && $method === 'POST') {
        $_SESSION = [];
        session_destroy();
        respond(['ok' => true]);
    }
    if ($action === 'data' && $method === 'GET') {
        migrateVies($db);
        // Recurring drafts are created here too, so they appear even when the cron job is not set up.
        try { runRecurring($db); } catch (Throwable) {}
        rememberAppUrl($db);
        $rows = records($db);
        respond(['rows' => $rows, 'modules' => MODULES, 'hiring' => HIRING, 'guides' => GUIDES,
            'profile' => json_decode(setting($db, 'profile') ?: '{}', true), 'summary' => summary($rows, date('Y')),
            'today' => date('Y-m-d'), 'now' => time(), 'calendar' => calendarItems($rows, null, featuresOff($db), json_decode(setting($db, 'todo_done') ?: '{}', true) ?: [], json_decode(setting($db, 'profile') ?: '{}', true) ?: []), 'twoFactor' => setting($db, 'totp') !== null, 'lastCron' => setting($db, 'last_cron'),
            'todoDone' => (object) (json_decode(setting($db, 'todo_done') ?: '{}', true) ?: []), 'holder' => holder($db),
            'efactura' => efPublic($db), 'efacturaMessages' => efMessages($db), 'logo' => logoSettings($db), 'recurring' => (object) recurringSettings($db),
            'notify' => notifyPublic($db) + ['error' => setting($db, 'alert_error') ?? ''], 'mentions' => invoiceMentions($db), 'taxMinimum' => minimumWage(date('Y'))['lei'], 'taxCaps' => TAX_CAPS, 'taxPrefill' => json_decode(setting($db, 'tax_prefill') ?: 'null', true), 'taxPrefillJob' => taxPrefillState($db)['job'],
            'scout' => scoutPublic($db), 'theme' => theme($db), 'themes' => THEMES, 'language' => uiLanguage($db), 'languages' => LANGUAGES, 'features' => FEATURES, 'featuresOff' => featuresOff($db), 'odometer' => (object) odometers($db), 'backup' => autoBackupPublic($db), 'timeParallel' => setting($db, 'time_parallel') === '1', 'clientReports' => (object) clientReports($db), 'app' => ['version' => APP_VERSION, 'updated' => appUpdated()],
            'countries' => json_decode(file_get_contents(ROOT . '/src/countries.json'), true, 512, JSON_THROW_ON_ERROR)]);
    }
    if (str_starts_with((string) $action, 'time-') && $method === 'POST') {
        $db->beginTransaction();
        $result = timeAction($db, $action, $input);
        $db->commit();
        respond($result);
    }
    if ($action === 'scout-settings' && $method === 'POST') {
        respond(['scout' => saveScoutSettings($db, $input)]);
    }
    if ($action === 'scout-run' && $method === 'POST') {
        set_time_limit(AI_TIME_LIMIT);
        ignore_user_abort(true);
        session_write_close();    // otherwise every other page would wait for the search
        // The search takes minutes, longer than a web server waits: answer now and continue in the background.
        $finish = function_exists('litespeed_finish_request') ? 'litespeed_finish_request' : (function_exists('fastcgi_finish_request') ? 'fastcgi_finish_request' : null);
        $answered = false;
        try {
            scoutRun($db, new DateTimeImmutable(), true, null, null, $finish === null ? null : static function () use ($db, $finish, &$answered): void {
                header('Content-Type: application/json; charset=utf-8');
                echo json(['scout' => scoutPublic($db)]);
                $answered = true;
                $finish();
            });
        } catch (Throwable $failure) {
            if (!$answered) {
                throw $failure;
            }
            error_log('Asistent AI: ' . $failure->getMessage());    // the page shows it from the saved state
        }
        if ($answered) {
            exit;
        }
        respond(['scout' => scoutPublic(dbAlive($db))]);
    }
    if ($action === 'scout-state' && $method === 'GET') {
        respond(['scout' => scoutPublic($db)]);
    }
    if ($action === 'scout-status' && $method === 'POST') {
        respond(['scout' => scoutUpdate($db, (string) ($input['id'] ?? ''), (string) ($input['status'] ?? ''))]);
    }
    if ($action === 'scout-advice' && $method === 'POST') {
        respond(['scout' => adviceUpdate($db, (string) ($input['id'] ?? ''), (string) ($input['status'] ?? ''))]);
    }
    if ($action === 'catalog-translate' && $method === 'POST') {
        session_write_close();
        respond(['translation' => catalogTranslate($db, $input)]);
    }
    if ($action === 'tax-prefill' && $method === 'POST') {
        set_time_limit(AI_TIME_LIMIT);
        ignore_user_abort(true);
        session_write_close();
        // Longer than a web server waits: answer now, continue in the background, the page asks for tax-prefill-state.
        $finish = function_exists('litespeed_finish_request') ? 'litespeed_finish_request' : (function_exists('fastcgi_finish_request') ? 'fastcgi_finish_request' : null);
        $answered = false;
        try {
            $prefill = taxPrefillRun($db, $input, new DateTimeImmutable(), $finish === null ? null : static function () use ($db, $finish, &$answered): void {
                header('Content-Type: application/json; charset=utf-8');
                echo json(taxPrefillState($db));
                $answered = true;
                $finish();
            });
        } catch (Throwable $failure) {
            if (!$answered) {
                throw $failure;
            }
            exit;    // the page reads the error from the saved state
        }
        if ($answered) {
            exit;
        }
        respond(taxPrefillState(dbAlive($db)));
    }
    if ($action === 'd212' && $method === 'GET') {
        respond(['d212' => d212Data($db, (string) ($_GET['year'] ?? ''))]);
    }
    if ($action === 'd212' && $method === 'POST') {
        $db->beginTransaction();
        $sheet = d212Save($db, (string) ($input['year'] ?? ''), is_array($input['values'] ?? null) ? $input['values'] : []);
        $db->commit();
        respond(['d212' => $sheet]);
    }
    if ($action === 'tax-prefill-state' && $method === 'GET') {
        respond(taxPrefillState($db));
    }
    if ($action === 'receipt-read' && $method === 'POST') {
        set_time_limit(AI_TIME_LIMIT);
        session_write_close();
        respond(['receipt' => receiptRead($db, (string) ($input['image'] ?? ''), (array) ($input['categories'] ?? []))]);
    }
    if ($action === 'scout-feedback' && $method === 'POST') {
        respond(['scout' => newsletterFeedback($db, (int) ($input['edition'] ?? 0), (string) ($input['vote'] ?? ''), (string) ($input['note'] ?? ''))]);
    }
    if ($action === 'scout-contact' && $method === 'POST') {
        scoutSend($db, scoutOpportunity($db, (string) ($input['id'] ?? '')), (string) ($input['subject'] ?? ''), (string) ($input['message'] ?? ''));
        respond(['scout' => scoutPublic($db)]);
    }
    if ($action === 'chat-list' && $method === 'GET') {
        respond(['chats' => chatIndex($db)]);
    }
    if ($action === 'chat-get' && $method === 'GET') {
        respond(['chat' => chatPublic(chatLoad($db, is_string($_GET['id'] ?? null) ? $_GET['id'] : ''))]);
    }
    if ($action === 'chat-delete' && $method === 'POST') {
        respond(['chats' => chatDelete($db, (string) ($input['id'] ?? ''))]);
    }
    if ($action === 'chat-apply' && $method === 'POST') {
        // Only on the owner's click: the assistant itself never writes.
        [$chat, $saved] = chatDecide($db, (string) ($input['id'] ?? ''), (int) ($input['at'] ?? -1), array_map('intval', (array) ($input['changes'] ?? [])), ($input['decision'] ?? '') === 'apply');
        respond(['chat' => chatPublic($chat), 'records' => $saved]);
    }
    if ($action === 'chat-undo' && $method === 'POST') {
        [$chat, $saved, $deleted] = chatUndo($db, (string) ($input['id'] ?? ''), (int) ($input['at'] ?? -1), (int) ($input['change'] ?? -1));
        respond(['chat' => chatPublic($chat), 'record' => $saved, 'deleted' => $deleted]);
    }
    if ($action === 'chat-send' && $method === 'POST') {
        $topic = is_array($input['topic'] ?? null) ? $input['topic'] : [];
        $chat = chatStart($db, (string) ($input['id'] ?? ''), (string) ($input['message'] ?? ''), (string) ($topic['kind'] ?? ''), (string) ($topic['id'] ?? ''),
            new DateTimeImmutable(), !empty($input['retry']), isset($input['access']) && is_array($input['access']) ? array_map('strval', $input['access']) : null);
        set_time_limit(AI_TIME_LIMIT);
        ignore_user_abort(true);
        session_write_close();
        // An answer with web searches can take a minute: answer now and let the page ask for it, as for the search.
        $finish = function_exists('litespeed_finish_request') ? 'litespeed_finish_request' : (function_exists('fastcgi_finish_request') ? 'fastcgi_finish_request' : null);
        if ($finish !== null) {
            header('Content-Type: application/json; charset=utf-8');
            echo json(['chat' => chatPublic($chat)]);
            $finish();
            try {
                chatAnswer($db, $chat['id']);
            } catch (DomainException) {
                // deleted while the assistant was answering
            }
            exit;
        }
        respond(['chat' => chatPublic(chatAnswer($db, $chat['id']))]);
    }
    if ($action === 'mailersend' && $method === 'POST') {
        respond(['notify' => saveMailerSend($db, $input) + ['error' => setting($db, 'alert_error') ?? '']]);
    }
    if ($action === 'notify-test' && $method === 'POST') {
        $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
        $mail = emailTemplate('E-mail de test', 'Notificările Contur funcționează. Vei primi un e-mail când apare o factură nouă în e-Factura și când ai ceva de făcut.',
            [['title' => 'Exemplu', 'items' => [['title' => 'Furnizor SRL · F-123', 'detail' => 'emisă 2026-12-01 · 119,00 RON', 'url' => 'efactura', 'action' => 'Adaugă la achiziții']]]],
            (string) setting($db, 'app_url'));
        $via = sendOwnerEmail($db, $profile, ['to' => (string) ($profile['notification_email'] ?? ''), 'subject' => 'Contur - e-mail de test'] + $mail);
        respond(['via' => $via]);
    }
    if ($action === 'efactura-settings' && $method === 'POST') {
        $config = efConfig($db);
        $env = (string) ($input['env'] ?? '');
        $clientId = trim((string) ($input['client_id'] ?? ''));
        $secret = trim((string) ($input['client_secret'] ?? ''));
        if (!in_array($env, ['test', 'prod'], true) || !preg_match('/^[A-Za-z0-9._-]{8,200}$/D', $clientId)
            || ($secret !== '' && !preg_match('/^[\x21-\x7E]{8,300}$/D', $secret)) || ($secret === '' && $config['client_secret'] === '')) {
            throw new DomainException('Completează mediul, Client ID și Client Secret din profilul OAuth ANAF.');
        }
        if ($clientId !== $config['client_id']) {
            $config = ['env' => $env, 'client_id' => $clientId, 'client_secret' => $secret ?: $config['client_secret']];
        } else {
            $config['env'] = $env;
            $config['client_secret'] = $secret ?: $config['client_secret'];
        }
        efStore($db, $config);
        respond(['efactura' => efPublic($db)]);
    }
    if ($action === 'efactura-disconnect' && $method === 'POST') {
        $config = efConfig($db);
        foreach (['access_token', 'refresh_token', 'connected_at'] as $key) {
            $config[$key] = '';
        }
        $config['expires_at'] = $config['refresh_expires_at'] = 0;
        efStore($db, $config);
        respond(['efactura' => efPublic($db)]);
    }
    if ($action === 'efactura-connect' && $method === 'GET') {
        $config = efConfig($db);
        if ($config['client_id'] === '' || $config['client_secret'] === '') {
            throw new DomainException('Salvează mai întâi Client ID și Client Secret.');
        }
        $_SESSION['ef_state'] = bin2hex(random_bytes(16));
        $_SESSION['ef_started'] = time();
        header('Location: ' . EF_AUTHORIZE . '?' . http_build_query(['response_type' => 'code', 'client_id' => $config['client_id'],
            'redirect_uri' => efRedirectUri(), 'token_content_type' => 'jwt', 'state' => $_SESSION['ef_state']]), true, 302);
        exit;
    }
    if ($action === 'efactura-callback' && $method === 'GET') {
        $started = (int) ($_SESSION['ef_started'] ?? 0);
        $expected = (string) ($_SESSION['ef_state'] ?? '');
        unset($_SESSION['ef_state'], $_SESSION['ef_started']);
        $result = 'connected';
        try {
            if ($started < time() - 900 || (isset($_GET['state']) && !hash_equals($expected, (string) $_GET['state']))) {
                throw new DomainException('Cererea de conectare a expirat. Încearcă din nou.');
            }
            $code = (string) ($_GET['code'] ?? '');
            if (!preg_match('/^[A-Za-z0-9._~+\/=-]{4,2000}$/D', $code)) {
                throw new DomainException('ANAF nu a trimis codul de autorizare' . (isset($_GET['error']) ? ': ' . mb_substr((string) $_GET['error'], 0, 100) : '.'));
            }
            efExchange($db, $code, efRedirectUri());
        } catch (DomainException $failure) {
            $config = efConfig($db);
            $config['last_error'] = $failure->getMessage();
            efStore($db, $config);
            $result = 'error';
        }
        header('Location: ' . basePath() . 'efactura?' . http_build_query(['oauth' => $result]), true, 302);
        exit;
    }
    if ($action === 'efactura-sync' && $method === 'POST') {
        try {
            $result = efSync($db);
        } catch (DomainException $failure) {
            $config = efConfig($db);
            $config['last_error'] = $failure->getMessage();
            efStore($db, $config);
            throw $failure;
        }
        respond($result);
    }
    if (in_array($action, ['efactura-upload', 'efactura-status'], true) && $method === 'POST') {
        $id = (string) ($input['id'] ?? '');
        respond(['record' => $action === 'efactura-upload' ? efUpload($db, $id) : efCheck($db, $id)]);
    }
    if ($action === 'efactura-xml' && $method === 'GET') {
        $invoice = record($db, (string) ($_GET['id'] ?? ''));
        if ($invoice['kind'] !== 'invoices') {
            throw new DomainException('Alege o factură.');
        }
        $xml = efUbl($db, $invoice);
        header('Content-Type: application/xml; charset=utf-8');
        header("Content-Disposition: attachment; filename*=UTF-8''" . rawurlencode('efactura-' . $invoice['title'] . '.xml'));
        echo $xml;
        exit;
    }
    if ($action === 'efactura-attach' && $method === 'POST') {
        $message = (string) ($input['message'] ?? '');
        if (!preg_match('/^\d{1,30}$/D', $message)) {
            throw new DomainException('Alege factura din e-Factura.');
        }
        respond(['record' => efAttachToPurchase($db, (string) ($input['id'] ?? ''), $message)]);
    }
    if ($action === 'efactura-purchase' && $method === 'POST') {
        respond(['query' => efPurchasePrefill($db, (string) ($input['message'] ?? ''))]);
    }
    if (in_array($action, ['efactura-download', 'efactura-pdf'], true) && $method === 'GET') {
        $id = (string) ($_GET['message'] ?? '');
        if ($action === 'efactura-pdf') {
            $pdf = efPdf($db, $id);
            header('Content-Type: application/pdf');
            header('Content-Disposition: inline; filename="efactura-' . $id . '.pdf"');
            echo $pdf;
            exit;
        }
        $path = efDownload($db, $id);
        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="efactura-' . $id . '.zip"');
        readfile($path);
        exit;
    }
    if ($action === 'todo' && $method === 'POST') {
        $key = (string) ($input['key'] ?? '');
        if (!preg_match('/^[a-z0-9-]{1,20}(?::[A-Za-z0-9_-]{1,40}){0,3}$/D', $key)) {
            throw new DomainException('Sarcina este invalidă.');
        }
        $db->beginTransaction();
        query($db, 'UPDATE settings SET value = value WHERE name = ?', ['profile']);
        $done = json_decode(setting($db, 'todo_done') ?: '{}', true) ?: [];
        $limit = (new DateTimeImmutable('-500 days'))->format('Y-m-d');
        $done = array_filter($done, static fn($date): bool => is_string($date) && $date >= $limit);
        if (!empty($input['done'])) {
            $done[$key] = date('Y-m-d');
        } else {
            unset($done[$key]);
        }
        query($db, 'DELETE FROM settings WHERE name = ?', ['todo_done']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['todo_done', json($done)]);
        $db->commit();
        respond(['todoDone' => (object) $done]);
    }
    if ($action === 'delete' && $method === 'POST') {
        $db->beginTransaction();
        $existing = record($db, (string) ($input['id'] ?? ''));
        $purchase = $existing['kind'] === 'purchases';
        // Catalog items too: invoices keep their own copy of each line, so nothing issued changes.
        if (!$purchase && $existing['kind'] !== 'products' && ($existing['kind'] !== 'invoices' || ($existing['status'] ?? '') !== 'Ciornă')) {
            throw new DomainException('Doar ciornele de factură, achizițiile și articolele din catalog pot fi șterse.');
        }
        if ($existing['revision'] !== (int) ($input['revision'] ?? 0)) {
            throw new DomainException('Înregistrarea s-a modificat. Deschide-o din nou.');
        }
        if (!$purchase && !empty($existing['attachments'])) {
            throw new DomainException('Ciorna are documente atașate și nu poate fi ștearsă.');
        }
        query($db, 'DELETE FROM records WHERE id = ? AND revision = ?', [$existing['id'], $existing['revision']]);
        audit($db, $existing['id'], 'deleted', json(array_diff_key($existing, ['id' => 1, 'kind' => 1, 'revision' => 1])));
        $db->commit();
        // A purchase's documents go with it.
        foreach ($existing['attachments'] ?? [] as $file) {
            if (preg_match('/^[a-f0-9]{32}$/D', (string) $file['id'])) {
                @unlink(DATA . '/attachments/' . $file['id']);
            }
        }
        respond(['ok' => true]);
    }
    if ($action === 'detach' && $method === 'POST') {
        $db->beginTransaction();
        $existing = record($db, (string) ($input['id'] ?? ''));
        if ($existing['revision'] !== (int) ($input['revision'] ?? 0)) {
            throw new DomainException('Înregistrarea s-a modificat. Reîncarcă pagina.');
        }
        $fileId = (string) ($input['file'] ?? '');
        $kept = array_values(array_filter($existing['attachments'] ?? [], static fn(array $file): bool => $file['id'] !== $fileId));
        if (count($kept) === count($existing['attachments'] ?? []) || !preg_match('/^[a-f0-9]{32}$/D', $fileId)) {
            throw new DomainException('Documentul nu există.');
        }
        $values = array_diff_key($existing, array_flip(['id', 'kind', 'revision']));
        $values['attachments'] = $kept;
        $saved = writeRecord($db, $existing['kind'], $values, $existing);
        audit($db, $existing['id'], 'detach', json(['file' => $fileId]));
        $db->commit();
        @unlink(DATA . '/attachments/' . $fileId);
        respond(['record' => $saved]);
    }
    if ($action === 'totp-start' && $method === 'POST') {
        if (setting($db, 'totp')) {
            throw new DomainException('Autentificarea în doi pași este deja activă.');
        }
        $_SESSION['totp_pending'] = totpSecret();
        respond(['secret' => $_SESSION['totp_pending']]);
    }
    if ($action === 'totp-confirm' && $method === 'POST') {
        $secret = $_SESSION['totp_pending'] ?? '';
        $counter = totpInterval($secret, (string) ($input['code'] ?? ''));
        if ($counter === null || !password_verify((string) ($input['password'] ?? ''), setting($db, 'admin') ?: '')) {
            throw new DomainException('Verifică parola și codul din autentificator.');
        }
        $db->beginTransaction();
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['totp', $secret]);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['totp_counter', sprintf('%012d', $counter)]);
        $db->commit();
        unset($_SESSION['totp_pending']);
        respond(['ok' => true]);
    }
    if ($action === 'rate' && $method === 'GET') {
        respond(fx((string) ($_GET['date'] ?? ''), (string) ($_GET['currency'] ?? '')));
    }
    if ($action === 'payroll-estimate' && $method === 'POST') {
        respond(estimatePayroll($input));
    }
    if ($action === 'estimate' && $method === 'POST') {
        respond(estimate2026(records($db), $input));
    }
    if ($action === 'company' && $method === 'GET') {
        // Fills client details from ANAF (Romanian CUI) or VIES (EU VAT number).
        $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) ($_GET['code'] ?? '')));
        $country = strtoupper((string) ($_GET['country'] ?? ''));
        if (preg_match('/^([A-Z]{2})(.+)$/', $code, $prefixed)) {
            $country = $prefixed[1] === 'EL' ? 'GR' : $prefixed[1];
            $code = $prefixed[2];
        }
        $country = $country ?: 'RO';
        if ($country === 'RO') {
            if (!preg_match('/^\d{2,10}$/', $code)) {
                throw new DomainException('Introdu un CUI românesc valid (doar cifre, cu sau fără RO).');
            }
            [$status, $body] = efHttp('POST', 'https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva', ['Content-Type: application/json'],
                json_encode([['cui' => (int) $code, 'data' => date('Y-m-d')]]), 15);
            $company = $status === 200 ? parseAnafCompany(json_decode($body, true) ?: []) : null;
            if (!$company) {
                throw new DomainException($status === 200 ? 'ANAF nu are o firmă cu CUI-ul ' . $code . '.' : 'Serviciul ANAF nu răspunde acum. Încearcă din nou sau completează manual.');
            }
            respond(['company' => $company]);
        }
        if (!in_array($country, EF_EU, true) || !preg_match('/^[A-Z0-9]{2,14}$/', $code)) {
            throw new DomainException('Verificarea automată funcționează pentru CUI-uri românești și coduri de TVA din UE.');
        }
        $check = viesCheck(euVatCode($code, $country));
        respond(['company' => ['valid' => $check['valid'], 'title' => $check['name'], 'address' => $check['address'], 'country' => $country, 'vat_code' => euVatCode($code, $country),
            'type' => 'Firmă', 'source' => 'VIES']]);
    }
    if ($action === 'vies-check' && $method === 'POST') {
        // The official check of a client's EU VAT code; the local tax code is never sent.
        $client = record($db, (string) ($input['id'] ?? ''));
        if (($client['kind'] ?? '') !== 'clients' || !euCountry((string) ($client['country'] ?? ''))) {
            throw new DomainException('VIES se aplică doar clienților din alte state UE.');
        }
        if (($client['vat_code'] ?? '') === '') {
            throw new DomainException('Completează întâi codul TVA UE al clientului (de exemplu LT100014934011) și salvează.');
        }
        $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
        $requester = ($profile['vat_payer'] ?? '') === 'Da' ? 'RO' . preg_replace('/\D/', '', (string) ($profile['taxid'] ?? '')) : (string) ($profile['vat'] ?? '');
        $requester = $requester !== '' && !preg_match('/^[A-Z]{2}/i', $requester) ? 'RO' . $requester : $requester;
        respond(['record' => recordViesCheck($db, $client, viesCheck($client['vat_code'], $requester))]);
    }
    if ($action === 'correct-regime' && $method === 'POST') {
        $invoice = record($db, (string) ($input['id'] ?? ''));
        if (($invoice['kind'] ?? '') !== 'invoices') {
            throw new DomainException('Alege o factură emisă.');
        }
        respond(correctRegime($db, $invoice));
    }
    if ($action === 'mentions' && $method === 'POST') {
        respond(['mentions' => saveInvoiceMentions($db, $input)]);
    }
    if ($action === 'invoice-email' && $method === 'POST') {
        $invoice = record($db, (string) ($input['id'] ?? ''));
        if (($invoice['kind'] ?? '') !== 'invoices' || ($invoice['status'] ?? '') !== 'Emisă') {
            throw new DomainException('Se pot trimite doar facturile emise.');
        }
        $profile = json_decode(setting($db, 'profile') ?: '{}', true) ?: [];
        $pdf = null;
        if (!empty($input['pdf'])) {
            try {
                [$status, $body] = efHttp('POST', EF_TRANSFORM, ['Content-Type: text/plain'], efUbl($db, $invoice), 25);
                $pdf = $status === 200 && str_starts_with($body, '%PDF') ? $body : null;
            } catch (Throwable) {
                $pdf = null;    // the HTML copy is always attached; the ANAF PDF is a bonus
            }
        }
        // At most 20 e-mails per hour: protects the domain's reputation if something goes wrong.
        $recent = array_values(array_filter(json_decode(setting($db, 'mail_sent') ?: '[]', true) ?: [], static fn($time): bool => is_int($time) && $time > time() - 3600));
        if (count($recent) >= 20) {
            throw new DomainException('Ai trimis deja 20 de e-mailuri în ultima oră. Încearcă din nou mai târziu.');
        }
        $mail = invoiceEmail($invoice, $profile, $input, (string) file_get_contents(PUBLIC_DIR . '/assets/app.css'), $pdf);
        if (!mail($mail['to'], $mail['subject'], $mail['body'], $mail['headers'], '-f' . $mail['from'])) {
            throw new DomainException('Serverul nu a acceptat e-mailul. Verifică în hPanel că adresa expeditorului există (E-mailuri → Conturi).');
        }
        $recent[] = time();
        query($db, 'DELETE FROM settings WHERE name = ?', ['mail_sent']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['mail_sent', json_encode($recent)]);
        $invoice = record($db, $invoice['id']);   // may have changed while the PDF and the e-mail were being sent
        $log = $invoice['emails'] ?? [];
        $log[] = ['date' => date(DATE_ATOM), 'to' => $mail['to'], 'kind' => ($input['kind'] ?? '') === 'reminder' ? 'reminder' : 'invoice', 'pdf' => $mail['pdf']];
        $saved = writeRecord($db, 'invoices', ['emails' => array_slice($log, -20)] + array_diff_key($invoice, array_flip(['id', 'kind', 'revision'])), $invoice);
        respond(['record' => $saved, 'pdf' => $mail['pdf']]);
    }
    if ($action === 'recurring' && $method === 'POST') {
        respond(['recurring' => (object) saveRecurring($db, $input)]);
    }
    if ($action === 'request-done' && $method === 'POST') {
        respond(['record' => requestDone($db, (string) ($input['id'] ?? ''), ($input['done'] ?? true) !== false)]);
    }
    if ($action === 'reminder-done' && $method === 'POST') {
        respond(['record' => reminderDone($db, (string) ($input['id'] ?? ''))]);
    }
    if ($action === 'backup-settings' && $method === 'POST') {
        respond(['backup' => saveAutoBackup($db, $input)]);
    }
    if ($action === 'backup-run' && $method === 'POST') {
        set_time_limit(600);
        runAutoBackup($db, new DateTimeImmutable(), true);
        respond(['backup' => autoBackupPublic($db)]);
    }
    if ($action === 'backup-file' && $method === 'GET') {
        $name = is_string($_GET['name'] ?? null) ? $_GET['name'] : '';
        if (!preg_match('/^contur-[0-9-]{17}\.contur$/D', $name) || !is_file(backupDir() . '/' . $name)) {
            respond(['error' => 'Copia nu există.'], 404);
        }
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="' . $name . '"');
        header('Content-Length: ' . filesize(backupDir() . '/' . $name));
        readfile(backupDir() . '/' . $name);
        exit;
    }
    if ($action === 'odometer' && $method === 'POST') {
        respond(['odometer' => (object) saveOdometer($db, $input)]);
    }
    if ($action === 'features' && $method === 'POST') {
        $off = array_values(array_intersect(array_keys(FEATURES), array_map('strval', (array) ($input['off'] ?? []))));
        $db->beginTransaction();
        query($db, 'DELETE FROM settings WHERE name = ?', ['features_off']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['features_off', json($off)]);
        $db->commit();
        respond(['featuresOff' => $off]);
    }
    if ((str_starts_with((string) $action, 'scout-') || str_starts_with((string) $action, 'chat-') || in_array($action, ['receipt-read', 'catalog-translate', 'tax-prefill'], true)) && $method === 'POST' && !featureOn($db, 'scout')) {
        throw new DomainException('Asistentul AI este dezactivat. Îl poți porni din Setări → Funcții.');
    }
    if ($action === 'theme' && $method === 'POST') {
        $theme = is_string($input['theme'] ?? null) ? $input['theme'] : '';
        if (!isset(THEMES[$theme])) {
            throw new DomainException('Alege o temă din listă.');
        }
        $db->beginTransaction();
        query($db, 'DELETE FROM settings WHERE name = ?', ['theme']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['theme', $theme]);
        $db->commit();
        respond(['theme' => $theme]);
    }
    if ($action === 'language' && $method === 'POST') {
        $language = is_string($input['language'] ?? null) ? $input['language'] : '';
        if (!isset(LANGUAGES[$language])) {
            throw new DomainException('Alege o limbă din listă.');
        }
        $db->beginTransaction();
        query($db, 'DELETE FROM settings WHERE name = ?', ['ui_language']);
        query($db, 'INSERT INTO settings VALUES (?, ?)', ['ui_language', $language]);
        $db->commit();
        respond(['language' => $language]);
    }
    if ($action === 'logo' && $method === 'POST') {
        respond(['logo' => saveLogo($db, $input)]);
    }
    if ($action === 'holder' && $method === 'POST') {
        respond(['holder' => saveHolder($db, $input)]);
    }
    if ($action === 'profile' && $method === 'POST') {
        $profile = json_decode(setting($db, 'profile') ?: '{}', true, 512, JSON_THROW_ON_ERROR);
        $values = fieldValues(['title' => $input['name'] ?? ''] + $input, [
            'title' => '', 'taxid' => '', 'address' => '', 'city' => '', 'county' => '', 'iban' => '', 'vat' => '', 'vat_since' => '', 'registration' => '', 'notification_email' => '',
            'bank_accounts' => '', 'vat_payer' => ['Regim TVA', 'Da', 'Nu'], 'due_days' => '', 'mail_from' => '', 'phone' => '', 'email' => '', 'website' => '',
        ]);
        foreach (['phone', 'email', 'website'] as $key) {
            if (!array_key_exists($key, $input)) {
                $values[$key] = (string) ($profile[$key] ?? '');    // forms that do not show them keep them
            }
        }
        if ($values['email'] !== '' && !filter_var($values['email'], FILTER_VALIDATE_EMAIL)) {
            throw new DomainException('Adresa de e-mail de contact nu este validă.');
        }
        if (mb_strlen($values['phone']) > 40 || mb_strlen($values['website']) > 200) {
            throw new DomainException('Telefonul sau site-ul este prea lung.');
        }
        if (!array_key_exists('due_days', $input)) {
            $values['due_days'] = $profile['due_days'] ?? '0';
        }
        if (!preg_match('/^\d{1,4}$/D', $values['due_days']) || (int) $values['due_days'] > 3650) {
            throw new DomainException('Introdu un număr întreg de zile între 0 și 3650 pentru scadență.');
        }
        $values['due_days'] = (string) (int) $values['due_days'];
        if ($values['county'] !== '' && !in_array($values['county'], EF_COUNTIES, true)) {
            throw new DomainException('Alege județul din listă.');
        }
        if ($values['mail_from'] && !filter_var($values['mail_from'], FILTER_VALIDATE_EMAIL)) {
            throw new DomainException('Adresa expeditorului nu este validă.');
        }
        if ($values['notification_email'] && !filter_var($values['notification_email'], FILTER_VALIDATE_EMAIL)) {
            throw new DomainException('Introdu o adresă de e-mail validă.');
        }
        $values['name'] = $values['title'];
        query($db, 'UPDATE settings SET value = ? WHERE name = ?', [json($values), 'profile']);
        respond(['ok' => true]);
    }
    if (in_array($action, ['save', 'issue', 'amend', 'check', 'storno', 'attach'], true) && $method === 'POST') {
        $db->beginTransaction();
        if ($action === 'issue' || ($input['kind'] ?? '') === 'series') {
            // Serialize series edits and assignments before reading existing invoice numbers.
            query($db, 'UPDATE settings SET value = value WHERE name = ?', ['profile']);
        }
        $existing = empty($input['id']) ? null : record($db, (string) $input['id']);
        if ($existing && $existing['revision'] !== (int) ($input['revision'] ?? 0)) {
            throw new DomainException('Înregistrarea s-a modificat. Deschide din nou formularul.');
        }
        $kind = $existing['kind'] ?? ($input['kind'] ?? '');
        if (!isset(MODULES[$kind])) {
            throw new DomainException('Secțiunea este invalidă.');
        }
        if ($action === 'check') {
            $step = (string) ($input['step'] ?? '');
            $status = (string) ($input['status'] ?? '');
            if ($kind !== 'employees' || !$existing || !isset(HIRING[$step])) {
                throw new DomainException('Pasul selectat este invalid.');
            }
            $allowed = ['Finalizat', 'Deschis'];
            if (HIRING[$step][1] === 'După caz') {
                $allowed = array_merge($allowed, ['Nu se aplică', 'Obligatoriu']);
            } elseif (HIRING[$step][1] === 'Opțional') {
                $allowed[] = 'Sărit';
            }
            if (!in_array($status, $allowed, true)) {
                throw new DomainException('Această stare nu se aplică pasului.');
            }
            $values = array_diff_key($existing, array_flip(['id', 'kind', 'revision']));
            $when = (string) ($input['date'] ?? '');
            if ($step === 'reges' && $status === 'Finalizat' && (!dateValue($when) || $when > date('Y-m-d'))) {
                throw new DomainException('Introdu data transmiterii în REGES-ONLINE.');
            }
            $values['checks'][$step] = ['status' => $status, 'date' => $when ?: date('Y-m-d')];
            $saved = writeRecord($db, $kind, $values, $existing);
        } elseif ($action === 'attach') {
            $file = $_FILES['file'] ?? null;
            if (!$existing || !$file || $file['error'] !== UPLOAD_ERR_OK || $file['size'] > 10 * 1024 * 1024 || $file['size'] < 1) {
                throw new DomainException('Alege un document de maximum 10 MB.');
            }
            $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
            $name = mb_substr(basename($file['name']), 0, 240);
            if (in_array($mime, ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'], true)) {
                // A phone photo the browser could not turn into JPEG (it does in Safari): the server tries.
                if (!heicToJpeg($file['tmp_name'])) {
                    throw new DomainException('Poza e în format HEIC și nu am putut-o converti. Deschide aplicația în Safari sau trimite poza ca JPEG.');
                }
                [$mime, $name] = ['image/jpeg', preg_replace('/\.hei[cf]$/i', '', $name) . '.jpg'];
            }
            if (!in_array($mime, ['application/pdf', 'image/jpeg', 'image/png', 'application/zip', 'application/xml', 'text/xml'], true)) {
                throw new DomainException('Alege un PDF, JPEG, PNG, HEIC, XML sau ZIP.');
            }
            $fileId = bin2hex(random_bytes(16));
            $dir = DATA . '/attachments';
            if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
                throw new DomainException('Spațiul pentru documente nu este disponibil.');
            }
            if (!move_uploaded_file($file['tmp_name'], $dir . '/' . $fileId)) {
                throw new DomainException('Documentul nu a putut fi încărcat.');
            }
            chmod($dir . '/' . $fileId, 0600);
            $values = array_diff_key($existing, array_flip(['id', 'kind', 'revision']));
            $values['attachments'][] = ['id' => $fileId, 'name' => $name, 'mime' => $mime]
                + ($kind === 'documents' && !empty($input['signed']) ? ['signed' => true, 'added' => date('Y-m-d')] : []);
            $saved = writeRecord($db, $kind, $values, $existing);
        } elseif ($action === 'storno') {
            $saved = stornoDraft($db, $existing);
        } else {
            if ($kind === 'transactions' && !$existing && isset($input['fingerprint'])) {
                $fingerprint = (string) $input['fingerprint'];
                if (!preg_match('/^[a-f0-9]{64}$/D', $fingerprint)) {
                    throw new DomainException('Identificator de extras invalid.');
                }
                try {
                    query($db, 'INSERT INTO imported_lines VALUES (?)', [$fingerprint]);
                } catch (PDOException $error) {
                    if ($error->getCode() === '23000') {
                        throw new DomainException('Rândul a fost deja importat din acest extras.');
                    }
                    throw $error;
                }
            }
            if (in_array($action, ['issue', 'amend'], true) && $kind !== 'invoices') {
                throw new DomainException('Alege o factură.');
            }
            $saved = $kind === 'invoices' ? saveInvoice($db, $input, $existing, $action === 'issue', $action === 'amend') : saveStandard($db, $kind, $input, $existing);
        }
        $db->commit();
        $message = (string) ($input['efactura_message'] ?? '');
        if ($kind === 'purchases' && !$existing && preg_match('/^\d{1,30}$/D', $message)) {
            try {
                $saved = efAttachToPurchase($db, $saved['id'], $message);
            } catch (Throwable) {
                respond(['record' => $saved, 'attachError' => 'Achiziția a fost salvată, dar factura din e-Factura nu a putut fi atașată. Descarc-o de pe pagina e-Factura și atașeaz-o.']);
            }
        }
        respond(['record' => $saved]);
    }
    if ($action === 'file' && $method === 'GET') {
        $item = record($db, (string) ($_GET['record'] ?? ''));
        foreach ($item['attachments'] ?? [] as $file) {
            if ($file['id'] === ($_GET['id'] ?? '')) {
                audit($db, $item['id'], 'download', json(['file' => $file['id']]));
                header('Content-Type: ' . $file['mime']);
                header("Content-Disposition: attachment; filename*=UTF-8''" . rawurlencode($file['name']));
                readfile(DATA . '/attachments/' . $file['id']);
                exit;
            }
        }
        respond(['error' => 'Documentul nu există.'], 404);
    }
    if ($action === 'export' && $method === 'GET') {
        $period = (string) ($_GET['period'] ?? '');
        $file = tempnam(sys_get_temp_dir(), 'contur-export-');
        try {
            accountantExport($db, $period, $file);
            header('Content-Type: application/zip');
            header('Content-Disposition: attachment; filename="contur-' . $period . '.zip"');
            header('Content-Length: ' . filesize($file));
            readfile($file);
        } finally {
            @unlink($file);
        }
        exit;
    }
    if ($action === 'register' && $method === 'GET') {
        $year = (string) ($_GET['year'] ?? date('Y'));
        if (!preg_match('/^\d{4}$/D', $year)) {
            throw new DomainException('Alege anul.');
        }
        $items = array_filter(records($db, 'transactions'), static fn(array $row): bool => str_starts_with($row['date'], $year . '-'));
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="registru-incasari-plati-' . $year . '.csv"');
        $out = fopen('php://output', 'w');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, REGISTER_HEADER, ';', '"', '');
        $safe = static fn($value): string => preg_match('/^\s*[=+\-@\t\r]/u', (string) $value) && !preg_match('/^-?\d+(\.\d+)?$/D', (string) $value) ? "'" . $value : (string) $value;
        foreach (registerLines(array_values($items)) as $line) {
            fputcsv($out, array_map($safe, $line), ';', '"', '');
        }
        exit;
    }
    respond(['error' => 'Acțiunea nu există.'], 404);
} catch (DomainException | JsonException $error) {
    if (isset($db) && $db->inTransaction()) {
        $db->rollBack();
    }
    respond(['error' => $error instanceof DomainException ? $error->getMessage() : 'Datele trimise sunt invalide.'], 422);
} catch (Throwable $error) {
    if (isset($db) && $db->inTransaction()) {
        $db->rollBack();
    }
    error_log($error::class . ' in ' . basename($error->getFile()) . ':' . $error->getLine());
    respond(['error' => 'Operațiunea nu a putut fi finalizată. Verifică datele și încearcă din nou.'], 500);
}
