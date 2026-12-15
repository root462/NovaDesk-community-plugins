// Runs the plugin's server the way novadesk's host does, waits for one round
// of probes and prints what the service answers. Nothing is switched: with
// no options set, the config is taken from novadesk's own providers.
import plugin from "../index.mjs"

const port = 3461
await plugin.server({}, {})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const html = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text())
const token = /name="urlpick-token" content="([0-9a-f]+)"/.exec(html)?.[1] || ""
const state = async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { "x-urlpick-token": token } })
  if (!res.ok) throw new Error(`state: HTTP ${res.status}`)
  return res.json()
}

for (let i = 0; i < 40; i += 1) {
  await sleep(500)
  const snap = await state().catch(() => null)
  if (snap?.state?.rounds > 0) {
    console.log("providers file:", snap.providersFile)
    console.log("config from:", snap.configSource)
    console.log("rounds:", snap.state.rounds, "busy:", snap.busy, "error:", snap.lastError || "-")
    for (const [id, pc] of Object.entries(snap.config.providers)) {
      const ps = snap.state.providers[id] || {}
      for (const u of pc.urls) {
        const stat = ps.urls?.[u.url] || {}
        console.log(
          `${id}  ${u.url}  current=${ps.current === u.url}  last=${stat.last ?? "-"}ms  ` +
            `status=${stat.status ?? "-"}  fails=${stat.fails ?? 0}  decision=${ps.lastDecision || "-"}`,
        )
      }
    }
    const page = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.status)
    const module = await fetch(`http://127.0.0.1:${port}/decision.mjs`).then((r) => r.status)
    const denied = await fetch(`http://127.0.0.1:${port}/api/state`).then((r) => r.status)
    const seed = await fetch(`http://127.0.0.1:${port}/api/seed`, { headers: { "x-urlpick-token": token } })
      .then((r) => r.json())
      .catch(() => null)
    console.log("ui:", page, "decision.mjs:", module, "api without token:", denied)
    console.log("seed:", Object.keys(seed?.providers || {}).join(", ") || "-")
    process.exit(0)
  }
}
console.log("no round finished in 20s")
process.exit(1)
