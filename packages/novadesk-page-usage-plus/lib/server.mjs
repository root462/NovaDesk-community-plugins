// 页面真正的界面与数据接口：127.0.0.1:<port>。
//
// 为什么要有它：novadesk 的插件页面跑在 sandbox="allow-scripts" 的 frame 里，
// CSP 是 connect-src 'none'，页面自己不能 fetch。官方支持的路子是
// 「带路页把自己导航到插件的本地服务」（novadesk.page.service + 宿主的 server()），
// 真界面由服务提供——这时 CSP 由本服务自己写，页面就能取数了。
//
// 沙盒 frame 的 origin 是 opaque，WebKit 不认 'self'，所以 CSP 与 CORS 都写完整源。
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { annualWindow, createAnnualUsageReader } from "./annual-usage.mjs";
import { createAnnualCache } from "./annual-cache.mjs";
import { balanceHistoryTarget, buildBalances } from "./balances.mjs";
import { buildBalanceTrend } from "./balance-trends.mjs";
import { buildSearchBalances } from "./search-balances.mjs";
import { buildUsage, PERIODS, USAGE_SECTIONS } from "./data.mjs";
import { novadeskConfigDir } from "./config.mjs";

const UI_DIR = fileURLToPath(new URL("../ui/", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const logPrefix = `[${manifest.name}]`;
const brandIcon = new URL("../" + manifest.novadesk.page.icon, import.meta.url);
const repository = new URL(manifest.repository.url.replace(/^git\+/, "").replace(/\.git$/, ""));
const runFile = promisify(execFile);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};
const CACHE_MS = 15_000;

function escapeText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function openRepository() {
  // The destination comes from the installed manifest, never the request.
  const link = repository.href;
  const options = { timeout: 5000, windowsHide: true };
  if (process.platform === "darwin") return runFile("/usr/bin/open", [link], options);
  if (process.platform === "win32") return runFile("rundll32.exe", ["url.dll,FileProtocolHandler", link], options);
  return runFile("xdg-open", [link], options);
}

function originOf(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = String(req.headers.host || "127.0.0.1");
  return `${proto}://${host}`;
}

function policy(origin) {
  return [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src 'self' ${origin}`,
    `style-src 'self' ${origin} 'unsafe-inline'`,
    `img-src 'self' ${origin} data:`,
    `font-src 'self' ${origin}`,
    `connect-src 'self' ${origin}`,
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

// 只让「本页 / 沙盒 frame（Origin: null）」读接口，别的网站发来的请求一律拒绝。
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // 直接打开本页，或沙盒 frame 的导航
  if (origin === "null") return true; // 沙盒 frame 里的 fetch
  try {
    return new URL(origin).host === String(req.headers.host || "");
  } catch {
    return false;
  }
}

function localServiceHost(req) {
  const port = req.socket.localPort;
  return req.headers.host === `127.0.0.1:${port}` || req.headers.host === `localhost:${port}`;
}

function send(rw, status, type, body, headers) {
  rw.writeHead(status, {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    ...headers,
  });
  rw.end(body);
}

async function serveStatic(rw, req, pathname, balanceToken) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  if (rel.includes("..")) return send(rw, 400, "text/plain; charset=utf-8", "bad path");
  let body;
  try {
    body = await readFile(rel === "icon.png" ? brandIcon : join(UI_DIR, rel));
  } catch {
    return send(rw, 404, "text/plain; charset=utf-8", "not found");
  }
  const type = MIME[extname(rel)] || "application/octet-stream";
  const hasBalanceToken = rel === "index.html" && localServiceHost(req);
  if (rel === "index.html") {
    const metadata = [
      `<meta name="usage-plus-version" content="${escapeText(manifest.version)}">`,
      `<meta name="usage-plus-repository" content="${escapeText(repository.href)}">`,
    ];
    if (hasBalanceToken) metadata.push(`<meta name="usage-plus-balance-token" content="${balanceToken}">`);
    body = body.toString().replace("</head>", `${metadata.join("\n")}\n</head>`);
  }
  rw.writeHead(200, {
    "Content-Type": type,
    "Content-Security-Policy": policy(originOf(req)),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": hasBalanceToken ? "no-store" : "no-cache",
  });
  rw.end(body);
}

export function createHandler({ dir = novadeskConfigDir(), openProject = openRepository, annualCache, billingCacheDir } = {}) {
  const cache = new Map();
  const inflight = new Map();
  const readAnnualUsage = createAnnualUsageReader(dir, annualCache);
  // Origin: null is shared by all sandboxed frames. Balances and annual usage
  // need a token delivered only in this service's HTML, without CORS.
  const balanceToken = randomUUID();

  async function cached(key, refresh, load) {
    if (inflight.has(key)) return inflight.get(key);
    const hit = cache.get(key);
    if (!refresh && hit && Date.now() - hit.at < CACHE_MS) return hit.data;
    const pending = load()
      .then((data) => {
        cache.set(key, { at: Date.now(), data });
        return data;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, pending);
    return pending;
  }

  function dataFor(period, section, refresh) {
    const key = section === "tavily" ? section : `${period}:${section || "all"}`;
    return cached(key, refresh, () => buildUsage({
      dir,
      period,
      section,
      billingCacheDir,
      getOverview: () => dataFor(period, "overview", !section && refresh),
    }));
  }

  function balancesFor(refresh = false) {
    return cached("balances:main", refresh, () => buildBalances({ dir }));
  }

  return async (req, rw) => {
    let url;
    try {
      url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    } catch {
      return send(rw, 400, "text/plain; charset=utf-8", "bad url");
    }
    const path = url.pathname;

    if (path === "/api/usage/annual") {
      const type = "application/json; charset=utf-8";
      if (!localServiceHost(req) || !originAllowed(req)) return send(rw, 403, type, '{"error":"forbidden"}');
      const cors = { "Access-Control-Allow-Origin": "*" };
      if (req.method === "OPTIONS") {
        rw.writeHead(204, { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Allow-Headers": "Authorization" });
        return rw.end();
      }
      if (req.method !== "GET") return send(rw, 405, type, '{"error":"method not allowed"}', cors);
      if (req.headers.authorization !== `Bearer ${balanceToken}`) return send(rw, 403, type, '{"error":"forbidden"}');
      const window = annualWindow(url.searchParams.get("year"));
      if (!window) return send(rw, 400, type, '{"error":"invalid year"}', cors);
      try {
        const data = await readAnnualUsage(window, { refresh: url.searchParams.get("refresh") === "1" });
        if (data.days.length) return send(rw, 200, type, JSON.stringify(data), cors);
      } catch {
        /* Report unavailable data without sending local gateway details. */
      }
      return send(rw, 502, type, '{"error":"Annual usage unavailable"}', cors);
    }

    const repositoryLink = path === "/api/repository";
    const history = path === "/api/balances/trend";
    if (path === "/api/data" || path === "/api/balances" || history || repositoryLink) {
      if (!originAllowed(req)) return send(rw, 403, "application/json; charset=utf-8", '{"error":"forbidden"}');
      const balances = path === "/api/balances";
      if (balances || history || repositoryLink) {
        if (!localServiceHost(req)) return send(rw, 403, "application/json; charset=utf-8", '{"error":"forbidden"}');
        const method = repositoryLink ? "POST" : "GET";
        if (req.method === "OPTIONS") {
          rw.writeHead(204, {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": method,
            "Access-Control-Allow-Headers": "Authorization",
          });
          return rw.end();
        }
        if (req.method !== method) return send(rw, 405, "text/plain; charset=utf-8", "method not allowed");
        if (req.headers.authorization !== `Bearer ${balanceToken}`) {
          return send(rw, 403, "application/json; charset=utf-8", '{"error":"forbidden"}');
        }
      }
      if (repositoryLink) {
        const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
        try {
          await openProject();
          rw.writeHead(204, headers);
        } catch {
          rw.writeHead(502, headers);
        }
        return rw.end();
      }
      if (history) {
        const type = "application/json; charset=utf-8";
        const cors = { "Access-Control-Allow-Origin": "*" };
        const id = url.searchParams.get("id") || "";
        if (!/^[a-f0-9]{32}$/.test(id)) return send(rw, 400, type, '{"error":"invalid balance id"}', cors);
        try {
          const target = balanceHistoryTarget(await balancesFor(), id);
          if (!target) return send(rw, 404, type, '{"error":"unknown balance id"}', cors);
          return send(rw, 200, type, JSON.stringify(await buildBalanceTrend({ dir, target })), cors);
        } catch {
          return send(rw, 502, type, '{"error":"Balance history unavailable"}', cors);
        }
      }
      const period = PERIODS.includes(url.searchParams.get("period")) ? url.searchParams.get("period") : "today";
      const section = url.searchParams.get("section");
      const validSection = balances ? section === "search" : USAGE_SECTIONS.includes(section);
      if (section !== null && !validSection) {
        return send(rw, 400, "application/json; charset=utf-8", '{"error":"unknown section"}');
      }
      const refresh = url.searchParams.get("refresh") === "1";
      try {
        const data = !balances ? await dataFor(period, section, refresh)
          : section === "search" ? await cached("balances:search", refresh, () => buildSearchBalances({ dir }))
          : await balancesFor(refresh);
        rw.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        });
        rw.end(JSON.stringify(data));
      } catch (err) {
        rw.writeHead(500, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        rw.end(JSON.stringify({ ok: false, error: String(err?.message || err), warnings: [String(err?.message || err)] }));
      }
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(rw, 405, "text/plain; charset=utf-8", "method not allowed");
    }
    return serveStatic(rw, req, path, balanceToken);
  };
}

// 起服务。
//
// 关键：不能等端口。novadesk 重启插件宿主时，旧宿主还握着端口直到新宿主就绪；
// 如果 server() 在这里 await 端口，插件加载会一直等到 novadesk 的 20 秒超时，
// 整个插件被判为加载失败。所以这里立即返回，端口在后台等（每 500ms 一次，
// 最多 60 秒），拿到就起。
// 宿主交接：novadesk 起新宿主时，旧宿主可能还握着端口好几分钟（它要等新宿主就绪，
// 而新宿主又在等端口，谁都不动）。所以走一个「认领文件」：每个宿主启动时把带随机
// nonce 的认领写进临时目录，旧宿主每 500ms 看一眼；发现 nonce 不是自己的，就主动
// 关掉监听让位。这样交接是秒级的，不靠超时。
const claimPath = (port) => join(tmpdir(), `novadesk-usage-plus-${port}.claim`);

export function startServer({ port = 3486, onListening, handoff = false, annualCacheDir } = {}) {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  const path = typeof annualCacheDir === "string" && isAbsolute(annualCacheDir)
    ? annualCacheDir : join(base, "novadesk-page-usage-plus");
  const server = createServer(createHandler({ annualCache: createAnnualCache(path) }));
  const nonce = randomUUID();
  let tries = 0;
  let resolveReady;
  const ready = new Promise((resolve) => (resolveReady = resolve));

  // 认领只在插件宿主里用：命令行单独起服务（调界面）时不该把 novadesk 里的实例顶掉
  let yielded = false;
  const claimWatch = handoff
    ? setInterval(() => {
    let cur;
    try {
      cur = JSON.parse(readFileSync(claimPath(port), "utf8"));
    } catch {
      return;
    }
    if (!cur?.nonce || cur.nonce === nonce) return;
    // 新宿主已经接手：让位
    yielded = true;
    clearInterval(claimWatch);
    try {
      server.close();
    } catch {
      /* 已经关了 */
    }
    console.log(`${logPrefix} 有新宿主接手，旧服务让出端口`);
  }, 500)
    : null;
  claimWatch?.unref?.();

  if (handoff) {
    try {
      writeFileSync(claimPath(port), JSON.stringify({ nonce, pid: process.pid, at: Date.now() }));
    } catch {
      /* 写不了认领文件就退回纯重试 */
    }
  }

  // 只挂一次监听器：每次重试都挂一个会把 EventEmitter 的监听器堆到上限
  // （MaxListenersExceededWarning: 11 listening listeners …）。
  // 上一个宿主可能握着端口几十秒（novadesk 先起新宿主、再停旧的），所以等的
  // 时间要给够：30 分钟，一分钟只提一次。早先只等 60 秒，旧宿主晚松手时就
  // 彻底起不来，页面一直连不上。
  server.on("error", (err) => {
    if (yielded) return;
    if (err?.code === "EADDRINUSE" && tries++ < 3600) {
      if (tries === 1 || tries % 120 === 0) {
        console.log(`${logPrefix} 端口 ${port} 还占着，等它松手…（已等 ${Math.round((tries * 0.5) / 60)} 分钟）`);
      }
      setTimeout(() => server.listen(port, "127.0.0.1"), 500);
      return;
    }
    console.error(`${logPrefix} 服务起不来：${err?.message || err}`);
    resolveReady(0);
  });
  server.on("listening", () => {
    const actual = server.address()?.port || port;
    onListening?.(actual);
    resolveReady(actual);
  });
  server.listen(port, "127.0.0.1");

  return {
    port,
    ready,
    get listening() {
      return server.listening;
    },
    close: () => {
      if (claimWatch) clearInterval(claimWatch);
      server.close();
    },
  };
}

// 直接跑：node lib/server.mjs --port 3486
const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked) {
  const argPort = Number(process.argv[process.argv.indexOf("--port") + 1]);
  const port = Number.isFinite(argPort) && argPort > 0 ? argPort : 3486;
  startServer({ port, onListening: (p) => console.log(`${logPrefix} http://127.0.0.1:${p}/`) });
}
