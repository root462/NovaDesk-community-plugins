import { test } from "node:test"
import assert from "node:assert/strict"

import { onEvent } from "../upstream-guard.middleware.js"

function ctxOf(options = {}) {
  return { protocol: "chat", stream: true, model: "group/x", state: {}, options }
}

const contentChunk = { choices: [{ index: 0, delta: { content: "partial" } }] }
const errorEvent = { error: { message: "connection lost mid-reply (ECONNRESET)" } }

test("after content, an upstream error ends as length by default", () => {
  const ctx = ctxOf()
  assert.equal(onEvent(contentChunk, ctx), contentChunk)
  assert.equal(ctx.state.saw, true)

  const out = onEvent(errorEvent, ctx)
  assert.equal(out.choices[0].finish_reason, "length")
  assert.match(out.choices[0].delta.content, /ECONNRESET/)
  assert.match(out.choices[0].delta.content, /上游输出中断/)
})

test("finish_reason can be set back to stop", () => {
  const ctx = ctxOf({ finish_reason: "stop" })
  onEvent(contentChunk, ctx)
  const out = onEvent(errorEvent, ctx)
  assert.equal(out.choices[0].finish_reason, "stop")
})

test("a custom notice is used", () => {
  const ctx = ctxOf({ notice: "（中断，请继续）" })
  onEvent(contentChunk, ctx)
  const out = onEvent(errorEvent, ctx)
  assert.match(out.choices[0].delta.content, /（中断，请继续）/)
})

test("an error before any content is left to the gateway's failover", () => {
  const ctx = ctxOf()
  assert.equal(onEvent(errorEvent, ctx), errorEvent)
  assert.equal(ctx.state.saw, undefined)
})

test("non-chat protocols and non-stream requests pass through untouched", () => {
  const error = { error: "boom" }
  const anthropic = { ...ctxOf(), protocol: "anthropic", state: { saw: true } }
  assert.equal(onEvent(error, anthropic), error)

  const plain = { ...ctxOf(), stream: false }
  onEvent(contentChunk, plain)
  assert.equal(onEvent(error, plain), error)
})

test("a string error is kept as text", () => {
  const ctx = ctxOf()
  onEvent(contentChunk, ctx)
  const out = onEvent({ error: "boom" }, ctx)
  assert.equal(out.choices[0].finish_reason, "length")
  assert.match(out.choices[0].delta.content, /boom$/)
})