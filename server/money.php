<?php
declare(strict_types=1);

// Bills and meters. Loaded by api.php.

const MAX_FILE = 5 * 1024 * 1024;

function filesDir(): string
{
    $dir = dirname(__DIR__) . '/floravillas-private/files';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('Cannot create the files folder');
    }
    return $dir;
}

/** "1603", "R 1 603.50" and "1603,50" are fine. "1,603" is refused, because it could mean two things. */
function cents(array $in, string $key): int
{
    $v = str_replace(["\u{a0}", ' '], '', (string) text($in, $key, 'Amount', 20));
    if (!preg_match('/^R?(\d{1,6})(?:[.,](\d{2}))?$/i', $v, $m)) {
        throw new Fail(422, 'Amount must look like 1603.50.');
    }
    $cents = (int) $m[1] * 100 + (int) ($m[2] ?? 0);
    if ($cents === 0) {
        throw new Fail(422, 'Amount must be more than zero.');
    }
    return $cents;
}

function day(array $in, string $key, string $label): string
{
    $v = (string) text($in, $key, $label, 10);
    if (!preg_match('/^(20\d\d)-(\d\d)-(\d\d)$/', $v, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
        throw new Fail(422, "$label is not a valid date.");
    }
    return $v;
}

function period(array $in): string
{
    $v = (string) text($in, 'period', 'Month', 7);
    if (!preg_match('/^20\d\d-(0[1-9]|1[0-2])$/', $v)) {
        throw new Fail(422, 'Choose a month.');
    }
    return $v;
}

/** Runs $each for every pasted line in one transaction. One bad line means nothing is saved. */
function allOrNothing(mixed $rows, callable $each): array
{
    if (!is_array($rows) || !$rows || count($rows) > 300) {
        throw new Fail(422, 'Add between 1 and 300 lines at a time.');
    }
    $done = $errors = [];
    begin();
    foreach (array_values($rows) as $i => $row) {
        try {
            $done[] = $each(is_array($row) ? $row : []);
        } catch (Fail $e) {
            $errors[] = ['line' => $i + 1, 'error' => $e->getMessage()];
        }
    }
    if ($errors) {
        rollBack();
        throw new Fail(422, 'Nothing was saved. Fix these lines and try again.', ['lines' => $errors]);
    }
    commit();
    return $done;
}

/** Finds who a bill is for, from a login name or a unit number. */
function recipient(string $who): array
{
    $found = q('SELECT * FROM users WHERE active = 1 AND login = ?', [mb_strtolower($who)])->fetchAll()
        ?: q('SELECT * FROM users WHERE active = 1 AND unit = ?', [strtoupper($who)])->fetchAll();
    if (!$found) {
        throw new Fail(422, "Nobody with an active login matches \"$who\".");
    }
    if (count($found) > 1) {
        throw new Fail(422, "Unit $who has more than one person. Use a login name: " . implode(' or ', array_column($found, 'login')) . '.');
    }
    return $found[0];
}

function billRow(array $b): array
{
    return ['id' => (int) $b['id'], 'title' => $b['title'], 'period' => $b['period'], 'unit' => $b['unit'], 'cents' => (int) $b['amount_cents'], 'due_on' => $b['due_on'], 'paid' => $b['paid_at'] !== null, 'has_file' => $b['file'] !== null];
}

function saveReading(array $row, string $kind, string $on, bool $allowNew, int $admin): int
{
    $unit = strtoupper((string) text($row, 'unit', 'Unit number', 5));
    if (!preg_match('/^[1-9][0-9]{0,3}[A-Z]?$/', $unit)) {
        throw new Fail(422, 'Unit number must be a number, such as 130.');
    }
    $value = str_replace(["\u{a0}", ' ', ','], ['', '', '.'], (string) text($row, 'value', 'Reading', 15));
    if (!preg_match('/^\d{1,9}(\.\d{1,2})?$/', $value)) {
        throw new Fail(422, "The reading for unit $unit is not a number.");
    }
    $number = text($row, 'number', 'Meter number', 30, false);
    $meter = q('SELECT * FROM meters WHERE unit = ? AND kind = ? AND active = 1', [$unit, $kind])->fetch() ?: null;
    if (!$meter || ($number !== null && $meter['number'] !== $number)) {
        if (!$allowNew) {
            throw new Fail(422, $meter
                ? "Unit $unit has $kind meter {$meter['number']}, not $number. If it was replaced, tick the box for new meters."
                : "Unit $unit has no $kind meter yet. Tick the box for new meters to add it.");
        }
        if (!q('SELECT 1 FROM users WHERE unit = ? LIMIT 1', [$unit])->fetchColumn()) {
            throw new Fail(422, "No resident has unit $unit. Check the number, or add the resident first.");
        }
        // One meter of each kind per unit: a new number replaces the old meter, whose readings are kept.
        q('UPDATE meters SET active = 0 WHERE unit = ? AND kind = ?', [$unit, $kind]);
        if (!q('UPDATE meters SET active = 1 WHERE unit = ? AND kind = ? AND number = ?', [$unit, $kind, $number ?? 'Main'])->rowCount()) {
            q('INSERT INTO meters (unit, kind, number) VALUES (?,?,?)', [$unit, $kind, $number ?? 'Main']);
        }
        $meter = q('SELECT * FROM meters WHERE unit = ? AND kind = ? AND active = 1', [$unit, $kind])->fetch();
    }
    foreach (q('SELECT read_on, value FROM readings WHERE meter_id = ?', [$meter['id']])->fetchAll() as $r) {
        if ($r['read_on'] === $on) {
            throw new Fail(409, "Unit $unit already has a reading for that day.");
        }
        if ($r['read_on'] < $on ? (float) $value < (float) $r['value'] : (float) $value > (float) $r['value']) {
            throw new Fail(422, "The reading for unit $unit does not fit: it was {$r['value']} on {$r['read_on']}.");
        }
    }
    q('INSERT INTO readings (meter_id, read_on, value, created_by) VALUES (?,?,?,?)', [$meter['id'], $on, number_format((float) $value, 2, '.', ''), $admin]);
    return (int) db()->lastInsertId();
}

/** Meters of a unit with readings, newest first, and how much was used since the reading before. */
function metersOf(string $unit, ?string $since): array
{
    $out = [];
    foreach (q('SELECT * FROM meters WHERE unit = ? ORDER BY active DESC, kind', [$unit])->fetchAll() as $m) {
        $rows = q('SELECT r.id, r.read_on, r.value, p.taken_at, p.suggested, o.first_name AS owner_first, o.last_name AS owner_last FROM readings r LEFT JOIN reading_photos p ON p.reading_id = r.id LEFT JOIN users o ON o.id = p.owner_id WHERE r.meter_id = ? ORDER BY r.read_on', [$m['id']])->fetchAll();
        if ($since !== null) {
            // Start at the last reading before this household arrived.
            $first = 0;
            foreach ($rows as $i => $r) {
                if ($r['read_on'] <= substr($since, 0, 10)) {
                    $first = $i;
                }
            }
            $rows = array_slice($rows, $first);
            // A meter that was replaced before they arrived is none of their business.
            if (!$m['active'] && ($rows === [] || end($rows)['read_on'] <= substr($since, 0, 10))) {
                continue;
            }
        }
        $list = [];
        foreach ($rows as $i => $r) {
            $list[] = ['id' => (int) $r['id'], 'read_on' => $r['read_on'], 'value' => $r['value'], 'used' => $i ? number_format((float) $r['value'] - (float) $rows[$i - 1]['value'], 2, '.', '') : null, 'photo' => $r['taken_at'] !== null] + ($since === null ? ['taken_at' => $r['taken_at'], 'suggested' => $r['suggested'], 'owner' => trim("{$r['owner_first']} {$r['owner_last']}")] : []);
        }
        $out[] = ['unit' => $m['unit'], 'kind' => $m['kind'], 'number' => $m['number'], 'active' => (bool) $m['active'], 'readings' => array_slice(array_reverse($list), 0, 24)];
    }
    return $out;
}

/** Handles the routes for bills and meters. Returns only when the route is not one of them. */
function moneyRoutes(string $route, int $id, array $in, string $raw): void
{
    switch ($route) {
        case 'GET bills':
            $u = requireUser();
            send(200, ['bills' => array_map('billRow', q('SELECT * FROM bills WHERE user_id = ? ORDER BY period DESC, id DESC', [$u['id']])->fetchAll())]);

        case 'GET bills/#/file':
            $u = requireUser();
            $b = q('SELECT * FROM bills WHERE id = ?', [$id])->fetch();
            // The same answer for "not yours" and "does not exist".
            if (!$b || !$b['file'] || ((int) $b['user_id'] !== (int) $u['id'] && !in_array($u['role'], ['admin', 'shareholder'], true))) {
                throw new Fail(404, 'That bill was not found.');
            }
            if ((int) $b['user_id'] !== (int) $u['id']) {
                auditView($u, "the PDF of bill $id", (int) $b['user_id']);
            }
            $file = filesDir() . '/' . $b['file'];
            if (!is_file($file)) {
                throw new RuntimeException("Bill file missing for bill $id");
            }
            header('Content-Type: application/pdf');
            header('Content-Disposition: attachment; filename="' . preg_replace('/[^A-Za-z0-9-]+/', '-', "Flora-Villas-{$b['title']}-{$b['period']}") . '.pdf"');
            header('Content-Length: ' . filesize($file));
            readfile($file);
            exit;

        case 'GET meters':
            $u = requireUser();
            $since = q('SELECT since FROM stays WHERE user_id = ?', [$u['id']])->fetchColumn() ?: $u['created_at'];
            send(200, ['meters' => $u['unit'] ? metersOf($u['unit'], $since) : []]);

        case 'GET admin/bills':
            $viewer = requireRole('admin', 'shareholder');
            $months = q('SELECT DISTINCT period FROM bills ORDER BY period DESC')->fetchAll(PDO::FETCH_COLUMN);
            $month = is_string($_GET['period'] ?? null) && in_array($_GET['period'], $months, true) ? $_GET['period'] : ($months[0] ?? null);
            auditView($viewer, "the bills for $month");
            $rows = q('SELECT b.*, u.first_name, u.last_name, u.login FROM bills b JOIN users u ON u.id = b.user_id WHERE b.period = ? ORDER BY CAST(b.unit AS UNSIGNED), b.unit, b.id', [$month])->fetchAll();
            send(200, ['months' => $months, 'month' => $month, 'bills' => array_map(fn ($b) => hideContacts(billRow($b) + ['name' => "{$b['first_name']} {$b['last_name']}", 'login' => $b['login']], $viewer), $rows)]);

        case 'POST admin/bills':
            $admin = requireAdmin();
            $title = (string) text($in, 'title', 'Kind of bill', 60);
            $period = period($in);
            $due = day($in, 'due_on', 'Due date');
            $made = allOrNothing($in['rows'] ?? null, function (array $row) use ($admin, $title, $period, $due): array {
                $who = (string) text($row, 'who', 'Login name or unit', 60);
                $to = recipient($who);
                $amount = cents($row, 'amount');
                if (q('SELECT 1 FROM bills WHERE user_id = ? AND period = ? AND title = ?', [$to['id'], $period, $title])->fetchColumn()) {
                    throw new Fail(409, "{$to['first_name']} {$to['last_name']} already has \"$title\" for $period.");
                }
                q('INSERT INTO bills (user_id, unit, title, period, amount_cents, due_on, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', [$to['id'], $to['unit'], $title, $period, $amount, $due, $admin['id'], at()]);
                $new = (int) db()->lastInsertId();
                audit((int) $admin['id'], 'bill_sent', (int) $to['id'], "bill $new, $title $period, $amount cents");
                return ['who' => $who, 'id' => $new, 'user' => (int) $to['id']];
            });
            notify(array_column($made, 'user'), 'A new bill is ready', "$title for " . gmdate('F Y', (int) strtotime("$period-15")) . '.', 'account.html#bills-title');
            send(200, ['sent' => array_map(fn ($m) => ['who' => $m['who'], 'id' => $m['id']], $made)]);

        case 'POST admin/bills/#/file':
            $admin = requireAdmin();
            $b = q('SELECT * FROM bills WHERE id = ?', [$id])->fetch() ?: throw new Fail(404, 'That bill was not found.');
            if (!str_starts_with($raw, '%PDF-')) {
                throw new Fail(422, 'Only PDF files can be added.');
            }
            $name = bin2hex(random_bytes(16)) . '.pdf';
            if (file_put_contents(filesDir() . "/$name", $raw) !== strlen($raw)) {
                throw new RuntimeException('Could not save a bill file');
            }
            q('UPDATE bills SET file = ? WHERE id = ?', [$name, $id]);
            if ($b['file']) {
                @unlink(filesDir() . '/' . $b['file']);
            }
            audit((int) $admin['id'], 'bill_file', (int) $b['user_id'], "bill $id");
            send(200, ['ok' => true]);

        case 'POST admin/bills/#/paid':
            $admin = requireAdmin();
            $b = q('SELECT * FROM bills WHERE id = ?', [$id])->fetch() ?: throw new Fail(404, 'That bill was not found.');
            $paid = ($in['paid'] ?? null) === true;
            q('UPDATE bills SET paid_at = ? WHERE id = ?', [$paid ? at() : null, $id]);
            audit((int) $admin['id'], $paid ? 'bill_paid' : 'bill_unpaid', (int) $b['user_id'], "bill $id");
            send(200, ['ok' => true]);

        case 'POST admin/bills/#/withdraw':
            $admin = requireAdmin();
            $b = q('SELECT * FROM bills WHERE id = ?', [$id])->fetch() ?: throw new Fail(404, 'That bill was not found.');
            q('DELETE FROM bills WHERE id = ?', [$id]);
            if ($b['file']) {
                @unlink(filesDir() . '/' . $b['file']);
            }
            audit((int) $admin['id'], 'bill_withdrawn', (int) $b['user_id'], "bill $id, {$b['title']} {$b['period']}, {$b['amount_cents']} cents");
            send(200, ['ok' => true]);

        case 'GET admin/meters':
            $viewer = requireRole('admin', 'shareholder', 'reader');
            auditView($viewer, 'all meter readings');
            $out = [];
            foreach (q('SELECT DISTINCT unit FROM meters ORDER BY CAST(unit AS UNSIGNED), unit')->fetchAll(PDO::FETCH_COLUMN) as $unit) {
                foreach (metersOf($unit, null) as $m) {
                    // The meter reader needs the numbers, not who lives there.
                    $two = array_map(fn ($r) => $viewer['role'] === 'reader' ? array_diff_key($r, ['owner' => 1]) : $r, array_slice($m['readings'], 0, 2));
                    $out[] = ['readings' => $two] + $m;
                }
            }
            send(200, ['meters' => $out, 'progress' => monthProgress()]);

        case 'POST admin/readings':
            $admin = requireAdmin();
            $kind = choice($in, 'kind', 'Kind of meter', ['electricity', 'water'], '');
            $on = day($in, 'read_on', 'Reading date');
            if ($on > gmdate('Y-m-d', time() + 2 * 3600)) { // South African time
                throw new Fail(422, 'The reading date is in the future.');
            }
            $saved = allOrNothing($in['rows'] ?? null, function (array $row) use ($kind, $on, $in, $admin): bool {
                saveReading($row, $kind, $on, ($in['new_meters'] ?? null) === true, (int) $admin['id']);
                return true;
            });
            audit((int) $admin['id'], 'readings_added', null, count($saved) . " $kind readings for $on");
            send(200, ['saved' => count($saved)]);

        case 'POST admin/readings/#/remove':
            $admin = requireAdmin();
            $r = q('SELECT r.*, m.unit, m.kind FROM readings r JOIN meters m ON m.id = r.meter_id WHERE r.id = ?', [$id])->fetch() ?: throw new Fail(404, 'That reading was not found.');
            $photo = q('SELECT file FROM reading_photos WHERE reading_id = ?', [$id])->fetchColumn();
            q('DELETE FROM readings WHERE id = ?', [$id]);
            if ($photo) {
                @unlink(filesDir() . "/$photo");
            }
            audit((int) $admin['id'], 'reading_removed', null, "unit {$r['unit']} {$r['kind']} {$r['value']} on {$r['read_on']}");
            send(200, ['ok' => true]);
    }
}
