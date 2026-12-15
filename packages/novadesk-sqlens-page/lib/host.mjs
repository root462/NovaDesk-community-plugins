/**
 * novadesk 插件宿主：静态页面、页面令牌、daemon 进程与 API 代理。
 *
 * 页面沙箱没有网络权限，只能把自身导航到本服务；服务绑定 127.0.0.1，
 * 除 /open 与静态资源外，所有 API 都要求页面令牌。
 *
 * 生命周期遵循 page-agent-console 的做法：server() 调用时立即返回，端口在
 * 后台绑定，daemon 在首次打开页面或调用工具时才启动。这样插件加载不会
 * 阻塞 novadesk 的插件宿主，也不会因 20 秒加载超时触发全局重启。
 */

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerSqlensMcp } from "./mcpRegistry.mjs";
import { startMcpServer } from "./mcpServer.mjs";
import { createTools } from "./tools.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const webRoot = join(root, "web");
const DEFAULT_PORT = 3488;
const READY_TIMEOUT_MS = 15_000;
const BIND_RETRY_MS = 2_000;
/** 被接管的服务存活探测间隔默认值；环境变量便于测试缩短。 */
const EXTERNAL_POLL_MS = 5_000;
/** 与页面服务共享的标识，用于识别同插件的其他实例。 */
const SERVER_ID = "novadesk-sqlens";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/**
 * 当前进程内仍然存活的宿主清理函数。
 *
 * novadesk 不会调用 close()，因此退出时只能依赖一个同步的 exit 钩子；
 * 用集合登记每个宿主，避免测试或多实例场景漏掉清理。
 */
const liveCleanups = new Set();
let exitHookInstalled = false;

/** 安装一次进程退出钩子，同步关闭本人持有的 daemon。 */
function installExitHook() {
  if (exitHookInstalled) { return; }
  exitHookInstalled = true;
  process.once("exit", () => {
    for (const cleanup of liveCleanups) {
      try { cleanup(); } catch { /* 退出阶段不再抛出 */ }
    }
  });
}

/** 返回一个固定毫秒数的等待 Promise。 */
function sleep(ms) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, ms));
}

/**
 * 返回本机所有 novadesk-sqlens 实例共用的配置目录。
 *
 * 与设置、历史文件保持一致；`SQLENS_PAGE_CONFIG` 用于测试覆盖。
 */
function sharedStateDir() {
  if (process.env.SQLENS_PAGE_CONFIG) { return process.env.SQLENS_PAGE_CONFIG; }
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "novadesk", "sqlens-page");
}

/**
 * 读取或创建跨实例共享的页面令牌。
 *
 * 所有 novadesk 窗口读取同一份令牌，被接管的实例才能接受本实例转发的
 * 工具与页面请求。创建时使用独占写入，多个窗口同时启动也只会产生一个
 * 令牌；文件权限保持 0600，写入失败时退化为进程内随机令牌。
 *
 * @returns {string} 48 位十六进制令牌
 */
function loadOrCreateSharedToken() {
  const file = join(sharedStateDir(), "page-token");
  const readToken = () => {
    try {
      const existing = readFileSync(file, "utf8").trim();
      return /^[0-9a-f]{48}$/.test(existing) ? existing : "";
    } catch {
      return "";
    }
  };

  const existing = readToken();
  if (existing) { return existing; }

  const token = randomBytes(24).toString("hex");
  try {
    mkdirSync(dirname(file), { recursive: true });
    // 独占创建：并发启动时只有一个实例写入成功，其余实例读取已存在的令牌。
    writeFileSync(file, `${token}\n`, { mode: 0o600, flag: "wx" });
    if (process.platform !== "win32") {
      try { chmodSync(file, 0o600); } catch { /* 权限收紧失败不影响使用 */ }
    }
  } catch (error) {
    if (error?.code === "EEXIST") {
      const winner = readToken();
      if (winner) { return winner; }
    }
    console.error(`[sqlens] 共享令牌写入失败，改用进程内令牌：${error?.message ?? error}`);
  }
  return token;
}

/**
 * 解析插件端口。
 *
 * 插件页面只监听一个固定端口；端口被占用时重试，不再向 3489、3490
 * 顺延，保证页面与工具始终指向同一个实例。
 */
function normalizePort(value) {
  const number = Number(value);
  if (!Number.isInteger(number)) { return DEFAULT_PORT; }
  if (number === 0) { return 0; }
  return number > 0 && number <= 65535 ? number : DEFAULT_PORT;
}

/**
 * 页面导航后仍处于 sandbox 框架中，来源是不透明的 null；
 * 因此 API 必须显式允许跨源请求与 Authorization 头。
 */
function corsHeaders(req) {
  const origin = req?.headers?.origin;
  return {
    "access-control-allow-origin": origin || "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

/**
 * 找到可用的 Node 运行时。
 *
 * novadesk 的插件宿主是 Bun，process.execPath 指向 novadesk 自身；
 * Node 侧 daemon 需要真正的 node 可执行文件。
 */
function resolveNode() {
  if (process.env.SQLENS_NODE) { return process.env.SQLENS_NODE; }
  const candidates = [
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
    join(homedir(), ".volta", "bin", "node"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) { return candidate; }
  }
  try {
    const found = execFileSync("which", ["node"], { encoding: "utf8" }).trim();
    if (found) { return found; }
  } catch {
    /* GUI 进程的 PATH 可能没有 node */
  }
  if (/node$/i.test(process.execPath)) { return process.execPath; }
  throw new Error("找不到 Node.js。请安装 Node 20+，或设置 SQLENS_NODE 指向 node 可执行文件。");
}

/** 发送 JSON 响应。 */
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...corsHeaders(res.req),
  });
  res.end(payload);
}

/**
 * 静态文件响应，路径必须落在给定根目录内。
 *
 * novadesk 页面位于 sandbox 框架中，来源是不透明的 null；ES module 与样式表
 * 跨源加载必须携带 CORS 头，否则 React 结果区与 MCP 配置页会整体空白。
 */
function sendFile(res, baseDir, relative) {
  const target = normalize(join(baseDir, relative));
  if (!target.startsWith(baseDir)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }
  try {
    const data = readFileSync(target);
    res.writeHead(200, {
      "content-type": MIME[extname(target)] || "application/octet-stream",
      "content-length": data.length,
      "cache-control": "no-store",
      ...corsHeaders(res.req),
    });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "Not found" });
  }
}

/**
 * 把页面令牌与窗口外观放进 hash。
 *
 * hash 不会发给服务端或出现在访问日志里；theme 与 tokens 由带路页从
 * novadesk 桥接层读出，交给真正的界面复用。
 */
function appLocation(url, pageToken) {
  const params = new URLSearchParams({ t: pageToken });
  for (const key of ["theme", "tokens", "lang"]) {
    const value = url.searchParams.get(key);
    if (value) { params.set(key, value); }
  }
  return `/app/#${params.toString()}`;
}

/**
 * 校验 Host 头是否指向本机回环地址。
 *
 * 服务只监听 127.0.0.1；拒绝陌生 Host 可以避免 DNS 重绑定把页面令牌
 * 交给外部站点。novadesk 的远程页面代理会把 Host 改写成回环地址。
 */
function loopbackHost(req) {
  const host = String(req.headers.host || "").toLowerCase();
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return name === "127.0.0.1" || name === "localhost" || name === "::1";
}

/**
 * 启动宿主服务。
 *
 * 该函数同步返回，不等待端口绑定，也不等待 daemon 就绪；novadesk 可以立即
 * 取得 tool 钩子。宿主不向插件目录写任何文件，避免 novadesk 的目录戳监视
 * 判定宿主过期并重启整个插件进程。
 *
 * @param {{port?:number, pageDir?:string}} options 插件选项
 * @returns {{port:number, token:string, openUrl:string, tools:object, ready:Promise<number>, close:Function}}
 */
export function startHost(options = {}) {
  const requested = normalizePort(
    options.port ?? process.env.SQLENS_PAGE_PORT ?? DEFAULT_PORT,
  );
  const pageDir = options.pageDir || process.env.SQLENS_PAGE_DIR || join(root, "page");
  const gateKey = randomBytes(32).toString("hex");
  const pageToken = loadOrCreateSharedToken();
  const daemonToken = randomBytes(24).toString("hex");
  let actualPort = requested;
  let server = null;
  let stopped = false;
  let daemon = null;
  let daemonPort = 0;
  let daemonError = "";
  let starting = null;
  let wakeBind = null;
  /** 被接管的端口；非 0 表示本实例复用其他窗口/进程的服务。 */
  let adoptedPort = 0;
  let externalPoll = null;
  /** 共享 MCP 服务句柄；与页面服务一样在后台启动。 */
  let mcp = null;
  let resolveReady;
  let rejectReady;

  const ready = new Promise((resolveReadyPromise, rejectReadyPromise) => {
    resolveReady = resolveReadyPromise;
    rejectReady = rejectReadyPromise;
  });
  // 页面或工具可能尚未等待 ready；保留一个空 catch，避免致命绑定错误变成
  // 未处理的 Promise rejection。
  ready.catch(() => {});

  /**
   * 启动 Node daemon，并从 stdout 读取实际端口。
   *
   * 只有页面首次打开、API 请求或工具调用才会进入这里；普通插件加载
   * 不会再创建 Node 子进程。
   */
  async function spawnDaemon() {
    const node = resolveNode();
    const entry = process.env.SQLENS_DAEMON_ENTRY || join(root, "daemon", "dist", "server.mjs");
    if (!existsSync(entry)) {
      throw new Error("daemon/dist/server.mjs 不存在，请先运行 npm run build。");
    }

    console.log(`[sqlens] starting daemon with ${node}`);
    const child = spawn(node, [entry], {
      env: { ...process.env, SQLENS_DAEMON_TOKEN: daemonToken, SQLENS_DAEMON_PORT: "0" },
      stdio: ["pipe", "pipe", "pipe"],
      detached: false,
      windowsHide: true,
    });
    daemon = child;
    daemonPort = 0;
    daemonError = "";

    child.stderr.on("data", chunk => {
      daemonError = String(chunk).slice(0, 2000);
      console.error("[sqlens] daemon:", daemonError);
    });
    child.stdin.on("error", () => { /* 管道关闭时由退出钩子收尾 */ });

    return new Promise((resolveSpawn, rejectSpawn) => {
      let settled = false;
      let buffer = "";
      const finish = (error, port) => {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        if (error) {
          if (daemon === child) {
            daemon = null;
            daemonPort = 0;
          }
          try { child.kill("SIGTERM"); } catch { /* 进程可能已退出 */ }
          rejectSpawn(error);
          return;
        }
        daemonPort = port;
        resolveSpawn({ port });
      };
      const timer = setTimeout(
        () => finish(new Error("daemon 启动超时")),
        READY_TIMEOUT_MS,
      );

      child.on("error", error => {
        daemonError = error.message;
        finish(new Error(`daemon 启动失败：${error.message}`));
      });
      child.stdout.on("data", chunk => {
        buffer += String(chunk);
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          try {
            const info = JSON.parse(line);
            const port = Number(info.port);
            if (info.event === "ready" && Number.isInteger(port) && port > 0) {
              finish(null, port);
            }
          } catch {
            /* 非 JSON 输出忽略，继续等待 ready */
          }
        }
      });
      child.on("exit", (code, signal) => {
        if (daemon === child) {
          daemon = null;
          daemonPort = 0;
        }
        const detail = daemonError || `code ${code}, signal ${signal}`;
        finish(new Error(`daemon 提前退出（${detail}）`));
        console.log(`[sqlens] daemon exited (${detail})`);
      });
    });
  }

  /**
   * 确保 daemon 已启动。
   *
   * 并发请求共享同一次启动，避免同时拉起两个 Node 进程；进程退出后
   * 下一次请求会重新启动。被接管时请求直接走对方服务，不再启动本地
   * daemon，保证整机只有一个数据库访问进程。
   */
  async function ensureDaemon() {
    if (stopped) { throw new Error("plugin host stopped"); }
    if (adoptedPort) {
      const payload = await probeHealth(adoptedPort);
      if (payload?.server === SERVER_ID) { return { port: adoptedPort }; }
      // 对方在两次轮询之间退出：立即释放接管状态并重新参与绑定，
      // 让本次请求尽快落到本实例的 daemon，而不是返回 502。
      stopExternalPoll();
      adoptedPort = 0;
      console.warn("[sqlens] 被接管服务已失联，立即接管端口");
      startBinding();
    }
    if (daemon && daemon.exitCode === null && daemon.signalCode === null && daemonPort) {
      return { port: daemonPort };
    }
    if (!starting) {
      starting = spawnDaemon().finally(() => {
        starting = null;
      });
    }
    return starting;
  }

  /** 共享令牌的指纹，用于 /health 对等识别，避免暴露令牌本身。 */
  function tokenFingerprint() {
    return createHash("sha256").update(pageToken).digest("hex").slice(0, 16);
  }

  /**
   * 探测指定端口上的页面服务。
   *
   * @param {number} port 目标端口
   * @returns {Promise<{server?:string, token?:string, port?:number}|null>} 健康信息
   */
  function probeHealth(port) {
    return new Promise(resolveProbe => {
      const req = http.get(
        { host: "127.0.0.1", port, path: "/health", timeout: 1500 },
        res => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", chunk => { body += chunk; });
          res.on("end", () => {
            try {
              resolveProbe(JSON.parse(body));
            } catch {
              resolveProbe(null);
            }
          });
        },
      );
      req.on("timeout", () => { req.destroy(); resolveProbe(null); });
      req.on("error", () => resolveProbe(null));
    });
  }

  /**
   * 判断端口上是否是本插件的另一个实例。
   *
   * 只有服务标识与共享令牌指纹都匹配才接管；旧版本或陌生服务占用端口
   * 时继续重试，避免把请求转发到无法鉴权的服务。
   *
   * @param {number} port 目标端口
   * @returns {Promise<boolean>} 是否可以接管
   */
  async function probeAdoptable(port) {
    const payload = await probeHealth(port);
    return payload?.server === SERVER_ID && payload.token === tokenFingerprint();
  }

  /** 接管已存在的服务，不再重复监听端口或启动 daemon。 */
  function adopt(port) {
    adoptedPort = port;
    actualPort = port;
    console.log(
      `[sqlens] 端口 ${port} 已有本插件实例，复用其服务（http://127.0.0.1:${port}）`,
    );
    resolveReady(port);
    startExternalPoll();
  }

  /** 停止对被接管服务的存活探测。 */
  function stopExternalPoll() {
    if (externalPoll) {
      clearInterval(externalPoll);
      externalPoll = null;
    }
  }

  /** 定期确认被接管服务仍然存活，对方退出时由本实例接管端口。 */
  function startExternalPoll() {
    stopExternalPoll();
    const interval = Number(process.env.SQLENS_EXTERNAL_POLL_MS) || EXTERNAL_POLL_MS;
    externalPoll = setInterval(() => {
      void pollExternal();
    }, interval);
    externalPoll.unref?.();
  }

  /** 被接管服务消失后重新参与端口绑定，接管失败则继续重试。 */
  async function pollExternal() {
    const port = adoptedPort;
    if (!port || stopped) { return; }
    const payload = await probeHealth(port);
    if (payload?.server === SERVER_ID) { return; }

    stopExternalPoll();
    adoptedPort = 0;
    console.log(`[sqlens] 端口 ${port} 的服务已退出，本实例接管该端口`);
    startBinding();
  }

  /**
   * 等待端口绑定完成。
   *
   * 工具调用在绑定前到达时在此排队；致命绑定错误会原样抛出，便于
   * novadesk 在工具结果中展示。
   */
  async function ensureReady() {
    await ready;
    return { port: actualPort, token: pageToken };
  }

  /**
   * 把请求代理到 daemon，流式响应原样透传。
   *
   * upstreamPort 由 ensureDaemon 返回，避免 daemon 重启后仍使用旧端口。
   */
  function proxy(req, res, path, upstreamPort) {
    const upstream = http.request({
      host: "127.0.0.1",
      port: upstreamPort,
      path,
      method: req.method,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${upstreamPort}`,
        "x-sqlens-daemon-token": daemonToken,
      },
    }, upstreamRes => {
      res.writeHead(upstreamRes.statusCode || 502, {
        ...upstreamRes.headers,
        ...corsHeaders(req),
      });
      upstreamRes.pipe(res);
    });
    upstream.on("error", error => {
      if (!res.headersSent) { sendJson(res, 502, { error: error.message }); }
      else { res.end(); }
    });
    req.pipe(upstream);
  }

  /**
   * 处理一次 HTTP 请求。
   *
   * /open 使用一次性 gate key 完成页面导航并懒启动 daemon；/ 面向本机
   * 直接下发页面令牌；/api/* 校验页面令牌后转发到 daemon；/app/* 只
   * 提供构建后的静态资源。
   */
  async function handle(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const path = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...corsHeaders(req), "content-length": 0 });
      res.end();
      return;
    }

    if (!loopbackHost(req)) {
      sendJson(res, 421, { error: "Misdirected request" });
      return;
    }

    if (path === "/open") {
      if (url.searchParams.get("k") !== gateKey) {
        sendJson(res, 403, { error: "Invalid key" });
        return;
      }
      try {
        await ensureDaemon();
      } catch (error) {
        sendJson(res, 503, { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      res.writeHead(302, {
        location: appLocation(url, pageToken),
        "cache-control": "no-store",
      });
      res.end();
      return;
    }

    if (path === "/health") {
      sendJson(res, 200, {
        server: SERVER_ID,
        pid: process.pid,
        port: actualPort,
        token: tokenFingerprint(),
      });
      return;
    }

    if (path === "/" || path === "/app") {
      res.writeHead(302, {
        location: appLocation(url, pageToken),
        "cache-control": "no-store",
      });
      res.end();
      return;
    }

    if (path === "/favicon.ico") {
      sendFile(res, pageDir, "icon.svg");
      return;
    }

    if (path.startsWith("/app/")) {
      const relative = path.slice("/app/".length) || "index.html";
      sendFile(res, webRoot, relative);
      return;
    }

    if (path.startsWith("/api/")) {
      const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      if (bearer !== pageToken) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      let current;
      try {
        current = await ensureDaemon();
      } catch (error) {
        sendJson(res, 503, { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      proxy(req, res, path.slice("/api".length) + url.search, current.port);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  }

  server = http.createServer((req, res) => {
    handle(req, res).catch(error => {
      console.error("[sqlens] request failed:", error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      } else {
        res.end();
      }
    });
  });

  /**
   * 监听固定端口。
   *
   * 端口被占用时只重试，不切换端口；这样页面与工具始终指向同一个实例。
   */
  function listenOnce(port) {
    return new Promise((resolveListen, rejectListen) => {
      const onError = error => {
        server.off("listening", onListening);
        rejectListen(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolveListen();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    });
  }

  /** 等待下一次绑定重试，close() 可以提前唤醒。 */
  function waitForRetry() {
    return new Promise(resolveRetry => {
      const timer = setTimeout(resolveRetry, BIND_RETRY_MS);
      wakeBind = () => {
        clearTimeout(timer);
        resolveRetry();
      };
    });
  }

  /**
   * 后台绑定循环。
   *
   * 绑定成功后直接解析 ready；不向插件目录写文件，绑定失败也不会阻塞
   * server()，避免 novadesk 插件宿主进入加载超时。端口被同插件实例占用时
   * 直接接管，保证多个 novadesk 窗口共用同一个页面服务与 daemon。
   */
  async function bindLoop() {
    const delayValue = Number(process.env.SQLENS_BIND_DELAY_MS);
    const delay = Number.isFinite(delayValue) && delayValue >= 0 ? delayValue : 0;
    if (delay > 0) {
      await new Promise(resolveDelay => {
        const timer = setTimeout(resolveDelay, delay);
        wakeBind = () => {
          clearTimeout(timer);
          resolveDelay();
        };
      });
      wakeBind = null;
    }

    let busyLogged = false;
    while (!stopped) {
      try {
        await listenOnce(requested);
        if (stopped) {
          await closeServer();
          return;
        }
        const address = server.address();
        actualPort = typeof address === "object" && address ? address.port : requested;
        console.log(`[sqlens] host listening on http://127.0.0.1:${actualPort}`);
        resolveReady(actualPort);
        return;
      } catch (error) {
        if (error?.code === "EADDRINUSE") {
          if (await probeAdoptable(requested)) {
            adopt(requested);
            return;
          }
          if (!busyLogged) {
            busyLogged = true;
            console.warn(
              `[sqlens] port ${requested} busy; retrying every ${BIND_RETRY_MS / 1000}s`,
            );
          }
          if (stopped) { return; }
          await waitForRetry();
          wakeBind = null;
          continue;
        }
        throw error;
      }
    }
  }

  /** 启动一次绑定流程；接管方退出后会再次调用。 */
  function startBinding() {
    binding = bindLoop().catch(error => {
      console.error("[sqlens] failed to bind host:", error);
      rejectReady(error);
    });
    return binding;
  }

  /** 关闭 HTTP 服务；尽快释放端口，不等待 keep-alive 连接自然结束。 */
  async function closeServer() {
    if (!server || !server.listening) {
      server = null;
      return;
    }
    await new Promise(resolveClose => {
      server.close(resolveClose);
      server.closeAllConnections?.();
    });
    server = null;
  }

  /** 关闭 daemon；先结束 stdin 生命线，超时后再强制终止。 */
  async function stopDaemon() {
    const current = daemon;
    if (!current) { return; }
    try { current.stdin?.end(); } catch { /* 管道可能已关闭 */ }
    for (let index = 0; index < 30; index += 1) {
      if (current.exitCode !== null || current.signalCode !== null) { return; }
      await sleep(100);
    }
    try { current.kill("SIGTERM"); } catch { /* 进程可能已退出 */ }
    await sleep(300);
    if (current.exitCode === null && current.signalCode === null) {
      try { current.kill("SIGKILL"); } catch { /* 进程可能已退出 */ }
    }
  }

  /**
   * 进程退出时的同步清理。
   *
   * 只同步关闭 daemon 的 stdin 生命线；不注册 SIGINT/SIGTERM，避免吞掉
   * novadesk 宿主自身的终止行为。
   */
  const exitCleanup = () => {
    if (daemon) {
      try { daemon.stdin?.destroy(); } catch { /* 管道可能已关闭 */ }
      try { daemon.kill("SIGTERM"); } catch { /* 进程可能已退出 */ }
    }
  };

  installExitHook();
  liveCleanups.add(exitCleanup);

  let binding = Promise.resolve();
  startBinding();

  const tools = createTools({
    getEndpoint: () => ({ port: actualPort, token: pageToken }),
    ensureReady,
  });

  /**
   * 把当前 MCP 端点写入 novadesk Library。
   *
   * 只在服务监听成功或接管同令牌服务后调用；写入失败仅记录日志，
   * 不影响插件与页面启动。
   *
   * @param {{endpoint:string, port:number, token:string}} info 服务信息
   */
  function publishMcp(info) {
    try {
      const result = registerSqlensMcp({
        url: info.endpoint,
        token: info.token,
        ...(process.env.SQLENS_LIBRARY_FILE ? { file: process.env.SQLENS_LIBRARY_FILE } : {}),
      });
      if (result.removed.length > 0) {
        console.log(`[sqlens] 已清理重复的 MCP 条目：${result.removed.join(", ")}`);
      }
      console.log(
        `[sqlens] MCP 已注册到 ${result.file}（${info.endpoint}，${result.updated ? "已更新" : "无变化"}）`,
      );
    } catch (error) {
      console.error(`[sqlens] MCP 注册到 novadesk Library 失败：${error?.message ?? error}`);
    }
  }

  // MCP 服务独立于页面端口启动：页面被接管时仍由本实例维护 MCP 端点，
  // 保证 novadesk 的 Library 配置始终指向一个可用的服务。
  mcp = startMcpServer({
    tools,
    onChange: publishMcp,
  });

  /** 关闭服务与 daemon，供开发脚本和测试使用。 */
  async function close() {
    if (stopped) { return; }
    stopped = true;
    wakeBind?.();
    stopExternalPoll();
    await mcp?.close();
    await binding.catch(() => {});
    await closeServer();
    if (starting) { await starting.catch(() => {}); }
    await stopDaemon();
    liveCleanups.delete(exitCleanup);
  }

  return {
    get port() { return actualPort; },
    /** 是否已经创建 daemon；用于测试和诊断懒启动行为。 */
    get daemonStarted() { return !!daemon; },
    /** 共享 MCP 服务句柄，供诊断与测试使用。 */
    get mcp() { return mcp; },
    token: pageToken,
    get openUrl() {
      if (adoptedPort) {
        // 被接管实例的 /open 由对方 gate key 保护，直接访问根路径即可。
        return `http://127.0.0.1:${adoptedPort}/`;
      }
      return `http://127.0.0.1:${actualPort}/open?k=${gateKey}`;
    },
    tools,
    ready,
    close,
  };
}
