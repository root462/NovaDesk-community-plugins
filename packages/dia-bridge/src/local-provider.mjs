import crypto from "node:crypto"
import { createDiaBridge } from "./bridge.mjs"
import {
  DiaAbortedError,
  DiaAccessibilityError,
  DiaBridgeError,
  DiaInputNotFoundError,
  DiaNotRunningError,
  DiaPlatformError,
  DiaTimeoutError,
  DiaValidationError,
} from "./errors.mjs"
import { DIA_MODELS } from "./dia-client.mjs"
import {
  bridgeStream,
  buildBridgePrompt,
  injectSystem,
  repairToolPairs,
  rewriteHistory,
} from "./tool-bridge.mjs"

const DEFAULT_LOCAL_TIMEOUT_MS = 120_000

function anthropicErrorJson(status, message, kind) {
  const errorType =
    kind ||
    (status === 401 || status === 403
      ? "permission_error"
      : status === 429
        ? "rate_limit_error"
        : status >= 400 && status < 500
          ? "invalid_request_error"
          : "api_error")
  return new Response(
    JSON.stringify({
      type: "error",
      error: { type: errorType, message: String(message || "Dia local browser error") },
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    },
  )
}

function errorStatusForDiaBridge(err) {
  if (err instanceof DiaAccessibilityError) return { status: 403, kind: "permission_error" }
  if (err instanceof DiaNotRunningError || err instanceof DiaInputNotFoundError) {
    return { status: 503, kind: "overloaded_error" }
  }
  if (err instanceof DiaTimeoutError) return { status: 504, kind: "timeout_error" }
  if (err instanceof DiaPlatformError || err instanceof DiaValidationError) {
    return { status: 400, kind: "invalid_request_error" }
  }
  if (err instanceof DiaAbortedError) return { status: 499, kind: "invalid_request_error" }
  if (err instanceof DiaBridgeError) return { status: 502, kind: "api_error" }
  return { status: 500, kind: "api_error" }
}

function flattenContent(content) {
  if (typeof content === "string") return content.trim()
  if (!Array.isArray(content)) return ""
  const parts = []
  for (const block of content) {
    if (!block) continue
    if (typeof block === "string") {
      if (block.trim()) parts.push(block.trim())
      continue
    }
    if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
      parts.push(block.text.trim())
    } else if (block.type === "tool_use") {
      parts.push(`[Tool Call: ${block.name || "tool"} ${JSON.stringify(block.input ?? {})}]`)
    } else if (block.type === "tool_result") {
      const inner = typeof block.content === "string" ? block.content : flattenContent(block.content)
      parts.push(`[Tool Result: ${inner || "(empty)"}]`)
    } else if (block.type === "image") {
      parts.push("[Image attached]")
    } else if (block.type === "document") {
      parts.push("[Document attached]")
    }
  }
  return parts.join("\n").trim()
}

/**
 * 把 Anthropic 请求体压成「一条人类会打的提问」，交给 Dia 官方客户端。
 *
 * 关键约束（实测）：Dia 的内容安全检查会把**伪造对话结构**当成提示注入——
 * 像 `User: …\n\nAssistant: …\n\nUser: …\n\nPlease reply to the latest User message directly.`
 * 这种拼贴会被判定为可疑并返回空响应（我们侧表现为 DIA_TURN_CANCELLED → HTTP 502，
 * Cherry Studio 则会把它归到「内容被安全系统拦截」）。
 * 所以这里只取**最后一条 user 消息的正文，原样发送**：
 *   - 不加 User/Assistant 角色前缀
 *   - 不加 "Please reply…" 之类的指令尾巴
 *   - 不注入 system 与工具说明（工具桥接在直连通路做，本地通路不做）
 * 多轮上下文交给 Dia 自己的会话线程延续，而不是塞进一条消息里。
 */
export function buildLocalBrowserPrompt(body, { bridgeTools = false } = {}) {
  const payload = body && typeof body === "object" ? { ...body } : {}
  const tools = Array.isArray(payload.tools) ? payload.tools : []
  const choice = payload.tool_choice
  const shouldBridge = typeof bridgeTools === "function" ? Boolean(bridgeTools()) : Boolean(bridgeTools)
  const bridged = tools.length > 0 && shouldBridge
  let messages = Array.isArray(payload.messages) ? payload.messages : []
  if (messages.length > 0) {
    messages = repairToolPairs(messages).messages
  }

  let lastUser = ""
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const msg = messages[index]
    if (!msg || typeof msg !== "object") continue
    if (String(msg.role || "").toLowerCase() !== "user") continue
    const text = flattenContent(msg.content).trim()
    if (text) {
      lastUser = text
      break
    }
  }
  return { prompt: lastUser, bridged }
}

/**
 * Dia 空响应时的收尾提示：别让宿主对着 502 猜原因。
 */
export const DIA_SAFETY_BLOCK_HINT =
  "Dia 返回了空回答（本地后台模式）。Dia 的内容安全检查会把伪造的 User:/Assistant: 对话结构或注入式指令判成可疑，" +
  "0.4.3 起本地通路只发送最后一条用户消息原文；也可能是 Dia 自身连不上后端。请在 Dia 里手动问一句确认：能聊 → 点 New Chat 后重试；也聊不了 → Dia 服务端当前不可用。"

function estimateTokens(text) {
  const str = String(text || "")
  if (!str) return 0
  return Math.max(1, Math.ceil(str.length / 4))
}

async function* synthesizeAnthropicEvents({ model, text, inputTokens }) {
  const msgId = `msg_${crypto.randomBytes(12).toString("hex")}`
  const outputTokens = estimateTokens(text)
  yield {
    type: "message_start",
    message: {
      id: msgId,
      type: "message",
      role: "assistant",
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: 0 },
    },
  }
  yield {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  }
  if (text) {
    yield {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    }
  }
  yield {
    type: "content_block_stop",
    index: 0,
  }
  yield {
    type: "message_delta",
    delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { output_tokens: outputTokens },
  }
  yield {
    type: "message_stop",
  }
}

async function collectAnthropicMessage(events, fallbackModel) {
  let id = `msg_${crypto.randomBytes(12).toString("hex")}`
  let model = fallbackModel
  let stopReason = "end_turn"
  let stopSequence = null
  const usage = { input_tokens: 0, output_tokens: 0 }
  const blocks = []

  for await (const data of events) {
    const type = data?.type
    if (type === "message_start" && data?.message) {
      if (data.message.id) id = data.message.id
      if (data.message.model) model = data.message.model
      if (data.message.usage) Object.assign(usage, data.message.usage)
    } else if (type === "content_block_start" && data?.content_block) {
      const idx = typeof data.index === "number" ? data.index : blocks.length
      const cb = data.content_block
      if (cb.type === "text") {
        blocks[idx] = { type: "text", text: cb.text || "" }
      } else if (cb.type === "tool_use") {
        blocks[idx] = { type: "tool_use", id: cb.id, name: cb.name, input: cb.input || {}, _json: "" }
      } else {
        blocks[idx] = { ...cb }
      }
    } else if (type === "content_block_delta" && data?.delta) {
      const idx = typeof data.index === "number" ? data.index : blocks.length - 1
      const b = blocks[idx]
      if (!b) continue
      if (data.delta.type === "text_delta" && b.type === "text") {
        b.text += data.delta.text || ""
      } else if (data.delta.type === "input_json_delta" && b.type === "tool_use") {
        b._json += data.delta.partial_json || ""
      }
    } else if (type === "content_block_stop") {
      const idx = typeof data.index === "number" ? data.index : blocks.length - 1
      const b = blocks[idx]
      if (b && b.type === "tool_use" && b._json) {
        try {
          b.input = JSON.parse(b._json)
        } catch {
          // keep fallback input
        }
        delete b._json
      }
    } else if (type === "message_delta") {
      if (data?.delta?.stop_reason) stopReason = data.delta.stop_reason
      if (data?.delta?.stop_sequence !== undefined) stopSequence = data.delta.stop_sequence
      if (data?.usage) Object.assign(usage, data.usage)
    }
  }

  const content = blocks.filter(Boolean).map((b) => {
    if (b._json !== undefined) {
      const copy = { ...b }
      delete copy._json
      return copy
    }
    return b
  })

  return {
    id,
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: stopReason,
    stop_sequence: stopSequence,
    usage,
  }
}

export function createDiaLocalBrowserClient({
  bridge = null,
  bridgeConfig = {},
  bridgeTools = false,
  timeoutMs = DEFAULT_LOCAL_TIMEOUT_MS,
} = {}) {
  let cachedBridge = bridge
  function getBridge() {
    if (!cachedBridge) {
      cachedBridge = createDiaBridge({
        defaultTimeoutMs: timeoutMs,
        ...bridgeConfig,
      })
    }
    return cachedBridge
  }

  function createAnthropicFetch() {
    return async function diaLocalAnthropicFetch(input, init = {}) {
      const url = typeof input === "string" ? input : input?.url || ""
      const method = String(init.method || (typeof input === "object" ? input?.method : "") || "POST").toUpperCase()
      if (method !== "POST" || !/\/messages(\?|$)/.test(url)) {
        return anthropicErrorJson(404, `Unsupported Dia local provider endpoint: ${method} ${url}`)
      }

      let body
      try {
        const raw = typeof init.body === "string" ? init.body : init.body ? new TextDecoder().decode(init.body) : "{}"
        body = JSON.parse(raw)
      } catch {
        return anthropicErrorJson(400, "Invalid JSON request body")
      }

      const model = String(body?.model || DIA_MODELS[0].id)
      const wantStream = body?.stream !== false
      const { prompt, bridged } = buildLocalBrowserPrompt(body, { bridgeTools })
      if (!prompt) {
        return anthropicErrorJson(400, "At least one non-empty message is required")
      }

      let answer
      try {
        answer = await getBridge().ask(prompt, {
          signal: init.signal,
          timeoutMs,
          deliverArtifacts: false,
        })
      } catch (err) {
        const { status, kind } = errorStatusForDiaBridge(err)
        const raw = err?.message || String(err)
        const message =
          err?.code === "DIA_TURN_CANCELLED" ? `${DIA_SAFETY_BLOCK_HINT}（Dia 侧返回：${raw}）` : raw
        return anthropicErrorJson(status, message, kind)
      }

      let replyText =
        typeof answer === "string"
          ? answer
          : String(answer?.answer ?? answer?.text ?? "")
      if (Array.isArray(answer?.files) && answer.files.length > 0) {
        const fileList = answer.files
          .map((f) => `- ${f.title || f.fileName || f.path}: ${f.path}`)
          .join("\n")
        replyText = replyText ? `${replyText}\n\n[Dia generated files]\n${fileList}` : `[Dia generated files]\n${fileList}`
      }

      const rawEvents = synthesizeAnthropicEvents({
        model,
        text: replyText,
        inputTokens: estimateTokens(prompt),
      })
      const events = bridged ? bridgeStream(rawEvents) : rawEvents

      if (!wantStream) {
        const msg = await collectAnthropicMessage(events, model)
        return new Response(JSON.stringify(msg), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }

      const encoder = new TextEncoder()
      const sse = new ReadableStream({
        async start(controller) {
          try {
            for await (const data of events) {
              const evName = data?.type || "message"
              controller.enqueue(encoder.encode(`event: ${evName}\ndata: ${JSON.stringify(data)}\n\n`))
            }
            controller.close()
          } catch (err) {
            controller.error(err)
          }
        },
      })

      return new Response(sse, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
      })
    }
  }

  return {
    createAnthropicFetch,
  }
}
