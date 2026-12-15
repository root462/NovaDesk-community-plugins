import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { ChatflowsAiPlugin } from "../index.mjs"
import { checkinState, parseSession } from "../client.mjs"
import { readArchive, modelRecordCount } from "../history.mjs"
import { fixture, toolHistory } from "./support/fixture.mjs"

test("账号登录保持邮箱标识，模型刷新读取分组并正确路由", async t => {
  const f = await fixture(t)
  await f.login()
  const catalog = await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  assert.equal((await f.getAuth()).accountId, "one@chatflowsai.test")
  assert.deepEqual(Object.keys(catalog), ["gpt-6.1-sol", "gpt-6-astra"])
  assert.match(catalog["gpt-6-astra"].name, /0.3×/)
  assert.deepEqual(Object.keys(catalog["gpt-6-astra"].variants), ["low", "medium", "high"])
  const loader = await f.plugin.auth.loader(f.getAuth)
  await loader.fetch(f.origin + "/v1/responses", { method: "POST", body: JSON.stringify({ model: "gpt-6-astra", input: "OK" }) })
  assert.equal(f.calls.at(-1).token, "sk-one-g2")
  assert.equal(f.state.keysCreated, 0)
})

test("同供应商的账号保持独立密钥和身份", async t => {
  const f = await fixture(t)
  const one = await f.login()
  const loaderOne = await f.plugin.auth.loader(async () => one)
  const two = await f.login("two")
  const loaderTwo = await f.plugin.auth.loader(async () => two)
  for (const loader of [loaderOne, loaderTwo]) await loader.fetch(f.origin + "/v1/responses", { method: "POST", body: JSON.stringify({ model: "gpt-6.1-sol", input: "OK" }) })
  assert.deepEqual(f.calls.filter(call => call.path === "/v1/responses").map(call => call.token), ["sk-one-g1", "sk-two-g1"])
  assert.notEqual(one.accountId, two.accountId)
})

test("API Key 登录请求实时目录且不具有签到权限", async t => {
  const f = await fixture(t)
  assert.equal((await f.plugin.auth.methods[1].authorize({ apiKey: "bad" })).type, "failed")
  const result = await f.plugin.auth.methods[1].authorize({ apiKey: "sk-one-g1" })
  assert.equal(result.type, "success")
  const catalog = await f.plugin.provider.models({ models: {} }, { auth: { ...result, type: "api" } })
  assert.ok(catalog["gpt-6.1-sol"])
  assert.equal((await f.plugin.auth.checkin(async () => ({ type: "api", key: result.key }))).outcome, "ineligible")
})

test("不完整分页和不属于账号的显式密钥不创建密钥", async t => {
  const f = await fixture(t)
  f.state.invalidKeys = true
  assert.equal((await f.plugin.auth.methods[2].authorize({ accessToken: "panel-one" })).type, "failed")
  f.state.invalidKeys = false
  const wrong = await f.plugin.auth.methods[2].authorize({ accessToken: "panel-one", apiKey: "sk-unknown" })
  assert.equal(wrong.type, "failed")
  assert.equal(f.state.keysCreated, 0)
})

test("登录时仅为没有密钥的分组创建一次，刷新目录不补建", async t => {
  const f = await fixture(t)
  f.state.emptyKeys = true
  await f.login()
  assert.equal(f.state.keysCreated, 2)
  await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  assert.equal(f.state.keysCreated, 2)
})

test("只读登录选项禁止创建 Key", async t => {
  const f = await fixture(t, { createKeysOnLogin: false })
  f.state.emptyKeys = true
  const result = await f.plugin.auth.methods[2].authorize({ accessToken: "panel-one" })
  assert.equal(result.type, "failed")
  assert.equal(f.state.keysCreated, 0)
})

test("签到用真实中午重置时间；并发共用一次领取且不编造连续天数", async t => {
  const f = await fixture(t)
  await f.login()
  const results = await Promise.all([f.plugin.auth.checkin(f.getAuth), f.plugin.auth.checkin(f.getAuth)])
  assert.equal(results[0].outcome, "claimed")
  assert.equal(results[0].credit, 50)
  assert.equal(results[0].until, "2026-12-08T12:00:00+08:00")
  assert.equal("streak" in results[0], false)
  assert.equal((await f.plugin.auth.checkin(f.getAuth)).outcome, "done")
  assert.equal(f.calls.filter(call => call.path === "/api/checkin" && call.method === "POST").length, 1)
})

for (const [name, change, outcome] of [["暂停", { enabled: false }, "inactive"], ["不可领取", { eligible: false }, "ineligible"], ["已领取", { claimed: true }, "done"]]) {
  test(`签到${name}时不提交领取`, async t => {
    const f = await fixture(t)
    await f.login()
    Object.assign(f.state, change)
    assert.equal((await f.plugin.auth.checkin(f.getAuth)).outcome, outcome)
    assert.equal(f.calls.some(call => call.path === "/api/checkin"), false)
  })
}

test("领取已提交但 HTTP 失败时不重发；再次执行先查已签到状态", async t => {
  const f = await fixture(t)
  await f.login()
  f.state.claimFailure = true
  assert.equal((await f.plugin.auth.checkin(f.getAuth)).outcome, "failed")
  assert.equal((await f.plugin.auth.checkin(f.getAuth)).outcome, "done")
  assert.equal(f.calls.filter(call => call.path === "/api/checkin").length, 1)
})

for (const reward of [null, false, "", "NaN", -1]) {
  test(`不把异常奖励 ${JSON.stringify(reward)} 记作成功`, async t => {
    const f = await fixture(t)
    await f.login()
    f.state.reward = reward
    assert.equal((await f.plugin.auth.checkin(f.getAuth)).outcome, "failed")
    assert.equal(f.calls.filter(call => call.path === "/api/checkin").length, 1)
  })
}

test("409 对应本轮已签到", async t => {
  const f = await fixture(t)
  await f.login()
  f.state.conflict = true
  assert.equal((await f.plugin.auth.checkin(f.getAuth)).outcome, "done")
})

test("401 并发续期一次并写回该账号", async t => {
  const f = await fixture(t)
  await f.login()
  f.state.expired = true
  const results = await Promise.all([f.plugin.auth.usage(f.getAuth), f.plugin.auth.usage(f.getAuth)])
  assert.ok(results.every(result => !result.error))
  assert.equal(f.state.renewals, 1)
  assert.equal((await f.getAuth()).panelToken, "panel-one-renewed")
  assert.equal((await f.getAuth()).refresh, "refresh-renewed")
})

test("账户额度窗口的剩余等于钱包余额，密钥上限使用实际配额", async t => {
  const f = await fixture(t)
  const card = await f.plugin.auth.usage(f.getAuth)
  assert.equal(card.windows[0].limit - card.windows[0].amount, 75)
  f.state.quota = { limit: 10, used: 4 }
  const limited = await f.plugin.auth.usage(f.getAuth)
  assert.equal(limited.windows[0].limit, 10)
  assert.equal(limited.windows[0].amount, 4)
})

test("签到状态失败仍展示余额、今日用量与错误原因", async t => {
  const f = await fixture(t)
  await f.login()
  f.state.expired = true
  f.setAuth({ ...await f.getAuth(), refresh: "" })
  const card = await f.plugin.auth.usage(f.getAuth)
  assert.equal(card.balance, "75.00 USD")
  assert.ok(card.windows.some(window => window.name === "今日消费"))
  assert.match(card.windows.find(window => window.name === "每日签到").display, /过期/)
})

test("目录的分组缓存供 API-only 账号使用，落盘不含密钥原文", async t => {
  const f = await fixture(t)
  await f.login()
  await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  const stored = await readFile(join(f.directory, "chatflowsai-groups.json"), "utf8")
  assert.ok(!stored.includes("sk-one"))
  const key = await f.plugin.auth.methods[1].authorize({ apiKey: "sk-one-g2" })
  const models = await f.plugin.provider.models({ models: {} }, { auth: { type: "api", ...key } })
  assert.match(models["gpt-6-astra"].name, /0.3×/)
})

test("强制工具探测支持与不支持同步宿主字段，重复目录读取命中缓存", async t => {
  const f = await fixture(t, { probeToolSupport: true })
  const first = await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  assert.equal(first["gpt-6.1-sol"].tool_call, true)
  assert.equal(first["gpt-6.1-sol"].capabilities.toolcall, true)
  await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  assert.equal(f.calls.filter(call => call.body?.tool_choice?.name === "connectivity_check").length, 1)
  const g = await fixture(t, { probeToolSupport: true })
  g.state.toolSupport = false
  const second = await g.plugin.provider.models({ models: {} }, { auth: await g.getAuth() })
  assert.equal(second["gpt-6.1-sol"].tool_call, false)
  assert.equal(second["gpt-6.1-sol"].capabilities.toolcall, false)
})

test("目录默认不发送付费工具探测，已知模型保留工具配置", async t => {
  const f = await fixture(t)
  const models = await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  assert.equal(f.calls.some(call => call.body?.tool_choice?.name === "connectivity_check"), false)
  assert.equal(models["gpt-6.1-sol"].tool_call, true)
})

test("网页登录的分组映射供连续模型刷新复用", async t => {
  const f = await fixture(t)
  await f.login()
  const groupsBefore = f.calls.filter(call => call.path === "/api/v1/groups/available").length
  const keysBefore = f.calls.filter(call => call.path === "/api/v1/keys").length
  for (let refresh = 0; refresh < 3; refresh++) {
    await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  }
  assert.equal(f.calls.filter(call => call.path === "/api/v1/groups/available").length, groupsBefore)
  assert.equal(f.calls.filter(call => call.path === "/api/v1/keys").length, keysBefore)
  assert.equal(f.calls.filter(call => call.path === "/v1/models").length, 7)
})

test("手动刷新模型重新读取分组与 Key 且不创建密钥", async t => {
  const f = await fixture(t)
  await f.login()
  const groupsBefore = f.calls.filter(call => call.path === "/api/v1/groups/available").length
  const keysBefore = f.calls.filter(call => call.path === "/api/v1/keys").length
  const models = await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth(), refresh: true })
  assert.equal(f.calls.filter(call => call.path === "/api/v1/groups/available").length, groupsBefore + 1)
  assert.equal(f.calls.filter(call => call.path === "/api/v1/keys").length, keysBefore + 1)
  assert.equal(f.state.keysCreated, 0)
  assert.ok(models["gpt-6-astra"])
})

test("Responses 提升系统角色、关闭存储与响应链并保留思考参数", async t => {
  const f = await fixture(t)
  await f.send([{ role: "system", content: "system constraint" }, { role: "developer", content: "developer constraint" }, { role: "user", content: "OK" }],
    { previous_response_id: "old", store: true, reasoning: { effort: "max" }, instructions: "existing" })
  const body = f.calls.at(-1).body
  assert.equal(body.store, false)
  assert.equal("previous_response_id" in body, false)
  assert.equal(body.instructions, "existing\n\nsystem constraint\n\ndeveloper constraint")
  assert.deepEqual(body.reasoning, { summary: "auto", effort: "max" })
  assert.deepEqual(body.input, [{ role: "user", content: "OK" }])
})

test("Chat Completions 请求形态原样传输且分组 Key 生效", async t => {
  const f = await fixture(t)
  await f.login()
  await f.plugin.provider.models({ models: {} }, { auth: await f.getAuth() })
  const loader = await f.plugin.auth.loader(f.getAuth)
  const body = { model: "gpt-6-astra", messages: [{ role: "system", content: "Keep" }, { role: "user", content: "OK" }] }
  const response = await loader.fetch(f.origin + "/v1/chat/completions", { method: "POST", body: JSON.stringify(body) })
  assert.deepEqual(await response.json(), body)
  assert.equal(f.calls.at(-1).token, "sk-one-g2")
})

test("用户轮次错误学习新值、仅重试一次，缓存持久化且不含 Key", async t => {
  const f = await fixture(t)
  f.state.userLimit = 10
  const history = Array.from({ length: 21 }, (_, index) => ({ role: "user", content: `user-${index}` }))
  assert.equal((await f.send(history)).status, 200)
  const sent = f.calls.filter(call => call.path === "/v1/responses")
  assert.equal(sent.length, 2)
  assert.equal(sent[0].body.input.length, 21)
  assert.ok(sent[1].body.input.length <= 10)
  assert.equal(readArchive(sent[1].body.input[0]).records[0].content, "user-0")
  const second = await ChatflowsAiPlugin({ directory: f.directory }, { baseUrl: f.origin + "/v1" })
  const loader = await second.auth.loader(f.getAuth)
  await loader.fetch(f.origin + "/v1/responses", { method: "POST", body: JSON.stringify({ model: "gpt-6.1-sol", input: history }) })
  assert.equal(f.calls.filter(call => call.path === "/v1/responses").length, 3)
  assert.ok(!(await readFile(join(f.directory, "chatflowsai-turn-limits.json"), "utf8")).includes("sk-one"))
})

test("同一用户任务的大量工具历史按模型输出计数封装，保留纠正原文", async t => {
  const f = await fixture(t)
  f.state.modelLimit = 100
  assert.equal((await f.send(toolHistory(105))).status, 200)
  const retry = f.calls.filter(call => call.path === "/v1/responses").at(-1).body.input
  assert.ok(modelRecordCount(retry) <= 47)
  assert.ok(JSON.stringify(readArchive(retry[0]).records).includes("retry_limit=7"))
  await f.send(toolHistory(205))
  assert.equal(f.calls.filter(call => call.path === "/v1/responses").length, 3)
})

test("普通上游错误不触发历史封装与重试", async t => {
  const f = await fixture(t)
  f.state.error = { code: "rate_limit_exceeded", message: "limit 20 turns" }
  assert.equal((await f.send(toolHistory(105))).status, 400)
  assert.equal(f.calls.filter(call => call.path === "/v1/responses").length, 1)
})

test("关闭封装保留明确轮次错误且不重试", async t => {
  const f = await fixture(t, { historyPacking: false })
  f.state.userLimit = 2
  assert.equal((await f.send([{ role: "user", content: "1" }, { role: "user", content: "2" }, { role: "user", content: "3" }])).status, 400)
  assert.equal(f.calls.filter(call => call.path === "/v1/responses").length, 1)
})

test("流式开头超限可以重试，输出后失败仅记录下次预算", async t => {
  const f = await fixture(t)
  f.state.modelLimit = 100
  const response = await f.send(toolHistory(105), { stream: true })
  assert.ok((await response.text()).includes("response.completed"))
  assert.equal(f.calls.filter(call => call.path === "/v1/responses").length, 2)
  const g = await fixture(t)
  g.state.modelLimit = 100
  g.state.outputBeforeError = true
  const failed = await g.send(toolHistory(105), { stream: true })
  const text = await failed.text()
  assert.ok(text.includes("already output") && text.includes("response.failed"))
  assert.equal(g.calls.filter(call => call.path === "/v1/responses").length, 1)
})

test("只有明确 client_not_allowed 触发一次 UA 回退", async t => {
  const f = await fixture(t)
  f.state.rejectUA = true
  assert.equal((await f.send("OK", {}, { "user-agent": "custom/1" })).status, 200)
  assert.equal(f.calls.at(-1).headers["user-agent"], "opencode/1.19.6")
  assert.equal(f.calls.filter(call => call.path === "/v1/responses").length, 2)
})

test("跨源请求移除所有凭据且不自动跟随重定向", async t => {
  const f = await fixture(t)
  const g = await fixture(t)
  const loader = await f.plugin.auth.loader(f.getAuth)
  await loader.fetch(g.origin + "/outside", { headers: { authorization: "Bearer secret", "x-api-key": "secret", "x-goog-api-key": "secret" } })
  assert.equal(g.calls.at(-1).headers.authorization, undefined)
  assert.equal(g.calls.at(-1).headers["x-api-key"], undefined)
  assert.equal(g.calls.at(-1).headers["x-goog-api-key"], undefined)
})

test("网页 JSON 和签到边界校验拒绝无效输入", () => {
  assert.throws(() => parseSession('{"refresh_token":"r"}'), /access_token/)
  const state = checkinState({ can_checkin: true, checked_in: false, period_key: "2026-12-07", next_reset_at: "2026-12-08T12:00:00+08:00", balance: "12", amount: "50" })
  assert.equal(state.amount, 50)
  assert.equal(state.streak, undefined)
  assert.throws(() => checkinState({ ...state, amount: false }), /状态格式/)
})
