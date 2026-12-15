import test from "node:test"
import assert from "node:assert/strict"
import {
  chatToResponsesBody,
  responsesJsonToChatJson,
  wrapResponsesStreamToChatStream,
} from "../lib/responses-adapter.mjs"
import {
  anthropicJsonToChatJson,
  chatToAnthropicBody,
  wrapAnthropicStreamToChatStream,
} from "../lib/anthropic-adapter.mjs"
import {
  chatToGeminiBody,
  geminiJsonToChatJson,
  wrapGeminiStreamToChatStream,
} from "../lib/gemini-adapter.mjs"

function streamFromLines(chunks) {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(enc.encode(c))
        controller.close()
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  )
}

function parseSseDataEvents(rawText) {
  const events = []
  for (const frame of rawText.split("\n\n")) {
    const line = frame.split("\n").find((l) => l.startsWith("data:"))
    if (!line) continue
    const data = line.slice(5).trim()
    events.push(data === "[DONE]" ? "[DONE]" : JSON.parse(data))
  }
  return events
}

test("responses-adapter: chatToResponsesBody handles freeTier constraints, tools, images, response_format", () => {
  const chat = {
    model: "junie-lite",
    temperature: 0.7,
    top_p: 0.9,
    max_tokens: 512,
    response_format: { type: "json_object" },
    tools: [{ type: "function", function: { name: "get_weather", description: "wx", parameters: { type: "object" } } }],
    tool_choice: { type: "function", function: { name: "get_weather" } },
    messages: [
      { role: "system", content: "Be concise." },
      {
        role: "user",
        content: [
          { type: "text", text: "Look" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        ],
      },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call_1", type: "function", function: { name: "get_weather", arguments: '{"city":"NYC"}' } }],
      },
      { role: "tool", tool_call_id: "call_1", content: '{"temp":20}' },
    ],
  }

  const freeBody = chatToResponsesBody(chat, { model: "gpt-6-luna", freeTier: true })
  assert.equal(freeBody.model, "gpt-6-luna")
  assert.equal(freeBody.instructions, "Be concise.")
  assert.equal(freeBody.prompt_cache_retention, "24h")
  assert.equal(freeBody.temperature, undefined)
  assert.equal(freeBody.top_p, undefined)
  assert.equal(freeBody.text.format.type, "json_object")
  assert.equal(freeBody.tools[0].name, "get_weather")
  assert.deepEqual(freeBody.tool_choice, { type: "function", name: "get_weather" })
  assert.equal(freeBody.input[0].content[1].type, "input_image")
  assert.equal(freeBody.input[1].type, "function_call")
  assert.equal(freeBody.input[2].type, "function_call_output")

  const paidBody = chatToResponsesBody(chat, { model: "grok-4.7", freeTier: false })
  assert.equal(paidBody.temperature, 0.7)
  assert.equal(paidBody.top_p, 0.9)
  assert.equal(paidBody.prompt_cache_retention, undefined)
})

test("responses-adapter: non-stream JSON and streaming SSE preserve tool_calls, reasoning, and cache tokens", async () => {
  const json = responsesJsonToChatJson(
    {
      id: "resp_1",
      status: "completed",
      output: [
        { type: "reasoning", summary: [{ text: "thinking step" }] },
        { type: "message", content: [{ type: "output_text", text: "Hello!" }] },
        { type: "function_call", call_id: "c1", name: "ping", arguments: '{"x":1}' },
      ],
      usage: {
        input_tokens: 100,
        output_tokens: 25,
        total_tokens: 125,
        input_tokens_details: { cached_tokens: 80 },
        output_tokens_details: { reasoning_tokens: 10 },
      },
    },
    "junie-lite",
  )

  assert.equal(json.choices[0].message.content, "Hello!")
  assert.equal(json.choices[0].message.reasoning_content, "thinking step")
  assert.equal(json.choices[0].message.tool_calls[0].function.name, "ping")
  assert.equal(json.choices[0].finish_reason, "tool_calls")
  assert.equal(json.usage.prompt_tokens_details.cached_tokens, 80)
  assert.equal(json.usage.completion_tokens_details.reasoning_tokens, 10)

  const sseRes = streamFromLines([
    'data: {"type":"response.reasoning_summary_text.delta","delta":"step"}\n\n',
    'data: {"type":"response.output_text.delta","delta":"Hi "}\n\n',
    'data: {"type":"response.output_text.done","text":"Hi there"}\n\n',
    'data: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc1","call_id":"call_1","name":"ls"}}\n\n',
    'data: {"type":"response.function_call_arguments.delta","item_id":"fc1","delta":"{\\"p\\":"}\n\n',
    'data: {"type":"response.function_call_arguments.done","item_id":"fc1","arguments":"{\\"p\\":\\".\\"}"}\n\n',
    'data: {"type":"response.completed","response":{"usage":{"input_tokens":50,"output_tokens":10,"input_tokens_details":{"cached_tokens":40}}}}\n\n',
  ])

  const wrapped = wrapResponsesStreamToChatStream(sseRes, "grok-4.7")
  const events = parseSseDataEvents(await wrapped.text())
  assert.equal(events.at(-1), "[DONE]")
  const text = events.filter((e) => typeof e === "object").map((e) => e.choices?.[0]?.delta?.content ?? "").join("")
  assert.equal(text, "Hi there")
  const args = events
    .filter((e) => typeof e === "object")
    .flatMap((e) => e.choices?.[0]?.delta?.tool_calls ?? [])
    .map((tc) => tc.function?.arguments ?? "")
    .join("")
  assert.equal(args, '{"p":"."}')
  const finalObj = events.at(-2)
  assert.equal(finalObj.choices[0].finish_reason, "tool_calls")
  assert.equal(finalObj.usage.prompt_tokens_details.cached_tokens, 40)
})

test("anthropic-adapter: chatToAnthropicBody, non-stream JSON, and SSE streaming", async () => {
  const body = chatToAnthropicBody(
    {
      model: "claude-haiku-5-5",
      max_tokens: 256,
      tools: [{ type: "function", function: { name: "calc", description: "math", parameters: { type: "object" } } }],
      tool_choice: "required",
      messages: [
        { role: "system", content: "Sys prompt" },
        {
          role: "user",
          content: [
            { type: "text", text: "What is this?" },
            { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/4AA=" } },
          ],
        },
        {
          role: "assistant",
          content: "Checking",
          tool_calls: [{ id: "tu_1", type: "function", function: { name: "calc", arguments: '{"a":2}' } }],
        },
        { role: "tool", tool_call_id: "tu_1", content: "4" },
      ],
    },
    { model: "claude-haiku-5-5" },
  )

  assert.equal(body.system, "Sys prompt")
  assert.deepEqual(body.tool_choice, { type: "any" })
  assert.equal(body.messages[0].content[1].source.type, "base64")
  assert.equal(body.messages[1].content[1].type, "tool_use")
  assert.deepEqual(body.messages[1].content[1].input, { a: 2 })
  assert.equal(body.messages[2].role, "user")
  assert.equal(body.messages[2].content[0].type, "tool_result")

  const chatJson = anthropicJsonToChatJson(
    {
      id: "msg_1",
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "hmm" },
        { type: "text", text: "42" },
      ],
      usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 },
    },
    "claude-haiku-5-5",
  )
  assert.equal(chatJson.choices[0].message.content, "42")
  assert.equal(chatJson.choices[0].message.reasoning_content, "hmm")
  assert.equal(chatJson.usage.prompt_tokens, 100)
  assert.equal(chatJson.usage.prompt_tokens_details.cached_tokens, 90)

  const sseRes = streamFromLines([
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_s1","usage":{"input_tokens":12,"cache_read_input_tokens":8}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_9","name":"read"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"f\\":\\"a\\"}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ])

  const wrapped = wrapAnthropicStreamToChatStream(sseRes, "claude-haiku-5-5")
  const events = parseSseDataEvents(await wrapped.text())
  assert.equal(events.at(-1), "[DONE]")
  const content = events.filter((e) => typeof e === "object").map((e) => e.choices?.[0]?.delta?.content ?? "").join("")
  assert.equal(content, "Hello")
  const finalObj = events.at(-2)
  assert.equal(finalObj.choices[0].finish_reason, "tool_calls")
  assert.equal(finalObj.usage.prompt_tokens, 20)
  assert.equal(finalObj.usage.completion_tokens, 7)
})

test("gemini-adapter: chatToGeminiBody, non-stream JSON, and SSE streaming", async () => {
  const body = chatToGeminiBody({
    max_tokens: 128,
    temperature: 0.2,
    response_format: { type: "json_object" },
    tools: [{ type: "function", function: { name: "lookup", parameters: { $schema: "http://json-schema.org/draft-07/schema#", type: "object" } } }],
    messages: [
      { role: "system", content: "You are Gemini." },
      {
        role: "user",
        content: [
          { type: "text", text: "Describe" },
          { type: "image_url", image_url: { url: "data:image/png;base64,iVBOR==" } },
        ],
      },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "tc_1", type: "function", function: { name: "lookup", arguments: '{"q":"test"}' } }],
      },
      { role: "tool", tool_call_id: "tc_1", content: '{"ok":true}' },
    ],
  })

  assert.equal(body.systemInstruction.parts[0].text, "You are Gemini.")
  assert.equal(body.generationConfig.maxOutputTokens, 128)
  assert.equal(body.generationConfig.responseMimeType, "application/json")
  assert.equal(body.tools[0].functionDeclarations[0].parameters.$schema, undefined)
  assert.equal(body.contents[0].parts[1].inlineData.mimeType, "image/png")
  assert.equal(body.contents[1].role, "model")
  assert.deepEqual(body.contents[1].parts[0].functionCall, { name: "lookup", args: { q: "test" } })
  assert.equal(body.contents[2].parts[0].functionResponse.name, "lookup")

  const chatJson = geminiJsonToChatJson(
    {
      responseId: "gem_1",
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: "reasoning..." },
              { text: "Done." },
            ],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 5, thoughtsTokenCount: 3, cachedContentTokenCount: 20 },
    },
    "gemini-3.8-flash",
  )
  assert.equal(chatJson.choices[0].message.content, "Done.")
  assert.equal(chatJson.choices[0].message.reasoning_content, "reasoning...")
  assert.equal(chatJson.usage.prompt_tokens_details.cached_tokens, 20)
  assert.equal(chatJson.usage.completion_tokens_details.reasoning_tokens, 3)

  const sseRes = streamFromLines([
    'data: {"responseId":"gem_s1","candidates":[{"content":{"parts":[{"text":"One "}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"Two"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":2,"totalTokenCount":12}}\n\n',
  ])
  const wrapped = wrapGeminiStreamToChatStream(sseRes, "gemini-3.8-flash")
  const events = parseSseDataEvents(await wrapped.text())
  assert.equal(events.at(-1), "[DONE]")
  const content = events.filter((e) => typeof e === "object").map((e) => e.choices?.[0]?.delta?.content ?? "").join("")
  assert.equal(content, "One Two")
  assert.equal(events.at(-2).usage.total_tokens, 12)
})
