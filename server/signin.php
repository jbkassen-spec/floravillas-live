<?php
declare(strict_types=1);

// How long each kind of account stays signed in, and the second step at sign-in. Loaded by api.php.

/** Seconds without activity, and seconds in all, before someone must sign in again. */
const STAY = [
    'admin' => [1800, 43200],
    'shareholder' => [3600, 43200],
    'agent' => [3600, 43200],
    'reader' => [7200, 43200], // walks from meter to meter
    'resident' => [2 * 86400, 7 * 86400],
];

/** The time for sign-ins. Only the tests can move it. */
function clock(): int
{
    return time() + (empty(config()['insecure_http_for_tests']) ? 0 : (int) ($_SERVER['HTTP_X_TEST_LATER'] ?? 0));
}

/** Seconds until this session ends if nothing more happens, or 0 when it is over. */
function sessionLeft(array $session): int
{
    [$idle] = STAY[$session['role']] ?? STAY['admin'];
    if ($session['seen_at'] === null) {
        return 0; // from before activity was recorded
    }
    return max(0, min((int) strtotime($session['seen_at'] . ' UTC') + $idle, (int) strtotime($session['expires_at'] . ' UTC')) - clock());
}

// ---------- codes from an authenticator app (RFC 6238) ----------
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function newSecret(): string
{
    $out = '';
    for ($i = 0; $i < 32; $i++) {
        $out .= BASE32[random_int(0, 31)];
    }
    return $out;
}

function codeAt(string $secret, int $step): string
{
    $bits = '';
    foreach (str_split($secret) as $c) {
        $bits .= str_pad(decbin((int) strpos(BASE32, $c)), 5, '0', STR_PAD_LEFT);
    }
    $key = implode('', array_map(fn ($b) => chr((int) bindec($b)), str_split($bits, 8)));
    $h = hash_hmac('sha1', pack('J', $step), $key, true);
    $n = unpack('N', substr($h, ord($h[19]) & 15, 4))[1] & 0x7fffffff;
    return str_pad((string) ($n % 1000000), 6, '0', STR_PAD_LEFT);
}

/** Uses up a code from the app, or a recovery code. Each works once. */
function useCode(int $user, mixed $given, bool $recovery = true): bool
{
    $given = is_string($given) ? strtolower((string) preg_replace('/[\s-]+/', '', $given)) : '';
    $row = q('SELECT secret FROM two_step WHERE user_id = ?', [$user])->fetch();
    if (!$row) {
        return false;
    }
    if (preg_match('/^\d{6}$/', $given)) {
        $now = intdiv(time(), 30);
        for ($step = $now - 1; $step <= $now + 1; $step++) { // phones run a little fast or slow
            if (hash_equals(codeAt($row['secret'], $step), $given)) {
                return q('UPDATE two_step SET used_step = ? WHERE user_id = ? AND used_step < ?', [$step, $user, $step])->rowCount() === 1;
            }
        }
        return false;
    }
    return $recovery && q('DELETE FROM two_step_codes WHERE user_id = ? AND code_hash = ?', [$user, hash('sha256', $given)])->rowCount() === 1;
}

function hasTwoStep(int $user): bool
{
    return (bool) q('SELECT 1 FROM two_step WHERE user_id = ? AND on_at IS NOT NULL', [$user])->fetchColumn();
}

function twoStepOff(int $user): void
{
    foreach (['two_step', 'two_step_codes', 'two_step_waiting'] as $table) {
        q("DELETE FROM $table WHERE user_id = ?", [$user]);
    }
}

/**
 * The way back in when nobody can help: the owner of the hosting account puts a file named reset-two-step.txt
 * in the private folder, with only the login name in it. It works once, and the password is still needed.
 */
function resetFromHosting(array $u): bool
{
    $file = dirname(__DIR__) . '/floravillas-private/reset-two-step.txt';
    if (!is_file($file) || filesize($file) > 1000) {
        return false;
    }
    $name = mb_strtolower(trim((string) file_get_contents($file), " \t\r\n\0\u{FEFF}"));
    if ($name !== mb_strtolower($u['login']) || !@unlink($file)) { // a file that cannot be deleted would work for ever
        return false;
    }
    twoStepOff((int) $u['id']);
    q('DELETE FROM sessions WHERE user_id = ?', [$u['id']]);
    audit(null, 'two_step_reset', (int) $u['id'], 'with a file in the hosting account');
    notify(array_merge([$u['id']], adminIds()), 'Two-step sign-in was reset', "It was reset for {$u['login']}, with a file in the hosting account. If you did not expect this, change the hosting password.", 'account.html#more');
    return true;
}

function checkCurrent(array $u, mixed $password): void
{
    countTry($u['login']);
    if (!is_string($password) || !password_verify($password, $u['password_hash'])) {
        throw new Fail(422, 'Your current password is not right.');
    }
}

function signIn(array $u): never
{
    q('DELETE FROM login_attempts WHERE login IN (?, ?)', [$u['login'], "{$u['login']}#code"]);
    q('UPDATE users SET last_login_at = ? WHERE id = ?', [at(), $u['id']]);
    audit((int) $u['id'], 'signed_in', (int) $u['id'], 'from ' . ($_SERVER['REMOTE_ADDR'] ?? ''));
    q("DELETE FROM audit_log WHERE at < ? AND action IN ('signed_in', 'signed_out', 'sign_in_failed', 'sign_in_blocked', 'code_failed', 'viewed')", [at(-365 * 86400)]);
    startSession($u);
    send(200, ['user' => own($u)]);
}

function signInRoutes(string $route, ?int $id, array $in): void
{
    switch ($route) {
        case 'POST login/code':
            $ticket = hash('sha256', is_string($in['ticket'] ?? null) ? $in['ticket'] : '');
            $u = q('SELECT u.*, w.mark FROM two_step_waiting w JOIN users u ON u.id = w.user_id WHERE w.token_hash = ? AND w.expires_at > ? AND u.active = 1', [$ticket, at()])->fetch();
            if (!$u || !hash_equals($u['mark'], hash('sha256', $u['password_hash']))) {
                throw new Fail(401, 'That took too long. Sign in with your password again.');
            }
            countTry("{$u['login']}#code");
            if (!useCode((int) $u['id'], $in['code'] ?? null)) {
                audit(null, 'code_failed', (int) $u['id'], 'from ' . ($_SERVER['REMOTE_ADDR'] ?? ''));
                throw new Fail(422, 'That code is not right. Wait for the next one and try again.');
            }
            q('DELETE FROM two_step_waiting WHERE user_id = ?', [$u['id']]);
            signIn($u);

        case 'POST two-step/start':
            $u = requireUser(true, false);
            checkCurrent($u, $in['current'] ?? null);
            if (hasTwoStep((int) $u['id'])) {
                throw new Fail(409, 'Two-step sign-in is already on.');
            }
            twoStepOff((int) $u['id']);
            $secret = newSecret();
            q('INSERT INTO two_step (user_id, secret, used_step) VALUES (?,?,0)', [$u['id'], $secret]);
            q('DELETE FROM login_attempts WHERE login = ?', [$u['login']]);
            send(200, ['secret' => $secret, 'link' => 'otpauth://totp/' . rawurlencode("Flora Villas:{$u['login']}") . "?secret=$secret&issuer=" . rawurlencode('Flora Villas')]);

        case 'POST two-step/on':
            $u = requireUser(true, false);
            countTry("{$u['login']}#code");
            if (hasTwoStep((int) $u['id'])) {
                throw new Fail(409, 'Two-step sign-in is already on.');
            }
            if (!useCode((int) $u['id'], $in['code'] ?? null, false)) {
                throw new Fail(422, 'That code is not right. Wait for the next one and try again.');
            }
            begin();
            q('UPDATE two_step SET on_at = ? WHERE user_id = ?', [at(), $u['id']]);
            $codes = [];
            for ($i = 0; $i < 8; $i++) {
                $codes[] = $code = tempPassword();
                q('INSERT INTO two_step_codes (user_id, code_hash) VALUES (?,?)', [$u['id'], hash('sha256', str_replace('-', '', $code))]);
            }
            q('DELETE FROM sessions WHERE user_id = ?', [$u['id']]); // other devices need the code too
            q('DELETE FROM login_attempts WHERE login = ?', ["{$u['login']}#code"]);
            audit((int) $u['id'], 'two_step_on', (int) $u['id']);
            commit();
            startSession($u);
            send(200, ['codes' => $codes]);

        case 'POST two-step/off':
            $u = requireUser();
            checkCurrent($u, $in['current'] ?? null);
            countTry("{$u['login']}#code");
            if (!useCode((int) $u['id'], $in['code'] ?? null)) {
                throw new Fail(422, 'That code is not right. Wait for the next one and try again.');
            }
            twoStepOff((int) $u['id']);
            q('DELETE FROM login_attempts WHERE login IN (?, ?)', [$u['login'], "{$u['login']}#code"]);
            audit((int) $u['id'], 'two_step_off', (int) $u['id']);
            send(200, ['ok' => true]);

        case 'POST admin/people/#/two-step-off': // for someone who lost their phone and their recovery codes
            $admin = requireAdmin();
            $u = target((int) $id);
            if ((int) $u['id'] === (int) $admin['id']) {
                throw new Fail(422, 'Turn off your own two-step sign-in on your account page.');
            }
            twoStepOff((int) $u['id']);
            q('DELETE FROM sessions WHERE user_id = ?', [$u['id']]);
            q('DELETE FROM login_attempts WHERE login = ?', ["{$u['login']}#code"]);
            audit((int) $admin['id'], 'two_step_off', (int) $u['id']);
            notify([$u['id']], 'Two-step sign-in is off', 'The office turned it off. If you did not ask for this, tell the office.', 'account.html#more');
            send(200, ['ok' => true]);
    }
}
