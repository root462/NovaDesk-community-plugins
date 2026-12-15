// src/index.ts
/**
* Vetta keeps its model providers in ~/.vetta/agent/models.json. With no `model`
* key the Agents row is a switch: switching Vetta on writes `providers.novadesk`
* there, switching it off puts the file back. Vetta 0.6.27+ reads an entry marked
* `source: "novadesk"` as owned by NovaDesk: it shows it read-only and leaves the key
* in the file, so NovaDesk can still see it is connected.
*/
const agent = {
	id: "vetta",
	name: "Vetta",
	icon: [
		"data:image/png;base64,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",
		"AABJRU5ErkJggg=="
	].join(""),
	ua: ["vetta"],
	dir: "~/.vetta/agent",
	config: "~/.vetta/agent/models.json",
	format: "json",
	notice: "Vetta 0.6.27+ shows NovaDesk's models in its model picker right away; choose a model there. Vetta 0.6.27 及以上会立即在模型选择器里显示 NovaDesk 的模型，在 Vetta 里选择即可。",
	library: {
		instructions: "~/.vetta/agent/AGENTS.md",
		mcp: "~/.vetta/agent/mcp.json",
		mcpFormat: "claude",
		skills: "~/.vetta/agent/skills"
	}
};
/** Efforts that mean "no thinking" are not a level Vetta can pick. */
const NO_THINKING = /* @__PURE__ */ new Set(["none", "off"]);
/** NovaDesk prices are USD per token; Vetta's are USD per million tokens. */
const PER_MILLION = 1e6;
function perMillion(price) {
	if (price === void 0) return void 0;
	const value = Number(price);
	return Number.isFinite(value) ? value * PER_MILLION : void 0;
}
function vettaModel(model) {
	const levels = (model.efforts ?? []).filter((effort) => !NO_THINKING.has(effort));
	const entry = {
		id: model.id,
		name: model.name || model.id,
		input: model.images ? ["text", "image"] : ["text"],
		reasoning: levels.length > 0
	};
	if (levels.length > 0) entry.reasoningLevels = levels;
	if (model.context && model.context > 0) entry.contextWindow = model.context;
	if (model.output && model.output > 0) entry.maxTokens = model.context && model.context > 0 ? Math.min(model.output, model.context) : model.output;
	const input = perMillion(model.pricing?.prompt);
	const output = perMillion(model.pricing?.completion);
	if (input !== void 0 && output !== void 0) entry.cost = {
		input,
		output,
		cacheRead: perMillion(model.pricing?.input_cache_read) ?? 0,
		cacheWrite: perMillion(model.pricing?.input_cache_write) ?? 0
	};
	return entry;
}
/**
* The whole provider is written and restored as one unit, as PiG's plugin does:
* leaf-only writes would leave an empty provider behind after switching off.
* Routing groups (`auto/...`) are offered as models too, as NovaDesk's /v1/models lists them.
*/
function connect({ gateway, models = [], decisionModels = [] } = {}) {
	const entries = models.map(vettaModel);
	const ids = new Set(entries.map((entry) => entry.id));
	for (const group of decisionModels) {
		if (!group.group || ids.has(group.id)) continue;
		ids.add(group.id);
		entries.push({
			id: group.id,
			name: group.name || group.id,
			input: ["text"],
			reasoning: false
		});
	}
	return { "providers.novadesk": {
		source: "novadesk",
		displayName: "NovaDesk",
		icon: "novadesk",
		baseUrl: gateway?.v1,
		apiKey: gateway?.key,
		api: "openai-completions",
		headers: { "User-Agent": "Vetta" },
		models: entries
	} };
}
export { agent, connect, vettaModel };

//# sourceMappingURL=index.js.map