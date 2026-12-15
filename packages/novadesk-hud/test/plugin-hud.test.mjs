import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  createHud,
  heartbeatStatus,
  hudDir,
  hudPaths,
  isProcessAlive,
  mergeHudSettings,
  nextControl,
  readJsonFile,
} from '../plugin/hud.mjs';
import { normalizeSettings } from '../plugin/lib/settings.mjs';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-hud-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('hudPaths 落在 %APPDATA%\\novadesk-hud', () => {
  const paths = hudPaths({ APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }, 'win32');
  assert.equal(paths.settings, path.join('C:\\Users\\x\\AppData\\Roaming', 'novadesk-hud', 'settings.json'));
  assert.equal(paths.heartbeat, path.join('C:\\Users\\x\\AppData\\Roaming', 'novadesk-hud', 'alive'));
  assert.equal(paths.control, path.join('C:\\Users\\x\\AppData\\Roaming', 'novadesk-hud', 'control.json'));
});

test('hudDir 按平台区分目录', () => {
  assert.equal(
    hudDir({ APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }, 'win32'),
    path.join('C:\\Users\\x\\AppData\\Roaming', 'novadesk-hud'),
  );
  assert.equal(
    hudDir({ HOME: '/Users/x' }, 'darwin'),
    path.join('/Users/x', 'Library', 'Application Support', 'novadesk-hud'),
  );
  assert.equal(
    hudDir({ XDG_CONFIG_HOME: '/home/x/.config' }, 'linux'),
    path.join('/home/x/.config', 'novadesk-hud'),
  );
  assert.equal(
    hudDir({ HOME: '/home/x' }, 'linux'),
    path.join('/home/x', '.config', 'novadesk-hud'),
  );
});

test('isProcessAlive：EPERM 也算存活', () => {
  const kill = () => {
    const err = new Error('denied');
    err.code = 'EPERM';
    throw err;
  };
  assert.equal(isProcessAlive(1234, kill), true);
  assert.equal(isProcessAlive(0, kill), false);
  assert.equal(isProcessAlive('1234', kill), false);
  const esrch = () => {
    const err = new Error('gone');
    err.code = 'ESRCH';
    throw err;
  };
  assert.equal(isProcessAlive(1234, esrch), false);
});

test('heartbeatStatus：心跳年龄与新鲜度', () => {
  const now = 1_000_000;
  const status = heartbeatStatus({ pid: 42, ts: now - 20_000, version: '0.2.0' }, { now, alive: true, staleSeconds: 90 });
  assert.equal(status.running, true);
  assert.equal(status.pid, 42);
  assert.equal(status.version, '0.2.0');
  assert.equal(status.heartbeatAgeMs, 20_000);
  assert.equal(status.heartbeatFresh, true);
  assert.equal(heartbeatStatus(null, { now, alive: false }).heartbeatAgeMs, null);
});

test('readJsonFile：缺失或损坏返回 null', () => {
  assert.equal(readJsonFile('nope', () => { throw new Error('ENOENT'); }), null);
  assert.equal(readJsonFile('x', () => '{bad'), null);
  assert.deepEqual(readJsonFile('x', () => '{"a":1}'), { a: 1 });
});

test('mergeHudSettings：夹取范围并保留其余字段', () => {
  const base = normalizeSettings({});
  const merged = mergeHudSettings(base, { opacity: 5, width: 10, clickThrough: true });
  assert.equal(merged.opacity, 1);
  assert.equal(merged.width, 320);
  assert.equal(merged.clickThrough, true);
  assert.equal(merged.height, 150);
});

test('nextControl：seq 单调递增', () => {
  assert.equal(nextControl(null, 'quit', undefined, 5).seq, 1);
  assert.equal(nextControl({ seq: 7 }, 'show', undefined, 6).seq, 8);
  assert.equal(nextControl({ seq: 7 }, 'apply-settings', { opacity: 0.5 }, 7).patch.opacity, 0.5);
});

test('createHud status：未运行时如实报告', (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  fs.writeFileSync(paths.settings, JSON.stringify({ width: 340, height: 150 }));
  const hud = createHud({
    paths,
    env: { LOCALAPPDATA: dir },
    now: () => 1000,
    isAlive: () => false,
    fallbackExe: path.join(dir, 'missing.exe'),
  });
  const status = hud.status();
  assert.equal(status.running, false);
  assert.equal(status.settings.width, 340);
  assert.equal(status.exe.path, null);
});

test('createHud 使用插件选项里的 exePath（优先级最高）', (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  const optionExe = path.join(dir, 'custom', 'HUD.exe');
  fs.mkdirSync(path.dirname(optionExe), { recursive: true });
  fs.writeFileSync(optionExe, '');
  const hud = createHud({
    paths,
    env: { NOVADESK_HUD_EXE: path.join(dir, 'env-missing.exe') },
    optionExe,
    now: () => 1,
    isAlive: () => false,
  });
  const status = hud.status();
  assert.equal(status.exe.path, optionExe);
  assert.equal(status.exe.source, 'exePath');
});

test('createHud ensureInitialSettings：按插件 options 生成初值', (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  const hud = createHud({ paths, env: {}, now: () => 1 });
  const result = hud.ensureInitialSettings({ width: 420, height: 200, opacity: 0.75 });
  assert.equal(result.created, true);
  assert.equal(result.settings.width, 420);
  assert.equal(result.settings.height, 200);
  assert.equal(result.settings.opacity, 0.75);
  const again = hud.ensureInitialSettings({ width: 999 });
  assert.equal(again.created, false);
  assert.equal(again.settings.width, 420);
});

test('createHud start：找不到 exe 时明确失败', async (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  const hud = createHud({
    paths,
    env: { LOCALAPPDATA: path.join(dir, 'none') },
    now: () => 1,
    fallbackExe: path.join(dir, 'missing.exe'),
  });
  const result = await hud.start();
  assert.equal(result.started, false);
  assert.match(result.error, /未找到/);
});

test('createHud start：拉起后等到心跳', async (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  const exeDir = path.join(dir, 'exe');
  fs.mkdirSync(exeDir, { recursive: true });
  const exe = path.join(exeDir, 'NovaDesk HUD.exe');
  fs.writeFileSync(exe, '');
  let clock = 1_000;
  let alive = false;
  const hud = createHud({
    paths,
    env: { LOCALAPPDATA: dir },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    isAlive: () => alive,
    fallbackExe: path.join(dir, 'missing.exe'),
    launch: (file) => {
      assert.equal(file, path.join(dir, 'Programs', 'novadesk-hud', 'NovaDesk HUD.exe'));
      alive = true;
      fs.writeFileSync(paths.heartbeat, JSON.stringify({ pid: 4242, ts: clock, version: '0.2.0', quitByUser: false }));
    },
  });
  fs.mkdirSync(path.join(dir, 'Programs', 'novadesk-hud'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Programs', 'novadesk-hud', 'NovaDesk HUD.exe'), '');
  const result = await hud.start();
  assert.equal(result.started, true);
  assert.equal(result.status.running, true);
  assert.equal(result.status.pid, 4242);
});

test('createHud stop：写 quit 控制指令并等进程退出（不强杀）', async (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  fs.writeFileSync(paths.heartbeat, JSON.stringify({ pid: 99, ts: 1000, quitByUser: false }));
  let clock = 1_000;
  const readControlAction = () => {
    try {
      return JSON.parse(fs.readFileSync(paths.control, 'utf8')).action;
    } catch {
      return null;
    }
  };
  const hud = createHud({
    paths,
    env: {},
    now: () => clock,
    isAlive: () => readControlAction() !== 'quit',
    fallbackExe: path.join(dir, 'missing.exe'),
    sleep: async (ms) => {
      clock += ms;
    },
  });
  const result = await hud.stop();
  assert.equal(result.stopped, true);
  const control = JSON.parse(fs.readFileSync(paths.control, 'utf8'));
  assert.equal(control.action, 'quit');
});

test('createHud configure：写回设置并让运行中的 HUD 立即应用', async (t) => {
  const dir = tempDir(t);
  const paths = {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, 'control.json'),
  };
  fs.writeFileSync(paths.settings, JSON.stringify(normalizeSettings({ width: 340, height: 150 })));
  fs.writeFileSync(paths.heartbeat, JSON.stringify({ pid: 7, ts: 1000, quitByUser: false }));
  const hud = createHud({
    paths,
    env: {},
    now: () => 2000,
    isAlive: () => true,
    fallbackExe: path.join(dir, 'missing.exe'),
    sleep: async () => {},
  });
  const result = await hud.configure({ opacity: 0.55, width: 400, height: 180 });
  assert.equal(result.settings.opacity, 0.55);
  assert.equal(result.settings.width, 400);
  const saved = JSON.parse(fs.readFileSync(paths.settings, 'utf8'));
  assert.equal(saved.width, 400);
  assert.equal(saved.height, 180);
  const control = JSON.parse(fs.readFileSync(paths.control, 'utf8'));
  assert.equal(control.action, 'apply-settings');
});
