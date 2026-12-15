// Talking to the service: bounded reads, one timeout, no key in a message.
//
// The rules are the ones novadesk's own plugins keep: a response is read up
// to 64 KiB and no further, every request has a deadline, and an error
// carries the vendor's reason rather than the request's headers.

import { createHash } from "node:crypto"

export const BODY_LIMIT = 64 * 1024
export const DEFAULT_TIMEOUT = 20_000
export const PROBE_TIMEOUT = 8_000

// HttpError is a request that didn't answer as asked. status 0 is no
// answer at all (a timeout, a refused connection); signIn "expired" says
// the key was turned away, which novadesk marks the account with.
export class HttpError extends Error {
  constructor(message, { status = 0, signIn = "", body = "" } = {}) {
    super(message)
    this.name = "HttpError"
    this.status = status
    this.signIn = signIn
    this.body = body
  }
}

// maskKey names a key without telling it: its first and last four.
export function maskKey(key) {
  const text = String(key ?? "")
  if (text.length <= 12) return "***"
  return `${text.slice(0, 4)}…${text.slice(-4)}`
}

// fingerprint identifies a key for a cache, never the key itself.
export function fingerprint(key) {
  return createHash("sha256").update(String(key ?? "")).digest("hex").slice(0, 16)
}

// normalizeKey reads a key as typed or pasted: quotes and a "Bearer "
// prefix taken off. It throws why it can't be one.
export function normalizeKey(raw) {
  let key = String(raw ?? "").trim()
  if (!key) throw new Error("请填写这个账户的 API Key")
  key = key.replace(/^["']|["']$/g, "").trim()
  key = key.replace(/^Bearer\s+/i, "").trim()
  if (!key) throw new Error("请填写这个账户的 API Key")
  if (/\s/.test(key)) throw new Error("API Key 里不能有空格或换行")
  if (key.length < 8) throw new Error("API Key 太短，请检查是否复制完整")
  if (key.length > 512) throw new Error("API Key 太长，请检查是否粘贴了别的内容")
  return key
}

const BEARER = /(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi
const TOKENISH = /[A-Za-z0-9_-]{32,}/g

// redact takes secrets out of a vendor's words before they are shown.
export function redact(text) {
  return String(text ?? "")
    .replace(BEARER, "$1***")
    .replace(TOKENISH, "***")
}

// readLimited reads a response body up to limit bytes, then stops reading.
export async function readLimited(res, limit = BODY_LIMIT) {
  const reader = res.body?.getReader?.()
  if (!reader) return ""
  const decoder = new TextDecoder()
  let text = ""
  try {
    while (text.length < limit) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } catch {
    // a body cut short is still worth what arrived
  } finally {
    try {
      await reader.cancel()
    } catch {
      // already done
    }
  }
  return text.slice(0, limit)
}

// jsonOf reads a body as JSON, undefined when it isn't one.
export function jsonOf(text) {
  const body = String(text ?? "").trim()
  if (!body) return undefined
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

// reasonOf is a vendor's own words for a failure, short and one line.
export function reasonOf(text) {
  const body = jsonOf(text)
  const said = [
    body?.error?.message,
    typeof body?.error === "string" ? body.error : "",
    body?.message,
    body?.detail,
    body?.msg,
    body?.error_description,
  ].find((v) => typeof v === "string" && v.trim())
  const reason = said ?? String(text ?? "")
  return clipText(redact(reason).replace(/\s+/g, " ").trim(), 200)
}

function clipText(text, max) {
  return [...text].slice(0, max).join("")
}

// errorOf turns an answer that isn't a success into an error a person can
// act on.
export function errorOf(status, text, what) {
  const reason = reasonOf(text)
  const tail = reason ? `：${reason}` : ""
  if (status === 401 || status === 403) {
    return new HttpError(`${what}被拒绝，API Key 无效或已停用（HTTP ${status}）${tail}`, { status, signIn: "expired", body: text })
  }
  if (status === 404) return new HttpError(`${what}失败，地址或端点不存在（HTTP 404）${tail}`, { status, body: text })
  if (status === 429) return new HttpError(`${what}失败，请求过于频繁（HTTP 429）${tail}`, { status, body: text })
  if (status >= 500) return new HttpError(`${what}失败，服务端出错（HTTP ${status}）${tail}`, { status, body: text })
  return new HttpError(`${what}失败（HTTP ${status}）${tail}`, { status, body: text })
}

// request asks the service one thing and reads a bounded answer.
//   { status, ok, headers, text }
// A caller's signal ends it early; its own deadline ends it too.
export async function request(url, { method = "GET", key = "", body, timeout = DEFAULT_TIMEOUT, signal, accept = "application/json", headers } = {}) {
  const own = new Headers(headers ?? {})
  if (key) own.set("Authorization", `Bearer ${key}`)
  own.set("Accept", accept)

  let payload
  if (body !== undefined) {
    payload = typeof body === "string" ? body : JSON.stringify(body)
    if (!own.has("Content-Type")) own.set("Content-Type", "application/json")
  }

  const signals = [AbortSignal.timeout(timeout)]
  if (signal) signals.push(signal)
  let res
  try {
    res = await fetch(url, {
      method,
      headers: own,
      body: payload,
      // a login page would answer 200 and read as the API: ask for the
      // redirect itself
      redirect: "manual",
      signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
    })
  } catch (err) {
    if (signal?.aborted) throw err
    const why = err?.name === "TimeoutError" ? `请求超时（${Math.round(timeout / 1000)} 秒）` : `连不上服务器（${redact(err?.message ?? err)}）`
    throw new HttpError(why, { status: 0 })
  }

  const text = await readLimited(res)
  return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: res.headers, text }
}
