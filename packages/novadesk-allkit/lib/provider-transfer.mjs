// Trae CN / Qoder CN 账号的导入 / 导出。
//
// 与 MiniMax 的 minimax-transfer.mjs 同构，但针对 novadesk 里按「<provider>#<suffix>」
// 多点登录的通用 provider：导出保留原始 store 键，导入按同键覆盖，保证多账号后缀不丢。
// 写库前 writeAuth 已先备份 plugin-auth.json 为 .pool.bak，再原子替换。
// 导出文件含令牌（access / refresh / deviceToken），属敏感凭据，仅供本人备份/迁移。
//
// 作者：sunnychen
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { CONFIG_DIR, AUTH_FILE } from './pools.mjs'
import { readAuth, writeAuth, providerOfKey } from './store.mjs'

// 本模块只为这两个通用 provider 服务；WorkBuddy / MiniMax 各走各自的 transfer 模块。
export const PROVIDERS = ['trae-cn', 'qoder-cn']
const SUPPORTED = new Set(PROVIDERS)

export const PT_TRANSFER_STATE = join(CONFIG_DIR, 'allkit-provider-transfer.json')

function readState() {
  try {
    const s = JSON.parse(readFileSync(PT_TRANSFER_STATE, 'utf8'))
    if (!s.byProvider || typeof s.byProvider !== 'object') s.byProvider = {}
    return s
  } catch {
    return { byProvider: {} }
  }
}
function writeState(s) {
  mkdirSync(dirname(PT_TRANSFER_STATE), { recursive: true })
  const tmp = `${PT_TRANSFER_STATE}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8')
  renameSync(tmp, PT_TRANSFER_STATE)
}
function providerState(s, p) {
  if (!s.byProvider[p]) s.byProvider[p] = { lastImport: null, lastExport: null, lastImportAskedAt: 0, lastExportAskedAt: 0 }
  return s.byProvider[p]
}
function normProvider(p) {
  const id = String(p ?? '').trim()
  if (!SUPPORTED.has(id)) throw new Error(`不支持的 provider：${id}（仅 ${PROVIDERS.join(' / ')}）`)
  return id
}

// parseExportText 接受本插件导出的 { accounts:[{key,auth}] }，也接受
// { accounts:[...] }、裸数组、单个账号对象——方便手工粘贴别处导出的账号。
export function parseExportText(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return { records: [], error: '不是合法 JSON' }
  }
  let list
  if (Array.isArray(data)) list = data
  else if (Array.isArray(data?.accounts)) list = data.accounts
  else if (data && typeof data === 'object') list = [data]
  else list = []
  const records = []
  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    const hasWrapper = it.auth && typeof it.auth === 'object'
    const key = typeof it.key === 'string' ? it.key : ''
    const auth = hasWrapper ? it.auth : it
    // 清洗：去掉键说明字段，只留登录字段本体。
    const clean = {}
    for (const [k, v] of Object.entries(auth)) {
      if (k === 'key') continue
      clean[k] = v
    }
    // 至少要有一种可用的登录凭据，否则视为无效记录（避免把空壳写进库）。
    if (!clean.access && !clean.deviceToken && !clean.refresh && !clean.uid) continue
    records.push({ key, auth: clean })
  }
  return { records, error: records.length ? '' : '没有可用账号（每条需含 access / deviceToken / refresh / uid 等登录字段）' }
}
export function recordsFromFile(file) {
  try {
    return parseExportText(readFileSync(file, 'utf8'))
  } catch (e) {
    return { records: [], error: String(e?.message ?? e) }
  }
}

function labelOf(auth) {
  return String(auth?.accountId ?? auth?.account ?? auth?.uid ?? '').trim() || '(未命名)'
}
// 新账号没有现成键时，仿 novadesk 的「<provider>#<hash>」生成一个不冲突的键。
function keyForNew(provider, auth, used) {
  const seed = String(auth?.uid ?? auth?.accountId ?? auth?.account ?? '') || Math.random().toString(36).slice(2)
  const digest = createHash('sha256').update(`${provider}\n${seed}`).digest('hex').slice(0, 7)
  let key = `${provider}#${digest}`
  let n = 0
  while (used.has(key) && n < 50) {
    key = `${provider}#${Math.random().toString(36).slice(2, 8)}`
    n++
  }
  return key
}

// planImport 只算「会写哪些键、值是什么」，不落库；importAccounts 据它决定写或 dry-run。
export function planImport(provider, records, { prune = false } = {}) {
  provider = normProvider(provider)
  const { data, store } = readAuth(AUTH_FILE)
  const existing = Object.entries(store).filter(([k]) => providerOfKey(k) === provider)
  const used = new Set(Object.keys(store))
  const importedKeys = new Set()
  const planned = []
  for (const rec of records) {
    let key = rec.key && providerOfKey(rec.key) === provider ? rec.key : ''
    if (!key) {
      // 优先复用该 provider 下 uid 相同的账号键，避免同一账号重复生成新键。
      const sameUid = rec.auth?.uid
        ? existing.find(([, v]) => String((v?.auth ?? v)?.uid ?? '') === String(rec.auth.uid))
        : null
      key = sameUid ? sameUid[0] : keyForNew(provider, rec.auth, used)
    }
    used.add(key)
    importedKeys.add(key)
    const prev = store[key]?.auth ?? store[key] ?? {}
    planned.push({ key, auth: { ...prev, ...rec.auth }, label: labelOf(rec.auth), existed: Boolean(store[key]) })
  }
  const dropped = prune ? existing.filter(([k]) => !importedKeys.has(k)).map(([k]) => k) : []
  return { data, store, planned, dropped }
}

export function importAccounts(provider, records, { dryRun = true, prune = false } = {}) {
  const plan = planImport(provider, records, { prune })
  const accounts = plan.planned.map((p) => ({ key: p.key, label: p.label, existed: p.existed }))
  if (dryRun) return { ok: true, dryRun: true, provider, toWrite: plan.planned.length, willDrop: plan.dropped.length, accounts }
  const { data, store } = plan
  for (const p of plan.planned) store[p.key] = { ...(store[p.key] ?? {}), auth: p.auth }
  for (const k of plan.dropped) delete store[k]
  writeAuth(AUTH_FILE, data)
  return { ok: true, dryRun: false, provider, written: plan.planned.length, dropped: plan.dropped.length, accounts }
}

export function exportAccounts(provider, { outFile } = {}) {
  provider = normProvider(provider)
  let store
  try {
    ;({ store } = readAuth(AUTH_FILE))
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) }
  }
  const rows = Object.entries(store)
    .filter(([k]) => providerOfKey(k) === provider)
    .map(([k, v]) => ({ key: k, auth: v?.auth ?? v }))
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)
  const file = outFile || join(CONFIG_DIR, `allkit-${provider}-export-${stamp}.json`)
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, provider, exportedAt: new Date().toISOString(), accounts: rows }, null, 2), 'utf8')
    renameSync(tmp, file)
    statSync(file)
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 160) }
  }
  return { ok: true, provider, file, count: rows.length }
}

export function consumePendingProviderImport(options = {}) {
  const req = options?.pendingProviderImport || {}
  const asked = Number(req.at) || 0
  const provider = String(req.provider ?? '').trim()
  const state = readState()
  const ps = provider ? providerState(state, provider) : null
  if (!asked || !provider || asked <= (Number(ps?.lastImportAskedAt) || 0)) return { skipped: 'no-request' }
  const text = String(req.text ?? '')
  const dryRun = req.dryRun !== false
  const { records, error } = parseExportText(text)
  let result
  try {
    result = error ? { ok: false, error } : importAccounts(provider, records, { dryRun, prune: req.prune === true })
  } catch (e) {
    result = { ok: false, error: String(e?.message ?? e) }
  }
  // 只在真正写入后重载插件让快照跟上；dry-run 不重载。
  const after = readState()
  const ap = providerState(after, provider)
  ap.lastImportAskedAt = asked
  ap.lastImport = { at: Date.now(), ...result }
  writeState(after)
  if (result.ok && result.dryRun === false && result.written > 0) setTimeout(() => process.exit(0), 800)
  return { pending: asked, provider, ...result }
}

export function consumePendingProviderExport(options = {}) {
  const req = options?.pendingProviderExport || {}
  const asked = Number(req.at) || 0
  const provider = String(req.provider ?? '').trim()
  const state = readState()
  const ps = provider ? providerState(state, provider) : null
  if (!asked || !provider || asked <= (Number(ps?.lastExportAskedAt) || 0)) return { skipped: 'no-request' }
  let result
  try {
    result = exportAccounts(provider, { outFile: req.file || undefined })
  } catch (e) {
    result = { ok: false, error: String(e?.message ?? e) }
  }
  const after = readState()
  const ap = providerState(after, provider)
  ap.lastExportAskedAt = asked
  ap.lastExport = { at: Date.now(), ...result }
  writeState(after)
  return { pending: asked, provider, ...result }
}

export function providerTransferSummary(provider) {
  const s = readState()
  const ps = s.byProvider?.[provider] || {}
  return { lastImport: ps.lastImport ?? null, lastExport: ps.lastExport ?? null }
}
