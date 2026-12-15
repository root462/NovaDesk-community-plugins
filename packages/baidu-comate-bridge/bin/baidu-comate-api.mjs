#!/usr/bin/env node
import http from "node:http"
import { fileURLToPath } from "node:url"
import { DEFAULT_HOST, createClient } from "../src/comate-client.mjs"
import { readLocalComateLicense } from "../src/comate-auth.mjs"
import { createSessionStore } from "../src/sessions.mjs"
import { handleChatCompletions } from "../src/handler.mjs"

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

async function sendWebResponse(res, webRes) {
  res.statusCode = webRes.status
  for (const [k, v] of webRes.headers.entries()) {
    res.setHeader(k, v)
  }
  if (!webRes.body) {
    res.end()
    return
  }
  const reader = webRes.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      res.write(value)
    }
  } finally {
    res.end()
  }
}

export function createProxyServer({
  license,
  apiKey = "",
  host = DEFAULT_HOST,
  toolMode = "xml",
  sessionReuse = true,
  fetchImpl,
} = {}) {
  const sessions = sessionReuse ? createSessionStore() : undefined
  const modelCache = { at: 0, list: [] }

  const listModels = async (signal) => {
    if (modelCache.list.length && Date.now() - modelCache.at < 10 * 60 * 1000) {
      return modelCache.list
    }
    const client = createClient({ license, options: { host }, fetchImpl })
    const list = await client.listModels(signal)
    modelCache.at = Date.now()
    modelCache.list = list
    return list
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost")
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify({ ok: true, provider: "baidu-comate-bridge" }))
      return
    }

    if (apiKey) {
      const authHeader = String(req.headers.authorization || "")
      const token = authHeader.replace(/^Bearer\s+/i, "").trim()
      if (token !== apiKey) {
        res.writeHead(401, { "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ error: { message: "Invalid API key", type: "authentication_error" } }))
        return
      }
    }

    const ctrl = new AbortController()
    req.on("close", () => ctrl.abort())

    if (req.method === "GET" && /^\/v1\/models\/?$/.test(url.pathname)) {
      try {
        const list = await listModels(ctrl.signal)
        const data = list.map((m) => ({
          id: m.modelId ?? m.id,
          object: "model",
          owned_by: "baidu-comate",
          name: m.displayName || m.modelId || m.id,
        }))
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ object: "list", data }))
      } catch (err) {
        res.writeHead(err?.status || 502, { "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ error: { message: err?.message || "Failed to list models" } }))
      }
      return
    }

    if (req.method === "POST" && /^\/v1\/chat\/completions\/?$/.test(url.pathname)) {
      let body
      try {
        const raw = await readRequestBody(req)
        body = JSON.parse(raw || "{}")
      } catch {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ error: { message: "Request body must be valid JSON", type: "invalid_request_error" } }))
        return
      }
      const webRes = await handleChatCompletions({
        body,
        license,
        options: { host, toolMode },
        signal: ctrl.signal,
        sessions,
        effortHeader: req.headers["x-novadesk-effort"],
        getModelInfo: async (id) => {
          const list = await listModels(ctrl.signal).catch(() => [])
          return list.find((m) => (m.modelId ?? m.id) === id)
        },
        fetchImpl,
      })
      await sendWebResponse(res, webRes)
      return
    }

    res.writeHead(404, { "content-type": "application/json; charset=utf-8" })
    res.end(JSON.stringify({ error: { message: `Not found: ${url.pathname}`, type: "invalid_request_error" } }))
  })
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const local = readLocalComateLicense()
  const license = (process.env.COMATE_LICENSE || local?.license || "").trim()
  if (!license) {
    console.error("Missing COMATE_LICENSE env var (and no local Comate settings found).")
    process.exit(1)
  }
  const port = Number(process.env.PORT || 8181)
  const bindHost = process.env.BIND_HOST || "127.0.0.1"
  const server = createProxyServer({
    license,
    apiKey: process.env.API_KEY || "",
    host: process.env.COMATE_HOST || DEFAULT_HOST,
    toolMode: process.env.COMATE_TOOL_MODE === "mcp" ? "mcp" : "xml",
    sessionReuse: process.env.COMATE_SESSION_REUSE !== "false",
  })
  server.listen(port, bindHost, () => {
    console.log(`baidu-comate-bridge OpenAI proxy listening on http://${bindHost}:${port}/v1`)
  })
}
