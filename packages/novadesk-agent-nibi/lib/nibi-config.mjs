// Pure rule surgery on NIBI's provider_config.json (an in-memory parsed
// document; the caller owns reading and writing the file).
//
// NIBI (a ZCode-family desktop client) keeps its providers there as arrays of
// rules, and re-reads the file every second while it runs. novadesk's own
// dotted-key writes replace an array wholesale, so they cannot touch this
// file without taking the user's other providers with them — that is why a
// plugin applies its pick here instead.
//
// The shapes below are NIBI's own (they are ZCode 3.14+'s):
//
//	{"schemaVersion":1,"config":{
//	  "providerConfigRules":{"providerRules":[
//	    {"providerId":"…","providerName":"…","enabled":true,"config":{
//	      "group":"standard-personal",
//	      "access":{"type":"api-key","apiKey":"…"},
//	      "api":{"type":"anthropic-messages","baseUrl":"…"},
//	      "personalModelIds":[…],"modelOrder":[…]}}]},
//	  "modelConfigRules":{
//	    "providerModelRules":[{"providerId":"…","modelId":"…","config":{
//	      "properties":{"contextWindow":…,"inputFormat":{"supportsImage":…}},
//	      "optionSpecs":{"maxOutputTokens":{"max":…},
//	                     "reasoningLevel":{"values":[…]}}}}],
//	    "manualProviderModelRules":[…]}}}
//
// An anthropic-messages provider is asked at baseUrl + /v1/messages, which the
// novadesk gateway serves at its root address.

export const PROVIDER_ID = "novadesk"

// A model's reported max output is capped the way novadesk's own ZCode adapter
// caps it: some vendors report their context window there, and NIBI would
// offer that much.
const MAX_OUTPUT = 128000

// The rule members novadesk manages, in the order they are written; anything
// else NIBI put in a rule of its own is kept, behind these.
const MANAGED_CFG = ["group", "access", "api", "personalModelIds", "modelOrder"]

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v)

const mine = (r) => isObj(r) && r.providerId === PROVIDER_ID

// emptyDoc is what a fresh provider_config.json looks like (NIBI makes one of
// this shape on its first run; the plugin makes one too when it isn't there).
export function emptyDoc() {
	return {
		schemaVersion: 1,
		config: {
			providerConfigRules: { providerRules: [] },
			modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
		},
	}
}

// ensureShape fills the arrays the rules live in, the way novadesk's own
// adapter does before it splices one. It mutates doc.
function ensureShape(doc) {
	if (!isObj(doc)) doc = {}
	if (doc.schemaVersion === undefined) doc.schemaVersion = 1
	const cfg = isObj(doc.config) ? doc.config : (doc.config = {})
	const pcr = isObj(cfg.providerConfigRules) ? cfg.providerConfigRules : (cfg.providerConfigRules = {})
	if (!Array.isArray(pcr.providerRules)) pcr.providerRules = []
	const mcr = isObj(cfg.modelConfigRules) ? cfg.modelConfigRules : (cfg.modelConfigRules = {})
	if (!Array.isArray(mcr.providerModelRules)) mcr.providerModelRules = []
	if (!Array.isArray(mcr.manualProviderModelRules)) mcr.manualProviderModelRules = []
	return doc
}

// selectionFrom is the scratch file's content as the pick it records: null
// when novadesk wrote nothing usable there (never wired, or disconnected).
export function selectionFrom(scratch) {
	if (!isObj(scratch)) return null
	const gw = isObj(scratch.gateway) ? scratch.gateway : null
	if (!gw || typeof gw.url !== "string" || !gw.url.trim()) return null
	if (typeof gw.key !== "string" || !gw.key.trim()) return null
	const models = Array.isArray(scratch.models)
		? scratch.models.filter((m) => isObj(m) && typeof m.id === "string" && m.id.trim())
		: []
	return {
		gateway: { url: gw.url.trim(), key: gw.key },
		models: models.map((m) => ({
			id: m.id,
			name: typeof m.name === "string" && m.name ? m.name : m.id,
			context: Number(m.context) || 0,
			output: Number(m.output) || 0,
			images: Boolean(m.images),
			efforts: Array.isArray(m.efforts) ? m.efforts : [],
			modalities: isObj(m.modalities) ? m.modalities : undefined,
		})),
	}
}

// levels are a model's reasoning levels as NIBI names them: "disabled" turns
// thinking off, any other is sent as the effort.
function levelsOf(efforts) {
	const out = []
	for (const e of efforts) {
		if (typeof e !== "string" || !e) continue
		const v = e === "none" ? "disabled" : e
		if (!out.includes(v)) out.push(v)
	}
	return out
}

// modelRule is novadesk's rule for one model in NIBI's modelConfigRules.
function modelRule(m) {
	const props = { inputFormat: { supportsImage: m.images } }
	// NIBI attaches a video only to a model whose rule says supportsVideo, and
	// carries it on the Anthropic Messages format the provider speaks.
	if (Array.isArray(m.modalities?.input) && m.modalities.input.includes("video")) {
		props.inputFormat.supportsVideo = true
	}
	if (m.context > 0) props.contextWindow = Math.floor(m.context)
	const specs = {}
	if (m.output > 0) specs.maxOutputTokens = { max: Math.min(Math.floor(m.output), MAX_OUTPUT) }
	const levels = levelsOf(m.efforts)
	if (levels.length) specs.reasoningLevel = { values: levels }
	const config = { properties: props }
	if (Object.keys(specs).length) config.optionSpecs = specs
	return { providerId: PROVIDER_ID, modelId: m.id, config }
}

// isLoopback is the common case of "the gateway on this machine": an
// http(s) address on localhost, 127.x or [::1]. Anything else — a NAS's
// novadesk, a name that isn't one of those — is another machine's.
function isLoopback(base) {
	const rest = typeof base === "string" ? base.replace(/^https?:\/\//i, "") : ""
	if (!rest || rest === base) return false
	const host = rest.split(/[/?#]/, 1)[0].replace(/:\d+$/, "").toLowerCase()
	return host === "localhost" || host === "[::1]" || host.startsWith("127.")
}

// providerRule is novadesk's provider rule for NIBI. What the user set on it in
// NIBI stays, the way novadesk's own ZCode adapter keeps it: its name, whether
// it is on, and the keys NIBI itself added — and an address on another
// machine (a NAS's novadesk) with its key: a tick is there to bring the models
// up to date, not to drag the provider back to this machine. It is built with
// one key order every time — the tick compares the document as JSON text, so
// a rule rebuilt in a different order would look changed when it isn't.
function providerRule(old, sel) {
	const ids = sel.models.map((m) => m.id)
	let baseUrl = sel.gateway.url
	let apiKey = sel.gateway.key
	let providerName = PROVIDER_ID
	let enabled = true
	const extraCfg = {}
	const extraTop = {}
	if (isObj(old)) {
		if (typeof old.providerName === "string" && old.providerName.trim()) providerName = old.providerName
		if (typeof old.enabled === "boolean") enabled = old.enabled
		const oldCfg = isObj(old.config) ? old.config : {}
		const was = typeof oldCfg.api?.baseUrl === "string" ? oldCfg.api.baseUrl : ""
		if (was && !isLoopback(was)) {
			baseUrl = was
			if (typeof oldCfg.access?.apiKey === "string" && oldCfg.access.apiKey) apiKey = oldCfg.access.apiKey
		}
		for (const k of Object.keys(oldCfg)) if (!MANAGED_CFG.includes(k)) extraCfg[k] = oldCfg[k]
		for (const k of Object.keys(old)) if (k !== "providerId" && k !== "config") extraTop[k] = old[k]
	}
	const managed = {
		group: "standard-personal",
		access: { type: "api-key", apiKey },
		api: { type: "anthropic-messages", baseUrl },
		personalModelIds: ids,
		modelOrder: ids,
	}
	const rule = { providerId: PROVIDER_ID, providerName, enabled, config: { ...extraCfg, ...managed } }
	for (const k of Object.keys(extraTop)) rule[k] = extraTop[k]
	return rule
}

// syncSelection puts novadesk's provider and its models' rules into doc, the
// pick of the scratch file. Everything else stays as it is, including a model
// the user set by hand in NIBI (a manual rule): its own settings stand and no
// rule of novadesk's is written for it. Returns {config, changed}; mutates doc.
export function syncSelection(configDoc, selection) {
	const doc = ensureShape(configDoc)
	const before = JSON.stringify(doc)
	const cfg = doc.config
	const rules = cfg.providerConfigRules.providerRules
	const manual = cfg.modelConfigRules.manualProviderModelRules

	const byHand = new Set(manual.filter(mine).map((r) => r.modelId))
	const old = rules.find(mine)

	const next = providerRule(old, selection)
	const at = rules.findIndex(mine)
	if (at >= 0) rules[at] = next
	else rules.push(next)

	const fresh = selection.models.filter((m) => !byHand.has(m.id)).map(modelRule)
	cfg.modelConfigRules.providerModelRules = cfg.modelConfigRules.providerModelRules
		.filter((r) => !mine(r))
		.concat(fresh)
	// manualProviderModelRules keep as they are: the user's own settings for
	// novadesk's models stand while it is wired.

	return { config: doc, changed: JSON.stringify(doc) !== before }
}

// restore takes novadesk's entries out of doc, alone — every other provider,
// its models' rules and the user's manual rules stay. Returns {config,
// changed}, and changed false without touching anything when novadesk's
// entries are not there (so a file the plugin never wired is left as it is).
export function restore(configDoc) {
	const cfg = configDoc && isObj(configDoc.config) ? configDoc.config : null
	const pcr = cfg && isObj(cfg.providerConfigRules) ? cfg.providerConfigRules : null
	const mcr = cfg && isObj(cfg.modelConfigRules) ? cfg.modelConfigRules : null
	const rules = pcr && Array.isArray(pcr.providerRules) ? pcr.providerRules : []
	const modelRules = mcr && Array.isArray(mcr.providerModelRules) ? mcr.providerModelRules : []
	const manual = mcr && Array.isArray(mcr.manualProviderModelRules) ? mcr.manualProviderModelRules : []
	if (!rules.some(mine) && !modelRules.some(mine) && !manual.some(mine)) {
		return { config: configDoc, changed: false }
	}
	const doc = ensureShape(configDoc)
	doc.config.providerConfigRules.providerRules = doc.config.providerConfigRules.providerRules.filter((r) => !mine(r))
	doc.config.modelConfigRules.providerModelRules = doc.config.modelConfigRules.providerModelRules.filter((r) => !mine(r))
	doc.config.modelConfigRules.manualProviderModelRules = doc.config.modelConfigRules.manualProviderModelRules.filter(
		(r) => !mine(r),
	)
	return { config: doc, changed: true }
}
