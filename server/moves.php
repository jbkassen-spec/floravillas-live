<?php
declare(strict_types=1);

// Moving in, moving out and moving furniture. Loaded by api.php.
// The rules come from the body corporate's movement control form.

const NOTICE_HOURS = 48;

function moveTime(array $in): array
{
    $day = day($in, 'move_on', 'Date of the move');
    $start = (string) text($in, 'start_at', 'Start time', 5);
    if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $start)) {
        throw new Fail(422, 'Start time is not valid.');
    }
    if ($start < '08:00' || $start >= '18:00') {
        throw new Fail(422, 'Moves are only allowed between 8am and 6pm.');
    }
    $when = new DateTimeImmutable("$day $start", new DateTimeZone('Africa/Johannesburg'));
    if ($when->getTimestamp() < time() + NOTICE_HOURS * 3600) {
        throw new Fail(422, 'The office and security need this form at least 48 hours before the move. Choose a later time.');
    }
    if ($when->getTimestamp() > time() + 366 * 86400) {
        throw new Fail(422, 'Choose a date within the next year.');
    }
    return [$day, $start];
}

function moveRow(array $m): array
{
    $out = array_intersect_key($m, array_flip(['unit', 'kind', 'move_on', 'start_at', 'phone', 'email', 'vehicle', 'relation', 'owner_name', 'owner_phone', 'agency', 'agent_name', 'agent_phone', 'key_note', 'signed_name', 'status', 'office_note', 'created_at']));
    return ['id' => (int) $m['id'], 'intercom' => (bool) $m['intercom'], 'owner_agreed' => (bool) $m['owner_agreed']] + $out;
}

/** Handles the routes for moves. Returns only when the route is not one of them. */
function moveRoutes(string $route, int $id, array $in): void
{
    switch ($route) {
        case 'GET moves':
            $u = requireUser();
            send(200, ['moves' => array_map('moveRow', q('SELECT * FROM moves WHERE user_id = ? ORDER BY move_on DESC, id DESC LIMIT 50', [$u['id']])->fetchAll())]);

        case 'POST moves':
            $u = requireUser();
            if (!$u['unit']) {
                throw new Fail(422, 'Your login is not linked to a unit. Ask the office to add it.');
            }
            $kind = choice($in, 'kind', 'Kind of move', ['in', 'out', 'furniture'], '');
            [$day, $start] = moveTime($in);
            $email = text($in, 'email', 'Email', 190, false);
            if ($email !== null && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
                throw new Fail(422, 'Email is not valid.');
            }
            // The unit and owner or tenant come from our records, never from the form.
            $row = [
                'user_id' => $u['id'], 'unit' => $u['unit'], 'relation' => $u['relation'] ?? 'owner', 'kind' => $kind, 'move_on' => $day, 'start_at' => $start,
                'phone' => text($in, 'phone', 'Phone number', 30), 'email' => $email,
                'vehicle' => text($in, 'vehicle', 'Vehicle registration', 20, false),
                'owner_name' => text($in, 'owner_name', 'Name of the owner', 160), 'owner_phone' => text($in, 'owner_phone', 'Phone number of the owner', 30),
                'agency' => text($in, 'agency', 'Agency', 120, false), 'agent_name' => text($in, 'agent_name', 'Letting agent', 160, false), 'agent_phone' => text($in, 'agent_phone', 'Phone number of the agent', 30, false),
                'key_note' => text($in, 'key_note', 'Remotes and keys', 500, false),
                'intercom' => (int) (choice($in, 'intercom', 'Intercom app', ['yes', 'no'], '') === 'yes'),
                'signed_name' => text($in, 'signed_name', 'Your full name', 160), 'created_at' => at(),
            ];
            if (($in['vehicle_ok'] ?? null) !== true) {
                throw new Fail(422, 'Confirm that the vehicle is within the weight and height limits.');
            }
            if (($in['rules_ok'] ?? null) !== true) {
                throw new Fail(422, 'Confirm that you have read the body corporate rules.');
            }
            // Lock the person, so that two quick taps cannot send the same form twice.
            begin();
            if (!onFile()) {
                q('SELECT id FROM users WHERE id = ? FOR UPDATE', [$u['id']])->fetch();
            }
            $open = q("SELECT kind, move_on FROM moves WHERE user_id = ? AND status IN ('waiting','approved') AND move_on >= ?", [$u['id'], gmdate('Y-m-d')])->fetchAll();
            foreach ($open as $m) {
                if ($m['kind'] === $kind && $m['move_on'] === $day) {
                    throw new Fail(409, 'You already sent this form for that day.');
                }
            }
            if (count($open) >= 5) {
                throw new Fail(429, 'You already have five open moves. Cancel one first.');
            }
            q('INSERT INTO moves (' . implode(', ', array_keys($row)) . ') VALUES (' . implode(',', array_fill(0, count($row), '?')) . ')', array_values($row));
            $new = (int) db()->lastInsertId();
            audit((int) $u['id'], 'move_sent', (int) $u['id'], "move $new, $kind on $day");
            commit();
            notify(adminIds(), 'A move is waiting', "Unit {$u['unit']}, on $day.", 'admin-moves.html');
            send(200, ['id' => $new]);

        case 'POST moves/#/cancel':
            $u = requireUser();
            $done = q("UPDATE moves SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status IN ('waiting','approved')", [$id, $u['id']])->rowCount();
            if (!$done) {
                throw new Fail(404, 'That move was not found, or it can no longer be cancelled.');
            }
            audit((int) $u['id'], 'move_cancelled', (int) $u['id'], "move $id");
            send(200, ['ok' => true]);

        case 'GET admin/moves':
            $viewer = requireRole('admin', 'shareholder');
            auditView($viewer, 'all moving forms');
            $rows = q("SELECT m.*, u.first_name, u.last_name FROM moves m JOIN users u ON u.id = m.user_id ORDER BY m.move_on DESC, m.start_at DESC LIMIT 300")->fetchAll();
            send(200, ['moves' => array_map(fn ($m) => hideContacts(moveRow($m) + ['name' => "{$m['first_name']} {$m['last_name']}"], $viewer), $rows)]);

        case 'POST admin/moves/#/decide':
            $admin = requireAdmin();
            $m = q('SELECT * FROM moves WHERE id = ?', [$id])->fetch() ?: throw new Fail(404, 'That move was not found.');
            $approve = ($in['approve'] ?? null) === true;
            $note = text($in, 'note', 'Reason', 500, !$approve);
            $agreed = $m['relation'] === 'owner' || ($in['owner_agreed'] ?? null) === true;
            if ($approve && !$agreed) {
                throw new Fail(422, 'This person is a tenant. Confirm that the owner has agreed first.');
            }
            // Only from these states, so that a move cancelled a moment ago is not approved.
            $done = q("UPDATE moves SET status = ?, office_note = ?, owner_agreed = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status IN ('waiting','approved')", [$approve ? 'approved' : 'declined', $note, (int) $agreed, $admin['id'], at(), $id])->rowCount();
            if (!$done) {
                throw new Fail(409, 'This move was already declined or cancelled.');
            }
            audit((int) $admin['id'], $approve ? 'move_approved' : 'move_declined', (int) $m['user_id'], "move $id");
            notify([$m['user_id']], $approve ? 'Your move is approved' : 'Your move was declined', $note ?? "The move on {$m['move_on']}.", 'moving.html');
            send(200, ['ok' => true]);
    }
}
