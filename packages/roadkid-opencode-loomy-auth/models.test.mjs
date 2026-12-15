// The model catalog: parseModels reading the model gateway's /api/v1/models
// answer (the OpenAI {data:[…]} envelope or the bare array), the capability
// bits as the gateway's own catalog maps them, the point rate riding the
// display name's tail and then the record (the field the host's picker
// reads), and the two shapes a model record is spelled in — the config
// hook's fallback table with tool_call's underscore, the models hook's
// ModelInfo with capabilities and the cost's nested cache — with the
// fallback handed back whenever the live list can't be had, its rates and
// free bits on, marked as a fallback after a refused ask.
import "./nonet.mjs"
import { afterEach, beforeEach, test } from "node:test"
import assert from "node:assert/strict"
import { LoomyAuthPlugin, _internal } from "./index.mjs"
import { fakeLoomy, json, pointAt, text } from "./fake.mjs"

let f
let restore
beforeEach(async () => {
  f = await fakeLoomy()
  restore = pointAt(f.origin)
})
afterEach(async () => {
  restore()
  await f.close()
})

test("parseModels reads the {data:[…]} envelope and the bare array alike", () => {
  const row = { id: "m1", name: "M One (x2.5)" }
  assert.deepEqual(_internal.parseModels({ data: [row] }), _internal.parseModels([row]))
  const [one] = _internal.parseModels({ data: [row] })
  assert.deepEqual(one, { id: "m1", name: "M One", rate: "x2.5", free: false, toolcall: true, reasoning: false, vision: false, context: undefined, output: undefined })
  assert.deepEqual(_internal.parseModels({ data: [] }), [])
  assert.deepEqual(_internal.parseModels(undefined), [])
  assert.deepEqual(_internal.parseModels({}), [])
  // a row without an id is dropped; an id is trimmed; a missing name shows the id
  assert.deepEqual(_internal.parseModels([{ name: "no id" }, { id: "  m2  " }]), [
    { id: "m2", name: "m2", rate: undefined, free: false, toolcall: true, reasoning: false, vision: false, context: undefined, output: undefined },
  ])
})

test("the context and output limits read each of the candidate keys", () => {
  const ctx = ["context_length", "context_window", "input_token_limit", "max_input_tokens", "maxInputTokens"] // five
  for (const key of ctx) {
    assert.equal(_internal.parseModels([{ id: "c", [key]: 131072 }])[0].context, 131072, key)
  }
  const out = ["max_output_tokens", "max_completion_tokens", "max_tokens", "maxOutputTokens"] // four
  for (const key of out) {
    assert.equal(_internal.parseModels([{ id: "o", [key]: 8192 }])[0].output, 8192, key)
  }
  // a quoted number reads as the number; a non-numeric or non-positive one as missing
  assert.equal(_internal.parseModels([{ id: "q", context_length: "65536" }])[0].context, 65536)
  assert.equal(_internal.parseModels([{ id: "n", context_length: "big" }])[0].context, undefined)
  assert.equal(_internal.parseModels([{ id: "z", context_length: 0 }])[0].context, undefined)
})

test("toolcall's default is the missing capabilities object alone (B5)", () => {
  assert.equal(_internal.parseModels([{ id: "a" }])[0].toolcall, true) // no capabilities at all: the compatible default
  assert.equal(_internal.parseModels([{ id: "b", capabilities: {} }])[0].toolcall, false) // a present object without the key says no
  assert.equal(_internal.parseModels([{ id: "c", capabilities: { function_calling: true } }])[0].toolcall, true)
  assert.equal(_internal.parseModels([{ id: "d", capabilities: { function_calling: false } }])[0].toolcall, false)
})

test("reasoning is the capabilities' own bit or a spark-x name (B6)", () => {
  assert.equal(_internal.parseModels([{ id: "spark-x" }])[0].reasoning, true)
  assert.equal(_internal.parseModels([{ id: "Spark-X2.5", capabilities: { reasoning: false } }])[0].reasoning, true)
  assert.equal(_internal.parseModels([{ id: "other", capabilities: { reasoning: true } }])[0].reasoning, true)
  assert.equal(_internal.parseModels([{ id: "other" }])[0].reasoning, false)
  assert.equal(_internal.parseModels([{ id: "sparkle-1" }])[0].reasoning, false) // "spark-x" is the name, not a prefix
})

test("vision is the capabilities' own bit or image among the input modalities", () => {
  assert.equal(_internal.parseModels([{ id: "v1", capabilities: { vision: true } }])[0].vision, true)
  assert.equal(_internal.parseModels([{ id: "v2", capabilities: { input_modalities: ["TEXT", "Image"] } }])[0].vision, true)
  assert.equal(_internal.parseModels([{ id: "v3", capabilities: { input_modalities: ["text"] } }])[0].vision, false)
  assert.equal(_internal.parseModels([{ id: "v4" }])[0].vision, false)
})

test("the point rate rides the display name's tail, ASCII or full-width; other tails are no rate", () => {
  assert.deepEqual(_internal.splitRateSuffix("DeepSeek V4 Flash 0731 (x3.0)"), { name: "DeepSeek V4 Flash 0731", rate: "x3.0" })
  assert.deepEqual(_internal.splitRateSuffix("GLM 5.3 Flash(x0.8)"), { name: "GLM 5.3 Flash", rate: "x0.8" })
  assert.deepEqual(_internal.splitRateSuffix("Spark X2.5（x0.1）"), { name: "Spark X2.5", rate: "x0.1" })
  assert.deepEqual(_internal.splitRateSuffix("Model (X2)"), { name: "Model", rate: "x2" }) // a capital X counts
  assert.deepEqual(_internal.splitRateSuffix("Model（限时免费）"), { name: "Model（限时免费）", rate: undefined }) // not a rate: stays in the name
  assert.deepEqual(_internal.splitRateSuffix("(x9)"), { name: "(x9)", rate: "x9" }) // the rate is taken, the name keeps itself whole: no empty display names
  assert.deepEqual(_internal.splitRateSuffix(""), { name: "", rate: undefined })
  // through parseModels the split lands in the record, out of the name
  const [m] = _internal.parseModels([{ id: "d", name: "DeepSeek V4 Flash 0731 (x3.0)" }])
  assert.equal(m.name, "DeepSeek V4 Flash 0731")
  assert.equal(m.rate, "x3.0")
})

test("the config hook's fallback table is the tool_call shape (F3), with the efforts the vendor docs name (F4)", async () => {
  const hooks = await LoomyAuthPlugin({ client: {} })
  const config = {}
  await hooks.config(config)
  const p = config.provider.loomy
  assert.equal(p.name, "Loomy")
  assert.equal(p.npm, "@ai-sdk/openai-compatible")
  assert.equal(p.api, f.origin + "/api/v1")
  assert.equal(Object.keys(p.models).length, _internal.FALLBACK_MODELS.length) // the web plane's seven
  const spark = p.models["spark-x2.6"]
  assert.equal(spark.id, "spark-x2.6")
  assert.equal(spark.name, "Spark-X2.6 正式版(限时免费)")
  assert.equal(spark.tool_call, true) // the underscore spelling this table reads
  assert.ok(!("toolcall" in spark) && !("capabilities" in spark), "no ModelInfo keys in the config shape")
  assert.equal(spark.reasoning, true)
  assert.equal(spark.free, true) // the snapshot's own free declaration rides through
  assert.equal(spark.attachment, false)
  assert.deepEqual(spark.modalities, { input: ["text"], output: ["text"] })
  assert.deepEqual(spark.limit, { context: 1048576, output: 131072 })
  assert.deepEqual(spark.cost, { input: 0, output: 0 })
  // spark carries its vendor card's three gears, not the gateway's five-level
  // stamp: none / low / high, in the table's order, key and body both
  assert.deepEqual(spark.variants, {
    none: { reasoningEffort: "none" },
    low: { reasoningEffort: "low" },
    high: { reasoningEffort: "high" },
  })
  // the DeepSeek pair carries the vendor guide's low / high / max, the
  // desktop picker's measured menu confirming it; the gateway's five-level
  // stamp the snapshot also carries is no match for either witness
  const picked = {
    low: { reasoningEffort: "low" },
    high: { reasoningEffort: "high" },
    max: { reasoningEffort: "max" },
  }
  for (const id of ["DeepSeek-V4.1-Flash", "deepseek-v4-flash-1017"]) {
    assert.deepEqual(p.models[id].variants, picked, id)
    assert.deepEqual(Object.keys(p.models[id].variants), ["low", "high", "max"], id)
  }
  // the rest of the thinking rows follow their own vendor card, none of them
  // the gateway's five: GLM shares the DeepSeek menu, qwen has no high, MiMo
  // has no effort gears at all (thinking.type's switch is not a menu)
  assert.deepEqual(p.models["GLM-5.3-Flash"].variants, picked)
  assert.deepEqual(p.models["qwen3.8-flash"].variants, {
    low: { reasoningEffort: "low" },
    medium: { reasoningEffort: "medium" },
    xhigh: { reasoningEffort: "xhigh" },
  })
  assert.deepEqual(p.models["mimo-v2.5"].variants, {})
  // auto declares nothing and keeps the fixed three as the fallback, and a
  // second run clobbers nothing
  const d1017 = p.models["deepseek-v4-flash-1017"]
  assert.equal(d1017.attachment, true) // the day's row declares image input: the snapshot carries it
  assert.deepEqual(d1017.modalities, { input: ["text", "image"], output: ["text"] })
  assert.deepEqual(p.models.auto.variants, {
    low: { reasoningEffort: "low" },
    medium: { reasoningEffort: "medium" },
    high: { reasoningEffort: "high" },
  })
  p.name = "Mine"
  await hooks.config(config)
  assert.equal(config.provider.loomy.name, "Mine")
})

test("the models hook answers the ModelInfo shape off the live list (F3/F4)", async () => {
  f.route("GET /api/v1/models", () =>
    json({
      data: [
        {
          id: "GLM-5.3-Flash",
          name: "GLM 5.3 Flash(x0.8)",
          context_length: 131072,
          max_output_tokens: 8192,
          capabilities: { function_calling: true },
          // the live row still declares the gateway's five-level stamp; the
          // curated table names this id and wins — the uppercase spelling
          // still hits, the lookup lowercases first
          reasoning_efforts: ["xhigh", "high", "medium", "low", "none"],
        },
        // a second table hit, with the DeepSeek five-level declaration that
        // the vendor guide and the desktop picker both override
        {
          id: "DeepSeek-V4.1-Flash",
          name: "DeepSeek V4.1 Flash(x2.0)",
          capabilities: { function_calling: true, reasoning: true },
          reasoning_efforts: ["none", "low", "medium", "high", "xhigh"],
        },
        // the gateway's own alias, as the live list measured it: the row
        // declares image input in both spellings, and its record's
        // capabilities.input.image mapping is the regression this shape
        // exists for — novadesk's badge reads that key alone
        {
          id: "deepseek-v4-flash-1017",
          name: "DeepSeek V4.1 Flash 1017(x2.0)",
          context_length: 1048576,
          max_output_tokens: 384000,
          capabilities: { reasoning: true, vision: true, function_calling: true, input_modalities: ["text", "image"] },
        },
        // a row that declares nothing falls back to the fixed three
        { id: "plain-one", name: "Plain One", capabilities: { function_calling: true } },
      ],
    })
  )
  const hooks = await LoomyAuthPlugin({ client: {} })
  const fallback = { keep: "me" }
  const out = await hooks.provider.models({ id: "loomy", models: fallback }, { auth: { access: "tok" } })
  assert.equal(Object.keys(out).length, 4)
  const m = out["GLM-5.3-Flash"]
  assert.equal(m.id, "GLM-5.3-Flash")
  assert.equal(m.providerID, "loomy")
  assert.equal(m.name, "GLM 5.3 Flash") // the rate is out of the name
  assert.equal(m.rate, "x0.8") // and on the record, where the host's picker reads it
  assert.deepEqual(m.api, { id: "GLM-5.3-Flash", url: f.origin + "/api/v1/chat/completions", npm: "@ai-sdk/openai-compatible" })
  assert.deepEqual(m.capabilities, { toolcall: true, reasoning: false, attachment: false, input: { text: true, image: false }, output: { text: true } }) // no underscore here
  assert.deepEqual(m.cost, { input: 0, output: 0, cache: { read: 0, write: 0 } }) // the cache keys nested
  assert.deepEqual(m.limit, { context: 131072, output: 8192 })
  const picked = {
    low: { reasoningEffort: "low" },
    high: { reasoningEffort: "high" },
    max: { reasoningEffort: "max" },
  }
  assert.deepEqual(m.variants, picked) // the table's menu beats the declared five
  assert.deepEqual(Object.keys(m.variants), ["low", "high", "max"]) // the table's order, not the row's
  assert.deepEqual(out["plain-one"].variants, {
    low: { reasoningEffort: "low" },
    medium: { reasoningEffort: "medium" },
    high: { reasoningEffort: "high" },
  }) // no declaration: the fixed fallback
  // the DeepSeek id is the other table hit: the uppercase live spelling still
  // finds its row, and the declared five lose to the vendor's three
  assert.deepEqual(out["DeepSeek-V4.1-Flash"].variants, picked)
  assert.deepEqual(Object.keys(out["DeepSeek-V4.1-Flash"].variants), ["low", "high", "max"])
  // the bits ride three ways: nested for OpenCode v1, flat in models.dev's
  // spelling for novadesk's picker — the host passes a models hook's records
  // through verbatim, and novadesk reads attachment and modalities flat — and
  // the capabilities.input mapping, whose imageSaid overrides the host's
  // id-catalog fallback instead of leaning on it
  assert.equal(m.tool_call, true)
  assert.equal(m.reasoning, false)
  assert.equal(m.attachment, false)
  assert.deepEqual(m.modalities, { input: ["text"], output: ["text"] })
  // the regression: the 1017 alias' live row declares image input, and its
  // record carries the boolean mapping the badge reads, so imageSaid is
  // said — the host's own models.dev catalog knows no such id and would
  // have answered false off the id alone
  assert.deepEqual(out["deepseek-v4-flash-1017"].capabilities.input, { text: true, image: true })
  assert.ok(!("free" in m), "no free bit: the row isn't free")
  // the ask went out with the session's two headers and no signature
  const r = f.seen.find((x) => x.path === "/api/v1/models")
  assert.equal(r.headers.token, "tok")
  assert.equal(r.headers.authorization, "Bearer tok")
  assert.ok(!r.headers["content-md5"], "the account plane's signature never reaches the gateway")
})

// the host spells the config table into its own records field by field, and
// the rate and the free bit are not fields it keeps — what the models hook
// is handed is the table without them
const hostShaped = async () => {
  const hooks = await LoomyAuthPlugin({ client: {} })
  const config = {}
  await hooks.config(config)
  const table = Object.fromEntries(
    Object.entries(config.provider.loomy.models).map(([key, m]) => {
      const { rate, free, ...rest } = m
      return [key, rest]
    }),
  )
  return { hooks, table }
}

test("the fallback comes back with the snapshot's rate and free bits on", async () => {
  const { hooks, table } = await hostShaped()
  const out = await hooks.provider.models({ id: "loomy", models: table }, { auth: {} })
  assert.deepEqual(out["GLM-5.3-Flash"], { ...table["GLM-5.3-Flash"], rate: "x0.8" }) // the record with the rate back on, nothing else moved
  assert.equal(out["spark-x2.6"].rate, "x0.0")
  assert.equal(out["spark-x2.6"].free, true) // the free bit the round-trip took, back on
  assert.equal(out["auto"].rate, undefined) // no declaration, none invented
  assert.equal("free" in out["auto"], false)
  assert.ok(!(Symbol.for("novadesk.fellBack") in out)) // no session is no refused ask
  assert.equal("rate" in table["GLM-5.3-Flash"], false) // the table handed in keeps itself to itself
  // a row the snapshot doesn't know passes untouched
  const mine = { ...table, "mine-custom": { id: "mine-custom", name: "Mine" } }
  const out2 = await hooks.provider.models({ id: "loomy", models: mine }, { auth: {} })
  assert.deepEqual(out2["mine-custom"], { id: "mine-custom", name: "Mine" })
})

test("an empty live list answers the rates unmarked; a failed ask marks the table it hands back", async () => {
  const { hooks, table } = await hostShaped()
  f.route("GET /api/v1/models", () => json({ data: [] })) // an ok answer that said nothing: no models are invented
  const empty = await hooks.provider.models({ id: "loomy", models: table }, { auth: { access: "tok" } })
  assert.equal(empty["GLM-5.3-Flash"].rate, "x0.8")
  assert.ok(!(Symbol.for("novadesk.fellBack") in empty))
  f.route("GET /api/v1/models", () => json({ boom: true }, 500)) // HTTP-level failure
  const refused = await hooks.provider.models({ id: "loomy", models: table }, { auth: { access: "tok" } })
  assert.equal(refused[Symbol.for("novadesk.fellBack")], true) // the editor says the list is the plugin's defaults
  assert.equal(refused["GLM-5.3-Flash"].rate, "x0.8")
  f.route("GET /api/v1/models", () => text("not json")) // unparseable: a refused ask too
  const garbage = await hooks.provider.models({ id: "loomy", models: table }, { auth: { access: "tok" } })
  assert.equal(garbage[Symbol.for("novadesk.fellBack")], true)
  assert.equal(f.seen.length, 3)
})

test("no session asks nothing and answers the table it was given", async () => {
  const { hooks, table } = await hostShaped()
  const out = await hooks.provider.models({ id: "loomy", models: table }, { auth: {} })
  assert.equal(out["GLM-5.3-Flash"].rate, "x0.8")
  assert.equal(f.seen.length, 0)
})

test("a dead session is passed on, not papered over with the fallback", async () => {
  f.route("GET /api/v1/models", () => json({}, 401))
  const hooks = await LoomyAuthPlugin({ client: {} })
  await assert.rejects(hooks.provider.models({ id: "loomy", models: {} }, { auth: { access: "tok" } }), (e) => e.signIn === "expired")
})

test("free is the upstream's own declaration, nothing inferred", () => {
  const rows = [
    { id: "spark-free", name: "Spark-X2.6 正式版(限时免费)(x0.0)" }, // the words, and a zero rate
    { id: "spark-zero", name: "Thing （x0.0）" }, // the zero rate alone
    { id: "paid", name: "Paid (x0.8)" }, // a real rate is never free
    { id: "unrated", name: "Plain One" }, // no declaration at all is not free either
  ]
  const by = Object.fromEntries(_internal.parseModels(rows).map((m) => [m.id, m.free]))
  assert.deepEqual(by, { "spark-free": true, "spark-zero": true, paid: false, unrated: false })
})

test("a row that isn't a chat model is no choice to offer", () => {
  const rows = [
    { id: "chat-one", type: "chat", name: "One" },
    { id: "image-one", type: "image", name: "Drawer" }, // selecting it is selecting a failure
    { id: "no-type", name: "Typeless" }, // the answer has also shipped rows with no type at all
  ]
  assert.deepEqual(
    _internal.parseModels(rows).map((m) => m.id),
    ["chat-one", "no-type"]
  )
})

test("a row that ships no type still reads as a drawer by its id or name", () => {
  const rows = [
    { id: "qwen-image-4.0", name: "Qwen Image 4.0" }, // the id says it alone
    { id: "Hy-Image-4-preview", name: "Hy image 4 preview" }, // both say it
    { id: "seedless-pro", name: "Doubao Seedream 6" }, // the name alone says it
    { id: "chat-two", name: "Chat Two" }, // a typeless chat row stays
    { id: "flash-three", type: "chat", name: "Flash Three" }, // a typed chat row stays
  ]
  assert.deepEqual(
    _internal.parseModels(rows).map((m) => m.id),
    ["chat-two", "flash-three"]
  )
  // the same words the host's own image-model catalog reads, so the plugin
  // never disagrees with the host about what draws
  for (const word of _internal.IMAGE_WORDS) {
    assert.equal(_internal.parseModels([{ id: `x-${word}-9`, name: "Whatever" }]).length, 0, word)
  }
})

test("the roster's generators ride beside the chat list, each only while the live answer names it", () => {
  const row = (id, name) => ({
    id,
    name,
    type: "image",
    context_length: 100000,
    max_output_tokens: 131072,
    capabilities: { reasoning: false, vision: true, function_calling: false, input_modalities: ["text", "image"], output_modalities: ["image"] },
  })
  const live = { data: [row("Hy-Image-3.5-preview", "Hy image 3.5 preview"), row("qwen-image-3.0-pro", "qwen image 3.0 pro")] }
  const out = _internal.imageModelsOf(live)
  // the named ones only, the case of the answer's own id kept for the asks
  assert.deepEqual(out.map((m) => m.id), ["Hy-Image-3.5-preview", "qwen-image-3.0-pro"])
  const hy = out[0]
  assert.equal(hy.name, _internal.IMAGE_MODELS[0].name) // the roster's display name
  assert.equal(hy.toolcall, false) // a generator draws: no tools, no thinking, however the row reads
  assert.equal(hy.reasoning, false)
  assert.equal(hy.image, true) // the roster's vouch, which the models hook's api.url branch reads
  assert.equal(hy.vision, true) // the row's own facts ride beside
  assert.equal(hy.context, 100000)
  assert.equal(hy.output, 131072)
  assert.equal(hy.rate, undefined) // a generator names no rate
  // a case-spelled id still counts as named
  assert.deepEqual(_internal.imageModelsOf({ data: [row("HY-IMAGE-3.5-PREVIEW", "whatever")] }).map((m) => m.id), ["HY-IMAGE-3.5-PREVIEW"])
  // an id the answer no longer names is no entry, roster or not
  assert.deepEqual(_internal.imageModelsOf({ data: [row("spark-x2.6", "Spark")] }), [])
  assert.deepEqual(_internal.imageModelsOf(undefined), [])
  // the chat parse keeps the generator rows off, whatever the roster does beside it
  assert.deepEqual(_internal.parseModels(live), [])
})

test("the models hook serves the roster beside the chat models, and the fallback carries none", async () => {
  f.route("GET /api/v1/models", () =>
    json({
      data: [
        {
          id: "GLM-5.3-Flash",
          name: "GLM 5.3 Flash(x0.8)",
          capabilities: { function_calling: true },
          reasoning_efforts: ["none", "low", "medium", "high", "xhigh"],
        },
        {
          id: "doubao-seedream-5-lite",
          name: "Doubao seedream 5 lite",
          type: "image",
          capabilities: { reasoning: false, function_calling: false, input_modalities: ["text", "image"] },
        },
        { id: "mystery-image-9", name: "Mystery image 9", type: "image" }, // the roster doesn't vouch for it
      ],
    })
  )
  const hooks = await LoomyAuthPlugin({ client: {} })
  const out = await hooks.provider.models({ id: "loomy", models: {} }, { auth: { access: "tok" } })
  assert.deepEqual(Object.keys(out).sort(), ["GLM-5.3-Flash", "doubao-seedream-5-lite"]) // the chat model, and the one vouched-for generator the answer names
  // the chat row keeps the chat route and the curated table's three gears
  assert.equal(out["GLM-5.3-Flash"].api.url, f.origin + "/api/v1/chat/completions")
  assert.deepEqual(out["GLM-5.3-Flash"].variants, {
    low: { reasoningEffort: "low" },
    high: { reasoningEffort: "high" },
    max: { reasoningEffort: "max" },
  })
  // a generator goes to the gateway's own image route, and hangs no thinking gears
  assert.equal(out["doubao-seedream-5-lite"].api.url, f.origin + "/api/v1/images/generations")
  assert.deepEqual(out["doubao-seedream-5-lite"].variants, {})
  assert.equal(out["doubao-seedream-5-lite"].capabilities.toolcall, false)
  assert.equal(out["doubao-seedream-5-lite"].rate, undefined)
  // the capability bits ride flat as well, models.dev's spelling — novadesk's
  // picker reads attachment and modalities off the top level of a models
  // hook's record, and the badge is why a vision row reads as one there
  assert.equal(out["doubao-seedream-5-lite"].attachment, true)
  assert.deepEqual(out["doubao-seedream-5-lite"].modalities, { input: ["text", "image"], output: ["text"] })
  assert.equal(out["GLM-5.3-Flash"].attachment, false) // the fixture's row declares no image input
  assert.deepEqual(out["GLM-5.3-Flash"].modalities, { input: ["text"], output: ["text"] })
  assert.equal(out["GLM-5.3-Flash"].tool_call, true)
  // no session: the fallback answers, chat models alone — a gated entry
  // without a live answer would be a dead one
  const { hooks: again, table } = await hostShaped()
  const off = await again.provider.models({ id: "loomy", models: table }, { auth: {} })
  assert.equal("doubao-seedream-5-lite" in off, false)
})

test("a video generator is no chat choice — however the row types itself", () => {
  const rows = [
    { id: "chat-one", type: "chat", name: "One" },
    // the measured shape (2026-11-28): the gateway stamps its seedance rows
    // "chat" — the name is what kicks the row, the type stamp lying
    { id: "seedance-2-0", type: "chat", protocol: "openai_chat", name: "Seedance 2.0" },
    { id: "seedance-pro", type: "video", name: "Seedance Pro" }, // a typed video row says so, when a type is honest
    { id: "no-type", name: "Kling 2.6" }, // a typeless row whose name carries a video word
    { id: "sora-two", name: "Sora Two" }, // by its id alone
  ]
  assert.deepEqual(
    _internal.parseModels(rows).map((m) => m.id),
    ["chat-one"]
  )
  // the video words do the job IMAGE_WORDS does, every one of them: feed
  // each word a fake row and confirm the row is kept off the chat list
  for (const word of _internal.VIDEO_WORDS) {
    assert.equal(_internal.parseModels([{ id: `x-${word}-9`, name: "Whatever" }]).length, 0, word)
  }
  // the image words' own full sweep still holds beside the new condition —
  // each of them still kicks its row, the three-condition filter having
  // changed nothing about that
  for (const word of _internal.IMAGE_WORDS) {
    assert.equal(_internal.parseModels([{ id: `x-${word}-9`, name: "Whatever" }]).length, 0, word)
  }
})

test("the image and video word lists are orthogonal — seedance and seedream are two ByteDance lines", () => {
  // seedance is ByteDance's video line, seedream its image one; the two
  // word lists must never hit each other's rows, or a video model would
  // vanish for image reasons (or an image one for video reasons) and the
  // rosters' own ids would not parse through beside each other
  const videoRow = `${_internal.VIDEO_MODELS.map((m) => `${m.id}\n${m.name}`).join("\n")}`
  assert.equal(_internal.IMAGE_WORDS.some((w) => videoRow.toLowerCase().includes(w)), false)
  assert.equal(_internal.IMAGE_WORDS.some((w) => `doubao-seedance-5-pro\nDoubao Seedance 5 pro`.toLowerCase().includes(w)), false)
  for (const word of ["seedream", "wan2"]) {
    assert.equal(_internal.VIDEO_WORDS.includes(word), false, word)
  }
  assert.equal(_internal.VIDEO_WORDS.some((w) => `doubao-seedream-5-lite\nDoubao Seedream 5 lite`.toLowerCase().includes(w)), false)
  assert.equal(_internal.VIDEO_WORDS.some((w) => `wan2.5-i2v\nWan 2.5 i2v`.toLowerCase().includes(w)), false)
})

test("video among the input modalities is still a chat choice (measured 2026-11-28)", () => {
  // the live GLM row verbatim (2026-11-28) — "video" among the input
  // modalities, ["text"] out — beside a constructed qwen row with the image
  // modality stripped to isolate the question: video input is not video
  // generation, and neither the word lists nor the vision bit read anything
  // into it
  const rows = [
    { id: "GLM-5.3-Flash", name: "GLM 5.3 Flash(x0.8)", type: "chat", capabilities: { vision: true, function_calling: true, input_modalities: ["text", "image", "video"], output_modalities: ["text"] } },
    { id: "qwen3.8-flash", name: "qwen 3.8 flash", capabilities: { input_modalities: ["text", "video"], output_modalities: ["text"] } },
  ]
  const out = _internal.parseModels(rows)
  assert.deepEqual(out.map((m) => m.id), ["GLM-5.3-Flash", "qwen3.8-flash"])
  assert.equal(out[0].vision, true) // the vision bit rides the image modality as before
  assert.equal(out[1].vision, false) // "video" among the inputs is no vision — the read keys on image alone
})

test("the video roster's generators ride beside the chat list, each only while the live answer names it", () => {
  // the measured seedance row, verbatim (2026-11-28): no video type —
  // "chat" — no limits, no efforts; the video nature lives in
  // output_modalities alone
  const row = (id, name) => ({
    id,
    name,
    type: "chat",
    protocol: "openai_chat",
    capabilities: { reasoning: false, vision: true, function_calling: false, streaming: false, system_message: true, input_modalities: ["text", "image", "video", "audio"], output_modalities: ["video"] },
  })
  const live = { data: [row("seedance-2-0-fast", "Seedance 2.0 Fast")] }
  const out = _internal.videoModelsOf(live)
  // the named ones only, the case of the answer's own id kept for the asks
  assert.deepEqual(out.map((m) => m.id), ["seedance-2-0-fast"])
  const v = out[0]
  assert.equal(v.name, _internal.VIDEO_MODELS[0].name) // the roster's display name
  assert.equal(v.toolcall, false) // a generator draws: no tools, no thinking, however the row reads
  assert.equal(v.reasoning, false)
  assert.equal(v.video, true) // the roster's vouch, which providerModelOf's api.url branch reads
  assert.equal(v.vision, true) // the row's own facts ride beside
  assert.equal(v.context, undefined) // the measured rows declare no limits
  assert.equal(v.output, undefined)
  assert.equal(v.rate, undefined) // a generator names no rate
  // the record's provider shape: the video route (assumed, to be measured),
  // the measured outputs projection, the output modality array still
  // ["text"], no thinking gears to offer
  const shaped = _internal.providerModelOf(v, "loomy")
  assert.equal(shaped.api.url, f.origin + "/api/v1/videos/generations")
  assert.deepEqual(shaped.capabilities.output, { text: true, video: true })
  assert.deepEqual(shaped.modalities, { input: ["text", "image"], output: ["text"] })
  assert.deepEqual(shaped.variants, {})
  // a case-spelled id still counts as named
  assert.deepEqual(_internal.videoModelsOf({ data: [row("SEEDANCE-2-0-FAST", "whatever")] }).map((m) => m.id), ["SEEDANCE-2-0-FAST"])
  // an id the answer no longer names is no entry, roster or not
  assert.deepEqual(_internal.videoModelsOf({ data: [row("spark-x2.6", "Spark")] }), [])
  assert.deepEqual(_internal.videoModelsOf(undefined), [])
  // the chat parse keeps the video rows off, whatever the roster does
  // beside it — kicked by the words alone, the rows' own stamp saying "chat"
  assert.deepEqual(_internal.parseModels(live), [])
})

test("the models hook serves the video roster beside the chat models, and the fallback carries none", async () => {
  f.route("GET /api/v1/models", () =>
    json({
      data: [
        // the chat row as the live catalog reads it (2026-11-28): "video"
        // among the input modalities, ["text"] out — still a chat choice
        {
          id: "GLM-5.3-Flash",
          name: "GLM 5.3 Flash(x0.8)",
          type: "chat",
          capabilities: { function_calling: true, input_modalities: ["text", "image", "video", "audio"], output_modalities: ["text"] },
          reasoning_efforts: ["none", "low", "medium", "high", "xhigh"],
        },
        // the measured seedance shape: type:"chat", the video nature in
        // output_modalities alone — the word list is what kicks it
        {
          id: "seedance-2-0-fast",
          name: "Seedance 2.0 Fast",
          type: "chat",
          protocol: "openai_chat",
          capabilities: { reasoning: false, vision: true, function_calling: false, streaming: false, system_message: true, input_modalities: ["text", "image", "video", "audio"], output_modalities: ["video"] },
        },
        // an image generator beside it, so the shape regression reads both
        // rosters off one answer
        {
          id: "doubao-seedream-5-lite",
          name: "Doubao seedream 5 lite",
          type: "image",
          capabilities: { reasoning: false, function_calling: false, input_modalities: ["text", "image"] },
        },
      ],
    })
  )
  const hooks = await LoomyAuthPlugin({ client: {} })
  const out = await hooks.provider.models({ id: "loomy", models: {} }, { auth: { access: "tok" } })
  assert.deepEqual(Object.keys(out).sort(), ["GLM-5.3-Flash", "doubao-seedream-5-lite", "seedance-2-0-fast"]) // the chat model stays, and the vouched-for generator the answer names
  // the chat row keeps the chat route
  assert.equal(out["GLM-5.3-Flash"].api.url, f.origin + "/api/v1/chat/completions")
  assert.ok(!("video" in out["GLM-5.3-Flash"].capabilities.output)) // a chat record carries no video bit, "video" input or not
  // an image generator goes to the gateway's own image route (measured
  // 2026-11-17), and its record's output mapping stays text-only — the
  // video key is the video roster's alone
  assert.equal(out["doubao-seedream-5-lite"].api.url, f.origin + "/api/v1/images/generations")
  assert.ok(!("video" in out["doubao-seedream-5-lite"].capabilities.output))
  // a video generator goes to the gateway's video route — assumed, to be
  // measured — hangs no thinking gears, and carries the output video bit
  // the host's measured kinds() projection reads into its outputs array
  assert.equal(out["seedance-2-0-fast"].api.url, f.origin + "/api/v1/videos/generations")
  assert.deepEqual(out["seedance-2-0-fast"].variants, {})
  assert.equal(out["seedance-2-0-fast"].capabilities.toolcall, false)
  assert.equal(out["seedance-2-0-fast"].capabilities.output.video, true)
  assert.deepEqual(out["seedance-2-0-fast"].capabilities.output, { text: true, video: true })
  // "video" never joins the modalities arrays — the arrays may shape how
  // the host assembles its requests, the image precedent never mixed its
  // own output modality into them either
  assert.deepEqual(out["seedance-2-0-fast"].modalities, { input: ["text", "image"], output: ["text"] })
  // no session: the fallback answers, chat models alone — a gated entry
  // without a live answer would be a dead one
  const { hooks: again, table } = await hostShaped()
  const off = await again.provider.models({ id: "loomy", models: table }, { auth: {} })
  assert.equal("seedance-2-0-fast" in off, false)
  assert.equal("seedance-2-5" in off, false)
  // the snapshot itself knows no video entry beside the image ones
  assert.deepEqual(_internal.FALLBACK_MODELS.filter((m) => _internal.VIDEO_MODELS.some((v) => v.id === m.id)), [])
})
