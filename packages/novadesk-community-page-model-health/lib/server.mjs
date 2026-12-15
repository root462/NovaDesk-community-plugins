import { createServer } from "node:http";
import { readFile, readFileSync } from "node:fs";
import { readFile as readFileAsync } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { listModels } from "./gateway.mjs";
import { createHealthRunner } from "./health.mjs";
import { createStore } from "./store.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const UI_ROOT = join(ROOT, "ui");
const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function corsHeaders(request) {
  return {
    "access-control-allow-origin": request.headers.origin === "null" ? "null" : "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    vary: "Origin",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  };
}

function send(request, response, status, body, type = "application/json; charset=utf-8") {
  const data = typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
  response.writeHead(status, { "content-type": type, ...corsHeaders(request) });
  response.end(data);
}

async function readBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 256 * 1024) throw new Error("请求太大（上限 256KB）");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("请求不是合法 JSON"); }
}

export async function startServer({ configDir, options = {}, runner: injectedRunner } = {}) {
  const preferredPort = Number(options.port || process.env.NOVADESK_HEALTH_PORT || 3486);
  const store = createStore(configDir || process.env.NOVADESK_HEALTH_DATA || undefined);
  const runner = injectedRunner || createHealthRunner({ persist: (run) => store.saveRun(run) });
  const ownOrigins = new Set();
  let modelsCache = { at: 0, models: [] };

  async function getModels(refresh = false) {
    if (!refresh && modelsCache.models.length && Date.now() - modelsCache.at < 30_000) return modelsCache.models;
    const models = await listModels(options);
    modelsCache = { at: Date.now(), models };
    return models;
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const path = url.pathname;
    const origin = request.headers.origin;
    // 页面在 sandbox 中 Origin=null；也允许本服务自身。拒绝其他网站替用户烧额度。
    if (origin && origin !== "null" && !ownOrigins.has(origin)) {
      return send(request, response, 403, { error: "只允许 NovaDesk 插件页访问" });
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204, corsHeaders(request));
      return response.end();
    }

    try {
      if (path.startsWith("/api/")) {
        if (path === "/api/ping" && request.method === "GET") {
          return send(request, response, 200, { ok: true, service: "novadesk-model-health", port: server.address()?.port, version: VERSION });
        }
        if (path === "/api/bootstrap" && request.method === "GET") {
          let models = [];
          let gatewayError = "";
          try { models = await getModels(url.searchParams.get("refresh") === "1"); }
          catch (error) { gatewayError = String(error?.message || error); }
          return send(request, response, 200, {
            version: VERSION,
            models,
            settings: await store.settings(),
            history: await store.history(),
            run: runner.snapshot(),
            error: gatewayError,
          });
        }
        if (path === "/api/models" && request.method === "GET") {
          try { return send(request, response, 200, { models: await getModels(true) }); }
          catch (error) { return send(request, response, 502, { error: String(error?.message || error), models: [] }); }
        }
        if (path === "/api/settings" && request.method === "POST") {
          return send(request, response, 200, await store.saveSettings(await readBody(request)));
        }
        if (path === "/api/history" && request.method === "GET") {
          return send(request, response, 200, { history: await store.history() });
        }
        if (path === "/api/run" && request.method === "GET") {
          return send(request, response, 200, { run: runner.snapshot() });
        }
        if (path === "/api/run" && request.method === "POST") {
          const body = await readBody(request);
          const settings = await store.settings();
          try {
            const run = runner.start(body.models, {
              timeoutMs: body.timeoutMs || settings.timeoutMs,
              concurrency: body.concurrency || settings.concurrency,
              names: body.names || {},
              gateway: options.gateway || "",
            });
            return send(request, response, 202, { run });
          } catch (error) {
            return send(request, response, error?.code === "RUNNING" ? 409 : 400, { error: String(error?.message || error) });
          }
        }
        if (path === "/api/run/stop" && request.method === "POST") {
          return send(request, response, 200, { stopped: runner.stop() });
        }
        return send(request, response, 404, { error: `没有这个接口：${path}` });
      }

      const decoded = decodeURIComponent(path);
      const file = resolve(UI_ROOT, `.${decoded === "/" ? "/index.html" : decoded}`);
      const rel = relative(UI_ROOT, file);
      if (rel.startsWith(`..${sep}`) || rel === ".." || resolve(file) === resolve(UI_ROOT)) {
        return send(request, response, 403, "forbidden", "text/plain; charset=utf-8");
      }
      try {
        const data = await readFileAsync(file);
        return send(request, response, 200, data, MIME[extname(file).toLowerCase()] || "application/octet-stream");
      } catch {
        return send(request, response, 404, "没有这个文件", "text/plain; charset=utf-8");
      }
    } catch (error) {
      if (!response.headersSent) return send(request, response, 500, { error: String(error?.message || error) });
      response.end();
    }
  });

  function bind(port) {
    return new Promise((resolveBind, rejectBind) => {
      const onError = (error) => { server.removeListener("listening", onListening); rejectBind(error); };
      const onListening = () => { server.removeListener("error", onError); resolveBind(); };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    });
  }

  let lastError;
  for (const port of [preferredPort, preferredPort + 1, preferredPort + 2, preferredPort + 3]) {
    try {
      // 页面始终导航到 3486。重复加载时复用已经启动的本插件服务，
      // 不要让第二个进程占 3487，否则沙箱页会显示连接被拒绝。
      const response = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const body = await response.json();
        if (body.service === "novadesk-model-health") throw new Error(`模型体检服务已在 127.0.0.1:${port} 运行`);
      }
    } catch (error) {
      if (String(error?.message || error).startsWith("模型体检服务已在")) throw error;
    }
    try {
      await bind(port);
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (error?.code !== "EADDRINUSE") throw error;
    }
  }
  if (lastError) throw lastError;
  const actualPort = server.address().port;
  ownOrigins.add(`http://127.0.0.1:${actualPort}`);
  ownOrigins.add(`http://localhost:${actualPort}`);

  return {
    port: actualPort,
    server,
    runner,
    store,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}
