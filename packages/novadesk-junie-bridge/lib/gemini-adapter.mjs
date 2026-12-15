import { nextSSEFrame, parseSSEFrame } from "./responses-adapter.mjs"

function safeParseJson(raw) {
  if (raw && typeof raw === "object") return raw
  if (typeof raw !== "string" || !raw.trim()) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return { result: raw }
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

function imagePartToGeminiPart(part) {
  const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url
  if (!url) return null
  const dataMatch = /^data:([^;,]+);base64,(.+)$/i.exec(url)
  if (dataMatch) {
    return {
      inlineData: {
        mimeType: dataMatch[1],
        data: dataMatch[2],
      },
    }
  }
  return {
    fileData: {
      mimeType: "image/jpeg",
      fileUri: url,
    },
  }
}

function contentToGeminiParts(content) {
  if (content == null) return []
  if (typeof content === "string") return content ? [{ text: content }] : []
  if (!Array.isArray(content)) return [{ text: String(content) }]

  const parts = []
  for (const p of content) {
    if (typeof p === "string") {
      if (p) parts.push({ text: p })
      continue
    }
    if (!p || typeof p !== "object") continue
    if (p.type === "text" || p.type === "input_text") {
      if (p.text) parts.push({ text: String(p.text) })
    } else if (p.type === "image_url" || p.type === "input_image") {
      const img = imagePartToGeminiPart(p)
      if (img) parts.push(img)
    } else if (p.text != null) {
      parts.push({ text: String(p.text) })
    }
  }
  return parts
}

function pushCoalesced(contents, role, parts) {
  if (!parts.length) return
  const prev = contents[contents.length - 1]
  if (prev && prev.role === role) {
    prev.parts.push(...parts)
  } else {
    contents.push({ role, parts: [...parts] })
  }
}

function sanitizeSchema(schema) {
  if (!schema || typeof schema !== "object") return schema
  if (Array.isArray(schema)) return schema.map(sanitizeSchema)
  const out = {}
  for (const [k, v] of Object.entries(schema)) {
    if (k === "$schema") continue
    out[k] = sanitizeSchema(v)
  }
  return out
}

export function chatToGeminiBody(chat = {}) {
  const systemTexts = []
  const contents = []
  const callIdToName = new Map()

  for (const m of chat.messages ?? []) {
    if (!m || typeof m !== "object") continue
    const role = m.role ?? "user"

    if (role === "system" || role === "developer") {
      const text = contentToText(m.content)
      if (text) systemTexts.push(text)
      continue
    }

    if (role === "tool") {
      const name = callIdToName.get(m.tool_call_id) ?? m.name ?? "tool"
      const text = contentToText(m.content)
      const parsed = safeParseJson(text)
      const responseObj =
        parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { result: parsed }
      pushCoalesced(contents, "user", [
        {
          functionResponse: {
            name,
            response: responseObj,
          },
        },
      ])
      continue
    }

    if (role === "assistant") {
      const parts = contentToGeminiParts(m.content)
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          const fnName = tc.function?.name ?? tc.name ?? ""
          if (tc.id && fnName) callIdToName.set(tc.id, fnName)
          const parsedArgs = safeParseJson(tc.function?.arguments ?? tc.arguments)
          parts.push({
            functionCall: {
              name: fnName,
              args: parsedArgs && typeof parsedArgs === "object" && !Array.isArray(parsedArgs) ? parsedArgs : {},
            },
          })
        }
      }
      if (!parts.length) parts.push({ text: "" })
      pushCoalesced(contents, "model", parts)
      continue
    }

    const parts = contentToGeminiParts(m.content)
    if (!parts.length) parts.push({ text: "" })
    pushCoalesced(contents, "user", parts)
  }

  const body = { contents }

  if (systemTexts.length > 0) {
    body.systemInstruction = { parts: [{ text: systemTexts.join("\n\n") }] }
  }

  const generationConfig = {}
  const maxTokens = chat.max_completion_tokens ?? chat.max_tokens
  if (typeof maxTokens === "number" && maxTokens > 0) generationConfig.maxOutputTokens = maxTokens
  if (typeof chat.temperature === "number") generationConfig.temperature = chat.temperature
  if (typeof chat.top_p === "number") generationConfig.topP = chat.top_p
  if (chat.stop != null) {
    generationConfig.stopSequences = Array.isArray(chat.stop) ? chat.stop : [String(chat.stop)]
  }
  if (chat.response_format?.type === "json_object") {
    generationConfig.responseMimeType = "application/json"
  } else if (chat.response_format?.type === "json_schema" && chat.response_format.json_schema) {
    generationConfig.responseMimeType = "application/json"
    const schema = chat.response_format.json_schema.schema ?? chat.response_format.json_schema
    if (schema) generationConfig.responseSchema = sanitizeSchema(schema)
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig
  }

  if (Array.isArray(chat.tools) && chat.tools.length > 0) {
    const declarations = []
    for (const t of chat.tools) {
      if (t?.type === "function" && t.function) {
        declarations.push({
          name: t.function.name ?? t.name,
          ...(t.function.description != null ? { description: t.function.description } : {}),
          ...(t.function.parameters ? { parameters: sanitizeSchema(t.function.parameters) } : {}),
        })
      }
    }
    if (declarations.length > 0) {
      body.tools = [{ functionDeclarations: declarations }]
    }
  }

  if (chat.tool_choice != null) {
    const tc = chat.tool_choice
    if (tc === "auto") body.toolConfig = { functionCallingConfig: { mode: "AUTO" } }
    else if (tc === "required") body.toolConfig = { functionCallingConfig: { mode: "ANY" } }
    else if (tc === "none") body.toolConfig = { functionCallingConfig: { mode: "NONE" } }
    else if (tc?.type === "function") {
      body.toolConfig = {
        functionCallingConfig: {
          mode: "ANY",
          allowedFunctionNames: [tc.function?.name ?? tc.name],
        },
      }
    }
  }

  return body
}

export function geminiUsageToChatUsage(meta = {}) {
  const promptTokens = meta?.promptTokenCount ?? 0
  const candidatesTokens = meta?.candidatesTokenCount ?? 0
  const thoughtsTokens = meta?.thoughtsTokenCount ?? 0
  const completionTokens = candidatesTokens + thoughtsTokens
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: meta?.totalTokenCount ?? promptTokens + completionTokens,
  }
  if (meta?.cachedContentTokenCount != null) {
    usage.prompt_tokens_details = { cached_tokens: meta.cachedContentTokenCount }
  }
  if (meta?.thoughtsTokenCount != null) {
    usage.completion_tokens_details = { reasoning_tokens: meta.thoughtsTokenCount }
  }
  return usage
}

export function geminiFinishReasonToChat(reason, hasToolCalls = false) {
  if (hasToolCalls) return "tool_calls"
  const upper = String(reason ?? "").toUpperCase()
  if (upper === "MAX_TOKENS") return "length"
  if (upper === "SAFETY" || upper === "RECITATION" || upper === "BLOCKLIST" || upper === "PROHIBITED_CONTENT") {
    return "content_filter"
  }
  return "stop"
}

export function geminiJsonToChatJson(resp, replyModel) {
  const candidate = resp?.candidates?.[0] ?? {}
  const parts = candidate?.content?.parts ?? []
  let content = ""
  let reasoning = ""
  const toolCalls = []

  for (const p of parts) {
    if (p?.thought && typeof p.text === "string") {
      reasoning += reasoning ? `\n${p.text}` : p.text
    } else if (typeof p?.text === "string") {
      content += p.text
    } else if (p?.functionCall) {
      toolCalls.push({
        id: `call_${toolCalls.length}_${Math.random().toString(36).slice(2, 8)}`,
        type: "function",
        function: {
          name: p.functionCall.name ?? "",
          arguments: JSON.stringify(p.functionCall.args ?? {}),
        },
      })
    }
  }

  const message = { role: "assistant", content }
  if (reasoning) message.reasoning_content = reasoning
  if (toolCalls.length > 0) message.tool_calls = toolCalls

  return {
    id: resp?.responseId ?? `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: replyModel ?? resp?.modelVersion ?? "gemini",
    choices: [
      {
        index: 0,
        message,
        finish_reason: geminiFinishReasonToChat(candidate?.finishReason, toolCalls.length > 0),
      },
    ],
    usage: geminiUsageToChatUsage(resp?.usageMetadata),
  }
}

export function geminiEventToChatChunks(data, replyModel, id, state) {
  const created = Math.floor(Date.now() / 1000)
  const makeChunk = (delta, finish_reason = null, usage) => {
    const frame = {
      id: state.responseId || id,
      object: "chat.completion.chunk",
      created,
      model: replyModel,
      choices: [{ index: 0, delta, finish_reason }],
    }
    if (usage) frame.usage = usage
    return `data: ${JSON.stringify(frame)}\n\n`
  }

  const out = []
  if (data?.responseId) state.responseId = data.responseId
  if (data?.usageMetadata) state.usageMetadata = data.usageMetadata

  if (!state.roleSent) {
    state.roleSent = true
    out.push(makeChunk({ role: "assistant", content: "" }))
  }

  const candidate = data?.candidates?.[0]
  for (const p of candidate?.content?.parts ?? []) {
    if (p?.thought && typeof p.text === "string" && p.text) {
      out.push(makeChunk({ reasoning_content: p.text }))
    } else if (typeof p?.text === "string" && p.text) {
      out.push(makeChunk({ content: p.text }))
    } else if (p?.functionCall) {
      const idx = state.toolIndex++
      out.push(
        makeChunk({
          tool_calls: [
            {
              index: idx,
              id: `call_${idx}_${Math.random().toString(36).slice(2, 8)}`,
              type: "function",
              function: {
                name: p.functionCall.name ?? "",
                arguments: JSON.stringify(p.functionCall.args ?? {}),
              },
            },
          ],
        }),
      )
    }
  }

  if (candidate?.finishReason) {
    state.finishReason = candidate.finishReason
  }

  return out
}

export function wrapGeminiStreamToChatStream(res, replyModel) {
  const reader = res.body.getReader()
  const id = `chatcmpl-${Date.now()}`
  const state = {
    responseId: id,
    roleSent: false,
    toolIndex: 0,
    finishReason: null,
    usageMetadata: null,
  }
  const enc = new TextEncoder()

  const readable = new ReadableStream({
    start(controller) {
      ;(async () => {
        let buf = ""
        const dec = new TextDecoder()
        const emit = (payload) => {
          if (!payload) return
          for (const chunk of geminiEventToChatChunks(payload, replyModel, id, state)) {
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

        const finalFrame = {
          id: state.responseId || id,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: replyModel,
          choices: [
            {
              index: 0,
              delta: {},
              finish_reason: geminiFinishReasonToChat(state.finishReason, state.toolIndex > 0),
            },
          ],
          ...(state.usageMetadata ? { usage: geminiUsageToChatUsage(state.usageMetadata) } : {}),
        }
        controller.enqueue(enc.encode(`data: ${JSON.stringify(finalFrame)}\n\n`))
        controller.enqueue(enc.encode("data: [DONE]\n\n"))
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
