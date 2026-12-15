import assert from "node:assert/strict"
import test from "node:test"

import { buildContent, reasoningEffortOf, requestChat, timezoneOf } from "../src/chat.mjs"

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

test("单条 user 消息保持原文（不加角色标记）", () => {
  const content = buildContent([{ role: "user", content: "你好" }])
  assert.deepEqual(content.map((block) => block.type), ["text"])
  assert.equal(content[0].text, "你好")
})

test("多轮对话按原文合并，不注入角色标记", () => {
  const content = buildContent([
    { role: "system", content: "你是助手" },
    { role: "user", content: "第一问" },
    { role: "assistant", content: "第一答" },
    { role: "user", content: "第二问" },
  ])
  assert.equal(content.length, 1)
  assert.equal(content[0].text, "你是助手\n\n第一问\n\n第一答\n\n第二问")
  assert.doesNotMatch(content[0].text, /【/)
})

test("data URL 图片 → image 块（base64 + media_type）", () => {
  const content = buildContent([{
    role: "user",
    content: [
      { type: "text", text: "看图" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } },
    ],
  }])
  assert.equal(content.length, 2)
  assert.equal(content[1].type, "image")
  assert.equal(content[1].image.source.data, PNG)
  assert.equal(content[1].image.source.media_type, "image/png")
})

test("data URL 图片超过单张字节上限时拒绝", () => {
  const data = "A".repeat(11 * 1024 * 1024)
  assert.throws(
    () => buildContent([{
      role: "user",
      content: [{ type: "image_url", image_url: { url: `data:image/png;base64,${data}` } }],
    }]),
    /单张图片超过 8 MiB/,
  )
})

test("多张图片总计超限时拒绝", () => {
  const url = `data:image/png;base64,${"A".repeat(9 * 1024 * 1024)}`
  const image = { type: "image_url", image_url: { url } }
  assert.throws(
    () => buildContent([{ role: "user", content: [image, image, image] }]),
    /图片总计超过 16 MiB/,
  )
})

test("不支持的图片 URL 明确报错，不静默丢图", () => {
  assert.throws(
    () => buildContent([{
      role: "user",
      content: [{ type: "image_url", image_url: { url: "blob:https://example.com/1" } }],
    }]),
    /图片 URL 不受支持/,
  )
})

test("过长的 http 图片 URL 被拒绝", () => {
  assert.throws(
    () => buildContent([{
      role: "user",
      content: [{ type: "image_url", image_url: `https://example.com/${"a".repeat(9000)}` }],
    }]),
    /图片 URL 超过/,
  )
})

test("http(s) 图片 → image.source.url", () => {
  const content = buildContent([{
    role: "user",
    content: [{ type: "image_url", image_url: "https://example.com/a.png" }],
  }])
  assert.equal(content[0].image.source.url, "https://example.com/a.png")
})

test("助手历史 tool_calls 不再注入文本", () => {
  const content = buildContent([
    { role: "user", content: "查一下" },
    {
      role: "assistant",
      content: "",
      tool_calls: [{ function: { name: "web_search", arguments: '{"q":"x"}' } }],
    },
    { role: "tool", content: "结果" },
  ])
  assert.equal(content[0].text, "查一下\n\n结果")
  assert.doesNotMatch(content[0].text, /调用|【/)
})

test("tool 消息只保留原文", () => {
  const content = buildContent([
    { role: "user", content: "查天气" },
    { role: "assistant", content: "" },
    { role: "tool", content: "晴 25℃" },
  ])
  assert.equal(content[0].text, "查天气\n\n晴 25℃")
  assert.doesNotMatch(content[0].text, /【工具结果】/)
})

test("空 messages → 空数组", () => {
  assert.deepEqual(buildContent([]), [])
  assert.deepEqual(buildContent(null), [])
})

test("单条 user 消息（数组形式）也不加角色标记", () => {
  const content = buildContent([{
    role: "user",
    content: [
      { type: "text", text: "看图" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } },
    ],
  }])
  assert.equal(content[0].text, "看图")
  assert.equal(content[1].type, "image")
})

test("reasoningEffortOf 认多种写法", () => {
  assert.equal(reasoningEffortOf({ reasoning_effort: "high" }), "high")
  assert.equal(reasoningEffortOf({ reasoning: { effort: "low" } }), "low")
  assert.equal(reasoningEffortOf({ providerOptions: { musework: { reasoningEffort: "extra-high" } } }), "extra_high")
  assert.equal(reasoningEffortOf({}), "medium")
  assert.equal(reasoningEffortOf({ reasoning_effort: "unknown" }), "medium")
})

test("requestChat 不设本地连接超时，只跟随宿主 signal", async () => {
  let receivedSignal = null
  const waitAbort = (_url, init) => new Promise((resolve, reject) => {
    receivedSignal = init.signal
    init.signal?.addEventListener("abort", () => reject(init.signal.reason), { once: true })
  })
  const controller = new AbortController()
  const pending = requestChat(waitAbort, { token: "t", payload: {}, signal: controller.signal })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(receivedSignal, controller.signal)
  controller.abort(new Error("用户取消"))
  await assert.rejects(pending, /用户取消/)
})

test("timezoneOf 返回合法 IANA 名称或空串", () => {
  const tz = timezoneOf()
  assert.equal(typeof tz, "string")
  if (tz) assert.doesNotMatch(tz, /[\r\n]/)
})

function jsonOf(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })
}

function sseOf(frames) {
  return new Response(frames.map((frame) => `${frame}\n\n`).join(""), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  })
}

const REPLY_FRAMES = [
  "event:component.content\ndata:{\"component_type\":\"reply\",\"payload\":{\"content_delta\":\"好\"}}",
  "event:session.idle\ndata:{\"session_id\":\"s\"}",
]

function sessionFake() {
  const state = { sessions: 0, chats: [], deletes: 0 }
  const impl = async (input, init = {}) => {
    const url = String(input?.url || input)
    const method = String(init?.method || "GET").toUpperCase()
    if (url.endsWith("/api/v1/sessions") && method === "POST") {
      state.sessions += 1
      return jsonOf({ data: { session_id: `s-${state.sessions}`, channel_id: "c", agent_id: "a" } })
    }
    if (url.includes("/delete")) {
      state.deletes += 1
      return jsonOf({ data: {} })
    }
    if (url.endsWith("/api/v1/chat/completions")) {
      state.chats.push(JSON.parse(String(init.body)))
      return sseOf(REPLY_FRAMES)
    }
    return jsonOf({ code: "NOT_FOUND" }, 404)
  }
  return { impl, state }
}

async function chatTurn(impl, { messages, accountKey }) {
  const { museChat } = await import("../src/chat.mjs")
  const response = await museChat({
    fetchImpl: impl,
    token: "token",
    device: {},
    agentId: "a",
    channelId: "c",
    modelKey: "gpt-6-luna",
    body: { messages },
    accountKey,
    stream: false,
    onDone: () => {},
  })
  return response.json()
}

test("同一会话第二轮复用 session 并只发增量消息", async () => {
  const { impl, state } = sessionFake()
  const key = "reuse-account"
  const first = [{ role: "user", content: "我叫小明" }]
  await chatTurn(impl, { messages: first, accountKey: key })
  const second = [...first, { role: "assistant", content: "好的" }, { role: "user", content: "我叫什么" }]
  await chatTurn(impl, { messages: second, accountKey: key })
  assert.equal(state.sessions, 1)
  assert.equal(state.deletes, 0)
  assert.equal(state.chats.length, 2)
  assert.deepEqual(state.chats[1].content.map((block) => block.text), ["我叫什么"])
  assert.equal(state.chats[1].session_id, "s-1")
  assert.equal(state.chats[0].content.length, 1)
})

test("历史被改写时新建 session 并重发全文", async () => {
  const { impl, state } = sessionFake()
  const key = "rewrite-account"
  await chatTurn(impl, { messages: [{ role: "user", content: "第一问" }], accountKey: key })
  await chatTurn(impl, { messages: [{ role: "user", content: "另一个问题" }], accountKey: key })
  assert.equal(state.sessions, 2)
  assert.equal(state.chats[1].session_id, "s-2")
  assert.equal(state.chats[1].content[0].text, "另一个问题")
})

test("不同账号不复用对方的 session", async () => {
  const { impl, state } = sessionFake()
  const messages = [{ role: "user", content: "同一个问题" }]
  await chatTurn(impl, { messages, accountKey: "account-a" })
  await chatTurn(impl, { messages: [...messages, { role: "assistant", content: "答" }, { role: "user", content: "追问" }], accountKey: "account-b" })
  assert.equal(state.sessions, 2)
})

test("同一 session 只保留最新一条池记录", async () => {
  const { museChat, _internal } = await import("../src/chat.mjs")
  _internal.clearSessionPool()
  const { impl } = sessionFake()
  const key = "single-entry-account"
  const first = [{ role: "user", content: "第一轮" }]
  await chatTurn(impl, { messages: first, accountKey: key })
  await chatTurn(impl, { messages: [...first, { role: "assistant", content: "答" }, { role: "user", content: "第二轮" }], accountKey: key })
  assert.equal(_internal.sessionPool.size, 1)
  const [entry] = [..._internal.sessionPool.values()]
  assert.equal(entry.hashes.length, 3)
  void museChat
})
