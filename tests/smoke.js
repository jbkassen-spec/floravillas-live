// A quick check of a running site, from the outside. It changes nothing.
//   npm run smoke -- https://floravillas.co.za
const base = (process.argv[2] || 'https://floravillas.co.za').replace(/\/$/, '');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more && !ok ? `: ${more}` : ''}`); };
const get = async (path, options = {}) => {
  await pause(250); // the host mistakes a burst for an attack
  const res = await fetch(base + path, { redirect: 'manual', ...options });
  const text = await res.text();
  if (text.includes('One moment, please')) { console.log(`The host is checking for robots, so the results would mean nothing. Try again in a few minutes. (${path})`); process.exit(2); }
  return { status: res.status, headers: res.headers, text };
};
const post = (path, body, headers = { 'X-FloraVillas': '1' }) => get(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

for (const page of ['/', '/units.html', '/to-rent.html', '/contact.html', '/florida-roodepoort.html', '/buying-an-apartment.html', '/privacy.html', '/sign-in.html', '/account.html', '/app.html', '/sw.js', '/app.webmanifest']) check(`${page} opens`, (await get(page)).status === 200);
const home = await get('/');
check('pages allow only our own scripts', /Content-Security-Policy" content="default-src 'none'/.test(home.text));
for (const [name, want] of [['x-content-type-options', /nosniff/], ['x-frame-options', /SAMEORIGIN/], ['strict-transport-security', /max-age=\d{7,}/], ['referrer-policy', /strict-origin/]]) check(`header ${name}`, want.test(home.headers.get(name) || ''), home.headers.get(name) || 'missing');
check('a missing page answers 404', (await get('/no-such-page')).status === 404);
for (const file of ['/.env', '/.git/config', '/.htaccess', '/config.php', '/floravillas-private/config.php', '/floravillas-private/portal.sqlite', '/floravillas-private/push-key.pem', '/floravillas-private/errors.log', '/floravillas-private/reset-two-step.txt', '/api/error_log', '/floravillas-private/setup-code.txt', '/floravillas-app/signin.php', '/portal.sqlite', '/floravillas-app/api.php', '/server/api.php', '/package.json', '/error_log']) {
  const { status } = await get(file);
  check(`${file} is closed`, status === 403 || status === 404, `answered ${status}`);
}
for (const path of ['me', 'bills', 'meters', 'moves', 'notices', 'push/key', 'listings/mine', 'admin/people', 'admin/bills', 'admin/overview', 'admin/report/csv', 'admin/listings', 'admin/messages', 'admin/log', 'admin/enquiries']) {
  const { status } = await get(`/api/${path}`);
  check(`/api/${path} needs a login`, status === 401, `answered ${status}`);
}
check('listings are open to everyone', (await get('/api/listings')).status === 200);
const links = await get('/.well-known/assetlinks.json');
check('the Android app is named', links.status === 200 && links.text.includes('za.co.floravillas.app') && /json/.test(links.headers.get('content-type')), `answered ${links.status}`);
check('setup is closed', /already done/.test((await post('/api/setup', { key: 'smoke test' })).text));
check('a request from another website is refused', (await post('/api/login', {}, {})).status === 403);
for (const method of ['PUT', 'DELETE']) check(`${method} is refused`, (await get('/api/me', { method })).status === 405);
const attack = await post('/api/login', { login: "' OR '1'='1", password: "' OR '1'='1" });
check('a database attack is only a wrong password', attack.status === 401, `answered ${attack.status}`);
for (const file of ['/portal.js', '/site.js', '/listings.js', '/sw.js', '/qrcode.js']) check(`${file} holds no secrets`, !/(BEGIN [A-Z ]*PRIVATE KEY|password_hash|setup_key|api[_-]?key\s*[:=]\s*['"])/i.test((await get(file)).text));
console.log(bad ? `\n${bad} problem${bad === 1 ? '' : 's'}.` : '\nAll good.');
process.exit(bad ? 1 : 0);
