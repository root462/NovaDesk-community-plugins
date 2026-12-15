import { GATEWAY_BASE, SDK, USER_AGENT } from "./manifest.mjs"

const CONTEXT_WINDOW = 1_000_000
const OUTPUT_LIMIT = 32_768
const CATALOG_TTL_MS = 10 * 60_000
const CATALOG_FAILURE_TTL_MS = 60_000

export const SHIPPED_MODELS = Object.freeze([
  { id: "auto", name: "Auto", rate: 0.1, vision: false, textOnly: true },
  { id: "deepseek-flash", name: "DeepSeek-v4.1-flash", rate: 0.1, vision: false, textOnly: true },
  { id: "deepseek-v4-pro", name: "DeepSeek-v4-pro", rate: 0.3, vision: false, textOnly: true, reasoning: true },
  { id: "gemini-3.8-flash", name: "Gemini-3.8-flash", rate: 0.25, vision: true },
  { id: "gemini-3.1-pro-preview", name: "Gemini-3.1-pro", rate: 0.8, vision: true },
  { id: "gemini-4-hydrogen", name: "Gemini-4-hydrogen", rate: 0.6, vision: true, disabled: true, disabledReason: "需要 Pro 订阅" },
  { id: "gemini-4-argon", name: "Gemini-4-argon", rate: 0.8, vision: true, disabled: true, disabledReason: "需要 Pro 订阅" },
  { id: "gemini-4-neon", name: "Gemini-4-neon", rate: 1, vision: true },
  { id: "gemini-4-carbon", name: "Gemini-4-carbon", rate: 1.5, vision: true },
  { id: "gpt-6.2-sol", name: "GPT-6.2-sol", rate: 0.8, vision: true, reasoning: true },
  { id: "gpt-6.1-sol", name: "GPT-6.1-sol", rate: 0.8, vision: true, reasoning: true },
  { id: "gpt-6.2-astra", name: "GPT-6.2-astra", rate: 3.2, vision: true, reasoning: true },
  { id: "gpt-6-astra", name: "GPT-6-astra", rate: 4, vision: true, reasoning: true, disabled: true, disabledReason: "需要 Pro 订阅" },
  { id: "claude-fable-5", name: "Claude-fable-5", rate: 4, vision: true },
  { id: "claude-opus-5-5", name: "Claude-opus-5.5", rate: 1.6, vision: true },
  { id: "claude-sonnet-5-5", name: "Claude-sonnet-5.5", rate: 0.8, vision: true, disabled: true, disabledReason: "需要 Pro 订阅" },
  { id: "claude-opus-4-6", name: "Claude-opus-4.6", rate: 2, vision: true },
  { id: "kimi-k3", name: "Kimi-k3", rate: 1, vision: true },
  { id: "doubao-seed-evolving", name: "Doubao-Seed-Evolving", rate: 1, vision: true },
  { id: "grok-4.6", name: "Grok-4.6", rate: 0.7, vision: true },
  { id: "grok-4.7", name: "Grok-4.7", rate: 0.7, vision: true },
])

const MODEL_ALIASES = new Map([
  ["lite", "auto"],
  ["default", "auto"],
  ["deepseek-v4.1-flash", "deepseek-flash"],
  ["deepseek-v4-flash", "deepseek-flash"],
  ["claude-sonnet-5.5", "claude-sonnet-5-5"],
  ["claude-opus-5.5", "claude-opus-5-5"],
  ["claude-opus-4.6", "claude-opus-4-6"],
  ["gemini-3.1-pro", "gemini-3.1-pro-preview"],
])

const canonicalIds = new Map(SHIPPED_MODELS.map((model) => [model.id.toLowerCase(), model.id]))

export function resolveModelId(raw) {
  const key = String(raw ?? "").trim()
  if (!key) return "auto"
  const canonical = canonicalIds.get(key.toLowerCase())
  if (canonical) return canonical
  return MODEL_ALIASES.get(key.toLowerCase()) ?? key
}

function modelEntryOf(spec) {
  const vision = spec.vision === true
  const reasoning = spec.reasoning === true
  const rate = Number(spec.rate)
  return {
    id: spec.id,
    name: spec.name || spec.id,
    ...(Number.isFinite(rate) && rate > 0 ? { rate } : {}),
    reasoning,
    status: "active",
    ...(spec.disabled === true ? { disabled: true } : {}),
    attachment: vision,
    tool_call: true,
    limit: {
      context: Number(spec.context) > 0 ? Math.trunc(spec.context) : CONTEXT_WINDOW,
      output: Number(spec.output) > 0 ? Math.trunc(spec.output) : OUTPUT_LIMIT,
    },
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    modalities: {
      input: vision ? ["text", "image"] : ["text"],
      output: ["text"],
    },
    api: { id: spec.id, url: GATEWAY_BASE, npm: SDK },
    capabilities: {
      temperature: true,
      reasoning,
      attachment: vision,
      toolcall: true,
      interleaved: false,
      input: { text: true, image: vision, audio: false, video: false, pdf: false },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
    },
  }
}

export function shippedModelTable() {
  const table = {}
  for (const spec of SHIPPED_MODELS) table[spec.id] = modelEntryOf(spec)
  return table
}

const shippedById = new Map(SHIPPED_MODELS.map((spec) => [spec.id, spec]))

export function catalogTableOf(upstreamIds) {
  const table = {}
  const ordered = [...new Set(upstreamIds.map(String))]
  for (const spec of SHIPPED_MODELS) {
    if (!ordered.includes(spec.id)) ordered.push(spec.id)
  }
  for (const id of ordered) {
    const spec = shippedById.get(id) ?? { id, name: id, vision: false }
    table[id] = modelEntryOf(spec)
  }
  return table
}

let cachedCatalog = { table: null, at: 0, reason: "", failed: false }
let inflightCatalog = null

export function resetCatalogCache() {
  cachedCatalog = { table: null, at: 0, reason: "", failed: false }
  inflightCatalog = null
}

export function cachedModelTable({ now = Date.now() } = {}) {
  const state = cachedCatalog
  if (!state.table) return shippedModelTable()
  const ttl = state.failed ? CATALOG_FAILURE_TTL_MS : CATALOG_TTL_MS
  if (now - state.at > ttl) return shippedModelTable()
  return { ...state.table }
}

async function requestUpstreamModelIds({ fetchImpl = fetch, authorization, apiKey, signal } = {}) {
  const credential = authorization || (apiKey ? `Bearer ${apiKey}` : "")
  if (!credential) throw new Error("没有可用的 Floatboat 凭据，无法读取上游模型目录")
  const response = await fetchImpl(`${GATEWAY_BASE}/models`, {
    method: "GET",
    headers: { accept: "application/json", authorization: credential, "user-agent": USER_AGENT },
    ...(signal ? { signal } : {}),
  })
  const text = await response.text().catch(() => "")
  if (!response.ok) {
    const detail = text.trim().slice(0, 200)
    throw new Error(`上游模型目录不可用：HTTP ${response.status}${detail ? ` ${detail}` : ""}`)
  }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw new Error("上游模型目录返回的不是 JSON")
  }
  const data = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []
  const ids = []
  for (const item of data) {
    const id = String(item?.id ?? "").trim()
    if (id && !ids.includes(id)) ids.push(id)
  }
  if (ids.length === 0) throw new Error("上游模型目录为空")
  return ids
}

export async function loadModelTable({ fetchImpl = fetch, authorization, apiKey, signal, now = Date.now() } = {}) {
  const state = cachedCatalog
  const ttl = state.failed ? CATALOG_FAILURE_TTL_MS : CATALOG_TTL_MS
  if (state.table && now - state.at <= ttl) {
    return { table: { ...state.table }, reason: state.reason, fellBack: state.failed }
  }
  if (inflightCatalog) return inflightCatalog

  const task = (async () => {
    try {
      const ids = await requestUpstreamModelIds({ fetchImpl, authorization, apiKey, signal })
      const table = catalogTableOf(ids)
      cachedCatalog = { table, at: now, reason: "", failed: false }
      return { table: { ...table }, reason: "", fellBack: false }
    } catch (error) {
      const reason = String(error?.message ?? error)
      const table = shippedModelTable()
      cachedCatalog = { table, at: now, reason, failed: true }
      return { table, reason, fellBack: true }
    } finally {
      inflightCatalog = null
    }
  })()
  inflightCatalog = task
  return task
}

export function disabledModelIds() {
  return new Set(SHIPPED_MODELS.filter((spec) => spec.disabled === true).map((spec) => spec.id))
}
