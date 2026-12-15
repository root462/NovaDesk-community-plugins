// 0.2.0 同步能力 offline 测试：不联网、不用真实凭据。
// 上游三段式会话用注入的 fake fetch 打桩，整条链路在本机跑完。
import { pathToFileURL, fileURLToPath } from "node:url"
import { test } from "node:test"
import assert from "node:assert/strict"

const PLUGIN = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "")
const f = await import(pathToFileURL(PLUGIN + "/features.mjs").href)
const core = await import(pathToFileURL(PLUGIN + "/core.mjs").href)
const index = await import(pathToFileURL(PLUGIN + "/index.mjs").href)

const TOOLS = [{
  type: "function",
  function: {
    name: "Read",
    description: "read a file",
    parameters: { type: "object", properties: { path: { type: "string" }, limit: { type: "number" } }, required: ["path"] },
  },
}]
const callJson = (name, args) => JSON.stringify({ tool_calls: [{ name, arguments: args }] })

// ── tool_choice 归一化与指令 ──────────────────────────────────────────────

test("normalizeToolChoice 覆盖字符串/对象/none/命名", () => {
  assert.equal(f.normalizeToolChoice(undefined).mode, "auto")
  assert.equal(f.normalizeToolChoice("none").mode, "none")
  assert.equal(f.normalizeToolChoice("required").mode, "required")
  assert.equal(f.normalizeToolChoice("any").mode, "required")
  assert.equal(f.normalizeToolChoice("Read").mode, "named")
  assert.equal(f.normalizeToolChoice({ type: "function", function: { name: "Read" } }).name, "Read")
  assert.equal(f.normalizeToolChoice({ type: "function" }).mode, "required")
  assert.equal(f.isToolChoiceRequired({ type: "function", function: { name: "Read" } }), true)
  assert.equal(f.isToolChoiceRequired("auto"), false)
})

test("工具指令带声明、必需参数与强制调用约束", () => {
  const auto = f.buildToolInstruction(TOOLS, "auto")
  assert.match(auto, /Read/)
  assert.match(auto, /path: string\*/)
  assert.match(auto, /tool_calls/)
  const forced = f.buildToolInstruction(TOOLS, "required")
  assert.match(forced, /MUST return a JSON tool_calls payload/)
  const named = f.buildToolInstruction(TOOLS, { type: "function", function: { name: "Read" } })
  assert.match(named, /ONLY this tool/)
  assert.match(f.forcedToolRetryMessage("required"), /Return ONLY a JSON tool_calls payload/)
})

// ── 回复文本 → OpenAI tool_calls ──────────────────────────────────────────

test("toolCallsFromText 认裸 JSON 与单个 fence 块", () => {
  const a = f.toolCallsFromText(callJson("Read", { path: "a.txt" }), TOOLS, "auto")
  assert.equal(a.length, 1)
  assert.equal(a[0].function.name, "Read")
  assert.deepEqual(JSON.parse(a[0].function.arguments), { path: "a.txt" })
  assert.equal(a[0].type, "function")
  const b = f.toolCallsFromText("```json\n" + callJson("Read", { path: "b.txt" }) + "\n```", TOOLS, "auto")
  assert.equal(b.length, 1)
})

test("散文里的示例、未声明工具、缺必需参数都不算调用", () => {
  assert.equal(f.toolCallsFromText(`例如可以这样回：${callJson("Read", { path: "x" })}`, TOOLS, "auto").length, 0)
  assert.equal(f.toolCallsFromText(callJson("Write", { path: "x" }), TOOLS, "auto").length, 0)
  assert.equal(f.toolCallsFromText(callJson("Read", {}), TOOLS, "auto").length, 0)
  assert.equal(f.toolCallsFromText(callJson("Read", { path: "x" }), TOOLS, "none").length, 0)
})

test("工具名大小写漂移能匹配回声明名；命名 tool_choice 只留指定工具", () => {
  assert.equal(f.toolCallsFromText(callJson("read", { path: "x" }), TOOLS, "auto")[0].function.name, "Read")
  const more = [...TOOLS, { type: "function", function: { name: "Write", parameters: { type: "object", properties: {} } } }]
  const both = JSON.stringify({ tool_calls: [
    { name: "Read", arguments: { path: "x" } },
    { name: "Write", arguments: {} },
  ] })
  assert.equal(f.toolCallsFromText(both, more, "auto").length, 2)
  const named = f.toolCallsFromText(both, more, { type: "function", function: { name: "Write" } })
  assert.equal(named.length, 1)
  assert.equal(named[0].function.name, "Write")
})

test("历史 tool 结果与 tool_calls 扁平化后不丢；指令首尾各一份", () => {
  const flat = f.flattenMessagesForPrompt([
    { role: "user", content: "看文件" },
    { role: "assistant", content: null, tool_calls: [{ function: { name: "Read", arguments: '{"path":"a.txt"}' } }] },
    { role: "tool", tool_call_id: "call_1", content: "文件内容" },
  ])
  assert.match(flat[1].content, /Read/)
  assert.match(flat[2].content, /文件内容/)
  assert.match(flat[2].content, /call_1/)
  const withInstr = f.messagesWithToolInstruction([{ role: "user", content: "看文件" }], TOOLS, "auto")
  assert.equal(withInstr.length, 3) // 首 system + 1 条原文 + 尾 system
  assert.equal(withInstr[0].role, "system")
  assert.equal(withInstr[2].role, "system")
  assert.equal(withInstr[0].content, withInstr[2].content)
})

// ── 响应构造与 SSE 收集 ───────────────────────────────────────────────────

test("toolCallsResponse 非流式给 tool_calls + finish_reason=tool_calls", async () => {
  const calls = f.toolCallsFromText(callJson("Read", { path: "x" }), TOOLS, "auto")
  const r = f.toolCallsResponse({ id: "id1", created: 1, model: "m", calls, stream: false })
  assert.equal(r.status, 200)
  const j = await r.json()
  assert.equal(j.choices[0].finish_reason, "tool_calls")
  assert.equal(j.choices[0].message.content, null)
  assert.equal(j.choices[0].message.tool_calls[0].function.name, "Read")
})

test("toolCallsResponse 流式是合法 chunk 流且以 [DONE] 收尾", async () => {
  const calls = f.toolCallsFromText(callJson("Read", { path: "x" }), TOOLS, "auto")
  const r = f.toolCallsResponse({ id: "id2", created: 1, model: "m", calls, stream: true })
  assert.match(r.headers.get("content-type"), /event-stream/)
  const raw = await r.text()
  const frames = raw.split("\n\n")
    .filter((x) => x.startsWith("data: ") && !x.includes("[DONE]"))
    .map((x) => JSON.parse(x.slice(6)))
  assert.equal(frames.at(-1).choices[0].finish_reason, "tool_calls")
  assert.equal(raw.trim().endsWith("data: [DONE]"), true)
  assert.ok(frames.some((x) => x.choices[0].delta.tool_calls?.length))
})

test("collectSSE 拼 content / reasoning / usage，跳过坏帧与 [DONE]", async () => {
  const chunk = (delta, extra = {}) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }], ...extra })}\n\n`
  const body = chunk({ role: "assistant" })
    + chunk({ content: "你好" })
    + chunk({ reasoning_content: "想一下" })
    + "data: {坏帧}\n\n"
    + chunk({}, { usage: { prompt_tokens: 3, completion_tokens: 4 } })
    + "data: [DONE]\n\n"
  const got = await f.collectSSE(new Response(body))
  assert.equal(got.text, "你好")
  assert.equal(got.reasoning, "想一下")
  assert.equal(got.usage.prompt_tokens, 3)
  assert.equal(got.error, null)
  assert.equal(got.aborted, false)
})

// ── 图片拒绝 / 余额不足 ───────────────────────────────────────────────────

test("hasImageParts 覆盖 image_url / input_image / data URI，纯文本不误报", () => {
  assert.equal(f.hasImageParts([{ role: "user", content: [
    { type: "text", text: "看图" },
    { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
  ] }]), true)
  assert.equal(f.hasImageParts([{ role: "user", content: [{ type: "input_image", image_url: "x" }] }]), true)
  assert.equal(f.hasImageParts([{ role: "user", content: "data:image/png;base64,AAAA" }]), true)
  assert.equal(f.hasImageParts([{ role: "user", content: "帮我写首诗" }]), false)
  assert.equal(f.hasImageParts(null), false)
})

test("带图请求明确 400，不静默丢图", async () => {
  const r = await core.chat("FAKE_TOKEN", {
    messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }],
  })
  assert.equal(r.status, 400)
  assert.equal((await r.json()).error.code, "image_not_supported")
  const direct = f.imageRefusalResponse()
  assert.equal(direct.status, 400)
})

test("余额不足是 402，markdown 链接摊开且不冒充渠道故障", async () => {
  assert.equal(f.quotaGateIn("当前余额不足以完成本次操作"), true)
  assert.equal(f.quotaGateIn("一切正常"), false)
  const r = f.outOfCreditResponse("余额不足，[去购买](https://credit.example/plan)")
  assert.equal(r.status, 402)
  const j = await r.json()
  assert.equal(j.error.type, "insufficient_quota")
  assert.equal(j.error.code, "insufficient_credits")
  assert.equal(j.error.help_url, "https://credit.example/plan")
  assert.match(j.error.message, /去购买 \(https:\/\/credit.example\/plan\)/)
})

// ── 积分窗口 ─────────────────────────────────────────────────────────────

test("creditWindow 只认 13 位毫秒；缺失/秒级为 aside 不参与排序", () => {
  const ok = f.creditWindow(120.5, "1796054400000")
  assert.equal(ok.resetsAt, new Date(1796054400000).toISOString())
  assert.equal(ok.used, 0)
  assert.equal(ok.aside, undefined)
  for (const bad of [undefined, "", "1796054400", "not-a-time", null]) {
    const w = f.creditWindow(10, bad)
    assert.equal(w.aside, true)
    assert.equal(w.resetsAt, undefined)
  }
  assert.equal(f.refreshAt(1796054400000).getTime(), 1796054400000)
})

// ── 网页登录 poll-token ───────────────────────────────────────────────────

test("webSignIn：第三次 poll 拿到 token，补 uid/昵称，source=web", async () => {
  const seen = []
  let polls = 0
  const fake = async (url) => {
    seen.push(String(url))
    if (String(url).includes("login-config"))
      return new Response(JSON.stringify({ data: { loginEntryUrl: "https://passport.example/login" } }), { status: 200 })
    if (String(url).includes("poll-token")) {
      polls += 1
      return new Response(JSON.stringify({ data: polls >= 3 ? "FAKE_WEB_TOKEN" : null }), { status: 200 })
    }
    if (String(url).includes("current-user"))
      return new Response(JSON.stringify({ data: { userId: "FAKE_UID", userName: "测试用户" } }), { status: 200 })
    throw new Error("unexpected url " + url)
  }
  const d = await f.webSignIn({ fetchImpl: fake, pollIntervalMs: 0, deadlineMs: 5000 })
  assert.equal(d.method, "auto")
  assert.match(d.url, /sid=/)
  assert.match(d.url, /state=/)
  const r = await d.callback()
  assert.equal(r.type, "success")
  assert.equal(r.access, "FAKE_WEB_TOKEN")
  assert.equal(r.source, "web")
  assert.equal(r.uid, "FAKE_UID")
  assert.equal(r.accountId, "测试用户")
  assert.equal(polls, 3)
  assert.ok(seen.some((u) => u.includes("current-user")))
})

test("webSignIn：登录服务不可用 / 轮询超时都明确失败", async () => {
  const down = await f.webSignIn({ fetchImpl: async () => { throw new Error("offline") }, pollIntervalMs: 0 })
  assert.equal(down.type, "failed")
  assert.match(down.error, /无法连接/)
  const never = async (url) => {
    if (String(url).includes("login-config"))
      return new Response(JSON.stringify({ data: { loginEntryUrl: "https://passport.example/login" } }), { status: 200 })
    return new Response(JSON.stringify({ data: null }), { status: 200 }) // poll 一直没结果
  }
  let t = 0
  const timeout = await f.webSignIn({ fetchImpl: never, pollIntervalMs: 0, deadlineMs: 3, now: () => t++ })
  assert.equal(typeof timeout.callback, "function")
  assert.equal((await timeout.callback()).type, "failed")
})

// ── 插件装配 ─────────────────────────────────────────────────────────────

test("插件装配：三个登录方式、图标、全模型只声明文本输入", async () => {
  const p = await index.MeituanPlugin()
  const cfg = {}
  await p.config(cfg)
  const models = cfg.provider.meituan.models
  assert.ok(p.auth.methods.some((m) => /网页登录/.test(m.label)))
  assert.equal(p.auth.methods.length, 3)
  assert.ok(String(p.auth.icon).startsWith("data:image/png;base64,"))
  assert.equal(cfg.provider.meituan.icon, p.auth.icon)
  for (const [id, m] of Object.entries(models)) {
    assert.equal(m.attachment, false, id)
    assert.deepEqual(m.modalities.input, ["text"], id)
  }
})

// ── 三段式 fake 上游：工具调用整链路 ───────────────────────────────────────

function fakeUpstream(replies) {
  const calls = []
  let turn = 0
  const frame = (text) => `data: ${JSON.stringify({ headlessRemoteAgentResp: { message: { content: [{ type: "text", text }] } } })}\n\n`
    + `data: ${JSON.stringify({ statusUpdate: "completed" })}\n\n`
  const original = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    calls.push(u)
    if (u.includes("/api/chat/create")) return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 })
    if (u.includes("/api/chat/detail")) return new Response(JSON.stringify({ code: 0, data: { id: "FAKE_CHAT" } }), { status: 200 })
    if (u.includes("/api/chat/agent-stream")) return new Response(JSON.stringify({ code: 0, data: { conversationId: "FAKE_CONV", streamMessageId: "FAKE_SMID" } }), { status: 200 })
    if (u.includes("/api/agent/stream/connect")) {
      const text = replies[Math.min(turn, replies.length - 1)]
      turn += 1
      return new Response(frame(text), { status: 200, headers: { "content-type": "text/event-stream" } })
    }
    throw new Error("unexpected upstream " + u)
  }
  return { calls, restore: () => { globalThis.fetch = original }, turns: () => turn }
}

async function loaderFetch(loader, body) {
  return loader.fetch("https://ai.catpaw.meituan.com/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

test("loader：tools 请求的回复被解析回 OpenAI tool_calls", async () => {
  const up = fakeUpstream([callJson("Read", { path: "notes.md" })])
  try {
    const p = await index.MeituanPlugin()
    const loader = await p.auth.loader(async () => ({ access: "FAKE_TOKEN", source: "manual" }))
    const r = await loaderFetch(loader, {
      model: "glm-5.3-flash", stream: false,
      messages: [{ role: "user", content: "读一下 notes.md" }],
      tools: TOOLS, tool_choice: "required",
    })
    assert.equal(r.status, 200)
    const j = await r.json()
    assert.equal(j.choices[0].message.tool_calls[0].function.name, "Read")
    assert.deepEqual(JSON.parse(j.choices[0].message.tool_calls[0].function.arguments), { path: "notes.md" })
    assert.equal(j.choices[0].finish_reason, "tool_calls")
    assert.equal(up.turns(), 1)
  } finally { up.restore() }
})

test("loader：强制 tool_choice 首轮答散文时带上下文重试一次", async () => {
  const up = fakeUpstream(["我不知道怎么调用工具", callJson("Read", { path: "b.md" })])
  try {
    const p = await index.MeituanPlugin()
    const loader = await p.auth.loader(async () => ({ access: "FAKE_TOKEN", source: "manual" }))
    const r = await loaderFetch(loader, {
      model: "glm-5.3-flash", stream: false,
      messages: [{ role: "user", content: "读文件" }],
      tools: TOOLS, tool_choice: "required",
    })
    const j = await r.json()
    assert.equal(j.choices[0].message.tool_calls[0].function.name, "Read")
    assert.equal(up.turns(), 2)
    assert.ok(up.calls.filter((u) => u.includes("/api/chat/create")).length >= 2)
  } finally { up.restore() }
})

test("loader：带图请求在发出任何上游请求之前就被拒绝", async () => {
  const up = fakeUpstream(["不该被调用"])
  try {
    const p = await index.MeituanPlugin()
    const loader = await p.auth.loader(async () => ({ access: "FAKE_TOKEN", source: "manual" }))
    const r = await loaderFetch(loader, {
      model: "glm-5.3-flash", stream: false,
      messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }],
    })
    assert.equal(r.status, 400)
    assert.equal(up.calls.length, 0)
  } finally { up.restore() }
})
