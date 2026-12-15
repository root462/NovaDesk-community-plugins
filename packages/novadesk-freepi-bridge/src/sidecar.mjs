import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT } from "./providers.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 桥脚本随插件一起分发：一个零依赖的 Node 脚本（手动 node bridge.mjs 也能跑）。
const here = path.dirname(fileURLToPath(import.meta.url));
export const bundledBridge = path.join(here, "..", "bridge.mjs");

// 按 port 去重：并发加载只跑一次 spawn → 等待就绪。
const starting = new Map();
// 只回收本插件真正 spawn 的进程；复用已有实例时绝不 kill。
const owned = new Map();
let exitHooksInstalled = false;

// 宿主（NovaDesk 的插件进程）退出时把桥一起带走：桥的生命周期就是 NovaDesk 的。
function installExitHooks() {
  if (exitHooksInstalled) return;
  exitHooksInstalled = true;
  const cleanup = () => {
    for (const child of owned.values()) {
      try {
        child.kill?.();
      } catch {
        // 退出 hook 不能抛错
      }
    }
    owned.clear();
  };
  process.once("exit", cleanup);
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.once(sig, () => {
      cleanup();
      process.exit(0);
    });
  }
}

// /health 里带 bridge:"freepi" 才是我们的桥：端口上可能是别的本地服务。
async function isOurBridge(baseUrl, fetchImpl) {
  try {
    const res = await fetchImpl(`${baseUrl}/health`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return false;
    const info = await res.json().catch(() => ({}));
    return info?.status === "ok" && info?.bridge === "freepi";
  } catch {
    return false;
  }
}

// 桥的访问密钥：每个 NovaDesk 数据目录一份，首次生成后一直复用。插件把它写进
// provider 的 loader.apiKey，桥只认这个 key——本机其它程序拿不到就用不了额度。
// 文件权限 0600，与 NovaDesk 自己的凭据文件同一级别。
export function loadOrCreateKey(dataDir) {
  const file = path.join(dataDir, "bridge.key");
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (existing) return existing;
  } catch {
    // 首次运行
  }
  const key = randomBytes(32).toString("base64url");
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return key;
}

async function doEnsure({
  directory,
  options = {},
  fetchImpl = fetch,
  log = () => {},
  healthTimeoutMs = 20000,
  pollIntervalMs = 250,
}) {
  const port = Number(options.port) || DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`无效的端口: ${options.port}`);
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  const dataDir = path.join(directory || process.cwd(), "freepi");
  const key = loadOrCreateKey(dataDir);
  if (await isOurBridge(baseUrl, fetchImpl)) return { baseUrl, port, key, reused: true };

  if (!existsSync(bundledBridge)) {
    throw new Error("找不到 bridge.mjs：插件文件不完整，请重新安装插件");
  }
  const node = String(
    options.node ||
      process.env.FREEPI_NODE ||
      (process.platform === "win32" ? "node.exe" : "node"),
  );
  mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, "bridge.key");
  const env = {
    ...process.env,
    FREEPI_BRIDGE_PORT: String(port),
    FREEPI_BRIDGE_LOG: path.join(dataDir, "bridge.log"),
    FREEPI_BRIDGE_KEY: key,
    FREEPI_BRIDGE_KEY_FILE: keyFile,
  };
  log(`starting bridge on ${baseUrl}`);

  let child = null;
  let stderrTail = "";
  if (typeof Bun !== "undefined" && Bun.spawn) {
    child = Bun.spawn([node, bundledBridge], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      onExit: () => {},
    });
    const p = child?.stderr;
    if (p && typeof p.text === "function") {
      p.text()
        .then((text) => {
          stderrTail = String(text || "").slice(-2000);
        })
        .catch(() => {});
    }
  } else {
    const { spawn } = await import("node:child_process");
    child = spawn(node, [bundledBridge], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    child.on("error", (err) => {
      stderrTail = String(err?.message || err);
    });
    child.stderr?.on("data", (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-2000);
    });
  }

  if (child?.pid) {
    owned.set(port, child);
    installExitHooks();
    try {
      writeFileSync(path.join(dataDir, "bridge.pid"), String(child.pid), "utf8");
    } catch {
      // pid 文件只是方便排障
    }
  }

  const deadline = Date.now() + healthTimeoutMs;
  while (Date.now() < deadline) {
    if (await isOurBridge(baseUrl, fetchImpl)) return { baseUrl, port, key, reused: false };
    await sleep(pollIntervalMs);
  }

  // 启动失败：回收自己拉起的进程，避免僵尸占用端口。
  try {
    child?.kill?.();
  } catch {
    // ignore
  }
  owned.delete(port);
  const hint = stderrTail ? `；stderr: ${stderrTail}` : "";
  throw new Error(
    `桥启动超时（端口 ${port} 可能被其它程序占用；需要 Node.js 22 以上）${hint}`,
  );
}

export async function ensureBridge(args) {
  const port = Number(args.options?.port) || DEFAULT_PORT;
  let p = starting.get(port);
  if (!p) {
    p = doEnsure(args).finally(() => starting.delete(port));
    starting.set(port, p);
  }
  return p;
}

// 桥的看护。宿主重载时常有这样的竞争：命令行宿主（任何一条 novadesk 命令）先把桥
// 拉起来，桌面端宿主复用了它，命令行宿主一退出又按退出钩子把桥带走。供应商是
// NovaDesk 原生的，请求不经过插件，失败时没有人会把桥重新拉起来——所以定时看一眼：
// 不是我们的桥在监听，就重新拉一个。
// 定时器不 ref：宿主在 stdin 关闭且没有未完成的调用时是显式 process.exit 的，
// 命令行宿主不会被它卡住。
export function watchBridge(args, intervalMs = 5000) {
  const port = Number(args.options?.port) || DEFAULT_PORT;
  const baseUrl = `http://127.0.0.1:${port}`;
  const fetchImpl = args.fetchImpl || fetch;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (!(await isOurBridge(baseUrl, fetchImpl))) {
        await ensureBridge(args);
      }
    } catch (e) {
      args.log?.(`看护：桥未就绪: ${e?.message || e}`);
    } finally {
      busy = false;
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
