// NovaDesk 网关地址解析与四类只读请求。
// 只用 Node 内置 http 模块；同一接口同一时刻只保留一个在飞请求，重叠调用复用在飞 Promise。

import http from 'node:http';

const DEFAULT_BASE = 'http://127.0.0.1:3425';
const DEFAULT_TIMEOUT_MS = 3000;

const inflight = new Map();

/** 将监听地址归一为可访问的本机地址。 */
function normalizeHost(host) {
  if (host === '0.0.0.0' || host === '[::]' || host === '::') {
    return '127.0.0.1';
  }
  return host;
}

function stripTrailingSlash(url) {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

function normalizeUrl(raw) {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : 'http://' + raw;
  const url = new URL(withScheme);
  url.hostname = normalizeHost(url.hostname);
  return stripTrailingSlash(url.toString());
}

/**
 * 解析网关地址与鉴权 key。
 * 优先级：NOVADESK_ADDR（host:port，0.0.0.0:/[::]: 归一为 127.0.0.1）→ NOVADESK_GATEWAY → 默认地址。
 * @param {Record<string, string|undefined>} env
 * @returns {{ base: string, key: string|null }}
 */
export function resolveGateway(env = process.env) {
  let base = DEFAULT_BASE;
  if (env.NOVADESK_ADDR) {
    const addr = String(env.NOVADESK_ADDR).trim();
    if (/^https?:\/\//i.test(addr)) {
      base = normalizeUrl(addr);
    } else {
      const match = addr.match(/^(.*):(\d+)$/);
      let host = match ? match[1] : addr;
      const port = match ? match[2] : '';
      if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
      base = `http://${normalizeHost(host)}${port ? ':' + port : ''}`;
    }
  } else if (env.NOVADESK_GATEWAY) {
    base = normalizeUrl(String(env.NOVADESK_GATEWAY).trim());
  }
  return { base, key: env.NOVADESK_KEY ? String(env.NOVADESK_KEY) : null };
}

function authHeaders(key) {
  return key ? { Authorization: `Bearer ${key}` } : {};
}

/** 单次 GET 并解析 JSON；非 2xx、超时、解析失败均抛错。 */
function requestOnce(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(new Error(`JSON 解析失败: ${err.message}`));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`请求超时(${timeoutMs}ms): ${url}`)));
    req.on('error', reject);
  });
}

/** 失败自动重试一次。 */
async function requestWithRetry(url, headers, timeoutMs) {
  try {
    return await requestOnce(url, headers, timeoutMs);
  } catch (err) {
    return requestOnce(url, headers, timeoutMs);
  }
}

/**
 * 带串行去重的 JSON 请求：同一 dedupKey 在飞时直接复用，不发起新请求。
 * @param {string} dedupKey 去重键（接口名+参数）
 * @param {string} url 完整请求地址
 * @param {{ authKey?: string|null, timeoutMs?: number }} [options]
 * @returns {Promise<object>}
 */
export function fetchJson(dedupKey, url, { authKey = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (inflight.has(dedupKey)) return inflight.get(dedupKey);
  const promise = requestWithRetry(url, authHeaders(authKey), timeoutMs).finally(() => {
    inflight.delete(dedupKey);
  });
  inflight.set(dedupKey, promise);
  return promise;
}

/** 清空在飞请求记录（供测试与关停时使用）。 */
export function resetInflight() {
  inflight.clear();
}

/** 增量路由流。after 传当前 seq，只回变化过的路由。 */
export function fetchTrace(base, authKey, after) {
  const url = `${base}/v1/novadesk/trace?after=${encodeURIComponent(after ?? 0)}`;
  return fetchJson('trace', url, { authKey });
}

/** 用量汇总。period: today|7d|30d|all。 */
export function fetchUsage(base, authKey, period) {
  const url = `${base}/v1/novadesk/usage?period=${encodeURIComponent(period)}`;
  return fetchJson(`usage:${period}`, url, { authKey });
}

/** 请求明细。 */
export function fetchRequests(base, authKey, period, limit, offset) {
  const url = `${base}/v1/novadesk/usage/requests?period=${encodeURIComponent(period)}&limit=${limit}&offset=${offset}`;
  return fetchJson(`requests:${period}:${limit}:${offset}`, url, { authKey });
}

/** 并发状态。 */
export function fetchConcurrency(base, authKey) {
  return fetchJson('concurrency', `${base}/v1/novadesk/concurrency`, { authKey });
}
