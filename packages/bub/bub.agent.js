export const agent = {
  id: "bub",
  name: "Bub",
  bin: "bub",
  dir: "~/.bub",
  config: "~/.bub/config.yml",
  model: "model",
  prefix: "novadesk:",
  notice: "Bub reads its settings at start-up: restart bub gateway and open bub chat sessions to use the new model. This needs Bub 0.5.1 or later (uv tool install --reinstall bub); an older Bub fails every turn on a novadesk: model.",
}

export function connect({ gateway }) {
  const provider = { type: "openai", api_base: gateway.v1, api_key: gateway.key }
  const out = { "providers.novadesk": provider }
  for (const [key, value] of Object.entries(provider)) out[`providers.novadesk.${key}`] = value
  return out
}
