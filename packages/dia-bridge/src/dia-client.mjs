import crypto from "node:crypto"
import {
  CLOUDFLARE_BLOCK_MESSAGE,
  DEFAULT_CLIENT_VERSION,
  DEFAULT_ENVIRONMENT,
  fetchViaNodeHttp,
  hasProxyEnv,
  isCloudflareBlock,
} from "./dia-auth.mjs"
import {
  DIA_ALLOWED_TOOLS,
  bridgeStream,
  buildBridgePrompt,
  injectSystem,
  repairToolPairs,
  rewriteHistory,
  splitTools,
} from "./tool-bridge.mjs"
import {
  createEncryptionContext,
  decryptErrorBody,
  decryptSseLines,
  deriveSessionKey,
  generateEcdhKeyPair,
  iterLinesFromBody,
  parseContextHeader,
  sealBody,
} from "./watchtower.mjs"

export const DEFAULT_API_BASE = "https://ai-service.diabrowser.engineering/claude/messages"
export const ANTHROPIC_VERSION = "2023-06-01"
export const ANTHROPIC_BETA = [
  "claude-code-20250219",
  "interleaved-thinking-2025-05-14",
  "web-search-2025-03-05",
  "thinking-token-count-2026-05-13",
  "tool-search-tool-2025-10-19",
  "effort-2025-11-24",
]

export const DIA_MODELS = Object.freeze([
  { id: "claude-opus-5-5", name: "Dia · Claude Opus 5.5", context: 200000, output: 32000, reasoning: true },
  { id: "claude-opus-5", name: "Dia · Claude Opus 5", context: 200000, output: 32000, reasoning: true },
  { id: "claude-opus-4-8", name: "Dia · Claude Opus 4.8", context: 200000, output: 32000, reasoning: true },
  { id: "claude-opus-4-6", name: "Dia · Claude Opus 4.6", context: 200000, output: 32000, reasoning: true },
  { id: "claude-sonnet-5-5", name: "Dia · Claude Sonnet 5.5", context: 200000, output: 16384, reasoning: true },
  { id: "claude-sonnet-5", name: "Dia · Claude Sonnet 5", context: 200000, output: 16384, reasoning: true },
  { id: "claude-haiku-5-5", name: "Dia · Claude Haiku 5.5", context: 200000, output: 8192, reasoning: false },
])

const STREAM_EVENT_TYPES = new Set([
  "message_start",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "message_delta",
  "message_stop",
  "ping",
  "error",
])

/**
 * Dia 服务端反滥用（counterabuse）拦截状态码。
 * 2026-12-07 后端（x-version-info: 2026-12-07T20:16:34Z 8baef99）起，
 * 非官方客户端的直连请求会被该策略层以 470 拒绝，内容为：
 *   {"success":false,"error":{"code":"suspicious_activity","status_code":470,
 *    "message":"request blocked by counterabuse","error":null}}
 * 加密通道（/key-exchange、x-bcny-*）本身仍然正常，因此重写加密算法没有意义，
 * 唯一可行方向是把请求交回本机官方客户端发出（本地 Dia 浏览器后台模式）。
 */
export const COUNTERABUSE_STATUS = 470

export const COUNTERABUSE_MESSAGE =
  "Dia 服务端反滥用策略拦截（HTTP 470 suspicious_activity / counterabuse）：官方后端不再放行非官方客户端的直连请求。" +
  "请改用本地 Dia 浏览器后台模式（provider api key 填 local，或开启 local_browser 选项），由本机官方客户端发出请求。" +
  " / Dia upstream blocked this request with HTTP 470 counterabuse. Switch to the local Dia browser mode (API key: local, or enable the local_browser option) so the official local client performs the call."

export function isCounterabuse(status, text) {
  if (Number(status) === COUNTERABUSE_STATUS) return true
  const low = String(text || "").toLowerCase()
  if (!low) return false
  return low.includes("suspicious_activity") || low.includes("counterabuse")
}

export class DiaApiError extends Error {
  constructor(message, { status = 500, retryAfter = null, blocked = false, counterabuse = false } = {}) {
    super(message)
    this.name = "DiaApiError"
    this.status = status
    this.retryAfter = retryAfter
    this.blocked = blocked
    this.counterabuse = counterabuse
  }
}

export function stripModelPrefix(model) {
  const raw = String(model || "").trim()
  return raw.replace(/^(?:dia-plugin|dia)\//, "")
}

function textOf(content) {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block
        if (block && typeof block === "object" && block.type === "text") return String(block.text || "")
        return ""
      })
      .filter(Boolean)
      .join("\n")
  }
  return ""
}

export function deriveStableSessionId(accountKey, messages) {
  let seed = String(accountKey || "")
  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (msg && typeof msg === "object" && msg.role === "user") {
        seed += `\0${textOf(msg.content)}`
        break
      }
    }
  }
  if (!seed.replace(/\0/g, "")) return crypto.randomUUID()
  const bytes = crypto.createHash("sha256").update(seed, "utf8").digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function headerValue(headers, name) {
  if (!headers) return ""
  if (typeof headers.get === "function") return headers.get(name) || ""
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v || "")
  }
  return ""
}

export function resolveSessionId(body, headers) {
  for (const key of ["x-session-id", "x-bcny-session-id", "x-claude-code-session-id"]) {
    const val = headerValue(headers, key).trim()
    if (val) return val
  }
  const metaUser = body?.metadata?.user_id
  if (typeof metaUser === "string") {
    try {
      const parsed = JSON.parse(metaUser)
      if (parsed && typeof parsed.session_id === "string" && parsed.session_id.trim()) {
        return parsed.session_id.trim()
      }
    } catch {
      // ignore non-JSON user_id
    }
  }
  return deriveStableSessionId("", body?.messages)
}

function safetyDetail(ev) {
  const result = String(ev?.result || "").trim().toLowerCase()
  if (["", "allowed", "ok", "pass", "passed"].includes(result)) return ""
  let detail = String(ev?.error || "").trim()
  if (!detail && Array.isArray(ev?.advisories) && ev.advisories.length > 0) {
    detail = ev.advisories
      .map((a) => (a && typeof a === "object" ? String(a.message || "") : String(a)))
      .filter(Boolean)
      .join("; ")
  }
  return detail || `Safety check failed (result=${result})`
}

export function buildChatPayload(
  body,
  {
    sessionId = "",
    allowedTools = DIA_ALLOWED_TOOLS,
    bridgeTools = true,
    deviceId = "",
    accountUuid = "",
  } = {},
) {
  const payload = {}
  for (const key of ["system", "messages", "model", "max_tokens", "temperature", "tool_choice", "stop_sequences"]) {
    if (body && key in body && body[key] !== undefined) {
      payload[key] = body[key]
    }
  }
  if (payload.model) {
    payload.model = stripModelPrefix(payload.model)
  }

  const choice = body?.tool_choice
  let tools = body?.tools
  if (choice && typeof choice === "object" && choice.type === "none") {
    delete payload.tool_choice
    tools = null
  }

  let native = []
  let bridged = []
  if (Array.isArray(tools) && tools.length > 0) {
    if (allowedTools === null) {
      native = tools
    } else {
      const split = splitTools(tools, allowedTools)
      native = split.native
      bridged = split.bridged
    }
  }

  const shouldBridge = typeof bridgeTools === "function" ? Boolean(bridgeTools()) : Boolean(bridgeTools)
  if (native.length > 0) {
    payload.tools = native
  }
  if (bridged.length > 0 && shouldBridge) {
    payload.system = injectSystem(payload.system, buildBridgePrompt(bridged, choice))
    const bridgedNames = bridged.map((t) => String(t?.name || "")).filter(Boolean)
    if (Array.isArray(payload.messages)) {
      payload.messages = rewriteHistory(payload.messages, bridgedNames, allowedTools)
    }
    if (
      choice &&
      typeof choice === "object" &&
      (bridgedNames.includes(choice.name) || (native.length === 0 && (choice.type === "any" || choice.type === "tool")))
    ) {
      delete payload.tool_choice
    }
  }
  if (Array.isArray(payload.messages)) {
    const { messages } = repairToolPairs(payload.messages)
    payload.messages = messages
  }

  payload.model = payload.model || DIA_MODELS[0].id
  payload.anthropic_version = "vertex-2023-10-16"
  payload.feature = "clia"
  payload.sub_feature = "chat"
  payload.thinking = body?.thinking || { type: "adaptive", display: "summarized" }
  payload.output_config = body?.output_config || { effort: "medium" }
  payload.qos = "user_blocking"
  payload.stream = true
  payload.metadata = {
    user_id: JSON.stringify({
      device_id: deviceId || "",
      account_uuid: accountUuid || "",
      session_id: sessionId || crypto.randomUUID(),
    }),
  }
  return payload
}

function anthropicErrorJson(status, message, kind) {
  const errorType =
    kind ||
    (status === 401
      ? "authentication_error"
      : status === 429
        ? "rate_limit_error"
        : status >= 400 && status < 500
          ? "invalid_request_error"
          : "api_error")
  return new Response(
    JSON.stringify({
      type: "error",
      error: { type: errorType, message: String(message || "Dia API error") },
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    },
  )
}

export function createDiaDirectClient({
  apiBase = DEFAULT_API_BASE,
  clientVersion = DEFAULT_CLIENT_VERSION,
  environment = DEFAULT_ENVIRONMENT,
  deviceIdentity = null,
  bridgeTools = true,
  allowedTools = DIA_ALLOWED_TOOLS,
  fetchImpl = globalThis.fetch,
  fallbackFetch = null,
} = {}) {
  const apiUrl = new URL(apiBase)
  const chatPath = apiUrl.pathname || "/claude/messages"
  const keyExchangeUrl = new URL("/key-exchange", apiUrl.origin).toString()
  const cfFallback =
    typeof fallbackFetch === "function"
      ? fallbackFetch
      : fetchImpl === globalThis.fetch && !hasProxyEnv()
        ? fetchViaNodeHttp
        : null

  async function fetchWithCfFallback(url, init) {
    const resp = await fetchImpl(url, init)
    if (resp.status === 403 && cfFallback) {
      const text = await resp.text()
      if (isCloudflareBlock(403, text)) {
        try {
          return await cfFallback(url, init)
        } catch {
          // fall through to original 403 response
        }
      }
      return new Response(text, { status: resp.status, headers: resp.headers })
    }
    return resp
  }

  // Cache Watchtower sessions per token fingerprint so multiple accounts don't collide.
  const wtSessions = new Map()

  function tokenCacheKey(accessToken) {
    return crypto.createHash("sha256").update(String(accessToken || "")).digest("hex").slice(0, 16)
  }

  function buildHeaders({ accessToken, stream = true, sessionId = "", endpointPath = chatPath }) {
    const headers = {
      Accept: stream ? "text/event-stream" : "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "X-Client-Version": clientVersion,
      "X-Request-Environment": environment,
    }
    if (endpointPath === chatPath) {
      headers["Anthropic-Version"] = ANTHROPIC_VERSION
      headers["Anthropic-Beta"] = ANTHROPIC_BETA.join(",")
      headers["X-BCNY-Message-Id"] = crypto.randomUUID().toUpperCase()
      headers["X-BCNY-DLP-Resource-Reporting"] = "1"
      if (sessionId) headers["X-BCNY-Session-Id"] = sessionId
    } else {
      headers["Cache-Control"] = "no-cache"
      headers["X-Request-Id"] = crypto.randomUUID().toUpperCase()
    }
    if (deviceIdentity) {
      try {
        headers["X-Dia-Device-Id"] = deviceIdentity.signedDeviceHeader()
      } catch {
        // non-fatal
      }
    }
    return headers
  }

  async function establishKey(accessToken, { signal } = {}) {
    const { ecdh, clientPublicKeyBase64 } = generateEcdhKeyPair()
    const headers = buildHeaders({ accessToken, stream: false, endpointPath: "/key-exchange" })
    const resp = await fetchWithCfFallback(keyExchangeUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ clientPublicKey: clientPublicKeyBase64 }),
      signal,
    })
    const text = await resp.text()
    if (!resp.ok) {
      if (isCloudflareBlock(resp.status, text)) {
        throw new DiaApiError(CLOUDFLARE_BLOCK_MESSAGE, { status: resp.status, blocked: true })
      }
      if (isCounterabuse(resp.status, text)) {
        throw new DiaApiError(COUNTERABUSE_MESSAGE, {
          status: resp.status,
          blocked: true,
          counterabuse: true,
        })
      }
      throw new DiaApiError(`Dia key-exchange HTTP ${resp.status}: ${text.slice(0, 300)}`, { status: resp.status })
    }
    let data
    try {
      data = JSON.parse(text)
    } catch {
      throw new DiaApiError("Dia key-exchange returned non-JSON", { status: resp.status })
    }
    if (data && typeof data.result === "object" && data.result) {
      data = data.result
    }
    if (!data?.serverEphemeralPublicKey || !data?.encryptedSharedSecret) {
      throw new DiaApiError("Invalid Dia key-exchange response", { status: resp.status })
    }
    const sessionKey = deriveSessionKey(ecdh, data.serverEphemeralPublicKey)
    const session = {
      sessionKey,
      encryptedSharedSecret: String(data.encryptedSharedSecret),
      scope: String(data.scope || ""),
    }
    wtSessions.set(tokenCacheKey(accessToken), session)
    return session
  }

  async function openRawStream(payload, { accessToken, sessionId, signal, retriedKey = false }) {
    const keyId = tokenCacheKey(accessToken)
    let wt = wtSessions.get(keyId)
    if (!wt) {
      wt = await establishKey(accessToken, { signal })
    }
    const encCtx = createEncryptionContext(wt.sessionKey)
    const wireBody = sealBody(Buffer.from(JSON.stringify(payload), "utf8"), encCtx, {
      method: "POST",
      path: chatPath,
    })
    const headers = buildHeaders({ accessToken, stream: true, sessionId, endpointPath: chatPath })
    headers["Content-Type"] = "application/octet-stream"
    headers["x-bcny-encryption-context"] = encCtx.contextHeader
    headers["x-server-data-encrypted"] = wt.encryptedSharedSecret

    const resp = await fetchWithCfFallback(apiBase, {
      method: "POST",
      headers,
      body: wireBody,
      signal,
    })

    if (!resp.ok) {
      const errText = await resp.text()
      const decrypted = decryptErrorBody(errText, resp.headers, wt.sessionKey, {
        path: chatPath,
        status: String(resp.status),
      })
      const detail = decrypted || errText
      if (!retriedKey && (resp.status === 400 || resp.status === 401) && /watchtower|encrypt|key|decrypt/i.test(detail)) {
        wtSessions.delete(keyId)
        return openRawStream(payload, { accessToken, sessionId, signal, retriedKey: true })
      }
      const blocked = isCloudflareBlock(resp.status, detail)
      const counterabuse = isCounterabuse(resp.status, detail) || isCounterabuse(resp.status, errText)
      const ra = resp.headers.get("retry-after")
      const retryAfter = ra && Number.isFinite(Number(ra)) ? Number(ra) : null
      const message = counterabuse
        ? COUNTERABUSE_MESSAGE
        : blocked
          ? CLOUDFLARE_BLOCK_MESSAGE
          : `Dia AI HTTP ${resp.status}: ${detail.slice(0, 500)}`
      throw new DiaApiError(message, {
        status: resp.status,
        retryAfter,
        blocked: blocked || counterabuse,
        counterabuse,
      })
    }

    async function* parseEvents() {
      const isEncrypted = String(resp.headers.get("x-response-encrypted") || "").toLowerCase() === "true"
      const lines = iterLinesFromBody(resp.body)
      if (isEncrypted) {
        const ctxHeader = resp.headers.get("x-bcny-encryption-context") || ""
        if (!ctxHeader) {
          throw new DiaApiError("Encrypted Dia response missing x-bcny-encryption-context", { status: resp.status })
        }
        const respCtx = parseContextHeader(ctxHeader)
        for await (const { plain } of decryptSseLines(lines, wt.sessionKey, respCtx, {
          path: chatPath,
          status: String(resp.status),
        })) {
          try {
            yield JSON.parse(plain.toString("utf8"))
          } catch {
            // ignore non-JSON frame
          }
        }
        return
      }
      for await (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line.startsWith("data:")) continue
        const dataText = line.slice(5).trim()
        if (!dataText || dataText === "[DONE]") continue
        try {
          yield JSON.parse(dataText)
        } catch {
          // ignore non-JSON line
        }
      }
    }

    return parseEvents()
  }

  async function* streamMessages(body, { accessToken, headers, signal } = {}) {
    const shouldBridge = typeof bridgeTools === "function" ? Boolean(bridgeTools()) : Boolean(bridgeTools)
    const sessionId = resolveSessionId(body, headers)
    const payload = buildChatPayload(body, {
      sessionId,
      allowedTools,
      bridgeTools: shouldBridge,
      deviceId: deviceIdentity ? deviceIdentity.getDeviceId() : "",
    })
    const rawEvents = await openRawStream(payload, { accessToken, sessionId, signal })
    const source = shouldBridge ? bridgeStream(rawEvents) : rawEvents
    for await (const ev of source) {
      if (!ev || typeof ev !== "object") continue
      const kind = String(ev.type || "message")
      if (kind === "safety_check_result") {
        const detail = safetyDetail(ev)
        if (detail) {
          yield {
            event: "error",
            data: { type: "error", error: { type: "invalid_request_error", message: detail } },
          }
        }
        continue
      }
      if (kind === "error") {
        const err = ev.error && typeof ev.error === "object" ? ev.error : {}
        const detail = String(err.message || err.type || "Upstream Dia stream error")
        yield {
          event: "error",
          data: { type: "error", error: { type: "api_error", message: detail } },
        }
        continue
      }
      if (!STREAM_EVENT_TYPES.has(kind)) continue
      yield { event: kind, data: ev }
    }
  }

  async function completeMessages(body, opts = {}) {
    let actualModel = stripModelPrefix(body?.model || DIA_MODELS[0].id)
    let messageId = `msg_${crypto.randomBytes(12).toString("hex")}`
    const blocks = new Map()
    const jsonBufs = new Map()
    let stopReason = "end_turn"
    const usage = { input_tokens: 0, output_tokens: 0 }
    let sawMessageStop = false

    for await (const { data: ev } of streamMessages(body, opts)) {
      const type = ev.type
      const index = Number(ev.index ?? 0)
      if (type === "message_start") {
        if (ev.message?.model) actualModel = String(ev.message.model)
        if (ev.message?.id) messageId = String(ev.message.id)
        if (ev.message?.usage?.input_tokens) usage.input_tokens = Number(ev.message.usage.input_tokens)
      } else if (type === "content_block_start") {
        const block = { ...(ev.content_block || {}) }
        if (block.type === "tool_use") {
          block.input = {}
          jsonBufs.set(index, [])
        }
        blocks.set(index, block)
      } else if (type === "content_block_delta") {
        const block = blocks.get(index)
        if (!block) continue
        const delta = ev.delta || {}
        if (delta.type === "text_delta") {
          block.text = `${block.text || ""}${delta.text || ""}`
        } else if (delta.type === "thinking_delta") {
          block.thinking = `${block.thinking || ""}${delta.thinking || ""}`
        } else if (delta.type === "signature_delta") {
          block.signature = `${block.signature || ""}${delta.signature || ""}`
        } else if (delta.type === "input_json_delta") {
          if (!jsonBufs.has(index)) jsonBufs.set(index, [])
          jsonBufs.get(index).push(String(delta.partial_json || ""))
        }
      } else if (type === "content_block_stop") {
        const raw = (jsonBufs.get(index) || []).join("")
        jsonBufs.delete(index)
        const block = blocks.get(index)
        if (block && block.type === "tool_use" && raw) {
          try {
            block.input = JSON.parse(raw)
          } catch {
            block.input = { raw }
          }
        }
      } else if (type === "message_delta") {
        if (ev.delta?.stop_reason) stopReason = String(ev.delta.stop_reason)
        if (ev.usage?.output_tokens) usage.output_tokens = Number(ev.usage.output_tokens)
      } else if (type === "message_stop") {
        sawMessageStop = true
      } else if (type === "error") {
        throw new DiaApiError(ev.error?.message || "Dia stream error", { status: 400 })
      }
    }

    if (!sawMessageStop) {
      throw new DiaApiError("Dia upstream stream terminated before message_stop", { status: 502 })
    }

    let content = [...blocks.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, b]) => b)
      .filter((b) => b.type !== "text" || String(b.text || "").trim().length > 0)

    if (content.some((b) => b.type === "tool_use")) {
      stopReason = "tool_use"
    }
    if (content.length === 0) {
      content = [{ type: "text", text: "" }]
    }
    if (!usage.input_tokens) {
      usage.input_tokens = Math.max(1, Math.floor(JSON.stringify(body || {}).length / 4))
    }
    if (!usage.output_tokens) {
      const textLen = content
        .filter((b) => b.type === "text")
        .reduce((sum, b) => sum + String(b.text || "").length, 0)
      usage.output_tokens = Math.max(1, Math.floor(textLen / 4))
    }

    return {
      id: messageId,
      type: "message",
      role: "assistant",
      model: actualModel,
      content,
      stop_reason: stopReason,
      stop_sequence: null,
      usage,
    }
  }

  function createAnthropicFetch(getAccessToken) {
    return async function diaAnthropicFetch(input, init = {}) {
      const urlStr = typeof input === "string" ? input : input?.url || ""
      const pathname = (() => {
        try {
          return new URL(urlStr).pathname
        } catch {
          return urlStr
        }
      })()

      let body = {}
      if (init.body !== undefined && init.body !== null) {
        try {
          const rawText = typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8")
          body = JSON.parse(rawText)
        } catch {
          return anthropicErrorJson(400, "Invalid JSON request body", "invalid_request_error")
        }
      }

      if (pathname.endsWith("/count_tokens")) {
        const inputTokens = Math.max(1, Math.floor(JSON.stringify(body).length / 4))
        return new Response(JSON.stringify({ input_tokens: inputTokens }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }

      let accessToken
      try {
        accessToken = await getAccessToken({ forceRefresh: false, signal: init.signal })
      } catch (err) {
        return anthropicErrorJson(err?.status || 401, err?.message || "Dia authentication failed", "authentication_error")
      }

      const execute = async (token) => {
        if (body.stream !== true) {
          const msg = await completeMessages(body, {
            accessToken: token,
            headers: init.headers,
            signal: init.signal,
          })
          return new Response(JSON.stringify(msg), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        }

        const events = streamMessages(body, {
          accessToken: token,
          headers: init.headers,
          signal: init.signal,
        })
        // Pull the first event before sending 200 so HTTP errors (401/429/403) propagate as status codes!
        const first = await events.next()
        const encoder = new TextEncoder()
        const stream = new ReadableStream({
          async start(controller) {
            let sawStopOrError = false
            try {
              if (!first.done && first.value) {
                const { event, data } = first.value
                if (event === "message_stop" || event === "error") sawStopOrError = true
                controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
              }
              for await (const { event, data } of events) {
                if (event === "message_stop" || event === "error") sawStopOrError = true
                controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
              }
              if (!sawStopOrError) {
                const errEv = {
                  type: "error",
                  error: {
                    type: "api_error",
                    message: "Dia upstream stream terminated before message_stop",
                  },
                }
                controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify(errEv)}\n\n`))
              }
              controller.close()
            } catch (err) {
              const status = err?.status || 500
              const kind =
                status === 401 ? "authentication_error" : status === 429 ? "rate_limit_error" : "api_error"
              const errFrame = { type: "error", error: { type: kind, message: err?.message || "Dia stream error" } }
              controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify(errFrame)}\n\n`))
              controller.close()
            }
          },
        })
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
          },
        })
      }

      try {
        return await execute(accessToken)
      } catch (err) {
        if (err?.status === 401) {
          try {
            const refreshed = await getAccessToken({ forceRefresh: true, signal: init.signal })
            if (refreshed && refreshed !== accessToken) {
              return await execute(refreshed)
            }
          } catch (refreshErr) {
            return anthropicErrorJson(
              refreshErr?.status || 401,
              refreshErr?.message || err.message,
              "authentication_error",
            )
          }
        }
        const resp = anthropicErrorJson(err?.status || 502, err?.message || "Dia request failed")
        if (err?.retryAfter) {
          resp.headers.set("retry-after", String(err.retryAfter))
        }
        if (err?.counterabuse) {
          // Lets the provider layer retry this same request through the local Dia browser.
          resp.headers.set("x-dia-counterabuse", "1")
        }
        return resp
      }
    }
  }

  return {
    establishKey,
    streamMessages,
    completeMessages,
    createAnthropicFetch,
    clearKeyCache() {
      wtSessions.clear()
    },
  }
}
