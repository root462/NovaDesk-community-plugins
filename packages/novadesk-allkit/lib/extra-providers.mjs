// 通用 provider 数据：给 Trae CN / Qoder CN 这类“账号 + 额度 + 日耗 + 原生签到状态”的
// provider 生成页面快照片段。额度实时问上游，日耗与签到状态读 novadesk 已抓的官方文件。
// 不含令牌。
//
// 作者：sunnychen
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_DIR, AUTH_FILE } from './pools.mjs'
import { readAuth } from './store.mjs'
import { readManualState } from './provider-checkin.mjs'
import { providerTransferSummary } from './provider-transfer.mjs'
import { providerQuotas } from './provider-quota.mjs'

const QUOTAS = join(CONFIG_DIR, 'quotas.json')
const CREDITS = join(CONFIG_DIR, 'credits-daily.json')
const CHECKIN = join(CONFIG_DIR, 'plugin-checkin.json')

const CFG = {
  'trae-cn': { label: 'Trae CN', prefix: 'trae-cn', manual: true },
  'qoder-cn': { label: 'Qoder CN', prefix: 'qoder-cn', manual: true },
}

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n) => Math.round(num(n) * 100) / 100
const parseBalance = (s) => {
  if (typeof s === 'number') return s
  const m = String(s ?? '').match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : 0
}
function readJson(f, d) {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return d
  }
}
function todayKey() {
  const d = new Date(Date.now() + 8 * 3600e3)
  return d.toISOString().slice(0, 10)
}

export function buildExtra(id, { liveQuotas = null } = {}) {
  const cfg = CFG[id]
  if (!cfg) return null
  const p = cfg.prefix
  const { store } = readAuth(AUTH_FILE)

  // quotas：键 `prefix/<accountId>`，quota.user / 键后缀 作为 id
  // 注意口径：novadesk 写的 windows[0].used 是**已用百分比**，windows[0].amount 才是绝对已用。
  // 以前这里把百分比当绝对值算 remaining，余额会偏掉一大截。
  const qraw = readJson(QUOTAS, {})
  const quotas = {}
  for (const [k, v] of Object.entries(qraw)) {
    if (String(k).split('/')[0] !== p) continue
    const q = v?.quota ?? {}
    const w = (q.windows ?? [])[0] ?? {}
    const limit = num(w.limit)
    const usedAbs = num(w.amount)
    const rec = {
      limit,
      used: usedAbs,
      usedPct: num(w.used),
      balance: parseBalance(q.balance),
      plan: String(q.plan ?? ''),
    }
    for (const cand of [String(q.user ?? '').toLowerCase(), String(k.split('/').slice(1).join('/')).toLowerCase()].filter(Boolean)) quotas[cand] = { ...rec }
  }
  // credits：键 `prefix|<id>|窗口`
  const craw = readJson(CREDITS, {})
  const credits = {}
  for (const [k, v] of Object.entries(craw)) {
    const parts = String(k).split('|')
    if (parts[0] !== p) continue
    credits[String(parts[1] ?? '').toLowerCase()] = { used: num(v?.last?.used), total: num(v?.last?.total), days: v?.days ?? {} }
  }
  // checkin：键 `prefix|<账号键>`
  const kraw = readJson(CHECKIN, {})
  const checkins = {}
  for (const [k, v] of Object.entries(kraw)) {
    const i = k.indexOf('|')
    if (i === -1 || k.slice(0, i) !== p) continue
    checkins[k.slice(i + 1)] = { day: String(v?.day ?? ''), outcome: String(v?.outcome ?? ''), credit: num(v?.credit), streak: num(v?.streak) }
  }

  const today = todayKey()
  // 本插件手动签到的结果（allkit-provider-checkin.json），按 provider 取当天记录。
  const manual = readManualState().byProvider?.[p] || {}
  const accounts = []
  for (const [key, val] of Object.entries(store)) {
    const kp = String(key).indexOf('#') === -1 ? String(key) : String(key).slice(0, String(key).indexOf('#'))
    if (kp !== p) continue
    const auth = val?.auth ?? val
    const accountId = String(auth?.accountId ?? auth?.uid ?? '')
    const uid = String(auth?.uid ?? '')
    let q = {}
    let c = {}
    for (const cand of [...new Set([accountId.toLowerCase(), uid.toLowerCase()].filter(Boolean))]) {
      if (!q.limit && quotas[cand]) q = quotas[cand]
      if (!c.total && credits[cand]) c = credits[cand]
    }
    const limit = num(q.limit) || num(c.total)
    const usedAbs = num(c.used) || num(q.used)
    const remaining = num(q.balance) || Math.max(0, limit - usedAbs)
    // q.usedPct 是 novadesk 记的已用百分比（0-100）；没有它才自己按绝对值算。
    const usedPct = limit > 0 ? Math.min(100, q.usedPct > 0 ? round2(q.usedPct) : round2((usedAbs / limit) * 100)) : 0
    const todayUsed = num(c.days?.[today])
    // 原生 plugin-checkin 状态 + 本插件手动签到结果。
    //
    // 优先级：原生当天成功（claimed/done）优先显示原生；原生没签或签失败时，
    // 才用手动结果顶上。理由是手动签到只是补位的手段（原生当天成功时根本不会打接口），
    // 手动结果盖住原生记录会让人以为是自己签的。
    const nat = checkins[key] || null
    const man = manual[key] || null
    const natToday = nat && nat.day === today && (nat.outcome === 'claimed' || nat.outcome === 'done')
    const manToday = man && man.day === today && (man.outcome === 'claimed' || man.outcome === 'done')
    const ck = natToday
      ? { day: nat.day, outcome: nat.outcome, credit: num(nat.credit), streak: num(nat.streak) }
      : manToday
        ? { day: man.day, outcome: man.outcome, credit: num(man.credit), streak: num(man.streak) }
        : nat
    const isToday = Boolean(ck && ck.day === today)
    // 实时额度（刷新时问上游要一次）优先于 novadesk 落盘的旧值；
    // 拉不到就退回本地文件的值，页面仍显示上次知道的数，不显示 0。
    const live = liveQuotas?.get(key) ?? null
    accounts.push({
      key,
      uid,
      accountId,
      // 区域：Trae CN / Qoder CN 只有国内版（上游没有 region 概念），
      // 补上 'cn' 是为了让「国内版/国际版」筛选在所有 provider 页签下都能用。
      region: 'cn',
      expires: num(auth?.expires),
      plan: q.plan || '',
      limit: round2(live && live.limit > 0 ? live.limit : limit),
      used: round2(live && live.limit > 0 ? live.used : usedAbs),
      usedPct: live && live.limit > 0 ? live.usedPct : usedPct,
      remaining: round2(live && live.limit > 0 ? live.remaining : remaining),
      runsOutAt: live?.runsOutAt ?? '',
      runsOut: live?.runsOut ?? null,
      quotaError: live?.error ?? '',
      todayUsed: round2(todayUsed),
      todayEarned: isToday && ck.outcome === 'claimed' ? round2(ck.credit) : 0,
      checkin: ck ? { day: ck.day, outcome: ck.outcome, credit: num(ck.credit), streak: num(ck.streak), isToday } : null,
    })
  }

  // 「今天已签」既包括 claimed（这次真领到了），也包括 done（站点状态页已显示签过）。
  // Trae CN 的已签账号走的正是 done，只数 claimed 会显示成 0/N。
  const claimed = accounts.filter((a) => a.checkin?.isToday && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done'))
  const stats = {
    total: accounts.length,
    claimedToday: claimed.length,
    totalLimit: round2(accounts.reduce((s, a) => s + a.limit, 0)),
    totalRemaining: round2(accounts.reduce((s, a) => s + a.remaining, 0)),
    todayEarned: round2(accounts.reduce((s, a) => s + a.todayEarned, 0)),
    todayUsed: round2(accounts.reduce((s, a) => s + a.todayUsed, 0)),
    maxStreak: accounts.reduce((m, a) => Math.max(m, a.checkin?.streak || 0), 0),
  }
  const now = Date.now()
  stats.usable = accounts.filter((a) => !a.expires || a.expires > now).length
  let nearest = null
  for (const a of accounts) {
    if (a.expires > now && (!nearest || a.expires < nearest.at)) nearest = { at: a.expires, accountId: a.accountId || a.uid, remaining: a.remaining }
  }
  stats.nearestExpiry = nearest
  return { id, label: cfg.label, manual: cfg.manual, generatedAt: new Date().toISOString(), accounts, stats, transfer: providerTransferSummary(id) }
}
