import { createHash } from "node:crypto"

import { sleep } from "./async.mjs"
import { BASE, PATHS, REASONING_EFFORTS } from "./constants.mjs"
import { chatErrorStatus, errorCode, httpError, isAuthFailure, upstreamError } from "./errors.mjs"
import { authHeaders, jsonHeaders, readLimitedText, requestJson, requestJsonOrThrow } from "./http.mjs"
import { MuseTranslator } from "./translate.mjs"

const MAX_CONTENT_CHARS = 1_000_000
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024
const MAX_IMAGE_URL_CHARS = 8 * 1024
const SESSION_IDLE_MS = 15 * 60_000
const SESSION_POOL_MAX = 32

const sessionPool = new Map()

function textOf(value) {
  return typeof value === "string" ? value : ""
}

function base64Bytes(text) {
  if (!text) return 0
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((text.length * 3) / 4) - padding)
}

function parseImageUrl(url) {
  const text = String(url ?? "").trim()
  if (!text) return null
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/iu.exec(text)
  if (match) {
    const data = match[2].replace(/\s+/gu, "")
    const bytes = base64Bytes(data)
    if (bytes > MAX_IMAGE_BYTES) {
      throw upstreamError(`单张图片超过 ${MAX_IMAGE_BYTES / 1024 / 1024} MiB 上限`, 400, { code: "invalid_request" })
    }
    return { source: { data, media_type: match[1].toLowerCase() }, bytes }
  }
  if (/^https?:\/\//iu.test(text)) {
    if (text.length > MAX_IMAGE_URL_CHARS) {
      throw upstreamError(`图片 URL 超过 ${MAX_IMAGE_URL_CHARS} 字符上限`, 400, { code: "invalid_request" })
    }
    return { source: { url: text }, bytes: 0 }
  }
  throw upstreamError("图片 URL 不受支持（只接受 data:image 或 http/https）", 400, { code: "invalid_request" })
}

export function buildContent(messages) {
  const list = Array.isArray(messages) ? messages.filter((item) => item && typeof item === "object") : []
  const blocks = []
  let index = 0
  let imageBytes = 0

  const pushText = (value) => {
    const text = String(value ?? "")
    if (!text.trim()) return
    const last = blocks[blocks.length - 1]
    if (last && last.type === "text") {
      last.text += `\n\n${text}`
      return
    }
    blocks.push({ id: `text-${index += 1}`, type: "text", text })
  }

  const pushImage = (url) => {
    const parsed = parseImageUrl(url)
    if (!parsed) return
    imageBytes += parsed.bytes
    if (imageBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw upstreamError(`对话中的图片总计超过 ${MAX_TOTAL_IMAGE_BYTES / 1024 / 1024} MiB 上限`, 400, {
        code: "invalid_request",
      })
    }
    blocks.push({
      id: `image-${index += 1}`,
      type: "image",
      image: { source: parsed.source, title: "image" },
    })
  }

  for (const message of list) {
    const pieces = []
    let buffer = ""
    const flush = () => {
      const text = buffer.trim()
      buffer = ""
      if (text) pieces.push({ type: "text", text })
    }
    const addImage = (url) => {
      if (!url) return
      flush()
      pieces.push({ type: "image", url })
    }
    const content = message.content

    if (typeof content === "string") {
      buffer = content
    } else if (Array.isArray(content)) {
      for (const part of content) {
        if (!part || typeof part !== "object") continue
        if (part.type === "text" && typeof part.text === "string") {
          buffer += `${buffer ? "\n" : ""}${part.text}`
        } else if (part.type === "image_url") {
          addImage(typeof part.image_url === "string" ? part.image_url : textOf(part.image_url?.url))
        } else if (part.type === "input_image" && typeof part.image_url === "string") {
          addImage(part.image_url)
        } else if (part.type === "image" && typeof part.image === "string") {
          addImage(part.image)
        }
      }
    } else if (content && typeof content === "object" && typeof content.text === "string") {
      buffer = content.text
    }
    flush()

    for (const piece of pieces) {
      if (piece.type === "image") {
        pushImage(piece.url)
        continue
      }
      pushText(piece.text)
    }
  }

  const total = blocks.reduce((sum, block) => sum + (block.type === "text" ? block.text.length : 256), 0)
  if (total > MAX_CONTENT_CHARS) {
    throw upstreamError(`对话内容超过 MuseWork 单轮上限（约 ${Math.round(MAX_CONTENT_CHARS / 1000)}k 字符），请开启新会话`, 400, {
      code: "invalid_request",
    })
  }
  return blocks
}

export function reasoningEffortOf(body, fallback = "medium") {
  const raw = body?.reasoning_effort
    ?? body?.reasoning?.effort
    ?? body?.providerOptions?.musework?.reasoningEffort
    ?? body?.provider_options?.musework?.reasoning_effort
  const text = String(raw ?? "").trim().toLowerCase()
  if (!text) return fallback
  const normalized = text.replace(/-/gu, "_")
  return REASONING_EFFORTS.includes(normalized) ? normalized : fallback
}

let cachedTimezone = null

export function timezoneOf() {
  if (cachedTimezone !== null) return cachedTimezone
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    cachedTimezone = typeof timeZone === "string" && timeZone && timeZone.length <= 64 && !/[\r\n]/u.test(timeZone)
      ? timeZone
      : ""
  } catch {
    cachedTimezone = ""
  }
  return cachedTimezone
}

export async function createSession(fetchImpl, { token, device, agentId, channelId, modelKey, reasoningEffort, signal } = {}) {
  const data = await requestJsonOrThrow(fetchImpl, `${BASE}${PATHS.sessions}`, {
    method: "POST",
    headers: jsonHeaders(token, device),
    body: JSON.stringify({
      agent_id: agentId,
      channel_id: channelId,
      ...(modelKey ? { model_key: modelKey } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    }),
    signal,
    timeoutMs: 30_000,
    maxBytes: 1024 * 1024,
  })
  const sessionId = typeof data?.session_id === "string" ? data.session_id.trim() : ""
  if (!sessionId) throw upstreamError("MuseWork 建会话没有返回 session_id（响应形状变了）", 502, { internal: true })
  return {
    sessionId,
    channelId: typeof data?.channel_id === "string" && data.channel_id ? data.channel_id : channelId,
    agentId: typeof data?.agent_id === "string" && data.agent_id ? data.agent_id : agentId,
  }
}

export async function deleteSession(fetchImpl, { token, device, sessionId } = {}) {
  if (!sessionId) return
  try {
    await requestJson(fetchImpl, `${BASE}${PATHS.sessions}/${encodeURIComponent(sessionId)}/delete`, {
      method: "POST",
      headers: authHeaders(token, device),
      timeoutMs: 5_000,
    })
  } catch {
  }
}

export function isConcurrencyLimit(error) {
  const code = String(error?.upstreamCode || error?.code || "").toUpperCase()
  if (code) return /CONCURRENT/.test(code)
  const status = Number(error?.status) || 0
  if (status === 409) return true
  return /CONCURRENT/.test(String(error?.message || ""))
}

function messageHashOf(message) {
  return createHash("sha256").update(JSON.stringify(message ?? null)).digest("hex").slice(0, 32)
}

function hashesOf(messages) {
  return (Array.isArray(messages) ? messages : []).map(messageHashOf)
}

function hasPrefix(shortHashes, longHashes) {
  if (shortHashes.length === 0 || shortHashes.length >= longHashes.length) return false
  for (let i = 0; i < shortHashes.length; i += 1) {
    if (shortHashes[i] !== longHashes[i]) return false
  }
  return true
}

function poolKeyOf(accountKey, hashes) {
  return createHash("sha256").update(`${accountKey}\u0000${hashes.join("|")}`).digest("hex").slice(0, 32)
}

function sweepSessions(fetchImpl, device) {
  const now = Date.now()
  for (const [key, entry] of sessionPool) {
    if (now - entry.lastUsedAt < SESSION_IDLE_MS) continue
    sessionPool.delete(key)
    deleteSession(fetchImpl, { token: entry.token, device, sessionId: entry.sessionId })
  }
}

function forgetSession(fetchImpl, device, key, { deleteRemote = true } = {}) {
  const entry = sessionPool.get(key)
  if (!entry) return
  sessionPool.delete(key)
  if (deleteRemote) deleteSession(fetchImpl, { token: entry.token, device, sessionId: entry.sessionId })
}

function reusableSessionOf(messages, accountKey) {
  const hashes = hashesOf(messages)
  let best = null
  for (const [key, entry] of sessionPool) {
    if (entry.accountKey !== accountKey) continue
    if (!hasPrefix(entry.hashes, hashes)) continue
    if (!best || entry.hashes.length > best.hashes.length) best = { key, entry }
  }
  return { hashes, match: best }
}

function rememberSession({ fetchImpl, device, accountKey, token, hashes, session }) {
  const key = poolKeyOf(accountKey, hashes)
  for (const [candidate, entry] of sessionPool) {
    if (candidate !== key && entry.sessionId === session.sessionId) sessionPool.delete(candidate)
  }
  sessionPool.set(key, {
    sessionId: session.sessionId,
    channelId: session.channelId,
    agentId: session.agentId,
    hashes,
    accountKey,
    token,
    lastUsedAt: Date.now(),
  })
  while (sessionPool.size > SESSION_POOL_MAX) {
    let oldestKey = ""
    let oldestAt = Infinity
    for (const [candidate, entry] of sessionPool) {
      if (entry.lastUsedAt < oldestAt) {
        oldestKey = candidate
        oldestAt = entry.lastUsedAt
      }
    }
    if (!oldestKey) break
    forgetSession(fetchImpl, device, oldestKey)
  }
  return key
}

export function disposeSessionPool({ fetchImpl = fetch, device } = {}) {
  for (const entry of sessionPool.values()) {
    deleteSession(fetchImpl, { token: entry.token, device, sessionId: entry.sessionId })
  }
  sessionPool.clear()
}

const MAX_ATTEMPTS = 3
const ERROR_BODY_MAX_BYTES = 64 * 1024

async function pumpStream({ reader, translator, onFrames, onError, beforeRead }) {
  const decoder = new TextDecoder()
  while (!translator.done) {
    await beforeRead?.()
    if (translator.done) break
    const { done, value } = await reader.read()
    if (done) {
      try {
        onFrames(translator.push(decoder.decode()))
      } catch (error) {
        if (onError?.(error)) return
        throw error
      }
      break
    }
    try {
      onFrames(translator.push(decoder.decode(value, { stream: true })))
    } catch (error) {
      if (onError?.(error)) break
      throw error
    }
  }
  if (!translator.done) {
    try {
      onFrames(translator.finish())
    } catch (error) {
      if (onError?.(error)) return
      throw error
    }
  }
}

export async function requestChat(fetchImpl, { token, device, payload, signal } = {}) {
  const response = await fetchImpl(`${BASE}${PATHS.chat}`, {
    method: "POST",
    headers: {
      ...authHeaders(token, device),
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(payload),
    signal,
  })
  if (!response.ok) {
    const text = await readLimitedText(response, ERROR_BODY_MAX_BYTES).catch(() => "")
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
    throw httpError(response.status, parsed ?? text)
  }
  if (!response.body) throw upstreamError("MuseWork 上游没有返回响应体", 503)
  return response
}

function turnPayload({ session, content, modelKey, reasoningEffort, userTimezone }) {
  return {
    session_id: session.sessionId,
    channel_id: session.channelId,
    agent_id: session.agentId,
    content,
    subscribe_stream: true,
    ...(modelKey ? { model_key: modelKey } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    ...(userTimezone ? { user_timezone: userTimezone } : {}),
  }
}

export async function museChat({
  fetchImpl,
  token,
  device,
  agentId,
  channelId,
  modelKey,
  reasoningEffort,
  body,
  accountKey = "",
  stream,
  signal,
  onDone,
  retryBaseMs = 1000,
  onAuthFailure,
}) {
  const messages = (Array.isArray(body?.messages) ? body.messages : []).filter((item) => item && typeof item === "object")
  const userTimezone = timezoneOf()
  const poolAccount = String(accountKey || token || "").slice(-64)
  sweepSessions(fetchImpl, device)
  const { hashes, match } = reusableSessionOf(messages, poolAccount)
  const fullContent = () => buildContent(messages)
  const deltaContent = (entry) => buildContent(
    messages.slice(entry.hashes.length).filter((message) => String(message?.role ?? "").toLowerCase() !== "assistant"),
  )
  let turnContent = match ? deltaContent(match.entry) : fullContent()
  if (!turnContent.length) turnContent = buildContent(messages.slice(-1))
  if (!turnContent.length) throw upstreamError("messages 不能为空", 400, { code: "invalid_request" })

  const encoder = new TextEncoder()

  let released = false
  const release = () => {
    if (released) return
    released = true
    try { onDone?.() } catch {}
  }

  let activePoolKey = match?.key || ""
  let activeSession = match?.entry
    ? { sessionId: match.entry.sessionId, channelId: match.entry.channelId, agentId: match.entry.agentId }
    : null

  const startSession = (turnSignal) => createSession(fetchImpl, {
    token, device, agentId, channelId, modelKey, reasoningEffort, signal: turnSignal,
  })

  const postTurn = (turnSignal, session) => requestChat(fetchImpl, {
    token,
    device,
    signal: turnSignal,
    payload: turnPayload({ session, content: turnContent, modelKey, reasoningEffort, userTimezone }),
  })

  const openTurn = async (turnSignal) => {
    const reused = Boolean(activeSession)
    const session = activeSession ?? await startSession(turnSignal)
    try {
      return { session, response: await postTurn(turnSignal, session), reused }
    } catch (error) {
      if (reused) {
        forgetSession(fetchImpl, device, activePoolKey)
        activePoolKey = ""
        activeSession = null
        turnContent = fullContent()
        const fresh = await startSession(turnSignal)
        try {
          return { session: fresh, response: await postTurn(turnSignal, fresh), reused: false }
        } catch (retryError) {
          await deleteSession(fetchImpl, { token, device, sessionId: fresh.sessionId })
          throw retryError
        }
      }
      await deleteSession(fetchImpl, { token, device, sessionId: session.sessionId })
      throw error
    }
  }

  const settleTurn = ({ session }) => {
    activeSession = session
    activePoolKey = rememberSession({
      fetchImpl,
      device,
      accountKey: poolAccount,
      token,
      hashes,
      session,
    })
  }

  const abandonTurn = async ({ session, reused }) => {
    if (reused) {
      forgetSession(fetchImpl, device, activePoolKey)
    } else {
      await deleteSession(fetchImpl, { token, device, sessionId: session.sessionId })
    }
    activePoolKey = ""
    activeSession = null
  }

  let authFailure = null
  const notifyAuthFailure = (error) => {
    if (!error || !isAuthFailure(error)) return
    try { onAuthFailure?.(error) } catch {}
  }

  if (!stream) {
    try {
      for (let attempt = 1; ; attempt += 1) {
        try {
          const turn = await openTurn(signal)
          const translator = new MuseTranslator(modelKey, { collect: true })
          const reader = turn.response.body.getReader()
          let failed = false
          try {
            await pumpStream({ reader, translator, onFrames: () => {} })
          } catch (streamError) {
            failed = true
            throw streamError
          } finally {
            try { await reader.cancel() } catch {}
            if (failed) await abandonTurn(turn)
            else settleTurn(turn)
          }
          return new Response(JSON.stringify(translator.toCompletion(modelKey)), {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          })
        } catch (error) {
          if (isConcurrencyLimit(error) && attempt < MAX_ATTEMPTS && !signal?.aborted) {
            await sleep(retryBaseMs * attempt, signal)
            continue
          }
          if (isAuthFailure(error)) authFailure = error
          throw error
        }
      }
    } finally {
      release()
      notifyAuthFailure(authFailure)
    }
  }

  const turnController = new AbortController()
  const turnSignal = () => (signal ? AbortSignal.any([signal, turnController.signal]) : turnController.signal)
  let cancelled = false
  let activeReader = null

  let attempt = 1
  const openNextTurn = async () => {
    while (true) {
      const activeSignal = turnSignal()
      try {
        if (cancelled) turnController.abort(new Error("客户端已取消"))
        activeSignal.throwIfAborted()
        return await openTurn(activeSignal)
      } catch (error) {
        if (isConcurrencyLimit(error) && attempt < MAX_ATTEMPTS && !cancelled && !activeSignal.aborted) {
          await sleep(retryBaseMs * attempt, activeSignal)
          attempt += 1
          continue
        }
        throw error
      }
    }
  }

  let turn
  try {
    turn = await openNextTurn()
  } catch (error) {
    release()
    throw error
  }

  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    release()
  }

  let demandResolve = null
  const releaseDemand = () => {
    const resolve = demandResolve
    demandResolve = null
    resolve?.()
  }

  const streamBody = new ReadableStream({
    start(controller) {
      const emit = (frames) => {
        if (cancelled) return
        for (const frame of frames) controller.enqueue(encoder.encode(frame))
      }
      const waitForDemand = () => {
        if (cancelled || controller.desiredSize === null || controller.desiredSize > 0) {
          return Promise.resolve()
        }
        return new Promise((resolve) => {
          demandResolve = resolve
        })
      }
      const run = async () => {
        try {
          let current = turn
          while (true) {
            let retry = false
            let settled = false
            const translator = new MuseTranslator(modelKey)
            const reader = current.response.body.getReader()
            activeReader = reader
            try {
              await pumpStream({
                reader,
                translator,
                onFrames: emit,
                beforeRead: waitForDemand,
                onError: (error) => {
                  if (!translator.started && !cancelled && !signal?.aborted
                      && isConcurrencyLimit(error) && attempt < MAX_ATTEMPTS) {
                    retry = true
                    return true
                  }
                  return false
                },
              })
              settled = true
            } catch (streamError) {
              await abandonTurn(current)
              throw streamError
            } finally {
              activeReader = null
              try { await reader.cancel() } catch {}
              if (settled) settleTurn(current)
              if (retry) await abandonTurn(current)
            }

            if (!retry) break
            if (cancelled) break
            await sleep(retryBaseMs * attempt, turnSignal())
            if (cancelled) break
            attempt += 1
            current = await openNextTurn()
          }
        } catch (error) {
          if (isAuthFailure(error)) authFailure = error
          if (!signal?.aborted && !cancelled) {
            try {
              const status = chatErrorStatus(error)
              const code = errorCode(error)
              const payload = {
                error: {
                  message: error?.message || String(error),
                  type: status >= 500 ? "upstream_error" : "invalid_request_error",
                  code,
                  status,
                },
              }
              emit([`data: ${JSON.stringify(payload)}\n\n`])
            } catch {}
          }
        } finally {
          releaseDemand()
          try { controller.close() } catch {}
          close()
          notifyAuthFailure(authFailure)
        }
      }
      run().catch((error) => {
        try { controller.error(error) } catch {}
        releaseDemand()
        close()
      })
    },
    pull() {
      releaseDemand()
    },
    cancel() {
      cancelled = true
      releaseDemand()
      try { turnController.abort(new Error("客户端已取消")) } catch {}
      try { activeReader?.cancel?.().catch(() => {}) } catch {}
    },
  })

  return new Response(streamBody, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  })
}

export const _internal = Object.freeze({
  sessionPool,
  hashesOf,
  clearSessionPool: () => sessionPool.clear(),
})
