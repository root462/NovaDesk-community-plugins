import { SERVER, provider } from "./manifest.mjs"

export const ERROR_TEXT = Object.freeze({
  signInMissing: "所有账号已退出登录，请重新登录",
  signInExpired: "所有账号已退出登录，请重新登录",
  creditsExhausted: `${provider.name} 积分不足`,
  invalidRequest: `${provider.name} 请求参数不正确`,
  upstreamFailed: `${provider.name} 上游返回错误`,
  networkFailed: `${provider.name} 网络连接失败`,
})

const SIGN_IN_PATTERN = /登录失效|登录已失效|请重新登录|重新登录|not signed in|session expired/i
const QUOTA_PATTERN =
  /积分不足|积分已用完|余额不足|额度不足|额度已用尽|额度耗尽|欠费|用量耗尽|请先增购|insufficient[ _-]?(quota|balance|credit)|quota_exceeded/i
const RATE_LIMIT_PATTERN = /限流|请求过于频繁|too many requests|rate limit/i
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const JSON_BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])

export class NuwaxError extends Error {
  constructor(message, { status = 502, code = "", signIn = "", body = "" } = {}) {
    super(message)
    this.name = "NuwaxError"
    this.status = status
    this.code = code
    this.signIn = signIn
    this.body = body
  }
}

export function sanitizeText(text, max = 400) {
  const cleaned = String(text ?? "")
    .replace(/eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, "[token]")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned
}

export function parseObjectOrNull(text) {
  if (typeof text !== "string") return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : null
  } catch {
    return null
  }
}

function ticketFromValue(value) {
  const text = String(value ?? "").trim()
  if (!text) return ""
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text)
      for (const candidate of [parsed?.ticket, parsed?.cookie, parsed?.access, parsed?.key]) {
        const ticket = ticketFromValue(candidate)
        if (ticket) return ticket
      }
      return ""
    } catch {
      return ""
    }
  }
  const cookie = text.replace(/^cookie\s*:\s*/i, "")
  const match = /(?:^|[;\s])ticket\s*=\s*([^;\s]+)/i.exec(cookie)
  if (match) return match[1].trim()
  return JWT_PATTERN.test(text) ? text : ""
}

export function ticketOf(auth) {
  for (const candidate of [auth?.access, auth?.ticket, auth?.cookie, auth?.key]) {
    const ticket = ticketFromValue(candidate)
    if (ticket) return ticket
  }
  return ""
}

export function ticketHeader(auth) {
  const ticket = ticketOf(auth)
  const headers = { "x-client-type": "nuwax" }
  if (ticket) headers.cookie = `ticket=${ticket}`
  return headers
}

function mergeHeaders(base, extra) {
  const merged = new Map()
  for (const [key, value] of Object.entries(base ?? {})) {
    if (value === undefined || value === null) continue
    merged.set(key.toLowerCase(), [key, String(value)])
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value === undefined || value === null) continue
    merged.set(key.toLowerCase(), [key, String(value)])
  }
  return Object.fromEntries(merged.values())
}

function resolveUrl(path, baseURL) {
  const target = String(path ?? "")
  if (/^https?:\/\//i.test(target)) return target
  const base = String(baseURL ?? SERVER).replace(/\/+$/, "")
  return `${base}${target.startsWith("/") ? "" : "/"}${target}`
}

export async function request({ auth, path, method = "POST", body, headers, signal, baseURL } = {}) {
  const verb = String(method ?? "POST").toUpperCase()
  const init = { method: verb, headers: mergeHeaders(ticketHeader(auth), headers), signal }
  if (body !== undefined && body !== null && JSON_BODY_METHODS.has(verb)) {
    init.body = typeof body === "string" ? body : JSON.stringify(body)
    if (!Object.keys(init.headers).some((key) => key.toLowerCase() === "content-type")) {
      init.headers = { ...init.headers, "content-type": "application/json" }
    }
  }
  try {
    return await fetch(resolveUrl(path, baseURL), init)
  } catch (error) {
    if (error?.name === "AbortError") throw error
    throw new NuwaxError(`${ERROR_TEXT.networkFailed}：${sanitizeText(error?.message ?? error)}`, {
      status: 502,
      code: "network_error",
    })
  }
}

function messageOf(payload) {
  for (const candidate of [payload?.message, payload?.msg, payload?.error?.message, payload?.error?.msg]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim()
  }
  return ""
}

function codeOf(payload) {
  for (const value of [payload?.code, payload?.error?.code, payload?.retCode]) {
    if (value === undefined || value === null || value === "") continue
    return String(value).trim()
  }
  return ""
}

function quotaFailure(text, code) {
  const raw = String(text ?? "").trim()
  const snippet = sanitizeText(raw.replace(/^[\s`]+/, "").replace(/[\s`]+$/, ""), 200)
  const message = snippet ? `${ERROR_TEXT.creditsExhausted}：${snippet}` : ERROR_TEXT.creditsExhausted
  return new NuwaxError(message, { status: 402, code: code || "402", signIn: "kept", body: raw })
}

function classify(message, code) {
  const text = String(message ?? "").trim()
  const digits = String(code ?? "").trim()
  if (digits === "4010" || digits === "4011" || SIGN_IN_PATTERN.test(text)) {
    return new NuwaxError(ERROR_TEXT.signInExpired, { status: 401, code: digits || "401", signIn: "expired", body: text })
  }
  if (digits === "4020" || digits === "4021" || QUOTA_PATTERN.test(text)) {
    return quotaFailure(text, digits)
  }
  if (digits === "4290" || RATE_LIMIT_PATTERN.test(text)) {
    return new NuwaxError(text || ERROR_TEXT.upstreamFailed, { status: 429, code: digits || "429", body: text })
  }
  if (/^4/.test(digits)) {
    return new NuwaxError(text || ERROR_TEXT.invalidRequest, { status: 400, code: digits, body: text })
  }
  return new NuwaxError(text || ERROR_TEXT.upstreamFailed, { status: 502, code: digits, body: text })
}

export function failureFromText(text, code = "") {
  return classify(text, code)
}

export function businessFailureOf(response, payload) {
  if (!payload || typeof payload !== "object") return null
  const code = codeOf(payload)
  const message = messageOf(payload)
  if (!code) {
    return payload.error && message ? classify(message, "") : null
  }
  if (code === "0000" || code === "0") return null
  return classify(message, code)
}

export function failureForResponse(response, payload) {
  const failure = businessFailureOf(response, payload)
  if (failure) return failure
  if (response?.ok !== false) return null
  const status = Number(response.status) || 502
  const message = messageOf(payload)
  if (status === 401) return new NuwaxError(ERROR_TEXT.signInExpired, { status, code: "401", signIn: "expired", body: message })
  if (status === 402) return quotaFailure(message, "402")
  return new NuwaxError(message || ERROR_TEXT.upstreamFailed, { status, code: String(status), body: message })
}

export async function responseData(response) {
  const payload = parseObjectOrNull(await response.text().catch(() => ""))
  const failure = failureForResponse(response, payload)
  if (failure) throw failure
  return payload?.data ?? null
}

function errorType(status) {
  if (status === 401) return "authentication_error"
  if (status === 400 || status === 403 || status === 404) return "invalid_request_error"
  if (status === 402) return "insufficient_quota"
  if (status === 429) return "rate_limit_error"
  return "upstream_error"
}

export function errorResponse(error) {
  const declared = Number(error?.status)
  const status = Number.isInteger(declared) && declared >= 400 && declared <= 599 ? declared : 502
  const signIn = status === 402 ? "kept" : status === 401 ? "expired" : String(error?.signIn ?? "")
  const headers = { "content-type": "application/json; charset=utf-8" }
  if (signIn) headers["X-NovaDesk-Sign-In"] = signIn
  return Response.json(
    {
      error: {
        message: sanitizeText(error?.message ?? ERROR_TEXT.upstreamFailed),
        type: errorType(status),
        code: String(error?.code ?? ""),
      },
    },
    { status, headers },
  )
}
