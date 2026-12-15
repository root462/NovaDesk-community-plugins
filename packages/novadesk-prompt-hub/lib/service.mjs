// The local service behind the page. It binds 127.0.0.1 only, checks the
// Host header and a per-run token, answers the opaque-origin frame's
// preflight, and owns the file, the clipboard and the backup folder. The
// page never names a path: every operation is one of these routes.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBackup, mergeBackupState, parseBackup } from "./backup.mjs";
import { copyText } from "./clipboard.mjs";
import { AppError, invalidInput } from "./errors.mjs";
import {
  DEFAULT_PORT,
  MAX_BACKUP_BYTES,
  MAX_CLIPBOARD_BYTES,
  MAX_JSON_BYTES,
  portCandidates,
} from "./limits.mjs";
import { isObject } from "./model.mjs";
import { defaultDataDir, defaultDownloadsDir } from "./paths.mjs";
import { PreferencesStore } from "./preferences.mjs";
import { PromptStore } from "./store.mjs";

const APP_DIR = fileURLToPath(new URL("../app/", import.meta.url));
const DEFAULT_RUNTIME_FILE = path.join(
  fileURLToPath(new URL("../page/", import.meta.url)),
  "runtime.js",
);
const RUNTIME_HEARTBEAT_MS = 5000;
const MAX_JSON = MAX_JSON_BYTES;
const MAX_IMPORT = MAX_BACKUP_BYTES;
const MAX_CLIPBOARD = MAX_CLIPBOARD_BYTES;
const PREVIEW_TTL_MS = 10 * 60_000;
const MAX_PENDING = 3;

const STATIC = new Map([
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/search.cjs", ["search.cjs", "text/javascript; charset=utf-8"]],
  ["/icon.svg", ["icon.svg", "image/svg+xml"]],
]);

function appPolicy(port) {
  const origin = `http://127.0.0.1:${port}`;
  return [
    "default-src 'none'",
    `script-src ${origin} 'self'`,
    `style-src ${origin} 'self' 'unsafe-inline'`,
    `img-src ${origin} 'self' data:`,
    `font-src ${origin} 'self'`,
    `connect-src ${origin} 'self'`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join("; ");
}

function sendText(res, status, text) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(text);
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(data);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new AppError("too_large", "请求内容过大", 413));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

async function readJson(req, limit) {
  const buffer = await readBody(req, limit);
  if (!buffer.length) return {};
  let value;
  try {
    value = JSON.parse(buffer.toString("utf8"));
  } catch {
    throw new AppError("invalid_json", "请求内容不是有效的 JSON", 400);
  }
  if (!isObject(value)) throw new AppError("invalid_json", "请求内容必须是 JSON 对象", 400);
  return value;
}

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join("") + "-" + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join("");
}

async function writeBackup(downloadsDir, snapshot) {
  try {
    await fs.mkdir(downloadsDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new AppError(
      "backup_write_failed",
      `无法创建备份目录（${downloadsDir}）：${error.message}`,
      500,
    );
  }
  const data = JSON.stringify(snapshot, null, 2) + "\n";
  const size = Buffer.byteLength(data, "utf8");
  if (size > MAX_BACKUP_BYTES) {
    throw new AppError(
      "backup_too_large",
      `备份需要 ${Math.ceil(size / 1024 / 1024)} MB，超过可恢复上限 ${Math.floor(
        MAX_BACKUP_BYTES / 1024 / 1024,
      )} MB；未写入文件，请先减少数据`,
      413,
    );
  }
  const base = `novadesk-prompt-hub-${stamp()}`;
  for (let index = 0; index < 100; index += 1) {
    const name = index === 0 ? `${base}.json` : `${base}-${index + 1}.json`;
    const file = path.join(downloadsDir, name);
    try {
      await fs.writeFile(file, data, { flag: "wx", mode: 0o600 });
      return { path: file, name };
    } catch (error) {
      if (error.code === "EEXIST") continue;
      throw new AppError(
        "backup_write_failed",
        `无法写入备份文件（${downloadsDir}）：${error.message}`,
        500,
      );
    }
  }
  throw new AppError("backup_write_failed", "无法生成不重名的备份文件", 500);
}

export function createService(options = {}) {
  const port = Number.isInteger(options.port) ? options.port : DEFAULT_PORT;
  const candidates = portCandidates(port, options.portSpan);
  const token = options.token || randomBytes(32).toString("hex");
  const dataDir = options.dataDir || options.store?.dataDir || defaultDataDir();
  const store = options.store || new PromptStore({ dir: dataDir });
  const preferences = options.preferences || new PreferencesStore({ dir: dataDir });
  const downloadsDir = options.downloadsDir || defaultDownloadsDir();
  const clipboard = options.clipboard || copyText;
  const logger = options.logger || console;
  const runtimeFile =
    options.runtimeFile === undefined ? DEFAULT_RUNTIME_FILE : options.runtimeFile;
  const runtimeHeartbeatMs = options.runtimeHeartbeatMs || RUNTIME_HEARTBEAT_MS;
  const instanceId = randomUUID();

  let server = null;
  let boundPort = null;
  let closed = false;
  let listening = false;
  let runtimeTimer = null;
  const pendingImports = new Map();

  function originAllowed(origin) {
    if (origin === undefined || origin === null) return true;
    if (origin === "null") return true;
    return origin === `http://127.0.0.1:${boundPort}`;
  }

  function setCors(res, origin) {
    if (origin === "null") res.setHeader("Access-Control-Allow-Origin", "null");
    else if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    if (origin) res.setHeader("Vary", "Origin");
  }

  function tokenOk(req) {
    const given = req.headers["x-prompt-hub-token"];
    if (typeof given !== "string" || given.length !== token.length) return false;
    return timingSafeEqual(Buffer.from(given), Buffer.from(token));
  }

  function prunePending() {
    const now = Date.now();
    for (const [id, entry] of pendingImports) {
      if (entry.expiresAt < now) pendingImports.delete(id);
    }
    while (pendingImports.size > MAX_PENDING) {
      const oldest = pendingImports.keys().next().value;
      pendingImports.delete(oldest);
    }
  }

  async function serveApp(req, res) {
    let html;
    try {
      html = await fs.readFile(path.join(APP_DIR, "index.html"), "utf8");
    } catch (error) {
      throw new AppError("missing_asset", `无法读取界面文件：${error.message}`, 500);
    }
    html = html
      .replaceAll("__PROMPT_HUB_TOKEN__", () => token)
      .replaceAll("__PROMPT_HUB_MAX_IMPORT__", () => String(MAX_IMPORT));
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": appPolicy(boundPort),
    });
    res.end(req.method === "HEAD" ? undefined : html);
  }

  async function serveStatic(req, res, pathname) {
    if (pathname === "/" || pathname === "/index.html") return serveApp(req, res);
    const entry = STATIC.get(pathname);
    if (!entry) return sendText(res, 404, "Not Found");
    let data;
    try {
      data = await fs.readFile(path.join(APP_DIR, entry[0]));
    } catch {
      return sendText(res, 404, "Not Found");
    }
    res.writeHead(200, {
      "Content-Type": entry[1],
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  async function api(req, res, url) {
    const pathname = url.pathname;
    const method = req.method;

    if (pathname === "/api/state" && method === "GET") {
      return sendJson(res, 200, await store.state());
    }

    if (pathname === "/api/preferences" && method === "GET") {
      return sendJson(res, 200, await preferences.get());
    }

    if (pathname === "/api/preferences" && (method === "PUT" || method === "PATCH")) {
      const body = await readJson(req, MAX_JSON);
      if (!Object.prototype.hasOwnProperty.call(body, "theme")) {
        throw invalidInput("theme 字段不能为空");
      }
      return sendJson(res, 200, await preferences.set(body.theme));
    }

    if (pathname === "/api/prompts" && method === "POST") {
      const body = await readJson(req, MAX_JSON);
      return sendJson(res, 201, await store.createPrompt(body));
    }

    let match = pathname.match(/^\/api\/prompts\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === "PUT" || method === "PATCH") {
        const body = await readJson(req, MAX_JSON);
        return sendJson(res, 200, await store.updatePrompt(id, body));
      }
      if (method === "DELETE") {
        return sendJson(res, 200, await store.deletePrompt(id));
      }
    }

    if (pathname === "/api/categories" && method === "POST") {
      const body = await readJson(req, MAX_JSON);
      return sendJson(res, 201, await store.createCategory(body.name));
    }

    match = pathname.match(/^\/api\/categories\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === "PATCH" || method === "PUT") {
        const body = await readJson(req, MAX_JSON);
        return sendJson(res, 200, await store.renameCategory(id, body.name));
      }
      if (method === "DELETE") {
        return sendJson(res, 200, await store.deleteCategory(id));
      }
    }

    if (pathname === "/api/backup/export" && method === "POST") {
      const state = await store.state();
      const written = await writeBackup(downloadsDir, buildBackup(state));
      return sendJson(res, 200, {
        path: written.path,
        file: written.name,
        prompts: state.prompts.length,
        categories: state.categories.length,
      });
    }

    if (pathname === "/api/backup/import/preview" && method === "POST") {
      const text = (await readBody(req, MAX_IMPORT)).toString("utf8");
      let raw;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new AppError("invalid_backup", "备份文件不是有效的 JSON", 400);
      }
      const backup = parseBackup(raw);
      const current = await store.state();
      const preview = mergeBackupState(current, backup);
      const previewId = randomUUID();
      pendingImports.set(previewId, { backup, expiresAt: Date.now() + PREVIEW_TTL_MS });
      prunePending();
      return sendJson(res, 200, { previewId, summary: preview.summary });
    }

    if (pathname === "/api/backup/import/apply" && method === "POST") {
      const body = await readJson(req, MAX_JSON);
      const previewId = String(body.previewId || "");
      const entry = pendingImports.get(previewId);
      if (!entry || entry.expiresAt < Date.now()) {
        pendingImports.delete(previewId);
        throw new AppError("preview_expired", "导入预览已失效，请重新选择文件", 410);
      }
      pendingImports.delete(previewId);
      const summary = await store.mergeBackup(entry.backup);
      return sendJson(res, 200, { summary });
    }

    if (pathname === "/api/clipboard" && method === "POST") {
      const body = await readJson(req, MAX_JSON);
      if (typeof body.text !== "string" || !body.text) {
        throw invalidInput("没有可复制的正文");
      }
      if (Buffer.byteLength(body.text, "utf8") > MAX_CLIPBOARD) {
        throw new AppError("too_large", "正文过长，无法复制", 413);
      }
      const result = await clipboard(body.text);
      if (!result.ok) {
        throw new AppError(
          "clipboard_failed",
          `复制失败：${result.error || "系统剪贴板不可用"}`,
          502,
        );
      }
      return sendJson(res, 200, { ok: true, command: result.command });
    }

    throw new AppError("not_found", "接口不存在", 404);
  }

  async function handle(req, res) {
    const host = req.headers.host || "";
    if (host !== `127.0.0.1:${boundPort}`) {
      return sendText(res, 403, "Forbidden");
    }
    const url = new URL(req.url || "/", `http://127.0.0.1:${boundPort}`);
    const origin = req.headers.origin;

    if (url.pathname.startsWith("/api/")) {
      if (!originAllowed(origin)) return sendText(res, 403, "Forbidden");
      setCors(res, origin);
      if (req.method === "OPTIONS") {
        res.setHeader(
          "Access-Control-Allow-Headers",
          "X-Prompt-Hub-Token, Content-Type",
        );
        res.setHeader(
          "Access-Control-Allow-Methods",
          "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        );
        res.setHeader("Access-Control-Max-Age", "600");
        // Chromium asks before a less-private page reaches loopback; the
        // window is a local app, but answering keeps the page working on
        // engines that send the request.
        if (req.headers["access-control-request-private-network"] === "true") {
          res.setHeader("Access-Control-Allow-Private-Network", "true");
        }
        res.writeHead(204);
        res.end();
        return;
      }
      if (!tokenOk(req)) {
        return sendJson(res, 401, {
          error: { code: "unauthorized", message: "访问令牌无效，请重新打开页面" },
        });
      }
      return api(req, res, url);
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendText(res, 405, "Method Not Allowed");
    }
    return serveStatic(req, res, url.pathname);
  }

  // The page's own folder is served by NovaDesk with script-src limited to
  // that folder, so the boot page can load this tiny same-origin script
  // even though it cannot fetch loopback. The service writes the port it
  // actually bound, plus a heartbeat, so the page never has to guess and
  // never mistakes another program on the preferred port for this service.
  async function publishRuntime() {
    if (!runtimeFile || !boundPort) return;
    const payload = {
      app: "novadesk-prompt-hub",
      port: boundPort,
      instanceId,
      aliveAt: new Date().toISOString(),
    };
    const text = `self.__PROMPT_HUB_RUNTIME__ = ${JSON.stringify(payload)};\n`;
    const temp = `${runtimeFile}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await fs.mkdir(path.dirname(runtimeFile), { recursive: true, mode: 0o700 });
      await fs.writeFile(temp, text, { mode: 0o600 });
      await fs.rename(temp, runtimeFile);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {});
      logger.error?.(`[prompt-hub] cannot publish runtime file: ${error.message}`);
    }
  }

  async function startRuntime() {
    if (!runtimeFile) return;
    await publishRuntime();
    if (runtimeTimer) return;
    runtimeTimer = setInterval(() => {
      publishRuntime().catch(() => {});
    }, runtimeHeartbeatMs);
    runtimeTimer.unref?.();
  }

  async function stopRuntime() {
    if (runtimeTimer) {
      clearInterval(runtimeTimer);
      runtimeTimer = null;
    }
    if (!runtimeFile) return;
    try {
      const current = await fs.readFile(runtimeFile, "utf8");
      if (current.includes(instanceId)) await fs.rm(runtimeFile, { force: true });
    } catch {
      // No file, or another instance already replaced it.
    }
  }

  async function listenOnce(candidatePort) {
    return new Promise((resolve, reject) => {
      const candidate = http.createServer((req, res) => {
        handle(req, res).catch((error) => {
          if (res.headersSent) {
            res.end();
            return;
          }
          if (error instanceof AppError) {
            sendJson(res, error.status, {
              error: {
                code: error.code,
                message: error.message,
                ...(error.current ? { current: error.current } : {}),
              },
            });
            return;
          }
          logger.error?.(`[prompt-hub] ${error?.message || error}`);
          sendJson(res, 500, {
            error: { code: "internal", message: "操作失败，请重试" },
          });
        });
      });
      const onError = (error) => {
        candidate.removeListener("listening", onListening);
        candidate.close(() => {});
        reject(error);
      };
      const onListening = () => {
        candidate.removeListener("error", onError);
        candidate.on("error", (error) => {
          logger.error?.(`[prompt-hub] server error: ${error?.message || error}`);
        });
        server = candidate;
        boundPort = candidate.address().port;
        listening = true;
        resolve();
      };
      candidate.once("error", onError);
      candidate.once("listening", onListening);
      candidate.listen(candidatePort, "127.0.0.1");
    });
  }

  async function tryCandidates() {
    for (const candidate of candidates) {
      if (closed) return false;
      try {
        await listenOnce(candidate);
        return true;
      } catch (error) {
        if (error.code !== "EADDRINUSE") throw error;
      }
    }
    return false;
  }

  async function retryListen() {
    for (let attempt = 0; attempt < 120 && !closed; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (closed) return null;
      if (await tryCandidates()) {
        await startRuntime();
        return { listening: true, port: boundPort, token };
      }
    }
    if (closed) return null;
    const message =
      candidates.length === 1
        ? `端口 ${candidates[0]} 被占用，本地服务未能启动`
        : `端口 ${candidates[0]}-${candidates[candidates.length - 1]} 均被占用，本地服务未能启动`;
    throw new Error(message);
  }

  async function start() {
    if (await tryCandidates()) {
      await startRuntime();
      return { listening: true, port: boundPort, token, close };
    }
    if (port === 0) throw new Error("无法在临时端口启动本地服务");
    return {
      listening: false,
      port: candidates[0],
      candidates,
      token,
      close,
      ready: retryListen(),
    };
  }

  async function close() {
    closed = true;
    pendingImports.clear();
    await stopRuntime();
    if (server) {
      const current = server;
      server = null;
      listening = false;
      await new Promise((resolve) => current.close(() => resolve()));
    }
  }

  return {
    start,
    close,
    get port() {
      return boundPort;
    },
    get token() {
      return token;
    },
    get listening() {
      return listening;
    },
  };
}
