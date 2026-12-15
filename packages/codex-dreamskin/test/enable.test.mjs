import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalService } from '../src/local.mjs';

test('Codex restart requires a fresh one-time confirmation and verified launch', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dreamskin-enable-test-'));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = directory;
  const calls = [];
  let result = { outcome: 'failure', category: 'restart-required' };
  try {
    const local = await createLocalService({ execute({ args }) {
      calls.push(args);
      return JSON.stringify(result);
    } });
    await assert.rejects(local.enable({ restartToken: 'invalid' }), { status: 409 });
    assert.equal(calls.length, 0);
    const first = await local.enable();
    assert.equal(first.outcome, 'restart-required');
    assert.equal(calls[0].includes('-RestartExisting'), false);
    const second = await local.enable();
    await assert.rejects(local.enable({ restartToken: first.restartToken }), { status: 409 });
    result = { outcome: 'success', category: 'none' };
    assert.equal((await local.enable({ restartToken: second.restartToken })).outcome, 'enabled');
    assert.equal(calls[2].includes('-RestartExisting'), true);
    await assert.rejects(local.enable({ restartToken: second.restartToken }), { status: 409 });
    result = { outcome: 'failure', category: 'cdp-endpoint-unavailable', detail: '调试接口验证失败' };
    await assert.rejects(local.enable(), /可验证的本机调试接口.*调试接口验证失败/);
    result = { outcome: 'failure', category: 'internal-start-failure', detail: 'Node.js 22 or newer was not found in PATH.' };
    await assert.rejects(local.enable(), /运行时准备失败/);
    const countBeforePrepare = calls.length;
    result = { version: '22.23.1', installed: true };
    assert.match((await local.prepareRuntime()).message, /已下载并通过校验/);
    assert.ok(calls[countBeforePrepare].some(arg => arg.endsWith('ensure-node.ps1')));
    assert.equal(calls[countBeforePrepare].includes('-RestartExisting'), false);
    result = { version: '22.23.1', installed: false };
    assert.match((await local.prepareRuntime()).message, /可以使用/);
  } finally {
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
