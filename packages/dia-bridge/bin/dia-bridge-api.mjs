#!/usr/bin/env node
import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import readline from "node:readline/promises"
import { stdin as input, stdout as output } from "node:process"
import {
  createDeviceIdentity,
  createDiaAuthClient,
  defaultStateDir,
  parseCallbackInput,
} from "../src/dia-auth.mjs"
import { DIA_MODELS, createDiaDirectClient } from "../src/dia-client.mjs"

const DEFAULT_HOST = "127.0.0.1"
const DEFAULT_PORT = 28190
const MAX_BODY_BYTES = 20 * 1024 * 1024

function parseArgs(argv) {
  const opts = {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    apiKey: process.env.DIA_BRIDGE_API_KEY || "",
    login: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--help" || arg === "-h") opts.help = true
    else if (arg === "--login") opts.login = true
    else if (arg === "--host" && argv[i + 1]) opts.host = argv[++i]
    else if (arg === "--port" && argv[i + 1]) opts.port = Number(argv[++i]) || DEFAULT_PORT
    else if (arg === "--api-key" && argv[i + 1]) opts.apiKey = argv[++i]
  }
  return opts
}

function timingSafeMatch(expected, actual) {
  if (!expected || !actual) return false
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(actual, "utf8")
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function extractCallerKey(headers) {
  const xApiKey = typeof headers["x-api-key"] === "string" ? headers["x-api-key"].trim() : ""
  if (xApiKey) return xApiKey
  const auth = typeof headers.authorization === "string" ? headers.authorization.trim() : ""
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim()
  return ""
}

async function readBoundedBody(req, limitBytes) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limitBytes) {
      throw Object.assign(new Error(`Request body exceeds ${limitBytes} byte limit`), { status: 413 })
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function credsFilePath() {
  return path.join(defaultStateDir(), "credentials.json")
}

function loadSavedCreds() {
  try {
    return JSON.parse(fs.readFileSync(credsFilePath(), "utf8"))
  } catch {
    return null
  }
}

function saveCreds(creds) {
  const dir = defaultStateDir()
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(credsFilePath(), JSON.stringify(creds, null, 2), { mode: 0o600 })
}

async function runInteractiveLogin(authClient) {
  const rl = readline.createInterface({ input, output })
  try {
    const email = (await rl.question("Dia account email: ")).trim()
    const sso = await authClient.beginSso(email)
    console.log(`\nOpen this URL in your browser to sign in:\n${sso.redirectUrl}\n`)
    const raw = await rl.question("Paste the callback URL (or code): ")
    const { code, state } = parseCallbackInput(raw, sso.state)
    const creds = await authClient.completeSso({ email: sso.email, code, state: state || sso.state })
    saveCreds(creds)
    console.log(`Signed in as ${creds.email || creds.userId}. Credentials saved to ${credsFilePath()}`)
  } finally {
    rl.close()
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(`dia-bridge-api — Local Anthropic-compatible API server backed by Dia

Usage:
  dia-bridge-api --login                    Sign in via Dia SSO and save credentials locally
  dia-bridge-api [--host 127.0.0.1] [--port 28190]

Environment:
  DIA_REFRESH_TOKEN   Optional refresh token (overrides saved credentials)`)
    return
  }

  const deviceIdentity = createDeviceIdentity()
  const authClient = createDiaAuthClient({ deviceIdentity })

  if (opts.login) {
    await runInteractiveLogin(authClient)
    return
  }

  let cachedCreds = loadSavedCreds() || {}
  if (process.env.DIA_REFRESH_TOKEN) {
    cachedCreds = { refreshToken: process.env.DIA_REFRESH_TOKEN.trim(), accessToken: "", expiresAt: 0 }
  }

  const directClient = createDiaDirectClient({ deviceIdentity })
  const anthropicFetch = directClient.createAnthropicFetch(async ({ forceRefresh, signal }) => {
    if (!forceRefresh && cachedCreds.accessToken && (!cachedCreds.expiresAt || cachedCreds.expiresAt > Date.now() + 30_000)) {
      return cachedCreds.accessToken
    }
    if (!cachedCreds.refreshToken) {
      throw Object.assign(new Error("Not signed in. Run `dia-bridge-api --login` or set DIA_REFRESH_TOKEN."), { status: 401 })
    }
    const refreshed = await authClient.refresh(cachedCreds.refreshToken, { email: cachedCreds.email, signal })
    cachedCreds = { ...cachedCreds, ...refreshed }
    if (!process.env.DIA_REFRESH_TOKEN) saveCreds(cachedCreds)
    return cachedCreds.accessToken
  })

  const serverApiKey = opts.apiKey.trim() || `dia_local_${crypto.randomBytes(18).toString("hex")}`

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${opts.host}:${opts.port}`)
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "dia-bridge-api", authenticated: Boolean(cachedCreds.refreshToken || cachedCreds.accessToken) }))
      return
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({
          object: "list",
          has_more: false,
          data: DIA_MODELS.map((m) => ({
            id: m.id,
            type: "model",
            object: "model",
            display_name: m.name,
            created: 0,
            owned_by: "anthropic",
          })),
        }),
      )
      return
    }
    if (req.method === "POST" && (url.pathname === "/v1/messages" || url.pathname === "/v1/messages/count_tokens")) {
      const callerKey = extractCallerKey(req.headers)
      if (!timingSafeMatch(serverApiKey, callerKey)) {
        res.writeHead(401, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            type: "error",
            error: {
              type: "authentication_error",
              message: "Invalid or missing API key. Provide x-api-key or Authorization: Bearer <key>.",
            },
          }),
        )
        return
      }

      let bodyBuf
      try {
        bodyBuf = await readBoundedBody(req, MAX_BODY_BYTES)
      } catch (err) {
        const status = err?.status === 413 ? 413 : 400
        res.writeHead(status, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            type: "error",
            error: {
              type: status === 413 ? "request_too_large" : "invalid_request_error",
              message: err?.message || "Invalid request body",
            },
          }),
        )
        return
      }

      const ac = new AbortController()
      const onClose = () => {
        if (!res.writableEnded) ac.abort()
      }
      req.on("close", onClose)
      res.on("close", onClose)

      try {
        const webResp = await anthropicFetch(url.toString(), {
          method: "POST",
          headers: req.headers,
          body: bodyBuf,
          signal: ac.signal,
        })
        if (ac.signal.aborted || res.writableEnded) return
        const headers = Object.fromEntries(webResp.headers.entries())
        res.writeHead(webResp.status, headers)
        if (webResp.body) {
          for await (const chunk of webResp.body) {
            if (ac.signal.aborted || res.writableEnded) break
            res.write(chunk)
          }
        }
        if (!res.writableEnded) res.end()
      } catch (err) {
        if (ac.signal.aborted || err?.name === "AbortError") {
          if (!res.writableEnded) res.end()
          return
        }
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" })
          res.end(
            JSON.stringify({
              type: "error",
              error: { type: "api_error", message: err?.message || "Upstream request failed" },
            }),
          )
        } else if (!res.writableEnded) {
          res.end()
        }
      } finally {
        req.off("close", onClose)
        res.off("close", onClose)
      }
      return
    }
    res.writeHead(404, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "Not found" } }))
  })

  server.listen(opts.port, opts.host, () => {
    console.log(`dia-bridge-api listening on http://${opts.host}:${opts.port}`)
    if (!opts.apiKey.trim()) {
      console.log(`Generated session API key (set DIA_BRIDGE_API_KEY to override): ${serverApiKey}`)
    }
  })
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exitCode = 1
})
