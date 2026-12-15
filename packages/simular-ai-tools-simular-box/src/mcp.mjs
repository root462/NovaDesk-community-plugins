// A small client for box's remote MCP server (streamable HTTP): one
// session per token, opened on first use and opened again when the server
// forgets it.
import { USER_AGENT } from "./types.mjs"

const PROTOCOL = "2025-06-18"
const INIT_MS = 20_000

export class McpError extends Error {}

export class BoxMcp {
  constructor(url) {
    this.url = url
    this.sessions = new Map() // token -> Promise<session id | null>
    this.nextId = 1
  }

  async post(token, body, session, signal) {
    const headers = {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "user-agent": USER_AGENT,
    }
    if (body.method !== "initialize") headers["mcp-protocol-version"] = PROTOCOL
    if (session) headers["mcp-session-id"] = session
    const response = await fetch(this.url, { method: "POST", redirect: "error", headers, body: JSON.stringify(body), signal })
    return response
  }

  async open(token, signal) {
    const id = this.nextId++
    const response = await this.post(
      token,
      { jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "box-novadesk", version: USER_AGENT.split("/")[1] } } },
      undefined,
      AbortSignal.any([signal, AbortSignal.timeout(INIT_MS)]),
    )
    const message = await this.read(response, id)
    if (message.error) throw new McpError("box MCP initialize failed (" + (message.error.code ?? "unknown") + ")")
    const session = response.headers.get("mcp-session-id")
    const ack = await this.post(token, { jsonrpc: "2.0", method: "notifications/initialized" }, session, signal)
    await ack.body?.cancel()
    return session
  }

  session(token, signal) {
    let s = this.sessions.get(token)
    if (!s) {
      s = this.open(token, signal)
      this.sessions.set(token, s)
      s.catch(() => this.sessions.delete(token))
    }
    return s
  }

  async read(response, id) {
    if (!response.ok) {
      await response.body?.cancel()
      throw Object.assign(new McpError("box MCP request failed (HTTP " + response.status + ")"), { status: response.status })
    }
    const type = response.headers.get("content-type") ?? ""
    let message
    if (type.includes("text/event-stream")) {
      const text = await response.text()
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("data:")) continue
        try {
          const parsed = JSON.parse(line.slice(5).trim())
          if (parsed?.id === id) message = parsed
        } catch {}
      }
    } else {
      try {
        message = await response.json()
      } catch {
        throw new McpError("box MCP returned invalid JSON")
      }
    }
    if (!message || message.jsonrpc !== "2.0") throw new McpError("box MCP response is invalid")
    return message
  }

  // method + params on token's session. A session the server no longer
  // knows (HTTP 404, or 400 naming the session) is opened again once.
  async request(token, method, params, signal) {
    for (let attempt = 0; ; attempt++) {
      const session = await this.session(token, signal)
      const id = this.nextId++
      const response = await this.post(token, { jsonrpc: "2.0", id, method, params }, session, signal)
      if (attempt === 0 && session && (response.status === 404 || response.status === 400)) {
        await response.body?.cancel()
        this.sessions.delete(token)
        continue
      }
      const message = await this.read(response, id)
      if (message.error) {
        const text = typeof message.error.message === "string" ? ": " + message.error.message.slice(0, 300) : ""
        throw new McpError("box MCP " + method + " failed (" + (message.error.code ?? "unknown") + ")" + text)
      }
      return message.result
    }
  }

  forget(token) {
    this.sessions.delete(token)
  }
}
