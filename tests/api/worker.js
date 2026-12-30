// Runs the Cloudflare version on this machine with the real wrangler.jsonc and a local D1 database.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEY } from './server.js';

export const start = async (port = 8223) => {
  const cwd = new URL('../../', import.meta.url).pathname;
  const data = mkdtempSync(join(tmpdir(), 'fv-d1-'));
  const wrangler = join(cwd, 'node_modules/.bin/wrangler');
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  execFileSync(wrangler, ['d1', 'execute', 'floravillas-staging', '--local', '--persist-to', data, '--file', 'worker/schema.sql', '--yes'], { cwd, env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}/`;
  let child;
  const stop = () => new Promise((done) => { child.once('exit', done); child.kill('SIGTERM'); });
  const run = async (vars) => {
    child = spawn(wrangler, ['dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', data, '--show-interactive-dev-session=false', '--var', 'INSECURE_HTTP_FOR_TESTS:1', ...vars], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const out of [child.stdout, child.stderr]) out.on('data', (d) => { if (String(d).includes('floravillas:')) console.error(String(d)); });
    for (let i = 0; i < 150; i++) {
      try { if ((await fetch(`${base}robots.txt`)).ok) return; } catch { /* still starting */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('The test site did not start.');
  };
  await run([]);
  return {
    base,
    configure: async () => { await stop(); await run(['--var', `SETUP_KEY:${KEY}`]); },
    stop: async () => { await stop(); rmSync(data, { recursive: true, force: true }); },
  };
};
