// Antigravity CLI (agy) keeps its settings in
// ~/.gemini/antigravity-cli/settings.json, and the models it can pick in
// customModelsConfig.customModels, each {apiProvider, modelName}. It takes
// the address and key of a Gemini endpoint only from how it is started,
// so novadesk starts it: the function agy novadesk puts in your shells runs
// `novadesk agy run`, which gives agy GEMINI_API_KEY, GOOGLE_GEMINI_BASE_URL,
// --settings novadesk-settings.json and --model while its model is one of
// novadesk's.
//
// novadesk writes only novadesk-settings.json, a file of its own beside
// settings.json, which agy reads for the one session started with
// --settings: "modelProvider": "gemini" in settings.json would make every
// agy an API-key session, with no Google account and so no remote
// control. agy takes customModels whole from that file, so the user's own
// custom models are carried into it beside novadesk's. remote-control runs
// as agy is, on the user's sign-in.
export const agent = {
  id: "agy",
  name: "Antigravity CLI",
  icon: "antigravity-color",
  aliases: ["antigravity-cli"],
  bin: "agy",
  dir: "~/.gemini/antigravity-cli",
  config: "~/.gemini/antigravity-cli/novadesk-settings.json",
  base: "~/.gemini/antigravity-cli/settings.json",
  format: "json",
  model: "model",
  prefix: "novadesk/",
  launch: {
    env: { GEMINI_API_KEY: "{key}", GOOGLE_GEMINI_BASE_URL: "{url}" },
    model: "--model",
    args: { "--settings": "{config}" },
    plain: ["remote-control", "--remote-control", "-remote-control"],
  },
  effort: true,
  wsl: true,
}

const GEMINI = "API_PROVIDER_GOOGLE_GEMINI"

// the user's own custom models, from settings.json
const ownModels = (base) => {
  const out = {}
  for (const [k, v] of Object.entries(base?.customModelsConfig?.customModels ?? {})) {
    if (!k.startsWith("novadesk/")) out[k] = v
  }
  return out
}

// the thinking levels agy takes as a custom model's thinkingLevel, weakest
// first ("want low, medium, high, xhigh, or max"; agy 1.5.29). It sends one
// as generationConfig.thinkingConfig.thinkingLevel; without one it asks
// thinkingBudget -1, the model's own choice.
const LEVELS = ["low", "medium", "high", "xhigh", "max"]

// the levels of a model's efforts agy can ask, none unless two or more, as
// one is no choice
const levels = (efforts) => {
  const has = new Set((efforts ?? []).map((e) => String(e).toLowerCase()))
  const out = LEVELS.filter((l) => has.has(l))
  return out.length < 2 ? [] : out
}

// agy turns /effort away for every custom model ("not adjustable", with a
// thinkingLevel or modelFeatures too), and its /model lists custom models
// by key. So a model with levels is listed once more per level,
// novadesk/<id>:<level> with that thinkingLevel, as novadesk's built-in agy
// did: the level is picked in agy's /model, or at start with --model. The
// model itself asks the level picked on novadesk's Agents row, which the
// gateway gives requests that name none.
export function connect({ models, base }) {
  const custom = ownModels(base)
  for (const m of models) {
    custom[`novadesk/${m.id}`] = { apiProvider: GEMINI, modelName: m.id }
    for (const l of levels(m.efforts)) {
      custom[`novadesk/${m.id}:${l}`] = { apiProvider: GEMINI, modelName: m.id, thinkingLevel: l }
    }
  }
  return { modelProvider: "gemini", "customModelsConfig.customModels": custom }
}

// the user's own models, which go to their provider rather than through
// novadesk, and the one agy is on when it isn't listed
export function own({ base, model }) {
  const custom = base?.customModelsConfig?.customModels ?? {}
  const out = []
  for (const [k, v] of Object.entries(custom)) {
    if (k.startsWith("novadesk/")) continue
    const p = String(v?.apiProvider ?? "")
    const direct = p.includes("ANTHROPIC") ? "Anthropic" : p.includes("OPENAI") ? "OpenAI" : "Google"
    out.push({ value: k, model: String(v?.modelName ?? k), direct })
  }
  out.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
  if (model && !(model in custom)) out.unshift({ value: model, model, direct: "Google" })
  return out
}
