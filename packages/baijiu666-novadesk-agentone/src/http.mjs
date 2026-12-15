import { AgentOneError, CODES } from "./errors.mjs"

export const JSON_HEADERS = Object.freeze({ "content-type": "application/json", accept: "application/json" })

export async function request(url, options = {}) {
  const {
    method = "GET",
    body,
    token,
    headers = {},
    timeout = 20_000,
    fetchImpl = globalThis.fetch,
    signal,
  } = options

  if (typeof fetchImpl !== "function") {
    throw new AgentOneError(CODES.NETWORK, "没有可用的 fetch 实现")
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error("timeout")), Math.max(1_000, timeout))
  const outer = signal
  const onAbort = () => controller.abort(outer?.reason ?? new Error("aborted"))
  if (outer) {
    if (outer.aborted) onAbort()
    else outer.addEventListener?.("abort", onAbort, { once: true })
  }

  let res
  let text
  try {
    res = await fetchImpl(url, {
      method,
      headers: {
        accept: JSON_HEADERS.accept,
        ...(body === undefined ? {} : { "content-type": JSON_HEADERS["content-type"] }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      signal: controller.signal,
    })
    text = await safeText(res)
  } catch (error) {
    if (outer?.aborted) throw error
    throw new AgentOneError(CODES.NETWORK, `请求 ${url} 失败：${errorText(error)}`, { cause: error })
  } finally {
    clearTimeout(timer)
    outer?.removeEventListener?.("abort", onAbort)
  }

  let json = null
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
  }
  return { status: res.status, ok: res.ok, json, text }
}

async function safeText(res) {
  try {
    return await res.text()
  } catch {
    return ""
  }
}

export function errorText(error) {
  const message = error?.message ?? String(error ?? "")
  const cause = error?.cause?.message
  return cause && !message.includes(cause) ? `${message} (${cause})` : message
}
