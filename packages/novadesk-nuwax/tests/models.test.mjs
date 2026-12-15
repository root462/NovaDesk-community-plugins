import test, { afterEach, beforeEach } from "node:test"
import assert from "node:assert/strict"

import { CATALOG } from "../src/catalog.mjs"
import { FELL_BACK, FELL_BACK_WHY, _internal, listModels } from "../src/models.mjs"

const originalFetch = globalThis.fetch
const AUTH = { access: "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl" }

beforeEach(() => {
  _internal.clearCache()
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

function envelope(data) {
  return new Response(JSON.stringify({ code: "0000", message: "成功", data }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function stubCatalog(data) {
  const requests = []
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    requests.push({ method: request.method, path: new URL(request.url).pathname, body: await request.text() })
    return envelope(data)
  }
  return requests
}

const ROWS = Object.freeze([
  {
    id: 300431,
    name: "DeepSeek-V4.1-Flash-ali",
    model: "deepseek-v4.1-flash-1017",
    types: ["Text", "Reasoning", "Image", "Video"],
    isReasonModel: 1,
    maxContextTokens: 256000,
    maxTokens: 128000,
    cost: 0.6,
  },
  {
    id: 294558,
    name: "DeepSeek-V4.1-Flash",
    model: "deepseek-v4.1-flash-1017",
    types: ["Text", "Reasoning", "Image"],
    isReasonModel: 0,
    maxContextTokens: 256000,
    maxTokens: 128000,
    cost: 1,
  },
  { id: 294513, name: "GLM-Embedding-3", model: "embedding-3", types: ["TextEmbedding"] },
  { id: 2, name: "text-embedding-v4", model: "text-embedding-v4", types: ["TextEmbedding"] },
  { id: 1, name: "Qwen3.7-Plus", model: "qwen3.7-plus", types: ["Text", "Image"], cost: "abc" },
  { id: 297861, name: "Qwen3.7-Plus", model: "qwen3.7-plus", types: ["Text", "Image"], cost: 5.53 },
  {
    id: 23,
    name: "Qwen3.7-Plus-VL",
    model: "qwen3.7-plus",
    types: ["Image", "Text", "Reasoning", "Video"],
    isReasonModel: 0,
    maxContextTokens: 64000,
    cost: 5.53,
  },
  { id: 8, name: "", model: "nameless-model", types: ["Text"], cost: 0 },
])

test("无账号时返回内置快照：13 条、键为模型名、api.id 为数字字符串", async () => {
  let called = 0
  globalThis.fetch = async () => {
    called += 1
    throw new Error("不该发请求")
  }
  const catalog = await listModels({})
  const keys = Object.keys(catalog)
  const catalogKeys = Object.keys(CATALOG)
  assert.equal(called, 0)
  assert.equal(keys.length, 13)
  assert.equal(keys.length, catalogKeys.length)
  assert.deepEqual(keys, catalogKeys)
  for (const key of keys) {
    assert.equal(/^\d+$/.test(key), false, `纯数字键：${key}`)
    assert.equal(catalog[key].id, key)
    assert.match(catalog[key].api.id, /^\d+$/)
    assert.equal(typeof catalog[key].api.id, "string")
    assert.equal(catalog[key].capabilities.toolcall, false)
    assert.ok(catalog[key].name.length > 0)
  }
  assert.equal("deepseek-v4.1-flash-1017" in catalog, true)
  assert.equal("deepseek-v4.1-flash-1017-300431" in catalog, true)
  assert.equal("qwen3.7-plus" in catalog, true)
  assert.equal("qwen3.7-plus-1" in catalog, true)
  assert.equal("qwen3.7-plus-23" in catalog, true)
  assert.equal(catalog[FELL_BACK], true)
  assert.match(catalog[FELL_BACK_WHY], /内置目录快照/)
})

test("内置快照能力与上游字段一致", async () => {
  const catalog = await listModels({})
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].capabilities.input.image, true)
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].capabilities.reasoning, true)
  assert.equal(catalog["deepseek-v4.1-flash-1017"].capabilities.reasoning, true)
  assert.equal(catalog["deepseek-v4-pro"].capabilities.input.image, false)
  assert.equal(catalog["deepseek-v4-pro"].capabilities.reasoning, true)
  assert.equal(catalog["qwen3.7-plus-1"].capabilities.reasoning, true)
  assert.equal(catalog["qwen4-max"].capabilities.reasoning, true)
  assert.equal(catalog["qwen4-max"].capabilities.input.video, true)
  assert.equal(catalog["kimi-k3"].capabilities.input.video, false)
  assert.equal(catalog["deepseek-v4-pro"].capabilities.input.video, false)
  for (const entry of Object.values(catalog)) {
    assert.equal(entry.api.npm, "@ai-sdk/openai-compatible")
    assert.equal(entry.capabilities.input.text, true)
    assert.equal(entry.capabilities.input.audio, undefined)
    assert.equal(entry.capabilities.output.text, true)
  }
})

test("有账号时先实时拉取：请求形状与以模型名为键的对象", async () => {
  const requests = stubCatalog(ROWS)
  const catalog = await listModels({ auth: AUTH })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].method, "POST")
  assert.equal(requests[0].path, "/api/model/list")
  assert.deepEqual(JSON.parse(requests[0].body), { current: 1, pageSize: 100 })
  assert.equal(Array.isArray(catalog), false)
  assert.deepEqual(Object.keys(catalog), [
    "deepseek-v4.1-flash-1017",
    "deepseek-v4.1-flash-1017-300431",
    "qwen3.7-plus",
    "qwen3.7-plus-297861",
    "qwen3.7-plus-23",
    "nameless-model",
  ])
  for (const [key, entry] of Object.entries(catalog)) {
    assert.equal(entry.id, key)
    assert.equal(/^\d+$/.test(key), false)
    assert.match(entry.api.id, /^\d+$/)
  }
  assert.equal(Object.hasOwn(catalog, FELL_BACK), false)
})

test("同名模型首条用裸名，其余追加 -上游 id，纯数字 id 不作键", async () => {
  stubCatalog(ROWS)
  const catalog = await listModels({ auth: AUTH })
  assert.equal(catalog["deepseek-v4.1-flash-1017"].api.id, "294558")
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].api.id, "300431")
  assert.equal(catalog["qwen3.7-plus"].api.id, "1")
  assert.equal(catalog["qwen3.7-plus-297861"].api.id, "297861")
  assert.equal(catalog["qwen3.7-plus-23"].api.id, "23")
  for (const key of ["294558", "300431", "1", "297861", "23", "8"]) assert.equal(key in catalog, false)
})

test("实时结果只含 TextEmbedding 的模型被剔除", async () => {
  stubCatalog(ROWS)
  const catalog = await listModels({ auth: AUTH })
  for (const key of Object.keys(catalog)) {
    assert.equal(catalog[key].name.includes("Embedding"), false)
    assert.equal(catalog[key].name.includes("embedding"), false)
  }
  assert.equal("embedding-3" in catalog, false)
  assert.equal("text-embedding-v4" in catalog, false)
})

test("实时结果 limit 取 maxContextTokens/maxTokens，两者不全为正时不写", async () => {
  stubCatalog(ROWS)
  const catalog = await listModels({ auth: AUTH })
  assert.deepEqual(catalog["deepseek-v4.1-flash-1017-300431"].limit, { context: 256000, output: 128000 })
  assert.equal("limit" in catalog["qwen3.7-plus-23"], false)
  assert.equal("limit" in catalog["qwen3.7-plus"], false)
})

test("实时结果 rate 取 cost，非有限值或非正数不写", async () => {
  stubCatalog(ROWS)
  const catalog = await listModels({ auth: AUTH })
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].rate, 0.6)
  assert.equal(catalog["qwen3.7-plus-297861"].rate, 5.53)
  assert.equal(catalog["qwen3.7-plus-23"].rate, 5.53)
  assert.equal("rate" in catalog["qwen3.7-plus"], false)
  assert.equal("rate" in catalog["nameless-model"], false)

  stubCatalog([{ id: 8, name: "免费", model: "free-model", types: ["Text"], cost: 0 }])
  const free = await listModels({ auth: AUTH })
  assert.equal("rate" in free["free-model"], false)
})

test("实时结果能力按 types 与 isReasonModel 生成，空名回落到模型名", async () => {
  stubCatalog(ROWS)
  const catalog = await listModels({ auth: AUTH })
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].capabilities.input.image, true)
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].capabilities.input.video, true)
  assert.equal(catalog["deepseek-v4.1-flash-1017-300431"].capabilities.reasoning, true)
  assert.equal(catalog["qwen3.7-plus"].capabilities.input.image, true)
  assert.equal(catalog["qwen3.7-plus"].capabilities.input.video, false)
  assert.equal(catalog["nameless-model"].name, "nameless-model")
  for (const entry of Object.values(catalog)) {
    assert.equal(entry.capabilities.toolcall, false)
    assert.equal(entry.capabilities.input.audio, undefined)
  }
})

test("isReasonModel 为 0 但 types 含 Reasoning 时也算推理模型", async () => {
  stubCatalog([
    { id: 294558, name: "声明在 types", model: "types-reason", types: ["Text", "Reasoning"], isReasonModel: 0 },
    { id: 299445, name: "声明在 isReasonModel", model: "flag-reason", types: ["Text"], isReasonModel: 1 },
    { id: 298148, name: "两条都没声明", model: "plain", types: ["Text", "Image"], isReasonModel: 0 },
  ])
  const catalog = await listModels({ auth: AUTH })
  assert.equal(catalog["types-reason"].capabilities.reasoning, true)
  assert.equal(catalog["flag-reason"].capabilities.reasoning, true)
  assert.equal(catalog["plain"].capabilities.reasoning, false)
})

test("live 目录缓存：随后没有账号时用缓存而不是静态快照", async () => {
  stubCatalog([{ id: 900001, name: "仅实时", model: "only-live", types: ["Text"], maxContextTokens: 1000, maxTokens: 100 }])
  await listModels({ auth: AUTH })
  const cached = await listModels({})
  assert.deepEqual(Object.keys(cached), ["only-live"])
  assert.equal(cached[FELL_BACK], true)
  assert.match(cached[FELL_BACK_WHY], /上次实时目录/)
})

test("实时拉取失败时回退静态快照并带原因", async () => {
  globalThis.fetch = async () => new Response("", { status: 500 })
  const catalog = await listModels({ auth: AUTH })
  assert.equal(Object.keys(catalog).length, Object.keys(CATALOG).length)
  assert.equal(catalog[FELL_BACK], true)
  assert.match(catalog[FELL_BACK_WHY], /实时模型目录拉取失败/)
  assert.match(catalog[FELL_BACK_WHY], /内置目录快照/)
})

test("实时目录为空时按失败处理并回退静态快照", async () => {
  stubCatalog([])
  const catalog = await listModels({ auth: AUTH })
  assert.equal(Object.keys(catalog).length, Object.keys(CATALOG).length)
  assert.equal(catalog[FELL_BACK], true)
  assert.match(catalog[FELL_BACK_WHY], /实时模型目录为空/)
})

test("实时目录只有嵌入模型时也回退静态快照", async () => {
  stubCatalog(ROWS.filter((row) => String(row.types).includes("TextEmbedding")))
  const catalog = await listModels({ auth: AUTH })
  assert.equal(Object.keys(catalog).length, Object.keys(CATALOG).length)
  assert.equal(catalog[FELL_BACK], true)
})

test("实时拉取失败时优先用缓存", async () => {
  stubCatalog([{ id: 900002, name: "缓存行", model: "cached-model", types: ["Text"], maxContextTokens: 1000, maxTokens: 100 }])
  await listModels({ auth: AUTH })
  globalThis.fetch = async () => new Response("", { status: 503 })
  const cached = await listModels({ auth: AUTH })
  assert.deepEqual(Object.keys(cached), ["cached-model"])
  assert.match(cached[FELL_BACK_WHY], /上次实时目录/)
})

test("中断错误原样抛出，不吞成回退", async () => {
  globalThis.fetch = async () => {
    const error = new Error("aborted")
    error.name = "AbortError"
    throw error
  }
  await assert.rejects(() => listModels({ auth: AUTH }), (error) => error.name === "AbortError")
})

test("data.records 形式也能读", async () => {
  stubCatalog({ records: [{ id: 11, name: "A", model: "alpha", types: ["Text"] }] })
  const catalog = await listModels({ auth: AUTH })
  assert.deepEqual(Object.keys(catalog), ["alpha"])
})

test("返回的是副本，改动不污染缓存与静态快照", async () => {
  const first = await listModels({})
  first["qwen4-max"].name = "被改坏"
  delete first["kimi-k3"]
  const second = await listModels({})
  assert.equal(second["qwen4-max"].name, "Qwen4-Max")
  assert.equal("kimi-k3" in second, true)
  assert.equal(CATALOG["qwen4-max"].name, "Qwen4-Max")
})
