<?php
declare(strict_types=1);

// The overview for trustees and shareholders, and the monthly meter report for Trafalgar. Loaded by api.php.

const UNITS_IN_COMPLEX = 132;

/** Lets in only these kinds of login. The server checks this on every request. */
function requireRole(string ...$roles): array
{
    $user = requireUser();
    if (!in_array($user['role'], $roles, true)) {
        throw new Fail(403, 'Your login cannot open this.');
    }
    return $user;
}

/** Shareholders see portfolios and finances, but not phone numbers, emails or login names. */
function hideContacts(array $row, array $viewer): array
{
    return $viewer['role'] === 'admin' ? $row : array_diff_key($row, array_flip(['phone', 'email', 'login', 'owner_phone', 'agent_phone']));
}

function today(): string
{
    return gmdate('Y-m-d', time() + 2 * 3600); // South African time
}

/**
 * Meters are read around the 22nd. A round runs from the 15th to the 14th of the next month,
 * so that a few early or late readings still count for the right month.
 */
function round_of(string $month): array
{
    $first = new DateTimeImmutable("$month-15", new DateTimeZone('UTC'));
    return [$first->format('Y-m-d'), $first->modify('+1 month')->format('Y-m-d')];
}

function currentRound(): string
{
    return (new DateTimeImmutable(today(), new DateTimeZone('UTC')))->modify('-14 days')->format('Y-m');
}

/** All units with a resident or a meter, and who is there. */
function unitsWithPeople(): array
{
    $units = [];
    foreach (q('SELECT DISTINCT unit FROM meters')->fetchAll(PDO::FETCH_COLUMN) as $unit) {
        $units[$unit] = [];
    }
    foreach (q("SELECT unit, first_name, last_name, relation FROM users WHERE unit IS NOT NULL AND active = 1 ORDER BY relation = 'owner' DESC, id")->fetchAll() as $u) {
        $units[$u['unit']][] = ['name' => "{$u['first_name']} {$u['last_name']}", 'relation' => $u['relation']];
    }
    uksort($units, fn ($a, $b) => strnatcmp((string) $a, (string) $b));
    return $units;
}

/** What each unit used in one round, with a note wherever a person should look twice. */
function report(string $month): array
{
    [$from, $to] = round_of($month);
    $readings = [];
    foreach (q('SELECT m.id, m.unit, m.kind, m.active, r.read_on, r.value FROM meters m LEFT JOIN readings r ON r.meter_id = m.id AND r.read_on < ? ORDER BY m.id, r.read_on', [$to])->fetchAll() as $r) {
        $meter = &$readings[$r['unit']][$r['kind']][$r['id']];
        $meter['active'] = (bool) $r['active'];
        $meter['rows'] ??= [];
        if ($r['read_on'] !== null) {
            $meter['rows'][] = $r;
        }
        unset($meter);
    }
    $two = fn (float $v): string => number_format($v, 2, '.', '');
    $rows = [];
    foreach (unitsWithPeople() as $unit => $people) {
        $row = ['unit' => (string) $unit, 'people' => array_column($people, 'name')];
        foreach (['electricity', 'water'] as $kind) {
            $meters = $readings[$unit][$kind] ?? [];
            $previous = $current = $on = null;
            $used = 0.0;
            $before = 0.0; // what the round before used
            $notes = [];
            foreach ($meters as $m) {
                $now = array_values(array_filter($m['rows'], fn ($r) => $r['read_on'] >= $from));
                if (!$now) {
                    continue;
                }
                $old = array_values(array_filter($m['rows'], fn ($r) => $r['read_on'] < $from));
                $last = end($now);
                $start = $old ? end($old) : $now[0];
                if (!$old) {
                    $notes[] = 'New meter or first reading';
                }
                if (count($old) > 1) {
                    $before += (float) end($old)['value'] - (float) $old[count($old) - 2]['value'];
                }
                $used += (float) $last['value'] - (float) $start['value'];
                if ($m['active'] || $current === null) {
                    [$previous, $current, $on] = [$two((float) $start['value']), $two((float) $last['value']), $last['read_on']];
                }
            }
            if (!$meters) {
                $notes[] = 'No meter on the system';
            } elseif ($current === null) {
                $notes[] = 'Not read';
            } elseif (!$notes && $used == 0.0) {
                $notes[] = 'No use';
            } elseif ($before > 0 && $used > 2 * $before) {
                $notes[] = 'More than double the last round';
            }
            $row[$kind] = ['previous' => $previous, 'current' => $current, 'read_on' => $on, 'used' => $current === null ? null : $two($used), 'note' => implode('. ', array_unique($notes))];
        }
        $rows[] = $row;
    }
    return $rows;
}

/** Keeps a spreadsheet from running a name or note as a formula. */
function cell(?string $v): string
{
    $v = (string) $v;
    if ($v !== '' && str_contains("=+-@\t\r", $v[0])) {
        $v = "'" . $v;
    }
    return '"' . str_replace('"', '""', $v) . '"';
}

function wantedMonth(): string
{
    $month = $_GET['month'] ?? '';
    return is_string($month) && preg_match('/^20\d\d-(0[1-9]|1[0-2])$/', $month) ? $month : currentRound();
}

function overviewRoutes(string $route): void
{
    switch ($route) {
        case 'GET admin/overview':
            auditView(requireRole('admin', 'shareholder'), 'the overview of all units');
            $owed = q('SELECT unit, SUM(amount_cents) AS unpaid, SUM(CASE WHEN due_on < ? THEN amount_cents ELSE 0 END) AS overdue FROM bills WHERE paid_at IS NULL GROUP BY unit', [today()])->fetchAll();
            $byUnit = array_column($owed, null, 'unit');
            $units = [];
            $people = unitsWithPeople();
            foreach ($byUnit as $unit => $o) {
                if ($unit !== '') {
                    $people += [$unit => []]; // someone who moved away and still owes
                }
            }
            uksort($people, fn ($a, $b) => strnatcmp((string) $a, (string) $b));
            foreach ($people as $unit => $who) {
                $units[] = ['unit' => (string) $unit, 'people' => $who, 'unpaid' => (int) ($byUnit[$unit]['unpaid'] ?? 0), 'overdue' => (int) ($byUnit[$unit]['overdue'] ?? 0)];
            }
            send(200, [
                'units_total' => UNITS_IN_COMPLEX,
                'with_people' => count(array_filter($people)),
                'unpaid' => (int) array_sum(array_column($owed, 'unpaid')),
                'overdue' => (int) array_sum(array_column($owed, 'overdue')),
                'months' => array_map(fn ($m) => ['period' => $m['period'], 'billed' => (int) $m['billed'], 'paid' => (int) $m['paid']], q('SELECT period, SUM(amount_cents) AS billed, SUM(CASE WHEN paid_at IS NULL THEN 0 ELSE amount_cents END) AS paid FROM bills GROUP BY period ORDER BY period DESC LIMIT 12')->fetchAll()),
                'units' => $units,
            ]);

        case 'GET admin/log':
            requireRole('admin');
            $rows = q("SELECT l.id, l.action, l.detail, l.at, a.first_name AS af, a.last_name AS al, t.first_name AS tf, t.last_name AS tl, t.id AS tid, a.id AS aid FROM audit_log l LEFT JOIN users a ON a.id = l.actor_id LEFT JOIN users t ON t.id = l.target_id ORDER BY l.id DESC LIMIT 300")->fetchAll();
            send(200, ['log' => array_map(fn ($r) => ['id' => (int) $r['id'], 'action' => $r['action'], 'detail' => $r['detail'], 'at' => $r['at'], 'by' => $r['aid'] ? "{$r['af']} {$r['al']}" : null, 'about' => $r['tid'] && $r['tid'] !== $r['aid'] ? "{$r['tf']} {$r['tl']}" : null], $rows)]);

        case 'GET admin/portfolio':
            $u = requireRole('admin', 'shareholder');
            $unit = unitNumber($_GET['unit'] ?? null);
            auditView($u, "everything about unit $unit");
            send(200, [
                'unit' => $unit,
                'people' => array_map(fn ($p) => hideContacts(['name' => "{$p['first_name']} {$p['last_name']}"] + array_diff_key($p, ['first_name' => 1, 'last_name' => 1]), $u), q("SELECT first_name, last_name, relation, phone, email, login FROM users WHERE unit = ? AND active = 1 ORDER BY relation = 'owner' DESC, id", [$unit])->fetchAll()),
                'bills' => array_map(fn ($b) => billRow($b) + ['name' => "{$b['first_name']} {$b['last_name']}"], q('SELECT b.*, u.first_name, u.last_name FROM bills b JOIN users u ON u.id = b.user_id WHERE b.unit = ? ORDER BY b.period DESC, b.id DESC LIMIT 100', [$unit])->fetchAll()),
                'meters' => metersOf($unit, null),
                'moves' => q('SELECT kind, move_on, start_at, status FROM moves WHERE unit = ? ORDER BY move_on DESC LIMIT 20', [$unit])->fetchAll(),
            ]);

        case 'GET admin/report':
            $viewer = requireRole('admin', 'shareholder');
            $month = wantedMonth();
            auditView($viewer, "the meter report for $month");
            [$from, $to] = round_of($month);
            send(200, ['month' => $month, 'from' => $from, 'to' => $to, 'units_total' => UNITS_IN_COMPLEX, 'rows' => report($month)]);

        case 'GET admin/report/csv':
            $u = requireRole('admin');
            $month = wantedMonth();
            $lines = [['Unit', 'Owner or tenant', 'Electricity previous (kWh)', 'Electricity current (kWh)', 'Electricity used (kWh)', 'Electricity read on', 'Water previous (kl)', 'Water current (kl)', 'Water used (kl)', 'Water read on', 'Notes']];
            foreach (report($month) as $r) {
                [$e, $w] = [$r['electricity'], $r['water']];
                $notes = array_filter([$e['note'] === '' ? '' : "Electricity: {$e['note']}", $w['note'] === '' ? '' : "Water: {$w['note']}"]);
                $lines[] = [$r['unit'], implode(', ', $r['people']), $e['previous'], $e['current'], $e['used'], $e['read_on'], $w['previous'], $w['current'], $w['used'], $w['read_on'], implode('; ', $notes)];
            }
            audit((int) $u['id'], 'report_downloaded', null, $month);
            header('Content-Type: text/csv; charset=utf-8');
            header("Content-Disposition: attachment; filename=\"Flora-Villas-meters-$month.csv\"");
            echo "\u{FEFF}" . implode("\r\n", array_map(fn ($l) => implode(',', array_map('cell', $l)), $lines)) . "\r\n";
            exit;
    }
}
