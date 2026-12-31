<?php
declare(strict_types=1);

// Notices to people, and a tap on their phone when there is a new one. Loaded by api.php.
// The tap itself is empty: the phone then fetches the text from here, so Apple and Google never see it.

/** Only the push services of the browsers. Anything else could be used to make this server call other machines. */
function pushAddress(mixed $v): string
{
    $v = is_string($v) ? trim($v) : '';
    $ok = preg_match('#^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[\x21-\x7e]+$#', $v)
        || (!empty(config()['insecure_http_for_tests']) && preg_match('#^http://127\.0\.0\.1:\d+/[a-z0-9/-]+$#', $v));
    if (!$ok || strlen($v) > 500) {
        throw new Fail(422, 'This phone or browser cannot get notifications from us.');
    }
    return $v;
}

function b64(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

/** The key that proves to the push services that a tap comes from us. Made once, and kept in the private folder. */
function pushKey(): OpenSSLAsymmetricKey
{
    $file = dirname(__DIR__) . '/floravillas-private/push-key.pem';
    if (!is_file($file)) {
        $new = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        if (!$new || !openssl_pkey_export($new, $pem)) {
            throw new RuntimeException('Could not make the push key');
        }
        $draft = $file . '.' . bin2hex(random_bytes(6));
        file_put_contents($draft, $pem);
        chmod($draft, 0600);
        @link($draft, $file); // whoever comes second keeps the first key
        unlink($draft);
    }
    return openssl_pkey_get_private((string) file_get_contents($file)) ?: throw new RuntimeException('Could not read the push key');
}

function pushPublicKey(): string
{
    $ec = openssl_pkey_get_details(pushKey())['ec'];
    return b64("\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT));
}

function pushToken(string $origin): string
{
    $text = b64((string) json_encode(['typ' => 'JWT', 'alg' => 'ES256'])) . '.' . b64((string) json_encode(['aud' => $origin, 'exp' => time() + 12 * 3600, 'sub' => 'mailto:compliance@floravillas.co.za'], JSON_UNESCAPED_SLASHES));
    openssl_sign($text, $der, pushKey(), OPENSSL_ALGO_SHA256);
    // The signature comes as two numbers in a wrapper. The push services want them bare, 32 bytes each.
    $r = substr($der, 4, ord($der[3]));
    $s = substr($der, 6 + ord($der[3]));
    $bare = fn (string $n): string => str_pad(ltrim($n, "\0"), 32, "\0", STR_PAD_LEFT);
    return "$text." . b64($bare($r) . $bare($s));
}

/** Leaves a notice for each person, and taps their phones after the answer to this request has gone out. */
function notify(array $people, string $title, string $body, string $page): void
{
    static $waiting = null;
    foreach (array_unique(array_map('intval', $people)) as $id) {
        q('INSERT INTO notices (user_id, title, body, page, created_at) VALUES (?,?,?,?,?)', [$id, $title, $body, $page, at()]);
        $to[] = $id;
    }
    if ($waiting === null) {
        $waiting = new ArrayObject();
        register_shutdown_function(function () use ($waiting): void {
            foreach (['litespeed_finish_request', 'fastcgi_finish_request'] as $finish) {
                if (function_exists($finish)) {
                    $finish();
                    break;
                }
            }
            try {
                tapPhones(array_unique((array) $waiting));
            } catch (Throwable $e) {
                error_log('floravillas: push: ' . $e->getMessage());
            }
        });
    }
    foreach ($to ?? [] as $id) {
        $waiting[] = $id;
    }
}

function tapPhones(array $people): void
{
    if (!$people || !function_exists('curl_multi_init')) {
        return;
    }
    $marks = implode(',', array_fill(0, count($people), '?'));
    $phones = q("SELECT p.id, p.address FROM push_phones p JOIN users u ON u.id = p.user_id WHERE u.active = 1 AND p.user_id IN ($marks)", array_values($people))->fetchAll();
    if (!$phones) {
        return;
    }
    set_time_limit(60);
    $public = pushPublicKey();
    $tokens = $calls = [];
    $all = curl_multi_init();
    curl_multi_setopt($all, CURLMOPT_MAX_TOTAL_CONNECTIONS, 20);
    foreach ($phones as $p) {
        $origin = (string) preg_replace('#^(https?://[^/]+).*$#', '$1', $p['address']);
        $tokens[$origin] ??= pushToken($origin);
        $c = curl_init($p['address']);
        curl_setopt_array($c, [
            CURLOPT_POST => true, CURLOPT_POSTFIELDS => '', CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 20,
            CURLOPT_HTTPHEADER => ["Authorization: vapid t={$tokens[$origin]}, k=$public", 'TTL: 86400', 'Urgency: normal', 'Content-Length: 0'],
        ]);
        curl_multi_add_handle($all, $c);
        $calls[] = [$c, (int) $p['id']];
    }
    do {
        $state = curl_multi_exec($all, $running);
        if ($running) {
            curl_multi_select($all, 1.0);
        }
    } while ($running && $state === CURLM_OK);
    foreach ($calls as [$c, $id]) {
        $code = curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        if ($code === 404 || $code === 410) {
            q('DELETE FROM push_phones WHERE id = ?', [$id]); // the app was removed from that phone
        } elseif ($code < 200 || $code > 299) {
            error_log("floravillas: push: answer $code " . curl_error($c));
        }
    }
}

function adminIds(): array
{
    return q("SELECT id FROM users WHERE role = 'admin' AND active = 1")->fetchAll(PDO::FETCH_COLUMN);
}

function pushRoutes(string $route, array $in): void
{
    switch ($route) {
        case 'GET push/key':
            requireUser();
            send(200, ['key' => pushPublicKey()]);

        case 'POST push/subscribe':
            $u = requireUser();
            $address = pushAddress($in['address'] ?? null);
            // A phone belongs to whoever signed in on it last.
            q('DELETE FROM push_phones WHERE mark = ?', [hash('sha256', $address)]);
            q('INSERT INTO push_phones (user_id, mark, address, created_at) VALUES (?,?,?,?)', [$u['id'], hash('sha256', $address), $address, at()]);
            // At most five phones for one person: the oldest goes.
            $old = array_slice(q('SELECT id FROM push_phones WHERE user_id = ? ORDER BY id DESC', [$u['id']])->fetchAll(PDO::FETCH_COLUMN), 5);
            foreach ($old as $id) {
                q('DELETE FROM push_phones WHERE id = ?', [$id]);
            }
            send(200, ['ok' => true]);

        case 'POST push/unsubscribe':
            $u = requireUser(false);
            q('DELETE FROM push_phones WHERE user_id = ? AND mark = ?', [$u['id'], hash('sha256', is_string($in['address'] ?? null) ? trim($in['address']) : '')]);
            send(200, ['ok' => true]);

        case 'GET notices':
            $u = requireUser();
            $rows = q('SELECT id, title, body, page, created_at, seen_at FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 20', [$u['id']])->fetchAll();
            send(200, ['notices' => array_map(fn ($n) => ['id' => (int) $n['id'], 'title' => $n['title'], 'body' => $n['body'], 'page' => $n['page'], 'at' => $n['created_at'], 'seen' => $n['seen_at'] !== null], $rows)]);

        case 'POST notices/seen':
            $u = requireUser();
            q('UPDATE notices SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL', [at(), $u['id']]);
            q('DELETE FROM notices WHERE created_at < ?', [at(-365 * 86400)]);
            send(200, ['ok' => true]);

        case 'GET admin/messages':
            requireAdmin();
            send(200, ['messages' => array_map(fn ($m) => ['sent' => (int) $m['sent'], 'id' => (int) $m['id']] + $m, q('SELECT id, title, body, audience, sent, created_at FROM messages ORDER BY id DESC LIMIT 50')->fetchAll())]);

        case 'POST admin/messages':
            $admin = requireAdmin();
            $title = (string) text($in, 'title', 'Title', 80);
            $body = (string) text($in, 'body', 'Message', 600);
            $to = choice($in, 'to', 'Who gets it', ['everyone', 'owners', 'tenants', 'unit'], '');
            $unit = $to === 'unit' ? unitNumber($in['unit'] ?? null) : null;
            $audience = $unit === null ? $to : "unit $unit";
            begin();
            if (!onFile()) {
                q('SELECT id FROM users WHERE id = ? FOR UPDATE', [$admin['id']])->fetch(); // quick taps wait for each other
            }
            if (q('SELECT 1 FROM messages WHERE title = ? AND body = ? AND audience = ? AND created_at > ?', [$title, $body, $audience, at(-600)])->fetchColumn()) {
                rollBack();
                throw new Fail(409, 'You sent the same message a moment ago.');
            }
            $people = match ($to) {
                'everyone' => q('SELECT id FROM users WHERE active = 1 AND unit IS NOT NULL'),
                'unit' => q('SELECT id FROM users WHERE active = 1 AND unit = ?', [$unit]),
                default => q('SELECT id FROM users WHERE active = 1 AND unit IS NOT NULL AND relation = ?', [$to === 'owners' ? 'owner' : 'tenant']),
            };
            $ids = $people->fetchAll(PDO::FETCH_COLUMN);
            if (!$ids) {
                rollBack();
                throw new Fail(422, 'Nobody with a login matches that.');
            }
            q('INSERT INTO messages (title, body, audience, sent, created_by, created_at) VALUES (?,?,?,?,?,?)', [$title, $body, $audience, count($ids), $admin['id'], at()]);
            notify($ids, $title, $body, 'account.html');
            audit((int) $admin['id'], 'message_sent', null, "$audience, " . count($ids) . " people: $title");
            commit();
            send(200, ['sent' => count($ids)]);
    }
}
