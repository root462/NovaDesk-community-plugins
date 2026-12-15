/**
 * 页面与 daemon 之间的 HTTP 客户端。
 *
 * 页面令牌只保存在内存与 URL fragment 中，所有请求统一附加 Bearer 头；
 * SSE 也用 fetch 读取，因为 EventSource 无法携带 Authorization 头。
 */

import { t } from "./locale.js";

let pageToken = "";

/** 令牌失效时的回调；由页面外壳注册，用于提示用户重新打开页面。 */
let unauthorizedHandler = null;

/** 普通请求的瞬时网络错误重试次数；连接动作可显式开启同样能力。 */
const TRANSIENT_RETRY_COUNT = 2;
const TRANSIENT_RETRY_DELAYS = [200, 500];

/** 等待指定毫秒数。 */
function sleep(ms) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, ms));
}

/**
 * 页面令牌失效错误。
 *
 * 与普通网络错误区分开：令牌失效无法靠重试恢复，调用方应当停止轮询
 * 并把「重新打开页面」的处置方式告诉用户。
 */
export class UnauthorizedError extends Error {
  constructor() {
    super(t("页面令牌已失效，请从 novadesk 侧栏重新打开 Sqlens"));
    this.name = "UnauthorizedError";
  }
}

/**
 * 计算 API 前缀。
 *
 * 桌面窗口直接访问 `/app/`，前缀为 `/api`；经 novadesk web 的页面服务
 * 转发时，地址形如 `.../_novadesk/service/app/`，前缀必须保留转发路径，
 * 否则请求会落到 novadesk 自身的 `/api`。
 */
function apiBase() {
  const path = location.pathname;
  const index = path.lastIndexOf("/app/");
  return index >= 0 ? path.slice(0, index) + "/api" : "/api";
}

/** 设置当前页面的访问令牌。 */
export function setToken(token) {
  pageToken = String(token || "");
}

/**
 * 注册令牌失效回调。
 *
 * 宿主重启或令牌文件被重建后，旧页面持有的令牌会失效；此时需要由页面
 * 外壳重新向宿主换取令牌，而不是让请求在后台持续失败。
 *
 * @param {null | (() => Promise<boolean>)} handler 返回 true 表示已恢复
 */
export function onUnauthorized(handler) {
  unauthorizedHandler = handler;
}

/**
 * 处理 401：通知页面外壳，并抛出不可重试的令牌失效错误。
 *
 * 宿主重启或令牌文件重建后，旧页面持有的令牌不再被接受；此时继续按
 * 固定间隔重试既不会成功，也会把真实原因淹没在控制台噪声里。
 *
 * @returns {never}
 */
function rejectUnauthorized() {
  try {
    unauthorizedHandler?.();
  } catch (error) {
    console.error("[sqlens] 令牌失效回调执行失败", error);
  }
  throw new UnauthorizedError();
}

/** 返回带认证头的请求头。 */
function authHeaders(extra) {
  return {
    authorization: `Bearer ${pageToken}`,
    ...extra,
  };
}

/** 解析错误响应，优先使用服务端返回的 error 字段。 */
async function toError(response) {
  const text = await response.text().catch(() => "");
  let message = text;
  try {
    const body = JSON.parse(text);
    if (body && typeof body.error === "string") { message = body.error; }
  } catch {
    /* 非 JSON 错误直接使用原文 */
  }
  return new Error(message || `HTTP ${response.status}`);
}

/**
 * 调用一个 JSON API。
 *
 * daemon 刚启动或服务切换的瞬间可能出现一次 Fetch 网络错误，默认对
 * 只读请求做短暂重试；可写请求默认不重试，避免副作用重复执行。
 *
 * @param {string} path 以 / 开头的路径，例如 /connections
 * @param {{method?:string, body?:unknown, signal?:AbortSignal, retry?:boolean}} [options]
 */
export async function api(path, options = {}) {
  const method = options.method || "GET";
  const headers = authHeaders();
  let body;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const canRetry = Boolean(options.retry) || (!options.signal && method === "GET");
  let response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetch(`${apiBase()}${path}`, {
        method,
        headers,
        body,
        signal: options.signal,
      });
      break;
    } catch (error) {
      if (!canRetry || attempt >= TRANSIENT_RETRY_COUNT || !(error instanceof TypeError)) {
        throw error;
      }
      console.info(`[sqlens] API 请求瞬时失败后重试：${path}`);
      await sleep(TRANSIENT_RETRY_DELAYS[attempt]);
    }
  }
  if (response.status === 401) { rejectUnauthorized(); }
  if (!response.ok) { throw await toError(response); }
  if (response.status === 204) { return null; }
  const text = await response.text();
  if (!text) { return null; }
  return JSON.parse(text);
}

/**
 * 读取 SSE 流。
 *
 * 返回一个异步函数，调用后开始消费；每次收到 data 行就交给 onEvent。
 * 取消时通过 AbortSignal 让 fetch 断开，daemon 会停止生成。
 *
 * @param {string} path
 * @param {{method?:string, body?:unknown, signal?:AbortSignal, onEvent:(data:unknown)=>void}} options
 */
export async function stream(path, options) {
  const method = options.method || "GET";
  const headers = authHeaders();
  let body;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`${apiBase()}${path}`, {
    method,
    headers,
    body,
    signal: options.signal,
  });
  if (response.status === 401) { rejectUnauthorized(); }
  if (!response.ok) { throw await toError(response); }
  if (!response.body) { throw new Error(t("服务端没有返回数据流")); }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) { break; }
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const payload = block
        .split("\n")
        .filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trim())
        .join("\n")
        .trim();
      if (payload) {
        try {
          options.onEvent(JSON.parse(payload));
        } catch {
          /* 心跳或非 JSON 数据忽略 */
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}
