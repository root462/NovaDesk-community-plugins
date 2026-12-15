import { readFileSync } from "node:fs"
import { join } from "node:path"
import { loadToken } from "./store.mjs"

// The panel's frame is sent here: this serves the UI and its API from one
// address, so the panel's own connect-src 'none' is no obstacle.
//
// The frame is sandboxed (sandbox allow-scripts, no allow-same-origin), so
// its documents run in an opaque origin: to the browser every fetch the UI
// makes is a cross-origin one, with an OPTIONS preflight before it, and
// 'self' in a policy matches nothing in some engines. The policy therefore
// names this service's own address beside 'self' (novadesk adds its own
// address to every 'self' when it proxies a page's service).
//
// bridge is where the window's side of the panel's messages is (novadesk's
// _novadesk/bridge.js, which paints the theme and tells the window how tall
// the panel draws): it is named in the policy, and in the HTML, only when
// the panel asked for it by its own address on this computer.
function policy(port, bridgeOrigin) {
  const own = `http://127.0.0.1:${port} http://localhost:${port}`
  const scripts = `script-src 'self' ${own}${bridgeOrigin ? ` ${bridgeOrigin}` : ""}`
  return (
    `default-src 'self'; ${scripts}; style-src 'self' 'unsafe-inline' ${own}; ` +
    `img-src 'self' data:; connect-src 'self' ${own}; base-uri 'none'; form-action 'none'; ` +
    // only a window on this computer frames the UI: another site cannot put
    // it in a frame of its own and so cannot reach its API
    `frame-ancestors http://127.0.0.1:* http://localhost:*`
  )
}

// bridgeOf is the panel's own bridge.js, and the origin it is served from,
// when the address the panel sent names one on this computer. Anything else
// is refused: a page of another site must not have a script of its own
// loaded into the UI, where the token is.
const BRIDGE =
  /^(https?|wails):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?(\/_novadesk\/plugin\/[0-9a-f]{32}\/_novadesk\/bridge\.js)$/i

function bridgeOf(url) {
  const raw = url.searchParams.get("bridge") || ""
  const m = BRIDGE.exec(raw)
  if (!m) return null
  return { src: raw, origin: `${m[1]}://${m[2]}${m[3] || ""}` }
}

const STATIC = {
  "/": ["ui.html", "text/html; charset=utf-8"],
  "/index.html": ["ui.html", "text/html; charset=utf-8"],
  "/ui.js": ["ui.js", "text/javascript; charset=utf-8"],
  "/ui.css": ["ui.css", "text/css; charset=utf-8"],
  // the UI is a module and shares the decision logic with the host
  "/decision.mjs": ["lib/decision.mjs", "text/javascript; charset=utf-8"],
}

const MAX_BODY = 256 * 1024

// The API answers the page's sandboxed frame, whose origin is opaque: it
// needs Access-Control-Allow-Origin to be read at all. What keeps another
// site out is the token, which only a page that could read this service's
// own HTML has.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST",
  "access-control-allow-headers": "x-urlpick-token, content-type",
  "access-control-max-age": "600",
  vary: "Origin",
}

function reply(status, type, body, extra = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": type,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...extra,
    },
  })
}

const json = (status, value) =>
  reply(status, "application/json; charset=utf-8", JSON.stringify(value), { ...CORS })

async function readBody(req) {
  const text = await req.text()
  if (text.length > MAX_BODY) return null
  try {
    return JSON.parse(text || "{}")
  } catch {
    return null
  }
}

// withToken puts this host's token into the UI's HTML, where ui.js reads it
// from a meta tag (an inline script would be refused by the policy), and the
// window's bridge before ui.js when the panel asked for it.
function withToken(html, token, bridge) {
  const meta = `<meta name="urlpick-token" content="${token}">`
  let out = html.includes("<head>") ? html.replace("<head>", `<head>\n${meta}`) : `${meta}\n${html}`
  if (bridge) {
    const tag = `<script src="${bridge.src}"></script>`
    // ui.js is a module, so it runs after this one whatever its place
    out = out.includes("</body>") ? out.replace("</body>", `${tag}\n</body>`) : `${out}\n${tag}`
  }
  return out
}

export function createService({ port, dir, dataDir, runner, log, onUp }) {
  // A page of another site may send a request here, but it cannot read the
  // HTML this service sends, so it cannot learn the token, and without it
  // the API answers 403. The token is kept in the data folder, so a panel
  // that is open while novadesk restarts the host goes on working.
  const token = loadToken(dataDir)
  const ctx = { port, dir, runner, log, token }
  const fetchHandler = (req) => handle(req, ctx)

  const tryServe = () => {
    try {
      return Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch: fetchHandler,
        idleTimeout: 60,
        maxRequestBodySize: MAX_BODY,
      })
    } catch (err) {
      log(`could not listen on ${port}: ${err?.code || err?.name || "error"}`)
      return null
    }
  }

  const server = tryServe()
  if (server) {
    log(`service on http://127.0.0.1:${port}/`)
    onUp?.()
  } else {
    // Another host may still hold the port while it finishes its calls.
    // The plugin's load must not wait for it; the old service keeps
    // answering, and probing, until this one takes over. Only the host
    // that holds the port is told the service is up.
    const retry = setInterval(() => {
      if (!tryServe()) return
      clearInterval(retry)
      log(`service on http://127.0.0.1:${port}/`)
      onUp?.()
    }, 5000)
    retry.unref?.()
  }
  return { up: !!server }
}

async function handle(req, { port, dir, runner, log, token }) {
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  const path = url.pathname

  if (path === "/healthz") return json(200, { ok: true })

  const host = (req.headers.get("host") || "").toLowerCase()
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return json(403, { error: "bad host" })
  }
  // The sandboxed frame's preflight. It carries Origin: null and asks for
  // the token header; the request after it must bring the token itself.
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS } })

  const file = STATIC[path]
  if (file && req.method === "GET") {
    try {
      const body = readFileSync(join(dir, file[0]), "utf8")
      const bridge = file[0] === "ui.html" ? bridgeOf(url) : null
      const sent = file[0] === "ui.html" ? withToken(body, token, bridge) : body
      // the scripts are modules, which a sandboxed frame fetches cross-origin
      const extra = { "content-security-policy": policy(port, bridge?.origin) }
      if (file[0] !== "ui.html") extra["access-control-allow-origin"] = "*"
      return reply(200, file[1], sent, extra)
    } catch {
      return json(404, { error: "missing file" })
    }
  }
  if (!path.startsWith("/api/")) return json(404, { error: "not found" })

  // The API is for this UI alone. A page of another site can reach it (the
  // frame's origin is opaque, so nothing here can tell the two apart by
  // origin), but only the UI knows the token its HTML carries.
  if (req.headers.get("x-urlpick-token") !== token) return json(403, { error: "forbidden" })
  const origin = req.headers.get("origin")
  if (
    origin &&
    origin !== "null" &&
    origin !== `http://127.0.0.1:${port}` &&
    origin !== `http://localhost:${port}`
  ) {
    return json(403, { error: "forbidden" })
  }

  if (path === "/api/state" && req.method === "GET") return json(200, runner.snapshot())
  if (path === "/api/seed" && req.method === "GET") return json(200, { providers: runner.seed() })

  if (req.method !== "POST") return json(405, { error: "method not allowed" })
  const body = await readBody(req)
  if (!body) return json(400, { error: "bad body" })

  if (path === "/api/probe") {
    const result = await Promise.race([
      runner.round("manual"),
      new Promise((resolve) => setTimeout(() => resolve({ ok: true, pending: true }), 20000)),
    ])
    return json(200, result)
  }
  if (path === "/api/apply") {
    const result = await runner.applyNow(String(body.provider || ""), String(body.url || ""))
    return json(result.ok ? 200 : 400, result)
  }
  // The UI's save: the config is the plugin's own file, so this needs
  // neither novadesk's window nor its CLI, and restarts nothing.
  if (path === "/api/config") {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(400, { ok: false, error: "config must be an object" })
    }
    const result = await runner.setConfig(body)
    return json(result.ok ? 200 : 400, result)
  }
  return json(404, { error: "not found" })
}
