// NovaDesk gateway middleware for Responses item IDs that become invalid when
// a conversation is moved between upstream channels.

const DEFAULTS = Object.freeze({
  enabled: true,
  providers: ["*"],
  models: [],
  mode: "safe",
  dropItemReferences: false,
  stripPreviousResponseId: false,
  stripConversation: false,
  rotateSessionOnChange: true,
})

function stringList(value, fallback, field) {
  if (value === undefined) return fallback
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error(`${field} must be an array of strings`)
  }
  return value.map((item) => item.trim())
}

function normalize(options) {
  const input = options && typeof options === "object" && !Array.isArray(options) ? options : {}
  const raw = input.middleware && typeof input.middleware === "object" && !Array.isArray(input.middleware)
    ? input.middleware
    : {}
  const mode = raw.mode ?? DEFAULTS.mode
  if (mode !== "safe" && mode !== "aggressive") throw new Error("middleware.mode must be safe or aggressive")
  return {
    enabled: raw.enabled === undefined ? DEFAULTS.enabled : Boolean(raw.enabled),
    providers: stringList(raw.providers, DEFAULTS.providers, "middleware.providers"),
    models: stringList(raw.models, DEFAULTS.models, "middleware.models"),
    mode,
    dropItemReferences: raw.dropItemReferences === undefined ? DEFAULTS.dropItemReferences : Boolean(raw.dropItemReferences),
    stripPreviousResponseId: raw.stripPreviousResponseId === undefined
      ? DEFAULTS.stripPreviousResponseId
      : Boolean(raw.stripPreviousResponseId),
    stripConversation: raw.stripConversation === undefined
      ? DEFAULTS.stripConversation
      : Boolean(raw.stripConversation),
    rotateSessionOnChange: raw.rotateSessionOnChange === undefined
      ? DEFAULTS.rotateSessionOnChange
      : Boolean(raw.rotateSessionOnChange),
  }
}

function patternMatches(value, patterns) {
  if (!patterns.length) return true
  const text = String(value ?? "")
  return patterns.some((pattern) => {
    if (pattern === "*") return true
    if (!pattern.includes("*")) return pattern === text
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
    return new RegExp("^" + escaped + "$").test(text)
  })
}

function targetMatches(provider, options, ctx) {
  if (!patternMatches(provider?.id, options.providers)) return false
  if (!options.models.length) return true
  return patternMatches(ctx?.model, options.models) || patternMatches(provider?.model, options.models)
}

function looksLikeFullHistory(input) {
  if (!Array.isArray(input) || input.length < 2) return false
  const hasDeveloper = input.some((item) => item && typeof item === "object" && (item.role === "developer" || item.role === "system"))
  const hasUser = input.some((item) => item && typeof item === "object" && item.role === "user")
  return hasDeveloper && hasUser
}

function hash32(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

function sessionScope(ctx) {
  return [ctx?.provider?.id, ctx?.provider?.account, ctx?.provider?.model, ctx?.model].join("\0")
}

function usableSessionId(value) {
  return typeof value === "string" && value.trim() !== ""
}

function fillCacheKey(value, original) {
  if (usableSessionId(value.prompt_cache_key) || !usableSessionId(original)) return false
  value.prompt_cache_key = original
  return true
}

function rotateSession(value, ctx, options, keepSession = false) {
  const metadata = value.client_metadata && typeof value.client_metadata === "object" ? value.client_metadata : null
  const original = [metadata?.session_id, metadata?.thread_id, value.prompt_cache_key, value.session_id, value.thread_id]
    .find(usableSessionId)
  if (original === undefined) return false
  if (!options.rotateSessionOnChange || keepSession) return fillCacheKey(value, original)
  const prefix = "mgr-" + hash32(sessionScope(ctx))
  if (original.startsWith(prefix + "-")) return fillCacheKey(value, original)
  const next = prefix + "-" + hash32(original + "\0" + sessionScope(ctx))
  let changed = false
  if (value.prompt_cache_key !== next) {
    value.prompt_cache_key = next
    changed = true
  }
  if (metadata && (metadata.session_id !== undefined || metadata.thread_id !== undefined)
      && (metadata.session_id !== next || (metadata.thread_id !== undefined && metadata.thread_id !== next))) {
    value.client_metadata = { ...metadata, session_id: next }
    if (metadata.thread_id !== undefined) value.client_metadata.thread_id = next
    changed = true
  }
  if (value.session_id !== undefined && value.session_id !== next) {
    value.session_id = next
    changed = true
  }
  return changed
}

function repair(body, options, ctx) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined
  const value = { ...body }
  const input = Array.isArray(body.input) ? body.input : null
  const keepReferences = options.mode === "safe" && !options.dropItemReferences
    && input?.some((item) => item && typeof item === "object" && !Array.isArray(item) && item.type === "item_reference")
  let changed = rotateSession(value, ctx, options, keepReferences)
  if (keepReferences) return changed ? value : undefined

  const stripPrevious = options.stripPreviousResponseId && value.previous_response_id != null && value.previous_response_id !== ""
  const stripConversation = options.stripConversation && value.conversation != null && value.conversation !== ""
  if ((stripPrevious || stripConversation) && (options.mode === "aggressive" || looksLikeFullHistory(input))) {
    if (stripPrevious) delete value.previous_response_id
    if (stripConversation) delete value.conversation
    changed = true
  }
  if (input) {
    let kept
    for (let index = 0; index < input.length; index += 1) {
      const item = input[index]
      if (item && typeof item === "object" && !Array.isArray(item)) {
        if (item.type === "item_reference") {
          if (options.dropItemReferences) {
            kept ??= input.slice(0, index)
            continue
          }
        } else if (Object.hasOwn(item, "id")) {
          kept ??= input.slice(0, index)
          const cleaned = { ...item }
          delete cleaned.id
          kept.push(cleaned)
          continue
        }
      }
      if (kept) kept.push(item)
    }
    if (kept) {
      value.input = kept
      changed = true
    }
  }
  return changed ? value : undefined
}

export function onProvider(body, ctx) {
  const options = normalize(ctx?.options)
  if (!options.enabled) return undefined
  if (ctx?.protocol && ctx.protocol !== "responses") return undefined
  if (!targetMatches(ctx?.provider, options, ctx)) return undefined
  return repair(body, options, ctx)
}

export const _internal = { normalize, patternMatches, targetMatches, looksLikeFullHistory, rotateSession, repair }
