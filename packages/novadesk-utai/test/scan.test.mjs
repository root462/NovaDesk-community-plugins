import assert from "node:assert/strict"
import test from "node:test"

import { KEY, MODELS, OTHER_KEY, vendor } from "./mock.mjs"
import { YES, NO, UNKNOWN, clearScans, endpointsOf, parseModels, scanBase, scanMessage, stateOf } from "../src/scan.mjs"

test("an answer says whether its endpoint is there", () => {
  assert.equal(stateOf(200), YES)
  assert.equal(stateOf(400), YES) // its own validation refused the probe
  assert.equal(stateOf(415), YES)
  assert.equal(stateOf(429), YES)
  assert.equal(stateOf(404), NO)
  assert.equal(stateOf(405), NO)
  assert.equal(stateOf(401), YES) // the key is the problem, not the path
  assert.equal(stateOf(500), UNKNOWN)
})

test("a model list is read however it comes", () => {
  assert.deepEqual(parseModels({ data: [{ id: "a" }, "b", { id: "a" }] }).map((m) => m.id), ["a", "b"])
  assert.deepEqual(parseModels({ models: [{ id: "c" }] }).map((m) => m.id), ["c"])
  assert.deepEqual(parseModels([{ id: "d" }]).map((m) => m.id), ["d"])
  assert.deepEqual(parseModels({}), [])
  assert.deepEqual(parseModels(undefined), [])
})

test("a model keeps its context window, modalities and kind", () => {
  const [model] = parseModels({
    data: [{ id: "m", name: "M", context_length: "65536", max_output_tokens: 4096, type: "embedding", modalities: ["text", "image"] }],
  })
  assert.equal(model.context, 65536)
  assert.equal(model.output, 4096)
  assert.equal(model.vision, true)
  assert.equal(model.kind, "embedding")
})

test("a scan reads the models and the endpoints that answer", async () => {
  const srv = await vendor()
  clearScans()
  try {
    const record = await scanBase({ baseURL: srv.baseURL, key: KEY, deep: true })
    assert.equal(record.models.length, MODELS.length)
    assert.equal(record.endpoints.models, YES)
    assert.equal(record.endpoints.chat, YES)
    assert.equal(record.endpoints.embeddings, YES)
    assert.equal(record.endpoints.transcriptions, YES) // 415 is its own refusal
    assert.equal(record.endpoints.images, YES)
    assert.equal(record.endpoints.speech, YES)
    assert.equal(record.endpoints.responses, NO)
    assert.equal(record.endpoints.rerank, NO)
    assert.equal(record.endpoints.moderations, UNKNOWN)

    const chat = srv.hits.find((hit) => String(hit.url).endsWith("/chat/completions"))
    assert.equal(chat.method, "POST")
    assert.match(chat.body, /"messages"/)
    assert.equal(chat.headers.authorization, `Bearer ${KEY}`)
    assert.equal(srv.seen("/models").length, 1)
  } finally {
    await srv.close()
  }
})

test("a reading is kept, until it is asked for again", async () => {
  const srv = await vendor()
  clearScans()
  try {
    const first = await scanBase({ baseURL: srv.baseURL, key: KEY, deep: true })
    const count = srv.hits.length
    const again = await scanBase({ baseURL: srv.baseURL, key: KEY, deep: true })
    assert.equal(again, first)
    assert.equal(srv.hits.length, count)

    await scanBase({ baseURL: srv.baseURL, key: KEY, deep: true, refresh: true })
    assert.ok(srv.hits.length > count)
  } finally {
    await srv.close()
  }
})

test("a scan without probes reads only the model list", async () => {
  const srv = await vendor()
  clearScans()
  try {
    const record = await scanBase({ baseURL: srv.baseURL, key: KEY, deep: false })
    assert.equal(record.endpoints.chat, UNKNOWN)
    assert.equal(record.endpoints.rerank, UNKNOWN)
    assert.equal(srv.hits.length, 1)
  } finally {
    await srv.close()
  }
})

test("a key typed again reads its own scan", async () => {
  const srv = await vendor({ keys: [KEY, OTHER_KEY] })
  clearScans()
  try {
    await scanBase({ baseURL: srv.baseURL, key: KEY, deep: false })
    const other = await scanBase({ baseURL: srv.baseURL, key: OTHER_KEY, deep: false })
    assert.equal(other.models.length, MODELS.length)
    assert.equal(srv.seen("/models").length, 2)
  } finally {
    await srv.close()
  }
})

test("a key the service turns away says so, and marks the sign-in", async () => {
  const srv = await vendor()
  clearScans()
  try {
    await assert.rejects(scanBase({ baseURL: srv.baseURL, key: "wrong-key-9999", deep: false }), (err) => {
      assert.equal(err.signIn, "expired")
      assert.equal(err.status, 401)
      assert.match(err.message, /API Key 无效/)
      return true
    })
  } finally {
    await srv.close()
  }
})

test("a login page is not read as a model list", async () => {
  const srv = await vendor({ routes: { "GET /models": { status: 302, headers: { location: "https://ai.uniontech.com/login" }, body: {} } } })
  clearScans()
  try {
    await assert.rejects(scanBase({ baseURL: srv.baseURL, key: KEY, deep: false }), /跳转到了登录页/)
  } finally {
    await srv.close()
  }
})

test("a base with no models is a reading with none", async () => {
  const srv = await vendor({ routes: { "GET /models": { status: 200, body: { object: "list", data: [] } } } })
  clearScans()
  try {
    const record = await scanBase({ baseURL: srv.baseURL, key: KEY, deep: false })
    assert.deepEqual(record.models, [])
  } finally {
    await srv.close()
  }
})

test("the reading said back is one line of symbols", async () => {
  const srv = await vendor()
  clearScans()
  try {
    const record = await scanBase({ baseURL: srv.baseURL, key: KEY, deep: true })
    const line = endpointsOf(record)
    assert.match(line, /对话 ✓/)
    assert.match(line, /重排 ✗/)
    assert.match(line, /内容审核 \?/)

    const said = scanMessage(record, "UT123456")
    assert.ok(said.startsWith("UT123456："))
    assert.ok(said.includes(`${MODELS.length} 个模型`))
    assert.ok([...said].length <= 300)
  } finally {
    await srv.close()
  }
})
