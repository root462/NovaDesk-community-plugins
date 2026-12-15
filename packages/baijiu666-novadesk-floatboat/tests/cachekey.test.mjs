import test from "node:test"
import assert from "node:assert/strict"
import { promptCacheKey } from "../src/cache-key.mjs"

const body = (messages, extra = {}) => ({ model: "deepseek-v4.1-flash", messages, ...extra })

test("同一会话前缀算出同一个 key（换轮次不变）", () => {
  const first = body([
    { role: "system", content: "你是助手" },
    { role: "user", content: "第一轮".repeat(200) },
  ])
  const later = body([
    { role: "system", content: "你是助手" },
    { role: "user", content: "第一轮".repeat(200) },
    { role: "assistant", content: "回复" },
    { role: "user", content: "第二轮" },
  ])
  assert.equal(promptCacheKey(first), promptCacheKey(later))
  assert.match(promptCacheKey(first), /^fbc-[0-9a-f]{24}$/)
})

test("不同会话 / 不同模型 key 不同", () => {
  const a = body([{ role: "user", content: "会话 A".repeat(200) }])
  const b = body([{ role: "user", content: "会话 B".repeat(200) }])
  const c = { ...a, model: "gpt-6.1-sol" }
  assert.notEqual(promptCacheKey(a), promptCacheKey(b))
  assert.notEqual(promptCacheKey(a), promptCacheKey(c))
})

test("客户端已带 key 不覆盖；没有消息不生成", () => {
  assert.equal(promptCacheKey(body([{ role: "user", content: "hi" }], { prompt_cache_key: "own" })), "")
  assert.equal(promptCacheKey(body([])), "")
  assert.equal(promptCacheKey(null), "")
})

test("数组 content 也能取到前缀文本", () => {
  const parsed = body([
    { role: "user", content: [{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }] },
  ])
  assert.match(promptCacheKey(parsed), /^fbc-/)
})

test("只有图片不同的会话 key 不同（非文本 part 也参与摘要）", () => {
  const image = (url) => [
    { type: "text", text: "看图" },
    { type: "image_url", image_url: { url } },
  ]
  const a = body([{ role: "user", content: image("https://example.com/a.png") }])
  const b = body([{ role: "user", content: image("https://example.com/b.png") }])
  assert.notEqual(promptCacheKey(a), promptCacheKey(b))
  assert.notEqual(promptCacheKey(a), promptCacheKey(body([{ role: "user", content: "看图" }])))
})

test("超长 system 不会把第一条 user 挤出 key（不同会话不撞）", () => {
  const system = "S".repeat(6000)
  const a = body([
    { role: "system", content: system },
    { role: "user", content: "会话 A" },
  ])
  const b = body([
    { role: "system", content: system },
    { role: "user", content: "会话 B" },
  ])
  assert.notEqual(promptCacheKey(a), promptCacheKey(b))
})