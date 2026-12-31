// Lays the site out as on Afrihost, in a temporary folder, and serves it with PHP.
// Uses a SQLite file, or an empty MySQL or MariaDB database named in FV_TEST_DB_HOST, _NAME, _USER and _PASS.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const KEY = 'test-setup-key-0123456789abcdef';

export const start = async (port = 8123) => {
  const root = new URL('../../', import.meta.url).pathname;
  const home = mkdtempSync(join(tmpdir(), 'fv-'));
  cpSync(join(root, 'dist'), join(home, 'public_html'), { recursive: true });
  cpSync(join(root, 'server'), join(home, 'floravillas-app'), { recursive: true });
  const env = process.env;
  const name = env.FV_TEST_DB_NAME;
  if (name && !/test/.test(name)) throw new Error('FV_TEST_DB_NAME must contain "test".');
  const php = (v) => `'${String(v).replace(/[\\']/g, '\\$&')}'`;
  const configure = () => {
    mkdirSync(join(home, 'floravillas-private'), { recursive: true });
    writeFileSync(join(home, 'floravillas-private/config.php'), `<?php return [${name ? `'db_host' => ${php(env.FV_TEST_DB_HOST || '127.0.0.1')}, 'db_name' => ${php(name)}, 'db_user' => ${php(env.FV_TEST_DB_USER || 'root')}, 'db_pass' => ${php(env.FV_TEST_DB_PASS || '')}` : "'sqlite' => true"}, 'setup_key' => ${php(KEY)}, 'insecure_http_for_tests' => true];`);
  };
  const child = spawn('php', ['-d', 'opcache.enable_cli=0', '-S', `127.0.0.1:${port}`, '-t', join(home, 'public_html'), join(root, 'tests/api/router.php')], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...env, PHP_CLI_SERVER_WORKERS: '6' } });
  // Show our own server errors, so that a failing test explains itself.
  child.stderr.on('data', (d) => { for (const l of String(d).split('\n')) if (l.includes('floravillas:')) console.error(l); });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${base}robots.txt`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  return { base, configure, folder: join(home, 'floravillas-private'), stop: () => { child.kill(); rmSync(home, { recursive: true, force: true }); } };
};

/** A browser-like visitor that keeps its own cookie. */
export const visitor = (base, from = '') => {
  let cookie = '';
  const call = async (path, body, { headers = {}, method } = {}) => {
    const res = await fetch(`${base}api/${path}`, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      headers: { ...(from && { 'CF-Connecting-IP': from }), ...(cookie && { cookie }), ...(body !== undefined && { 'Content-Type': 'application/json', 'X-FloraVillas': '1' }), ...headers },
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type');
    return { status: res.status, set, type, body: /json/.test(type) ? await res.json() : Buffer.from(await res.arrayBuffer()), cache: res.headers.get('cache-control') };
  };
  return { call, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
};
