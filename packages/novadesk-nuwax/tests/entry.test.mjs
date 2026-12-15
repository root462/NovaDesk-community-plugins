import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import plugin from "../index.mjs"

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const PROVIDER = manifest.novadesk.providers.nuwax
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl"
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

test("provider id 与清单一致", () => {
  assert.equal(plugin.id, PROVIDER.id)
  assert.equal(plugin.id, "nuwax")
})

test("config 写入 website、name 与 api", () => {
  const cfg = {}
  plugin.server().config(cfg)
  assert.deepEqual(cfg.provider.nuwax, { name: "女娲 Nuwax", api: "https://agent.nuwax.com", website: "https://nuwax.com" })
  assert.equal(cfg.provider.nuwax.website, PROVIDER.website)
})

test("config 不覆盖用户已有的 website", () => {
  const cfg = { provider: { nuwax: { website: "https://example.com" } } }
  plugin.server().config(cfg)
  assert.equal(cfg.provider.nuwax.website, "https://example.com")
})

test("auth.provider 与清单一致且带两种登录方式", () => {
  const hooks = plugin.server()
  assert.equal(hooks.auth.provider, PROVIDER.id)
  assert.deepEqual(
    hooks.auth.methods.map((method) => method.label),
    ["浏览器登录", "从本机导入"],
  )
  assert.equal(typeof hooks.auth.import, "function")
  assert.equal(typeof hooks.auth.loader, "function")
  assert.equal(typeof hooks.auth.usage, "function")
})

test("chat.headers 只对 nuwax 写 x-novadesk-session", async () => {
  const hooks = plugin.server()
  const headers = {}
  await hooks["chat.headers"]({ model: { providerID: "nuwax" }, sessionID: "s-1" }, { headers })
  assert.equal(headers["x-novadesk-session"], "s-1")

  const viaProviderInfo = {}
  await hooks["chat.headers"]({ provider: { info: { id: "nuwax" } }, sessionID: "s-2" }, { headers: viaProviderInfo })
  assert.equal(viaProviderInfo["x-novadesk-session"], "s-2")

  const other = {}
  await hooks["chat.headers"]({ model: { providerID: "other" }, sessionID: "s-3" }, { headers: other })
  assert.equal("x-novadesk-session" in other, false)

  const noSession = {}
  await hooks["chat.headers"]({ model: { providerID: "nuwax" } }, { headers: noSession })
  assert.equal("x-novadesk-session" in noSession, false)
})

test("未登录时 loader 返回 401 expired", async () => {
  const hooks = plugin.server()
  let fetchCalled = 0
  globalThis.fetch = async () => {
    fetchCalled += 1
    throw new Error("不该发请求")
  }
  const loader = await hooks.auth.loader(async () => ({}))
  assert.equal(loader.baseURL, "https://agent.nuwax.com")
  const response = await loader.fetch("https://agent.nuwax.com/v1/chat/completions", { method: "POST", body: "{}" })
  assert.equal(response.status, 401)
  assert.equal(response.headers.get("x-novadesk-sign-in"), "expired")
  assert.equal(fetchCalled, 0)
})

test("非 /chat/completions 端点返回 400 并说明不提供", async () => {
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ({ access: JWT }))
  const response = await loader.fetch("https://agent.nuwax.com/v1/models")
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.match(body.error.message, /本插件不提供该接口：GET \/v1\/models/)

  const post = await loader.fetch("https://agent.nuwax.com/v1/images/generations", { method: "POST", body: "{}" })
  assert.equal(post.status, 400)
  assert.match((await post.json()).error.message, /POST \/v1\/images\/generations/)
})

test("loader 透传的请求头带 ticket Cookie", async () => {
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ({ access: JWT }))
  assert.equal(loader.apiKey, "")
  assert.equal(loader.headers.cookie, `ticket=${JWT}`)
  assert.equal(loader.headers["x-client-type"], "nuwax")
})

test("额度钩子未登录时返回 expired 与导出动作", async () => {
  const hooks = plugin.server()
  const result = await hooks.auth.usage(async () => ({}))
  assert.equal(result.signIn, "expired")
  assert.deepEqual(result.windows, [])
  assert.equal(result.actions[0].id, "export-accounts")
})

test("未知动作返回提示", async () => {
  const hooks = plugin.server()
  const result = await hooks.auth.action(async () => ({}), null, { id: "nope" })
  assert.match(result.message, /未知动作：nope/)
})
