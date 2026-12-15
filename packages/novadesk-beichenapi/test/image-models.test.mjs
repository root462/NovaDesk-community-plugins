import assert from "node:assert/strict"
import test from "node:test"
import { BeichenApiPlugin } from "../index.mjs"
import { CATALOG } from "../models.catalog.mjs"

const BASE = "https://images.example.com"
const auth = (key = "sk-image-test") => ({ type: "api", key, metadata: { baseURL: BASE } })
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

function mockCatalog(t, entries) {
  const calls = []
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = String(input)
    calls.push({ url, init })
    if (new URL(url).pathname === "/v1/models") return json({ data: entries })
    if (url.includes("/backend-api/codex/models")) return json({ models: [] })
    return new Response(null, { status: 404 })
  })
  return calls
}

async function discover(t, entries) {
  mockCatalog(t, entries)
  const plugin = await BeichenApiPlugin()
  return plugin.provider.models({ models: {} }, { auth: auth() })
}

test("gpt-image-2 family is exposed as native Images API models", async (t) => {
  const ids = ["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"]
  const found = await discover(t, ids.map((id) => ({ id })))
  for (const id of ids) {
    const model = found[id]
    assert.ok(model, id)
    assert.equal(model.api.npm, "@ai-sdk/openai-compatible", id)
    assert.equal(model.api.url, BASE + "/v1", id)
    assert.equal(model.capabilities.output.image, true, id)
    assert.equal(model.capabilities.output.text, false, id)
    assert.equal(model.capabilities.input.image, true, id)
    assert.deepEqual(model.variants, {}, id)
    if ("reasoning" in model.capabilities) assert.equal(model.capabilities.reasoning, false, id)
  }
})

test("gpt-5.5 stays on responses and keeps text output", async (t) => {
  const found = await discover(t, [{ id: "gpt-5.5" }])
  const model = found["gpt-5.5"]
  assert.equal(model.api.npm, "@ai-sdk/openai")
  assert.equal(model.capabilities.output.image, false)
  assert.equal(model.capabilities.output.text, true)
  assert.equal(model.capabilities.reasoning, true)
})

test("gemini-3-pro-image stays on gemini instead of the Images API", async (t) => {
  const found = await discover(t, [{ id: "gemini-3-pro-image" }])
  const model = found["gemini-3-pro-image"]
  assert.equal(model.api.npm, "@ai-sdk/google")
  assert.equal(model.api.url, BASE + "/v1beta")
  assert.equal(model.capabilities.output.image, false)
  assert.equal(model.capabilities.output.text, true)
})

test("gpt-5-image stays on responses and does not enter the image catalog", async (t) => {
  const found = await discover(t, [{ id: "gpt-5-image" }])
  const model = found["gpt-5-image"]
  assert.equal(model.api.npm, "@ai-sdk/openai")
  assert.equal(model.capabilities.output.image, false)
  assert.equal(model.capabilities.output.text, true)
})

test("output_modalities and image.batch.model entries are recognized as image models", async (t) => {
  const entries = [
    { id: "mosaic-01", output_modalities: ["image"] },
    { id: "batch-render-7", type: "image.batch.model" },
  ]
  const found = await discover(t, entries)
  for (const { id } of entries) {
    const model = found[id]
    assert.ok(model, id)
    assert.equal(model.api.npm, "@ai-sdk/openai-compatible", id)
    assert.equal(model.capabilities.output.image, true, id)
    assert.equal(model.capabilities.output.text, false, id)
    assert.deepEqual(model.variants, {}, id)
  }
})

test("input_modalities image marks a chat model as vision capable", async (t) => {
  const found = await discover(t, [{ id: "vision-chat", input_modalities: ["text", "image"] }])
  const model = found["vision-chat"]
  assert.equal(model.api.npm, "@ai-sdk/openai-compatible")
  assert.equal(model.capabilities.input.image, true)
  assert.equal(model.capabilities.output.image, false)
  assert.equal(model.capabilities.output.text, true)
})

test("capabilities that declare both text and image output stay chat models", async (t) => {
  const found = await discover(t, [{
    id: "gpt-5-vision",
    capabilities: { output: { text: true, image: true } },
  }])
  const model = found["gpt-5-vision"]
  assert.equal(model.capabilities.output.text, true)
  assert.equal(model.capabilities.output.image, false)
})

test("video models are video models: never image models, never chat models", async (t) => {
  const entries = [
    { id: "wan2.5-i2v" },
    { id: "wanx2.1-t2v" },
    { id: "grok-imagine-video" },
    { id: "sora-2" },
    { id: "grok-imagine-video-1.5-preview" },
  ]
  const found = await discover(t, entries)
  for (const { id } of entries) {
    const model = found[id]
    assert.ok(model, id)
    // NovaDesk reads output.video and keeps the model for its videos API alone,
    // out of the agents' chat lists and out of the image-generation catalog.
    assert.equal(model.capabilities.output.video, true, id)
    assert.equal(model.capabilities.output.image, false, id)
    assert.equal(model.capabilities.output.text, false, id)
    assert.equal(model.capabilities.toolcall, false, id)
    assert.equal(model.capabilities.reasoning, false, id)
    assert.deepEqual(model.variants, {}, id)
  }
})

test("the relay's own catalogue classifies as its channels page lists it", async (t) => {
  const ids = [
    "claude-opus-5-5", "claude-sonnet-5.5", "claude-fable-5",
    "gemini-4-argon", "gemini-4-neon",
    "gpt-6-astra", "gpt-6.2-sol", "GTA6",
    "grok-4.3", "grok-4.7",
    "deepseek-v4-pro", "deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash", "kimi-k3", "kimi-k3.1-pro", "minimax-m3.1-flash",
    "grok-imagine-image-2.0", "grok-imagine-video-1.5-preview",
    "gpt-image-2.6-flare", "gpt-image-2",
  ]
  const found = await discover(t, ids.map((id) => ({ id })))
  // chat models that read screenshots
  for (const id of ["claude-opus-5-5", "claude-sonnet-5.5", "claude-fable-5", "gemini-4-argon", "gemini-4-neon", "gpt-6-astra", "gpt-6.2-sol", "GTA6", "grok-4.3", "grok-4.7"]) {
    assert.equal(found[id].capabilities.input.image, true, id)
    assert.equal(found[id].capabilities.output.text, true, id)
  }
  // the ones who read a 1024px image live (2026-11-28), recorded through
  // MODEL_INPUT: they chat and see, and never make pictures
  for (const id of ["deepseek-v4-pro", "deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash", "kimi-k3", "kimi-k3.1-pro"]) {
    assert.equal(found[id].capabilities.input.image, true, id)
    assert.equal(found[id].capabilities.output.text, true, id)
    assert.equal(found[id].capabilities.output.image, false, id)
  }
  // minimax-m3.1-flash has never been proven to read images: it says nothing
  assert.equal(found["minimax-m3.1-flash"].capabilities.input.image, false)
  // Gemini reads PDFs and audio too; Claude only PDFs
  assert.equal(found["gemini-4-argon"].capabilities.input.pdf, true)
  assert.equal(found["gemini-4-argon"].capabilities.input.audio, true)
  assert.equal(found["claude-opus-5-5"].capabilities.input.pdf, true)
  assert.equal(found["claude-opus-5-5"].capabilities.input.audio, false)
  // makers stay makers
  assert.equal(found["grok-imagine-image-2.0"].capabilities.output.image, true)
  assert.equal(found["gpt-image-2.6-flare"].capabilities.output.image, true)
  assert.equal(found["gpt-image-2"].capabilities.output.image, true)
  assert.equal(found["grok-imagine-video-1.5-preview"].capabilities.output.video, true)
})

test("the station's catalogue outranks what a model's id suggests", async (t) => {
  // The channels page lists a chat model whose id names a maker the keyword
  // rules know, and an image maker whose id says nothing. The catalogue wins
  // both ways: that is the point of generating it from the station's own reply.
  CATALOG["flux-reseller-chat"] = { channel: "X", platform: "openai", makes: "text", in: [] }
  CATALOG["zephyr-9"] = { channel: "X", platform: "openai", makes: "image", in: ["image"] }
  try {
    const found = await discover(t, [{ id: "flux-reseller-chat" }, { id: "zephyr-9" }])
    assert.equal(found["flux-reseller-chat"].capabilities.output.text, true)
    assert.equal(found["flux-reseller-chat"].capabilities.output.image, false)
    assert.equal(found["zephyr-9"].capabilities.output.image, true)
    assert.equal(found["zephyr-9"].capabilities.output.text, false)
  } finally {
    delete CATALOG["flux-reseller-chat"]
    delete CATALOG["zephyr-9"]
  }
})

test("the station's video brands are video models, its text brands are not", async (t) => {
  // the ids a video group actually serves (its own /v1/models, 2026-11-28)
  const video = ["Seedance-2.0", "Seedance-2.0-Fast", "Seedance-2.0-Mini", "Seedance-2.5",
    "TTseadanco2.5-480", "TTseadanco2.5-720", "minimax-h3-original-768p",
    "wan3.0-prime-1080p", "wan3.0-prime-720p", "wan3.0-video-480p"]
  const found = await discover(t, video.map((id) => ({ id })))
  for (const id of video) {
    assert.equal(found[id].capabilities.output.video, true, id)
    assert.equal(found[id].capabilities.output.text, false, id)
    assert.equal(found[id].capabilities.output.image, false, id)
  }
  // wanx/wan2 stay what they were: an image keyword table entry, and a t2v id
  const still = await discover(t, [{ id: "wanx2.1-t2v" }, { id: "wan2.5-i2v" }, { id: "wanx2.5-image" }])
  assert.equal(still["wanx2.1-t2v"].capabilities.output.video, true)
  assert.equal(still["wan2.5-i2v"].capabilities.output.video, true)
  assert.equal(still["wanx2.5-image"].capabilities.output.image, true)
})

test("the relay's own reasoning efforts become the model's levels", async (t) => {
  const found = await discover(t, [{
    id: "grok-4.6", display_name: "Grok 4.6", supportsReasoningEffort: true,
    reasoningEffort: "high",
    reasoningEfforts: [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High", default: true }, { value: "xhigh", label: "xHigh" }],
  }])
  assert.deepEqual(Object.keys(found["grok-4.6"].variants), ["low", "medium", "high", "xhigh"])
  assert.equal(found["grok-4.6"].capabilities.reasoning, true)
})

test("known families keep the abilities their own models have", async (t) => {
  const vision = ["claude-sonnet-4", "gemini-2.5-pro", "gpt-4o", "gpt-5.1", "qwen2.5-vl-72b", "glm-4.5v", "grok-4"]
  const textOnly = ["deepseek-v3.2", "deepseek-chat", "glm-4.5", "gpt-3.5-turbo"]
  const found = await discover(t, [...vision, ...textOnly].map((id) => ({ id })))
  for (const id of vision) assert.equal(found[id].capabilities.input.image, true, id)
  for (const id of textOnly) assert.equal(found[id].capabilities.input.image, false, id)
  // Claude and Gemini read PDFs; Gemini alone takes audio in
  assert.equal(found["claude-sonnet-4"].capabilities.input.pdf, true)
  assert.equal(found["gemini-2.5-pro"].capabilities.input.pdf, true)
  assert.equal(found["gpt-4o"].capabilities.input.pdf, false)
  assert.equal(found["gemini-2.5-pro"].capabilities.input.audio, true)
  assert.equal(found["claude-sonnet-4"].capabilities.input.audio, false)
})

test("a relay's own input modalities beat the family table", async (t) => {
  const found = await discover(t, [
    { id: "claude-sonnet-4", input_modalities: ["text"] },
    { id: "gemini-2.5-pro", input_modalities: ["text", "image", "pdf", "audio"] },
  ])
  // the relay says this key's Claude is served text only: believe it
  assert.equal(found["claude-sonnet-4"].capabilities.input.image, false)
  assert.equal(found["gemini-2.5-pro"].capabilities.input.image, true)
  assert.equal(found["gemini-2.5-pro"].capabilities.input.pdf, true)
  assert.equal(found["gemini-2.5-pro"].capabilities.input.audio, true)
})

test("image and video families its id doesn't spell out are still classified", async (t) => {
  const found = await discover(t, [
    { id: "midjourney-v6" }, { id: "nano-banana-pro" }, { id: "hunyuan-image-3" }, { id: "kling-image" },
    { id: "veo-3.1" }, { id: "kling-v2" }, { id: "doubao-seedance-1-0" }, { id: "hailuo-02" },
  ])
  for (const id of ["midjourney-v6", "nano-banana-pro", "hunyuan-image-3", "kling-image"]) {
    assert.equal(found[id].capabilities.output.image, true, id)
    assert.equal(found[id].capabilities.output.video, false, id)
  }
  for (const id of ["veo-3.1", "kling-v2", "doubao-seedance-1-0", "hailuo-02"]) {
    assert.equal(found[id].capabilities.output.video, true, id)
    assert.equal(found[id].capabilities.output.image, false, id)
    assert.equal(found[id].capabilities.output.text, false, id)
  }
})

test("a relay's own video metadata classifies a model its id doesn't name", async (t) => {
  const entries = [
    { id: "relay-veo-x", output_modalities: ["video"] },
    { id: "relay-film-y", type: "video" },
    { id: "relay-clip-z", capabilities: { output: { video: true, text: false } } },
    { id: "relay-clip-mixed", output_modalities: ["video", "text"] },
  ]
  const found = await discover(t, entries)
  assert.equal(found["relay-veo-x"].capabilities.output.video, true)
  assert.equal(found["relay-film-y"].capabilities.output.video, true)
  assert.equal(found["relay-clip-z"].capabilities.output.video, true)
  // a model that also answers in text is a chat model: video is not its alone
  assert.equal(found["relay-clip-mixed"].capabilities.output.video, false)
  assert.equal(found["relay-clip-mixed"].capabilities.output.text, true)
})
