// Kiki (easyagent) as a novadesk agent.
//
// Kiki keeps its providers and models in ~/.kiki/config.toml, and novadesk's
// agent plugins can only edit JSON, YAML or env files (TOML isn't one of
// their formats). So this side writes a small JSON handoff instead: the
// model novadesk's Agents page picked, the gateway's address and Kiki's own
// key.
//
// The same package's kiki.host.js runs in novadesk's Bun plugin host (named
// by package.json "main"), watches that handoff and writes Kiki's TOML
// while novadesk runs. The Kiki-side plugin in this folder is optional: it
// runs the same sync at session start, for when novadesk is closed. See
// README.md.
//
// Kiki also takes the Library here: instructions in ~/.kiki/AGENTS.md,
// MCP servers in ~/.kiki/mcp.json (Kimi's shape) and skills in
// ~/.kiki/skills.

export const agent = {
  id: "kiki",
  name: "Kiki",
  // a small K mark, so the row isn't a generic square
  icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9IiMxMTExMTEiLz48cGF0aCBkPSJNMTggMTNoOHYxNi41TDQxIDEzaDEwLjVMMzQuNSAzMi41IDUyIDUxSDQxTDI2IDM1LjJWNTFoLTh6IiBmaWxsPSIjZmZmZmZmIi8+PGNpcmNsZSBjeD0iNDgiIGN5PSIxNiIgcj0iNCIgZmlsbD0iIzdjNWNmZiIvPjwvc3ZnPg==",
  // Kiki installed: its home folder is there (also checked by novadesk)
  dir: "~/.kiki",
  // where novadesk writes what the Kiki-side plugin reads
  config: "~/.kiki/novadesk.json",
  format: "json",
  model: "model",
  // Kiki identifies itself as kiki-cli; named here so Usage can tell it
  ua: ["kiki-cli"],
  notice: "New Kiki sessions use this model, and every model checked in NovaDesk is listed in Kiki. While NovaDesk runs, the bundled Bun host applies the catalog to ~/.kiki/config.toml within seconds. The optional Kiki-side plugin covers a closed NovaDesk.",
  library: {
    instructions: "~/.kiki/AGENTS.md",
    mcp: "~/.kiki/mcp.json",
    mcpFormat: "kimi",
    skills: "~/.kiki/skills"
  }
}

// connect runs in novadesk's own process (moejs): no files, no network, no
// timers. It returns the keys to write beside the model. The model itself
// is written by novadesk at `model`, so it isn't returned here.
export function connect(input) {
  const gateway = input.gateway
  const model = input.model || {}
  return {
    "gateway.url": gateway.url,
    "gateway.v1": gateway.v1,
    "gateway.key": gateway.key,
    "name": model.name || model.id || "",
    "context": model.context || 0,
    "output": model.output || 0,
    "images": model.images === true,
    "efforts": model.efforts || []
  }
}
