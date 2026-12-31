<?php
declare(strict_types=1);

// People who ask about a unit on the public pages. Loaded by api.php.

function enquiryRoutes(string $route, ?int $id, array $in): void
{
    switch ($route) {
        case 'POST enquiries':
            // Open to everyone. People never see the "website" box, so whoever fills it in is a robot.
            if (is_string($in['website'] ?? null) && trim($in['website']) !== '') {
                send(200, ['ok' => true]);
            }
            $about = (string) text($in, 'about', 'Apartment', 60);
            $name = (string) text($in, 'name', 'Name', 80);
            $phone = (string) text($in, 'phone', 'Phone number', 30);
            if (!preg_match('/^\+?[\d ()-]+$/', $phone) || strlen((string) preg_replace('/\D/', '', $phone)) < 9) {
                throw new Fail(422, 'Phone number is not valid.');
            }
            $message = text($in, 'message', 'Message', 1000, false);
            $ip = $_SERVER['REMOTE_ADDR'] ?? '';
            q('DELETE FROM enquiries WHERE created_at < ?', [at(-180 * 86400)]);
            if ((int) q('SELECT COUNT(*) FROM enquiries WHERE ip = ? AND created_at > ?', [$ip, at(-86400)])->fetchColumn() >= 5 || (int) q('SELECT COUNT(*) FROM enquiries WHERE created_at > ?', [at(-86400)])->fetchColumn() >= 200) {
                throw new Fail(429, 'We have a lot of questions today. Please call or email us instead.');
            }
            if (!q('SELECT 1 FROM enquiries WHERE about = ? AND phone = ? AND created_at > ?', [$about, $phone, at(-600)])->fetchColumn()) { // a second tap
                q('INSERT INTO enquiries (about, name, phone, message, ip, created_at) VALUES (?,?,?,?,?,?)', [$about, $name, $phone, $message, $ip, at()]);
                notify(adminIds(), 'Someone asked about a unit', "$about. Open Listings to call them back.", 'admin-listings.html');
            }
            send(200, ['ok' => true]);

        case 'GET admin/enquiries':
            requireAdmin();
            send(200, ['enquiries' => array_map(fn ($e) => ['id' => (int) $e['id']] + $e, q('SELECT id, about, name, phone, message, created_at, done_at FROM enquiries ORDER BY done_at IS NOT NULL, id DESC LIMIT 200')->fetchAll())]);

        case 'POST admin/enquiries/#/done':
            $admin = requireAdmin();
            q('UPDATE enquiries SET done_at = ? WHERE id = ? AND done_at IS NULL', [at(), $id]);
            audit((int) $admin['id'], 'enquiry_done', null, "enquiry $id");
            send(200, ['ok' => true]);
    }
}
