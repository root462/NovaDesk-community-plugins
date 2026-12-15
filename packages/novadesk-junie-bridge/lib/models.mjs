import { INGRAZZIO_BASE, PROVIDER_ID, getDefaultCliVersion } from "./config.mjs"
import { httpFetch } from "./http.mjs"

export const MODELS_CACHE_TTL_MS = 10 * 60 * 1000

export const VENDOR_SPECS = Object.freeze({
  openai: Object.freeze({
    vendor: "openai",
    xLlmModel: "openai",
    listPath: "/v1/models",
    novadeskNpm: "@ai-sdk/openai",
    novadeskAlso: Object.freeze(["@ai-sdk/openai-compatible"]),
    novadeskApi: `${INGRAZZIO_BASE}/v1`,
    extraHeaders: Object.freeze({ "Openai-Version": "2020-11-07" }),
    paid: true,
  }),
  anthropic: Object.freeze({
    vendor: "anthropic",
    xLlmModel: "anthropic",
    listPath: "/v1/models",
    novadeskNpm: "@ai-sdk/anthropic",
    novadeskAlso: Object.freeze([]),
    novadeskApi: `${INGRAZZIO_BASE}/v1`,
    extraHeaders: Object.freeze({ "anthropic-version": "2023-06-01" }),
    paid: true,
  }),
  grok: Object.freeze({
    vendor: "grok",
    xLlmModel: "grok",
    listPath: "/v1/models",
    novadeskNpm: "@ai-sdk/openai",
    novadeskAlso: Object.freeze([]),
    novadeskApi: `${INGRAZZIO_BASE}/v1`,
    extraHeaders: Object.freeze({}),
    paid: true,
  }),
  google: Object.freeze({
    vendor: "google",
    xLlmModel: "google",
    listPath: "/llm/google/v1/models",
    novadeskNpm: "@ai-sdk/google",
    novadeskAlso: Object.freeze([]),
    novadeskApi: `${INGRAZZIO_BASE}/v1beta1/projects/~/locations/global/publishers/google`,
    extraHeaders: Object.freeze({}),
    paid: true,
  }),
  free: Object.freeze({
    vendor: "free",
    xLlmModel: "openai",
    wireModel: "gpt-6-luna",
    novadeskNpm: "@ai-sdk/openai",
    novadeskAlso: Object.freeze(["@ai-sdk/openai-compatible"]),
    novadeskApi: `${INGRAZZIO_BASE}/v1`,
    extraHeaders: Object.freeze({ "Openai-Version": "2020-11-07" }),
    paid: false,
  }),
})

const PAID_VENDORS = ["anthropic", "openai", "google", "grok"]

const E3 = ["low", "medium", "high"]
const E4 = ["low", "medium", "high", "xhigh"]
const E5 = ["low", "medium", "high", "xhigh", "max"]
const E6 = ["none", "low", "medium", "high", "xhigh", "max"]

export const MODEL_METADATA = Object.freeze({
  "junie-lite": { name: "Junie Lite (GPT-6 Luna · Free)", context: 262144, output: 16384, reasoning: true, efforts: E3, images: true, free: true },

  // Anthropic Claude 5.x / Fable / 4.x / 3.x
  "claude-fable-5.2": { name: "Claude Fable 5.2", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-fable-5-2": { name: "Claude Fable 5.2", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-fable-5.1": { name: "Claude Fable 5.1", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-fable-5-1": { name: "Claude Fable 5.1", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-fable-5": { name: "Claude Fable 5", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-opus-5-5": { name: "Claude Opus 5.5", context: 872000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-opus-5": { name: "Claude Opus 5", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-opus-4-8": { name: "Claude Opus 4.8", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-opus-4-6": { name: "Claude Opus 4.6", context: 200000, output: 64000, reasoning: true, efforts: ["low", "medium", "high", "max"], images: true },
  "claude-opus-4-5": { name: "Claude Opus 4.5", context: 200000, output: 64000, reasoning: true, efforts: E3, images: true },
  "claude-opus-4-1": { name: "Claude Opus 4.1", context: 200000, output: 32000, reasoning: true, efforts: E3, images: true },
  "claude-opus-4": { name: "Claude Opus 4", context: 200000, output: 32000, reasoning: true, efforts: E3, images: true },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", context: 872000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-sonnet-5": { name: "Claude Sonnet 5", context: 867000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-sonnet-4-6": { name: "Claude Sonnet 4.6", context: 931000, output: 64000, reasoning: true, efforts: ["low", "medium", "high", "max"], images: true },
  "claude-sonnet-4-5": { name: "Claude Sonnet 4.5", context: 200000, output: 64000, reasoning: true, efforts: E3, images: true },
  "claude-sonnet-4": { name: "Claude Sonnet 4", context: 200000, output: 64000, reasoning: true, efforts: E3, images: true },
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", context: 872000, output: 128000, reasoning: true, efforts: E5, images: true },
  "claude-haiku-4-5": { name: "Claude Haiku 4.5", context: 200000, output: 64000, reasoning: true, efforts: E3, images: true },
  "claude-3-7-sonnet": { name: "Claude 3.7 Sonnet", context: 200000, output: 64000, reasoning: true, efforts: E3, images: true },
  "claude-3-5-sonnet": { name: "Claude 3.5 Sonnet", context: 200000, output: 8192, reasoning: false, efforts: [], images: true },
  "claude-3-5-haiku": { name: "Claude 3.5 Haiku", context: 200000, output: 8192, reasoning: false, efforts: [], images: true },

  // OpenAI GPT-6.x / 5.x / 4.x / o-series
  "gpt-6.2-astra": { name: "GPT-6.2 Astra", context: 1050000, output: 128000, reasoning: true, efforts: E5, images: true },
  "gpt-6.2-sol": { name: "GPT-6.2 Sol", context: 1050000, output: 128000, reasoning: true, efforts: E5, images: true },
  "gpt-6.1-terra": { name: "GPT-6.1 Terra", context: 1050000, output: 128000, reasoning: true, efforts: E5, images: true },
  "gpt-6.1-sol": { name: "GPT-6.1 Sol", context: 1050000, output: 128000, reasoning: true, efforts: E5, images: true },
  "gpt-6-astra": { name: "GPT-6 Astra", context: 1050000, output: 128000, reasoning: true, efforts: E5, images: true },
  "gpt-6-sol": { name: "GPT-6 Sol", context: 1050000, output: 128000, reasoning: true, efforts: E6, images: true },
  "gpt-6-luna": { name: "GPT-6 Luna", context: 1050000, output: 128000, reasoning: true, efforts: E6, images: true },
  "gpt-5.6-sol": { name: "GPT-5.6 Sol", context: 1050000, output: 128000, reasoning: true, efforts: E6, images: true },
  "gpt-5.6-terra": { name: "GPT-5.6 Terra", context: 1050000, output: 128000, reasoning: true, efforts: E6, images: true },
  "gpt-5.6-luna": { name: "GPT-5.6 Luna", context: 1050000, output: 128000, reasoning: true, efforts: E6, images: true },
  "gpt-5.5": { name: "GPT-5.5", context: 1050000, output: 128000, reasoning: true, efforts: E4, images: true },
  "gpt-5.4": { name: "GPT-5.4", context: 1050000, output: 128000, reasoning: true, efforts: E4, images: true },
  "gpt-5.3-codex": { name: "GPT-5.3 Codex", context: 400000, output: 128000, reasoning: true, efforts: E4, images: true },
  "gpt-5.2": { name: "GPT-5.2", context: 400000, output: 128000, reasoning: true, efforts: E4, images: true },
  "gpt-5.1": { name: "GPT-5.1", context: 400000, output: 128000, reasoning: true, efforts: E4, images: true },
  "gpt-5": { name: "GPT-5", context: 400000, output: 128000, reasoning: true, efforts: E4, images: true },
  "gpt-5-mini": { name: "GPT-5 Mini", context: 400000, output: 128000, reasoning: true, efforts: E3, images: true },
  "gpt-5-nano": { name: "GPT-5 Nano", context: 400000, output: 128000, reasoning: true, efforts: E3, images: true },
  "gpt-4.1": { name: "GPT-4.1", context: 1047576, output: 32768, reasoning: false, efforts: [], images: true },
  "gpt-4.1-mini": { name: "GPT-4.1 Mini", context: 1047576, output: 32768, reasoning: false, efforts: [], images: true },
  "gpt-4.1-nano": { name: "GPT-4.1 Nano", context: 1047576, output: 32768, reasoning: false, efforts: [], images: true },
  "gpt-4o": { name: "GPT-4o", context: 128000, output: 16384, reasoning: false, efforts: [], images: true },
  "gpt-4o-mini": { name: "GPT-4o Mini", context: 128000, output: 16384, reasoning: false, efforts: [], images: true },
  "o3": { name: "o3", context: 200000, output: 100000, reasoning: true, efforts: E3, images: true },
  "o3-mini": { name: "o3 Mini", context: 200000, output: 100000, reasoning: true, efforts: E3, images: false },
  "o3-pro": { name: "o3 Pro", context: 200000, output: 100000, reasoning: true, efforts: E3, images: true },
  "o4-mini": { name: "o4 Mini", context: 200000, output: 100000, reasoning: true, efforts: E3, images: true },

  // Google Gemini 4 / 3.x / 2.5
  "gemini-4-carbon": { name: "Gemini 4 Carbon", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-4-argon": { name: "Gemini 4 Argon", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-4-neon": { name: "Gemini 4 Neon", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-4-hydrogen": { name: "Gemini 4 Hydrogen", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-3.8-flash": { name: "Gemini 3.8 Flash", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-3.7-flash": { name: "Gemini 3.7 Flash", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-3.5-pro": { name: "Gemini 3.5 Pro", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-3.5-flash": { name: "Gemini 3.5 Flash", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-2.5-pro": { name: "Gemini 2.5 Pro", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },
  "gemini-2.5-flash": { name: "Gemini 2.5 Flash", context: 1048576, output: 65536, reasoning: true, efforts: E3, images: true },

  // xAI Grok 4.x / 3.x
  "grok-4.7": { name: "Grok 4.7", context: 500000, output: 63356, reasoning: true, efforts: E4, images: true },
  "grok-4.6": { name: "Grok 4.6", context: 200000, output: 63356, reasoning: true, efforts: E4, images: true },
  "grok-4": { name: "Grok 4", context: 256000, output: 63356, reasoning: true, efforts: E3, images: true },
  "grok-4-fast": { name: "Grok 4 Fast", context: 2000000, output: 63356, reasoning: true, efforts: E3, images: true },
  "grok-3": { name: "Grok 3", context: 131072, output: 32768, reasoning: false, efforts: [], images: false },
  "grok-3-mini": { name: "Grok 3 Mini", context: 131072, output: 32768, reasoning: true, efforts: E3, images: false },
})

const EXCLUDED_MODEL_RE =
  /^(?:text-embedding-|embedding-|gemini-embedding|whisper-|tts-|dall-e|gpt-image|sora|imagen-|veo-|omni-moderation|text-moderation)|transcribe|-tts$/i

export function isExcludedModelId(id) {
  const clean = normalizeModelId(id)
  if (!clean) return true
  return EXCLUDED_MODEL_RE.test(clean)
}

export function stripProviderPrefix(modelId) {
  return String(modelId ?? "").trim().replace(/^junie\//i, "")
}

export function normalizeModelId(rawId) {
  return stripProviderPrefix(rawId).replace(/^models\//i, "").replace(/\[\d+[km]\]$/i, "").trim()
}

function prettyNameFromId(id) {
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase()
      if (lower === "gpt") return "GPT"
      if (lower === "o1" || lower === "o3" || lower === "o4") return lower
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(" ")
}

function lookupMetadata(id, vendor, extra = {}) {
  if (Object.hasOwn(MODEL_METADATA, id)) {
    return MODEL_METADATA[id]
  }
  const strippedDate = id.replace(/-\d{8}$/, "").replace(/-\d{4}-\d{2}-\d{2}$/, "")
  if (strippedDate !== id && Object.hasOwn(MODEL_METADATA, strippedDate)) {
    return { ...MODEL_METADATA[strippedDate], name: `${MODEL_METADATA[strippedDate].name} (${id.slice(strippedDate.length + 1)})` }
  }

  for (const [key, meta] of Object.entries(MODEL_METADATA)) {
    if (key !== "junie-lite" && id.startsWith(`${key}-`)) {
      return { ...meta, name: extra.displayName || prettyNameFromId(id) }
    }
  }

  const familyDefaults = {
    anthropic: { context: 200000, output: 64000, reasoning: true, efforts: E3, images: true },
    openai: { context: 400000, output: 128000, reasoning: /^gpt-[56]|^o[134]/i.test(id), efforts: /^gpt-[56]|^o[134]/i.test(id) ? E3 : [], images: true },
    google: { context: 1048576, output: 65536, reasoning: /gemini-(?:2\.5|3|4)/i.test(id), efforts: /gemini-(?:2\.5|3|4)/i.test(id) ? E3 : [], images: true },
    grok: { context: 256000, output: 63356, reasoning: /grok-[45]|mini/i.test(id), efforts: /grok-[45]|mini/i.test(id) ? E3 : [], images: /grok-[45]/i.test(id) },
    free: { context: 262144, output: 16384, reasoning: true, efforts: E3, images: true, free: true },
  }

  const base = familyDefaults[vendor] ?? familyDefaults.openai
  return {
    name: extra.displayName || prettyNameFromId(id),
    context: extra.inputTokenLimit || base.context,
    output: extra.outputTokenLimit || base.output,
    reasoning: base.reasoning,
    efforts: base.efforts,
    images: base.images,
    free: Boolean(base.free),
  }
}

const discoveredVendorById = new Map()
const modelListCache = new Map()

export function clearModelCache() {
  modelListCache.clear()
  discoveredVendorById.clear()
}

export function classifyModel(modelId) {
  const id = normalizeModelId(modelId)
  if (!id || id === "junie-lite") {
    const spec = VENDOR_SPECS.free
    return { id: "junie-lite", wireModel: spec.wireModel, vendor: "free", spec }
  }

  const lower = id.toLowerCase()
  let vendor
  if (lower.startsWith("claude-")) vendor = "anthropic"
  else if (lower.startsWith("gemini-") || lower.startsWith("gemma-")) vendor = "google"
  else if (lower.startsWith("grok-")) vendor = "grok"
  else if (/^(?:gpt-|o[134](?:-|$)|chatgpt-|codex-)/.test(lower)) vendor = "openai"
  else vendor = discoveredVendorById.get(id) ?? "openai"

  const spec = VENDOR_SPECS[vendor] ?? VENDOR_SPECS.openai
  return { id, wireModel: spec.wireModel ?? id, vendor: spec.vendor, spec }
}

export const resolveModelRoute = classifyModel

function makeDescriptor(id, vendor, extra = {}) {
  const spec = VENDOR_SPECS[vendor] ?? VENDOR_SPECS.openai
  const meta = lookupMetadata(id, vendor, extra)
  const ownedBy =
    vendor === "anthropic"
      ? "anthropic"
      : vendor === "google"
        ? "google"
        : vendor === "grok"
          ? "xai"
          : vendor === "free"
            ? "jetbrains"
            : "openai"

  return {
    id,
    name: meta.name,
    vendor: spec.vendor,
    wireModel: spec.wireModel ?? id,
    spec,
    context: meta.context,
    output: meta.output,
    reasoning: Boolean(meta.reasoning),
    efforts: Array.isArray(meta.efforts) ? [...meta.efforts] : [],
    images: Boolean(meta.images),
    free: vendor === "free" || Boolean(meta.free),
    ownedBy,
  }
}

const BASELINE_IDS = [
  ["claude-opus-5-5", "anthropic"],
  ["claude-sonnet-5-5", "anthropic"],
  ["claude-haiku-5-5", "anthropic"],
  ["claude-sonnet-4-6", "anthropic"],
  ["claude-haiku-4-5", "anthropic"],
  ["gpt-6.1-terra", "openai"],
  ["gpt-6.1-sol", "openai"],
  ["gpt-6-luna", "openai"],
  ["gpt-5.4", "openai"],
  ["gpt-4.1", "openai"],
  ["gemini-4-carbon", "google"],
  ["gemini-3.8-flash", "google"],
  ["gemini-2.5-pro", "google"],
  ["grok-4.7", "grok"],
  ["grok-4.6", "grok"],
]

export function getBaselineDescriptors({ includeFree = true } = {}) {
  const list = BASELINE_IDS.map(([id, vendor]) => makeDescriptor(id, vendor))
  if (includeFree) list.push(makeDescriptor("junie-lite", "free"))
  return list
}

function buildDiscoveryHeaders(token, spec, cliVersion) {
  return {
    Authorization: `Bearer ${token}`,
    "X-LLM-Model": spec.xLlmModel,
    "X-Keep-Path": "true",
    "X-Accept-Release-License": "true",
    "X-Accept-EAP-License": "true",
    "Grazie-Agent": cliVersion.grazieAgent,
    "X-Client-Feature-Id": "junie",
    "User-Agent": cliVersion.userAgent,
    Accept: "application/json",
    ...spec.extraHeaders,
  }
}

async function fetchVendorModels(vendor, token, { proxy, cliVersion }) {
  const spec = VENDOR_SPECS[vendor]
  const res = await httpFetch(
    `${INGRAZZIO_BASE}${spec.listPath}`,
    { method: "GET", headers: buildDiscoveryHeaders(token, spec, cliVersion) },
    { proxy },
  )
  if (!res.ok) {
    const err = new Error(`Model discovery failed for ${vendor} (${res.status})`)
    err.status = res.status
    throw err
  }
  const json = await res.json()

  if (vendor === "google") {
    const rows = Array.isArray(json?.models) ? json.models : Array.isArray(json?.data) ? json.data : []
    const out = []
    for (const row of rows) {
      const methods = row?.supportedGenerationMethods
      if (Array.isArray(methods) && methods.length > 0 && !methods.includes("generateContent")) {
        continue
      }
      const rawId = row?.name ?? row?.id ?? ""
      const id = normalizeModelId(rawId)
      if (!id || isExcludedModelId(id)) continue
      out.push(
        makeDescriptor(id, "google", {
          displayName: row?.displayName,
          inputTokenLimit: typeof row?.inputTokenLimit === "number" ? row.inputTokenLimit : undefined,
          outputTokenLimit: typeof row?.outputTokenLimit === "number" ? row.outputTokenLimit : undefined,
        }),
      )
    }
    return out
  }

  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : []
  const out = []
  for (const row of rows) {
    const rawId = typeof row === "string" ? row : (row?.id ?? row?.name ?? "")
    const id = normalizeModelId(rawId)
    if (!id || isExcludedModelId(id)) continue
    out.push(
      makeDescriptor(id, vendor, {
        displayName: row?.display_name ?? row?.displayName,
      }),
    )
  }
  return out
}

const FLAGSHIP_PRIORITY = [
  "claude-opus-5-5",
  "claude-fable-5-2",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-fable-5-1",
  "claude-opus-5",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
  "gpt-6.2-sol",
  "gpt-6.2-astra",
  "gpt-6.1-terra",
  "gpt-6.1-sol",
  "gpt-6-sol",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-5.6-terra",
  "gpt-5.3-codex",
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-4-argon",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "grok-4.7",
  "junie-lite",
  "grok-4.6",
]

const FLAGSHIP_RANK = new Map(FLAGSHIP_PRIORITY.map((id, idx) => [id, idx]))

function sortByFlagshipPriority(models) {
  return models
    .map((m, idx) => ({ m, idx, rank: FLAGSHIP_RANK.has(m.id) ? FLAGSHIP_RANK.get(m.id) : 1000 + idx }))
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.m)
}

export async function discoverModels(
  token,
  { proxy, cliVersion, includeFree = true, force = false, cacheKey = "default", throwOnAllAuthErrors = false } = {},
) {
  const key = `${cacheKey}:${includeFree ? "1" : "0"}`
  if (!force) {
    const cached = modelListCache.get(key)
    if (cached && Date.now() - cached.fetchedAt < MODELS_CACHE_TTL_MS) {
      return cached.models
    }
  }

  if (!token) {
    return getBaselineDescriptors({ includeFree })
  }

  const ver = cliVersion ?? getDefaultCliVersion()
  const settled = await Promise.allSettled(
    PAID_VENDORS.map((vendor) => fetchVendorModels(vendor, token, { proxy, cliVersion: ver })),
  )

  const seen = new Set()
  const merged = []
  let authErrors = 0
  let successes = 0

  for (let i = 0; i < settled.length; i++) {
    const res = settled[i]
    if (res.status === "fulfilled") {
      successes++
      for (const desc of res.value) {
        if (seen.has(desc.id)) continue
        seen.add(desc.id)
        discoveredVendorById.set(desc.id, desc.vendor)
        merged.push(desc)
      }
    } else if (res.reason?.status === 401) {
      authErrors++
    }
  }

  if (successes === 0) {
    if (throwOnAllAuthErrors && authErrors === PAID_VENDORS.length) {
      const err = new Error("Junie model discovery unauthorized (401)")
      err.status = 401
      throw err
    }
    return getBaselineDescriptors({ includeFree })
  }

  if (includeFree && !seen.has("junie-lite")) {
    merged.push(makeDescriptor("junie-lite", "free"))
  }

  const ordered = sortByFlagshipPriority(merged)
  modelListCache.set(key, { fetchedAt: Date.now(), models: ordered })
  return ordered
}

function variantFor(npm, effort) {
  if (npm === "@ai-sdk/anthropic") return { effort }
  if (npm === "@ai-sdk/google") return { thinkingConfig: { includeThoughts: true, thinkingLevel: effort } }
  return { reasoningEffort: effort }
}

export function toNovaDeskModelsMap(descriptors, { providerId = PROVIDER_ID } = {}) {
  const out = {}
  for (const d of descriptors) {
    const variants = Object.fromEntries((d.efforts ?? []).map((e) => [e, variantFor(d.spec.novadeskNpm, e)]))
    out[d.id] = {
      id: d.id,
      providerID: providerId,
      name: d.name,
      provider: { npm: d.spec.novadeskNpm, api: d.spec.novadeskApi },
      api: { id: d.id, url: d.spec.novadeskApi, npm: d.spec.novadeskNpm },
      also: [...(d.spec.novadeskAlso ?? [])],
      status: "active",
      headers: {},
      options: {},
      cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
      limit: { context: d.context, output: d.output },
      capabilities: {
        temperature: d.vendor !== "openai" && d.vendor !== "free",
        reasoning: Boolean(d.reasoning),
        attachment: Boolean(d.images),
        toolcall: true,
        input: { text: true, image: Boolean(d.images), audio: false, video: false, pdf: false },
        output: { text: true, image: false, audio: false, video: false, pdf: false },
        interleaved: false,
      },
      tool_call: true,
      reasoning: Boolean(d.reasoning),
      attachment: Boolean(d.images),
      modalities: { input: d.images ? ["text", "image"] : ["text"], output: ["text"] },
      release_date: "",
      variants,
      free: Boolean(d.free),
    }
  }
  return out
}

export function toOpenAIModelsList(descriptors) {
  return {
    object: "list",
    data: descriptors.map((d) => ({
      id: d.id,
      object: "model",
      created: 0,
      owned_by: d.ownedBy,
      vendor: d.vendor,
      free: Boolean(d.free),
    })),
  }
}
