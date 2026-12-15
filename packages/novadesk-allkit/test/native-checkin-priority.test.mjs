// CARD-09：三家 provider 的手动签到只作补位。
//
// novadesk 原生签到已经覆盖 WorkBuddy / MiniMax Code / Trae CN / Qoder CN 四家，
// 原生当天记下 claimed/done 的账号，手动签到再打一遍接口就是重复劳动。
// 这里用原生账本（plugin-checkin.json）驱动三种判定：签过→不打接口、
// 没签成→补位、不是今天→补位。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TODAY = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
const YESTERDAY = new Date(Date.now() + 8 * 3600e3 - 86400e3).toISOString().slice(0, 10)

// lib/pools.mjs 的 CONFIG_DIR 是 import 时求值的模块常量，一旦算成就固定在那个进程里。
// 所以这里全文件共用一个临时配置目录：先建好、设好环境变量，再动态 import 业务模块，
// 每个用例只重写目录里的文件内容（原生账本 / auth store）来换场景。
const HOME = mkdtempSync(join(tmpdir(), 'allkit-c09-'))
const CFG = join(HOME, '.config', 'novadesk')
mkdirSync(CFG, { recursive: true })
process.env.NOVADESK_CONFIG_DIR = CFG

const NATIVE_FILE = join(CFG, 'plugin-checkin.json')
const AUTH_FILE = join(CFG, 'plugin-auth.json')

const TRAE_ACCOUNTS = {
  'trae-cn': { auth: { access: 'jwt', uid: 'u1', deviceId: '123456789012345', accountId: 'acc1' } },
}
const MM_ACCOUNTS = {
  'minimax-code': { auth: { access: 'tok', uid: 'mm1', accountId: 'mm-acc' } },
}

const providerCheckin = await import('../lib/provider-checkin.mjs')
const minimaxCheckin = await import('../lib/minimax-checkin.mjs')

// 铺场景：原生账本 + auth store
function scene({ native = {}, accounts = {} }) {
  writeFileSync(NATIVE_FILE, JSON.stringify(native))
  writeFileSync(AUTH_FILE, JSON.stringify({ accounts }))
}

// 记录 fetch 调用次数：补位判定成立时，接口一次都不该被调。
function countFetch() {
  const orig = globalThis.fetch
  const state = { calls: 0 }
  globalThis.fetch = async () => {
    state.calls++
    throw new Error('不该调接口')
  }
  return { state, restore: () => { globalThis.fetch = orig } }
}

// 一律成功、且能领到积分的假上游。
// Trae 的成功判据是「claim 之后再读状态页看到 checked_in」，
// 所以状态页要分两次：第一次没签，第二次已签。
function okFetch() {
  const orig = globalThis.fetch
  const state = { calls: 0, statusCalls: 0 }
  globalThis.fetch = async (url) => {
    state.calls++
    if (String(url).endsWith('/status')) {
      state.statusCalls++
      const checked = state.statusCalls > 1
      return { status: 200, text: async () => JSON.stringify({ checked_in: checked, enable: true, credits: 100 }) }
    }
    if (String(url).includes('/claim')) {
      return { status: 200, text: async () => JSON.stringify({ code: 0, credits: 100 }) }
    }
    return { status: 200, text: async () => JSON.stringify({ base_resp: { status_code: 0 }, data: { credit: 400 } }) }
  }
  return { state, restore: () => { globalThis.fetch = orig } }
}

test.after(() => {
  rmSync(HOME, { recursive: true, force: true })
})

test('原生今天已 claimed → 手动签到不打接口，记 done + source novadesk', async () => {
  scene({ native: { 'trae-cn|trae-cn': { day: TODAY, outcome: 'claimed', credit: 100 } }, accounts: TRAE_ACCOUNTS })
  const f = countFetch()
  try {
    const r = await providerCheckin.runProviderCheckin('trae-cn')
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(f.state.calls, 0, '原生已签，不该再打接口')
    assert.equal(r.results.length, 1)
    assert.equal(r.results[0].outcome, 'done')
    assert.equal(r.results[0].source, 'novadesk')
    assert.equal(r.results[0].credit, 100)
    // 原生补位的结果不写进手动文件：那个文件只记本插件真打过接口的东西。
    const manual = JSON.parse(readFileSync(join(CFG, 'allkit-provider-checkin.json'), 'utf8'))
    assert.equal(manual.byProvider?.['trae-cn']?.['trae-cn'], undefined, '原生结果不该写进手动状态文件')
  } finally {
    f.restore()
  }
})

test('原生 outcome=ineligible → 手动签到照常调接口（补位）', async () => {
  scene({ native: { 'trae-cn|trae-cn': { day: TODAY, outcome: 'ineligible', credit: 0 } }, accounts: TRAE_ACCOUNTS })
  const f = okFetch()
  try {
    const r = await providerCheckin.runProviderCheckin('trae-cn')
    assert.ok(f.state.calls > 0, '原生没签成，应该补位打接口')
    assert.equal(r.results[0].outcome, 'claimed')
  } finally {
    f.restore()
  }
})

test('原生记录是昨天的 → 手动签到补位打接口', async () => {
  scene({ native: { 'trae-cn|trae-cn': { day: YESTERDAY, outcome: 'claimed', credit: 100 } }, accounts: TRAE_ACCOUNTS })
  const f = okFetch()
  try {
    await providerCheckin.runProviderCheckin('trae-cn')
    assert.ok(f.state.calls > 0, '昨天的记录不算今天签过，应该补位')
  } finally {
    f.restore()
  }
})

test('原生没有这个账号的记录 → 手动签到补位打接口', async () => {
  scene({ native: { 'trae-cn|别的账号': { day: TODAY, outcome: 'claimed', credit: 100 } }, accounts: TRAE_ACCOUNTS })
  const f = okFetch()
  try {
    await providerCheckin.runProviderCheckin('trae-cn')
    assert.ok(f.state.calls > 0, '原生没有该账号的记录，应该补位')
  } finally {
    f.restore()
  }
})

test('MiniMax：原生今天已 claimed → 不打接口', async () => {
  scene({ native: { 'minimax-code|minimax-code': { day: TODAY, outcome: 'claimed', credit: 400, streak: 1 } }, accounts: MM_ACCOUNTS })
  const f = countFetch()
  try {
    const r = await minimaxCheckin.runMinimaxCheckin()
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(f.state.calls, 0, '原生已签，不该再打接口')
    assert.equal(r.results[0].outcome, 'done')
    assert.equal(r.results[0].source, 'novadesk')
    assert.equal(r.results[0].credit, 400)
    // 原生补位的结果同样不写进手动文件。
    const manual = JSON.parse(readFileSync(join(CFG, 'allkit-minimax-checkin.json'), 'utf8'))
    assert.equal(manual.byKey?.['minimax-code'], undefined, '原生结果不该写进手动状态文件')
  } finally {
    f.restore()
  }
})

test('MiniMax：原生是 ineligible → 补位打接口', async () => {
  scene({ native: { 'minimax-code|minimax-code': { day: TODAY, outcome: 'ineligible' } }, accounts: MM_ACCOUNTS })
  const f = okFetch()
  try {
    await minimaxCheckin.runMinimaxCheckin()
    assert.ok(f.state.calls > 0, '原生没签成，应该补位')
  } finally {
    f.restore()
  }
})

test('MiniMax：原生记录是昨天的 → 补位打接口', async () => {
  scene({ native: { 'minimax-code|minimax-code': { day: YESTERDAY, outcome: 'claimed', credit: 400 } }, accounts: MM_ACCOUNTS })
  const f = okFetch()
  try {
    await minimaxCheckin.runMinimaxCheckin()
    assert.ok(f.state.calls > 0, '昨天的记录不算今天签过，应该补位')
  } finally {
    f.restore()
  }
})
