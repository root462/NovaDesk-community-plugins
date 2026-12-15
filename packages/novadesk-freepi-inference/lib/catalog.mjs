// Model catalog for the Inference API. /v1/models is public and returns plain
// OpenAI entries ({ id, object, created, owned_by }) with no rate or capability
// metadata, so the static tables below carry what the API does not.

// Ids observed live on GET /v1/models (anonymous), 2026-12-10. The API is new
// and serves one model today; the list comes from the server, so keep the
// fallback minimal and let provider.models replace it at runtime.
export const FALLBACK_MODEL_IDS = ["deepseek-v4.1-flash"]

// The Inference API shares the CLI backend's real config for its models
// (200K context / 32K output — the CLI's CONTEXT_WINDOW / MAX_OUTPUT_TOKENS);
// however, the inference endpoint was stress-tested live (2026-12-10): 86k,
// 144k, 202k, 250k all returned the tail secret correctly (502 was a transient
// upstream blip). The practical safe window is at least 250k; the hard ceiling
// is still unknown. Using 250k as the conservative working limit until the
// upstream documents it.
export const DEFAULT_LIMIT = { context: 250_000, output: 32_768 }

// Capability flags per model id, carried over from the CLI backend's
// measurements (same model id, same vendor route). Unknown ids stay
// conservative: text only, no reasoning control, no variants.
export const MODEL_CAPS = {
  "deepseek-v4.1-flash": { reasoning: true, effort: true, image: true },
}

// /v1/models entries carry no display names; map known ids to their CLI
// backend display names, fall back to the raw id.
export const MODEL_NAMES = {
  "deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
}

export function parseModelsList(body) {
  const list = Array.isArray(body?.data) ? body.data : []
  const out = []
  for (const m of list) {
    if (!m || typeof m.id !== "string" || !m.id) continue
    out.push({ id: m.id, name: MODEL_NAMES[m.id] || m.id })
  }
  return out
}
