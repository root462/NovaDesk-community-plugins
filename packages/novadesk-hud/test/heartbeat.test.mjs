import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeHeartbeat } from '../src/heartbeat.mjs';

test('writeHeartbeat 创建目录并原子写入 alive', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-hud-hb-')), 'userData');
  writeHeartbeat(dir, { pid: 123, ts: 456, version: '0.1.0', quitByUser: false });
  const raw = fs.readFileSync(path.join(dir, 'alive'), 'utf8');
  assert.deepEqual(JSON.parse(raw), { pid: 123, ts: 456, version: '0.1.0', quitByUser: false });
  assert.equal(fs.existsSync(path.join(dir, `alive.${process.pid}.tmp`)), false);
});

test('writeHeartbeat 可写入 quitByUser:true', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-hud-hb-'));
  writeHeartbeat(dir, { pid: 1, ts: 2, version: '0.1.0', quitByUser: true });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'alive'), 'utf8'));
  assert.equal(raw.quitByUser, true);
});
