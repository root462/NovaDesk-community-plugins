import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import os from "node:os"
import path from "node:path"
import { base64UrlDecode, base64UrlEncode } from "./watchtower.mjs"

export const DEFAULT_AUTH_BASE = "https://account.diabrowser.engineering"
export const DEFAULT_CLIENT_VERSION = "Dia macOS 1.60.1 (92169)"
export const DEFAULT_ENVIRONMENT = "Release"
export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"

export const CLOUDFLARE_BLOCK_MESSAGE =
  "Request was blocked by Cloudflare (HTTP 403). Your current network/region may be restricted; try switching proxy or region."

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex")
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class DiaAuthError extends Error {
  constructor(message, { status = 0, body = null, blocked = false } = {}) {
    super(message)
    this.name = "DiaAuthError"
    this.status = status
    this.body = body
    this.blocked = blocked
  }
}

export function isCloudflareBlock(status, text) {
  if (status !== 403) return false
  const low = String(text || "").toLowerCase()
  return ["attention required", "cloudflare", "just a moment", "cf-error", "ray id"].some((marker) =>
    low.includes(marker),
  )
}

export function defaultStateDir() {
  const xdg = process.env.XDG_CONFIG_HOME
  if (xdg) return path.join(xdg, "dia-bridge")
  return path.join(os.homedir(), ".config", "dia-bridge")
}

function createEd25519PrivateKey(seedBuf) {
  const der = Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(seedBuf)])
  return crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" })
}

export function ed25519PublicKeyFromSeed(seedBuf) {
  const privKey = createEd25519PrivateKey(seedBuf)
  const spki = crypto.createPublicKey(privKey).export({ type: "spki", format: "der" })
  return spki.subarray(spki.length - 32)
}

export function ed25519SignWithSeed(seedBuf, messageBuf) {
  const privKey = createEd25519PrivateKey(seedBuf)
  return crypto.sign(null, Buffer.from(messageBuf), privKey)
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`
}

export function createDeviceIdentity({ stateDir = defaultStateDir(), persist = true } = {}) {
  const filePath = path.join(stateDir, "device.json")
  let cached = null

  function saveIdentity(seed, deviceId) {
    if (!persist) return
    try {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(
        filePath,
        JSON.stringify({ deviceSeed: base64UrlEncode(seed), deviceId }, null, 2),
        { mode: 0o600 },
      )
    } catch {
      // non-fatal if read-only filesystem
    }
  }

  function loadOrCreate() {
    if (cached) return cached
    let existingSeed = null
    if (persist) {
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, "utf8"))
        if (raw && typeof raw.deviceSeed === "string") {
          const seed = base64UrlDecode(raw.deviceSeed)
          if (seed.length === 32) {
            if (UUID_RE.test(String(raw.deviceId || ""))) {
              cached = { seed, deviceId: String(raw.deviceId).toUpperCase() }
              return cached
            }
            existingSeed = seed
          }
        }
      } catch {
        // create new identity below
      }
    }
    const seed = existingSeed || crypto.randomBytes(32)
    const deviceId = crypto.randomUUID().toUpperCase()
    cached = { seed, deviceId }
    saveIdentity(seed, deviceId)
    return cached
  }

  return {
    getDeviceId() {
      return loadOrCreate().deviceId
    },
    sign(message) {
      const { seed } = loadOrCreate()
      return base64UrlEncode(ed25519SignWithSeed(seed, Buffer.from(message)))
    },
    signedDeviceHeader(nowMs = Date.now()) {
      const { seed, deviceId } = loadOrCreate()
      const tsStr = String(Math.floor(Number(nowMs)))
      const tsHex = Buffer.from(tsStr, "utf8").toString("hex")
      const sigHex = ed25519SignWithSeed(seed, Buffer.from(`${deviceId}|${tsStr}`, "utf8")).toString("hex")
      const pubHex = ed25519PublicKeyFromSeed(seed).toString("hex")
      const blob = base64UrlEncode(Buffer.from(`${tsHex}|${sigHex}|${pubHex}`, "utf8"))
      return `${deviceId}:${blob}`
    },
    deviceFields(payload) {
      const { deviceId } = loadOrCreate()
      const canonical = Buffer.from(canonicalJson(payload), "utf8")
      return {
        deviceId,
        deviceSignature: this.sign(canonical),
      }
    },
  }
}

export function parseCallbackInput(rawInput, fallbackState = "") {
  const text = String(rawInput || "").trim()
  if (!text) return { code: "", state: fallbackState }

  if (text.includes("://") || text.includes("code=")) {
    try {
      const urlStr = text.includes("://") ? text : `https://callback.local/?${text.replace(/^\?/, "")}`
      const parsed = new URL(urlStr)
      const code = parsed.searchParams.get("code") || parsed.searchParams.get("oidc_code") || ""
      const state = parsed.searchParams.get("state") || fallbackState
      if (code) return { code: code.trim(), state: state.trim() }
    } catch {
      // fall through to delimiter parsing
    }
  }

  if (text.includes("|")) {
    const [codePart, ...rest] = text.split("|")
    return {
      code: codePart.trim(),
      state: rest.join("|").trim() || fallbackState,
    }
  }

  return { code: text, state: fallbackState }
}

export function extractCredentials(data, fallbackEmail = "") {
  let node = data
  for (const key of ["credentials", "result", "data"]) {
    if (node && typeof node === "object" && node[key] && typeof node[key] === "object") {
      node = node[key]
    }
  }
  if (!node || typeof node !== "object") node = {}

  const accessToken = String(node.accessToken || node.access_token || node.token || "")
  const refreshToken = String(node.refreshToken || node.refresh_token || "")
  const expiresIn = Number(node.expiresIn || node.expires_in || 0)
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : 0
  const userId = String(node.userID || node.userId || node.user_id || "")

  if (!accessToken) {
    throw new DiaAuthError("Login succeeded but no accessToken was returned by Dia", { body: data })
  }

  return {
    accessToken,
    refreshToken,
    expiresAt,
    userId,
    email: fallbackEmail,
  }
}

export function hasProxyEnv() {
  return Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy ||
      process.env.ALL_PROXY ||
      process.env.all_proxy,
  )
}

function toRequestBuffer(body) {
  if (body === undefined || body === null) return null
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  return Buffer.from(String(body), "utf8")
}

export function fetchViaNodeHttp(url, { method = "GET", headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException("The operation was aborted.", "AbortError"))
      return
    }
    const parsed = new URL(url)
    const mod = parsed.protocol === "http:" ? http : https
    const reqHeaders = { ...headers }
    const buf = toRequestBuffer(body)
    if (buf && !("Content-Length" in reqHeaders) && !("content-length" in reqHeaders)) {
      reqHeaders["Content-Length"] = String(buf.length)
    }

    let settled = false
    const req = mod.request(parsed, { method, headers: reqHeaders }, (res) => {
      if (settled) return
      settled = true
      const status = res.statusCode || 200
      const respHeaders = new Headers()
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (Array.isArray(v)) {
          for (const item of v) respHeaders.append(k, item)
        } else if (v !== undefined) {
          respHeaders.set(k, String(v))
        }
      }
      const stream = new ReadableStream({
        start(controller) {
          res.on("data", (chunk) => {
            try {
              controller.enqueue(Buffer.isBuffer(chunk) ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) : chunk)
            } catch {
              // stream closed
            }
          })
          res.on("end", () => {
            cleanup()
            try {
              controller.close()
            } catch {
              // already closed
            }
          })
          res.on("error", (err) => {
            cleanup()
            try {
              controller.error(err)
            } catch {
              // already errored
            }
          })
        },
        cancel() {
          cleanup()
          res.destroy()
        },
      })
      resolve(new Response(stream, { status, headers: respHeaders }))
    })

    const onAbort = () => {
      req.destroy(signal.reason || new DOMException("The operation was aborted.", "AbortError"))
    }
    const cleanup = () => {
      if (signal) signal.removeEventListener("abort", onAbort)
    }
    if (signal) signal.addEventListener("abort", onAbort, { once: true })

    req.on("error", (err) => {
      cleanup()
      if (!settled) {
        settled = true
        reject(err)
      }
    })
    if (buf) req.write(buf)
    req.end()
  })
}

export async function requestViaNodeHttp(url, init = {}) {
  const resp = await fetchViaNodeHttp(url, init)
  const text = await resp.text()
  return { ok: resp.ok, status: resp.status, text }
}

export function createDiaAuthClient({
  authBase = DEFAULT_AUTH_BASE,
  clientVersion = DEFAULT_CLIENT_VERSION,
  deviceIdentity = createDeviceIdentity(),
  fetchImpl = globalThis.fetch,
  fallbackFetch = null,
} = {}) {
  const baseUrl = authBase.replace(/\/+$/, "")
  const cfFallback =
    typeof fallbackFetch === "function"
      ? fallbackFetch
      : fetchImpl === globalThis.fetch && !hasProxyEnv()
        ? requestViaNodeHttp
        : null

  function buildHeaders({ token = "", includeDevice = false } = {}) {
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": DEFAULT_USER_AGENT,
      "X-Client-Version": clientVersion,
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-Mode": "no-cors",
      "Sec-Fetch-Dest": "empty",
    }
    if (token) headers.Authorization = `Bearer ${token}`
    if (includeDevice && deviceIdentity) {
      try {
        headers["X-Dia-Device-Id"] = deviceIdentity.signedDeviceHeader()
      } catch {
        // non-fatal
      }
    }
    return headers
  }

  async function requestJson(method, endpointPath, { payload, params, token = "", includeDevice = false, signal } = {}) {
    let url = `${baseUrl}${endpointPath}`
    if (params && Object.keys(params).length > 0) {
      url += `?${new URLSearchParams(params).toString()}`
    }
    const reqInit = {
      method,
      headers: buildHeaders({ token, includeDevice }),
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
      signal,
    }
    const resp = await fetchImpl(url, reqInit)
    let ok = resp.ok
    let status = resp.status
    let text = await resp.text()

    // Bun's fetch TLS/HTTP2 fingerprint can trigger Cloudflare 403 on datacenter IPs
    // where node:https (HTTP/1.1) passes cleanly. Retry once via node:https fallback.
    if (!ok && isCloudflareBlock(status, text) && cfFallback) {
      try {
        const fb = await cfFallback(url, reqInit)
        ok = fb.ok
        status = fb.status
        text = typeof fb.text === "function" ? await fb.text() : String(fb.text ?? "")
      } catch {
        // Keep original Cloudflare 403 error if fallback transport fails
      }
    }

    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
    if (!ok) {
      if (isCloudflareBlock(status, text)) {
        throw new DiaAuthError(CLOUDFLARE_BLOCK_MESSAGE, { status, body: text.slice(0, 400), blocked: true })
      }
      let message = text.slice(0, 400)
      if (data && typeof data === "object") {
        const errField =
          data.error && typeof data.error === "object"
            ? data.error.message || data.error.code || JSON.stringify(data.error)
            : data.error
        message = String(data.message || errField || data.errorCode || JSON.stringify(data)).slice(0, 400)
      }
      throw new DiaAuthError(`Dia auth HTTP ${status}: ${message}`, { status, body: data || text })
    }
    if (!data || typeof data !== "object") {
      throw new DiaAuthError("Dia auth returned a non-JSON response", { status, body: text.slice(0, 400) })
    }
    return data
  }

  return {
    deviceIdentity,

    async beginSso(email, { signal } = {}) {
      const normalized = String(email || "").trim()
      if (!normalized || !normalized.includes("@")) {
        throw new DiaAuthError("A valid Dia account email is required", { status: 400 })
      }
      const data = await requestJson("POST", "/signin/method", {
        payload: { email: normalized },
        params: { embed_flow: "true", rebrand: "true" },
        signal,
      })
      const result = data.result && typeof data.result === "object" ? data.result : data
      const methods = Array.isArray(result.methods) ? result.methods : []
      for (const method of methods) {
        const redirectUrl = method?.sso?.redirectUrl
        if (typeof redirectUrl === "string" && redirectUrl) {
          let state = ""
          try {
            const outer = new URL(redirectUrl)
            const continueUrl = outer.searchParams.get("continue") || ""
            if (continueUrl) {
              state = new URL(continueUrl).searchParams.get("state") || ""
            }
          } catch {
            state = ""
          }
          return {
            email: normalized,
            protocol: String(method.protocol || ""),
            redirectUrl,
            state,
          }
        }
      }
      throw new DiaAuthError("Dia did not return an SSO redirect URL for this email", { body: result })
    },

    async completeSso({ email, code, state }, { signal } = {}) {
      const normalizedEmail = String(email || "").trim()
      const normalizedCode = String(code || "").trim()
      const normalizedState = String(state || "").trim()
      if (!normalizedEmail || !normalizedCode || !normalizedState) {
        throw new DiaAuthError("email, code, and state are required to complete Dia SSO", { status: 400 })
      }
      const payload = {
        email: normalizedEmail,
        code: normalizedCode,
        state: normalizedState,
      }
      const data = await requestJson("POST", "/signin/initialAuth", {
        payload,
        params: { embed_flow: "true" },
        includeDevice: true,
        signal,
      })
      return extractCredentials(data, normalizedEmail)
    },

    async refresh(refreshToken, { email = "", signal } = {}) {
      const token = String(refreshToken || "").trim()
      if (!token) {
        throw new DiaAuthError("No Dia refresh token available", { status: 401 })
      }
      const data = await requestJson("POST", "/signin/refreshToken", {
        payload: { refreshToken: token },
        signal,
      })
      const creds = extractCredentials(data, email)
      return {
        ...creds,
        refreshToken: creds.refreshToken || token,
      }
    },
  }
}
