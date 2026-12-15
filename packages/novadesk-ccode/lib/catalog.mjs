// GET /v1/models 目录条目 → novadesk/OpenCode Model 的映射。纯函数，便于单测。
//
// 2026-11-28 free key 实测目录形状（带头时返回 12 条）：
// {
//   id: "glm-5.3", display_name: "GLM 5.3", owned_by: "gateway",
//   context_window: 1048576, max_output_tokens: 943718,
//   pricing: { input: 1.4, output: 4.4, reasoning: 4.4, cache_read: 0.26, cache_write: null, long_context: null },
//   capabilities: { reasoning: { modes: ["none","effort"], efforts: ["low","max"], default: null } } | null
// }
//
// 目录里的 `-free` 孪生模型（glm-5.3-free 等）与正名同价、外部调用同样消耗 $10 月池，
// 上游还会额外注入系统 prompt——没有外部收益，插件只保留正名条目。

// 官方限流（GET /key 实测）：30 RPM / 并发 4（free）～8（文档付费口径）。取保守值 4。
export const MAX_CONCURRENCY = 4

export const FALLBACK_MODELS = {
  "glm-5.3": {
    name: "GLM 5.3",
    limit: { context: 1048576, output: 943718 },
    reasoning: true,
    tool_call: true,
    variants: { none: {}, low: {}, max: {} },
    cost: { input: 1.4, output: 4.4, cache_read: 0.26 },
  },
  "glm-5.3-flash": {
    name: "GLM 5.3 Flash",
    limit: { context: 1048576, output: 943717 },
    tool_call: true,
    cost: { input: 0.15, output: 0.5, cache_read: 0.03 },
  },
  "kimi-k3.1-pro": {
    name: "Kimi K3.1 Pro",
    limit: { context: 1048576, output: 943718 },
    reasoning: true,
    tool_call: true,
    variants: { none: {}, low: {}, medium: {}, high: {} },
    cost: { input: 2, output: 10, cache_read: 0.2 },
  },
  "deepseek-v4.1-flash": {
    name: "DeepSeek V4.1 Flash",
    limit: { context: 1048576, output: 943718 },
    tool_call: true,
    cost: { input: 0.15, output: 0.6, cache_read: 0.003 },
  },
  "qwen-4-max": {
    name: "Qwen 4 Max",
    limit: { context: 1000000, output: 943718 },
    reasoning: true,
    tool_call: true,
    cost: { input: 1.5, output: 4.5, cache_read: 0.075 },
  },
  "qwen-3.8-max": {
    name: "Qwen 3.8 Max",
    limit: { context: 1000000, output: 943718 },
    tool_call: true,
    cost: { input: 2, output: 6, cache_read: 0.2 },
  },
}

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// pricing 单位是每百万 token 的美元价（文档口径），novadesk cost 同口径，直接取数。
export function entryToModel(entry, base) {
  const caps = entry?.capabilities ?? {}
  const reasoningCap = caps.reasoning ?? null

  const model = {
    ...(base ?? {}),
    id: entry.id,
    name: entry.display_name ?? entry.name ?? entry.id,
    limit: {
      context: num(entry?.context_window) || base?.limit?.context || 131072,
      output: num(entry?.max_output_tokens) || base?.limit?.output || 16384,
    },
    tool_call: base?.tool_call ?? true,
  }

  // reasoning：capabilities.reasoning 有 efforts/modes 即视为可推理；条目能力缺省时沿用 base
  if (reasoningCap && Array.isArray(reasoningCap.efforts) && reasoningCap.efforts.length) {
    model.reasoning = true
    const variants = {}
    for (const effort of reasoningCap.efforts) variants[effort] = { reasoningEffort: effort }
    if (reasoningCap.modes?.includes("none")) variants.none = {}
    if (Object.keys(variants).length) model.variants = variants
  } else if (reasoningCap == null && base?.reasoning == null) {
    delete model.reasoning
  } else {
    model.reasoning = base?.reasoning ?? false
  }

  const pricing = entry?.pricing
  if (pricing && num(pricing.input) != null) {
    const cost = {}
    const input = num(pricing.input)
    const output = num(pricing.output)
    const cacheRead = num(pricing.cache_read)
    if (input != null) cost.input = input
    if (output != null) cost.output = output
    if (cacheRead != null) cost.cache_read = cacheRead
    if (Object.keys(cost).length) model.cost = cost
    else delete model.cost
  }

  return model
}

// -free 孪生与正名同价同能力，外部调用无收益；只留正名条目。
export function isChatModel(entry) {
  return typeof entry?.id === "string" && !entry.id.endsWith("-free")
}

// 整个 /v1/models 响应 → { id: Model }。空目录视为异常，由调用方兜底回静态表。
export function catalogToModels(payload, providerModels = {}) {
  const list = Array.isArray(payload?.data) ? payload.data : []
  const out = {}
  for (const entry of list) {
    if (entry?.id && isChatModel(entry)) out[entry.id] = entryToModel(entry, providerModels[entry.id])
  }
  if (!Object.keys(out).length) throw new Error("catalog has no chat models")
  return out
}
