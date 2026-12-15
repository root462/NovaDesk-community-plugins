// 重构后补的回归测试：只覆盖不联网的早退分支和纯函数。
import test from "node:test"
import assert from "node:assert/strict"
import { isPhoneLike } from "../src/auth.mjs"
import { chatFetch } from "../src/chat.mjs"

test("isPhoneLike：大陆 11 位、带 +86、带国家码", () => {
  assert.equal(isPhoneLike("13800138000"), true)
  assert.equal(isPhoneLike("138 0013 8000"), true)
  assert.equal(isPhoneLike("138-0013-8000"), true)
  assert.equal(isPhoneLike("+8613800138000"), true)
  assert.equal(isPhoneLike("8613800138000"), true)
  assert.equal(isPhoneLike("+14155552671"), true)
})

test("isPhoneLike：明显不是手机号的一律 false", () => {
  assert.equal(isPhoneLike(""), false)
  assert.equal(isPhoneLike("   "), false)
  assert.equal(isPhoneLike("12345"), false)
  assert.equal(isPhoneLike("23800138000"), false)
  assert.equal(isPhoneLike("abc"), false)
})

test("chatFetch：非 /chat/completions 的路径回 501 not_implemented", async () => {
  const res = await chatFetch({ input: "https://api.todayai.cn/v1/models", token: "t", deviceId: "d" })
  assert.equal(res.status, 501)
  const body = await res.json()
  assert.equal(body.error.code, "not_implemented")
})

test("chatFetch：请求体不是 JSON 时回 400 invalid_request", async () => {
  const res = await chatFetch({
    input: "https://api.todayai.cn/v1/chat/completions",
    init: { method: "POST", body: "{not json" },
    token: "t",
    deviceId: "d",
  })
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.equal(body.error.code, "invalid_request")
})

test("chatFetch：messages 为空时回 400 invalid_request", async () => {
  const res = await chatFetch({
    input: "https://api.todayai.cn/v1/chat/completions",
    init: { method: "POST", body: JSON.stringify({ model: "today", messages: [] }) },
    token: "t",
    deviceId: "d",
  })
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.equal(body.error.message, "messages 为空")
})

test("toToolCatalog：OpenAI tools → Today 设备工具目录", async () => {
  const { toToolCatalog } = await import("../src/device-tools.mjs")
  const entries = toToolCatalog([
    { type: "function", function: { name: "get_weather", description: "查天气", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } },
    { type: "function", function: { name: "" } },
  ])
  assert.equal(entries.length, 1, "无名工具丢掉")
  assert.equal(entries[0].capabilityId, "get_weather")
  assert.equal(entries[0].executorType, "device_node")
  assert.equal(entries[0].enabled, true)
  assert.deepEqual(entries[0].inputSchema.required, ["city"])
})

test("toToolCatalog：没有 parameters 时给一个空 object schema", async () => {
  const { toToolCatalog } = await import("../src/device-tools.mjs")
  const [entry] = toToolCatalog([{ type: "function", function: { name: "ping" } }])
  assert.equal(entry.inputSchema.type, "object")
})
