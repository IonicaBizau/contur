<?php
declare(strict_types=1);

date_default_timezone_set('Europe/Bucharest');
define('ROOT', dirname(__DIR__));
define('DATA', getenv('PFA_STORAGE') ?: ROOT . '/var');

function db(array $config): PDO
{
    return new PDO($config['dsn'], $config['user'] ?? null, $config['password'] ?? null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
}

// MySQL on shared hosting closes idle connections; after a long wait for another service, continue on a fresh one.
function dbAlive(PDO $db): PDO
{
    try {
        @$db->query('SELECT 1');
        return $db;
    } catch (PDOException) {
        return db(connectionConfig() ?? throw new RuntimeException('Aplicația nu este instalată.'));
    }
}

function query(PDO $db, string $sql, array $params = []): PDOStatement
{
    $statement = $db->prepare($sql);
    $statement->execute($params);
    return $statement;
}

function schema(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS settings (name VARCHAR(80) PRIMARY KEY, value TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS records (
        id CHAR(32) PRIMARY KEY, kind VARCHAR(40) NOT NULL, payload TEXT NOT NULL,
        revision INTEGER NOT NULL, updated_at VARCHAR(32) NOT NULL
    )');
    $db->exec('CREATE TABLE IF NOT EXISTS invoice_numbers (
        series VARCHAR(30) NOT NULL, number BIGINT NOT NULL, record_id CHAR(32) NOT NULL UNIQUE,
        PRIMARY KEY (series, number)
    )');
    $db->exec('CREATE TABLE IF NOT EXISTS imported_lines (fingerprint CHAR(64) PRIMARY KEY)');
    $db->exec('CREATE TABLE IF NOT EXISTS audit_log (
        id CHAR(32) PRIMARY KEY, record_id CHAR(32) NOT NULL, action VARCHAR(40) NOT NULL,
        created_at VARCHAR(32) NOT NULL, snapshot TEXT NOT NULL
    )');
}

// Features turned off in Settings (keys of FEATURES).
function featuresOff(PDO $db): array
{
    return array_values(array_intersect(array_keys(FEATURES), json_decode(setting($db, 'features_off') ?: '[]', true) ?: []));
}

function featureOn(PDO $db, string $key): bool
{
    return !in_array($key, featuresOff($db), true);
}

function setting(PDO $db, string $name): ?string
{
    $result = query($db, 'SELECT value FROM settings WHERE name = ?', [$name])->fetchColumn();
    return $result === false ? null : $result;
}

function json(array $data): string
{
    return json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
}

function h(string $text): string
{
    return htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function dateValue(string $value): bool
{
    return preg_match('/^\d{4}-\d{2}-\d{2}$/D', $value) === 1
        && checkdate((int) substr($value, 5, 2), (int) substr($value, 8, 2), (int) substr($value, 0, 4));
}

function money(string $value, int $scale = 2): string
{
    if (!preg_match('/^-?\d{1,12}(?:\.\d{1,8})?$/D', $value)) {
        throw new DomainException('Introdu o valoare numerică validă.');
    }
    return bcadd($value, str_starts_with($value, '-') ? '-0.' . str_repeat('0', $scale) . '5' : '0.' . str_repeat('0', $scale) . '5', $scale);
}

function connectionConfig(): ?array
{
    $path = DATA . '/connection.json';
    return is_file($path) ? json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR) : null;
}

function records(PDO $db, ?string $kind = null): array
{
    $rows = $kind === null
        ? query($db, 'SELECT * FROM records ORDER BY updated_at DESC')->fetchAll()
        : query($db, 'SELECT * FROM records WHERE kind = ? ORDER BY updated_at DESC', [$kind])->fetchAll();
    return array_map(static function (array $row): array {
        return ['id' => $row['id'], 'kind' => $row['kind'], 'revision' => (int) $row['revision']]
            + json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
    }, $rows);
}

function audit(PDO $db, string $id, string $action, string $snapshot): void
{
    query($db, 'INSERT INTO audit_log VALUES (?, ?, ?, ?, ?)', [
        bin2hex(random_bytes(16)), $id, $action, date(DATE_ATOM), $snapshot,
    ]);
}

function record(PDO $db, string $id): array
{
    $row = query($db, 'SELECT * FROM records WHERE id = ?', [$id])->fetch();
    if (!$row) {
        throw new DomainException('Înregistrarea nu există.');
    }
    return ['id' => $row['id'], 'kind' => $row['kind'], 'revision' => (int) $row['revision']]
        + json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
}

function writeRecord(PDO $db, string $kind, array $input, ?array $existing = null): array
{
    $id = $existing['id'] ?? bin2hex(random_bytes(16));
    $revision = ($existing['revision'] ?? 0) + 1;
    $payload = json($input);
    $updatedAt = $kind === 'invoices' ? (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP') : date(DATE_ATOM);
    if ($existing === null) {
        query($db, 'INSERT INTO records VALUES (?, ?, ?, ?, ?)', [$id, $kind, $payload, $revision, $updatedAt]);
    } else {
        $statement = query($db, 'UPDATE records SET payload = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?',
            [$payload, $revision, $updatedAt, $id, $existing['revision']]);
        if ($statement->rowCount() !== 1) {
            throw new DomainException('Înregistrarea s-a modificat. Deschide din nou formularul.');
        }
    }
    audit($db, $id, $existing === null ? 'created' : 'updated', $payload);
    return ['id' => $id, 'kind' => $kind, 'revision' => $revision] + $input;
}

// Folder the app is served from, with slashes at both ends: "/" or "/contur/".
function basePath(): string
{
    $folder = trim(str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/'))), '/.');
    $base = $folder === '' ? '/' : '/' . $folder . '/';
    // When the domain is mapped to a subfolder, the visitor's address does not contain that folder.
    return str_starts_with((string) ($_SERVER['REQUEST_URI'] ?? $base), $base) ? $base : '/';
}

// Browser tab icon; the same files for the app and for the shared report.
function iconLinks(): string
{
    $assets = htmlspecialchars(basePath(), ENT_QUOTES) . 'assets/';
    return '<link rel="icon" href="' . $assets . 'icon.svg" type="image/svg+xml"><link rel="alternate icon" href="' . htmlspecialchars(basePath(), ENT_QUOTES) . 'favicon.ico" sizes="16x16 32x32 48x48">'
        . '<link rel="apple-touch-icon" href="' . $assets . 'icon-180.png">'
        . '<link rel="manifest" href="' . htmlspecialchars(basePath(), ENT_QUOTES) . 'manifest.webmanifest"><meta name="theme-color" content="#285138">';
}

// What follows the base in the address, without the query: "invoices/new".
function requestPath(): string
{
    $path = substr(explode('?', (string) ($_SERVER['REQUEST_URI'] ?? '/'), 2)[0], strlen(basePath()));
    return $path === 'index.php' ? '' : rawurldecode($path);
}
