<?php
declare(strict_types=1);

// Apartments for sale and to rent, added by owners and agencies and approved by an admin. Loaded by api.php.

const LISTING_DAYS = 60;
const LISTING_PHOTOS = 8;
const LISTING_FLOORS = ['ground floor', 'first floor', 'second floor', 'top floor'];

/** Owners list their own unit. Agencies and admins can list any unit. */
function requireLister(): array
{
    $u = requireUser();
    if (!in_array($u['role'], ['admin', 'agent'], true) && !($u['unit'] && $u['relation'] === 'owner')) {
        throw new Fail(403, 'Only owners and agencies can list an apartment. Ask the office if your details are wrong.');
    }
    return $u;
}

/** Whole rands: "R 550 000" and "550000" are fine. */
function wholeRand(array $in, string $key, string $label, bool $required): ?int
{
    $v = text($in, $key, $label, 20, $required);
    if ($v === null) {
        return null;
    }
    if (!preg_match('/^R?([1-9]\d{0,7})$/i', str_replace(["\u{a0}", ' '], '', $v), $m)) {
        throw new Fail(422, "$label must be a whole amount in rand, such as 6500.");
    }
    return (int) $m[1];
}

function listingInput(array $in, array $u): array
{
    $deal = choice($in, 'deal', 'For sale or to rent', ['sale', 'rent'], '');
    $size = text($in, 'size', 'Size', 4, false);
    if ($size !== null && (!ctype_digit($size) || (int) $size < 15 || (int) $size > 400)) {
        throw new Fail(422, 'Size must be a number of square metres, such as 80.');
    }
    $phone = (string) text($in, 'contact_phone', 'Phone number for buyers or tenants', 30);
    if (!preg_match('/^\+?[\d ()-]+$/', $phone) || strlen((string) preg_replace('/\D/', '', $phone)) < 9) {
        throw new Fail(422, 'Phone number for buyers or tenants is not valid.');
    }
    $url = text($in, 'url', 'Link to the advert', 300, false);
    if ($url !== null && (!str_starts_with($url, 'https://') || !filter_var($url, FILTER_VALIDATE_URL))) {
        throw new Fail(422, 'Link to the advert must start with https://');
    }
    $floor = text($in, 'floor', 'Floor', 20, false);
    $row = [
        'deal' => $deal,
        'unit' => in_array($u['role'], ['admin', 'agent'], true) ? unitNumber($in['unit'] ?? null) : $u['unit'],
        'price' => wholeRand($in, 'price', $deal === 'sale' ? 'Price' : 'Rent', true),
        'deposit' => $deal === 'rent' ? wholeRand($in, 'deposit', 'Deposit', false) : null,
        'levies' => $deal === 'sale' ? wholeRand($in, 'levies', 'Levies', false) : null,
        'available_on' => text($in, 'available_on', 'Available from', 10, false) === null ? null : day($in, 'available_on', 'Available from'),
        'floor' => $floor === null ? null : choice($in, 'floor', 'Floor', LISTING_FLOORS, ''),
        'size' => $size === null ? null : (int) $size,
        'parking' => text($in, 'parking', 'Parking', 60, false),
        'about' => text($in, 'about', 'Description', 800),
        'contact_name' => text($in, 'contact_name', 'Contact name', 80),
        'contact_phone' => $phone,
        'url' => $url,
    ];
    if (($in['agreed'] ?? null) !== true) {
        throw new Fail(422, 'Confirm that you may advertise this apartment, its photos and the phone number.');
    }
    return $row;
}

/** What anyone may see. */
function listingRow(array $l): array
{
    $out = array_intersect_key($l, array_flip(['deal', 'unit', 'available_on', 'floor', 'parking', 'about', 'contact_name', 'contact_phone', 'url']));
    foreach (['id', 'price', 'deposit', 'levies', 'size'] as $k) {
        $out[$k] = $l[$k] === null ? null : (int) $l[$k];
    }
    $out['photos'] = array_map('intval', q('SELECT id FROM listing_photos WHERE listing_id = ? ORDER BY id', [$l['id']])->fetchAll(PDO::FETCH_COLUMN));
    return $out;
}

function listingState(array $l): array
{
    return listingRow($l) + ['status' => $l['status'], 'office_note' => $l['office_note'], 'expires_on' => $l['expires_on'], 'expired' => $l['status'] === 'live' && $l['expires_on'] < today()];
}

/** The listing, if this person may change it. The same answer for "not yours" and "does not exist". */
function ownListing(int $id, array $u): array
{
    $l = q('SELECT * FROM listings WHERE id = ?', [$id])->fetch();
    if (!$l || ($u['role'] !== 'admin' && (int) $l['user_id'] !== (int) $u['id'])) {
        throw new Fail(404, 'That listing was not found.');
    }
    return $l;
}

/** A change by anyone but an admin has to be approved again. */
function backToOffice(array $l, array $u): void
{
    if ($u['role'] !== 'admin') {
        q("UPDATE listings SET status = 'waiting' WHERE id = ?", [$l['id']]);
    }
}

function inDays(int $days): string
{
    return gmdate('Y-m-d', time() + 2 * 3600 + $days * 86400);
}

function dropFiles(array $names): void
{
    foreach ($names as $name) {
        @unlink(filesDir() . "/$name");
    }
}

function listingRoutes(string $route, int $id, array $in): void
{
    switch ($route) {
        case 'GET listings':
            // Open to everyone: this feeds the public pages.
            $live = q("SELECT l.* FROM listings l JOIN users u ON u.id = l.user_id WHERE l.status = 'live' AND l.expires_on >= ? AND u.active = 1 ORDER BY l.id DESC LIMIT 200", [today()])->fetchAll();
            send(200, ['listings' => array_map('listingRow', $live)]);

        case 'GET listing-photos/#':
            $p = q('SELECT p.file, l.id, l.status, l.expires_on, l.user_id, u.active FROM listing_photos p JOIN listings l ON l.id = p.listing_id JOIN users u ON u.id = l.user_id WHERE p.id = ?', [$id])->fetch();
            $open = $p && $p['status'] === 'live' && $p['expires_on'] >= today() && $p['active'];
            if ($p && !$open) {
                $u = currentUser();
                $p = $u && ($u['role'] === 'admin' || (int) $p['user_id'] === (int) $u['id']) ? $p : null;
            }
            $file = $p ? filesDir() . "/{$p['file']}" : '';
            if (!$p || !is_file($file)) {
                throw new Fail(404, 'That photo was not found.');
            }
            header('Content-Type: image/jpeg');
            header("Content-Security-Policy: default-src 'none'; sandbox");
            header('Content-Length: ' . filesize($file));
            if ($open) {
                header('Cache-Control: public, max-age=3600');
            }
            readfile($file);
            exit;

        case 'GET listings/mine':
            $u = requireLister();
            send(200, ['listings' => array_map('listingState', q('SELECT * FROM listings WHERE user_id = ? ORDER BY id DESC', [$u['id']])->fetchAll())]);

        case 'POST listings':
            $u = requireLister();
            $row = listingInput($in, $u);
            begin();
            $mine = q('SELECT unit, deal FROM listings WHERE user_id = ?', [$u['id']])->fetchAll();
            foreach ($mine as $m) {
                if ($m['unit'] === $row['unit'] && $m['deal'] === $row['deal']) {
                    throw new Fail(409, "You already have a listing for unit {$row['unit']}. Change that one instead.");
                }
            }
            if ($u['role'] !== 'admin' && count($mine) >= ($u['role'] === 'agent' ? 40 : 4)) {
                throw new Fail(429, 'You have too many listings. Remove one first.');
            }
            $row += ['user_id' => $u['id'], 'status' => $u['role'] === 'admin' ? 'live' : 'waiting', 'expires_on' => inDays(LISTING_DAYS), 'created_at' => at()];
            q('INSERT INTO listings (' . implode(', ', array_keys($row)) . ') VALUES (' . implode(',', array_fill(0, count($row), '?')) . ')', array_values($row));
            $new = (int) db()->lastInsertId();
            audit((int) $u['id'], 'listing_added', (int) $u['id'], "listing $new, unit {$row['unit']}, {$row['deal']}");
            commit();
            if ($u['role'] !== 'admin') {
                notify(adminIds(), 'A listing is waiting', "Unit {$row['unit']}, " . ($row['deal'] === 'rent' ? 'to rent.' : 'for sale.'), 'admin-listings.html');
            }
            send(200, ['id' => $new]);

        case 'POST listings/#':
            $u = requireLister();
            $l = ownListing($id, $u);
            $row = listingInput($in, $u);
            q('UPDATE listings SET ' . implode(', ', array_map(fn ($k) => "$k = ?", array_keys($row))) . ' WHERE id = ?', [...array_values($row), $id]);
            backToOffice($l, $u);
            audit((int) $u['id'], 'listing_changed', (int) $l['user_id'], "listing $id");
            send(200, ['ok' => true]);

        case 'POST listings/#/photo':
            $u = requireLister();
            $l = ownListing($id, $u);
            $bytes = photo($in['photo'] ?? null);
            if (str_contains(substr($bytes, 0, 65536), "Exif\0\0")) {
                throw new Fail(422, 'This photo may show where it was taken. Add it on the listing page, which removes that.');
            }
            begin();
            if ((int) q('SELECT COUNT(*) FROM listing_photos WHERE listing_id = ?', [$id])->fetchColumn() >= LISTING_PHOTOS) {
                throw new Fail(422, 'A listing can have at most ' . LISTING_PHOTOS . ' photos.');
            }
            $name = bin2hex(random_bytes(16)) . '.jpg';
            if (file_put_contents(filesDir() . "/$name", $bytes) !== strlen($bytes)) {
                throw new RuntimeException('Could not save a listing photo');
            }
            q('INSERT INTO listing_photos (listing_id, file) VALUES (?,?)', [$id, $name]);
            $new = (int) db()->lastInsertId();
            backToOffice($l, $u);
            commit();
            send(200, ['id' => $new]);

        case 'POST listing-photos/#/remove':
            $u = requireLister();
            $p = q('SELECT * FROM listing_photos WHERE id = ?', [$id])->fetch() ?: throw new Fail(404, 'That photo was not found.');
            ownListing((int) $p['listing_id'], $u);
            q('DELETE FROM listing_photos WHERE id = ?', [$id]);
            dropFiles([$p['file']]);
            send(200, ['ok' => true]);

        case 'POST listings/#/renew':
            $u = requireLister();
            $l = ownListing($id, $u);
            if ($l['status'] !== 'live') {
                throw new Fail(409, 'Only a listing on the website can be renewed.');
            }
            q('UPDATE listings SET expires_on = ? WHERE id = ?', [inDays(LISTING_DAYS), $id]);
            send(200, ['expires_on' => inDays(LISTING_DAYS)]);

        case 'POST listings/#/remove':
            $u = requireLister();
            $l = ownListing($id, $u);
            $files = q('SELECT file FROM listing_photos WHERE listing_id = ?', [$id])->fetchAll(PDO::FETCH_COLUMN);
            q('DELETE FROM listings WHERE id = ?', [$id]);
            dropFiles($files);
            audit((int) $u['id'], 'listing_removed', (int) $l['user_id'], "listing $id, unit {$l['unit']}, {$l['deal']}");
            send(200, ['ok' => true]);

        case 'GET admin/listings':
            requireAdmin();
            $all = q("SELECT l.*, u.first_name, u.last_name, u.role, u.unit AS home, u.relation FROM listings l JOIN users u ON u.id = l.user_id ORDER BY l.status = 'waiting' DESC, l.id DESC")->fetchAll();
            send(200, ['listings' => array_map(fn ($l) => listingState($l) + ['by' => "{$l['first_name']} {$l['last_name']}", 'by_kind' => $l['role'] === 'agent' ? 'agency' : ($l['role'] === 'admin' ? 'admin' : "{$l['relation']} of unit {$l['home']}")], $all)]);

        case 'POST admin/listings/#/decide':
            $admin = requireAdmin();
            $l = ownListing($id, $admin);
            $approve = ($in['approve'] ?? null) === true;
            $note = text($in, 'note', 'Reason', 500, !$approve);
            q('UPDATE listings SET status = ?, office_note = ?, expires_on = ? WHERE id = ?', [$approve ? 'live' : 'declined', $note, inDays(LISTING_DAYS), $id]);
            audit((int) $admin['id'], $approve ? 'listing_approved' : 'listing_declined', (int) $l['user_id'], "listing $id");
            if ((int) $l['user_id'] !== (int) $admin['id']) {
                notify([$l['user_id']], $approve ? 'Your listing is on the website' : 'Your listing is not on the website', $note ?? "Unit {$l['unit']}.", 'listings.html');
            }
            send(200, ['ok' => true]);
    }
}
