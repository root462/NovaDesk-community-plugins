import assert from 'node:assert/strict';
import test from 'node:test';

import { createHudTools } from '../plugin/tools.mjs';

function fakeHud() {
  const calls = [];
  let settings = { width: 340, height: 150, opacity: 0.9 };
  return {
    calls,
    status: () => ({ running: true, pid: 1, settings }),
    readSettings: () => settings,
    start: async () => {
      calls.push('start');
      return { started: true };
    },
    stop: async () => {
      calls.push('stop');
      return { stopped: true };
    },
    restart: async () => {
      calls.push('restart');
      return { restarted: true };
    },
    window: async (action) => {
      calls.push(action);
      return { ok: true };
    },
    configure: async (patch) => {
      calls.push(['configure', patch]);
      settings = { ...settings, ...patch };
      return { ok: true, settings };
    },
    resetPosition: async () => {
      calls.push('resetPosition');
      return { ok: true };
    },
  };
}

test('工具集包含约定的五个工具与 JSON Schema', () => {
  const tools = createHudTools(fakeHud());
  assert.deepEqual(Object.keys(tools).sort(), [
    'hud_config',
    'hud_restart',
    'hud_start',
    'hud_status',
    'hud_stop',
  ]);
  for (const [name, tool] of Object.entries(tools)) {
    assert.equal(typeof tool.description, 'string', name);
    assert.equal(tool.args.type, 'object', name);
    assert.equal(typeof tool.execute, 'function', name);
  }
  assert.ok(tools.hud_config.args.properties.opacity);
  assert.ok(tools.hud_config.args.properties.width);
  assert.deepEqual(tools.hud_config.args.properties.rateView.enum, [
    '5m',
    '10m',
    'today',
    '5req',
    '10req',
  ]);
});

test('hud_status 返回真实状态', async () => {
  const tools = createHudTools(fakeHud());
  const result = await tools.hud_status.execute({});
  assert.equal(result.running, true);
  assert.equal(result.pid, 1);
});

test('hud_start / hud_stop / hud_restart 转发到控制面', async () => {
  const hud = fakeHud();
  const tools = createHudTools(hud);
  assert.equal((await tools.hud_start.execute({})).started, true);
  assert.equal((await tools.hud_stop.execute({})).stopped, true);
  assert.equal((await tools.hud_restart.execute({})).restarted, true);
  assert.deepEqual(hud.calls, ['start', 'stop', 'restart']);
});

test('hud_config 无参数只读，带 patch 才写', async () => {
  const hud = fakeHud();
  const tools = createHudTools(hud);
  const read = await tools.hud_config.execute({});
  assert.equal(read.settings.width, 340);
  assert.equal(hud.calls.length, 0);

  const written = await tools.hud_config.execute({ opacity: 0.5, width: 400 });
  assert.equal(written.settings.opacity, 0.5);
  assert.deepEqual(hud.calls[0], ['configure', { opacity: 0.5, width: 400 }]);
});

test('hud_config resetPosition 走位置重置', async () => {
  const hud = fakeHud();
  const tools = createHudTools(hud);
  const result = await tools.hud_config.execute({ resetPosition: true });
  assert.equal(result.reset.ok, true);
  assert.ok(hud.calls.includes('resetPosition'));
});

test('hud_config rateView：合法值透传，非法值拒绝且不写设置', async () => {
  const hud = fakeHud();
  const tools = createHudTools(hud);
  const written = await tools.hud_config.execute({ rateView: '10req' });
  assert.equal(written.ok, true);
  assert.deepEqual(hud.calls[0], ['configure', { rateView: '10req' }]);

  const rejected = await tools.hud_config.execute({ rateView: 'banana' });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /5m/);
  assert.equal(hud.calls.length, 1);
});
