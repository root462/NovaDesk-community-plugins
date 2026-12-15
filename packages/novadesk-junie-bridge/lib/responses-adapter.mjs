export function nextSSEFrame(buf) {
  const lf = buf.indexOf("\n\n")
  const crlf = buf.indexOf("\r\n\r\n")
  if (lf < 0 && crlf < 0) return null
  if (crlf >= 0 && (lf < 0 || crlf < lf)) return { index: crlf, sepLen: 4 }
  return { index: lf, sepLen: 2 }
}

export function parseSSEFrame(raw) {
  const dataLines = []
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  if (!dataLines.length) return null
  const payload = dataLines.join("\n").trim()
  if (!payload || payload === "[DONE]") return null
  try {
    return JSON.parse(payload)
  } catch {
    return null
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
    .join("\n")
}

function contentToResponsesParts(content) {
  if (content == null) return undefined
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return String(content)
  const parts = []
  for (const p of content) {
    if (typeof p === "string") {
      parts.push({ type: "input_text", text: p })
      continue
    }
    if (!p || typeof p !== "object") continue
    if (p.type === "text" || p.type === "input_text") {
      parts.push({ type: "input_text", text: String(p.text ?? "") })
    } else if (p.type === "image_url" || p.type === "input_image") {
      const url = typeof p.image_url === "string" ? p.image_url : p.image_url?.url
      const detail = typeof p.image_url === "object" ? p.image_url?.detail : p.detail
      const out = { type: "input_image" }
      if (url) out.image_url = url
      if (detail) out.detail = detail
      parts.push(out)
    } else if (p.type === "input_file" || p.type === "file") {
      const out = { type: "input_file" }
      if (p.file_id) out.file_id = p.file_id
      if (p.filename) out.filename = p.filename
      if (p.file_data) out.file_data = p.file_data
      parts.push(out)
    } else if (p.text != null) {
      parts.push({ type: "input_text", text: String(p.text) })
    }
  }
  return parts.length ? parts : ""
}

export function chatMessagesToResponsesInput(messages = []) {
  const input = []
  let instructions = ""

  for (const m of messages) {
    if (!m || typeof m !== "object") continue
    const role = m.role ?? "user"

    if (role === "system" || role === "developer") {
      const hasNonText =
        Array.isArray(m.content) &&
        m.content.some(
          (p) =>
            p &&
            typeof p === "object" &&
            (p.type === "image_url" || p.type === "input_image" || p.type === "file" || p.type === "input_file"),
        )
      if (!hasNonText) {
        const text = contentToText(m.content)
        if (text) instructions = instructions ? `${instructions}\n${text}` : text
        continue
      }
      input.push({ role: "system", content: contentToResponsesParts(m.content) })
      continue
    }

    if (role === "tool") {
      const rawOut = contentToResponsesParts(m.content)
      const output = typeof rawOut === "string" ? rawOut : rawOut == null ? "" : JSON.stringify(rawOut)
      input.push({
        type: "function_call_output",
        call_id: m.tool_call_id ?? m.id ?? "",
        output,
      })
      continue
    }

    if (role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      const text = contentToText(m.content)
      if (text) input.push({ role: "assistant", content: text })
      for (const tc of m.tool_calls) {
        let args = tc.function?.arguments ?? tc.arguments ?? "{}"
        if (args != null && typeof args !== "string") {
          try {
            args = JSON.stringify(args)
          } catch {
            args = String(args)
          }
        }
        input.push({
          type: "function_call",
          call_id: tc.id ?? tc.call_id ?? "",
          name: tc.function?.name ?? tc.name ?? "",
          arguments: args || "{}",
        })
      }
      continue
    }

    const parts = contentToResponsesParts(m.content)
    input.push({ role, content: parts === undefined ? "" : parts })
  }

  return { input, instructions: instructions || undefined }
}

export function chatToolsToResponsesTools(chat = {}) {
  const out = {}
  if (Array.isArray(chat.tools) && chat.tools.length > 0) {
    out.tools = chat.tools.map((t) => {
      if (t?.type === "function" && t.function) {
        const fn = {
          type: "function",
          name: t.function.name ?? t.name,
          parameters: t.function.parameters ?? {},
        }
        if (t.function.description != null) fn.description = t.function.description
        if (t.function.strict != null) fn.strict = Boolean(t.function.strict)
        return fn
      }
      return t
    })
  }
  if (chat.tool_choice != null) {
    const tc = chat.tool_choice
    if (typeof tc === "string") {
      out.tool_choice = tc
    } else if (tc?.type === "function") {
      out.tool_choice = { type: "function", name: tc.function?.name ?? tc.name }
    } else {
      out.tool_choice = tc
    }
  }
  return out
}

export function chatToResponsesBody(chat = {}, { model, freeTier = false, effort } = {}) {
  const { input, instructions } = chatMessagesToResponsesInput(chat.messages)
  const body = {
    model: model ?? chat.model ?? "gpt-6-luna",
    input,
    stream: Boolean(chat.stream),
    text: { format: { type: "text" } },
    store: false,
    ...chatToolsToResponsesTools(chat),
  }

  if (instructions) body.instructions = instructions

  const eff = effort ?? chat.reasoning_effort ?? chat.reasoning?.effort ?? (freeTier ? "low" : undefined)
  if (eff && eff !== "none") {
    body.reasoning = { effort: eff }
  }

  const maxTokens = chat.max_completion_tokens ?? chat.max_tokens
  if (typeof maxTokens === "number" && maxTokens > 0) {
    body.max_output_tokens = maxTokens
  }

  if (chat.parallel_tool_calls != null) {
    body.parallel_tool_calls = Boolean(chat.parallel_tool_calls)
  }

  const rf = chat.response_format
  if (rf && typeof rf === "object") {
    if (rf.type === "json_object") {
      body.text = { format: { type: "json_object" } }
    } else if (rf.type === "json_schema" && rf.json_schema) {
      body.text = {
        format: {
          type: "json_schema",
          name: rf.json_schema.name ?? "schema",
          schema: rf.json_schema.schema ?? rf.json_schema,
          ...(rf.json_schema.strict != null ? { strict: Boolean(rf.json_schema.strict) } : {}),
        },
      }
    }
  }

  if (freeTier) {
    body.prompt_cache_retention = "24h"
  } else {
    if (typeof chat.temperature === "number") body.temperature = chat.temperature
    if (typeof chat.top_p === "number") body.top_p = chat.top_p
    if (chat.prompt_cache_retention) body.prompt_cache_retention = chat.prompt_cache_retention
  }

  return body
}

export function sanitizeFreeTierResponsesBody(body = {}, wireModel = "gpt-6-luna") {
  const next = { ...body, model: wireModel, store: false, prompt_cache_retention: "24h" }
  delete next.temperature
  delete next.top_p
  delete next.stop
  delete next.stop_sequences
  return next
}

export function responsesToChatUsage(u = {}) {
  const inDetails = u?.input_tokens_details ?? {}
  const outDetails = u?.output_tokens_details ?? {}
  const promptTokens = u?.input_tokens ?? 0
  const completionTokens = u?.output_tokens ?? 0
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: u?.total_tokens ?? promptTokens + completionTokens,
  }
  if (inDetails.cached_tokens != null || inDetails.cache_write_tokens != null) {
    usage.prompt_tokens_details = {}
    if (inDetails.cached_tokens != null) usage.prompt_tokens_details.cached_tokens = inDetails.cached_tokens
    if (inDetails.cache_write_tokens != null) usage.prompt_tokens_details.cache_write_tokens = inDetails.cache_write_tokens
  }
  if (outDetails.reasoning_tokens != null) {
    usage.completion_tokens_details = { reasoning_tokens: outDetails.reasoning_tokens }
  }
  return usage
}

export function responsesFinishReason(resp, defaultReason = "stop") {
  if (resp?.status === "incomplete") {
    const reason = resp?.status_details?.reason ?? resp?.status_details?.type
    return reason === "max_output_tokens" || reason === "length" ? "length" : "content_filter"
  }
  if (resp?.status === "failed" || resp?.status === "cancelled") return "stop"
  return defaultReason
}

function responseOutputToMessage(items = []) {
  let text = ""
  let reasoningText = ""
  const toolCalls = []

  for (const item of items) {
    if (item?.type === "message") {
      for (const c of item?.content ?? []) {
        if ((c?.type === "output_text" || c?.type === "input_text") && typeof c.text === "string") {
          text += c.text
        } else if (c?.type === "refusal" && typeof c.refusal === "string") {
          text += `[refusal: ${c.refusal}]`
        } else if (c?.type === "output_image" && c.image_url) {
          text += `[image: ${c.image_url}]`
        } else if (c?.text) {
          text += String(c.text)
        }
      }
    } else if (item?.type === "function_call") {
      toolCalls.push({
        id: item.call_id ?? item.id ?? `call_${Math.random().toString(36).slice(2)}`,
        type: "function",
        function: {
          name: item.name ?? "",
          arguments: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {}),
        },
      })
    } else if (item?.type === "reasoning") {
      const summary = (item.summary ?? [])
        .map((s) => s?.text ?? "")
        .filter(Boolean)
        .join("\n")
      if (summary) reasoningText += reasoningText ? `\n${summary}` : summary
    }
  }

  const message = { role: "assistant", content: text }
  if (reasoningText) message.reasoning_content = reasoningText
  if (toolCalls.length > 0) message.tool_calls = toolCalls
  return { message, finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop" }
}

export function responsesJsonToChatJson(resp, replyModel = "junie-lite") {
  const { message, finish_reason: itemReason } = responseOutputToMessage(resp?.output)
  const finishReason = responsesFinishReason(resp, itemReason)

  const failure = resp?.error ?? (resp?.status === "failed" ? (resp?.status_details ?? "upstream failed") : null)
  if (failure && !message.content) {
    const msg = typeof failure === "string" ? failure : (failure?.message ?? failure?.type ?? "upstream error")
    message.content = `[Junie upstream error: ${String(msg).slice(0, 500)}]`
  }

  return {
    id: resp?.id ?? `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: resp?.created_at ?? Math.floor(Date.now() / 1000),
    model: replyModel,
    choices: [{ index: 0, message, finish_reason: finishReason }],
    usage: responsesToChatUsage(resp?.usage),
  }
}

export function responsesEventToChatChunks(d, replyModel, id, state) {
  const created = Math.floor(Date.now() / 1000)
  const makeChunk = (delta, finish_reason = null, usage) => {
    const frame = {
      id,
      object: "chat.completion.chunk",
      created,
      model: replyModel,
      choices: [{ index: 0, delta, finish_reason }],
    }
    if (usage) frame.usage = usage
    return `data: ${JSON.stringify(frame)}\n\n`
  }

  const out = []
  const t = d?.type

  if (t === "response.output_text.delta") {
    if (d.delta) {
      const itemKey = d.item_id ?? d.output_index ?? 0
      state.textByItem ??= new Map()
      state.textByItem.set(itemKey, (state.textByItem.get(itemKey) ?? "") + d.delta)
      out.push(makeChunk({ content: d.delta }))
    }
  } else if (t === "response.output_text.done") {
    const itemKey = d.item_id ?? d.output_index ?? 0
    const full = d.text ?? ""
    const got = state.textByItem?.get(itemKey) ?? ""
    if (full && full !== got && full.startsWith(got)) {
      out.push(makeChunk({ content: full.slice(got.length) }))
      state.textByItem ??= new Map()
      state.textByItem.set(itemKey, full)
    }
  } else if (t === "response.reasoning_summary_text.delta" || t === "response.reasoning_text.delta") {
    if (d.delta) {
      out.push(makeChunk({ reasoning_content: d.delta }))
    }
  } else if (t === "response.output_item.added" && d.item?.type === "function_call") {
    const idx = state.toolIndex++
    const itemKey = d.item.id ?? d.item.call_id
    if (itemKey) state.toolById.set(itemKey, idx)
    out.push(
      makeChunk({
        tool_calls: [
          {
            index: idx,
            id: d.item.call_id ?? d.item.id ?? `call_${idx}`,
            type: "function",
            function: { name: d.item.name ?? "", arguments: "" },
          },
        ],
      }),
    )
  } else if (t === "response.function_call_arguments.delta") {
    if (!state.toolById.has(d.item_id)) {
      const idx = state.toolIndex++
      state.toolById.set(d.item_id, idx)
      out.push(makeChunk({ tool_calls: [{ index: idx, type: "function", function: { name: "", arguments: "" } }] }))
    }
    const idx = state.toolById.get(d.item_id)
    if (d.delta) {
      state.argByTool ??= new Map()
      state.argByTool.set(idx, (state.argByTool.get(idx) ?? "") + d.delta)
      out.push(makeChunk({ tool_calls: [{ index: idx, function: { arguments: d.delta } }] }))
    }
  } else if (t === "response.function_call_arguments.done") {
    const idx = state.toolById.get(d.item_id) ?? 0
    const full = d.arguments ?? ""
    const got = state.argByTool?.get(idx) ?? ""
    if (full && full !== got && full.startsWith(got)) {
      out.push(makeChunk({ tool_calls: [{ index: idx, function: { arguments: full.slice(got.length) } }] }))
      state.argByTool?.set(idx, full)
    }
  } else if (t === "response.failed" || t === "response.error") {
    const err = d.response?.error ?? d.error ?? d
    const e = typeof err === "string" ? { message: err } : (err ?? {})
    const errorFrame = {
      type: "error",
      error: {
        message: String(e.message ?? e.type ?? t).slice(0, 500),
        type: String(e.type ?? "server_error"),
        ...(e.code != null ? { code: e.code } : {}),
      },
    }
    out.push(`data: ${JSON.stringify(errorFrame)}\n\n`)
    out.push("data: [DONE]\n\n")
    state.done = true
  } else if (t === "response.completed" || t === "response.incomplete") {
    const u = d.response?.usage ?? {}
    const usage = u.input_tokens != null || u.output_tokens != null ? responsesToChatUsage(u) : undefined
    const reason =
      t === "response.incomplete"
        ? responsesFinishReason({ ...d.response, status: "incomplete" }, "stop")
        : state.toolIndex > 0
          ? "tool_calls"
          : "stop"
    out.push(makeChunk({}, reason, usage))
    out.push("data: [DONE]\n\n")
    state.done = true
  }

  return out
}

export function wrapResponsesStreamToChatStream(res, replyModel = "junie-lite") {
  const reader = res.body.getReader()
  const state = { toolIndex: 0, toolById: new Map(), argByTool: new Map(), done: false }
  const id = `chatcmpl-${Date.now()}`
  const enc = new TextEncoder()

  const readable = new ReadableStream({
    start(controller) {
      ;(async () => {
        let buf = ""
        const dec = new TextDecoder()
        const emit = (event) => {
          if (!event) return
          for (const chunk of responsesEventToChatChunks(event, replyModel, id, state)) {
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
          if (tail) {
            const parsed = parseSSEFrame(tail)
            if (parsed) {
              emit(parsed)
            } else if (tail.startsWith("{")) {
              try {
                const json = JSON.parse(tail)
                const chat = responsesJsonToChatJson(json, replyModel)
                const msg = chat.choices?.[0]?.message
                if (msg?.content) {
                  controller.enqueue(
                    enc.encode(
                      `data: ${JSON.stringify({
                        id,
                        object: "chat.completion.chunk",
                        created: Math.floor(Date.now() / 1000),
                        model: replyModel,
                        choices: [{ index: 0, delta: { content: msg.content }, finish_reason: null }],
                      })}\n\n`,
                    ),
                  )
                }
                if (msg?.tool_calls?.length) {
                  controller.enqueue(
                    enc.encode(
                      `data: ${JSON.stringify({
                        id,
                        object: "chat.completion.chunk",
                        created: Math.floor(Date.now() / 1000),
                        model: replyModel,
                        choices: [{ index: 0, delta: { tool_calls: msg.tool_calls.map((tc, i) => ({ index: i, ...tc })) }, finish_reason: null }],
                      })}\n\n`,
                    ),
                  )
                }
              } catch {
                // Ignore non-JSON trailer bytes
              }
            }
          }
        } catch (err) {
          try { controller.error(err) } catch {}
          return
        }
        if (!state.done) {
          controller.enqueue(
            enc.encode(
              `data: ${JSON.stringify({
                id,
                object: "chat.completion.chunk",
                created: Math.floor(Date.now() / 1000),
                model: replyModel,
                choices: [{ index: 0, delta: {}, finish_reason: state.toolIndex > 0 ? "tool_calls" : "stop" }],
              })}\n\n`,
            ),
          )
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
