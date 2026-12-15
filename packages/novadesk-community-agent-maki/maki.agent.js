// Maki (maki.sh) is a Rust TUI coding agent with a Lua plugin system. It
// reads its model from ~/.local/state/maki/model, its providers from
// ~/.config/maki/providers.toml, and its MCP servers from
// ~/.config/maki/mcp.toml.
//
// NovaDesk writes a single JSON bridge file, ~/.config/maki/novadesk-agent.json,
// holding the model id and the gateway provider. The plugin's host part
// (index.mjs) reads that bridge and translates it into maki's own files:
// the model id into the state file, and the provider into providers.toml,
// where maki discovers it and reads its models from the gateway.
//
// The launch block passes the gateway key to maki as NOVADESK_API_KEY, which
// the provider's api_key_env points at, so a session started from the
// Agents page reaches the gateway without a separate sign-in.
export const agent = {
  id: "maki",
  name: "Maki",
  icon: "page/icon.svg",
  bin: "maki",
  dir: "~/.config/maki",
  // The bridge file novadesk edits: model at the "model" key, gateway
  // provider under "provider". The host part turns it into maki's files.
  config: "~/.config/maki/novadesk-agent.json",
  format: "json",
  model: "model",
  // Maki names a model <provider>/<model>, and the provider novadesk writes
  // is "novadesk", so the value is novadesk/<novadesk's model id>
  prefix: "novadesk/",
  ua: ["maki"],
  notice:
    "Maki reads its settings when it starts: restart a running Maki to use the new model. Maki sessions and usage are shown in the Maki page.",
  launch: {
    env: { NOVADESK_API_KEY: "{key}" },
    model: "-m",
  },
  // Maki reads skills as SKILL.md folders and its instructions from init.lua,
  // so those two point straight at its own config. Maki's MCP servers live in
  // mcp.toml, but novadesk's `mcpFormat` only accepts a fixed set of known
  // formats and maki's TOML layout is not one of them — so the Library does
  // not claim the mcp key. MCP servers are still listed in the Maki page
  // (read from mcp.toml by the host part), and sync() leaves them untouched.
  library: {
    instructions: "~/.config/maki/init.lua",
    skills: "~/.config/maki/skills",
  },
}

// The gateway provider maki needs, by the key paths novadesk writes into the
// bridge file. api_key_env names the env var launch.env supplies, so the
// key never sits in a file.
export function connect({ gateway }) {
  return {
    "provider.base_url": gateway.v1,
    "provider.api_key_env": "NOVADESK_API_KEY",
    "provider.protocol": "openai",
    "provider.discover_models": true,
  }
}
