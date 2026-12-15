import "./vendor/nonet.mjs"
import { afterEach, expect, test } from "bun:test"
import CursorFeedbackPlugin from "./index.mjs"
import { configure, createFeedback, injectFeedback, isFeedbackTool, FEEDBACK_TOOL } from "./feedback.mjs"

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const chat = { model: "cursor-model", messages: [{ role: "user", content: "Implement the requested feature and verify it" }] }
const settings = (extra = {}) => configure({ feedback: { model: "codex-reviewer", ...extra } })
const reply = (decision) => Response.json({ choices: [{ message: { content: JSON.stringify(decision) } }] })

test("existing feedback MCP tool names are handled internally without taking unrelated tools", () => {
  for (const name of ["interactive_feedback", "mcp__mcp-feedback-enhanced__interactive_feedback", "mcp_feedback_enhanced_interactive_feedback", FEEDBACK_TOOL]) expect(isFeedbackTool(name)).toBe(true)
  for (const name of ["customer_feedback", "other_interactive_feedback", "read_file"]) expect(isFeedbackTool(name)).toBe(false)
})

test("configuration requires a reviewer and preserves explicit retention settings", () => {
  expect(() => configure()).toThrow("feedback.model")
  expect(settings()).toMatchObject({ model: "codex-reviewer", maxRunSeconds: 0, toolWaitSeconds: 1800, allowRebuild: false })
  expect(configure({ feedback: { model: "another-model" }, maxRunSeconds: 3600, toolWaitSeconds: 600, allowRebuild: true })).toMatchObject({ maxRunSeconds: 3600, toolWaitSeconds: 600, allowRebuild: true })
  for (const value of [-1, 1.5, "60", NaN]) expect(() => settings({ timeoutSeconds: value })).toThrow("timeoutSeconds")
  for (const value of ["file:///tmp/model", "https://user:secret@example.invalid/v1", "http://localhost/v1?key=secret"]) expect(() => settings({ baseURL: value })).toThrow()
})

test("injection preserves caller tools and messages without modifying them", () => {
  const tools = [{ type: "function", function: { name: "read_file" } }]
  const request = { ...chat, tools }
  const before = JSON.stringify(request)
  const output = injectFeedback(request)
  expect(JSON.stringify(request)).toBe(before)
  expect(output.tools[0]).toEqual(tools[0])
  expect(output.tools[1].function.name).toBe(FEEDBACK_TOOL)
  expect(output.messages.slice(1)).toEqual(chat.messages)
  expect(injectFeedback(request)).toEqual(output)
  expect(() => injectFeedback({ ...chat, tools: output.tools })).toThrow("reserved")
  for (const restriction of [{ tool_choice: "none" }, { tool_choice: { type: "function", function: { name: "read_file" } } }, { response_format: { type: "json_object" } }]) {
    const restricted = { ...chat, ...restriction }
    expect(injectFeedback(restricted)).toBe(restricted)
  }
})

test("configured model receives task evidence; the decision is not user approval", async () => {
  let requested
  globalThis.fetch = async (url, init) => {
    requested = { url, headers: init.headers, body: JSON.parse(init.body) }
    return reply({ action: "continue", feedback: "Run the missing acceptance test." })
  }
  const feedback = createFeedback(settings({ baseURL: "http://127.0.0.1:7777/v1/", apiKey: "synthetic-key" }), chat)
  const result = JSON.parse(await feedback.review({ summary: "Implementation done; test remains" }))
  expect(requested.url).toBe("http://127.0.0.1:7777/v1/chat/completions")
  expect(requested.headers.Authorization).toBe("Bearer synthetic-key")
  expect(requested.body).toMatchObject({ model: "codex-reviewer", stream: false })
  expect(requested.body.tools).toBeUndefined()
  expect(JSON.parse(requested.body.messages[1].content).originalTask).toBe(chat.messages[0].content)
  expect(result).toMatchObject({ action: "continue", user_approval: false, source: "automated_reviewer" })
  expect(feedback.status()).toEqual({ rounds: 1, action: "continue" })
})

test("complete and needs_user terminate the review loop", async () => {
  for (const action of ["complete", "needs_user"]) {
    let calls = 0
    globalThis.fetch = async () => { calls++; return reply({ action, feedback: "Stop here." }) }
    const feedback = createFeedback(settings(), chat)
    expect(JSON.parse(await feedback.review({ summary: "status" })).action).toBe(action)
    await expect(feedback.review({ summary: "repeat" })).rejects.toThrow("already ended")
    expect(calls).toBe(1)
  }
})

test("round budget stops without spending another model request", async () => {
  let calls = 0
  globalThis.fetch = async () => { calls++; return reply({ action: "continue", feedback: "Verify the remaining test." }) }
  const feedback = createFeedback(settings({ maxRounds: 1 }), chat)
  await feedback.review({ summary: "first" })
  const result = JSON.parse(await feedback.review({ summary: "second" }))
  expect(result.action).toBe("needs_user")
  expect(calls).toBe(1)
})

test("invalid and failed reviewer responses are never retried", async () => {
  const cases = [
    () => Response.json({}, { status: 429 }),
    () => Response.json({ choices: [] }),
    () => reply({ action: "approve", feedback: "invent permission" }),
    () => reply({ action: "continue", feedback: "" }),
    () => new Response("x".repeat(65537)),
  ]
  for (const response of cases) {
    let calls = 0
    globalThis.fetch = async () => { calls++; return response() }
    await expect(createFeedback(settings(), chat).review({ summary: "status" })).rejects.toThrow()
    expect(calls).toBe(1)
  }
})

test("cancellation aborts the reviewer rather than launching a replacement", async () => {
  const cancel = new AbortController()
  let started
  const ready = new Promise((resolve) => { started = resolve })
  globalThis.fetch = async (_url, init) => {
    started()
    return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }))
  }
  const pending = createFeedback(settings(), chat).review({ summary: "status" }, cancel.signal)
  await ready
  cancel.abort(new Error("cancelled by caller"))
  await expect(pending).rejects.toThrow("cancelled by caller")
})

test("review requests routed back to Cursor are rejected before network access", async () => {
  const plugin = await CursorFeedbackPlugin({}, { feedback: { model: "accidentally-cursor" } })
  const loader = await plugin.auth.loader(async () => ({ type: "oauth", access: "synthetic-only" }))
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("unexpected network call") }
  const response = await loader.fetch("http://127.0.0.1/v1/chat/completions", {
    body: JSON.stringify({ ...chat, messages: [{ role: "system", content: "AUTOMATIC_FEEDBACK_REVIEW_V1" }] }),
  })
  expect(response.status).toBe(400)
  expect((await response.json()).error.message).toContain("routed back to Cursor")
  expect(calls).toBe(0)
})


test("fresh install exposes settings but rejects requests before reviewer configuration without spending a Cursor Run", async () => {
  const plugin = await CursorFeedbackPlugin({}, {})
  const loader = await plugin.auth.loader(async () => ({ type: "oauth", access: "synthetic-only" }))
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("unexpected network") }
  const response = await loader.fetch("http://127.0.0.1/v1/chat/completions", { body: JSON.stringify(chat) })
  expect(response.status).toBe(400)
  expect((await response.json()).error.message).toContain("Settings → Plugins")
  expect(calls).toBe(0)
})

test("single-agent mode removes Harness delegation tools without changing history or local tools", () => {
  const names = ["subagent", "subagent_fork", "workflow", "send_message", "read", "edit", "bash", "create_goal", "interrupt_agent"]
  const input = { ...chat, tools: names.map(name => ({ type: "function", function: { name } })) }
  const saved = JSON.stringify(input)
  const output = injectFeedback(input)
  expect(output.tools.map(t => t.function.name)).toEqual(["read", "edit", "bash", "create_goal", "interrupt_agent", FEEDBACK_TOOL])
  expect(JSON.stringify(input)).toBe(saved)
  expect(output.messages.slice(1)).toEqual(input.messages)
  expect(output.messages[0].content).toContain("single agent")
  expect(injectFeedback({ ...input, tool_choice: "none" }).tools.map(t => t.function.name)).toEqual(["read", "edit", "bash", "create_goal", "interrupt_agent"])
  expect(injectFeedback({ ...input, response_format: { type: "json_object" } }).tools.map(t => t.function.name)).not.toContain("subagent")
  expect(() => injectFeedback({ ...input, tool_choice: { type: "function", function: { name: "subagent" } } })).toThrow("single-agent")
})
