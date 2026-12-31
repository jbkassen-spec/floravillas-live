<?php
declare(strict_types=1);

// Meter readings taken with a photo. Loaded by api.php.

const MAX_PHOTO = 3 * 1024 * 1024;

function unitNumber(mixed $v): string
{
    $unit = is_string($v) ? strtoupper(trim($v)) : '';
    if (!preg_match('/^[1-9][0-9]{0,3}[A-Z]?$/', $unit)) {
        throw new Fail(422, 'Unit number must be a number, such as 130.');
    }
    return $unit;
}

function peopleOf(string $unit): array
{
    return q("SELECT id, first_name, last_name, relation FROM users WHERE unit = ? AND active = 1 ORDER BY relation = 'owner' DESC, id", [$unit])->fetchAll();
}

/** Checks that the upload really is a JPEG photo and returns its bytes. */
function photo(mixed $base64): string
{
    $bytes = is_string($base64) ? base64_decode($base64, true) : false;
    if ($bytes === false || $bytes === '') {
        throw new Fail(422, 'The photo is missing.');
    }
    if (strlen($bytes) > MAX_PHOTO) {
        throw new Fail(413, 'The photo is larger than 3 MB.');
    }
    $info = @getimagesizefromstring($bytes);
    if (!$info || $info[2] !== IMAGETYPE_JPEG || $info[0] > 6000 || $info[1] > 6000) {
        throw new Fail(422, 'The photo could not be read. Take it again.');
    }
    return $bytes;
}

/** Which units have been read in this round, for the dashboard. */
function monthProgress(): array
{
    $month = currentRound();
    [$from, $to] = round_of($month);
    $units = q('SELECT DISTINCT unit FROM users WHERE unit IS NOT NULL AND active = 1 ORDER BY CAST(unit AS UNSIGNED), unit')->fetchAll(PDO::FETCH_COLUMN);
    $out = ['month' => $month, 'units' => count($units)];
    foreach (['electricity', 'water'] as $kind) {
        $read = q('SELECT DISTINCT m.unit FROM readings r JOIN meters m ON m.id = r.meter_id WHERE m.kind = ? AND r.read_on >= ? AND r.read_on < ?', [$kind, $from, $to])->fetchAll(PDO::FETCH_COLUMN);
        $out[$kind] = array_values(array_diff($units, $read));
    }
    return $out;
}

function photoRoutes(string $route, int $id, array $in): void
{
    switch ($route) {
        case 'GET admin/unit':
            // Shown before saving, so that the reader can see whose meter this is.
            $viewer = requireRole('admin', 'reader');
            $unit = unitNumber($_GET['unit'] ?? null);
            $found = peopleOf($unit);
            $people = $viewer['role'] === 'reader' ? [] : array_map(fn ($p) => ['name' => "{$p['first_name']} {$p['last_name']}", 'relation' => $p['relation']], $found);
            send(200, ['unit' => $unit, 'known' => $found !== [], 'people' => $people, 'meters' => array_values(array_map(fn ($m) => ['kind' => $m['kind'], 'number' => $m['number'], 'last' => $m['readings'][0] ?? null], array_filter(metersOf($unit, null), fn ($m) => $m['active'])))]);

        case 'POST admin/meter-photo':
            $admin = requireRole('admin', 'reader');
            $unit = unitNumber($in['unit'] ?? null);
            $kind = choice($in, 'kind', 'Kind of meter', ['electricity', 'water'], '');
            $taken = is_int($in['taken_at'] ?? null) ? $in['taken_at'] : 0;
            if ($taken < time() - 45 * 86400 || $taken > time() + 600) {
                throw new Fail(422, 'The time of the photo is not right. Check the clock on this phone, or take a new photo.');
            }
            $suggested = text($in, 'suggested', 'Suggested reading', 20, false);
            $bytes = photo($in['photo'] ?? null);
            $name = bin2hex(random_bytes(16)) . '.jpg';
            $file = filesDir() . "/$name";
            begin();
            try {
                $reading = saveReading($in, $kind, gmdate('Y-m-d', min($taken, time()) + 2 * 3600), ($in['new_meters'] ?? null) === true, (int) $admin['id']);
                $owners = array_values(array_filter(peopleOf($unit), fn ($p) => $p['relation'] === 'owner'));
                q('INSERT INTO reading_photos (reading_id, unit, owner_id, file, taken_at, suggested, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', [$reading, $unit, $owners[0]['id'] ?? null, $name, gmdate('Y-m-d H:i:s', $taken), $suggested, $admin['id'], at()]);
                if (file_put_contents($file, $bytes) !== strlen($bytes)) {
                    throw new RuntimeException('Could not save a meter photo');
                }
                audit((int) $admin['id'], 'reading_photo', $owners[0]['id'] ?? null, "reading $reading, unit $unit, $kind");
                commit();
            } catch (Throwable $e) {
                rollBack();
                @unlink($file);
                throw $e;
            }
            send(200, ['id' => $reading]);

        case 'GET photos/#':
            $u = requireUser();
            $p = q('SELECT * FROM reading_photos WHERE reading_id = ?', [$id])->fetch();
            $allowed = $p && in_array($u['role'], ['admin', 'shareholder', 'reader'], true);
            if ($p && !$allowed && $u['unit'] === $p['unit']) {
                // Residents may open only the photos of readings they can see.
                $since = q('SELECT since FROM stays WHERE user_id = ?', [$u['id']])->fetchColumn() ?: $u['created_at'];
                foreach (metersOf($u['unit'], $since) as $m) {
                    $allowed = $allowed || in_array($id, array_column($m['readings'], 'id'), true);
                }
            }
            if (!$allowed) {
                throw new Fail(404, 'That photo was not found.');
            }
            if ($u['unit'] !== $p['unit']) {
                auditView($u, "the photo of reading $id");
            }
            $file = filesDir() . '/' . $p['file'];
            if (!is_file($file)) {
                throw new RuntimeException("Photo missing for reading $id");
            }
            header('Content-Type: image/jpeg');
            header("Content-Security-Policy: default-src 'none'; sandbox");
            header('Content-Length: ' . filesize($file));
            readfile($file);
            exit;
    }
}
