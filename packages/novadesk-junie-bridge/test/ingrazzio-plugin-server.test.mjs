import test from "node:test"
import assert from "node:assert/strict"
import { clearFetchImpl, setFetchImpl } from "../lib/http.mjs"
import { createTokenManager } from "../lib/auth.mjs"
import { VENDOR_SPECS, clearModelCache } from "../lib/models.mjs"
import {
  buildIngrazzioHeaders,
  dispatchChatCompletions,
  extractGoogleModelFromPath,
  rewriteGooglePath,
  sendWithRetry,
} from "../lib/ingrazzio.mjs"
import pluginDefault, { JunieUltimatePlugin } from "../index.mjs"
import { startGatewayServer } from "../server.mjs"

function makeJwt(expOffsetSec = 3600) {
  const h = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")
  const p = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSec })).toString("base64url")
  return `${h}.${p}.sig`
}

test("buildIngrazzioHeaders separates paid vs free headers and preserves Anthropic caller headers", () => {
  const paidAnthropic = buildIngrazzioHeaders("tok-paid", VENDOR_SPECS.anthropic, {
    incomingHeaders: {
      "anthropic-version": "2024-01-01",
      "anthropic-beta": "prompt-caching-2024-07-31",
      "x-api-key": "should-not-forward",
    },
    stream: true,
  })
  assert.equal(paidAnthropic.Authorization, "Bearer tok-paid")
  assert.equal(paidAnthropic["X-LLM-Model"], "anthropic")
  assert.equal(paidAnthropic["X-Accept-Release-License"], "true")
  assert.equal(paidAnthropic["X-Accept-EAP-License"], "true")
  assert.equal(paidAnthropic["X-Forced-License-Free"], undefined)
  assert.equal(paidAnthropic["anthropic-version"], "2024-01-01")
  assert.equal(paidAnthropic["anthropic-beta"], "prompt-caching-2024-07-31")
  assert.equal(paidAnthropic["x-api-key"], undefined)
  assert.equal(paidAnthropic.Accept, "text/event-stream")

  const freeLite = buildIngrazzioHeaders("tok-free", VENDOR_SPECS.free)
  assert.equal(freeLite["X-LLM-Model"], "openai")
  assert.equal(freeLite["X-Forced-License-Free"], "2")
  assert.equal(freeLite["X-Accept-Release-License"], "false")
  assert.equal(freeLite["X-Accept-EAP-License"], "false")
  assert.equal(freeLite["JetBrains-LLM-Context"], "purpose=ISSUE_AGENT")
  assert.equal(freeLite.Accept, "text/event-stream,text/event-stream")
})

test("rewriteGooglePath and extractGoogleModelFromPath normalize model IDs", () => {
  assert.equal(
    rewriteGooglePath("junie/gemini-3.8-flash", false),
    "/v1beta1/projects/~/locations/global/publishers/google/models/gemini-3.8-flash:generateContent",
  )
  assert.equal(
    rewriteGooglePath("models/gemini-4-carbon", true),
    "/v1beta1/projects/~/locations/global/publishers/google/models/gemini-4-carbon:streamGenerateContent?alt=sse",
  )
  assert.deepEqual(
    extractGoogleModelFromPath("/v1beta/models/gemini-3.8-flash:streamGenerateContent"),
    { modelId: "gemini-3.8-flash", action: "streamGenerateContent" },
  )
  assert.deepEqual(
    extractGoogleModelFromPath("/v1beta1/projects/~/locations/global/publishers/google/models/gemini-4-carbon:generateContent"),
    { modelId: "gemini-4-carbon", action: "generateContent" },
  )
  assert.deepEqual(
    extractGoogleModelFromPath("/v1beta/models/gemini-3.8-flash%3AgenerateContent"),
    { modelId: "gemini-3.8-flash", action: "generateContent" },
  )
})

test("sendWithRetry refreshes token once on 401 and succeeds", async () => {
  const freshToken = makeJwt(3600)
  let apiAttempts = 0

  setFetchImpl(async (url, init) => {
    if (String(url).includes("/oauth2/token")) {
      return new Response(JSON.stringify({ id_token: freshToken, expires_in: 3600 }), { status: 200 })
    }
    apiAttempts++
    if (apiAttempts === 1) return new Response("expired", { status: 401 })
    assert.equal(init.headers.Authorization, `Bearer ${freshToken}`)
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })

  try {
    const tm = createTokenManager({
      getAuth: async () => ({ type: "oauth", access: makeJwt(3600), refresh: "rt-retry" }),
      proxy: false,
    })
    const res = await sendWithRetry(
      tm,
      (token) => ({
        url: "https://ingrazzio-cloud-prod.labs.jb.gg/v1/responses",
        init: { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: "{}" },
      }),
      { proxy: false },
    )
    assert.equal(res.status, 200)
    assert.equal(apiAttempts, 2)
  } finally {
    clearFetchImpl()
  }
})

test("dispatchChatCompletions injects stream_options.include_usage=true for OpenAI streaming", async () => {
  let sentBody = null
  setFetchImpl(async (url, init) => {
    assert.ok(String(url).endsWith("/v1/chat/completions"))
    sentBody = JSON.parse(init.body)
    return new Response('data: {"id":"c1","choices":[{"index":0,"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    })
  })

  try {
    const tm = createTokenManager({
      getAuth: async () => ({ type: "oauth", access: makeJwt(3600), refresh: "rt-stream" }),
      proxy: false,
    })
    const res = await dispatchChatCompletions(
      tm,
      { model: "gpt-6.1-terra", stream: true, messages: [{ role: "user", content: "hi" }] },
      { proxy: false },
    )
    assert.equal(res.status, 200)
    assert.equal(sentBody.stream, true)
    assert.equal(sentBody.stream_options?.include_usage, true)
  } finally {
    clearFetchImpl()
  }
})

test("JunieUltimatePlugin exports valid NovaDesk hooks and routes all 4 vendors + junie-lite", async () => {
  clearModelCache()
  assert.equal(pluginDefault.id, "junie")
  assert.equal(pluginDefault.server, JunieUltimatePlugin)

  const calls = []
  setFetchImpl(async (url, init) => {
    const u = String(url)
    calls.push({ url: u, headers: init.headers, body: init.body })

    if (u.endsWith("/auth/test")) {
      return new Response(
        JSON.stringify({ balanceLeft: 3497782.521, balanceUnit: "CREDITS", licenseType: "AIPU", username: "user@example.test", active: true }),
        { status: 200 },
      )
    }
    if (u.endsWith("/v1/models")) {
      const llm = init.headers["X-LLM-Model"]
      if (llm === "anthropic") return new Response(JSON.stringify({ data: [{ id: "claude-haiku-5-5" }] }), { status: 200 })
      if (llm === "openai") return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-terra" }] }), { status: 200 })
      if (llm === "grok") return new Response(JSON.stringify({ data: [{ id: "grok-4.7" }] }), { status: 200 })
    }
    if (u.endsWith("/llm/google/v1/models")) {
      return new Response(JSON.stringify({ models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }] }), { status: 200 })
    }
    if (u.endsWith("/v1/messages")) {
      return new Response(JSON.stringify({ id: "msg_1", content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" }), { status: 200 })
    }
    if (u.endsWith("/v1/responses")) {
      return new Response(JSON.stringify({ id: "resp_1", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] }), { status: 200 })
    }
    if (u.includes(":generateContent")) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "gem" }] }, finishReason: "STOP" }] }), { status: 200 })
    }
    return new Response("not mocked", { status: 404 })
  })

  try {
    const hooks = await JunieUltimatePlugin({}, { proxy: false })
    const cfg = {}
    await hooks.config(cfg)
    assert.equal(cfg.provider.junie.name, "Junie")
    assert.ok(cfg.provider.junie.models["junie-lite"])
    assert.equal(hooks.auth.methods.length, 4)

    const auth = { type: "oauth", access: makeJwt(3600), refresh: "rt-1", accountId: "user@example.test" }
    const usage = await hooks.auth.usage(async () => auth)
    assert.equal(usage.plan, "AI Ultimate")
    assert.equal(usage.balance, "34.98 credits")

    const models = await hooks.provider.models({ id: "junie" }, { auth })
    assert.equal(models["claude-haiku-5-5"].provider.npm, "@ai-sdk/anthropic")
    assert.equal(models["gpt-6.1-terra"].provider.npm, "@ai-sdk/openai")
    assert.equal(models["grok-4.7"].provider.npm, "@ai-sdk/openai")
    assert.equal(models["gemini-3.8-flash"].provider.npm, "@ai-sdk/google")
    assert.equal(models["junie-lite"].free, true)

    const callsBeforeRefresh = calls.length
    await hooks.provider.models({ id: "junie" }, { auth, refresh: true })
    assert.equal(calls.length, callsBeforeRefresh + 4)

    // Unauthenticated loader gives 401 JSON without throwing
    const noAuthLoader = await hooks.auth.loader(async () => null)
    const noAuthRes = await noAuthLoader.fetch("https://ingrazzio-cloud-prod.labs.jb.gg/v1/responses", { method: "POST", body: "{}" })
    assert.equal(noAuthRes.status, 401)

    // Authenticated loader routes each vendor cleanly
    const loader = await hooks.auth.loader(async () => auth)

    // 1. Anthropic Messages
    const aRes = await loader.fetch("https://ingrazzio-cloud-prod.labs.jb.gg/v1/messages", {
      method: "POST",
      headers: { "anthropic-beta": "interleaved-thinking-2025-05-14" },
      body: JSON.stringify({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "hi" }], max_tokens: 16 }),
    })
    assert.equal(aRes.status, 200)
    assert.equal(calls.at(-1).headers["X-LLM-Model"], "anthropic")
    assert.equal(calls.at(-1).headers["anthropic-beta"], "interleaved-thinking-2025-05-14")

    // 2. junie-lite via /v1/responses (rewrites to gpt-6-luna + free headers + strips temperature)
    const lRes = await loader.fetch("https://ingrazzio-cloud-prod.labs.jb.gg/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "junie-lite", input: "hi", temperature: 0.9 }),
    })
    assert.equal(lRes.status, 200)
    assert.equal(calls.at(-1).headers["X-Forced-License-Free"], "2")
    const liteSent = JSON.parse(calls.at(-1).body)
    assert.equal(liteSent.model, "gpt-6-luna")
    assert.equal(liteSent.temperature, undefined)
    assert.equal(liteSent.prompt_cache_retention, "24h")

    // 3. Google Gemini native
    const gRes = await loader.fetch(
      "https://ingrazzio-cloud-prod.labs.jb.gg/v1beta1/projects/~/locations/global/publishers/google/models/gemini-3.8-flash:generateContent",
      { method: "POST", body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }) },
    )
    assert.equal(gRes.status, 200)
    assert.equal(calls.at(-1).headers["X-LLM-Model"], "google")
  } finally {
    clearFetchImpl()
  }
})

test("Standalone HTTP gateway serves all multi-protocol endpoints with key auth and zero token leaks", async () => {
  clearModelCache()
  const secretToken = makeJwt(3600)
  const secretRefresh = "refresh-super-secret-value"
  const upstreamCalls = []

  setFetchImpl(async (url, init) => {
    const u = String(url)
    upstreamCalls.push({ url: u, headers: init.headers, body: init.body })

    if (u.endsWith("/auth/test")) {
      return new Response(
        JSON.stringify({ balanceLeft: 3497782.521, balanceUnit: "CREDITS", licenseType: "AIPU", username: "user@example.test", active: true }),
        { status: 200 },
      )
    }
    if (u.endsWith("/v1/models")) {
      const llm = init.headers["X-LLM-Model"]
      if (llm === "openai") return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-terra" }] }), { status: 200 })
      if (llm === "anthropic") return new Response(JSON.stringify({ data: [{ id: "claude-haiku-5-5" }] }), { status: 200 })
      if (llm === "grok") return new Response(JSON.stringify({ data: [{ id: "grok-4.7" }] }), { status: 200 })
    }
    if (u.endsWith("/llm/google/v1/models")) {
      return new Response(JSON.stringify({ models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }] }), { status: 200 })
    }
    if (u.endsWith("/v1/chat/completions")) {
      return new Response(
        JSON.stringify({ id: "cmpl_oai", object: "chat.completion", model: "gpt-6.1-terra", choices: [{ index: 0, message: { role: "assistant", content: "oai-ok" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }
    if (u.endsWith("/v1/responses")) {
      const b = JSON.parse(init.body)
      return new Response(
        JSON.stringify({ id: "resp_gw", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: `resp:${b.model}` }] }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }
    if (u.endsWith("/v1/messages/count_tokens")) {
      return new Response(JSON.stringify({ input_tokens: 42 }), { status: 200, headers: { "Content-Type": "application/json" } })
    }
    if (u.endsWith("/v1/messages")) {
      const b = JSON.parse(init.body)
      if (b.stream) {
        const sse =
          'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_st","usage":{"input_tokens":5}}}\n\n' +
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"claude-sse"}}\n\n' +
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}\n\n' +
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      }
      return new Response(
        JSON.stringify({ id: "msg_gw", content: [{ type: "text", text: "claude-ok" }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 2 } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }
    if (u.includes(":streamGenerateContent")) {
      const sse = 'data: {"responseId":"g_s","candidates":[{"content":{"parts":[{"text":"gemini-sse"}]},"finishReason":"STOP"}]}\n\n'
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })
    }
    if (u.includes(":generateContent")) {
      return new Response(
        JSON.stringify({ responseId: "g_1", candidates: [{ content: { parts: [{ text: "gemini-ok" }] }, finishReason: "STOP" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }
    return new Response("unexpected", { status: 404 })
  })

  const tm = createTokenManager({
    getAuth: async () => ({
      type: "oauth",
      access: secretToken,
      refresh: secretRefresh,
      accountId: "user@example.test",
      email: "user@example.test",
    }),
    proxy: false,
  })

  const gw = await startGatewayServer({
    host: "127.0.0.1",
    port: 0,
    proxy: false,
    apiKey: "bridge-secret-key",
    tokenManager: tm,
  })

  try {
    const authHeader = { Authorization: "Bearer bridge-secret-key" }

    // 1. /health does not require auth and leaks zero secrets
    const healthRes = await globalThis.fetch(`${gw.baseUrl}/health`)
    assert.equal(healthRes.status, 200)
    const healthText = await healthRes.text()
    assert.ok(!healthText.includes(secretToken))
    assert.ok(!healthText.includes(secretRefresh))
    assert.ok(!healthText.includes("bridge-secret-key"))

    // 2. Auth enforcement on /status
    const unauth = await globalThis.fetch(`${gw.baseUrl}/status`)
    assert.equal(unauth.status, 401)

    const statusRes = await globalThis.fetch(`${gw.baseUrl}/status`, { headers: authHeader })
    assert.equal(statusRes.status, 200)
    const statusText = await statusRes.text()
    assert.ok(!statusText.includes(secretToken))
    assert.ok(!statusText.includes(secretRefresh))
    const statusJson = JSON.parse(statusText)
    assert.equal(statusJson.license.licenseType, "AIPU")
    assert.equal(statusJson.license.balanceCredits, 34.98)

    // 3. GET /v1/models and bare /models alias
    const modelsRes = await globalThis.fetch(`${gw.baseUrl}/v1/models`, { headers: authHeader })
    assert.equal(modelsRes.status, 200)
    const modelsJson = await modelsRes.json()
    assert.deepEqual(
      modelsJson.data.map((m) => m.id),
      ["claude-haiku-5-5", "gpt-6.1-terra", "gemini-3.8-flash", "grok-4.7", "junie-lite"],
    )
    const bareModelsRes = await globalThis.fetch(`${gw.baseUrl}/models`, { headers: authHeader })
    assert.equal(bareModelsRes.status, 200)

    // Bare /messages and /messages/count_tokens aliases
    const bareMsg = await (
      await globalThis.fetch(`${gw.baseUrl}/messages`, {
        method: "POST",
        headers: { "x-api-key": "bridge-secret-key", "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 16, messages: [{ role: "user", content: "hi" }] }),
      })
    ).json()
    assert.equal(bareMsg.content[0].text, "claude-ok")

    const bareCount = await (
      await globalThis.fetch(`${gw.baseUrl}/messages/count_tokens`, {
        method: "POST",
        headers: { "x-api-key": "bridge-secret-key", "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "hi" }] }),
      })
    ).json()
    assert.equal(bareCount.input_tokens, 42)

    // 4. POST /v1/chat/completions across all 5 routes
    const postChat = (body) =>
      globalThis.fetch(`${gw.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

    const oai = await (await postChat({ model: "gpt-6.1-terra", messages: [{ role: "user", content: "hi" }] })).json()
    assert.equal(oai.choices[0].message.content, "oai-ok")

    const lite = await (await postChat({ model: "junie-lite", messages: [{ role: "user", content: "hi" }] })).json()
    assert.equal(lite.model, "junie-lite")
    assert.equal(lite.choices[0].message.content, "resp:gpt-6-luna")

    const grok = await (await postChat({ model: "grok-4.7", messages: [{ role: "user", content: "hi" }] })).json()
    assert.equal(grok.choices[0].message.content, "resp:grok-4.7")

    const claude = await (await postChat({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "hi" }] })).json()
    assert.equal(claude.choices[0].message.content, "claude-ok")

    const claudeSse = await (await postChat({ model: "claude-haiku-5-5", stream: true, messages: [{ role: "user", content: "hi" }] })).text()
    assert.ok(claudeSse.includes("claude-sse"))
    assert.ok(claudeSse.includes("[DONE]"))

    const gemSse = await (await postChat({ model: "gemini-3.8-flash", stream: true, messages: [{ role: "user", content: "hi" }] })).text()
    assert.ok(gemSse.includes("gemini-sse"))
    assert.ok(gemSse.includes("[DONE]"))

    // 5. Native /v1/messages & /v1/messages/count_tokens using x-api-key
    const nativeMsg = await (
      await globalThis.fetch(`${gw.baseUrl}/v1/messages`, {
        method: "POST",
        headers: { "x-api-key": "bridge-secret-key", "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 16, messages: [{ role: "user", content: "hi" }] }),
      })
    ).json()
    assert.equal(nativeMsg.content[0].text, "claude-ok")

    const countTok = await (
      await globalThis.fetch(`${gw.baseUrl}/v1/messages/count_tokens`, {
        method: "POST",
        headers: { "x-api-key": "bridge-secret-key", "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "hi" }] }),
      })
    ).json()
    assert.equal(countTok.input_tokens, 42)

    // 6. Native /v1beta/models/:model:generateContent using x-goog-api-key
    const nativeGem = await (
      await globalThis.fetch(`${gw.baseUrl}/v1beta/models/gemini-3.8-flash:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": "bridge-secret-key", "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }),
      })
    ).json()
    assert.equal(nativeGem.candidates[0].content.parts[0].text, "gemini-ok")

    // 7. Error handling & CORS
    const badJson = await globalThis.fetch(`${gw.baseUrl}/v1/responses`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: "{bad",
    })
    assert.equal(badJson.status, 400)

    const nonObjJson = await globalThis.fetch(`${gw.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: "[]",
    })
    assert.equal(nonObjJson.status, 400)

    const notFound = await globalThis.fetch(`${gw.baseUrl}/v1/unknown`, { headers: authHeader })
    assert.equal(notFound.status, 404)

    const cors = await globalThis.fetch(`${gw.baseUrl}/v1/models`, { method: "OPTIONS" })
    assert.equal(cors.status, 204)
    assert.equal(cors.headers.get("access-control-allow-origin"), "*")
  } finally {
    await gw.close()
    clearFetchImpl()
  }
})
