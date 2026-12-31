// The TEST site on Cloudflare. The live site runs server/*.php on Afrihost.
// Both answer the same requests in the same way: tests/api/api.test.js must pass on each.
// When you change one, change the other.

const TEMP_DAYS = 30;
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const stamp = (t) => (t === null || t === undefined ? null : new Date(t * 1000).toISOString().slice(0, 19).replace('T', ' '));
const localDay = (t = now()) => new Date((t + 7200) * 1000).toISOString().slice(0, 10); // South African time

class Fail extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const file = (data, type, headers = {}) => new Response(new Uint8Array(data), { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const same = async (a, b) => (await sha(`x${a}`)) === (await sha(`x${b}`));

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const monthWords = (period) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// ---------- passwords ----------
// Cloudflare's free plan allows very little computing per request, so this is weaker than on the live site.
// The test site is for made-up people only.
const ROUNDS = 25000;
const derive = async (password, salt) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ROUNDS }, key, 256));
};
const hashOf = async (password) => { const salt = randomHex(16); return `${salt}$${await derive(password, salt)}`; };
const verify = async (password, stored) => { const [salt, hash] = (stored || 'nobody$none').split('$'); return same(await derive(password, salt), hash); };
/** Random temporary passwords are long enough for a plain salted hash, which makes large imports possible. */
const hashTemp = async (temp) => { const salt = randomHex(16); return `t${salt}$${await sha(salt + temp)}`; };
const check = async (password, stored) => {
  const slow = await verify(password, stored?.startsWith('t') ? null : stored); // always the same work
  if (!stored?.startsWith('t')) return slow;
  const [salt, hash] = stored.slice(1).split('$');
  return same(await sha(salt + password), hash);
};

// ---------- input ----------
const text = (input, key, label, max, required = true) => {
  let v = input[key] ?? '';
  if (typeof v !== 'string') throw new Fail(422, `${label} is not valid.`);
  v = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!v) {
    if (required) throw new Fail(422, `${label} is missing.`);
    return null;
  }
  if ([...v].length > max) throw new Fail(422, `${label} is too long.`);
  return v;
};
const choice = (input, key, label, allowed, fallback) => {
  let v = input[key] ?? fallback;
  v = typeof v === 'string' ? v.trim().toLowerCase() : '';
  v ||= fallback;
  if (!allowed.includes(v)) throw new Fail(422, `${label} must be ${allowed.join(' or ')}.`);
  return v;
};
const unitNumber = (v) => {
  const unit = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!/^[1-9][0-9]{0,3}[A-Z]?$/.test(unit)) throw new Fail(422, 'Unit number must be a number, such as 130.');
  return unit;
};
const emailOf = (input) => {
  const email = text(input, 'email', 'Email', 190, false);
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fail(422, 'Email is not valid.');
  return email;
};
const person = (input) => {
  const role = choice(input, 'role', 'Access', ['resident', 'shareholder', 'admin', 'reader', 'agent'], 'resident');
  const given = text(input, 'unit', 'Unit number', 5, role === 'resident');
  const unit = given === null ? null : unitNumber(given);
  const email = emailOf(input);
  return {
    first_name: text(input, 'first_name', 'First name', 80), last_name: text(input, 'last_name', 'Surname', 80),
    email: email === null ? null : email.toLowerCase(), phone: text(input, 'phone', 'Phone', 30, false), role, unit,
    relation: unit === null ? null : choice(input, 'relation', 'Owner or tenant', ['owner', 'tenant'], 'owner'),
  };
};
const goodPassword = (value, user) => {
  if (typeof value !== 'string' || [...value].length < 10) throw new Fail(422, 'Use at least 10 characters.');
  if (new TextEncoder().encode(value).length > 72) throw new Fail(422, 'Use at most 72 characters.');
  const lower = value.toLowerCase();
  if ([user.login, user.email].some((k) => k && k.toLowerCase() === lower)) throw new Fail(422, 'Your password cannot be your login name or email.');
  if (/^(.)\1*$/u.test(value) || ['1234567890', 'password12', 'password123', 'qwertyuiop', 'floravillas'].includes(lower)) throw new Fail(422, 'That password is too easy to guess.');
  return value;
};
const day = (input, key, label) => {
  const v = text(input, key, label, 10);
  const d = new Date(`${v}T00:00:00Z`);
  if (!/^20\d\d-\d\d-\d\d$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new Fail(422, `${label} is not a valid date.`);
  return v;
};
const cents = (input) => {
  const m = text(input, 'amount', 'Amount', 20).replace(/[\u00a0 ]/g, '').match(/^R?(\d{1,6})(?:[.,](\d{2}))?$/i);
  if (!m) throw new Fail(422, 'Amount must look like 1603.50.');
  const value = Number(m[1]) * 100 + Number(m[2] || 0);
  if (!value) throw new Fail(422, 'Amount must be more than zero.');
  return value;
};
const fromBase64 = (v) => {
  try { return Uint8Array.from(atob(typeof v === 'string' ? v : ''), (c) => c.charCodeAt(0)); } catch { return new Uint8Array(); }
};

const own = (u) => ({ login: u.login, first_name: u.first_name, last_name: u.last_name, email: u.email, phone: u.phone, unit: u.unit, relation: u.relation, role: u.role, must_change: !!u.must_change, details_confirmed: u.details_confirmed_at !== null });
const billRow = (b) => ({ id: b.id, title: b.title, period: b.period, unit: b.unit, cents: b.amount_cents, due_on: b.due_on, paid: b.paid_at !== null, has_file: b.file !== null });
const moveRow = ({ user_id, decided_by, decided_at, first_name, last_name, ...m }) => ({ ...m, intercom: !!m.intercom, owner_agreed: !!m.owner_agreed, created_at: stamp(m.created_at) });

// Seconds without activity, and seconds in all, before someone must sign in again. The same as STAY in server/signin.php.
const STAY = { admin: [1800, DAY / 2], shareholder: [3600, DAY / 2], agent: [3600, DAY / 2], reader: [7200, DAY / 2], resident: [2 * DAY, 7 * DAY] };

// ---------- codes from an authenticator app (RFC 6238) ----------
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const tempPassword = () => {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes
  const picks = [];
  while (picks.length < 12) { const [n] = crypto.getRandomValues(new Uint8Array(1)); if (n < 248) picks.push(letters[n % 31]); }
  return picks.join('').replace(/(.{4})(?=.)/g, '$1-');
};
const newSecret = () => [...crypto.getRandomValues(new Uint8Array(32))].map((n) => BASE32[n & 31]).join('');
const codeAt = async (secret, step) => {
  const bits = [...secret].map((c) => BASE32.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2)), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const count = new DataView(new ArrayBuffer(8));
  count.setUint32(4, step);
  const h = new DataView(await crypto.subtle.sign('HMAC', key, count.buffer));
  return String((h.getUint32(h.getUint8(19) & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
};

/** Everything one request needs. */
class Api {
  constructor(request, env, ctx) {
    this.request = request;
    this.ctx = ctx;
    this.env = env;
    this.url = new URL(request.url);
    this.cookies = [];
  }
  sql(query, ...args) { return this.env.DB.prepare(query).bind(...args); }
  one(query, ...args) { return this.sql(query, ...args).first(); }
  async all(query, ...args) { return (await this.sql(query, ...args).all()).results; }
  run(query, ...args) { return this.sql(query, ...args).run(); }
  audit(actor, action, target = null, detail = '') { return this.sql('INSERT INTO audit_log (actor_id, action, target_id, detail, at) VALUES (?,?,?,?,?)', actor, action, target, detail.slice(0, 255), now()); }

  // ---------- sessions ----------
  get token() { return (this.request.headers.get('Cookie') || '').match(/(?:^|;\s*)fv_session=([0-9a-f]+)/)?.[1] || ''; }
  setCookie(token, life) { this.cookies.push(`fv_session=${token}; Path=/api; Max-Age=${life}; HttpOnly; SameSite=Strict${this.env.INSECURE_HTTP_FOR_TESTS ? '' : '; Secure'}`); }
  async startSession(user) {
    const life = STAY[user.role][1];
    const token = randomHex(32);
    await this.env.DB.batch([this.sql('DELETE FROM sessions WHERE expires_at < ?', now()), this.sql('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', await sha(token), user.id, now() + life),
      this.sql('DELETE FROM session_use WHERE token_hash NOT IN (SELECT token_hash FROM sessions)'), this.sql('INSERT INTO session_use (token_hash, seen_at) VALUES (?,?)', await sha(token), now())]);
    this.setCookie(token, life);
  }
  get ip() { return this.request.headers.get('CF-Connecting-IP') || ''; }
  /** Notes that someone from the office looked at other people's details. The same page counts once an hour. */
  async auditView(viewer, what, target = null) {
    if (!await this.one("SELECT 1 AS x FROM audit_log WHERE actor_id = ? AND action = 'viewed' AND detail = ? AND at > ?", viewer.id, what, now() - 3600)) await this.audit(viewer.id, 'viewed', target, what).run();
  }
  async user(passwordSet = true, secondStep = true) {
    const mark = this.token && await sha(this.token);
    const u = mark && await this.one('SELECT u.*, s.expires_at, v.seen_at FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN session_use v ON v.token_hash = s.token_hash WHERE s.token_hash = ? AND u.active = 1', mark);
    if (u) {
      const clock = now() + (this.env.INSECURE_HTTP_FOR_TESTS ? Number(this.request.headers.get('X-Test-Later')) || 0 : 0); // only the tests can move the time
      const left = () => (u.seen_at === null ? 0 : Math.max(0, Math.min(u.seen_at + STAY[u.role][0], u.expires_at) - clock));
      u.left = left();
      if (!u.left) {
        await this.run('DELETE FROM sessions WHERE token_hash = ?', mark);
        throw new Fail(401, 'Please sign in.');
      }
      // A request that the page makes by itself does not count as activity.
      if (this.url.searchParams.get('quiet') !== '1' && u.seen_at < now() - 30) {
        u.seen_at = now();
        await this.run('UPDATE session_use SET seen_at = ? WHERE token_hash = ?', u.seen_at, mark);
        u.left = left();
      }
    }
    if (!u) throw new Fail(401, 'Please sign in.');
    if (passwordSet && u.must_change) throw new Fail(403, 'Choose your own password first.');
    if (passwordSet && secondStep && u.role === 'admin' && !await this.hasTwoStep(u.id)) throw new Fail(403, 'Admins must turn on two-step sign-in first. Open your account page.');
    return u;
  }
  async admin() {
    const u = await this.user();
    if (u.role !== 'admin') throw new Fail(403, 'Only an admin can do this.');
    return u;
  }
  /** Lets in only these kinds of login. */
  async only(...roles) {
    const u = await this.user();
    if (!roles.includes(u.role)) throw new Fail(403, 'Your login cannot open this.');
    return u;
  }
  // ---------- notices ----------
  /** The key that proves to the push services that a tap comes from us. Made once. */
  async pushKey() {
    let row = await this.one('SELECT jwk FROM push_key');
    if (!row) {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      await this.run('INSERT OR IGNORE INTO push_key (id, jwk) VALUES (1, ?)', JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)));
      row = await this.one('SELECT jwk FROM push_key'); // whoever comes second keeps the first key
    }
    const jwk = JSON.parse(row.jwk);
    const raw = (v) => Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return { key: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']), open: b64(new Uint8Array([4, ...raw(jwk.x), ...raw(jwk.y)])) };
  }
  /** Leaves a notice for each person, and taps their phones after the answer to this request has gone out. */
  async notify(people, title, body, page) {
    const ids = [...new Set(people)];
    if (!ids.length) return;
    await this.env.DB.batch(ids.map((id) => this.sql('INSERT INTO notices (user_id, title, body, page, created_at) VALUES (?,?,?,?,?)', id, title, body, page, now())));
    this.ctx.waitUntil(this.tapPhones(ids).catch((e) => console.error('floravillas: push:', e.message)));
  }
  async tapPhones(ids) {
    // Cloudflare's free plan allows 50 calls for each request, so the test site taps at most 30 phones.
    const phones = (await this.all('SELECT p.id, p.user_id, p.address FROM push_phones p JOIN users u ON u.id = p.user_id WHERE u.active = 1')).filter((p) => ids.includes(p.user_id)).slice(0, 30);
    if (!phones.length) return;
    const { key, open } = await this.pushKey();
    const words = (v) => b64(new TextEncoder().encode(JSON.stringify(v)));
    await Promise.all(phones.map(async (p) => {
      const claim = `${words({ typ: 'JWT', alg: 'ES256' })}.${words({ aud: new URL(p.address).origin, exp: now() + DAY / 2, sub: 'mailto:compliance@floravillas.co.za' })}`;
      const signed = b64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(claim))));
      const res = await fetch(p.address, { method: 'POST', redirect: 'manual', headers: { Authorization: `vapid t=${claim}.${signed}, k=${open}`, TTL: '86400', Urgency: 'normal' } });
      if (res.status === 404 || res.status === 410) await this.run('DELETE FROM push_phones WHERE id = ?', p.id); // the app was removed from that phone
    }));
  }
  // ---------- second step ----------
  async hasTwoStep(id) { return !!await this.one('SELECT 1 AS x FROM two_step WHERE user_id = ? AND on_at IS NOT NULL', id); }
  async own(u) { const on = await this.hasTwoStep(u.id); return { ...own(u), two_step: on, needs_two_step: u.role === 'admin' && !on }; }
  twoStepOff(id) { return this.env.DB.batch(['two_step', 'two_step_codes', 'two_step_waiting'].map((t) => this.sql(`DELETE FROM ${t} WHERE user_id = ?`, id))); }
  /** Uses up a code from the app, or a recovery code. Each works once. */
  async useCode(id, given, recovery = true) {
    const code = typeof given === 'string' ? given.replace(/[\s-]+/g, '').toLowerCase() : '';
    const row = await this.one('SELECT secret FROM two_step WHERE user_id = ?', id);
    if (!row) return false;
    if (/^\d{6}$/.test(code)) {
      const at = Math.floor(now() / 30);
      for (const step of [at - 1, at, at + 1]) if (await codeAt(row.secret, step) === code) return (await this.run('UPDATE two_step SET used_step = ?1 WHERE user_id = ?2 AND used_step < ?1', step, id)).meta.changes === 1;
      return false;
    }
    return recovery && (await this.run('DELETE FROM two_step_codes WHERE user_id = ? AND code_hash = ?', id, await sha(code))).meta.changes === 1;
  }
  async checkCurrent(u, password) {
    await this.countTry(u.login);
    if (typeof password !== 'string' || !await check(password, u.password_hash)) throw new Fail(422, 'Your current password is not right.');
  }
  async signIn(u) {
    await this.env.DB.batch([this.sql('DELETE FROM login_attempts WHERE login IN (?, ?)', u.login, `${u.login}#code`), this.sql('UPDATE users SET last_login_at = ? WHERE id = ?', now(), u.id)]);
    await this.env.DB.batch([this.audit(u.id, 'signed_in', u.id, `from ${this.ip}`), this.sql("DELETE FROM audit_log WHERE at < ? AND action IN ('signed_in', 'signed_out', 'sign_in_failed', 'sign_in_blocked', 'code_failed', 'viewed')", now() - 365 * DAY)]);
    await this.startSession(u);
    return { user: await this.own(u) };
  }
  async adminIds() { return (await this.all("SELECT id FROM users WHERE role = 'admin' AND active = 1")).map((u) => u.id); }
  /** At most this many changes a minute for one person, or for one connection when nobody is signed in. */
  async limitRate() {
    const u = await this.user(false).catch(() => null);
    const who = u ? `u${u.id}` : `ip${this.request.headers.get('CF-Connecting-IP') || ''}`;
    const most = !u ? 60 : u.role === 'admin' ? 400 : 90; // an admin uploads a PDF for each unit
    const minute = Math.floor(now() / 60);
    const [, , r] = await this.env.DB.batch([
      this.sql('DELETE FROM rate WHERE minute < ?', minute - 2),
      this.sql('INSERT INTO rate (who, minute, n) VALUES (?,?,1) ON CONFLICT (who, minute) DO UPDATE SET n = n + 1', who, minute),
      this.sql('SELECT n FROM rate WHERE who = ? AND minute = ?', who, minute),
    ]);
    if (r.results[0].n > most) throw new Fail(429, 'That is a lot at once. Please wait a minute and try again.');
  }
  /** Owners list their own unit. Agencies and admins can list any unit. */
  async lister() {
    const u = await this.user();
    if (!['admin', 'agent'].includes(u.role) && !(u.unit && u.relation === 'owner')) throw new Fail(403, 'Only owners and agencies can list an apartment. Ask the office if your details are wrong.');
    return u;
  }
  /** The listing, if this person may change it. */
  async ownListing(id, u) {
    const l = await this.one('SELECT * FROM listings WHERE id = ?', id);
    if (!l || (u.role !== 'admin' && l.user_id !== u.id)) throw new Fail(404, 'That listing was not found.');
    return l;
  }
  /** Adds the photos and leaves out what is not for everyone. With "state", also what its owner may see. */
  async listingRows(rows, state = false) {
    const photos = await this.all('SELECT id, listing_id FROM listing_photos ORDER BY id');
    return rows.map((l) => ({
      ...Object.fromEntries(['id', 'deal', 'unit', 'price', 'deposit', 'levies', 'available_on', 'floor', 'size', 'parking', 'about', 'contact_name', 'contact_phone', 'url'].map((k) => [k, l[k]])),
      photos: photos.filter((p) => p.listing_id === l.id).map((p) => p.id),
      ...(state && { status: l.status, office_note: l.office_note, expires_on: l.expires_on, expired: l.status === 'live' && l.expires_on < localDay() }),
    }));
  }
  /** Counts this try before checking it, so that parallel guesses are counted too. */
  async countTry(login) {
    const ip = this.request.headers.get('CF-Connecting-IP') || '';
    const key = login.slice(0, 190);
    const since = now() - 900;
    const [, , a, b, c] = await this.env.DB.batch([
      this.sql('DELETE FROM login_attempts WHERE at < ?', now() - DAY),
      this.sql('INSERT INTO login_attempts (login, ip, at) VALUES (?,?,?)', key, ip, now()),
      this.sql('SELECT COUNT(*) AS n FROM login_attempts WHERE login = ? AND at > ?', key, since),
      this.sql('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND at > ?', ip, since),
      this.sql('SELECT COUNT(*) AS n FROM login_attempts WHERE login = ?', key),
    ]);
    if (c.results[0].n > 30) throw new Fail(429, 'Too many wrong tries today. Try again tomorrow, or ask the office for a new password.');
    if (a.results[0].n === 9) await this.audit(null, 'sign_in_blocked', null, `from ${ip}`).run();
    if (a.results[0].n > 8 || b.results[0].n > 40) throw new Fail(429, 'Too many tries. Please wait 15 minutes and try again.');
  }

  // ---------- helpers ----------
  /** Checks every pasted line first, then saves them together. One bad line means nothing is saved. */
  async allOrNothing(rows, each) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 300) throw new Fail(422, 'Add between 1 and 300 lines at a time.');
    const statements = [];
    const done = [];
    const errors = [];
    for (const [i, row] of rows.entries()) {
      try { done.push(await each(row && typeof row === 'object' && !Array.isArray(row) ? row : {}, statements)); } catch (e) {
        if (!(e instanceof Fail)) throw e;
        errors.push({ line: i + 1, error: e.message });
      }
    }
    if (errors.length) throw new Fail(422, 'Nothing was saved. Fix these lines and try again.', { lines: errors });
    await this.env.DB.batch(statements);
    return done;
  }
  everyone() { return this.all('SELECT id, login, first_name, last_name, email, unit, relation, active FROM users ORDER BY id'); }
  /** Prepares a new login. "everyone" also holds people added earlier in the same list. */
  async newPerson(p, actor, everyone, statements) {
    this.unique(p, everyone);
    const login = this.newLogin(p, everyone);
    const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes: i, l, o, 0, 1
    let temp = '';
    while (temp.replaceAll('-', '').length < 12) {
      const [n] = crypto.getRandomValues(new Uint8Array(1));
      if (n < 248) temp += (temp.replaceAll('-', '').length % 4 === 0 && temp ? '-' : '') + letters[n % 31];
    }
    statements.push(
      this.sql('INSERT INTO users (login, first_name, last_name, email, phone, role, unit, relation, password_hash, temp_expires, unit_since, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', login, p.first_name, p.last_name, p.email, p.phone, p.role, p.unit, p.relation, await hashTemp(temp), now() + TEMP_DAYS * DAY, now(), now()),
      this.sql("INSERT INTO audit_log (actor_id, action, target_id, detail, at) SELECT ?, 'login_created', id, login, ? FROM users WHERE login = ?", actor, now(), login),
    );
    everyone.push({ id: 0, login, ...p, active: 1 });
    return { name: `${p.first_name} ${p.last_name}`, unit: p.unit, login, password: temp, days: TEMP_DAYS };
  }
  newLogin(p, everyone) {
    const name = p.first_name.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '').slice(0, 40) || 'home';
    const base = (p.unit ? `${p.unit.toLowerCase()}-` : '') + name;
    for (let i = 1; ; i++) {
      const login = i === 1 ? base : base + i;
      if (!everyone.some((u) => u.login === login)) return login;
    }
  }
  unique(p, everyone, except = -1) {
    const low = (s) => s.toLowerCase();
    if (p.email && everyone.some((u) => u.email === p.email && u.id !== except)) throw new Fail(409, `${p.email} already belongs to another person.`);
    if (everyone.some((u) => u.id !== except && low(u.first_name) === low(p.first_name) && low(u.last_name) === low(p.last_name) && u.unit === p.unit)) throw new Fail(409, `${p.first_name} ${p.last_name} already has a login${p.unit ? ` for unit ${p.unit}` : ''}.`);
  }
  async find(table, id, message) {
    const row = await this.one(`SELECT * FROM ${table} WHERE id = ?`, id);
    if (!row) throw new Fail(404, message);
    return row;
  }

  /** Meters with readings, newest first, and how much was used since the reading before. */
  async metersOf(unit, since) {
    const meters = await this.all(`SELECT * FROM meters ${unit ? 'WHERE unit = ?1' : 'WHERE ?1 IS NULL'} ORDER BY CAST(unit AS INTEGER), unit, active DESC, kind`, unit);
    const rows = await this.all(`SELECT r.*, p.taken_at, p.suggested, o.first_name || ' ' || o.last_name AS owner FROM readings r JOIN meters m ON m.id = r.meter_id LEFT JOIN reading_photos p ON p.reading_id = r.id LEFT JOIN users o ON o.id = p.owner_id ${unit ? 'WHERE m.unit = ?1' : 'WHERE ?1 IS NULL'} ORDER BY r.read_on`, unit);
    const arrived = since === null ? null : new Date(since * 1000).toISOString().slice(0, 10);
    const out = [];
    for (const m of meters) {
      let mine = rows.filter((r) => r.meter_id === m.id);
      if (arrived !== null) {
        // Start at the last reading before this household arrived.
        mine = mine.slice(Math.max(0, mine.findLastIndex((r) => r.read_on <= arrived)));
        if (!m.active && (!mine.length || mine.at(-1).read_on <= arrived)) continue;
      }
      const list = mine.map((r, i) => ({
        id: r.id, read_on: r.read_on, value: (r.value / 100).toFixed(2), used: i ? ((r.value - mine[i - 1].value) / 100).toFixed(2) : null, photo: r.taken_at !== null,
        ...(arrived === null && { taken_at: stamp(r.taken_at), suggested: r.suggested, owner: r.owner }),
      }));
      out.push({ unit: m.unit, kind: m.kind, number: m.number, active: !!m.active, readings: list.reverse().slice(0, 24) });
    }
    return out;
  }
  /** Checks one reading and prepares the statements that save it. */
  async reading(row, kind, on, allowNew, admin, statements, seen = new Set()) {
    const unit = unitNumber(text(row, 'unit', 'Unit number', 5));
    const value = text(row, 'value', 'Reading', 15).replace(/[\u00a0 ]/g, '').replace(/,/g, '.');
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) throw new Fail(422, `The reading for unit ${unit} is not a number.`);
    const amount = Math.round(Number(value) * 100);
    const number = text(row, 'number', 'Meter number', 30, false);
    if (seen.has(unit)) throw new Fail(409, `Unit ${unit} already has a reading for that day.`);
    seen.add(unit);
    let meter = await this.one('SELECT * FROM meters WHERE unit = ? AND kind = ? AND active = 1', unit, kind);
    if (!meter || (number !== null && meter.number !== number)) {
      if (!allowNew) throw new Fail(422, meter ? `Unit ${unit} has ${kind} meter ${meter.number}, not ${number}. If it was replaced, tick the box for new meters.` : `Unit ${unit} has no ${kind} meter yet. Tick the box for new meters to add it.`);
      if (!await this.one('SELECT 1 AS x FROM users WHERE unit = ? LIMIT 1', unit)) throw new Fail(422, `No resident has unit ${unit}. Check the number, or add the resident first.`);
      // One meter of each kind per unit: a new number replaces the old meter, whose readings are kept.
      statements.push(this.sql('UPDATE meters SET active = 0 WHERE unit = ? AND kind = ?', unit, kind), this.sql('INSERT INTO meters (unit, kind, number) VALUES (?,?,?) ON CONFLICT (unit, kind, number) DO UPDATE SET active = 1', unit, kind, number ?? 'Main'));
      meter = await this.one('SELECT * FROM meters WHERE unit = ? AND kind = ? AND number = ?', unit, kind, number ?? 'Main');
    }
    for (const r of meter ? await this.all('SELECT read_on, value FROM readings WHERE meter_id = ?', meter.id) : []) {
      if (r.read_on === on) throw new Fail(409, `Unit ${unit} already has a reading for that day.`);
      if (r.read_on < on ? amount < r.value : amount > r.value) throw new Fail(422, `The reading for unit ${unit} does not fit: it was ${(r.value / 100).toFixed(2)} on ${r.read_on}.`);
    }
    statements.push(this.sql('INSERT INTO readings (meter_id, read_on, value, created_by) SELECT id, ?, ?, ? FROM meters WHERE unit = ? AND kind = ? AND active = 1', on, amount, admin, unit, kind));
    return unit;
  }
  peopleOf(unit) { return this.all("SELECT id, first_name, last_name, relation FROM users WHERE unit = ? AND active = 1 ORDER BY relation = 'owner' DESC, id", unit); }
  async progress() {
    const month = currentRound();
    const [from, to] = roundOf(month);
    const units = (await this.all('SELECT DISTINCT unit FROM users WHERE unit IS NOT NULL AND active = 1 ORDER BY CAST(unit AS INTEGER), unit')).map((r) => r.unit);
    const out = { month, units: units.length };
    for (const kind of ['electricity', 'water']) {
      const read = new Set((await this.all('SELECT DISTINCT m.unit FROM readings r JOIN meters m ON m.id = r.meter_id WHERE m.kind = ? AND r.read_on >= ? AND r.read_on < ?', kind, from, to)).map((r) => r.unit));
      out[kind] = units.filter((u) => !read.has(u));
    }
    return out;
  }

  // ---------- requests ----------
  async handle() {
    if (!this.env.SETUP_KEY) throw new Fail(503, 'Online accounts are not open yet. For help, use the email addresses below.');
    const { method } = this.request;
    const path = this.url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
    const m = path.match(/^(.*\/)(\d{1,9})(\/[a-z-]+)?$/);
    const id = m ? Number(m[2]) : 0;
    const route = `${method} ${m ? `${m[1]}#${m[3] || ''}` : path}`;
    if (this.url.protocol !== 'https:' && !this.env.INSECURE_HTTP_FOR_TESTS) throw new Fail(403, 'Please use https.');
    let input = {};
    let raw = null;
    if (method === 'POST') {
      // Other websites cannot add this header, so they cannot act as a signed-in person.
      if (this.request.headers.get('X-FloraVillas') !== '1') throw new Fail(403, 'This request is not allowed.');
      await this.limitRate();
      const upload = route === 'POST admin/bills/#/file';
      const photo = route === 'POST admin/meter-photo';
      const picture = route === 'POST listings/#/photo';
      if (picture) await this.lister();
      if (upload || photo) await this.only('admin', ...(photo ? ['reader'] : [])); // before reading a large file
      raw = new Uint8Array(await this.request.arrayBuffer());
      // One D1 row holds at most 2 MB, so files are smaller here than on the live site.
      if (upload && raw.length > 1900000) throw new Fail(413, raw.length > 5 * 1024 * 1024 ? 'The PDF is larger than 5 MB.' : 'The test site takes PDFs of up to 1.9 MB.');
      if (!upload && raw.length > (photo || picture ? 2600000 : 300000)) throw new Fail(413, photo || picture ? 'The photo is too large.' : 'That is too much at once.');
      if (!upload) {
        try { input = JSON.parse(new TextDecoder().decode(raw)); } catch { input = null; }
        if (input === null || typeof input !== 'object') throw new Fail(400, 'The request could not be read.');
      }
    } else if (method !== 'GET') throw new Fail(405, 'This request is not allowed.');
    const run = routes[route];
    if (!run) throw new Fail(404, 'Not found.');
    const result = await run(this, input, id, raw);
    return result instanceof Response ? result : json(200, result);
  }
}

// ---------- listings ----------
const LISTING_DAYS = 60;
const LISTING_PHOTOS = 8;
const inDays = (n) => localDay(now() + n * DAY);
/** Whole rands: "R 550 000" and "550000" are fine. */
const wholeRand = (input, key, label, required) => {
  const v = text(input, key, label, 20, required);
  if (v === null) return null;
  const m = v.replace(/[\u00a0 ]/g, '').match(/^R?([1-9]\d{0,7})$/i);
  if (!m) throw new Fail(422, `${label} must be a whole amount in rand, such as 6500.`);
  return Number(m[1]);
};
const listingInput = (input, u) => {
  const deal = choice(input, 'deal', 'For sale or to rent', ['sale', 'rent'], '');
  const size = text(input, 'size', 'Size', 4, false);
  if (size !== null && (!/^\d+$/.test(size) || Number(size) < 15 || Number(size) > 400)) throw new Fail(422, 'Size must be a number of square metres, such as 80.');
  const phone = text(input, 'contact_phone', 'Phone number for buyers or tenants', 30);
  if (!/^\+?[\d ()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 9) throw new Fail(422, 'Phone number for buyers or tenants is not valid.');
  const url = text(input, 'url', 'Link to the advert', 300, false);
  if (url !== null && !(url.startsWith('https://') && URL.canParse(url))) throw new Fail(422, 'Link to the advert must start with https://');
  const row = {
    deal, unit: ['admin', 'agent'].includes(u.role) ? unitNumber(input.unit) : u.unit,
    price: wholeRand(input, 'price', deal === 'sale' ? 'Price' : 'Rent', true),
    deposit: deal === 'rent' ? wholeRand(input, 'deposit', 'Deposit', false) : null, levies: deal === 'sale' ? wholeRand(input, 'levies', 'Levies', false) : null,
    available_on: text(input, 'available_on', 'Available from', 10, false) === null ? null : day(input, 'available_on', 'Available from'),
    floor: text(input, 'floor', 'Floor', 20, false) === null ? null : choice(input, 'floor', 'Floor', ['ground floor', 'first floor', 'second floor', 'top floor'], ''),
    size: size === null ? null : Number(size), parking: text(input, 'parking', 'Parking', 60, false), about: text(input, 'about', 'Description', 800),
    contact_name: text(input, 'contact_name', 'Contact name', 80), contact_phone: phone, url,
  };
  if (input.agreed !== true) throw new Fail(422, 'Confirm that you may advertise this apartment, its photos and the phone number.');
  return row;
};

/** Shareholders see portfolios and finances, but not phone numbers, emails or login names. */
const hideContacts = (row, viewer) => {
  if (viewer.role === 'admin') return row;
  const { phone, email, login, owner_phone, agent_phone, ...rest } = row;
  return rest;
};

// ---------- overview and the monthly meter report ----------
const UNITS_IN_COMPLEX = 132;
// Meters are read around the 22nd. A round runs from the 15th to the 14th of the next month,
// so that a few early or late readings still count for the right month.
const roundOf = (month) => {
  const [y, m] = month.split('-').map(Number);
  return [`${month}-15`, new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10)];
};
const currentRound = () => localDay(now() - 14 * DAY).slice(0, 7);
const wantedMonth = (a) => { const m = a.url.searchParams.get('month') || ''; return /^20\d\d-(0[1-9]|1[0-2])$/.test(m) ? m : currentRound(); };
const byUnit = (a, b) => a.localeCompare(b, 'en', { numeric: true });

const unitsWithPeople = async (a) => {
  const units = new Map((await a.all('SELECT DISTINCT unit FROM meters')).map((m) => [m.unit, []]));
  for (const u of await a.all("SELECT unit, first_name, last_name, relation FROM users WHERE unit IS NOT NULL AND active = 1 ORDER BY relation = 'owner' DESC, id")) {
    if (!units.has(u.unit)) units.set(u.unit, []);
    units.get(u.unit).push({ name: `${u.first_name} ${u.last_name}`, relation: u.relation });
  }
  return units;
};

/** What each unit used in one round, with a note wherever a person should look twice. */
const report = async (a, month) => {
  const [from, to] = roundOf(month);
  const meters = await a.all('SELECT * FROM meters ORDER BY id');
  const readings = await a.all('SELECT * FROM readings WHERE read_on < ? ORDER BY read_on', to);
  const two = (v) => (v / 100).toFixed(2);
  const units = await unitsWithPeople(a);
  return [...units.keys()].sort(byUnit).map((unit) => {
    const row = { unit, people: units.get(unit).map((p) => p.name) };
    for (const kind of ['electricity', 'water']) {
      const mine = meters.filter((m) => m.unit === unit && m.kind === kind);
      let previous = null, current = null, on = null, used = 0, before = 0;
      const notes = [];
      for (const m of mine) {
        const all = readings.filter((r) => r.meter_id === m.id);
        const recent = all.filter((r) => r.read_on >= from);
        if (!recent.length) continue;
        const old = all.filter((r) => r.read_on < from);
        const last = recent.at(-1);
        const start = old.at(-1) ?? recent[0];
        if (!old.length) notes.push('New meter or first reading');
        if (old.length > 1) before += old.at(-1).value - old.at(-2).value;
        used += last.value - start.value;
        if (m.active || current === null) [previous, current, on] = [two(start.value), two(last.value), last.read_on];
      }
      if (!mine.length) notes.push('No meter on the system');
      else if (current === null) notes.push('Not read');
      else if (!notes.length && used === 0) notes.push('No use');
      else if (before > 0 && used > 2 * before) notes.push('More than double the last round');
      row[kind] = { previous, current, read_on: on, used: current === null ? null : two(used), note: [...new Set(notes)].join('. ') };
    }
    return row;
  });
};
/** Keeps a spreadsheet from running a name or note as a formula. */
const cell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };

const noBill = 'That bill was not found.';
const routes = {
  async 'POST setup'(a, input) {
    if (a.env.SETUP_KEY.length < 24) throw new Fail(403, 'Add a setup key of at least 24 characters to the config file first.');
    if (await a.one("SELECT 1 AS x FROM users WHERE role = 'admin' LIMIT 1")) throw new Fail(403, 'Setup is already done.');
    await a.countTry('setup');
    if (typeof input.key !== 'string' || !await same(a.env.SETUP_KEY, input.key)) throw new Fail(403, 'The setup code is wrong.');
    const p = person({ ...input, role: 'admin' });
    const login = a.newLogin(p, await a.everyone());
    const password = goodPassword(input.password, { login, email: p.email });
    // Only if there is still no admin, in case two people press the button together.
    const made = await a.run("INSERT INTO users (login, first_name, last_name, email, phone, role, unit, relation, password_hash, must_change, details_confirmed_at, unit_since, created_at) SELECT ?,?,?,?,?,'admin',?,?,?,0,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')", login, p.first_name, p.last_name, p.email, p.phone, p.unit, p.relation, await hashOf(password), now(), now(), now());
    if (!made.meta.changes) throw new Fail(403, 'Setup is already done.');
    await a.audit(null, 'first_admin', made.meta.last_row_id, login).run();
    return { login };
  },
  async 'POST login'(a, input) {
    const login = text(input, 'login', 'Login name', 190).toLowerCase();
    await a.countTry(login);
    const u = await a.one('SELECT * FROM users WHERE login = ?1 OR email = ?1 LIMIT 1', login);
    const ok = await check(typeof input.password === 'string' ? input.password : '', u?.password_hash);
    if (!u || !ok || !u.active) {
      // What was typed is not kept: people sometimes type their password in the wrong box.
      await a.audit(null, 'sign_in_failed', u?.id ?? null, `from ${a.ip}`).run();
      throw new Fail(401, 'The login name or password is not right.');
    }
    if (u.must_change && u.temp_expires < now()) throw new Fail(401, 'This temporary password has expired. Ask the office for a new one.');
    await a.run('DELETE FROM login_attempts WHERE login = ?', login);
    if (await a.hasTwoStep(u.id)) {
      const ticket = randomHex(32);
      await a.env.DB.batch([a.sql('DELETE FROM two_step_waiting WHERE expires_at < ?', now()), a.sql('INSERT INTO two_step_waiting (token_hash, user_id, mark, expires_at) VALUES (?,?,?,?)', await sha(ticket), u.id, await sha(u.password_hash), now() + 300)]);
      return { ticket };
    }
    return a.signIn(u);
  },
  async 'POST login/code'(a, input) {
    const u = await a.one('SELECT u.*, w.mark FROM two_step_waiting w JOIN users u ON u.id = w.user_id WHERE w.token_hash = ? AND w.expires_at > ? AND u.active = 1', await sha(typeof input.ticket === 'string' ? input.ticket : ''), now());
    if (!u || u.mark !== await sha(u.password_hash)) throw new Fail(401, 'That took too long. Sign in with your password again.');
    await a.countTry(`${u.login}#code`);
    if (!await a.useCode(u.id, input.code)) {
      await a.audit(null, 'code_failed', u.id, `from ${a.ip}`).run();
      throw new Fail(422, 'That code is not right. Wait for the next one and try again.');
    }
    await a.run('DELETE FROM two_step_waiting WHERE user_id = ?', u.id);
    return a.signIn(u);
  },
  async 'POST two-step/start'(a, input) {
    const u = await a.user(true, false);
    await a.checkCurrent(u, input.current);
    if (await a.hasTwoStep(u.id)) throw new Fail(409, 'Two-step sign-in is already on.');
    await a.twoStepOff(u.id);
    const secret = newSecret();
    await a.env.DB.batch([a.sql('INSERT INTO two_step (user_id, secret, used_step) VALUES (?,?,0)', u.id, secret), a.sql('DELETE FROM login_attempts WHERE login = ?', u.login)]);
    return { secret, link: `otpauth://totp/${encodeURIComponent(`Flora Villas:${u.login}`)}?secret=${secret}&issuer=Flora%20Villas` };
  },
  async 'POST two-step/on'(a, input) {
    const u = await a.user(true, false);
    await a.countTry(`${u.login}#code`);
    if (await a.hasTwoStep(u.id)) throw new Fail(409, 'Two-step sign-in is already on.');
    if (!await a.useCode(u.id, input.code, false)) throw new Fail(422, 'That code is not right. Wait for the next one and try again.');
    const codes = Array.from({ length: 8 }, tempPassword);
    await a.env.DB.batch([
      a.sql('UPDATE two_step SET on_at = ? WHERE user_id = ?', now(), u.id),
      ...await Promise.all(codes.map(async (c) => a.sql('INSERT INTO two_step_codes (user_id, code_hash) VALUES (?,?)', u.id, await sha(c.replaceAll('-', ''))))),
      a.sql('DELETE FROM sessions WHERE user_id = ?', u.id), // other devices need the code too
      a.sql('DELETE FROM login_attempts WHERE login = ?', `${u.login}#code`), a.audit(u.id, 'two_step_on', u.id),
    ]);
    await a.startSession(u);
    return { codes };
  },
  async 'POST two-step/off'(a, input) {
    const u = await a.user();
    await a.checkCurrent(u, input.current);
    await a.countTry(`${u.login}#code`);
    if (!await a.useCode(u.id, input.code)) throw new Fail(422, 'That code is not right. Wait for the next one and try again.');
    await a.twoStepOff(u.id);
    await a.env.DB.batch([a.sql('DELETE FROM login_attempts WHERE login IN (?, ?)', u.login, `${u.login}#code`), a.audit(u.id, 'two_step_off', u.id)]);
    return { ok: true };
  },
  // For someone who lost their phone and their recovery codes.
  async 'POST admin/people/#/two-step-off'(a, input, id) {
    const admin = await a.admin();
    const u = await a.find('users', id, 'That person was not found.');
    if (id === admin.id) throw new Fail(422, 'Turn off your own two-step sign-in on your account page.');
    await a.twoStepOff(u.id);
    await a.env.DB.batch([a.sql('DELETE FROM sessions WHERE user_id = ?', id), a.sql('DELETE FROM login_attempts WHERE login = ?', `${u.login}#code`), a.audit(admin.id, 'two_step_off', id)]);
    await a.notify([id], 'Two-step sign-in is off', 'The office turned it off. If you did not ask for this, tell the office.', 'account.html#more');
    return { ok: true };
  },
  async 'POST logout'(a) {
    const u = await a.user(false).catch(() => null);
    if (u) await a.audit(u.id, 'signed_out', u.id).run();
    await a.run('DELETE FROM sessions WHERE token_hash = ?', await sha(a.token));
    a.setCookie('', 0);
    return { ok: true };
  },
  async 'GET me'(a) { const u = await a.user(false); return { user: await a.own(u), left: u.left }; },
  async 'POST password'(a, input) {
    const u = await a.user(false);
    if (!u.must_change) {
      await a.countTry(u.login);
      if (typeof input.current !== 'string' || !await check(input.current, u.password_hash)) throw new Fail(422, 'Your current password is not right.');
    }
    const next = goodPassword(input.password, u);
    if (await check(next, u.password_hash)) throw new Fail(422, 'Choose a password you have not used here yet.');
    await a.env.DB.batch([
      a.sql('UPDATE users SET password_hash = ?, must_change = 0, temp_expires = NULL WHERE id = ?', await hashOf(next), u.id),
      a.sql('DELETE FROM sessions WHERE user_id = ?', u.id), a.sql('DELETE FROM login_attempts WHERE login = ?', u.login), a.audit(u.id, 'password_changed', u.id),
    ]);
    await a.startSession(u);
    return { user: { ...await a.own(u), must_change: false } };
  },
  async 'POST details'(a, input) {
    const u = await a.user();
    if (input.correct === true) await a.run('UPDATE users SET details_confirmed_at = ? WHERE id = ?', now(), u.id);
    else {
      const note = text(input, 'note', 'What is wrong', 1000);
      if ((await a.one('SELECT COUNT(*) AS n FROM corrections WHERE user_id = ? AND done_at IS NULL', u.id)).n >= 5) throw new Fail(429, 'You already have open requests. The office will get to them.');
      await a.run('INSERT INTO corrections (user_id, note, created_at) VALUES (?,?,?)', u.id, note, now());
      await a.notify(await a.adminIds(), 'Details to fix', `${u.first_name} ${u.last_name} says that something is wrong.`, 'admin.html');
    }
    return { ok: true };
  },

  // ---------- admin: people ----------
  async 'GET admin/people'(a) {
    const viewer = await a.only('admin', 'shareholder');
    await a.auditView(viewer, 'the list of residents');
    const people = await a.all('SELECT id, login, first_name, last_name, email, phone, role, unit, relation, must_change, active, last_login_at, details_confirmed_at, (SELECT COUNT(*) FROM two_step t WHERE t.user_id = users.id AND t.on_at IS NOT NULL) AS two_step FROM users ORDER BY unit IS NULL, CAST(unit AS INTEGER), unit, first_name');
    return {
      people: people.map((p) => hideContacts({ ...p, last_login_at: stamp(p.last_login_at), details_confirmed_at: stamp(p.details_confirmed_at) }, viewer)),
      corrections: viewer.role !== 'admin' ? [] : (await a.all('SELECT c.id, c.note, c.created_at, u.id AS user_id, u.first_name, u.last_name, u.unit FROM corrections c JOIN users u ON u.id = c.user_id WHERE c.done_at IS NULL ORDER BY c.id')).map((c) => ({ ...c, created_at: stamp(c.created_at) })),
    };
  },
  async 'POST admin/people'(a, input) {
    const admin = await a.admin();
    const statements = [];
    const slip = await a.newPerson(person(input), admin.id, await a.everyone(), statements);
    await a.env.DB.batch(statements);
    return { slips: [slip] };
  },
  async 'POST admin/import'(a, input) {
    const admin = await a.admin();
    if (Array.isArray(input.rows) && input.rows.length > 100) throw new Fail(422, 'Add at most 100 people at a time.');
    const everyone = await a.everyone();
    return { slips: await a.allOrNothing(input.rows, (row, statements) => {
      const p = person(row);
      if (p.role === 'admin') throw new Fail(422, 'Admins must be added one at a time.');
      return a.newPerson(p, admin.id, everyone, statements);
    }) };
  },
  async 'POST admin/people/#'(a, input, id) {
    const admin = await a.admin();
    const old = await a.find('users', id, 'That person was not found.');
    const p = person(input);
    a.unique(p, await a.everyone(), id);
    if (id === admin.id && p.role !== 'admin') throw new Fail(422, 'You cannot remove your own admin access.');
    const changed = Object.keys(p).filter((k) => p[k] !== old[k]);
    if (changed.length) {
      const s = [
        a.sql('UPDATE users SET first_name=?, last_name=?, email=?, phone=?, role=?, unit=?, relation=?, details_confirmed_at=NULL, unit_since=? WHERE id=?', p.first_name, p.last_name, p.email, p.phone, p.role, p.unit, p.relation, p.unit === old.unit ? old.unit_since : now(), id),
        a.audit(admin.id, 'details_changed', id, changed.join(', ')),
      ];
      if (p.role !== old.role) s.push(a.sql('DELETE FROM sessions WHERE user_id = ?', id));
      await a.env.DB.batch(s);
    }
    return { ok: true };
  },
  async 'POST admin/people/#/reset'(a, input, id) {
    const admin = await a.admin();
    const u = await a.find('users', id, 'That person was not found.');
    if (id === admin.id) throw new Fail(422, 'Change your own password on your account page.');
    const temp = tempPassword();
    await a.env.DB.batch([
      a.sql('UPDATE users SET password_hash = ?, must_change = 1, temp_expires = ? WHERE id = ?', await hashTemp(temp), now() + TEMP_DAYS * DAY, id),
      a.sql('DELETE FROM sessions WHERE user_id = ?', id), a.sql('DELETE FROM push_phones WHERE user_id = ?', id), a.sql('DELETE FROM login_attempts WHERE login IN (?, ?)', u.login, u.email ?? u.login), a.audit(admin.id, 'password_reset', id),
    ]);
    return { slips: [{ name: `${u.first_name} ${u.last_name}`, unit: u.unit, login: u.login, password: temp, days: TEMP_DAYS }] };
  },
  async 'POST admin/people/#/active'(a, input, id) {
    const admin = await a.admin();
    await a.find('users', id, 'That person was not found.');
    if (id === admin.id) throw new Fail(422, 'You cannot switch off your own login.');
    const active = input.active === true;
    await a.env.DB.batch([a.sql('UPDATE users SET active = ? WHERE id = ?', Number(active), id), a.sql('DELETE FROM sessions WHERE user_id = ?', id), a.sql('DELETE FROM push_phones WHERE user_id = ?', id), a.audit(admin.id, active ? 'login_on' : 'login_off', id)]);
    return { ok: true };
  },
  async 'POST admin/corrections/#'(a, input, id) {
    const admin = await a.admin();
    await a.env.DB.batch([a.sql('UPDATE corrections SET done_at = ?, done_by = ? WHERE id = ? AND done_at IS NULL', now(), admin.id, id), a.audit(admin.id, 'correction_done', null, `request ${id}`)]);
    return { ok: true };
  },

  // ---------- bills ----------
  async 'GET bills'(a) {
    const u = await a.user();
    return { bills: (await a.all('SELECT * FROM bills WHERE user_id = ? ORDER BY period DESC, id DESC', u.id)).map(billRow) };
  },
  async 'GET bills/#/file'(a, input, id) {
    const u = await a.user();
    const b = await a.one('SELECT * FROM bills WHERE id = ?', id);
    if (!b?.file || (b.user_id !== u.id && !['admin', 'shareholder'].includes(u.role))) throw new Fail(404, noBill);
    if (b.user_id !== u.id) await a.auditView(u, `the PDF of bill ${id}`, b.user_id);
    const { data } = await a.one('SELECT data FROM files WHERE name = ?', b.file);
    return file(data, 'application/pdf', { 'Content-Disposition': `attachment; filename="${`Flora-Villas-${b.title}-${b.period}`.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf"` });
  },
  async 'GET admin/bills'(a) {
    const viewer = await a.only('admin', 'shareholder');
    const months = (await a.all('SELECT DISTINCT period FROM bills ORDER BY period DESC')).map((r) => r.period);
    const wanted = a.url.searchParams.get('period');
    const month = months.includes(wanted) ? wanted : months[0] ?? null;
    await a.auditView(viewer, `the bills for ${month}`);
    const rows = await a.all('SELECT b.*, u.first_name, u.last_name, u.login FROM bills b JOIN users u ON u.id = b.user_id WHERE b.period = ? ORDER BY CAST(b.unit AS INTEGER), b.unit, b.id', month);
    return { months, month, bills: rows.map((b) => hideContacts({ ...billRow(b), name: `${b.first_name} ${b.last_name}`, login: b.login }, viewer)) };
  },
  async 'POST admin/bills'(a, input) {
    const admin = await a.admin();
    const title = text(input, 'title', 'Kind of bill', 60);
    const period = text(input, 'period', 'Month', 7);
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(period)) throw new Fail(422, 'Choose a month.');
    const due = day(input, 'due_on', 'Due date');
    const active = (await a.everyone()).filter((u) => u.active);
    const have = new Set((await a.all('SELECT user_id FROM bills WHERE period = ? AND title = ?', period, title)).map((b) => b.user_id));
    const sent = await a.allOrNothing(input.rows, (row, statements) => {
      const who = text(row, 'who', 'Login name or unit', 60);
      let found = active.filter((u) => u.login === who.toLowerCase());
      if (!found.length) found = active.filter((u) => u.unit === who.toUpperCase());
      if (!found.length) throw new Fail(422, `Nobody with an active login matches "${who}".`);
      if (found.length > 1) throw new Fail(422, `Unit ${who} has more than one person. Use a login name: ${found.map((u) => u.login).join(' or ')}.`);
      const [to] = found;
      const amount = cents(row);
      if (have.has(to.id)) throw new Fail(409, `${to.first_name} ${to.last_name} already has "${title}" for ${period}.`);
      have.add(to.id);
      statements.push(a.sql('INSERT INTO bills (user_id, unit, title, period, amount_cents, due_on, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', to.id, to.unit, title, period, amount, due, admin.id, now()), a.audit(admin.id, 'bill_sent', to.id, `${title} ${period}, ${amount} cents`));
      return { who, user: to.id };
    });
    await a.notify(sent.map((s) => s.user), 'A new bill is ready', `${title} for ${monthWords(period)}.`, 'account.html#bills-title');
    const ids = new Map((await a.all('SELECT id, user_id FROM bills WHERE period = ? AND title = ?', period, title)).map((b) => [b.user_id, b.id]));
    return { sent: sent.map((s) => ({ who: s.who, id: ids.get(s.user) })) };
  },
  async 'POST admin/bills/#/file'(a, input, id, raw) {
    const admin = await a.admin();
    const b = await a.find('bills', id, noBill);
    if (new TextDecoder().decode(raw.slice(0, 5)) !== '%PDF-') throw new Fail(422, 'Only PDF files can be added.');
    const name = `${randomHex(16)}.pdf`;
    await a.env.DB.batch([a.sql('INSERT INTO files (name, data) VALUES (?, ?)', name, raw.buffer), a.sql('UPDATE bills SET file = ? WHERE id = ?', name, id), a.sql('DELETE FROM files WHERE name = ?', b.file ?? ''), a.audit(admin.id, 'bill_file', b.user_id, `bill ${id}`)]);
    return { ok: true };
  },
  async 'POST admin/bills/#/paid'(a, input, id) {
    const admin = await a.admin();
    const b = await a.find('bills', id, noBill);
    const paid = input.paid === true;
    await a.env.DB.batch([a.sql('UPDATE bills SET paid_at = ? WHERE id = ?', paid ? now() : null, id), a.audit(admin.id, paid ? 'bill_paid' : 'bill_unpaid', b.user_id, `bill ${id}`)]);
    return { ok: true };
  },
  async 'POST admin/bills/#/withdraw'(a, input, id) {
    const admin = await a.admin();
    const b = await a.find('bills', id, noBill);
    await a.env.DB.batch([a.sql('DELETE FROM bills WHERE id = ?', id), a.sql('DELETE FROM files WHERE name = ?', b.file ?? ''), a.audit(admin.id, 'bill_withdrawn', b.user_id, `bill ${id}, ${b.title} ${b.period}, ${b.amount_cents} cents`)]);
    return { ok: true };
  },

  // ---------- meters ----------
  async 'GET meters'(a) {
    const u = await a.user();
    return { meters: u.unit ? await a.metersOf(u.unit, u.unit_since ?? u.created_at) : [] };
  },
  async 'GET admin/meters'(a) {
    const viewer = await a.only('admin', 'shareholder', 'reader');
    await a.auditView(viewer, 'all meter readings');
    // The meter reader needs the numbers, not who lives there.
    const seen = ({ owner, ...rest }) => (viewer.role === 'reader' ? rest : { owner, ...rest });
    return { meters: (await a.metersOf(null, null)).map((m) => ({ ...m, readings: m.readings.slice(0, 2).map(seen) })), progress: await a.progress() };
  },
  async 'POST admin/readings'(a, input) {
    const admin = await a.admin();
    const kind = choice(input, 'kind', 'Kind of meter', ['electricity', 'water'], '');
    const on = day(input, 'read_on', 'Reading date');
    if (on > localDay()) throw new Fail(422, 'The reading date is in the future.');
    const seen = new Set();
    const saved = await a.allOrNothing(input.rows, (row, statements) => a.reading(row, kind, on, input.new_meters === true, admin.id, statements, seen));
    await a.audit(admin.id, 'readings_added', null, `${saved.length} ${kind} readings for ${on}`).run();
    return { saved: saved.length };
  },
  async 'POST admin/readings/#/remove'(a, input, id) {
    const admin = await a.admin();
    const r = await a.one('SELECT r.*, m.unit, m.kind, p.file FROM readings r JOIN meters m ON m.id = r.meter_id LEFT JOIN reading_photos p ON p.reading_id = r.id WHERE r.id = ?', id);
    if (!r) throw new Fail(404, 'That reading was not found.');
    await a.env.DB.batch([a.sql('DELETE FROM reading_photos WHERE reading_id = ?', id), a.sql('DELETE FROM readings WHERE id = ?', id), a.sql('DELETE FROM files WHERE name = ?', r.file ?? ''), a.audit(admin.id, 'reading_removed', null, `unit ${r.unit} ${r.kind} ${r.value / 100} on ${r.read_on}`)]);
    return { ok: true };
  },
  async 'GET admin/unit'(a) {
    const viewer = await a.only('admin', 'reader');
    const unit = unitNumber(a.url.searchParams.get('unit'));
    const found = await a.peopleOf(unit);
    return {
      unit, known: found.length > 0, people: (viewer.role === 'reader' ? [] : found).map((p) => ({ name: `${p.first_name} ${p.last_name}`, relation: p.relation })),
      meters: (await a.metersOf(unit, null)).filter((m) => m.active).map((m) => ({ kind: m.kind, number: m.number, last: m.readings[0] ?? null })),
    };
  },
  async 'POST admin/meter-photo'(a, input) {
    const admin = await a.only('admin', 'reader');
    const unit = unitNumber(input.unit);
    const kind = choice(input, 'kind', 'Kind of meter', ['electricity', 'water'], '');
    const taken = Number.isInteger(input.taken_at) ? input.taken_at : 0;
    if (taken < now() - 45 * DAY || taken > now() + 600) throw new Fail(422, 'The time of the photo is not right. Check the clock on this phone, or take a new photo.');
    const suggested = text(input, 'suggested', 'Suggested reading', 20, false);
    const bytes = fromBase64(input.photo);
    if (!bytes.length) throw new Fail(422, 'The photo is missing.');
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Fail(422, 'The photo could not be read. Take it again.');
    const on = localDay(Math.min(taken, now()));
    const name = `${randomHex(16)}.jpg`;
    const statements = [];
    await a.reading(input, kind, on, input.new_meters === true, admin.id, statements);
    const owner = (await a.peopleOf(unit)).find((p) => p.relation === 'owner')?.id ?? null;
    const which = 'SELECT r.id FROM readings r JOIN meters m ON m.id = r.meter_id WHERE m.unit = ? AND m.kind = ? AND m.active = 1 AND r.read_on = ?';
    statements.push(
      a.sql('INSERT INTO files (name, data) VALUES (?, ?)', name, bytes.buffer),
      a.sql(`INSERT INTO reading_photos (reading_id, unit, owner_id, file, taken_at, suggested, created_by, created_at) VALUES ((${which}),?,?,?,?,?,?,?)`, unit, kind, on, unit, owner, name, taken, suggested, admin.id, now()),
      a.audit(admin.id, 'reading_photo', owner, `unit ${unit}, ${kind}, ${on}`),
    );
    await a.env.DB.batch(statements);
    return { id: (await a.one(which, unit, kind, on)).id };
  },
  async 'GET photos/#'(a, input, id) {
    const u = await a.user();
    const p = await a.one('SELECT * FROM reading_photos WHERE reading_id = ?', id);
    let allowed = p && ['admin', 'shareholder', 'reader'].includes(u.role);
    // Residents may open only the photos of readings they can see.
    if (p && !allowed && u.unit === p.unit) allowed = (await a.metersOf(u.unit, u.unit_since ?? u.created_at)).some((m) => m.readings.some((r) => r.id === id));
    if (!allowed) throw new Fail(404, 'That photo was not found.');
    if (u.unit !== p.unit) await a.auditView(u, `the photo of reading ${id}`);
    return file((await a.one('SELECT data FROM files WHERE name = ?', p.file)).data, 'image/jpeg', { 'Content-Security-Policy': "default-src 'none'; sandbox" });
  },

  // ---------- overview and report ----------
  async 'GET admin/overview'(a) {
    await a.auditView(await a.only('admin', 'shareholder'), 'the overview of all units');
    const owed = await a.all('SELECT unit, SUM(amount_cents) AS unpaid, SUM(CASE WHEN due_on < ? THEN amount_cents ELSE 0 END) AS overdue FROM bills WHERE paid_at IS NULL GROUP BY unit', localDay());
    const units = await unitsWithPeople(a);
    const with_people = [...units.values()].filter((p) => p.length).length;
    for (const o of owed) if (o.unit && !units.has(o.unit)) units.set(o.unit, []); // someone who moved away and still owes
    const sum = (key) => owed.reduce((t, o) => t + o[key], 0);
    return {
      units_total: UNITS_IN_COMPLEX, with_people, unpaid: sum('unpaid'), overdue: sum('overdue'),
      months: await a.all('SELECT period, SUM(amount_cents) AS billed, SUM(CASE WHEN paid_at IS NULL THEN 0 ELSE amount_cents END) AS paid FROM bills GROUP BY period ORDER BY period DESC LIMIT 12'),
      units: [...units.keys()].sort(byUnit).map((unit) => { const o = owed.find((x) => x.unit === unit); return { unit, people: units.get(unit), unpaid: o?.unpaid ?? 0, overdue: o?.overdue ?? 0 }; }),
    };
  },
  async 'GET admin/log'(a) {
    await a.admin();
    const rows = await a.all("SELECT l.id, l.action, l.detail, l.at, a.id AS aid, a.first_name || ' ' || a.last_name AS actor, t.id AS tid, t.first_name || ' ' || t.last_name AS target FROM audit_log l LEFT JOIN users a ON a.id = l.actor_id LEFT JOIN users t ON t.id = l.target_id ORDER BY l.id DESC LIMIT 300");
    return { log: rows.map((r) => ({ id: r.id, action: r.action, detail: r.detail, at: stamp(r.at), by: r.actor, about: r.tid !== r.aid ? r.target : null })) };
  },
  async 'GET admin/portfolio'(a) {
    const viewer = await a.only('admin', 'shareholder');
    const unit = unitNumber(a.url.searchParams.get('unit'));
    await a.auditView(viewer, `everything about unit ${unit}`);
    return {
      unit,
      people: (await a.all("SELECT first_name || ' ' || last_name AS name, relation, phone, email, login FROM users WHERE unit = ? AND active = 1 ORDER BY relation = 'owner' DESC, id", unit)).map((p) => hideContacts(p, viewer)),
      bills: (await a.all('SELECT b.*, u.first_name, u.last_name FROM bills b JOIN users u ON u.id = b.user_id WHERE b.unit = ? ORDER BY b.period DESC, b.id DESC LIMIT 100', unit)).map((b) => ({ ...billRow(b), name: `${b.first_name} ${b.last_name}` })),
      meters: await a.metersOf(unit, null),
      moves: await a.all('SELECT kind, move_on, start_at, status FROM moves WHERE unit = ? ORDER BY move_on DESC LIMIT 20', unit),
    };
  },
  async 'GET admin/report'(a) {
    const viewer = await a.only('admin', 'shareholder');
    const month = wantedMonth(a);
    await a.auditView(viewer, `the meter report for ${month}`);
    const [from, to] = roundOf(month);
    return { month, from, to, units_total: UNITS_IN_COMPLEX, rows: await report(a, month) };
  },
  async 'GET admin/report/csv'(a) {
    const u = await a.admin();
    const month = wantedMonth(a);
    const lines = [['Unit', 'Owner or tenant', 'Electricity previous (kWh)', 'Electricity current (kWh)', 'Electricity used (kWh)', 'Electricity read on', 'Water previous (kl)', 'Water current (kl)', 'Water used (kl)', 'Water read on', 'Notes']];
    for (const { unit, people, electricity: e, water: w } of await report(a, month)) {
      lines.push([unit, people.join(', '), e.previous, e.current, e.used, e.read_on, w.previous, w.current, w.used, w.read_on, [e.note && `Electricity: ${e.note}`, w.note && `Water: ${w.note}`].filter(Boolean).join('; ')]);
    }
    await a.audit(u.id, 'report_downloaded', null, month).run();
    return file(new TextEncoder().encode(`\ufeff${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="Flora-Villas-meters-${month}.csv"` });
  },

  // ---------- moves ----------
  async 'GET moves'(a) {
    const u = await a.user();
    return { moves: (await a.all('SELECT * FROM moves WHERE user_id = ? ORDER BY move_on DESC, id DESC LIMIT 50', u.id)).map(moveRow) };
  },
  async 'POST moves'(a, input) {
    const u = await a.user();
    if (!u.unit) throw new Fail(422, 'Your login is not linked to a unit. Ask the office to add it.');
    const kind = choice(input, 'kind', 'Kind of move', ['in', 'out', 'furniture'], '');
    const on = day(input, 'move_on', 'Date of the move');
    const start = text(input, 'start_at', 'Start time', 5);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) throw new Fail(422, 'Start time is not valid.');
    if (start < '08:00' || start >= '18:00') throw new Fail(422, 'Moves are only allowed between 8am and 6pm.');
    const when = Date.parse(`${on}T${start}:00+02:00`) / 1000;
    if (when < now() + 48 * 3600) throw new Fail(422, 'The office and security need this form at least 48 hours before the move. Choose a later time.');
    if (when > now() + 366 * DAY) throw new Fail(422, 'Choose a date within the next year.');
    // The unit and owner or tenant come from our records, never from the form.
    const row = {
      user_id: u.id, unit: u.unit, relation: u.relation ?? 'owner', kind, move_on: on, start_at: start,
      email: emailOf(input), phone: text(input, 'phone', 'Phone number', 30), vehicle: text(input, 'vehicle', 'Vehicle registration', 20, false),
      owner_name: text(input, 'owner_name', 'Name of the owner', 160), owner_phone: text(input, 'owner_phone', 'Phone number of the owner', 30),
      agency: text(input, 'agency', 'Agency', 120, false), agent_name: text(input, 'agent_name', 'Letting agent', 160, false), agent_phone: text(input, 'agent_phone', 'Phone number of the agent', 30, false),
      key_note: text(input, 'key_note', 'Remotes and keys', 500, false), intercom: Number(choice(input, 'intercom', 'Intercom app', ['yes', 'no'], '') === 'yes'),
      signed_name: text(input, 'signed_name', 'Your full name', 160), created_at: now(),
    };
    if (input.vehicle_ok !== true) throw new Fail(422, 'Confirm that the vehicle is within the weight and height limits.');
    if (input.rules_ok !== true) throw new Fail(422, 'Confirm that you have read the body corporate rules.');
    const today = localDay();
    if ((await a.one("SELECT COUNT(*) AS n FROM moves WHERE user_id = ? AND status IN ('waiting','approved') AND move_on >= ?", u.id, today)).n >= 5) throw new Fail(429, 'You already have five open moves. Cancel one first.');
    // One statement checks and saves, so that two quick taps cannot send the same form twice.
    const made = await a.run(`INSERT INTO moves (${Object.keys(row).join(', ')}) SELECT ${Object.keys(row).map(() => '?').join(',')} WHERE NOT EXISTS (SELECT 1 FROM moves WHERE user_id = ? AND kind = ? AND move_on = ? AND status IN ('waiting','approved'))`, ...Object.values(row), u.id, kind, on);
    if (!made.meta.changes) throw new Fail(409, 'You already sent this form for that day.');
    await a.audit(u.id, 'move_sent', u.id, `move ${made.meta.last_row_id}, ${kind} on ${on}`).run();
    await a.notify(await a.adminIds(), 'A move is waiting', `Unit ${u.unit}, on ${on}.`, 'admin-moves.html');
    return { id: made.meta.last_row_id };
  },
  async 'POST moves/#/cancel'(a, input, id) {
    const u = await a.user();
    const done = await a.run("UPDATE moves SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status IN ('waiting','approved')", id, u.id);
    if (!done.meta.changes) throw new Fail(404, 'That move was not found, or it can no longer be cancelled.');
    await a.audit(u.id, 'move_cancelled', u.id, `move ${id}`).run();
    return { ok: true };
  },
  async 'GET admin/moves'(a) {
    const viewer = await a.only('admin', 'shareholder');
    await a.auditView(viewer, 'all moving forms');
    return { moves: (await a.all('SELECT m.*, u.first_name, u.last_name FROM moves m JOIN users u ON u.id = m.user_id ORDER BY m.move_on DESC, m.start_at DESC LIMIT 300')).map((m) => hideContacts({ ...moveRow(m), name: `${m.first_name} ${m.last_name}` }, viewer)) };
  },
  async 'POST admin/moves/#/decide'(a, input, id) {
    const admin = await a.admin();
    const m = await a.find('moves', id, 'That move was not found.');
    const approve = input.approve === true;
    const note = text(input, 'note', 'Reason', 500, !approve);
    const agreed = m.relation === 'owner' || input.owner_agreed === true;
    if (approve && !agreed) throw new Fail(422, 'This person is a tenant. Confirm that the owner has agreed first.');
    const done = await a.run("UPDATE moves SET status = ?, office_note = ?, owner_agreed = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status IN ('waiting','approved')", approve ? 'approved' : 'declined', note, Number(agreed), admin.id, now(), id);
    if (!done.meta.changes) throw new Fail(409, 'This move was already declined or cancelled.');
    await a.audit(admin.id, approve ? 'move_approved' : 'move_declined', m.user_id, `move ${id}`).run();
    await a.notify([m.user_id], approve ? 'Your move is approved' : 'Your move was declined', note ?? `The move on ${m.move_on}.`, 'moving.html');
    return { ok: true };
  },

  // ---------- listings ----------
  // Open to everyone: this feeds the public pages.
  async 'GET listings'(a) { return { listings: await a.listingRows(await a.all("SELECT l.* FROM listings l JOIN users u ON u.id = l.user_id WHERE l.status = 'live' AND l.expires_on >= ? AND u.active = 1 ORDER BY l.id DESC LIMIT 200", localDay())) }; },
  async 'GET listing-photos/#'(a, input, id) {
    const p = await a.one('SELECT p.file, l.status, l.expires_on, l.user_id, u.active FROM listing_photos p JOIN listings l ON l.id = p.listing_id JOIN users u ON u.id = l.user_id WHERE p.id = ?', id);
    const open = p && p.status === 'live' && p.expires_on >= localDay() && p.active;
    const u = p && !open ? await a.user().catch(() => null) : null;
    if (!open && !(u && (u.role === 'admin' || u.id === p.user_id))) throw new Fail(404, 'That photo was not found.');
    return file((await a.one('SELECT data FROM files WHERE name = ?', p.file)).data, 'image/jpeg', { 'Content-Security-Policy': "default-src 'none'; sandbox", ...(open && { 'Cache-Control': 'public, max-age=3600' }) });
  },
  async 'GET listings/mine'(a) {
    const u = await a.lister();
    return { listings: await a.listingRows(await a.all('SELECT * FROM listings WHERE user_id = ? ORDER BY id DESC', u.id), true) };
  },
  async 'POST listings'(a, input) {
    const u = await a.lister();
    const row = listingInput(input, u);
    const mine = await a.all('SELECT unit, deal FROM listings WHERE user_id = ?', u.id);
    if (mine.some((m) => m.unit === row.unit && m.deal === row.deal)) throw new Fail(409, `You already have a listing for unit ${row.unit}. Change that one instead.`);
    if (u.role !== 'admin' && mine.length >= (u.role === 'agent' ? 40 : 4)) throw new Fail(429, 'You have too many listings. Remove one first.');
    Object.assign(row, { user_id: u.id, status: u.role === 'admin' ? 'live' : 'waiting', expires_on: inDays(LISTING_DAYS), created_at: now() });
    const made = await a.run(`INSERT INTO listings (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`, ...Object.values(row));
    await a.audit(u.id, 'listing_added', u.id, `listing ${made.meta.last_row_id}, unit ${row.unit}, ${row.deal}`).run();
    if (u.role !== 'admin') await a.notify(await a.adminIds(), 'A listing is waiting', `Unit ${row.unit}, ${row.deal === 'rent' ? 'to rent' : 'for sale'}.`, 'admin-listings.html');
    return { id: made.meta.last_row_id };
  },
  // A change by anyone but an admin has to be approved again.
  async 'POST listings/#'(a, input, id) {
    const u = await a.lister();
    const l = await a.ownListing(id, u);
    const row = listingInput(input, u);
    if (u.role !== 'admin') row.status = 'waiting';
    await a.env.DB.batch([a.sql(`UPDATE listings SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id), a.audit(u.id, 'listing_changed', l.user_id, `listing ${id}`)]);
    return { ok: true };
  },
  async 'POST listings/#/photo'(a, input, id) {
    const u = await a.lister();
    await a.ownListing(id, u);
    const bytes = fromBase64(input.photo);
    if (!bytes.length) throw new Fail(422, 'The photo is missing.');
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Fail(422, 'The photo could not be read. Take it again.');
    if (new TextDecoder('latin1').decode(bytes.slice(0, 65536)).includes('Exif\0\0')) throw new Fail(422, 'This photo may show where it was taken. Add it on the listing page, which removes that.');
    if ((await a.one('SELECT COUNT(*) AS n FROM listing_photos WHERE listing_id = ?', id)).n >= LISTING_PHOTOS) throw new Fail(422, `A listing can have at most ${LISTING_PHOTOS} photos.`);
    const name = `${randomHex(16)}.jpg`;
    const [, added] = await a.env.DB.batch([a.sql('INSERT INTO files (name, data) VALUES (?, ?)', name, bytes.buffer), a.sql('INSERT INTO listing_photos (listing_id, file) VALUES (?,?)', id, name), a.sql("UPDATE listings SET status = CASE WHEN ? THEN status ELSE 'waiting' END WHERE id = ?", Number(u.role === 'admin'), id)]);
    return { id: added.meta.last_row_id };
  },
  async 'POST listing-photos/#/remove'(a, input, id) {
    const u = await a.lister();
    const p = await a.find('listing_photos', id, 'That photo was not found.');
    await a.ownListing(p.listing_id, u);
    await a.env.DB.batch([a.sql('DELETE FROM listing_photos WHERE id = ?', id), a.sql('DELETE FROM files WHERE name = ?', p.file)]);
    return { ok: true };
  },
  async 'POST listings/#/renew'(a, input, id) {
    const l = await a.ownListing(id, await a.lister());
    if (l.status !== 'live') throw new Fail(409, 'Only a listing on the website can be renewed.');
    await a.run('UPDATE listings SET expires_on = ? WHERE id = ?', inDays(LISTING_DAYS), id);
    return { expires_on: inDays(LISTING_DAYS) };
  },
  async 'POST listings/#/remove'(a, input, id) {
    const u = await a.lister();
    const l = await a.ownListing(id, u);
    await a.env.DB.batch([
      a.sql('DELETE FROM files WHERE name IN (SELECT file FROM listing_photos WHERE listing_id = ?)', id), a.sql('DELETE FROM listing_photos WHERE listing_id = ?', id),
      a.sql('DELETE FROM listings WHERE id = ?', id), a.audit(u.id, 'listing_removed', l.user_id, `listing ${id}, unit ${l.unit}, ${l.deal}`),
    ]);
    return { ok: true };
  },
  async 'GET admin/listings'(a) {
    await a.admin();
    const all = await a.all("SELECT l.*, u.first_name, u.last_name, u.role, u.unit AS home, u.relation FROM listings l JOIN users u ON u.id = l.user_id ORDER BY l.status = 'waiting' DESC, l.id DESC");
    return { listings: (await a.listingRows(all, true)).map((l, i) => ({ ...l, by: `${all[i].first_name} ${all[i].last_name}`, by_kind: { agent: 'agency', admin: 'admin' }[all[i].role] || `${all[i].relation} of unit ${all[i].home}` })) };
  },
  async 'POST admin/listings/#/decide'(a, input, id) {
    const admin = await a.admin();
    const l = await a.ownListing(id, admin);
    const approve = input.approve === true;
    const note = text(input, 'note', 'Reason', 500, !approve);
    await a.env.DB.batch([a.sql('UPDATE listings SET status = ?, office_note = ?, expires_on = ? WHERE id = ?', approve ? 'live' : 'declined', note, inDays(LISTING_DAYS), id), a.audit(admin.id, approve ? 'listing_approved' : 'listing_declined', l.user_id, `listing ${id}`)]);
    if (l.user_id !== admin.id) await a.notify([l.user_id], approve ? 'Your listing is on the website' : 'Your listing is not on the website', note ?? `Unit ${l.unit}.`, 'listings.html');
    return { ok: true };
  },

  // ---------- questions about units ----------
  async 'POST enquiries'(a, input) {
    // Open to everyone. People never see the "website" box, so whoever fills it in is a robot.
    if (typeof input.website === 'string' && input.website.trim()) return { ok: true };
    const about = text(input, 'about', 'Apartment', 60);
    const name = text(input, 'name', 'Name', 80);
    const phone = text(input, 'phone', 'Phone number', 30);
    if (!/^\+?[\d ()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 9) throw new Fail(422, 'Phone number is not valid.');
    const message = text(input, 'message', 'Message', 1000, false);
    const [, mine, all] = await a.env.DB.batch([
      a.sql('DELETE FROM enquiries WHERE created_at < ?', now() - 180 * DAY),
      a.sql('SELECT COUNT(*) AS n FROM enquiries WHERE ip = ? AND created_at > ?', a.ip, now() - DAY),
      a.sql('SELECT COUNT(*) AS n FROM enquiries WHERE created_at > ?', now() - DAY),
    ]);
    if (mine.results[0].n >= 5 || all.results[0].n >= 200) throw new Fail(429, 'We have a lot of questions today. Please call or email us instead.');
    const made = await a.run('INSERT INTO enquiries (about, name, phone, message, ip, created_at) SELECT ?1,?2,?3,?4,?5,?6 WHERE NOT EXISTS (SELECT 1 FROM enquiries WHERE about = ?1 AND phone = ?3 AND created_at > ?6 - 600)', about, name, phone, message, a.ip, now()); // a second tap
    if (made.meta.changes) await a.notify(await a.adminIds(), 'Someone asked about a unit', `${about}. Open Listings to call them back.`, 'admin-listings.html');
    return { ok: true };
  },
  async 'GET admin/enquiries'(a) {
    await a.admin();
    return { enquiries: (await a.all('SELECT id, about, name, phone, message, created_at, done_at FROM enquiries ORDER BY done_at IS NOT NULL, id DESC LIMIT 200')).map((e) => ({ ...e, created_at: stamp(e.created_at), done_at: stamp(e.done_at) })) };
  },
  async 'POST admin/enquiries/#/done'(a, input, id) {
    const admin = await a.admin();
    await a.env.DB.batch([a.sql('UPDATE enquiries SET done_at = ? WHERE id = ? AND done_at IS NULL', now(), id), a.audit(admin.id, 'enquiry_done', null, `enquiry ${id}`)]);
    return { ok: true };
  },

  // ---------- notices and push ----------
  async 'GET push/key'(a) { await a.user(); return { key: (await a.pushKey()).open }; },
  async 'POST push/subscribe'(a, input) {
    const u = await a.user();
    const address = typeof input.address === 'string' ? input.address.trim() : '';
    // Only the push services of the browsers. Anything else could be used to make this server call other machines.
    const ok = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)\/[\x21-\x7e]+$/.test(address) || (a.env.INSECURE_HTTP_FOR_TESTS && /^http:\/\/127\.0\.0\.1:\d+\/[a-z0-9/-]+$/.test(address));
    if (!ok || address.length > 500) throw new Fail(422, 'This phone or browser cannot get notifications from us.');
    const mark = await sha(address);
    await a.env.DB.batch([
      a.sql('DELETE FROM push_phones WHERE mark = ?', mark), // a phone belongs to whoever signed in on it last
      a.sql('INSERT INTO push_phones (user_id, mark, address, created_at) VALUES (?,?,?,?)', u.id, mark, address, now()),
      a.sql('DELETE FROM push_phones WHERE user_id = ?1 AND id NOT IN (SELECT id FROM push_phones WHERE user_id = ?1 ORDER BY id DESC LIMIT 5)', u.id),
    ]);
    return { ok: true };
  },
  async 'POST push/unsubscribe'(a, input) {
    const u = await a.user(false);
    await a.run('DELETE FROM push_phones WHERE user_id = ? AND mark = ?', u.id, await sha(typeof input.address === 'string' ? input.address.trim() : ''));
    return { ok: true };
  },
  async 'GET notices'(a) {
    const u = await a.user();
    return { notices: (await a.all('SELECT * FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 20', u.id)).map((n) => ({ id: n.id, title: n.title, body: n.body, page: n.page, at: stamp(n.created_at), seen: n.seen_at !== null })) };
  },
  async 'POST notices/seen'(a) {
    const u = await a.user();
    await a.env.DB.batch([a.sql('UPDATE notices SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL', now(), u.id), a.sql('DELETE FROM notices WHERE created_at < ?', now() - 365 * DAY)]);
    return { ok: true };
  },
  async 'GET admin/messages'(a) {
    await a.admin();
    return { messages: (await a.all('SELECT id, title, body, audience, sent, created_at FROM messages ORDER BY id DESC LIMIT 50')).map((m) => ({ ...m, created_at: stamp(m.created_at) })) };
  },
  async 'POST admin/messages'(a, input) {
    const admin = await a.admin();
    const title = text(input, 'title', 'Title', 80);
    const body = text(input, 'body', 'Message', 600);
    const to = choice(input, 'to', 'Who gets it', ['everyone', 'owners', 'tenants', 'unit'], '');
    const unit = to === 'unit' ? unitNumber(input.unit) : null;
    const audience = unit === null ? to : `unit ${unit}`;
    const people = (await a.everyone()).filter((u) => u.active && u.unit && (to === 'everyone' || (to === 'unit' ? u.unit === unit : u.relation === to.slice(0, -1))));
    if (!people.length) throw new Fail(422, 'Nobody with a login matches that.');
    // One statement checks and saves, so that two quick taps cannot send it twice.
    const made = await a.run('INSERT INTO messages (title, body, audience, sent, created_by, created_at) SELECT ?1,?2,?3,?4,?5,?6 WHERE NOT EXISTS (SELECT 1 FROM messages WHERE title = ?1 AND body = ?2 AND audience = ?3 AND created_at > ?6 - 600)', title, body, audience, people.length, admin.id, now());
    if (!made.meta.changes) throw new Fail(409, 'You sent the same message a moment ago.');
    await a.notify(people.map((u) => u.id), title, body, 'account.html');
    await a.audit(admin.id, 'message_sent', null, `${audience}, ${people.length} people: ${title}`).run();
    return { sent: people.length };
  },
};

const banner = '<p style="margin:0;padding:.5rem 1.25rem;background:#152736;color:#fff;text-align:center;font-size:.9375rem">Test site. Use made-up details only. The live site is floravillas.co.za.</p>';

const respond = async (request, env, ctx) => {
  const url = new URL(request.url);
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const api = new Api(request, env, ctx);
    let res;
    try { res = await api.handle(); } catch (e) {
      if (e instanceof Fail) res = json(e.status, { error: e.message, ...e.extra });
      else if (/UNIQUE constraint/.test(e.message)) res = json(409, { error: 'Someone saved the same thing a moment ago. Reload the page and check.' });
      else {
        console.error('floravillas:', e.message, e.stack);
        res = json(500, { error: 'Something went wrong on our side. Please try again.' });
      }
    }
    for (const c of api.cookies) res.headers.append('Set-Cookie', c);
    return res;
  }
  if (url.protocol === 'http:' && !env.INSECURE_HTTP_FOR_TESTS) return Response.redirect(`https://${url.host}${url.pathname}${url.search}`, 301);
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n');
  if (url.pathname.startsWith('/.')) return new Response('Not found', { status: 404 });
  if (url.pathname === '/index.html') return Response.redirect(`${url.origin}/`, 301);
  if (url.pathname === '/') url.pathname = '/index.html';
  const res = await env.ASSETS.fetch(new Request(url, request));
  const page = new Response(res.body, res);
  page.headers.set('X-Robots-Tag', 'noindex, nofollow');
  page.headers.set('X-Frame-Options', 'SAMEORIGIN');
  page.headers.set('Strict-Transport-Security', 'max-age=15552000');
  page.headers.set('Permissions-Policy', 'geolocation=(), microphone=(), payment=(), usb=()');
  page.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  page.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!/text\/html/.test(page.headers.get('Content-Type') || '')) return page;
  return new HTMLRewriter().on('body', { element(e) { e.prepend(banner, { html: true }); } }).transform(page);
};
export default { fetch: respond };
