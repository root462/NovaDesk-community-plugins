import { createHash } from "node:crypto"

export function promptCacheKey(parsed) {
  if (!parsed || typeof parsed !== "object") return ""
  if (typeof parsed.prompt_cache_key === "string" && parsed.prompt_cache_key) return ""

  const messages = Array.isArray(parsed.messages) ? parsed.messages : []
  const parts = [`model:${parsed.model ?? ""}`]

  for (const message of messages) {
    const role = message?.role
    if (role !== "system" && role !== "developer" && role !== "user") continue
    const content = message?.content
    const serialized = typeof content === "string" ? content : JSON.stringify(content ?? "")
    const digest = createHash("sha1").update(serialized).digest("hex").slice(0, 16)
    parts.push(`${role}:${serialized.length}:${digest}`)
    if (role === "user") break
  }

  if (parts.length === 1) return ""
  return `fbc-${createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 24)}`
}