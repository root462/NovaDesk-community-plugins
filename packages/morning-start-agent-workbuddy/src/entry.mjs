// One WorkBuddy models.json entry, built from a model novadesk offers.
//
// WorkBuddy accepts these fields (its own isValidLocalCustomModel): id, name,
// vendor, url, apiKey as strings; maxInputTokens, maxOutputTokens, temperature
// as numbers; supportsToolCall, supportsImages, supportsReasoning, onlyReasoning,
// useCustomProtocol as booleans; reasoning as an object. A loopback url needs no
// apiKey, but novadesk's own key is written anyway so requests count under this
// agent in Usage. With useCustomProtocol false, WorkBuddy appends
// /chat/completions to url, so the plain gateway /v1 address is what goes here.
export const VENDOR = 'Custom'

// Levels WorkBuddy's picker does not offer; `none` is kept only as the fact that
// thinking can be turned off.
const NOT_A_LEVEL = new Set(['none', 'minimal', 'auto'])

export function buildEntry(model, gateway) {
  if (!model || typeof model.id !== 'string' || !model.id) return null
  if (!gateway || typeof gateway.v1 !== 'string' || !gateway.v1) return null
  const all = Array.isArray(model.efforts) ? model.efforts.filter(level => typeof level === 'string' && level) : []
  const levels = [...new Set(all.filter(level => !NOT_A_LEVEL.has(level)))]
  const entry = {
    id: model.id,
    name: typeof model.name === 'string' && model.name ? model.name : model.id,
    vendor: VENDOR,
    url: gateway.v1,
    apiKey: String(gateway.key || ''),
    supportsToolCall: true,
    supportsImages: !!model.images,
    supportsReasoning: levels.length > 0,
    useCustomProtocol: false,
  }
  if (levels.length) {
    entry.reasoning = {
      supportedEfforts: levels,
      defaultEffort: levels.includes('high') ? 'high' : levels[levels.length - 1],
      canDisableThinking: all.includes('none'),
    }
  }
  const context = Number(model.context)
  if (Number.isFinite(context) && context > 0) entry.maxInputTokens = context
  const output = Number(model.output)
  if (Number.isFinite(output) && output > 0) entry.maxOutputTokens = output
  return entry
}

/** An entry worth keeping in models.json: WorkBuddy ignores anything without an id. */
export function isEntry(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && typeof value.id === 'string' && value.id !== ''
}