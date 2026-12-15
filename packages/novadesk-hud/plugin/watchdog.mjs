// 看护：插件宿主启动时与之后每 respawnSeconds 秒检查 HUD 心跳，不在就拉起。
// 只负责看护；插件停用只停止看护，不结束已在运行的 HUD。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { DEFAULT_STALE_SECONDS, shouldLaunch } from './decide.mjs';
import { resolveExe } from './exe.mjs';
import { hudDir, isProcessAlive, readJsonFile } from './hud.mjs';

const TAG = '[novadesk-hud]';
const DEFAULT_RESPAWN_SECONDS = 30;

/**
 * @param {object} input
 * @param {Record<string, unknown>} input.options 插件 options
 * @param {(message: string) => void} [input.log]
 * @param {(fn: () => void) => void} [input.onDispose]
 * @param {string} [input.platform] nodejs 的 process.platform，便于测试
 * @returns {() => void} dispose：清定时器，不杀 HUD
 */
export function startWatchdog({ options = {}, log = defaultLog, onDispose, platform = process.platform } = {}) {
  // 悬浮窗本体是 Windows 应用：其它平台不拉起、不看护。
  if (platform !== 'win32') {
    log('novadesk-hud 悬浮窗仅支持 Windows：本平台不启动看护');
    return () => {};
  }
  const enabled = options.enabled !== false;
  const respawnSeconds = positiveNumber(options.respawnSeconds, DEFAULT_RESPAWN_SECONDS);
  const staleSeconds = positiveNumber(options.staleSeconds, DEFAULT_STALE_SECONDS);
  const loadedAt = Date.now();
  const heartbeatFile = path.join(hudDir(process.env, platform), 'alive');

  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  let stopped = false;
  let missingLogged = false;
  let envMissingLogged = false;
  /** @type {string | null} */
  let lastDecision = null;

  const launch = (exe) => {
    try {
      // 交给 explorer 创建进程：插件宿主用 Job Object 管子进程，
      // 直接 spawn/cmd start 都会随宿主重启被连带结束。
      const child = spawn('explorer.exe', [exe], { detached: true, stdio: 'ignore' });
      child.on('error', (err) => log(`拉起失败: ${err.message}`));
      child.unref();
      log(`已拉起 HUD（${exe}）`);
    } catch (err) {
      log(`拉起失败: ${err?.message ?? err}`);
    }
  };

  const tick = () => {
    if (stopped || !enabled) return;
    const { exe, source } = resolveExe({
      env: process.env,
      optionExe: typeof options.exePath === 'string' ? options.exePath : '',
      localAppData: process.env.LOCALAPPDATA || '',
    });
    // NOVADESK_HUD_EXE 指向不存在的文件时只提示一次，随后按优先级继续回落。
    if (process.env.NOVADESK_HUD_EXE && source !== 'NOVADESK_HUD_EXE' && !envMissingLogged) {
      envMissingLogged = true;
      log(`NOVADESK_HUD_EXE 指向的文件不存在（${process.env.NOVADESK_HUD_EXE}），按优先级回落`);
    }
    if (source === 'NOVADESK_HUD_EXE') envMissingLogged = false;
    if (!exe) {
      if (!missingLogged) {
        missingLogged = true;
        log('未找到 HUD 可执行文件（已查 exePath、NOVADESK_HUD_EXE、%LOCALAPPDATA%\\Programs\\novadesk-hud），暂不拉起');
      }
      return;
    }
    missingLogged = false;

    const heartbeat = readJsonFile(heartbeatFile, fs.readFileSync);
    const alive = isProcessAlive(heartbeat?.pid);
    const decision = shouldLaunch(heartbeat, { now: Date.now(), alive, loadedAt, staleSeconds });
    if (decision !== lastDecision) {
      lastDecision = decision;
      if (decision === 'running') log('HUD 正在运行，保持不动');
      if (decision === 'quit-by-user') log('用户已在托盘主动退出，本次加载期间不再拉起');
    }
    if (decision === 'launch') launch(exe);
  };

  const dispose = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    log('看护已停止（已在运行的 HUD 保持不动）');
  };

  if (typeof onDispose === 'function') {
    try {
      onDispose(dispose);
    } catch (err) {
      log(`注册 onDispose 失败: ${err?.message ?? err}`);
    }
  }

  tick();
  if (enabled) {
    timer = setInterval(tick, respawnSeconds * 1000);
    timer.unref?.();
  }

  return dispose;
}

function defaultLog(message) {
  console.log(TAG, message);
}

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
