import test from "node:test"
import assert from "node:assert/strict"
import os from "node:os"

import { AgentOneAuthPlugin } from "../index.mjs"

const TOKEN = "TESTONLYaaaaaaaaaaaaaaaaaaaaaaaa"
const SESSION = {
  session: { expiresAt: "2026-12-06T06:20:08.668Z" },
  user: { id: "user_test_0000000000000000000001", email: "someone@example.com", name: "白九" },
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function router(routes) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const key = Object.keys(routes).find((pattern) => String(url).includes(pattern))
    calls.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) : null, headers: init.headers })
    if (!key) return jsonResponse({ error: "not found" }, 404)
    return routes[key](url, init)
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function plugin(fetchImpl, extra = {}) {
  return AgentOneAuthPlugin({}, { fetch: fetchImpl, platform: "win32", home: os.tmpdir(), ...extra })
}

test("config：补上 provider，用户已配的内容不动", async () => {
  const pluginInstance = await plugin(router({}))
  const cfg = {}
  await pluginInstance.config(cfg)
  assert.equal(cfg.provider.agentone.name, "AgentOne")
  assert.equal(cfg.provider.agentone.api, "https://www.agent-one.dev/api/openai-compat/v1")
  assert.equal(cfg.provider.agentone.npm, "@ai-sdk/openai-compatible")
  assert.deepEqual(Object.keys(cfg.provider.agentone.models), ["agent-one-auto"])

  const mine = { name: "mine", models: {} }
  const cfg2 = { provider: { agentone: mine } }
  await pluginInstance.config(cfg2)
  assert.equal(cfg2.provider.agentone, mine)
})

test("三种登录方式都在，且都是 oauth/api", async () => {
  const pluginInstance = await plugin(router({}))
  const labels = pluginInstance.auth.methods.map((m) => `${m.type}:${m.label}`)
  assert.equal(labels.length, 3)
  assert.ok(labels[0].startsWith("oauth:浏览器登录"))
  assert.ok(labels[1].startsWith("oauth:本机导入"))
  assert.ok(labels[2].startsWith("api:"))
  assert.equal(pluginInstance.auth.provider, "agentone")
  assert.ok(pluginInstance.auth.icon.startsWith("data:image/svg+xml;base64,"))
})

test("provider.models：网关没有 /models，返回静态的那一个模型", async () => {
  const pluginInstance = await plugin(router({}))
  const models = await pluginInstance.provider.models({}, {})
  assert.deepEqual(Object.keys(models), ["agent-one-auto"])
  const entry = models["agent-one-auto"]
  assert.equal(entry.limit.context, 100000)
  assert.equal(entry.limit.output, 32000)
  assert.equal(entry.toolcall, true)
  assert.equal(entry.capabilities.input.image, true)
})

test("浏览器登录：authorize 给授权页，callback 轮询后校验 token", async () => {
  let polls = 0
  const fetchImpl = router({
    "device/code": () =>
      jsonResponse({
        device_code: "dev-1",
        user_code: "947APGXZ",
        verification_uri: "https://www.agent-one.dev/device",
        verification_uri_complete: "https://www.agent-one.dev/device?user_code=947APGXZ",
        expires_in: 1800,
        interval: 5,
      }),
    "device/token": () => (++polls < 3 ? jsonResponse({ error: "authorization_pending" }, 400) : jsonResponse({ access_token: TOKEN })),
    "get-session": () => jsonResponse(SESSION),
  })
  const pluginInstance = await plugin(fetchImpl, { sleep: async () => {} })
  const flow = await pluginInstance.auth.methods[0].authorize()
  assert.equal(flow.url, "https://www.agent-one.dev/device?user_code=947APGXZ")
  assert.equal(flow.opened, false)
  assert.match(flow.instructions, /947APGXZ/)

  const result = await flow.callback(undefined, {})
  assert.equal(result.type, "success")
  assert.equal(result.access, TOKEN)
  assert.equal(result.accountId, "someone@example.com")
  assert.equal(result.uid, "user_test_0000000000000000000001")
  assert.equal(polls, 3)
})

test("浏览器登录：设备码申请失败时 authorize 抛错（宿主显示原因）", async () => {
  const pluginInstance = await plugin(router({ "device/code": () => jsonResponse({ error: "invalid_client" }, 400) }))
  await assert.rejects(() => pluginInstance.auth.methods[0].authorize(), /申请设备码失败/)
})

test("本机导入：读钥匙串 → get-session 校验 → success", async () => {
  const blob = Buffer.from(`${JSON.stringify(TOKEN)}\u0000`, "utf16le").toString("base64")
  const run = async (_file, _args, opts = {}) =>
    opts.env?.NOVADESK_AGENTONE_TARGET === "agent-one-web-auth-token.dev.agent-one"
      ? { code: 0, stdout: blob, stderr: "" }
      : { code: 3, stdout: "", stderr: "" }
  const pluginInstance = await plugin(router({ "get-session": () => jsonResponse(SESSION) }), { run })
  const flow = await pluginInstance.auth.methods[1].authorize()
  assert.equal(flow.opened, true)
  assert.equal(flow.url, "")
  assert.match(flow.instructions, /Windows 凭据管理器/)
  const result = await flow.callback()
  assert.equal(result.type, "success")
  assert.equal(result.access, TOKEN)
})

test("本机导入：没有登录态时 callback 返回 failed，文案说清怎么补救", async () => {
  const run = async () => ({ code: 3, stdout: "", stderr: "" })
  const pluginInstance = await plugin(router({}), { run })
  const flow = await pluginInstance.auth.methods[1].authorize()
  assert.match(flow.instructions, /没有找到本机登录态/)
  const result = await flow.callback()
  assert.equal(result.type, "failed")
  assert.match(result.error, /本机没有找到 AgentOne 登录态/)
})

test("token 失效时登录失败而不是静默成功", async () => {
  const blob = Buffer.from(`${JSON.stringify(TOKEN)}\u0000`, "utf16le").toString("base64")
  const pluginInstance = await plugin(router({ "get-session": () => jsonResponse({ error: "unauthorized" }, 401) }), {
    run: async () => ({ code: 0, stdout: blob, stderr: "" }),
  })
  const flow = await pluginInstance.auth.methods[1].authorize()
  const result = await flow.callback()
  assert.equal(result.type, "failed")
  assert.match(result.error, /已经失效/)
})

test("loader：给 baseURL / apiKey / UA，并把 model 收敛到 agent-one-auto", async () => {
  const fetchImpl = router({ "chat/completions": () => jsonResponse({ choices: [] }) })
  const pluginInstance = await plugin(fetchImpl)
  const loaded = await pluginInstance.auth.loader(async () => ({ access: TOKEN }))
  assert.equal(loaded.baseURL, "https://www.agent-one.dev/api/openai-compat/v1")
  assert.equal(loaded.apiKey, TOKEN)
  assert.match(loaded.headers["user-agent"], /^novadesk-agentone\//)

  await loaded.fetch("https://www.agent-one.dev/api/openai-compat/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "agentone/agent-one-auto", messages: [] }),
    headers: { "content-type": "application/json" },
  })
  assert.equal(fetchImpl.calls[0].body.model, "agent-one-auto")
})

test("loader：不认识的模型直接 404（别让宿主去试）", async () => {
  const fetchImpl = router({})
  const pluginInstance = await plugin(fetchImpl)
  const loaded = await pluginInstance.auth.loader(async () => ({ access: TOKEN }))
  const res = await loaded.fetch("https://www.agent-one.dev/api/openai-compat/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "gpt-5", messages: [] }),
  })
  assert.equal(res.status, 404)
  const payload = await res.json()
  assert.equal(payload.error.code, "model_not_found")
  assert.equal(fetchImpl.calls.length, 0)
})

test("loader：上游 400 Model unavailable 翻成 404", async () => {
  const fetchImpl = router({
    "chat/completions": () =>
      jsonResponse({ error: { message: 'Model unavailable. Switch to "AgentOne Auto"', type: "invalid_request_error" } }, 400),
  })
  const pluginInstance = await plugin(fetchImpl)
  const loaded = await pluginInstance.auth.loader(async () => ({ access: TOKEN }))
  const res = await loaded.fetch("https://www.agent-one.dev/api/openai-compat/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "agent-one-auto", messages: [] }),
    headers: { "content-type": "application/json" },
  })
  assert.equal(res.status, 404)
  assert.match((await res.json()).error.message, /Model unavailable/)
})

test("loader：没有登录态时 apiKey 为空（让上游自己回 401）", async () => {
  const pluginInstance = await plugin(router({}))
  const loaded = await pluginInstance.auth.loader(async () => ({}))
  assert.equal(loaded.apiKey, "")
})

test("usage：走 customer/state，给出 credits 窗口", async () => {
  const fetchImpl = router({
    "customer/state": () =>
      jsonResponse({
        name: "白九",
        active_subscriptions: [{ amount: 0, currency: "usd", recurring_interval: "month", current_period_end: "2026-12-29T06:20:00.779466Z" }],
        active_meters: [{ consumed_units: 0.4, credited_units: 100, balance: 99.6 }],
      }),
  })
  const pluginInstance = await plugin(fetchImpl)
  const usage = await pluginInstance.auth.usage(async () => ({ access: TOKEN }))
  assert.equal(usage.plan, "Free")
  assert.equal(usage.windows[0].used, 0.4)
  assert.equal(usage.windows[0].limit, 100)
})

test("refresh：本机 token 变了且是同一账号 → 换上；换号不覆盖", async () => {
  const newToken = "TESTONLYbbbbbbbbbbbbbbbbbbbbbbbb"
  const blobFor = (token) => Buffer.from(`${JSON.stringify(token)}\u0000`, "utf16le").toString("base64")

  const makePlugin = (user) =>
    plugin(
      router({
        "get-session": () => jsonResponse({ session: { expiresAt: "2026-12-06T06:20:08.668Z" }, user }),
        "customer/state": () => jsonResponse({}),
      }),
      { run: async () => ({ code: 0, stdout: blobFor(newToken), stderr: "" }) }
    )

  const sameUser = await makePlugin({ id: "u1", email: "someone@example.com" })
  const renewed = await sameUser.auth.refresh({ access: TOKEN, uid: "u1" })
  assert.equal(renewed.access, newToken)
  assert.equal(renewed.uid, "u1")

  const otherUser = await makePlugin({ id: "u2", email: "other@example.com" })
  const skipped = await otherUser.auth.refresh({ access: TOKEN, uid: "u1" })
  assert.equal(skipped, undefined)

  const unchanged = await plugin(router({}), { run: async () => ({ code: 0, stdout: blobFor(TOKEN), stderr: "" }) })
  assert.equal(await unchanged.auth.refresh({ access: TOKEN }), undefined)
})
