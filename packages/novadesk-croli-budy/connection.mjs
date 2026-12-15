import { createHash } from "node:crypto"

export function localConnection(input) {
  let address
  let key
  if (typeof input === "string") {
    const text = input.trim()
    if (text.startsWith("{")) return localConnection(JSON.parse(text))
    const parts = text.includes("|") ? text.split("|") : text.split(/\r?\n/)
    if (parts.length !== 2) throw new Error("请输入 地址 | Key、两行文本或 JSON")
    ;[address, key] = parts
  } else {
    address = input?.baseURL ?? input?.url
    key = input?.apiKey ?? input?.key
  }
  const url = new URL(String(address ?? "").trim())
  if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("只允许本机回环 HTTP/HTTPS 地址")
  }
  if (url.username || url.password || url.search || url.hash) throw new Error("地址不能携带账号、查询参数或片段")
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|models|responses)$/, "")
  const token = String(key ?? "").trim()
  if (!token || /[\r\n]/.test(token) || token.length > 4096) throw new Error("Key 为空或格式无效")
  return { baseURL: url.toString().replace(/\/$/, ""), token }
}

export async function checkConnection(proxy, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`${proxy.baseURL}/models`, {
      headers: { authorization: `Bearer ${proxy.token}` },
      signal: AbortSignal.timeout(6000),
      redirect: "error",
    })
    if (!response.ok) return null
    const payload = await response.json()
    const rows = Array.isArray(payload?.data) ? payload.data : []
    const ids = rows.map((row) => row?.id).filter((id) => typeof id === "string")
    if (!ids.some((id) => ["claude-opus-5.5", "gpt-6.1-sol", "DeepSeek-V4.1-Flash"].includes(id))) return null
    return ids
  } catch {
    return null
  }
}

export function manualAccount(proxy) {
  return {
    type: "success",
    access: proxy.token,
    refresh: "",
    expires: 0,
    uid: `local-${createHash("sha256").update(proxy.baseURL + "\n" + proxy.token).digest("hex").slice(0, 16)}`,
    metadata: { kind: "croli-local-manual", baseURL: proxy.baseURL },
  }
}
