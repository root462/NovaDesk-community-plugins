// 通用 provider 手动签到：Trae CN / Qoder CN。
//
// 只读 novadesk 已登录账号的令牌，打各自官方签到接口；不重造登录、不碰社区插件。
// 结果写 allkit-provider-checkin.json，页面刷新时由 extra-providers.mjs overlay 到账号卡上。
//
// 与 minimax-checkin.mjs 的分工：那个是 MiniMax 专用；这里是「同样结构、不同站点」的
// 通用实现，新增 provider 只要在 RUNNERS 里登记一行。
//
// 作者：sunnychen
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { AUTH_FILE, CONFIG_DIR } from './pools.mjs'
import { readAuth } from './store.mjs'
import { SIGNED_OUTCOMES } from './insights.mjs'

export const PROVIDER_MANUAL_FILE = join(CONFIG_DIR, 'allkit-provider-checkin.json')
// novadesk 原生签到的账本。键是 `<provider>|<账号键>`（如 trae-cn|trae-cn#bfdpol），
// 账号键与 novadesk 的 auth store 一致，所以不需要额外做映射。
export const NATIVE_CHECKIN_FILE = join(CONFIG_DIR, 'plugin-checkin.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 用北京时间切当天，和 extra-providers/plugin-checkin 的口径一致。
function todayKey() {
  const d = new Date(Date.now() + 8 * 3600e3)
  return d.toISOString().slice(0, 10)
}

export function readManualState() {
  try {
    const s = JSON.parse(readFileSync(PROVIDER_MANUAL_FILE, 'utf8'))
    return s && typeof s === 'object' ? s : { at: '', lastAskedAt: 0, byProvider: {} }
  } catch {
    return { at: '', lastAskedAt: 0, byProvider: {} }
  }
}

function writeState(state) {
  mkdirSync(dirname(PROVIDER_MANUAL_FILE), { recursive: true })
  const tmp = `${PROVIDER_MANUAL_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  renameSync(tmp, PROVIDER_MANUAL_FILE)
}

// 统一的一次请求：带超时、尽量解析 JSON，解析失败保留原文供错误回显。
async function callJson(url, { method = 'GET', headers = {}, body, timeoutMs = 20000 } = {}) {
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON，保留 text */
  }
  return { status: res.status, json, text }
}

// novadesk 原生签到当天有没有成功过。
//
// novadesk 自己就给四家开了原生签到（线上 settings.json 的 pluginCheckins 全开），
// 原生当天记下 claimed/done 的账号，手动签到再打一遍接口就是重复劳动，
// 两边的成功判定还会互相覆盖。所以这里只当「补位」的判断依据：
// 原生已经成功的账号不打接口；原生活动没开、失败、或不是今天的，一律照常补位。
export function nativeSignedToday(prefix, key, today = todayKey(), file = NATIVE_CHECKIN_FILE) {
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  const entry = raw?.[`${prefix}|${key}`]
  if (!entry || typeof entry !== 'object') return null
  const outcome = String(entry.outcome ?? '')
  const day = String(entry.day ?? '')
  if (!SIGNED_OUTCOMES.has(outcome)) return null
  if (day && day !== today) return null
  return { day: day || today, outcome, credit: Number(entry.credit) || 0, streak: Number(entry.streak) || 0 }
}

// 从 novadesk 的 auth store 里挑某 provider 前缀的账号（含 '#suffix' 第二账号）。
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

// ============================ Trae CN ============================
// 移植自社区插件 opencode-trae-auth 0.2.62 的已实测流程：status → 视情况 claim → 再读 status。
// 只有再读 status 显示 checked_in 才算成功（和上游测试同口径，避免误报）。
const TRAE = {
  authHost: 'https://api.trae.cn',
  statusPath: '/trae/api/v2/ug/checkin_credits/status',
  claimPath: '/trae/api/v2/ug/checkin_credits/claim',
  brand: 'ASUS TUF Gaming A15 FA507RM_FA507RM',
  appVersion: '0.1.69',
  // ug 头要求的「客户端 UA」；与 claim 用 15 位设备号同源。
  ugUserAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TRAE-SOLO-CN/0.1.69 Chrome/120.0.6099.291 Electron/28.2.10 Safari/537.36',
}

// 真实 15 位数字设备号：deviceId 已是 15 位直接用，否则用 sha256 派生一个稳定的。
export function ugDevice(auth) {
  const id = String(auth?.deviceId ?? '')
  if (/^\d{15}$/.test(id)) return id
  if (!id && !auth?.uid) return id
  const n = BigInt(
    '0x' + createHash('sha256').update(`trae-cn-device\0${id}\0${auth?.uid ?? ''}`).digest('hex').slice(0, 30),
  )
  return String(100000000000000n + (n % 900000000000000n))
}

function ugHeaders(auth) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Cloud-IDE-JWT ${auth.token}`,
    'User-Agent': TRAE.ugUserAgent,
    'x-device-id': auth.deviceId,
    'x-device-brand': TRAE.brand,
    'x-device-type': 'Windows',
    'x-os-version': '10.0.22631',
    'x-app-version': TRAE.appVersion,
    Accept: 'application/json',
  }
}

// 客户端形态兜底（9074 时用一次）：无客户端工具没有真实设备客户端，用 uid 派生稳定值。
function seededBytes(seed, salt, n) {
  const out = []
  for (let i = 0; out.length < n; i++) {
    const c = Buffer.alloc(4)
    c.writeUInt32BE(i)
    out.push(...createHash('sha256').update(`${salt}:${seed}`).update(c).digest())
  }
  return out.slice(0, n)
}
const shapeDevice = (uid) =>
  seededBytes(String(uid), 'devid', 15)
    .map((b) => b % 10)
    .join('')
function shapeMarketUser(uid) {
  const b = seededBytes(String(uid), 'market', 16)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Buffer.from(b).toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
function clientShapeHeaders(auth) {
  const uid = String(auth.uid)
  return {
    Authorization: `Cloud-IDE-JWT ${auth.token}`,
    Accept: '*/*',
    'Accept-Encoding': 'gzip, deflate',
    'Accept-Language': 'zh-CN',
    'Content-Type': 'application/json',
    'User-Agent': 'VSCode 1.107.1 (TRAE SOLO CN)',
    'x-market-client-id': 'VSCode 1.107.1',
    'x-market-user-id': shapeMarketUser(uid),
    'x-user-region': 'CN',
    'x-device-id': shapeDevice(uid),
    'x-lgw-req-sdk-type': '3',
    'package-type': 'stable_cn',
    'x-lscbd-aid': '787976',
    'x-lscbd-platform': 'windows',
    'app-version': '0.1.45',
    'x-tt-trace-id': `00-${randomBytes(8).toString('hex')}-01`,
    'vscode-sessionid': Buffer.from(seededBytes(uid, 'sess', 32)).toString('hex'),
    'x-request-id': randomUUID(),
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'no-cors',
    'sec-fetch-site': 'none',
  }
}

const errOf = (j) => ({ code: j?.code ?? j?.status_code ?? j?.statusCode, message: j?.message ?? j?.msg ?? j?.error_msg ?? '' })
const lapsedCode = (code) => String(code) === '1001'

async function traeStatus(auth) {
  const r = await callJson(TRAE.authHost + TRAE.statusPath, { method: 'POST', headers: ugHeaders(auth), body: { req_source: 1 } })
  let body
  try {
    body = JSON.parse(r.text)
  } catch {
    /* 非 JSON */
  }
  if (r.status === 401) return { outcome: { outcome: 'failed', message: 'Trae 登录已过期，请重新登录' } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { outcome: { outcome: 'failed', message: `Trae 状态页返回异常：${String(r.text).slice(0, 80)}` } }
  }
  const e = errOf(body)
  if (lapsedCode(e.code)) return { outcome: { outcome: 'failed', message: e.message || 'Trae 登录已过期' } }
  if (r.status !== 200 || (e.code && String(e.code) !== '0')) {
    return { outcome: { outcome: 'failed', message: e.message || `HTTP ${r.status}` } }
  }
  return { body }
}

// 单个 Trae 账号签到；返回 { outcome, message?, credit? }
export async function traeCheckinOne(auth) {
  const a = { token: String(auth?.access ?? ''), deviceId: auth?.deviceId, uid: auth?.uid }
  if (!a.token) return { outcome: 'inactive', message: '无有效令牌' }

  const before = await traeStatus(a)
  if (before.outcome) return before.outcome
  const body = before.body
  if (body.checked_in) return { outcome: 'done', ...(Number(body.credits) > 0 ? { credit: Number(body.credits) } : {}) }
  if (body.enable === false) return { outcome: 'inactive', message: '该账号未开启签到' }

  // claim 优先用 15 位真实设备号。
  const primary = { ...a, deviceId: ugDevice(a) }
  let r = await callJson(TRAE.authHost + TRAE.claimPath, { method: 'POST', headers: ugHeaders(primary), body: { req_source: 1 } })
  let answer
  try {
    answer = JSON.parse(r.text)
  } catch {
    answer = undefined
  }
  let ce = errOf(answer)
  let again = ''
  // 9074：ug/客户端头不被接受，用「无客户端工具」的请求再签一次（上游移植同法）。
  if (String(ce.code) === '9074' && a.uid) {
    r = await callJson(TRAE.authHost + TRAE.claimPath, { method: 'POST', headers: clientShapeHeaders(a), body: {} })
    try {
      answer = JSON.parse(r.text)
    } catch {
      answer = undefined
    }
    ce = errOf(answer)
    again = '；已用无客户端请求再签一次'
  }

  if (r.status === 401 || lapsedCode(ce.code)) return { outcome: 'failed', message: ce.message || 'Trae 登录已过期' }
  if (String(ce.code) === '9095') return { outcome: 'ineligible', message: `${ce.message || '该设备今天已签到'}${again}` }
  if (String(ce.code) === '9074') return { outcome: 'ineligible', message: `${ce.message || 'Trae 未接受本次签到'}（9074）${again}` }
  if (r.status !== 200 || (ce.code && String(ce.code) !== '0')) return { outcome: 'failed', message: ce.message || `HTTP ${r.status}` }

  // 关键：以再读 status 的 checked_in 作为成功判据。
  const back = await traeStatus(a)
  if (back.outcome) return { outcome: 'ineligible', message: `${back.outcome.message} — 今日不再重复签到` }
  if (!back.body.checked_in) return { outcome: 'ineligible', message: '领取返回成功，但状态页未显示已签 — 今日不再重复签到' }
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const credit = n(answer?.credits) || n(answer?.extra_credits) || n(back.body.credits)
  return { outcome: 'claimed', ...(credit > 0 ? { credit } : {}) }
}

// ============================ Qoder CN ============================
// 走 openapi.qoder.com.cn 的每日 campaign 领取。设备身份（runtime-info）可选；
// 缺身份/令牌失效时如实回显，不伪造成功。
const QODER = { openapi: 'https://openapi.qoder.com.cn', campaignsPath: '/sash/api/v1/me/campaigns' }

function qoderHeaders(deviceToken) {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${deviceToken}`,
    'Cosy-ClientType': '10',
    'User-Agent': 'Qoder',
  }
}
function atMs(v) {
  if (v == null) return null
  if (typeof v === 'number') return v
  const n = Date.parse(v)
  return Number.isFinite(n) ? n : null
}

// 单个 Qoder 账号领取；返回 { outcome, message?, credit? }
export async function qoderCheckinOne(auth) {
  const token = String(auth?.deviceToken ?? '')
  if (!token) return { outcome: 'inactive', message: '没有 Qoder 设备令牌（需重新登录）' }
  const base = QODER.openapi + QODER.campaignsPath

  const r = await callJson(base, { method: 'GET', headers: qoderHeaders(token) })
  if (r.status === 401 || r.status === 403) return { outcome: 'failed', message: 'Qoder 登录已失效（device token 401），请重新登录' }
  let list
  try {
    list = JSON.parse(r.text)
  } catch {
    list = undefined
  }
  if (r.status !== 200) return { outcome: 'failed', message: `Qoder campaigns HTTP ${r.status}` }
  if (!list || typeof list !== 'object') return { outcome: 'failed', message: 'Qoder campaigns 返回异常' }

  const now = Date.now()
  const active = (c) => (atMs(c.startAt) ?? -Infinity) <= now && now < (atMs(c.endAt) ?? Infinity)
  const campaigns = (Array.isArray(list.campaigns) ? list.campaigns : []).filter((x) => x?.actionType === 'CLAIM_BENEFIT')
  const target = campaigns.find((x) => x.claimStatus === 'CLAIMABLE')
  if (!target) {
    const done = campaigns.find((x) => x.claimStatus === 'CLAIMED' && active(x))
    if (done) {
      const amt = Number(done.benefit?.amount)
      return { outcome: 'done', ...(Number.isFinite(amt) && amt > 0 ? { credit: amt } : {}) }
    }
    return {
      outcome: 'ineligible',
      message: '今日暂无每日积分活动；Qoder 按设备发放，装上 Qoder CN 客户端 / CLI 后可能才会出现',
    }
  }

  const claimUrl = `${base.replace(/\/$/, '')}/${encodeURIComponent(target.campaignId)}/claim`
  const cr = await callJson(claimUrl, { method: 'POST', headers: qoderHeaders(token), body: {} })
  if (cr.status === 401 || cr.status === 403) return { outcome: 'failed', message: 'Qoder 登录已失效，请重新登录' }
  let claim
  try {
    claim = JSON.parse(cr.text)
  } catch {
    claim = undefined
  }
  if (cr.status !== 200) return { outcome: 'failed', message: `Qoder claim HTTP ${cr.status}` }
  const said = claim?.status ?? claim?.data?.status
  if (said === 'CLAIMED') {
    const amt = Number(claim?.benefit?.amount ?? claim?.data?.benefit?.amount ?? target.benefit?.amount)
    return { outcome: 'claimed', ...(Number.isFinite(amt) && amt > 0 ? { credit: amt } : {}) }
  }
  return { outcome: 'failed', message: `Qoder claim 返回：${said || '未知结果'}` }
}

// ============================ 调度 ============================
const RUNNERS = {
  'trae-cn': { prefix: 'trae-cn', label: 'Trae CN', fn: traeCheckinOne },
  'qoder-cn': { prefix: 'qoder-cn', label: 'Qoder CN', fn: qoderCheckinOne },
}

export function providerManualSupported(providerId) {
  return Boolean(RUNNERS[providerId])
}

// 给某 provider 的全部（或指定一个）账号签到，把 claimed/done 结果记进状态文件。
export async function runProviderCheckin(providerId, filter = {}) {
  const conf = RUNNERS[providerId]
  if (!conf) return { ok: false, error: `不支持手动签到的 provider：${providerId}` }
  const list = accountsFor(conf.prefix).filter((e) => !filter.key || e.key === filter.key)
  if (!list.length) return { ok: false, error: '没有账号' }

  const results = []
  const today = todayKey()
  for (const e of list) {
    // 补位判定：novadesk 原生今天已经签成功过，就不打接口。
    // 这样点「全部签到」不会给同一个账号发两次请求，两边的记录也不会打架。
    const nat = nativeSignedToday(conf.prefix, e.key, today)
    if (nat) {
      results.push({
        key: e.key,
        accountId: e.auth?.accountId || e.auth?.uid || e.key,
        outcome: 'done',
        message: 'novadesk 今天已签到',
        source: 'novadesk',
        credit: nat.credit,
        streak: nat.streak,
      })
      continue
    }
    let rr
    try {
      rr = await conf.fn(e.auth)
    } catch (err) {
      rr = { outcome: 'failed', message: String(err?.message ?? err).slice(0, 160) }
    }
    results.push({ key: e.key, accountId: e.auth?.accountId || e.auth?.uid || e.key, ...rr })
    await sleep(400)
  }

  const state = readManualState()
  state.byProvider ??= {}
  const prov = (state.byProvider[providerId] ??= {})
  for (const r of results) {
    // 原生补位的结果不写进手动文件：那个文件只记「本插件真打过接口拿到的东西」，
    // 混进原生记录会让以后分不清这条是原生签的还是手动签的。
    if (r.source === 'novadesk') continue
    if (r.outcome === 'claimed' || r.outcome === 'done') {
      prov[r.key] = { day: today, outcome: r.outcome, credit: r.credit || 0, streak: r.streak || 0 }
    }
  }
  state.at = new Date().toISOString()
  writeState(state)
  return { ok: true, results }
}

// 消费页面写入的 pendingProviderCheckin（{at, provider, key?}），同一请求只跑一次。
// 独立键而不是复用 pendingCheckin：pendingCheckin 是 WorkBuddy 每日签到的键，
// 两个消费方读同一个时间戳会互相触发——点 Trae 签到会顺带把 WorkBuddy 全量签一遍。
export async function consumePendingProviderCheckin(options = {}) {
  const asked = Number(options?.pendingProviderCheckin?.at) || 0
  const state = readManualState()
  if (!asked || asked <= (Number(state.lastAskedAt) || 0)) return { skipped: 'no-request' }
  state.lastAskedAt = asked
  writeState(state)
  const providerId = String(options?.pendingProviderCheckin?.provider || '')
  const res = await runProviderCheckin(providerId, { key: options?.pendingProviderCheckin?.key || '' })
  return { pending: asked, provider: providerId, ...res }
}

// 给单测用；不是插件函数。
export const _internal = { traeCheckinOne, qoderCheckinOne, ugDevice, shapeMarketUser, shapeDevice }
