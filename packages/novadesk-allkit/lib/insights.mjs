// 体检与趋势：把本地已有的状态文件算成页面能直接用的结论。
//
// 这一层只读文件、不联网、不含令牌，算出来的都是「真实状态」而不是估计值：
//   usageTrend  → 近 30 天消耗折线 + 近 7 天日均 + 还能用几天
//   buildHealth → 哪些账号需要处理（登录异常、签到失败、保活失败）
//   buildAlerts → 阈值内到期的登录态与积分包
//   buildDigest → 页面顶部那一行今日结论
//
// 作者：sunnychen
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_DIR } from './pools.mjs'
// 脱敏函数与保活模块共用一份，避免两处各写一套规则漏掉新的形态。
import { redactSecrets } from './provider-keepalive.mjs'

const CREDITS_FILE = join(CONFIG_DIR, 'credits-daily.json')

const DAY = 86400e3

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n) => Math.round(num(n) * 100) / 100

function readJsonMaybe(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

// 北京时区的日期键（页面上的「今天」一律按北京时间算，和签到口径一致）
export function dayKey(ms) {
  const d = new Date(num(ms) + 8 * 3600e3)
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : ''
}

// ---- 用量趋势 --------------------------------------------------------------

// credits-daily.json 的键是 "provider|账号|窗口"，结构 { last:{used,total}, days:{ "YYYY-MM-DD": 数字 } }。
//
// 同一个账号通常有多个窗口：Credits / Extra credits / Total credits，而 Total credits
// 已经是前两者的合计。全加一遍等于把同一笔消耗算两三次，日均会虚高一大截。
// 所以每个账号只取一个窗口：优先 Total credits，其次 Credits，最后取第一个有 days 的。
const WINDOW_PRIORITY = ['Total credits', 'Credits']

// provider 前缀 → 账号分组的 key。workbuddy 一族有多个前缀（workbuddy / workbuddy-ai …），
// 它们都是同一套账号的不同产品线，合并成 workbuddy 一个维度。
export const USAGE_PREFIXES = {
  workbuddy: new Set(['workbuddy', 'workbuddy-ai', 'codebuddy', 'codebuddy-cn', 'codebuddy-ai']),
  'minimax-code': new Set(['minimax-code']),
  'trae-cn': new Set(['trae-cn']),
  'qoder-cn': new Set(['qoder-cn']),
}

// 挑出每个账号该用的那个窗口的 days，返回 Map<"provider|账号", days>
function pickWindows(raw, prefixes) {
  const groups = new Map()
  for (const [key, entry] of Object.entries(raw || {})) {
    const parts = String(key).split('|')
    const provider = parts[0] || ''
    if (prefixes && !prefixes.has(provider)) continue
    const map = entry?.days
    if (!map || typeof map !== 'object') continue
    const id = `${provider}|${parts[1] || ''}`
    const list = groups.get(id) || []
    list.push({ window: parts[2] || '', days: map })
    groups.set(id, list)
  }
  const picked = new Map()
  for (const [id, list] of groups) {
    let chosen = null
    for (const w of WINDOW_PRIORITY) {
      const hit = list.find((x) => x.window === w)
      if (hit) {
        chosen = hit
        break
      }
    }
    if (!chosen) chosen = list.find((x) => x.days && Object.keys(x.days).length) || list[0]
    picked.set(id, chosen.days)
  }
  return picked
}

// 指定 provider 前缀集合（或不给＝全部）的每日消耗趋势。
// 缺日期就缺着，不补零——补出来的 0 会让折线看起来「那天没用」，其实是没数据。
export function usageTrend({ creditsFile = CREDITS_FILE, now = Date.now(), days = 30, balance = 0, prefixes = null } = {}) {
  const raw = readJsonMaybe(creditsFile, {})
  const byDate = new Map()
  for (const daysMap of pickWindows(raw, prefixes).values()) {
    for (const [date, used] of Object.entries(daysMap)) {
      const v = num(used)
      if (!v) continue
      byDate.set(date, round2((byDate.get(date) || 0) + v))
    }
  }
  const today = dayKey(now)
  // 起止日期按北京时间算，和 dayKey 同一口径；用 UTC 会把边界那几天错开一格
  const from = dayKey(num(now) - (days - 1) * DAY)
  const series = [...byDate.entries()]
    .filter(([date]) => date >= from && date <= today)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, used]) => ({ date, used }))

  // 近 7 天日均：只按「有记录的日期」算，没有记录的天不算 0 消耗。
  const cutoff = dayKey(num(now) - 6 * DAY)
  const recent = series.filter((r) => r.date >= cutoff)
  const burnPerDay7 = recent.length ? round2(recent.reduce((s, r) => s + r.used, 0) / recent.length) : 0
  const rest = num(balance)
  const daysLeft = burnPerDay7 > 0 && rest > 0 ? Math.floor(rest / burnPerDay7) : null
  return { days: series, burnPerDay7, daysLeft }
}

// ---- 体检 ------------------------------------------------------------------

const BAD_HEALTH = new Set(['error', 'bad', 'missing'])
const BAD_CHECKIN = new Set(['failed', 'captcha'])
// 保活失败的判定口径对齐 provider-keepalive 的真实 outcome：
// probeOnce 只有三种落点 —— 'ok'/'renewed'（请求成功）与 'failed'（请求失败）。
// 超时、网络抖动多为偶发，不该天天挂红点，所以只有明确失败才算。
const BAD_KEEPALIVE = new Set(['failed'])

function keepaliveBad(v, now) {
  if (!v) return false
  if (!BAD_KEEPALIVE.has(String(v.lastOutcome || ''))) return false
  // 只认最近 24 小时内试过的；更早的失败已经被后续重试覆盖或是陈旧记录。
  const at = num(v.lastAttemptAt)
  return !at || num(now) - at <= 24 * 3600e3
}

// 需要处理的账号：登录态坏了 / 今天签到失败或要验证码 / 保活失败
export function buildHealth({ accounts = [], keepalive = [], now = Date.now() } = {}) {
  const ka = new Map(keepalive.map((v) => [v.key, v]))
  const items = []
  for (const a of accounts) {
    const key = a.key || a.uid || a.label
    let reason = ''
    if (a.error) reason = a.error
    else if (BAD_HEALTH.has(String(a.health || ''))) reason = a.healthNote || '登录态异常'
    else if (BAD_CHECKIN.has(String(a.checkin?.outcome || ''))) {
      reason = a.checkin?.outcome === 'captcha' ? '签到要验证码' : '签到失败'
    } else if (keepaliveBad(ka.get(key), now)) {
      // 把上游真实原因带出来，用户才知道该重登还是该等。
      // 失败原因在保活状态里（lastError），网络异常与 HTTP 非 2xx 都记在那里。
      const kv = ka.get(key)
      const detail = redactSecrets(String(kv?.lastError ?? '')).replace(/\s+/g, ' ').trim()
      // 鉴权类失败（token 被吊销/401）重试也没用，明确告诉用户「需重登」，别再让他干等重试。
      const prefix = kv?.needsRelogin ? '需重登：' : ''
      reason = prefix + (detail ? `保活失败：${detail}` : '保活失败，登录态可能已失效')
    }
    if (!reason) continue
    items.push({ key, label: a.label || key, reason: String(reason).slice(0, 80) })
  }
  return { abnormal: items.length, items }
}

// ---- 到期预警 --------------------------------------------------------------

// 阈值内到期的登录态与积分包。daysLeft 用真实时间差算，不看状态文件里的缓存值。
export function buildAlerts({ accounts = [], warnDays = 7, now = Date.now() } = {}) {
  const limit = Math.max(1, Math.min(30, num(warnDays) || 7))
  const out = []
  for (const a of accounts) {
    const key = a.key || a.uid || a.label
    const exp = num(a.expiresAt)
    if (exp) {
      const daysLeft = Math.ceil((exp - num(now)) / DAY)
      if (daysLeft <= limit) {
        out.push({
          key,
          label: a.label || key,
          kind: 'login',
          at: exp,
          daysLeft,
          text: daysLeft <= 0 ? '登录态已过期' : `登录态 ${daysLeft} 天后过期`,
        })
      }
    }
    const soonest = (a.packages || [])
      .filter((p) => num(p.runsOutAt))
      .sort((x, y) => num(x.runsOutAt) - num(y.runsOutAt))[0]
    if (soonest) {
      const daysLeft = Math.ceil((num(soonest.runsOutAt) - num(now)) / DAY)
      if (daysLeft <= limit) {
        out.push({
          key,
          label: a.label || key,
          kind: 'credits',
          at: num(soonest.runsOutAt),
          daysLeft,
          text: daysLeft <= 0 ? '积分包已作废' : `${soonest.name || '积分包'} ${daysLeft} 天后作废`,
        })
      }
    }
  }
  return out
}

// ---- 今日摘要 --------------------------------------------------------------

// 签到记录有三种形态：原生签到写 date，provider 面板写 day，手动签到只有 at。
// 三种都认，漏一种摘要就会少报已签账号数。
//
// outcome 也要看：novadesk 原生签到记 claimed，Trae 这类站点在状态页已签时记 done，
// 两者都算「签过」；failed / ineligible / inactive 不算，否则摘要会把签失败的账号也算进去。
export const SIGNED_OUTCOMES = new Set(['claimed', 'done'])

export function isSignedOutcome(outcome) {
  return SIGNED_OUTCOMES.has(String(outcome ?? ''))
}

export function isSignedToday(checkin, today = dayKey(Date.now())) {
  if (!checkin) return false
  if (checkin.outcome && !isSignedOutcome(checkin.outcome)) return false
  if (checkin.day) return checkin.day === today
  if (checkin.date) return checkin.date === today
  if (checkin.at) return dayKey(checkin.at) === today
  return false
}

// 页面标题下那一行：今天签了几个、几个账号要处理、几个快到期。
export function buildDigest({ accounts = [], health = { abnormal: 0 }, alerts = [], signed = 0, today = dayKey(Date.now()), earned = 0, used = 0 } = {}) {
  const total = accounts.length
  const expiring = alerts.length
  const bits = []
  bits.push(total ? `今天签到 ${signed}/${total}` : '还没有账号')
  if (used > 0) bits.push(`已消耗 ${round2(used)}`)
  if (earned > 0) bits.push(`签到获得 ${round2(earned)}`)
  if (health.abnormal > 0) bits.push(`${health.abnormal} 个账号需要处理`)
  if (expiring > 0) bits.push(`${expiring} 项快到期`)
  return {
    date: today,
    signed,
    total,
    used: round2(used),
    earned: round2(earned),
    abnormal: health.abnormal,
    expiring,
    text: bits.join(' · '),
  }
}
