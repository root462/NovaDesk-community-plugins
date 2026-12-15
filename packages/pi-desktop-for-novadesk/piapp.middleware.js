// Gateway middleware (moejs, inside novadesk). PI-Desktop asks for the alias
// "piapp-selected"; the request goes on as the model picked for Pi Desktop For NovaDesk on
// novadesk's Agents page. selected.js is rewritten by lib/bridge.mjs when the
// pick changes, and novadesk reloads this module when a file of it changes.
import { selected } from "./selected.js"

const ALIAS = "piapp-selected"
// Asking for this model costs nothing: it is refused with the current pick and
// the agent the gateway takes the request for, which is how the setup is
// checked (see README).
const PROBE = "piapp-probe"

export function onRequest(body, ctx) {
  if (!body || typeof body.model !== "string") return
  if (body.model === PROBE) {
    return ctx.reject(418, "piapp selected=" + (selected || "(none)") + " agent=" + (ctx.agent || "(unknown)"))
  }
  if (body.model !== ALIAS) return
  if (!selected) {
    return ctx.reject(409, "还没有给 Pi Desktop For NovaDesk 选模型：在 NovaDesk 的 Agent 页给它选一个。 No model is picked for Pi Desktop For NovaDesk on novadesk's Agents page.")
  }
  body.model = selected
  return body
}
