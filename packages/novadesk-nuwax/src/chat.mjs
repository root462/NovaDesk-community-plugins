import { createHash, randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { PATHS } from "./config.mjs"
import { contentParts, uploadAttachments } from "./media.mjs"
import {
  ERROR_TEXT,
  NuwaxError,
  failureForResponse,
  failureFromText,
  parseObjectOrNull,
  request,
  responseData,
  sanitizeText,
} from "./http.mjs"

export const SESSION_HEADER = "x-novadesk-session"

const HISTORY_LIMIT = 20000
const SESSION_LIMIT = 500
const MEDIA_ONLY_MESSAGE = "请查看附件"
const agentIds = new Map()
const sessionStores = new Map()

function lastUserIndex(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role !== "user") continue
    const parts = contentParts(messages[index]?.content)
    if (parts.text.trim() || parts.media.length > 0) return index
  }
  return -1
}

function firstUserText(messages) {
  for (const message of messages) {
    if (message?.role !== "user") continue
    const text = contentParts(message?.content).text.trim()
    if (text) return text
  }
  return ""
}

function historyLine(message) {
  const parts = contentParts(message?.content)
  const placeholders = parts.media.map((item) => (item.kind === "video" ? "[视频]" : "[图片]")).join(" ")
  const body = [parts.text.trim(), placeholders].filter(Boolean).join("\n")
  if (!body) return ""
  if (message?.role === "user") return `用户: ${body}`
  if (message?.role === "assistant") return `助手: ${body}`
  return ""
}

function historyText(messages, lastIndex) {
  const lines = []
  for (const message of messages.slice(0, lastIndex)) {
    const line = historyLine(message)
    if (line) lines.push(line)
  }
  const history = lines.join("\n")
  return history.length > HISTORY_LIMIT ? history.slice(-HISTORY_LIMIT) : history
}

function accountKeyOf(auth) {
  const explicit = String(auth?.uid ?? auth?.accountId ?? "").trim()
  if (explicit) return explicit
  return String(auth?.access ?? auth?.ticket ?? auth?.cookie ?? auth?.key ?? "").trim()
}

function conversationKey({ auth, sessionId, messages }) {
  const session = String(sessionId ?? "").trim()
  if (session) return `session:${session}`
  const digest = createHash("sha256").update(`${accountKeyOf(auth)}\n${firstUserText(messages)}`).digest("hex")
  return `account:${digest.slice(0, 16)}`
}

function sessionFile() {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "novadesk", "nuwax-sessions.json")
}

function sessionStore() {
  const path = sessionFile()
  const cached = sessionStores.get(path)
  if (cached) return cached
  let accounts = {}
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"))
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) accounts = parsed
  } catch {}
  const store = { path, accounts }
  sessionStores.set(path, store)
  return store
}

function trimSessions(accounts) {
  const rows = []
  for (const [account, sessions] of Object.entries(accounts)) {
    if (!sessions || typeof sessions !== "object") continue
    for (const [key, entry] of Object.entries(sessions)) rows.push({ account, key, at: Number(entry?.at) || 0 })
  }
  if (rows.length <= SESSION_LIMIT) return
  rows.sort((left, right) => left.at - right.at)
  for (const row of rows.slice(0, rows.length - SESSION_LIMIT)) delete accounts[row.account]?.[row.key]
  for (const account of Object.keys(accounts)) {
    if (Object.keys(accounts[account] ?? {}).length === 0) delete accounts[account]
  }
}

function saveSessions(store) {
  try {
    mkdirSync(dirname(store.path), { recursive: true })
    const temporary = `${store.path}.tmp`
    writeFileSync(temporary, JSON.stringify(store.accounts), { mode: 0o600 })
    renameSync(temporary, store.path)
  } catch {}
}

function conversationOf(auth, sessionKey) {
  const entry = sessionStore().accounts[accountKeyOf(auth) || "-"]?.[sessionKey]
  const conversationId = entry?.conversationId
  if (conversationId === undefined || conversationId === null || String(conversationId).trim() === "") return undefined
  return conversationId
}

function rememberConversation({ auth, sessionKey, conversationId }) {
  const store = sessionStore()
  const account = accountKeyOf(auth) || "-"
  const sessions = (store.accounts[account] ??= {})
  sessions[sessionKey] = { conversationId, at: Date.now() }
  trimSessions(store.accounts)
  saveSessions(store)
}

function forgetConversation({ auth, sessionKey }) {
  const store = sessionStore()
  const account = accountKeyOf(auth) || "-"
  const sessions = store.accounts[account]
  if (!sessions?.[sessionKey]) return
  delete sessions[sessionKey]
  if (Object.keys(sessions).length === 0) delete store.accounts[account]
  saveSessions(store)
}

async function defaultAgentId({ auth, signal }) {
  const account = accountKeyOf(auth) || "-"
  const cached = agentIds.get(account)
  if (cached) return cached
  const data = await responseData(await request({ auth, path: PATHS.tenantConfig, method: "GET", signal }))
  const agentId = Number(data?.defaultAgentId)
  if (!Number.isInteger(agentId) || agentId <= 0) {
    throw new NuwaxError("租户配置没有默认智能体", { status: 502, code: "missing_agent" })
  }
  agentIds.set(account, agentId)
  return agentId
}

async function createConversation({ auth, signal }) {
  const agentId = await defaultAgentId({ auth, signal })
  const data = await responseData(
    await request({ auth, path: PATHS.conversationCreate, method: "POST", body: { agentId }, signal }),
  )
  const conversationId = data?.id
  if (conversationId === undefined || conversationId === null || String(conversationId).trim() === "") {
    throw new NuwaxError("建会话没有返回会话 id", { status: 502, code: "missing_conversation" })
  }
  return conversationId
}

function modelIdOf(body) {
  const raw = body?.model
  if (raw === undefined || raw === null) return undefined
  if (typeof raw === "string" && raw.trim() === "") return undefined
  return raw
}

function eventOfFrame(frame) {
  for (const line of String(frame ?? "").split("\n")) {
    const text = line.trim()
    if (!text.startsWith("data:")) continue
    const payload = text.slice(5).trim()
    if (!payload) continue
    const value = parseObjectOrNull(payload)
    if (value) return value
  }
  return null
}

async function* eventsOf(upstream) {
  if (!upstream.body) return
  const decoder = new TextDecoder()
  let buffer = ""
  for await (const chunk of upstream.body) {
    buffer += decoder.decode(chunk, { stream: true })
    let boundary = buffer.indexOf("\n\n")
    while (boundary >= 0) {
      const event = eventOfFrame(buffer.slice(0, boundary))
      buffer = buffer.slice(boundary + 2)
      if (event) yield event
      boundary = buffer.indexOf("\n\n")
    }
  }
  const tail = eventOfFrame(buffer)
  if (tail) yield tail
}

function failureOfEvent(event) {
  if (event?.eventType === "ERROR") {
    const data = event.data ?? {}
    const message =
      [data.error, data.message, event.error, event.message].find((value) => typeof value === "string" && value.trim()) ??
      ERROR_TEXT.upstreamFailed
    return failureFromText(message, String(event.code ?? data.code ?? ""))
  }
  if (event?.eventType === "MESSAGE" && String(event.data?.finishReason ?? "").toUpperCase() === "ERROR") {
    const message = String(event.data?.text ?? "").trim() || ERROR_TEXT.upstreamFailed
    return failureFromText(message, /会话不存在/.test(message) ? "conversation_missing" : "")
  }
  if (event?.eventType === "FINAL_RESULT" && event.data?.success === false) {
    const message =
      [event.data?.message, event.data?.error].find((value) => typeof value === "string" && value.trim()) ??
      ERROR_TEXT.upstreamFailed
    return failureFromText(message)
  }
  return null
}

function textDeltaOf(state, text) {
  if (!text) return ""
  state.text += text
  return text
}

function isContentEvent(event) {
  if (event?.eventType !== "MESSAGE") return false
  if (String(event.data?.type ?? "").toUpperCase() === "THINK") return false
  return typeof event.data?.text === "string" && event.data.text.length > 0
}

async function primeEvents(events) {
  const buffered = []
  for (;;) {
    const { value, done } = await events.next()
    if (done) return { buffered, failure: null }
    const failure = failureOfEvent(value)
    if (failure) return { buffered, failure }
    buffered.push(value)
    if (isContentEvent(value)) return { buffered, failure: null }
  }
}

async function* replayEvents(buffered, events) {
  for (const event of buffered) yield event
  for await (const event of events) yield event
}

function reasoningDeltaOf(state, text) {
  if (!text) return ""
  state.reasoning += text
  return text
}

function reasoningTextOf(data) {
  if (typeof data?.think === "string" && data.think) return data.think
  return typeof data?.text === "string" ? data.text : ""
}

function applyEvent(state, event) {
  if (event?.eventType === "MESSAGE") {
    if (String(event.data?.type ?? "").toUpperCase() === "THINK") {
      return { content: "", reasoning: reasoningDeltaOf(state, reasoningTextOf(event.data)) }
    }
    const reasoning = reasoningDeltaOf(state, typeof event.data?.think === "string" ? event.data.think : "")
    const content = textDeltaOf(state, typeof event.data?.text === "string" ? event.data.text : "")
    return { content, reasoning }
  }
  if (event?.eventType === "FINAL_RESULT") {
    state.usage = {
      prompt: event.data?.promptTokens,
      completion: event.data?.completionTokens,
      total: event.data?.totalTokens,
    }
    if (typeof event.data?.outputText === "string") state.outputText = event.data.outputText
  }
  return { content: "", reasoning: "" }
}

function openAiUsage(state) {
  if (!state.usage) return null
  const usage = {}
  for (const [key, source] of [
    ["prompt_tokens", state.usage.prompt],
    ["completion_tokens", state.usage.completion],
    ["total_tokens", state.usage.total],
  ]) {
    const value = Number(source)
    if (Number.isFinite(value)) usage[key] = value
  }
  return Object.keys(usage).length > 0 ? usage : null
}

function streamResponse({ upstream, events, state, model, forget }) {
  const encoder = new TextEncoder()
  const id = `chatcmpl-${randomBytes(8).toString("hex")}`
  const created = Math.floor(Date.now() / 1000)
  const frameOf = (delta, finishReason = null, usage) => {
    const payload = {
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    }
    if (usage) payload.usage = usage
    return encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)
  }

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false
      let contentSent = false
      const send = (bytes) => {
        if (closed) return false
        try {
          controller.enqueue(bytes)
          return true
        } catch {
          closed = true
          return false
        }
      }
      const sendError = (failure) => {
        if (failure?.code === "conversation_missing") forget()
        send(
          encoder.encode(
            `data: ${JSON.stringify({ error: { message: sanitizeText(failure?.message ?? failure), type: "upstream_error", code: String(failure?.code ?? "") } })}\n\n`,
          ),
        )
      }
      const close = () => {
        if (closed) return
        closed = true
        controller.close()
      }
      try {
        if (!send(frameOf({ role: "assistant", content: "" }))) return
        for await (const event of events) {
          const failure = failureOfEvent(event)
          if (failure) {
            sendError(failure)
            break
          }
          const text = applyEvent(state, event)
          if (text.reasoning && !send(frameOf({ reasoning_content: text.reasoning }))) {
            upstream.body?.cancel?.().catch(() => {})
            return
          }
          if (text.content) {
            contentSent = true
            if (!send(frameOf({ content: text.content }))) {
              upstream.body?.cancel?.().catch(() => {})
              return
            }
          }
        }
        if (!contentSent && state.outputText) send(frameOf({ content: state.outputText }))
        send(frameOf({}, "stop", openAiUsage(state)))
        send(encoder.encode("data: [DONE]\n\n"))
        close()
      } catch (error) {
        if (error?.name === "AbortError") {
          close()
          return
        }
        sendError(error)
        send(encoder.encode("data: [DONE]\n\n"))
        close()
      }
    },
    cancel() {
      upstream.body?.cancel?.().catch(() => {})
    },
  })

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
  })
}

async function completionResponse({ events, state, model }) {
  for await (const event of events) {
    const failure = failureOfEvent(event)
    if (failure) throw failure
    applyEvent(state, event)
  }
  const content = state.text || state.outputText
  const message = { role: "assistant", content }
  if (state.reasoning) message.reasoning_content = state.reasoning
  const payload = {
    id: `chatcmpl-${randomBytes(8).toString("hex")}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: "stop" }],
  }
  const usage = openAiUsage(state)
  if (usage) payload.usage = usage
  return Response.json(payload)
}

export async function chat({ auth, body, sessionId, signal }) {
  const messages = Array.isArray(body?.messages) ? body.messages : []
  const index = lastUserIndex(messages)
  if (index < 0) {
    throw new NuwaxError(`${ERROR_TEXT.invalidRequest}：没有用户消息`, { status: 400, code: "missing_user_message" })
  }

  const current = contentParts(messages[index]?.content)
  const message = current.text.trim()
  const attachments = await uploadAttachments({ auth, media: current.media, signal })
  const key = conversationKey({ auth, sessionId, messages })
  let conversationId = conversationOf(auth, key)
  let outgoing = message || (attachments.length > 0 ? MEDIA_ONLY_MESSAGE : "")
  if (conversationId === undefined) {
    conversationId = await createConversation({ auth, signal })
    rememberConversation({ auth, sessionKey: key, conversationId })
    const history = historyText(messages, index)
    if (history) outgoing = `[之前的对话]\n${history}\n[本次消息]\n${outgoing}`
  }

  const modelId = modelIdOf(body)
  const upstream = await request({
    auth,
    path: PATHS.conversationChat,
    method: "POST",
    body: {
      conversationId,
      message: outgoing,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(modelId !== undefined ? { modelId } : {}),
      agentMode: "yolo",
      debug: false,
    },
    signal,
  })

  if (!upstream.ok) {
    throw failureForResponse(upstream, parseObjectOrNull(await upstream.text().catch(() => "")))
  }
  const contentType = upstream.headers.get("content-type") ?? ""
  if (!contentType.includes("text/event-stream")) {
    const payload = parseObjectOrNull(await upstream.text().catch(() => ""))
    throw (
      failureForResponse(upstream, payload) ??
      new NuwaxError(ERROR_TEXT.upstreamFailed, { status: 502, code: "invalid_body" })
    )
  }

  const state = { text: "", reasoning: "", outputText: "", usage: null }
  const model = String(body?.model ?? "")
  const forget = () => forgetConversation({ auth, sessionKey: key })
  const events = eventsOf(upstream)
  const primed = await primeEvents(events)
  if (primed.failure) {
    upstream.body?.cancel?.().catch(() => {})
    if (primed.failure.code === "conversation_missing") forget()
    throw primed.failure
  }
  const sequence = replayEvents(primed.buffered, events)
  if (body?.stream === true) return streamResponse({ upstream, events: sequence, state, model, forget })
  try {
    return await completionResponse({ events: sequence, state, model })
  } catch (error) {
    if (error?.code === "conversation_missing") forget()
    throw error
  }
}
