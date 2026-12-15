// MiniMax Code 账号的导入 / 导出（写 plugin-auth.json，.pool.bak 备份 + 原子写）。
// 导出格式是本插件自己的可往返 JSON；导入默认 dry-run，真写需 dryRun=false。
// 与 WorkBuddy 的 wb-switch 格式互不影响——每个 provider 各用各的。
//
// 作者：sunnychen
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { CONFIG_DIR, AUTH_FILE } from './pools.mjs'
import { readAuth, writeAuth } from './store.mjs'

export const MM_TRANSFER_STATE = join(CONFIG_DIR, 'allkit-minimax-transfer.json')

function readState() {
  try {
    return JSON.parse(readFileSync(MM_TRANSFER_STATE, 'utf8'))
  } catch {
    return { lastImport: null, lastExport: null, lastImportAskedAt: 0, lastExportAskedAt: 0 }
  }
}
function writeState(s) {
  mkdirSync(dirname(MM_TRANSFER_STATE), { recursive: true })
  const tmp = `${MM_TRANSFER_STATE}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8')
  renameSync(tmp, MM_TRANSFER_STATE)
}

function normalise(raw = {}) {
  const access = String(raw.access ?? raw.access_token ?? raw.accessToken ?? '').trim()
  const refresh = String(raw.refresh ?? raw.refresh_token ?? raw.refreshToken ?? '').trim()
  const uid = String(raw.uid ?? raw.userId ?? raw.user_id ?? '').trim()
  if (!access || !uid) return null
  let expires = Number(raw.expires ?? raw.expiresAt ?? raw.expires_at)
  if (!Number.isFinite(expires) || expires <= 0) expires = 0
  else if (expires < 1e12) expires = expires * 1000
  return {
    uid,
    accountId: String(raw.accountId ?? raw.account_id ?? uid).trim(),
    access,
    refresh,
    expires,
    realUserID: String(raw.realUserID ?? raw.real_user_id ?? raw.accountId ?? uid).trim(),
    type: String(raw.type ?? 'oauth').trim() || 'oauth',
  }
}

export function parseRecords(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return { records: [], error: '不是合法 JSON' }
  }
  let list
  if (Array.isArray(data)) list = data
  else if (Array.isArray(data?.accounts)) list = data.accounts
  else if (Array.isArray(data?.data)) list = data.data
  else list = [data]
  const records = []
  for (const it of list) {
    const n = normalise(it)
    if (n) records.push(n)
  }
  return { records, error: records.length ? '' : '没有可用账号（每条需含 uid 与 access）' }
}
export function recordsFromFile(file) {
  try {
    return parseRecords(readFileSync(file, 'utf8'))
  } catch (e) {
    return { records: [], error: String(e?.message ?? e) }
  }
}

function keyFor(uid) {
  const digest = createHash('sha256').update(`minimax-code\n${uid}`).digest('hex').slice(0, 7)
  return `minimax-code#${digest}`
}

function planImport(records, { prune = false } = {}) {
  const { data, store } = readAuth(AUTH_FILE)
  const existing = Object.entries(store).filter(([k]) => String(k).startsWith('minimax-code'))
  const byUid = new Map()
  for (const [k, v] of existing) {
    const u = String((v?.auth ?? v)?.uid ?? '')
    if (u) byUid.set(u, k)
  }
  const used = new Set(Object.keys(store))
  const uidSet = new Set()
  const planned = []
  for (const rec of records) {
    uidSet.add(rec.uid)
    let key = byUid.get(rec.uid)
    if (!key) {
      key = keyFor(rec.uid)
      let n = 0
      while (used.has(key) && n < 20) {
        key = `minimax-code#${Math.random().toString(36).slice(2, 8)}`
        n++
      }
      used.add(key)
    }
    const prev = store[key]?.auth ?? store[key] ?? {}
    planned.push({ key, auth: { ...prev, ...rec }, label: rec.accountId || rec.uid, existed: byUid.has(rec.uid) })
  }
  const dropped = prune ? existing.filter(([k]) => !uidSet.has(String((store[k]?.auth ?? store[k])?.uid ?? ''))).map(([k]) => k) : []
  return { data, store, planned, dropped }
}

export function importAccounts(records, { dryRun = true, prune = false } = {}) {
  const plan = planImport(records, { prune })
  const accounts = plan.planned.map((p) => ({ key: p.key, label: p.label, existed: p.existed }))
  if (dryRun) return { ok: true, dryRun: true, toWrite: plan.planned.length, willDrop: plan.dropped.length, accounts }
  const { data, store } = plan
  for (const p of plan.planned) store[p.key] = { ...(store[p.key] ?? {}), auth: p.auth }
  for (const k of plan.dropped) delete store[k]
  writeAuth(AUTH_FILE, data)
  return { ok: true, dryRun: false, written: plan.planned.length, dropped: plan.dropped.length, accounts }
}

export function exportAccounts({ outFile } = {}) {
  let store
  try {
    ;({ store } = readAuth(AUTH_FILE))
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) }
  }
  const rows = Object.entries(store)
    .filter(([k]) => String(k).startsWith('minimax-code'))
    .map(([, v]) => {
      const a = v?.auth ?? v
      return {
        uid: String(a?.uid ?? ''),
        accountId: String(a?.accountId ?? a?.uid ?? ''),
        access: String(a?.access ?? ''),
        refresh: String(a?.refresh ?? ''),
        expires: Number(a?.expires) || 0,
        realUserID: String(a?.realUserID ?? ''),
        type: String(a?.type ?? 'oauth'),
      }
    })
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)
  const file = outFile || join(CONFIG_DIR, `allkit-minimax-export-${stamp}.json`)
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, provider: 'minimax-code', exportedAt: new Date().toISOString(), accounts: rows }, null, 2), 'utf8')
    renameSync(tmp, file)
    statSync(file)
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 160) }
  }
  return { ok: true, file, count: rows.length }
}

export function consumePendingImport(options = {}) {
  const asked = Number(options?.pendingMinimaxImport?.at) || 0
  const state = readState()
  if (!asked || asked <= (Number(state.lastImportAskedAt) || 0)) return { skipped: 'no-request' }
  const text = String(options?.pendingMinimaxImport?.text ?? '')
  const dryRun = options?.pendingMinimaxImport?.dryRun !== false
  const { records, error } = parseRecords(text)
  const result = error ? { ok: false, error } : importAccounts(records, { dryRun, prune: options?.pendingMinimaxImport?.prune === true })
  const after = readState()
  after.lastImportAskedAt = asked
  after.lastImport = { at: Date.now(), ...result }
  writeState(after)
  if (result.ok && result.dryRun === false && result.written > 0) setTimeout(() => process.exit(0), 800)
  return { pending: asked, ...result }
}

export function consumePendingExport(options = {}) {
  const asked = Number(options?.pendingMinimaxExport?.at) || 0
  const state = readState()
  if (!asked || asked <= (Number(state.lastExportAskedAt) || 0)) return { skipped: 'no-request' }
  const result = exportAccounts({ outFile: options?.pendingMinimaxExport?.file || undefined })
  const after = readState()
  after.lastExportAskedAt = asked
  after.lastExport = { at: Date.now(), ...result }
  writeState(after)
  return { pending: asked, ...result }
}

export function transferSummary() {
  const s = readState()
  return { lastImport: s.lastImport ?? null, lastExport: s.lastExport ?? null }
}
