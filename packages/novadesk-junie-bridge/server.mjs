import { timingSafeEqual } from "node:crypto"
import http from "node:http"
import { getDefaultCliVersion, resolveProxy } from "./lib/config.mjs"
import { createTokenManager } from "./lib/auth.mjs"
import { discoverModels, toOpenAIModelsList } from "./lib/models.mjs"
import {
  dispatchChatCompletions,
  dispatchGemini,
  dispatchMessages,
  dispatchResponses,
  extractGoogleModelFromPath,
} from "./lib/ingrazzio.mjs"
import { fetchAuthStatus } from "./lib/usage.mjs"

const MAX_BODY_BYTES = 25 * 1024 * 1024

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, x-api-key, anthropic-version, anthropic-beta, x-goog-api-key",
})

const SKIP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "upgrade",
])

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8")
  const bufB = Buffer.from(String(b ?? ""), "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function extractCallerKey(req, parsedUrl) {
  const auth = req.headers.authorization
  if (typeof auth === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
    if (match) return match[1].trim()
  }
  if (typeof req.headers["x-api-key"] === "string") return req.headers["x-api-key"].trim()
  if (typeof req.headers["x-goog-api-key"] === "string") return req.headers["x-goog-api-key"].trim()
  const qk = parsedUrl.searchParams.get("key")
  if (qk) return qk.trim()
  return ""
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data)
  res.writeHead(status, {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  })
  res.end(payload)
}

function sendError(res, status, message, type = "api_error") {
  sendJson(res, status, { error: { message, type } })
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false

    req.on("data", (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        done = true
        const err = new Error("Request body too large")
        err.status = 413
        reject(err)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on("end", () => {
      if (done) return
      done = true
      const raw = Buffer.concat(chunks).toString("utf8").trim()
      if (!raw) {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          const err = new Error("Request body must be a JSON object")
          err.status = 400
          reject(err)
          return
        }
        resolve(parsed)
      } catch {
        const err = new Error("Invalid JSON request body")
        err.status = 400
        reject(err)
      }
    })

    req.on("error", (err) => {
      if (done) return
      done = true
      reject(err)
    })
  })
}

async function writeWebResponse(nodeRes, webRes) {
  const headers = { ...CORS_HEADERS }
  let isEventStream = false

  if (webRes.headers) {
    for (const [k, v] of webRes.headers.entries()) {
      const lower = k.toLowerCase()
      if (SKIP_RESPONSE_HEADERS.has(lower)) continue
      headers[k] = v
      if (lower === "content-type" && v.toLowerCase().includes("text/event-stream")) {
        isEventStream = true
      }
    }
  }

  if (isEventStream) {
    headers["Cache-Control"] = "no-cache"
    headers["X-Accel-Buffering"] = "no"
  }

  nodeRes.writeHead(webRes.status ?? 200, headers)
  if (isEventStream && typeof nodeRes.flushHeaders === "function") {
    nodeRes.flushHeaders()
  }

  if (!webRes.body) {
    nodeRes.end()
    return
  }

  const reader = webRes.body.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (nodeRes.writableEnded || nodeRes.destroyed) {
        await reader.cancel().catch(() => {})
        break
      }
      if (!nodeRes.write(value)) {
        await new Promise((resolve) => nodeRes.once("drain", resolve))
      }
    }
  } catch {
    // Client closed or upstream stream terminated
  } finally {
    if (!nodeRes.writableEnded) nodeRes.end()
  }
}

async function withTokenRetry(tokenManager, fn) {
  const token = await tokenManager.getToken()
  try {
    return await fn(token)
  } catch (err) {
    if (err?.status === 401) {
      const freshToken = await tokenManager.getToken({ forceRefresh: true })
      return fn(freshToken)
    }
    throw err
  }
}

export function createGatewayServer({
  host = "127.0.0.1",
  port = 4141,
  proxy,
  apiKey = process.env.JUNIE_BRIDGE_KEY ?? "",
  tokenManager,
  cliVersion,
  purpose,
} = {}) {
  const effectiveProxy = resolveProxy(proxy)
  const ver = cliVersion ?? getDefaultCliVersion()
  const tm = tokenManager ?? createTokenManager({ proxy: effectiveProxy })
  const requiredKey = String(apiKey ?? "").trim()

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host || `${host}:${port}`}`)
    const method = String(req.method ?? "GET").toUpperCase()
    const pathname = parsedUrl.pathname

    if (method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS)
      res.end()
      return
    }

    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "junie-bridge",
        version: "1.0.0",
        proxy: effectiveProxy ? "configured" : "direct",
      })
      return
    }

    if (requiredKey) {
      const supplied = extractCallerKey(req, parsedUrl)
      if (!supplied || !safeEqual(supplied, requiredKey)) {
        sendError(res, 401, "Unauthorized: invalid or missing API key", "authentication_error")
        return
      }
    }

    const abortController = new AbortController()
    const onClientClose = () => {
      if (!res.writableEnded) abortController.abort()
    }
    res.on("close", onClientClose)

    try {
      if (method === "GET" && pathname === "/status") {
        const license = await withTokenRetry(tm, (token) =>
          fetchAuthStatus(token, { proxy: effectiveProxy, cliVersion: ver }),
        )
        sendJson(res, 200, {
          ok: true,
          account: tm.getAccountInfo(),
          license,
          proxy: effectiveProxy ? "configured" : "direct",
          cliVersion: { build: ver.build, marketing: ver.marketing },
        })
        return
      }

      if (method === "GET" && (pathname === "/v1/models" || pathname === "/models")) {
        const force = parsedUrl.searchParams.get("refresh") === "1"
        const descriptors = await withTokenRetry(tm, (token) =>
          discoverModels(token, {
            proxy: effectiveProxy,
            cliVersion: ver,
            includeFree: true,
            force,
            throwOnAllAuthErrors: true,
          }),
        )
        sendJson(res, 200, toOpenAIModelsList(descriptors))
        return
      }

      if (method === "POST" && (pathname === "/v1/chat/completions" || pathname === "/chat/completions")) {
        const body = await readJsonBody(req)
        const upstream = await dispatchChatCompletions(tm, body, {
          incomingHeaders: req.headers,
          signal: abortController.signal,
          proxy: effectiveProxy,
          cliVersion: ver,
          purpose,
        })
        await writeWebResponse(res, upstream)
        return
      }

      if (method === "POST" && (pathname === "/v1/responses" || pathname === "/responses")) {
        const body = await readJsonBody(req)
        const upstream = await dispatchResponses(tm, body, {
          incomingHeaders: req.headers,
          signal: abortController.signal,
          proxy: effectiveProxy,
          cliVersion: ver,
          purpose,
        })
        await writeWebResponse(res, upstream)
        return
      }

      if (
        method === "POST" &&
        (pathname === "/v1/messages" ||
          pathname === "/messages" ||
          pathname === "/v1/messages/count_tokens" ||
          pathname === "/messages/count_tokens")
      ) {
        const body = await readJsonBody(req)
        const upstream = await dispatchMessages(tm, body, {
          incomingHeaders: req.headers,
          signal: abortController.signal,
          proxy: effectiveProxy,
          cliVersion: ver,
          countTokens: pathname.endsWith("/count_tokens"),
        })
        await writeWebResponse(res, upstream)
        return
      }

      if (method === "POST") {
        const googleRoute = extractGoogleModelFromPath(pathname)
        if (googleRoute) {
          const body = await readJsonBody(req)
          const upstream = await dispatchGemini(tm, googleRoute.modelId, googleRoute.action, body, {
            incomingHeaders: req.headers,
            signal: abortController.signal,
            proxy: effectiveProxy,
            cliVersion: ver,
          })
          await writeWebResponse(res, upstream)
          return
        }
      }

      sendError(res, 404, `Unknown route: ${method} ${pathname}`, "not_found_error")
    } catch (err) {
      if (abortController.signal.aborted) return
      const status = typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 502
      const safeMsg = String(err?.message ?? "Upstream gateway error")
        .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
        .slice(0, 300)
      if (!res.headersSent) {
        sendError(res, status, safeMsg, status === 401 ? "authentication_error" : "gateway_error")
      } else if (!res.writableEnded) {
        res.end()
      }
    } finally {
      res.off("close", onClientClose)
    }
  })

  return { server, tokenManager: tm, host, port }
}

export function startGatewayServer(options = {}) {
  const host = options.host ?? process.env.HOST ?? "127.0.0.1"
  const port = options.port ?? (process.env.PORT != null ? Number(process.env.PORT) : 4141)
  const { server, tokenManager } = createGatewayServer({ ...options, host, port })

  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => {
      server.off("error", reject)
      const addr = server.address()
      const actualPort = typeof addr === "object" && addr ? addr.port : port
      resolve({
        server,
        tokenManager,
        host,
        port: actualPort,
        baseUrl: `http://${host}:${actualPort}`,
        close: () => new Promise((res) => server.close(() => res())),
      })
    })
  })
}
