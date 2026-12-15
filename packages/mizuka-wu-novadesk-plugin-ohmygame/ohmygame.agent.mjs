import { toPiModel } from "./lib/pi-models.mjs";

export const agent = {
  id: "ohmygame",
  name: "Oh My Game",
  icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNTYgMjU2IiByb2xlPSJpbWciIGFyaWEtbGFiZWw9Ik9oTXlHYW1lIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iYmciIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjNThlM2I3Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzE4NzdmMiIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ic2hpbmUiIHgxPSIwIiB5MT0iMCIgeDI9IjAiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjZmZmIiBzdG9wLW9wYWNpdHk9Ii44MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNmZmYiIHN0b3Atb3BhY2l0eT0iLjEyIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KICA8cmVjdCB3aWR0aD0iMjU2IiBoZWlnaHQ9IjI1NiIgcng9IjU4IiBmaWxsPSJ1cmwoI2JnKSIvPgogIDxwYXRoIGQ9Ik02NCAxMjhjMC0zNS4zIDI4LjctNjQgNjQtNjRoMzJjMjIgMCA0MCAxOCA0MCA0MHYyOGMwIDMwLjktMjUuMSA1Ni01NiA1Nkg4OGMtMTMuMyAwLTI0LTEwLjctMjQtMjR2LTM2eiIgZmlsbD0idXJsKCNzaGluZSkiLz4KICA8cGF0aCBkPSJNMTAxIDgydjkyTTE1NSA4MnY5MiIgc3Ryb2tlPSIjMTUzYjcwIiBzdHJva2Utd2lkdGg9IjE4IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNNzggMTI4aDEwMCIgc3Ryb2tlPSIjMTUzYjcwIiBzdHJva2Utd2lkdGg9IjE4IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8Y2lyY2xlIGN4PSIxMDEiIGN5PSIxMjgiIHI9IjExIiBmaWxsPSIjMTUzYjcwIi8+CiAgPGNpcmNsZSBjeD0iMTU1IiBjeT0iMTI4IiByPSIxMSIgZmlsbD0iIzE1M2I3MCIvPgogIDxjaXJjbGUgY3g9IjEwMSIgY3k9IjE3NCIgcj0iMTEiIGZpbGw9IiMxNTNiNzAiLz4KICA8Y2lyY2xlIGN4PSIxNTUiIGN5PSIxNzQiIHI9IjExIiBmaWxsPSIjMTUzYjcwIi8+CiAgPHBhdGggZD0iTTg3IDIwNWg4MiIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjEyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9Ii43Ii8+Cjwvc3ZnPgo=",
  bin: "ohmygame",
  dir: "~/Library/Application Support/ohmygame",
  config: "~/Library/Application Support/ohmygame/pi-agent/models.json",
  format: "json",
  startup: {
    config: "~/Library/Application Support/ohmygame/pi-agent/settings.json",
    format: "json",
    model: "defaultModel",
    keys: { defaultProvider: "novadesk" },
  },
  library: {
    // Only the skills folder: OhMyGame gives its agent MCP from its own
    // connections, which it keeps encrypted, and filters Pi's own MCP adapter
    // out of the settings it hands a session. An mcp.json beside models.json
    // is read by neither, so novadesk writes no MCP here.
    skills: "~/Library/Application Support/ohmygame/pi-agent/skills",
  },
  notice: "Restart OhMyGame after changing its model. NovaDesk's MCP connection is added to OhMyGame itself when it is next closed.",
};

const DEFAULT_MODEL_CATALOG = [
  {
    id: "xiaomi/mimo-v2.6-pro",
    name: "MiMo-V2.6-Pro",
    context: 1048576,
    output: 131072,
  },
];

/**
 * NovaDesk writes what this returns into OhMyGame's pi-agent/models.json, one
 * file per dotted key. Pi reads a provider's `models` as an ARRAY of
 * definitions and rejects the file outright otherwise, which is how OhMyGame
 * ends up with no provider at all.
 */
export function connect({ gateway = {}, model, models: offered = [] } = {}) {
  const baseUrl = gateway.v1 ?? gateway.url;
  const listed = offered.length ? offered : (model ? [model] : []);
  const provider = { name: "novadesk", api: "openai-completions" };
  if (baseUrl) provider.baseUrl = baseUrl;
  if (gateway.key) provider.apiKey = gateway.key;
  provider.models = listed.map((entry) => toPiModel(entry, { baseUrl }));
  return { "providers.novadesk": provider };
}

/** The model list OhMyGame's picker shows: NovaDesk's id, without a `novadesk/` prefix. */
export function own({ model } = {}) {
  const selected = String(model?.id ?? model ?? "").trim();
  const selectedId = selected.replace(/^novadesk\//, "");
  const catalog = selectedId && !DEFAULT_MODEL_CATALOG.some((entry) => entry.id === selectedId)
    ? [{ id: selectedId, name: model?.name ?? selectedId }]
    : DEFAULT_MODEL_CATALOG;
  return catalog.map((entry) => ({ value: selected || entry.id, model: entry.id }));
}

export default { agent, connect, own };
