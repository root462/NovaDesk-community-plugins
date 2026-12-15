#!/usr/bin/env node
// free-pi → NovaDesk 本地桥：把 OpenAI 兼容请求透明转发到 free-pi 的官方接口。
//
//   NovaDesk ──► http://127.0.0.1:18442/v1 ──► https://api.freepi.ai/v1/chat/completions
//
// - 令牌每次请求时从 free-pi-cli 的凭据文件读取（~/.free-pi/agent/credentials.json），
//   重新登录后自动生效；本桥不保存、不打印令牌。
// - 发往上游只带 Authorization / Content-Type / Accept：不伪造客户端身份，
//   也不上报广告展示。
// - 只监听 127.0.0.1。请求体与响应（流式、tool_calls、reasoning_content）逐字节透传，
//   只有两处例外，见 handleChat：剥掉模型 id 的供应商前缀、去掉图片。
//
// 通常由 NovaDesk 插件（index.mjs）自动启动和回收；也可以手动运行：
//   node bridge.mjs
//
// 环境变量：
//   FREEPI_BRIDGE_PORT             监听端口，默认 18442
//   FREEPI_BASE_URL                上游，默认 https://api.freepi.ai
//   FREEPI_BRIDGE_MODELS           逗号分隔的模型 id；设置后不再取自动目录
//   FREEPI_BRIDGE_INCLUDE_PREMIUM  =1 时列出需要消耗积分的模型（默认只列免费的）
//   FREEPI_BRIDGE_INCLUDE_DEFENSE  =1 时列出 defense 分组的模型
//   FREEPI_BRIDGE_LOG              日志文件，默认脚本旁的 bridge.log
//   FREEPI_BRIDGE_KEY              访问密钥；不设则从 KEY_FILE 读，没有就生成
//   FREEPI_BRIDGE_KEY_FILE         密钥文件，默认与日志同目录的 bridge.key

import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const VERSION = "0.2.3";
const HOST = "127.0.0.1"; // 固定回环：这是一个带账号额度的出口，不对外监听
const PORT = Number(process.env.FREEPI_BRIDGE_PORT || 18442);
const BASE_URL = (process.env.FREEPI_BASE_URL || "https://api.freepi.ai").replace(/\/+$/, "");
const UPSTREAM = (BASE_URL.endsWith("/v1") ? BASE_URL : `${BASE_URL}/v1`).replace(/\/+$/, "");
const CREDENTIALS =
  process.env.FREEPI_BRIDGE_CREDENTIALS ||
  path.join(os.homedir(), ".free-pi", "agent", "credentials.json");
const INCLUDE_PREMIUM = process.env.FREEPI_BRIDGE_INCLUDE_PREMIUM === "1";
const INCLUDE_DEFENSE = process.env.FREEPI_BRIDGE_INCLUDE_DEFENSE === "1";
const MODEL_OVERRIDE = (process.env.FREEPI_BRIDGE_MODELS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const CATALOG_TTL_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const LOG_PATH =
  process.env.FREEPI_BRIDGE_LOG ||
  path.join(path.dirname(fileURLToPath(import.meta.url)), "bridge.log");
const KEY_FILE =
  process.env.FREEPI_BRIDGE_KEY_FILE || path.join(path.dirname(LOG_PATH), "bridge.key");

// 上下文窗口抄自 free-pi-cli 的 CONTEXT_WINDOWS（按 id 最后一段匹配）。
const CONTEXT_WINDOWS = {
  particle: 420000,
  "deepseek-v4-flash": 420000,
  "deepseek-v4-pro": 420000,
  "glm-5.3-flash": 420000,
  "hy4-flash": 420000,
  "ling-3.1-flash": 420000,
  "solar-mini-4": 420000,
  "ling-3.0-tiny": 262144,
  "ling-3.0-flash": 262144,
  "qwen3.5-35b-darkbloom": 262144,
  "gpt-oss-20b": 131072,
  "qwen3.7-flash": 185000,
  "gpt-6.2-astra": 195000,
  "deepseek-v4.1-flash-1017-ultrafast": 200000,
  "deepseek-v4.1-flash-600tps": 200000,
  "abliterated-large-v2": 200000,
};
const MAX_OUTPUT_TOKENS = 32768;

// /client-version 取不到时的兜底目录（2026-12-05 的免费模型）。
const FALLBACK_CATALOG = [
  "deepseek-v4.1-flash",
  "glm-5.3-flash",
  "particle",
  "hy4-flash",
  "ling-3.1-flash",
  "ling-3.0-flash",
  "qwen3.7-flash",
  "solar-mini-4",
  "gpt-oss-20b",
].map((id) => ({ id }));

function contextWindowFor(id) {
  const key = id.slice(id.lastIndexOf("/") + 1);
  if (CONTEXT_WINDOWS[key]) return CONTEXT_WINDOWS[key];
  return key.startsWith("deepseek-v4.1-flash") || key.startsWith("deepseek-v4-flash")
    ? 420000
    : 262144;
}

// 同时写 stdout 和日志文件：被插件隐藏窗口拉起时没有控制台，日志只进文件。
function log(line) {
  const entry = `${new Date().toISOString()} ${line}`;
  console.log(entry);
  fsp.appendFile(LOG_PATH, `${entry}\n`).catch(() => {});
}

function fail(message, type, code) {
  return { error: { message, type, code: code || type } };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

// ── 本机守卫 ──────────────────────────────────────────
// 这个端口拿着用户的 FreePi 令牌，任何能访问它的程序都能花掉额度。三条防线：
//   1. Host 只认回环（挡 DNS rebinding：页面把 attacker.example 解析到 127.0.0.1）；
//   2. 带 Origin 的请求一律拒绝（浏览器页面发起的跨源请求，包括 no-cors 的 text/plain）；
//   3. 除 /health 外每条路由都要 Bearer key（挡住本机其它程序静默盗用）。
// key 由插件生成后经环境变量传入；手动运行时自动生成并落在数据目录的 bridge.key。
function loadOrCreateKey() {
  const fromEnv = (process.env.FREEPI_BRIDGE_KEY || "").trim();
  if (fromEnv) return fromEnv;
  try {
    const existing = fs.readFileSync(KEY_FILE, "utf8").trim();
    if (existing) return existing;
  } catch {
    // 还没有 key 文件
  }
  const key = crypto.randomBytes(32).toString("base64url");
  try {
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    fs.writeFileSync(KEY_FILE, `${key}\n`, { mode: 0o600 });
    log(`已生成本机访问密钥: ${KEY_FILE}`);
  } catch (e) {
    log(`无法写入密钥文件 ${KEY_FILE}（${e.message}）：本次运行的密钥只在内存里`);
  }
  return key;
}
const BRIDGE_KEY = loadOrCreateKey();

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost"]);

function hostAllowed(req) {
  const raw = String(req.headers.host || "").trim().toLowerCase();
  if (!raw) return false;
  const m = /^([^:]+|\[[^\]]+\])(?::(\d+))?$/.exec(raw);
  if (!m) return false;
  const port = m[2] ? Number(m[2]) : 80;
  return LOOPBACK_NAMES.has(m[1]) && port === PORT;
}

function keyMatches(req) {
  const auth = String(req.headers.authorization || "");
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const given = bearer || String(req.headers["x-api-key"] || "").trim();
  if (!given) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(BRIDGE_KEY, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// 返回 { status, message }；放行时返回 null。
function guardRequest(req, pathname) {
  if (!hostAllowed(req)) {
    return {
      status: 403,
      message: "拒绝非回环 Host：本桥只服务 127.0.0.1 / localhost",
    };
  }
  if (req.headers.origin !== undefined) {
    return { status: 403, message: "拒绝带 Origin 的请求：浏览器页面不能调用本桥" };
  }
  if (pathname !== "/" && pathname !== "/health" && !keyMatches(req)) {
    return {
      status: 401,
      message: "缺少或错误的访问密钥：请求头需要 Authorization: Bearer <bridge.key>",
    };
  }
  return null;
}

async function readToken() {
  const { token } = JSON.parse(await fsp.readFile(CREDENTIALS, "utf8"));
  if (typeof token !== "string" || !token) throw new Error("credentials.json 里没有 token");
  return token;
}

async function loggedIn() {
  try {
    await readToken();
    return true;
  } catch {
    return false;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// ── 模型目录 ──────────────────────────────────────────
// free-pi 没有模型列表接口：目录随 GET /client-version 下发（与 CLI 的取法一致）。
let catalog = [];
let catalogAt = 0;

async function refreshCatalog(token) {
  const res = await fetch(new URL("/client-version", BASE_URL), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`client-version HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.models) || data.models.length === 0) {
    throw new Error("client-version 响应里没有 models");
  }
  catalog = data.models;
  catalogAt = Date.now();
}

async function ensureCatalog() {
  if (MODEL_OVERRIDE.length) return;
  if (catalog.length && Date.now() - catalogAt < CATALOG_TTL_MS) return;
  let token = "";
  try {
    token = await readToken();
  } catch {
    // 未登录也取：目录本身不依赖登录态
  }
  try {
    await refreshCatalog(token);
  } catch (e) {
    log(`目录刷新失败，沿用${catalog.length ? "旧目录" : "内置目录"}: ${e.message}`);
  }
}

function visibleModels() {
  if (MODEL_OVERRIDE.length) return MODEL_OVERRIDE.map((id) => ({ id }));
  const source = catalog.length ? catalog : FALLBACK_CATALOG;
  return source
    .filter((m) => m && typeof m.id === "string")
    .filter((m) => INCLUDE_DEFENSE || m.section !== "defense")
    .filter((m) => INCLUDE_PREMIUM || m.access !== "premium_only");
}

// ── 请求体的两处改写 ──────────────────────────────────
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// free-pi 的模型只收文本：带图片的请求上游直接回 403 image_input_not_allowed，
// 而客户端会把 403 当成登录失效。把图片部分换成一行说明，其余内容原样保留。
const IMAGE_NOTE = "[image omitted: this model does not support image input]";
const isImagePart = (part) =>
  isPlainObject(part) &&
  (part.type === "image_url" || part.type === "image" || part.type === "input_image");

// 没有图片时返回原数组（引用不变 → 请求体不必重新序列化）。
function withoutImages(messages) {
  if (!Array.isArray(messages)) return messages;
  let changed = false;
  const out = messages.map((m) => {
    if (!isPlainObject(m) || !Array.isArray(m.content)) return m;
    let touched = false;
    const content = m.content.map((part) => {
      if (!isImagePart(part)) return part;
      touched = true;
      return { type: "text", text: IMAGE_NOTE };
    });
    if (!touched) return m;
    changed = true;
    return { ...m, content };
  });
  return changed ? out : messages;
}

// 上游对不认识的模型 id 不报错、直接回落到 Particle-1，所以客户端带上的供应商
// 前缀（freepi/xxx）必须剥掉；只在斜杠后面确实是目录里的模型时才剥。
function bareModelId(raw) {
  const s = String(raw || "").trim();
  const cut = s.lastIndexOf("/");
  if (cut < 0) return s;
  const tail = s.slice(cut + 1);
  const known =
    catalog.some((m) => m && m.id === tail) || FALLBACK_CATALOG.some((m) => m.id === tail);
  return known || s.startsWith("freepi/") ? tail : s;
}

// 返回 { body, model }：没有需要改写的地方时 body 与传入的是同一个 Buffer。
function normalizeRequest(body, payload) {
  if (!isPlainObject(payload)) return { body, model: typeof payload?.model === "string" ? payload.model : "" };
  const next = { ...payload };
  if (typeof next.model === "string") next.model = bareModelId(next.model);
  next.messages = withoutImages(next.messages);
  const changed = next.model !== payload.model || next.messages !== payload.messages;
  return {
    body: changed ? Buffer.from(JSON.stringify(next), "utf8") : body,
    model: typeof next.model === "string" ? next.model : "",
  };
}

// ── 路由 ──────────────────────────────────────────────
async function handleHealth(res) {
  sendJson(res, 200, {
    status: "ok",
    bridge: "freepi",
    version: VERSION,
    upstream: `${UPSTREAM}/chat/completions`,
    logged_in: await loggedIn(),
    models: visibleModels().length,
  });
}

async function handleModels(res) {
  await ensureCatalog();
  const created = Math.floor((catalogAt || Date.now()) / 1000);
  const data = visibleModels().map((m) => ({
    id: m.id,
    object: "model",
    created,
    owned_by: "freepi",
    name: m.display_name || m.name || m.id,
    context_length: contextWindowFor(m.id),
    max_output_tokens: MAX_OUTPUT_TOKENS,
    // 这个账号不支持图片输入：按 OpenRouter 的写法声明输入/输出模态，NovaDesk 据此把
    // 模型当作「仅文本」——不再标成识图模型，带图的请求由它自己换成文字说明。
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    input_modalities: ["text"],
    access: m.access,
    usage_x: m.usage_x,
  }));
  sendJson(res, 200, { object: "list", data });
}

// 额度速查：curl http://127.0.0.1:18442/me
async function handleMe(res) {
  let token;
  try {
    token = await readToken();
  } catch {
    return sendJson(res, 503, fail("free-pi 未登录", "authentication_error", "not_logged_in"));
  }
  const r = await fetch(new URL("/me", BASE_URL), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return sendJson(res, r.status, { error: j });
  sendJson(res, 200, {
    tier: j.tier,
    remaining_credits_today: j.remaining_credits_today,
    allowance_credits: j.allowance_credits,
    credit_usd: j.credit_usd,
    remaining_usd_today: j.remaining_usd_today,
    cap_usd_today: j.cap_usd_today,
    refill_at: j.refill_at,
  });
}

async function handleChat(req, res) {
  const started = Date.now();
  let body;
  try {
    body = await readBody(req);
  } catch {
    return sendJson(res, 413, fail("请求体过大", "invalid_request_error"));
  }
  let payload;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return sendJson(res, 400, fail("请求体不是合法 JSON", "invalid_request_error"));
  }
  const norm = normalizeRequest(body, payload);
  body = norm.body;
  const model = norm.model;
  const streaming = payload?.stream === true;
  let token;
  try {
    token = await readToken();
  } catch {
    return sendJson(
      res,
      503,
      fail(
        "free-pi 未登录：先运行  npx -y free-pi-cli@latest  完成登录",
        "authentication_error",
        "not_logged_in",
      ),
    );
  }

  // 客户端断开（NovaDesk 取消/超时）就一并取消上游，别白烧额度
  const ac = new AbortController();
  res.on("close", () => {
    const aborted = !res.writableEnded;
    if (aborted) ac.abort();
    log(
      `${aborted ? "中止" : "完成"} POST /v1/chat/completions model=${model || "-"}${streaming ? " stream" : ""} status=${res.statusCode} ${Date.now() - started}ms`,
    );
  });

  let up;
  try {
    up = await fetch(`${UPSTREAM}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: streaming ? "text/event-stream" : "application/json",
      },
      body,
      signal: ac.signal,
    });
  } catch (e) {
    if (ac.signal.aborted) return;
    const reason = e?.cause?.code || e?.message || String(e);
    log(`上游不可达: ${reason}`);
    return sendJson(res, 502, fail(`连不上 free-pi 上游（${reason}）`, "upstream_error"));
  }

  // 账号不支持图片时上游回 403 image_input_not_allowed——那不是登录问题，但客户端
  // （NovaDesk）会把 403 当成登录失效。改成 400 并把原因说清楚；其它 403 原样透传。
  if (up.status === 403) {
    const text = await up.text().catch(() => "");
    const isImage = /image_input_not_allowed/i.test(text);
    res.writeHead(isImage ? 400 : 403, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache",
    });
    return res.end(
      isImage
        ? JSON.stringify(
            fail(
              "free-pi 不支持图片输入：请去掉图片后重试",
              "invalid_request_error",
              "image_input_not_allowed",
            ),
          )
        : text,
    );
  }

  // 上游的状态码和响应体原样回给客户端：429 / 积分不足等错误让客户端看到真实原因
  const headers = {
    "Content-Type": up.headers.get("content-type") || "application/json",
    "Cache-Control": "no-cache",
  };
  const length = up.headers.get("content-length");
  if (length) headers["Content-Length"] = length;
  res.writeHead(up.status, headers);
  if (!up.body) return res.end();
  const src = Readable.fromWeb(up.body);
  src.on("error", (e) => {
    log(`上游流中断: ${e?.message || e}`);
    res.destroy();
  });
  src.pipe(res);
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, `http://${HOST}`).pathname.replace(/\/+$/, "") || "/";
  } catch {
    return sendJson(res, 400, fail("非法请求路径", "invalid_request_error"));
  }
  const denied = guardRequest(req, pathname);
  if (denied) {
    log(`拒绝 ${req.method} ${pathname}: ${denied.message}`);
    return sendJson(res, denied.status, fail(denied.message, "invalid_request_error"));
  }
  const route = `${req.method} ${pathname}`;
  const run = (fn, ...args) =>
    fn(...args).catch((e) => {
      log(`内部错误: ${e?.stack || e}`);
      if (!res.headersSent) sendJson(res, 500, fail("桥内部错误", "internal_error"));
      else res.destroy();
    });

  if (route === "GET /" || route === "GET /health") return run(handleHealth, res);
  if (route === "GET /v1/models" || route === "GET /models") return run(handleModels, res);
  if (route === "GET /me") return run(handleMe, res);
  if (route === "POST /v1/chat/completions" || route === "POST /chat/completions") {
    return run(handleChat, req, res);
  }
  sendJson(res, 404, fail(`没有这个路由: ${route}`, "invalid_request_error"));
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    log(`端口 ${PORT} 已被占用：桥可能已经在运行，本实例退出。`);
  } else {
    log(`监听失败: ${e?.stack || e}`);
  }
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  try {
    if (fs.statSync(LOG_PATH).size > 5 * 1024 * 1024) fs.renameSync(LOG_PATH, `${LOG_PATH}.1`);
  } catch {
    // 日志文件还不存在
  }
  log(`freepi-bridge ${VERSION}  http://${HOST}:${PORT}/v1  →  ${UPSTREAM}/chat/completions`);
  log(`访问密钥: ${KEY_FILE}（/health 之外的路由都要带 Bearer）`);
  log(`登录状态: ${(await loggedIn()) ? "已登录" : "未登录"}`);
  await ensureCatalog();
  const ids = visibleModels().map((m) => m.id);
  log(`模型 ${ids.length} 个: ${ids.join(", ")}`);
});

// 宿主被强行结束（崩溃、任务管理器）时退出钩子不会跑，桥会变成孤儿一直常驻。
// 每 10 秒看一眼拉起自己的父进程还在不在，不在就自己退出。
const parentPid = process.ppid;
const parentWatch = setInterval(() => {
  try {
    process.kill(parentPid, 0);
  } catch {
    log("拉起本桥的进程已退出，桥自行退出");
    clearInterval(parentWatch);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  }
}, 10000);
parentWatch.unref();

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
process.on("unhandledRejection", (e) => log(`未处理的 Promise 拒绝: ${e?.message || e}`));
process.on("uncaughtException", (e) => log(`未捕获的异常: ${e?.stack || e}`));
