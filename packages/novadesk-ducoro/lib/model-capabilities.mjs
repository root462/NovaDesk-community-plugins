// Pure capability planning. Nothing here changes NovaDesk routes or calls an LLM.
import { isPlainObject, trimmedString as text } from './utils.mjs'
const own = (object, key) => Object.hasOwn(object ?? {}, key)

const OFFICIAL_PROVIDERS = [
  'zai', 'zai-coding-cn', 'kimi-coding', 'moonshotai', 'moonshotai-cn',
  'anthropic', 'openai', 'google', 'deepseek', 'xai',
  'minimax', 'minimax-cn', 'alibaba', 'alibaba-cn',
]

// Normalize formatting only. Versions, context variants, dates and suffixes
// remain significant: k3.1-pro is never shortened to k3, nor Flash to base GLM.
const normalizedIdentity = value => text(value).split(' · ')[0].toLowerCase()
    .replace(/[\s_\u2010-\u2015]+/g, '-').replace(/-+/g, '-')

function modelIdentity(value) {
  let name = normalizedIdentity(value)
  if (/^k\d/.test(name)) name = `kimi-${name}`
  return /^(?:glm-\d|kimi-k\d|deepseek-|claude-|gpt-|o\d(?:-|$)|gemini-|grok-|qwen\d|minimax-)/.test(name) ? name : null
}

const descriptors = value => Array.isArray(value) ? value.map(m => typeof m === 'string' ? { id: m } : m)
  : value && typeof value === 'object' ? Object.entries(value).map(([id, m]) => ({ ...(m && typeof m === 'object' ? m : {}), id })) : []

// Copy model metadata only, never credentials, URLs, headers or account data.
const safeModel = model => Object.fromEntries(['id', 'name', 'context', 'contextWindow', 'efforts', 'images', 'tools']
  .filter(key => own(model, key)).map(key => [key, model[key]]))

function modelIndex(exported, providers, pluginProviders) {
  const index = new Map()
  for (const provider of [...(Array.isArray(pluginProviders) ? pluginProviders : []), ...(Array.isArray(providers?.providers) ? providers.providers : [])]) {
    if (!text(provider?.id)) continue
    for (const model of descriptors(provider.models)) {
      if (!text(model?.id)) continue
      const id = `${provider.id}/${model.id}`
      index.set(id, { ...index.get(id), ...safeModel(model), id })
    }
  }
  for (const model of descriptors(exported)) {
    if (text(model?.id)) index.set(model.id, { ...index.get(model.id), ...safeModel(model) })
  }
  return index
}

function identityFor(id, index, identity = modelIdentity) {
  const model = index.get(id)
  const fromId = identity(id.split('/').at(-1))
  const fromName = identity(model?.name)
  // Conflicting recognized IDs/names are evidence of an alias requiring review.
  return fromId && fromName && fromId !== fromName ? null : fromId ?? fromName
}

function commonCapabilities(members, index) {
  const models = members.map(id => index.get(id) ?? {})
  const contexts = models.map(m => [m.context, m.contextWindow].find(v => typeof v === 'number' && Number.isFinite(v) && v > 0) ?? null)
  const effortsKnown = models.every(m => Array.isArray(m.efforts))
  const flags = name => models.every(m => typeof m[name] === 'boolean') ? models.every(m => m[name]) : null
  const differences = []
  if (new Set(contexts.filter(Boolean)).size > 1) differences.push('member-context-limits-differ')
  if (new Set(models.filter(m => Array.isArray(m.efforts)).map(m => JSON.stringify([...new Set(m.efforts)].sort()))).size > 1) differences.push('member-thinking-levels-differ')
  for (const flag of ['images', 'tools']) {
    if (new Set(models.map(m => m[flag]).filter(value => typeof value === 'boolean')).size > 1) differences.push(`member-${flag}-support-differs`)
  }
  return {
    contextWindow: contexts.some(Boolean) ? Math.min(...contexts.filter(Boolean)) : null,
    contextComplete: contexts.every(Boolean),
    thinkingLevels: effortsKnown ? [...new Set(models[0]?.efforts ?? [])].filter(level => models.every(m => m.efforts.includes(level))) : null,
    images: flags('images'), tools: flags('tools'), differences,
  }
}

function capabilityIssues(reference, common) {
  if (!reference) return []
  const issues = []
  if (common.contextWindow && reference.contextWindow > common.contextWindow) issues.push('reference-context-exceeds-member-limit')
  const depths = reference.thinkingCapability?.depths
  if (Array.isArray(common.thinkingLevels) && Array.isArray(depths)
    && depths.some(level => !common.thinkingLevels.includes(level))) issues.push('reference-thinking-exceeds-member-levels')
  return issues
}

// Resolve every exported route independently, including inactive groups. The
// returned provenance is committed only after a verified connection readback.
export function resolveCapabilityMappings({
  ids, catalog, existing = {}, exported = [], providers = null, pluginProviders = [],
  previous = null, overrides = {}, officialProviders = OFFICIAL_PROVIDERS, metadataUnavailable = false,
}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)
    || Object.values(overrides).some(value => value !== null && !text(value))) throw Error('modelCapabilityRefs must map route IDs to catalog references or null')
  if (!Array.isArray(officialProviders) || officialProviders.some(provider => !text(provider))) throw Error('officialProviders must be a list of catalog provider IDs')
  const index = modelIndex(exported, providers, pluginProviders)
  const groups = new Map((Array.isArray(providers?.groups) ? providers.groups : [])
    .filter(group => text(group?.id)).map(group => [`group/${group.id}`, group]))
  const entries = [], refs = {}, automatic = {}, manual = {}
  const cat = Array.isArray(catalog) ? catalog.filter(c => text(c?.provider) && text(c?.id)) : null
  // Exact IDs supplied by upstream recognize new model families without a
  // plugin release. Formatting normalization never removes version suffixes.
  const upstreamIds = new Set((cat ?? []).map(c => normalizedIdentity(c.id)).filter(Boolean))
  const identityOf = value => modelIdentity(value) ?? (upstreamIds.has(normalizedIdentity(value)) ? normalizedIdentity(value) : null)
  const coordinate = entry => `${entry.provider}/${entry.id}`
  const catalogByRef = new Map((cat ?? []).map(c => [coordinate(c), c]))
  const catalogEntry = ref => (ref ? catalogByRef.get(ref) : undefined)
  const candidatesByIdentity = new Map()
  for (const c of cat ?? []) {
    const ident = identityOf(c.id) ?? identityOf(c.name)
    if (!ident) continue
    let list = candidatesByIdentity.get(ident)
    if (!list) { list = []; candidatesByIdentity.set(ident, list) }
    list.push(c)
  }
  const candidatesFor = identity => (identity ? candidatesByIdentity.get(identity) ?? [] : [])
  const providerRank = new Map(officialProviders.map((provider, idx) => [provider, idx]))
  const resolvedGroups=new Map();let edges=0;
  const expand = (id, stack = new Set()) => {
    if(stack.size>128 || edges>100000 || groups.size>10000)return {members:[],error:"group-limit"};
    if(resolvedGroups.has(id))return resolvedGroups.get(id);
    if (!id.startsWith('group/')) return { members: [id] }
    if (stack.has(id)) return { members: [], error: 'cyclic-group' }
    const group = groups.get(id)
    // Exported group names alone cannot prove homogeneous membership.
    const groupMembers=group?.members;
    if (!group || !Array.isArray(groupMembers) || !groupMembers.length) return { members: [], error: 'membership-unavailable' }
    const next = new Set([...stack, id]), members = new Set()
    for (const member of groupMembers) {
      edges++;
      const memberId = typeof member === 'string' ? text(member) : text(member?.id)
      if (!memberId || !memberId.includes('/')) return { members: [], error: 'invalid-member' }
      const resolved = expand(memberId, next)
      if (resolved.error) return resolved
      for(const member of resolved.members){members.add(member);if(members.size>100000)return {members:[],error:'group-limit'}}
    }
    const result={ members: [...new Set(members)].sort() };resolvedGroups.set(id,result);return result
  }
  const existingRefs = isPlainObject(existing) ? existing : {}
  for (const id of [...new Set(ids)]) {
    // Recover pending writes per route: an operator may have edited one entry
    // after a lost response without making every other entry a manual choice.
    const previousRef = own(existingRefs, id) ? existingRefs[id] : undefined
    const pendingRef = own(previous?.pending?.refs, id) ? previous.pending.refs[id] ?? null : null
    const history = previous?.pending && (previousRef ?? null) === pendingRef
      ? previous.pending.provenance : previous
    const expanded = expand(id)
    const members = expanded.members
    const identities = [...new Set(members.map(member => identityFor(member, index, identityOf)).filter(Boolean))].sort()
    const unknown = members.some(member => !identityFor(member, index, identityOf))
    const identity = !unknown && identities.length === 1 ? identities[0] : null
    const candidates = candidatesFor(identity)
    const official = candidates.filter(c => providerRank.has(c.provider)).sort((a, b) =>
      providerRank.get(a.provider) - providerRank.get(b.provider)
      || Number(identityOf(b.id) === identity) - Number(identityOf(a.id) === identity)
      || coordinate(a).localeCompare(coordinate(b)))
    const best = official[0]
    const common = members.length ? commonCapabilities(members, index) : null
    let status = expanded.error ?? (unknown ? 'unrecognized-model' : identities.length > 1 ? 'mixed-models' : best ? 'matched' : 'no-official-match')
    let issues = capabilityIssues(best, common ?? {})
    if (status === 'matched' && issues.length) status = 'capability-mismatch'
    if (!cat || metadataUnavailable) {
      const unavailable = !cat ? 'catalog-unavailable' : 'metadata-unavailable'
      if (previousRef) refs[id] = previousRef
      if (own(history?.automatic, id)) automatic[id] = history.automatic[id]
      if (own(history?.manual, id)) manual[id] = history.manual[id]
      entries.push({ id, status: unavailable, source: previousRef ? 'retained' : 'none', reference: previousRef ?? null,
        identities, members, commonCapabilities: common, candidates: [], warnings: [unavailable] })
      continue
    }
    const tracked = history && (own(history.automatic, id) || own(history.manual, id))
    let isManual = own(history?.manual, id)
    if (tracked) {
      const expected = isManual ? history.manual[id] : history.automatic[id]
      if ((previousRef ?? null) !== (expected ?? null)) isManual = true
    } else if (previousRef) {
      // Upgrade legacy exact-ID mappings from 0.3.0/early 0.3.1. An existing
      // official or different-model choice is treated as an explicit selection.
      const saved = catalogEntry(previousRef)
      const legacyIdentity = identityOf(id.split('/').at(-1)) ?? identityOf(index.get(id)?.name)
      const legacy = saved && !officialProviders.includes(saved.provider)
        && (identityOf(saved.id) ?? identityOf(saved.name)) === legacyIdentity
      isManual = !legacy
    }
    let ref = null, source = 'none'
    if (own(overrides, id)) {
      ref = overrides[id]; source = 'option'
    } else if (isManual) {
      ref = previousRef ?? null; source = 'manual'
      manual[id] = ref
    } else if (status === 'membership-unavailable') {
      ref = previousRef ?? null; source = ref ? 'retained' : 'none'
      if (ref && own(history?.automatic, id)) automatic[id] = ref
    } else if (status === 'matched') {
      ref = coordinate(best); source = 'automatic'; automatic[id] = ref
    }
    const selected = catalogEntry(ref)
    const isManualOverride = source === 'option' || source === 'manual'
    const missingManualRef = isManualOverride && Boolean(ref) && !selected
    // Option overrides are not classified as manual edits on the next sync.
    if (source === 'option') automatic[id] = missingManualRef ? null : ref
    if (ref && !missingManualRef) refs[id] = ref
    if (isManualOverride) {
      if (ref === null) {
        status = 'disabled'
        issues = []
      } else if (missingManualRef) {
        status = expanded.error ?? 'no-official-match'
        issues = []
      } else {
        issues = capabilityIssues(selected, common ?? {})
        if (!expanded.error) status = issues.length ? 'capability-mismatch' : 'matched'
      }
    }
    const disabledOverride = isManualOverride && ref === null
    const warnings = disabledOverride ? [] : [...issues, ...(common?.differences ?? [])]
    if (common && !disabledOverride && (!common.contextComplete || common.thinkingLevels === null)) warnings.push('member-capabilities-incomplete')
    if (missingManualRef) warnings.push('manual-reference-not-in-catalog')
    if (identity && selected && (identityOf(selected.id) ?? identityOf(selected.name)) !== identity) warnings.push('reference-model-differs')
    entries.push({ id, status, source, reference: ref, identities, members, commonCapabilities: common,
      candidates: (identity ? candidates : identities.flatMap(candidatesFor)).map(coordinate).slice(0, 12), warnings: [...new Set(warnings)] })
  }
  return { refs, entries, provenance: { automatic, manual } }
}

// One in-memory catalog is shared by automatic matching and the settings page.
// A failed refresh never replaces the last valid upstream snapshot.
export function createCapabilityCatalog({ run, now = Date.now, log = () => {} }) {
  let models = null, updatedAt = 0, pending = null, stale = false
  const load = async (force = false) => {
    if (!force && models && now() - updatedAt < 5 * 60_000) return models
    if (!pending) pending = (async () => {
      const result = await run(['connections', 'catalog'], { timeoutMs: 30_000 })
      if (!result.ok || !Array.isArray(result.json) || !result.json.length
        || result.json.some(model => !text(model?.provider) || !text(model?.id))) throw Error('catalog-unavailable')
      models = result.json
      updatedAt = now()
      stale = false
      return models
    })()
    const request = pending
    try { return await request }
    catch (error) {
      if (error?.code === 'GATEWAY_SUPERSEDED') throw error
      stale = true
      if (force) throw Error('无法同步 Ducoro 模型目录，请确认 Ducoro 后台已启动并更新后重试。现有能力参考已保留。')
      log('connections catalog unavailable; retaining previous capability references')
      return models
    } finally { if (pending === request) pending = null }
  }
  return {
    load,
    async snapshot(force = false) {
      const catalog = await load(force)
      if (!catalog) throw Error('Ducoro 模型目录暂不可用，请启动 Ducoro 后重试。')
      return { updatedAt: new Date(updatedAt).toISOString(), stale, models: catalog.map(model => ({
        provider: model.provider, id: model.id, name: text(model.name) || model.id,
        contextWindow: Number.isSafeInteger(model.contextWindow) && model.contextWindow > 0 ? model.contextWindow : null,
      })) }
    },
  }
}
