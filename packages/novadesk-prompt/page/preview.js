// Self-contained preview engine mirroring novadesk-prompt.middleware.js.
// Kept inside page/ so novadesk's sandboxed plugin-page CSP can load it directly.
(function () {
  "use strict"

  function isPlainObject(v) {
    return Boolean(v && typeof v === "object" && !Array.isArray(v))
  }

  function stringList(raw) {
    if (typeof raw === "string") {
      var s = raw.trim()
      return s ? [s] : []
    }
    if (!Array.isArray(raw)) return []
    var out = []
    for (var i = 0; i < raw.length; i++) {
      if (typeof raw[i] !== "string") continue
      var v = raw[i].trim()
      if (v) out.push(v)
    }
    return out
  }

  function normalizeRole(role) {
    if (typeof role !== "string") return ""
    switch (role.trim().toLowerCase()) {
      case "system": return "system"
      case "user": return "user"
      case "assistant":
      case "model": return "assistant"
      case "original_system":
      case "orig_system":
      case "originalsystem": return "original_system"
      case "original":
      case "original_messages":
      case "messages":
      case "orig": return "original"
      default: return ""
    }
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
      case "custom": return "custom"
      case "original":
      case "orig": return "original"
      case "targets":
      case "target":
      case "entries":
      case "specific": return "targets"
      default: return "all"
    }
  }

  function sanitizeRegexFlags(raw) {
    if (typeof raw !== "string") return "g"
    var allowed = "gimsu"
    var out = ""
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i]
      if (allowed.indexOf(ch) >= 0 && out.indexOf(ch) < 0) out += ch
    }
    return out
  }

  function normalizeRegexes(rawRegexes) {
    if (!Array.isArray(rawRegexes)) return []
    var out = []
    for (var i = 0; i < rawRegexes.length; i++) {
      var raw = rawRegexes[i]
      if (!isPlainObject(raw) || raw.enabled === false) continue
      var pattern = typeof raw.pattern === "string" ? raw.pattern
        : typeof raw.find === "string" ? raw.find : ""
      if (!pattern) continue
      var flags = sanitizeRegexFlags(raw.flags !== undefined ? raw.flags : "g")
      var re
      try {
        re = new RegExp(pattern, flags)
      } catch (_) {
        continue
      }
      var replacement = typeof raw.replacement === "string" ? raw.replacement
        : typeof raw.replace === "string" ? raw.replace : ""
      var direction = normalizeRegexDirection(raw.direction)
      var scope = normalizeRegexScope(raw.scope)
      var targets = stringList(raw.targets !== undefined ? raw.targets : raw.target)
      if (scope === "targets" && !targets.length) continue
      out.push({
        id: typeof raw.id === "string" ? raw.id.trim() : "",
        pattern: pattern,
        flags: flags,
        re: re,
        replacement: replacement,
        direction: direction,
        scope: scope,
        targets: targets,
      })
    }
    return out
  }

  function collectRequestRegexes(rule) {
    var all = normalizeRegexes(rule && (rule.regexes || rule.regex_rules))
    var out = []
    for (var i = 0; i < all.length; i++) {
      if (all[i].direction === "request" || all[i].direction === "both") out.push(all[i])
    }
    return out
  }

  function collectResponseRegexes(rule) {
    var all = normalizeRegexes(rule && (rule.regexes || rule.regex_rules))
    var out = []
    for (var i = 0; i < all.length; i++) {
      if (all[i].direction === "response" || all[i].direction === "both") out.push(all[i])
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
      var t = rx.targets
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
    var out = text
    for (var i = 0; i < regexes.length; i++) {
      var rx = regexes[i]
      if (!regexMatchesRequestTarget(rx, kind, blockId, blockRole)) continue
      rx.re.lastIndex = 0
      out = out.replace(rx.re, rx.replacement)
    }
    return out
  }

  function applyRegexToContentField(msg, regexes, kind, textTypes) {
    if (!isPlainObject(msg)) return false
    var changed = false
    if (typeof msg.content === "string") {
      var next = applyRequestRegexToString(msg.content, regexes, kind, "", "")
      if (next !== msg.content) {
        msg.content = next
        changed = true
      }
    } else if (Array.isArray(msg.content)) {
      for (var i = 0; i < msg.content.length; i++) {
        var part = msg.content[i]
        if (!isPlainObject(part) || typeof part.text !== "string") continue
        if (textTypes && textTypes.indexOf(part.type) < 0) continue
        var nextPart = applyRequestRegexToString(part.text, regexes, kind, "", "")
        if (nextPart !== part.text) {
          part.text = nextPart
          changed = true
        }
      }
    }
    return changed
  }

  function applyRegexToOriginalRequest(body, protocol, regexes, opts) {
    if (!regexes.length) return false
    var incSys = !opts || opts.includeOriginalSystem !== false
    var incMsg = !opts || opts.includeOriginalMessages !== false
    var changed = false

    if (protocol === "anthropic") {
      if (incSys) {
        if (typeof body.system === "string") {
          var ns = applyRequestRegexToString(body.system, regexes, "original_system", "", "")
          if (ns !== body.system) {
            body.system = ns
            changed = true
          }
        } else if (Array.isArray(body.system)) {
          for (var ai = 0; ai < body.system.length; ai++) {
            var ab = body.system[ai]
            if (!isPlainObject(ab) || ab.type !== "text" || typeof ab.text !== "string") continue
            var nt = applyRequestRegexToString(ab.text, regexes, "original_system", "", "")
            if (nt !== ab.text) {
              ab.text = nt
              changed = true
            }
          }
        }
      }
      if (incMsg && Array.isArray(body.messages)) {
        for (var am = 0; am < body.messages.length; am++) {
          var m = body.messages[am]
          if (!isPlainObject(m)) continue
          var mk = m.role === "user" ? "original_user"
            : m.role === "assistant" ? "original_assistant" : "original_other"
          if (applyRegexToContentField(m, regexes, mk, ["text"])) changed = true
        }
      }
      return changed
    }

    if (protocol === "chat") {
      if (!Array.isArray(body.messages)) return false
      var splitAt = 0
      while (
        splitAt < body.messages.length &&
        body.messages[splitAt] &&
        (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
      ) {
        splitAt++
      }
      if (incSys) {
        for (var cs = 0; cs < splitAt; cs++) {
          if (applyRegexToContentField(body.messages[cs], regexes, "original_system", ["text"])) changed = true
        }
      }
      if (incMsg) {
        for (var cm = splitAt; cm < body.messages.length; cm++) {
          var cmsg = body.messages[cm]
          if (!isPlainObject(cmsg)) continue
          var ck = cmsg.role === "user" ? "original_user"
            : cmsg.role === "assistant" ? "original_assistant" : "original_other"
          if (applyRegexToContentField(cmsg, regexes, ck, ["text"])) changed = true
        }
      }
      return changed
    }

    if (protocol === "responses") {
      if (incSys && typeof body.instructions === "string") {
        var ni = applyRequestRegexToString(body.instructions, regexes, "original_system", "", "")
        if (ni !== body.instructions) {
          body.instructions = ni
          changed = true
        }
      }
      if (typeof body.input === "string") {
        if (incMsg) {
          var nin = applyRequestRegexToString(body.input, regexes, "original_user", "", "")
          if (nin !== body.input) {
            body.input = nin
            changed = true
          }
        }
      } else if (Array.isArray(body.input)) {
        for (var ri = 0; ri < body.input.length; ri++) {
          var it = body.input[ri]
          if (!isPlainObject(it)) continue
          if (it.type && it.type !== "message") continue
          var rr = it.role
          if (rr === "system" || rr === "developer") {
            if (incSys && applyRegexToContentField(it, regexes, "original_system", ["input_text", "output_text", "text"])) {
              changed = true
            }
          } else if (incMsg) {
            var rk = rr === "user" ? "original_user"
              : rr === "assistant" ? "original_assistant" : "original_other"
            if (applyRegexToContentField(it, regexes, rk, ["input_text", "output_text", "text"])) changed = true
          }
        }
      }
      return changed
    }

    if (protocol === "gemini") {
      var key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
      var gs = body[key]
      if (incSys && isPlainObject(gs) && Array.isArray(gs.parts)) {
        for (var gsi = 0; gsi < gs.parts.length; gsi++) {
          var gp = gs.parts[gsi]
          if (!isPlainObject(gp) || typeof gp.text !== "string" || gp.thought === true) continue
          var gnt = applyRequestRegexToString(gp.text, regexes, "original_system", "", "")
          if (gnt !== gp.text) {
            gp.text = gnt
            changed = true
          }
        }
      }
      if (incMsg && Array.isArray(body.contents)) {
        for (var gci = 0; gci < body.contents.length; gci++) {
          var gc = body.contents[gci]
          if (!isPlainObject(gc) || !Array.isArray(gc.parts)) continue
          var gk = (gc.role === "model" || gc.role === "assistant") ? "original_assistant"
            : (!gc.role || gc.role === "user") ? "original_user" : "original_other"
          for (var gpi = 0; gpi < gc.parts.length; gpi++) {
            var gcp = gc.parts[gpi]
            if (!isPlainObject(gcp) || typeof gcp.text !== "string" || gcp.thought === true) continue
            var gct = applyRequestRegexToString(gcp.text, regexes, gk, "", "")
            if (gct !== gcp.text) {
              gcp.text = gct
              changed = true
            }
          }
        }
      }
      return changed
    }

    return false
  }

  function regexMatchesResponseTarget(rx, kind) {
    if (rx.direction !== "response" && rx.direction !== "both") return false
    if (rx.scope === "targets") return rx.targets.indexOf(kind) >= 0
    if (rx.scope === "custom" && rx.direction === "response") return false
    return kind === "response_text"
  }

  function applyResponseRegexToString(text, regexes, kind) {
    if (typeof text !== "string" || !regexes.length) return text
    var out = text
    for (var i = 0; i < regexes.length; i++) {
      var rx = regexes[i]
      if (!regexMatchesResponseTarget(rx, kind)) continue
      rx.re.lastIndex = 0
      out = out.replace(rx.re, rx.replacement)
    }
    return out
  }

  function rewriteField(obj, key, regexes, kind) {
    if (!isPlainObject(obj) || typeof obj[key] !== "string") return false
    var next = applyResponseRegexToString(obj[key], regexes, kind)
    if (next === obj[key]) return false
    obj[key] = next
    return true
  }

  function applyResponseBody(body, regexes) {
    if (!isPlainObject(body) || !regexes.length) return undefined
    var changed = false

    if (Array.isArray(body.content)) {
      for (var i = 0; i < body.content.length; i++) {
        var b = body.content[i]
        if (!isPlainObject(b)) continue
        if (b.type === "text" && rewriteField(b, "text", regexes, "response_text")) changed = true
        else if (b.type === "thinking" && rewriteField(b, "thinking", regexes, "response_thinking")) changed = true
      }
    }

    if (Array.isArray(body.choices)) {
      for (var ci = 0; ci < body.choices.length; ci++) {
        var m = body.choices[ci] && body.choices[ci].message
        if (!isPlainObject(m)) continue
        if (typeof m.content === "string") {
          if (rewriteField(m, "content", regexes, "response_text")) changed = true
        } else if (Array.isArray(m.content)) {
          for (var cp = 0; cp < m.content.length; cp++) {
            var p = m.content[cp]
            if (isPlainObject(p) && p.type === "text" && rewriteField(p, "text", regexes, "response_text")) changed = true
          }
        }
        if (rewriteField(m, "reasoning_content", regexes, "response_thinking")) changed = true
        if (rewriteField(m, "reasoning", regexes, "response_thinking")) changed = true
      }
    }

    if (Array.isArray(body.output)) {
      for (var oi = 0; oi < body.output.length; oi++) {
        var it = body.output[oi]
        if (!isPlainObject(it)) continue
        if (Array.isArray(it.content)) {
          for (var op = 0; op < it.content.length; op++) {
            var part = it.content[op]
            if (isPlainObject(part) && (part.type === "output_text" || part.type === "text")) {
              if (rewriteField(part, "text", regexes, "response_text")) changed = true
            }
          }
        }
        if (it.type === "reasoning" && Array.isArray(it.summary)) {
          for (var sp = 0; sp < it.summary.length; sp++) {
            var spart = it.summary[sp]
            if (isPlainObject(spart) && spart.type === "summary_text") {
              if (rewriteField(spart, "text", regexes, "response_thinking")) changed = true
            }
          }
        }
      }
    }

    if (Array.isArray(body.candidates)) {
      for (var gi = 0; gi < body.candidates.length; gi++) {
        var c = body.candidates[gi]
        if (!isPlainObject(c) || !isPlainObject(c.content) || !Array.isArray(c.content.parts)) continue
        for (var gp = 0; gp < c.content.parts.length; gp++) {
          var gpart = c.content.parts[gp]
          if (!isPlainObject(gpart) || typeof gpart.text !== "string") continue
          var gkind = gpart.thought === true ? "response_thinking" : "response_text"
          if (rewriteField(gpart, "text", regexes, gkind)) changed = true
        }
      }
    }

    return changed ? body : undefined
  }

  function resolveActiveBlocks(rule, reqRegexes) {
    var src = Array.isArray(rule.blocks) ? rule.blocks : []
    var list = []
    var hasOrigSys = false
    var hasOrig = false
    for (var i = 0; i < src.length; i++) {
      var b = src[i]
      if (!isPlainObject(b)) continue
      var role = normalizeRole(b.role !== undefined ? b.role : b.type)
      if (!role) continue
      if (role === "original_system") hasOrigSys = true
      if (role === "original") hasOrig = true
      list.push({
        id: typeof b.id === "string" ? b.id.trim() : "",
        role: role,
        content: typeof b.content === "string" ? b.content : "",
        enabled: b.enabled !== false,
      })
    }

    var keepOrigSys = rule.keep_original_system !== false && rule.keepOriginalSystem !== false
    if (!hasOrigSys && keepOrigSys) {
      if (rule.position === "prepend") {
        var insertAt = 0
        while (insertAt < list.length && list[insertAt].role === "system") insertAt++
        list.splice(insertAt, 0, { id: "", role: "original_system", content: "", enabled: true })
      } else {
        list.unshift({ id: "", role: "original_system", content: "", enabled: true })
      }
    }
    if (!hasOrig) {
      list.push({ id: "", role: "original", content: "", enabled: true })
    }

    var active = []
    var keptOrigSys = false
    var keptOrig = false
    var hasCustom = false
    for (var j = 0; j < list.length; j++) {
      var item = list[j]
      if (!item.enabled) continue
      if (item.role === "original_system") {
        keptOrigSys = true
        active.push(item)
      } else if (item.role === "original") {
        keptOrig = true
        active.push(item)
      } else if (item.content.length > 0) {
        var nextContent = reqRegexes && reqRegexes.length
          ? applyRequestRegexToString(item.content, reqRegexes, "custom_block", item.id, item.role)
          : item.content
        if (nextContent.length > 0) {
          hasCustom = true
          active.push({ id: item.id, role: item.role, content: nextContent, enabled: true })
        }
      }
    }
    return {
      active: active,
      keptOrigSys: keptOrigSys,
      keptOrig: keptOrig,
      hasStructureEffect: hasCustom || !keptOrigSys || !keptOrig,
    }
  }

  function makeSampleRequest(protocol, sampleSys, sampleUser) {
    var sys = typeof sampleSys === "string" ? sampleSys : ""
    var user = typeof sampleUser === "string" ? sampleUser : ""
    switch (protocol) {
      case "anthropic": {
        var reqA = { model: "claude-sonnet-4-5", messages: [{ role: "user", content: user }] }
        if (sys) reqA.system = [{ type: "text", text: sys, cache_control: { type: "ephemeral" } }]
        return reqA
      }
      case "responses": {
        var reqR = { model: "gpt-5", input: [{ role: "user", content: user }] }
        if (sys) reqR.instructions = sys
        return reqR
      }
      case "gemini": {
        var reqG = { contents: [{ role: "user", parts: [{ text: user }] }] }
        if (sys) reqG.systemInstruction = { parts: [{ text: sys }] }
        return reqG
      }
      case "chat":
      default: {
        var msgs = []
        if (sys) msgs.push({ role: "system", content: sys })
        msgs.push({ role: "user", content: user })
        return { model: "gpt-5", messages: msgs }
      }
    }
  }

  function makeSampleResponse(protocol, sampleReply, sampleThinking) {
    var reply = typeof sampleReply === "string" ? sampleReply : ""
    var think = typeof sampleThinking === "string" ? sampleThinking : ""
    switch (protocol) {
      case "anthropic": {
        var content = []
        if (think) content.push({ type: "thinking", thinking: think })
        content.push({ type: "text", text: reply })
        return { id: "msg_sample", type: "message", role: "assistant", content: content }
      }
      case "responses": {
        var output = []
        if (think) output.push({ type: "reasoning", summary: [{ type: "summary_text", text: think }] })
        output.push({ type: "message", role: "assistant", content: [{ type: "output_text", text: reply }] })
        return { id: "resp_sample", object: "response", output: output }
      }
      case "gemini": {
        var parts = []
        if (think) parts.push({ thought: true, text: think })
        parts.push({ text: reply })
        return { candidates: [{ content: { role: "model", parts: parts } }] }
      }
      case "chat":
      default: {
        var msg = { role: "assistant", content: reply }
        if (think) msg.reasoning_content = think
        return { id: "chatcmpl_sample", choices: [{ index: 0, message: msg, finish_reason: "stop" }] }
      }
    }
  }

  function hasExistingSystemPrompt(body, protocol) {
    switch (protocol) {
      case "anthropic": {
        var s = body.system
        return !(s === undefined || s === null || s === "" || (Array.isArray(s) && !s.length))
      }
      case "chat": {
        if (!Array.isArray(body.messages)) return false
        var first = body.messages[0]
        return Boolean(first && (first.role === "system" || first.role === "developer"))
      }
      case "responses":
        return typeof body.instructions === "string" && body.instructions.length > 0
      case "gemini": {
        var key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
        var gs = body[key]
        return Boolean(gs && Array.isArray(gs.parts) && gs.parts.length > 0)
      }
    }
    return false
  }

  function clearSimpleSystem(body, protocol) {
    switch (protocol) {
      case "anthropic":
        if ("system" in body) { delete body.system; return body }
        return undefined
      case "chat": {
        if (!Array.isArray(body.messages)) return undefined
        var splitAt = 0
        while (
          splitAt < body.messages.length &&
          body.messages[splitAt] &&
          (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
        ) {
          splitAt++
        }
        if (splitAt > 0) { body.messages = body.messages.slice(splitAt); return body }
        return undefined
      }
      case "responses":
        if ("instructions" in body) { delete body.instructions; return body }
        return undefined
      case "gemini": {
        var key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
        if (key in body) { delete body[key]; return body }
        return undefined
      }
    }
    return undefined
  }

  function applySimplePrompt(body, protocol, prompt, over, pos) {
    switch (protocol) {
      case "anthropic": {
        var s = body.system
        if (s === undefined || s === null || s === "" || (Array.isArray(s) && !s.length)) {
          body.system = prompt
          return body
        }
        if (!over) return undefined
        if (pos === "replace") {
          body.system = prompt
          return body
        }
        var beforeA = pos === "prepend"
        if (typeof s === "string") body.system = beforeA ? prompt + "\n" + s : s + "\n" + prompt
        else if (Array.isArray(s)) {
          var block = { type: "text", text: prompt }
          if (beforeA) s.unshift(block)
          else s.push(block)
        } else return undefined
        return body
      }
      case "chat": {
        if (!Array.isArray(body.messages)) return undefined
        var first = body.messages[0]
        if (!first || (first.role !== "system" && first.role !== "developer")) {
          body.messages.unshift({ role: "system", content: prompt })
          return body
        }
        if (!over) return undefined
        if (pos === "replace") {
          var splitAt = 0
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
        var beforeC = pos === "prepend"
        if (typeof first.content === "string") {
          first.content = beforeC ? prompt + "\n" + first.content : first.content + "\n" + prompt
        } else if (Array.isArray(first.content)) {
          var part = { type: "text", text: prompt }
          if (beforeC) first.content.unshift(part)
          else first.content.push(part)
        } else return undefined
        return body
      }
      case "responses": {
        var ins = body.instructions
        if (typeof ins !== "string" || !ins) {
          body.instructions = prompt
          return body
        }
        if (!over) return undefined
        if (pos === "replace") {
          body.instructions = prompt
          return body
        }
        body.instructions = pos === "prepend" ? prompt + "\n" + ins : ins + "\n" + prompt
        return body
      }
      case "gemini": {
        var key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
        var gs = body[key]
        if (!gs || !Array.isArray(gs.parts) || !gs.parts.length) {
          body[key] = { parts: [{ text: prompt }] }
          return body
        }
        if (!over) return undefined
        if (pos === "replace") {
          body[key] = { parts: [{ text: prompt }] }
          return body
        }
        if (pos === "prepend") gs.parts.unshift({ text: prompt })
        else gs.parts.push({ text: prompt })
        return body
      }
    }
    return undefined
  }

  function applySimple(body, protocol, rule) {
    var reqRegexes = collectRequestRegexes(rule)
    var rawPrompt = typeof rule.system_prompt === "string" ? rule.system_prompt
      : typeof rule.systemPrompt === "string" ? rule.systemPrompt : ""
    var pos = rule.position === "prepend" ? "prepend" : (rule.position === "replace" ? "replace" : "append")
    var over = Boolean(rule.override)

    var hasExisting = hasExistingSystemPrompt(body, protocol)
    var willInject = Boolean(rawPrompt) && (!hasExisting || over)
    var keptOrigSys = !(willInject && hasExisting && pos === "replace")

    var origChanged = applyRegexToOriginalRequest(body, protocol, reqRegexes, {
      includeOriginalSystem: keptOrigSys,
      includeOriginalMessages: true,
    })

    if (!willInject) {
      return origChanged ? body : undefined
    }

    var prompt = reqRegexes.length
      ? applyRequestRegexToString(rawPrompt, reqRegexes, "custom_system", "", "system")
      : rawPrompt

    var promptResult
    if (!prompt) {
      if (hasExisting && pos === "replace") promptResult = clearSimpleSystem(body, protocol)
    } else {
      promptResult = applySimplePrompt(body, protocol, prompt, over, pos)
    }

    return (promptResult !== undefined || origChanged) ? body : undefined
  }

  function applyAdvanced(body, protocol, rule) {
    var reqRegexes = collectRequestRegexes(rule)
    var resolved = resolveActiveBlocks(rule, reqRegexes)

    var origChanged = applyRegexToOriginalRequest(body, protocol, reqRegexes, {
      includeOriginalSystem: resolved.keptOrigSys,
      includeOriginalMessages: resolved.keptOrig,
    })

    if (!resolved.hasStructureEffect) {
      return origChanged ? body : undefined
    }

    var active = resolved.active
    var promptResult

    if (protocol === "chat") {
      if (Array.isArray(body.messages)) {
        var origSystem = []
        var splitAt = 0
        while (
          splitAt < body.messages.length &&
          body.messages[splitAt] &&
          (body.messages[splitAt].role === "system" || body.messages[splitAt].role === "developer")
        ) {
          origSystem.push(body.messages[splitAt])
          splitAt++
        }
        var origMessages = body.messages.slice(splitAt)
        var next = []
        for (var i = 0; i < active.length; i++) {
          var b = active[i]
          if (b.role === "original_system") {
            for (var j = 0; j < origSystem.length; j++) next.push(origSystem[j])
          } else if (b.role === "original") {
            for (var k = 0; k < origMessages.length; k++) next.push(origMessages[k])
          } else {
            next.push({ role: b.role, content: b.content })
          }
        }
        body.messages = next
        promptResult = body
      }
    } else if (protocol === "anthropic") {
      var origSys = body.system
      var origSysIsArray = Array.isArray(origSys) && origSys.length > 0
      var origSysIsString = typeof origSys === "string" && origSys.length > 0
      var sysBlocks = []
      var msgBlocks = []
      var includesOrigSys = false
      var hasCustomSys = false
      var hasCustomMsg = false
      var includesOrig = false
      for (var ai = 0; ai < active.length; ai++) {
        var ab = active[ai]
        if (ab.role === "system" || ab.role === "original_system") {
          sysBlocks.push(ab)
          if (ab.role === "original_system") includesOrigSys = true
          else hasCustomSys = true
        } else {
          msgBlocks.push(ab)
          if (ab.role === "original") includesOrig = true
          else hasCustomMsg = true
        }
      }
      if (hasCustomSys || !includesOrigSys) {
        if (origSysIsArray && includesOrigSys) {
          var outSys = []
          for (var si = 0; si < sysBlocks.length; si++) {
            if (sysBlocks[si].role === "original_system") {
              for (var sj = 0; sj < origSys.length; sj++) outSys.push(origSys[sj])
            } else {
              outSys.push({ type: "text", text: sysBlocks[si].content })
            }
          }
          body.system = outSys
        } else {
          var textParts = []
          for (var ti = 0; ti < sysBlocks.length; ti++) {
            if (sysBlocks[ti].role === "original_system") {
              if (origSysIsString) textParts.push(origSys)
            } else {
              textParts.push(sysBlocks[ti].content)
            }
          }
          if (textParts.length > 0) body.system = textParts.join("\n")
          else if ("system" in body) delete body.system
        }
      }
      if (hasCustomMsg || !includesOrig) {
        var origAMsgs = Array.isArray(body.messages) ? body.messages : []
        var nextAMsgs = []
        for (var mi = 0; mi < msgBlocks.length; mi++) {
          if (msgBlocks[mi].role === "original") {
            for (var mj = 0; mj < origAMsgs.length; mj++) nextAMsgs.push(origAMsgs[mj])
          } else {
            nextAMsgs.push({ role: msgBlocks[mi].role, content: msgBlocks[mi].content })
          }
        }
        body.messages = nextAMsgs
      }
      promptResult = body
    } else if (protocol === "responses") {
      var origInstructions = typeof body.instructions === "string" ? body.instructions : ""
      var firstConv = 0
      while (
        firstConv < active.length &&
        (active[firstConv].role === "system" || active[firstConv].role === "original_system")
      ) {
        firstConv++
      }
      var headParts = []
      var headIncludesOrigSys = false
      var headHasCustomSys = false
      for (var ri = 0; ri < firstConv; ri++) {
        if (active[ri].role === "original_system") {
          headIncludesOrigSys = true
          if (origInstructions) headParts.push(origInstructions)
        } else {
          headHasCustomSys = true
          headParts.push(active[ri].content)
        }
      }
      if (headHasCustomSys || !headIncludesOrigSys) {
        if (headParts.length > 0) body.instructions = headParts.join("\n")
        else if ("instructions" in body) delete body.instructions
      }
      var tail = active.slice(firstConv)
      if (!(tail.length === 1 && tail[0].role === "original")) {
        var origItems = Array.isArray(body.input)
          ? body.input
          : (typeof body.input === "string" && body.input.length > 0 ? [{ role: "user", content: body.input }] : [])
        var nextInput = []
        for (var rj = 0; rj < tail.length; rj++) {
          var rb = tail[rj]
          if (rb.role === "original") {
            for (var rk = 0; rk < origItems.length; rk++) nextInput.push(origItems[rk])
          } else if (rb.role === "original_system") {
            if (origInstructions) nextInput.push({ role: "system", content: origInstructions })
          } else {
            nextInput.push({ role: rb.role, content: rb.content })
          }
        }
        body.input = nextInput
      }
      promptResult = body
    } else if (protocol === "gemini") {
      var key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction"
      var origSysObj = body[key]
      var origSysParts = origSysObj && Array.isArray(origSysObj.parts) ? origSysObj.parts : []
      var gSys = []
      var gContent = []
      var gIncOrigSys = false
      var gCustomSys = false
      var gCustomContent = false
      var gIncOrig = false
      for (var gi = 0; gi < active.length; gi++) {
        var gb = active[gi]
        if (gb.role === "system" || gb.role === "original_system") {
          gSys.push(gb)
          if (gb.role === "original_system") gIncOrigSys = true
          else gCustomSys = true
        } else {
          gContent.push(gb)
          if (gb.role === "original") gIncOrig = true
          else gCustomContent = true
        }
      }
      if (gCustomSys || !gIncOrigSys) {
        var nextParts = []
        for (var gsi = 0; gsi < gSys.length; gsi++) {
          if (gSys[gsi].role === "original_system") {
            for (var gsj = 0; gsj < origSysParts.length; gsj++) nextParts.push(origSysParts[gsj])
          } else {
            nextParts.push({ text: gSys[gsi].content })
          }
        }
        if (nextParts.length > 0) {
          body[key] = isPlainObject(origSysObj) ? Object.assign({}, origSysObj, { parts: nextParts }) : { parts: nextParts }
        } else if (key in body) {
          delete body[key]
        }
      }
      if (gCustomContent || !gIncOrig) {
        var origContents = Array.isArray(body.contents) ? body.contents : []
        var nextContents = []
        for (var gci = 0; gci < gContent.length; gci++) {
          var gcb = gContent[gci]
          if (gcb.role === "original") {
            for (var gcj = 0; gcj < origContents.length; gcj++) nextContents.push(origContents[gcj])
          } else if (gcb.role === "assistant") {
            nextContents.push({ role: "model", parts: [{ text: gcb.content }] })
          } else {
            nextContents.push({ role: "user", parts: [{ text: gcb.content }] })
          }
        }
        body.contents = nextContents
      }
      promptResult = body
    }

    return (promptResult !== undefined || origChanged) ? body : undefined
  }

  function simulate(rule, protocol, sampleSys, sampleUser) {
    var req = makeSampleRequest(protocol, sampleSys, sampleUser)
    var copy = JSON.parse(JSON.stringify(req))
    var out = rule.advanced ? applyAdvanced(copy, protocol, rule) : applySimple(copy, protocol, rule)
    return { changed: out !== undefined, payload: out !== undefined ? out : req }
  }

  function simulateResponse(rule, protocol, sampleReply, sampleThinking) {
    var resp = makeSampleResponse(protocol, sampleReply, sampleThinking)
    var copy = JSON.parse(JSON.stringify(resp))
    var respRegexes = collectResponseRegexes(rule)
    var out = applyResponseBody(copy, respRegexes)
    return { changed: out !== undefined, payload: out !== undefined ? out : resp }
  }

  globalThis.PromptStudioPreview = {
    simulate: simulate,
    simulateResponse: simulateResponse,
  }
})()
