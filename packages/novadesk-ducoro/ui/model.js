{
const { t } = globalThis.DucoroI18n;
// Shared pure helpers; classic scripts work in NovaDesk's opaque-origin sandbox.
globalThis.DucoroUIReady = (async () => {
if (globalThis.DucoroLanguageReady) await globalThis.DucoroLanguageReady
else globalThis.DucoroI18n.applyDocument(navigator.language)
// Browser-only data helpers. Keep this folder self-contained: NovaDesk serves
// only files below page.file's directory to its isolated plugin page.
const SWITCHES = [
  ['syncConnection', t('网关连接'), t('同步连接地址、密钥与模型目录')],
  ['syncAgentModels', t('Bot 模型跟随'), t('更新绑定 Bot，修复失效模型 ID')],
  ['syncMcp', t('连接器'), t('同步资源库连接器与 Bot 账户工具配备')],
  ['syncSkills', t('技能'), t('同步完整技能包与附属文件')],
  ['syncInstructions', t('指令'), t('同步到目标 Bot 的指令区块')],
  ['syncSubagents', t('子代理'), t('同步显式选择的角色定义')],
]
const DEFAULT_OPTIONS = structuredClone(globalThis.DucoroDefaultOptions);
const EDITABLE_KEYS = Object.keys(DEFAULT_OPTIONS)
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const nonempty = value => typeof value === 'string' && value.trim().length > 0 && !/[\r\n\0]/.test(value)
const names = value => Array.isArray(value) && value.every(item => nonempty(item) && item.trim() === item) && new Set(value).size === value.length
const botId = value => typeof value === 'string' && /^agt-[a-zA-Z0-9-]+$/.test(value)
const splitList = value => [...new Set(String(value).split(/[,\r\n]/).map(s => s.trim()).filter(Boolean))]
const coordinate = value => typeof value === 'string' && /^[^\s,=]+\/[^\s,=]+$/.test(value)

const fieldError = (message, field) => Object.assign(DucoroI18n.error(message), field ? { field } : {})

function optionsForDisplay(raw = {}) {
  if (!isRecord(raw)) throw DucoroI18n.error(t('插件选项格式无效，请先在 NovaDesk 的 JSON 选项中修复。'))
  const result = { ...structuredClone(DEFAULT_OPTIONS), ...structuredClone(raw) }
  validateFields(result)
  return result
}

function validateFields(value) {
  for (const [key] of SWITCHES) if (typeof value[key] !== 'boolean') throw fieldError(t`${key} 必须是开关值。`, key)
  if (typeof value.connectionSlug !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(value.connectionSlug)) throw fieldError(t('连接标识仅支持小写字母、数字和短横线。'), 'connectionSlug')
  if (!['keep', 'remove'].includes(value.onDisconnect)) throw fieldError(t('请选择有效的断开连接处理方式。'), 'onDisconnect')
  if (!['global', 'agents'].includes(value.modelScope) || !isRecord(value.botModels) || !isRecord(value.accountConnectors)) throw DucoroI18n.error(t('模型或连接器分配格式无效。'))
  if (!['global', 'agents'].includes(value.mcpScope)) throw fieldError(t('请选择有效的 连接器 作用域。'), 'mcpScope')
  if (!['global', 'agents'].includes(value.skillsScope) && !botId(value.skillsScope)) throw fieldError(t('技能作用域需要一个有效的 Bot ID。'), 'skillsScope')
  if (!Array.isArray(value.targetAgents) || !value.targetAgents.every(botId) || new Set(value.targetAgents).size !== value.targetAgents.length) throw fieldError(t('目标 Bot ID 格式应为 agt-…，请从 Ducoro 复制。'), 'targetAgents')
  for (const key of ['subagentNames', 'officialProviders']) {
    if (!names(value[key])) throw fieldError(t`${key} 需要名称列表。`, key)
  }
  if (!isRecord(value.modelCapabilityRefs)) throw fieldError(t('模型能力参考需要映射对象。'), 'references')
  for (const [route, ref] of Object.entries(value.modelCapabilityRefs)) {
    if (!nonempty(route) || /[,=\s]/.test(route) || RESERVED_KEYS.has(route) || (ref !== null && (!nonempty(ref) || !coordinate(ref)))) throw fieldError(t('模型映射请填写完整的 供应商/模型 或 group/组名；禁用映射时勾选「禁用自动映射」。'), 'references')
  }
  if (!isRecord(value.resourceAssignments)) throw DucoroI18n.error(t('Bot 资源分配需要对象。'))
  for (const [id, assignment] of Object.entries(value.resourceAssignments)) {
    if (!botId(id)) throw DucoroI18n.error(t('资源分配中的 Bot ID 格式应为 agt-…。'))
    if (!isRecord(assignment) || Object.keys(assignment).some(k => !['mcp', 'skills'].includes(k))) throw DucoroI18n.error(t('Bot 资源分配仅支持 连接器 和技能。'))
    for (const key of ['mcp', 'skills']) if (Object.hasOwn(assignment, key)) {
      if (!names(assignment[key])) throw DucoroI18n.error(t('自定义资源请填写资源库名称列表，留空代表不分配。'))
    }
  }
  return value
}

const stable = value => JSON.stringify(value, (_key, item) => isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : item)

function matchesDraftBase(savedBase, baseline) {
  if (!isRecord(savedBase)) return false;
  const normalized = optionsForDisplay(savedBase);
  return EDITABLE_KEYS.every(key => stable(normalized[key]) === stable(baseline[key]));
}

// Merge only fields the user changed. A parallel editor may add options or
// change other fields; neither should be overwritten by this page's save.
function mergeEditedOptions(rawCurrent, baseline, edited, keys = EDITABLE_KEYS) {
  const current = optionsForDisplay(rawCurrent)
  const changed = keys.filter(key => stable(edited[key]) !== stable(baseline[key]))
  for (const key of changed) if (stable(current[key]) !== stable(baseline[key]) && stable(current[key]) !== stable(edited[key])) {
    throw DucoroI18n.error(t('这些设置已在其他页面更新。请点击「重新读取」后再修改，避免覆盖新配置。'))
  }
  return { options: { ...rawCurrent, ...Object.fromEntries(changed.map(key => [key, edited[key]])) }, changed }
}

function trialOffer(raw, options, changed) {
  if (raw.planTrial || !changed.every(key => key === 'botPlansCatalog')) return null;
  const before = raw.botPlansCatalog ?? {};
  const after = options.botPlansCatalog ?? {};
  const plans = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(id => stable(before[id]) !== stable(after[id]));
  if (plans.length !== 1) return null;
  const [planId] = plans;
  if (!before[planId] || !after[planId]) return null;
  const ids = Object.keys(raw.botPlans ?? {}).filter(id => raw.botPlans[id] === planId);
  if (ids.length < 2) return null;
  const kinds = ['model', 'mcp', 'skills', 'instructions']
    .filter(kind => stable(before[planId][kind]) !== stable(after[planId][kind]));
  return kinds.length ? { planId, ids, kinds, candidate: after[planId] } : null;
}

const FEATURE_NAMES = { connection: t('网关连接'), models: t('模型与能力'), mcp: t('连接器'), skills: t('技能'), instructions: t('指令'), subagents: t('子代理') }
const STATUS_NAMES = { configured: t('配置已同步'), pending: t('等待处理'), disabled: t('已关闭'), skipped: t('已跳过'), unknown: t('尚未确认') }
const safeText = (value, fallback = '') => typeof value === 'string' ? value.slice(0, 2000) : fallback
const stringList = value => Array.isArray(value) ? value.filter(x => typeof x === 'string').slice(0, 256).map(x => x.slice(0, 200)) : []

function parseDiagnosticReport(raw) {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !isRecord(raw.features) || !Object.keys(FEATURE_NAMES).some(key => Object.hasOwn(raw.features, key))) throw DucoroI18n.error(t('实时诊断报告格式无法识别，请更新插件并重新打开页面。'))
  const issues = Array.isArray(raw.issues) ? raw.issues : []
  const cleanIssue = issue => ({ feature: safeText(issue.feature), code: safeText(issue.code), message: safeText(issue.message, t('需要进一步检查')), nextAction: safeText(issue.nextAction), targets: stringList(issue.targets) })
  return {
    updatedAt: typeof raw.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt)) ? raw.updatedAt : null,
    lastSyncedAt: typeof raw.lastSyncedAt === 'string' && Number.isFinite(Date.parse(raw.lastSyncedAt)) ? raw.lastSyncedAt : null,
    stale: raw.stale === true, syncing: raw.syncing === true,
    pluginVersion: safeText(raw.pluginVersion), status: Object.hasOwn(STATUS_NAMES, raw.status) ? raw.status : 'unknown',
    targets: stringList(raw.targets),
    features: Object.fromEntries(Object.entries(FEATURE_NAMES).map(([key]) => {
      const item = isRecord(raw.features[key]) ? raw.features[key] : {}
      return [key, { status: Object.hasOwn(STATUS_NAMES, item.status) ? item.status : 'unknown', skipReason: item.skipReason === 'not-selected' ? 'not-selected' : null, probeStatus: ['unknown', 'passed', 'failed'].includes(item.probeStatus) ? item.probeStatus : 'unknown', targets: stringList(item.targets), count: Number.isSafeInteger(item.count) && item.count >= 0 ? item.count : null }]
    })),
    issues: issues.filter(isRecord).slice(0, 256).map(cleanIssue),
  }
}

globalThis.DucoroUI = Object.freeze({ SWITCHES, DEFAULT_OPTIONS, EDITABLE_KEYS, FEATURE_NAMES, STATUS_NAMES, splitList, optionsForDisplay, validateFields, matchesDraftBase, mergeEditedOptions, trialOffer, parseDiagnosticReport, stable })
})()

}
