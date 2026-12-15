import test from "node:test"
import assert from "node:assert/strict"
import { clearFetchImpl, setFetchImpl } from "../lib/http.mjs"
import { CREDITS_SCALE, LICENSE_CATALOG, fetchAuthStatus, lookupLicense, toNovaDeskUsage, usageHook } from "../lib/usage.mjs"
import {
  VENDOR_SPECS,
  classifyModel,
  clearModelCache,
  discoverModels,
  isExcludedModelId,
  stripProviderPrefix,
  toNovaDeskModelsMap,
  toOpenAIModelsList,
} from "../lib/models.mjs"

function makeJwt(expOffsetSec) {
  const h = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")
  const p = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSec })).toString("base64url")
  return `${h}.${p}.sig`
}

test("fetchAuthStatus sends paid headers (no X-Forced-License-Free), makes 1 call for paid AIPU, and converts credits correctly", async () => {
  let seenHeaders = null
  let authCalls = 0
  setFetchImpl(async (url, init) => {
    assert.ok(String(url).endsWith("/auth/test"))
    authCalls++
    seenHeaders = init.headers
    return new Response(
      JSON.stringify({
        balanceLeft: 3497782.521,
        balanceUnit: "CREDITS",
        licenseType: "AIPU",
        username: "user@example.com",
        active: true,
      }),
      { status: 200 },
    )
  })

  try {
    const status = await fetchAuthStatus("test-token", { proxy: false })
    assert.equal(authCalls, 1)
    assert.equal(seenHeaders["X-Accept-Release-License"], "true")
    assert.equal(seenHeaders["X-Accept-EAP-License"], "true")
    assert.equal(seenHeaders["X-Keep-Path"], "true")
    assert.equal(seenHeaders["X-Forced-License-Free"], undefined)

    assert.equal(CREDITS_SCALE, 100_000)
    assert.equal(LICENSE_CATALOG.AIPU.label, "AI Ultimate")
    assert.equal(status.licenseType, "AIPU")
    assert.equal(status.licenseLabel, "AI Ultimate")
    assert.equal(status.fullName, "JetBrains AI Ultimate")
    assert.equal(status.paid, true)
    assert.equal(status.balanceCredits, 34.98)
    assert.equal(status.balanceDisplay, "34.98 credits")

    const usage = toNovaDeskUsage(status)
    assert.equal(usage.plan, "AI Ultimate")
    assert.equal(usage.user, "user@example.com")
    assert.equal(usage.balance, "34.98 credits")
    assert.equal(usage.error, "")
    assert.deepEqual(usage.windows, [
      {
        name: "AI Ultimate 余额",
        balance: 34.98,
        unit: "credits",
        display: "34.98 credits",
      },
    ])
  } finally {
    clearFetchImpl()
  }
})

test("lookupLicense maps AIE to AI Enterprise (paid) and fetchAuthStatus falls back to free-tier probe", async () => {
  const aie = lookupLicense("AIE")
  assert.equal(aie.code, "AIE")
  assert.equal(aie.label, "AI Enterprise")
  assert.equal(aie.fullName, "JetBrains AI Enterprise")
  assert.equal(aie.paid, true)

  const seenCalls = []
  setFetchImpl(async (url, init) => {
    assert.ok(String(url).endsWith("/auth/test"))
    seenCalls.push(init.headers)
    if (seenCalls.length === 1) {
      assert.equal(init.headers["X-Forced-License-Free"], undefined)
      return new Response(
        JSON.stringify({
          balanceLeft: 0,
          balanceUnit: "CREDITS",
          licenseType: "NONE",
          active: false,
          username: "free@example.com",
        }),
        { status: 200 },
      )
    }
    assert.equal(init.headers["X-Forced-License-Free"], "2")
    assert.equal(init.headers["X-LLM-Model"], "openai")
    assert.equal(init.headers["X-Accept-Release-License"], "false")
    assert.equal(init.headers["X-Accept-EAP-License"], "false")
    return new Response(
      JSON.stringify({
        balanceLeft: 0,
        balanceUnit: "CREDITS",
        licenseType: "GZL",
        active: true,
      }),
      { status: 200 },
    )
  })

  try {
    const status = await fetchAuthStatus("free-token", { proxy: false })
    assert.equal(seenCalls.length, 2)
    assert.equal(status.active, true)
    assert.equal(status.licenseType, "GZL")
    assert.equal(status.licenseLabel, "Grazie Lite")
    assert.equal(status.paid, false)
    assert.equal(status.username, "free@example.com")

    const usage = toNovaDeskUsage(status)
    assert.deepEqual(usage, {
      plan: "Grazie Lite",
      user: "free@example.com",
      balance: "Free tier (junie-lite)",
      windows: [],
      error: "",
    })
  } finally {
    clearFetchImpl()
  }
})

test("usageHook refreshes on 401 and returns expired flag when refresh fails", async () => {
  let authTestCalls = 0
  const freshToken = makeJwt(3600)

  setFetchImpl(async (url, init) => {
    if (String(url).includes("/oauth2/token")) {
      return new Response(JSON.stringify({ id_token: freshToken, expires_in: 3600 }), { status: 200 })
    }
    authTestCalls++
    if (authTestCalls === 1) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })
    }
    assert.equal(init.headers.Authorization, `Bearer ${freshToken}`)
    return new Response(
      JSON.stringify({ balanceLeft: 500000, balanceUnit: "CREDITS", licenseType: "AIP", active: true }),
      { status: 200 },
    )
  })

  try {
    const res = await usageHook(
      async () => ({ type: "oauth", access: makeJwt(3600), refresh: "rt-1", accountId: "user@example.com" }),
      { proxy: false },
    )
    assert.equal(authTestCalls, 2)
    assert.equal(res.plan, "AI Pro")
    assert.equal(res.balance, "5.00 credits")
    assert.equal(res.user, "user@example.com")
  } finally {
    clearFetchImpl()
  }

  // Unauthenticated case
  const empty = await usageHook(async () => null)
  assert.ok(empty.error.includes("尚未登录"))
  assert.deepEqual(empty.windows, [])
})

test("discoverModels fetches 4 vendors in parallel, filters non-chat models, caches, and falls back on outage", async () => {
  clearModelCache()
  const requested = []

  setFetchImpl(async (url, init) => {
    const llm = init.headers["X-LLM-Model"]
    requested.push({ url: String(url), llm, headers: init.headers })

    if (llm === "openai") {
      return new Response(
        JSON.stringify({
          data: [
            { id: "gpt-6.1-terra" },
            { id: "text-embedding-3-large" },
            { id: "whisper-1" },
            { id: "gpt-4o-transcribe" },
            { id: "tts-1" },
            { id: "dall-e-3" },
            { id: "gpt-image-1" },
            { id: "sora-2" },
          ],
        }),
        { status: 200 },
      )
    }
    if (llm === "anthropic") {
      assert.equal(init.headers["anthropic-version"], "2023-06-01")
      return new Response(JSON.stringify({ data: [{ id: "claude-opus-5-5" }, { id: "claude-haiku-5-5" }] }), { status: 200 })
    }
    if (llm === "grok") {
      return new Response(JSON.stringify({ data: [{ id: "grok-4.7" }] }), { status: 200 })
    }
    if (llm === "google") {
      assert.ok(String(url).endsWith("/llm/google/v1/models"))
      return new Response(
        JSON.stringify({
          models: [
            { name: "models/gemini-3.8-flash", displayName: "Gemini 3.8 Flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-embedding-001", supportedGenerationMethods: ["embedContent"] },
          ],
        }),
        { status: 200 },
      )
    }
    return new Response("unexpected", { status: 500 })
  })

  try {
    const list = await discoverModels("tok-1", { proxy: false, includeFree: true })
    assert.equal(requested.length, 4)

    const ids = list.map((m) => m.id)
    assert.deepEqual(ids, ["claude-opus-5-5", "claude-haiku-5-5", "gpt-6.1-terra", "gemini-3.8-flash", "grok-4.7", "junie-lite"])
    assert.equal(isExcludedModelId("text-embedding-3-large"), true)
    assert.equal(isExcludedModelId("gpt-6.1-terra"), false)

    // Cached call makes zero extra HTTP requests
    const cached = await discoverModels("tok-1", { proxy: false, includeFree: true })
    assert.equal(requested.length, 4)
    assert.equal(cached.length, list.length)

    // NovaDesk map schema verification
    const map = toNovaDeskModelsMap(list)
    assert.equal(map["claude-opus-5-5"].provider.npm, "@ai-sdk/anthropic")
    assert.equal(map["gpt-6.1-terra"].provider.npm, "@ai-sdk/openai")
    assert.deepEqual(map["gpt-6.1-terra"].also, ["@ai-sdk/openai-compatible"])
    assert.equal(map["gemini-3.8-flash"].provider.npm, "@ai-sdk/google")
    assert.equal(map["gemini-3.8-flash"].provider.api, VENDOR_SPECS.google.novadeskApi)
    assert.equal(map["grok-4.7"].provider.npm, "@ai-sdk/openai")
    assert.equal(map["junie-lite"].free, true)
    assert.equal(map["junie-lite"].capabilities.input.image, true)

    // OpenAI list schema verification
    const oaiList = toOpenAIModelsList(list)
    assert.equal(oaiList.object, "list")
    assert.equal(oaiList.data.length, 6)
    assert.equal(oaiList.data.find((x) => x.id === "junie-lite").free, true)
  } finally {
    clearFetchImpl()
  }

  // Fallback when all 4 endpoints fail
  clearModelCache()
  setFetchImpl(async () => new Response("down", { status: 503 }))
  try {
    const fallback = await discoverModels("tok-1", { proxy: false, force: true })
    assert.ok(fallback.length >= 10)
    assert.ok(fallback.some((m) => m.id === "junie-lite" && m.free))
    assert.ok(fallback.some((m) => m.vendor === "anthropic"))
    assert.ok(fallback.some((m) => m.vendor === "google"))
    assert.ok(fallback.some((m) => m.vendor === "grok"))
  } finally {
    clearFetchImpl()
  }
})

test("stripProviderPrefix and classifyModel route all 5 vendor specs", () => {
  assert.equal(stripProviderPrefix("junie/claude-sonnet-5-5"), "claude-sonnet-5-5")
  assert.equal(classifyModel("junie/claude-sonnet-5-5").vendor, "anthropic")
  assert.equal(classifyModel("junie/gpt-6.1-terra").vendor, "openai")
  assert.equal(classifyModel("junie/gemini-3.8-flash").vendor, "google")
  assert.equal(classifyModel("junie/grok-4.7").vendor, "grok")

  const gptSol1m = classifyModel("junie/gpt-6.2-sol[1m]")
  assert.equal(gptSol1m.id, "gpt-6.2-sol")
  assert.equal(gptSol1m.wireModel, "gpt-6.2-sol")
  assert.equal(gptSol1m.vendor, "openai")

  const fable1m = classifyModel("junie/claude-fable-5-2[1m]")
  assert.equal(fable1m.id, "claude-fable-5-2")
  assert.equal(fable1m.vendor, "anthropic")

  const lite = classifyModel("junie/junie-lite")
  assert.equal(lite.vendor, "free")
  assert.equal(lite.wireModel, "gpt-6-luna")
  assert.equal(lite.spec.paid, false)
})

test("discoverModels and toNovaDeskModelsMap resolve hyphenated claude-fable-5-2 and claude-fable-5-1 metadata", async () => {
  clearModelCache()
  setFetchImpl(async (_url, init) => {
    const llm = init.headers["X-LLM-Model"]
    if (llm === "anthropic") {
      return new Response(
        JSON.stringify({ data: [{ id: "claude-fable-5-2" }, { id: "claude-fable-5-1" }] }),
        { status: 200 },
      )
    }
    if (llm === "google") {
      return new Response(JSON.stringify({ models: [] }), { status: 200 })
    }
    return new Response(JSON.stringify({ data: [] }), { status: 200 })
  })

  try {
    const list = await discoverModels("tok-fable", { proxy: false, includeFree: false, force: true })
    const map = toNovaDeskModelsMap(list)

    assert.equal(map["claude-fable-5-2"].name, "Claude Fable 5.2")
    assert.equal(map["claude-fable-5-2"].limit.context, 867000)
    assert.equal(map["claude-fable-5-2"].limit.output, 128000)
    assert.equal(Object.keys(map["claude-fable-5-2"].variants).length, 5)

    assert.equal(map["claude-fable-5-1"].name, "Claude Fable 5.1")
    assert.equal(map["claude-fable-5-1"].limit.context, 867000)
    assert.equal(map["claude-fable-5-1"].limit.output, 128000)
    assert.equal(Object.keys(map["claude-fable-5-1"].variants).length, 5)
  } finally {
    clearFetchImpl()
  }
})
