// WorkBuddy — an agent on novadesk's Agents page.
//
// Runs inside novadesk's own process on moejs: one file, imports inside the
// package only, no timers, no fetch, no Node APIs.
//
// The row is a switch without a model picker: connect() is given every model
// novadesk offers the agent, and writes the whole catalogue into a file novadesk
// owns (~/.workbuddy/novadesk-local.json). The package's Bun module (index.mjs)
// then mirrors that catalogue into WorkBuddy's own ~/.workbuddy/models.json —
// WorkBuddy's file stays the app's, this plugin only writes entries it made.

// A mark for the row: rounded square, a W, a green dot.
const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNS41IiBmaWxsPSIjMEYxMTE1Ii8+PHBhdGggZD0iTTQuNiA3LjFoMi4zNWwxLjYyIDYuMiAxLjktNi4yaDIuMDZsMS45IDYuMiAxLjYyLTYuMmgyLjM1bC0yLjcyIDkuOGgtMi4yTDEyIDEwLjlsLTEuODYgNkg3Ljk0eiIgZmlsbD0iI0Y1RjdGQSIvPjxjaXJjbGUgY3g9IjE3LjYiIGN5PSIxNS45IiByPSIxLjM1IiBmaWxsPSIjM0REQzk3Ii8+PC9zdmc+'

export const agent = {
  // Lower-case letters, digits, . _ and -. novadesk's own agent is `workbuddy`;
  // a plugin adds an agent, it does not replace one, so this one is its own id.
  id: 'workbuddy-local',
  name: 'WorkBuddy (NovaDesk)',
  icon: ICON,
  // The folder and the file that say WorkBuddy is installed.
  dir: '~/.workbuddy',
  // novadesk's own file: the gateway address, the agent's key and the catalogue.
  config: '~/.workbuddy/novadesk-local.json',
  format: 'json',
  // Words of WorkBuddy's User-Agent, to name its requests in Usage.
  ua: ['workbuddy'],
  // What the Library writes into it: WorkBuddy reads MCP servers from
  // ~/.workbuddy/mcp.json ({"mcpServers": {…}}) and skills from ~/.workbuddy/skills.
  library: {
    mcp: '~/.workbuddy/mcp.json',
    mcpFormat: 'claude',
    skills: '~/.workbuddy/skills',
  },
  notice: 'WorkBuddy 打开模型菜单时才读 models.json：重新打开菜单（或重启 WorkBuddy）就能看到 novadesk 的模型。',
}

/**
 * The values novadesk writes into ~/.workbuddy/novadesk-local.json.
 * @param {{ gateway: { url: string, v1: string, key: string }, models?: Array<object> }} input
 */
export function connect({ gateway, models }) {
  if (!gateway?.v1 || !gateway?.key) throw new Error('Configure a NovaDesk gateway first.')
  const offered = []
  const seen = new Set()
  for (const model of models || []) {
    const entry = catalogModel(model)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    offered.push(entry)
  }
  return {
    version: 1,
    baseURL: gateway.v1,
    gatewayKey: gateway.key,
    models: offered,
  }
}

// Only what the sync needs, so that novadesk's connection file stays small and a
// gateway key or a model change is the only thing that rewrites it.
function catalogModel(model) {
  if (!model || typeof model.id !== 'string' || !model.id) return null
  const out = { id: model.id }
  if (model.name) out.name = String(model.name)
  const efforts = Array.isArray(model.efforts) ? model.efforts.filter(level => typeof level === 'string' && level) : []
  if (efforts.length) out.efforts = efforts
  if (Number(model.context) > 0) out.context = Number(model.context)
  if (Number(model.output) > 0) out.output = Number(model.output)
  if (model.images) out.images = true
  return out
}