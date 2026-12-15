import test from "node:test"
import assert from "node:assert/strict"
import { onProvider, _internal } from "../middleware.mjs"

function payload() {
  return {
    model: "deepseek/example",
    previous_response_id: "resp_previous",
    input: [
      { id: "msg_01a18516-deadbeef", type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
      { id: "rs_18e2dc5df258cdd400000105", type: "reasoning", summary: [], encrypted_content: "opaque" },
      { id: "fc_other", type: "function_call", call_id: "call_1", name: "shell", arguments: "{}" },
    ],
  }
}

test("cleans Responses item IDs before an upstream request", () => {
  const body = payload()
  const out = onProvider(body, {
    protocol: "responses",
    model: "deepseek/example",
    provider: { id: "relay-main", model: "deepseek/example" },
    options: { middleware: { enabled: true, providers: ["relay-main"], mode: "safe" } },
  })
  assert.ok(out)
  assert.equal(out.previous_response_id, "resp_previous")
  assert.deepEqual(out.input.map((item) => item.id), [undefined, undefined, undefined])
  assert.equal(out.input[0].content[0].text, "hello")
  assert.equal(out.input[1].encrypted_content, "opaque")
  assert.equal(out.input[2].call_id, "call_1")
  assert.equal(body.input[0].id, "msg_01a18516-deadbeef")
})

test("keeps the pointer when resume sends only the newest message", () => {
  const out = onProvider({
    previous_response_id: "resp_previous",
    input: [{ id: "msg_last", type: "message", role: "user", content: [{ type: "input_text", text: "last sentence" }] }],
  }, {
    protocol: "responses",
    provider: { id: "relay-main" },
    options: { middleware: { enabled: true, providers: ["relay-main"], mode: "safe" } },
  })
  assert.ok(out)
  assert.equal(out.previous_response_id, "resp_previous")
  assert.equal(out.input[0].id, undefined)
  assert.equal(out.input[0].content[0].text, "last sentence")
})

test("removes the pointer only when explicitly enabled and full history is visible", () => {
  const full = payload()
  full.input.unshift({ type: "message", role: "developer", content: [{ type: "input_text", text: "instructions" }] })
  const out = onProvider(full, {
    protocol: "responses",
    provider: { id: "relay-main" },
    options: { middleware: { enabled: true, providers: ["relay-main"], mode: "safe", stripPreviousResponseId: true } },
  })
  assert.ok(out)
  assert.equal(out.previous_response_id, undefined)
})

test("rotates the upstream session id when channel or model changes", () => {
  const body = {
    prompt_cache_key: "original-session",
    client_metadata: { session_id: "original-session", thread_id: "original-session" },
    input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] }],
  }
  const first = onProvider(body, {
    protocol: "responses",
    model: "model-a",
    provider: { id: "relay-a", model: "model-a" },
    options: { middleware: { providers: ["*"], rotateSessionOnChange: true } },
  })
  assert.ok(first)
  assert.match(first.prompt_cache_key, /^mgr-/)
  assert.equal(first.client_metadata.session_id, first.prompt_cache_key)
  const second = onProvider(first, {
    protocol: "responses",
    model: "model-b",
    provider: { id: "relay-b", model: "model-b" },
    options: { middleware: { providers: ["*"], rotateSessionOnChange: true } },
  })
  assert.ok(second)
  assert.notEqual(second.prompt_cache_key, first.prompt_cache_key)
  assert.equal(second.client_metadata.session_id, second.prompt_cache_key)
})

const resumeContext = {
  protocol: "responses",
  model: "responses-model",
  provider: { id: "resume-relay", model: "responses-model" },
}

test("repairs long histories without copying nested content or mutating the request", () => {
  const content = Object.freeze([{ type: "input_text", text: "synthetic tool output ".repeat(512) }])
  const first = Object.freeze({ type: "message", role: "user", content })
  const withId = Object.freeze({ ...first, id: "msg_old" })
  const metadata = Object.freeze({ session_id: "session-a", thread_id: "thread-a" })
  const input = Object.freeze([first, ...Array(500).fill(withId), first])
  const body = Object.freeze({ client_metadata: metadata, previous_response_id: "resp_previous", input })

  const repaired = onProvider(body, resumeContext)
  assert.deepEqual(repaired.input, Array(502).fill(first))
  assert.equal(repaired.input[0], first)
  assert.equal(repaired.input[1].content, content)
  assert.equal(repaired.previous_response_id, "resp_previous")
  assert.equal(repaired.client_metadata.thread_id, repaired.prompt_cache_key)
  assert.equal(body.client_metadata.session_id, "session-a")
  assert.equal(body.input[1].id, "msg_old")
})

test("fills a stable cache key from a top-level session or thread ID on resume", () => {
  for (const identity of [{ session_id: "session-a" }, { thread_id: "thread-b" }]) {
    const body = { ...identity, client_metadata: { session_id: " ", thread_id: 42 }, previous_response_id: "resp_previous" }
    const first = onProvider(body, resumeContext)
    const second = onProvider({ ...body, input: "a different turn" }, resumeContext)
    assert.match(first.prompt_cache_key, /^mgr-/)
    assert.equal(first.prompt_cache_key, second.prompt_cache_key)
    assert.equal(first.previous_response_id, body.previous_response_id)
    assert.equal(body.prompt_cache_key, undefined)
  }
})

test("restores a missing cache key from an already scoped session ID", () => {
  const first = onProvider({ client_metadata: { session_id: "session-a" } }, resumeContext)
  const restored = onProvider({ client_metadata: first.client_metadata }, resumeContext)
  assert.deepEqual(restored, first)
  assert.equal(onProvider(restored, resumeContext), undefined)
})

test("fills a missing cache key without dropping references or rotating their session", () => {
  const body = {
    client_metadata: { thread_id: "thread-a" },
    previous_response_id: "resp_previous",
    input: [{ type: "message", id: "msg_1" }, { type: "item_reference", id: "msg_ref" }],
  }
  const repaired = onProvider(body, resumeContext)
  assert.deepEqual(repaired, { ...body, prompt_cache_key: "thread-a" })
  assert.equal(onProvider(repaired, resumeContext), undefined)
})

test("fills a blank cache key without rotating when rotation is disabled", () => {
  const ctx = { ...resumeContext, options: { middleware: { rotateSessionOnChange: false } } }
  const body = { session_id: "session-a", prompt_cache_key: " " }
  assert.deepEqual(onProvider(body, ctx), { ...body, prompt_cache_key: "session-a" })
  assert.equal(onProvider({ ...body, prompt_cache_key: "client-key" }, ctx), undefined)
  assert.equal(onProvider({ input: "No session identifier" }, ctx), undefined)
})

test("leaves other channels and protocols untouched", () => {
  const body = payload()
  assert.equal(onProvider(body, {
    protocol: "responses",
    provider: { id: "relay-other" },
    options: { middleware: { providers: ["relay-main"] } },
  }), undefined)
  assert.equal(onProvider(body, {
    protocol: "chat",
    provider: { id: "relay-main" },
    options: { middleware: { providers: ["relay-main"] } },
  }), undefined)
})

test("safe mode keeps unresolved item references", () => {
  const body = { input: [{ id: "msg_1", type: "message" }, { id: "msg_2", type: "item_reference" }] }
  assert.equal(onProvider(body, {
    protocol: "responses",
    provider: { id: "relay-main" },
    options: { middleware: { enabled: true, providers: ["relay-main"], mode: "safe" } },
  }), undefined)
})

test("aggressive mode can drop item references when explicitly enabled", () => {
  const out = onProvider({ previous_response_id: "resp_1", input: [{ id: "msg_2", type: "item_reference" }] }, {
    protocol: "responses",
    provider: { id: "relay-main" },
    options: { middleware: { enabled: true, providers: ["relay-main"], mode: "aggressive", dropItemReferences: true, stripPreviousResponseId: true } },
  })
  assert.ok(out)
  assert.deepEqual(out.input, [])
  assert.equal(out.previous_response_id, undefined)
})

test("channel and model patterns are supported", () => {
  assert.equal(_internal.patternMatches("relay-main-2", ["relay*"]), true)
  assert.equal(_internal.patternMatches("other", ["relay*"]), false)
  assert.ok(onProvider(payload(), {
    protocol: "responses",
    model: "deepseek/example",
    provider: { id: "relay-main-2" },
    options: { middleware: { providers: ["relay*"], models: ["deepseek/*"] } },
  }))
})

test("disabled middleware does nothing", () => {
  assert.equal(onProvider(payload(), {
    protocol: "responses",
    provider: { id: "relay-main" },
    options: { middleware: { enabled: false, providers: ["relay-main"] } },
  }), undefined)
})
