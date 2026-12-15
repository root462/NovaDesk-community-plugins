import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { SESSION_HEADER, chat } from "../src/chat.mjs"
import { errorResponse } from "../src/http.mjs"

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "nuwax-chat-"))
const SESSION_FILE = join(process.env.XDG_CONFIG_HOME, "novadesk", "nuwax-sessions.json")

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl"
const AUTH = { access: JWT }
const originalFetch = globalThis.fetch

async function freshChat(tag) {
  return import(`../src/chat.mjs?${tag}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
}

function sessionsOfFile() {
  return JSON.parse(readFileSync(SESSION_FILE, "utf8"))
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function sse(text) {
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } })
}

function stubUpstream({ agentId = 44, conversationId = 900001, chatResponse, onChat }) {
  const calls = { config: 0, create: 0, chat: 0, bodies: [] }
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/tenant/config") {
      calls.config += 1
      return json({ code: "0000", data: { defaultAgentId: agentId } })
    }
    if (path === "/api/agent/conversation/create") {
      calls.create += 1
      return json({ code: "0000", data: { id: conversationId, uid: `conv-${conversationId}` } })
    }
    if (path === "/api/agent/conversation/chat") {
      calls.chat += 1
      const body = JSON.parse(await request.text())
      calls.bodies.push(body)
      if (onChat) onChat(body)
      return chatResponse(body)
    }
    throw new Error(`未预期的请求：${path}`)
  }
  return calls
}

function framesOf(text) {
  return text
    .split("\n\n")
    .filter((frame) => frame.trim().length > 0)
    .map((frame) => {
      assert.ok(frame.startsWith("data: "), `非法帧：${frame}`)
      const payload = frame.slice(6)
      return payload === "[DONE]" ? "[DONE]" : JSON.parse(payload)
    })
}

const MESSAGE_FRAME = (text, extra = {}) =>
  `data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "CHAT", text, ...extra } })}\n\n`

test("新会话：先建会话再发消息，会话 id 来自 create", async () => {
  const calls = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("你好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  await chat({
    auth: AUTH,
    sessionId: "t-new-session",
    body: { messages: [{ role: "user", content: "你好" }], model: "298240" },
  })
  assert.equal(calls.config, 1)
  assert.equal(calls.create, 1)
  assert.equal(calls.chat, 1)
  assert.deepEqual(calls.bodies[0], {
    conversationId: 900001,
    message: "你好",
    modelId: "298240",
    agentMode: "yolo",
    debug: false,
  })
})

test("同 x-novadesk-session 第二轮只发最后一条 user，且不再建会话", async () => {
  const calls = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  const messages = [{ role: "user", content: "第一问" }]
  await chat({ auth: AUTH, sessionId: "t-round-second", body: { messages } })
  await chat({
    auth: AUTH,
    sessionId: "t-round-second",
    body: { messages: [...messages, { role: "assistant", content: "第一答" }, { role: "user", content: "第二问" }] },
  })
  assert.equal(calls.create, 1)
  assert.equal(calls.chat, 2)
  assert.equal(calls.bodies[0].message, "第一问")
  assert.equal(calls.bodies[1].message, "第二问")
  assert.equal(calls.bodies[1].conversationId, 900001)
})

test("无 session 时按 sha256 回退，同一首条消息命中同一云端会话", async () => {
  const calls = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  const first = "sha-回退-首条-唯一文本"
  await chat({ auth: AUTH, body: { messages: [{ role: "user", content: first }] } })
  await chat({
    auth: AUTH,
    body: { messages: [{ role: "user", content: first }, { role: "assistant", content: "答" }, { role: "user", content: "继续" }] },
  })
  assert.equal(calls.create, 1)
  assert.equal(calls.chat, 2)
  assert.equal(calls.bodies[1].message, "继续")

  await chat({ auth: AUTH, body: { messages: [{ role: "user", content: "sha-回退-另一个首条" }] } })
  assert.equal(calls.create, 2)
})

test("新会话历史前缀格式固定，历史超长只保留末尾 20000 字符", async () => {
  const calls = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  await chat({
    auth: AUTH,
    sessionId: "t-history-format",
    body: {
      messages: [
        { role: "user", content: "aaa" },
        { role: "assistant", content: "bbb" },
        { role: "user", content: "ccc" },
      ],
    },
  })
  assert.equal(calls.bodies[0].message, "[之前的对话]\n用户: aaa\n助手: bbb\n[本次消息]\nccc")

  const long = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  await chat({
    auth: AUTH,
    sessionId: "t-history-cap",
    body: {
      messages: [
        { role: "user", content: "x".repeat(3000) },
        { role: "assistant", content: "y".repeat(30000) },
        { role: "user", content: "末" },
      ],
    },
  })
  const history = `用户: ${"x".repeat(3000)}\n助手: ${"y".repeat(30000)}`
  const expected = `[之前的对话]\n${history.slice(-20000)}\n[本次消息]\n末`
  assert.equal(long.bodies[0].message, expected)
  assert.equal(long.bodies[0].message.length, 20000 + 16 + 1)
})

test("图片历史在压缩文本里记成 [图片] 占位", async () => {
  const calls = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  await chat({
    auth: AUTH,
    sessionId: "t-history-image",
    body: {
      messages: [
        { role: "user", content: [{ type: "text", text: "看图" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
        { role: "assistant", content: "看到了" },
        { role: "user", content: "再说一次" },
      ],
    },
  })
  assert.equal(calls.bodies[0].message, "[之前的对话]\n用户: 看图\n[图片]\n助手: 看到了\n[本次消息]\n再说一次")
})

test("model 为空或缺失时 body 不带 modelId，非空原样透传", async () => {
  const calls = stubUpstream({ chatResponse: () => sse(`${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  await chat({ auth: AUTH, sessionId: "t-model-empty", body: { messages: [{ role: "user", content: "a" }], model: "" } })
  await chat({ auth: AUTH, sessionId: "t-model-missing", body: { messages: [{ role: "user", content: "a" }] } })
  await chat({ auth: AUTH, sessionId: "t-model-string", body: { messages: [{ role: "user", content: "a" }], model: "298240" } })
  await chat({ auth: AUTH, sessionId: "t-model-number", body: { messages: [{ role: "user", content: "a" }], model: 298240 } })
  assert.equal("modelId" in calls.bodies[0], false)
  assert.equal("modelId" in calls.bodies[1], false)
  assert.equal(calls.bodies[2].modelId, "298240")
  assert.equal(calls.bodies[3].modelId, 298240)
})

test("HTTP 200 + code 4010 抛 401，errorResponse 带 expired", async () => {
  stubUpstream({
    chatResponse: () => json({ code: "4010", message: "Not signed in or session expired." }),
  })
  let caught = null
  try {
    await chat({ auth: AUTH, sessionId: "t-code-4010", body: { messages: [{ role: "user", content: "hi" }] } })
  } catch (error) {
    caught = error
  }
  assert.ok(caught, "应当抛错")
  assert.equal(caught.status, 401)
  assert.equal(caught.signIn, "expired")
  const mapped = errorResponse(caught)
  assert.equal(mapped.status, 401)
  assert.equal(mapped.headers.get("x-novadesk-sign-in"), "expired")
})

test("流式响应：chunk 形状、stop 帧与 [DONE]", async () => {
  stubUpstream({
    chatResponse: () =>
      sse(
        `${MESSAGE_FRAME("你好")}${MESSAGE_FRAME("，世界")}data: {"eventType":"FINAL_RESULT","data":{"success":true,"promptTokens":10,"completionTokens":2,"totalTokens":12}}\n\n`,
      ),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-stream-shape",
    body: { messages: [{ role: "user", content: "hi" }], model: "298240", stream: true },
  })
  assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8")
  assert.equal(response.headers.get("cache-control"), "no-cache")
  const frames = framesOf(await response.text())
  assert.equal(frames[frames.length - 1], "[DONE]")

  const chunks = frames.slice(0, -1)
  for (const chunk of chunks) {
    assert.equal(chunk.object, "chat.completion.chunk")
    assert.equal(chunk.model, "298240")
    assert.equal(chunk.choices[0].index, 0)
    assert.equal(typeof chunk.id, "string")
    assert.equal(typeof chunk.created, "number")
  }
  assert.deepEqual(chunks[0].choices[0].delta, { role: "assistant", content: "" })
  assert.deepEqual(chunks[1].choices[0].delta, { content: "你好" })
  assert.deepEqual(chunks[2].choices[0].delta, { content: "，世界" })
  assert.equal(chunks[3].choices[0].delta.content, undefined)
  assert.equal(chunks[3].choices[0].finish_reason, "stop")
  assert.deepEqual(chunks[3].usage, { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 })
})

test("正文之后的 ERROR 帧转成错误帧并结束流", async () => {
  stubUpstream({
    chatResponse: () => sse(`${MESSAGE_FRAME("先给一半")}data: {"eventType":"ERROR","data":{"error":"模型调用失败"}}\n\n`),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-stream-error",
    body: { messages: [{ role: "user", content: "hi" }], stream: true },
  })
  const frames = framesOf(await response.text())
  assert.equal(frames[frames.length - 1], "[DONE]")
  assert.deepEqual(frames[1].choices[0].delta, { content: "先给一半" })
  const errorFrame = frames.find((frame) => frame !== "[DONE]" && frame.error)
  assert.ok(errorFrame, "要有错误帧")
  assert.equal(errorFrame.error.message, "模型调用失败")
})

const QUOTA_ERROR_FRAME = `data: ${JSON.stringify({
  eventType: "MESSAGE",
  data: {
    type: "CHAT",
    text: "\n```\n模型执行异常，请重试。通常原因可能是您使用的模型服务已欠费或周期性用量耗尽。\n```",
    finished: false,
    finishReason: "ERROR",
  },
})}\n\n`
const TAIL_ERROR_FRAMES = `data: ${JSON.stringify({
  eventType: "FINAL_RESULT",
  error: "智能体执行异常，请重试，若持续失败，请重启智能体或新开会话",
  data: { success: false },
})}\n\ndata: ${JSON.stringify({ eventType: "ERROR", error: "智能体执行异常，请重试，若持续失败，请重启智能体或新开会话" })}\n\n`

test("首帧 finishReason ERROR 直接返回 402，不开正文流", async () => {
  stubUpstream({ chatResponse: () => sse(`${QUOTA_ERROR_FRAME}${TAIL_ERROR_FRAMES}`) })
  let caught = null
  try {
    await chat({
      auth: AUTH,
      sessionId: "t-first-frame-error",
      body: { messages: [{ role: "user", content: "hi" }], stream: true },
    })
  } catch (error) {
    caught = error
  }
  assert.ok(caught, "首帧错误应当抛错")
  const mapped = errorResponse(caught)
  assert.equal(mapped.status, 402)
  assert.equal(mapped.headers.get("x-novadesk-sign-in"), "kept")
  assert.equal(mapped.headers.get("content-type"), "application/json; charset=utf-8")
  assert.notEqual(mapped.headers.get("content-type"), "text/event-stream; charset=utf-8")
  const body = await mapped.json()
  assert.equal(body.error.type, "insufficient_quota")
  assert.match(body.error.message, /欠费/)
  assert.match(body.error.message, /用量耗尽/)
})

test("首帧 ERROR 帧与 FINAL_RESULT success=false 都按失败处理", async () => {
  for (const [sessionId, frame] of [
    ["t-first-error-event", `data: ${JSON.stringify({ eventType: "ERROR", error: "模型调用失败" })}\n\n`],
    [
      "t-first-final-false",
      `data: ${JSON.stringify({ eventType: "FINAL_RESULT", error: "智能体执行异常", data: { success: false } })}\n\n`,
    ],
  ]) {
    stubUpstream({ chatResponse: () => sse(`${frame}${MESSAGE_FRAME("迟到正文")}`) })
    let caught = null
    try {
      await chat({ auth: AUTH, sessionId, body: { messages: [{ role: "user", content: "hi" }], stream: true } })
    } catch (error) {
      caught = error
    }
    assert.ok(caught, `${sessionId} 应当抛错`)
    assert.ok(errorResponse(caught).status >= 400, `${sessionId} 状态码非 4xx/5xx`)
  }
})

test("首帧 THINK 不提前开流，后接正文仍走流式", async () => {
  stubUpstream({
    chatResponse: () =>
      sse(
        `data: {"eventType":"MESSAGE","data":{"type":"THINK","text":"先想一想"}}\n\n${MESSAGE_FRAME("答")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`,
      ),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-think-first",
    body: { messages: [{ role: "user", content: "hi" }], stream: true },
  })
  assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8")
  const frames = framesOf(await response.text()).filter((frame) => frame !== "[DONE]")
  assert.deepEqual(frames[0].choices[0].delta, { role: "assistant", content: "" })
  assert.deepEqual(frames[1].choices[0].delta, { reasoning_content: "先想一想" })
  assert.deepEqual(frames[2].choices[0].delta, { content: "答" })
})

test("首帧 PROCESSING 与 HEART_BEAT 后正常正文，输出顺序不变", async () => {
  stubUpstream({
    chatResponse: () =>
      sse(
        `data: ${JSON.stringify({ eventType: "PROCESSING", data: { type: "SandboxStart" } })}\n\ndata: ${JSON.stringify({ eventType: "HEART_BEAT" })}\n\n${MESSAGE_FRAME("你好")}data: {"eventType":"FINAL_RESULT","data":{"success":true,"promptTokens":3,"completionTokens":1,"totalTokens":4}}\n\n`,
      ),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-noisy-first",
    body: { messages: [{ role: "user", content: "hi" }], model: "298240", stream: true },
  })
  const frames = framesOf(await response.text())
  assert.equal(frames[frames.length - 1], "[DONE]")
  assert.deepEqual(frames[0].choices[0].delta, { role: "assistant", content: "" })
  assert.deepEqual(frames[1].choices[0].delta, { content: "你好" })
  assert.equal(frames[2].choices[0].finish_reason, "stop")
  assert.deepEqual(frames[2].usage, { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 })
  assert.equal(frames.length, 4)
})

test("非流式 finishReason ERROR 抛错", async () => {
  stubUpstream({ chatResponse: () => sse(`${QUOTA_ERROR_FRAME}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`) })
  let caught = null
  try {
    await chat({ auth: AUTH, sessionId: "t-completion-error", body: { messages: [{ role: "user", content: "hi" }] } })
  } catch (error) {
    caught = error
  }
  assert.ok(caught, "非流式也要按失败处理")
  assert.equal(errorResponse(caught).status, 402)
})

test("THINK 帧进 reasoning_content，不进正文", async () => {
  stubUpstream({
    chatResponse: () =>
      sse(
        `data: {"eventType":"MESSAGE","data":{"type":"THINK","text":"先想一想"}}\n\n${MESSAGE_FRAME("答")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`,
      ),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-stream-think",
    body: { messages: [{ role: "user", content: "hi" }], stream: true },
  })
  const frames = framesOf(await response.text()).filter((frame) => frame !== "[DONE]")
  assert.deepEqual(frames[1].choices[0].delta, { reasoning_content: "先想一想" })
  assert.equal(frames[2].choices[0].delta.content, "答")
})

test("非流式响应返回 chat.completion，思考放 reasoning_content", async () => {
  stubUpstream({
    chatResponse: () =>
      sse(
        `data: {"eventType":"MESSAGE","data":{"type":"THINK","text":"想一想"}}\n\n${MESSAGE_FRAME("答案是")}${MESSAGE_FRAME("42")}data: {"eventType":"FINAL_RESULT","data":{"success":true,"promptTokens":1,"completionTokens":2,"totalTokens":3}}\n\n`,
      ),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-completion",
    body: { messages: [{ role: "user", content: "hi" }], model: "298240" },
  })
  const payload = await response.json()
  assert.equal(payload.object, "chat.completion")
  assert.equal(payload.model, "298240")
  assert.equal(payload.choices[0].finish_reason, "stop")
  assert.equal(payload.choices[0].message.content, "答案是42")
  assert.equal(payload.choices[0].message.reasoning_content, "想一想")
  assert.deepEqual(payload.usage, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 })
})

test("FINAL_RESULT.outputText 在没有正文增量时补成正文", async () => {
  stubUpstream({
    chatResponse: () => sse(`data: {"eventType":"FINAL_RESULT","data":{"success":true,"outputText":"补上的正文"}}\n\n`),
  })
  const response = await chat({
    auth: AUTH,
    sessionId: "t-output-text",
    body: { messages: [{ role: "user", content: "hi" }] },
  })
  const payload = await response.json()
  assert.equal(payload.choices[0].message.content, "补上的正文")
})

test("没有用户消息时报 400", async () => {
  stubUpstream({ chatResponse: () => sse("") })
  await assert.rejects(
    () => chat({ auth: AUTH, sessionId: "t-no-user", body: { messages: [{ role: "system", content: "x" }] } }),
    (error) => error.status === 400 && error.code === "missing_user_message",
  )
})

test("租户没有默认智能体时报 502", async () => {
  stubUpstream({ agentId: 0, chatResponse: () => sse("") })
  await assert.rejects(
    () =>
      chat({
        auth: { uid: "u-missing-agent", access: JWT },
        sessionId: "t-no-agent",
        body: { messages: [{ role: "user", content: "hi" }] },
      }),
    (error) => error.status === 502 && error.code === "missing_agent",
  )
})

test("建会话没有 id 时报 502", async () => {
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/tenant/config") return json({ code: "0000", data: { defaultAgentId: 44 } })
    if (path === "/api/agent/conversation/create") return json({ code: "0000", data: {} })
    throw new Error(`未预期的请求：${path}`)
  }
  await assert.rejects(
    () => chat({ auth: AUTH, sessionId: "t-no-conv", body: { messages: [{ role: "user", content: "hi" }] } }),
    (error) => error.status === 502 && error.code === "missing_conversation",
  )
})

test("SESSION_HEADER 是宿主约定的 x-novadesk-session", () => {
  assert.equal(SESSION_HEADER, "x-novadesk-session")
})

const OK_STREAM = `${MESSAGE_FRAME("好")}data: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`

test("同一账号第二次新建会话不再请求 tenant/config", async () => {
  const auth = { uid: "u-agent-cache", access: JWT }
  const calls = stubUpstream({ chatResponse: () => sse(OK_STREAM) })
  await chat({ auth, sessionId: "t-agent-cache-1", body: { messages: [{ role: "user", content: "a" }] } })
  await chat({ auth, sessionId: "t-agent-cache-2", body: { messages: [{ role: "user", content: "b" }] } })
  assert.equal(calls.create, 2)
  assert.equal(calls.config, 1)
})

test("会话映射落盘，新进程读到同一 sessionKey 不再建会话", async () => {
  const first = stubUpstream({ conversationId: 910001, chatResponse: () => sse(OK_STREAM) })
  await chat({ auth: AUTH, sessionId: "t-persist", body: { messages: [{ role: "user", content: "第一问" }] } })
  assert.equal(first.create, 1)

  const reloaded = await freshChat("persist")
  const second = stubUpstream({ conversationId: 910002, chatResponse: () => sse(OK_STREAM) })
  await reloaded.chat({
    auth: AUTH,
    sessionId: "t-persist",
    body: {
      messages: [
        { role: "user", content: "第一问" },
        { role: "assistant", content: "第一答" },
        { role: "user", content: "第二问" },
      ],
    },
  })
  assert.equal(second.create, 0)
  assert.equal(second.chat, 1)
  assert.equal(second.bodies[0].conversationId, 910001)
  assert.equal(second.bodies[0].message, "第二问")
})

test("会话文件损坏时按空映射处理，仍能聊天", async () => {
  mkdirSync(dirname(SESSION_FILE), { recursive: true })
  writeFileSync(SESSION_FILE, "{broken")
  const reloaded = await freshChat("broken")
  const calls = stubUpstream({ conversationId: 910003, chatResponse: () => sse(OK_STREAM) })
  await reloaded.chat({ auth: AUTH, sessionId: "t-broken-file", body: { messages: [{ role: "user", content: "x" }] } })
  assert.equal(calls.create, 1)
  assert.equal(sessionsOfFile()[JWT]["session:t-broken-file"].conversationId, 910003)
})

test("会话文件超过 500 条时按 at 淘汰最旧", async () => {
  const sessions = {}
  for (let index = 0; index < 500; index += 1) {
    sessions[`session:old-${index}`] = { conversationId: 100000 + index, at: 1000 + index }
  }
  mkdirSync(dirname(SESSION_FILE), { recursive: true })
  writeFileSync(SESSION_FILE, JSON.stringify({ [JWT]: sessions }))

  const reloaded = await freshChat("trim")
  stubUpstream({ conversationId: 920000, chatResponse: () => sse(OK_STREAM) })
  await reloaded.chat({ auth: AUTH, sessionId: "t-trim-new", body: { messages: [{ role: "user", content: "x" }] } })

  const stored = sessionsOfFile()[JWT]
  assert.equal(Object.keys(stored).length, 500)
  assert.equal(stored["session:old-0"], undefined)
  assert.equal(stored["session:old-1"].conversationId, 100001)
  assert.equal(stored["session:old-499"].conversationId, 100499)
  assert.equal(stored["session:t-trim-new"].conversationId, 920000)
})

test("映射命中后上游报会话不存在时删掉映射，下一次重建", async () => {
  stubUpstream({ conversationId: 930001, chatResponse: () => sse(OK_STREAM) })
  await chat({ auth: AUTH, sessionId: "t-stale", body: { messages: [{ role: "user", content: "x" }] } })
  assert.equal(sessionsOfFile()[JWT]["session:t-stale"].conversationId, 930001)

  const reloaded = await freshChat("stale")
  stubUpstream({
    chatResponse: () => sse(`data: {"eventType":"MESSAGE","data":{"type":"CHAT","text":"会话不存在","finishReason":"ERROR"}}\n\n`),
  })
  let caught = null
  try {
    await reloaded.chat({ auth: AUTH, sessionId: "t-stale", body: { messages: [{ role: "user", content: "y" }], stream: true } })
  } catch (error) {
    caught = error
  }
  assert.equal(caught?.code, "conversation_missing")
  assert.equal(sessionsOfFile()[JWT]["session:t-stale"], undefined)

  const rebuild = stubUpstream({ conversationId: 930002, chatResponse: () => sse(OK_STREAM) })
  await reloaded.chat({ auth: AUTH, sessionId: "t-stale", body: { messages: [{ role: "user", content: "z" }] } })
  assert.equal(rebuild.create, 1)
  assert.equal(sessionsOfFile()[JWT]["session:t-stale"].conversationId, 930002)
})
