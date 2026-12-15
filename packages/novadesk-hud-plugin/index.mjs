// NovaDesk 插件入口：一个插件同时提供
//   - 看护（随宿主启动并每 respawnSeconds 秒补拉 HUD）
//   - 页面服务（page.html 跳到 127.0.0.1:<controlPort>，由本服务提供状态/操作/配置 UI）
//   - 工具（hud_status / hud_start / hud_stop / hud_restart / hud_config）
// 只读网关；不碰 NovaDesk 的 providers/groups/keys。

import http from 'node:http';

import { Collector } from './lib/collect.mjs';
import { resolveGateway } from './lib/gateway.mjs';
import { createHud } from './hud.mjs';
import { createService } from './service.mjs';
import { createHudTools } from './tools.mjs';
import { startWatchdog } from './watchdog.mjs';

const TAG = '[novadesk-hud]';
export const DEFAULT_CONTROL_PORT = 3500;

/** @type {{service: ReturnType<typeof createService>, collector: Collector, tools: object} | null} */
let active = null;

/**
 * @param {{options?: Record<string, unknown>, onDispose?: (fn: () => void) => void}} [ctx]
 */
export default async function novadeskHud(ctx = {}) {
  const options = /** @type {Record<string, unknown>} */ (ctx.options ?? {});
  if (active) return { tool: active.tools };

  const log = (message) => console.log(TAG, message);
  const isWindows = process.platform === 'win32';
  const hud = createHud({
    env: process.env,
    optionExe: typeof options.exePath === 'string' ? options.exePath : '',
  });

  if (isWindows) {
    // 插件 options 只作为首次生成 settings.json 的初值；之后以页面/托盘写入的设置为准。
    const seeded = hud.ensureInitialSettings(options);
    if (seeded.created) log('已按插件 options 生成初始 settings.json');
  } else {
    // 悬浮窗本体只支持 Windows：其它平台不启动看护，只保留页面与工具；保存设置时仍会写平台配置目录。
    log('novadesk-hud 悬浮窗仅支持 Windows：本平台只提供页面与工具、不启动看护；保存设置时仍会写入平台配置目录');
  }

  const { base, key } = resolveGateway(process.env);
  const collector = new Collector({ base, key });
  collector.setRateView(hud.readSettings().rateView);

  const service = createService({ hud, collector, log });
  const port = positivePort(options.controlPort) ?? DEFAULT_CONTROL_PORT;
  let disposed = false;
  let retryTimer = null;
  const bound = await listenWithRetry(service, port, log);
  if (bound) {
    collector.start();
  } else {
    // 旧宿主进程可能还占着端口并继续提供同一份页面：先复用，同时后台重试接管。
    retryTimer = setInterval(async () => {
      if (disposed) return;
      const ok = await tryListen(service, port, log);
      if (!ok) return;
      clearInterval(retryTimer);
      retryTimer = null;
      collector.start();
      log(`页面服务已接管 http://127.0.0.1:${port}/`);
    }, 15_000);
    retryTimer.unref?.();
  }

  const stopWatchdog = isWindows
    ? startWatchdog({ options, log, onDispose: ctx.onDispose })
    : () => {};
  const tools = createHudTools(hud);

  const dispose = () => {
    if (!active) return;
    active = null;
    disposed = true;
    if (retryTimer) clearInterval(retryTimer);
    retryTimer = null;
    stopWatchdog();
    collector.stop();
    service.close().catch(() => {});
  };
  if (typeof ctx.onDispose === 'function') {
    try {
      ctx.onDispose(dispose);
    } catch (err) {
      log(`注册 onDispose 失败: ${err?.message ?? err}`);
    }
  }

  active = { service, collector, tools };
  return { tool: tools };
}

function positivePort(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null;
}

// 宿主重启时旧进程可能还占着端口一会儿：EADDRINUSE 时重试，别让页面永久打不开。
async function listenWithRetry(service, port, log, attempts = 10) {
  for (let i = 0; i < attempts; i += 1) {
    const ok = await tryListen(service, port, log);
    if (ok) {
      log(`页面服务已监听 http://127.0.0.1:${port}/`);
      return true;
    }
    if (i === 0) log(`端口 ${port} 被占用（可能在重启宿主），稍后重试`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const healthy = await probeHealth(port);
  log(
    healthy
      ? `端口 ${port} 上已有 novadesk-hud 页面服务（旧宿主），先复用并在后台重试接管`
      : `页面服务监听 ${port} 失败: 端口持续被占用`,
  );
  return false;
}

async function tryListen(service, port, log) {
  try {
    await service.listen(port);
    return true;
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') log(`页面服务监听 ${port} 失败: ${err?.message ?? err}`);
    return false;
  }
}

// 首页 HTML 不需要令牌，用它确认端口上是不是本插件的服务（/api/* 现在要令牌）。
function probeHealth(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        try {
          const html = Buffer.concat(chunks).toString('utf8');
          resolve(res.statusCode === 200 && html.includes('novadesk-hud-token'));
        } catch {
          resolve(false);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}
