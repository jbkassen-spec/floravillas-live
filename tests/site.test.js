// Checks the built site in dist/. Run `npm run build` first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import units from '../src/data/units.json' with { type: 'json' };
import { rand, inOrder, lowestPrice } from '../src/data/format.js';

const dist = new URL('../dist/', import.meta.url);
const pages = readdirSync(dist).filter((f) => f.endsWith('.html'));
// Private pages: never indexed, never in the sitemap.
const hidden = ['404.html', 'sign-in.html', 'account.html', 'admin.html', 'admin-bills.html', 'admin-meters.html', 'admin-moves.html', 'admin-scan.html', 'admin-overview.html', 'admin-unit.html', 'admin-report.html', 'moving.html', 'listings.html', 'admin-listings.html', 'admin-messages.html', 'admin-log.html', 'listing.html', 'app.html', 'setup.html'];
const read = (f) => readFileSync(new URL(f, dist), 'utf8');

test('every local link, image, script and style exists and is relative', () => {
  for (const page of pages) {
    const html = read(page);
    const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    for (const m of html.matchAll(/srcset="([^"]+)"/g)) refs.push(...m[1].split(',').map((s) => s.trim().split(' ')[0]));
    for (const ref of refs.filter((r) => !/^(https?:|tel:|mailto:|#)/.test(r))) {
      assert.ok(!ref.startsWith('/'), `${page}: ${ref} must be relative`);
      assert.ok(existsSync(new URL(ref.split('#')[0], dist)), `${page}: ${ref} is missing`);
    }
  }
});

test('every unit has a page with its price and a way to ask about it, and is on the units page', () => {
  const list = read('units.html');
  for (const u of units) {
    const html = read(`${u.slug}.html`);
    assert.ok(html.includes(rand(u.price)) && html.includes('id="ask"'), u.slug);
    assert.ok(list.includes(`${u.slug}.html`), u.slug);
  }
});

test('the sign-in page is hidden from search engines and only linked from the footer', () => {
  for (const page of hidden) assert.match(read(page), /<meta name="robots" content="noindex"/, page);
  for (const name of ['account', 'admin', 'setup', 'listing']) assert.ok(!read('sitemap.xml').includes(name) && !read('index.html').includes(`${name}.html`), name);
  assert.ok(!read('sitemap.xml').includes('sign-in') && !read('sitemap.html').split('<footer')[0].includes('sign-in'));
  assert.match(read('sign-in.html'), /<meta name="robots" content="noindex"/);
  for (const page of pages.filter((p) => !hidden.includes(p))) assert.equal(read(page).split('<footer')[0].includes('sign-in.html'), false, page);
});

test('prices are formatted, and units under offer sort last and never set the lowest price', () => {
  assert.equal(rand(1603), 'R\u00a01\u00a0603');
  assert.equal(rand(550000), 'R\u00a0550\u00a0000');
  assert.equal(inOrder(units).at(-1).status, 'Under offer');
  assert.equal(lowestPrice([{ status: 'Under offer', price: 1 }, { status: 'For sale', price: 5 }]), 5);
});

test('every page has one h1, a unique title and description of a sensible length, and sized images with alt text', () => {
  const seen = new Set();
  for (const page of pages) {
    const html = read(page);
    const title = html.match(/<title>(.*?)<\/title>/)[1];
    const description = html.match(/<meta name="description" content="(.*?)"/)[1];
    // The account page has two views, each with its own heading; only one shows at a time.
    assert.equal((html.match(/<h1/g) || []).length, page === 'account.html' ? 2 : 1, page);
    assert.ok(title.length <= 70, `${page}: title is ${title.length} characters`);
    if (!hidden.includes(page)) assert.ok(description.length >= 70 && description.length <= 165, `${page}: description is ${description.length} characters`);
    for (const v of [title, description]) { assert.ok(!seen.has(v), `${page}: repeated ${v}`); seen.add(v); }
    for (const [img] of html.matchAll(/<img[^>]* src=[^>]*>/g)) assert.match(img, /width="\d+" height="\d+".* alt/, page);
  }
});

test('Google Maps is never in the page before consent', () => {
  for (const page of pages) assert.ok(!/<iframe/.test(read(page)), page);
});

test('the site has canonicals, structured data, and a complete sitemap', () => {
  const xml = read('sitemap.xml');
  for (const page of pages.filter((p) => !hidden.includes(p) && p !== 'sitemap.html')) {
    const html = read(page);
    const canonical = html.match(/rel="canonical" href="([^"]+)"/)[1];
    assert.ok(xml.includes(`<loc>${canonical}</loc>`), page);
    assert.ok(!html.includes('content="noindex"'), page);
    for (const [, json] of html.matchAll(/ld\+json">(.*?)<\/script>/gs)) assert.ok(JSON.parse(json)['@graph'].length, page);
  }
  assert.match(read('unit-130.html'), /"price":550000/);
  assert.match(read('robots.txt'), /Sitemap: https:/);
});

test('no placeholders remain, and resident-only addresses stay on the residents page', () => {
  for (const page of pages) {
    const html = read(page);
    assert.ok(!/to be added|\[object|undefined/.test(html), page);
    if (page !== 'sign-in.html') assert.ok(!/(maintenance|finance)@/.test(html), page);
  }
  for (const page of ['privacy.html', 'terms.html', 'cookies.html']) assert.match(read(page), /compliance@floravillas\.co\.za/);
});

test('unit slugs match the pattern the deploy step cleans up', () => {
  for (const u of units) assert.match(u.slug, /^unit-|-unit$/);
});

test('the server is told to use index.html as the home page', () => {
  assert.match(read('.htaccess'), /^DirectoryIndex index\.html$/m);
});

test('server code and settings are never in the public site', () => {
  const all = readdirSync(dist, { recursive: true }).map(String);
  assert.deepEqual(all.filter((f) => /\.(php|sql)$/.test(f)), ['api/index.php']);
  assert.ok(!/pass|key/i.test(read('api/index.php')));
});

test('the reading is picked from what a phone sees on a meter', async () => {
  await import('../public/meter-read.js');
  const pick = (lines, more) => floraReading(lines.map(([text, height]) => ({ text, height })), more);
  const face = [['LANDIS+GYR E460', 14], ['No. 04123456789', 12], ['230V 10-100A 50Hz', 10], ['4 5 2 1 0', 40], ['kWh', 14], ['1000 imp/kWh', 9], ['2019', 9]];
  assert.equal(pick(face), '45210');
  assert.equal(pick(face, { last: '45000' }), '45210');
  assert.equal(pick([['0045210.5 kWh', 30]]), '45210.5');
  assert.equal(pick([['4521O', 30]]), '45210', 'a letter O is a zero');
  assert.equal(pick([['99123456', 40], ['00381', 30]], { number: '99123456' }), '381', 'the meter number is not the reading');
  assert.equal(pick([['40000', 60], ['45210', 30]], { last: '45000' }), '45210', 'never below the last reading');
  assert.equal(pick([['ELECTRICITY', 30], ['kWh', 10]]), '');
  assert.equal(pick([]), '');
});

test('the site opens in light mode, whatever the phone or computer is set to', () => {
  assert.ok(!/prefers-color-scheme/.test(read('style.css') + read('site.js') + read('index.html')));
  assert.match(read('style.css'), /:root \{\s+color-scheme: light;/);
});

test('signed-in pages have their own menu and a way to sign out, and public pages have neither', () => {
  const header = (page) => read(page).split('<main')[0];
  for (const page of pages) {
    const portal = read(page).match(/<body data-portal="(\w+)"/)?.[1];
    const expected = page.startsWith('admin') ? 'staff' : ['account.html', 'moving.html', 'listings.html'].includes(page) ? 'resident' : undefined;
    assert.equal(portal, expected, page);
    assert.equal(header(page).includes('data-sign-out'), Boolean(expected), page);
  }
  assert.ok(header('admin.html').includes('admin-overview.html') && header('moving.html').includes('account.html#bills-title'));
});

test('search engines get dated pages, described photos, one address, and links between related pages', () => {
  const xml = read('sitemap.xml');
  assert.equal((xml.match(/<url>/g) || []).length, (xml.match(/<lastmod>\d{4}-\d\d-\d\d</g) || []).length);
  for (const [, src] of xml.matchAll(/<image:loc>https:\/\/floravillas\.co\.za\/([^<]+)</g)) assert.ok(existsSync(new URL(src, dist)), src);
  for (const page of pages.filter((p) => !hidden.includes(p))) {
    const html = read(page);
    assert.ok(existsSync(new URL(html.match(/og:image" content="https:\/\/floravillas\.co\.za\/([^"]+)"/)[1], dist)), page);
    for (const guide of ['florida-roodepoort.html', 'buying-an-apartment.html']) assert.ok(html.includes(`href="${guide}"`), `${page} links to ${guide}`);
  }
  assert.match(read('index.html'), /<h1[^>]*>Flora Villas: two-bedroom apartments in Florida, Roodepoort<\/h1>/);
  assert.match(read('.htaccess'), /RewriteCond %\{HTTP_HOST\} \^www/);
});

test('the SQLite and MySQL versions of the database have the same tables and columns', () => {
  const tables = (file) => Object.fromEntries([...readFileSync(new URL(`../server/${file}`, import.meta.url), 'utf8').matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(\n(.*?)\n\)/gs)]
    .map(([, name, body]) => [name, body.split('\n').map((l) => l.trim().split(' ')[0]).filter((c) => /^[a-z]/.test(c))]));
  assert.ok(Object.keys(tables('schema.sql')).length >= 12);
  assert.deepEqual(tables('schema.sqlite.sql'), tables('schema.sql'));
});

test('a deploy prepares the private folder once and never overwrites it', () => {
  const home = mkdtempSync(join(tmpdir(), 'fv-home-'));
  cpSync(new URL('../server/', import.meta.url), join(home, 'floravillas-app'), { recursive: true });
  const run = () => execFileSync('/bin/sh', [join(home, 'floravillas-app/first-setup.sh')], { env: { PATH: process.env.PATH, HOME: home } });
  const file = (name) => join(home, 'floravillas-private', name);
  run();
  const code = readFileSync(file('setup-code.txt'), 'utf8');
  assert.match(code, /^[0-9a-f]{32}$/);
  assert.match(readFileSync(file('config.php'), 'utf8'), /'sqlite' => true/);
  for (const name of ['setup-code.txt', 'config.php']) assert.equal(statSync(file(name)).mode & 0o777, 0o600, name);
  writeFileSync(file('config.php'), 'mine');
  run();
  assert.equal(readFileSync(file('config.php'), 'utf8'), 'mine');
  assert.equal(readFileSync(file('setup-code.txt'), 'utf8'), code);
  rmSync(file('setup-code.txt'));
  writeFileSync(file('setup-done'), '');
  run();
  assert.ok(!existsSync(file('setup-code.txt')), 'no new code once there is an admin');
  rmSync(home, { recursive: true });
});

test('residents can install the app, and the public pages do not offer it', () => {
  const app = JSON.parse(read('app.webmanifest'));
  assert.ok(existsSync(new URL(app.start_url, dist)) && app.display === 'standalone');
  for (const icon of app.icons) assert.ok(existsSync(new URL(icon.src, dist)), icon.src);
  for (const page of pages) assert.equal(read(page).includes('rel="manifest"'), ['account.html', 'moving.html', 'listings.html', 'sign-in.html', 'app.html'].includes(page), page);
});

test('the dock has the same five places on every resident page, and only the app locks zoom', () => {
  for (const page of ['account.html', 'moving.html', 'listings.html']) {
    const dock = read(page).match(/<nav class="tabs".*?<\/nav>/s)[0];
    assert.deepEqual([...dock.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['account.html', 'account.html#bills-title', 'account.html#meters-title', 'moving.html', 'account.html#more'], page);
  }
  for (const page of pages) assert.ok(!/name="viewport" content="[^"]*(user-scalable|maximum-scale)/.test(read(page)), page);
});

test('every page allows only our own scripts, and what is sent to browsers holds no secrets', () => {
  for (const page of pages) {
    const html = read(page);
    const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
    assert.match(policy, /default-src 'none'/, page);
    assert.ok(!/script-src[^;]*unsafe/.test(policy), page);
    assert.ok(!/ on[a-z]+="/.test(html), `${page} has code in an attribute`);
    // One inline script, and its fingerprint is in the policy.
    const inline = [...html.matchAll(/<script>(.*?)<\/script>/gs)].map((m) => m[1]);
    assert.equal(inline.length, 1, page);
    assert.ok(policy.includes(createHash('sha256').update(inline[0]).digest('base64')), page);
  }
  for (const file of readdirSync(dist).filter((f) => /\.(js|html|webmanifest)$/.test(f))) assert.ok(!/(BEGIN [A-Z ]*PRIVATE KEY|password_hash|setup_key|eval\(|innerHTML)/.test(read(file)), file);
});

test('only the "me" answer is read as the signed-in person, not "meters" or "messages"', () => {
  const [, source] = read('portal.js').match(/if \(\/(\^me.*?)\/\.test\(path\) && res\.ok\)/);
  const me = new RegExp(source);
  assert.deepEqual(['me', 'me?quiet=1', 'meters', 'messages'].map((path) => me.test(path)), [true, true, false, false]);
});

test('the site names the Android app and its key, so that the app opens without an address bar', () => {
  const [{ relation, target }] = JSON.parse(read('.well-known/assetlinks.json'));
  assert.deepEqual(relation, ['delegate_permission/common.handle_all_urls']);
  assert.equal(target.package_name, 'za.co.floravillas.app');
  for (const key of target.sha256_cert_fingerprints) assert.match(key, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});

test('the unit and contact pages keep visitors here, instead of sending them to other property sites', () => {
  for (const page of pages.filter((p) => !p.startsWith('admin'))) assert.ok(!/href="https:\/\/[^"]*(property24|privateproperty)/.test(read(page)), page);
  for (const page of pages.filter((p) => /^unit-|-unit\.html$/.test(p) && !p.startsWith('admin'))) assert.match(read(page), /<form id="ask"/, page);
});

test('visitor statistics can run only on public pages, and never before consent', () => {
  const counted = pages.filter((p) => /data-stats="GTM-/.test(read(p)));
  assert.ok(counted.includes('index.html') && counted.includes('unit-130.html'));
  for (const p of pages) {
    const html = read(p);
    assert.ok(!/<script[^>]+googletagmanager/.test(html), `${p} loads it without asking`);
    assert.equal(/Content-Security-Policy"[^>]*googletagmanager/.test(html), counted.includes(p), p);
    if (/^(admin|account|moving|listings|sign-in|setup|app)/.test(p)) assert.ok(!counted.includes(p), p);
  }
});
