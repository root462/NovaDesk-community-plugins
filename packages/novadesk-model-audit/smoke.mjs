import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, startService } from './service.js';

const python = process.env.NOVADESK_MODEL_AUDIT_PYTHON || join(ROOT, '.venv',
  ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
const tests = Bun.spawn([python, '-m', 'unittest', '-v', 'test_smoke'], {
  cwd: ROOT, stdout: 'inherit', stderr: 'inherit',
});
assert.equal(await tests.exited, 0, 'Python local-stub integration failed');

const root = await mkdtemp(join(tmpdir(), 'novadesk-audit-smoke-'));
let launches = 0;
const child = new EventEmitter();
child.kill = () => {};
const server = await startService({ root, port: 0, mode: 'no-scheduler',
  launch: async () => { launches++; return child; },
});
try {
  const url = `http://127.0.0.1:${server.port}`;
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  const token = html.match(/window\.__AUDIT_TOKEN__="([a-f0-9]+)"/)[1];
  const headers = { 'X-Audit-Token': token, 'Content-Type': 'application/json' };
  const state = await (await fetch(url + '/api/state', { headers })).json();
  assert.deepEqual(state.settings.modelPairs, []);
  assert.equal(state.settings.autoDisable, false);
  assert.equal(launches, 0);
  const saved = await fetch(url + '/api/settings', { method: 'POST', headers,
    body: JSON.stringify({ modelPairs: [{ model: 'candidate/example', reference: 'reference/example' }] }),
  });
  assert.equal(saved.status, 200);
  assert.equal((await fetch(url + '/api/run', { method: 'POST', headers })).status, 202);
  assert.equal(launches, 1);
  child.emit('exit', 0, null);
  console.log('Smoke passed: page, settings, manual-run stub, route checks and full local MMD run.');
} finally {
  server.stop();
  await rm(root, { recursive: true, force: true });
}
