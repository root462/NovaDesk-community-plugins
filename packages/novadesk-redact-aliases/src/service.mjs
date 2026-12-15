// The page's local service: the part of the plugin that runs in novadesk's
// Bun host, outside the page's sandbox, and the only part that can touch
// settings.json. A plugin page is sandboxed with connect-src 'none', so
// it cannot fetch anything — the established shape (page-chat, window
// warmup) is that the page navigates its own frame to this service
// (novadesk.service in novadesk web, where the proxy's token is the way in;
// 127.0.0.1:<port> in the desktop window) and this service serves the
// real page at its root, under its own policy. The service then answers
// the page's relative api/state calls. novadesk's proxy expands the 'self'
// in the policy below with the proxied root's sources, which is what
// lets a sandboxed frame's fetches match in WebKit.
//
// It reads and writes exactly two keys of settings.json — redactWords and
// redactAliases — and nothing else, so the file the gateway's own save
// wrote is rewritten with only those keys changed. The gateway re-reads
// settings.json on each request (settings.Shared), so a write here takes
// effect on the next request, no restart involved.

import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { checkAliases } from "./aliases.mjs"

const MAX_BODY = 64 * 1024

// stateView is what the page needs and nothing else: the word list, the
// two matching switches as they stand, and the stand-in table. The rest
// of settings.json (keys, addresses, tokens) never leaves this process.
export function stateView(obj) {
  const aliases = obj.redactAliases && typeof obj.redactAliases === "object" && !Array.isArray(obj.redactAliases)
    ? obj.redactAliases
    : {}
  return {
    words: Array.isArray(obj.redactWords) ? obj.redactWords.map(String) : [],
    wordsAnyCase: obj.redactWordsAnyCase === true,
    wordsWhole: obj.redactWordsWhole === true,
    aliases,
  }
}

function readSettings(file) {
  let raw
  try {
    raw = fs.readFileSync(file, "utf8")
  } catch (e) {
    if (e && e.code === "ENOENT") return {} // novadesk treats a missing file as defaults
    throw e
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // a BOM, as novadesk's reader takes
  const obj = JSON.parse(raw)
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error(`${file} 不是一个 JSON 对象`)
  return obj
}

// writeSettings replaces the file whole, atomically: a temp file in the
// same folder, synced, renamed over — a reader (the gateway, per request)
// sees the old file or the new one, never half of either. The file's mode
// is kept (settings.json is 0600 where novadesk wrote it).
function writeSettings(file, obj) {
  let mode = 0o600
  try { mode = fs.statSync(file).mode & 0o777 } catch { /* new file: the default above */ }
  const tmp = `${file}.tmp-${process.pid}`
  const data = JSON.stringify(obj, null, 2) + "\n"
  const fd = fs.openSync(tmp, "w", mode)
  try {
    fs.writeFileSync(fd, data, "utf8")
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, file)
}

// applyState validates the page's table against the word list it will be
// saved with (words removed here already count as gone, words added here
// already count as present — a dormant row is one whose word is in
// neither), then rewrites the two keys. Nothing is written when the table
// is refused. Returns the new state.
export function applyState(file, body) {
  const aliases = body && typeof body === "object" ? body.aliases : undefined
  const addWords = body && Array.isArray(body.addWords) ? body.addWords.map((w) => String(w).trim()).filter(Boolean) : []
  const removeWords = body && Array.isArray(body.removeWords) ? body.removeWords.map(String) : []

  const obj = readSettings(file)
  let words = Array.isArray(obj.redactWords) ? obj.redactWords.map(String) : []
  if (removeWords.length) {
    const gone = new Set(removeWords)
    words = words.filter((w) => !gone.has(w))
  }
  for (const w of addWords) {
    if (!words.includes(w)) words.push(w)
  }
  const cleaned = checkAliases(words, obj.redactWordsAnyCase === true, aliases)

  if (words.length) obj.redactWords = words
  else delete obj.redactWords
  if (cleaned) obj.redactAliases = cleaned
  else delete obj.redactAliases
  writeSettings(file, obj)
  return stateView(obj)
}

const loopbackHost = (host) => {
  if (!host) return false
  const name = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0]
  return name === "127.0.0.1" || name === "localhost" || name === "::1"
}

function sendJSON(res, status, value) {
  const data = JSON.stringify(value)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
  })
  res.end(data)
}

const PAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "page")

// policy is the Content-Security-Policy of the page this service serves.
// frame-ancestors names every window novadesk has (a bare * does not take
// wails://, the desktop window's scheme — window-warmup's blank frame).
// The loopback sources are named beside 'self' for a frame served
// straight from this port in the desktop window: its origin is opaque
// (sandboxed), where 'self' alone matches nothing in WebKit; through
// novadesk's proxy, 'self' is expanded with the proxied root instead.
function policy(port) {
  const loop = port > 0 ? ` http://127.0.0.1:${port} http://localhost:${port}` : ""
  return [
    "frame-ancestors * wails:",
    `default-src 'self'${loop}`,
    `script-src 'self'${loop}`,
    `style-src 'self' 'unsafe-inline'${loop}`,
    `connect-src 'self'${loop}`,
  ].join("; ")
}

// pathOf is the request path with duplicate slashes collapsed: a caller
// that joins a trailing-slash base with a leading-slash path (the
// natural mistake with novadesk.service) must still land on /api/state,
// not //api/state — which a URL parse reads as a different host.
function pathOf(req) {
  const raw = (req.url || "/").split("?")[0].replace(/\/{2,}/g, "/")
  return raw.startsWith("/") ? raw : "/" + raw
}

function servePageFile(res, name, type, port) {
  let data
  try {
    data = fs.readFileSync(path.join(PAGE_DIR, name))
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
    return res.end("not found")
  }
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": data.length,
    "Content-Security-Policy": policy(port),
    "Referrer-Policy": "no-referrer",
  })
  res.end(data)
}

// createService is the HTTP service over one settings file, not yet
// listening — tests bind it to an ephemeral port. portForPolicy is the
// port it will listen on (0 = the bound port, once listening).
export function createService(file, portForPolicy = 0) {
  const server = http.createServer((req, res) => {
    // Every answer carries the wildcard, refusals included: without it a
    // sandboxed (opaque-origin) page's fetch rejects as a bare "Failed to
    // fetch" and the real status — the refusal's reason — never shows.
    res.setHeader("Access-Control-Allow-Origin", "*")
    // The sandbox's way in is the page token behind novadesk's proxy, or
    // loopback from the desktop window. A browser on another site reaches
    // 127.0.0.1 too, so the Host must name this loopback service and the
    // Origin must be absent (an HTTP client) or null (a sandboxed frame):
    // anything else is another origin asking.
    if (!loopbackHost(req.headers.host)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" })
      return res.end("forbidden host")
    }
    const origin = req.headers.origin
    if (origin !== undefined && origin !== "null") {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" })
      return res.end("forbidden origin")
    }
    const pathname = pathOf(req)
    const bound = server.address()
    const port = bound && typeof bound === "object" && bound.port > 0 ? bound.port : portForPolicy
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      })
      return res.end()
    }
    if (req.method === "GET" && pathname === "/health") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
      return res.end("ok")
    }
    // The page the plugin's page navigated this frame to: the editor
    // itself, with its script and styles beside it under this root.
    if (req.method === "GET" && pathname === "/") {
      return servePageFile(res, "app.html", "text/html; charset=utf-8", port)
    }
    if (req.method === "GET" && pathname === "/app.js") {
      return servePageFile(res, "app.js", "text/javascript; charset=utf-8", port)
    }
    if (req.method === "GET" && pathname === "/style.css") {
      return servePageFile(res, "style.css", "text/css; charset=utf-8", port)
    }
    if (req.method === "GET" && pathname === "/api/state") {
      try {
        const state = stateView(readSettings(file))
        console.log(`[redact-aliases] GET /api/state: ${state.words.length} words, ${Object.keys(state.aliases).length} stand-ins`)
        return sendJSON(res, 200, state)
      } catch (e) {
        console.log(`[redact-aliases] GET /api/state failed: ${e?.message ?? e}`)
        return sendJSON(res, 500, { error: `读不到 settings.json：${e?.message ?? e}` })
      }
    }
    if (req.method === "POST" && pathname === "/api/state") {
      const chunks = []
      let size = 0
      req.on("data", (c) => {
        size += c.length
        if (size > MAX_BODY) req.destroy()
        else chunks.push(c)
      })
      req.on("end", () => {
        let body
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
        } catch {
          return sendJSON(res, 400, { error: "请求不是 JSON" })
        }
        try {
          const state = applyState(file, body)
          console.log(`[redact-aliases] POST /api/state saved: ${state.words.length} words, ${Object.keys(state.aliases).length} stand-ins`)
          return sendJSON(res, 200, state)
        } catch (e) {
          const msg = e?.message ?? String(e)
          console.log(`[redact-aliases] POST /api/state refused: ${msg}`)
          // A refusal from checkAliases is the user's table to fix (400);
          // anything else is this service's problem (500).
          return sendJSON(res, e?.isRefusal === true ? 400 : 500, { error: msg })
        }
      })
      return
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
    res.end("not found")
  })
  return server
}

// startService listens on 127.0.0.1:port, retrying while another program
// holds the port (the previous host going away on a restart) rather than
// failing the plugin's load — the page retries its fetch meanwhile, and
// novadesk's proxy answers its own 502 page until the service is up.
export function startService(file, port) {
  const server = createService(file, port)
  const attempt = () => {
    server.once("error", (e) => {
      if (e && e.code === "EADDRINUSE") setTimeout(attempt, 200)
      // any other refusal to listen leaves the page with its retry; the
      // host log is not this plugin's to shout into
    })
    server.listen(port, "127.0.0.1")
  }
  attempt()
  return server
}
