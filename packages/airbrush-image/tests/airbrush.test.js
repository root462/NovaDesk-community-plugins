// Unit tests for the Airbrush API client (tests/airbrush.test.js).
// Run: bun test
//
// A local fake Airbrush answers every request, so no credits are spent and
// no key is needed: the point is what goes over the wire and what comes
// back of it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  CREDITS,
  DEFAULT_API_URL,
  DIMENSIONS,
  ENGINES,
  creditCost,
  generateImage,
} from "../airbrush.js"

let server
let base
let last // { url, headers, body } of the last request the fake got
let answer // what the fake answers: { status, body }

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      last = {
        url: req.url,
        contentType: req.headers.get("content-type"),
        body: await req.json(),
      }
      return Response.json(answer.body, { status: answer.status })
    },
  })
  base = `http://127.0.0.1:${server.port}/v1/images`
  answer = ok()
})

afterAll(() => server.stop(true))

const ok = (over = {}) => ({
  status: 200,
  body: {
    success: true,
    data: {
      image_url: "https://cdn.example/img.png",
      credits_used: 1,
      credits_remaining: 499,
      api_calls: { total: 2, monthly: 2 },
      ...over,
    },
  },
})

test("the constants match the API page", () => {
  expect(ENGINES).toEqual([
    "flux",
    "stable-diffusion-xl-pro",
    "midjourney-v6",
    "slow-picasso",
    "3d-animation-diffusion",
    "anything-v6",
    "wifu-diffusion",
    "analog-diffusion",
    "protogen-45",
    "realistic-vision-v2",
  ])
  expect(DIMENSIONS).toEqual(["small", "large", "xlarge", "portrait", "landscape", "wide_landscape"])
  expect(DEFAULT_API_URL).toBe("https://api.airbrush.ai/v1/images")
})

test("the credit table has every engine and size", () => {
  expect(Object.keys(CREDITS).sort()).toEqual([...ENGINES].sort())
  for (const e of ENGINES) expect(CREDITS[e]).toHaveLength(DIMENSIONS.length)
  // the price table on the API page, 2026-11-15
  expect(creditCost("flux", "small")).toBe(0.5)
  expect(creditCost("flux", "xlarge")).toBe(4)
  expect(creditCost("flux", "portrait")).toBe(1)
  expect(creditCost("midjourney-v6", "portrait")).toBe(2)
  expect(creditCost("realistic-vision-v2", "wide_landscape")).toBe(2)
  expect(creditCost("nope", "large")).toBe(null)
  expect(creditCost("flux", "nope")).toBe(null)
})

test("a call sends the documented body and returns the data", async () => {
  answer = ok()
  const data = await generateImage({
    apiKey: "sk-test",
    apiUrl: base,
    prompt: "a lighthouse at golden hour",
    engine: "flux",
    size: "portrait",
  })
  expect(last.contentType).toBe("application/json")
  expect(last.body).toEqual({
    api_key: "sk-test",
    content: "a lighthouse at golden hour",
    ai_engine: "flux",
    image_dimensions: "portrait",
  })
  expect(data).toEqual({
    image_url: "https://cdn.example/img.png",
    credits_used: 1,
    credits_remaining: 499,
    api_calls: { total: 2, monthly: 2 },
  })
})

test("engine and size default to flux and large", async () => {
  answer = ok()
  await generateImage({ apiKey: "sk-test", apiUrl: base, prompt: "a red boat" })
  expect(last.body.ai_engine).toBe("flux")
  expect(last.body.image_dimensions).toBe("large")
})

test("optional fields are sent only when given", async () => {
  answer = ok()
  await generateImage({
    apiKey: "sk-test",
    apiUrl: base,
    prompt: "a red boat",
    negativePrompt: "  ",
    seed: 42,
    guidance: 8.4,
  })
  expect(last.body.negative_prompt).toBeUndefined()
  expect(last.body.seed).toBe(42)
  expect(last.body.guidance).toBe(8) // read as a whole number
})

test("a refusal carries Airbrush's message and status", async () => {
  answer = { status: 401, body: { success: false, message: "Invalid API key" } }
  await expect(generateImage({ apiKey: "sk-bad", apiUrl: base, prompt: "a red boat" })).rejects.toThrow(
    "Airbrush: Invalid API key (HTTP 401)"
  )
  answer = { status: 402, body: { success: false, message: "Insufficient credits" } }
  await expect(generateImage({ apiKey: "sk-test", apiUrl: base, prompt: "a red boat" })).rejects.toThrow(
    "Airbrush: Insufficient credits (HTTP 402)"
  )
  answer = {
    status: 400,
    body: {
      success: false,
      message:
        "Engine not supported. Supported engines are: stable-diffusion-xl-pro, flux, midjourney",
    },
  }
  await expect(generateImage({ apiKey: "sk-test", apiUrl: base, prompt: "a red boat" })).rejects.toThrow(
    /Engine not supported/
  )
})

test("a body that is JSON but says nothing is still an error", async () => {
  answer = { status: 200, body: { success: false } }
  await expect(generateImage({ apiKey: "sk-test", apiUrl: base, prompt: "a red boat" })).rejects.toThrow(
    /HTTP 200/
  )
})

test("a non-JSON answer is an error naming the status", async () => {
  answer = { status: 502, body: "Bad gateway" }
  // the fake answers JSON of whatever it's given; force a plain-text answer
  server.stop(true)
  server = Bun.serve({
    port: 0,
    fetch: () => new Response("Bad gateway", { status: 502, headers: { "Content-Type": "text/plain" } }),
  })
  base = `http://127.0.0.1:${server.port}/v1/images`
  await expect(generateImage({ apiKey: "sk-test", apiUrl: base, prompt: "a red boat" })).rejects.toThrow(
    /Airbrush answered 502/
  )
})

test("an unreachable Airbrush says so", async () => {
  await expect(
    generateImage({ apiKey: "sk-test", apiUrl: "http://127.0.0.1:9/v1/images", prompt: "a red boat" })
  ).rejects.toThrow(/couldn't reach Airbrush/)
})

test("the local checks refuse before anything is sent", async () => {
  const cases = [
    [{ apiKey: "", apiUrl: base, prompt: "a red boat" }, /no Airbrush API key set/],
    [{ apiKey: "sk-test", apiUrl: base, prompt: "a" }, /at least 2 characters/],
    [{ apiKey: "sk-test", apiUrl: base, prompt: "a red boat", engine: "dall-e" }, /isn't one of/],
    [{ apiKey: "sk-test", apiUrl: base, prompt: "a red boat", size: "3:4" }, /isn't one of/],
    [{ apiKey: "sk-test", apiUrl: base, prompt: "a red boat", seed: "soon" }, /whole number/],
  ]
  for (const [args, re] of cases) {
    await expect(generateImage(args)).rejects.toThrow(re)
  }
})
