// Smoke tests for novadesk-model-watch hooks.
// Run: node --test model-watch.test.mjs   (or: bun test model-watch.test.mjs)
import { test } from "node:test"
import assert from "node:assert/strict"

// Capture every POST the hooks make. Each record carries its own payload so
// tests can find their own request by a unique model/event marker, avoiding
// interference from the plugin's serialized promise queue.
const calls = []
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), body: String(init?.body || "") })
  return { ok: true, status: 200 }
}

const mod = await import("./model-watch.hooks.js")
const flush = () => new Promise((r) => setTimeout(r, 60))

test("exports the three gateway hooks", () => {
  assert.equal(typeof mod.onRequest, "function")
  assert.equal(typeof mod.onResponse, "function")
  assert.equal(typeof mod.onEvent, "function")
})

test("onRequest never changes the request", () => {
  const body = { model: "vendor/model", messages: [] }
  assert.equal(mod.onRequest(body, {}), undefined)
})

test("onResponse reports model + status via hook source", async () => {
  const marker = "vendor/gpt-test-response"
  mod.onRequest({ model: marker }, {})
  await mod.onResponse({ status: 200 }, {
    model: marker,
    options: { bridgeUrl: "http://127.0.0.1:8787" },
  })
  await flush()
  const hit = calls.find((c) => c.body.includes(marker))
  assert.ok(hit, "expected a POST containing the model")
  const payload = JSON.parse(hit.body)
  assert.equal(payload.events[0].model, marker)
  assert.equal(payload.events[0].source, "hook")
  assert.equal(payload.events[0].code, 200)
})

test("onResponse never throws on odd inputs", async () => {
  await mod.onResponse(null, null)
  await mod.onResponse({}, { options: null })
})

test("onEvent forwards a notice", async () => {
  const marker = "quota-marker-xyz"
  mod.onEvent({ kind: marker, message: "exhausted", model: "vendor/x" }, {
    options: { bridgeUrl: "http://127.0.0.1:8787" },
  })
  await flush()
  const hit = calls.find((c) => c.body.includes(marker))
  assert.ok(hit, "expected a POST containing the event")
  const payload = JSON.parse(hit.body)
  assert.equal(payload.event, marker)
  assert.equal(payload.source, "novadesk")
})
