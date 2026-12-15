// MiniMax Code 手动签到：拿账号已有 access 打官方 signin/status 与 signin/claim，
// 结果写 allkit-minimax-checkin.json，页面刷新时 overlay 到快照。
// 不重造登录；不替代 novadesk 原生每日签到。
//
// 作者：sunnychen
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import { AUTH_FILE } from './pools.mjs'
import { readAuth } from './store.mjs'
import { MM_MANUAL_FILE, todayKey } from './minimax.mjs'
import { nativeSignedToday } from './provider-checkin.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function readState() {
  try {
    return JSON.parse(readFileSync(MM_MANUAL_FILE, 'utf8'))
  } catch {
    return { at: '', lastAskedAt: 0, byKey: {} }
  }
}
function writeState(s) {
  mkdirSync(dirname(MM_MANUAL_FILE), { recursive: true })
  const tmp = `${MM_MANUAL_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8')
  renameSync(tmp, MM_MANUAL_FILE)
}

async function callJson(url, { method = 'GET', headers = {}, body } = {}, timeoutMs = 15000) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return { status: res.status, json, text }
}

function saidOf(r) {
  return r?.json?.base_resp?.status_msg || r?.json?.status_msg || r?.json?.msg || r?.json?.message || (r?.text ? String(r.text).slice(0, 160) : '') || `HTTP ${r?.status ?? 0}`
}

async function checkinOne(auth) {
  const access = String(auth?.access ?? '')
  if (!access) return { outcome: 'inactive', message: '无有效令牌' }
  const base = 'https://agent.minimax.cn/minimax-cloud/api/v1/signin'
  const tz = 'Asia/Shanghai'
  const headers = { Authorization: `Bearer ${access}`, Accept: 'application/json', 'Content-Type': 'application/json' }
  let r
  try {
    r = await callJson(`${base}/status?timezone_id=${tz}`, { headers })
    if (r.status === 401 || r.status === 403) return { outcome: 'failed', message: '登录被拒绝，请重新登录' }
    r = await callJson(`${base}/claim?timezone_id=${tz}`, { method: 'POST', headers, body: {} })
  } catch (e) {
    return { outcome: 'failed', message: String(e?.message ?? e).slice(0, 160) }
  }
  const said = saidOf(r)
  const code = r?.json?.base_resp?.status_code ?? r?.json?.code
  if (r.status === 200 && (code === 0 || code === '0' || r?.json?.data)) {
    const credit = Number(r?.json?.data?.credit ?? r?.json?.data?.points ?? 0) || 0
    return { outcome: 'claimed', credit, message: said || '签到成功' }
  }
  if (/已签到|已领取|already|重复/i.test(said)) return { outcome: 'done', message: said }
  if (/验证码|captcha/i.test(said)) return { outcome: 'captcha', message: said }
  if (/未开通|无[^，。]{0,4}活动|not\s*eligible|ineligible/i.test(said)) return { outcome: 'ineligible', message: said }
  return { outcome: 'failed', message: said || `HTTP ${r.status}` }
}

function accounts() {
  let store = {}
  try {
    ;({ store } = readAuth(AUTH_FILE))
  } catch {
    store = {}
  }
  return Object.entries(store)
    .filter(([k]) => String(k).startsWith('minimax-code'))
    .map(([key, v]) => ({ key, auth: v?.auth ?? v }))
}

/**
 * 手动签到一个或全部 MiniMax 账号。
 * @param {{ key?: string }} filter
 */
export async function runMinimaxCheckin(filter = {}) {
  const list = accounts().filter((e) => !filter.key || e.key === filter.key)
  if (!list.length) return { ok: false, error: '没有 MiniMax Code 账号' }
  const results = []
  const today = todayKey()
  for (const e of list) {
    // 与 Trae / Qoder 同一条规则：novadesk 原生今天签成功过就不打接口。
    const nat = nativeSignedToday('minimax-code', e.key, today)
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
    let r
    try {
      r = await checkinOne(e.auth)
    } catch (err) {
      r = { outcome: 'failed', message: String(err?.message ?? err).slice(0, 160) }
    }
    results.push({ key: e.key, accountId: e.auth?.accountId || e.auth?.uid || e.key, ...r })
    await sleep(300)
  }
  const state = readState()
  for (const r of results) {
    // 原生补位的结果不写进手动文件，理由同 provider-checkin.mjs：
    // 手动文件只记「本插件真打过接口」的结果。
    if (r.source === 'novadesk') continue
    if (r.outcome === 'claimed' || r.outcome === 'done') {
      state.byKey[r.key] = { day: today, outcome: r.outcome, credit: r.credit || 0, streak: r.streak || 0 }
    }
  }
  state.at = new Date().toISOString()
  writeState(state)
  return { ok: true, results }
}

/** 页面按钮：options.pendingMinimaxCheckin = { at, key? } */
export async function consumePendingMinimaxCheckin(options = {}) {
  const asked = Number(options?.pendingMinimaxCheckin?.at) || 0
  const state = readState()
  if (!asked || asked <= (Number(state.lastAskedAt) || 0)) return { skipped: 'no-request' }
  state.lastAskedAt = asked
  writeState(state)
  const res = await runMinimaxCheckin({ key: options?.pendingMinimaxCheckin?.key || '' })
  return { pending: asked, ...res }
}
