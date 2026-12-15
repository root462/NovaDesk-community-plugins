// 页面快照：插件加载时把账号、余额、积分包、签到状态写成 page/data.js，
// 页面在沙盒里只读这个文件（它没有网络，也读不到账号）。
//
// 余额来自 auth.usage 用的同一个接口；写盘前只挑白名单字段，令牌一个都不留。
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AUTH_FILE, STATE_FILE, CONFIG_DIR } from './pools.mjs'
import { readAuth, readJsonFile } from './store.mjs'
import { workBuddyAccounts, isIntlAccount, providerIdOf } from './providers.mjs'
import { quotaFor } from './quota.mjs'
import { checkinSummary, readJournal, builtinEntry } from './schedule.mjs'
import { travelSnapshot, travelSummary } from './pet.mjs'
import { transferSummary } from './transfer.mjs'
import { loadAccounts as engineLoadAccounts, readNovaDeskConfigDir } from './engine/store.mjs'
import { fetchTasks as engineFetchTasks } from './engine/tasks.mjs'
import { buildMinimax } from './minimax.mjs'
import { buildExtra } from './extra-providers.mjs'
import { providerQuotas, clearQuotaCache } from './provider-quota.mjs'
import { keepaliveSummary, keepaliveAccountsSummary, listKeepaliveAccounts } from './provider-keepalive.mjs'
import { usageTrend, buildHealth, buildAlerts, buildDigest, isSignedToday, dayKey, USAGE_PREFIXES } from './insights.mjs'

// 用 fileURLToPath 而不是 URL.pathname：后者在 Windows 上给的是 "/C:/a/b"，
// 带前导斜杠、空格还被转义成 %20，拿去做 mkdir/writeFile 会变成 "C:\C:\a\b" 而
// ENOENT，于是 page/data.js 永远写不出来、账号页空白（issue #2 / lib/snapshot.mjs 一直是正确写法）。
const HERE = dirname(fileURLToPath(import.meta.url))
export const DATA_FILE = join(HERE, '..', 'page', 'data.js')

// WorkBuddy 的今日所得/消耗（供概览下那一行小字用）
const WB_PREF = new Set(['workbuddy', 'workbuddy-ai', 'codebuddy', 'codebuddy-cn', 'codebuddy-ai'])
function workbuddyToday() {
  const d = new Date(Date.now() + 8 * 3600e3)
  const today = d.toISOString().slice(0, 10)
  let earned = 0
  let used = 0
  try {
    const c = JSON.parse(readFileSync(join(CONFIG_DIR, 'credits-daily.json'), 'utf8'))
    for (const [k, v] of Object.entries(c)) {
      if (!WB_PREF.has(String(k).split('|')[0])) continue
      used += Number(v?.days?.[today]) || 0
    }
  } catch {}
  try {
    const ck = JSON.parse(readFileSync(join(CONFIG_DIR, 'plugin-checkin.json'), 'utf8'))
    for (const [k, v] of Object.entries(ck)) {
      if (!WB_PREF.has(String(k).split('|')[0])) continue
      if (v?.day === today && v?.outcome === 'claimed') earned += Number(v?.credit) || 0
    }
  } catch {}
  return { earned: Math.round(earned * 100) / 100, used: Math.round(used * 100) / 100 }
}

const REGION_LABEL = { cn: '大陆', hmt: '港澳台', intl: '国际', unknown: '未知' }
const HEALTH_NOTE = { ok: '可用', bad: '失效', missing: '登录态缺失', error: '检测失败', unchecked: '待实测' }

// ---- 只读快照：任务状态 / 排程 / 今日统计 / 历史 / 提醒（全部读本地文件，零网络） ----
const TASKS_STATE = join(CONFIG_DIR, 'allkit-tasks', 'state')
function readJsonMaybe(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return fallback }
}
function beijingDayKey(ms) {
  const d = new Date(Number(ms) + 8 * 3600e3)
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : ''
}
function loadLastActions() {
  const d = readJsonMaybe(join(TASKS_STATE, 'actions.json'), {})
  return d && typeof d.byUid === 'object' && d.byUid ? d.byUid : {}
}
function loadCreditsCache() {
  const d = readJsonMaybe(join(TASKS_STATE, 'credits.json'), {})
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {}
}
function loadHistory(limit = 30) {
  const rows = readJsonMaybe(join(TASKS_STATE, 'history.json'), [])
  if (!Array.isArray(rows)) return []
  return rows.slice(-limit).reverse().map((r) => ({
    at: r.at, nickname: r.nickname, leg: r.leg, state: r.state,
    detail: String(r.detail || ''), credit: Number(r.credit) || 0, energy: Number(r.energy) || 0, trigger: r.trigger,
  }))
}
function loadSchedulerState() {
  const s = readJsonMaybe(join(TASKS_STATE, 'settings.json'), {})
  const hours = s?.hours && typeof s.hours === 'object' ? s.hours : {}
  const windows = []
  for (const [leg, list] of Object.entries(hours)) for (const h of Array.isArray(list) ? list : []) windows.push(`${leg}@${String(h).padStart(2, '0')}:00`)
  return { enabled: s?.scheduler === true, windows, legs: Array.isArray(s?.legs) ? s.legs : [] }
}
function computeStats(history, now) {
  const today = beijingDayKey(now)
  let credits = 0, energy = 0, runs = 0
  for (const r of history) {
    if (!r.at || beijingDayKey(Date.parse(r.at)) !== today) continue
    credits += Number(r.credit) || 0
    energy += Number(r.energy) || 0
    runs++
  }
  return { creditsToday: Math.round(credits * 100) / 100, energyToday: energy, runs }
}
// 阈值来自 options.expiryWarnDays，与 lib/insights.mjs 的 buildAlerts 同一个来源。
// 早先这里写死 7 天：用户在页面上改天数，alerts 变了而 reminders 不变。
function buildReminders(accounts, now, warnDays = 7) {
  const limit = Math.max(1, Math.min(30, Number(warnDays) || 7))
  const out = []
  for (const a of accounts) {
    const e = a.earliestExpiring
    if (e && Number(e.daysLeft) > 0 && Number(e.daysLeft) <= limit) {
      out.push({ type: 'credits', account: a.label, text: `${e.name} 剩 ${e.remain}，${e.daysLeft} 天后过期` })
    }
    if (a.expiresAt && a.expiresAt - now <= limit * 86400e3) {
      out.push({ type: 'login', account: a.label, text: `登录令牌 ${Math.max(0, Math.ceil((a.expiresAt - now) / 86400e3))} 天后过期` })
    }
    for (const t of a.tasks || []) {
      if (t.manual && !(t.target > 0 && t.current >= t.target)) out.push({ type: 'manual', account: a.label, text: `需本人完成：${t.title}` })
    }
  }
  return out
}

// 社区插件有三种登录，allkit 能读到的只有第一种：
//   oauth（浏览器）  令牌在 store 里，余额/签到/旅行都能用
//   desktop          store 里只有一个 source 标记，令牌每次由社区插件从 WorkBuddy
//                    桌面的文件现取，allkit 读不到，也就查不了余额
//   api（API key）   只有 key，WorkBuddy 自己的客户端用 key 也不显示积分
const QUOTA_NOTE = {
  api: 'API key 查不到余额（WorkBuddy 客户端用 key 也不显示）',
  desktop: '桌面登录：令牌在 WorkBuddy 客户端里，余额看 novadesk 供应商页',
  none: '登录态没有 access 令牌',
  empty: '',
}

export function kindOf(auth) {
  if (auth?.type === 'api') return 'api'
  if (auth?.source === 'desktop') return 'desktop'
  if (auth?.access) return 'oauth'
  return 'none'
}

// api 那种没有账号名，就用 key 尾四位当标签，别把整串 key 写进页面
function apiLabel(auth) {
  const tail = String(auth?.key ?? '').slice(-4)
  return tail ? `API key ·${tail}` : 'API key'
}

function checkinJournal() {
  // novadesk 把签到结果记在这里；没开过签到就不会有这个文件。
  // 目录必须走 CONFIG_DIR：容器里 HOME=/config/home、XDG_CONFIG_HOME=/config，
  // novadesk 的真实配置在 /config/novadesk，硬编码 $HOME/.config/novadesk 会读不到。
  for (const name of ['plugin-checkin.json', 'workbuddy-checkin.json']) {
    try {
      const raw = JSON.parse(readFileSync(join(CONFIG_DIR, name), 'utf8'))
      if (raw && typeof raw === 'object') return { name, raw }
    } catch {
      /* 没有就算了 */
    }
  }
  return null
}

// novadesk 的签到账本里键是 `<provider>|<账号键>`（如 trae-cn|trae-cn#bfdpol）。
// 兜底再按 uid 找一次：原生签到记的是 `<provider>|<uid>`。
function checkinOf(journal, provider, uid, key) {
  if (!journal) return null
  const bag = journal.raw?.accounts ?? journal.raw?.providers ?? journal.raw
  const pfx = String(provider || '')
  const entry =
    (key ? bag?.[`${pfx}|${key}`] : null) ??
    bag?.[`${pfx}|${uid}`] ??
    bag?.[`${pfx}#${uid}`] ??
    bag?.[pfx]?.accounts?.[uid] ??
    bag?.[uid] ??
    bag?.[pfx]
  if (!entry || typeof entry !== 'object') return null
  // at 有两种写法：原生签到写 ISO 字符串（"2026-12-04T08:01:18.862+08:00"），
  // 插件钩子写毫秒数。直接 Number() 会把 ISO 串变成 NaN→0，
  // 「今天」判断随之失效，摘要就会把已签的账号全算成 0。
  const rawAt = entry.at ?? entry.checkedAt ?? entry.lastAt ?? 0
  const at = typeof rawAt === 'number' ? rawAt : Date.parse(rawAt) || 0
  const outcome = entry.outcome ?? entry.result ?? entry.last ?? ''
  if (!at && !outcome) return null
  return { at: at || 0, outcome: String(outcome || '') }
}

// novadesk 原生签到：<provider>|<uid> → { day, at, outcome, credit, streak }
// 前缀先按当前 provider 找，再退回 workbuddy：国际版账号的 provider 是 workbuddy-ai，
// 但 novadesk 落盘时不一定跟着改前缀，两种都试一遍省得漏。
function builtinRow(uid, provider = 'workbuddy') {
  const entry = builtinEntry(uid, undefined, provider) ?? (provider === 'workbuddy' ? null : builtinEntry(uid, undefined, 'workbuddy'))
  if (!entry) return null
  return {
    at: Date.parse(entry.at) || 0,
    outcome: String(entry.outcome || ''),
    ...(entry.credit ? { credit: Number(entry.credit) } : {}),
    ...(entry.streak ? { streak: Number(entry.streak) } : {}),
    source: 'novadesk',
  }
}

// novadesk 内置调度的记录：<provider>|<账号键> → { day, at, outcome, msg }
function journalRow(data, key, provider = 'workbuddy') {
  const entry = data?.[`${provider}|${key}`]
  if (!entry) return null
  return { at: Date.parse(entry.at) || 0, outcome: String(entry.outcome || ''), message: String(entry.msg || ''), source: 'novadesk' }
}

// 签到记录按 key 对齐（uid 为空的账号只能靠 key），老记录没有 key 时退回按 uid 找
function ownRow(summary, key, uid) {
  const hit = summary.accounts.find((a) => (a.key && a.key === key) || (uid && a.uid === uid))
  if (!hit) return null
  return { at: Number(hit.at) || 0, outcome: String(hit.outcome || ''), credit: Number(hit.credit) || 0, ...(hit.date ? { date: hit.date } : {}) }
}

// 顶层 checkin.accounts 的合并：allkit 自己的 state 文件可能停在几天前（原生签到
// 或插件钩子先签过了，allkit 没跑过就不写 state）。行级 a.checkin 是四路来源按
// 「今天」筛过的，把它并进来，页面读顶层就能看到今天签过；同一账号以行级为准。
function mergeCheckinRows(ownRows, accounts) {
  const today = beijingDayKey(Date.now())
  const out = ownRows.filter((r) => !r.date || r.date === today).map((r) => ({ ...r }))
  const find = (acc) =>
    out.find((r) => (acc.key && r.key === acc.key) || (acc.uid && r.uid === acc.uid) || (acc.label && r.accountId === acc.label))
  for (const acc of accounts || []) {
    const ck = acc?.checkin
    if (!ck) continue
    const day = ck.date || (ck.at ? beijingDayKey(ck.at) : '')
    if (day !== today) continue
    const row = { key: acc.key || '', uid: acc.uid || '', accountId: acc.label || '', date: today, at: Number(ck.at) || 0, outcome: String(ck.outcome || ''), credit: Number(ck.credit) || 0 }
    const hit = find(acc)
    if (hit) Object.assign(hit, row)
    else out.push(row)
  }
  return out
}

export async function viewOf({ authFile = AUTH_FILE, stateFile = STATE_FILE, now = Date.now(), fetchQuota = true, options = {} } = {}) {
  let store = {}
  try {
    store = readAuth(authFile).store
  } catch {
    store = {}
  }
  const state = readJsonFile(stateFile, { accounts: {} })
  const journal = checkinJournal()
  const journalData = readJournal()
  const own = checkinSummary(now)
  const travel = travelSummary(now)
  const transfer = transferSummary()

  const liveTravel = fetchQuota ? await travelSnapshot() : []
  const travelRows = liveTravel.map((t) => {
    const last = travel.accounts.find((a) => (a.key && a.key === t.key) || (t.uid && a.uid === t.uid))
    return {
      key: t.key,
      accountId: t.accountId,
      hasPet: t.hasPet,
      state: t.state,
      label: t.label,
      dailyLimitReached: t.dailyLimitReached,
      error: t.error,
      last: last ? { at: last.at, outcome: last.outcome, message: last.message, credit: last.credit || 0 } : null,
    }
  })

  const rows = workBuddyAccounts(store).map(({ key, auth }) => ({ key, auth }))
  return Promise.all(
    rows.map(async ({ key, auth }) => {
      const provider = isIntlAccount(key, auth) ? 'workbuddy-ai' : 'workbuddy'
      const meta = state.accounts?.[key] ?? {}
      // 社区插件登录的账号也在这份 store 里：按登录方式决定能不能读余额
      const kind = kindOf(auth)
      // 状态文件里的键可能还是旧的 workbuddy#…，region 缺了就按 provider / 域判
      const intl = provider === 'workbuddy-ai'
      const region = intl ? 'intl' : meta.region && meta.region !== 'intl' ? meta.region : 'cn'
      const base = {
        key,
        kind,
        uid: auth?.uid || '',
        provider,
        region,
        regionLabel: REGION_LABEL[region] ?? REGION_LABEL.unknown,
        label: auth?.accountId || meta.label || (kind === 'api' ? apiLabel(auth) : '') || String(auth?.uid ?? '').slice(0, 8) || key,
        domain: auth?.domain || meta.domain || '',
        health: meta.health ?? 'unchecked',
        healthNote: HEALTH_NOTE[meta.health ?? 'unchecked'] ?? '',
        expiresAt: Number(auth?.expires) || 0,
        refreshExpiresAt: Number(auth?.refreshExpiresAt) || 0,
        checkin: (() => {
          const today = beijingDayKey(Date.now())
          const candidates = [builtinRow(auth?.uid, provider), journalRow(journalData, key, provider), checkinOf(journal, provider, auth?.uid, key), ownRow(own, key, auth?.uid)]
          // 取第一条属于「今天」的记录：原生签到 / 插件钩子 / allkit 自己的都算；
          // 旧日期的记录直接跳过，不能因为 builtin 里有条旧的就把今天的新记录挡掉。
          for (const ck of candidates) {
            if (!ck) continue
            const day = ck.date ? ck.date : ck.at ? beijingDayKey(ck.at) : ''
            if (day === today) return ck
          }
          return null
        })(),
        balance: null,
        size: null,
        used: null,
        packages: [],
        packagesTotal: 0,
        fetchedAt: 0,
        error: '',
      }
      if (!fetchQuota) return base
      // 没有 access 令牌的（桌面登录 / API key）不去打接口：打也是白打，还给个假错误
      if (kind !== 'oauth') return { ...base, error: QUOTA_NOTE[kind] ?? '' }
      try {
        const usage = await quotaFor(provider, async () => auth)
        return {
          ...base,
          balance: usage.balance ?? null,
          size: usage.size ?? null,
          used: usage.used ?? null,
          // 与缓存那条路径保持同样的粒度：给全部包，别截断（截断会让余额和明细对不上）
          packages: usage.detail ?? [],
          packagesTotal: (usage.detail ?? []).length,
          fetchedAt: now,
          error: usage.error ?? '',
          // 能读出余额就是活的：优先用实测结果，别被状态文件里导入时留下的旧
          // health（比如从上一次的『待实测』）盖掉。只有实测失败才回落到旧值/error。
          ...(() => {
            const h = usage.error ? (meta.health && meta.health !== 'unchecked' ? meta.health : 'error') : 'ok'
            return { health: h, healthNote: HEALTH_NOTE[h] ?? '' }
          })(),
        }
      } catch (e) {
        return { ...base, error: String(e?.message ?? e).slice(0, 160) }
      }
    }),
  ).then(async (accountsRaw) => {
    // 用引擎缓存里的积分包明细补全（本地文件，零网络）：余额/套餐/最早到期更全，
    // 也避免每个账号再打一次上游。没有缓存就保持 quota 拉到的结果。
    const creditsCache = loadCreditsCache()
    const lastActions = loadLastActions()
    const accounts = accountsRaw.map((a) => {
      const la = lastActions[a.key] || (a.uid ? lastActions[a.uid] : null)
      // 实时接口读到了（有余额或积分包）就以实时为准，缓存只在读不到时兜底。
      // credits.json 在 0.5.0 去掉守护进程后就不再更新，拿它盖实时值会出现
      // 「签到加了积分、刷新后余额还是旧的」，也会让余额和积分包明细对不上。
      const live = a.balance != null || (Array.isArray(a.packages) && a.packages.length > 0)
      const c = creditsCache[a.uid]
      if (live || !c || typeof c !== 'object') return la ? { ...a, lastAction: la } : a
      const pkgs = (Array.isArray(c.packages) ? c.packages : []).filter((p) => Number(p.remain) > 0 || !p.cycleEndTime)
      return {
        ...a,
        ...(la ? { lastAction: la } : {}),
        // 实时接口读到了就用实时值，缓存只在实时读不到时兜底：
        // credits.json 在 0.5.0 去掉守护进程后就不再更新，拿它盖实时值会导致
        // 「签到加了积分、刷新后余额还是旧的」。
        balance: a.balance ?? c.remain,
        size: a.size ?? c.size,
        used: a.used ?? c.used,
        tier: c.tier || null,
        earliestExpiring: c.earliestExpiring || null,
        // 页面（app.js）用的是 quota 口径：balance / size / runsOutAt(ms)。credits 缓存里叫
        // remain / daysLeft / cycleEndTime，这里换算成页面认识的字段，别让卡片显示 NaN。
        ...(() => {
          const pagePkgs = pkgs.map((p) => {
            const days = Number(p.daysLeft)
            const runsOutAt = Number.isFinite(days) && days > 0
              ? Math.round(now + days * 86400e3)
              : Date.parse(String(p.cycleEndTime || '').replace(' ', 'T')) || 0
            return {
              name: p.name,
              balance: Math.round((Number(p.remain) || 0) * 100) / 100,
              size: Math.round((Number(p.size) || 0) * 100) / 100,
              used: Math.round((Number(p.used) || 0) * 100) / 100,
              runsOutAt,
            }
          }).sort((a, b) => (a.runsOutAt || Infinity) - (b.runsOutAt || Infinity))
          // 全部带上：之前只截前 20 个，超过 20 个包的账号会少包、余额和列表对不上。
          // 卡片/展开区自己决定只显示前几个，快照这里不再丢数据。
          return { packages: pagePkgs, packagesTotal: pagePkgs.length }
        })(),
        packagesTotal: pkgs.length,
      }
    })
    // 任务进度（可选）：刷新快照时顺手拉一次任务树，算完成/进行中/待接。
    // 只对国内个人 oauth 账号、最多 8 个，失败不影响其它数据。
    if (options.fetchTasks !== false) {
      const cfg = readNovaDeskConfigDir() || CONFIG_DIR
      let eng = []
      try { eng = engineLoadAccounts(cfg) } catch { eng = [] }
      const targets = accounts.filter((a) => a.kind === 'oauth' && a.provider === 'workbuddy' && !a.error).slice(0, 8)
      await Promise.all(targets.map(async (a) => {
        // 引擎账号同样可能没有 uid（宿主新建的账号只有令牌），按账号键兜底对上
        const e = eng.find((x) => (a.uid && x.uid === a.uid) || x.key === a.key)
        if (!e) return
        try {
          const list = await engineFetchTasks(e, {})
          const tasks = list.map((t) => ({
            code: t.code,
            title: t.title,
            status: t.acceptStatus,
            current: Number(t.progress?.current) || 0,
            target: Number(t.progress?.target) || 0,
            reward: Number(t.rewardCredit) || 0,
            manual: !!t.unforgeable,
          }))
          a.tasks = tasks
          // manual（unforgeable）任务必须本人去点，自动流水线永远做不完：
          // 完成度只按「能自动做的」算，否则按钮永远到不了已完成。
          const auto = tasks.filter((t) => !t.manual)
          a.taskStats = {
            total: tasks.length,
            done: tasks.filter((t) => t.target > 0 && t.current >= t.target).length,
            active: tasks.filter((t) => t.current > 0 && (t.target === 0 || t.current < t.target)).length,
            notAccepted: tasks.filter((t) => t.status === 'not_accepted').length,
            manual: tasks.length - auto.length,
            autoTotal: auto.length,
            autoDone: auto.filter((t) => t.target > 0 && t.current >= t.target).length,
          }
        } catch (err) {
          a.tasksError = String(err?.message ?? err).slice(0, 120)
        }
      }))
    }
    const history = loadHistory(30)
    const scheduler = loadSchedulerState()
    const stats = computeStats(history, now)
    const warnDays = Math.max(1, Math.min(30, Number(options.expiryWarnDays) || 7))
    const reminders = buildReminders(accounts, now, warnDays)
    const liveUids = new Set(accounts.map((a) => a.uid).filter(Boolean))
    const liveKeys = new Set(accounts.map((a) => a.key).filter(Boolean))
    const ok = accounts.filter((a) => a.health === 'ok').length
    const sum = (k) => Math.round(accounts.reduce((s, a) => s + (Number(a[k]) || 0), 0) * 100) / 100
    const wt = workbuddyToday()
    // 体检 / 趋势 / 到期预警：全部来自本地状态文件，零网络。
    const keepaliveRows = keepaliveAccountsSummary()
    // 保活账号清单（来自 plugin-auth.json）：汇总要据此给「未执行过的账号」预算下次时间。
    const kaAccounts = listKeepaliveAccounts()
    // 其它 provider 的额度要实时问上游：novadesk 只给它自己那套账号实时拉，
    // 它落盘的 quotas.json 是旧的，页面刷新后数字不变，看着像没刷新。
    const providersData = await (async () => {
      const live = {}
      for (const id of ['minimax-code', 'trae-cn', 'qoder-cn']) {
        live[id] = await providerQuotas(id)
      }
      const out = { 'minimax-code': buildMinimax({ liveQuotas: live['minimax-code'] }) }
      for (const id of ['trae-cn', 'qoder-cn']) {
        const x = buildExtra(id, { liveQuotas: live[id] })
        if (x) out[id] = x
      }
      // 保活汇总（不做令牌内容）：每个 provider 挂一份，页面只读不算。
      const ks = keepaliveSummary(undefined, kaAccounts)
      for (const id of Object.keys(out)) out[id] = { ...out[id], keepalive: { enabled: ks.enabled, ...(ks.byProvider[id] || {}) } }
      return out
    })()
    // Trae / Qoder / MiniMax 的账号不在顶层 accounts 里（在各自的 provider 面板下），
    // 体检和到期预警要一起看，不然它们的异常不会出现在红点里。
    // 字段名统一成 accounts 那套：expires → expiresAt，checkin.outcome → checkin.outcome。
    const providerAccounts = []
    for (const id of ['minimax-code', 'trae-cn', 'qoder-cn']) {
      const extra = providersData?.[id]
      for (const a of extra?.accounts ?? []) {
        providerAccounts.push({
          key: a.key,
          uid: a.uid,
          label: a.accountId || a.uid || a.key,
          provider: id,
          // 区域跟着 provider 账号走（Trae/Qoder 都只有国内版），否则顶层体检
          // 里按区域算 cn/intl 数量时这两个 provider 会被漏掉。
          region: a.region || 'cn',
          health: 'unchecked',
          healthNote: '',
          expiresAt: Number(a.expires) || 0,
          checkin: a.checkin ?? null,
          packages: [],
          error: '',
        })
      }
    }
    const allAccounts = [...accounts, ...providerAccounts]
    // 按 provider × 区域各算一份体检/到期/摘要：页面切 provider tab 与「全部/国内版/国际版」
    // 区域 tab 时，摘要和红点只讲当前这一格，不再拿全局数字冒充（用户 2026-12-07 拍板）。
    // 区域口径与列表一致：all 全取，cn/intl 按 a.region（缺省按国内版）。
    const REGIONS = ['all', 'cn', 'intl']
    const inRegion = (list, reg) => (reg === 'all' ? list : list.filter((a) => (a.region ?? 'cn') === reg))
    const healthByProvider = {}
    const alertsByProvider = {}
    const digestByProvider = {}
    for (const pid of ['workbuddy', 'minimax-code', 'trae-cn', 'qoder-cn']) {
      const all = pid === 'workbuddy' ? accounts : (providerAccounts.filter((a) => a.provider === pid))
      healthByProvider[pid] = {}
      alertsByProvider[pid] = {}
      digestByProvider[pid] = {}
      for (const reg of REGIONS) {
        const list = inRegion(all, reg)
        const h = buildHealth({ accounts: list, keepalive: keepaliveRows, now })
        const al = buildAlerts({ accounts: list, warnDays, now })
        const signed = list.filter((a) => isSignedToday(a.checkin, dayKey(now))).length
        // WorkBuddy 的今日获得/消耗只有 workbuddyToday 这一份聚合口径，账号行上不含分账号数字；
        // 只有当这个区域桶正好是 WorkBuddy 的全部账号时才能用这份聚合值，否则（比如国际版为空）
        // 不能把全部消耗算到空桶头上——宁可不显示，也不拿全局数冒充某一区域（用户 2026-12-07 口径）。
        const coversAll = pid === 'workbuddy' && list.length === accounts.length
        const earned = pid === 'workbuddy'
          ? (coversAll ? wt.earned : list.reduce((s, a) => s + (Number(a.todayEarned) || 0), 0))
          : list.reduce((s, a) => s + (Number(a.todayEarned) || 0), 0)
        const used = pid === 'workbuddy'
          ? (coversAll ? wt.used : list.reduce((s, a) => s + (Number(a.todayUsed) || 0), 0))
          : list.reduce((s, a) => s + (Number(a.todayUsed) || 0), 0)
        healthByProvider[pid][reg] = h
        alertsByProvider[pid][reg] = al
        digestByProvider[pid][reg] = buildDigest({ accounts: list, health: h, alerts: al, signed, today: dayKey(now), earned, used })
      }
    }
    const health = buildHealth({ accounts: allAccounts, keepalive: keepaliveRows, now })
    const alerts = buildAlerts({ accounts: allAccounts, warnDays, now })
    // 顶层账号的签到记录有三种形态：原生签到用 date，provider 面板用 day，
    // 手动签到只有 at。三种都算「今天签过」，漏一种摘要就会少报。
    const signedCount = accounts.filter((a) => isSignedToday(a.checkin, dayKey(now))).length
    // usage 是所有 provider 合并的曲线，balance 也是全部余额求和，两端口径一致。
    // 单个 provider 页签要用自己那份 usageByProvider，不要拿这份去配单家余额。
    const usage = usageTrend({ now, days: 30, balance: sum('balance') })
    // 按 provider 各出一份趋势：页面的 provider tab 切过去时，趋势要跟着换成那个 provider 的消耗。
    // 账号维度对不齐（credits 文件用脱敏昵称做 key），所以只按 provider 切。
    // 每个 provider 用自己的余额算「还能撑几天」，WorkBuddy 用顶层余额。
    const usageByProvider = {}
    for (const [pid, prefixes] of Object.entries(USAGE_PREFIXES)) {
      const balance = pid === 'workbuddy'
        ? sum('balance')
        : Number(providersData?.[pid]?.stats?.totalRemaining) || 0
      const u = usageTrend({ now, days: 30, balance, prefixes })
      if (!u.days.length && u.burnPerDay7 == null) continue
      usageByProvider[pid] = u
    }
    const digest = buildDigest({
      accounts,
      health,
      alerts,
      signed: signedCount,
      today: dayKey(now),
      earned: wt.earned,
      used: wt.used,
    })
    return {
      generatedAt: new Date(now).toISOString(),
      travel: {
        enabled: options.autoTravel === true,
        everyMin: Math.max(5, Number(options.travelEveryMin) || 30),
        lastRunAt: travel.lastRunAt,
        accounts: travelRows,
      },
      checkin: {
        enabled: options.autoCheckin === true,
        at: String(options.checkinAt || '09:05'),
        doneOn: own.doneOn,
        today: own.today,
        lastRunAt: own.lastRunAt,
        // 顶层记录也要带上行级那份（原生签到 / 插件钩子已经签过、但 allkit 自己没跑过的情况）：
        // 只读 allkit 的 state 文件会拿到几天前的旧账，页面读顶层就看不到今天签过。
        // 行级 a.checkin 已经按「今天」筛过，这里把它合并进来，同一账号以行级为准。
        accounts: mergeCheckinRows(
          own.accounts.filter((a) => (a.key && liveKeys.has(a.key)) || liveUids.has(a.uid) || accounts.some((x) => x.label === a.accountId)),
          accounts,
        ).map((a) => ({ uid: a.uid, key: a.key || '', accountId: a.accountId, date: a.date || '', at: a.at || 0, outcome: a.outcome, credit: a.credit || 0 })),
      },
      transfer,
      scheduler,
      panel: { autoTasks: options.autoTasks === true, taskAt: String(options.taskAt || '09:10') },
      stats,
      history,
      reminders,
      totals: {
        accounts: accounts.length,
        ok,
        balance: sum('balance'),
        size: sum('size'),
        cn: accounts.filter((a) => a.region === 'cn').length,
        intl: accounts.filter((a) => a.region === 'intl').length,
        todayEarned: wt.earned,
        todayUsed: wt.used,
      },
      accounts,
      providers: providersData,
      keepalive: keepaliveSummary(undefined, kaAccounts),
      // 体检 / 摘要 / 趋势 / 到期预警：全部由本地状态文件算出，页面只负责画。
      health,
      digest,
      usage,
      usageByProvider,
      alerts,
      // 按 provider × 区域各一份，前端切 tab 时优先读这里；顶层三个是全局兜底
      healthByProvider,
      alertsByProvider,
      digestByProvider,
    }
  })
}

export async function writeView(opts = {}, file = DATA_FILE) {
  // 本地路径插件被 novadesk 热监听：写 page/data.js 会触发插件重载，重载又写 → 死循环。
  // 60 秒内已经写过就跳过（连网络查询都不做），彻底断开这个循环。
  //
  // 例外：页面点了「刷新」（options.refreshAt 比快照新），这时必须重写，
  // 否则刷新键按下去看着没反应——快照刚生成过就被这道闸门挡回去了。
  const refreshAt = Number(opts.refreshAt) || 0
  try {
    const st = statSync(file)
    const writtenAt = Math.floor(st.mtimeMs)
    if (Date.now() - writtenAt < 60000 && !(refreshAt > writtenAt)) return file
  } catch {
    /* 没有文件就继续写 */
  }
  // 页面点了「刷新」：丢掉额度缓存，这一轮强制重新问上游，别拿 60 秒前的旧数。
  if (refreshAt) clearQuotaCache()
  const view = await viewOf({ options: opts })
  // 内容（除 generatedAt 时间戳）没变也不写盘。
  // 例外：刷新键按下来时即使数字没变也要写，让页面读到新的 generatedAt。
  try {
    const old = readFileSync(file, 'utf8')
    const start = old.indexOf('globalThis.ALLKIT =')
    if (start !== -1 && !refreshAt) {
      const jsonText = old.slice(old.indexOf('=', start) + 1).trim().replace(/;\s*$/, '')
      const oldObj = JSON.parse(jsonText)
      const strip = (o) => {
        const c = { ...o }
        delete c.generatedAt
        return JSON.stringify(c)
      }
      if (strip(oldObj) === strip(view)) return file
    }
  } catch {
    /* 没有旧文件或解析失败，就正常写 */
  }
  mkdirSync(dirname(file), { recursive: true })
  const body = `/* 由 allkit 生成：只有余额与元数据，没有令牌 */\nglobalThis.ALLKIT = ${JSON.stringify(view, null, 1)};\n`
  const tmp = `${file}.tmp`
  writeFileSync(tmp, body, 'utf8')
  renameSync(tmp, file)
  return file
}

export function readView(file = DATA_FILE) {
  try {
    const text = readFileSync(file, 'utf8')
    const json = text.match(/globalThis\.ALLKIT\s*=\s*(\{[\s\S]*\});\s*$/)
    return JSON.parse(json ? json[1] : text)
  } catch {
    return null
  }
}
