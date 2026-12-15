// NovaDesk Agent 插件：将 Reeve 接入 NovaDesk 本地网关。
// 注意：NovaDesk 在受限的 moejs 沙箱中运行此文件，禁止导入 Node 内置模块或第三方包。

/**
 * 将 NovaDesk 的每 token 美元价格（十进制字符串）换算为 Reeve 使用的每百万 token 美元价格。
 * @param {string | number | undefined | null} perToken
 * @returns {number | undefined}
 */
function toPricePerMillion(perToken) {
  if (perToken == null || perToken === "") return undefined
  const value = Number(perToken)
  if (!Number.isFinite(value) || value < 0) return undefined
  return Math.round(value * 1_000_000 * 1e6) / 1e6
}

/**
 * 规范化单个模型的上下文窗口与最大输出 token 数，满足 Reeve 后端校验边界。
 * @param {any} model
 */
function normalizeLimits(model) {
  const rawContext = Number(model?.context)
  const contextWindow =
    Number.isFinite(rawContext) && rawContext >= 2048 && rawContext <= 4_000_000
      ? Math.floor(rawContext)
      : 256_000

  const rawOutput = Number(model?.output)
  let maxOutputTokens =
    Number.isFinite(rawOutput) && rawOutput >= 1 && rawOutput <= 1_000_000
      ? Math.floor(rawOutput)
      : 128_000

  if (maxOutputTokens >= contextWindow) {
    maxOutputTokens = Math.max(1, Math.floor(contextWindow / 2))
  }

  return { contextWindow, maxOutputTokens }
}

export const agent = {
  id: "reeve",
  name: "Reeve",
  bin: "reeve",
  dir: "~/.config/reeve",
  config: "~/.config/reeve/models.json",
  format: "json",
  model: "defaultModel",
  merge: ["models"],
  ua: ["reeve"],
  icon: "https://raw.githubusercontent.com/MokitaStark/reeve-releases/main/assets/logo/reeve-mark-512.png",
  notice: "Reeve 会自动读取新配置，下一次对话将使用所选模型。",
}

/**
 * 列出 Reeve 自身已写入本地配置文件的模型，供用户在 NovaDesk 选择器中切回原模型。
 * @param {{ config?: any }} input
 */
export function own({ config } = {}) {
  const entries = config?.models && typeof config.models === "object" ? Object.values(config.models) : []
  return entries
    .filter((m) => m && m.source === "reeve" && typeof m.id === "string" && m.id)
    .map((m) => ({
      value: m.id,
      model: m.model || m.name || m.id,
      direct: m.vendor || m.provider || "Reeve",
    }))
}

const FORBIDDEN_MODEL_KEYS = new Set(["__proto__", "constructor", "prototype"])

/**
 * 生成写入 ~/.config/reeve/models.json 的网关地址、密钥与模型列表。
 * @param {{ gateway: { url: string, v1: string, key: string }, model?: any, models?: any[] }} input
 */
export function connect({ gateway, models = [] } = {}) {
  const baseUrl = typeof gateway?.v1 === "string" ? gateway.v1.trim() : ""
  if (!baseUrl || !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(baseUrl)) {
    throw new Error("gateway.v1 必须是有效的 http:// 或 https:// 地址")
  }
  const apiKey = typeof gateway?.key === "string" ? gateway.key : ""
  const mergedModels = Object.create(null)
  const list = Array.isArray(models) ? models : []
  for (const item of list) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) continue
    const id = item.id.trim()
    if (FORBIDDEN_MODEL_KEYS.has(id)) continue
    const { contextWindow, maxOutputTokens } = normalizeLimits(item)
    const entry = {
      id,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : id,
      provider: "openai-compatible",
      contextWindow,
      maxOutputTokens,
    }
    const inputPrice = toPricePerMillion(item.pricing?.prompt)
    const outputPrice = toPricePerMillion(item.pricing?.completion)
    const cacheReadPrice = toPricePerMillion(item.pricing?.input_cache_read)
    const cacheWritePrice = toPricePerMillion(item.pricing?.input_cache_write)
    if (inputPrice !== undefined) entry.inputPrice = inputPrice
    if (outputPrice !== undefined) entry.outputPrice = outputPrice
    if (cacheReadPrice !== undefined) entry.cacheReadPrice = cacheReadPrice
    if (cacheWritePrice !== undefined) entry.cacheWritePrice = cacheWritePrice
    mergedModels[id] = entry
  }

  return {
    gateway: { baseUrl, apiKey },
    models: { ...mergedModels },
  }
}
