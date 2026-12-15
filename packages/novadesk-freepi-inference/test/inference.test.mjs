import test from "node:test"
import assert from "node:assert/strict"

import { FreePiInferencePlugin, _internal } from "../index.mjs"
import { BASE, authHeaders, isValidKeyShape } from "../lib/upstream.mjs"
import { DEFAULT_LIMIT, FALLBACK_MODEL_IDS, MODEL_CAPS, parseModelsList } from "../lib/catalog.mjs"
import { withUpstreamRetries } from "../lib/retry.mjs"

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

function mockFetch(routes = []) {
  const calls = []
  const fn = async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, init, headers: Object.fromEntries(new Headers(init?.headers ?? {})) })
    for (const [needle, handler] of routes) if (u.includes(needle)) return handler(u, init)
    return json({ error: { message: "no route" } }, 404)
  }
  fn.calls = calls
  return fn
}

async function withFetch(routes, run) {
  const f = mockFetch(routes)
  const saved = globalThis.fetch
  globalThis.fetch = f
  try {
    return await run(f)
  } finally {
    globalThis.fetch = saved
  }
}

const MODELS_BODY = {
  object: "list",
  data: [
    { id: "deepseek-v4.1-flash", object: "model", created: 1724000000, owned_by: "freepi" },
    { id: "particle-2", object: "model", created: 1724000000, owned_by: "freepi" },
    { nope: true },
  ],
}

test("authHeaders: bearer + client marker, omits authorization when keyless", () => {
  const anon = authHeaders(null)
  assert.ok(!("authorization" in anon))
  assert.equal(anon["content-type"], "application/json")
  assert.equal(anon["x-freepi-client"], "novadesk-inference")
  const authed = authHeaders("fpk_123")
  assert.equal(authed.authorization, "Bearer fpk_123")
})

test("isValidKeyShape: rejects empty strings, accepts the rest (format unknown)", () => {
  assert.equal(isValidKeyShape(null), false)
  assert.equal(isValidKeyShape(""), false)
  assert.equal(isValidKeyShape("   "), false)
  assert.equal(isValidKeyShape("short"), true) // format unknown: server judges
  assert.equal(isValidKeyShape("fpk_a_much_longer_value"), true)
})

test("parseModelsList: OpenAI shape to {id,name}, unknown ids pass through, malformed yields empty", () => {
  const list = parseModelsList(MODELS_BODY)
  assert.equal(list.length, 2)
  assert.deepEqual(list[0], { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" })
  assert.deepEqual(list[1], { id: "particle-2", name: "particle-2" }) // unknown id: raw id as name
  assert.deepEqual(parseModelsList(null), [])
  assert.deepEqual(parseModelsList({}), [])
  assert.deepEqual(parseModelsList({ data: "nope" }), [])
})

test("staticModels: one entry per fallback id, CLI-real limits, caps from the table", () => {
  const models = _internal.staticModels()
  assert.equal(Object.keys(models).length, FALLBACK_MODEL_IDS.length)
  const ds = models["deepseek-v4.1-flash"]
  assert.deepEqual(ds.limit, DEFAULT_LIMIT)
  assert.equal(ds.limit.context, 250_000)
  assert.equal(ds.limit.output, 32_768)
  assert.equal(ds.name, "DeepSeek V4.1 Flash")
  assert.equal(ds.tool_call, true)
  assert.equal(ds.reasoning, true) // MODEL_CAPS entry
  assert.equal(ds.attachment, true)
  assert.deepEqual(ds.variants, {
    low: { reasoningEffort: "low" },
    medium: { reasoningEffort: "medium" },
    high: { reasoningEffort: "high" },
  })
  assert.equal(ds.cost.input, 0)
  // unknown ids (not in MODEL_CAPS) stay conservative
  const unknown = _internal.modelMeta("never-seen-id")
  assert.equal(unknown.reasoning, false)
  assert.equal(unknown.attachment, false)
  assert.equal(unknown.variants, undefined)
  assert.deepEqual(unknown.modalities, { input: ["text"], output: ["text"] })
})

test("config hook declares freepi-inference without clobbering user config", async () => {
  const hooks = await FreePiInferencePlugin({})
  const cfg = { provider: { existing: { name: "Keep" } } }
  await hooks.config(cfg)
  assert.equal(cfg.provider.existing.name, "Keep")
  const p = cfg.provider["freepi-inference"]
  assert.equal(p.name, "FreePi Inference")
  assert.equal(p.npm, "@ai-sdk/openai-compatible")
  assert.equal(p.api, `${BASE}/v1`)
  assert.equal(Object.keys(p.models).length, FALLBACK_MODEL_IDS.length)
})

test("api method: no authorize, instructions point at the dashboard", async () => {
  const hooks = await FreePiInferencePlugin({})
  const m = hooks.auth.methods[0]
  assert.equal(m.type, "api")
  assert.match(m.instructions, /dashboard\/api/)
})

test("loader.fetch (api): injects bearer, keeps caller's content-type", async () => {
  await withFetch([["/v1/chat/completions", () => json({ ok: true })]], async (f) => {
    const hooks = await FreePiInferencePlugin({})
    const { fetch: wrapped } = await hooks.auth.loader(async () => ({ type: "api", key: "fpk_k" }))
    const res = await wrapped(`${BASE}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [] }),
    })
    assert.equal(res.status, 200)
    const chat = f.calls.find((c) => c.url.includes("/v1/chat/completions"))
    assert.equal(chat.headers.authorization, "Bearer fpk_k")
    assert.equal(chat.headers["content-type"], "application/json")
    assert.equal(chat.headers["x-freepi-client"], "novadesk-inference")
    assert.equal(chat.init.body, JSON.stringify({ model: "deepseek-v4.1-flash", messages: [] }))
  })
})

test("loader.fetch (oauth-shaped auth): falls back to access for the bearer", async () => {
  await withFetch([["/v1/chat/completions", () => json({ ok: true })]], async (f) => {
    const hooks = await FreePiInferencePlugin({})
    const { fetch: wrapped } = await hooks.auth.loader(async () => ({ type: "oauth", access: "tok" }))
    await wrapped(`${BASE}/v1/chat/completions`, { method: "POST", body: "{}" })
    const chat = f.calls.find((c) => c.url.includes("/v1/chat/completions"))
    assert.equal(chat.headers.authorization, "Bearer tok")
  })
})

test("loader.fetch (options.direct): requests bypass the proxy chain", async () => {
  await withFetch([["/v1/chat/completions", () => json({ ok: true })]], async (f) => {
    const hooks = await FreePiInferencePlugin({ novadesk: { options: { direct: true } } })
    const { fetch: wrapped } = await hooks.auth.loader(async () => ({ type: "api", key: "k" }))
    await wrapped(`${BASE}/v1/chat/completions`, { method: "POST", body: "{}" })
    const chat = f.calls.find((c) => c.url.includes("/v1/chat/completions"))
    assert.equal(chat.init.proxy, false)
  })
})

test("usage (api): 200 lists models as an aside; 401 flags re-login; bad shape errors early", async () => {
  await withFetch([["/v1/models", () => json(MODELS_BODY)]], async () => {
    const hooks = await FreePiInferencePlugin({})
    const u = await hooks.auth.usage(async () => ({ type: "api", key: "fpk_k" }))
    assert.equal(u.plan, "Free")
    assert.equal(u.error, undefined)
    assert.equal(u.windows.length, 1)
    assert.equal(u.windows[0].aside, true)
    assert.match(u.windows[0].display, /2 个/)
  })
  await withFetch([["/v1/models", () => json({ error: { message: "Invalid API key" } }, 401)]], async () => {
    const hooks = await FreePiInferencePlugin({})
    const u = await hooks.auth.usage(async () => ({ type: "api", key: "fpk_dead" }))
    assert.match(u.error, /无效或已被吊销/)
    assert.equal(u.windows.length, 0)
  })
  await withFetch([], async () => {
    const hooks = await FreePiInferencePlugin({})
    const u = await hooks.auth.usage(async () => ({ type: "api", key: "fpk_k" }))
    assert.equal(u.plan, "Free") // network failure: no error, no windows
    assert.equal(u.windows.length, 0)
  })
  await withFetch([], async () => {
    const hooks = await FreePiInferencePlugin({})
    const u = await hooks.auth.usage(async () => ({ type: "api", key: "" }))
    assert.match(u.error, /未配置 API key/)
  })
})

test("provider.models: live list spreads the base model with per-model caps; failure keeps novadesk's list", async () => {
  // novadesk-built models carry an api object; each entry must keep its own api.id
  const withApi = Object.fromEntries(
    Object.entries(_internal.staticModels()).map(([id, m]) => [
      id,
      { ...m, api: { id, url: `${BASE}/v1`, npm: "@ai-sdk/openai-compatible" } },
    ]),
  )
  await withFetch([["/v1/models", () => json(MODELS_BODY)]], async () => {
    const hooks = await FreePiInferencePlugin({})
    const out = await hooks.provider.models({ models: withApi }, { auth: { type: "api", key: "fpk_k" } })
    assert.equal(out["deepseek-v4.1-flash"].name, "DeepSeek V4.1 Flash")
    assert.equal(out["deepseek-v4.1-flash"].api.id, "deepseek-v4.1-flash") // not the base model's
    assert.equal(out["deepseek-v4.1-flash"].limit.context, 250_000)
    assert.equal(out["deepseek-v4.1-flash"].tool_call, true)
    // live ids outside the caps table stay conservative even when the base has images
    assert.equal(out["particle-2"].attachment, false)
    assert.equal(out["particle-2"].reasoning, false)
    assert.equal(out["particle-2"].limit.context, 250_000) // limit still applies
    assert.equal(out["particle-2"].cost.input, 0)
  })
  await withFetch([], async () => {
    const hooks = await FreePiInferencePlugin({})
    const keep = { models: { a: { id: "a" } } }
    const out = await hooks.provider.models(keep, { auth: { type: "api", key: "fpk_k" } })
    assert.equal(out, keep.models)
  })
  await withFetch([["/v1/models", () => { throw new Error("down") }]], async () => {
    const hooks = await FreePiInferencePlugin({})
    const keep = { models: { a: { id: "a" } } }
    const out = await hooks.provider.models(keep, { auth: { type: "api", key: "fpk_k" } })
    assert.equal(out, keep.models)
  })
})

test("withUpstreamRetries: passes success and account-state errors through untouched", async () => {
  const ok = new Response("{}", { status: 200 })
  assert.equal(await withUpstreamRetries(async () => ok), ok)
  const auth = json({ error: { code: "unauthorized" } }, 401) // key state, never retried
  assert.equal(await withUpstreamRetries(async () => auth), auth)
  const forbidden = json({ error: { code: "forbidden" } }, 403)
  assert.equal(await withUpstreamRetries(async () => forbidden), forbidden)
  let throws = 0
  await assert.rejects(
    withUpstreamRetries(async () => {
      throws++
      throw new Error("down")
    }),
    /down/,
  )
  assert.equal(throws, 2) // one transport retry, then surface
})

test("withUpstreamRetries: 429 and 5xx retry in place, bounded", async () => {
  let n = 0
  const ok = await withUpstreamRetries(
    async () => (++n < 3 ? json({ error: { code: "rate_limited" } }, 429) : json({ ok: true })),
    { sleepImpl: () => {} },
  )
  assert.equal(ok.status, 200)
  assert.equal(n, 3)
  let calls = 0
  const exhausted = await withUpstreamRetries(
    async () => (++calls, json({ error: { code: "server" } }, 500)),
    { sleepImpl: () => {} },
  )
  assert.equal(exhausted.status, 500)
  assert.equal(calls, 3)
})
