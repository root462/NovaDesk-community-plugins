// 账号保活核心模块的单测：不联网、不写真实配置目录，全部用临时文件和注入的 fetch。
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  earliestExpiryAt,
  jitterMs,
  nextDueAt,
  isDue,
  planDue,
  resolveGatewayBase,
  pickModel,
  probeOnce,
  runOnce,
  readKeepaliveState,
  writeKeepaliveState,
  keepaliveSummary,
  providerNextDue,
  uaFor,
  DEFAULT_USER_AGENTS,
  DEFAULT_SETTINGS,
  listKeepaliveAccounts,
  keepaliveTick,
  authFingerprint,
  isRenewal,
} from '../lib/provider-keepalive.mjs'
const MIN = 60_000
const HOUR = 3_600_000

function tmpFile() {
  const dir = mkdtempSync(join(tmpdir(), 'allkit-ka-'))
  return { dir, file: join(dir, 'state.json') }
}

test('earliestExpiryAt 取 access 与 refresh 中较小且非零的那个', () => {
  assert.equal(earliestExpiryAt({ expires: 1000, refreshExpiresAt: 500 }), 500)
  assert.equal(earliestExpiryAt({ expires: 1000, refreshExpiresAt: 0 }), 1000)
  assert.equal(earliestExpiryAt({ expires: 0, refreshExpiresAt: 0 }), null)
  assert.equal(earliestExpiryAt({}), null)
})

test('jitterMs 稳定且在 ±span 内', () => {
  const a = jitterMs('trae-cn#1', 12345, 600)
  const b = jitterMs('trae-cn#1', 12345, 600)
  assert.equal(a, b)
  assert.ok(a >= -600_000 && a <= 600_000)
  const c = jitterMs('qoder-cn#2', 12345, 600)
  assert.ok(c >= -600_000 && c <= 600_000)
  assert.equal(jitterMs('x', 1, 0), 0)
})

test('nextDueAt 已知到期：排到 expiry-lead-safety 附近且早于到期', () => {
  const now = 1_000_000_000_000
  const acc = { key: 'trae-cn#a', provider: 'trae-cn', expires: now + 5 * HOUR }
  const due = nextDueAt(acc, { jitterSec: 0 }, now, now)
  assert.equal(due, now + 5 * HOUR - 11 * MIN)
  assert.ok(due < acc.expires)
})

test('nextDueAt 未知到期：走 unknownInterval 兜底', () => {
  const now = 1_000_000_000_000
  const due = nextDueAt({ key: 'x', provider: 'y' }, { jitterSec: 0 }, now, now)
  assert.equal(due, now + DEFAULT_SETTINGS.unknownIntervalMs)
})

test('nextDueAt 已过点：改为 retry 之后，避免紧循环', () => {
  const now = 1_000_000_000_000
  const acc = { key: 'qoder-cn#a', provider: 'qoder-cn', expires: now + 60_000 }
  const due = nextDueAt(acc, { jitterSec: 0 }, now, now)
  assert.equal(due, now + DEFAULT_SETTINGS.retryMs)
})

test('isDue 依据状态里的 nextDueAt', () => {
  const now = 1_000_000_000_000
  const acc = { key: 'k', provider: 'trae-cn', expires: now + HOUR }
  assert.equal(isDue(acc, { byAccount: { k: { nextDueAt: now - 1 } } }, {}, now), true)
  assert.equal(isDue(acc, { byAccount: { k: { nextDueAt: now + MIN } } }, {}, now), false)
})

test('planDue 按紧急度排序并受 maxPerCycle 限制', () => {
  const now = 1_000_000_000_000
  const accounts = [
    { key: 'a', provider: 'trae-cn', expires: now + 3 * HOUR },
    { key: 'b', provider: 'trae-cn', expires: now + 1 * HOUR },
    { key: 'c', provider: 'trae-cn', expires: now + 2 * HOUR },
  ]
  const state = { byAccount: { a: { nextDueAt: now - 10 }, b: { nextDueAt: now - 20 }, c: { nextDueAt: now - 5 } } }
  const plan = planDue(accounts, state, { maxPerCycle: 2 }, now)
  assert.equal(plan.length, 2)
  assert.deepEqual(plan.map((p) => p.account.key), ['b', 'a'])
})

test('resolveGatewayBase 默认 3425，NOVADESK_ADDR 可解析端口，settings 优先', () => {
  assert.equal(resolveGatewayBase({}, {}), 'http://127.0.0.1:3425')
  assert.equal(resolveGatewayBase({}, { NOVADESK_ADDR: '[::]:3456' }), 'http://127.0.0.1:3456')
  assert.equal(resolveGatewayBase({ gatewayBase: 'http://gw:9000/' }, {}), 'http://gw:9000')
})

test('pickModel 覆盖 > 首选 > 运行时 models 列表', async () => {
  assert.equal(await pickModel('workbuddy', {}, '', async () => ({})), 'workbuddy/hy4flash-free')
  assert.equal(await pickModel('trae-cn', { modelOverrides: { 'trae-cn': 'trae-cn/x' } }, '', async () => ({})), 'trae-cn/x')
  const fetchToList = async () => ({ ok: true, json: async () => ({ data: [{ id: 'misc/a' }, { id: 'other/b' }] }) })
  assert.equal(await pickModel('other', {}, 'http://x', fetchToList), 'other/b')
})

test('probeOnce 无模型直接 skipped', async () => {
  const r = await probeOnce({ base: 'http://x', model: '' })
  assert.equal(r.outcome, 'skipped')
  assert.equal(r.ok, false)
})

test('probeOnce 命中 renewed 头', async () => {
  const fetchStub = async () => ({
    ok: true,
    status: 200,
    headers: { get: (k) => (k === 'x-novadesk-sign-in' ? 'renewed' : null) },
    text: async () => '{"ok":true}',
  })
  const r = await probeOnce({ base: 'http://x', model: 'workbuddy/hy4flash-free', fetchImpl: fetchStub })
  assert.equal(r.ok, true)
  assert.equal(r.outcome, 'renewed')
  assert.equal(r.signIn, 'renewed')
})

test('runOnce 关闭时不动', async () => {
  const { dir, file } = tmpFile()
  try {
    const r = await runOnce({ accounts: [], settings: { enabled: false }, now: Date.now(), file })
    assert.equal(r.ran, false)
    assert.equal(r.disabled, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runOnce 续上：状态写入 renewed，attempts+1，nextDueAt 前移', async () => {
  const { dir, file } = tmpFile()
  try {
    const now = 1_000_000_000_000
    const accounts = [{ key: 'trae-cn#a', provider: 'trae-cn', accountId: 'a', expires: now + 5 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { 'trae-cn#a': { nextDueAt: now - 1 } }, events: [] }
    const fetchStub = async () => ({ ok: true, status: 200, headers: { get: () => 'renewed' }, text: async () => '{}' })
    const r = await runOnce({ accounts, settings: { enabled: true, jitterSec: 0 }, state, now, fetchImpl: fetchStub, modelFor: () => 'trae-cn/glm-5.3-flash', base: 'http://x', file })
    assert.equal(r.ran, true)
    assert.equal(r.renewed, 1)
    const reloaded = readKeepaliveState(file)
    assert.equal(reloaded.byAccount['trae-cn#a'].renewals, 1)
    assert.equal(reloaded.byAccount['trae-cn#a'].lastOutcome, 'renewed')
    assert.equal(reloaded.byAccount['trae-cn#a'].attempts, 1)
    assert.ok(reloaded.byAccount['trae-cn#a'].nextDueAt > now)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runOnce 失败：记 failed + 错误，不抛', async () => {
  const { dir, file } = tmpFile()
  try {
    const now = 1_000_000_000_000
    const accounts = [{ key: 'k', provider: 'qoder-cn', expires: now + 2 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { k: { nextDueAt: now - 1 } }, events: [] }
    const fetchStub = async () => ({ ok: false, status: 500, headers: { get: () => null }, text: async () => 'boom' })
    const r = await runOnce({ accounts, settings: { enabled: true, jitterSec: 0 }, state, now, fetchImpl: fetchStub, modelFor: () => 'qoder-cn/qfmodel', base: 'http://x', file })
    assert.equal(r.renewed, 0)
    assert.equal(r.attempted[0].outcome, 'failed')
    const reloaded = readKeepaliveState(file)
    assert.equal(reloaded.byAccount.k.lastOutcome, 'failed')
    assert.equal(reloaded.byAccount.k.renewals, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('keepaliveSummary 按 provider 聚合', () => {
  const state = {
    settings: { enabled: true },
    byAccount: {
      a: { provider: 'trae-cn', attempts: 2, renewals: 1, lastAttemptAt: 10, lastOutcome: 'renewed' },
      b: { provider: 'trae-cn', attempts: 1, renewals: 0, lastAttemptAt: 20, lastOutcome: 'ok' },
      c: { provider: 'qoder-cn', attempts: 1, renewals: 0, lastAttemptAt: 5, lastOutcome: 'failed' },
    },
  }
  const s = keepaliveSummary(state)
  assert.equal(s.enabled, true)
  assert.equal(s.byProvider['trae-cn'].attempts, 3)
  assert.equal(s.byProvider['trae-cn'].renewals, 1)
  assert.equal(s.byProvider['trae-cn'].lastAt, 20)
  assert.equal(s.byProvider['qoder-cn'].lastOutcome, 'failed')
})

test('write/read 状态往返（含事件上限）', () => {
  const { dir, file } = tmpFile()
  try {
    const events = Array.from({ length: 80 }, (_, i) => ({ at: i }))
    const out = writeKeepaliveState({ settings: { enabled: true }, byAccount: { k: { provider: 'trae-cn' } }, events }, file)
    assert.equal(out.events.length, 50)
    const back = readKeepaliveState(file)
    assert.equal(back.settings.enabled, true)
    assert.equal(back.byAccount.k.provider, 'trae-cn')
    assert.equal(back.events.length, 50)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('uaFor 取各家客户端 UA，可被设置覆盖', () => {
  assert.equal(uaFor('workbuddy', {}), 'WorkBuddy/5.9.3')
  assert.equal(uaFor('minimax-code', {}), DEFAULT_USER_AGENTS['minimax-code'])
  assert.equal(uaFor('trae-cn', {}), 'VSCode 1.107.1 (TRAE SOLO CN)')
  assert.equal(uaFor('qoder-cn', {}), 'Qoder')
  assert.equal(uaFor('trae-cn', { userAgents: { 'trae-cn': 'X/1' } }), 'X/1')
  assert.equal(uaFor('unknown-provider', {}), 'Mozilla/5.0')
})

test('authFingerprint 只取令牌指纹，读不到返回 null', () => {
  const { dir } = tmpFile()
  const authFile = join(dir, 'plugin-auth.json')
  writeFileSync(authFile, JSON.stringify({ accounts: { 'qoder-cn': { auth: { access: 'acc1', refresh: 'ref1', expires: 1000 } } } }))
  try {
    const fp = authFingerprint(authFile, 'qoder-cn')
    assert.equal(fp.access, 'acc1')
    assert.equal(fp.refresh, 'ref1')
    assert.equal(fp.expires, 1000)
    assert.equal(authFingerprint(authFile, 'nope'), null)
    assert.equal(authFingerprint(join(dir, 'missing.json'), 'qoder-cn'), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('isRenewal：令牌内容变了或到期被推后都算续上', () => {
  const base = { access: 'a', refresh: 'r', expires: 1000 }
  assert.equal(isRenewal(base, { ...base }), false)
  assert.equal(isRenewal(base, { ...base, access: 'a2' }), true)
  assert.equal(isRenewal(base, { ...base, refresh: 'r2' }), true)
  assert.equal(isRenewal(base, { ...base, expires: 2000 }), true)
  assert.equal(isRenewal(base, { ...base, expires: 500 }), false)
  assert.equal(isRenewal(null, base), false)
  assert.equal(isRenewal(base, null), false)
})

test('runOnce 无响应头但 store 里令牌换了：仍记 renewed，并按新到期排下一轮', async () => {
  const { dir, file } = tmpFile()
  const authFile = join(dir, 'plugin-auth.json')
  const now = 1_000_000_000_000
  writeFileSync(authFile, JSON.stringify({ accounts: { 'qoder-cn': { auth: { access: 'acc-old', refresh: 'ref-old', expires: now + 2 * MIN } } } }))
  try {
    const accounts = [{ key: 'qoder-cn', provider: 'qoder-cn', accountId: 'q1', expires: now + 2 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { 'qoder-cn': { nextDueAt: now - 1 } }, events: [] }
    // 探测过程中插件把新令牌写回 store（novadesk 走 auth.refresh 时响应头是空的）
    const fetchStub = async () => {
      writeFileSync(authFile, JSON.stringify({ accounts: { 'qoder-cn': { auth: { access: 'acc-new', refresh: 'ref-new', expires: now + 30 * 24 * 3600_000 } } } }))
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }
    }
    const r = await runOnce({
      accounts, settings: { enabled: true, jitterSec: 0 }, state, now,
      fetchImpl: fetchStub, modelFor: () => 'qoder-cn/qfmodel', base: 'http://x', file, authFile,
    })
    assert.equal(r.renewed, 1)
    assert.equal(r.attempted[0].outcome, 'renewed')
    const reloaded = readKeepaliveState(file)
    assert.equal(reloaded.byAccount['qoder-cn'].renewals, 1)
    assert.equal(reloaded.byAccount['qoder-cn'].lastOutcome, 'renewed')
    // 下一轮按新到期（30 天后）排，而不是旧到期（2 分钟后）——否则会每 5 分钟重复续期
    assert.ok(reloaded.byAccount['qoder-cn'].nextDueAt > now + 20 * 24 * 3600_000)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runOnce store 未变：仍记 ok，不误判成 renewed', async () => {
  const { dir, file } = tmpFile()
  const authFile = join(dir, 'plugin-auth.json')
  const now = 1_000_000_000_000
  writeFileSync(authFile, JSON.stringify({ accounts: { k: { auth: { access: 'acc', refresh: 'ref', expires: now + 2 * MIN } } } }))
  try {
    const accounts = [{ key: 'k', provider: 'trae-cn', accountId: 'a', expires: now + 2 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { k: { nextDueAt: now - 1 } }, events: [] }
    const fetchStub = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' })
    const r = await runOnce({
      accounts, settings: { enabled: true, jitterSec: 0 }, state, now,
      fetchImpl: fetchStub, modelFor: () => 'trae-cn/glm-5.3-flash', base: 'http://x', file, authFile,
    })
    assert.equal(r.renewed, 0)
    assert.equal(r.attempted[0].outcome, 'ok')
    assert.equal(readKeepaliveState(file).byAccount.k.renewals, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('probeOnce 把 provider 的 UA 带进请求头', async () => {
  let seen = null
  const fetchStub = async (url, opts) => {
    seen = opts
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }
  }
  await probeOnce({ base: 'http://x', model: 'qoder-cn/qfmodel', fetchImpl: fetchStub, ua: uaFor('qoder-cn', {}) })
  assert.equal(seen.headers['User-Agent'], 'Qoder')
  assert.equal(seen.headers['Content-Type'], 'application/json')
})

test('probeOnce 带上 X-NovaDesk-Account 钉住目标账号', async () => {
  let seen = null
  const fetchStub = async (url, opts) => {
    seen = opts
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }
  }
  await probeOnce({ base: 'http://x', model: 'workbuddy/hy4flash-free', fetchImpl: fetchStub, account: 'dd7a1e5e6ef3d922' })
  assert.equal(seen.headers['X-NovaDesk-Account'], 'dd7a1e5e6ef3d922')
})

test('probeOnce 的账号名非 ASCII 时百分号编码（HTTP 头只吃 latin-1）', async () => {
  let seen = null
  const fetchStub = async (url, opts) => {
    seen = opts
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }
  }
  await probeOnce({ base: 'http://x', model: 'workbuddy/hy4flash-free', fetchImpl: fetchStub, account: 'A小佳佳' })
  assert.equal(seen.headers['X-NovaDesk-Account'], 'A%E5%B0%8F%E4%BD%B3%E4%BD%B3')
})

test('probeOnce 不传账号时不带 X-NovaDesk-Account（退化成随机路由）', async () => {
  let seen = null
  const fetchStub = async (url, opts) => {
    seen = opts
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }
  }
  await probeOnce({ base: 'http://x', model: 'workbuddy/hy4flash-free', fetchImpl: fetchStub })
  assert.equal('X-NovaDesk-Account' in seen.headers, false)
})

test('probeOnce 账号在休息期（429 + rests until）记 resting 而不是 failed', async () => {
  const fetchStub = async () => ({
    ok: false,
    status: 429,
    headers: { get: () => null },
    text: async () => 'X-NovaDesk-Account: workbuddy (135****2796) rests until 2026-12-07T11:00:00Z; no other account is tried in its place',
  })
  const r = await probeOnce({ base: 'http://x', model: 'workbuddy/hy4flash-free', fetchImpl: fetchStub, account: '135xxxx2796' })
  assert.equal(r.outcome, 'resting')
  assert.equal(r.status, 429)
  assert.ok(r.error.includes('rests until'))
})

test('probeOnce 其它 429（额度上限之类）仍记 failed', async () => {
  const fetchStub = async () => ({
    ok: false,
    status: 429,
    headers: { get: () => null },
    text: async () => 'quota exceeded for this account',
  })
  const r = await probeOnce({ base: 'http://x', model: 'workbuddy/hy4flash-free', fetchImpl: fetchStub, account: 'x' })
  assert.equal(r.outcome, 'failed')
})

test('runOnce 把账号标识传给探针（钉住要保活的那一个）', async () => {
  const { dir, file } = tmpFile()
  try {
    const now = 1_000_000_000_000
    const accounts = [{ key: 'workbuddy#a', provider: 'workbuddy', accountId: 'dd7a1e5e6ef3d922', expires: now + 5 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { 'workbuddy#a': { nextDueAt: now - 1 } }, events: [] }
    let seen = null
    const fetchStub = async (url, opts) => {
      seen = opts
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }
    }
    await runOnce({ accounts, settings: { enabled: true, jitterSec: 0 }, state, now, fetchImpl: fetchStub, modelFor: () => 'workbuddy/hy4flash-free', base: 'http://x', file })
    assert.equal(seen.headers['X-NovaDesk-Account'], 'dd7a1e5e6ef3d922')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runOnce 账号休息期不计入失败，状态记 resting', async () => {
  const { dir, file } = tmpFile()
  try {
    const now = 1_000_000_000_000
    const accounts = [{ key: 'workbuddy#a', provider: 'workbuddy', accountId: 'resting-one', expires: now + 5 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { 'workbuddy#a': { nextDueAt: now - 1 } }, events: [] }
    const fetchStub = async () => ({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: async () => 'X-NovaDesk-Account: workbuddy (135****2796) rests until 2026-12-07T11:00:00Z',
    })
    await runOnce({ accounts, settings: { enabled: true, jitterSec: 0 }, state, now, fetchImpl: fetchStub, modelFor: () => 'workbuddy/hy4flash-free', base: 'http://x', file })
    const reloaded = readKeepaliveState(file)
    assert.equal(reloaded.byAccount['workbuddy#a'].lastOutcome, 'resting')
    assert.equal(reloaded.byAccount['workbuddy#a'].renewals, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('listKeepaliveAccounts 只挑受支持 provider，兼容 {accounts} 包装', () => {
  const { dir } = tmpFile()
  const authFile = join(dir, 'plugin-auth.json')
  writeFileSync(authFile, JSON.stringify({ accounts: {
    workbuddy: { auth: { accountId: 'wb1', expires: 1000 } },
    'trae-cn#a': { auth: { uid: 't1', expires: 2000 } },
    unknownp: { auth: { accountId: 'x' } },
  } }))
  try {
    const list = listKeepaliveAccounts(authFile)
    assert.equal(list.length, 2)
    assert.deepEqual(list.map((a) => a.provider).sort(), ['trae-cn', 'workbuddy'])
    const wb = list.find((a) => a.provider === 'workbuddy')
    assert.equal(wb.accountId, 'wb1')
    assert.equal(wb.expires, 1000)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('keepaliveSummary 计数化：12 好 1 坏不再整家染红，失败号可点名', () => {
  const byAccount = {}
  for (let i = 0; i < 12; i += 1) byAccount[`workbuddy#${i}`] = { provider: 'workbuddy', lastOutcome: 'ok', lastAttemptAt: 100 + i, attempts: 1, renewals: 0 }
  byAccount['workbuddy#bad'] = { provider: 'workbuddy', accountId: '135****2796', lastOutcome: 'failed', lastAttemptAt: 999, attempts: 1, renewals: 0, lastError: 'refused this account (401)' }
  const s = keepaliveSummary({ settings: { enabled: true }, byAccount })
  assert.equal(s.byProvider.workbuddy.total, 13)
  assert.equal(s.byProvider.workbuddy.ok, 12)
  assert.equal(s.byProvider.workbuddy.failed, 1)
  assert.equal(s.byProvider.workbuddy.lastFailedLabel, '135****2796')
  // 最近一次是失败的死号，lastOutcome 兼容字段仍是 failed —— 但计数说明还有 12 个好的。
  assert.equal(s.byProvider.workbuddy.lastOutcome, 'failed')
})

test('keepaliveSummary 未执行账号也预算 nextAt；providerNextDue 取最早', () => {
  const now = 1_000_000_000_000
  const accounts = [
    { key: 'minimax-code#a', provider: 'minimax-code', expires: now + 2 * HOUR },
    { key: 'minimax-code#b', provider: 'minimax-code', expires: now + 3 * HOUR },
  ]
  const budget = providerNextDue(accounts, { byAccount: {} }, { jitterSec: 0 }, now)
  assert.equal(budget, now + 2 * HOUR - 11 * MIN) // 取更早那个，lead 10 + safety 1
  const s = keepaliveSummary({ settings: { enabled: true }, byAccount: {} }, accounts)
  assert.equal(s.byProvider['minimax-code'].total, 2) // 未执行过，但知道有 2 个号
  assert.ok(s.byProvider['minimax-code'].nextAt > now)
  assert.equal(s.byProvider['minimax-code'].lastAt, 0) // 没跑过，页面据此显示「尚未保活」
})

test('keepaliveTick 关闭时跳过', async () => {
  const { dir, file } = tmpFile()
  writeKeepaliveState({ settings: { enabled: false }, byAccount: {}, events: [] }, file)
  try {
    const r = await keepaliveTick({ now: Date.now(), accounts: [], file })
    assert.equal(r.skipped, 'disabled')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('keepaliveTick 收到 pendingKeepaliveToggle 关闭后落盘并跳过', async () => {
  const { dir, file } = tmpFile()
  writeKeepaliveState({ settings: { enabled: true }, byAccount: {}, events: [] }, file)
  try {
    const r = await keepaliveTick({ now: Date.now(), accounts: [], file, options: { pendingKeepaliveToggle: { at: 5, enabled: false } } })
    assert.equal(r.skipped, 'disabled')
    assert.equal(readKeepaliveState(file).settings.enabled, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('keepaliveTick 手动触发只发选中 provider，且同一 at 不重复', async () => {
  const { dir, file } = tmpFile()
  const now = 1_000_000_000_000
  writeKeepaliveState({ settings: { enabled: true, jitterSec: 0, maxPerCycle: 5 }, byAccount: {}, events: [] }, file)
  const accounts = [
    { key: 'trae-cn#a', provider: 'trae-cn', expires: now + 30 * HOUR },
    { key: 'qoder-cn#b', provider: 'qoder-cn', expires: now + 30 * HOUR },
  ]
  const calls = []
  const fetchStub = async (url, opts) => {
    calls.push(JSON.parse(opts.body).model)
    return { ok: true, status: 200, headers: { get: () => 'renewed' }, text: async () => '{}' }
  }
  try {
    const r1 = await keepaliveTick({ now, fetchImpl: fetchStub, file, accounts, options: { pendingProviderKeepalive: { at: 111, provider: 'trae-cn' } } })
    assert.equal(r1.attempted.length, 1)
    assert.equal(r1.attempted[0].provider, 'trae-cn')
    const r2 = await keepaliveTick({ now, fetchImpl: fetchStub, file, accounts, options: { pendingProviderKeepalive: { at: 111, provider: 'trae-cn' } } })
    assert.equal(r2.attempted.length, 0) // 同一 at 已消费，且 nextDueAt 已前移
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
