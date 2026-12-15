// NovaDesk's agent module runs in the sandboxed moejs host. It cannot read or
// write files, so this module only declares Backglance and records the user's
// Agents-page selection. The Bun main process (index.mjs) watches the bridge
// file and writes Backglance's SQLite settings.

/** One entry per distinct model, keeping the first name seen. */
function dedupe(models) {
  const seen = new Set()
  const out = []
  for (const item of models ?? []) {
    const id = String(item?.id ?? item ?? "").trim()
    if (id === "" || seen.has(id)) continue
    seen.add(id)
    out.push({ id, name: String(item?.name ?? id).trim() || id })
  }
  return out
}

export const agent = {
  id: "backglance",
  name: "Backglance",
  // This plugin creates the bridge directory when its host starts. NovaDesk
  // uses a non-empty, existing dir to detect connect-only agents whose config
  // does not exist until the user connects.
  dir: "~/.novadesk-agent/backglance",
  // NovaDesk writes the selected models and gateway credentials here. This path
  // belongs only to this plugin, so Backglance's own files and other community
  // plugins cannot collide with it.
  config: "~/.novadesk-agent/backglance/bridge.json",
  format: "json",
  notice:
    "非官方社区插件：连接后会让 Backglance（原 Hindsight）的 AI 对话、日报和周报走 NovaDesk 云端并消耗 token；断开时恢复原设置。Unofficial community plugin. Connect routes Backglance (formerly Hindsight) AI chat and daily/weekly summaries through NovaDesk and consumes cloud tokens; disconnect restores the previous AI settings.",
}

/**
 * NovaDesk calls this with the gateway, the models the user ticked, and (on
 * 0.1.3xxx+) the routing groups. Routing groups are offered as extra choices so
 * Backglance can ride NovaDesk's failover instead of pinning one model.
 */
export function connect({ gateway, models, decisionModels }) {
  const selected = dedupe(models)
  const seen = new Set(selected.map((model) => model.id))
  const routing = dedupe(decisionModels).filter((model) => !seen.has(model.id))

  return {
    schema: 1,
    "gateway.url": gateway.v1,
    "gateway.key": gateway.key,
    models: [...selected, ...routing],
  }
}
