import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('cli --selftest 退出码 0 且快照字段齐全', () => {
  const res = spawnSync(process.execPath, [path.join(root, 'src', 'cli.mjs'), '--selftest'], {
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.selftest, 'ok');
  const snap = out.snapshot;
  assert.equal(typeof snap.realtime.total, 'number');
  assert.equal(snap.realtime.estimated, true);
  assert.equal(typeof snap.avg5m, 'number');
  assert.equal(snap.today.tokens, 210000);
  assert.equal(snap.today.cost, 1.2345);
  assert.equal(snap.today.unpriced, 2);
  assert.equal(snap.today.cacheHit, 60000 / 170000);
  assert.equal(snap.cache7d, 250000 / 800000);
  assert.deepEqual(snap.concurrency, { running: 2, waiting: 1 });
  assert.equal(typeof snap.online, 'boolean');
  assert.equal(typeof snap.stale, 'boolean');
  assert.equal(snap.online, true);
  assert.equal(snap.stale, false);
});
