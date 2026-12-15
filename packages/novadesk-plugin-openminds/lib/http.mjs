// Shared constants, HTTP/JSON helpers, structured error classification,
// and formatting utilities for novadesk-plugin-openminds.

export const PROVIDER_ID = "openminds"
export const PROVIDER_NAME = "OpenMinds"
export const PANEL_ORIGIN = "https://openminds.one"
export const API_BASE_URL = `${PANEL_ORIGIN}/v1`
export const LOGIN_URL = `${PANEL_ORIGIN}/login`
export const CHAT_SDK = "@ai-sdk/openai"
export const DEFAULT_TIMEOUT_MS = 15_000

export class OpenMindsError extends Error {
  /**
   * @param {string} message
   * @param {{ kind?: "auth"|"network"|"http"|"protocol", status?: number, body?: unknown, cause?: unknown }} [opts]
   */
  constructor(message, { kind = "http", status = 0, body = null, cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = "OpenMindsError"
    this.kind = kind
    this.status = status
    this.body = body
  }
}

export function nonEmptyString(value) {
  if (typeof value !== "string") return ""
  return value.trim()
}

export function finiteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

export function round2(value) {
  const n = finiteNumber(value)
  if (n === undefined) return 0
  return Math.round(n * 100) / 100
}

export function formatUsd(value) {
  const n = finiteNumber(value)
  if (n === undefined) return ""
  return `$${n.toFixed(2)}`
}

export function clipMessage(value, max = 300) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}

export function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export function jwtPayload(token) {
  const text = nonEmptyString(token)
  if (!text) return null
  const parts = text.split(".")
  if (parts.length !== 3) return null
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
    const decoded = Buffer.from(padded, "base64").toString("utf8")
    const parsed = JSON.parse(decoded)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function jwtExpiresAtMs(token) {
  const payload = jwtPayload(token)
  const exp = finiteNumber(payload?.exp)
  if (exp === undefined || exp <= 0) return 0
  return exp > 1e12 ? Math.trunc(exp) : Math.trunc(exp * 1000)
}

export function authHeaders(token, extra = {}) {
  const t = nonEmptyString(token)
  const headers = {
    Accept: "application/json",
    ...extra,
  }
  if (t) {
    headers.Authorization = /^Bearer\s+/i.test(t) ? t : `Bearer ${t}`
  }
  return headers
}

/**
 * Perform a JSON HTTP request with timeout and structured error reporting.
 * Never logs or echoes credentials.
 */
export async function fetchJson(
  url,
  {
    method = "GET",
    headers = {},
    body,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
    allowErrorStatus = false,
  } = {},
) {
  const init = {
    method,
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  }
  if (body !== undefined) {
    if (typeof body === "string") {
      init.body = body
    } else {
      init.body = JSON.stringify(body)
      if (!("Content-Type" in init.headers) && !("content-type" in init.headers)) {
        init.headers["Content-Type"] = "application/json"
      }
    }
  }

  let res
  try {
    res = await fetchImpl(url, init)
  } catch (error) {
    const isTimeout = error?.name === "TimeoutError" || error?.name === "AbortError"
    throw new OpenMindsError(
      isTimeout ? `请求超时（${timeoutMs}ms）：${url}` : `网络请求失败：${clipMessage(error?.message || error, 160)}`,
      { kind: "network", cause: error },
    )
  }

  const rawText = await res.text().catch(() => "")
  let json = null
  if (rawText) {
    try {
      json = JSON.parse(rawText)
    } catch {
      json = null
    }
  }

  if (!allowErrorStatus && !res.ok) {
    const upstreamMsg =
      (isRecord(json) && (nonEmptyString(json.message) || nonEmptyString(json.error?.message) || nonEmptyString(json.error))) ||
      clipMessage(rawText, 160) ||
      `HTTP ${res.status}`
    const kind = res.status === 401 ? "auth" : "http"
    throw new OpenMindsError(upstreamMsg, { kind, status: res.status, body: json ?? rawText })
  }

  return { status: res.status, ok: res.ok, json, rawText, headers: res.headers }
}
