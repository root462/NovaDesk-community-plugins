// 路由寄生注入的纯判定逻辑（网关侧 ESM，与 page/routing-logic.js 保持逐字段一致）。
//
// 注意：这个文件会被 middleware.js（跑在网关 moejs 里，禁止任何 node:* 导入）引用，
// 因此只能写纯 JS，不依赖 Node/Bun API。

export const PENDING_KEY = '__novadesk_purge_pending__'

const EFFORT_RE = /\s*\((?:minimal|low|medium|high|xhigh|max)\)\s*$/i
// novadesk 给模型名加的别名后缀：Claude Code 接 1M 上下文时是 `group/deepseek[1m]`，
// 也有 `[200k]` 这类。它不是组名的一部分，不剥掉就会把 deepseek 组认成 "deepseek[1m]"。
const ALIAS_RE = /\s*\[[^\]\s]{1,16}\]\s*$/
const DESKTOP_TIERS = ['opus', 'sonnet', 'haiku', 'fable']
const DESKTOP_ALIAS_PATTERNS = [
  /^anthropic\/novadesk-(\d{10})$/i,
  /^mythos-novadesk-(\d{10})$/i,
  /^claude-novadesk-(\d{10})$/i,
  /^novadesk-(\d{10})\.anthropic\./i,
]

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str)
  const out = []
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i)
    if (code < 0x80) {
      out.push(code)
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if ((code & 0xfc00) === 0xd800 && i + 1 < str.length) {
      const next = str.charCodeAt(++i)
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

/**
 * desktopAliasNumber 复现 novadesk internal/gateway/desktop.go 的 aliasNumber：
 * FNV-1a 64-bit 取模 1e10 并左补零至 10 位十进制数字。
 */
export function desktopAliasNumber(id) {
  const bytes = utf8Bytes(String(id ?? ''))
  let h = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let i = 0; i < bytes.length; i++) {
    h ^= BigInt(bytes[i])
    h = (h * prime) & mask
  }
  return (h % 10000000000n).toString().padStart(10, '0')
}

/** extractDesktopAliasDigits 从 Claude Desktop / Science 别名中提取 10 位哈希数字。 */
export function extractDesktopAliasDigits(model) {
  const s = normalizeModel(model)
  if (!s) return ''
  for (const re of DESKTOP_ALIAS_PATTERNS) {
    const m = s.match(re)
    if (m) return m[1]
  }
  return ''
}

/** normalizeGroupId 规范化路由组标识：手工组去 `group/` 前缀，自动组保留 `auto/` 前缀。 */
export function normalizeGroupId(raw) {
  const s = normalizeModel(raw)
  if (!s) return ''
  const mg = s.match(/^group\/(.+)$/i)
  if (mg) return normalizeModel(mg[1])
  const ma = s.match(/^auto\/(.+)$/i)
  if (ma) return `auto/${normalizeModel(ma[1])}`
  return s
}

/** groupRefOf 返回该组在 novadesk 里的完整规范引用（手工组 `group/<id>`，自动组 `auto/<model>`）。 */
export function groupRefOf(groupId) {
  const g = normalizeGroupId(groupId)
  if (!g) return ''
  return /^auto\//i.test(g) ? g : `group/${g}`
}

/** groupAliasNumbers 计算一个路由组对应的 5 个 Desktop 别名数字（基础 + 4 档位）。 */
export function groupAliasNumbers(groupId) {
  const ref = groupRefOf(groupId)
  if (!ref) return []
  return [desktopAliasNumber(ref), ...DESKTOP_TIERS.map((t) => desktopAliasNumber(`${ref}\0${t}`))]
}

const AGENT_ALIASES = {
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

/** stripEffort 剥掉模型名末尾的推理档位后缀（例如 `gpt-5.4(high)` -> `gpt-5.4`）。 */
export function stripEffort(model) {
  return String(model ?? '')
    .trim()
    .replace(EFFORT_RE, '')
    .trim()
}

/** stripAlias 剥掉模型名末尾的别名后缀（`group/deepseek[1m]` -> `group/deepseek`）。 */
export function stripAlias(model) {
  return String(model ?? '')
    .trim()
    .replace(ALIAS_RE, '')
    .trim()
}

/** normalizeModel 把请求里的模型名收敛成可比较的形状：别名与档位后缀可以叠着来，剥到稳定为止。 */
export function normalizeModel(model) {
  let s = String(model ?? '').trim()
  for (let i = 0; i < 4; i++) {
    const next = stripAlias(stripEffort(s))
    if (next === s) break
    s = next
  }
  return s
}

/** agentKeys 生成一个 agent 标识的所有等价规范键，兼容显示名与 CLI id（如 Claude Code <-> claude）。 */
export function agentKeys(raw) {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return []
  const compact = s.replace(/[\s_]+/g, '-')
  const squashed = s.replace(/[\s_-]+/g, '')
  const set = new Set([s, compact, squashed])
  for (const [k, list] of Object.entries(AGENT_ALIASES)) {
    if (k === s || k === compact || list.includes(s) || list.includes(compact)) {
      set.add(k)
      for (const alias of list) set.add(alias)
    }
  }
  return [...set]
}

export function sameAgent(a, b) {
  const ka = agentKeys(a)
  if (!ka.length) return false
  const kb = new Set(agentKeys(b))
  return ka.some((k) => kb.has(k))
}

function normTarget(t) {
  if (!t || typeof t !== 'object') return null
  const groupId = normalizeGroupId(t.groupId || '')
  const providerId = String(t.providerId || '').trim()
  const providerName = String(t.providerName || '').trim()
  const preset = String(t.preset || '').trim()
  const account = String(t.account || '').trim()
  const model = normalizeModel(t.model || '')
  const key =
    String(t.key || '').trim() ||
    [groupId || '*', providerId || providerName || preset || '*', account || '*', model || '*'].join('::')
  if (!groupId && !providerId && !providerName && !preset && !model && !account) return null
  return {
    key,
    groupId,
    providerId,
    providerName,
    preset,
    account,
    model,
  }
}

/** normalizeRouting 规范化 options.routing，同时兼容旧版 options.agents。 */
export function normalizeRouting(raw, legacyAgents = []) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const active = r.active === true
  const hubInject = Boolean(r.hubInject)
  const skin = typeof r.skin === 'string' && r.skin.trim() ? r.skin.trim() : 'fish'
  const agents = Array.isArray(r.agents)
    ? r.agents.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
    : []
  const standbyAgents = Array.isArray(r.standbyAgents)
    ? r.standbyAgents.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
    : []
  const hiddenAgents = Array.isArray(r.hiddenAgents)
    ? r.hiddenAgents.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
    : []
  const targets = Array.isArray(r.targets) ? r.targets.map(normTarget).filter(Boolean) : []
  const legacy = Array.isArray(legacyAgents)
    ? legacyAgents.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
    : []
  return {
    active,
    hubInject,
    skin,
    agents,
    standbyAgents,
    hiddenAgents,
    targets,
    legacyAgents: legacy,
  }
}

/** extractGroupId 从请求的 model 字段解析路由组 id（`group/<id>` -> `<id>`，`auto/<model>` -> `auto/<model>`）。
 *
 * 别名与档位后缀先剥掉：Claude Code 拿 1M 上下文时 novadesk 给的 id 是
 * `group/deepseek[1m]`，档位是 `group/deepseek (high)`，两个都不是组名。
 */
export function extractGroupId(model) {
  const s = String(model ?? '').trim()
  const mg = s.match(/^group\/(.+)$/i)
  if (mg) return normalizeModel(mg[1])
  const ma = s.match(/^auto\/(.+)$/i)
  if (ma) return `auto/${normalizeModel(ma[1])}`
  return ''
}

/**
 * resolveGroupId 综合解析请求所属路由组：
 *   1. 优先采用上游 novadesk 核心暴露的 ctx.group / ctx.groupRef；
 *   2. 其次解析显式的 `group/<id>` / `auto/<model>`；
 *   3. 最后把 Claude Desktop / Science 别名（mythos-novadesk-<n> 等，含 4 档位）反查回 targets 中配置的 groupId。
 */
export function resolveGroupId(model, targets = [], ctxGroup = '') {
  const fromCtx = normalizeGroupId(ctxGroup)
  if (fromCtx) return fromCtx
  const direct = extractGroupId(model)
  if (direct) return direct
  const digits = extractDesktopAliasDigits(model)
  if (!digits || !Array.isArray(targets) || !targets.length) return ''
  for (const t of targets) {
    if (!t?.groupId) continue
    if (groupAliasNumbers(t.groupId).includes(digits)) {
      return normalizeGroupId(t.groupId)
    }
  }
  return ''
}

function isWholeGroupTarget(t) {
  return Boolean(t?.groupId && !t.providerId && !t.providerName && !t.preset && !t.account && !t.model)
}

function modelMatches(providerModel, targetModel) {
  const pm = normalizeModel(providerModel).toLowerCase()
  const tm = normalizeModel(targetModel).toLowerCase()
  if (!tm) return true
  if (!pm) return false
  if (pm === tm) return true
  if (pm.endsWith(`/${tm}`) || tm.endsWith(`/${pm}`)) return true
  return false
}

function singleProviderMatches(provider, target) {
  if (!provider || typeof provider !== 'object' || !target) return false
  const pid = String(provider.id || '').trim().toLowerCase()
  const tid = String(target.providerId || '').trim().toLowerCase()
  const pName = String(provider.name || '').trim().toLowerCase()
  const tName = String(target.providerName || '').trim().toLowerCase()
  const tPreset = String(target.preset || '').trim().toLowerCase()
  const pAcct = String(provider.account || '').trim().toLowerCase()
  const tAcct = String(target.account || '').trim().toLowerCase()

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
    // target 限定了供应商/账号，但 runtime 上下文缺少可比对字段时，保守不命中
    return false
  }
  return true
}

/**
 * matchProviderTarget 在 middleware.onProvider 里判定当前命中的上游成员是否被右侧包裹。
 * ctx.provider = { id, name, account, model }
 */
export function matchProviderTarget(provider, targets = []) {
  if (!provider || typeof provider !== 'object' || !Array.isArray(targets) || !targets.length) {
    return null
  }
  for (const t of targets) {
    if (singleProviderMatches(provider, t)) return t
  }
  return null
}

/**
 * decideRequest 在 gatewayHooks(onRequest) 阶段判定这次请求的处理动作：
 *   - 'skip': 不注入
 *   - 'inject': 当前已能确定需要注入（兼容旧版 / 总枢纽被包 / 来源 Agent 被包 / 直连模型命中）
 *   - 'defer': 请求指向路由组（group/<id>）或需要按上游账号区分，交给 middleware.onProvider 落地
 */
export function decideRequest({ options = {}, agent = '', model = '', group = '' } = {}) {
  const routing = normalizeRouting(options?.routing, options?.agents)
  const reqAgent = String(agent || '').trim()
  const reqModel = String(model || '').trim()

  // 未启用寄生路由拓扑时，完全保持旧版行为：options.agents 为空即放开所有 agent
  if (!routing.active) {
    if (routing.legacyAgents.length > 0 && !routing.legacyAgents.some((a) => sameAgent(a, reqAgent))) {
      return { action: 'skip', reason: 'agent-not-selected', targets: [] }
    }
    return { action: 'inject', reason: routing.legacyAgents.length ? 'legacy-agent' : 'global', targets: [] }
  }

  // 寄生模式已开启：若左侧全部与总枢纽、右侧模型均未被包裹，则不注入
  if (routing.hubInject) {
    return { action: 'inject', reason: 'hub-wrapped', targets: [] }
  }

  if (reqAgent && routing.agents.some((a) => sameAgent(a, reqAgent))) {
    return { action: 'inject', reason: 'agent-wrapped', targets: [] }
  }

  if (!routing.targets.length) {
    return { action: 'skip', reason: 'no-wrapped-node', targets: [] }
  }

  const groupId = resolveGroupId(reqModel, routing.targets, group)
  if (groupId) {
    const groupTargets = routing.targets.filter(
      (t) => !t.groupId || t.groupId.toLowerCase() === groupId.toLowerCase(),
    )
    if (!groupTargets.length) {
      return { action: 'skip', reason: 'group-not-wrapped', targets: [] }
    }
    const wholeGroupTargets = groupTargets.filter(
      (t) => isWholeGroupTarget(t) && t.groupId.toLowerCase() === groupId.toLowerCase(),
    )
    if (wholeGroupTargets.length > 0) {
      return { action: 'inject', reason: 'group-wrapped', groupId, targets: wholeGroupTargets }
    }
    return { action: 'defer', reason: 'group-member-targets', groupId, targets: groupTargets }
  }

  // 非路由组直连模型：先看是否能直接按 providerId/model 精确命中
  const reqLower = normalizeModel(reqModel).toLowerCase()
  const directMatches = routing.targets.filter((t) => {
    if (t.groupId) return false
    const tm = normalizeModel(t.model).toLowerCase()
    const pid = String(t.providerId || '').toLowerCase()
    const combo = pid && tm ? `${pid}/${tm}` : ''
    if (combo && reqLower === combo) return true
    if (tm && reqLower === tm && !t.account && !pid) return true
    return false
  })
  if (directMatches.length > 0) {
    return { action: 'inject', reason: 'direct-target', targets: directMatches }
  }

  // 仅非组目标参与 onProvider 兜底比对；带 groupId 的目标严格只作用于组请求
  const providerScoped = routing.targets.filter(
    (t) => !t.groupId && (Boolean(t.providerId || t.providerName || t.preset || t.account) || modelMatches(reqModel, t.model)),
  )
  if (providerScoped.length > 0) {
    return { action: 'defer', reason: 'provider-check', targets: providerScoped }
  }

  return { action: 'skip', reason: 'target-mismatch', targets: [] }
}
