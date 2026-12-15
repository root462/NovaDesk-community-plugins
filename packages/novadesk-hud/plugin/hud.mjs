// HUD 运行时控制面：心跳/设置文件、控制文件、优雅启停。
// 所有路径与副作用都可注入，便于单测；插件宿主与页面服务共用这一层。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEFAULT_SETTINGS, loadSettings, normalizeSettings, saveSettings } from './lib/settings.mjs';
import { FALLBACK_EXE, resolveExe } from './exe.mjs';

export const CONTROL_FILE = 'control.json';
export const START_TIMEOUT_MS = 12_000;
export const STOP_TIMEOUT_MS = 8_000;

/**
 * HUD 的 userData 目录，按平台区分：
 * - Windows：%APPDATA%\novadesk-hud
 * - macOS：~/Library/Application Support/novadesk-hud
 * - Linux：$XDG_CONFIG_HOME/novadesk-hud 或 ~/.config/novadesk-hud
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [platform] nodejs 的 process.platform，便于测试
 */
export function hudDir(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir(env, platform), 'AppData', 'Roaming');
    return path.join(appData, 'novadesk-hud');
  }
  if (platform === 'darwin') {
    return path.join(homeDir(env, platform), 'Library', 'Application Support', 'novadesk-hud');
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir(env, platform), '.config');
  return path.join(configHome, 'novadesk-hud');
}

/** 用户主目录：优先取环境变量，便于测试。 */
function homeDir(env, platform) {
  return (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
}

/** 默认运行时路径。 */
export function hudPaths(env = process.env, platform = process.platform) {
  const dir = hudDir(env, platform);
  return {
    dir,
    heartbeat: path.join(dir, 'alive'),
    settings: path.join(dir, 'settings.json'),
    control: path.join(dir, CONTROL_FILE),
  };
}

/** EPERM 也算存活（进程存在但当前用户无权限探测）。 */
export function isProcessAlive(pid, kill = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

/** 读取 JSON；缺失或损坏返回 null，不抛错。 */
export function readJsonFile(file, readFile = fs.readFileSync) {
  try {
    const raw = JSON.parse(readFile(file, 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * 心跳 + 存活事实 → 运行状态。
 * @param {object|null} heartbeat
 * @param {{now:number, alive:boolean, staleSeconds?:number}} input
 */
export function heartbeatStatus(heartbeat, { now, alive, staleSeconds = 90 }) {
  const pid = Number.isInteger(heartbeat?.pid) ? heartbeat.pid : null;
  const ts = typeof heartbeat?.ts === 'number' && Number.isFinite(heartbeat.ts) ? heartbeat.ts : null;
  const ageMs = ts == null ? null : Math.max(0, now - ts);
  return {
    running: alive,
    pid,
    version: typeof heartbeat?.version === 'string' ? heartbeat.version : null,
    heartbeatAt: ts,
    heartbeatAgeMs: ageMs,
    heartbeatFresh: ageMs != null && ageMs < staleSeconds * 1000,
    quitByUser: heartbeat?.quitByUser === true,
  };
}

/**
 * 合并一次设置修改：走与 HUD 相同的 normalize 口径（范围/类型校验）。
 * @param {object} current
 * @param {object} patch
 */
export function mergeHudSettings(current, patch) {
  const base = current && typeof current === 'object' ? current : { ...DEFAULT_SETTINGS };
  return normalizeSettings({ ...base, ...(patch && typeof patch === 'object' ? patch : {}) });
}

/** 控制文件的下一条指令：seq 单调递增，HUD 只执行比上次大的 seq。 */
export function nextControl(previous, action, patch, now) {
  const seq = Number.isInteger(previous?.seq) ? previous.seq + 1 : 1;
  const out = { seq, action, at: now };
  if (patch && typeof patch === 'object' && Object.keys(patch).length > 0) out.patch = patch;
  return out;
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.copyFileSync(tmp, file);
    fs.unlinkSync(tmp);
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * HUD 控制面。
 * @param {object} [input]
 * @param {Record<string,string|undefined>} [input.env]
 * @param {() => number} [input.now]
 * @param {{dir:string,heartbeat:string,settings:string,control:string}} [input.paths]
 * @param {(file:string) => boolean} [input.exists]
 * @param {(pid:number, signal?:string|number) => boolean} [input.isAlive]
 * @param {(exe:string) => void} [input.launch] 默认 explorer.exe 拉起（绕开宿主 Job Object）
 * @param {(ms:number) => Promise<void>} [input.sleep]
 * @param {string} [input.fallbackExe] 构建产物兜底路径（测试注入不存在的路径）
 * @param {string} [input.optionExe] 插件选项里的 exePath（显式配置，优先级最高）
 */
export function createHud({
  env = process.env,
  now = Date.now,
  paths = hudPaths(env),
  exists = fs.existsSync,
  isAlive = isProcessAlive,
  launch,
  sleep = defaultSleep,
  fallbackExe = FALLBACK_EXE,
  optionExe = '',
} = {}) {
  const fire = launch ?? ((exe) => {
    const child = spawn('explorer.exe', [exe], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  });

  const readHeartbeat = () => readJsonFile(paths.heartbeat);
  const readSettings = () => loadSettings(paths.settings);
  const readControl = () => readJsonFile(paths.control);

  const exeInfo = () =>
    resolveExe({
      env,
      optionExe,
      localAppData: env.LOCALAPPDATA || '',
      exists,
      fallback: fallbackExe,
    });

  const status = () => {
    const heartbeat = readHeartbeat();
    const alive = isAlive(heartbeat?.pid);
    const exe = exeInfo();
    return {
      ...heartbeatStatus(heartbeat, { now: now(), alive }),
      settings: readSettings(),
      exe: { path: exe.exe, source: exe.source },
      controlSeq: Number.isInteger(readControl()?.seq) ? readControl().seq : 0,
    };
  };

  const sendControl = (action, patch) => {
    const control = nextControl(readControl(), action, patch, now());
    writeJsonAtomic(paths.control, control);
    return control;
  };

  const ensureInitialSettings = (options = {}) => {
    if (exists(paths.settings)) return { created: false, settings: readSettings() };
    const seed = { ...DEFAULT_SETTINGS };
    for (const key of ['width', 'height', 'opacity', 'alwaysOnTop', 'clickThrough', 'rateView']) {
      if (options[key] !== undefined) seed[key] = options[key];
    }
    const settings = normalizeSettings(seed);
    saveSettings(paths.settings, settings);
    return { created: true, settings };
  };

  const waitUntil = async (predicate, timeoutMs) => {
    const startedAt = now();
    for (;;) {
      if (predicate()) return true;
      if (now() - startedAt >= timeoutMs) return false;
      await sleep(250);
    }
  };

  const start = async () => {
    const current = status();
    if (current.running) return { started: false, alreadyRunning: true, status: current };
    const { exe, source } = exeInfo();
    if (!exe) {
      return {
        started: false,
        error: '未找到 HUD 可执行文件（已查 exePath、NOVADESK_HUD_EXE、%LOCALAPPDATA%\\Programs\\novadesk-hud；悬浮窗需从仓库自行构建）',
        status: current,
      };
    }
    fire(exe);
    const ok = await waitUntil(() => status().running, START_TIMEOUT_MS);
    return {
      started: ok,
      exe,
      exeSource: source,
      ...(ok ? {} : { error: `HUD 未在 ${START_TIMEOUT_MS / 1000}s 内写入存活心跳` }),
      status: status(),
    };
  };

  const stop = async () => {
    const current = status();
    if (!current.running) return { stopped: true, alreadyStopped: true, status: current };
    // 走应用自己的退出路径（托盘退出同一函数），只写控制文件，不强杀进程。
    sendControl('quit');
    const ok = await waitUntil(() => !status().running, STOP_TIMEOUT_MS);
    return {
      stopped: ok,
      ...(ok ? {} : { error: `HUD 未在 ${STOP_TIMEOUT_MS / 1000}s 内退出（未强杀，可稍后重试或从托盘退出）` }),
      status: status(),
    };
  };

  const restart = async () => {
    const stopped = await stop();
    const started = await start();
    return { restarted: stopped.stopped && started.started, stop: stopped, start: started, status: status() };
  };

  const windowAction = async (action) => {
    if (!['show', 'hide', 'toggle'].includes(action)) {
      return { ok: false, error: `未知窗口操作: ${action}` };
    }
    if (!status().running) return { ok: false, error: 'HUD 未在运行', status: status() };
    sendControl(action);
    await sleep(350);
    return { ok: true, action, status: status() };
  };

  const configure = async (patch) => {
    const before = readSettings();
    const settings = mergeHudSettings(before, patch);
    saveSettings(paths.settings, settings);
    if (status().running) {
      // 让正在运行的 HUD 立即重新读盘并应用；重启后仍是这份设置。
      sendControl('apply-settings');
      await sleep(350);
    }
    return { ok: true, before, settings, status: status() };
  };

  const resetPosition = async () => {
    if (!status().running) return { ok: false, error: 'HUD 未在运行', status: status() };
    sendControl('reset-position');
    await sleep(350);
    return { ok: true, status: status() };
  };

  return {
    paths,
    status,
    readSettings,
    ensureInitialSettings,
    start,
    stop,
    restart,
    window: windowAction,
    configure,
    resetPosition,
    sendControl,
  };
}
