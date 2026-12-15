// 各 provider 的实时额度：Trae CN / Qoder CN / MiniMax Code。
//
// 为什么要有这个模块：novadesk 只会给 WorkBuddy 那类账号实时打额度接口，
// 其它 provider 的额度只落在它自己的 quotas.json 里，插件刷新时读到的是旧值。
// 这里直接问上游要一次，保证刷新后页面上的数字是真的。
//
// 口径统一成四件事（和 WorkBuddy 那边一致）：
//   limit     总额度
//   used      绝对已用（不是百分比）
//   usedPct   已用百分比
//   remaining 剩余
// 另给 runsOutAt / runsOut：最早到期那笔的到期时间和它的余额。
//
// 作者：sunnychen
import { AUTH_FILE } from './pools.mjs'
import { readAuth } from './store.mjs'

const TRAE = {
  host: 'https://api.trae.cn',
  usagePath: '/trae/api/v2/pay/ide_user_ent_usage',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TRAE-SOLO-CN/0.1.69 Chrome/120.0.6099.291 Electron/28.2.10 Safari/537.36',
}

const QODER = {
  host: 'https://openapi.qoder.com.cn',
  usagePath: '/sash/api/v2/me/usage',
}

const MINIMAX = {
  host: 'https://agent.minimax.cn',
  ledgerPath: '/minimax-cloud/api/v1/credit/details',
  pageSize: 20,
  maxPages: 10,
}

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n) => Math.round(num(n) * 100) / 100

// 金额字段是带千分位的十进制字符串（"1,200.50"），负数在余额口径下按 0 算。
function amountOf(v, clampNegative = false) {
  if (v === null || v === undefined || v === '') return null
  let t = String(v).replace(/,/g, '').trim()
  if (clampNegative && t.startsWith('-')) return /^\d+(\.\d+)?$/.test(t.slice(1)) ? 0 : null
  if (!/^\d+(\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

async function callJson(url, { method = 'GET', headers = {}, body, timeoutMs = 15000 } = {}) {
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return { status: res.status, json, text }
}

// 读 novadesk 的 auth store 里某 provider 前缀的账号（含 '#suffix' 第二账号）。
function accountsFor(prefix) {
  let store = {}
  try {
    ;({ store } = readAuth(AUTH_FILE))
  } catch {
    store = {}
  }
  return Object.entries(store)
    .filter(([k]) => {
      const kp = String(k).includes('#') ? String(k).slice(0, String(k).indexOf('#')) : String(k)
      return kp === prefix
    })
    .map(([key, v]) => ({ key, auth: v?.auth ?? v }))
}

/** 空额度：接口读不到时用它，页面就显示「没读到」而不是显示 0。 */
function emptyQuota() {
  return { limit: 0, used: 0, usedPct: 0, remaining: 0, runsOutAt: '', runsOut: null, error: '' }
}

// ---------------- Trae CN ----------------
// 上游返回 balance_summary / usage_summary / user_entitlement_pack_list：
// total_amount 是总额度，consumed_amount 是绝对已用，consumption_ratio 是已用比例。
export async function traeQuota(auth) {
  const token = String(auth?.access ?? '')
  if (!token) return { ...emptyQuota(), error: '没有登录令牌' }
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Cloud-IDE-JWT ${token}`,
    Accept: 'application/json',
    'User-Agent': TRAE.userAgent,
    'x-device-id': String(auth?.deviceId ?? ''),
    'x-device-brand': 'ASUS TUF Gaming A15 FA507RM_FA507RM',
    'x-device-type': 'Windows',
    'x-os-version': '10.0.22631',
    'x-app-version': '0.1.69',
  }
  let r
  try {
    r = await callJson(TRAE.host + TRAE.usagePath, {
      method: 'POST',
      headers,
      body: { require_usage: true, req_source: 0 },
    })
  } catch (e) {
    return { ...emptyQuota(), error: String(e?.message ?? e).slice(0, 120) }
  }
  if (r.status !== 200) return { ...emptyQuota(), error: `Trae 额度接口 HTTP ${r.status}` }
  const j = r.json ?? {}
  const summary = j.usage_summary ?? {}
  const limit = num(summary.total_amount)
  const used = num(summary.consumed_amount)
  const ratio = num(summary.consumption_ratio)
  // total_balance 是站点记的余额（可能含赠送），优先用它做 remaining。
  const balance = num(j.total_balance ?? j.balance_summary?.[0]?.total_balance)
  const usedAbs = used > 0 ? used : limit * ratio
  const remaining = balance > 0 ? balance : Math.max(0, limit - usedAbs)
  // 额度包里最早到期的那笔（end_time 是秒级时间戳）。
  let runsOutAt = ''
  let runsOut = null
  for (const pack of Array.isArray(j.user_entitlement_pack_list) ? j.user_entitlement_pack_list : []) {
    const end = num(pack?.entitlement_base_info?.end_time)
    if (!end) continue
    const at = end * 1000
    if (!runsOutAt || at < runsOutAt) {
      runsOutAt = at
      runsOut = num(pack?.entitlement_base_info?.remaining_amount ?? pack?.entitlement_base_info?.charge_amount)
    }
  }
  return {
    limit: round2(limit),
    used: round2(usedAbs),
    usedPct: limit > 0 ? round2(ratio * 100) : 0,
    remaining: round2(remaining),
    runsOutAt: runsOutAt ? new Date(runsOutAt).toISOString() : '',
    runsOut,
    error: '',
  }
}

// ---------------- Qoder CN ----------------
// 上游返回 { displayMode, qoderUsage }；qoderUsage 里有 userQuota / addOnQuota 两个池子。
export async function qoderQuota(auth) {
  const token = String(auth?.deviceToken ?? '')
  if (!token) return { ...emptyQuota(), error: '没有 Qoder 设备令牌（需重新登录）' }
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'Cosy-ClientType': '10',
    'User-Agent': 'Qoder',
  }
  let r
  try {
    r = await callJson(QODER.host + QODER.usagePath, { headers })
  } catch (e) {
    return { ...emptyQuota(), error: String(e?.message ?? e).slice(0, 120) }
  }
  if (r.status !== 200) return { ...emptyQuota(), error: `Qoder 额度接口 HTTP ${r.status}` }
  const u = r.json?.qoderUsage
  if (!u || typeof u !== 'object') return { ...emptyQuota(), error: 'Qoder 额度返回异常' }
  // 个人账号 userQuota 的 total/used 常为 null，只有 addOnQuota 是真额度；两个都算进来。
  const pools = [u.userQuota, u.addOnQuota].filter((p) => p && typeof p === 'object')
  let limit = 0
  let used = 0
  for (const p of pools) {
    limit += num(p.total)
    used += num(p.used)
  }
  const remaining = pools.reduce((s, p) => s + num(p.remaining), 0)
  const exceeded = u.isQuotaExceeded === true || u.exceeded === true
  const expiresAt = num(u.expiresAt)
  return {
    limit: round2(limit),
    used: round2(used),
    usedPct: limit > 0 ? round2((used / limit) * 100) : 0,
    remaining: round2(remaining),
    runsOutAt: expiresAt && expiresAt < 8.64e15 ? new Date(expiresAt).toISOString() : '',
    runsOut: exceeded ? 0 : null,
    error: exceeded ? '额度已用尽' : '',
  }
}

// ---------------- MiniMax Code ----------------
// 上游是积分明细（每笔授予多少、还剩多少、什么时候过期），不是单一额度值。
// 把没过期的批次合成一个窗口：授予合计 = 总额度，授予 - 剩余 = 绝对已用。
export async function minimaxQuota(auth) {
  const access = String(auth?.access ?? '')
  if (!access) return { ...emptyQuota(), error: '没有登录令牌' }
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'MiniMaxCode',
    Authorization: `Bearer ${access}`,
  }
  const batches = []
  let totalCount = null
  for (let page = 1; page <= MINIMAX.maxPages; page++) {
    const url =
      `${MINIMAX.host}${MINIMAX.ledgerPath}` +
      `?page_number=${page}&page_size=${MINIMAX.pageSize}&include_expired=true` +
      `&device_platform=web&is_desktop=1&desktop_version=0.6.12`
    let r
    try {
      r = await callJson(url, { headers })
    } catch (e) {
      return { ...emptyQuota(), error: String(e?.message ?? e).slice(0, 120) }
    }
    if (r.status !== 200) return { ...emptyQuota(), error: `MiniMax 额度接口 HTTP ${r.status}` }
    const list = Array.isArray(r.json?.details) ? r.json.details : []
    if (totalCount === null && typeof r.json?.total_count === 'number') totalCount = r.json.total_count
    batches.push(...list)
    if (!list.length) break
    if (totalCount !== null && batches.length >= totalCount) break
  }
  const now = Date.now()
  let limit = 0
  let left = 0
  let soonest = null
  for (const b of batches) {
    // credit_type：1 = 购买，2 = 签到赠送；其它类型不算进额度。
    if (b?.credit_type !== 1 && b?.credit_type !== 2) continue
    const granted = amountOf(b?.granted_amount)
    const rest = amountOf(b?.remaining_amount, true)
    const exp = num(b?.expire_at_ms)
    if (granted === null || rest === null || !exp) continue
    if (exp <= now) continue
    limit += granted
    left += Math.min(rest, granted)
    if (rest > 0 && (!soonest || exp < soonest.at)) soonest = { at: exp, n: rest }
  }
  if (!(limit > 0)) return { ...emptyQuota(), error: '没有可用积分批次' }
  const used = Math.max(0, limit - left)
  return {
    limit: round2(limit),
    used: round2(used),
    usedPct: round2((used / limit) * 100),
    remaining: round2(left),
    runsOutAt: soonest ? new Date(soonest.at).toISOString() : '',
    runsOut: soonest ? round2(soonest.n) : null,
    error: '',
  }
}

const FETCHERS = {
  'trae-cn': traeQuota,
  'qoder-cn': qoderQuota,
  'minimax-code': minimaxQuota,
}

// 同一个 provider 的账号并发拉，别一个接一个等。
// 缓存 60 秒：插件每 5 分钟跑一次 tick，页面刷新又会让宿主重载插件，
// 不缓存的话同一次刷新会打两遍上游。
const CACHE_MS = 60_000
const cache = new Map()

/**
 * 拉某个 provider 下所有账号的实时额度。
 * 返回 Map：key → 额度对象（读失败的账号也有一项，带 error）。
 */
export async function providerQuotas(providerId, { accounts, force = false } = {}) {
  const fetcher = FETCHERS[providerId]
  if (!fetcher) return new Map()
  const list = accounts ?? accountsFor(providerId)
  const hit = cache.get(providerId)
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.map
  const map = new Map()
  await Promise.all(
    list.map(async ({ key, auth }) => {
      try {
        map.set(key, await fetcher(auth))
      } catch (e) {
        map.set(key, { ...emptyQuota(), error: String(e?.message ?? e).slice(0, 120) })
      }
    }),
  )
  cache.set(providerId, { at: Date.now(), map })
  return map
}

/**
 * 某个 provider 下已登录的账号（key + auth）。
 * 给只想知道「有哪些账号」的人用：额度查询要令牌，账号清单不要。
 */
export function providerAccounts(providerId) {
  return accountsFor(providerId)
}

/** 清掉缓存。页面点「刷新」时用，强制下次重新问上游。 */
export function clearQuotaCache() {
  cache.clear()
}

export const _internal = { accountsFor, amountOf, emptyQuota, callJson }
