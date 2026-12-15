// Loopback page service. Inventory is projected explicitly: no raw credentials,
// account records, endpoint URLs, server arguments or skill bodies reach HTML.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, link, lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import "../ui/i18n.js";
import { gatewayModelState, list, selected, text } from "./inventory-shapes.mjs";
import { validateLibrary } from "./library-schema.mjs";
import { apiFailure } from "./page-http.mjs";
import { createBackupRoutes } from "./page-routes-backups.mjs";
import { createControlRoutes } from "./page-routes-control.mjs";
import { createInventoryRoutes } from "./page-routes-inventory.mjs";
import { pluginVersion } from "./version.mjs";

export { gatewayModelState, list, selected, policyRows, toolRows } from "./inventory-shapes.mjs";

const { translate, format, localizeVerificationRow, languageFor, message } =
  globalThis.DucoroI18n;

const ERROR_CODES = {
  400: "INVALID_INPUT",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "REQUEST_TOO_LARGE",
  422: "INVALID_INPUT",
  503: "SERVICE_UNAVAILABLE",
};

const STATIC_ASSETS = [
  "index.html",
  "style.css",
  "app.js",
  "drafts.js",
  "model.js",
  "components.js",
  "defaults.js",
  "service-bridge.js",
  "resources.js",
  "reliability.js",
  "verification-tracker.js",
  "backup-files.js",
  "plans.js",
  "control-center.js",
  "task-center.js",
  "bot-inspector.js",
  "preview.js",
  "i18n.js",
  "ducoro.svg",
];

const STATIC_MIME_TYPES = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
};

const jsonFile = async (path) => JSON.parse(await readFile(path, "utf8"));

const tokensEqual = (actual, expected) => {
  if (typeof actual !== "string") return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

export async function inventory({
  options,
  paths,
  run,
  language = "en",
  signal,
  includeCatalog = true,
  includeConnections = true,
  includeLibrary = true,
}) {
  const warnings = [];
  const warningMessages = [];
  const warn = (key, values = []) => {
    warnings.push(format(key, values, language));
    warningMessages.push(message(key, values));
  };
  const read = async (args, label, project) => {
    try {
      const result = await run(args, { timeoutMs: 15000, signal });
      if (!result.ok) throw Error();
      return project(result.json);
    } catch {
      warn("{0}读取失败，请确认 Ducoro 已启动并刷新。", [message(label)]);
      return null;
    }
  };
  const [bots, routes, catalog, library, gateway] = await Promise.all([
    read(["agent", "list"], "Bot 列表", (value) =>
      list(value, ["agents", "bots"]).map((x) => ({
        id: text(x.id),
        name: text(x.name) || text(x.id),
        runtime: text(x.modelPreference?.runtime),
        connectionSlug: text(x.modelPreference?.connectionSlug),
        model: text(x.modelPreference?.model),
      })),
    ),
    includeConnections
      ? read(["connections", "list", "--with-status"], "模型列表", (value) =>
          list(value, ["connections"]),
        )
      : Promise.resolve(null),
    includeCatalog
      ? read(["mcp", "catalog"], "Ducoro 连接器目录", (value) => ({
          sourceStatus: text(value?.connectorSource ?? "ok"),
          items: list(value, [
            "entries",
            "items",
            "connectors",
            "catalog",
            "toolkits",
          ])
            .filter((x) => x.source !== "local")
            .map((x) => ({
              slug: text(x.slug ?? x.toolkit ?? x.id),
              name: text(x.name ?? x.displayName ?? x.slug),
              status: text(
                x.status ??
                  x.connectionStatus ??
                  (x.connected === true ? "connected" : "disconnected"),
              ),
              source: text(x.source),
            }))
            .filter(
              (x) =>
                x.slug &&
                !["__proto__", "constructor", "prototype"].includes(x.slug),
            ),
        }))
      : Promise.resolve(null),
    includeLibrary
      ? jsonFile(paths.library)
          .then((value) => {
            validateLibrary(value);
            if (
              !Array.isArray(value.mcp ?? []) ||
              !Array.isArray(value.skills ?? [])
            ) {
              throw Error();
            }
            return {
              mcp: selected(value.mcp).map((x) => ({ name: text(x.name) })),
              skills: selected(value.skills).map((x) => ({ name: text(x.name) })),
              subagents: (value.subagents ?? [])
                .filter((x) => !x.disabled && x.enabled !== false)
                .map((x) => ({ name: text(x.name) })),
            };
          })
          .catch(() => {
            warn("NovaDesk 资源库读取失败，现有分配会保留。");
            return null;
          })
      : Promise.resolve(null),
    jsonFile(paths.bridge).catch(() => null),
  ]);
  const route = routes?.find((x) => x.slug === options.connectionSlug);
  const models = route
    ? (route.availableModelInfos ?? [])
        .filter((x) => !route.models?.length || route.models.includes(x.id))
        .map((x) => ({ id: text(x.id), name: text(x.name ?? x.id) }))
    : [];
  if (!route && routes) {
    warn("尚未找到 NovaDesk 模型连接，请先在 NovaDesk 中连接 Ducoro。");
  }
  if (catalog && catalog.sourceStatus !== "ok") {
    warn("Ducoro 账户连接器目录暂不可用，请检查账户配对状态。");
  }
  const gatewayState = gatewayModelState(gateway);
  if (gatewayState.status === "unknown") {
    warn("NovaDesk 模型导出暂不可读，期望模型尚未确认。");
  } else if (gatewayState.status === "disconnected") {
    warn("NovaDesk 当前未连接 Ducoro，模型同步将按断开连接设置处理。");
  }
  return {
    bots,
    models,
    defaultModel: gatewayState.model,
    gatewayStatus: gatewayState.status,
    connectionDefaultModel: text(route?.defaultModel),
    connectionPresent: routes ? Boolean(route) : null,
    library,
    catalog,
    warnings,
    warningMessages,
    updatedAt: new Date().toISOString(),
  };
}

export async function createPageService({
  options,
  paths,
  stateDir,
  run,
  trigger,
  getReport,
  getProgress = () => ({ current: null, history: [] }),
  getModelCatalog,
  log = () => {},
  retryDelayMs = 500,
}) {
  await mkdir(stateDir, { recursive: true });
  const tokenFile = join(stateDir, "page-token");
  const tempTokenFile = join(stateDir, `.page-token.${randomUUID()}.tmp`);
  try {
    const handle = await open(tempTokenFile, "wx", 0o600);
    try {
      await handle.writeFile(randomBytes(32).toString("hex"));
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(tempTokenFile, tokenFile);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  } finally {
    await unlink(tempTokenFile).catch(() => {});
  }
  let token = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    const info = await lstat(tokenFile).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isFile()) {
      throw Error("页面令牌文件无效");
    }
    if ((info.mode & 0o777) !== 0o600) {
      await chmod(tokenFile, 0o600).catch(() => {});
    }
    token = (await readFile(tokenFile, "utf8")).trim();
    if (/^[a-f0-9]{64}$/.test(token)) break;
    if (token.length > 0 || attempt === 4) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error("页面令牌文件无效");
  const root = fileURLToPath(new URL("../ui/", import.meta.url));
  let port = options.servicePort ?? 3487;
  let lastVerification = null;
  const setLastVerification = (value) => {
    if (value === null) {
      lastVerification = null;
      return;
    }
    const nextTime = Date.parse(value?.startedAt ?? "");
    const prevTime = Date.parse(lastVerification?.startedAt ?? "");
    if (
      lastVerification &&
      Number.isFinite(prevTime) &&
      (!Number.isFinite(nextTime) || nextTime < prevTime)
    ) {
      return;
    }
    lastVerification = value;
  };
  const serviceController = new AbortController();

  const routeHandlers = [
    createBackupRoutes({ options, stateDir, setLastVerification }),
    createControlRoutes({
      options,
      paths,
      stateDir,
      run,
      trigger,
      getReport,
      getProgress,
      serviceSignal: serviceController.signal,
      setLastVerification,
      log,
    }),
    createInventoryRoutes({
      options,
      paths,
      stateDir,
      run,
      trigger,
      getReport,
      getModelCatalog,
      getLastVerification: () => lastVerification,
      inventory,
    }),
  ];

  const server = createServer(async (req, res) => {
    const requestController = new AbortController();
    const cancelRequest = () => {
      if (!res.writableEnded) requestController.abort();
    };
    req.once("aborted", cancelRequest);
    res.once("close", cancelRequest);
    const language = languageFor(req.headers["x-ducoro-language"]);
    const reply = (code, body, type = "application/json; charset=utf-8") => {
      if (res.headersSent || res.writableEnded || res.destroyed) return;
      if (type.startsWith("application/json") && body?.error) {
        body = {
          ...body,
          errorCode: body.errorCode ?? ERROR_CODES[code] ?? "REQUEST_FAILED",
          error: translate(body.error, language),
          errorMessage: message(body.error),
        };
      }
      if (type.startsWith("application/json") && body?.rows) {
        body = {
          ...body,
          rows: body.rows.map((row) =>
            typeof row.message === "string" ? localizeVerificationRow(row, language) : row,
          ),
        };
      }
      const payload = type.startsWith("application/json") ? JSON.stringify(body) : body;
      const headers = {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      };
      if (req.method !== "GET" && req.method !== "HEAD" && !req.readableEnded && !req.destroyed) {
        const contentLength = Number(req.headers["content-length"]);
        if (code === 413 || (Number.isFinite(contentLength) && contentLength > 64 * 1024)) {
          headers.Connection = "close";
        } else {
          req.resume();
        }
      }
      res.writeHead(code, headers);
      res.end(payload);
    };

    try {
      // Explicit Host checks stop DNS rebinding. NovaDesk's proxy rewrites Host.
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
        return reply(403, { error: "访问地址无效" });
      }
      let url;
      try {
        url = new URL(req.url, `http://127.0.0.1:${port}`);
      } catch {
        return reply(400, { error: "访问地址无效" });
      }
      const path = url.pathname.replace(/^\//, "");
      if (path.startsWith("api/")) {
        const origin = req.headers.origin;
        if (origin && origin !== "null" && origin !== `http://${req.headers.host}`) {
          return reply(403, { error: "请求来源无效" });
        }
        if (origin === "null") {
          res.setHeader("Access-Control-Allow-Origin", "null");
          res.setHeader("Vary", "Origin");
        }
        if (req.method === "OPTIONS") {
          res.setHeader("Access-Control-Allow-Methods", "GET, POST");
          res.setHeader(
            "Access-Control-Allow-Headers",
            "X-Ducoro-Token, X-Ducoro-Language, X-Ducoro-Inventory, Content-Type",
          );
          return reply(204, "", "text/plain");
        }
        if (!tokensEqual(req.headers["x-ducoro-token"], token)) {
          return reply(403, { error: "页面连接已更新，请重新读取页面" });
        }
        const context = {
          req,
          path,
          url,
          language,
          signal: requestController.signal,
          reply,
        };
        for (const handleRoute of routeHandlers) {
          if (await handleRoute(context)) return;
        }
        return reply(404, { error: "操作不存在" });
      }
      if (req.method !== "GET") return reply(405, { error: "不支持此操作" });
      const file = path || "index.html";
      if (!STATIC_ASSETS.includes(file)) return reply(404, { error: "文件不存在" });
      let body = await readFile(join(root, file));
      if (file === "index.html") {
        body = Buffer.from(
          body
            .toString()
            .replace("<!--PLUGIN_VERSION-->", pluginVersion)
            .replace(
              "<!--SERVICE_TOKEN-->",
              `<meta name="ducoro-token" content="${token}">`,
            ),
        );
        // Explicit loopback sources work inside WebKit's opaque sandbox.
        const origin = `http://${req.headers.host}`;
        res.setHeader(
          "Content-Security-Policy",
          [
            "sandbox allow-scripts allow-downloads",
            "default-src 'none'",
            `script-src 'self' ${origin}`,
            `style-src 'self' 'unsafe-inline' ${origin}`,
            `img-src 'self' data: ${origin}`,
            `connect-src 'self' ${origin}`,
            "frame-ancestors 'self' wails://localhost http://127.0.0.1:* http://localhost:*",
          ].join("; "),
        );
      }
      reply(200, body, STATIC_MIME_TYPES[file.split(".").pop()]);
    } catch (error) {
      const failure = apiFailure(error);
      reply(failure.status, failure.body);
    }
  });

  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;

  // Hosts overlap during reload. Keep trying after the old listener exits,
  // without closing or replacing a listener owned by another process.
  let closed = false;
  let retryTimer = null;
  let listening = false;
  let warned = false;
  let inFlightListen = null;
  const onServerError = (error) => {
    log(`Ducoro page service error: ${error?.message ?? error}`);
  };
  const listen = () => {
    const attempt = new Promise((resolve, reject) => {
      if (closed) return resolve();
      const onError = (error) => {
        server.removeListener("listening", onListening);
        if (error.code !== "EADDRINUSE") return reject(error);
        if (!warned) {
          log("Ducoro page service port is busy; waiting to reconnect");
          warned = true;
        }
        if (!closed) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            void listen().catch(() => log("Ducoro page service could not restart"));
          }, retryDelayMs);
          retryTimer.unref?.();
        }
        resolve();
      };
      const onListening = () => {
        server.removeListener("error", onError);
        if (closed) {
          server.close();
          resolve();
          return;
        }
        server.on("error", onServerError);
        port = server.address().port;
        listening = true;
        if (warned) log("Ducoro page service reconnected");
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    });
    inFlightListen = attempt;
    void attempt.finally(() => {
      if (inFlightListen === attempt) inFlightListen = null;
    });
    return attempt;
  };
  await listen();
  server.unref();
  return {
    get url() {
      return `http://127.0.0.1:${port}`;
    },
    get listening() {
      return listening;
    },
    close: async () => {
      closed = true;
      serviceController.abort();
      clearTimeout(retryTimer);
      retryTimer = null;
      listening = false;
      if (inFlightListen) {
        await inFlightListen.catch(() => {});
      }
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
