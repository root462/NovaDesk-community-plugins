import test from "node:test"
import assert from "node:assert/strict"
import { RelayIdentity, _internal } from "../index.mjs"

const pluginWith = (options = {}) =>
  RelayIdentity({ novadesk: {} }, { baseURL: "https://relay.example/v1", ...options })

test("config declares a responses provider by default", async () => {
  const hooks = await pluginWith({})
  const cfg = { provider: {} }
  await hooks.config(cfg)
  const p = cfg.provider["relay-identity"]
  assert.equal(p.npm, "@ai-sdk/openai")
  assert.equal(p.api, "https://relay.example/v1")
  assert.equal(p.models["relay-model"].name.startsWith("Relay model"), true)
})

test("a missing baseURL is refused", async () => {
  await assert.rejects(() => RelayIdentity({ novadesk: {} }, {}), /options\.baseURL is required/)
})

test("baseURL must be https, except loopback, and carry no credentials", async () => {
  await assert.rejects(() => RelayIdentity({}, { baseURL: "http://relay.example/v1" }), /must use https/)
  await RelayIdentity({}, { baseURL: "http://127.0.0.1:8080/v1" })
  await RelayIdentity({}, { baseURL: "http://localhost:8080/v1" })
  await assert.rejects(() => RelayIdentity({}, { baseURL: "https://user:pw@relay.example/v1" }), /credentials/)
  await assert.rejects(() => RelayIdentity({}, { baseURL: "https://relay.example/v1?x=1" }), /query or fragment/)
  await assert.rejects(() => RelayIdentity({}, { baseURL: "https://relay.example/v1#frag" }), /query or fragment/)
  await assert.rejects(() => RelayIdentity({}, { baseURL: "not a url" }), /not a valid URL/)
})

test("modelsPath must be a path, and connection headers are refused", async () => {
  await assert.rejects(() => RelayIdentity({}, { baseURL: "https://relay.example/v1", modelsPath: "https://evil.example/models" }), /modelsPath/)
  await assert.rejects(() => RelayIdentity({}, { baseURL: "https://relay.example/v1", modelsPath: "//evil.example/models" }), /modelsPath/)
  await assert.rejects(
    () => RelayIdentity({}, { baseURL: "https://relay.example/v1", identity: "custom", headers: { Host: "evil.example" } }),
    /must not set Host/,
  )
  await assert.rejects(
    () => RelayIdentity({}, { baseURL: "https://relay.example/v1", identity: "custom", headers: { cookie: "a=b" } }),
    /must not set cookie/,
  )
})

test("api chooses the npm package", async () => {
  for (const [api, npm] of [
    ["responses", "@ai-sdk/openai"],
    ["chat", "@ai-sdk/openai-compatible"],
    ["anthropic", "@ai-sdk/anthropic"],
  ]) {
    const hooks = await pluginWith({ api })
    const cfg = { provider: {} }
    await hooks.config(cfg)
    assert.equal(cfg.provider["relay-identity"].npm, npm, api)
  }
})

test("none sends no spoofed identity", async () => {
  const hooks = await pluginWith({ identity: "none" })
  const loader = await hooks.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  assert.deepEqual(loader.headers, {})
})

test("claude-code sets the official-looking headers", async () => {
  const hooks = await pluginWith({ identity: "claude-code" })
  const loader = await hooks.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  assert.match(loader.headers["User-Agent"], /^claude-cli\//)
  assert.equal(loader.headers["x-app"], "cli")
})

test("custom headers are exactly the user's, and known identities are overlaid", async () => {
  const custom = await pluginWith({ identity: "custom", headers: { "User-Agent": "MyClient/1.0", "X-Foo": "bar" } })
  const cl = await custom.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  assert.deepEqual(cl.headers, { "User-Agent": "MyClient/1.0", "X-Foo": "bar" })

  const overlaid = await pluginWith({ identity: "claude-code", headers: { "User-Agent": "MyClient/1.0" } })
  const ol = await overlaid.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  assert.equal(ol.headers["User-Agent"], "MyClient/1.0")
  assert.equal(ol.headers["x-app"], "cli")
})

test("custom without headers and an unknown identity are refused", async () => {
  await assert.rejects(() => pluginWith({ identity: "custom" }), /needs options.headers/)
  await assert.rejects(() => pluginWith({ identity: "not-a-client" }), /unknown identity/)
})

test("the loader fetch adds the identity and keeps the key header", async () => {
  const hooks = await pluginWith({ identity: "codex" })
  const loader = await hooks.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  const original = globalThis.fetch
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, headers: Object.fromEntries(new Headers(init.headers)) }
    return new Response("{}", { status: 200 })
  }
  try {
    await loader.fetch("https://relay.example/v1/responses", {
      method: "POST",
      headers: { authorization: "Bearer sk-test" },
      body: "{}",
    })
  } finally {
    globalThis.fetch = original
  }
  assert.equal(seen.headers.authorization, "Bearer sk-test")
  assert.match(seen.headers["user-agent"], /^codex_cli_rs\//)
  assert.equal(seen.headers.originator, "codex_cli_rs")
})

test("a cross-origin redirect is returned, never followed with the key", async () => {
  const hooks = await pluginWith({ identity: "codex" })
  const loader = await hooks.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } })
  }
  try {
    const res = await loader.fetch("https://relay.example/v1/responses", {
      method: "POST",
      headers: { authorization: "Bearer sk-test" },
      body: "{}",
    })
    assert.equal(res.status, 302)
  } finally {
    globalThis.fetch = original
  }
  assert.equal(calls, 1)
})

test("a same-origin redirect is followed and keeps the headers", async () => {
  const hooks = await pluginWith({ identity: "codex" })
  const loader = await hooks.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  const original = globalThis.fetch
  let calls = 0
  let second
  globalThis.fetch = async (url, init) => {
    calls++
    if (calls === 1) return new Response(null, { status: 307, headers: { location: "/v1/responses2" } })
    second = init
    return new Response("{}", { status: 200 })
  }
  try {
    const res = await loader.fetch("https://relay.example/v1/responses", {
      method: "POST",
      headers: { authorization: "Bearer sk-test" },
      body: "{}",
    })
    assert.equal(res.status, 200)
  } finally {
    globalThis.fetch = original
  }
  assert.equal(calls, 2)
  assert.equal(second.headers.get("authorization"), "Bearer sk-test")
  assert.match(second.headers.get("user-agent"), /^codex_cli_rs\//)
})

test("the loader drops inbound browser and proxy credentials", async () => {
  const hooks = await pluginWith({ identity: "codex" })
  const loader = await hooks.auth.loader(async () => ({ type: "api", key: "sk-test" }))
  const original = globalThis.fetch
  let seen
  globalThis.fetch = async (url, init) => {
    seen = Object.fromEntries(new Headers(init.headers))
    return new Response("{}", { status: 200 })
  }
  try {
    await loader.fetch("https://relay.example/v1/responses", {
      method: "POST",
      headers: {
        cookie: "a=b",
        host: "novadesk.local",
        "proxy-authorization": "Basic x",
        authorization: "Bearer sk-test",
      },
      body: "{}",
    })
  } finally {
    globalThis.fetch = original
  }
  assert.equal(seen.cookie, undefined)
  assert.equal(seen.host, undefined)
  assert.equal(seen["proxy-authorization"], undefined)
  assert.equal(seen.authorization, "Bearer sk-test")
})

test("models are fetched and mapped", async () => {
  const hooks = await pluginWith({})
  const original = globalThis.fetch
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, headers: Object.fromEntries(new Headers(init.headers)) }
    return new Response(JSON.stringify({ data: [{ id: "gpt-5.6-sol", name: "Sol" }] }), { status: 200 })
  }
  try {
    const provider = { models: { "relay-model": { name: "old" } } }
    const list = await hooks.provider.models(provider, { auth: { type: "api", key: "sk-test" } })
    assert.deepEqual(Object.keys(list), ["gpt-5.6-sol"])
    assert.equal(list["gpt-5.6-sol"].name, "Sol")
  } finally {
    globalThis.fetch = original
  }
  assert.equal(seen.url, "https://relay.example/v1/models")
  assert.equal(seen.headers.authorization, "Bearer sk-test")
})

test("helpers stay stable", () => {
  assert.equal(_internal.apiOf({}), "responses")
  assert.equal(_internal.baseOf({ baseURL: "https://x.example/v1///" }), "https://x.example/v1")
  assert.deepEqual(_internal.identityHeaders("none"), {})
  assert.equal(Object.keys(_internal.IDENTITIES).length, 7)
})