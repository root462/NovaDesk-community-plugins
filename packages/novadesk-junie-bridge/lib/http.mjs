import http from "node:http"
import https from "node:https"
import { isIP } from "node:net"
import tls from "node:tls"
import { resolveProxy } from "./config.mjs"

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

let fetchOverride = null

export function setFetchImpl(fn) {
  fetchOverride = fn
}

export function clearFetchImpl() {
  fetchOverride = null
}

export function isLoopbackHost(hostname) {
  const h = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "")
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.startsWith("127.")
}

function normalizeHeaders(headersInit) {
  const out = {}
  if (!headersInit) return out
  if (headersInit instanceof Headers) {
    for (const [k, v] of headersInit.entries()) out[k] = v
    return out
  }
  if (Array.isArray(headersInit)) {
    for (const [k, v] of headersInit) {
      if (v !== undefined) out[String(k)] = String(v)
    }
    return out
  }
  for (const [k, v] of Object.entries(headersInit)) {
    if (v !== undefined) out[k] = String(v)
  }
  return out
}

function toBodyBuffer(body) {
  if (body == null) return null
  if (Buffer.isBuffer(body)) return body
  if (typeof body === "string") return Buffer.from(body, "utf8")
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), "utf8")
  throw new TypeError("Unsupported request body type for proxied Node HTTP request")
}

function buildResponseHeaders(rawHeaders = []) {
  const headers = new Headers()
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    try {
      headers.append(rawHeaders[i], rawHeaders[i + 1])
    } catch {
      // Ignore malformed header lines from upstream proxies
    }
  }
  return headers
}

function makeAbortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason
  const err = new Error(typeof signal?.reason === "string" ? signal.reason : "The operation was aborted")
  err.name = "AbortError"
  return err
}

function toWebResponse(res, method, abortCleanup, destroyUpstream) {
  const status = res.statusCode ?? 200
  const statusText = res.statusMessage ?? ""
  const headers = buildResponseHeaders(res.rawHeaders)

  if (NULL_BODY_STATUSES.has(status) || method === "HEAD") {
    res.once("end", destroyUpstream)
    res.resume()
    if (res.complete) destroyUpstream()
    abortCleanup()
    return new Response(null, { status, statusText, headers })
  }

  const body = new ReadableStream({
    start(controller) {
      let finished = false
      const closeOnce = () => {
        if (finished) return
        finished = true
        abortCleanup()
        controller.close()
        destroyUpstream()
      }
      const errorOnce = (err) => {
        if (finished) return
        finished = true
        abortCleanup()
        controller.error(err)
        destroyUpstream()
      }

      res.on("data", (chunk) => {
        if (finished) return
        const view = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)
        controller.enqueue(view)
        if (controller.desiredSize !== null && controller.desiredSize <= 0) res.pause()
      })
      res.on("end", closeOnce)
      res.on("error", errorOnce)
      res.on("aborted", () => errorOnce(new Error("Upstream response aborted")))
    },
    pull() {
      res.resume()
    },
    cancel() {
      abortCleanup()
      res.destroy()
      destroyUpstream()
    },
  })

  return new Response(body, { status, statusText, headers })
}

function proxyAuthHeader(proxyUrl) {
  if (!proxyUrl.username && !proxyUrl.password) return null
  const cred = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
  return `Basic ${Buffer.from(cred, "utf8").toString("base64")}`
}

export function nodeProxyRequest(targetUrl, init = {}, proxyUrlString) {
  const method = String(init.method ?? "GET").toUpperCase()
  const signal = init.signal
  if (signal?.aborted) return Promise.reject(makeAbortError(signal))

  const proxyUrl = new URL(proxyUrlString)
  const proxyIsHttps = proxyUrl.protocol === "https:"
  const proxyPort = Number(proxyUrl.port) || (proxyIsHttps ? 443 : 80)
  const proxyTransport = proxyIsHttps ? https : http

  const headers = normalizeHeaders(init.headers)
  const bodyBuf = toBodyBuffer(init.body)
  const hasHeader = (name) => Object.keys(headers).some((k) => k.toLowerCase() === name)

  if (bodyBuf && !hasHeader("content-length")) {
    headers["Content-Length"] = String(bodyBuf.byteLength)
  }
  if (init.body instanceof URLSearchParams && !hasHeader("content-type")) {
    headers["Content-Type"] = "application/x-www-form-urlencoded;charset=UTF-8"
  }
  if (!hasHeader("connection")) {
    headers.Connection = "close"
  }

  return new Promise((resolve, reject) => {
    let settled = false
    let connectReq = null
    let tunnelSocket = null
    let tlsSocket = null
    let upstreamReq = null

    const destroyAll = () => {
      try { upstreamReq?.destroy() } catch {}
      try { tlsSocket?.destroy() } catch {}
      try { tunnelSocket?.destroy() } catch {}
      try { connectReq?.destroy() } catch {}
    }

    const onAbort = () => {
      const err = makeAbortError(signal)
      destroyAll()
      if (!settled) {
        settled = true
        reject(err)
      }
    }

    const cleanupAbort = () => {
      signal?.removeEventListener?.("abort", onAbort)
    }

    signal?.addEventListener?.("abort", onAbort, { once: true })

    const fail = (err) => {
      cleanupAbort()
      destroyAll()
      if (!settled) {
        settled = true
        reject(err)
      }
    }

    if (targetUrl.protocol === "http:") {
      const auth = proxyAuthHeader(proxyUrl)
      if (auth && !hasHeader("proxy-authorization")) headers["Proxy-Authorization"] = auth
      if (!hasHeader("host")) headers.Host = targetUrl.host

      upstreamReq = proxyTransport.request(
        {
          host: proxyUrl.hostname,
          port: proxyPort,
          method,
          path: targetUrl.toString(),
          headers,
        },
        (res) => {
          if (settled) {
            res.destroy()
            return
          }
          settled = true
          resolve(toWebResponse(res, method, cleanupAbort, destroyAll))
        },
      )
      upstreamReq.on("error", fail)
      if (bodyBuf) upstreamReq.write(bodyBuf)
      upstreamReq.end()
      return
    }

    const targetPort = Number(targetUrl.port) || 443
    const authority = `${targetUrl.hostname}:${targetPort}`
    const connectHeaders = { Host: authority }
    const auth = proxyAuthHeader(proxyUrl)
    if (auth) connectHeaders["Proxy-Authorization"] = auth

    connectReq = proxyTransport.request({
      host: proxyUrl.hostname,
      port: proxyPort,
      method: "CONNECT",
      path: authority,
      headers: connectHeaders,
    })

    connectReq.on("error", fail)

    connectReq.on("connect", (connectRes, socket, head) => {
      tunnelSocket = socket
      if (signal?.aborted) {
        fail(makeAbortError(signal))
        return
      }
      if (connectRes.statusCode !== 200) {
        fail(new Error(`HTTP proxy CONNECT failed with status ${connectRes.statusCode}`))
        return
      }
      if (head && head.length) socket.unshift(head)

      if (!hasHeader("host")) headers.Host = targetUrl.host

      upstreamReq = https.request(
        {
          hostname: targetUrl.hostname,
          port: targetPort,
          method,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          headers,
          agent: undefined,
          createConnection: () => {
            tlsSocket = tls.connect({
              socket,
              ...(isIP(targetUrl.hostname) ? {} : { servername: targetUrl.hostname }),
            })
            return tlsSocket
          },
        },
        (res) => {
          if (settled) {
            res.destroy()
            return
          }
          settled = true
          resolve(toWebResponse(res, method, cleanupAbort, destroyAll))
        },
      )

      upstreamReq.on("error", fail)
      if (bodyBuf) upstreamReq.write(bodyBuf)
      upstreamReq.end()
    })

    connectReq.end()
  })
}

export async function httpFetch(url, init = {}, { proxy } = {}) {
  const effectiveProxy = resolveProxy(proxy)

  if (fetchOverride) {
    return fetchOverride(url, init, { proxy: effectiveProxy })
  }

  const targetUrl = new URL(String(url))
  const useProxy = typeof effectiveProxy === "string" && effectiveProxy.length > 0 && !isLoopbackHost(targetUrl.hostname)

  if (typeof globalThis.Bun?.fetch === "function") {
    return useProxy
      ? globalThis.Bun.fetch(url, { ...init, proxy: effectiveProxy })
      : globalThis.Bun.fetch(url, init)
  }

  if (!useProxy) {
    return globalThis.fetch(url, init)
  }

  return nodeProxyRequest(targetUrl, init, effectiveProxy)
}
