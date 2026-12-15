// The macOS and Linux copy of omh.agent.mjs: Hermes keeps its config in
// ~/.hermes/config.yaml there. Everything else is the same, including the
// provider entry "omh" and the rule that the user's own model keys are left
// alone.
export const agent = {
  id: "omh",
  name: "OH-MY-HERMES",
  icon: "https://raw.githubusercontent.com/rlaope/oh-my-hermes/main/assets/omh-logo.png",
  aliases: ["oh-my-hermes", "omher"],
  bin: "omh",
  config: "~/.hermes/config.yaml",
  format: "yaml",
  model: "model.default",
  wsl: true,
  notice: "OH-MY-HERMES reads its config when it starts: restart it to use the new model.",
}

const PROVIDER = "omh"

/** The keys to write beside the model: a provider entry, and the model pointed at it. */
export function connect({ gateway, model, models }) {
  const ids = []
  for (const m of Array.isArray(models) ? models : []) {
    if (m && typeof m.id === "string" && m.id && !ids.includes(m.id)) ids.push(m.id)
  }
  if (model && typeof model.id === "string" && model.id && !ids.includes(model.id)) ids.push(model.id)
  return {
    "model.provider": PROVIDER,
    [`providers.${PROVIDER}`]: {
      name: "NovaDesk",
      base_url: gateway.v1,
      api_key: gateway.key,
      api_mode: "chat_completions",
      extra_headers: { "User-Agent": "hermes-agent" },
      models: ids,
    },
  }
}
