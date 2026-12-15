import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import * as mw from "../novadesk-prompt.middleware.js"

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..")

function copy(v) {
  return JSON.parse(JSON.stringify(v))
}

// Simulates novadesk's exact gateway lifecycle: onRequest once, then onProvider per candidate try
function runGateway(c) {
  const ctx = {
    protocol: "anthropic",
    model: "",
    stream: false,
    path: "",
    ...(c.ctx || {}),
    options: c.options || {},
    state: {},
  }
  const reqRes = mw.onRequest(copy(c.request), ctx)
  const afterRequest = reqRes === undefined ? copy(c.request) : copy(reqRes)

  if (c.provider) {
    const provRes = mw.onProvider(copy(afterRequest), { ...ctx, provider: c.provider })
    return provRes === undefined ? afterRequest : copy(provRes)
  }
  return afterRequest
}

// 1. Run all declarative cases from cases.json
const localCases = JSON.parse(readFileSync(join(rootDir, "cases.json"), "utf8"))
for (const c of localCases) {
  test(`[cases.json] ${c.name}`, () => {
    const got = runGateway(c)
    assert.deepEqual(got, c.expect_request ?? c.request)
  })
}

// 2. Official @novadesk-community/middleware-system-prompt compatibility tests
test("official system-prompt compatibility: models, groups, agents, dedup", () => {
  const opts = { system_prompt: "Be brief.", models: ["gemini-3.8-flash"], override: true }

  // Direct provider/model match in onRequest, not duplicated in onProvider
  const got1 = runGateway({
    ctx: { protocol: "chat" },
    options: opts,
    provider: { id: "google", name: "Google", model: "gemini-3.8-flash" },
    request: { model: "google/gemini-3.8-flash", messages: [{ role: "user", content: "hi" }] },
  })
  assert.deepEqual(got1.messages, [
    { role: "system", content: "Be brief." },
    { role: "user", content: "hi" },
  ])

  // Reseller provider/vendor/model format
  const got2 = runGateway({
    ctx: { protocol: "chat" },
    options: opts,
    request: { model: "openrouter/google/Gemini-3.8-Flash", messages: [{ role: "user", content: "hi" }] },
  })
  assert.deepEqual(got2.messages[0], { role: "system", content: "Be brief." })

  // Routing group: matches google candidate, skips deepseek candidate independently
  const groupReq = { model: "group/fast", messages: [{ role: "user", content: "hi" }] }
  const ctx = { protocol: "chat", options: opts, state: {} }
  const afterReq = mw.onRequest(copy(groupReq), ctx)
  assert.equal(afterReq, undefined)

  const tryGoogle = mw.onProvider(copy(groupReq), { ...ctx, provider: { id: "google", model: "gemini-3.8-flash" } })
  assert.deepEqual(tryGoogle.messages[0], { role: "system", content: "Be brief." })

  const tryDeepSeek = mw.onProvider(copy(groupReq), { ...ctx, provider: { id: "deepseek", model: "deepseek-v4" } })
  assert.equal(tryDeepSeek, undefined)

  // Agent filter with pi and forwarded caller fallback
  const gotPi = runGateway({
    ctx: { protocol: "chat", agent: "pi" },
    options: { system_prompt: "Hi Pi.", agents: ["pi"] },
    request: { model: "m", messages: [{ role: "user", content: "hi" }] },
  })
  assert.deepEqual(gotPi.messages[0], { role: "system", content: "Hi Pi." })

  const gotCaller = runGateway({
    ctx: { protocol: "chat", agent: "novadesk", caller: { agent: "claude", name: "Claude Code", via: ["box-1"] } },
    options: { system_prompt: "Hi Claude.", agents: ["claude"] },
    request: { model: "m", messages: [{ role: "user", content: "hi" }] },
  })
  assert.deepEqual(gotCaller.messages[0], { role: "system", content: "Hi Claude." })

  // Non-matching segment inside name does not match
  const gotNoMatch = runGateway({
    ctx: { protocol: "chat" },
    options: opts,
    request: { model: "google/xgemini-3.8-flash", messages: [{ role: "user", content: "hi" }] },
  })
  assert.equal(gotNoMatch.messages.length, 1)
})

// 3. Provider ID filtering (optional; empty matches all)
test("provider ID filtering: exact, case-insensitive, wildcard, empty-matches-all, and fallback isolation", () => {
  const options = {
    system_prompt: "Injected for relay.",
    override: true,
    providers: ["my-relay", "team-*"],
  }
  const req = { model: "group/default", messages: [{ role: "user", content: "hello" }] }
  const ctx = { protocol: "chat", options, state: {} }

  // Must NOT mutate in onRequest when providers filter is active
  assert.equal(mw.onRequest(copy(req), ctx), undefined)

  // Case-insensitive exact match
  const p1 = mw.onProvider(copy(req), { ...ctx, provider: { id: "MY-RELAY", model: "gpt-5" } })
  assert.deepEqual(p1.messages[0], { role: "system", content: "Injected for relay." })

  // Wildcard match
  const p2 = mw.onProvider(copy(req), { ...ctx, provider: { id: "team-east-2", model: "gpt-5" } })
  assert.deepEqual(p2.messages[0], { role: "system", content: "Injected for relay." })

  // Non-matching candidate gets original untouched body
  const p3 = mw.onProvider(copy(req), { ...ctx, provider: { id: "openai", model: "gpt-5" } })
  assert.equal(p3, undefined)

  // When all scope filters are empty, applies to all requests by default
  const allMatch = runGateway({
    ctx: { protocol: "chat" },
    options: { system_prompt: "Global", providers: [], models: [], agents: [] },
    provider: { id: "anything", model: "any-model" },
    request: req,
  })
  assert.deepEqual(allMatch.messages[0], { role: "system", content: "Global" })
})

// 4. Simple mode replace strategy across all 4 protocols
test("simple mode: replace strategy completely replaces existing system prompt across all 4 protocols", () => {
  const options = { system_prompt: "Replacement prompt.", override: true, position: "replace" }

  // Anthropic (string and array)
  const a1 = runGateway({
    ctx: { protocol: "anthropic" },
    options,
    request: { model: "m", system: "Original string", messages: [{ role: "user", content: "hi" }] },
  })
  assert.equal(a1.system, "Replacement prompt.")

  const a2 = runGateway({
    ctx: { protocol: "anthropic" },
    options,
    request: {
      model: "m",
      system: [{ type: "text", text: "Cached", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "hi" }],
    },
  })
  assert.equal(a2.system, "Replacement prompt.")

  // Chat (multiple leading system/developer messages replaced by single system)
  const c = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: {
      model: "m",
      messages: [
        { role: "system", content: "S1" },
        { role: "developer", content: "D1" },
        { role: "user", content: "hi" },
      ],
    },
  })
  assert.deepEqual(c.messages, [
    { role: "system", content: "Replacement prompt." },
    { role: "user", content: "hi" },
  ])

  // Responses
  const r = runGateway({
    ctx: { protocol: "responses" },
    options,
    request: { model: "m", instructions: "Old instructions", input: "hi" },
  })
  assert.equal(r.instructions, "Replacement prompt.")

  // Gemini (preserving snake_case key)
  const g = runGateway({
    ctx: { protocol: "gemini" },
    options,
    request: { system_instruction: { parts: [{ text: "Old" }] }, contents: [{ role: "user", parts: [{ text: "hi" }] }] },
  })
  assert.deepEqual(g.system_instruction, { parts: [{ text: "Replacement prompt." }] })
})

// 5. Advanced prompt orchestration edge cases
test("advanced mode: arbitrary multiple user/assistant prompts between system and original", () => {
  const options = {
    advanced: true,
    blocks: [
      { role: "system", content: "Prefix Sys" },
      { role: "original_system", enabled: true },
      { role: "system", content: "Suffix Sys" },
      { role: "user", content: "U1" },
      { role: "assistant", content: "A1" },
      { role: "user", content: "U2" },
      { role: "assistant", content: "A2" },
      { role: "assistant", content: "A3 (consecutive assistant)" },
      { role: "original" },
      { role: "user", content: "Tail User Reminder" },
      { role: "assistant", content: "Prefill:" },
    ],
  }

  const chatRes = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: {
      model: "gpt-5",
      messages: [
        { role: "developer", content: "Orig Dev Sys" },
        { role: "user", content: "Real User 1" },
        { role: "assistant", content: "Real Asst 1" },
        { role: "user", content: "Real User 2" },
      ],
    },
  })
  assert.deepEqual(chatRes.messages, [
    { role: "system", content: "Prefix Sys" },
    { role: "developer", content: "Orig Dev Sys" },
    { role: "system", content: "Suffix Sys" },
    { role: "user", content: "U1" },
    { role: "assistant", content: "A1" },
    { role: "user", content: "U2" },
    { role: "assistant", content: "A2" },
    { role: "assistant", content: "A3 (consecutive assistant)" },
    { role: "user", content: "Real User 1" },
    { role: "assistant", content: "Real Asst 1" },
    { role: "user", content: "Real User 2" },
    { role: "user", content: "Tail User Reminder" },
    { role: "assistant", content: "Prefill:" },
  ])
})

test("advanced mode: stripping original_system across all 4 protocols", () => {
  const options = {
    advanced: true,
    blocks: [
      { role: "original_system", enabled: false },
      { role: "system", content: "Only Mine" },
      { role: "original" },
    ],
  }

  const c = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: {
      model: "m",
      messages: [
        { role: "system", content: "Old 1" },
        { role: "developer", content: "Old 2" },
        { role: "user", content: "Hi" },
      ],
    },
  })
  assert.deepEqual(c.messages, [
    { role: "system", content: "Only Mine" },
    { role: "user", content: "Hi" },
  ])

  const a = runGateway({
    ctx: { protocol: "anthropic" },
    options,
    request: {
      model: "m",
      system: [{ type: "text", text: "Old", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "Hi" }],
    },
  })
  assert.equal(a.system, "Only Mine")

  const r = runGateway({
    ctx: { protocol: "responses" },
    options,
    request: { model: "m", instructions: "Old", input: "Hi" },
  })
  assert.equal(r.instructions, "Only Mine")
  assert.equal(r.input, "Hi")

  const g = runGateway({
    ctx: { protocol: "gemini" },
    options,
    request: {
      system_instruction: { parts: [{ text: "Old" }] },
      contents: [{ role: "user", parts: [{ text: "Hi" }] }],
    },
  })
  assert.deepEqual(g.system_instruction, { parts: [{ text: "Only Mine" }] })
})

test("advanced mode: inserting only user/assistant leaves original empty system untouched", () => {
  const options = {
    advanced: true,
    blocks: [
      { role: "original_system", enabled: true },
      { role: "user", content: "Pre" },
      { role: "original" },
    ],
  }

  const a = runGateway({
    ctx: { protocol: "anthropic" },
    options,
    request: { model: "m", system: [], messages: [{ role: "user", content: "Hi" }] },
  })
  assert.deepEqual(a.system, [])
  assert.deepEqual(a.messages, [
    { role: "user", content: "Pre" },
    { role: "user", content: "Hi" },
  ])
})

test("advanced mode: omitting markers in hand-written JSON safely preserves original system and original messages", () => {
  const options = {
    advanced: true,
    blocks: [
      { role: "system", content: "Added sys" },
      { role: "user", content: "Handshake" },
      { role: "assistant", content: "Done" },
    ],
  }

  const res = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: {
      model: "m",
      messages: [
        { role: "system", content: "Agent sys" },
        { role: "user", content: "Original user" },
      ],
    },
  })
  assert.deepEqual(res.messages, [
    { role: "system", content: "Agent sys" },
    { role: "system", content: "Added sys" },
    { role: "user", content: "Handshake" },
    { role: "assistant", content: "Done" },
    { role: "user", content: "Original user" },
  ])
})

test("advanced mode: disabled flag switches back cleanly to simple mode", () => {
  const options = {
    advanced: false,
    system_prompt: "Simple only",
    override: true,
    blocks: [
      { role: "user", content: "Should NOT appear when advanced is false" },
      { role: "original" },
    ],
  }
  const res = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: { model: "m", messages: [{ role: "user", content: "Hi" }] },
  })
  assert.deepEqual(res.messages, [
    { role: "system", content: "Simple only" },
    { role: "user", content: "Hi" },
  ])
})

// 6. Multi-rule ordering & deferral
test("multi-rule: provider-scoped rule before global rule preserves strict rule order", () => {
  const options = {
    rules: [
      {
        id: "r1",
        enabled: true,
        providers: ["relay"],
        advanced: true,
        blocks: [
          { role: "original_system" },
          { role: "user", content: "From R1 (first)" },
          { role: "original" },
        ],
      },
      {
        id: "r2",
        enabled: true,
        advanced: true,
        blocks: [
          { role: "original_system" },
          { role: "assistant", content: "From R2 (second)" },
          { role: "original" },
        ],
      },
    ],
  }
  const req = { model: "group/mix", messages: [{ role: "user", content: "Actual" }] }
  const ctx = { protocol: "chat", options, state: {} }

  assert.equal(mw.onRequest(copy(req), ctx), undefined)

  const p1 = mw.onProvider(copy(req), { ...ctx, provider: { id: "relay", model: "gpt-5" } })
  assert.deepEqual(p1.messages, [
    { role: "assistant", content: "From R2 (second)" },
    { role: "user", content: "From R1 (first)" },
    { role: "user", content: "Actual" },
  ])

  const p2 = mw.onProvider(copy(req), { ...ctx, provider: { id: "openai", model: "gpt-5" } })
  assert.deepEqual(p2.messages, [
    { role: "assistant", content: "From R2 (second)" },
    { role: "user", content: "Actual" },
  ])
})

test("multi-rule: disabled rule is ignored", () => {
  const options = {
    rules: [
      { enabled: false, system_prompt: "Disabled prompt" },
      { enabled: true, system_prompt: "Active prompt" },
    ],
  }
  const res = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: { model: "m", messages: [{ role: "user", content: "Hi" }] },
  })
  assert.deepEqual(res.messages[0], { role: "system", content: "Active prompt" })
})

// 7. Regex rewriting: request scopes (custom / original / all / targets)
test("regex request scopes: custom, original, and all stay cleanly isolated across all 4 protocols", () => {
  const makeReq = (proto) => {
    if (proto === "anthropic") {
      return {
        model: "claude-sonnet-4-5",
        system: [{ type: "text", text: "Orig alpha", cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [{ type: "text", text: "User alpha" }, { type: "image", source: { data: "alpha" } }] }],
      }
    }
    if (proto === "responses") {
      return {
        model: "gpt-5",
        instructions: "Orig alpha",
        input: [{ role: "user", content: [{ type: "input_text", text: "User alpha" }] }],
      }
    }
    if (proto === "gemini") {
      return {
        systemInstruction: { parts: [{ text: "Orig alpha" }] },
        contents: [{ role: "user", parts: [{ text: "User alpha" }] }],
      }
    }
    return {
      model: "gpt-5",
      messages: [
        { role: "system", content: "Orig alpha" },
        { role: "user", content: "User alpha" },
      ],
    }
  }

  for (const proto of ["chat", "anthropic", "responses", "gemini"]) {
    // scope: "custom" -> only custom system_prompt changes
    const rCustom = runGateway({
      ctx: { protocol: proto },
      options: {
        system_prompt: "Custom alpha",
        override: true,
        position: "append",
        regexes: [{ pattern: "alpha", flags: "g", replacement: "BETA", direction: "request", scope: "custom" }],
      },
      request: makeReq(proto),
    })
    const sCustom = JSON.stringify(rCustom)
    assert.ok(sCustom.includes("Custom BETA"), `${proto} custom should be rewritten`)
    assert.ok(sCustom.includes("Orig alpha"), `${proto} orig sys should remain untouched`)
    assert.ok(sCustom.includes("User alpha"), `${proto} orig user should remain untouched`)

    // scope: "original" -> only original changes; non-text image payload untouched
    const rOrig = runGateway({
      ctx: { protocol: proto },
      options: {
        system_prompt: "Custom alpha",
        override: true,
        position: "append",
        regexes: [{ pattern: "alpha", flags: "g", replacement: "BETA", direction: "request", scope: "original" }],
      },
      request: makeReq(proto),
    })
    const sOrig = JSON.stringify(rOrig)
    assert.ok(sOrig.includes("Custom alpha"), `${proto} custom should remain untouched`)
    assert.ok(sOrig.includes("Orig BETA"), `${proto} orig sys should be rewritten`)
    assert.ok(sOrig.includes("User BETA"), `${proto} orig user should be rewritten`)
    if (proto === "anthropic") {
      assert.equal(rOrig.messages[0].content[1].source.data, "alpha")
      assert.deepEqual(rOrig.system[0].cache_control, { type: "ephemeral" })
    }

    // scope: "all" -> both custom and original change
    const rAll = runGateway({
      ctx: { protocol: proto },
      options: {
        system_prompt: "Custom alpha",
        override: true,
        position: "append",
        regexes: [{ pattern: "alpha", flags: "g", replacement: "BETA", direction: "request", scope: "all" }],
      },
      request: makeReq(proto),
    })
    const sAll = JSON.stringify(rAll)
    assert.ok(sAll.includes("Custom BETA"))
    assert.ok(sAll.includes("Orig BETA"))
    assert.ok(sAll.includes("User BETA"))
  }
})

test("regex request scope=targets: granular original roles & specific custom blocks", () => {
  // Simple mode: original_user only (leaves original_system, original_assistant, custom_system untouched)
  const simpleRes = runGateway({
    ctx: { protocol: "chat" },
    options: {
      system_prompt: "Custom secret",
      override: true,
      regexes: [
        { pattern: "secret", flags: "g", replacement: "[X]", direction: "request", scope: "targets", targets: ["original_user"] },
      ],
    },
    request: {
      model: "gpt-5",
      messages: [
        { role: "system", content: "Sys secret" },
        { role: "user", content: "User secret" },
        { role: "assistant", content: "Asst secret" },
      ],
    },
  })
  assert.deepEqual(simpleRes.messages, [
    { role: "system", content: "Sys secret\nCustom secret" },
    { role: "user", content: "User [X]" },
    { role: "assistant", content: "Asst secret" },
  ])

  // Simple mode: custom_system + original_assistant
  const simpleRes2 = runGateway({
    ctx: { protocol: "chat" },
    options: {
      system_prompt: "Custom secret",
      override: true,
      regexes: [
        { pattern: "secret", flags: "g", replacement: "[Y]", direction: "request", scope: "targets", targets: ["custom_system", "original_assistant"] },
      ],
    },
    request: {
      model: "gpt-5",
      messages: [
        { role: "system", content: "Sys secret" },
        { role: "user", content: "User secret" },
        { role: "assistant", content: "Asst secret" },
      ],
    },
  })
  assert.deepEqual(simpleRes2.messages, [
    { role: "system", content: "Sys secret\nCustom [Y]" },
    { role: "user", content: "User secret" },
    { role: "assistant", content: "Asst [Y]" },
  ])

  // Advanced mode: target specific block by "block:<id>" and another by bare "<id>" plus original_system
  const advRes = runGateway({
    ctx: { protocol: "chat" },
    options: {
      advanced: true,
      blocks: [
        { id: "m-sys", role: "original_system", enabled: true },
        { id: "b1", role: "system", content: "Sys tag" },
        { id: "b2", role: "user", content: "Ack tag" },
        { id: "b3", role: "assistant", content: "Ready tag" },
        { id: "m-orig", role: "original", enabled: true },
      ],
      regexes: [
        { pattern: "tag", flags: "g", replacement: "HIT1", direction: "request", scope: "targets", targets: ["block:b2", "original_system"] },
        { pattern: "tag", flags: "g", replacement: "HIT2", direction: "request", scope: "targets", targets: ["b3"] },
      ],
    },
    request: {
      model: "gpt-5",
      messages: [
        { role: "system", content: "OrigSys tag" },
        { role: "user", content: "OrigUser tag" },
      ],
    },
  })
  assert.deepEqual(advRes.messages, [
    { role: "system", content: "OrigSys HIT1" },
    { role: "system", content: "Sys tag" },
    { role: "user", content: "Ack HIT1" },
    { role: "assistant", content: "Ready HIT2" },
    { role: "user", content: "OrigUser tag" },
  ])
})

test("regex-only rule (empty system_prompt) & no-op returns undefined", () => {
  const opts = {
    system_prompt: "",
    regexes: [{ pattern: "foo(\\d+)", flags: "gi", replacement: "bar-$1", direction: "request", scope: "original" }],
  }
  const hit = mw.onRequest(
    { model: "gpt-5", messages: [{ role: "user", content: "Check FOO42 now" }] },
    { protocol: "chat", options: opts, state: {} },
  )
  assert.deepEqual(hit.messages, [{ role: "user", content: "Check bar-42 now" }])

  const miss = mw.onRequest(
    { model: "gpt-5", messages: [{ role: "user", content: "Nothing matches here" }] },
    { protocol: "chat", options: opts, state: {} },
  )
  assert.equal(miss, undefined)

  // override:false with existing system prompt and scope:custom must return undefined
  const untouched = mw.onRequest(
    { model: "gpt-5", messages: [{ role: "system", content: "Keep me" }, { role: "user", content: "Hi" }] },
    {
      protocol: "chat",
      options: {
        system_prompt: "Custom foo",
        override: false,
        regexes: [{ pattern: "foo", flags: "g", replacement: "bar", direction: "request", scope: "custom" }],
      },
      state: {},
    },
  )
  assert.equal(untouched, undefined)
})

// 8. Regex on responses (onResponse & streaming onEvent) across all 4 protocols
test("regex response (onResponse): rewrites reply text safely across all 4 protocols, thinking only when explicitly targeted", () => {
  const defaultOpts = {
    regexes: [{ pattern: "secret", flags: "gi", replacement: "[MASKED]", direction: "response", scope: "all" }],
  }
  const thinkingOnlyOpts = {
    regexes: [{ pattern: "secret", flags: "gi", replacement: "[THOUGHT]", direction: "response", scope: "targets", targets: ["response_thinking"] }],
  }

  // Anthropic
  const anthResp = {
    content: [
      { type: "thinking", thinking: "My secret thought", signature: "sig123" },
      { type: "text", text: "My secret reply" },
    ],
  }
  const a1 = mw.onResponse(copy(anthResp), { protocol: "anthropic", status: 200, options: defaultOpts, state: {} })
  assert.equal(a1.content[0].thinking, "My secret thought")
  assert.equal(a1.content[1].text, "My [MASKED] reply")

  const a2 = mw.onResponse(copy(anthResp), { protocol: "anthropic", status: 200, options: thinkingOnlyOpts, state: {} })
  assert.equal(a2.content[0].thinking, "My [THOUGHT] thought")
  assert.equal(a2.content[1].text, "My secret reply")

  // OpenAI Chat
  const chatResp = {
    choices: [{ index: 0, message: { role: "assistant", content: "Chat secret", reasoning_content: "Reason secret" } }],
  }
  const c1 = mw.onResponse(copy(chatResp), { protocol: "chat", status: 200, options: defaultOpts, state: {} })
  assert.equal(c1.choices[0].message.content, "Chat [MASKED]")
  assert.equal(c1.choices[0].message.reasoning_content, "Reason secret")

  const c2 = mw.onResponse(copy(chatResp), { protocol: "chat", status: 200, options: thinkingOnlyOpts, state: {} })
  assert.equal(c2.choices[0].message.content, "Chat secret")
  assert.equal(c2.choices[0].message.reasoning_content, "Reason [THOUGHT]")

  // OpenAI Responses
  const respResp = {
    output: [
      { type: "reasoning", summary: [{ type: "summary_text", text: "Summary secret" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Output secret" }] },
    ],
  }
  const r1 = mw.onResponse(copy(respResp), { protocol: "responses", status: 200, options: defaultOpts, state: {} })
  assert.equal(r1.output[0].summary[0].text, "Summary secret")
  assert.equal(r1.output[1].content[0].text, "Output [MASKED]")

  const r2 = mw.onResponse(copy(respResp), { protocol: "responses", status: 200, options: thinkingOnlyOpts, state: {} })
  assert.equal(r2.output[0].summary[0].text, "Summary [THOUGHT]")
  assert.equal(r2.output[1].content[0].text, "Output secret")

  // Google Gemini
  const gemResp = {
    candidates: [{ content: { role: "model", parts: [{ thought: true, text: "Gem secret think" }, { text: "Gem secret reply" }] } }],
  }
  const g1 = mw.onResponse(copy(gemResp), { protocol: "gemini", status: 200, options: defaultOpts, state: {} })
  assert.equal(g1.candidates[0].content.parts[0].text, "Gem secret think")
  assert.equal(g1.candidates[0].content.parts[1].text, "Gem [MASKED] reply")

  const g2 = mw.onResponse(copy(gemResp), { protocol: "gemini", status: 200, options: thinkingOnlyOpts, state: {} })
  assert.equal(g2.candidates[0].content.parts[0].text, "Gem [THOUGHT] think")
  assert.equal(g2.candidates[0].content.parts[1].text, "Gem secret reply")

  // HTTP 4xx/5xx error responses are never mutated
  const errRes = mw.onResponse(copy(chatResp), { protocol: "chat", status: 500, options: defaultOpts, state: {} })
  assert.equal(errRes, undefined)
})

test("regex streaming (onEvent): rewrites SSE deltas across Anthropic, Chat, Responses, and Gemini", () => {
  const opts = {
    regexes: [
      { pattern: "foo", flags: "g", replacement: "bar", direction: "response", scope: "targets", targets: ["response_text", "response_thinking"] },
    ],
  }

  // Anthropic text_delta & thinking_delta
  const ctxA = { protocol: "anthropic", options: opts, state: {} }
  const evA1 = mw.onEvent({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi foo" } }, ctxA)
  assert.equal(evA1.delta.text, "hi bar")
  const evA2 = mw.onEvent({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "think foo" } }, ctxA)
  assert.equal(evA2.delta.thinking, "think bar")
  assert.equal(mw.onEvent({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "clean" } }, ctxA), undefined)

  // OpenAI Chat delta
  const ctxC = { protocol: "chat", options: opts, state: {} }
  const evC = mw.onEvent({ choices: [{ index: 0, delta: { content: "c foo", reasoning_content: "r foo" } }] }, ctxC)
  assert.equal(evC.choices[0].delta.content, "c bar")
  assert.equal(evC.choices[0].delta.reasoning_content, "r bar")

  // OpenAI Responses delta + done + completed
  const ctxR = { protocol: "responses", options: opts, state: {} }
  assert.equal(mw.onEvent({ type: "response.output_text.delta", delta: "d foo" }, ctxR).delta, "d bar")
  assert.equal(mw.onEvent({ type: "response.output_text.done", text: "full foo" }, ctxR).text, "full bar")
  assert.equal(mw.onEvent({ type: "response.reasoning_summary_text.delta", delta: "s foo" }, ctxR).delta, "s bar")
  const evRComp = mw.onEvent({
    type: "response.completed",
    response: { output: [{ type: "message", content: [{ type: "output_text", text: "done foo" }] }] },
  }, ctxR)
  assert.equal(evRComp.response.output[0].content[0].text, "done bar")

  // Gemini SSE chunk
  const ctxG = { protocol: "gemini", options: opts, state: {} }
  const evG = mw.onEvent({ candidates: [{ content: { role: "model", parts: [{ text: "g foo" }, { thought: true, text: "gt foo" }] } }] }, ctxG)
  assert.equal(evG.candidates[0].content.parts[0].text, "g bar")
  assert.equal(evG.candidates[0].content.parts[1].text, "gt bar")
})

test("regex direction=both + provider fallback isolation on response", () => {
  const options = {
    rules: [
      {
        id: "r-deepseek",
        providers: ["deepseek"],
        regexes: [{ pattern: "HELLO", flags: "g", replacement: "DS", direction: "both", scope: "all" }],
      },
      {
        id: "r-relay",
        providers: ["my-relay"],
        regexes: [{ pattern: "HELLO", flags: "g", replacement: "RELAY", direction: "both", scope: "all" }],
      },
    ],
  }
  const req = { model: "group/main", messages: [{ role: "user", content: "HELLO world" }] }
  const ctx = { protocol: "chat", options, state: {} }

  // onRequest defers provider-scoped rules
  assert.equal(mw.onRequest(copy(req), ctx), undefined)

  // Try #1: deepseek (fails in gateway)
  const try1 = mw.onProvider(copy(req), { ...ctx, provider: { id: "deepseek", model: "deepseek-v4" } })
  assert.equal(try1.messages[0].content, "DS world")

  // Try #2: my-relay (succeeds in gateway)
  const try2 = mw.onProvider(copy(req), { ...ctx, provider: { id: "my-relay", model: "gpt-5" } })
  assert.equal(try2.messages[0].content, "RELAY world")

  // Response uses the winning provider from Try #2 (stored in ctx.state.provider)
  const resp = mw.onResponse(
    { choices: [{ message: { role: "assistant", content: "HELLO back" } }] },
    { ...ctx, status: 200 },
  )
  assert.equal(resp.choices[0].message.content, "RELAY back")
})

test("regex safety: invalid patterns, empty patterns, disabled entries, and sequential chaining", () => {
  const options = {
    system_prompt: "",
    regexes: [
      { pattern: "[unclosed", flags: "g", replacement: "BAD", direction: "request", scope: "all" },
      { pattern: "", flags: "g", replacement: "NOOP", direction: "request", scope: "all" },
      { enabled: false, pattern: "step1", flags: "g", replacement: "DISABLED", direction: "request", scope: "all" },
      { pattern: "step1", flags: "g", replacement: "step2", direction: "request", scope: "all" },
      { pattern: "step2", flags: "g", replacement: "final", direction: "request", scope: "all" },
    ],
  }
  const out = runGateway({
    ctx: { protocol: "chat" },
    options,
    request: { model: "m", messages: [{ role: "user", content: "run step1 now" }] },
  })
  assert.equal(out.messages[0].content, "run final now")
})

// 9. Preset schema: master switch, single active preset, global vs custom scope
test("preset mode: only active_preset takes effect and master switch controls entire plugin", () => {
  const baseOptions = {
    enabled: true,
    active_preset: "p2",
    presets: [
      {
        id: "p1",
        name: "Preset One",
        scope_mode: "global",
        system_prompt: "FROM P1",
        override: true,
        regexes: [{ pattern: "hi", flags: "g", replacement: "P1_OUT", direction: "response", scope: "all" }],
      },
      {
        id: "p2",
        name: "Preset Two",
        scope_mode: "global",
        system_prompt: "FROM P2",
        override: true,
        regexes: [{ pattern: "hi", flags: "g", replacement: "P2_OUT", direction: "response", scope: "all" }],
      },
    ],
  }

  // Only p2 runs on request and response (p1 is ignored even though both exist in presets[])
  const reqOut = runGateway({
    ctx: { protocol: "chat" },
    options: baseOptions,
    request: { model: "gpt-5", messages: [{ role: "user", content: "hello" }] },
  })
  assert.deepEqual(reqOut.messages, [
    { role: "system", content: "FROM P2" },
    { role: "user", content: "hello" },
  ])

  const respOut = mw.onResponse(
    { choices: [{ message: { role: "assistant", content: "hi there" } }] },
    { protocol: "chat", status: 200, options: baseOptions, state: {} },
  )
  assert.equal(respOut.choices[0].message.content, "P2_OUT there")

  // Master switch OFF disables onRequest, onProvider, onResponse, and onEvent completely
  const offOptions = { ...baseOptions, enabled: false }
  const ctxOff = { protocol: "chat", options: offOptions, state: {} }
  assert.equal(mw.onRequest({ model: "gpt-5", messages: [{ role: "user", content: "hello" }] }, ctxOff), undefined)
  assert.equal(mw.onProvider({ model: "gpt-5", messages: [{ role: "user", content: "hello" }] }, { ...ctxOff, provider: { id: "openai", model: "gpt-5" } }), undefined)
  assert.equal(mw.onResponse({ choices: [{ message: { role: "assistant", content: "hi" } }] }, { ...ctxOff, status: 200 }), undefined)
  assert.equal(mw.onEvent({ choices: [{ delta: { content: "hi" } }] }, ctxOff), undefined)

  // Missing active_preset gracefully falls back to presets[0]
  const fallbackOut = runGateway({
    ctx: { protocol: "chat" },
    options: { enabled: true, active_preset: "non-existent", presets: baseOptions.presets },
    request: { model: "gpt-5", messages: [{ role: "user", content: "hello" }] },
  })
  assert.equal(fallbackOut.messages[0].content, "FROM P1")
})

test("preset mode: scope_mode global ignores saved custom filters while custom enforces them", () => {
  const globalPresetOpts = {
    enabled: true,
    active_preset: "p-main",
    presets: [
      {
        id: "p-main",
        name: "Saved Filters But Global",
        scope_mode: "global",
        providers: ["only-this-relay"],
        models: ["claude-"],
        agents: ["claude"],
        system_prompt: "GLOBAL APPLIED",
        override: true,
      },
    ],
  }

  // Because scope_mode is "global", it applies immediately in onRequest even for non-matching provider/model/agent
  const reqGlobal = runGateway({
    ctx: { protocol: "chat", agent: "codex" },
    options: globalPresetOpts,
    provider: { id: "openai", model: "gpt-5" },
    request: { model: "gpt-5", messages: [{ role: "user", content: "hi" }] },
  })
  assert.equal(reqGlobal.messages[0].content, "GLOBAL APPLIED")

  // Switching scope_mode to "custom" enforces providers/models/agents
  const customPresetOpts = {
    enabled: true,
    active_preset: "p-main",
    presets: [{ ...globalPresetOpts.presets[0], scope_mode: "custom" }],
  }

  const reqMiss = runGateway({
    ctx: { protocol: "chat", agent: "codex" },
    options: customPresetOpts,
    provider: { id: "openai", model: "gpt-5" },
    request: { model: "gpt-5", messages: [{ role: "user", content: "hi" }] },
  })
  assert.equal(reqMiss.messages.length, 1)

  const reqHit = runGateway({
    ctx: { protocol: "chat", agent: "claude" },
    options: customPresetOpts,
    provider: { id: "only-this-relay", model: "claude-sonnet-4-5" },
    request: { model: "group/main", messages: [{ role: "user", content: "hi" }] },
  })
  assert.equal(reqHit.messages[0].content, "GLOBAL APPLIED")
})
