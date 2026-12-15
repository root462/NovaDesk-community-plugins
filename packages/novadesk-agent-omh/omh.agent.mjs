// OH-MY-HERMES (omh) is Hermes Agent with OMH's workflow layer on top, and
// it keeps its model in Hermes' config.yaml: `model.default` names the model
// and `model.provider` names an entry of `providers`. This module adds the
// entry "omh" (novadesk's gateway, spoken to as chat completions, with the
// agent's model catalog as its list) and points the model at it, so a model
// picked on novadesk's Agents page is the one `omh` starts on.
//
// The config is %USERPROFILE%\AppData\Local\hermes\config.yaml on Windows
// (Hermes' default there). macOS and Linux keep it in ~/.hermes/config.yaml: add the
// package in ./posix instead. This module never writes the user's own
// model.base_url, model.api_key or providers.novadesk entries.
export const agent = {
  id: "omh",
  name: "OH-MY-HERMES",
  icon: "https://raw.githubusercontent.com/rlaope/oh-my-hermes/main/assets/omh-logo.png",
  aliases: ["oh-my-hermes", "omher"],
  bin: "omh",
  config: "~/AppData/Local/hermes/config.yaml",
  format: "yaml",
  model: "model.default",
  notice: "OH-MY-HERMES reads its config when it starts: restart it to use the new model.",
}

// The provider entry this agent owns. "novadesk" belongs to novadesk's built-in
// Hermes Agent row; a second name keeps the two rows from overwriting each
// other's provider when both are used on one machine.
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
