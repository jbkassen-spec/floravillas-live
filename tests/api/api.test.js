import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHmac, createPublicKey, verify } from 'node:crypto';
import { KEY, visitor } from './server.js';

// FV_TARGET=worker tests the Cloudflare version. Without it, the PHP version is tested.
const { start } = await import(process.env.FV_TARGET === 'worker' ? './worker.js' : './server.js');

let server, admin, slip;
const PASS = 'correct horse battery';
let from = ''; // the address that visitors come from
const fresh = () => visitor(server.base, from);
const thandi = { first_name: 'Thandi', last_name: 'Nkosi', unit: '130', relation: 'owner', email: 'Thandi@Example.com' };
/** Creates a person and signs them in with their own password. */
const resident = async (details) => {
  const s = (await admin.call('admin/people', details)).body.slips[0];
  const v = fresh();
  await v.call('login', { login: s.login, password: s.password });
  assert.equal((await v.call('password', { password: PASS })).status, 200);
  return { ...s, v };
};

/** What an authenticator app shows. Written separately from the server's own version. */
const appCode = (secret, shift = 0) => {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let big = 0n;
  for (const c of secret) big = big * 32n + BigInt(abc.indexOf(c));
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + shift));
  const h = createHmac('sha1', Buffer.from(big.toString(16).padStart(40, '0'), 'hex')).update(count).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
};
/** Turns on two-step sign-in, which admins need for everything else. */
const second = async (v, password = PASS) => {
  const { secret } = (await v.call('two-step/start', { current: password })).body;
  const r = await v.call('two-step/on', { code: appCode(secret) });
  assert.equal(r.status, 200);
  return { secret, ...r.body };
};

before(async () => { server = await start(); });
after(() => server.stop());

test('without a config file, accounts are closed and nothing leaks', async () => {
  const r = await fresh().call('me');
  assert.equal(r.status, 503);
  assert.match(r.body.error, /not open yet/);
  await server.configure();
});

test('setup needs the key and works only once', async () => {
  const me = { first_name: 'Office', last_name: 'Admin', email: 'office@example.com', password: PASS };
  assert.equal((await fresh().call('setup', { ...me, key: 'wrong' })).status, 403);
  const done = await fresh().call('setup', { ...me, key: KEY });
  assert.deepEqual([done.status, done.body.login], [200, 'office']);
  assert.equal((await fresh().call('setup', { ...me, first_name: 'Evil', email: 'e@example.com', key: KEY })).status, 403);
  admin = fresh();
  const r = await admin.call('login', { login: 'office', password: PASS });
  assert.equal(r.status, 200);
  assert.match(r.set, /HttpOnly/i);
  assert.match(r.set, /SameSite=Strict/i);
  assert.equal(r.cache, 'no-store');
  // Until two-step sign-in is on, an admin can do nothing else.
  assert.equal(r.body.user.needs_two_step, true);
  for (const path of ['admin/people', 'admin/overview', 'admin/log', 'bills', 'notices']) assert.equal((await admin.call(path)).status, 403, path);
  assert.equal((await admin.call('admin/people', thandi)).status, 403);
  await second(admin);
  assert.equal((await admin.call('me')).body.user.needs_two_step, false);
});

test('an admin creates a login, and the slip works once with a forced password change', async () => {
  const made = await admin.call('admin/people', thandi);
  slip = made.body.slips[0];
  assert.equal(slip.login, '130-thandi');
  assert.match(slip.password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  const v = fresh();
  const inn = await v.call('login', { login: ' 130-THANDI ', password: slip.password });
  assert.deepEqual([inn.status, inn.body.user.must_change], [200, true]);
  assert.equal((await v.call('details', { correct: true })).status, 403, 'nothing else works before the change');
  assert.equal((await v.call('password', { password: 'short' })).status, 422);
  assert.equal((await v.call('password', { password: slip.password })).status, 422, 'the temporary password cannot be kept');
  const old = v.cookie;
  assert.equal((await v.call('password', { password: PASS })).status, 200);
  assert.notEqual(v.cookie, old);
  const stolen = fresh(); stolen.cookie = old;
  assert.equal((await stolen.call('me')).status, 401, 'the old session is dead');
  assert.equal((await fresh().call('login', { login: slip.login, password: slip.password })).status, 401, 'the slip is used up');
  assert.equal((await fresh().call('login', { login: 'thandi@example.com', password: PASS })).status, 200, 'email works too');
});

test('replies never contain password hashes', async () => {
  const all = JSON.stringify([(await admin.call('admin/people')).body, (await admin.call('me')).body]);
  assert.ok(!/\$2y\$|\$argon|password_hash/.test(all));
});

test('residents and shareholders cannot use any admin request', async () => {
  const r = await resident({ first_name: 'Sipho', last_name: 'Dube', unit: '12', relation: 'tenant' });
  const s = await resident({ first_name: 'Share', last_name: 'Holder', role: 'shareholder' });
  assert.equal((await r.v.call('admin/people')).status, 403);
  assert.equal((await fresh().call('admin/people')).status, 401);
  for (const { v } of [r, s, { v: fresh() }]) {
    for (const [path, body] of [['admin/people', thandi], ['admin/import', { rows: [thandi] }], ['admin/people/1', { ...thandi, role: 'admin' }], ['admin/people/1/reset', {}], ['admin/people/1/active', { active: false }], ['admin/corrections/1', {}]]) {
      assert.ok([401, 403].includes((await v.call(path, body)).status), path);
    }
  }
});

test('requests from other websites are refused', async () => {
  const r = await admin.call('admin/people', { ...thandi, first_name: 'Forged' }, { headers: { 'X-FloraVillas': '' } });
  assert.equal(r.status, 403);
  assert.ok(!(await admin.call('admin/people')).body.people.some((p) => p.first_name === 'Forged'));
  assert.equal((await admin.call('me', undefined, { method: 'DELETE' })).status, 405);
});

test('bad details are refused with a clear reason', async () => {
  for (const [change, reason] of [[{ unit: '' }, /Unit number is missing/], [{ unit: 'abc' }, /must be a number/], [{ email: 'nope' }, /Email is not valid/], [{ first_name: ' ' }, /First name is missing/], [{ first_name: ['x'] }, /not valid/], [{ role: 'owner' }, /Access must be/], [{ first_name: 'New', email: 'thandi@example.com' }, /already belongs/], [{ email: '' }, /already has a login for unit 130/]]) {
    const r = await admin.call('admin/people', { ...thandi, ...change });
    assert.ok([409, 422].includes(r.status), JSON.stringify(change));
    assert.match(r.body.error, reason);
  }
  const quote = await admin.call('admin/people', { first_name: "O'Brien'; DROP TABLE users; --", last_name: '<b>x</b>', unit: '7' });
  assert.equal(quote.status, 200);
  assert.equal((await admin.call('admin/people')).status, 200);
});

test('importing is all or nothing', async () => {
  const before = (await admin.call('admin/people')).body.people.length;
  const bad = await admin.call('admin/import', { rows: [{ unit: '20', first_name: 'A', last_name: 'B' }, { unit: '21', first_name: '', last_name: 'C' }] });
  assert.deepEqual([bad.status, bad.body.lines[0].line], [422, 2]);
  assert.equal((await admin.call('admin/people')).body.people.length, before);
  assert.equal((await admin.call('admin/import', { rows: [{ unit: '22', first_name: 'A', last_name: 'B', role: 'admin' }] })).status, 422);
  const good = await admin.call('admin/import', { rows: [{ unit: '20', first_name: 'Ann', last_name: 'B' }, { unit: '20', first_name: 'Ann', last_name: 'C' }] });
  assert.deepEqual(good.body.slips.map((s) => s.login), ['20-ann', '20-ann2']);
});

test('a resident confirms or corrects details, and an admin edit asks them again', async () => {
  const r = await resident({ first_name: 'Lerato', last_name: 'Mokoena', unit: '45' });
  await r.v.call('details', { correct: false, note: 'My surname is spelled wrong' });
  const { corrections, people } = (await admin.call('admin/people')).body;
  const c = corrections.find((x) => x.first_name === 'Lerato');
  assert.match(c.note, /surname/);
  const p = people.find((x) => x.id === c.user_id);
  await r.v.call('details', { correct: true });
  assert.equal((await r.v.call('me')).body.user.details_confirmed, true);
  assert.equal((await admin.call(`admin/people/${p.id}`, { ...p, last_name: 'Mokwena' })).status, 200);
  assert.equal((await admin.call(`admin/corrections/${c.id}`, {})).status, 200);
  const me = (await r.v.call('me')).body.user;
  assert.deepEqual([me.last_name, me.details_confirmed], ['Mokwena', false]);
  assert.ok(!(await admin.call('admin/people')).body.corrections.some((x) => x.id === c.id));
});

test('switching off or resetting a login signs the person out at once', async () => {
  const r = await resident({ first_name: 'Pieter', last_name: 'Botha', unit: '60' });
  const { id } = (await admin.call('admin/people')).body.people.find((p) => p.login === r.login);
  await admin.call(`admin/people/${id}/active`, { active: false });
  assert.equal((await r.v.call('me')).status, 401);
  assert.equal((await fresh().call('login', { login: r.login, password: PASS })).status, 401);
  await admin.call(`admin/people/${id}/active`, { active: true });
  assert.equal((await r.v.call('login', { login: r.login, password: PASS })).status, 200);
  const again = await admin.call(`admin/people/${id}/reset`, {});
  assert.equal((await r.v.call('me')).status, 401);
  assert.equal((await fresh().call('login', { login: r.login, password: again.body.slips[0].password })).status, 200);
});

test('an admin cannot lock themselves out', async () => {
  const me = (await admin.call('admin/people')).body.people.find((p) => p.login === 'office');
  assert.equal((await admin.call(`admin/people/${me.id}`, { ...me, role: 'resident', unit: '1' })).status, 422);
  assert.equal((await admin.call(`admin/people/${me.id}/active`, { active: false })).status, 422);
  assert.equal((await admin.call(`admin/people/${me.id}/reset`, {})).status, 422);
});

test('unknown and known names get the same reply, in similar time', async () => {
  const time = async (login) => { const t = performance.now(); const r = await fresh().call('login', { login, password: 'wrong password' }); return [performance.now() - t, r.status, r.body.error]; };
  const known = await time('20-ann'), unknown = await time('nobody-here');
  assert.deepEqual(known.slice(1), unknown.slice(1));
  assert.ok(unknown[0] > known[0] / 3, `unknown ${unknown[0]} ms, known ${known[0]} ms`);
});

const send = (rows, more = {}) => admin.call('admin/bills', { title: 'Levy', period: '2026-12', due_on: '2027-01-07', rows, ...more });
const pdf = Buffer.from('%PDF-1.4 a test bill');
let anna, ben;

test('bills reach only the right person, with their PDF', async () => {
  anna = await resident({ first_name: 'Anna', last_name: 'Owner', unit: '201', relation: 'owner' });
  ben = await resident({ first_name: 'Ben', last_name: 'Tenant', unit: '201', relation: 'tenant' });
  const share = await resident({ first_name: 'Sue', last_name: 'Share', role: 'shareholder' });
  const both = await send([{ who: '201', amount: '1603' }]);
  assert.match(both.body.lines[0].error, /more than one person.*201-anna or 201-ben/);
  const sent = await send([{ who: '201-anna', amount: 'R 1 603,50' }, { who: '130', amount: '900' }]);
  assert.equal(sent.status, 200);
  const { id } = sent.body.sent[0];
  const mine = (await anna.v.call('bills')).body.bills;
  assert.deepEqual([mine.length, mine[0].cents, mine[0].paid, mine[0].has_file], [1, 160350, false, false]);
  assert.equal((await ben.v.call('bills')).body.bills.length, 0);
  assert.equal((await admin.call(`admin/bills/${id}/file`, Buffer.from('<script>'))).status, 422, 'only PDFs');
  assert.equal((await admin.call(`admin/bills/${id}/file`, Buffer.concat([pdf, Buffer.alloc(5 * 1024 * 1024)]))).status, 413);
  assert.equal((await admin.call(`admin/bills/${id}/file`, pdf)).status, 200);
  const got = await anna.v.call(`bills/${id}/file`);
  assert.deepEqual([got.status, got.type, got.body.equals(pdf)], [200, 'application/pdf', true]);
  assert.equal((await ben.v.call(`bills/${id}/file`)).status, 404, 'other people cannot open it');
  assert.equal((await share.v.call(`bills/${id}/file`)).status, 200, 'shareholders may see all finances');
  for (const path of ['admin/bills', 'admin/meters', 'admin/overview', 'admin/report', 'admin/portfolio?unit=130']) assert.equal((await anna.v.call(path)).status, 403, path);
  assert.equal((await fresh().call(`bills/${id}/file`)).status, 401);
  for (const v of [anna.v, share.v]) for (const [path, body] of [['admin/bills', {}], ['admin/readings', {}], [`admin/bills/${id}/file`, pdf], [`admin/bills/${id}/paid`, { paid: true }], [`admin/bills/${id}/withdraw`, {}], ['admin/readings/1/remove', {}]]) assert.equal((await v.call(path, body)).status, 403, path);
});

test('bills are never sent twice, and one bad line sends none', async () => {
  const twice = await send([{ who: '45', amount: '500' }, { who: '201-anna', amount: '1603.50' }]);
  assert.match(twice.body.lines[0].error, /already has "Levy" for 2026-12/);
  assert.equal((await send([{ who: '45', amount: '500' }, { who: '45', amount: '500' }])).status, 422, 'twice in one list');
  assert.ok(!(await admin.call('admin/bills?period=2026-12')).body.bills.some((b) => b.unit === '45'), 'unit 45 got nothing');
  for (const amount of ['1,603', '0', '-5', 'abc', '1603.5', '']) assert.equal((await send([{ who: '45', amount }])).status, 422, amount);
  assert.equal((await send([{ who: '999', amount: '1' }])).status, 422);
  assert.equal((await send([{ who: '45', amount: '1' }], { due_on: '2027-02-30' })).status, 422);
  assert.equal((await send([{ who: '45', amount: '1' }], { period: '2026-13' })).status, 422);
});

test('a bill can be marked as paid or withdrawn', async () => {
  const { id } = (await anna.v.call('bills')).body.bills[0];
  await admin.call(`admin/bills/${id}/paid`, { paid: true });
  assert.equal((await anna.v.call('bills')).body.bills[0].paid, true);
  await admin.call(`admin/bills/${id}/withdraw`, {});
  assert.equal((await anna.v.call('bills')).body.bills.length, 0);
  assert.equal((await anna.v.call(`bills/${id}/file`)).status, 404);
  assert.equal((await send([{ who: '201-anna', amount: '1700.00' }])).status, 200, 'a corrected bill can be sent');
});

const read = (read_on, rows, more = {}) => admin.call('admin/readings', { kind: 'electricity', read_on, rows, ...more });

test('meter readings are checked and usage is worked out', async () => {
  assert.match((await read('2026-10-01', [{ unit: '201', value: '100' }])).body.lines[0].error, /Tick the box/);
  assert.match((await read('2026-10-01', [{ unit: '888', value: '100' }], { new_meters: true })).body.lines[0].error, /No resident has unit 888/);
  assert.equal((await read('2026-10-01', [{ unit: '201', value: '100', number: 'E1' }], { new_meters: true })).status, 200);
  assert.equal((await read('2026-11-01', [{ unit: '201', value: '250.5' }])).status, 200);
  assert.equal((await read('2026-11-01', [{ unit: '201', value: '260' }])).status, 422, 'one reading a day');
  assert.match((await read('2026-12-01', [{ unit: '201', value: '25' }])).body.lines[0].error, /does not fit/);
  assert.match((await read('2026-12-01', [{ unit: '201', value: '300', number: 'E2' }])).body.lines[0].error, /has electricity meter E1, not E2/);
  assert.equal((await read('2099-01-01', [{ unit: '201', value: '300' }])).status, 422);
  const [m] = (await admin.call('admin/meters')).body.meters;
  assert.deepEqual([m.unit, m.readings[0].used, m.readings[1].used], ['201', '150.50', null]);
});

test('a new household sees only the last reading from before it arrived', async () => {
  const { meters } = (await ben.v.call('meters')).body;
  assert.deepEqual(meters[0].readings.map((r) => [r.read_on, r.used]), [['2026-11-01', null]]);
  assert.equal((await fresh().call('meters')).status, 401);
  // Ben moves away: he loses the meters of unit 201 but keeps his own account.
  const p = (await admin.call('admin/people')).body.people.find((x) => x.login === '201-ben');
  await admin.call(`admin/people/${p.id}`, { ...p, unit: '202' });
  assert.deepEqual((await ben.v.call('meters')).body.meters, []);
});

test('a replaced meter starts fresh, and the old one is not shown to later households', async () => {
  assert.equal((await read('2026-12-01', [{ unit: '201', value: '5', number: 'E2' }], { new_meters: true })).status, 200);
  const all = (await admin.call('admin/meters')).body.meters.filter((m) => m.unit === '201');
  assert.deepEqual(all.map((m) => [m.number, m.active]), [['E2', true], ['E1', false]]);
  assert.deepEqual((await anna.v.call('meters')).body.meters.map((m) => m.number), ['E2']);
});

/** A date and time in South Africa, some hours from now. */
const ahead = (hours) => { const d = new Date(Date.now() + (hours + 2) * 3600e3).toISOString(); return { move_on: d.slice(0, 10), start_at: d.slice(11, 16) }; };
const later = { move_on: ahead(24 * 6).move_on, start_at: '09:00' };
const form = { kind: 'out', ...later, phone: '082 000 0000', owner_name: 'Anna Owner', owner_phone: '083 000 0000', intercom: 'yes', vehicle_ok: true, rules_ok: true, signed_name: 'Anna Owner' };

test('the moving form enforces the body corporate rules', async () => {
  for (const [change, reason] of [
    [{ start_at: '07:59' }, /between 8am and 6pm/], [{ start_at: '18:00' }, /between 8am and 6pm/], [{ start_at: '9' }, /not valid/],
    [{ move_on: ahead(24).move_on, start_at: '08:00' }, /48 hours/], [{ move_on: '2020-01-01' }, /48 hours/], [{ move_on: '2099-01-01' }, /within the next year/],
    [{ vehicle_ok: false }, /weight and height/], [{ rules_ok: 'yes' }, /read the body corporate rules/], [{ signed_name: ' ' }, /full name is missing/],
    [{ owner_phone: '' }, /owner is missing/], [{ intercom: '' }, /Intercom app/], [{ kind: 'party' }, /Kind of move/],
  ]) {
    const r = await anna.v.call('moves', { ...form, ...change });
    assert.equal(r.status, 422, JSON.stringify(change));
    assert.match(r.body.error, reason);
  }
  assert.equal((await fresh().call('moves', form)).status, 401);
});

test('a move is sent once, for the sender\'s own unit, and only they and admins see it', async () => {
  const both = await Promise.all([1, 2, 3].map(() => anna.v.call('moves', { ...form, unit: '130', relation: 'tenant', status: 'approved' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409], 'three quick taps send one form');
  const [mine] = (await anna.v.call('moves')).body.moves;
  assert.deepEqual([mine.unit, mine.relation, mine.status], ['201', 'owner', 'waiting']);
  assert.deepEqual((await ben.v.call('moves')).body.moves, []);
  assert.equal((await ben.v.call(`moves/${mine.id}/cancel`, {})).status, 404);
  assert.equal((await ben.v.call('admin/moves')).status, 403);
  assert.equal((await anna.v.call(`admin/moves/${mine.id}/decide`, { approve: true })).status, 403, 'nobody approves their own move');
});

test('admins approve or decline, and a tenant needs the owner\'s agreement', async () => {
  const [a] = (await anna.v.call('moves')).body.moves;
  assert.equal((await admin.call(`admin/moves/${a.id}/decide`, { approve: false })).status, 422, 'declining needs a reason');
  assert.equal((await admin.call(`admin/moves/${a.id}/decide`, { approve: true })).status, 200);
  assert.equal((await anna.v.call('moves')).body.moves[0].status, 'approved');
  await anna.v.call(`moves/${a.id}/cancel`, {});
  assert.equal((await admin.call(`admin/moves/${a.id}/decide`, { approve: true })).status, 409, 'a cancelled move stays cancelled');
  const { id } = (await ben.v.call('moves', { ...form, kind: 'in', signed_name: 'Ben Tenant' })).body;
  assert.match((await admin.call(`admin/moves/${id}/decide`, { approve: true })).body.error, /owner has agreed/);
  assert.equal((await admin.call(`admin/moves/${id}/decide`, { approve: true, owner_agreed: true })).status, 200);
  await admin.call(`admin/moves/${id}/decide`, { approve: false, note: 'The gate is closed that day' });
  assert.deepEqual((await ben.v.call('moves')).body.moves.map((m) => [m.status, m.office_note]), [['declined', 'The gate is closed that day']]);
});

// The smallest valid JPEG.
const jpeg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const now = () => Math.floor(Date.now() / 1000);
const snap = (more) => admin.call('admin/meter-photo', { unit: '201', kind: 'water', value: '12.5', number: 'W1', new_meters: true, taken_at: now(), suggested: '12.6', photo: jpeg, ...more });

test('a meter photo is stored with its reading, date and owner', async () => {
  const unit = (await admin.call('admin/unit?unit=201')).body;
  assert.deepEqual(unit.people, [{ name: 'Anna Owner', relation: 'owner' }]);
  assert.deepEqual((await admin.call('admin/unit?unit=777')).body, { unit: '777', known: false, people: [], meters: [] });
  for (const [bad, reason] of [[{ photo: '' }, /photo is missing/], [{ photo: Buffer.from('<?php echo 1;').toString('base64') }, /could not be read/], [{ taken_at: now() + 86400 }, /time of the photo/], [{ taken_at: '1' }, /time of the photo/], [{ unit: '777' }, /No resident has unit 777/], [{ value: 'x' }, /not a number/], [{ new_meters: false }, /Tick the box/]]) {
    const r = await snap(bad);
    assert.equal(r.status, 422, JSON.stringify(bad).slice(0, 60));
    assert.match(r.body.error, reason);
  }
  const saved = await snap();
  assert.equal(saved.status, 200);
  const { meters, progress } = (await admin.call('admin/meters')).body;
  const [r] = meters.find((m) => m.unit === '201' && m.kind === 'water').readings;
  assert.deepEqual([r.value, r.suggested, r.owner, r.photo], ['12.50', '12.6', 'Anna Owner', true]);
  assert.ok(!progress.water.includes('201') && progress.water.includes('130'), 'the dashboard shows who is left');
  const [mine] = (await anna.v.call('meters')).body.meters.filter((m) => m.kind === 'water');
  assert.deepEqual([mine.readings[0].photo, 'owner' in mine.readings[0]], [true, false]);
  const got = await anna.v.call(`photos/${saved.body.id}`);
  assert.deepEqual([got.status, got.type, got.body.toString('base64')], [200, 'image/jpeg', jpeg]);
  for (const v of [ben.v, fresh()]) assert.ok([401, 404].includes((await v.call(`photos/${saved.body.id}`)).status), 'other units cannot open it');
  for (const path of ['admin/unit?unit=201', 'admin/meter-photo']) assert.equal((await anna.v.call(path, path.includes('photo') ? {} : undefined)).status, 403);
  await admin.call(`admin/readings/${saved.body.id}/remove`, {});
  assert.equal((await admin.call(`photos/${saved.body.id}`)).status, 404, 'removing the reading removes the photo');
});

test('the meter reader can read meters and nothing else', async () => {
  const chad = await resident({ first_name: 'Chad', last_name: 'Reader', role: 'reader' });
  const unit = (await chad.v.call('admin/unit?unit=201')).body;
  assert.deepEqual([unit.known, unit.people], [true, []], 'he does not see who lives there');
  const saved = await chad.v.call('admin/meter-photo', { unit: '201', kind: 'water', value: '20', number: 'W2', new_meters: true, taken_at: now(), photo: jpeg });
  assert.equal(saved.status, 200);
  assert.equal((await chad.v.call(`photos/${saved.body.id}`)).status, 200);
  const list = await chad.v.call('admin/meters');
  assert.ok(list.status === 200 && !JSON.stringify(list.body).includes('Anna'), 'no names in the list');
  for (const [path, body] of [['admin/people'], ['admin/bills'], ['admin/overview'], ['admin/portfolio?unit=201'], ['admin/moves'], ['admin/report'], ['admin/report/csv'], ['admin/readings', {}], ['admin/people', thandi], [`admin/readings/${saved.body.id}/remove`, {}]]) assert.equal((await chad.v.call(path, body)).status, 403, path);
});

test('shareholders see every portfolio and all finances, without contact details, and change nothing', async () => {
  const s = await resident({ first_name: 'Portia', last_name: 'Folio', role: 'shareholder' });
  const { body } = await s.v.call('admin/overview');
  assert.equal(body.units_total, 132);
  const u201 = body.units.find((u) => u.unit === '201');
  assert.deepEqual([u201.people[0].name, u201.unpaid], ['Anna Owner', 170000]);
  assert.ok(body.unpaid >= 170000 && body.months.some((m) => m.period === '2026-12' && m.billed >= 170000));
  const folio = await s.v.call('admin/portfolio?unit=201');
  assert.deepEqual([folio.status, folio.body.bills[0].cents, folio.body.meters.length > 0, folio.body.moves.length > 0], [200, 170000, true, true]);
  for (const path of ['admin/people', 'admin/portfolio?unit=130', 'admin/moves', 'admin/bills']) {
    const r = await s.v.call(path);
    assert.equal(r.status, 200, path);
    assert.ok(!/@example\.com|08[23] 000 0000|"login"/.test(JSON.stringify(r.body)), `${path} has no contact details`);
  }
  assert.ok(/thandi@example\.com/.test(JSON.stringify((await admin.call('admin/portfolio?unit=130')).body)), 'admins do see them');
  const { id } = folio.body.bills[0];
  for (const [path, body2] of [[`admin/bills/${id}/paid`, { paid: true }], [`admin/bills/${id}/withdraw`, {}], ['admin/bills', {}], ['admin/meter-photo', {}], ['admin/moves/1/decide', { approve: true }], ['admin/people', thandi], ['admin/report/csv']]) assert.equal((await s.v.call(path, body2)).status, 403, path);
});

test('the monthly report works out what each unit used between rounds', async () => {
  await resident({ first_name: '=SUM(A1)', last_name: 'Rita', unit: '301' });
  const at = (read_on, value, more) => admin.call('admin/readings', { kind: 'electricity', read_on, rows: [{ unit: '301', value, ...more }], new_meters: true });
  for (const [on, value] of [['2026-07-22', '1000'], ['2026-08-22', '1100'], ['2026-09-24', '1500.5']]) assert.equal((await at(on, value)).status, 200);
  const line = async (month) => (await admin.call(`admin/report?month=${month}`)).body.rows.find((r) => r.unit === '301').electricity;
  assert.deepEqual(await line('2026-08'), { previous: '1000.00', current: '1100.00', read_on: '2026-08-22', used: '100.00', note: '' });
  assert.deepEqual(await line('2026-09'), { previous: '1100.00', current: '1500.50', read_on: '2026-09-24', used: '400.50', note: 'More than double the last round' });
  assert.equal((await line('2026-07')).note, 'New meter or first reading');
  assert.deepEqual([(await line('2026-10')).used, (await line('2026-10')).note], [null, 'Not read']);
  // A meter is replaced: the use on both meters counts.
  await at('2026-10-10', '1510.5');
  await at('2026-10-10', '3', { number: 'NEW' });
  await at('2026-10-22', '23');
  const oct = await line('2026-10');
  assert.deepEqual([oct.current, oct.used], ['23.00', '20.00']);
  assert.equal((await line('2026-09')).used, '410.50', 'the last reading of the old meter closes its round');
  const csv = await admin.call('admin/report/csv?month=2026-09');
  assert.match(csv.type, /text\/csv/);
  const row = csv.body.toString().split('\r\n').find((l) => l.startsWith('"301"'));
  assert.ok(row.startsWith(`"301","'=SUM(A1) Rita",`) && row.includes('"410.50","2026-10-10"'), row); // a name cannot run as a formula
});

const flat = { deal: 'rent', price: 'R 6 500', deposit: '7500', available_on: '2027-02-01', floor: 'First floor', size: '80', parking: 'One carport', about: 'Bright, with a balcony.', contact_name: 'Olive', contact_phone: '082 000 0000', agreed: true };

test('an owner lists their own unit, and only an approved listing is public', async () => {
  const olive = await resident({ first_name: 'Olive', last_name: 'Owner', unit: '88', relation: 'owner' });
  const tom = await resident({ first_name: 'Tom', last_name: 'Tenant', unit: '89', relation: 'tenant' });
  const open = async () => (await fresh().call('listings')).body.listings;
  assert.equal((await tom.v.call('listings', flat)).status, 403, 'tenants cannot list');
  assert.equal((await fresh().call('listings', flat)).status, 401);
  for (const [bad, reason] of [[{ agreed: false }, /Confirm/], [{ price: '65.50' }, /whole amount/], [{ price: '' }, /missing/], [{ contact_phone: 'call me' }, /not valid/], [{ url: 'javascript:alert(1)' }, /https/], [{ url: 'http://x.co.za' }, /https/], [{ floor: 'roof' }, /Floor/], [{ size: '5' }, /Size/], [{ deal: 'swap' }, /sale or rent/], [{ available_on: '2027-02-31' }, /valid date/]]) {
    const r = await olive.v.call('listings', { ...flat, ...bad });
    assert.equal(r.status, 422, JSON.stringify(bad));
    assert.match(r.body.error, reason);
  }
  const { id } = (await olive.v.call('listings', { ...flat, unit: '1' })).body;
  assert.equal((await olive.v.call('listings', flat)).status, 409, 'one listing of each kind');
  const pic = (await olive.v.call(`listings/${id}/photo`, { photo: jpeg })).body.id;
  assert.equal((await olive.v.call(`listings/${id}/photo`, { photo: Buffer.from('<?php').toString('base64') })).status, 422);
  const located = Buffer.concat([Buffer.from(jpeg, 'base64').subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 10]), Buffer.from('Exif\0\0xx'), Buffer.from(jpeg, 'base64').subarray(2)]);
  assert.match((await olive.v.call(`listings/${id}/photo`, { photo: located.toString('base64') })).body.error, /where it was taken/);
  const [mine] = (await olive.v.call('listings/mine')).body.listings;
  assert.deepEqual([mine.unit, mine.price, mine.deposit, mine.size, mine.status, mine.photos], ['88', 6500, 7500, 80, 'waiting', [pic]], 'the unit comes from our records');
  assert.deepEqual(await open(), []);
  assert.equal((await fresh().call(`listing-photos/${pic}`)).status, 404, 'its photos are private too');
  assert.equal((await olive.v.call(`listing-photos/${pic}`)).status, 200);
  assert.equal((await tom.v.call(`listing-photos/${pic}`)).status, 404);
  assert.equal((await olive.v.call(`admin/listings/${id}/decide`, { approve: true })).status, 403, 'owners cannot approve');

  const [seen] = (await admin.call('admin/listings')).body.listings;
  assert.deepEqual([seen.id, seen.by, seen.by_kind], [id, 'Olive Owner', 'owner of unit 88']);
  assert.equal((await admin.call(`admin/listings/${id}/decide`, { approve: false })).status, 422, 'a refusal needs a reason');
  assert.equal((await admin.call(`admin/listings/${id}/decide`, { approve: true })).status, 200);
  const [live] = await open();
  assert.deepEqual([live.id, live.contact_phone, live.floor], [id, '082 000 0000', 'first floor']);
  for (const secret of ['user_id', 'status', 'office_note', 'by', 'created_at']) assert.ok(!(secret in live), secret);
  const got = await fresh().call(`listing-photos/${pic}`);
  assert.deepEqual([got.status, got.type, got.body.toString('base64')], [200, 'image/jpeg', jpeg]);

  assert.equal((await olive.v.call(`listings/${id}`, { ...flat, price: '6000' })).status, 200);
  assert.deepEqual(await open(), [], 'a change waits for approval again');
  assert.equal((await olive.v.call(`listings/${id}/renew`, {})).status, 409);
  await admin.call(`admin/listings/${id}/decide`, { approve: true });
  assert.equal((await open())[0].price, 6000);
  assert.match((await olive.v.call(`listings/${id}/renew`, {})).body.expires_on, /^20\d\d-\d\d-\d\d$/);
  for (let i = 0; i < 7; i++) assert.equal((await olive.v.call(`listings/${id}/photo`, { photo: jpeg })).status, 200);
  assert.equal((await olive.v.call(`listings/${id}/photo`, { photo: jpeg })).status, 422, 'at most eight photos');
  for (const path of [`listings/${id}`, `listings/${id}/remove`, `listings/${id}/photo`]) assert.equal((await tom.v.call(path, { ...flat, photo: jpeg })).status, 403, path);
  assert.equal((await olive.v.call(`listings/${id}/remove`, {})).status, 200);
  assert.equal((await admin.call(`listing-photos/${pic}`)).status, 404, 'removing the listing removes its photos');
});

test('an agency lists any unit, sees only its own listings, and nothing about residents', async () => {
  const agency = await resident({ first_name: 'Prop', last_name: 'Agency', role: 'agent' });
  const other = await resident({ first_name: 'Rival', last_name: 'Agency', role: 'agent' });
  assert.equal((await agency.v.call('listings', flat)).status, 422, 'an agency must name the unit');
  const { id } = (await agency.v.call('listings', { ...flat, deal: 'sale', price: '550000', levies: '1603', unit: '12' })).body;
  const [mine] = (await agency.v.call('listings/mine')).body.listings;
  assert.deepEqual([mine.unit, mine.price, mine.levies, mine.deposit, mine.status], ['12', 550000, 1603, null, 'waiting']);
  assert.deepEqual((await other.v.call('listings/mine')).body.listings, []);
  for (const path of [`listings/${id}`, `listings/${id}/remove`, `listings/${id}/renew`]) assert.equal((await other.v.call(path, { ...flat, unit: '12' })).status, 404, path);
  for (const path of ['admin/people', 'admin/bills', 'admin/meters', 'admin/overview', 'admin/moves', 'admin/report', 'admin/listings', 'admin/portfolio?unit=201', 'admin/unit?unit=201']) assert.equal((await agency.v.call(path)).status, 403, path);
  assert.deepEqual([(await agency.v.call('bills')).body.bills, (await agency.v.call('meters')).body.meters], [[], []]);
  await admin.call(`admin/listings/${id}/decide`, { approve: true });
  const person = (await admin.call('admin/people')).body.people.find((p) => p.login === agency.login);
  await admin.call(`admin/people/${person.id}/active`, { active: false });
  assert.deepEqual((await fresh().call('listings')).body.listings, [], 'switching off the login takes its listings off the website');
  const own = (await admin.call('listings', { ...flat, unit: '45' })).body.id;
  assert.equal((await fresh().call('listings')).body.listings[0].id, own, 'an admin needs no approval');
});

test('a new bill leaves a notice and taps the phone, without any text in the tap', async () => {
  const taps = [];
  let gone = false;
  const phones = createServer((req, res) => { let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => { taps.push({ url: req.url, auth: req.headers.authorization, ttl: req.headers.ttl, body }); res.writeHead(gone ? 410 : 201).end(); }); });
  await new Promise((r) => phones.listen(0, '127.0.0.1', r));
  const address = `http://127.0.0.1:${phones.address().port}/phone-one`;
  const until = async (n) => { for (let i = 0; i < 50 && taps.length < n; i++) await new Promise((r) => setTimeout(r, 100)); };
  try {
    const nia = await resident({ first_name: 'Nia', last_name: 'Notice', unit: '77', relation: 'owner' });
    assert.equal((await fresh().call('push/key')).status, 401);
    const { key } = (await nia.v.call('push/key')).body;
    assert.match(key, /^[\w-]{87}$/);
    assert.equal((await admin.call('push/key')).body.key, key, 'one key for the site');
    // Addresses that are not a browser's push service would let someone aim this server at other machines.
    for (const bad of ['http://169.254.169.254/latest', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com@evil.example/x', 'https://evil.example/fcm.googleapis.com/', 'https://localhost/x', 'file:///etc/passwd', 'https://fcm.googleapis.com/a b', '', 7]) {
      assert.equal((await nia.v.call('push/subscribe', { address: bad })).status, 422, String(bad));
    }
    assert.equal((await nia.v.call('push/subscribe', { address })).status, 200);
    assert.equal((await admin.call('admin/bills', { title: 'Levy', period: '2027-02', due_on: '2027-03-07', rows: [{ who: '77', amount: '1603' }] })).status, 200);
    await until(1);
    assert.deepEqual([taps[0].url, taps[0].body, taps[0].ttl], ['/phone-one', '', '86400']);
    const [, token, sent] = taps[0].auth.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(sent, key);
    const [head, claim, signature] = token.split('.');
    const raw = Buffer.from(key, 'base64url');
    const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
    assert.ok(verify('sha256', Buffer.from(`${head}.${claim}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')), 'the signature is right');
    const said = JSON.parse(Buffer.from(claim, 'base64url'));
    assert.deepEqual([said.aud, said.exp > now(), said.exp < now() + 86400], [new URL(address).origin, true, true]);

    const { notices } = (await nia.v.call('notices')).body;
    assert.deepEqual([notices[0].title, notices[0].body, notices[0].seen], ['A new bill is ready', 'Levy for February 2027.', false]);
    assert.ok(!(await anna.v.call('notices')).body.notices.some((n) => /February 2027/.test(n.body)), 'nobody else gets it');
    await nia.v.call('notices/seen', {});
    assert.ok((await nia.v.call('notices')).body.notices[0].seen);

    gone = true; // the app was removed from the phone
    assert.deepEqual((await admin.call('admin/messages', { to: 'unit', unit: '77', title: 'Water off', body: 'Tomorrow from 9am.' })).body, { sent: 1 });
    await until(2);
    await new Promise((r) => setTimeout(r, 400));
    await admin.call('admin/messages', { to: 'unit', unit: '77', title: 'Water on', body: 'Thank you.' });
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(taps.length, 2, 'a phone that is gone is not tapped again');
  } finally { phones.close(); }
});

test('only an admin can message people, and the same message goes out once', async () => {
  const message = { to: 'owners', title: 'Meeting', body: 'On Saturday at 10am, at the lapa.' };
  for (const v of [anna.v, fresh()]) assert.ok([401, 403].includes((await v.call('admin/messages', message)).status));
  assert.equal((await admin.call('admin/messages', { ...message, to: 'the world' })).status, 422);
  assert.equal((await admin.call('admin/messages', { ...message, to: 'unit', unit: '999' })).status, 422);
  const both = await Promise.all([1, 2, 3].map(() => admin.call('admin/messages', message)));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409], 'tapping three times sends it once');
  assert.equal((await admin.call('admin/messages')).body.messages[0].audience, 'owners');
  assert.ok((await anna.v.call('notices')).body.notices.some((n) => n.title === 'Meeting'));
});

test('attack texts are only text, and doors that should be shut are shut', async () => {
  const nasty = ["' OR '1'='1", "'; DROP TABLE users; --", '" OR 1=1 --', '<script>alert(1)</script>', '../../etc/passwd', '%00', '{{7*7}}'];
  for (const text of nasty) {
    assert.equal((await fresh().call('login', { login: text, password: text })).status, 401, text);
    assert.equal((await anna.v.call('details', { correct: false, note: text })).status === 500, false, text);
    assert.equal((await admin.call(`admin/portfolio?unit=${encodeURIComponent(text)}`)).status, 422, text);
    assert.ok([200, 422].includes((await admin.call(`admin/bills?period=${encodeURIComponent(text)}`)).status), text);
  }
  assert.ok((await admin.call('admin/people')).body.people.length > 5, 'the tables are still there');
  for (const body of [{ login: { $ne: null }, password: 'x' }, { login: ['a'], password: 'x' }, { login: 'a'.repeat(5000), password: 'x' }]) assert.ok([401, 422].includes((await fresh().call('login', body)).status));
  // Another website cannot act for a signed-in person: it cannot send our header.
  assert.equal((await admin.call('admin/messages', { to: 'everyone', title: 'x', body: 'x' }, { headers: { 'X-FloraVillas': '0' } })).status, 403);
  for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal((await admin.call('me', {}, { method })).status, 405, method);
  // Nobody can give themselves more access, whatever the page sends.
  await anna.v.call('details', { correct: true, role: 'admin' });
  await anna.v.call('password', { current: PASS, password: 'another good password', role: 'admin' });
  assert.equal((await anna.v.call('me')).body.user.role, 'resident');
  const everything = JSON.stringify((await admin.call('admin/people')).body);
  for (const secret of ['password_hash', '$2y$', 'token_hash', 'setup']) assert.ok(!everything.includes(secret), secret);
});

test('tapping quickly saves once, and a flood is stopped', async () => {
  const bill = { title: 'Water', period: '2027-02', due_on: '2027-03-07', rows: [{ who: '77', amount: '99' }] };
  const taps = await Promise.all([1, 2, 3, 4].map(() => admin.call('admin/bills', bill)));
  assert.equal(taps.filter((r) => r.status === 200).length, 1);
  assert.equal((await admin.call('admin/bills?period=2027-02')).body.bills.filter((b) => b.title === 'Water').length, 1);
  const flo = await resident({ first_name: 'Flo', last_name: 'Flood', unit: '78', relation: 'owner' });
  const flood = [];
  for (let i = 0; i < 10; i++) flood.push(...await Promise.all(Array.from({ length: 20 }, () => flo.v.call('notices/seen', {}))));
  assert.ok(flood.some((r) => r.status === 429), 'the flood is stopped');
  assert.ok(flood.every((r) => [200, 429].includes(r.status)), 'without errors');
  assert.equal((await admin.call('notices/seen', {})).status, 200, 'others carry on');
});

test('each kind of login is signed out after its own time without activity', async () => {
  const later = (s) => ({ headers: { 'X-Test-Later': String(s) } });
  const seat = async (role, extra = {}) => (await resident({ first_name: 'Idle', last_name: `Role ${role}`, role, ...extra })).v;
  for (const [role, minutes] of [['reader', 120], ['shareholder', 60], ['agent', 60], ['resident', 2880]]) {
    const v = await seat(role, role === 'resident' ? { unit: '79', relation: 'owner' } : {});
    const { left } = (await v.call('me')).body;
    assert.ok(left > minutes * 60 - 20 && left <= minutes * 60, `${role}: ${left}`);
    assert.equal((await v.call('me?quiet=1', undefined, later(minutes * 60 - 60))).status, 200, role);
    assert.equal((await v.call('me?quiet=1', undefined, later(minutes * 60 + 5))).status, 401, role);
    assert.equal((await v.call('me')).status, 401, `${role} stays signed out`);
  }
  const { left } = (await admin.call('me')).body;
  assert.ok(left > 1765 && left <= 1800, `admin: ${left}`); // activity is saved every 30 seconds
});


test('two-step sign-in needs the code, and each code works once', async () => {
  from = '192.0.2.1';
  const p = await resident({ first_name: 'Two', last_name: 'Step', unit: '80', relation: 'owner' });
  assert.equal((await fresh().call('two-step/start', { current: PASS })).status, 401);
  assert.equal((await p.v.call('two-step/start', { current: 'wrong password' })).status, 422);
  const { secret, link } = (await p.v.call('two-step/start', { current: PASS })).body;
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.ok(link.startsWith('otpauth://totp/Flora%20Villas') && link.includes(secret));
  // Not on until a code proves that the app works.
  assert.ok((await fresh().call('login', { login: p.login, password: PASS })).body.user);
  assert.equal((await p.v.call('two-step/on', { code: 'abcdef' })).status, 422);
  const other = fresh();
  await other.call('login', { login: p.login, password: PASS });
  const { codes } = (await p.v.call('two-step/on', { code: appCode(secret, -1) })).body;
  assert.equal(new Set(codes).size, 8);
  assert.equal((await p.v.call('me')).body.user.two_step, true);
  assert.equal((await other.call('me')).status, 401, 'other devices must sign in again');
  assert.equal((await p.v.call('two-step/start', { current: PASS })).status, 409, 'the key cannot be replaced while it is on');

  const v = fresh();
  const first = await v.call('login', { login: p.login, password: PASS });
  assert.deepEqual([first.status, first.body.user, first.set], [200, undefined, null], 'the password alone gives nothing');
  assert.equal((await v.call('me')).status, 401);
  const { ticket } = first.body;
  assert.equal((await v.call('login/code', { ticket: 'x', code: appCode(secret) })).status, 401);
  assert.equal((await v.call('login/code', { ticket, code: appCode(secret, 5) })).status, 422, 'a code from another time');
  assert.equal((await v.call('login/code', { ticket, code: appCode(secret) })).status, 200);
  assert.equal((await v.call('me')).status, 200);
  assert.equal((await v.call('login/code', { ticket, code: codes[0] })).status, 401, 'the ticket is used up');

  const enter = async (code) => { const w = fresh(); const t = (await w.call('login', { login: p.login, password: PASS })).body.ticket; return (await w.call('login/code', { ticket: t, code })).status; };
  assert.equal(await enter(appCode(secret)), 422, 'the same code does not work twice');
  assert.equal(await enter(codes[0].toUpperCase()), 200, 'a recovery code works');
  assert.equal(await enter(codes[0]), 422, 'but only once');

  // Guessing codes is stopped, even with a new ticket each time.
  const guesses = [];
  for (let i = 0; i < 9; i++) guesses.push(await enter('000000'));
  assert.equal(guesses.at(-1), 429);

  const { people } = (await admin.call('admin/people')).body;
  const id = people.find((x) => x.login === p.login).id;
  assert.ok(people.find((x) => x.id === id).two_step);
  assert.equal((await p.v.call(`admin/people/${id}/two-step-off`, {})).status, 403);
  assert.ok(!JSON.stringify(people).includes(secret));
  assert.equal((await admin.call(`admin/people/${id}/two-step-off`, {})).status, 200);
  assert.ok((await fresh().call('login', { login: p.login, password: PASS })).body.user, 'the office can help someone who lost a phone');
});

test('a person can turn two-step sign-in off, with password and code', async () => {
  from = '192.0.2.2';
  const p = await resident({ first_name: 'Off', last_name: 'Again', unit: '81', relation: 'owner' });
  const { secret } = (await p.v.call('two-step/start', { current: PASS })).body;
  const { codes } = (await p.v.call('two-step/on', { code: appCode(secret) })).body;
  assert.equal((await p.v.call('two-step/off', { current: 'nope', code: codes[0] })).status, 422);
  assert.equal((await p.v.call('two-step/off', { current: PASS, code: '000000' })).status, 422);
  assert.equal((await p.v.call('two-step/off', { current: PASS, code: codes[0] })).status, 200);
  assert.ok((await fresh().call('login', { login: p.login, password: PASS })).body.user);
});

test('the hosting owner can reset two-step sign-in with a file, once, and only with the password', { skip: process.env.FV_TARGET === 'worker' && 'the test site has no files' }, async () => {
  from = '192.0.2.8';
  const file = `${server.folder}/reset-two-step.txt`;
  const p = await resident({ first_name: 'Locked', last_name: 'Out', role: 'admin' });
  await second(p.v);
  const enter = async (password = PASS) => (await fresh().call('login', { login: p.login, password })).body;
  assert.ok((await enter()).ticket);
  writeFileSync(file, 'someone-else');
  assert.ok((await enter()).ticket, 'the file is for another login');
  writeFileSync(file, `${p.login.toUpperCase()}\r\n`);
  assert.match((await enter('wrong password')).error, /not right/);
  assert.ok(existsSync(file), 'a wrong password does not use it up');
  const { user } = await enter();
  assert.equal(user.needs_two_step, true, 'an admin must set it up again');
  assert.ok(!existsSync(file), 'the file is gone');
  await second(p.v = await (async () => { const v = fresh(); await v.call('login', { login: p.login, password: PASS }); return v; })());
  assert.ok((await enter()).ticket, 'and it does not work twice');
  assert.ok((await admin.call('admin/log')).body.log.some((r) => r.action === 'two_step_reset' && r.about === 'Locked Out'));
});

test('anyone can ask about a unit, only admins see it, and robots and floods are stopped', async () => {
  from = '192.0.2.50';
  const ask = { about: 'Unit 130, R 550 000', name: 'Zanele Buyer', phone: '082 111 2222', message: 'When can I see it? <b>x</b>' };
  const v = fresh();
  assert.equal((await v.call('enquiries', { ...ask, phone: 'call me' })).status, 422);
  assert.equal((await v.call('enquiries', { ...ask, name: '' })).status, 422);
  assert.equal((await v.call('enquiries', { ...ask, website: 'https://spam.example' })).status, 200, 'a robot learns nothing');
  assert.equal((await v.call('enquiries', ask, { headers: { 'X-FloraVillas': '0' } })).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await v.call('enquiries', ask)).status, 200);
  assert.equal((await v.call('admin/enquiries')).status, 401);
  assert.equal((await anna.v.call('admin/enquiries')).status, 403);
  const { enquiries } = (await admin.call('admin/enquiries')).body;
  assert.equal(enquiries.length, 1, 'a second tap does not send it twice');
  assert.deepEqual([enquiries[0].name, enquiries[0].message, enquiries[0].done_at, 'ip' in enquiries[0]], ['Zanele Buyer', ask.message, null, false]);
  assert.ok((await admin.call('notices')).body.notices.some((n) => n.title === 'Someone asked about a unit' && !n.body.includes('Zanele')));
  await admin.call(`admin/enquiries/${enquiries[0].id}/done`, {});
  assert.ok((await admin.call('admin/enquiries')).body.enquiries[0].done_at);
  const more = [];
  for (let i = 0; i < 6; i++) more.push((await v.call('enquiries', { ...ask, phone: `082 111 33${i}0` })).status);
  assert.deepEqual(more, [200, 200, 200, 200, 429, 429]);
});

test('the activity log shows sign-ins, failures and who looked at what', async () => {
  from = '192.0.2.9';
  const p = await resident({ first_name: 'Logged', last_name: 'Person', unit: '82', relation: 'owner' });
  const typed = 'my-secret-typed-in-the-wrong-box';
  await fresh().call('login', { login: typed, password: 'x' });
  await fresh().call('login', { login: p.login, password: 'wrong password' });
  await admin.call('admin/portfolio?unit=82');
  await admin.call('admin/portfolio?unit=82');
  assert.equal((await p.v.call('admin/log')).status, 403);
  await p.v.call('logout', {});
  const { log } = (await admin.call('admin/log')).body;
  const has = (action, about) => log.some((r) => r.action === action && (r.about === about || r.by === about));
  assert.ok(has('signed_in', 'Logged Person'));
  assert.ok(has('sign_in_failed', 'Logged Person'));
  assert.ok(has('signed_out', 'Logged Person'));
  assert.ok(log.some((r) => r.detail === 'from 192.0.2.9'));
  assert.equal(log.filter((r) => r.action === 'viewed' && r.detail === 'everything about unit 82').length, 1, 'once an hour');
  assert.ok(!JSON.stringify(log).includes(typed), 'what was typed is not kept');
});

test('after 30 wrong tries in a day, a login waits until tomorrow or for the office', async () => {
  const p = await resident({ first_name: 'Slow', last_name: 'Guesses', unit: '83', relation: 'owner' });
  for (let i = 0; i < 32; i += 8) {
    from = `192.0.2.${20 + i}`;
    await Promise.all(Array.from({ length: 8 }, () => fresh().call('login', { login: p.login, password: 'wrong password' })));
  }
  assert.match((await fresh().call('login', { login: p.login, password: PASS })).body.error, /today/);
  const id = (await admin.call('admin/people')).body.people.find((x) => x.login === p.login).id;
  const slip2 = (await admin.call(`admin/people/${id}/reset`, {})).body.slips[0];
  assert.equal((await fresh().call('login', { login: p.login, password: slip2.password })).status, 200, 'the office can help');
});

test('guessing is blocked, even with many tries at once', async () => {
  from = '192.0.2.3';
  const r = await resident({ first_name: 'Guess', last_name: 'Target', unit: '99' });
  const tries = await Promise.all(Array.from({ length: 20 }, () => fresh().call('login', { login: r.login, password: 'wrong password' })));
  assert.ok(tries.filter((t) => t.status === 401).length <= 8, 'at most 8 guesses are checked');
  assert.equal((await fresh().call('login', { login: r.login, password: PASS })).status, 429);
});

test('signing out ends the session on the server', async () => {
  const old = admin.cookie;
  await admin.call('logout', {});
  const v = fresh(); v.cookie = old;
  assert.equal((await v.call('me')).status, 401);
});
