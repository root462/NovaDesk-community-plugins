import { API_BASE_URL, CHAT_SDK, PROVIDER_ID, authHeaders, fetchJson, isRecord, nonEmptyString } from "./http.mjs"

const specs = {
  "gpt-6.1-sol": { name: "GPT-6.1 Sol", limit: { context: 1_050_000, output: 128_000 } },
  "gpt-6-astra": { name: "GPT-6 Astra", limit: { context: 1_050_000, output: 128_000 } },
}
const variants = Object.fromEntries(["low", "medium", "high", "xhigh"].map((level) => [level, { reasoningEffort: level }]))
export const DEFAULT_MODELS = Object.fromEntries(Object.entries(specs).map(([id, spec]) => [id, {
  name: spec.name, limit: spec.limit, reasoning: true, tool_call: true, attachment: true, temperature: false,
  modalities: { input: ["text", "image"], output: ["text"] }, variants,
}]))

export function buildModelEntry(id, { baseUrl = API_BASE_URL, providerID = PROVIDER_ID } = {}) {
  const spec = DEFAULT_MODELS[id]
  const capabilities = spec
    ? { reasoning: true, toolcall: true, input: { text: true, image: true }, output: { text: true }, temperature: false, attachment: true }
    : { reasoning: false, toolcall: true, input: { text: true }, output: { text: true } }
  return {
    id, providerID, name: spec?.name || id, api: { id, url: baseUrl, npm: CHAT_SDK },
    capabilities, limit: spec?.limit || { context: 128_000, output: 32_768 }, cost: { input: 0, output: 0 },
    status: "active", variants: spec?.variants || {}, headers: {}, options: {},
  }
}

export async function fetchModelsForKey(apiKey, { baseUrl = API_BASE_URL, fetchImpl } = {}) {
  const result = await fetchJson(`${baseUrl}/models`, { headers: authHeaders(apiKey), fetchImpl })
  const data = result.json?.data
  if (!Array.isArray(data)) return []
  return [...new Set(data.filter(isRecord).map((m) => nonEmptyString(m.id)).filter((id) => id && !/^gpt-image/i.test(id)))]
}

export async function discoverModels(groupKeys, fallbackApiKey, { baseUrl = API_BASE_URL, fetchImpl } = {}) {
  const normalizedBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, "")
  const entries = Array.isArray(groupKeys)
    ? groupKeys
    : isRecord(groupKeys)
      ? Object.entries(groupKeys).map(([id, apiKey]) => ({ id, apiKey }))
      : []
  const targets = entries.length ? entries : (fallbackApiKey ? [{ id: "default", apiKey: fallbackApiKey }] : [])
  const models = {}, modelGroupMap = {}
  let fetched = false
  const perGroup = await Promise.all(targets.map(async (entry) => {
    const key = typeof entry === "string" ? entry : entry?.apiKey || entry?.key
    const groupId = typeof entry === "string" ? entry : String(entry?.id ?? entry?.groupId ?? "")
    if (!key) return { groupId, ids: [] }
    try {
      const ids = await fetchModelsForKey(key, { baseUrl: normalizedBase, fetchImpl })
      return { groupId, ids }
    } catch {
      /* A group may be temporarily unavailable; keep discovering others. */
      return { groupId, ids: [] }
    }
  }))
  for (const { groupId, ids } of perGroup) {
    if (ids.length) fetched = true
    for (const id of ids) {
      if (!models[id]) { models[id] = buildModelEntry(id, { baseUrl: normalizedBase }); modelGroupMap[id] = groupId }
    }
  }
  return fetched ? { models, modelGroupMap } : null
}
