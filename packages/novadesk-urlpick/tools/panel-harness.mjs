// A stand-in for novadesk's window, to try the panel the way novadesk frames it:
// a sandboxed frame of panel.html, whose messages (hello, size, options) are
// answered here. It serves the plugin's own files under the same path novadesk
// uses, and novadesk's own bridge beside them.
//
//   node tools/panel-harness.mjs [port]
// then open http://127.0.0.1:<port>/host.html
import { createServer } from "node:http"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const plugin = join(here, "..")
const port = Number(process.argv[2]) || 3470
// any 32 hex characters: novadesk's page path is a token of that shape
const token = "0123456789abcdef0123456789abcdef"
const root = `/_novadesk/plugin/${token}/`
const bridge = readFileSync(join(here, "pagebridge.js"), "utf8")

const host = `<!doctype html><meta charset="utf-8"><title>panel harness</title>
<style>body{margin:0;font:13px system-ui;background:#f6f6f8}#log{white-space:pre-wrap;padding:8px 12px;font:12px ui-monospace,monospace;color:#555}
.plugin-panel{max-width:900px;margin:12px auto;border:1px solid #ddd;border-radius:12px;background:#fff}
.row-head{padding:10px 14px;border-bottom:1px solid #eee;font-weight:600}</style>
<div class="plugin-panel"><div class="row-head">URL 选路</div><div id="body"><iframe id="f" sandbox="allow-scripts" referrerpolicy="no-referrer" style="border:0;width:100%;height:120px"></iframe></div></div>
<div id="log"></div>
<script>
const f = document.getElementById("f"), log = document.getElementById("log")
const say = (m) => { log.textContent += m + "\\n" }
f.src = ${JSON.stringify(root + "panel.html")}
const theme = { dark: false, lang: "zh", tokens: { bg: "#f6f6f8", card: "#ffffff", pane: "#ffffff", fg: "#1c1c1f", "fg-2": "#3a3a44", muted: "#6b6b76", faint: "#9a9aa6", line: "#e3e3ea", accent: "#4f46e5", "accent-soft": "#ecebff", "accent-fg": "#ffffff", green: "#15803d", red: "#b91c1c", amber: "#a16207", font: "system-ui", code: "ui-monospace" }, wall: false }
addEventListener("message", (ev) => {
  const m = ev.data
  if (!m || m.novadesk !== 1) return
  if (m.method === "size") { f.style.height = Math.min(Math.max(m.params.height, 0), 2400) + "px"; say("size " + m.params.height); return }
  if (m.method === "error") { say("error " + m.params.message); return }
  say("call " + m.method)
  let result = {}
  if (m.method === "hello") result = { ...theme, context: {}, service: "", visible: true }
  else if (m.method === "options.get") result = { port: 3461 }
  else if (m.method === "options.set") { say("options.set " + JSON.stringify(m.params.options).slice(0, 200)); result = m.params.options }
  ev.source.postMessage({ novadesk: 1, id: m.id, result }, "*")
})
</script>`

const server = createServer((req, res) => {
  const path = new URL(req.url, `http://127.0.0.1:${port}`).pathname
  if (path === "/host.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(host)
    return
  }
  if (path === root + "_novadesk/bridge.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" })
    res.end(bridge)
    return
  }
  if (path.startsWith(root)) {
    const file = path.slice(root.length)
    try {
      const body = readFileSync(join(plugin, file), "utf8")
      const type = file.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8"
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" })
      res.end(body)
      return
    } catch {
      res.writeHead(404)
      res.end("no such file")
      return
    }
  }
  res.writeHead(404)
  res.end("not here")
})

server.listen(port, "127.0.0.1", () => console.log(`panel harness on http://127.0.0.1:${port}/host.html`))
