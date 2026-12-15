// cz-cli (ClickZetta Lakehouse's agent CLI) keeps every LLM it can use in
// ~/.clickzetta/llm.json, an OpenCode config (cz-cli's agent is OpenCode's
// TUI with ClickZetta's branding and tools). It reads that file as its
// OPENCODE_CONFIG, so novadesk's gateway goes in there as one provider of its
// own, `novadesk`, and the model cz-cli's agent runs on is the config's own
// `model`, `<provider>/<model id>` — this plugin's `prefix` is the provider
// id and a slash.
//
// A model id may itself hold a slash (a gateway's `deepseek/deepseek-chat`,
// a novadesk routing group's `group/fast`); cz-cli splits the ref at its first
// slash, so `novadesk/group/fast` is provider `novadesk`, model `group/fast`.
//
// cz-cli keeps its other providers beside this one, and `cz-cli agent llm`
// edits the same file. novadesk writes only `provider.novadesk` and `model`,
// stashing what was there, so the user's entries (ClickZetta's built-in one
// included) stay as they are and come back when the agent is taken off
// novadesk.
export const agent = {
  id: "cz-cli",
  name: "cz-cli",
  bin: "cz-cli",
  dir: "~/.clickzetta",
  config: "~/.clickzetta/llm.json",
  format: "json",
  model: "model",
  prefix: "novadesk/",
  // 云栖 symbol, inlined so the row needs no host to fetch it; novadesk takes a
  // data:image URI or an https URL for an agent's icon.
  icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4IiB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgcm9sZT0iaW1nIiBhcmlhLWxhYmVsPSLkupHmoJbnrKblj7ciPgogIDxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDAgMjIuNTY4OCkgc2NhbGUoMS4yMTg1NjUpIiBmaWxsPSIjMDk2NkYyIiBmaWxsLXJ1bGU9Im5vbnplcm8iPgogICAgPHBhdGggZD0iTTM0IDM0IEw1OC4wNDE2IDkuOTU4NCBBMzQgMzQgMCAxIDAgNTguMDQxNiA1OC4wNDE2IFoiLz4KICAgIDxwYXRoIGQ9Ik04MSAzNCBMNTYuOTU4NCA5Ljk1ODQgQTM0IDM0IDAgMCAxIDEwNS4wNDE2IDkuOTU4NCBaIE04MSAzNCBMNTYuOTU4NCA1OC4wNDE2IEEzNCAzNCAwIDAgMCAxMDUuMDQxNiA1OC4wNDE2IFoiLz4KICA8L2c+Cjwvc3ZnPg==",
  // cz-cli has no way to choose a reasoning level (opencode's variants are not
  // written here), so novadesk's own effort field asks its requests for one.
  effort: true,
  notice: "cz-cli reads ~/.clickzetta/llm.json when the agent starts: restart it to use the new model.",
}

// modelEntry is one of novadesk's models as cz-cli's OpenCode config takes it
// (ConfigProviderV1.Model): only what cz-cli reads, and `limit` only when
// both numbers are known, since its schema requires each of them.
function modelEntry(model) {
  const entry = {
    name: model.name || model.id,
    tool_call: true,
    reasoning: (model.efforts || []).length > 0,
    attachment: !!model.images,
    modalities: {
      input: model.images ? ["text", "image"] : ["text"],
      output: ["text"],
    },
  }
  if (model.context > 0 && model.output > 0) entry.limit = { context: model.context, output: model.output }
  return entry
}

// connect writes novadesk's provider whole: its OpenAI-compatible chat
// endpoint (the gateway's /v1, which cz-cli's @ai-sdk/openai-compatible
// appends /chat/completions to) and the key novadesk keeps for this agent
// (`novadesk-cz-cli`, so Usage names cz-cli rather than OpenCode, whose
// User-Agent it sends). The model list is novadesk's catalog, rewritten on
// every catalog change, so cz-cli's /model picker shows what novadesk serves.
export function connect({ gateway, models }) {
  const catalog = {}
  for (const model of models) if (model.id) catalog[model.id] = modelEntry(model)
  return {
    "provider.novadesk": {
      name: "novadesk",
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL: gateway.v1, apiKey: gateway.key },
      models: catalog,
    },
  }
}
