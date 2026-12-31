<?php
declare(strict_types=1);

// Flora Villas accounts API. Returns JSON only; every screen is in the website.
// Admins create all accounts. There is no sign-up.

ini_set('display_errors', '0');
// Errors go to the private folder, never to a file next to the website.
if (is_dir(dirname(__DIR__) . '/floravillas-private') && empty(config()['insecure_http_for_tests'])) {
    $log = dirname(__DIR__) . '/floravillas-private/errors.log';
    if (is_file($log) && filesize($log) > 1000000) {
        rename($log, "$log.old");
    }
    ini_set('log_errors', '1');
    ini_set('error_log', $log);
}
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

require __DIR__ . '/money.php';
require __DIR__ . '/moves.php';
require __DIR__ . '/photos.php';
require __DIR__ . '/overview.php';
require __DIR__ . '/listings.php';
require __DIR__ . '/push.php';
require __DIR__ . '/signin.php';
require __DIR__ . '/enquiries.php';

const COOKIE = 'fv_session';
const TEMP_DAYS = 30;
const MAX_IMPORT = 100;
// One fixed strength on every PHP version, so that all sign-in checks take equally long.
const HASH_COST = 12;
// The hash of a random text nobody knows, checked when a login name does not exist.
const NOBODY = '$2y$12$J/X3Y.Cdf.gUaqzwMRH6heW5eLiNi3IlZgSCM9bXAhU/AYGNVcB5i';

final class Fail extends Exception
{
    public function __construct(public int $status, string $message, public array $extra = [])
    {
        parent::__construct($message);
    }
}

function send(int $status, array $body): never
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

set_exception_handler(function (Throwable $e): void {
    if ($e instanceof Fail) {
        send($e->status, ['error' => $e->getMessage()] + $e->extra);
    }
    // A database message can hold someone's details, so only its code is kept.
    $what = $e instanceof PDOException ? 'code ' . $e->getCode() : $e->getMessage();
    error_log('floravillas: ' . get_class($e) . ": $what at " . basename($e->getFile()) . ':' . $e->getLine());
    send(500, ['error' => 'Something went wrong on our side. Please try again.']);
});

function config(): array
{
    static $config = null;
    if ($config === null) {
        $file = dirname(__DIR__) . '/floravillas-private/config.php';
        $config = is_file($file) ? require $file : [];
        if (empty($config['db_name']) && !onFile($config)) {
            throw new Fail(503, 'Online accounts are not open yet. For help, use the email addresses below.');
        }
    }
    return $config;
}

/** True when the data is kept in one SQLite file next to this config, instead of in MySQL. */
function onFile(?array $config = null): bool
{
    return (($config ?? config())['sqlite'] ?? null) === true;
}

/** The code that creates the first admin: from the config file, or from the file that the deploy made. */
function setupCode(): string
{
    $key = (string) (config()['setup_key'] ?? '');
    $file = dirname(__DIR__) . '/floravillas-private/setup-code.txt';
    return $key !== '' || !is_file($file) ? $key : trim((string) file_get_contents($file));
}

function openFile(): PDO
{
    if (!in_array('sqlite', PDO::getAvailableDrivers(), true)) {
        throw new Fail(503, 'The server needs the pdo_sqlite extension for PHP. Switch it on in cPanel, under Select PHP Version.');
    }
    $file = dirname(__DIR__) . '/floravillas-private/portal.sqlite';
    if (!is_file($file)) {
        touch($file);
        chmod($file, 0600);
    }
    $db = new PDO("sqlite:$file", null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 30, // seconds to wait while someone else is saving
    ]);
    $db->exec('PRAGMA foreign_keys = ON');
    return $db;
}

function db(): PDO
{
    static $db = null;
    if ($db === null) {
        $c = config();
        if (onFile()) {
            $db = openFile();
            prepareTables($db);
            return $db;
        }
        $db = new PDO("mysql:host={$c['db_host']};dbname={$c['db_name']};charset=utf8mb4", $c['db_user'], $c['db_pass'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        prepareTables($db);
    }
    return $db;
}

/** Creates or updates the tables when the schema file has changed since the last visit. */
function prepareTables(PDO $db): void
{
    $file = __DIR__ . (onFile() ? '/schema.sqlite.sql' : '/schema.sql');
    $version = (string) md5_file($file);
    $current = function () use ($db): string {
        try {
            return (string) $db->query("SELECT v FROM meta WHERE k = 'schema'")->fetchColumn();
        } catch (PDOException) {
            return ''; // a new database
        }
    };
    if ($current() === $version) {
        return;
    }
    onFile() ? $db->exec('BEGIN IMMEDIATE') : $db->query("SELECT GET_LOCK('floravillas_schema', 20)")->fetchColumn();
    if ($current() !== $version) {
        foreach (array_filter(array_map('trim', explode(';', (string) preg_replace('/^--.*$/m', '', (string) file_get_contents($file))))) as $sql) {
            $db->exec($sql);
        }
        $db->prepare("REPLACE INTO meta (k, v) VALUES ('schema', ?)")->execute([$version]);
    }
    onFile() ? $db->exec('COMMIT') : $db->query("SELECT RELEASE_LOCK('floravillas_schema')")->fetchColumn();
}

/** One person saves at a time in a SQLite file, so take the turn at the start instead of halfway. */
function begin(): void
{
    onFile() ? db()->exec('BEGIN IMMEDIATE') : db()->beginTransaction();
}

function commit(): void
{
    onFile() ? db()->exec('COMMIT') : db()->commit();
}

function rollBack(): void
{
    onFile() ? db()->exec('ROLLBACK') : db()->rollBack();
}

function q(string $sql, array $args = []): PDOStatement
{
    $s = db()->prepare($sql);
    $s->execute($args);
    return $s;
}

function at(int $offset = 0): string
{
    return gmdate('Y-m-d H:i:s', time() + $offset);
}

/** Notes that someone from the office looked at other people's details. The same page counts once an hour. */
function auditView(array $viewer, string $what, ?int $target = null): void
{
    if (!q("SELECT 1 FROM audit_log WHERE actor_id = ? AND action = 'viewed' AND detail = ? AND at > ?", [$viewer['id'], $what, at(-3600)])->fetchColumn()) {
        audit((int) $viewer['id'], 'viewed', $target, $what);
    }
}

function audit(?int $actor, string $action, ?int $target = null, string $detail = ''): void
{
    q('INSERT INTO audit_log (actor_id, action, target_id, detail, at) VALUES (?,?,?,?,?)', [$actor, $action, $target, mb_substr($detail, 0, 255), at()]);
}

// ---------- input ----------

function hashOf(string $password): string
{
    return password_hash($password, PASSWORD_BCRYPT, ['cost' => HASH_COST]);
}

function text(array $in, string $key, string $label, int $max, bool $required = true): ?string
{
    $v = $in[$key] ?? '';
    if (!is_string($v)) {
        throw new Fail(422, "$label is not valid.");
    }
    $v = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v) ?? '');
    if ($v === '') {
        if ($required) {
            throw new Fail(422, "$label is missing.");
        }
        return null;
    }
    if (mb_strlen($v) > $max) {
        throw new Fail(422, "$label is too long.");
    }
    return $v;
}

function choice(array $in, string $key, string $label, array $allowed, string $default): string
{
    $v = $in[$key] ?? $default;
    $v = is_string($v) ? strtolower(trim($v)) : '';
    if ($v === '') {
        $v = $default;
    }
    if (!in_array($v, $allowed, true)) {
        throw new Fail(422, "$label must be " . implode(' or ', $allowed) . '.');
    }
    return $v;
}

/** The details an admin enters for one person. */
function person(array $in): array
{
    $role = choice($in, 'role', 'Access', ['resident', 'shareholder', 'admin', 'reader', 'agent'], 'resident');
    $unit = text($in, 'unit', 'Unit number', 5, $role === 'resident');
    if ($unit !== null && !preg_match('/^[1-9][0-9]{0,3}[A-Za-z]?$/', $unit)) {
        throw new Fail(422, 'Unit number must be a number, such as 130.');
    }
    $email = text($in, 'email', 'Email', 190, false);
    if ($email !== null && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        throw new Fail(422, 'Email is not valid.');
    }
    return [
        'first_name' => text($in, 'first_name', 'First name', 80),
        'last_name' => text($in, 'last_name', 'Surname', 80),
        'email' => $email === null ? null : mb_strtolower($email),
        'phone' => text($in, 'phone', 'Phone', 30, false),
        'role' => $role,
        'unit' => $unit === null ? null : strtoupper($unit),
        'relation' => $unit === null ? null : choice($in, 'relation', 'Owner or tenant', ['owner', 'tenant'], 'owner'),
    ];
}

function checkPassword(mixed $new, array $user): string
{
    if (!is_string($new) || mb_strlen($new) < 10) {
        throw new Fail(422, 'Use at least 10 characters.');
    }
    if (strlen($new) > 72) {
        throw new Fail(422, 'Use at most 72 characters.');
    }
    $lower = mb_strtolower($new);
    foreach ([$user['login'], $user['email'] ?? null] as $known) {
        if ($known && $lower === mb_strtolower($known)) {
            throw new Fail(422, 'Your password cannot be your login name or email.');
        }
    }
    if (preg_match('/^(.)\1*$/u', $new) || in_array($lower, ['1234567890', 'password12', 'password123', 'qwertyuiop', 'floravillas'], true)) {
        throw new Fail(422, 'That password is too easy to guess.');
    }
    return $new;
}

// ---------- sessions ----------

function setSession(string $token, int $expires): void
{
    setcookie(COOKIE, $token, [
        'expires' => $expires,
        'path' => '/api',
        'secure' => empty(config()['insecure_http_for_tests']),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}

function startSession(array $user): void
{
    $life = STAY[$user['role']][1];
    $token = bin2hex(random_bytes(32));
    q('DELETE FROM sessions WHERE expires_at < ?', [at()]);
    q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', [hash('sha256', $token), $user['id'], at($life)]);
    q('DELETE FROM session_use WHERE token_hash NOT IN (SELECT token_hash FROM sessions)');
    q('INSERT INTO session_use (token_hash, seen_at) VALUES (?,?)', [hash('sha256', $token), at()]);
    setSession($token, time() + $life);
}

function currentUser(): ?array
{
    $token = $_COOKIE[COOKIE] ?? '';
    if (!is_string($token) || $token === '') {
        return null;
    }
    $mark = hash('sha256', $token);
    $u = q('SELECT u.*, s.expires_at, v.seen_at FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN session_use v ON v.token_hash = s.token_hash WHERE s.token_hash = ? AND u.active = 1', [$mark])->fetch();
    if (!$u) {
        return null;
    }
    $u['left'] = sessionLeft($u);
    if ($u['left'] === 0) {
        q('DELETE FROM sessions WHERE token_hash = ?', [$mark]);
        return null;
    }
    // A request that the page makes by itself does not count as activity.
    if (($_GET['quiet'] ?? '') !== '1' && strtotime($u['seen_at'] . ' UTC') < time() - 30) {
        q('UPDATE session_use SET seen_at = ? WHERE token_hash = ?', [at(), $mark]);
        $u['seen_at'] = at();
        $u['left'] = sessionLeft($u);
    }
    return $u;
}

function requireUser(bool $passwordSet = true, bool $secondStep = true): array
{
    $user = currentUser() ?? throw new Fail(401, 'Please sign in.');
    if ($passwordSet && $user['must_change']) {
        throw new Fail(403, 'Choose your own password first.');
    }
    if ($passwordSet && $secondStep && $user['role'] === 'admin' && !hasTwoStep((int) $user['id'])) {
        throw new Fail(403, 'Admins must turn on two-step sign-in first. Open your account page.');
    }
    return $user;
}

function requireAdmin(): array
{
    $user = requireUser();
    if ($user['role'] !== 'admin') {
        throw new Fail(403, 'Only an admin can do this.');
    }
    return $user;
}

/** Counts this try before checking it, so that parallel guesses are counted too. */
function countTry(string $login): void
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    $since = at(-900);
    q('DELETE FROM login_attempts WHERE at < ?', [at(-86400)]);
    q('INSERT INTO login_attempts (login, ip, at) VALUES (?,?,?)', [mb_substr($login, 0, 190), $ip, at()]);
    $byLogin = (int) q('SELECT COUNT(*) FROM login_attempts WHERE login = ? AND at > ?', [mb_substr($login, 0, 190), $since])->fetchColumn();
    $byIp = (int) q('SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND at > ?', [$ip, $since])->fetchColumn();
    $today = (int) q('SELECT COUNT(*) FROM login_attempts WHERE login = ?', [mb_substr($login, 0, 190)])->fetchColumn();
    if ($today > 30) {
        throw new Fail(429, 'Too many wrong tries today. Try again tomorrow, or ask the office for a new password.');
    }
    if ($byLogin === 9) {
        audit(null, 'sign_in_blocked', null, 'from ' . $ip);
    }
    if ($byLogin > 8 || $byIp > 40) {
        throw new Fail(429, 'Too many tries. Please wait 15 minutes and try again.');
    }
}

/** At most this many changes a minute for one person, or for one connection when nobody is signed in. */
function limitRate(): void
{
    $u = currentUser();
    $who = $u ? "u{$u['id']}" : 'ip' . ($_SERVER['REMOTE_ADDR'] ?? '');
    $most = !$u ? 60 : ($u['role'] === 'admin' ? 400 : 90); // an admin uploads a PDF for each unit
    $minute = intdiv(time(), 60);
    q('DELETE FROM rate WHERE minute < ?', [$minute - 2]);
    if (!q('UPDATE rate SET n = n + 1 WHERE who = ? AND minute = ?', [$who, $minute])->rowCount()) {
        try {
            q('INSERT INTO rate (who, minute, n) VALUES (?,?,1)', [$who, $minute]);
        } catch (PDOException) {
            q('UPDATE rate SET n = n + 1 WHERE who = ? AND minute = ?', [$who, $minute]); // two at the same moment
        }
    }
    if ((int) q('SELECT n FROM rate WHERE who = ? AND minute = ?', [$who, $minute])->fetchColumn() > $most) {
        header('Retry-After: 60');
        throw new Fail(429, 'That is a lot at once. Please wait a minute and try again.');
    }
}

// ---------- people ----------

function tempPassword(): string
{
    $letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes: i, l, o, 0, 1
    $out = '';
    for ($i = 0; $i < 12; $i++) {
        $out .= ($i && $i % 4 === 0 ? '-' : '') . $letters[random_int(0, strlen($letters) - 1)];
    }
    return $out;
}

function newLogin(array $p): string
{
    $ascii = iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $p['first_name']) ?: '';
    $name = preg_replace('/[^a-z]/', '', strtolower($ascii)) ?: 'home';
    $base = ($p['unit'] ? strtolower($p['unit']) . '-' : '') . substr($name, 0, 40);
    for ($i = 1; ; $i++) {
        $login = $i === 1 ? $base : $base . $i;
        if (!q('SELECT 1 FROM users WHERE login = ?', [$login])->fetchColumn()) {
            return $login;
        }
    }
}

function checkUnique(array $p, int $except = 0): void
{
    if ($p['email'] && q('SELECT 1 FROM users WHERE email = ? AND id <> ?', [$p['email'], $except])->fetchColumn()) {
        throw new Fail(409, "{$p['email']} already belongs to another person.");
    }
    if (q('SELECT 1 FROM users WHERE first_name = ? AND last_name = ? AND unit ' . (onFile() ? 'IS' : '<=>') . ' ? AND id <> ?', [$p['first_name'], $p['last_name'], $p['unit'], $except])->fetchColumn()) {
        throw new Fail(409, "{$p['first_name']} {$p['last_name']} already has a login" . ($p['unit'] ? " for unit {$p['unit']}." : '.'));
    }
}

/** Creates a login and returns the slip. This is the only time the temporary password can be read. */
function createPerson(array $p, int $actor): array
{
    checkUnique($p);
    $login = newLogin($p);
    $temp = tempPassword();
    q(
        'INSERT INTO users (login, first_name, last_name, email, phone, role, unit, relation, password_hash, temp_expires, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [$login, $p['first_name'], $p['last_name'], $p['email'], $p['phone'], $p['role'], $p['unit'], $p['relation'], hashOf($temp), at(TEMP_DAYS * 86400), at()]
    );
    $id = (int) db()->lastInsertId();
    arrived($id, $p['unit']);
    audit($actor, 'login_created', $id, $login);
    return ['name' => $p['first_name'] . ' ' . $p['last_name'], 'unit' => $p['unit'], 'login' => $login, 'password' => $temp, 'days' => TEMP_DAYS];
}

/** Notes that a person has come to a unit today. */
function arrived(int $id, ?string $unit): void
{
    q('DELETE FROM stays WHERE user_id = ?', [$id]);
    if ($unit !== null) {
        q('INSERT INTO stays (user_id, unit, since) VALUES (?,?,?)', [$id, $unit, at()]);
    }
}

function target(int $id): array
{
    return q('SELECT * FROM users WHERE id = ?', [$id])->fetch() ?: throw new Fail(404, 'That person was not found.');
}

function own(array $u): array
{
    return [
        'login' => $u['login'], 'first_name' => $u['first_name'], 'last_name' => $u['last_name'], 'email' => $u['email'], 'phone' => $u['phone'],
        'unit' => $u['unit'], 'relation' => $u['relation'], 'role' => $u['role'],
        'must_change' => (bool) $u['must_change'], 'details_confirmed' => $u['details_confirmed_at'] !== null,
        'two_step' => $on = hasTwoStep((int) $u['id']),
        'needs_two_step' => $u['role'] === 'admin' && !$on,
    ];
}

// ---------- requests ----------

$path = trim(preg_replace('#^/api/?#', '', (string) parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH)), '/');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$in = [];
$raw = '';
$route = "$method $path";
$id = 0;
if (preg_match('#^(.*/)(\d{1,9})(/[a-z-]+)?$#', $path, $m)) {
    $id = (int) $m[2];
    $route = "$method {$m[1]}#" . ($m[3] ?? '');
}

config();
$https = ($_SERVER['HTTPS'] ?? 'off') !== 'off' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
if (!$https && empty(config()['insecure_http_for_tests'])) {
    throw new Fail(403, 'Please use https.');
}
if ($method === 'POST') {
    // Other websites cannot add this header, so they cannot act as a signed-in person.
    if (($_SERVER['HTTP_X_FLORAVILLAS'] ?? '') !== '1') {
        throw new Fail(403, 'This request is not allowed.');
    }
    limitRate();
    $upload = $route === 'POST admin/bills/#/file';
    $photo = $route === 'POST admin/meter-photo';
    $picture = $route === 'POST listings/#/photo';
    if ($picture) {
        requireLister();
    }
    if ($upload || $photo) {
        requireRole('admin', ...($photo ? ['reader'] : [])); // before reading a large file
    }
    $limit = $upload ? MAX_FILE : ($photo || $picture ? (int) (MAX_PHOTO * 1.4) : 300000);
    $raw = (string) file_get_contents('php://input', false, null, 0, $limit + 1);
    if (strlen($raw) > $limit) {
        throw new Fail(413, $upload ? 'The PDF is larger than 5 MB.' : 'That is too much at once.');
    }
    $in = $upload ? [] : json_decode($raw, true);
    if (!is_array($in)) {
        throw new Fail(400, 'The request could not be read.');
    }
} elseif ($method !== 'GET') {
    throw new Fail(405, 'This request is not allowed.');
}

moneyRoutes($route, $id, $in, $raw);
moveRoutes($route, $id, $in);
photoRoutes($route, $id, $in);
overviewRoutes($route);
listingRoutes($route, $id, $in);
pushRoutes($route, $in);
signInRoutes($route, $id, $in);
enquiryRoutes($route, $id, $in);

switch ($route) {
    case 'POST setup':
        // Works once: creates the first admin. Needs the key from the private config file.
        $key = setupCode();
        if (q("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1")->fetchColumn()) {
            throw new Fail(403, 'Setup is already done.');
        }
        if (strlen($key) < 24) {
            throw new Fail(403, 'There is no setup code of at least 24 characters. Put one in setup-code.txt, in the floravillas-private folder.');
        }
        countTry('setup');
        if (!is_string($in['key'] ?? null) || !hash_equals($key, trim($in['key']))) {
            throw new Fail(403, 'The setup code is wrong.');
        }
        $p = person(['role' => 'admin'] + $in);
        $login = newLogin($p);
        $password = checkPassword($in['password'] ?? null, ['login' => $login, 'email' => $p['email']]);
        q(
            "INSERT INTO users (login, first_name, last_name, email, phone, role, unit, relation, password_hash, must_change, details_confirmed_at, created_at) VALUES (?,?,?,?,?,'admin',?,?,?,0,?,?)",
            [$login, $p['first_name'], $p['last_name'], $p['email'], $p['phone'], $p['unit'], $p['relation'], hashOf($password), at(), at()]
        );
        audit(null, 'first_admin', (int) db()->lastInsertId(), $login);
        @touch(dirname(__DIR__) . '/floravillas-private/setup-done');
        @unlink(dirname(__DIR__) . '/floravillas-private/setup-code.txt');
        send(200, ['login' => $login]);

    case 'POST login':
        $login = mb_strtolower(text($in, 'login', 'Login name', 190));
        $password = is_string($in['password'] ?? null) ? $in['password'] : '';
        countTry($login);
        $user = q('SELECT * FROM users WHERE login = ? OR email = ? LIMIT 1', [$login, $login])->fetch() ?: null;
        // Always check a hash, so that the reply takes as long for unknown names.
        $ok = password_verify($password, $user['password_hash'] ?? NOBODY);
        if (!$user || !$ok || !$user['active']) {
            // What was typed is not kept: people sometimes type their password in the wrong box.
            audit(null, 'sign_in_failed', $user ? (int) $user['id'] : null, 'from ' . ($_SERVER['REMOTE_ADDR'] ?? ''));
            throw new Fail(401, 'The login name or password is not right.');
        }
        if ($user['must_change'] && $user['temp_expires'] < at()) {
            throw new Fail(401, 'This temporary password has expired. Ask the office for a new one.');
        }
        q('DELETE FROM login_attempts WHERE login = ?', [$login]);
        if (hasTwoStep((int) $user['id']) && !resetFromHosting($user)) {
            $ticket = bin2hex(random_bytes(32));
            q('DELETE FROM two_step_waiting WHERE expires_at < ?', [at()]);
            q('INSERT INTO two_step_waiting (token_hash, user_id, mark, expires_at) VALUES (?,?,?,?)', [hash('sha256', $ticket), $user['id'], hash('sha256', $user['password_hash']), at(300)]);
            send(200, ['ticket' => $ticket]);
        }
        signIn($user);

    case 'POST logout':
        if ($user = currentUser()) {
            audit((int) $user['id'], 'signed_out', (int) $user['id']);
        }
        q('DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', (string) ($_COOKIE[COOKIE] ?? ''))]);
        setSession('', 1);
        send(200, ['ok' => true]);

    case 'GET me':
        $user = requireUser(false);
        send(200, ['user' => own($user), 'left' => $user['left']]);

    case 'POST password':
        $user = requireUser(false);
        if (!$user['must_change']) {
            countTry($user['login']);
            if (!is_string($in['current'] ?? null) || !password_verify($in['current'], $user['password_hash'])) {
                throw new Fail(422, 'Your current password is not right.');
            }
        }
        $new = checkPassword($in['password'] ?? null, $user);
        if (password_verify($new, $user['password_hash'])) {
            throw new Fail(422, 'Choose a password you have not used here yet.');
        }
        q('UPDATE users SET password_hash = ?, must_change = 0, temp_expires = NULL WHERE id = ?', [hashOf($new), $user['id']]);
        q('DELETE FROM sessions WHERE user_id = ?', [$user['id']]);
        q('DELETE FROM login_attempts WHERE login = ?', [$user['login']]);
        audit((int) $user['id'], 'password_changed', (int) $user['id']);
        startSession($user);
        send(200, ['user' => ['must_change' => false] + own($user)]);

    case 'POST details':
        // The person says whether what we hold about them is right.
        $user = requireUser();
        if (($in['correct'] ?? null) === true) {
            q('UPDATE users SET details_confirmed_at = ? WHERE id = ?', [at(), $user['id']]);
        } else {
            $note = text($in, 'note', 'What is wrong', 1000);
            if ((int) q('SELECT COUNT(*) FROM corrections WHERE user_id = ? AND done_at IS NULL', [$user['id']])->fetchColumn() >= 5) {
                throw new Fail(429, 'You already have open requests. The office will get to them.');
            }
            q('INSERT INTO corrections (user_id, note, created_at) VALUES (?,?,?)', [$user['id'], $note, at()]);
            notify(adminIds(), 'Details to fix', "{$user['first_name']} {$user['last_name']} says that something is wrong.", 'admin.html');
        }
        send(200, ['ok' => true]);

    case 'GET admin/people':
        $viewer = requireRole('admin', 'shareholder');
        auditView($viewer, 'the list of residents');
        send(200, [
            'people' => array_map(fn ($p) => hideContacts($p, $viewer), q('SELECT id, login, first_name, last_name, email, phone, role, unit, relation, must_change, active, last_login_at, details_confirmed_at, (SELECT COUNT(*) FROM two_step t WHERE t.user_id = users.id AND t.on_at IS NOT NULL) AS two_step FROM users ORDER BY unit IS NULL, CAST(unit AS UNSIGNED), unit, first_name')->fetchAll()),
            'corrections' => $viewer['role'] !== 'admin' ? [] : q('SELECT c.id, c.note, c.created_at, u.id AS user_id, u.first_name, u.last_name, u.unit FROM corrections c JOIN users u ON u.id = c.user_id WHERE c.done_at IS NULL ORDER BY c.id')->fetchAll(),
        ]);

    case 'POST admin/people':
        $admin = requireAdmin();
        send(200, ['slips' => [createPerson(person($in), (int) $admin['id'])]]);

    case 'POST admin/import':
        // All or nothing: one bad line means no logins are created.
        $admin = requireAdmin();
        if (is_array($in['rows'] ?? null) && count($in['rows']) > MAX_IMPORT) {
            throw new Fail(422, 'Add at most ' . MAX_IMPORT . ' people at a time.');
        }
        set_time_limit(120);
        $slips = allOrNothing($in['rows'] ?? null, function (array $row) use ($admin): array {
            $p = person($row);
            if ($p['role'] === 'admin') {
                throw new Fail(422, 'Admins must be added one at a time.');
            }
            return createPerson($p, (int) $admin['id']);
        });
        send(200, ['slips' => $slips]);

    case 'POST admin/people/#':
        $admin = requireAdmin();
        $old = target($id);
        $p = person($in);
        checkUnique($p, $id);
        if ($id === (int) $admin['id'] && $p['role'] !== 'admin') {
            throw new Fail(422, 'You cannot remove your own admin access.');
        }
        $changed = array_keys(array_filter($p, fn ($v, $k) => $v !== $old[$k], ARRAY_FILTER_USE_BOTH));
        if ($changed) {
            q('UPDATE users SET first_name=?, last_name=?, email=?, phone=?, role=?, unit=?, relation=?, details_confirmed_at=NULL WHERE id=?', [...array_values($p), $id]);
            if ($p['unit'] !== $old['unit']) {
                arrived($id, $p['unit']);
            }
            if ($p['role'] !== $old['role']) {
                q('DELETE FROM sessions WHERE user_id = ?', [$id]);
            }
            audit((int) $admin['id'], 'details_changed', $id, implode(', ', $changed));
        }
        send(200, ['ok' => true]);

    case 'POST admin/people/#/reset':
        $admin = requireAdmin();
        $u = target($id);
        if ($id === (int) $admin['id']) {
            throw new Fail(422, 'Change your own password on your account page.');
        }
        $temp = tempPassword();
        q('UPDATE users SET password_hash = ?, must_change = 1, temp_expires = ? WHERE id = ?', [hashOf($temp), at(TEMP_DAYS * 86400), $id]);
        q('DELETE FROM sessions WHERE user_id = ?', [$id]);
        q('DELETE FROM push_phones WHERE user_id = ?', [$id]);
        q('DELETE FROM login_attempts WHERE login IN (?, ?)', [$u['login'], $u['email'] ?? $u['login']]);
        audit((int) $admin['id'], 'password_reset', $id);
        send(200, ['slips' => [['name' => $u['first_name'] . ' ' . $u['last_name'], 'unit' => $u['unit'], 'login' => $u['login'], 'password' => $temp, 'days' => TEMP_DAYS]]]);

    case 'POST admin/people/#/active':
        $admin = requireAdmin();
        target($id);
        $active = ($in['active'] ?? null) === true;
        if ($id === (int) $admin['id']) {
            throw new Fail(422, 'You cannot switch off your own login.');
        }
        q('UPDATE users SET active = ? WHERE id = ?', [(int) $active, $id]);
        q('DELETE FROM sessions WHERE user_id = ?', [$id]);
        q('DELETE FROM push_phones WHERE user_id = ?', [$id]);
        audit((int) $admin['id'], $active ? 'login_on' : 'login_off', $id);
        send(200, ['ok' => true]);

    case 'POST admin/corrections/#':
        $admin = requireAdmin();
        q('UPDATE corrections SET done_at = ?, done_by = ? WHERE id = ? AND done_at IS NULL', [at(), $admin['id'], $id]);
        audit((int) $admin['id'], 'correction_done', null, "request $id");
        send(200, ['ok' => true]);

    default:
        throw new Fail(404, 'Not found.');
}
