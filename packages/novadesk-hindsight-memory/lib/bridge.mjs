// 读 novadesk 通过 Agent 机制写下的桥接文件。
// novadesk 在 Agents 页给这个 Agent 选模型/连接时，把它写进 bridge.json：
//   { "schema": 1, "model": "<provider>/<model>", "gateway": { "url": ".../v1", "key": "..." } }
// 断开时 novadesk 会把 novadesk 写进去的键清掉（文件空了），这里就当"未连接"。
export const BRIDGE_SCHEMA = 1

const trim = (v) => (typeof v === "string" ? v.trim() : "")

export function normalizeGatewayUrl(value) {
  const url = trim(value)
  return url === "" ? "" : url.replace(/\/+$/, "")
}

export function parseBridge(file) {
  if (!file || typeof file !== "object" || Array.isArray(file)) return null

  const gateway =
    file.gateway && typeof file.gateway === "object" && !Array.isArray(file.gateway) ? file.gateway : {}
  const gatewayUrl = normalizeGatewayUrl(gateway.url ?? file["gateway.url"])
  const gatewayKey = trim(gateway.key ?? file["gateway.key"])
  const model = trim(typeof file.model === "string" ? file.model : file.model?.id)

  // 兼容只用 models 列表的形态（novadesk 不给单模型键时）
  const models = Array.isArray(file.models)
    ? file.models
        .map((m) => trim(typeof m === "string" ? m : m?.id))
        .filter(Boolean)
    : []

  return {
    schema: Number.isInteger(file.schema) ? file.schema : null,
    model: model || models[0] || "",
    models,
    gatewayUrl,
    gatewayKey,
  }
}

export function validateBridge(bridge) {
  if (!bridge) return "桥接文件里没有 novadesk 的模型选择"
  if (bridge.model === "") return "还没在 novadesk 里给 hindsight 选模型"
  if (bridge.gatewayUrl === "") return "桥接文件里没有网关地址"
  let parsed
  try {
    parsed = new URL(bridge.gatewayUrl)
  } catch {
    return `网关地址不合法：${bridge.gatewayUrl}`
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return `网关地址必须是 http/https：${bridge.gatewayUrl}`
  if (bridge.gatewayKey === "") return "桥接文件里没有网关密钥"
  return null
}

/** 把宿主机上看到的网关地址换成容器里能访问的地址。 */
export function containerGatewayUrl(hostUrl, containerHost = "host.docker.internal") {
  const url = normalizeGatewayUrl(hostUrl)
  if (url === "") return ""
  try {
    const parsed = new URL(url)
    const host = parsed.hostname
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") {
      parsed.hostname = containerHost
    }
    return parsed.toString().replace(/\/+$/, "")
  } catch {
    return ""
  }
}
