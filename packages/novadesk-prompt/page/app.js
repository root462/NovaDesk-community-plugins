// Prompt Studio visual configuration page (Preset Architecture).
// Uses novadesk's sandboxed bridge (window.novadesk) when inside novadesk, and falls
// back gracefully to an in-memory demo mode for standalone browser preview.
(function () {
  "use strict"

  var i18n = globalThis.PromptStudioI18n
  var preview = globalThis.PromptStudioPreview
  var t = function (s) { return i18n ? i18n.t(s) : s }
  var byId = function (id) { return document.getElementById(id) }

  // NovaDesk /api/plugin-pages/options enforces a 64 KiB body limit
  var MAX_OPTIONS_BYTES = 64 * 1024
  var WARN_OPTIONS_BYTES = 52 * 1024

  // Mainstream client agent IDs matching novadesk's ctx.agent values
  var KNOWN_AGENTS = [
    "claude",
    "claude-desktop",
    "codex",
    "opencode",
    "pi",
    "omp",
    "gemini",
    "agy",
    "cursor",
    "cline",
    "aider",
    "zed",
    "droid",
    "hermes",
    "dsh",
    "goose",
    "amp",
    "openclaw",
    "cherrystudio",
    "copilot",
    "kettu",
  ]

  var DEMO_PROVIDERS = [
    { id: "anthropic", name: "Anthropic" },
    { id: "openai", name: "OpenAI" },
    { id: "google", name: "Google Gemini" },
    { id: "openrouter", name: "OpenRouter" },
    { id: "my-relay", name: "Custom Relay" },
  ]

  var REGEX_FLAGS = [
    { flag: "g", tip: "Flag g: Global match" },
    { flag: "i", tip: "Flag i: Case-insensitive" },
    { flag: "m", tip: "Flag m: Multiline (^ and $)" },
    { flag: "s", tip: "Flag s: Dot matches newline" },
    { flag: "u", tip: "Flag u: Unicode mode" },
  ]

  var els = {
    summaryLine: byId("summaryLine"),
    envBadge: byId("envBadge"),
    masterSwitchPill: byId("masterSwitchPill"),
    masterSwitchLabel: byId("masterSwitchLabel"),
    masterEnabledToggle: byId("masterEnabledToggle"),
    pausedBanner: byId("pausedBanner"),
    previewToggleBtn: byId("previewToggleBtn"),

    presetSelect: byId("presetSelect"),
    addPresetBtn: byId("addPresetBtn"),
    renamePresetBtn: byId("renamePresetBtn"),
    dupPresetBtn: byId("dupPresetBtn"),
    importPresetBtn: byId("importPresetBtn"),
    exportPresetBtn: byId("exportPresetBtn"),
    delPresetBtn: byId("delPresetBtn"),

    scopeCountBadge: byId("scopeCountBadge"),
    scopeSummaryHint: byId("scopeSummaryHint"),
    scopeModeSegmented: byId("scopeModeSegmented"),
    customScopeBody: byId("customScopeBody"),
    providerInput: byId("providerInput"),
    addProviderBtn: byId("addProviderBtn"),
    providerTags: byId("providerTags"),
    knownProvidersWrap: byId("knownProvidersWrap"),
    knownProvidersList: byId("knownProvidersList"),
    modelInput: byId("modelInput"),
    addModelBtn: byId("addModelBtn"),
    modelTags: byId("modelTags"),
    agentInput: byId("agentInput"),
    addAgentBtn: byId("addAgentBtn"),
    agentTags: byId("agentTags"),
    quickAgentsList: byId("quickAgentsList"),

    promptCountBadge: byId("promptCountBadge"),
    modeHint: byId("modeHint"),
    advancedToggle: byId("advancedToggle"),
    simplePane: byId("simplePane"),
    simplePromptRow: byId("simplePromptRow"),
    simplePromptTitle: byId("simplePromptTitle"),
    simplePromptMeta: byId("simplePromptMeta"),
    simplePromptSnippet: byId("simplePromptSnippet"),
    editSimplePromptBtn: byId("editSimplePromptBtn"),
    simpleStrategySelect: byId("simpleStrategySelect"),

    advancedPane: byId("advancedPane"),
    addSysBlockBtn: byId("addSysBlockBtn"),
    addUserBlockBtn: byId("addUserBlockBtn"),
    addAssistantBlockBtn: byId("addAssistantBlockBtn"),
    presetAckBtn: byId("presetAckBtn"),
    blockList: byId("blockList"),

    regexCountBadge: byId("regexCountBadge"),
    addRegexBtn: byId("addRegexBtn"),
    regexEmptyState: byId("regexEmptyState"),
    regexList: byId("regexList"),
    regexStreamNote: byId("regexStreamNote"),

    previewSection: byId("previewSection"),
    tabPreviewBtn: byId("tabPreviewBtn"),
    tabRawBtn: byId("tabRawBtn"),
    previewTabPane: byId("previewTabPane"),
    rawTabPane: byId("rawTabPane"),
    protoSegmented: byId("protoSegmented"),
    previewDirSegmented: byId("previewDirSegmented"),
    previewRequestSamples: byId("previewRequestSamples"),
    previewResponseSamples: byId("previewResponseSamples"),
    sampleSysInput: byId("sampleSysInput"),
    sampleUserInput: byId("sampleUserInput"),
    sampleReplyInput: byId("sampleReplyInput"),
    sampleThinkingInput: byId("sampleThinkingInput"),
    previewStatusNote: byId("previewStatusNote"),
    previewOutput: byId("previewOutput"),
    rawJsonTextarea: byId("rawJsonTextarea"),
    rawJsonError: byId("rawJsonError"),
    copyJsonBtn: byId("copyJsonBtn"),
    applyJsonBtn: byId("applyJsonBtn"),

    statusMessage: byId("statusMessage"),
    payloadSizeBadge: byId("payloadSizeBadge"),
    discardBtn: byId("discardBtn"),
    saveBtn: byId("saveBtn"),

    // Prompt Editor Modal
    promptEditorModal: byId("promptEditorModal"),
    promptModalDialog: byId("promptModalDialog"),
    promptModalMaxBtn: byId("promptModalMaxBtn"),
    promptModalResizeHandle: byId("promptModalResizeHandle"),
    promptModalBadge: byId("promptModalBadge"),
    promptModalTitle: byId("promptModalTitle"),
    promptModalCloseBtn: byId("promptModalCloseBtn"),
    promptModalNameInput: byId("promptModalNameInput"),
    promptModalRoleWrap: byId("promptModalRoleWrap"),
    promptModalRoleSelect: byId("promptModalRoleSelect"),
    promptModalEnabledWrap: byId("promptModalEnabledWrap"),
    promptModalEnabledToggle: byId("promptModalEnabledToggle"),
    promptUndoBtn: byId("promptUndoBtn"),
    promptRedoBtn: byId("promptRedoBtn"),
    promptFindToggleBtn: byId("promptFindToggleBtn"),
    promptSelectAllBtn: byId("promptSelectAllBtn"),
    promptCopyBtn: byId("promptCopyBtn"),
    promptTrimBtn: byId("promptTrimBtn"),
    promptClearBtn: byId("promptClearBtn"),
    promptFindBar: byId("promptFindBar"),
    promptFindInput: byId("promptFindInput"),
    promptFindCount: byId("promptFindCount"),
    promptFindCaseBtn: byId("promptFindCaseBtn"),
    promptFindRegexBtn: byId("promptFindRegexBtn"),
    promptFindPrevBtn: byId("promptFindPrevBtn"),
    promptFindNextBtn: byId("promptFindNextBtn"),
    promptFindCloseBtn: byId("promptFindCloseBtn"),
    promptReplaceInput: byId("promptReplaceInput"),
    promptReplaceOneBtn: byId("promptReplaceOneBtn"),
    promptReplaceAllBtn: byId("promptReplaceAllBtn"),
    promptFindError: byId("promptFindError"),
    promptEditorTextarea: byId("promptEditorTextarea"),
    promptEditorCursor: byId("promptEditorCursor"),
    promptEditorStats: byId("promptEditorStats"),
    promptModalCancelBtn: byId("promptModalCancelBtn"),
    promptModalApplyBtn: byId("promptModalApplyBtn"),

    // Regex Editor Modal
    regexEditorModal: byId("regexEditorModal"),
    regexModalDialog: byId("regexModalDialog"),
    regexModalMaxBtn: byId("regexModalMaxBtn"),
    regexModalResizeHandle: byId("regexModalResizeHandle"),
    regexModalBadge: byId("regexModalBadge"),
    regexModalTitle: byId("regexModalTitle"),
    regexModalCloseBtn: byId("regexModalCloseBtn"),
    regexModalNameInput: byId("regexModalNameInput"),
    regexModalEnabledToggle: byId("regexModalEnabledToggle"),
    regexModalDirSelect: byId("regexModalDirSelect"),
    regexModalScopeSelect: byId("regexModalScopeSelect"),
    regexModalTargetsWrap: byId("regexModalTargetsWrap"),
    regexModalPatternWrap: byId("regexModalPatternWrap"),
    regexModalPatternInput: byId("regexModalPatternInput"),
    regexModalFlags: byId("regexModalFlags"),
    regexModalSyntaxErr: byId("regexModalSyntaxErr"),
    regexRepUndoBtn: byId("regexRepUndoBtn"),
    regexRepRedoBtn: byId("regexRepRedoBtn"),
    regexRepFindToggleBtn: byId("regexRepFindToggleBtn"),
    regexRepCopyBtn: byId("regexRepCopyBtn"),
    regexRepClearBtn: byId("regexRepClearBtn"),
    regexRepFindBar: byId("regexRepFindBar"),
    regexRepFindInput: byId("regexRepFindInput"),
    regexRepFindCount: byId("regexRepFindCount"),
    regexRepFindCaseBtn: byId("regexRepFindCaseBtn"),
    regexRepFindRegexBtn: byId("regexRepFindRegexBtn"),
    regexRepFindPrevBtn: byId("regexRepFindPrevBtn"),
    regexRepFindNextBtn: byId("regexRepFindNextBtn"),
    regexRepFindCloseBtn: byId("regexRepFindCloseBtn"),
    regexRepReplaceInput: byId("regexRepReplaceInput"),
    regexRepReplaceOneBtn: byId("regexRepReplaceOneBtn"),
    regexRepReplaceAllBtn: byId("regexRepReplaceAllBtn"),
    regexRepFindError: byId("regexRepFindError"),
    regexModalReplaceTextarea: byId("regexModalReplaceTextarea"),
    regexTestMatchBadge: byId("regexTestMatchBadge"),
    regexTestInput: byId("regexTestInput"),
    regexTestOutput: byId("regexTestOutput"),
    regexModalCancelBtn: byId("regexModalCancelBtn"),
    regexModalApplyBtn: byId("regexModalApplyBtn"),

    // Import / Export Modal
    ioModal: byId("ioModal"),
    ioModalTitle: byId("ioModalTitle"),
    ioModalCloseBtn: byId("ioModalCloseBtn"),
    ioExportPane: byId("ioExportPane"),
    exportModeSegmented: byId("exportModeSegmented"),
    exportSizeBadge: byId("exportSizeBadge"),
    ioExportTextarea: byId("ioExportTextarea"),
    ioExportFeedback: byId("ioExportFeedback"),
    ioExportFooter: byId("ioExportFooter"),
    ioCopyExportBtn: byId("ioCopyExportBtn"),
    ioDownloadExportBtn: byId("ioDownloadExportBtn"),
    ioExportDoneBtn: byId("ioExportDoneBtn"),
    ioImportPane: byId("ioImportPane"),
    ioDropzone: byId("ioDropzone"),
    ioFileInput: byId("ioFileInput"),
    ioPickFileBtn: byId("ioPickFileBtn"),
    ioImportTextarea: byId("ioImportTextarea"),
    ioImportSummary: byId("ioImportSummary"),
    ioImportError: byId("ioImportError"),
    ioImportBundleModeWrap: byId("ioImportBundleModeWrap"),
    importBundleModeSegmented: byId("importBundleModeSegmented"),
    ioImportFooter: byId("ioImportFooter"),
    ioImportCancelBtn: byId("ioImportCancelBtn"),
    ioConfirmImportBtn: byId("ioConfirmImportBtn"),

    // Small Rename / Confirm Dialog
    dialogModal: byId("dialogModal"),
    dialogModalTitle: byId("dialogModalTitle"),
    dialogModalCloseBtn: byId("dialogModalCloseBtn"),
    dialogModalMessage: byId("dialogModalMessage"),
    dialogModalInput: byId("dialogModalInput"),
    dialogModalCancelBtn: byId("dialogModalCancelBtn"),
    dialogModalConfirmBtn: byId("dialogModalConfirmBtn"),
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  var idSeq = 0
  function uid(prefix) {
    idSeq += 1
    return (prefix || "id") + "-" + Date.now().toString(36) + "-" + idSeq.toString(36)
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v))
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild)
  }

  function el(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(str).length
    }
    return unescape(encodeURIComponent(str)).length
  }

  function formatKB(bytes) {
    return (bytes / 1024).toFixed(1) + " KB"
  }

  function estimateTokens(str) {
    if (!str) return 0
    var cjk = 0
    for (var i = 0; i < str.length; i++) {
      if (str.charCodeAt(i) > 0x2e7f) cjk++
    }
    var ascii = str.length - cjk
    return Math.max(1, Math.round(cjk * 0.7 + ascii * 0.28))
  }

  function copyTextToClipboard(text, fallbackTextarea) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(function () { return true }).catch(function () {
        return execCopyFallback(text, fallbackTextarea)
      })
    }
    return Promise.resolve(execCopyFallback(text, fallbackTextarea))
  }

  function execCopyFallback(text, existingTa) {
    try {
      if (existingTa) {
        existingTa.focus()
        existingTa.select()
        return Boolean(document.execCommand && document.execCommand("copy"))
      }
      var ta = document.createElement("textarea")
      ta.value = text
      ta.style.position = "fixed"
      ta.style.opacity = "0"
      document.body.appendChild(ta)
      ta.select()
      var ok = Boolean(document.execCommand && document.execCommand("copy"))
      document.body.removeChild(ta)
      return ok
    } catch (_) {
      return false
    }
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
      if (v && out.indexOf(v) < 0) out.push(v)
    }
    return out
  }

  function normalizePosition(pos) {
    if (pos === "prepend") return "prepend"
    if (pos === "replace") return "replace"
    return "append"
  }

  function normalizeRole(role) {
    var r = String(role || "").trim().toLowerCase()
    if (r === "system" || r === "user" || r === "assistant" || r === "original_system" || r === "original") return r
    if (r === "model") return "assistant"
    if (r === "orig_system" || r === "originalsystem") return "original_system"
    if (r === "original_messages" || r === "messages" || r === "orig") return "original"
    return ""
  }

  function normalizeRegexDirection(dir) {
    var d = String(dir || "").trim().toLowerCase()
    if (d === "response" || d === "client" || d === "downstream" || d === "reply") return "response"
    if (d === "both" || d === "all") return "both"
    return "request"
  }

  function normalizeRegexScope(scope) {
    var s = String(scope || "").trim().toLowerCase()
    if (s === "custom") return "custom"
    if (s === "original" || s === "orig") return "original"
    if (s === "targets" || s === "target" || s === "entries" || s === "specific") return "targets"
    return "all"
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

  function validateRegexSyntax(pattern, flags) {
    if (!pattern) return ""
    try {
      new RegExp(pattern, sanitizeRegexFlags(flags))
      return ""
    } catch (err) {
      return err && err.message ? err.message : String(err)
    }
  }

  function defaultBlocks(systemPrompt, position, promptName) {
    var list = [{ id: uid("blk"), role: "original_system", enabled: position !== "replace" }]
    if (systemPrompt) {
      var sysBlk = { id: uid("blk"), role: "system", name: promptName || "", content: systemPrompt, enabled: true }
      if (position === "prepend") list.unshift(sysBlk)
      else list.push(sysBlk)
    }
    list.push({ id: uid("blk"), role: "original", enabled: true })
    return list
  }

  function hasCustomBlocks(blocks) {
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].role
      if (r === "system" || r === "user" || r === "assistant") return true
      if (r === "original_system" && blocks[i].enabled === false) return true
    }
    return false
  }

  // ---------------------------------------------------------------------------
  // Normalization & Serialization (Preset Store)
  // ---------------------------------------------------------------------------

  function normalizeRegexForUI(raw) {
    var r = raw && typeof raw === "object" ? raw : {}
    var dir = normalizeRegexDirection(r.direction)
    var scope = normalizeRegexScope(r.scope)
    if (dir === "response" && (scope === "original" || scope === "custom")) {
      scope = "all"
    }
    return {
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : uid("rx"),
      name: typeof r.name === "string" ? r.name : "",
      enabled: r.enabled !== false,
      pattern: typeof r.pattern === "string" ? r.pattern : (typeof r.find === "string" ? r.find : ""),
      flags: sanitizeRegexFlags(r.flags !== undefined ? r.flags : "g"),
      replacement: typeof r.replacement === "string" ? r.replacement : (typeof r.replace === "string" ? r.replace : ""),
      direction: dir,
      scope: scope,
      targets: stringList(r.targets !== undefined ? r.targets : r.target),
    }
  }

  function normalizePresetForUI(raw, idx) {
    var r = raw && typeof raw === "object" ? raw : {}
    var sysPrompt = typeof r.system_prompt === "string" ? r.system_prompt
      : typeof r.systemPrompt === "string" ? r.systemPrompt : ""
    var sysPromptName = typeof r.system_prompt_name === "string" ? r.system_prompt_name : ""
    var pos = normalizePosition(r.position)
    var over = r.override !== undefined ? Boolean(r.override) : true
    var keepOrigSys = r.keep_original_system !== false && r.keepOriginalSystem !== false

    var providers = stringList(r.providers !== undefined ? r.providers : r.provider)
    var models = stringList(r.models !== undefined ? r.models : r.model)
    var agents = stringList(r.agents !== undefined ? r.agents : r.agent)

    var rawScope = typeof r.scope_mode === "string" ? r.scope_mode.trim().toLowerCase()
      : (typeof r.scopeMode === "string" ? r.scopeMode.trim().toLowerCase() : "")
    var scopeMode = rawScope === "global" ? "global"
      : rawScope === "custom" ? "custom"
        : (providers.length || models.length || agents.length) ? "custom" : "global"

    var blocks = []
    var hasOrigSys = false
    var hasOrig = false
    if (Array.isArray(r.blocks)) {
      for (var i = 0; i < r.blocks.length; i++) {
        var b = r.blocks[i]
        if (!b || typeof b !== "object") continue
        var role = normalizeRole(b.role !== undefined ? b.role : b.type)
        if (!role) continue
        if (role === "original_system") {
          if (hasOrigSys) continue
          hasOrigSys = true
          blocks.push({ id: b.id || uid("blk"), role: "original_system", enabled: b.enabled !== false })
        } else if (role === "original") {
          if (hasOrig) continue
          hasOrig = true
          blocks.push({ id: b.id || uid("blk"), role: "original", enabled: true })
        } else {
          blocks.push({
            id: b.id || uid("blk"),
            role: role,
            name: typeof b.name === "string" ? b.name : "",
            content: typeof b.content === "string" ? b.content : "",
            enabled: b.enabled !== false,
          })
        }
      }
    }
    if (!hasOrigSys) {
      if (pos === "prepend") {
        var at = 0
        while (at < blocks.length && blocks[at].role === "system") at++
        blocks.splice(at, 0, { id: uid("blk"), role: "original_system", enabled: keepOrigSys })
      } else {
        blocks.unshift({ id: uid("blk"), role: "original_system", enabled: keepOrigSys })
      }
    }
    if (!hasOrig) {
      blocks.push({ id: uid("blk"), role: "original", enabled: true })
    }

    var rawRegexes = Array.isArray(r.regexes) ? r.regexes : (Array.isArray(r.regex_rules) ? r.regex_rules : [])
    var regexes = []
    for (var ri = 0; ri < rawRegexes.length; ri++) {
      if (!rawRegexes[ri] || typeof rawRegexes[ri] !== "object") continue
      regexes.push(normalizeRegexForUI(rawRegexes[ri]))
    }

    return {
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : uid("preset"),
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : (idx === 0 ? t("Default preset") : t("Preset") + " " + (idx + 1)),
      scope_mode: scopeMode,
      providers: providers,
      models: models,
      agents: agents,
      advanced: r.advanced === true,
      system_prompt: sysPrompt,
      system_prompt_name: sysPromptName,
      override: over,
      position: pos,
      blocks: blocks,
      regexes: regexes,
    }
  }

  function optionsToStore(opts) {
    var o = opts && typeof opts === "object" && !Array.isArray(opts) ? opts : {}

    // Preset store format
    if (Array.isArray(o.presets)) {
      var list = o.presets.length
        ? o.presets.map(function (p, idx) { return normalizePresetForUI(p, idx) })
        : [normalizePresetForUI({ id: "default", name: t("Default preset"), override: true, position: "append" }, 0)]
      var activeId = typeof o.active_preset === "string" ? o.active_preset.trim() : ""
      if (!list.some(function (p) { return p.id === activeId })) {
        activeId = list[0].id
      }
      return {
        enabled: o.enabled !== false,
        activePresetId: activeId,
        presets: list,
      }
    }

    // Legacy multi-rule migration
    if (Array.isArray(o.rules)) {
      var migrated = o.rules.length
        ? o.rules.map(function (r, idx) { return normalizePresetForUI(r, idx) })
        : [normalizePresetForUI({ id: "default", name: t("Default preset"), override: true, position: "append" }, 0)]
      var firstEnabledIdx = -1
      for (var i = 0; i < o.rules.length; i++) {
        if (o.rules[i] && o.rules[i].enabled !== false) {
          firstEnabledIdx = i
          break
        }
      }
      return {
        enabled: o.enabled !== false && (o.rules.length === 0 || firstEnabledIdx >= 0),
        activePresetId: migrated[firstEnabledIdx >= 0 ? firstEnabledIdx : 0].id,
        presets: migrated,
      }
    }

    // Legacy flat official system-prompt format
    var single = normalizePresetForUI(o, 0)
    return {
      enabled: o.enabled !== false,
      activePresetId: single.id,
      presets: [single],
    }
  }

  function serializeRegexes(list) {
    if (!Array.isArray(list) || !list.length) return []
    return list.map(function (rx) {
      var out = {
        id: rx.id,
        enabled: rx.enabled !== false,
        pattern: rx.pattern || "",
        flags: sanitizeRegexFlags(rx.flags !== undefined ? rx.flags : "g"),
        replacement: rx.replacement || "",
        direction: normalizeRegexDirection(rx.direction),
        scope: normalizeRegexScope(rx.scope),
      }
      if (rx.name && rx.name.trim()) out.name = rx.name.trim()
      if (out.scope === "targets") {
        out.targets = Array.isArray(rx.targets) ? rx.targets.slice() : []
      }
      return out
    })
  }

  function serializePreset(preset) {
    var out = {
      id: preset.id,
      name: (preset.name || "").trim() || t("Default preset"),
      scope_mode: preset.scope_mode === "custom" ? "custom" : "global",
      advanced: preset.advanced === true,
      system_prompt: preset.system_prompt || "",
      override: Boolean(preset.override),
      position: normalizePosition(preset.position),
    }
    if (preset.system_prompt_name && preset.system_prompt_name.trim()) {
      out.system_prompt_name = preset.system_prompt_name.trim()
    }
    if (preset.providers && preset.providers.length) out.providers = preset.providers.slice()
    if (preset.models && preset.models.length) out.models = preset.models.slice()
    if (preset.agents && preset.agents.length) out.agents = preset.agents.slice()
    if (preset.advanced || hasCustomBlocks(preset.blocks)) {
      out.blocks = preset.blocks.map(function (b) {
        if (b.role === "original") return { id: b.id, role: "original", enabled: true }
        if (b.role === "original_system") return { id: b.id, role: "original_system", enabled: b.enabled !== false }
        var item = { id: b.id, role: b.role, content: b.content || "", enabled: b.enabled !== false }
        if (b.name && b.name.trim()) item.name = b.name.trim()
        return item
      })
    }
    var regexes = serializeRegexes(preset.regexes)
    if (regexes.length) out.regexes = regexes
    return out
  }

  function storeToOptions(st) {
    var presets = st.presets.map(serializePreset)
    var activeId = st.activePresetId
    if (!presets.some(function (p) { return p.id === activeId }) && presets.length) {
      activeId = presets[0].id
    }
    return {
      enabled: st.enabled !== false,
      active_preset: activeId,
      presets: presets,
    }
  }

  function clonePresetWithFreshIds(srcPreset, newName) {
    var cur = clone(srcPreset)
    cur.id = uid("preset")
    if (newName) cur.name = newName
    var blockIdMap = {}
    cur.blocks = (cur.blocks || []).map(function (b) {
      var oldId = b.id
      var nextId = uid("blk")
      if (oldId) blockIdMap[oldId] = nextId
      b.id = nextId
      return b
    })
    if (Array.isArray(cur.regexes)) {
      cur.regexes = cur.regexes.map(function (rx) {
        rx.id = uid("rx")
        if (Array.isArray(rx.targets)) {
          rx.targets = rx.targets.map(function (item) {
            if (item.indexOf("block:") === 0) {
              var oldB = item.slice(6)
              return blockIdMap[oldB] ? "block:" + blockIdMap[oldB] : item
            }
            return blockIdMap[item] ? "block:" + blockIdMap[item] : item
          })
        }
        return rx
      })
    }
    return cur
  }

  // ---------------------------------------------------------------------------
  // Native & Generic Chat Completion Preset Import Parser
  // ---------------------------------------------------------------------------

  function parseExternalRegexScript(raw) {
    if (!raw || typeof raw !== "object") return null
    var rawFind = typeof raw.findRegex === "string" ? raw.findRegex.trim() : ""
    if (!rawFind) return null
    var pattern = rawFind
    var flags = "g"
    var m = rawFind.match(/^\/([\s\S]*)\/([gimsuy]*)$/)
    if (m) {
      pattern = m[1]
      flags = sanitizeRegexFlags(m[2] || "g")
    }
    // ST placement: 1=USER_INPUT, 2=AI_OUTPUT, 3=SLASH_COMMAND, 5=WORLD_INFO, 6=REASONING
    var pl = Array.isArray(raw.placement) ? raw.placement : []
    var hasUser = pl.indexOf(1) >= 0
    var hasAI = pl.indexOf(2) >= 0 || pl.indexOf(6) >= 0
    var dir = hasUser && hasAI ? "both" : (hasAI ? "response" : "request")
    var scope = "all"
    var targets = []
    if (dir === "response" && pl.indexOf(6) >= 0 && pl.indexOf(2) < 0) {
      scope = "targets"
      targets = ["response_thinking"]
    } else if (dir === "response" && pl.indexOf(6) >= 0 && pl.indexOf(2) >= 0) {
      scope = "targets"
      targets = ["response_text", "response_thinking"]
    } else if (dir === "request" && hasUser) {
      scope = "targets"
      targets = ["original_user"]
    }
    return normalizeRegexForUI({
      id: uid("rx"),
      name: typeof raw.scriptName === "string" ? raw.scriptName.trim() : "",
      enabled: raw.disabled !== true,
      pattern: pattern,
      flags: flags,
      replacement: typeof raw.replaceString === "string" ? raw.replaceString : "",
      direction: dir,
      scope: scope,
      targets: targets,
    })
  }

  function convertChatCompletionPreset(obj, fallbackName) {
    var promptsArr = Array.isArray(obj.prompts) ? obj.prompts : []
    var byIdMap = {}
    for (var i = 0; i < promptsArr.length; i++) {
      var p = promptsArr[i]
      if (p && typeof p === "object" && typeof p.identifier === "string") {
        byIdMap[p.identifier] = p
      }
    }

    // Pick character_id 100001 (default ST OpenAI preset order) or last prompt_order entry
    var orderList = null
    if (Array.isArray(obj.prompt_order) && obj.prompt_order.length) {
      for (var oi = 0; oi < obj.prompt_order.length; oi++) {
        if (obj.prompt_order[oi] && obj.prompt_order[oi].character_id === 100001 && Array.isArray(obj.prompt_order[oi].order)) {
          orderList = obj.prompt_order[oi].order
          break
        }
      }
      if (!orderList) {
        var last = obj.prompt_order[obj.prompt_order.length - 1]
        if (last && Array.isArray(last.order)) orderList = last.order
      }
    }

    var blocks = [{ id: uid("blk"), role: "original_system", enabled: true }]
    var hasOriginal = false
    var usedIds = {}

    function pushPromptEntry(entry, orderEnabled) {
      if (!entry || typeof entry !== "object") return
      var ident = String(entry.identifier || "")
      if (ident === "chatHistory") {
        if (!hasOriginal) {
          hasOriginal = true
          blocks.push({ id: uid("blk"), role: "original", enabled: true })
        }
        return
      }
      if (entry.marker === true) return
      var role = normalizeRole(entry.role || "system")
      if (!role || role === "original" || role === "original_system") role = "system"
      var enabled = orderEnabled !== undefined ? Boolean(orderEnabled) : (entry.enabled !== false)
      blocks.push({
        id: uid("blk"),
        role: role,
        name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ident,
        content: typeof entry.content === "string" ? entry.content : "",
        enabled: enabled,
      })
    }

    if (orderList) {
      for (var k = 0; k < orderList.length; k++) {
        var oItem = orderList[k]
        if (!oItem || typeof oItem.identifier !== "string") continue
        usedIds[oItem.identifier] = true
        if (oItem.identifier === "chatHistory") {
          if (!hasOriginal) {
            hasOriginal = true
            blocks.push({ id: uid("blk"), role: "original", enabled: true })
          }
          continue
        }
        pushPromptEntry(byIdMap[oItem.identifier], oItem.enabled)
      }
    } else {
      for (var j = 0; j < promptsArr.length; j++) {
        pushPromptEntry(promptsArr[j], undefined)
      }
    }

    if (!hasOriginal) {
      blocks.push({ id: uid("blk"), role: "original", enabled: true })
    }

    var regexes = []
    var stRegex = obj.extensions && Array.isArray(obj.extensions.regex_scripts)
      ? obj.extensions.regex_scripts
      : (Array.isArray(obj.regex_scripts) ? obj.regex_scripts : [])
    for (var ri = 0; ri < stRegex.length; ri++) {
      var parsedRx = parseExternalRegexScript(stRegex[ri])
      if (parsedRx) regexes.push(parsedRx)
    }

    var name = (typeof obj.name === "string" && obj.name.trim())
      ? obj.name.trim()
      : (fallbackName || t("Imported Chat Preset"))

    return normalizePresetForUI({
      id: uid("preset"),
      name: name,
      scope_mode: "global",
      advanced: true,
      blocks: blocks,
      regexes: regexes,
    }, 0)
  }

  function parseImportPayload(text, fileName) {
    var trimmed = String(text || "").trim()
    if (!trimmed) return { ok: false, empty: true, error: "" }
    var parsed
    try {
      parsed = JSON.parse(trimmed)
    } catch (err) {
      return { ok: false, error: t("Invalid JSON: ") + (err && err.message ? err.message : String(err)) }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: t("Root must be a JSON object.") }
    }

    var baseName = fileName ? String(fileName).replace(/\.novadesk-preset\.json$/i, "").replace(/\.json$/i, "") : ""

    // 1. Native bundle or options JSON with `presets: [...]`
    if (Array.isArray(parsed.presets) && parsed.presets.length > 0) {
      var bundlePresets = parsed.presets.map(function (p, idx) {
        return clonePresetWithFreshIds(normalizePresetForUI(p, idx))
      })
      return {
        ok: true,
        kind: "bundle",
        formatLabel: t("Prompt Studio Preset Bundle"),
        presets: bundlePresets,
      }
    }

    // 2. Native single preset envelope `{ format: "novadesk-prompt-preset", preset: {...} }`
    if (parsed.preset && typeof parsed.preset === "object" && !Array.isArray(parsed.preset)) {
      var single = clonePresetWithFreshIds(normalizePresetForUI(parsed.preset, 0))
      if (!parsed.preset.name && baseName) single.name = baseName
      return {
        ok: true,
        kind: "single",
        formatLabel: t("Prompt Studio Preset"),
        presets: [single],
      }
    }

    // 3. Generic chat-completion preset (`prompts` array + optional `prompt_order`)
    if (Array.isArray(parsed.prompts)) {
      var chatPreset = convertChatCompletionPreset(parsed, baseName)
      return {
        ok: true,
        kind: "single",
        formatLabel: t("Chat Completion Preset"),
        presets: [chatPreset],
      }
    }

    // 4. Legacy `{ rules: [...] }`
    if (Array.isArray(parsed.rules) && parsed.rules.length > 0) {
      var rulePresets = parsed.rules.map(function (r, idx) {
        return clonePresetWithFreshIds(normalizePresetForUI(r, idx))
      })
      return {
        ok: true,
        kind: rulePresets.length > 1 ? "bundle" : "single",
        formatLabel: t("Legacy Rules Format"),
        presets: rulePresets,
      }
    }

    // 5. Flat single preset object
    if ("system_prompt" in parsed || "systemPrompt" in parsed || "blocks" in parsed || "regexes" in parsed || "regex_rules" in parsed) {
      var flat = clonePresetWithFreshIds(normalizePresetForUI(parsed, 0))
      if (!parsed.name && baseName) flat.name = baseName
      return {
        ok: true,
        kind: "single",
        formatLabel: t("Prompt Studio Preset"),
        presets: [flat],
      }
    }

    return { ok: false, error: t("Unrecognized preset JSON format.") }
  }

  // ---------------------------------------------------------------------------
  // Application State
  // ---------------------------------------------------------------------------

  var state = {
    isNovaDesk: Boolean(globalThis.novadesk && globalThis.novadesk.options && typeof globalThis.novadesk.options.get === "function"),
    loaded: false,
    saving: false,
    masterSyncing: false,
    masterSyncTimer: null,
    dirty: false,
    enabled: true,
    activePresetId: "",
    presets: [],
    savedPayload: null,
    savedEditableSnapshot: "",
    lastPayloadBytes: 0,
    knownProviders: [],
    previewOpen: false,
    previewTab: "preview",
    previewProto: "chat",
    previewDir: "request",
    dragType: "", // "block" | "regex"
    dragIndex: -1,
    dropSlot: -1,
    dragCancelled: false,
    editDebounceTimer: null,
    statusTimer: null,
    statusText: "Reading settings…",
    statusTone: "",
  }

  function activePreset() {
    if (!state.presets.length) {
      var def = normalizePresetForUI({ id: "default", name: t("Default preset"), override: true, position: "append" }, 0)
      state.presets.push(def)
      state.activePresetId = def.id
    }
    for (var i = 0; i < state.presets.length; i++) {
      if (state.presets[i].id === state.activePresetId) return state.presets[i]
    }
    state.activePresetId = state.presets[0].id
    return state.presets[0]
  }

  function activePresetIndex() {
    var cur = activePreset()
    return state.presets.indexOf(cur)
  }

  function editableSnapshotFromOptions(opts) {
    return JSON.stringify({
      active_preset: opts.active_preset,
      presets: opts.presets,
    })
  }

  function restoreIdleStatus() {
    if (state.statusTimer) {
      clearTimeout(state.statusTimer)
      state.statusTimer = null
    }
    if (state.lastPayloadBytes > MAX_OPTIONS_BYTES) {
      setStatus(t("Configuration exceeds NovaDesk's 64 KB options limit. Please shorten or remove unused presets."), "error")
    } else if (state.dirty) {
      setStatus(t("Unsaved changes."), "")
    } else {
      setStatus("", "")
    }
  }

  function setStatus(text, tone, autoClearMs) {
    if (state.statusTimer) {
      clearTimeout(state.statusTimer)
      state.statusTimer = null
    }
    state.statusText = text
    state.statusTone = tone || ""
    els.statusMessage.textContent = text
    els.statusMessage.className = "status-text" + (tone ? " " + tone : "")
    var delay = typeof autoClearMs === "number" ? autoClearMs : (tone === "ok" ? 3000 : 0)
    if (delay > 0 && text) {
      state.statusTimer = setTimeout(restoreIdleStatus, delay)
    }
  }

  function updateSizeBadge(snapshotStr) {
    var bytes = utf8Bytes(snapshotStr)
    state.lastPayloadBytes = bytes
    if (bytes >= 4096 || bytes > WARN_OPTIONS_BYTES) {
      els.payloadSizeBadge.hidden = false
      els.payloadSizeBadge.textContent = formatKB(bytes) + " / 64 KB"
      els.payloadSizeBadge.className = "size-pill" + (bytes > MAX_OPTIONS_BYTES ? " danger" : (bytes > WARN_OPTIONS_BYTES ? " warn" : ""))
    } else {
      els.payloadSizeBadge.hidden = true
    }
  }

  function flushDirtyCheck() {
    if (state.editDebounceTimer) {
      clearTimeout(state.editDebounceTimer)
      state.editDebounceTimer = null
    }
    var opts = storeToOptions(state)
    var fullSnap = JSON.stringify(opts)
    var editSnap = editableSnapshotFromOptions(opts)
    updateSizeBadge(fullSnap)
    state.dirty = editSnap !== state.savedEditableSnapshot
    els.saveBtn.disabled = !state.loaded || state.saving || !state.dirty || state.lastPayloadBytes > MAX_OPTIONS_BYTES
    els.discardBtn.disabled = !state.loaded || state.saving || !state.dirty
    if (state.lastPayloadBytes > MAX_OPTIONS_BYTES) {
      setStatus(t("Configuration exceeds NovaDesk's 64 KB options limit. Please shorten or remove unused presets."), "error")
    } else if (state.dirty) {
      setStatus(t("Unsaved changes."), "")
    } else if (state.loaded) {
      setStatus("", "")
    }
    renderSummary()
    if (state.previewOpen) renderPreviewAndRaw(fullSnap)
  }

  function markEdited(immediate) {
    if (immediate) {
      flushDirtyCheck()
      return
    }
    if (state.editDebounceTimer) clearTimeout(state.editDebounceTimer)
    state.editDebounceTimer = setTimeout(flushDirtyCheck, 110)
  }

  function translateStatic() {
    document.querySelectorAll("[data-i18n]").forEach(function (node) {
      node.textContent = t(node.getAttribute("data-i18n"))
    })
    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (node) {
      node.setAttribute("placeholder", t(node.getAttribute("data-i18n-placeholder")))
    })
    els.previewToggleBtn.textContent = t(state.previewOpen ? "Hide preview" : "Show preview")
    els.promptFindCaseBtn.title = t("Match case")
    els.promptFindRegexBtn.title = t("Use RegExp")
    els.regexRepFindCaseBtn.title = t("Match case")
    els.regexRepFindRegexBtn.title = t("Use RegExp")
    els.promptModalResizeHandle.title = t("Drag to resize")
    els.regexModalResizeHandle.title = t("Drag to resize")
    syncMaximizeButtonLabel(els.promptModalDialog, els.promptModalMaxBtn)
    syncMaximizeButtonLabel(els.regexModalDialog, els.regexModalMaxBtn)
  }

  // ---------------------------------------------------------------------------
  // Topbar, Preset Bar, Scope & Summary Rendering
  // ---------------------------------------------------------------------------

  function countActiveRegexes(preset) {
    var list = preset && Array.isArray(preset.regexes) ? preset.regexes : []
    var n = 0
    for (var i = 0; i < list.length; i++) {
      if (list[i].enabled !== false && list[i].pattern && !validateRegexSyntax(list[i].pattern, list[i].flags)) {
        if (list[i].scope !== "targets" || (list[i].targets && list[i].targets.length > 0)) n++
      }
    }
    return n
  }

  function countActivePrompts(preset) {
    if (!preset.advanced) {
      return preset.system_prompt ? 1 : 0
    }
    var n = 0
    for (var i = 0; i < preset.blocks.length; i++) {
      var b = preset.blocks[i]
      if (b.role !== "original" && b.role !== "original_system" && b.enabled !== false && b.content) n++
    }
    return n
  }

  function renderMasterSwitch() {
    var on = state.enabled !== false
    els.masterEnabledToggle.checked = on
    els.masterSwitchPill.classList.toggle("is-on", on)
    els.masterSwitchPill.classList.toggle("is-off", !on)
    els.masterSwitchLabel.textContent = t(on ? "Plugin enabled" : "Plugin disabled")
    els.pausedBanner.hidden = on
  }

  function renderSummary() {
    var cur = activePreset()
    var parts = []
    parts.push((state.enabled ? t("Active preset") : t("Paused")) + ": " + (cur.name || t("Default preset")))
    if (cur.scope_mode === "global") {
      parts.push(t("Global"))
    } else {
      var filters = []
      if (cur.providers.length) filters.push(t("Provider IDs") + " ×" + cur.providers.length)
      if (cur.models.length) filters.push(t("Models") + " ×" + cur.models.length)
      if (cur.agents.length) filters.push(t("Agents") + " ×" + cur.agents.length)
      parts.push(filters.length ? filters.join(", ") : t("Custom (All requests)"))
    }
    parts.push(t(cur.advanced ? "Advanced" : "Simple"))
    var rxCount = countActiveRegexes(cur)
    if (rxCount > 0) parts.push(rxCount + " " + t("regex active"))
    els.summaryLine.textContent = parts.join(" · ")
  }

  function renderPresetBar() {
    var frag = document.createDocumentFragment()
    state.presets.forEach(function (preset, idx) {
      var opt = document.createElement("option")
      opt.value = preset.id
      var modeTag = preset.advanced ? t("Advanced") : t("Simple")
      opt.textContent = (preset.name || (t("Preset") + " " + (idx + 1))) + " [" + modeTag + "]"
      if (preset.id === state.activePresetId) opt.selected = true
      frag.appendChild(opt)
    })
    clearNode(els.presetSelect)
    els.presetSelect.appendChild(frag)
    els.presetSelect.value = activePreset().id
    els.delPresetBtn.disabled = state.presets.length <= 1
  }

  function renderTagList(container, items, onRemove) {
    var frag = document.createDocumentFragment()
    items.forEach(function (item, idx) {
      var chip = el("span", "tag-chip")
      chip.appendChild(el("span", "tag-text", item))
      var rm = el("button", "tag-remove", "×")
      rm.type = "button"
      rm.setAttribute("aria-label", t("Delete") + " " + item)
      rm.addEventListener("click", function () { onRemove(idx) })
      chip.appendChild(rm)
      frag.appendChild(chip)
    })
    clearNode(container)
    container.appendChild(frag)
  }

  function toggleListValue(arr, value) {
    var lower = value.toLowerCase()
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].toLowerCase() === lower) {
        arr.splice(i, 1)
        return
      }
    }
    arr.push(value)
  }

  function renderKnownProviders() {
    var preset = activePreset()
    if (!state.knownProviders.length) {
      els.knownProvidersWrap.hidden = true
      return
    }
    els.knownProvidersWrap.hidden = false
    var frag = document.createDocumentFragment()
    state.knownProviders.forEach(function (p) {
      var lower = p.id.toLowerCase()
      var selected = preset.providers.some(function (x) { return x.toLowerCase() === lower })
      var label = p.name && p.name !== p.id ? p.id + " (" + p.name + ")" : p.id
      var chip = el("button", "quick-chip" + (selected ? " selected" : ""), label)
      chip.type = "button"
      chip.addEventListener("click", function () {
        toggleListValue(preset.providers, p.id)
        renderScope()
        markEdited()
      })
      frag.appendChild(chip)
    })
    clearNode(els.knownProvidersList)
    els.knownProvidersList.appendChild(frag)
  }

  function renderQuickAgents() {
    var preset = activePreset()
    var frag = document.createDocumentFragment()
    KNOWN_AGENTS.forEach(function (ag) {
      var selected = preset.agents.some(function (x) { return x.toLowerCase() === ag })
      var chip = el("button", "quick-chip" + (selected ? " selected" : ""), ag)
      chip.type = "button"
      chip.addEventListener("click", function () {
        toggleListValue(preset.agents, ag)
        renderScope()
        markEdited()
      })
      frag.appendChild(chip)
    })
    clearNode(els.quickAgentsList)
    els.quickAgentsList.appendChild(frag)
  }

  function renderScope() {
    var preset = activePreset()
    var isCustom = preset.scope_mode === "custom"

    els.scopeModeSegmented.querySelectorAll("[data-scope]").forEach(function (btn) {
      var active = btn.getAttribute("data-scope") === (isCustom ? "custom" : "global")
      btn.classList.toggle("active", active)
      btn.setAttribute("aria-checked", active ? "true" : "false")
    })

    els.customScopeBody.hidden = !isCustom

    var filterCount = preset.providers.length + preset.models.length + preset.agents.length
    if (isCustom && filterCount > 0) {
      els.scopeCountBadge.hidden = false
      els.scopeCountBadge.textContent = filterCount + " " + t("filters")
    } else {
      els.scopeCountBadge.hidden = true
    }

    if (!isCustom) {
      els.scopeSummaryHint.textContent = t("Global mode: applies to all requests passing through novadesk.")
      return
    }

    els.scopeSummaryHint.textContent = t("Custom mode: all conditions are optional. Empty means match all; filled conditions combine with AND.")

    renderTagList(els.providerTags, preset.providers, function (i) {
      preset.providers.splice(i, 1)
      renderScope()
      markEdited()
    })
    renderTagList(els.modelTags, preset.models, function (i) {
      preset.models.splice(i, 1)
      renderScope()
      markEdited()
    })
    renderTagList(els.agentTags, preset.agents, function (i) {
      preset.agents.splice(i, 1)
      renderScope()
      markEdited()
    })
    renderKnownProviders()
    renderQuickAgents()
  }

  function addTagsFromInput(inputEl, targetArr) {
    var raw = inputEl.value
    if (!raw || !raw.trim()) return
    var parts = raw.split(/[\n,;]+/)
    var added = false
    for (var i = 0; i < parts.length; i++) {
      var v = parts[i].trim()
      if (!v) continue
      var exists = targetArr.some(function (x) { return x.toLowerCase() === v.toLowerCase() })
      if (!exists) {
        targetArr.push(v)
        added = true
      }
    }
    inputEl.value = ""
    if (added) {
      renderScope()
      markEdited()
    }
  }

  // ---------------------------------------------------------------------------
  // Compact Prompt Section (Simple + Advanced List)
  // ---------------------------------------------------------------------------

  function blockRoleBadgeText(role) {
    if (role === "system") return t("System")
    if (role === "user") return t("User")
    if (role === "assistant") return t("Assistant")
    if (role === "original_system") return t("Orig Sys")
    if (role === "original") return t("Original")
    return role
  }

  function blockRoleLabel(role) {
    if (role === "system") return t("System")
    if (role === "user") return t("User")
    if (role === "assistant") return t("Assistant")
    if (role === "original_system") return t("Original System Prompt")
    if (role === "original") return t("Original Messages")
    return role
  }

  function createLockIndicator(tip) {
    var wrap = el("span", "row-lock-indicator")
    wrap.title = tip
    wrap.setAttribute("aria-label", tip)
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 24 24")
    svg.setAttribute("fill", "none")
    svg.setAttribute("stroke", "currentColor")
    svg.setAttribute("stroke-width", "2")
    svg.setAttribute("stroke-linecap", "round")
    svg.setAttribute("stroke-linejoin", "round")
    var rect = document.createElementNS("http://www.w3.org/2000/svg", "rect")
    rect.setAttribute("x", "5")
    rect.setAttribute("y", "11")
    rect.setAttribute("width", "14")
    rect.setAttribute("height", "10")
    rect.setAttribute("rx", "2")
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path")
    path.setAttribute("d", "M8 11V7a4 4 0 0 1 8 0v4")
    svg.appendChild(rect)
    svg.appendChild(path)
    wrap.appendChild(svg)
    return wrap
  }

  function firstLineSnippet(content, maxLen) {
    var s = String(content || "").trim().replace(/\s+/g, " ")
    if (!s) return ""
    var lim = maxLen || 72
    return s.length > lim ? s.slice(0, lim) + "…" : s
  }

  function renderPromptSection() {
    var preset = activePreset()
    els.advancedToggle.checked = preset.advanced
    els.simplePane.hidden = preset.advanced
    els.advancedPane.hidden = !preset.advanced

    var promptCnt = countActivePrompts(preset)
    if (promptCnt > 0) {
      els.promptCountBadge.hidden = false
      els.promptCountBadge.textContent = promptCnt + " " + t("entries")
    } else {
      els.promptCountBadge.hidden = true
    }

    els.modeHint.textContent = preset.advanced
      ? t("Advanced orchestration: toggle, drag to reorder, and click Edit to open the prompt editor.")
      : t("Simple mode: injects a single system prompt (click Edit to open editor with search & replace).")

    // Simple mode compact row
    var sysText = preset.system_prompt || ""
    els.simplePromptTitle.textContent = (preset.system_prompt_name && preset.system_prompt_name.trim())
      ? preset.system_prompt_name.trim()
      : t("Custom System Prompt")
    els.simplePromptMeta.textContent = sysText.length + " " + t("chars")
    els.simplePromptSnippet.textContent = firstLineSnippet(sysText, 90) || t("(Empty — click Edit to write prompt)")
    els.simpleStrategySelect.value = !preset.override ? "keep" : normalizePosition(preset.position)

    if (preset.advanced) {
      renderBlockList()
    }
  }

  function hasTargetScopedRegex(preset) {
    if (!preset || !Array.isArray(preset.regexes)) return false
    for (var i = 0; i < preset.regexes.length; i++) {
      if (preset.regexes[i].scope === "targets") return true
    }
    return false
  }

  function pruneDeletedBlockFromRegexes(preset, deletedId) {
    if (!deletedId || !preset || !Array.isArray(preset.regexes)) return
    var prefixed = "block:" + deletedId
    for (var i = 0; i < preset.regexes.length; i++) {
      var list = preset.regexes[i].targets
      if (!Array.isArray(list)) continue
      preset.regexes[i].targets = list.filter(function (item) {
        return item !== prefixed && item !== deletedId
      })
    }
  }

  function moveBlock(fromIdx, toIdx) {
    var preset = activePreset()
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= preset.blocks.length || toIdx >= preset.blocks.length) return
    var item = preset.blocks.splice(fromIdx, 1)[0]
    preset.blocks.splice(toIdx, 0, item)
    renderBlockList()
    if (hasTargetScopedRegex(preset)) renderRegexList()
    markEdited()
  }

  function moveRegex(fromIdx, toIdx) {
    var preset = activePreset()
    if (!Array.isArray(preset.regexes)) return
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= preset.regexes.length || toIdx >= preset.regexes.length) return
    var item = preset.regexes.splice(fromIdx, 1)[0]
    preset.regexes.splice(toIdx, 0, item)
    renderRegexList()
    markEdited()
  }

  // ---------------------------------------------------------------------------
  // Global Coordinate-Based Drag & Drop (shared for Prompt & Regex compact lists)
  // ---------------------------------------------------------------------------

  function dragContainer() {
    return state.dragType === "regex" ? els.regexList : els.blockList
  }

  function clearDropIndicators() {
    els.blockList.querySelectorAll(".drop-before, .drop-after").forEach(function (n) {
      n.classList.remove("drop-before", "drop-after")
    })
    els.regexList.querySelectorAll(".drop-before, .drop-after").forEach(function (n) {
      n.classList.remove("drop-before", "drop-after")
    })
  }

  function computeDropSlot(clientY) {
    if (state.dragIndex < 0 || !state.dragType) return -1
    var rows = dragContainer().querySelectorAll(".compact-row")
    if (!rows.length) return -1
    var slot = rows.length
    for (var i = 0; i < rows.length; i++) {
      var rect = rows[i].getBoundingClientRect()
      if (clientY < rect.top + rect.height / 2) {
        slot = i
        break
      }
    }
    if (slot === state.dragIndex || slot === state.dragIndex + 1) return -1
    return slot
  }

  function applyDropIndicator(slot) {
    clearDropIndicators()
    if (slot < 0 || !state.dragType) return
    var rows = dragContainer().querySelectorAll(".compact-row")
    if (!rows.length) return
    if (slot < rows.length) {
      rows[slot].classList.add("drop-before")
    } else {
      rows[rows.length - 1].classList.add("drop-after")
    }
  }

  function resetDragState() {
    state.dragType = ""
    state.dragIndex = -1
    state.dropSlot = -1
    state.dragCancelled = false
    clearDropIndicators()
    document.querySelectorAll(".compact-row.is-dragging").forEach(function (n) {
      n.classList.remove("is-dragging")
    })
  }

  function commitDrop(clientY) {
    var type = state.dragType
    var from = state.dragIndex
    if (from < 0 || !type) return
    var slot = state.dropSlot
    if (slot < 0 && typeof clientY === "number") slot = computeDropSlot(clientY)
    resetDragState()
    if (slot < 0) return
    var target = from < slot ? slot - 1 : slot
    if (type === "regex") moveRegex(from, target)
    else moveBlock(from, target)
  }

  document.addEventListener("dragover", function (ev) {
    if (state.dragIndex < 0 || !state.dragType) return
    ev.preventDefault()
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move"
    state.dropSlot = computeDropSlot(ev.clientY)
    applyDropIndicator(state.dropSlot)
    var edge = 56
    if (ev.clientY < edge) window.scrollBy(0, -14)
    else if (ev.clientY > window.innerHeight - edge) window.scrollBy(0, 14)
  })

  document.addEventListener("drop", function (ev) {
    if (state.dragIndex < 0 || !state.dragType) return
    ev.preventDefault()
    commitDrop(ev.clientY)
  })

  function attachRowDrag(row, type, idx) {
    row.draggable = true
    row.addEventListener("dragstart", function (ev) {
      if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "BUTTON" || ev.target.tagName === "SELECT")) {
        ev.preventDefault()
        return
      }
      state.dragType = type
      state.dragIndex = idx
      state.dropSlot = -1
      state.dragCancelled = false
      row.classList.add("is-dragging")
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move"
        try { ev.dataTransfer.setData("text/plain", type + ":" + idx) } catch (_) {}
      }
    })
    row.addEventListener("dragend", function () {
      if (state.dragIndex >= 0 && state.dropSlot >= 0 && !state.dragCancelled) {
        commitDrop()
      } else {
        resetDragState()
      }
    })
  }

  function renderBlockList() {
    var preset = activePreset()
    var frag = document.createDocumentFragment()

    preset.blocks.forEach(function (block, idx) {
      var isOriginal = block.role === "original"
      var isOrigSys = block.role === "original_system"
      var isMarker = isOriginal || isOrigSys

      var row = el("div", "compact-row" + (block.enabled === false ? " is-disabled" : ""))
      row.setAttribute("role", "listitem")
      row.dataset.role = block.role
      row.dataset.index = String(idx)
      attachRowDrag(row, "block", idx)

      // Col 1: Drag handle
      var handle = el("span", "drag-handle", "⠿")
      handle.title = t("Drag to reorder")
      row.appendChild(handle)

      // Col 2: Index
      row.appendChild(el("span", "block-index", "#" + (idx + 1)))

      // Col 3: Fixed-width uniform role badge
      row.appendChild(el("span", "role-badge " + block.role, blockRoleBadgeText(block.role)))

      // Col 4: Title + meta + preview (all starting at the exact same X coordinate)
      var textStack = el("div", "row-text-stack" + (isMarker ? "" : " row-clickable"))
      var titleLine = el("div", "row-title-line")
      var strippedPill = null

      if (isMarker) {
        titleLine.appendChild(el("span", "row-title", isOriginal ? t("Original Messages") : t("Original System Prompt")))
        titleLine.appendChild(el("span", "row-meta-pill", t("Built-in marker")))
        if (isOrigSys) {
          strippedPill = el("span", "row-meta-pill is-warn", t("Stripped"))
          strippedPill.hidden = block.enabled !== false
          titleLine.appendChild(strippedPill)
        }
        textStack.appendChild(titleLine)
        textStack.appendChild(el("span", "row-preview", isOriginal
          ? t("Incoming conversation history & user input")
          : t("Agent's original system prompt (toggle off to strip)")))
      } else {
        var displayTitle = block.name && block.name.trim()
          ? block.name.trim()
          : (firstLineSnippet(block.content, 48) || t("Untitled prompt"))
        var titleEl = el("span", "row-title" + (!block.name && !block.content ? " is-placeholder" : ""), displayTitle)
        titleLine.appendChild(titleEl)
        var chars = (block.content || "").length
        titleLine.appendChild(el("span", "row-meta-pill", chars + " " + t("chars")))
        textStack.appendChild(titleLine)
        if (block.name && block.name.trim()) {
          var snip = firstLineSnippet(block.content, 72)
          if (snip) textStack.appendChild(el("span", "row-preview", snip))
        }
        textStack.addEventListener("click", function () {
          openPromptEditor({ mode: "block", index: idx })
        })
      }

      row.appendChild(textStack)

      // Col 5: Fixed-slot action grid: [Edit 48] [Dup 26] [Del 26] [sep 8] [Up 26] [Down 26] [sep 12] [Switch/Lock 34]
      var actions = el("div", "row-actions")

      if (!isMarker) {
        var editBtn = el("button", "btn-outline row-edit-btn", t("Edit"))
        editBtn.type = "button"
        editBtn.addEventListener("click", function () {
          openPromptEditor({ mode: "block", index: idx })
        })
        actions.appendChild(editBtn)

        var dupBtn = el("button", "icon-btn", "⧉")
        dupBtn.type = "button"
        dupBtn.title = t("Duplicate")
        dupBtn.addEventListener("click", function () {
          var copy = clone(block)
          copy.id = uid("blk")
          if (copy.name) copy.name = copy.name + " (copy)"
          preset.blocks.splice(idx + 1, 0, copy)
          renderPromptSection()
          if (hasTargetScopedRegex(preset)) renderRegexList()
          markEdited()
        })
        actions.appendChild(dupBtn)

        var delBtn = el("button", "icon-btn danger", "×")
        delBtn.type = "button"
        delBtn.title = t("Delete")
        delBtn.addEventListener("click", function () {
          var removed = preset.blocks.splice(idx, 1)[0]
          if (removed && removed.id) pruneDeletedBlockFromRegexes(preset, removed.id)
          renderPromptSection()
          if (hasTargetScopedRegex(preset)) renderRegexList()
          markEdited()
        })
        actions.appendChild(delBtn)
        actions.appendChild(el("span", "row-slot-sep"))
      } else {
        actions.appendChild(el("span", "row-slot-empty"))
        actions.appendChild(el("span", "row-slot-empty"))
        actions.appendChild(el("span", "row-slot-empty"))
        actions.appendChild(el("span", "row-slot-empty"))
      }

      var upBtn = el("button", "icon-btn", "↑")
      upBtn.type = "button"
      upBtn.title = t("Move up")
      upBtn.disabled = idx === 0
      upBtn.addEventListener("click", function () { moveBlock(idx, idx - 1) })
      actions.appendChild(upBtn)

      var downBtn = el("button", "icon-btn", "↓")
      downBtn.type = "button"
      downBtn.title = t("Move down")
      downBtn.disabled = idx === preset.blocks.length - 1
      downBtn.addEventListener("click", function () { moveBlock(idx, idx + 1) })
      actions.appendChild(downBtn)

      actions.appendChild(el("span", "row-slot-sep"))

      if (!isOriginal) {
        var swLabel = el("label", "switch-label")
        swLabel.title = isOrigSys
          ? t(block.enabled !== false ? "Keep original system prompt" : "Strip original system prompt")
          : t("Enabled")
        var swInput = el("input", "switch-input")
        swInput.type = "checkbox"
        swInput.checked = block.enabled !== false
        swInput.setAttribute("aria-label", swLabel.title)
        swInput.addEventListener("change", function () {
          block.enabled = swInput.checked
          row.classList.toggle("is-disabled", !block.enabled)
          if (strippedPill) strippedPill.hidden = block.enabled
          if (isOrigSys) {
            swLabel.title = t(block.enabled ? "Keep original system prompt" : "Strip original system prompt")
          }
          var cnt = countActivePrompts(preset)
          els.promptCountBadge.hidden = cnt === 0
          if (cnt > 0) els.promptCountBadge.textContent = cnt + " " + t("entries")
          if (hasTargetScopedRegex(preset)) renderRegexList()
          markEdited()
        })
        swLabel.appendChild(swInput)
        actions.appendChild(swLabel)
      } else {
        actions.appendChild(createLockIndicator(t("Always enabled (cannot be disabled)")))
      }

      row.appendChild(actions)
      frag.appendChild(row)
    })

    clearNode(els.blockList)
    els.blockList.appendChild(frag)
  }

  function addCustomBlock(role) {
    var preset = activePreset()
    var block = { id: uid("blk"), role: role, name: "", content: "", enabled: true }
    var origIdx = -1
    for (var i = 0; i < preset.blocks.length; i++) {
      if (preset.blocks[i].role === "original") {
        origIdx = i
        break
      }
    }
    var insertAt = origIdx >= 0 ? origIdx : preset.blocks.length
    preset.blocks.splice(insertAt, 0, block)
    renderPromptSection()
    if (hasTargetScopedRegex(preset)) renderRegexList()
    markEdited()
    openPromptEditor({ mode: "block", index: insertAt })
  }

  function applyTemplate(kind) {
    if (kind !== "ack") return
    var preset = activePreset()
    var existingSys = preset.system_prompt || ""
    var origSys = { id: uid("blk"), role: "original_system", enabled: true }
    var origMsg = { id: uid("blk"), role: "original", enabled: true }
    var isZh = Boolean(i18n && i18n.lang === "zh")
    preset.blocks = [
      origSys,
      {
        id: uid("blk"),
        role: "system",
        name: isZh ? "系统提示词" : "System Prompt",
        content: existingSys || (isZh ? "请严格遵守以上所有指令要求。" : "Follow all instructions carefully."),
        enabled: true,
      },
      {
        id: uid("blk"),
        role: "user",
        name: isZh ? "用户确认" : "User Ack",
        content: isZh ? "请确认你已完全理解以上指令。" : "Confirm you understand the instructions above.",
        enabled: true,
      },
      {
        id: uid("blk"),
        role: "assistant",
        name: isZh ? "助手确认" : "Assistant Ack",
        content: isZh ? "明白，我已完全理解并将严格按照指令执行。" : "Understood. I will follow the instructions precisely.",
        enabled: true,
      },
      origMsg,
    ]
    renderPromptSection()
    if (hasTargetScopedRegex(preset)) renderRegexList()
    markEdited(true)
  }

  // ---------------------------------------------------------------------------
  // Compact Regex List
  // ---------------------------------------------------------------------------

  function directionBadgeText(dir) {
    if (dir === "response") return t("To Client")
    if (dir === "both") return t("Both")
    return t("To Upstream")
  }

  function scopeShortLabel(rx) {
    if (rx.scope === "original") return t("Original only")
    if (rx.scope === "custom") return t("Custom only")
    if (rx.scope === "targets") {
      var n = Array.isArray(rx.targets) ? rx.targets.length : 0
      return t("Specific entries") + (n ? " ×" + n : "")
    }
    return rx.direction === "response" ? t("Reply text") : t("All")
  }

  function scopeOptionsForDirection(dir) {
    if (dir === "response") {
      return [
        { value: "all", label: t("All response text") },
        { value: "targets", label: t("Specific entries (Text / Thinking)") },
      ]
    }
    if (dir === "both") {
      return [
        { value: "all", label: t("All (Original + Custom + Response)") },
        { value: "original", label: t("Original + Response") },
        { value: "custom", label: t("Custom + Response") },
        { value: "targets", label: t("Specific entries") },
      ]
    }
    return [
      { value: "all", label: t("All (Original + Custom)") },
      { value: "original", label: t("Original only") },
      { value: "custom", label: t("Custom only") },
      { value: "targets", label: t("Specific entries") },
    ]
  }

  function blockSnippet(block, idx) {
    var head = "#" + (idx + 1) + " " + blockRoleLabel(block.role)
    var detail = block.name && block.name.trim()
      ? block.name.trim()
      : (block.content || "").trim().replace(/\s+/g, " ")
    if (detail.length > 20) detail = detail.slice(0, 20) + "…"
    var text = detail ? head + " · " + detail : head
    if (block.enabled === false) text += " (" + t("disabled") + ")"
    return text
  }

  function findBlockIndexByRole(blocks, role) {
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].role === role) return i
    }
    return -1
  }

  function hasTargetValue(targets, value, blockId) {
    if (!Array.isArray(targets)) return false
    if (targets.indexOf(value) >= 0) return true
    if (blockId && targets.indexOf(blockId) >= 0) return true
    return false
  }

  function toggleRegexTarget(rx, value, blockId) {
    if (!Array.isArray(rx.targets)) rx.targets = []
    var idx = rx.targets.indexOf(value)
    var bareIdx = blockId ? rx.targets.indexOf(blockId) : -1
    if (idx >= 0 || bareIdx >= 0) {
      rx.targets = rx.targets.filter(function (v) {
        return v !== value && (!blockId || v !== blockId)
      })
      return
    }
    if (value === "original") {
      rx.targets = rx.targets.filter(function (v) { return v !== "original_user" && v !== "original_assistant" })
    } else if (value === "original_user" || value === "original_assistant") {
      rx.targets = rx.targets.filter(function (v) { return v !== "original" })
    }
    rx.targets.push(value)
  }

  function renderRegexList() {
    var preset = activePreset()
    if (!Array.isArray(preset.regexes)) preset.regexes = []

    var activeCount = countActiveRegexes(preset)
    if (activeCount > 0) {
      els.regexCountBadge.hidden = false
      els.regexCountBadge.textContent = activeCount + " " + t("regex active")
    } else {
      els.regexCountBadge.hidden = true
    }

    els.regexEmptyState.hidden = preset.regexes.length > 0

    var hasRespDirection = false
    for (var i = 0; i < preset.regexes.length; i++) {
      if (preset.regexes[i].enabled !== false && (preset.regexes[i].direction === "response" || preset.regexes[i].direction === "both")) {
        hasRespDirection = true
        break
      }
    }
    els.regexStreamNote.hidden = !hasRespDirection

    var frag = document.createDocumentFragment()
    preset.regexes.forEach(function (rx, idx) {
      var syntaxErr = validateRegexSyntax(rx.pattern, rx.flags)
      var missingTargets = rx.scope === "targets" && (!rx.targets || rx.targets.length === 0)
      var row = el("div", "compact-row" + (rx.enabled === false ? " is-disabled" : "") + (syntaxErr ? " has-error" : ""))
      row.setAttribute("role", "listitem")
      row.dataset.direction = rx.direction
      row.dataset.rxIndex = String(idx)
      attachRowDrag(row, "regex", idx)

      // Col 1: Drag handle
      var handle = el("span", "drag-handle", "⠿")
      handle.title = t("Drag to reorder")
      row.appendChild(handle)

      // Col 2: Index
      row.appendChild(el("span", "block-index", "#" + (idx + 1)))

      // Col 3: Fixed-width direction badge
      row.appendChild(el("span", "dir-badge " + rx.direction, directionBadgeText(rx.direction)))

      // Col 4: Title + scope + pattern preview
      var textStack = el("div", "row-text-stack row-clickable")
      var titleLine = el("div", "row-title-line")
      var patExpr = rx.pattern ? "/" + rx.pattern + "/" + rx.flags : ""
      var displayName = rx.name && rx.name.trim() ? rx.name.trim() : (patExpr || t("Untitled regex"))
      titleLine.appendChild(el("span", "row-title" + (!rx.name && !rx.pattern ? " is-placeholder" : ""), displayName))
      titleLine.appendChild(el("span", "row-meta-pill", scopeShortLabel(rx)))

      if (rx.name && rx.name.trim() && patExpr) {
        titleLine.appendChild(el("span", "row-code-pill", patExpr))
      }
      if (syntaxErr) {
        titleLine.appendChild(el("span", "row-meta-pill is-error", t("Invalid regex")))
      } else if (missingTargets) {
        titleLine.appendChild(el("span", "row-meta-pill is-warn", t("No targets")))
      }
      textStack.appendChild(titleLine)

      textStack.addEventListener("click", function () {
        openRegexEditor(idx)
      })
      row.appendChild(textStack)

      // Col 5: Identical fixed-slot action grid: [Edit 48] [Dup 26] [Del 26] [sep 8] [Up 26] [Down 26] [sep 12] [Switch 34]
      var actions = el("div", "row-actions")

      var editBtn = el("button", "btn-outline row-edit-btn", t("Edit"))
      editBtn.type = "button"
      editBtn.addEventListener("click", function () { openRegexEditor(idx) })
      actions.appendChild(editBtn)

      var dupBtn = el("button", "icon-btn", "⧉")
      dupBtn.type = "button"
      dupBtn.title = t("Duplicate")
      dupBtn.addEventListener("click", function () {
        var copy = clone(rx)
        copy.id = uid("rx")
        if (copy.name) copy.name = copy.name + " (copy)"
        preset.regexes.splice(idx + 1, 0, copy)
        renderRegexList()
        markEdited()
      })
      actions.appendChild(dupBtn)

      var delBtn = el("button", "icon-btn danger", "×")
      delBtn.type = "button"
      delBtn.title = t("Delete")
      delBtn.addEventListener("click", function () {
        preset.regexes.splice(idx, 1)
        renderRegexList()
        markEdited()
      })
      actions.appendChild(delBtn)

      actions.appendChild(el("span", "row-slot-sep"))

      var upBtn = el("button", "icon-btn", "↑")
      upBtn.type = "button"
      upBtn.title = t("Move up")
      upBtn.disabled = idx === 0
      upBtn.addEventListener("click", function () { moveRegex(idx, idx - 1) })
      actions.appendChild(upBtn)

      var downBtn = el("button", "icon-btn", "↓")
      downBtn.type = "button"
      downBtn.title = t("Move down")
      downBtn.disabled = idx === preset.regexes.length - 1
      downBtn.addEventListener("click", function () { moveRegex(idx, idx + 1) })
      actions.appendChild(downBtn)

      actions.appendChild(el("span", "row-slot-sep"))

      var swLabel = el("label", "switch-label")
      swLabel.title = t("Enabled")
      var swInput = el("input", "switch-input")
      swInput.type = "checkbox"
      swInput.checked = rx.enabled !== false
      swInput.setAttribute("aria-label", t("Enabled"))
      swInput.addEventListener("change", function () {
        rx.enabled = swInput.checked
        row.classList.toggle("is-disabled", !rx.enabled)
        var cnt = countActiveRegexes(preset)
        els.regexCountBadge.hidden = cnt === 0
        if (cnt > 0) els.regexCountBadge.textContent = cnt + " " + t("regex active")
        markEdited()
      })
      swLabel.appendChild(swInput)
      actions.appendChild(swLabel)

      row.appendChild(actions)
      frag.appendChild(row)
    })

    clearNode(els.regexList)
    els.regexList.appendChild(frag)
  }

  function addRegexRule() {
    var preset = activePreset()
    if (!Array.isArray(preset.regexes)) preset.regexes = []
    var item = normalizeRegexForUI({
      id: uid("rx"),
      name: "",
      enabled: true,
      pattern: "",
      flags: "g",
      replacement: "",
      direction: "request",
      scope: "all",
      targets: [],
    })
    preset.regexes.push(item)
    renderRegexList()
    markEdited()
    openRegexEditor(preset.regexes.length - 1)
  }

  // ---------------------------------------------------------------------------
  // Reusable Text Editor Controller (Undo/Redo + Find & Replace + Basic Ops)
  // ---------------------------------------------------------------------------

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  }

  function createTextEditorController(cfg) {
    var ta = cfg.textarea
    var history = [""]
    var histIdx = 0
    var typeTimer = null
    var matchCase = false
    var useRegex = false
    var matches = []
    var activeMatch = -1

    function updateHistoryButtons() {
      if (cfg.undoBtn) cfg.undoBtn.disabled = histIdx <= 0
      if (cfg.redoBtn) cfg.redoBtn.disabled = histIdx >= history.length - 1
    }

    function pushSnapshot(val) {
      if (history[histIdx] === val) return
      history = history.slice(0, histIdx + 1)
      history.push(val)
      if (history.length > 100) history.shift()
      histIdx = history.length - 1
      updateHistoryButtons()
    }

    function reset(initialValue) {
      if (typeTimer) {
        clearTimeout(typeTimer)
        typeTimer = null
      }
      ta.value = initialValue || ""
      history = [ta.value]
      histIdx = 0
      matches = []
      activeMatch = -1
      updateHistoryButtons()
      if (cfg.findBar) cfg.findBar.hidden = true
      if (cfg.findInput) cfg.findInput.value = ""
      if (cfg.replaceInput) cfg.replaceInput.value = ""
      if (cfg.findError) cfg.findError.hidden = true
      if (cfg.findCount) cfg.findCount.textContent = "0 / 0"
      if (cfg.onUpdate) cfg.onUpdate()
    }

    function applyValue(nextVal, selStart, selEnd) {
      pushSnapshot(ta.value)
      ta.value = nextVal
      pushSnapshot(nextVal)
      if (typeof selStart === "number") {
        ta.focus()
        ta.setSelectionRange(selStart, typeof selEnd === "number" ? selEnd : selStart)
      }
      if (cfg.onUpdate) cfg.onUpdate()
      if (cfg.findBar && !cfg.findBar.hidden) computeMatches(false)
    }

    function undo() {
      if (typeTimer) {
        clearTimeout(typeTimer)
        typeTimer = null
        pushSnapshot(ta.value)
      }
      if (histIdx <= 0) return
      histIdx -= 1
      ta.value = history[histIdx]
      updateHistoryButtons()
      if (cfg.onUpdate) cfg.onUpdate()
      if (cfg.findBar && !cfg.findBar.hidden) computeMatches(false)
    }

    function redo() {
      if (histIdx >= history.length - 1) return
      histIdx += 1
      ta.value = history[histIdx]
      updateHistoryButtons()
      if (cfg.onUpdate) cfg.onUpdate()
      if (cfg.findBar && !cfg.findBar.hidden) computeMatches(false)
    }

    function buildSearchRegex(globalFlag) {
      var q = cfg.findInput ? cfg.findInput.value : ""
      if (!q) return { re: null, error: "" }
      var flags = (globalFlag ? "g" : "") + (matchCase ? "" : "i")
      try {
        var src = useRegex ? q : escapeRegExp(q)
        return { re: new RegExp(src, flags), error: "" }
      } catch (err) {
        return { re: null, error: err && err.message ? err.message : String(err) }
      }
    }

    function computeMatches(selectNearest) {
      matches = []
      var built = buildSearchRegex(true)
      if (cfg.findError) {
        cfg.findError.hidden = !built.error
        cfg.findError.textContent = built.error ? t("Invalid regex: ") + built.error : ""
      }
      if (!built.re) {
        activeMatch = -1
        if (cfg.findCount) cfg.findCount.textContent = "0 / 0"
        return
      }
      var text = ta.value
      var m
      var guard = 0
      while ((m = built.re.exec(text)) !== null && guard < 10000) {
        guard++
        matches.push({ start: m.index, end: m.index + m[0].length })
        if (m[0].length === 0) built.re.lastIndex += 1
      }
      if (!matches.length) {
        activeMatch = -1
        if (cfg.findCount) cfg.findCount.textContent = "0 / 0"
        return
      }
      if (selectNearest) {
        var cur = ta.selectionStart || 0
        var foundIdx = 0
        for (var i = 0; i < matches.length; i++) {
          if (matches[i].start >= cur) {
            foundIdx = i
            break
          }
        }
        activeMatch = foundIdx
        selectMatch(activeMatch, false)
      } else {
        if (activeMatch >= matches.length) activeMatch = 0
        if (activeMatch < 0) activeMatch = 0
      }
      if (cfg.findCount) cfg.findCount.textContent = (activeMatch + 1) + " / " + matches.length
    }

    function selectMatch(idx, focusTextarea) {
      if (!matches.length || idx < 0 || idx >= matches.length) return
      activeMatch = idx
      var span = matches[idx]
      if (focusTextarea) ta.focus()
      ta.setSelectionRange(span.start, span.end)
      // Approximate scroll position for textarea
      var before = ta.value.slice(0, span.start)
      var linesBefore = before.split("\n").length - 1
      var totalLines = Math.max(1, ta.value.split("\n").length)
      if (ta.scrollHeight > ta.clientHeight) {
        var ratio = linesBefore / totalLines
        ta.scrollTop = Math.max(0, Math.round(ratio * ta.scrollHeight - ta.clientHeight * 0.35))
      }
      if (cfg.findCount) cfg.findCount.textContent = (activeMatch + 1) + " / " + matches.length
      if (cfg.onUpdate) cfg.onUpdate()
    }

    function nextMatch(step) {
      if (!matches.length) computeMatches(false)
      if (!matches.length) return
      var next = activeMatch < 0 ? 0 : (activeMatch + step + matches.length) % matches.length
      selectMatch(next, true)
    }

    function replaceOne() {
      var built = buildSearchRegex(false)
      if (!built.re) return
      if (!matches.length) computeMatches(false)
      if (!matches.length) return
      if (activeMatch < 0 || activeMatch >= matches.length) activeMatch = 0
      var span = matches[activeMatch]
      var slice = ta.value.slice(span.start, span.end)
      var rep = cfg.replaceInput ? cfg.replaceInput.value : ""
      var replaced = useRegex ? slice.replace(built.re, rep) : rep
      var nextVal = ta.value.slice(0, span.start) + replaced + ta.value.slice(span.end)
      var cursorAfter = span.start + replaced.length
      applyValue(nextVal, cursorAfter, cursorAfter)
      computeMatches(true)
    }

    function replaceAll() {
      var built = buildSearchRegex(true)
      if (!built.re) return
      var rep = cfg.replaceInput ? cfg.replaceInput.value : ""
      var nextVal = useRegex
        ? ta.value.replace(built.re, rep)
        : ta.value.replace(built.re, function () { return rep })
      if (nextVal !== ta.value) {
        applyValue(nextVal)
      }
      computeMatches(false)
    }

    function toggleFindBar(focusReplace) {
      if (!cfg.findBar) return
      if (cfg.findBar.hidden) {
        cfg.findBar.hidden = false
      } else if (!focusReplace && document.activeElement === cfg.findInput) {
        cfg.findBar.hidden = true
        ta.focus()
        return
      }
      var sel = ta.value.slice(ta.selectionStart || 0, ta.selectionEnd || 0)
      if (sel && sel.length <= 120 && sel.indexOf("\n") < 0 && cfg.findInput && !cfg.findInput.value) {
        cfg.findInput.value = sel
      }
      computeMatches(false)
      if (focusReplace && cfg.replaceInput) {
        cfg.replaceInput.focus()
        cfg.replaceInput.select()
      } else if (cfg.findInput) {
        cfg.findInput.focus()
        cfg.findInput.select()
      }
    }

    // Bind events
    ta.addEventListener("input", function () {
      if (typeTimer) clearTimeout(typeTimer)
      typeTimer = setTimeout(function () {
        typeTimer = null
        pushSnapshot(ta.value)
      }, 220)
      if (cfg.onUpdate) cfg.onUpdate()
      if (cfg.findBar && !cfg.findBar.hidden) computeMatches(false)
    })

    ta.addEventListener("keydown", function (ev) {
      var mod = ev.ctrlKey || ev.metaKey
      if (!mod) return
      var key = ev.key.toLowerCase()
      if (key === "z" && !ev.shiftKey) {
        ev.preventDefault()
        undo()
      } else if (key === "y" || (key === "z" && ev.shiftKey)) {
        ev.preventDefault()
        redo()
      } else if (key === "f") {
        ev.preventDefault()
        toggleFindBar(false)
      } else if (key === "h") {
        ev.preventDefault()
        toggleFindBar(true)
      }
    })

    if (cfg.undoBtn) cfg.undoBtn.addEventListener("click", undo)
    if (cfg.redoBtn) cfg.redoBtn.addEventListener("click", redo)
    if (cfg.findToggleBtn) cfg.findToggleBtn.addEventListener("click", function () { toggleFindBar(false) })
    if (cfg.findCloseBtn) cfg.findCloseBtn.addEventListener("click", function () {
      cfg.findBar.hidden = true
      ta.focus()
    })
    if (cfg.findInput) {
      cfg.findInput.addEventListener("input", function () { computeMatches(false) })
      cfg.findInput.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") {
          ev.preventDefault()
          nextMatch(ev.shiftKey ? -1 : 1)
        } else if (ev.key === "Escape") {
          ev.stopPropagation()
          cfg.findBar.hidden = true
          ta.focus()
        }
      })
    }
    if (cfg.replaceInput) {
      cfg.replaceInput.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") {
          ev.preventDefault()
          replaceOne()
        } else if (ev.key === "Escape") {
          ev.stopPropagation()
          cfg.findBar.hidden = true
          ta.focus()
        }
      })
    }
    if (cfg.findCaseBtn) {
      cfg.findCaseBtn.addEventListener("click", function () {
        matchCase = !matchCase
        cfg.findCaseBtn.classList.toggle("active", matchCase)
        cfg.findCaseBtn.setAttribute("aria-pressed", matchCase ? "true" : "false")
        computeMatches(false)
      })
    }
    if (cfg.findRegexBtn) {
      cfg.findRegexBtn.addEventListener("click", function () {
        useRegex = !useRegex
        cfg.findRegexBtn.classList.toggle("active", useRegex)
        cfg.findRegexBtn.setAttribute("aria-pressed", useRegex ? "true" : "false")
        computeMatches(false)
      })
    }
    if (cfg.findPrevBtn) cfg.findPrevBtn.addEventListener("click", function () { nextMatch(-1) })
    if (cfg.findNextBtn) cfg.findNextBtn.addEventListener("click", function () { nextMatch(1) })
    if (cfg.replaceOneBtn) cfg.replaceOneBtn.addEventListener("click", replaceOne)
    if (cfg.replaceAllBtn) cfg.replaceAllBtn.addEventListener("click", replaceAll)

    if (cfg.selectAllBtn) {
      cfg.selectAllBtn.addEventListener("click", function () {
        ta.focus()
        ta.select()
        if (cfg.onUpdate) cfg.onUpdate()
      })
    }
    if (cfg.copyBtn) {
      cfg.copyBtn.addEventListener("click", function () {
        copyTextToClipboard(ta.value, ta).then(function (ok) {
          if (ok) {
            var orig = cfg.copyBtn.textContent
            cfg.copyBtn.textContent = t("Copied!")
            setTimeout(function () { cfg.copyBtn.textContent = orig }, 1200)
          }
        })
      })
    }
    if (cfg.trimBtn) {
      cfg.trimBtn.addEventListener("click", function () {
        var cleaned = ta.value
          .replace(/\r\n/g, "\n")
          .split("\n")
          .map(function (line) { return line.replace(/[ \t]+$/g, "") })
          .join("\n")
          .replace(/\n{3,}/g, "\n\n")
          .trim()
        if (cleaned !== ta.value) applyValue(cleaned)
      })
    }
    if (cfg.clearBtn) {
      cfg.clearBtn.addEventListener("click", function () {
        if (ta.value) applyValue("")
        ta.focus()
      })
    }

    return {
      reset: reset,
      undo: undo,
      redo: redo,
      toggleFindBar: toggleFindBar,
      applyValue: applyValue,
    }
  }

  // ---------------------------------------------------------------------------
  // Modal Stack Management
  // ---------------------------------------------------------------------------

  function openModalElement(modalEl) {
    modalEl.hidden = false
    document.body.classList.add("modal-open")
  }

  function closeModalElement(modalEl) {
    modalEl.hidden = true
    var anyOpen = !els.promptEditorModal.hidden || !els.regexEditorModal.hidden || !els.ioModal.hidden || !els.dialogModal.hidden
    if (!anyOpen) document.body.classList.remove("modal-open")
  }

  function syncMaximizeButtonLabel(dialogEl, btnEl) {
    if (!dialogEl || !btnEl) return
    var isMax = dialogEl.classList.contains("is-maximized")
    btnEl.textContent = isMax ? "🗗" : "⛶"
    btnEl.title = t(isMax ? "Restore size" : "Maximize")
    btnEl.setAttribute("aria-label", btnEl.title)
  }

  function wireResizableModal(dialogEl, handleEl, maxBtnEl, textareaEl) {
    if (!dialogEl) return

    if (maxBtnEl) {
      maxBtnEl.addEventListener("click", function () {
        dialogEl.classList.toggle("is-maximized")
        syncMaximizeButtonLabel(dialogEl, maxBtnEl)
      })
    }

    // If the user grabs the textarea's own bottom-right resize grip while the
    // modal has a locked custom height, smoothly hand height control back to
    // the textarea so BOTH growing and shrinking expand/shrink the modal too.
    if (textareaEl) {
      textareaEl.addEventListener("pointerdown", function (ev) {
        if (dialogEl.classList.contains("is-maximized")) return
        var rect = textareaEl.getBoundingClientRect()
        var nearCorner = (rect.right - ev.clientX) <= 22 && (rect.bottom - ev.clientY) <= 22
        if (!nearCorner) return
        if (dialogEl.classList.contains("is-custom-size")) {
          textareaEl.style.height = Math.round(rect.height) + "px"
          dialogEl.classList.remove("is-custom-size")
          dialogEl.style.height = ""
        }
      })
    }

    if (handleEl) {
      handleEl.addEventListener("pointerdown", function (ev) {
        if (dialogEl.classList.contains("is-maximized")) return
        ev.preventDefault()
        var rect = dialogEl.getBoundingClientRect()
        var startX = ev.clientX
        var startY = ev.clientY
        var startW = rect.width
        var startH = rect.height
        var minW = Math.min(460, window.innerWidth - 24)
        var minH = Math.min(360, window.innerHeight - 24)

        dialogEl.classList.add("is-custom-size")
        dialogEl.style.width = Math.round(startW) + "px"
        dialogEl.style.height = Math.round(startH) + "px"

        function onMove(moveEv) {
          var maxW = Math.max(minW, window.innerWidth - 24)
          var maxH = Math.max(minH, window.innerHeight - 24)
          // Modal is centered in viewport, so 2x delta keeps corner glued to pointer
          var nextW = Math.max(minW, Math.min(maxW, Math.round(startW + (moveEv.clientX - startX) * 2)))
          var nextH = Math.max(minH, Math.min(maxH, Math.round(startH + (moveEv.clientY - startY) * 2)))
          dialogEl.style.width = nextW + "px"
          dialogEl.style.height = nextH + "px"
        }

        function onUp() {
          window.removeEventListener("pointermove", onMove)
          window.removeEventListener("pointerup", onUp)
          window.removeEventListener("pointercancel", onUp)
        }

        window.addEventListener("pointermove", onMove)
        window.addEventListener("pointerup", onUp)
        window.addEventListener("pointercancel", onUp)
      })
    }
  }

  wireResizableModal(els.promptModalDialog, els.promptModalResizeHandle, els.promptModalMaxBtn, els.promptEditorTextarea)
  wireResizableModal(els.regexModalDialog, els.regexModalResizeHandle, els.regexModalMaxBtn, null)

  // ---------------------------------------------------------------------------
  // Modal 1: Prompt Editor Modal
  // ---------------------------------------------------------------------------

  var promptEditorState = null

  function updatePromptEditorStats() {
    var ta = els.promptEditorTextarea
    var text = ta.value || ""
    var pos = ta.selectionStart || 0
    var before = text.slice(0, pos)
    var lineIdx = before.split("\n")
    var ln = lineIdx.length
    var col = lineIdx[lineIdx.length - 1].length + 1
    var totalLines = text ? text.split("\n").length : 0
    els.promptEditorCursor.textContent = "Ln " + ln + ", Col " + col
    els.promptEditorStats.textContent = totalLines + " " + t("lines") + " · " + text.length + " " + t("chars") + " · ≈ " + estimateTokens(text) + " tokens"
  }

  var promptEditorCtrl = createTextEditorController({
    textarea: els.promptEditorTextarea,
    undoBtn: els.promptUndoBtn,
    redoBtn: els.promptRedoBtn,
    findToggleBtn: els.promptFindToggleBtn,
    selectAllBtn: els.promptSelectAllBtn,
    copyBtn: els.promptCopyBtn,
    trimBtn: els.promptTrimBtn,
    clearBtn: els.promptClearBtn,
    findBar: els.promptFindBar,
    findInput: els.promptFindInput,
    findCount: els.promptFindCount,
    findCaseBtn: els.promptFindCaseBtn,
    findRegexBtn: els.promptFindRegexBtn,
    findPrevBtn: els.promptFindPrevBtn,
    findNextBtn: els.promptFindNextBtn,
    findCloseBtn: els.promptFindCloseBtn,
    replaceInput: els.promptReplaceInput,
    replaceOneBtn: els.promptReplaceOneBtn,
    replaceAllBtn: els.promptReplaceAllBtn,
    findError: els.promptFindError,
    onUpdate: updatePromptEditorStats,
  })

  els.promptEditorTextarea.addEventListener("keyup", updatePromptEditorStats)
  els.promptEditorTextarea.addEventListener("click", updatePromptEditorStats)

  function updatePromptModalBadge(role) {
    els.promptModalBadge.className = "role-badge " + role
    els.promptModalBadge.textContent = blockRoleLabel(role)
  }

  function openPromptEditor(target) {
    var preset = activePreset()
    promptEditorState = target

    if (target.mode === "simple") {
      els.promptModalTitle.textContent = t("Edit system prompt")
      updatePromptModalBadge("system")
      els.promptModalNameInput.value = preset.system_prompt_name || ""
      els.promptModalRoleWrap.hidden = true
      els.promptModalEnabledWrap.hidden = true
      promptEditorCtrl.reset(preset.system_prompt || "")
    } else {
      var blk = preset.blocks[target.index]
      if (!blk) return
      els.promptModalTitle.textContent = t("Edit prompt")
      updatePromptModalBadge(blk.role)
      els.promptModalNameInput.value = blk.name || ""
      els.promptModalRoleWrap.hidden = false
      els.promptModalEnabledWrap.hidden = false
      els.promptModalRoleSelect.value = blk.role
      els.promptModalEnabledToggle.checked = blk.enabled !== false
      promptEditorCtrl.reset(blk.content || "")
    }

    openModalElement(els.promptEditorModal)
    updatePromptEditorStats()
    els.promptEditorTextarea.focus()
  }

  function closePromptEditor() {
    promptEditorState = null
    closeModalElement(els.promptEditorModal)
  }

  function applyPromptEditor() {
    if (!promptEditorState) return
    var preset = activePreset()
    if (promptEditorState.mode === "simple") {
      preset.system_prompt_name = els.promptModalNameInput.value.trim()
      preset.system_prompt = els.promptEditorTextarea.value
    } else {
      var blk = preset.blocks[promptEditorState.index]
      if (blk) {
        blk.name = els.promptModalNameInput.value.trim()
        blk.role = els.promptModalRoleSelect.value
        blk.enabled = els.promptModalEnabledToggle.checked
        blk.content = els.promptEditorTextarea.value
      }
    }
    closePromptEditor()
    renderPromptSection()
    if (hasTargetScopedRegex(preset)) renderRegexList()
    markEdited(true)
  }

  els.promptModalRoleSelect.addEventListener("change", function () {
    updatePromptModalBadge(els.promptModalRoleSelect.value)
  })
  els.promptModalCloseBtn.addEventListener("click", closePromptEditor)
  els.promptModalCancelBtn.addEventListener("click", closePromptEditor)
  els.promptModalApplyBtn.addEventListener("click", applyPromptEditor)

  // ---------------------------------------------------------------------------
  // Modal 2: Regex Editor Modal (with Live Regex Tester + Find/Replace)
  // ---------------------------------------------------------------------------

  var regexModalState = null // { index, draft }

  var regexRepCtrl = createTextEditorController({
    textarea: els.regexModalReplaceTextarea,
    undoBtn: els.regexRepUndoBtn,
    redoBtn: els.regexRepRedoBtn,
    findToggleBtn: els.regexRepFindToggleBtn,
    copyBtn: els.regexRepCopyBtn,
    clearBtn: els.regexRepClearBtn,
    findBar: els.regexRepFindBar,
    findInput: els.regexRepFindInput,
    findCount: els.regexRepFindCount,
    findCaseBtn: els.regexRepFindCaseBtn,
    findRegexBtn: els.regexRepFindRegexBtn,
    findPrevBtn: els.regexRepFindPrevBtn,
    findNextBtn: els.regexRepFindNextBtn,
    findCloseBtn: els.regexRepFindCloseBtn,
    replaceInput: els.regexRepReplaceInput,
    replaceOneBtn: els.regexRepReplaceOneBtn,
    replaceAllBtn: els.regexRepReplaceAllBtn,
    findError: els.regexRepFindError,
    onUpdate: function () {
      if (regexModalState) {
        regexModalState.draft.replacement = els.regexModalReplaceTextarea.value
        runLiveRegexTest()
      }
    },
  })

  function renderRegexModalScopeOptions() {
    if (!regexModalState) return
    var rx = regexModalState.draft
    var frag = document.createDocumentFragment()
    scopeOptionsForDirection(rx.direction).forEach(function (opt) {
      var o = document.createElement("option")
      o.value = opt.value
      o.textContent = opt.label
      if (opt.value === rx.scope) o.selected = true
      frag.appendChild(o)
    })
    clearNode(els.regexModalScopeSelect)
    els.regexModalScopeSelect.appendChild(frag)
    els.regexModalScopeSelect.value = rx.scope
  }

  function renderRegexModalFlags() {
    if (!regexModalState) return
    var rx = regexModalState.draft
    var frag = document.createDocumentFragment()
    REGEX_FLAGS.forEach(function (item) {
      var active = rx.flags.indexOf(item.flag) >= 0
      var fBtn = el("button", "flag-btn" + (active ? " active" : ""), item.flag)
      fBtn.type = "button"
      fBtn.title = t(item.tip)
      fBtn.setAttribute("aria-pressed", active ? "true" : "false")
      fBtn.addEventListener("click", function () {
        var nextFlags = rx.flags.indexOf(item.flag) >= 0
          ? rx.flags.replace(item.flag, "")
          : rx.flags + item.flag
        rx.flags = sanitizeRegexFlags(nextFlags)
        var nowActive = rx.flags.indexOf(item.flag) >= 0
        fBtn.classList.toggle("active", nowActive)
        fBtn.setAttribute("aria-pressed", nowActive ? "true" : "false")
        refreshRegexModalSyntax()
        runLiveRegexTest()
      })
      frag.appendChild(fBtn)
    })
    clearNode(els.regexModalFlags)
    els.regexModalFlags.appendChild(frag)
  }

  function renderRegexModalTargets() {
    if (!regexModalState) return
    var rx = regexModalState.draft
    var preset = activePreset()
    clearNode(els.regexModalTargetsWrap)
    if (rx.scope !== "targets") {
      els.regexModalTargetsWrap.hidden = true
      return
    }
    els.regexModalTargetsWrap.hidden = false

    var box = el("div", "regex-targets-box")
    var wantsReq = rx.direction === "request" || rx.direction === "both"
    var wantsResp = rx.direction === "response" || rx.direction === "both"
    var visibleSelected = 0

    function addGroup(labelText, chips, emptyText) {
      var group = el("div", "target-group")
      group.appendChild(el("span", "target-group-label", labelText))
      var list = el("div", "target-chip-list")
      if (!chips.length && emptyText) {
        list.appendChild(el("span", "field-note", emptyText))
      } else {
        chips.forEach(function (item) {
          var selected = hasTargetValue(rx.targets, item.value, item.blockId)
          if (selected) visibleSelected += 1
          var chip = el("button", "target-chip" + (item.roleClass ? " " + item.roleClass : "") + (selected ? " selected" : ""))
          chip.type = "button"
          chip.setAttribute("aria-pressed", selected ? "true" : "false")
          chip.appendChild(el("span", "target-chip-text", (selected ? "✓ " : "") + item.label))
          chip.addEventListener("click", function () {
            toggleRegexTarget(rx, item.value, item.blockId)
            renderRegexModalTargets()
          })
          list.appendChild(chip)
        })
      }
      group.appendChild(list)
      box.appendChild(group)
    }

    if (wantsReq) {
      var origSysIdx = preset.advanced ? findBlockIndexByRole(preset.blocks, "original_system") : -1
      var origMsgIdx = preset.advanced ? findBlockIndexByRole(preset.blocks, "original") : -1
      var origSysLabel = origSysIdx >= 0 ? "#" + (origSysIdx + 1) + " " + t("Original System Prompt") : t("Original System Prompt")
      var origAllLabel = origMsgIdx >= 0 ? "#" + (origMsgIdx + 1) + " " + t("Original Messages (All)") : t("Original Messages (All)")

      addGroup(t("Original entries"), [
        { value: "original_system", label: origSysLabel, roleClass: "role-orig" },
        { value: "original", label: origAllLabel, roleClass: "role-orig" },
        { value: "original_user", label: t("Original · User messages"), roleClass: "role-user" },
        { value: "original_assistant", label: t("Original · Assistant messages"), roleClass: "role-assistant" },
      ])

      var customChips = []
      if (!preset.advanced) {
        customChips.push({ value: "custom_system", label: t("Custom System Prompt"), roleClass: "role-system" })
      } else {
        preset.blocks.forEach(function (b, bIdx) {
          if (b.role === "original" || b.role === "original_system") return
          customChips.push({
            value: "block:" + b.id,
            blockId: b.id,
            label: blockSnippet(b, bIdx),
            roleClass: "role-" + b.role,
          })
        })
      }
      addGroup(t("Custom entries"), customChips, t("No custom blocks in Advanced Orchestration yet."))
    }

    if (wantsResp) {
      addGroup(t("Response entries"), [
        { value: "response_text", label: t("Response · Reply text"), roleClass: "role-user" },
        { value: "response_thinking", label: t("Response · Thinking / Reasoning"), roleClass: "role-orig" },
      ])
    }

    if (visibleSelected === 0) {
      box.appendChild(el("p", "field-note warn-text", t("Select at least one target entry for this regex to take effect.")))
    }

    els.regexModalTargetsWrap.appendChild(box)
  }

  function refreshRegexModalSyntax() {
    if (!regexModalState) return ""
    var rx = regexModalState.draft
    var err = validateRegexSyntax(rx.pattern, rx.flags)
    els.regexModalPatternWrap.classList.toggle("has-error", Boolean(err))
    els.regexModalSyntaxErr.hidden = !err
    els.regexModalSyntaxErr.textContent = err ? t("Invalid regex: ") + err : ""
    return err
  }

  function runLiveRegexTest() {
    if (!regexModalState) return
    var rx = regexModalState.draft
    var sample = els.regexTestInput.value || ""
    if (!rx.pattern) {
      els.regexTestMatchBadge.textContent = "0 " + t("matches")
      els.regexTestOutput.value = sample
      return
    }
    try {
      var re = new RegExp(rx.pattern, sanitizeRegexFlags(rx.flags))
      var count = 0
      if (re.global) {
        var m
        var guard = 0
        while ((m = re.exec(sample)) !== null && guard < 5000) {
          guard++
          count++
          if (m[0].length === 0) re.lastIndex += 1
        }
      } else {
        count = re.test(sample) ? 1 : 0
      }
      re.lastIndex = 0
      els.regexTestOutput.value = sample.replace(re, rx.replacement || "")
      els.regexTestMatchBadge.textContent = count + " " + t("matches")
    } catch (_) {
      els.regexTestMatchBadge.textContent = t("Invalid regex")
      els.regexTestOutput.value = sample
    }
  }

  function updateRegexModalBadge(dir) {
    els.regexModalBadge.className = "dir-badge " + dir
    els.regexModalBadge.textContent = directionBadgeText(dir)
  }

  function openRegexEditor(idx) {
    var preset = activePreset()
    var orig = preset.regexes[idx]
    if (!orig) return
    regexModalState = { index: idx, draft: clone(orig) }
    var rx = regexModalState.draft

    updateRegexModalBadge(rx.direction)
    els.regexModalNameInput.value = rx.name || ""
    els.regexModalEnabledToggle.checked = rx.enabled !== false
    els.regexModalDirSelect.value = rx.direction
    renderRegexModalScopeOptions()
    renderRegexModalTargets()
    els.regexModalPatternInput.value = rx.pattern || ""
    renderRegexModalFlags()
    regexRepCtrl.reset(rx.replacement || "")
    refreshRegexModalSyntax()
    if (!els.regexTestInput.value) {
      els.regexTestInput.value = "Hello world! Sample text 123."
    }
    runLiveRegexTest()

    openModalElement(els.regexEditorModal)
    if (!rx.pattern) els.regexModalPatternInput.focus()
    else els.regexModalNameInput.focus()
  }

  function closeRegexEditor() {
    regexModalState = null
    closeModalElement(els.regexEditorModal)
  }

  function applyRegexEditor() {
    if (!regexModalState) return
    var preset = activePreset()
    var rx = regexModalState.draft
    rx.name = els.regexModalNameInput.value.trim()
    rx.enabled = els.regexModalEnabledToggle.checked
    rx.pattern = els.regexModalPatternInput.value
    rx.replacement = els.regexModalReplaceTextarea.value
    preset.regexes[regexModalState.index] = rx
    closeRegexEditor()
    renderRegexList()
    markEdited(true)
  }

  els.regexModalDirSelect.addEventListener("change", function () {
    if (!regexModalState) return
    var rx = regexModalState.draft
    rx.direction = normalizeRegexDirection(els.regexModalDirSelect.value)
    if (rx.direction === "response") {
      if (rx.scope === "original" || rx.scope === "custom") rx.scope = "all"
      if (rx.scope === "targets" && rx.targets.indexOf("response_text") < 0 && rx.targets.indexOf("response_thinking") < 0) {
        rx.targets.push("response_text")
      }
    } else if (rx.direction === "both" && rx.scope === "targets") {
      if (rx.targets.indexOf("response_text") < 0 && rx.targets.indexOf("response_thinking") < 0) {
        rx.targets.push("response_text")
      }
    }
    updateRegexModalBadge(rx.direction)
    renderRegexModalScopeOptions()
    renderRegexModalTargets()
  })

  els.regexModalScopeSelect.addEventListener("change", function () {
    if (!regexModalState) return
    var rx = regexModalState.draft
    rx.scope = normalizeRegexScope(els.regexModalScopeSelect.value)
    if (rx.scope === "targets" && (!Array.isArray(rx.targets) || !rx.targets.length)) {
      if (rx.direction === "response") rx.targets = ["response_text"]
    }
    renderRegexModalTargets()
  })

  els.regexModalPatternInput.addEventListener("input", function () {
    if (!regexModalState) return
    regexModalState.draft.pattern = els.regexModalPatternInput.value
    refreshRegexModalSyntax()
    runLiveRegexTest()
  })

  els.regexTestInput.addEventListener("input", runLiveRegexTest)
  els.regexModalCloseBtn.addEventListener("click", closeRegexEditor)
  els.regexModalCancelBtn.addEventListener("click", closeRegexEditor)
  els.regexModalApplyBtn.addEventListener("click", applyRegexEditor)

  // ---------------------------------------------------------------------------
  // Modal 3: Import / Export Preset Modal
  // ---------------------------------------------------------------------------

  var ioState = {
    mode: "export", // "export" | "import"
    exportScope: "current", // "current" | "all"
    importBundleMode: "append", // "append" | "replace"
    importFileName: "",
    parsedImport: null,
  }

  function buildExportPayload() {
    if (ioState.exportScope === "all") {
      var opts = storeToOptions(state)
      return {
        format: "novadesk-prompt-bundle",
        version: 1,
        active_preset: opts.active_preset,
        presets: opts.presets,
      }
    }
    return {
      format: "novadesk-prompt-preset",
      version: 1,
      preset: serializePreset(activePreset()),
    }
  }

  function renderExportContent() {
    var payload = buildExportPayload()
    var json = JSON.stringify(payload, null, 2)
    els.ioExportTextarea.value = json
    els.exportSizeBadge.textContent = formatKB(utf8Bytes(json))
    els.ioExportFeedback.textContent = t("Tip: you can download the .json file or copy the JSON directly.")
  }

  function openExportModal() {
    ioState.mode = "export"
    ioState.exportScope = "current"
    els.ioModalTitle.textContent = t("Export preset")
    els.ioExportPane.hidden = false
    els.ioExportFooter.hidden = false
    els.ioImportPane.hidden = true
    els.ioImportFooter.hidden = true
    els.exportModeSegmented.querySelectorAll("[data-export]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-export") === "current")
    })
    renderExportContent()
    openModalElement(els.ioModal)
  }

  function validateImportInput() {
    var res = parseImportPayload(els.ioImportTextarea.value, ioState.importFileName)
    ioState.parsedImport = res.ok ? res : null
    els.ioConfirmImportBtn.disabled = !res.ok
    if (res.empty) {
      els.ioImportSummary.hidden = true
      els.ioImportError.hidden = true
      els.ioImportBundleModeWrap.hidden = true
      return
    }
    if (!res.ok) {
      els.ioImportSummary.hidden = true
      els.ioImportBundleModeWrap.hidden = true
      els.ioImportError.hidden = false
      els.ioImportError.textContent = res.error
      return
    }
    els.ioImportError.hidden = true
    els.ioImportSummary.hidden = false
    if (res.presets.length === 1) {
      var p = res.presets[0]
      var promptCnt = p.advanced ? p.blocks.filter(function (b) { return b.role !== "original" && b.role !== "original_system" }).length : (p.system_prompt ? 1 : 0)
      var rxCnt = (p.regexes || []).length
      els.ioImportSummary.textContent = t("Detected: ") + res.formatLabel + " · " + p.name + " (" + promptCnt + " " + t("prompts") + ", " + rxCnt + " " + t("regexes") + ")"
      els.ioImportBundleModeWrap.hidden = true
    } else {
      els.ioImportSummary.textContent = t("Detected: ") + res.formatLabel + " · " + res.presets.length + " " + t("presets")
      els.ioImportBundleModeWrap.hidden = false
    }
  }

  function openImportModal() {
    ioState.mode = "import"
    ioState.importBundleMode = "append"
    ioState.importFileName = ""
    ioState.parsedImport = null
    els.ioModalTitle.textContent = t("Import preset")
    els.ioExportPane.hidden = true
    els.ioExportFooter.hidden = true
    els.ioImportPane.hidden = false
    els.ioImportFooter.hidden = false
    els.ioImportTextarea.value = ""
    els.ioFileInput.value = ""
    els.importBundleModeSegmented.querySelectorAll("[data-mode]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-mode") === "append")
    })
    validateImportInput()
    openModalElement(els.ioModal)
    els.ioImportTextarea.focus()
  }

  function closeIOModal() {
    closeModalElement(els.ioModal)
  }

  function handleImportFile(file) {
    if (!file) return
    ioState.importFileName = file.name || ""
    var reader = new FileReader()
    reader.onload = function () {
      els.ioImportTextarea.value = String(reader.result || "")
      validateImportInput()
    }
    reader.readAsText(file)
  }

  els.exportModeSegmented.querySelectorAll("[data-export]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      ioState.exportScope = btn.getAttribute("data-export")
      els.exportModeSegmented.querySelectorAll("[data-export]").forEach(function (b) {
        b.classList.toggle("active", b === btn)
      })
      renderExportContent()
    })
  })

  els.importBundleModeSegmented.querySelectorAll("[data-mode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      ioState.importBundleMode = btn.getAttribute("data-mode")
      els.importBundleModeSegmented.querySelectorAll("[data-mode]").forEach(function (b) {
        b.classList.toggle("active", b === btn)
      })
    })
  })

  els.ioCopyExportBtn.addEventListener("click", function () {
    copyTextToClipboard(els.ioExportTextarea.value, els.ioExportTextarea).then(function (ok) {
      els.ioExportFeedback.textContent = ok ? t("Copied!") : t("Select the JSON text above and press Ctrl+C.")
    })
  })

  els.ioDownloadExportBtn.addEventListener("click", function () {
    var json = els.ioExportTextarea.value
    var safeName = ioState.exportScope === "all"
      ? "novadesk-prompt-presets"
      : (activePreset().name || "preset").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "preset"
    var filename = safeName + ".novadesk-preset.json"
    try {
      var a = document.createElement("a")
      a.download = filename
      var blobUrl = ""
      if (typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        var blob = new Blob([json], { type: "application/json;charset=utf-8" })
        blobUrl = URL.createObjectURL(blob)
        a.href = blobUrl
      } else {
        a.href = "data:application/json;charset=utf-8," + encodeURIComponent(json)
      }
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      if (blobUrl) setTimeout(function () { URL.revokeObjectURL(blobUrl) }, 1500)
      els.ioExportFeedback.textContent = t("Download triggered: ") + filename + " · " + t("If blocked by embedded frame, use Copy JSON.")
    } catch (_) {
      els.ioExportFeedback.textContent = t("Download blocked by sandbox; please use Copy JSON.")
    }
  })

  els.ioPickFileBtn.addEventListener("click", function () { els.ioFileInput.click() })
  els.ioFileInput.addEventListener("change", function () {
    if (els.ioFileInput.files && els.ioFileInput.files[0]) {
      handleImportFile(els.ioFileInput.files[0])
    }
  })
  els.ioDropzone.addEventListener("dragover", function (ev) {
    ev.preventDefault()
    els.ioDropzone.classList.add("is-dragover")
  })
  els.ioDropzone.addEventListener("dragleave", function () {
    els.ioDropzone.classList.remove("is-dragover")
  })
  els.ioDropzone.addEventListener("drop", function (ev) {
    ev.preventDefault()
    els.ioDropzone.classList.remove("is-dragover")
    if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
      handleImportFile(ev.dataTransfer.files[0])
    }
  })
  els.ioImportTextarea.addEventListener("input", validateImportInput)

  els.ioConfirmImportBtn.addEventListener("click", function () {
    if (!ioState.parsedImport || !ioState.parsedImport.presets.length) return
    var incoming = ioState.parsedImport.presets
    if (incoming.length > 1 && ioState.importBundleMode === "replace") {
      state.presets = incoming
      state.activePresetId = incoming[0].id
    } else {
      for (var i = 0; i < incoming.length; i++) {
        state.presets.push(incoming[i])
      }
      state.activePresetId = incoming[0].id
    }
    closeIOModal()
    renderAll()
    markEdited(true)
    setStatus(t("Imported ") + incoming.length + " " + t("preset(s). Remember to save changes."), "ok")
  })

  els.ioModalCloseBtn.addEventListener("click", closeIOModal)
  els.ioExportDoneBtn.addEventListener("click", closeIOModal)
  els.ioImportCancelBtn.addEventListener("click", closeIOModal)

  // ---------------------------------------------------------------------------
  // Modal 4: Sandbox-Safe Rename / Confirm Dialog
  // ---------------------------------------------------------------------------

  var dialogHandler = null

  function openSmallDialog(opts) {
    els.dialogModalTitle.textContent = opts.title || ""
    if (opts.message) {
      els.dialogModalMessage.hidden = false
      els.dialogModalMessage.textContent = opts.message
    } else {
      els.dialogModalMessage.hidden = true
    }
    if (opts.inputValue !== undefined) {
      els.dialogModalInput.hidden = false
      els.dialogModalInput.value = opts.inputValue
      els.dialogModalInput.placeholder = opts.placeholder || ""
    } else {
      els.dialogModalInput.hidden = true
    }
    els.dialogModalConfirmBtn.textContent = opts.confirmText || t("Confirm")
    els.dialogModalConfirmBtn.className = opts.danger ? "btn-danger" : "btn-primary"
    dialogHandler = opts.onConfirm || null
    openModalElement(els.dialogModal)
    if (!els.dialogModalInput.hidden) {
      els.dialogModalInput.focus()
      els.dialogModalInput.select()
    } else {
      els.dialogModalConfirmBtn.focus()
    }
  }

  function closeSmallDialog() {
    dialogHandler = null
    closeModalElement(els.dialogModal)
  }

  function confirmSmallDialog() {
    var fn = dialogHandler
    var val = els.dialogModalInput.value
    closeSmallDialog()
    if (fn) fn(val)
  }

  els.dialogModalCloseBtn.addEventListener("click", closeSmallDialog)
  els.dialogModalCancelBtn.addEventListener("click", closeSmallDialog)
  els.dialogModalConfirmBtn.addEventListener("click", confirmSmallDialog)
  els.dialogModalInput.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") {
      ev.preventDefault()
      confirmSmallDialog()
    }
  })

  // Backdrop click & global keyboard shortcuts
  ;[els.promptEditorModal, els.regexEditorModal, els.ioModal, els.dialogModal].forEach(function (modal) {
    modal.addEventListener("mousedown", function (ev) {
      if (ev.target !== modal) return
      if (modal === els.promptEditorModal) closePromptEditor()
      else if (modal === els.regexEditorModal) closeRegexEditor()
      else if (modal === els.ioModal) closeIOModal()
      else if (modal === els.dialogModal) closeSmallDialog()
    })
  })

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      if (state.dragIndex >= 0) {
        state.dragCancelled = true
        clearDropIndicators()
        return
      }
      if (!els.dialogModal.hidden) { closeSmallDialog(); return }
      if (!els.promptEditorModal.hidden) { closePromptEditor(); return }
      if (!els.regexEditorModal.hidden) { closeRegexEditor(); return }
      if (!els.ioModal.hidden) { closeIOModal(); return }
      return
    }
    var mod = ev.ctrlKey || ev.metaKey
    if (mod && ev.key === "Enter") {
      if (!els.promptEditorModal.hidden) {
        ev.preventDefault()
        applyPromptEditor()
        return
      }
      if (!els.regexEditorModal.hidden) {
        ev.preventDefault()
        applyRegexEditor()
        return
      }
    }
    if (mod && ev.key.toLowerCase() === "s") {
      ev.preventDefault()
      if (!els.promptEditorModal.hidden) applyPromptEditor()
      else if (!els.regexEditorModal.hidden) applyRegexEditor()
      else saveOptions()
    }
  })

  // ---------------------------------------------------------------------------
  // Preview & Raw JSON
  // ---------------------------------------------------------------------------

  function renderPreviewAndRaw(precomputedSnapshot) {
    var preset = activePreset()
    if (preview) {
      var pausePrefix = state.enabled ? "" : ("[" + t("Plugin disabled") + "] ")
      if (state.previewDir === "response") {
        var simR = preview.simulateResponse(preset, state.previewProto, els.sampleReplyInput.value, els.sampleThinkingInput.value)
        els.previewStatusNote.textContent = pausePrefix + (simR.changed ? "" : t("Unchanged (no active response regex matched)"))
        els.previewOutput.textContent = JSON.stringify(simR.payload, null, 2)
      } else {
        var sim = preview.simulate(preset, state.previewProto, els.sampleSysInput.value, els.sampleUserInput.value)
        els.previewStatusNote.textContent = pausePrefix + (sim.changed ? "" : t("Unchanged (preset has no active prompt effect)"))
        els.previewOutput.textContent = JSON.stringify(sim.payload, null, 2)
      }
    }
    if (document.activeElement !== els.rawJsonTextarea) {
      els.rawJsonTextarea.value = precomputedSnapshot
        ? JSON.stringify(JSON.parse(precomputedSnapshot), null, 2)
        : JSON.stringify(storeToOptions(state), null, 2)
      els.rawJsonError.textContent = ""
    }
  }

  function renderAll() {
    renderMasterSwitch()
    renderSummary()
    renderPresetBar()
    renderScope()
    renderPromptSection()
    renderRegexList()
    if (state.previewOpen) renderPreviewAndRaw()
    els.saveBtn.disabled = !state.loaded || state.saving || !state.dirty || state.lastPayloadBytes > MAX_OPTIONS_BYTES
    els.discardBtn.disabled = !state.loaded || state.saving || !state.dirty
  }

  function loadOptions(rawOpts, keepLiveEnabled) {
    var liveEnabled = state.enabled
    var store = optionsToStore(rawOpts)
    state.enabled = keepLiveEnabled ? liveEnabled : store.enabled
    state.activePresetId = store.activePresetId
    state.presets = store.presets
    var normalized = storeToOptions(state)
    state.savedPayload = normalized
    state.savedEditableSnapshot = editableSnapshotFromOptions(normalized)
    updateSizeBadge(JSON.stringify(normalized))
    state.dirty = false
    renderAll()
  }

  function scheduleMasterSwitchSync(delayMs) {
    if (state.masterSyncTimer) clearTimeout(state.masterSyncTimer)
    state.masterSyncTimer = setTimeout(function () {
      state.masterSyncTimer = null
      persistMasterSwitch()
    }, delayMs || 1100)
  }

  // Persists ONLY the top-level `enabled` master switch immediately without
  // saving or discarding any in-progress preset edits.
  function persistMasterSwitch() {
    if (!state.loaded) return
    var desired = state.enabled !== false
    if (state.savedPayload) state.savedPayload.enabled = desired

    if (!state.isNovaDesk) {
      setStatus(t(desired ? "Plugin enabled immediately." : "Plugin disabled immediately."), "ok")
      return
    }

    if (state.saving || state.masterSyncing) {
      scheduleMasterSwitchSync(600)
      return
    }

    var base = state.savedPayload ? clone(state.savedPayload) : storeToOptions(state)
    base.enabled = desired
    var prevSaved = !desired

    state.masterSyncing = true
    setStatus(t("Saving…"), "")
    Promise.resolve()
      .then(function () { return globalThis.novadesk.options.set(base) })
      .then(function (saved) {
        if (saved && typeof saved === "object") {
          var savedStore = optionsToStore(saved)
          var nextSaved = storeToOptions(savedStore)
          nextSaved.enabled = state.enabled !== false
          state.savedPayload = nextSaved
        } else if (state.savedPayload) {
          state.savedPayload.enabled = desired
        }
        if (state.enabled !== desired) {
          // User toggled again while request was in flight; sync latest value
          scheduleMasterSwitchSync(1100)
        } else {
          setStatus(t(desired ? "Plugin enabled immediately." : "Plugin disabled immediately."), "ok")
        }
      })
      .catch(function (err) {
        var msg = String(err && err.message ? err.message : err || "")
        if (/429|once a second|too many/i.test(msg)) {
          setStatus(t("Syncing switch state…"), "")
          scheduleMasterSwitchSync(1100)
        } else {
          state.enabled = prevSaved
          if (state.savedPayload) state.savedPayload.enabled = prevSaved
          renderMasterSwitch()
          renderSummary()
          if (state.previewOpen) renderPreviewAndRaw()
          setStatus(t("Save failed: ") + (msg || "unknown error"), "error")
        }
      })
      .then(function () {
        state.masterSyncing = false
      })
  }

  function saveOptions() {
    flushDirtyCheck()
    if (!state.loaded || state.saving || !state.dirty) return
    if (state.lastPayloadBytes > MAX_OPTIONS_BYTES) {
      setStatus(t("Configuration exceeds NovaDesk's 64 KB options limit. Please shorten or remove unused presets."), "error")
      return
    }
    if (state.masterSyncTimer) {
      clearTimeout(state.masterSyncTimer)
      state.masterSyncTimer = null
    }
    var payload = storeToOptions(state)
    var sentEnabled = payload.enabled
    if (!state.isNovaDesk) {
      state.savedPayload = payload
      state.savedEditableSnapshot = editableSnapshotFromOptions(payload)
      state.dirty = false
      els.saveBtn.disabled = true
      els.discardBtn.disabled = true
      setStatus(t("Saved.") + " (" + t("Preview mode (outside novadesk): changes are kept in memory only.") + ")", "ok")
      return
    }
    state.saving = true
    els.saveBtn.disabled = true
    els.discardBtn.disabled = true
    setStatus(t("Saving…"), "")
    Promise.resolve()
      .then(function () { return globalThis.novadesk.options.set(payload) })
      .then(function (saved) {
        var next = saved && typeof saved === "object" ? saved : payload
        var toggledDuringSave = (state.enabled !== false) !== sentEnabled
        loadOptions(next, toggledDuringSave)
        if (toggledDuringSave) {
          scheduleMasterSwitchSync(1100)
        }
        setStatus(t("Saved."), "ok")
      })
      .catch(function (err) {
        var msg = String(err && err.message ? err.message : err || "")
        if (/429|once a second|too many/i.test(msg)) {
          setStatus(t("Too frequent; please wait a moment and try again."), "error")
        } else {
          setStatus(t("Save failed: ") + (msg || "unknown error"), "error")
        }
      })
      .then(function () {
        state.saving = false
        els.saveBtn.disabled = !state.loaded || !state.dirty || state.lastPayloadBytes > MAX_OPTIONS_BYTES
        els.discardBtn.disabled = !state.loaded || !state.dirty
      })
  }

  function handleProviderAction(data) {
    if (!data || !data.provider || !data.provider.id) return
    var pid = String(data.provider.id).trim()
    if (!pid) return
    var lower = pid.toLowerCase()
    for (var i = 0; i < state.presets.length; i++) {
      var p = state.presets[i]
      if (p.scope_mode === "custom" && p.providers.some(function (x) { return x.toLowerCase() === lower })) {
        state.activePresetId = p.id
        renderAll()
        markEdited(true)
        setStatus(t("Provider action: switched to preset for ") + pid, "ok")
        return
      }
    }
    var newPreset = normalizePresetForUI({
      name: data.provider.name ? data.provider.name : pid,
      scope_mode: "custom",
      providers: [pid],
      override: true,
      position: "append",
    }, state.presets.length)
    state.presets.push(newPreset)
    state.activePresetId = newPreset.id
    renderAll()
    markEdited(true)
    setStatus(t("Provider action: created new preset for ") + pid, "ok")
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------

  els.masterEnabledToggle.addEventListener("change", function () {
    state.enabled = els.masterEnabledToggle.checked
    renderMasterSwitch()
    renderSummary()
    if (state.previewOpen) renderPreviewAndRaw()
    persistMasterSwitch()
  })

  els.presetSelect.addEventListener("change", function () {
    state.activePresetId = els.presetSelect.value
    renderAll()
    markEdited(true)
  })

  els.addPresetBtn.addEventListener("click", function () {
    var created = normalizePresetForUI({
      name: t("Preset") + " " + (state.presets.length + 1),
      scope_mode: "global",
      override: true,
      position: "append",
    }, state.presets.length)
    state.presets.push(created)
    state.activePresetId = created.id
    renderAll()
    markEdited(true)
  })

  els.renamePresetBtn.addEventListener("click", function () {
    var cur = activePreset()
    openSmallDialog({
      title: t("Rename preset"),
      inputValue: cur.name || "",
      placeholder: t("Preset name"),
      confirmText: t("Save"),
      onConfirm: function (val) {
        var next = String(val || "").trim()
        if (!next) return
        cur.name = next
        renderPresetBar()
        markEdited(true)
      },
    })
  })

  els.dupPresetBtn.addEventListener("click", function () {
    var cur = activePreset()
    var copy = clonePresetWithFreshIds(cur, (cur.name || t("Preset")) + " (copy)")
    var idx = activePresetIndex()
    state.presets.splice(idx + 1, 0, copy)
    state.activePresetId = copy.id
    renderAll()
    markEdited(true)
  })

  els.delPresetBtn.addEventListener("click", function () {
    if (state.presets.length <= 1) {
      setStatus(t("At least one preset must remain."), "error")
      return
    }
    var cur = activePreset()
    openSmallDialog({
      title: t("Delete preset"),
      message: t("Delete preset") + " \"" + (cur.name || t("Preset")) + "\"?",
      confirmText: t("Delete"),
      danger: true,
      onConfirm: function () {
        var idx = activePresetIndex()
        if (idx < 0 || state.presets.length <= 1) return
        state.presets.splice(idx, 1)
        var nextIdx = Math.min(idx, state.presets.length - 1)
        state.activePresetId = state.presets[nextIdx].id
        renderAll()
        markEdited(true)
      },
    })
  })

  els.importPresetBtn.addEventListener("click", openImportModal)
  els.exportPresetBtn.addEventListener("click", openExportModal)

  // Scope segmented switch
  els.scopeModeSegmented.querySelectorAll("[data-scope]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var mode = btn.getAttribute("data-scope")
      var preset = activePreset()
      if (preset.scope_mode === mode) return
      preset.scope_mode = mode === "custom" ? "custom" : "global"
      renderScope()
      markEdited(true)
    })
  })

  function bindTagInput(inputEl, btnEl, getArr) {
    btnEl.addEventListener("click", function () { addTagsFromInput(inputEl, getArr()) })
    inputEl.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        ev.preventDefault()
        addTagsFromInput(inputEl, getArr())
      }
    })
  }

  bindTagInput(els.providerInput, els.addProviderBtn, function () { return activePreset().providers })
  bindTagInput(els.modelInput, els.addModelBtn, function () { return activePreset().models })
  bindTagInput(els.agentInput, els.addAgentBtn, function () { return activePreset().agents })

  // Simple mode edit
  els.editSimplePromptBtn.addEventListener("click", function () {
    openPromptEditor({ mode: "simple" })
  })
  els.simplePromptRow.addEventListener("click", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest("button")) return
    openPromptEditor({ mode: "simple" })
  })

  els.simpleStrategySelect.addEventListener("change", function () {
    var preset = activePreset()
    var v = els.simpleStrategySelect.value
    if (v === "keep") {
      preset.override = false
    } else {
      preset.override = true
      preset.position = normalizePosition(v)
    }
    markEdited()
  })

  els.advancedToggle.addEventListener("change", function () {
    var preset = activePreset()
    var next = els.advancedToggle.checked
    preset.advanced = next
    if (next && !hasCustomBlocks(preset.blocks) && preset.system_prompt) {
      preset.blocks = defaultBlocks(preset.system_prompt, preset.position, preset.system_prompt_name)
      var seededSys = null
      for (var i = 0; i < preset.blocks.length; i++) {
        if (preset.blocks[i].role === "system") { seededSys = preset.blocks[i]; break }
      }
      if (seededSys && Array.isArray(preset.regexes)) {
        preset.regexes.forEach(function (rx) {
          if (!Array.isArray(rx.targets)) return
          var ci = rx.targets.indexOf("custom_system")
          if (ci >= 0) rx.targets[ci] = "block:" + seededSys.id
        })
      }
    }
    renderPresetBar()
    renderPromptSection()
    renderRegexList()
    markEdited(true)
  })

  els.addSysBlockBtn.addEventListener("click", function () { addCustomBlock("system") })
  els.addUserBlockBtn.addEventListener("click", function () { addCustomBlock("user") })
  els.addAssistantBlockBtn.addEventListener("click", function () { addCustomBlock("assistant") })
  els.presetAckBtn.addEventListener("click", function () { applyTemplate("ack") })
  els.addRegexBtn.addEventListener("click", addRegexRule)

  // Preview & Raw JSON controls
  els.previewToggleBtn.addEventListener("click", function () {
    state.previewOpen = !state.previewOpen
    els.previewSection.hidden = !state.previewOpen
    els.previewToggleBtn.textContent = t(state.previewOpen ? "Hide preview" : "Show preview")
    if (state.previewOpen) renderPreviewAndRaw()
  })

  els.tabPreviewBtn.addEventListener("click", function () {
    state.previewTab = "preview"
    els.tabPreviewBtn.classList.add("active")
    els.tabRawBtn.classList.remove("active")
    els.previewTabPane.hidden = false
    els.rawTabPane.hidden = true
    renderPreviewAndRaw()
  })

  els.tabRawBtn.addEventListener("click", function () {
    state.previewTab = "raw"
    els.tabRawBtn.classList.add("active")
    els.tabPreviewBtn.classList.remove("active")
    els.previewTabPane.hidden = true
    els.rawTabPane.hidden = false
    els.rawJsonTextarea.value = JSON.stringify(storeToOptions(state), null, 2)
    els.rawJsonError.textContent = ""
  })

  els.protoSegmented.querySelectorAll("[data-proto]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.previewProto = btn.getAttribute("data-proto")
      els.protoSegmented.querySelectorAll("[data-proto]").forEach(function (b) {
        b.classList.toggle("active", b === btn)
      })
      renderPreviewAndRaw()
    })
  })

  els.previewDirSegmented.querySelectorAll("[data-dir]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.previewDir = btn.getAttribute("data-dir")
      els.previewDirSegmented.querySelectorAll("[data-dir]").forEach(function (b) {
        b.classList.toggle("active", b === btn)
      })
      els.previewRequestSamples.hidden = state.previewDir !== "request"
      els.previewResponseSamples.hidden = state.previewDir !== "response"
      renderPreviewAndRaw()
    })
  })

  els.sampleSysInput.addEventListener("input", function () { renderPreviewAndRaw() })
  els.sampleUserInput.addEventListener("input", function () { renderPreviewAndRaw() })
  els.sampleReplyInput.addEventListener("input", function () { renderPreviewAndRaw() })
  els.sampleThinkingInput.addEventListener("input", function () { renderPreviewAndRaw() })

  els.applyJsonBtn.addEventListener("click", function () {
    try {
      var parsed = JSON.parse(els.rawJsonTextarea.value)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Root must be a JSON object")
      }
      els.rawJsonError.textContent = ""
      var nextStore = optionsToStore(parsed)
      state.activePresetId = nextStore.activePresetId
      state.presets = nextStore.presets
      renderAll()
      markEdited(true)
    } catch (err) {
      els.rawJsonError.textContent = t("Invalid JSON: ") + (err && err.message ? err.message : String(err))
    }
  })

  els.copyJsonBtn.addEventListener("click", function () {
    var txt = JSON.stringify(storeToOptions(state), null, 2)
    copyTextToClipboard(txt, els.rawJsonTextarea).then(function (ok) {
      if (ok) setStatus(t("Copied!"), "ok")
    })
  })

  els.saveBtn.addEventListener("click", saveOptions)
  els.discardBtn.addEventListener("click", function () {
    if (!state.savedPayload) return
    loadOptions(clone(state.savedPayload), true)
    setStatus(t("No unsaved changes."), "", 2200)
  })

  if (i18n) {
    i18n.onChange(function () {
      translateStatic()
      renderAll()
      if (state.loaded && state.statusTone !== "error") restoreIdleStatus()
    })
  }

  translateStatic()

  if (state.isNovaDesk) {
    var host = globalThis.novadesk
    if (typeof host.onAction === "function") {
      host.onAction(handleProviderAction)
    }
    var readProviders = typeof host.read === "function"
      ? Promise.resolve(host.read("providers:list")).catch(function () { return [] })
      : Promise.resolve([])

    Promise.all([Promise.resolve(host.options.get()), readProviders])
      .then(function (results) {
        var opts = results[0]
        var provs = Array.isArray(results[1]) ? results[1] : []
        state.knownProviders = provs
        state.loaded = true
        loadOptions(opts)
        setStatus(t("Ready."), "", 2200)
      })
      .catch(function (err) {
        state.loaded = false
        setStatus(String(err && err.message ? err.message : err || "Failed to load options"), "error")
      })
  } else {
    state.knownProviders = DEMO_PROVIDERS
    state.loaded = true
    els.envBadge.hidden = false
    els.envBadge.textContent = "Preview"
    loadOptions({
      enabled: true,
      active_preset: "default",
      presets: [
        {
          id: "default",
          name: t("Default preset"),
          scope_mode: "global",
          advanced: false,
          system_prompt: "Reply in the language the user writes in.",
          override: true,
          position: "append",
        },
      ],
    })
    setStatus(t("Preview mode (outside novadesk): changes are kept in memory only."), "")
  }
})()
