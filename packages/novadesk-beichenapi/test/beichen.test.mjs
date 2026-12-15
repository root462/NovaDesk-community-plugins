import assert from "node:assert/strict"
import test from "node:test"
import * as plugins from "../index.mjs"

const DEFAULT_BASE_URL = "https://api.beichenapi.com"

function quietFetch(t) {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }))
}

test("the built-in provider asks only for an API key", async () => {
  const plugin = await plugins.BeichenApiPlugin()
  assert.deepEqual(plugin.auth.methods[0].prompts, [])
})

test("sign-in without a saved address uses the default 北辰 API gateway", async (t) => {
  quietFetch(t)
  const plugin = await plugins.BeichenApiPlugin()
  const loader = await plugin.auth.loader(async () => ({ type: "api", key: "sk-default" }))
  assert.equal(loader.baseURL, DEFAULT_BASE_URL + "/v1")
})

test("a saved custom site address is used as the account's site", async (t) => {
  quietFetch(t)
  const plugin = await plugins.BeichenApiPlugin()
  const loader = await plugin.auth.loader(async () => ({
    type: "api", key: "sk-alias", metadata: { baseURL: "https://beichenapi.com" },
  }))
  assert.equal(loader.baseURL, "https://beichenapi.com/v1")
})

test("config declares 北辰 API with the default gateway", async (t) => {
  quietFetch(t)
  const plugin = await plugins.BeichenApiPlugin()
  const cfg = {}
  await plugin.config(cfg)
  assert.equal(cfg.provider.beichenapi.name, "北辰 API")
  assert.equal(cfg.provider.beichenapi.api, DEFAULT_BASE_URL + "/v1")
})

test("the module exports one pooled provider and eight site functions", () => {
  assert.equal(typeof plugins.BeichenApiPlugin, "function")
  for (let i = 1; i <= 8; i++) assert.equal(typeof plugins[`BeichenApiSite${i}`], "function", `BeichenApiSite${i}`)
  assert.equal(Object.keys(plugins).length, 9)
})
