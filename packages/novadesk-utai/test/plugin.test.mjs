import assert from "node:assert/strict"
import test from "node:test"

import { KEY, MODELS, vendor } from "./mock.mjs"
import { UtaiPlugin, clearScanCache } from "../src/index.mjs"

const WRONG = "sk-utai-test-wrong-0003"

async function plugin(options) {
  const input = options ? { novadesk: { option: (provider, key) => options[key] } } : {}
  return UtaiPlugin(input)
}

// signedIn is what novadesk keeps after a sign-in, as the hooks read it.
function signedIn(result) {
  return { type: "api", key: result.key, metadata: result.metadata }
}

test("the provider is declared for novadesk's config", async () => {
  const p = await plugin()
  const config = {}
  await p.config(config)
  assert.equal(config.provider.utai.name, "UT 账号平台")
  assert.equal(config.provider.utai.npm, "@ai-sdk/openai-compatible")
  assert.equal(config.provider.utai.api, "https://ai.uniontech.com/v1")
  assert.deepEqual(config.provider.utai.models, {})

  const kept = { provider: { utai: { name: "mine" } } }
  await p.config(kept)
  assert.equal(kept.provider.utai.name, "mine")
})

test("a sign-in reads the account once and keeps its base", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const result = await p.auth.methods[0].authorize({ account: srv.baseURL, apiKey: KEY })
    assert.equal(result.type, "success")
    assert.equal(result.key, KEY)
    assert.equal(result.accountId, `UT123456@127.0.0.1:${new URL(srv.origin).port}`)
    assert.equal(result.metadata.baseURL, srv.baseURL)
    assert.equal(result.metadata.email, result.accountId) // names the card
    assert.equal(result.metadata.account, "UT123456")
    assert.equal(srv.seen("/models").length, 1)
  } finally {
    await srv.close()
  }
})

test("a key too short is refused before anything is asked of the network", async () => {
  const p = await plugin()
  const result = await p.auth.methods[0].authorize({ account: "UT000001", apiKey: "short" })
  assert.equal(result.type, "failed")
  assert.match(result.error, /API Key 太短/)
})

test("a key the service turns away is a failed sign-in, said without the key", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const result = await p.auth.methods[0].authorize({ account: srv.baseURL, apiKey: WRONG })
    assert.equal(result.type, "failed")
    assert.match(result.error, /API Key 无效/)
    assert.ok(!result.error.includes(WRONG))
  } finally {
    await srv.close()
  }
})

test("an account that isn't one is refused before the network", async () => {
  const p = await plugin()
  const result = await p.auth.methods[0].authorize({ account: "hello", apiKey: KEY })
  assert.equal(result.type, "failed")
  assert.match(result.error, /不是 UT 账号/)
})

test("the loader gives novadesk the account's base, key and a signing fetch", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const result = await p.auth.methods[0].authorize({ account: srv.baseURL, apiKey: KEY })
    const loaded = await p.auth.loader(async () => signedIn(result), { id: "utai" })
    assert.equal(loaded.apiKey, KEY)
    assert.equal(loaded.baseURL, srv.baseURL)

    const res = await loaded.fetch(`${srv.baseURL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "ut-chat-1", messages: [{ role: "user", content: "hi" }] }),
    })
    assert.equal(res.status, 400) // the endpoint's own answer, passed through
    const hit = srv.seen("/chat/completions").at(-1)
    assert.equal(hit.headers.authorization, `Bearer ${KEY}`)
    assert.match(hit.body, /"messages"/)
  } finally {
    await srv.close()
  }
})

test("an answer that turns the key away marks the account's sign-in", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const loaded = await p.auth.loader(async () => ({ type: "api", key: WRONG, metadata: { baseURL: srv.baseURL, email: "UT123456" } }), {})
    const res = await loaded.fetch(`${srv.baseURL}/chat/completions`, { method: "POST", body: "{}" })
    assert.equal(res.status, 401)
    assert.equal(res.headers.get("x-novadesk-sign-in"), "expired")
    assert.match(await res.text(), /invalid api key/)
  } finally {
    await srv.close()
  }
})

test("the loader refuses an account with nothing kept", async () => {
  const p = await plugin()
  await assert.rejects(p.auth.loader(async () => ({}), {}), /没有保存账户地址/)
  await assert.rejects(p.auth.loader(async () => ({ metadata: { baseURL: "https://ai.uniontech.com/UT1/v1" } }), {}), /没有 API Key/)
})

test("the models hook lists what the account serves", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const auth = { type: "api", key: KEY, metadata: { baseURL: srv.baseURL, account: "UT123456", email: "UT123456" } }
    const models = await p.provider.models({}, { auth })
    assert.deepEqual(Object.keys(models).sort(), ["deepseek-r1", "ut-chat-1", "ut-chat-vl-1", "ut-embed-1", "ut-image-1", "ut-tts-1", "ut-whisper-1"])
    assert.equal(models["ut-chat-1"].api.url, srv.baseURL)
    assert.equal(models["ut-chat-1"].api.npm, "@ai-sdk/openai-compatible")
    assert.match(models["ut-chat-1"].description, /UT123456/)
  } finally {
    await srv.close()
  }
})

test("with hiding off, a model of a missing endpoint is listed too", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin({ "hide-unsupported": false })
    const models = await p.provider.models({}, { auth: { type: "api", key: KEY, metadata: { baseURL: srv.baseURL } } })
    assert.ok(models["ut-rerank-1"])
  } finally {
    await srv.close()
  }
})

test("with scanning off, only the model list is read and nothing is hidden", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin({ "scan-endpoints": false })
    const models = await p.provider.models({}, { auth: { type: "api", key: KEY, metadata: { baseURL: srv.baseURL } } })
    assert.equal(Object.keys(models).length, MODELS.length)
    assert.equal(srv.hits.length, 1)
  } finally {
    await srv.close()
  }
})

test("a base with no models says so", async () => {
  const srv = await vendor({ routes: { "GET /models": { status: 200, body: { data: [] } } } })
  clearScanCache()
  try {
    const p = await plugin()
    await assert.rejects(p.provider.models({}, { auth: { type: "api", key: KEY, metadata: { baseURL: srv.baseURL, account: "UT123456" } } }), /没有返回任何模型/)
  } finally {
    await srv.close()
  }
})

test("a base whose models are all unsupported says why", async () => {
  const srv = await vendor({ models: [{ id: "ut-rerank-1", type: "rerank" }] })
  clearScanCache()
  try {
    const p = await plugin()
    await assert.rejects(p.provider.models({}, { auth: { type: "api", key: KEY, metadata: { baseURL: srv.baseURL, account: "UT123456" } } }), /都不在探测到的端点上/)
  } finally {
    await srv.close()
  }
})

test("the account's card carries no usage the service never reports", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const auth = { type: "api", key: KEY, metadata: { baseURL: srv.baseURL, email: "UT123456" } }
    const usage = await p.auth.usage(async () => auth, {}, {})
    assert.equal(usage.user, "UT123456")
    assert.equal(usage.plan, undefined)
    assert.equal(usage.windows, undefined)
    assert.equal(usage.balance, undefined)
    assert.equal(usage.error, undefined)
    assert.equal(usage.signIn, "kept")
    assert.deepEqual(usage.actions, [{ id: "scan-endpoints", label: "重新扫描端点" }])
    // the endpoints the base answers are the scan's to tell, not the card's
    const seen = await p.auth.action(async () => auth, {}, { id: "scan-endpoints" })
    assert.match(seen.message, /对话 ✓/)
    assert.match(seen.message, /重排 ✗/)
  } finally {
    await srv.close()
  }
})

test("a card read with a rejected key asks for a new sign-in", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const usage = await p.auth.usage(async () => ({ type: "api", key: WRONG, metadata: { baseURL: srv.baseURL } }), {}, {})
    assert.match(usage.error, /API Key 无效/)
    assert.equal(usage.signIn, "expired")
  } finally {
    await srv.close()
  }
})

test("the card's action reads the base again and says what it found", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const auth = async () => ({ type: "api", key: KEY, metadata: { baseURL: srv.baseURL, email: "UT123456" } })
    await p.auth.usage(auth, {}, {})
    const before = srv.hits.length
    const answer = await p.auth.action(auth, {}, { id: "scan-endpoints" })
    assert.ok(srv.hits.length > before)
    assert.match(answer.message, /UT123456：/)
    assert.match(answer.message, new RegExp(`${MODELS.length} 个模型`))
    assert.ok([...answer.message].length <= 300)

    await assert.rejects(p.auth.action(auth, {}, { id: "nope" }), /不认识的操作/)
  } finally {
    await srv.close()
  }
})

test("a file of accounts is checked one by one", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const results = await p.auth.import([`${srv.baseURL},${KEY}\n${srv.origin}/UT999999/v1,${WRONG}`], {})
    assert.equal(results.length, 2)
    assert.equal(results[0].type, "success")
    assert.equal(results[0].accountId, `UT123456@127.0.0.1:${new URL(srv.origin).port}`)
    assert.equal(results[0].metadata.baseURL, srv.baseURL)
    assert.equal(results[1].type, "failed")
    assert.match(results[1].error, /API Key 无效/)
    assert.ok(!results[1].error.includes(WRONG))
  } finally {
    await srv.close()
  }
})

test("a file's bad lines are reported with the line they came from", async () => {
  const srv = await vendor()
  clearScanCache()
  try {
    const p = await plugin()
    const results = await p.auth.import([`onlyoneaccount\n${srv.baseURL},${KEY}`], {})
    assert.equal(results.length, 2)
    assert.equal(results[0].type, "failed")
    assert.match(results[0].error, /第 1 行/)
    assert.equal(results[1].type, "success")
  } finally {
    await srv.close()
  }
})

test("an empty file is a failed import, not an empty answer", async () => {
  const p = await plugin()
  const results = await p.auth.import([""], {})
  assert.equal(results.length, 1)
  assert.equal(results[0].type, "failed")
  assert.match(results[0].error, /没有读到账号/)
})

test("the switches are described for novadesk's settings", async () => {
  const p = await plugin()
  assert.deepEqual(p.auth.options.map((o) => o.key), ["scan-endpoints", "hide-unsupported"])
  for (const option of p.auth.options) {
    assert.equal(option.default, true)
    assert.equal(option.filtersModels, true)
    assert.ok(option.label && option.description)
    assert.ok(option.labels.en && option.descriptions.en)
  }
})
