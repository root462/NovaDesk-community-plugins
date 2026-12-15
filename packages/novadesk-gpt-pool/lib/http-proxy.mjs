/**
 * Zero-dependency HTTP(S) proxy-aware fetch helper built on Node stdlib.
 *
 * Node's built-in fetch() ignores HTTP_PROXY/HTTPS_PROXY by default and does
 * not accept a per-request proxy URL without external packages. This module
 * tunnels requests through an HTTP(S) CONNECT proxy when configured (either
 * explicitly or via standard proxy environment variables) while keeping
 * custom test fetchers and loopback targets untouched.
 */
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { connect as tlsConnect } from "node:tls";

const CONNECT_TIMEOUT_MS = 30_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function makeAbortError(message = "Aborted") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function resolveProxyUrl(explicitProxy = "", env = process.env) {
  const direct = String(explicitProxy || "").trim();
  if (direct) return direct;
  for (const key of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) {
    const value = String(env?.[key] || "").trim();
    if (value) return value;
  }
  return "";
}

function normalizeHeaders(input) {
  const out = {};
  if (!input) return out;
  if (typeof input.forEach === "function") {
    input.forEach((value, key) => {
      out[key] = String(value);
    });
    return out;
  }
  if (Array.isArray(input)) {
    for (const pair of input) {
      if (Array.isArray(pair) && pair.length >= 2) {
        out[String(pair[0])] = String(pair[1]);
      }
    }
    return out;
  }
  if (typeof input === "object") {
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) out[key] = String(value);
    }
  }
  return out;
}

function hasHeader(headers, targetLower) {
  return Object.keys(headers).some((k) => k.toLowerCase() === targetLower);
}

function toBodyBuffer(body) {
  if (body === undefined || body === null) return null;
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  return Buffer.from(String(body), "utf8");
}

function incomingToWebResponse(res, cleanupAbort) {
  const status = res.statusCode || 502;
  const headers = new Headers();
  for (const [key, val] of Object.entries(res.headers || {})) {
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      for (const item of val) headers.append(key, String(item));
    } else {
      headers.set(key, String(val));
    }
  }
  const nullBody = [101, 204, 205, 304].includes(status);
  if (nullBody) {
    res.resume();
    cleanupAbort();
    return new Response(null, { status, statusText: res.statusMessage || "", headers });
  }
  res.once("end", cleanupAbort);
  res.once("close", cleanupAbort);
  res.once("error", cleanupAbort);
  return new Response(Readable.toWeb(res), {
    status,
    statusText: res.statusMessage || "",
    headers,
  });
}

function sendViaHttpProxy({ target, proxy, method, headers, bodyBuf, redirect, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }

    let settled = false;
    let activeReq = null;
    let activeConnect = null;
    let activeSocket = null;
    let activeRes = null;

    const cleanupSignal = () => {
      if (signal) signal.removeEventListener("abort", onAbort);
    };

    const destroyAll = (reason) => {
      try { activeConnect?.destroy(reason); } catch {}
      try { activeReq?.destroy(reason); } catch {}
      try { activeRes?.destroy(reason); } catch {}
      try { activeSocket?.destroy(reason); } catch {}
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      destroyAll(err);
      reject(err);
    };

    const onAbort = () => {
      const err = makeAbortError();
      if (!settled) {
        fail(err);
      } else {
        cleanupSignal();
        destroyAll(err);
      }
    };

    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    const reqHeaders = { ...headers };
    if (!hasHeader(reqHeaders, "host")) reqHeaders.Host = target.host;
    if (bodyBuf !== null && !hasHeader(reqHeaders, "content-length")) {
      reqHeaders["Content-Length"] = String(bodyBuf.length);
    }
    if (!hasHeader(reqHeaders, "connection")) reqHeaders.Connection = "close";

    const proxyAuth = (proxy.username || proxy.password)
      ? "Basic " + Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
        "utf8",
      ).toString("base64")
      : "";

    const handleResponse = (res) => {
      activeRes = res;
      const status = res.statusCode || 0;
      if (redirect === "error" && REDIRECT_STATUSES.has(status)) {
        res.resume();
        fail(new TypeError(`Unexpected redirect response (${status})`));
        return;
      }
      if (settled) {
        res.destroy();
        return;
      }
      settled = true;
      resolve(incomingToWebResponse(res, cleanupSignal));
    };

    const proxyRequester = proxy.protocol === "https:" ? httpsRequest : httpRequest;
    const proxyPort = Number(proxy.port) || (proxy.protocol === "https:" ? 443 : 80);
    const connectTimeout = timeoutMs > 0 ? Math.min(timeoutMs, CONNECT_TIMEOUT_MS) : CONNECT_TIMEOUT_MS;

    if (target.protocol === "http:") {
      if (proxyAuth && !hasHeader(reqHeaders, "proxy-authorization")) {
        reqHeaders["Proxy-Authorization"] = proxyAuth;
      }
      const req = proxyRequester({
        host: proxy.hostname,
        port: proxyPort,
        method,
        path: target.toString(),
        headers: reqHeaders,
        agent: false,
      }, handleResponse);
      activeReq = req;
      req.on("error", fail);
      if (timeoutMs > 0) req.setTimeout(timeoutMs, () => fail(new Error("代理请求超时")));
      if (bodyBuf !== null) req.end(bodyBuf);
      else req.end();
      return;
    }

    const targetHost = target.hostname;
    const targetPort = Number(target.port) || 443;
    const connectHeaders = { Host: `${targetHost}:${targetPort}` };
    if (proxyAuth) connectHeaders["Proxy-Authorization"] = proxyAuth;

    const connectReq = proxyRequester({
      host: proxy.hostname,
      port: proxyPort,
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      headers: connectHeaders,
      agent: false,
    });
    activeConnect = connectReq;

    connectReq.on("connect", (res, sock) => {
      activeSocket = sock;
      if (res.statusCode !== 200) {
        sock.destroy();
        fail(new Error(`代理握手失败 (${res.statusCode})`));
        return;
      }
      if (settled || signal?.aborted) {
        sock.destroy();
        return;
      }
      const tlsSocket = tlsConnect({ socket: sock, servername: targetHost });
      activeSocket = tlsSocket;
      tlsSocket.on("error", fail);

      const req = httpsRequest({
        host: targetHost,
        port: targetPort,
        path: target.pathname + target.search,
        method,
        agent: false,
        createConnection: () => tlsSocket,
        headers: reqHeaders,
      }, handleResponse);
      activeReq = req;
      req.on("error", fail);
      if (timeoutMs > 0) req.setTimeout(timeoutMs, () => fail(new Error("代理请求超时")));
      if (bodyBuf !== null) req.end(bodyBuf);
      else req.end();
    });
    connectReq.on("error", fail);
    connectReq.setTimeout(connectTimeout, () => fail(new Error("代理连接超时")));
    connectReq.end();
  });
}

/**
 * Fetch wrapper that honours explicit proxy URLs and HTTP(S)_PROXY env vars.
 * If a custom non-global `fetcher` is injected (e.g., in unit tests), it is
 * invoked directly without touching the network.
 */
export async function proxyFetch(input, init = {}, {
  proxy = "",
  fetcher = null,
  timeoutMs = 0,
} = {}) {
  if (typeof fetcher === "function" && fetcher !== fetch) {
    return fetcher(input, init);
  }
  const urlString = typeof input === "string" ? input : String(input);
  const resolvedProxy = resolveProxyUrl(proxy);
  if (!resolvedProxy) {
    return fetch(urlString, init);
  }
  let target;
  let parsedProxy;
  try {
    target = new URL(urlString);
    parsedProxy = new URL(resolvedProxy);
  } catch {
    return fetch(urlString, init);
  }
  if (LOOPBACK_HOSTS.has(target.hostname.toLowerCase())) {
    return fetch(urlString, init);
  }
  if (!["http:", "https:"].includes(parsedProxy.protocol)) {
    throw new Error("代理仅支持 http(s) 协议");
  }
  return sendViaHttpProxy({
    target,
    proxy: parsedProxy,
    method: String(init?.method || "GET").toUpperCase(),
    headers: normalizeHeaders(init?.headers),
    bodyBuf: toBodyBuffer(init?.body),
    redirect: init?.redirect || "follow",
    signal: init?.signal,
    timeoutMs,
  });
}
