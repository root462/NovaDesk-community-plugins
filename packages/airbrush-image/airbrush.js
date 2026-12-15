// The Airbrush image generation API as one function (and the constants a
// caller or a test needs). Reference: https://api.airbrush.ai/v1/images
//
//   POST https://api.airbrush.ai/v1/images          (new endpoint; default)
//   POST https://app.airbrush.ai/create-art-api     (legacy, same fields)
//   Content-Type: application/json
//   { api_key, content, ai_engine, image_dimensions?, seed?, guidance?, negative_prompt? }
//   200 { success: true, data: { image_url, credits_used, credits_remaining,
//                                api_calls: { total, monthly } } }
//   4xx/5xx { success: false, message }
//
// One request makes one image. Credits are taken only after the image is
// made; the cost depends on the engine and the size (CREDITS below).

export const ENGINES = [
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
]

export const DIMENSIONS = ["small", "large", "xlarge", "portrait", "landscape", "wide_landscape"]

// What one request costs in credits, per engine, in DIMENSIONS order.
// Taken from the API page's price table (2026-11-15).
export const CREDITS = {
  flux: [0.5, 1, 4, 1, 1, 1],
  "stable-diffusion-xl-pro": [0.5, 1, 4, 1, 1, 1],
  "midjourney-v6": [0.5, 1, 4, 2, 2, 2],
  "slow-picasso": [0.5, 1, 4, 2, 2, 2],
  "3d-animation-diffusion": [0.5, 1, 4, 2, 2, 2],
  "anything-v6": [0.5, 1, 4, 2, 2, 2],
  "wifu-diffusion": [0.5, 1, 4, 2, 2, 2],
  "analog-diffusion": [0.5, 1, 4, 2, 2, 2],
  "protogen-45": [0.5, 1, 4, 2, 2, 2],
  "realistic-vision-v2": [0.5, 1, 4, 2, 2, 2],
}

export const DEFAULT_ENGINE = "flux"
export const DEFAULT_SIZE = "large"
export const DEFAULT_GUIDANCE = 7
export const DEFAULT_API_URL = "https://api.airbrush.ai/v1/images"

// creditCost is what one request with engine and size costs, in credits
// (null when the pair isn't in the table).
export function creditCost(engine, size) {
  const row = CREDITS[engine]
  const i = DIMENSIONS.indexOf(size)
  return row && i >= 0 ? row[i] : null
}

// generateImage makes one image and returns Airbrush's data object:
// { image_url, credits_used, credits_remaining, api_calls: { total, monthly } }.
// A refusal (Airbrush's message, or a network or parsing error) throws an
// Error whose message says what to do about it.
export async function generateImage({
  apiKey,
  apiUrl = DEFAULT_API_URL,
  prompt,
  engine = DEFAULT_ENGINE,
  size = DEFAULT_SIZE,
  negativePrompt,
  seed,
  guidance,
  signal,
}) {
  const url = String(apiUrl || DEFAULT_API_URL).trim()
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error("airbrush-image: no Airbrush API key set")
  }
  const content = String(prompt ?? "").trim()
  if (content.length < 2) {
    throw new Error(`airbrush-image: the prompt must be at least 2 characters (got ${content.length})`)
  }
  if (!ENGINES.includes(engine)) {
    throw new Error(`airbrush-image: engine "${engine}" isn't one of: ${ENGINES.join(", ")}`)
  }
  if (!DIMENSIONS.includes(size)) {
    throw new Error(`airbrush-image: size "${size}" isn't one of: ${DIMENSIONS.join(", ")}`)
  }

  const body = {
    api_key: String(apiKey).trim(),
    content,
    ai_engine: engine,
    image_dimensions: size,
  }
  if (negativePrompt !== undefined && negativePrompt !== null && String(negativePrompt).trim() !== "") {
    body.negative_prompt = String(negativePrompt)
  }
  if (seed !== undefined && seed !== null && seed !== "") {
    const n = Number(seed)
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      throw new Error(`airbrush-image: seed must be a whole number (got ${JSON.stringify(seed)})`)
    }
    body.seed = n
  }
  if (guidance !== undefined && guidance !== null && guidance !== "") {
    const n = Number(guidance)
    if (!Number.isFinite(n)) {
      throw new Error(`airbrush-image: guidance must be a number (got ${JSON.stringify(guidance)})`)
    }
    // the API reads guidance as a whole number
    body.guidance = Math.round(n)
  }

  let res
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if (e && (e.name === "AbortError" || e.name === "TimeoutError")) throw e
    throw new Error(`airbrush-image: couldn't reach Airbrush (${e && e.message ? e.message : e})`)
  }

  let out = null
  try {
    out = await res.json()
  } catch {
    // fall through: the message below says what came back
  }
  if (out && out.success && out.data && out.data.image_url) {
    return out.data
  }
  const message =
    (out && typeof out.message === "string" && out.message) ||
    (out && out.error && typeof out.error === "string" && out.error) ||
    `Airbrush answered ${res.status} with no message`
  throw new Error(`Airbrush: ${message} (HTTP ${res.status})`)
}
