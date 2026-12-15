// Mistral's Chat API rejects an assistant message whose content is a list of
// parts when any part is not exactly {type:"text", text:"..."}. A relayed
// client replays reply parts as {"annotations":[],"text":"..."} (no type),
// as "output_text", or with logprobs — Mistral answers 422 string_type.
//
// This runs only for the Mistral provider, only on onProvider, and only
// touches the parts that need it. Thinking and media parts are left alone.

const TEXT_TYPES = new Set(["text", "output_text", "input_text"])
const MEDIA_KEYS = ["image_url", "input_audio", "file", "video_url", "thinking"]

export function onProvider(body, ctx) {
  const p = ctx && ctx.provider
  if (!p) return
  const id = typeof p.id === "string" ? p.id : ""
  const name = typeof p.name === "string" ? p.name : ""
  if (!id.includes("mistral") && !name.toLowerCase().includes("mistral")) return
  if (!body || !Array.isArray(body.messages)) return

  let changed = false
  for (let i = 0; i < body.messages.length; i++) {
    const m = body.messages[i]
    if (!m || typeof m !== "object" || Array.isArray(m)) continue

    if (m.annotations !== undefined) {
      delete m.annotations
      changed = true
    }

    const parts = m.content
    if (!Array.isArray(parts) || parts.length === 0) continue

    for (let j = 0; j < parts.length; j++) {
      const part = parts[j]
      if (!part || typeof part !== "object" || Array.isArray(part)) continue
      if (typeof part.text !== "string") continue
      if (part.type !== undefined && !TEXT_TYPES.has(part.type)) continue
      let media = false
      for (let k = 0; k < MEDIA_KEYS.length; k++) {
        if (part[MEDIA_KEYS[k]] !== undefined) {
          media = true
          break
        }
      }
      if (media) continue

      // the common case: already right
      if (part.type === "text" && part.annotations === undefined && part.logprobs === undefined) continue

      const fixed = { type: "text", text: part.text }
      parts[j] = fixed
      changed = true
    }
  }

  if (changed) return body
}
