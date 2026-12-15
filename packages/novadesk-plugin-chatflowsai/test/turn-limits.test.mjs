import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { tmpdir } from "node:os"
import { test } from "node:test"
import { createLimitStore, limitScope, turnFeedback } from "../turn-limits.mjs"

test("只学习明确的用户和模型轮次限制", () => {
  assert.deepEqual(turnFeedback({ error: { code: "session_turn_limit_exceeded", message: "当前会话已满 20 轮" } }), { metric: "user", limit: 20 })
  assert.deepEqual(turnFeedback({ error: { code: "session_turn_limit_exceeded", message: "当前会话模型已回复 105 轮" } }), { metric: "model", rejectedAt: 105 })
  assert.deepEqual(turnFeedback({ error: { code: "session_turn_limit_exceeded", max_model_turns: 90 } }), { metric: "model", limit: 90 })
  assert.equal(turnFeedback({ error: { code: "rate_limit_exceeded", message: "limit 20 turns" } }), undefined)
  assert.equal(turnFeedback({ error: { code: "session_turn_limit_exceeded", message: "two conflicting ceilings: limit 10 turns, limit 20 turns" } }), undefined)
})

test("持久限制按模型、渠道、令牌哈希隔离且只保留摘要", async t => {
  const directory = await mkdtemp(join(tmpdir(), "chatflowsai-limits-"))
  t.after(async () => {
    assert.equal(dirname(await realpath(directory)), await realpath(tmpdir()))
    await rm(directory, { recursive: true, force: true })
  })
  const store = createLimitStore(directory)
  const scope = limitScope("https://ai.chatflowsai.com/v1", "secret-key", "gpt-6.1-sol", "user")
  await store.remember(scope, "user", 20)
  assert.equal(await createLimitStore(directory).get(scope), 20)
  assert.notEqual(scope, limitScope("https://another-site.invalid/v1", "secret-key", "gpt-6.1-sol", "user"))
  assert.notEqual(scope, limitScope("https://ai.chatflowsai.com/v1", "secret-key", "gpt-6-astra", "user"))
  assert.ok(!(await readFile(join(directory, "chatflowsai-turn-limits.json"), "utf8")).includes("secret-key"))
})

test("范围哈希只接受可解析网关 URL", () => {
  assert.match(limitScope("https://ai.chatflowsai.com/v1", "key", "gpt", "model"), /^[a-f0-9]{64}$/)
  assert.throws(() => limitScope("not a url", "key", "gpt", "model"))
})

test("过期后允许学习提高的上限；较晚的宽松反馈不覆盖紧预算", async () => {
  let clock = 1000
  const store = createLimitStore(undefined, () => clock)
  const scope = limitScope("https://ai.chatflowsai.com/v1", "test", "gpt", "model")
  await store.remember(scope, "model", 45)
  clock += 100
  await store.remember(scope, "model", 80)
  assert.equal(await store.get(scope), 45)
  clock += 3600001
  assert.equal(await store.get(scope), undefined)
  await store.remember(scope, "model", 80)
  assert.equal(await store.get(scope), 80)
})
