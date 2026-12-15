// 浏览器侧与 lib/routing.mjs 对齐的路由判定纯函数（IIFE，挂到 globalThis.PurgeRoutingLogic）。
// tests/routing.test.mjs 会对比它和 lib/routing.mjs 的结论是否逐字一致。
;(function initPurgeRoutingLogic(root) {
  var PENDING_KEY = '__novadesk_purge_pending__'
  var EFFORT_RE = /\s*\((?:minimal|low|medium|high|xhigh|max)\)\s*$/i
  var ALIAS_RE = /\s*\[[^\]\s]{1,16}\]\s*$/
  var DESKTOP_TIERS = ['opus', 'sonnet', 'haiku', 'fable']
  var DESKTOP_ALIAS_PATTERNS = [
    /^anthropic\/novadesk-(\d{10})$/i,
    /^mythos-novadesk-(\d{10})$/i,
    /^claude-novadesk-(\d{10})$/i,
    /^novadesk-(\d{10})\.anthropic\./i,
  ]

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str)
    var out = []
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i)
      if (code < 0x80) {
        out.push(code)
      } else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
      } else if ((code & 0xfc00) === 0xd800 && i + 1 < str.length) {
        var next = str.charCodeAt(++i)
        code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff))
        out.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        )
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      }
    }
    return out
  }

  function desktopAliasNumber(id) {
    var bytes = utf8Bytes(String(id == null ? '' : id))
    var h = BigInt('0xcbf29ce484222325')
    var prime = BigInt('0x100000001b3')
    var mask = BigInt('0xffffffffffffffff')
    var mod = BigInt('10000000000')
    for (var i = 0; i < bytes.length; i++) {
      h = h ^ BigInt(bytes[i])
      h = (h * prime) & mask
    }
    var s = (h % mod).toString()
    while (s.length < 10) s = '0' + s
    return s
  }

  function extractDesktopAliasDigits(model) {
    var s = normalizeModel(model)
    if (!s) return ''
    for (var i = 0; i < DESKTOP_ALIAS_PATTERNS.length; i++) {
      var m = s.match(DESKTOP_ALIAS_PATTERNS[i])
      if (m) return m[1]
    }
    return ''
  }

  function normalizeGroupId(raw) {
    var s = normalizeModel(raw)
    if (!s) return ''
    var mg = s.match(/^group\/(.+)$/i)
    if (mg) return normalizeModel(mg[1])
    var ma = s.match(/^auto\/(.+)$/i)
    if (ma) return 'auto/' + normalizeModel(ma[1])
    return s
  }

  function groupRefOf(groupId) {
    var g = normalizeGroupId(groupId)
    if (!g) return ''
    return /^auto\//i.test(g) ? g : 'group/' + g
  }

  function groupAliasNumbers(groupId) {
    var ref = groupRefOf(groupId)
    if (!ref) return []
    var out = [desktopAliasNumber(ref)]
    for (var i = 0; i < DESKTOP_TIERS.length; i++) {
      out.push(desktopAliasNumber(ref + '\0' + DESKTOP_TIERS[i]))
    }
    return out
  }

  var AGENT_ALIASES = {
    claude: ['claude', 'claude-code', 'claudecode', 'claude code'],
    'claude-code': ['claude', 'claude-code', 'claudecode', 'claude code'],
    codex: ['codex', 'openai-codex', 'codex-cli'],
    opencode: ['opencode', 'open-code', 'open code'],
    dsh: ['dsh', 'deepseek-harness', 'deepseek harness'],
    zcode: ['zcode', 'z-code', 'z code'],
    'obsidian-memory': ['obsidian-memory', 'obsidian', 'obsidian 记忆 agent'],
    agy: ['agy', 'antigravity-cli', 'antigravity cli'],
    antigravity: ['antigravity'],
    workbuddy: ['workbuddy', 'workbuddy-ai'],
    qoder: ['qoder', 'qoder-cn'],
    cursor: ['cursor'],
    cline: ['cline'],
    windsurf: ['windsurf'],
    gemini: ['gemini', 'gemini-cli', 'gemini cli'],
  }

  function stripEffort(model) {
    return String(model == null ? '' : model)
      .trim()
      .replace(EFFORT_RE, '')
      .trim()
  }

  function stripAlias(model) {
    return String(model == null ? '' : model)
      .trim()
      .replace(ALIAS_RE, '')
      .trim()
  }

  function normalizeModel(model) {
    var s = String(model == null ? '' : model).trim()
    for (var i = 0; i < 4; i++) {
      var next = stripAlias(stripEffort(s))
      if (next === s) break
      s = next
    }
    return s
  }

  function agentKeys(raw) {
    var s = String(raw == null ? '' : raw).trim().toLowerCase()
    if (!s) return []
    var compact = s.replace(/[\s_]+/g, '-')
    var squashed = s.replace(/[\s_-]+/g, '')
    var set = {}
    set[s] = true
    set[compact] = true
    set[squashed] = true
    var keys = Object.keys(AGENT_ALIASES)
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i]
      var list = AGENT_ALIASES[k]
      if (k === s || k === compact || list.indexOf(s) >= 0 || list.indexOf(compact) >= 0) {
        set[k] = true
        for (var j = 0; j < list.length; j++) set[list[j]] = true
      }
    }
    return Object.keys(set)
  }

  function sameAgent(a, b) {
    var ka = agentKeys(a)
    if (!ka.length) return false
    var kb = agentKeys(b)
    for (var i = 0; i < ka.length; i++) {
      if (kb.indexOf(ka[i]) >= 0) return true
    }
    return false
  }

  function normTarget(t) {
    if (!t || typeof t !== 'object') return null
    var groupId = normalizeGroupId(t.groupId || '')
    var providerId = String(t.providerId || '').trim()
    var providerName = String(t.providerName || '').trim()
    var preset = String(t.preset || '').trim()
    var account = String(t.account || '').trim()
    var model = normalizeModel(t.model || '')
    var key =
      String(t.key || '').trim() ||
      [groupId || '*', providerId || providerName || preset || '*', account || '*', model || '*'].join('::')
    if (!groupId && !providerId && !providerName && !preset && !model && !account) return null
    return {
      key: key,
      groupId: groupId,
      providerId: providerId,
      providerName: providerName,
      preset: preset,
      account: account,
      model: model,
    }
  }

  function cleanList(arr) {
    if (!Array.isArray(arr)) return []
    var out = []
    for (var i = 0; i < arr.length; i++) {
      if (typeof arr[i] === 'string' && arr[i].trim()) out.push(arr[i].trim())
    }
    return out
  }

  function normalizeRouting(raw, legacyAgents) {
    var r = raw && typeof raw === 'object' ? raw : {}
    var rawTargets = Array.isArray(r.targets) ? r.targets : []
    var targets = []
    for (var i = 0; i < rawTargets.length; i++) {
      var nt = normTarget(rawTargets[i])
      if (nt) targets.push(nt)
    }
    return {
      active: r.active === true,
      hubInject: Boolean(r.hubInject),
      skin: typeof r.skin === 'string' && r.skin.trim() ? r.skin.trim() : 'fish',
      agents: cleanList(r.agents),
      standbyAgents: cleanList(r.standbyAgents),
      hiddenAgents: cleanList(r.hiddenAgents),
      targets: targets,
      legacyAgents: cleanList(legacyAgents),
    }
  }

  function extractGroupId(model) {
    var s = String(model == null ? '' : model).trim()
    var mg = s.match(/^group\/(.+)$/i)
    if (mg) return normalizeModel(mg[1])
    var ma = s.match(/^auto\/(.+)$/i)
    if (ma) return 'auto/' + normalizeModel(ma[1])
    return ''
  }

  function resolveGroupId(model, targets, ctxGroup) {
    var fromCtx = normalizeGroupId(ctxGroup)
    if (fromCtx) return fromCtx
    var direct = extractGroupId(model)
    if (direct) return direct
    var digits = extractDesktopAliasDigits(model)
    if (!digits || !Array.isArray(targets) || !targets.length) return ''
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i]
      if (!t || !t.groupId) continue
      if (groupAliasNumbers(t.groupId).indexOf(digits) >= 0) {
        return normalizeGroupId(t.groupId)
      }
    }
    return ''
  }

  function isWholeGroupTarget(t) {
    return Boolean(t && t.groupId && !t.providerId && !t.providerName && !t.preset && !t.account && !t.model)
  }

  function modelMatches(providerModel, targetModel) {
    var pm = normalizeModel(providerModel).toLowerCase()
    var tm = normalizeModel(targetModel).toLowerCase()
    if (!tm) return true
    if (!pm) return false
    if (pm === tm) return true
    if (pm.endsWith('/' + tm) || tm.endsWith('/' + pm)) return true
    return false
  }

  function singleProviderMatches(provider, target) {
    if (!provider || typeof provider !== 'object' || !target) return false
    var pid = String(provider.id || '').trim().toLowerCase()
    var tid = String(target.providerId || '').trim().toLowerCase()
    var pName = String(provider.name || '').trim().toLowerCase()
    var tName = String(target.providerName || '').trim().toLowerCase()
    var tPreset = String(target.preset || '').trim().toLowerCase()
    var pAcct = String(provider.account || '').trim().toLowerCase()
    var tAcct = String(target.account || '').trim().toLowerCase()

    if (!modelMatches(provider.model, target.model)) return false

    if (tid && pid) {
      if (tid !== pid) return false
      if (tAcct && pAcct && pAcct !== pid && pAcct !== tPreset && tAcct !== pAcct) return false
    } else if (tName && pName) {
      if (tName !== pName) return false
      if (tAcct && pAcct && pAcct !== pid && pAcct !== tPreset && tAcct !== pAcct) return false
    } else if (tPreset && (pid || pAcct)) {
      if (tPreset !== pid && tPreset !== pAcct) return false
    } else if (tAcct && pAcct) {
      if (tAcct !== pAcct) return false
    } else if (tid || tName || tPreset || tAcct) {
      return false
    }
    return true
  }

  function matchProviderTarget(provider, targets) {
    if (!provider || typeof provider !== 'object' || !Array.isArray(targets) || !targets.length) return null
    for (var i = 0; i < targets.length; i++) {
      if (singleProviderMatches(provider, targets[i])) return targets[i]
    }
    return null
  }

  function decideRequest(input) {
    var params = input && typeof input === 'object' ? input : {}
    var options = params.options && typeof params.options === 'object' ? params.options : {}
    var routing = normalizeRouting(options.routing, options.agents)
    var reqAgent = String(params.agent || '').trim()
    var reqModel = String(params.model || '').trim()
    var reqGroup = String(params.group || '').trim()

    if (!routing.active) {
      if (routing.legacyAgents.length > 0 && !routing.legacyAgents.some(function (a) { return sameAgent(a, reqAgent) })) {
        return { action: 'skip', reason: 'agent-not-selected', targets: [] }
      }
      return { action: 'inject', reason: routing.legacyAgents.length ? 'legacy-agent' : 'global', targets: [] }
    }

    if (routing.hubInject) {
      return { action: 'inject', reason: 'hub-wrapped', targets: [] }
    }

    if (reqAgent && routing.agents.some(function (a) { return sameAgent(a, reqAgent) })) {
      return { action: 'inject', reason: 'agent-wrapped', targets: [] }
    }

    if (!routing.targets.length) {
      return { action: 'skip', reason: 'no-wrapped-node', targets: [] }
    }

    var groupId = resolveGroupId(reqModel, routing.targets, reqGroup)
    if (groupId) {
      var groupTargets = routing.targets.filter(function (t) {
        return !t.groupId || t.groupId.toLowerCase() === groupId.toLowerCase()
      })
      if (!groupTargets.length) {
        return { action: 'skip', reason: 'group-not-wrapped', targets: [] }
      }
      var wholeGroupTargets = groupTargets.filter(function (t) {
        return isWholeGroupTarget(t) && t.groupId.toLowerCase() === groupId.toLowerCase()
      })
      if (wholeGroupTargets.length > 0) {
        return { action: 'inject', reason: 'group-wrapped', groupId: groupId, targets: wholeGroupTargets }
      }
      return { action: 'defer', reason: 'group-member-targets', groupId: groupId, targets: groupTargets }
    }

    var reqLower = normalizeModel(reqModel).toLowerCase()
    var directMatches = routing.targets.filter(function (t) {
      if (t.groupId) return false
      var tm = normalizeModel(t.model).toLowerCase()
      var pid = String(t.providerId || '').toLowerCase()
      var combo = pid && tm ? pid + '/' + tm : ''
      if (combo && reqLower === combo) return true
      if (tm && reqLower === tm && !t.account && !pid) return true
      return false
    })
    if (directMatches.length > 0) {
      return { action: 'inject', reason: 'direct-target', targets: directMatches }
    }

    var providerScoped = routing.targets.filter(function (t) {
      return !t.groupId && (Boolean(t.providerId || t.providerName || t.preset || t.account) || modelMatches(reqModel, t.model))
    })
    if (providerScoped.length > 0) {
      return { action: 'defer', reason: 'provider-check', targets: providerScoped }
    }

    return { action: 'skip', reason: 'target-mismatch', targets: [] }
  }

  root.PurgeRoutingLogic = {
    PENDING_KEY: PENDING_KEY,
    stripEffort: stripEffort,
    agentKeys: agentKeys,
    sameAgent: sameAgent,
    normalizeRouting: normalizeRouting,
    normalizeGroupId: normalizeGroupId,
    groupRefOf: groupRefOf,
    desktopAliasNumber: desktopAliasNumber,
    extractDesktopAliasDigits: extractDesktopAliasDigits,
    groupAliasNumbers: groupAliasNumbers,
    extractGroupId: extractGroupId,
    resolveGroupId: resolveGroupId,
    matchProviderTarget: matchProviderTarget,
    decideRequest: decideRequest,
  }
})(typeof globalThis !== 'undefined' ? globalThis : window)
