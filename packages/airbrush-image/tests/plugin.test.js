// Tests for the plugin entry (tests/plugin.test.js): what novadesk's host
// loads, what it gets, and what a call answers. Run: bun test
//
// The fake Airbrush is a local Bun.serve; the apiUrl option points the
// plugin at it, so no credits are spent.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import mod from "../index.js"

let server
let base
let last
let answer

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      last = await req.json()
      return Response.json(answer, { status: 200 })
    },
  })
  base = `http://127.0.0.1:${server.port}/v1/images`
})

afterAll(() => server.stop(true))

const plugin = mod // the entry's default export is the plugin function
const TOOL_NAME = /^[A-Za-z0-9_-]{1,48}$/ // what the host accepts (host.js)

async function hooks(options = {}) {
  return await plugin({ novadesk: {} }, options)
}

test("the entry exports only the plugin function", () => {
  expect(typeof plugin).toBe("function")
  for (const [name, value] of Object.entries(mod)) {
    if (name === "default") continue
    expect(typeof value === "function").toBe(false) // every export is called as a plugin
  }
})

test("the plugin gives one generate_image tool the host takes", async () => {
  const h = await hooks()
  expect(Object.keys(h.tool)).toEqual(["generate_image"])
  const t = h.tool.generate_image
  expect(TOOL_NAME.test("generate_image")).toBe(true)
  expect(typeof t.execute).toBe("function")
  expect(typeof t.description).toBe("string")
  expect(t.description.length).toBeLessThanOrEqual(2000) // what the host shows
  // a plain JSON Schema object: the host passes its args through as they are
  expect(t.args.type).toBe("object")
  expect(t.args.required).toEqual(["prompt"])
  expect(t.args.properties.prompt.type).toBe("string")
  expect(t.args.properties.engine.enum.length).toBe(10)
  expect(t.args.properties.engine.enum).toContain("flux")
  expect(t.args.properties.size.enum.length).toBe(6)
  expect(t.args.properties.size.enum).toContain("portrait")
  // the description carries the credit table, so a model can pick by cost
  expect(t.description).toMatch(/flux 0\.5\/1\/4\/1\/1\/1/)
})

test("a call answers the image URL and the credits", async () => {
  answer = {
    success: true,
    data: {
      image_url: "https://cdn.example/img.png",
      credits_used: 1,
      credits_remaining: 499,
      api_calls: { total: 2, monthly: 2 },
    },
  }
  const h = await hooks({ apiKey: "sk-test", apiUrl: base })
  const out = await h.tool.generate_image.execute(
    { prompt: "a lighthouse at golden hour", engine: "flux", size: "large" },
    { abort: AbortSignal.timeout(5000) }
  )
  expect(last).toEqual({
    api_key: "sk-test",
    content: "a lighthouse at golden hour",
    ai_engine: "flux",
    image_dimensions: "large",
  })
  expect(out).toContain("https://cdn.example/img.png")
  expect(out).toMatch(/credits used 1 · remaining 499/)
  expect(out).toMatch(/api calls 2 monthly \/ 2 total/)
})

test("a call applies the defaults when engine and size are left out", async () => {
  answer = { success: true, data: { image_url: "https://cdn.example/x.png", credits_used: 1 } }
  const h = await hooks({ apiKey: "sk-test", apiUrl: base })
  const out = await h.tool.generate_image.execute({ prompt: "a red boat" }, {})
  expect(last.ai_engine).toBe("flux")
  expect(last.image_dimensions).toBe("large")
  expect(out).toContain("engine flux · size large")
})

test("the key comes from the options, or the environment", async () => {
  answer = { success: true, data: { image_url: "https://cdn.example/x.png" } }
  let h = await hooks({ apiKey: "sk-opt", apiUrl: base })
  await h.tool.generate_image.execute({ prompt: "a red boat" }, {})
  expect(last.api_key).toBe("sk-opt")

  process.env.AIRBRUSH_API_KEY = "sk-env"
  try {
    h = await hooks({ apiUrl: base }) // no apiKey in the options
    await h.tool.generate_image.execute({ prompt: "a red boat" }, {})
    expect(last.api_key).toBe("sk-env")
  } finally {
    delete process.env.AIRBRUSH_API_KEY
  }
})

test("no key anywhere says how to set one", async () => {
  const h = await hooks({})
  await expect(h.tool.generate_image.execute({ prompt: "a red boat" }, {})).rejects.toThrow(
    /novadesk plugin options airbrush-image/
  )
})

test("a refusal goes back as Airbrush's own words", async () => {
  answer = { success: false, message: "Insufficient credits" }
  const h = await hooks({ apiKey: "sk-test", apiUrl: base })
  await expect(h.tool.generate_image.execute({ prompt: "a red boat" }, {})).rejects.toThrow(
    "Airbrush: Insufficient credits (HTTP 200)"
  )
})

test("a wrong size is refused before anything is sent", async () => {
  answer = { success: true, data: { image_url: "https://cdn.example/x.png" } }
  const h = await hooks({ apiKey: "sk-test", apiUrl: base })
  await expect(h.tool.generate_image.execute({ prompt: "a red boat", size: "3:4" }, {})).rejects.toThrow(
    /isn't one of/
  )
})

test("a call that runs out of time says so in novadesk's words", async () => {
  server.stop(true)
  server = Bun.serve({
    port: 0,
    fetch: () => new Promise((res) => setTimeout(() => res(Response.json({ success: true, data: { image_url: "x" } })), 2000)),
  })
  base = `http://127.0.0.1:${server.port}/v1/images`
  const h = await hooks({ apiKey: "sk-test", apiUrl: base })
  await expect(
    h.tool.generate_image.execute({ prompt: "a red boat" }, { abort: AbortSignal.timeout(50) })
  ).rejects.toThrow(/didn't answer in time/)
})
