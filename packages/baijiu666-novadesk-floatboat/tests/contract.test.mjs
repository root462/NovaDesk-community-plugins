import test from "node:test"
import assert from "node:assert/strict"
import { FloatboatPlugin } from "../index.mjs"

const METHODS = ["config", "auth", "provider"]

test("钩子清单里只暴露契约里有的，chat.headers / checkin 故意不实现", async () => {
  const plugin = await FloatboatPlugin({}, {})
  for (const hookName of METHODS) assert.ok(plugin[hookName], `缺 ${hookName}`)
  assert.equal("chat.headers" in plugin, false, "没有头要加，声明了宿主每请求白跑一次 infoOf")
  assert.equal(typeof plugin.auth.refresh, "function")
  assert.equal(typeof plugin.auth.loader, "function")
  assert.equal(typeof plugin.auth.usage, "function")
  assert.equal("checkin" in plugin.auth, false, "新手积分不是每日签到，不能给宿主画「立即签到」")
  assert.equal(typeof plugin.provider.models, "function")
  assert.equal(plugin.provider.id, "floatboat")
})

test("config 钩子：用户已有自己的 provider 条目时也要补齐，不能直接 return", async () => {
  const plugin = await FloatboatPlugin({}, {})

  const cfg = { provider: { floatboat: { name: "我自己起的名字" } } }
  await plugin.config(cfg)
  const got = cfg.provider.floatboat
  assert.equal(got.name, "我自己起的名字", "用户的 name 优先")
  assert.equal(got.npm, "@ai-sdk/openai-compatible")
  assert.equal(got.api, "https://newapi.aoe.chat/v1")
  assert.equal(Object.keys(got.models).length, 21, "模型表必须被补齐")
  assert.equal(got.searches, false)

  const cfg2 = {
    provider: {
      floatboat: { models: { auto: { name: "我的 Auto", disabled: true } } },
    },
  }
  await plugin.config(cfg2)
  assert.equal(cfg2.provider.floatboat.models.auto.name, "我的 Auto")
  assert.equal(cfg2.provider.floatboat.models.auto.disabled, true)
  assert.ok(cfg2.provider.floatboat.models["gpt-6.2-sol"], "其它模型不能被用户那一条冲掉")

  const cfg3 = {}
  await plugin.config(cfg3)
  assert.ok(cfg3.provider.floatboat.models)
})

test("auth.methods：浏览器登录 + 从本机导入，都带 i18n", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const methods = plugin.auth.methods
  assert.ok(Array.isArray(methods), "methods 必须是静态数组（宿主 .map 它）")
  assert.deepEqual(
    methods.map((method) => method.type),
    ["oauth", "api"],
  )
  for (const method of methods) {
    assert.equal(typeof method.label, "string")
    assert.ok(method.labels?.en, `${method.label} 缺英文标签`)
    assert.equal(typeof method.authorize, "function", `${method.label} 缺 authorize`)
    assert.equal(method.placeholder, undefined)
  }
  assert.equal(methods[1].keyless, true, "从本机导入不应让宿主追问 key")
  assert.equal(typeof plugin.auth.import, "function", "多账号走 auth.import")
  assert.match(plugin.auth.importFrom, /Floatboat/)
})

test("usage：未登录时给 error + signIn，不抛栈", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const usage = await plugin.auth.usage(async () => ({}), "floatboat", {})
  assert.match(usage.error, /未登录/)
  assert.deepEqual(usage.windows, [])

  const keyOnly = await plugin.auth.usage(async () => ({ metadata: { newapiKey: "sk-x" } }), "floatboat", {})
  assert.match(keyOnly.error, /只有 sk-/)
})

test("provider.models 拿到的是 Model 形状，且条数与内置目录一致", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const table = await plugin.provider.models({ id: "floatboat" }, {})
  assert.equal(Object.keys(table).length, 21)
  for (const [modelId, model] of Object.entries(table)) {
    assert.equal(model.id, modelId)
    assert.equal(typeof model.capabilities.input.image, "boolean")
    assert.ok(model.api?.npm)
  }
})

test("disabled 模型直接拒绝，不打上游", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const loader = await plugin.auth.loader(async () => ({ access: "tok", uid: "u", metadata: { newapiKey: "sk-x" } }), {})
  let calls = 0
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    calls += 1
    return new Response("{}")
  }
  try {
    const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "claude-sonnet-5.5", messages: [{ role: "user", content: "hi" }] }),
    })
    assert.equal(res.status, 403)
    const body = await res.json()
    assert.equal(body.error.code, "model_requires_subscription")
    assert.equal(calls, 0, "被拒绝的模型不应发上游请求")
  } finally {
    globalThis.fetch = original
  }
})

test("provider.models 读到上游列表就用上游，失败时带 fellBack 原因", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-catalog", metadata: { newapiKey: "sk-cat" } }
  const original = globalThis.fetch
  let seenAuth = ""
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/models$/)
    seenAuth = init.headers.authorization
    return new Response(JSON.stringify({ object: "list", data: [{ id: "deepseek-flash" }, { id: "future-model" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }
  try {
    const table = await plugin.provider.models({ id: "floatboat" }, { auth })
    assert.equal(seenAuth, "Bearer sk-cat")
    assert.ok(table["deepseek-flash"])
    assert.ok(table["future-model"])
    assert.equal(table[Symbol.for("novadesk.fellBack")], undefined)
  } finally {
    globalThis.fetch = original
    const { resetCatalogCache } = await import("../src/models.mjs")
    resetCatalogCache()
  }

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: "This feature is not supported." } }), { status: 404 })
  try {
    await assert.rejects(plugin.provider.models({ id: "floatboat" }, { auth }), /HTTP 404/)
  } finally {
    globalThis.fetch = original
    const { resetCatalogCache } = await import("../src/models.mjs")
    resetCatalogCache()
  }
})
