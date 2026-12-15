import assert from "node:assert/strict"
import test from "node:test"

import { buildModels, classify, entryOf, supported } from "../src/models.mjs"
import { MODELS } from "./mock.mjs"

const BASE = "https://ai.uniontech.com/UT000001/v1"

function record(models = MODELS, endpoints = {}) {
  return { baseURL: BASE, at: Date.now(), models, endpoints }
}

const scanned = {
  models: "yes",
  chat: "yes",
  responses: "no",
  embeddings: "yes",
  rerank: "no",
  images: "yes",
  speech: "yes",
  transcriptions: "yes",
  moderations: "unknown",
}

test("a model is known by its type, else by its id", () => {
  assert.equal(classify({ id: "x", kind: "embedding" }), "embedding")
  assert.equal(classify({ id: "ut-rerank-1" }), "rerank")
  assert.equal(classify({ id: "bge-large-zh" }), "embedding")
  assert.equal(classify({ id: "gpt-image-1" }), "image")
  assert.equal(classify({ id: "cosyvoice-v2" }), "speech")
  assert.equal(classify({ id: "whisper-large-v3" }), "transcription")
  assert.equal(classify({ id: "deepseek-r1" }), "chat")
})

test("a kind is served when one of its endpoints is there", () => {
  assert.equal(supported({ chat: "no", responses: "yes" }, "chat"), true)
  assert.equal(supported({ chat: "no", responses: "no" }, "chat"), false)
  assert.equal(supported({ chat: "unknown", responses: "no" }, "chat"), true)
  assert.equal(supported({ embeddings: "no" }, "embedding"), false)
  assert.equal(supported({}, "embedding"), true) // an unprobed base hides nothing
})

test("a listed model carries its account's base and the compatible package", () => {
  const model = { id: "ut-chat-1", name: "UT Chat 1", context: 32768, output: 4096, created: 1700000000 }
  const entry = entryOf(model, { baseURL: BASE, account: "UT000001" })
  assert.equal(entry.id, "ut-chat-1")
  assert.equal(entry.name, "UT Chat 1")
  assert.deepEqual(entry.api, { id: "ut-chat-1", url: BASE, npm: "@ai-sdk/openai-compatible" })
  assert.deepEqual(entry.limit, { context: 32768, output: 4096 })
  assert.equal(entry.capabilities.toolcall, true)
  assert.equal(entry.release_date, new Date(1700000000 * 1000).toISOString())
  assert.match(entry.description, /UT000001/)
})

test("a vision chat model says it takes images", () => {
  const entry = entryOf({ id: "ut-chat-vl-1" }, { baseURL: BASE, account: "UT1" })
  assert.equal(entry.capabilities.attachment, true)
  assert.equal(entry.capabilities.input.image, true)
  assert.equal(entry.capabilities.output.text, true)
})

test("an embedding says its answer is not text", () => {
  const entry = entryOf({ id: "ut-embed-1", kind: "embedding" }, { baseURL: BASE, account: "UT1" })
  assert.equal(entry.capabilities.output.text, false)
  assert.equal(entry.capabilities.temperature, false)
})

test("an image, a speech and a transcription model say what they take and give", () => {
  const image = entryOf({ id: "ut-image-1", kind: "image" }, { baseURL: BASE, account: "UT1" })
  assert.equal(image.capabilities.output.image, true)
  const speech = entryOf({ id: "ut-tts-1", kind: "tts" }, { baseURL: BASE, account: "UT1" })
  assert.equal(speech.capabilities.output.audio, true)
  const asr = entryOf({ id: "ut-whisper-1", kind: "asr" }, { baseURL: BASE, account: "UT1" })
  assert.equal(asr.capabilities.input.audio, true)
  assert.equal(asr.capabilities.output.text, true)
})

test("models the endpoints can't serve are left out, and counted", () => {
  const { models, dropped } = buildModels(record(MODELS, scanned), { account: "UT000001" })
  assert.equal(models["ut-rerank-1"], undefined) // /rerank answered 404
  assert.equal(dropped, 1)
  assert.deepEqual(Object.keys(models).sort(), ["deepseek-r1", "ut-chat-1", "ut-chat-vl-1", "ut-embed-1", "ut-image-1", "ut-tts-1", "ut-whisper-1"])
})

test("nothing is left out when the switch is off", () => {
  const { models, dropped } = buildModels(record(MODELS, scanned), { hideUnsupported: false })
  assert.equal(dropped, 0)
  assert.equal(Object.keys(models).length, MODELS.length)
})

test("a base with no probes keeps every model", () => {
  const { models, dropped } = buildModels(record(MODELS, { models: "yes" }), {})
  assert.equal(dropped, 0)
  assert.equal(Object.keys(models).length, MODELS.length)
})

test("a chat model stays when only one of its endpoints answers", () => {
  const { models } = buildModels(record([{ id: "ut-chat-1" }], { chat: "no", responses: "yes" }), {})
  assert.ok(models["ut-chat-1"])
})
