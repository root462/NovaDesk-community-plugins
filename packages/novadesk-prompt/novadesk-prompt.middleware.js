// Enhanced prompt orchestration & regex rewriting middleware for novadesk gateway.
// Preset-based Architecture:
//   1. Master plugin switch (`enabled: true | false`) + single active preset (`active_preset` + `presets: [...]`)
//   2. Global or Custom targeting scope (`scope_mode: "global" | "custom"` with optional `providers`, `models`, `agents`)
//   3. Simple mode supporting append, prepend, replace, or keep-original-only strategies
//   4. Advanced prompt orchestration (`advanced: true` + `blocks` supporting arbitrary
//      arrangement of system, user, assistant, original_system, and original blocks
//      across Anthropic, OpenAI Chat, OpenAI Responses, and Google Gemini protocols)
//   5. Flexible regex find & replace (`regexes`) with direction control (request -> upstream,
//      response -> client, or both) and granular scope control (custom, original, all, or
//      specific targeted entries including individual blocks, original system/user/assistant,
//      response text, and response thinking)
//   6. Full backwards compatibility with flat single-rule options and legacy `rules: [...]` configs,
//      plus WeakMap-cached rule & RegExp compilation for minimal gateway overhead.

const OPTIONS_CACHE = typeof WeakMap === "function" ? new WeakMap() : null

export function onRequest(body, ctx) {
  if (!isPlainObject(body)) return
  const rules = getNormalizedRules(ctx && ctx.options)
  if (!rules.length) return

  const state = ctx && ctx.state && typeof ctx.state === "object" ? ctx.state : null
  const applied = state ? (state.applied = state.applied || {}) : {}
  if (state) {
    state.requestModel = String(body.model ?? (ctx && ctx.model) ?? "")
    state.responseRegexes = null
  }

  let current = body
  let changed = false

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]
    if (!rule.hasRequestEffect) continue
    if (!matchesAgents(rule.agents, ctx)) continue

    // Rules scoped by provider ID can only be evaluated once novadesk picks an
    // upstream candidate in onProvider. Defer this rule and any rules ordered
    // after it so rule ordering remains strictly deterministic.
    if (rule.needsProvider) break

    if (rule.models.length > 0) {
      const reqModel = String(current.model ?? (ctx && ctx.model) ?? "")
      if (!matchesModels(reqModel, rule.modelMatchers)) {
        // Might be a routing group ("group/..."); leave unapplied so onProvider
        // can evaluate the concrete routed model on each candidate try.
        continue
      }
    }

    applied[rule.index] = true
    const next = applyRule(current, ctx && ctx.protocol, rule)
    if (next !== undefined) {
      current = next
      changed = true
    }
  }

  return changed ? current : undefined
}

export function onProvider(body, ctx) {
  if (!isPlainObject(body)) return
  const rules = getNormalizedRules(ctx && ctx.options)
  if (!rules.length) return

  const state = ctx && ctx.state && typeof ctx.state === "object" ? ctx.state : null
  const applied = state && state.applied ? state.applied : {}
  const provider = (ctx && ctx.provider) || {}
  if (state) {
    state.provider = provider
    state.responseRegexes = null
  }

  let current = body
  let changed = false

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]
    if (!rule.hasRequestEffect) continue
    if (applied[rule.index]) continue
    if (!matchesAgents(rule.agents, ctx)) continue
    if (!matchesProviders(rule.providerMatchers, provider)) continue

    if (rule.models.length > 0) {
      if (!matchesRuleModel(rule.modelMatchers, provider, String(current.model ?? (ctx && ctx.model) ?? ""))) {
        continue
      }
    }

    const next = applyRule(current, ctx && ctx.protocol, rule)
    if (next !== undefined) {
      current = next
      changed = true
    }
  }

  return changed ? current : undefined
}

export function onResponse(body, ctx) {
  if (!isPlainObject(body)) return
  if (ctx && typeof ctx.status === "number" && ctx.status >= 400) return
  const regexes = resolveResponseRegexes(ctx)
  if (!regexes.length) return
  return applyResponse(body, regexes)
}

export function onEvent(ev, ctx) {
  if (!isPlainObject(ev)) return
  const regexes = resolveResponseRegexes(ctx)
  if (!regexes.length) return
  return applyEvent(ev, regexes)
}

// ---------------------------------------------------------------------------
// Options & rule normalization
// ---------------------------------------------------------------------------

function isPlainObject(v) {
  return Boolean(v && typeof v === "object" && !Array.isArray(v))
}

function stringList(raw) {
  if (typeof raw === "string") {
    const s = raw.trim()
    return s ? [s] : []
  }
  if (!Array.isArray(raw)) return []
  const out = []
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== "string") continue
    const s = raw[i].trim()
    if (s) out.push(s)
  }
  return out
}

function getNormalizedRules(options) {
  if (!isPlainObject(options) || options.enabled === false) return []
  if (OPTIONS_CACHE) {
    const cached = OPTIONS_CACHE.get(options)
    if (cached) return cached
  }
  const rules = normalizeRules(options)
  if (OPTIONS_CACHE) OPTIONS_CACHE.set(options, rules)
  return rules
}

function normalizeScopeMode(rawMode) {
  if (typeof rawMode !== "string") return ""
  const s = rawMode.trim().toLowerCase()
  if (s === "global" || s === "all") return "global"
  if (s === "custom" || s === "filtered") return "custom"
  return ""
}

function resolveActivePreset(options) {
  const list = options.presets
  if (!Array.isArray(list) || !list.length) return null
  const activeId = typeof options.active_preset === "string"
    ? options.active_preset.trim()
    : (typeof options.activePreset === "string" ? options.activePreset.trim() : "")
  if (activeId) {
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      if (isPlainObject(p) && typeof p.id === "string" && p.id.trim() === activeId) {
        return p
      }
    }
  }
  for (let i = 0; i < list.length; i++) {
    if (isPlainObject(list[i])) return list[i]
  }
  return null
}

function normalizeRules(options) {
  if (!isPlainObject(options) || options.enabled === false) return []

  // Preset schema: single active preset controlled by master switch
  if (Array.isArray(options.presets)) {
    const active = resolveActivePreset(options)
    if (!active) return []
    const rule = normalizeRule(active, 0)
    return rule.hasEffect ? [rule] : []
  }

  // Legacy multi-rule or flat official system-prompt schema
  const source = Array.isArray(options.rules) ? options.rules : [options]
  const out = []
  for (let i = 0; i < source.length; i++) {
    const raw = source[i]
    if (!isPlainObject(raw) || raw.enabled === false) continue
    const rule = normalizeRule(raw, i)
    if (rule.hasEffect) out.push(rule)
  }
  return out
}

function normalizePosition(pos) {
  if (pos === "prepend") return "prepend"
  if (pos === "replace") return "replace"
  return "append"
}

function compileWildcardMatchers(list) {
  const out = []
  for (let i = 0; i < list.length; i++) {
    const p = list[i]
    if (!p) continue
    if (p.indexOf("*") >= 0) {
      out.push({ raw: p, lower: p.toLowerCase(), re: wildcardToRegExp(p) })
    } else {
      out.push({ raw: p, lower: p.toLowerCase(), re: null })
    }
  }
  return out
}

function normalizeRule(r, index) {
  const scopeMode = normalizeScopeMode(r.scope_mode !== undefined ? r.scope_mode : r.scopeMode)
  const isGlobal = scopeMode === "global"
  const providers = isGlobal ? [] : stringList(r.providers !== undefined ? r.providers : r.provider)
  const models = isGlobal ? [] : stringList(r.models !== undefined ? r.models : r.model).map((m) => m.toLowerCase())
  const agents = isGlobal ? [] : stringList(r.agents !== undefined ? r.agents : r.agent).map((a) => a.toLowerCase())
  const systemPrompt =
    typeof r.system_prompt === "string" ? r.system_prompt
      : typeof r.systemPrompt === "string" ? r.systemPrompt
        : ""
  const advanced = r.advanced === true
  const override = Boolean(r.override)
  const position = normalizePosition(r.position)
  const keepOriginalSystem = r.keep_original_system !== false && r.keepOriginalSystem !== false
  const blocks = Array.isArray(r.blocks) ? normalizeBlocks(r.blocks) : []
  const rawRegexes = Array.isArray(r.regexes) ? r.regexes : (Array.isArray(r.regex_rules) ? r.regex_rules : [])
  const regexes = normalizeRegexes(rawRegexes)
  const requestRegexes = []
  const responseRegexes = []
  for (let i = 0; i < regexes.length; i++) {
    const rx = regexes[i]
    if (rx.direction === "request" || rx.direction === "both") requestRegexes.push(rx)
    if (rx.direction === "response" || rx.direction === "both") responseRegexes.push(rx)
  }

  const rule = {
    index,
    scopeMode: isGlobal ? "global" : "custom",
    providers,
    providerMatchers: compileWildcardMatchers(providers),
    models,
    modelMatchers: compileWildcardMatchers(models),
    agents,
    advanced,
    systemPrompt,
    override,
    position,
    keepOriginalSystem,
    blocks,
    regexes,
    requestRegexes,
    responseRegexes,
    needsProvider: providers.length > 0,
    hasPromptEffect: false,
    hasRequestEffect: false,
    hasResponseEffect: responseRegexes.length > 0,
    hasEffect: false,
  }
  rule.hasPromptEffect = hasPromptEffect(rule)
  rule.hasRequestEffect = rule.hasPromptEffect || requestRegexes.length > 0
  rule.hasEffect = rule.hasRequestEffect || rule.hasResponseEffect
  return rule
}

function normalizeRole(role) {
  if (typeof role !== "string") return ""
  switch (role.trim().toLowerCase()) {
    case "system":
      return "system"
    case "user":
      return "user"
    case "assistant":
    case "model":
      return "assistant"
    case "original_system":
    case "orig_system":
    case "originalsystem":
      return "original_system"
    case "original":
    case "original_messages":
    case "messages":
    case "orig":
      return "original"
    default:
      return ""
  }
}

function normalizeBlocks(rawBlocks) {
  const out = []
  for (let i = 0; i < rawBlocks.length; i++) {
    const b = rawBlocks[i]
    if (!isPlainObject(b)) continue
    const role = normalizeRole(b.role !== undefined ? b.role : b.type)
    if (!role) continue
    out.push({
      id: typeof b.id === "string" ? b.id.trim() : "",
      role,
      content: typeof b.content === "string" ? b.content : "",
      enabled: b.enabled !== false,
    })
  }
  return out
}

function normalizeRegexDirection(dir) {
  if (typeof dir !== "string") return "request"
  switch (dir.trim().toLowerCase()) {
    case "response":
    case "client":
    case "downstream":
    case "reply":
      return "response"
    case "both":
    case "all":
      return "both"
    default:
      return "request"
  }
}

function normalizeRegexScope(scope) {
  if (typeof scope !== "string") return "all"
  switch (scope.trim().toLowerCase()) {
    case "custom":
      return "custom"
    case "original":
    case "orig":
      return "original"
    case "targets":
    case "target":
    case "entries":
    case "specific":
      return "targets"
    default:
      return "all"
  }
}

function sanitizeRegexFlags(raw) {
  if (typeof raw !== "string") return "g"
  const allowed = "gimsu"
  let out = ""
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (allowed.indexOf(ch) >= 0 && out.indexOf(ch) < 0) out += ch
  }
  return out
}

function normalizeRegexes(rawRegexes) {
  const out = []
  for (let i = 0; i < rawRegexes.length; i++) {
    const raw = rawRegexes[i]
    if (!isPlainObject(raw) || raw.enabled === false) continue
    const pattern = typeof raw.pattern === "string" ? raw.pattern
      : typeof raw.find === "string" ? raw.find : ""
    if (!pattern) continue
    const flags = sanitizeRegexFlags(raw.flags !== undefined ? raw.flags : "g")
    let re
    try {
      re = new RegExp(pattern, flags)
    } catch (_) {
      continue
    }
    const replacement = typeof raw.replacement === "string" ? raw.replacement
      : typeof raw.replace === "string" ? raw.replace : ""
    const direction = normalizeRegexDirection(raw.direction)
    const scope = normalizeRegexScope(raw.scope)
    const targets = stringList(raw.targets !== undefined ? raw.targets : raw.target)
    if (scope === "targets" && !targets.length) continue
    out.push({
      id: typeof raw.id === "string" ? raw.id.trim() : "",
      pattern,
      flags,
      re,
      replacement,
      direction,
      scope,
      targets,
    })
  }
  return out
}

function hasPromptEffect(rule) {
  if (!rule.advanced) {
    return rule.systemPrompt.length > 0
  }
  let hasOrigSysMarker = false
  let origSysDisabled = false
  let hasOrigMarker = false
  let origDisabled = false
  for (let i = 0; i < rule.blocks.length; i++) {
    const b = rule.blocks[i]
    if (b.role === "original_system") {
      hasOrigSysMarker = true
      if (!b.enabled) origSysDisabled = true
      continue
    }
    if (b.role === "original") {
      hasOrigMarker = true
      if (!b.enabled) origDisabled = true
      continue
    }
    if (b.enabled && b.content.length > 0) return true
  }
  if (origSysDisabled || (!hasOrigSysMarker && !rule.keepOriginalSystem)) return true
  if (hasOrigMarker && origDisabled) return true
  return false
}

// ---------------------------------------------------------------------------
// Matching: agents, models, providers
// ---------------------------------------------------------------------------

function matchesAgents(agents, ctx) {
  if (!agents.length) return true
  const direct = ctx && typeof ctx.agent === "string" ? ctx.agent.trim().toLowerCase() : ""
  if (direct && agents.indexOf(direct) >= 0) return true
  const caller = ctx && ctx.caller && typeof ctx.caller.agent === "string" ? ctx.caller.agent.trim().toLowerCase() : ""
  if (caller && (!direct || direct === "novadesk") && agents.indexOf(caller) >= 0) return true
  return false
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function wildcardToRegExp(pattern) {
  const parts = pattern.split("*").map(escapeRegExp)
  return new RegExp("^" + parts.join(".*") + "$", "i")
}

// Matches a prefix against the whole model ID or after any "/" segment
// (compatible with official @novadesk-community/middleware-system-prompt),
// plus optional "*" glob matching when a pattern contains "*".
function matchesModels(id, matchers) {
  const s = String(id || "").toLowerCase()
  if (!s) return false
  const starts = [0]
  for (let i = s.indexOf("/"); i >= 0; i = s.indexOf("/", i + 1)) {
    starts.push(i + 1)
  }
  for (let i = 0; i < matchers.length; i++) {
    const m = matchers[i]
    if (m.re) {
      for (let j = 0; j < starts.length; j++) {
        if (m.re.test(s.slice(starts[j]))) return true
      }
    } else {
      for (let j = 0; j < starts.length; j++) {
        if (s.startsWith(m.lower, starts[j])) return true
      }
    }
  }
  return false
}

function matchesRuleModel(modelMatchers, provider, fallbackModel) {
  const pm = provider && typeof provider.model === "string" ? provider.model : ""
  if (pm) {
    if (matchesModels(pm, modelMatchers)) return true
    if (provider && provider.id && matchesModels(provider.id + "/" + pm, modelMatchers)) return true
    return false
  }
  return matchesModels(fallbackModel, modelMatchers)
}

function matchesProviders(matchers, provider) {
  if (!matchers.length) return true
  const id = provider && typeof provider.id === "string" ? provider.id.trim() : ""
  if (!id) return false
  const lower = id.toLowerCase()
  for (let i = 0; i < matchers.length; i++) {
    const m = matchers[i]
    if (m.re ? m.re.test(id) : lower === m.lower) return true
  }
  return false
}

function resolveResponseRegexes(ctx) {
  const state = ctx && ctx.state && typeof ctx.state === "object" ? ctx.state : null
  if (state && Array.isArray(state.responseRegexes)) {
    return state.responseRegexes
  }
  const rules = getNormalizedRules(ctx && ctx.options)
  if (!rules.length) {
    if (state) state.responseRegexes = []
    return []
  }
  const provider = (ctx && ctx.provider) || (state && state.provider) || {}
  const fallbackModel = (state && typeof state.requestModel === "string" && state.requestModel)
    ? state.requestModel
    : String((ctx && ctx.model) ?? "")
  const out = []

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]
    if (!rule.hasResponseEffect) continue
    if (!matchesAgents(rule.agents, ctx)) continue
    if (!matchesProviders(rule.providerMatchers, provider)) continue
    if (rule.models.length > 0 && !matchesRuleModel(rule.modelMatchers, provider, fallbackModel)) continue
    for (let j = 0; j < rule.responseRegexes.length; j++) {
      out.push(rule.responseRegexes[j])
    }
  }

  if (state) state.responseRegexes = out
  return out
}

// ---------------------------------------------------------------------------
// Regex matching & rewriting helpers
// ---------------------------------------------------------------------------

function collectRequestRegexes(rule) {
  if (!rule) return []
  if (Array.isArray(rule.requestRegexes)) return rule.requestRegexes
  const out = []
  if (!Array.isArray(rule.regexes)) return out
  for (let i = 0; i < rule.regexes.length; i++) {
    const rx = rule.regexes[i]
    if (rx.direction === "request" || rx.direction === "both") out.push(rx)
  }
  return out
}

function regexMatchesRequestTarget(rx, kind, blockId, blockRole) {
  if (rx.direction !== "request" && rx.direction !== "both") return false
  if (rx.scope === "all") return true
  if (rx.scope === "original") {
    return kind === "original_system" || kind === "original_user" || kind === "original_assistant" || kind === "original_other"
  }
  if (rx.scope === "custom") {
    return kind === "custom_system" || kind === "custom_block"
  }
  if (rx.scope === "targets") {
    const t = rx.targets
    if (!t.length) return false
    if (kind === "original_system") return t.indexOf("original_system") >= 0
    if (kind === "original_user") return t.indexOf("original") >= 0 || t.indexOf("original_user") >= 0
    if (kind === "original_assistant") return t.indexOf("original") >= 0 || t.indexOf("original_assistant") >= 0
    if (kind === "original_other") return t.indexOf("original") >= 0
    if (kind === "custom_system") return t.indexOf("custom_system") >= 0
    if (kind === "custom_block") {
      if (blockId && (t.indexOf("block:" + blockId) >= 0 || t.indexOf(blockId) >= 0)) return true
      if (blockRole === "system" && t.indexOf("custom_system") >= 0) return true
      return false
    }
  }
  return false
}

function applyRequestRegexToString(text, regexes, kind, blockId, blockRole) {
  if (typeof text !== "string" || !regexes.length) return text
  let out = text
  for (let i = 0; i < regexes.length; i++) {
    const rx = regexes[i]
    if (!regexMatchesRequestTarget(rx, kind, blockId, blockRole)) continue
    rx.re.lastIndex = 0
    out = out.replace(rx.re, rx.replacement)
  }
  return out
}

function applyRegexToContentField(msg, regexes, kind, textTypes) {
  if (!isPlainObject(msg)) return false
  let changed = false
  if (typeof msg.content === "string") {
    const next = applyRequestRegexToString(msg.content, regexes, kind, "", "")
    if (next !== msg.content) {
      msg.content = next
      changed = true
    }
  } else if (Array.isArray(msg.content)) {
    for (let i = 0; i < msg.content.length; i++) {
      const part = msg.content[i]
      if (!isPlainObject(part) || typeof part.text !== "string") continue
      if (textTypes && textTypes.indexOf(part.type) < 0) continue
      const next = applyRequestRegexToString(part.text, regexes, kind, "", "")
      if (next !== part.text) {
        part.text = next
        changed = true
      }
    }
  }
  return changed
}

function applyRegexToOriginalRequest(body, protocol, regexes, opts) {
  if (!regexes.length) return false
  const incSys = !opts || opts.includeOriginalSystem !== false
  const incMsg = !opts || opts.includeOriginalMessages !== false
  let changed = false

  switch (protocol) {
    case "anthropic": {
      if (incSys) {
        if (typeof body.system === "string") {
          const next = applyRequestRegexToString(body.system, regexes, "original_system", "", "")
          if (next !== body.system) {
            body.system = next
            changed = true
          }
        } else if (Array.isArray(body.system)) {
          for (let i = 0; i < body.system.length; i++) {
            const b = body.system[i]
            if (!isPlainObject(b) || b.type !== "text" || typeof b.text !== "string") continue
            const next = applyRequestRegexToString(b.text, regexes, "original_system", "", "")
            if (next !== b.text) {
              b.text = next
              changed = true
            }
          }
        }
      }
      if (incMsg && Array.isArray(body.messages)) {
        for (let i = 0; i < body.messages.length; i++) {
          const m = body.messages[i]
          if (!isPlainObject(m)) continue
          const kind = m.role === "user" ? "original_user"
            : m.role === "assistant" ? "original_assistant" : "original_other"
          if (applyRegexToContentField(m, regexes, kind, ["text"])) changed = true
        }
      }
      return changed
    }

    case "chat": {
      if (!Array.isArray(body.messages)) return false
      let splitAt = 0
      while (
        splitAt < body.messages.length &&
        body.messages[splitAt] &&
        (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
      ) {
        splitAt++
      }
      if (incSys) {
        for (let i = 0; i < splitAt; i++) {
          if (applyRegexToContentField(body.messages[i], regexes, "original_system", ["text"])) changed = true
        }
      }
      if (incMsg) {
        for (let i = splitAt; i < body.messages.length; i++) {
          const m = body.messages[i]
          if (!isPlainObject(m)) continue
          const kind = m.role === "user" ? "original_user"
            : m.role === "assistant" ? "original_assistant" : "original_other"
          if (applyRegexToContentField(m, regexes, kind, ["text"])) changed = true
        }
      }
      return changed
    }

    case "responses": {
      if (incSys && typeof body.instructions === "string") {
        const next = applyRequestRegexToString(body.instructions, regexes, "original_system", "", "")
        if (next !== body.instructions) {
          body.instructions = next
          changed = true
        }
      }
      if (typeof body.input === "string") {
        if (incMsg) {
          const next = applyRequestRegexToString(body.input, regexes, "original_user", "", "")
          if (next !== body.input) {
            body.input = next
            changed = true
          }
        }
      } else if (Array.isArray(body.input)) {
        for (let i = 0; i < body.input.length; i++) {
          const it = body.input[i]
          if (!isPlainObject(it)) continue
          if (it.type && it.type !== "message") continue
          const r = it.role
          if (r === "system" || r === "developer") {
            if (incSys && applyRegexToContentField(it, regexes, "original_system", ["input_text", "output_text", "text"])) {
              changed = true
            }
          } else if (incMsg) {
            const kind = r === "user" ? "original_user"
              : r === "assistant" ? "original_assistant" : "original_other"
            if (applyRegexToContentField(it, regexes, kind, ["input_text", "output_text", "text"])) {
              changed = true
            }
          }
        }
      }
      return changed
    }

    case "gemini": {
      const key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
      const s = body[key]
      if (incSys && isPlainObject(s) && Array.isArray(s.parts)) {
        for (let i = 0; i < s.parts.length; i++) {
          const p = s.parts[i]
          if (!isPlainObject(p) || typeof p.text !== "string" || p.thought === true) continue
          const next = applyRequestRegexToString(p.text, regexes, "original_system", "", "")
          if (next !== p.text) {
            p.text = next
            changed = true
          }
        }
      }
      if (incMsg && Array.isArray(body.contents)) {
        for (let i = 0; i < body.contents.length; i++) {
          const c = body.contents[i]
          if (!isPlainObject(c) || !Array.isArray(c.parts)) continue
          const kind = (c.role === "model" || c.role === "assistant") ? "original_assistant"
            : (!c.role || c.role === "user") ? "original_user" : "original_other"
          for (let j = 0; j < c.parts.length; j++) {
            const p = c.parts[j]
            if (!isPlainObject(p) || typeof p.text !== "string" || p.thought === true) continue
            const next = applyRequestRegexToString(p.text, regexes, kind, "", "")
            if (next !== p.text) {
              p.text = next
              changed = true
            }
          }
        }
      }
      return changed
    }
  }
  return false
}

function regexMatchesResponseTarget(rx, kind) {
  if (rx.direction !== "response" && rx.direction !== "both") return false
  if (rx.scope === "targets") {
    return rx.targets.indexOf(kind) >= 0
  }
  if (rx.scope === "custom" && rx.direction === "response") return false
  return kind === "response_text"
}

function applyResponseRegexToString(text, regexes, kind) {
  if (typeof text !== "string" || !regexes.length) return text
  let out = text
  for (let i = 0; i < regexes.length; i++) {
    const rx = regexes[i]
    if (!regexMatchesResponseTarget(rx, kind)) continue
    rx.re.lastIndex = 0
    out = out.replace(rx.re, rx.replacement)
  }
  return out
}

function rewriteField(obj, key, regexes, kind) {
  if (!isPlainObject(obj) || typeof obj[key] !== "string") return false
  const next = applyResponseRegexToString(obj[key], regexes, kind)
  if (next === obj[key]) return false
  obj[key] = next
  return true
}

function rewriteResponsesOutputItem(it, regexes) {
  if (!isPlainObject(it)) return false
  let changed = false
  if (Array.isArray(it.content)) {
    for (let i = 0; i < it.content.length; i++) {
      const p = it.content[i]
      if (!isPlainObject(p)) continue
      if (p.type === "output_text" || p.type === "text") {
        if (rewriteField(p, "text", regexes, "response_text")) changed = true
      }
    }
  }
  if (it.type === "reasoning" && Array.isArray(it.summary)) {
    for (let i = 0; i < it.summary.length; i++) {
      const p = it.summary[i]
      if (isPlainObject(p) && p.type === "summary_text") {
        if (rewriteField(p, "text", regexes, "response_thinking")) changed = true
      }
    }
  }
  return changed
}

function rewriteGeminiCandidates(candidates, regexes) {
  let changed = false
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    if (!isPlainObject(c) || !isPlainObject(c.content) || !Array.isArray(c.content.parts)) continue
    for (let j = 0; j < c.content.parts.length; j++) {
      const p = c.content.parts[j]
      if (!isPlainObject(p) || typeof p.text !== "string") continue
      const kind = p.thought === true ? "response_thinking" : "response_text"
      if (rewriteField(p, "text", regexes, kind)) changed = true
    }
  }
  return changed
}

export function applyResponse(body, regexes) {
  if (!isPlainObject(body) || !Array.isArray(regexes) || !regexes.length) return
  let changed = false

  // Anthropic Messages response
  if (Array.isArray(body.content)) {
    for (let i = 0; i < body.content.length; i++) {
      const b = body.content[i]
      if (!isPlainObject(b)) continue
      if (b.type === "text" && rewriteField(b, "text", regexes, "response_text")) changed = true
      else if (b.type === "thinking" && rewriteField(b, "thinking", regexes, "response_thinking")) changed = true
    }
  }

  // OpenAI Chat Completions response
  if (Array.isArray(body.choices)) {
    for (let i = 0; i < body.choices.length; i++) {
      const m = body.choices[i] && body.choices[i].message
      if (!isPlainObject(m)) continue
      if (typeof m.content === "string") {
        if (rewriteField(m, "content", regexes, "response_text")) changed = true
      } else if (Array.isArray(m.content)) {
        for (let j = 0; j < m.content.length; j++) {
          const p = m.content[j]
          if (isPlainObject(p) && p.type === "text" && rewriteField(p, "text", regexes, "response_text")) {
            changed = true
          }
        }
      }
      if (rewriteField(m, "reasoning_content", regexes, "response_thinking")) changed = true
      if (rewriteField(m, "reasoning", regexes, "response_thinking")) changed = true
    }
  }

  // OpenAI Responses response
  if (Array.isArray(body.output)) {
    for (let i = 0; i < body.output.length; i++) {
      if (rewriteResponsesOutputItem(body.output[i], regexes)) changed = true
    }
  }

  // Google Gemini response
  if (Array.isArray(body.candidates)) {
    if (rewriteGeminiCandidates(body.candidates, regexes)) changed = true
  }

  return changed ? body : undefined
}

export function applyEvent(ev, regexes) {
  if (!isPlainObject(ev) || !Array.isArray(regexes) || !regexes.length) return
  let changed = false

  // Anthropic SSE events
  if (ev.type === "content_block_delta" && isPlainObject(ev.delta)) {
    if (ev.delta.type === "thinking_delta") {
      if (rewriteField(ev.delta, "thinking", regexes, "response_thinking")) changed = true
    } else if (ev.delta.type === "text_delta" || typeof ev.delta.text === "string") {
      if (rewriteField(ev.delta, "text", regexes, "response_text")) changed = true
    }
  } else if (ev.type === "content_block_start" && isPlainObject(ev.content_block)) {
    if (ev.content_block.type === "text") {
      if (rewriteField(ev.content_block, "text", regexes, "response_text")) changed = true
    } else if (ev.content_block.type === "thinking") {
      if (rewriteField(ev.content_block, "thinking", regexes, "response_thinking")) changed = true
    }
  }
  // OpenAI Responses SSE events
  else if (ev.type === "response.output_text.delta") {
    if (rewriteField(ev, "delta", regexes, "response_text")) changed = true
  } else if (ev.type === "response.output_text.done") {
    if (rewriteField(ev, "text", regexes, "response_text")) changed = true
  } else if (ev.type === "response.reasoning_summary_text.delta") {
    if (rewriteField(ev, "delta", regexes, "response_thinking")) changed = true
  } else if (ev.type === "response.reasoning_summary_text.done") {
    if (rewriteField(ev, "text", regexes, "response_thinking")) changed = true
  } else if (ev.type === "response.content_part.done" && isPlainObject(ev.part)) {
    if ((ev.part.type === "output_text" || ev.part.type === "text") && rewriteField(ev.part, "text", regexes, "response_text")) {
      changed = true
    }
  } else if (ev.type === "response.output_item.done" && isPlainObject(ev.item)) {
    if (rewriteResponsesOutputItem(ev.item, regexes)) changed = true
  } else if (ev.type === "response.completed" && isPlainObject(ev.response) && Array.isArray(ev.response.output)) {
    for (let i = 0; i < ev.response.output.length; i++) {
      if (rewriteResponsesOutputItem(ev.response.output[i], regexes)) changed = true
    }
  }
  // OpenAI Chat SSE chunks
  else if (Array.isArray(ev.choices)) {
    for (let i = 0; i < ev.choices.length; i++) {
      const d = ev.choices[i] && ev.choices[i].delta
      if (!isPlainObject(d)) continue
      if (rewriteField(d, "content", regexes, "response_text")) changed = true
      if (rewriteField(d, "reasoning_content", regexes, "response_thinking")) changed = true
      if (rewriteField(d, "reasoning", regexes, "response_thinking")) changed = true
    }
  }
  // Google Gemini SSE chunks
  else if (Array.isArray(ev.candidates)) {
    if (rewriteGeminiCandidates(ev.candidates, regexes)) changed = true
  }

  return changed ? ev : undefined
}

// ---------------------------------------------------------------------------
// Prompt injection: Simple mode (official-compatible + replace) & Advanced orchestration
// ---------------------------------------------------------------------------

export function applyRule(body, protocol, rule) {
  if (!rule.advanced) {
    return applySimple(body, protocol, rule)
  }
  return applyAdvanced(body, protocol, rule)
}

function hasExistingSystemPrompt(body, protocol) {
  switch (protocol) {
    case "anthropic": {
      const s = body.system
      return !(s === undefined || s === null || s === "" || (Array.isArray(s) && !s.length))
    }
    case "chat": {
      if (!Array.isArray(body.messages)) return false
      const first = body.messages[0]
      return Boolean(first && (first.role === "system" || first.role === "developer"))
    }
    case "responses":
      return typeof body.instructions === "string" && body.instructions.length > 0
    case "gemini": {
      const key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
      const s = body[key]
      return Boolean(s && Array.isArray(s.parts) && s.parts.length > 0)
    }
  }
  return false
}

function clearSimpleSystem(body, protocol) {
  switch (protocol) {
    case "anthropic":
      if ("system" in body) {
        delete body.system
        return body
      }
      return
    case "chat": {
      if (!Array.isArray(body.messages)) return
      let splitAt = 0
      while (
        splitAt < body.messages.length &&
        body.messages[splitAt] &&
        (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
      ) {
        splitAt++
      }
      if (splitAt > 0) {
        body.messages = body.messages.slice(splitAt)
        return body
      }
      return
    }
    case "responses":
      if ("instructions" in body) {
        delete body.instructions
        return body
      }
      return
    case "gemini": {
      const key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
      if (key in body) {
        delete body[key]
        return body
      }
      return
    }
  }
}

function applySimple(body, protocol, rule) {
  const reqRegexes = collectRequestRegexes(rule)
  const rawPrompt = rule.systemPrompt
  const pos = rule.position
  const over = rule.override

  const hasExisting = hasExistingSystemPrompt(body, protocol)
  const willInject = Boolean(rawPrompt) && (!hasExisting || over)
  const keptOrigSys = !(willInject && hasExisting && pos === "replace")

  const origChanged = applyRegexToOriginalRequest(body, protocol, reqRegexes, {
    includeOriginalSystem: keptOrigSys,
    includeOriginalMessages: true,
  })

  if (!willInject) {
    return origChanged ? body : undefined
  }

  const prompt = reqRegexes.length
    ? applyRequestRegexToString(rawPrompt, reqRegexes, "custom_system", "", "system")
    : rawPrompt

  let promptResult
  if (!prompt) {
    if (hasExisting && pos === "replace") {
      promptResult = clearSimpleSystem(body, protocol)
    }
  } else {
    switch (protocol) {
      case "anthropic":
        promptResult = simpleAnthropic(body, prompt, over, pos)
        break
      case "chat":
        promptResult = simpleChat(body, prompt, over, pos)
        break
      case "responses":
        promptResult = simpleResponses(body, prompt, over, pos)
        break
      case "gemini":
        promptResult = simpleGemini(body, prompt, over, pos)
        break
    }
  }

  return (promptResult !== undefined || origChanged) ? body : undefined
}

function simpleAnthropic(body, prompt, over, pos) {
  const s = body.system
  if (s === undefined || s === null || s === "" || (Array.isArray(s) && !s.length)) {
    body.system = prompt
    return body
  }
  if (!over) return
  if (pos === "replace") {
    body.system = prompt
    return body
  }
  const before = pos === "prepend"
  if (typeof s === "string") {
    body.system = before ? prompt + "\n" + s : s + "\n" + prompt
  } else if (Array.isArray(s)) {
    const block = { type: "text", text: prompt }
    if (before) s.unshift(block)
    else s.push(block)
  } else {
    return
  }
  return body
}

function simpleChat(body, prompt, over, pos) {
  if (!Array.isArray(body.messages)) return
  const first = body.messages[0]
  if (!first || (first.role !== "system" && first.role !== "developer")) {
    body.messages.unshift({ role: "system", content: prompt })
    return body
  }
  if (!over) return
  if (pos === "replace") {
    let splitAt = 0
    while (
      splitAt < body.messages.length &&
      body.messages[splitAt] &&
      (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
    ) {
      splitAt++
    }
    body.messages = [{ role: "system", content: prompt }].concat(body.messages.slice(splitAt))
    return body
  }
  const before = pos === "prepend"
  if (typeof first.content === "string") {
    first.content = before ? prompt + "\n" + first.content : first.content + "\n" + prompt
  } else if (Array.isArray(first.content)) {
    const part = { type: "text", text: prompt }
    if (before) first.content.unshift(part)
    else first.content.push(part)
  } else {
    return
  }
  return body
}

function simpleResponses(body, prompt, over, pos) {
  const s = body.instructions
  if (typeof s !== "string" || !s) {
    body.instructions = prompt
    return body
  }
  if (!over) return
  if (pos === "replace") {
    body.instructions = prompt
    return body
  }
  const before = pos === "prepend"
  body.instructions = before ? prompt + "\n" + s : s + "\n" + prompt
  return body
}

function simpleGemini(body, prompt, over, pos) {
  const key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
  const s = body[key]
  if (!s || !Array.isArray(s.parts) || !s.parts.length) {
    body[key] = { parts: [{ text: prompt }] }
    return body
  }
  if (!over) return
  if (pos === "replace") {
    body[key] = { parts: [{ text: prompt }] }
    return body
  }
  if (pos === "prepend") s.parts.unshift({ text: prompt })
  else s.parts.push({ text: prompt })
  return body
}

// ---------------------------------------------------------------------------
// Advanced block orchestration
// ---------------------------------------------------------------------------

function resolveActiveBlocks(rule, reqRegexes) {
  const list = rule.blocks.slice()
  let hasOrigSys = false
  let hasOrig = false
  for (let i = 0; i < list.length; i++) {
    if (list[i].role === "original_system") hasOrigSys = true
    if (list[i].role === "original") hasOrig = true
  }

  // If the user hand-wrote blocks without specifying original_system, preserve
  // the agent's original system prompt by default (before custom system blocks
  // when position is "append", or after leading system blocks when "prepend").
  if (!hasOrigSys && rule.keepOriginalSystem) {
    if (rule.position === "prepend") {
      let insertAt = 0
      while (insertAt < list.length && list[insertAt].role === "system") insertAt++
      list.splice(insertAt, 0, { id: "", role: "original_system", content: "", enabled: true })
    } else {
      list.unshift({ id: "", role: "original_system", content: "", enabled: true })
    }
  }

  // Always preserve original conversation messages if the marker was omitted.
  if (!hasOrig) {
    list.push({ id: "", role: "original", content: "", enabled: true })
  }

  const active = []
  let keptOrigSys = false
  let keptOrig = false
  let hasCustom = false

  for (let i = 0; i < list.length; i++) {
    const b = list[i]
    if (!b.enabled) continue
    if (b.role === "original_system") {
      keptOrigSys = true
      active.push(b)
    } else if (b.role === "original") {
      keptOrig = true
      active.push(b)
    } else if (b.content.length > 0) {
      const nextContent = reqRegexes && reqRegexes.length
        ? applyRequestRegexToString(b.content, reqRegexes, "custom_block", b.id, b.role)
        : b.content
      if (nextContent.length > 0) {
        hasCustom = true
        active.push({ id: b.id, role: b.role, content: nextContent, enabled: true })
      }
    }
  }

  return {
    active,
    keptOrigSys,
    keptOrig,
    hasStructureEffect: hasCustom || !keptOrigSys || !keptOrig,
  }
}

function applyAdvanced(body, protocol, rule) {
  const reqRegexes = collectRequestRegexes(rule)
  const resolved = resolveActiveBlocks(rule, reqRegexes)

  const origChanged = applyRegexToOriginalRequest(body, protocol, reqRegexes, {
    includeOriginalSystem: resolved.keptOrigSys,
    includeOriginalMessages: resolved.keptOrig,
  })

  if (!resolved.hasStructureEffect) {
    return origChanged ? body : undefined
  }

  let promptResult
  switch (protocol) {
    case "anthropic":
      promptResult = advancedAnthropic(body, resolved.active)
      break
    case "chat":
      promptResult = advancedChat(body, resolved.active)
      break
    case "responses":
      promptResult = advancedResponses(body, resolved.active)
      break
    case "gemini":
      promptResult = advancedGemini(body, resolved.active)
      break
  }

  return (promptResult !== undefined || origChanged) ? body : undefined
}

function advancedChat(body, active) {
  if (!Array.isArray(body.messages)) return
  const origSystem = []
  let splitAt = 0
  while (
    splitAt < body.messages.length &&
    body.messages[splitAt] &&
    (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
  ) {
    origSystem.push(body.messages[splitAt])
    splitAt++
  }
  const origMessages = body.messages.slice(splitAt)

  const next = []
  for (let i = 0; i < active.length; i++) {
    const b = active[i]
    if (b.role === "original_system") {
      for (let j = 0; j < origSystem.length; j++) next.push(origSystem[j])
    } else if (b.role === "original") {
      for (let j = 0; j < origMessages.length; j++) next.push(origMessages[j])
    } else {
      next.push({ role: b.role, content: b.content })
    }
  }

  body.messages = next
  return body
}

function advancedAnthropic(body, active) {
  const origSys = body.system
  const origSysIsArray = Array.isArray(origSys) && origSys.length > 0
  const origSysIsString = typeof origSys === "string" && origSys.length > 0

  const sysBlocks = []
  const msgBlocks = []
  let includesOrigSys = false
  let hasCustomSys = false
  let hasCustomMsg = false
  let includesOrig = false

  for (let i = 0; i < active.length; i++) {
    const b = active[i]
    if (b.role === "system" || b.role === "original_system") {
      sysBlocks.push(b)
      if (b.role === "original_system") includesOrigSys = true
      else hasCustomSys = true
    } else {
      msgBlocks.push(b)
      if (b.role === "original") includesOrig = true
      else hasCustomMsg = true
    }
  }

  // Assemble top-level Anthropic `system` only when modified or original_system removed
  if (hasCustomSys || !includesOrigSys) {
    if (origSysIsArray && includesOrigSys) {
      const outSys = []
      for (let i = 0; i < sysBlocks.length; i++) {
        const b = sysBlocks[i]
        if (b.role === "original_system") {
          for (let j = 0; j < origSys.length; j++) outSys.push(origSys[j])
        } else {
          outSys.push({ type: "text", text: b.content })
        }
      }
      body.system = outSys
    } else {
      const textParts = []
      for (let i = 0; i < sysBlocks.length; i++) {
        const b = sysBlocks[i]
        if (b.role === "original_system") {
          if (origSysIsString) textParts.push(origSys)
        } else {
          textParts.push(b.content)
        }
      }
      if (textParts.length > 0) {
        body.system = textParts.join("\n")
      } else if ("system" in body) {
        delete body.system
      }
    }
  }

  // Assemble Anthropic `messages`
  if (hasCustomMsg || !includesOrig) {
    const origMessages = Array.isArray(body.messages) ? body.messages : []
    const nextMessages = []
    for (let i = 0; i < msgBlocks.length; i++) {
      const b = msgBlocks[i]
      if (b.role === "original") {
        for (let j = 0; j < origMessages.length; j++) nextMessages.push(origMessages[j])
      } else {
        nextMessages.push({ role: b.role, content: b.content })
      }
    }
    body.messages = nextMessages
  }

  return body
}

function advancedResponses(body, active) {
  const origInstructions = typeof body.instructions === "string" ? body.instructions : ""

  // Leading system/original_system blocks go into top-level `instructions`.
  // Any system blocks placed after user/assistant/original stay in exact position inside `input`.
  let firstConv = 0
  while (
    firstConv < active.length &&
    (active[firstConv].role === "system" || active[firstConv].role === "original_system")
  ) {
    firstConv++
  }

  const headParts = []
  let headIncludesOrigSys = false
  let headHasCustomSys = false
  for (let i = 0; i < firstConv; i++) {
    const b = active[i]
    if (b.role === "original_system") {
      headIncludesOrigSys = true
      if (origInstructions) headParts.push(origInstructions)
    } else {
      headHasCustomSys = true
      headParts.push(b.content)
    }
  }
  if (headHasCustomSys || !headIncludesOrigSys) {
    if (headParts.length > 0) {
      body.instructions = headParts.join("\n")
    } else if ("instructions" in body) {
      delete body.instructions
    }
  }

  const tail = active.slice(firstConv)
  const isUntouchedOrigOnly = tail.length === 1 && tail[0].role === "original"
  if (!isUntouchedOrigOnly) {
    let origItems
    if (Array.isArray(body.input)) {
      origItems = body.input
    } else if (typeof body.input === "string" && body.input.length > 0) {
      origItems = [{ role: "user", content: body.input }]
    } else {
      origItems = []
    }

    const nextInput = []
    for (let i = 0; i < tail.length; i++) {
      const b = tail[i]
      if (b.role === "original") {
        for (let j = 0; j < origItems.length; j++) nextInput.push(origItems[j])
      } else if (b.role === "original_system") {
        if (origInstructions) nextInput.push({ role: "system", content: origInstructions })
      } else {
        nextInput.push({ role: b.role, content: b.content })
      }
    }
    body.input = nextInput
  }

  return body
}

function advancedGemini(body, active) {
  const key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
  const origSysObj = body[key]
  const origSysParts = origSysObj && Array.isArray(origSysObj.parts) ? origSysObj.parts : []

  const sysBlocks = []
  const contentBlocks = []
  let includesOrigSys = false
  let hasCustomSys = false
  let hasCustomContent = false
  let includesOrig = false

  for (let i = 0; i < active.length; i++) {
    const b = active[i]
    if (b.role === "system" || b.role === "original_system") {
      sysBlocks.push(b)
      if (b.role === "original_system") includesOrigSys = true
      else hasCustomSys = true
    } else {
      contentBlocks.push(b)
      if (b.role === "original") includesOrig = true
      else hasCustomContent = true
    }
  }

  if (hasCustomSys || !includesOrigSys) {
    const nextSysParts = []
    for (let i = 0; i < sysBlocks.length; i++) {
      const b = sysBlocks[i]
      if (b.role === "original_system") {
        for (let j = 0; j < origSysParts.length; j++) nextSysParts.push(origSysParts[j])
      } else {
        nextSysParts.push({ text: b.content })
      }
    }

    if (nextSysParts.length > 0) {
      if (isPlainObject(origSysObj)) {
        body[key] = Object.assign({}, origSysObj, { parts: nextSysParts })
      } else {
        body[key] = { parts: nextSysParts }
      }
    } else if (key in body) {
      delete body[key]
    }
  }

  if (hasCustomContent || !includesOrig) {
    const origContents = Array.isArray(body.contents) ? body.contents : []
    const nextContents = []
    for (let i = 0; i < contentBlocks.length; i++) {
      const b = contentBlocks[i]
      if (b.role === "original") {
        for (let j = 0; j < origContents.length; j++) nextContents.push(origContents[j])
      } else if (b.role === "assistant") {
        nextContents.push({ role: "model", parts: [{ text: b.content }] })
      } else {
        nextContents.push({ role: "user", parts: [{ text: b.content }] })
      }
    }
    body.contents = nextContents
  }

  return body
}
