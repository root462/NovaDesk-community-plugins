// 账号保活核心：把「快到期就用该账号发一个最小请求，让上游插件自己 refresh」这件事，
// 做成一个不依赖页面、可被后台定时循环单步调用的纯逻辑模块。
//
// 为什么要独立成模块：novadesk 的每个 provider 插件都提供 `auth.refresh`，但只有
// 「经网关真正发一次请求」时才会被触发（插件在 requests/models/usage 前刷新）。
// Allkit 自己没有 `client.auth.refresh`，所以保活只能落成「发最小请求」。
// 本模块只负责：算到期、算下次该什么时候发、发一次、把结果记到状态文件。
// 真正的定时循环在后续卡片接进来（每 5 分钟 tick 调用 runOnce）。
//
// 作者：sunnychen
import { readFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { CONFIG_DIR, AUTH_FILE } from './pools.mjs'
import { atomicJson, readAuth, accountsOf } from './store.mjs'

// 状态文件名固定在 novadesk 配置目录下，和 allkit 其它状态文件同一层。
export const KEEPALIVE_STATE = join(CONFIG_DIR, 'allkit-provider-keepalive.json')

// 各家插件的续期提前量：请求落在这个窗口内时，插件才会真正调 auth.refresh。
// workbuddy 的 access 有 28 天、且「剩不到 10 天」就在请求前续，所以给它一个较长
// 的常规间隔即可；其余按 10 分钟的安全窗算（qoder 是 5/10 分钟）。
const PROVIDER_LEAD_MS = {
  workbuddy: 5 * 60_000,
  'workbuddy-ai': 5 * 60_000,
  'minimax-code': 10 * 60_000,
  'trae-cn': 10 * 60_000,
  'trae-global': 10 * 60_000,
  'qoder-cn': 5 * 60_000,
}
function leadMsFor(provider) {
  return PROVIDER_LEAD_MS[provider] ?? 10 * 60_000
}

// 每家的「最省 token」模型：保活只发 1 个 token，能用免费/最小模型就用它。
// 未列出的 provider 会在运行时从 /v1/models 里挑一个同前缀的模型（见 pickModel）。
const PREFERRED_MODEL = {
  workbuddy: 'workbuddy/hy4flash-free',
  'trae-cn': 'trae-cn/glm-5.3-flash',
  'qoder-cn': 'qoder-cn/qfmodel',
}

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

// 各个官方客户端实际用的 User-Agent（从各家 opencode-*-auth 插件源码里摘的原文）。
// 保活请求必须戴对应客户端的 UA，否则上游会把它当异常流量（Trae 甚至会对陌生 UA 回 9074）。
// 说明：请求经 novadesk 网关转发时，真正打给 provider 的 UA 由 provider 插件自己设置；
// 这里在「发给网关的这一跳」也带同样的 UA，保证整条链路的指纹一致。
export const DEFAULT_USER_AGENTS = {
  workbuddy: 'WorkBuddy/5.9.3',
  'workbuddy-ai': 'WorkBuddy/5.9.3',
  'codebuddy': 'WorkBuddy/5.9.3',
  'minimax-code': 'MiniMaxCode',
  'trae-cn': 'VSCode 1.107.1 (TRAE SOLO CN)',
  'trae-global': 'VSCode 1.107.1 (TRAE SOLO GLOBAL)',
  'qoder-cn': 'Qoder',
}

// 取某 provider 的 UA：设置里可覆盖，否则用内置对应客户端 UA，最后兜底一个通用值。
export function uaFor(provider, settings) {
  const s = normSettings(settings)
  return s.userAgents?.[provider] || DEFAULT_USER_AGENTS[provider] || 'Mozilla/5.0'
}

// 默认设置：关闭时不动任何账号；jitter 让每台服务器上的多个账号错峰，避免同一秒打同一家。
export const DEFAULT_SETTINGS = {
  enabled: true, // 用户明确要「自动保活」，默认开启；页面开关可关
  jitterSec: 600, // ±10 分钟随机抖动
  safetyMs: 60_000, // 在 lead 之前再多留 60 秒，宁可早一点也不卡点
  retryMs: 5 * 60_000, // 到点了但还没续上，隔 5 分钟再试
  unknownIntervalMs: 6 * 3600_000, // 拿不到到期时间的账号，按 6 小时一次兜底
  maxPerCycle: 3, // 一次 tick 最多发几条，避免瞬时打爆
  gatewayBase: '', // 空则按 resolveGatewayBase() 推断
  modelOverrides: {},
  userAgents: {},
}

function normSettings(s) {
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) }
}

// 一个账号「最早会失效」的时间：access 与 refresh 取较小且非零的那个。
// 拿不到任何一个就返回 null（交给 unknownInterval 兜底）。
export function earliestExpiryAt(account) {
  const cands = [num(account?.expires), num(account?.refreshExpiresAt)].filter((v) => v > 0)
  return cands.length ? Math.min(...cands) : null
}

// 用账号键 + 时间种子算一个稳定的抖动值（毫秒，正负 jitterSec）。
// 同一账号在同一天/同一轮里温度一致，不会每次 tick 乱跳；不同账号天然错峰。
export function jitterMs(key, seed, jitterSec) {
  const span = Math.max(0, Math.round(num(jitterSec)))
  if (!span) return 0
  const h = createHash('sha256').update(`${key}\u0000${Math.floor(seed)}`).digest()
  const n = h.readUInt32BE(0) % (span * 2 + 1)
  return (n - span) * 1000
}

// 算一个账号「下一次该发保活请求」的时刻（毫秒）。
// 未知到期时间：now + unknownInterval + 抖动。
// 已知：earliest - lead - safety + 抖动；若已过点则 now + retry（避免紧循环）。
export function nextDueAt(account, settings, now, seed) {
  const s = normSettings(settings)
  const t = Number(now) || Date.now()
  const at = earliestExpiryAt(account)
  const jit = jitterMs(account?.key ?? '', seed ?? t, s.jitterSec)
  if (at == null) return t + num(s.unknownIntervalMs) + jit
  const lead = leadMsFor(account?.provider)
  const target = at - lead - num(s.safetyMs) + jit
  if (target <= t) return t + num(s.retryMs)
  return target
}

// 一个账号现在是否该保活：状态里存的 nextDueAt 到了，或首次没有记录时按计算值判断。
export function isDue(account, state, settings, now) {
  const t = Number(now) || Date.now()
  const st = state?.byAccount?.[account?.key]
  const due = st?.nextDueAt != null ? num(st.nextDueAt) : nextDueAt(account, settings, t, t)
  return due <= t
}

// 从一批账号里挑出这一轮该发的：按到期紧急度排序，最多 maxPerCycle 个。
export function planDue(accounts, state, settings, now) {
  const s = normSettings(settings)
  const t = Number(now) || Date.now()
  const dueList = []
  for (const a of accounts ?? []) {
    if (!a?.key) continue
    const st = state?.byAccount?.[a.key]
    const due = st?.nextDueAt != null ? num(st.nextDueAt) : nextDueAt(a, s, t, t)
    if (due <= t) dueList.push({ account: a, dueAt: due })
  }
  dueList.sort((x, y) => x.dueAt - y.dueAt)
  return dueList.slice(0, Math.max(0, num(s.maxPerCycle)))
}

// 网关地址：优先 settings，其次环境变量，最后从 NOVADESK_ADDR 取端口，兜底 3425。
export function resolveGatewayBase(settings, env = process.env) {
  const s = normSettings(settings)
  if (s.gatewayBase) return String(s.gatewayBase).replace(/\/+$/, '')
  if (env.ALLKIT_GATEWAY_BASE) return String(env.ALLKIT_GATEWAY_BASE).replace(/\/+$/, '')
  const addr = String(env.NOVADESK_ADDR || '')
  const m = addr.match(/:(\d+)\s*$/)
  const port = m ? m[1] : '3425'
  return `http://127.0.0.1:${port}`
}

// 选一个用来保活的最小模型：设置覆盖 > 内置首选 > 运行时从 /v1/models 里挑同前缀第一个。
export async function pickModel(provider, settings, base, fetchImpl) {
  const s = normSettings(settings)
  const override = s.modelOverrides?.[provider]
  if (override) return override
  if (PREFERRED_MODEL[provider]) return PREFERRED_MODEL[provider]
  try {
    const resp = await fetchImpl(`${base}/v1/models`, { method: 'GET' })
    if (!resp?.ok) return ''
    const body = await resp.json()
    const list = (body?.data ?? body?.models ?? []).map((m) => (typeof m === 'string' ? m : m?.id)).filter(Boolean)
    return list.find((id) => String(id).startsWith(`${provider}/`)) ?? ''
  } catch {
    return ''
  }
}

// 上游错误里可能带请求细节（Authorization 头、refresh/access 参数、API key）。
// 这些文本要进页面给用户看，先把这类片段抹掉，只留人能读懂的部分。
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/\b(sk-[A-Za-z0-9_-]{6,})/g, 'sk-***')
    .replace(/\b((?:refresh|access|id)?_?token|refresh|access)(\s*[=:]\s*)("?)[^\s",}&]+/gi, '$1$2$3***')
    .replace(/\b(api[_-]?key|secret|authorization)(\s*[=:]\s*)("?)[^\s",}&]+/gi, '$1$2$3***')
}

// 发一次最小请求。只发 1 个 token，模型取该 provider 最省的那个。
// 返回结构统一给上层记账：ok / status / signIn（X-NovaDesk-Sign-In 头）/ outcome / error。
export async function probeOnce({ base, model, fetchImpl, timeoutMs = 20_000, ua, account } = {}) {
  if (!model) return { ok: false, status: 0, signIn: '', outcome: 'skipped', error: 'no model' }
  const doFetch = fetchImpl ?? globalThis.fetch
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const resp = await doFetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        // 戴上该 provider 官方客户端的 UA，保证与真实流量同指纹。
        'User-Agent': ua || 'Mozilla/5.0',
        // 钉住目标账号：novadesk 网关认这个头（X-NovaDesk-Account）。不带的话它会在
        // 该 provider 的所有账号里挑一个服务，保活就打偏了 —— 被保活的是这个账号，
        // 实际续到的却是另一个。
        // account 是账号标识（novadesk 账号的 user 名），不是令牌；非 ASCII 必须百分号
        // 编码，HTTP 头只接受 latin-1（novadesk 侧按同样规则解码）。
        ...(account ? { 'X-NovaDesk-Account': encodeURIComponent(String(account)) } : {}),
      },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
      signal: ctrl?.signal,
    })
    const signIn = String(resp?.headers?.get?.('x-novadesk-sign-in') ?? '')
    let preview = ''
    try {
      const text = await resp.text()
      preview = String(text).slice(0, 200)
    } catch {}
    const ok = Boolean(resp?.ok)
    // HTTP 非 2xx 时原来只把原因留在 preview 里，error 是空串，
    // 上层记状态就只存下一个空错误，页面自然什么都看不到。这里把原因并进 error。
    const detail = ok ? '' : redactSecrets(preview || `HTTP ${Number(resp?.status) || 0}`)
    // 账号在休息期（novadesk 会对休息中的账号回 429 并说明休息到什么时候）不是失败：
    // 这个账号没到点，探针打过去只是被告知「还早」。记成 failed 会让页面把它算进
    // 「要处理」，用户白操心。
    const resting = !ok && Number(resp?.status) === 429 && /rests until/i.test(preview)
    const outcome = ok ? (signIn || 'ok') : resting ? 'resting' : 'failed'
    return { ok, status: Number(resp?.status) || 0, signIn, outcome, preview, error: detail }
  } catch (e) {
    return { ok: false, status: 0, signIn: '', outcome: 'failed', error: redactSecrets(String(e?.message ?? e)) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function readKeepaliveState(file = KEEPALIVE_STATE) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return { settings: normSettings(data?.settings), byAccount: data?.byAccount ?? {}, events: Array.isArray(data?.events) ? data.events : [], lastPendingAt: num(data?.lastPendingAt), lastToggleAt: num(data?.lastToggleAt) }
  } catch {
    return { settings: normSettings({}), byAccount: {}, events: [], lastPendingAt: 0 }
  }
}

export function writeKeepaliveState(state, file = KEEPALIVE_STATE) {
  const out = {
    settings: normSettings(state?.settings),
    byAccount: state?.byAccount ?? {},
    events: Array.isArray(state?.events) ? state.events.slice(-50) : [],
    lastPendingAt: num(state?.lastPendingAt),
    lastToggleAt: num(state?.lastToggleAt),
    updatedAt: Date.now(),
  }
  try {
    mkdirSync(dirname(file), { recursive: true })
    atomicJson(file, out)
  } catch {
    // 写状态失败不应该让保活循环崩掉；错误由上层日志体现。
  }
  return out
}

// 读某个账号的「令牌指纹」：只取能证明令牌换没换的字段，不把令牌本身带出去。
// 读不到（文件不存在 / 账号被删）返回 null，调用方据此放弃 store 对比。
export function authFingerprint(file, key) {
  try {
    const { store } = readAuth(file)
    const raw = store?.[key]
    const a = raw?.auth ?? raw
    if (!a) return null
    return {
      access: String(a.access ?? ''),
      refresh: String(a.refresh ?? ''),
      expires: num(a.expires),
    }
  } catch {
    return null
  }
}

// 判断「这次探测是否真的续上了期」。
//
// 为什么不能只看 X-NovaDesk-Sign-In 响应头：novadesk 走 auth.refresh 提前续期时，
// 插件是在请求发出前就把新令牌写回 store 的，那条路径上响应头是空的
// （宿主只在 401 时补这个头）。真续了却记成 ok，会让续期统计永远是 0。
// 所以这里用 store 前后对比作为主判据：令牌内容变了，或到期时间被推后，都算续上。
export function isRenewal(before, after) {
  if (!before || !after) return false
  if (before.access && after.access && before.access !== after.access) return true
  if (before.refresh && after.refresh && before.refresh !== after.refresh) return true
  return num(after.expires) > num(before.expires)
}

// 判断一次失败是不是「鉴权类」：鉴权类重试没有意义（令牌本身就不可用了），
// 只会白打请求、刷日志，还可能触发上游风控。这类要直接标「需重登」并停手。
export function isAuthFailure(status, error) {
  const code = Number(status)
  if (code === 401 || code === 403) return true
  return /(revoked|invalid_grant|authentication|unauthorized)/i.test(String(error ?? ''))
}

// 一次探测之后「下次什么时候再来」的纯函数。把正常到期排期(nextDueAt)与失败后的重试/退避分开写：
// - 成功 / 休息期(resting) / 跳过(skipped)：按账号到期正常排，失败计数清零；
// - 鉴权类失败：标 needsRelogin，park 到 unknownIntervalMs（不再频频重试死号）；
// - 其它失败（网络抖动 / 上游 5xx / 额度）：短间隔 retryMs 重试，连续 6 次后退避到 unknownIntervalMs。
export function scheduleAfterAttempt({ ok, outcome, status, error, consecutiveFail, settings, now, account } = {}) {
  const s = normSettings(settings)
  const t = Number(now) || Date.now()
  const cf = num(consecutiveFail)
  if (ok || outcome === 'resting' || outcome === 'skipped') {
    return { nextDueAt: nextDueAt(account, s, t, t), consecutiveFail: 0, needsRelogin: false }
  }
  if (isAuthFailure(status, error)) {
    return { nextDueAt: t + num(s.unknownIntervalMs), consecutiveFail: cf + 1, needsRelogin: true }
  }
  const next = cf + 1
  if (next >= 6) return { nextDueAt: t + num(s.unknownIntervalMs), consecutiveFail: next, needsRelogin: false }
  return { nextDueAt: t + num(s.retryMs), consecutiveFail: next, needsRelogin: false }
}

// 单步保活：按计划发请求，更新每个账号的 lastAttemptAt / outcome / renewals / nextDueAt。
// 所有外部依赖都可注入（fetchImpl / modelFor / now / authFile），便于单测。
export async function runOnce({ accounts, settings, state, now, fetchImpl, modelFor, base, file, authFile } = {}) {
  const t = Number(now) || Date.now()
  const st = state ?? readKeepaliveState(file)
  const s = normSettings({ ...st.settings, ...(settings ?? {}) })
  if (!s.enabled) return { ran: false, disabled: true, attempted: [] }
  const gbase = base ?? resolveGatewayBase(s)
  const doFetch = fetchImpl ?? globalThis.fetch

  const plan = planDue(accounts, st, s, t)
  const attempted = []
  let renewed = 0
  const authPath = authFile ?? AUTH_FILE
  for (const { account } of plan) {
    const model = modelFor ? modelFor(account.provider) : await pickModel(account.provider, s, gbase, doFetch)
    // 探测前先记下账号的令牌指纹，等会儿用 store 前后对比判定有没有真续期。
    const before = authFingerprint(authPath, account.key)
    const r = await probeOnce({ base: gbase, model, fetchImpl: doFetch, ua: uaFor(account.provider, s), account: account.accountId })
    const after = authFingerprint(authPath, account.key)
    const prev = st.byAccount[account.key] ?? {}
    // 三个判据任一成立都算续上：响应头明说 renewed、store 里令牌换了、到期时间被推后。
    const renewedByStore = isRenewal(before, after)
    const isRenewed = r.outcome === 'renewed' || renewedByStore
    if (isRenewed) renewed += 1
    // 续上后账号的真实到期时间变了，下一轮必须按新的到期算，否则还会按旧时间提前发。
    const effective = renewedByStore && after?.expires ? { ...account, expires: after.expires } : account
    const outcome = isRenewed ? 'renewed' : r.outcome
    // 失败/成功怎么排下一轮交给 scheduleAfterAttempt：失败有限重试、鉴权死号标需重登并停手。
    const sched = scheduleAfterAttempt({
      ok: outcome === 'renewed' || outcome === 'ok',
      outcome,
      status: r.status,
      error: r.error,
      consecutiveFail: num(prev.consecutiveFail),
      settings: s,
      now: t,
      account: effective,
    })
    st.byAccount[account.key] = {
      provider: account.provider,
      accountId: account.accountId ?? '',
      lastAttemptAt: t,
      lastOutcome: outcome,
      lastSignIn: r.signIn || '',
      lastError: r.error ?? '',
      attempts: num(prev.attempts) + 1,
      renewals: num(prev.renewals) + (isRenewed ? 1 : 0),
      consecutiveFail: sched.consecutiveFail,
      needsRelogin: sched.needsRelogin,
      nextDueAt: sched.nextDueAt,
    }
    attempted.push({ key: account.key, provider: account.provider, outcome: st.byAccount[account.key].lastOutcome, model })
  }
  st.settings = s
  if (attempted.length) st.events.push({ at: t, attempted })
  writeKeepaliveState(st, file)
  return { ran: plan.length > 0, attempted, renewed }
}

// 从 plugin-auth.json 读出可保活的账号（provider 级；账号键保留 store 键）。
// 只取有 access/refresh 的 provider，避免把不相关 provider 卷进来。
const KEEPALIVE_PROVIDERS = ['workbuddy', 'workbuddy-ai', 'codebuddy', 'codebuddy-cn', 'minimax-code', 'trae-cn', 'trae-global', 'qoder-cn']
export function listKeepaliveAccounts(file = AUTH_FILE) {
  const { store } = readAuth(file)
  const out = []
  for (const p of KEEPALIVE_PROVIDERS) {
    for (const { key, auth } of accountsOf(store, p)) {
      out.push({
        key,
        provider: p,
        accountId: String(auth?.accountId ?? auth?.uid ?? ''),
        expires: num(auth?.expires),
        refreshExpiresAt: num(auth?.refreshExpiresAt),
      })
    }
  }
  return out
}

// 定时/手动一步：读状态 → 处理手动触发（options.pendingProviderKeepalive）→ runOnce。
// options.pendingProviderKeepalive = { at, all?, provider?, account? }；用 at 去重，避免重复执行。
export async function keepaliveTick({ now, fetchImpl, options, file, accounts } = {}) {
  const t = Number(now) || Date.now()
  const st = readKeepaliveState(file)
  const s = normSettings(st.settings)
  // 开关：页面写 options.pendingKeepaliveToggle={at,enabled}，用 at 去重。
  const pTog = options?.pendingKeepaliveToggle
  const tAt = num(pTog?.at)
  if (tAt && tAt !== num(st.lastToggleAt)) {
    s.enabled = Boolean(pTog.enabled)
    st.settings = s
    st.lastToggleAt = tAt
    writeKeepaliveState(st, file)
  }
  if (!s.enabled) return { skipped: 'disabled' }

  let accs = accounts ?? listKeepaliveAccounts(AUTH_FILE)
  const pend = options?.pendingProviderKeepalive
  const pAt = num(pend?.at)
  if (pAt && pAt !== num(st.lastPendingAt)) {
    const sel = accs.filter(
      (a) => pend.all || (pend.provider && a.provider === pend.provider) || (pend.account && a.key === pend.account),
    )
    // 手动触发：把这些账号的 nextDueAt 调到过去，让这一轮必定执行。
    for (const a of sel) st.byAccount[a.key] = { ...(st.byAccount[a.key] ?? {}), nextDueAt: t - 1 }
    st.lastPendingAt = pAt
    accs = sel
  }
  return runOnce({ accounts: accs, settings: s, state: st, now: t, fetchImpl, file })
}

// 给页面快照用：逐账号的保活结果（不含令牌）。
// 体检红点靠它判断「哪个账号保活失败了」，provider 级汇总看不出具体是谁。
export function keepaliveAccountsSummary(state = readKeepaliveState()) {
  const out = []
  for (const [key, v] of Object.entries(state.byAccount ?? {})) {
    out.push({
      key,
      provider: v.provider ?? 'unknown',
      lastOutcome: String(v.lastOutcome ?? ''),
      lastError: String(v.lastError ?? ''),
      renewals: num(v.renewals),
      attempts: num(v.attempts),
      lastAttemptAt: num(v.lastAttemptAt),
      nextDueAt: num(v.nextDueAt),
    })
  }
  return out
}

// 给「未执行过的账号」预算一个下次时间：这些账号在 byAccount 里没有记录，
// 但 planDue/nextDueAt 其实已经把它们排进了计划，只是汇总没体现，页面才会显示「待排期」。
// 账号有记录就用记录的 nextDueAt，没有就按 nextDueAt(account) 现算，取该 provider 最早的一个。
export function providerNextDue(accounts, state, settings, now) {
  const s = normSettings(settings)
  const t = Number(now) || Date.now()
  let min = 0
  for (const a of accounts ?? []) {
    if (!a?.key) continue
    const st = state?.byAccount?.[a.key]
    const due = st?.nextDueAt != null ? num(st.nextDueAt) : nextDueAt(a, s, t, t)
    if (!due) continue
    if (!min || due < min) min = due
  }
  return min
}

// 从账号状态里取一个能给人看的「账号标识」：优先 accountId，其次从错误文本里摘括号内容
// （上游错误常写成 "workbuddy (135****2796) ..."），都拿不到就留空。
function keepaliveAccountLabel(v) {
  if (v?.accountId) return String(v.accountId)
  const m = String(v?.lastError ?? '').match(/\(([^)]+)\)/)
  return m ? m[1] : ''
}

// 给页面快照用：每个 provider 的保活汇总（不含令牌）。
// 计数口径（total/ok/renewed/failed/resting/skipped）取代原来「取最近一次尝试当整家结论」：
// 一个死号不该把同 provider 下 12 个正常账号一起染红。lastOutcome/lastAt/lastError 保留兼容旧快照。
// accounts 可选：传入后对「从未执行但已有账号」的 provider 也预算出 nextAt，页面才不会显示「待排期」。
export function keepaliveSummary(state = readKeepaliveState(), accounts = null) {
  const s = state.settings ?? normSettings({})
  const byProvider = {}
  const fresh = () => ({
    total: 0, ok: 0, renewed: 0, failed: 0, resting: 0, skipped: 0,
    attempts: 0, renewals: 0, lastAt: 0, lastOutcome: '', nextAt: 0,
    lastError: '', lastFailedLabel: '', needsRelogin: false,
  })
  for (const v of Object.values(state.byAccount ?? {})) {
    const p = v.provider ?? 'unknown'
    const cur = byProvider[p] ?? fresh()
    const oc = String(v.lastOutcome ?? '')
    cur.total += 1
    if (oc === 'ok') {
      cur.ok += 1
    } else if (oc === 'renewed') {
      cur.ok += 1
      cur.renewed += 1
    } else if (oc === 'failed') {
      cur.failed += 1
    } else if (oc === 'resting') {
      cur.resting += 1
    } else if (oc === 'skipped') {
      cur.skipped += 1
    }
    cur.attempts += num(v.attempts)
    cur.renewals += num(v.renewals)
    const at = num(v.lastAttemptAt)
    if (at > cur.lastAt) {
      cur.lastAt = at
      cur.lastOutcome = oc
      cur.lastError = String(v.lastError ?? '')
    }
    if (oc === 'failed') {
      if (v.needsRelogin) cur.needsRelogin = true
      // 记录「最近一次失败的那个账号」，供页面点名（比如 135****2796）。
      if (at >= cur._lastFailedAt || cur._lastFailedAt == null) {
        cur._lastFailedAt = at
        cur.lastFailedLabel = keepaliveAccountLabel(v)
      }
    }
    const nd = num(v.nextDueAt)
    if (nd && (!cur.nextAt || nd < cur.nextAt)) cur.nextAt = nd
    byProvider[p] = cur
  }
  // 未执行但已有账号的 provider：补一条只有 nextAt 的记录，页面据此显示具体下次时间。
  if (Array.isArray(accounts)) {
    const byProv = {}
    for (const a of accounts) {
      if (!a?.key) continue
      const p = a.provider ?? 'unknown'
      ;(byProv[p] ??= []).push(a)
    }
    for (const [p, list] of Object.entries(byProv)) {
      const cur = byProvider[p] ?? fresh()
      if (!cur.total) cur.total = list.length
      const budget = providerNextDue(list, state, s, Date.now())
      if (budget && (!cur.nextAt || budget < cur.nextAt)) cur.nextAt = budget
      byProvider[p] = cur
    }
  }
  for (const k of Object.keys(byProvider)) delete byProvider[k]._lastFailedAt
  return { enabled: Boolean(s.enabled), byProvider }
}
