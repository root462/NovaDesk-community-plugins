import { nextSSEFrame, parseSSEFrame } from "./responses-adapter.mjs"

function safeParseJsonObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw
  if (typeof raw !== "string" || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { value: parsed }
  } catch {
    return {}
  }
}

function contentToText(content) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return content == null ? "" : String(content)
  return content
    .map((p) => {
      if (typeof p === "string") return p
      if (p?.type === "text" || p?.type === "input_text") return p.text ?? ""
      return ""
    })
    .filter(Boolean)
    .join("\n")
}

function imagePartToAnthropicBlock(part) {
  const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url
  if (!url) return null
  const dataMatch = /^data:([^;,]+);base64,(.+)$/i.exec(url)
  if (dataMatch) {
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: dataMatch[1],
        data: dataMatch[2],
      },
    }
  }
  return {
    type: "image",
    source: {
      type: "url",
      url,
    },
  }
}

function contentToAnthropicBlocks(content) {
  if (content == null) return []
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : []
  if (!Array.isArray(content)) return [{ type: "text", text: String(content) }]

  const blocks = []
  for (const part of content) {
    if (typeof part === "string") {
      if (part) blocks.push({ type: "text", text: part })
      continue
    }
    if (!part || typeof part !== "object") continue
    if (part.type === "text" || part.type === "input_text") {
      if (part.text) blocks.push({ type: "text", text: String(part.text) })
    } else if (part.type === "image_url" || part.type === "input_image") {
      const img = imagePartToAnthropicBlock(part)
      if (img) blocks.push(img)
    } else if (part.text != null) {
      blocks.push({ type: "text", text: String(part.text) })
    }
  }
  return blocks
}

function pushCoalesced(messages, role, blocks) {
  if (!blocks.length) return
  const prev = messages[messages.length - 1]
  if (prev && prev.role === role) {
    prev.content.push(...blocks)
  } else {
    messages.push({ role, content: [...blocks] })
  }
}

export function chatToAnthropicBody(chat = {}, { model } = {}) {
  const systemParts = []
  const messages = []

  for (const m of chat.messages ?? []) {
    if (!m || typeof m !== "object") continue
    const role = m.role ?? "user"

    if (role === "system" || role === "developer") {
      const text = contentToText(m.content)
      if (text) systemParts.push(text)
      continue
    }

    if (role === "tool") {
      const blocks = contentToAnthropicBlocks(m.content)
      const toolResultContent = blocks.length === 1 && blocks[0].type === "text" ? blocks[0].text : blocks.length ? blocks : ""
      pushCoalesced(messages, "user", [
        {
          type: "tool_result",
          tool_use_id: m.tool_call_id ?? m.id ?? "",
          content: toolResultContent,
        },
      ])
      continue
    }

    if (role === "assistant") {
      const blocks = contentToAnthropicBlocks(m.content)
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          blocks.push({
            type: "tool_use",
            id: tc.id ?? `toolu_${Math.random().toString(36).slice(2)}`,
            name: tc.function?.name ?? tc.name ?? "",
            input: safeParseJsonObject(tc.function?.arguments ?? tc.arguments),
          })
        }
      }
      if (!blocks.length) blocks.push({ type: "text", text: "" })
      pushCoalesced(messages, "assistant", blocks)
      continue
    }

    const blocks = contentToAnthropicBlocks(m.content)
    if (!blocks.length) blocks.push({ type: "text", text: "" })
    pushCoalesced(messages, "user", blocks)
  }

  const body = {
    model: model ?? chat.model ?? "claude-sonnet-5-5",
    max_tokens: chat.max_completion_tokens ?? chat.max_tokens ?? 8192,
    messages,
    stream: Boolean(chat.stream),
  }

  if (systemParts.length > 0) {
    body.system = systemParts.join("\n\n")
  }
  if (typeof chat.temperature === "number") body.temperature = chat.temperature
  if (typeof chat.top_p === "number") body.top_p = chat.top_p
  if (chat.stop != null) {
    body.stop_sequences = Array.isArray(chat.stop) ? chat.stop : [String(chat.stop)]
  }

  if (Array.isArray(chat.tools) && chat.tools.length > 0) {
    body.tools = chat.tools.map((t) => {
      if (t?.type === "function" && t.function) {
        return {
          name: t.function.name ?? t.name,
          ...(t.function.description != null ? { description: t.function.description } : {}),
          input_schema: t.function.parameters ?? { type: "object", properties: {} },
        }
      }
      return t
    })
  }

  if (chat.tool_choice != null) {
    const tc = chat.tool_choice
    if (tc === "auto") body.tool_choice = { type: "auto" }
    else if (tc === "required") body.tool_choice = { type: "any" }
    else if (tc === "none") body.tool_choice = { type: "none" }
    else if (tc?.type === "function") {
      body.tool_choice = { type: "tool", name: tc.function?.name ?? tc.name }
    } else if (typeof tc === "object") {
      body.tool_choice = tc
    }
  }

  return body
}

export function anthropicUsageToChatUsage(u = {}) {
  const baseInput = u?.input_tokens ?? 0
  const cacheRead = u?.cache_read_input_tokens
  const cacheWrite = u?.cache_creation_input_tokens
  const promptTokens = baseInput + (cacheRead ?? 0) + (cacheWrite ?? 0)
  const completionTokens = u?.output_tokens ?? 0
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  }
  if (cacheRead != null || cacheWrite != null) {
    usage.prompt_tokens_details = {}
    if (cacheRead != null) usage.prompt_tokens_details.cached_tokens = cacheRead
    if (cacheWrite != null) usage.prompt_tokens_details.cache_write_tokens = cacheWrite
  }
  return usage
}

export function anthropicStopReasonToFinishReason(stopReason, hasToolCalls = false) {
  if (stopReason === "tool_use" || hasToolCalls) return "tool_calls"
  if (stopReason === "max_tokens") return "length"
  if (stopReason === "refusal") return "content_filter"
  return "stop"
}

export function anthropicJsonToChatJson(resp, replyModel) {
  let content = ""
  let reasoning = ""
  const toolCalls = []

  for (const block of resp?.content ?? []) {
    if (block?.type === "text" && typeof block.text === "string") {
      content += block.text
    } else if (block?.type === "thinking" && typeof block.thinking === "string") {
      reasoning += reasoning ? `\n${block.thinking}` : block.thinking
    } else if (block?.type === "tool_use") {
      toolCalls.push({
        id: block.id ?? `call_${Math.random().toString(36).slice(2)}`,
        type: "function",
        function: {
          name: block.name ?? "",
          arguments: JSON.stringify(block.input ?? {}),
        },
      })
    }
  }

  const message = { role: "assistant", content }
  if (reasoning) message.reasoning_content = reasoning
  if (toolCalls.length > 0) message.tool_calls = toolCalls

  return {
    id: resp?.id ?? `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: replyModel ?? resp?.model ?? "claude",
    choices: [
      {
        index: 0,
        message,
        finish_reason: anthropicStopReasonToFinishReason(resp?.stop_reason, toolCalls.length > 0),
      },
    ],
    usage: anthropicUsageToChatUsage(resp?.usage),
  }
}

export function anthropicEventToChatChunks(event, replyModel, id, state) {
  const created = Math.floor(Date.now() / 1000)
  const makeChunk = (delta, finish_reason = null, usage) => {
    const frame = {
      id: state.messageId || id,
      object: "chat.completion.chunk",
      created,
      model: replyModel,
      choices: [{ index: 0, delta, finish_reason }],
    }
    if (usage) frame.usage = usage
    return `data: ${JSON.stringify(frame)}\n\n`
  }

  const out = []
  const t = event?.type

  if (t === "message_start") {
    if (event.message?.id) state.messageId = event.message.id
    if (event.message?.usage) {
      state.usage = { ...(state.usage ?? {}), ...event.message.usage }
    }
    if (!state.roleSent) {
      state.roleSent = true
      out.push(makeChunk({ role: "assistant", content: "" }))
    }
  } else if (t === "content_block_start") {
    const block = event.content_block
    if (block?.type === "tool_use") {
      const toolIdx = state.toolIndex++
      state.blockToTool.set(event.index, toolIdx)
      out.push(
        makeChunk({
          tool_calls: [
            {
              index: toolIdx,
              id: block.id ?? `call_${toolIdx}`,
              type: "function",
              function: { name: block.name ?? "", arguments: "" },
            },
          ],
        }),
      )
    }
  } else if (t === "content_block_delta") {
    const delta = event.delta
    if (delta?.type === "text_delta" && delta.text) {
      out.push(makeChunk({ content: delta.text }))
    } else if (delta?.type === "thinking_delta" && delta.thinking) {
      out.push(makeChunk({ reasoning_content: delta.thinking }))
    } else if (delta?.type === "input_json_delta" && delta.partial_json) {
      const toolIdx = state.blockToTool.get(event.index) ?? 0
      out.push(
        makeChunk({
          tool_calls: [
            {
              index: toolIdx,
              function: { arguments: delta.partial_json },
            },
          ],
        }),
      )
    }
  } else if (t === "message_delta") {
    if (event.delta?.stop_reason) state.stopReason = event.delta.stop_reason
    if (event.usage) state.usage = { ...(state.usage ?? {}), ...event.usage }
  } else if (t === "message_stop") {
    const finishReason = anthropicStopReasonToFinishReason(state.stopReason, state.toolIndex > 0)
    const usage = state.usage ? anthropicUsageToChatUsage(state.usage) : undefined
    out.push(makeChunk({}, finishReason, usage))
    out.push("data: [DONE]\n\n")
    state.done = true
  } else if (t === "error") {
    const err = event.error ?? {}
    out.push(
      `data: ${JSON.stringify({
        type: "error",
        error: {
          message: String(err.message ?? "Anthropic stream error").slice(0, 500),
          type: String(err.type ?? "server_error"),
        },
      })}\n\n`,
    )
    out.push("data: [DONE]\n\n")
    state.done = true
  }

  return out
}

export function wrapAnthropicStreamToChatStream(res, replyModel) {
  const reader = res.body.getReader()
  const id = `chatcmpl-${Date.now()}`
  const state = {
    messageId: id,
    roleSent: false,
    toolIndex: 0,
    blockToTool: new Map(),
    stopReason: null,
    usage: null,
    done: false,
  }
  const enc = new TextEncoder()

  const readable = new ReadableStream({
    start(controller) {
      ;(async () => {
        let buf = ""
        const dec = new TextDecoder()
        const emit = (event) => {
          if (!event) return
          for (const chunk of anthropicEventToChatChunks(event, replyModel, id, state)) {
            controller.enqueue(enc.encode(chunk))
          }
        }
        try {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += dec.decode(value, { stream: true })
            let frame
            while ((frame = nextSSEFrame(buf))) {
              const raw = buf.slice(0, frame.index)
              buf = buf.slice(frame.index + frame.sepLen)
              emit(parseSSEFrame(raw))
            }
          }
          const tail = (buf + dec.decode()).trim()
          if (tail) emit(parseSSEFrame(tail))
        } catch (err) {
          try { controller.error(err) } catch {}
          return
        }
        if (!state.done) {
          const finishReason = anthropicStopReasonToFinishReason(state.stopReason, state.toolIndex > 0)
          const usage = state.usage ? anthropicUsageToChatUsage(state.usage) : undefined
          const finalFrame = {
            id: state.messageId || id,
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: replyModel,
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
            ...(usage ? { usage } : {}),
          }
          controller.enqueue(enc.encode(`data: ${JSON.stringify(finalFrame)}\n\n`))
          controller.enqueue(enc.encode("data: [DONE]\n\n"))
        }
        controller.close()
      })()
    },
    cancel() {
      try { reader.cancel() } catch {}
    },
  })

  return new Response(readable, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  })
}
