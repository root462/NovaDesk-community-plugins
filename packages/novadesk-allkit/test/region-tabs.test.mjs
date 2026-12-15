// CARD-10：区域页签（全部 / 国内版 / 国际版）对所有 provider 生效。
//
// 用户拍板原话：「不用砍(全部/国内版/国际版  要全tab都能看到这个)」——
// 页签不删，但要能在每个 provider 页签下都看到，并且真的过滤列表。
//
// 这个文件验两件事：
//   1. 后端给 provider 账号补了 region 字段（Trae / Qoder / MiniMax 都是国内版）；
//   2. 页面层的过滤判定与 WorkBuddy 侧一致（全部 → 全量；国内版 → region=cn；
//      国际版 → region=intl；region 缺失按 cn 兜底）。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// lib/pools.mjs 的 CONFIG_DIR 在 import 时求值：先铺目录再动态 import 业务模块。
const HOME = mkdtempSync(join(tmpdir(), 'allkit-c10-'))
const CFG = join(HOME, '.config', 'novadesk')
mkdirSync(CFG, { recursive: true })
process.env.NOVADESK_CONFIG_DIR = CFG

const ACCOUNTS = {
  'trae-cn': { auth: { access: 'jwt', uid: 'u1', deviceId: '123456789012345', accountId: 'acc1' } },
  'qoder-cn': { auth: { access: 'jwt', uid: 'q1', accountId: 'acc2' } },
  'minimax-code': { auth: { access: 'tok', uid: 'mm1', accountId: 'mm-acc', refresh: 'r' } },
}

function scene() {
  writeFileSync(join(CFG, 'plugin-auth.json'), JSON.stringify({ accounts: ACCOUNTS }))
  writeFileSync(join(CFG, 'plugin-checkin.json'), JSON.stringify({}))
  writeFileSync(join(CFG, 'allkit-provider-checkin.json'), JSON.stringify({ at: Date.now(), lastAskedAt: 0, byProvider: {} }))
  writeFileSync(join(CFG, 'allkit-minimax-checkin.json'), JSON.stringify({ at: Date.now(), lastAskedAt: 0, byKey: {} }))
  writeFileSync(join(CFG, 'quotas.json'), JSON.stringify({}))
  writeFileSync(join(CFG, 'credits-daily.json'), JSON.stringify({}))
}

scene()

const { buildExtra } = await import('../lib/extra-providers.mjs')
const { buildMinimax } = await import('../lib/minimax.mjs')

test.after(() => {
  rmSync(HOME, { recursive: true, force: true })
})

// 页面 providers.js 里的过滤判定（与 app.js 的 accounts() 同口径）。
// 这里复制一份做断言用：页面脚本是浏览器里的顶层脚本，没法直接 import 测。
function filterByTab(rows, tab) {
  return tab === 'all' ? rows : rows.filter((a) => (a.region ?? 'cn') === tab)
}

test('Trae CN / Qoder CN 的账号带 region=cn', () => {
  const trae = buildExtra('trae-cn')
  const qoder = buildExtra('qoder-cn')
  assert.equal(trae.accounts.length, 1)
  assert.equal(trae.accounts[0].region, 'cn')
  assert.equal(qoder.accounts.length, 1)
  assert.equal(qoder.accounts[0].region, 'cn')
})

test('MiniMax Code 的账号带 region=cn', () => {
  const mm = buildMinimax({ liveQuotas: new Map() })
  assert.equal(mm.accounts.length, 1)
  assert.equal(mm.accounts[0].region, 'cn')
})

test('区域过滤：全部 → 全量；国内版 → cn；国际版 → 空', () => {
  const rows = buildExtra('trae-cn').accounts
  assert.equal(filterByTab(rows, 'all').length, 1)
  assert.equal(filterByTab(rows, 'cn').length, 1)
  assert.equal(filterByTab(rows, 'intl').length, 0)
})

test('region 缺失的账号按 cn 兜底（老快照不会让账号凭空消失）', () => {
  const rows = [{ key: 'x' }, { key: 'y', region: 'intl' }]
  assert.equal(filterByTab(rows, 'cn').length, 1)
  assert.equal(filterByTab(rows, 'intl').length, 1)
  assert.equal(filterByTab(rows, 'all').length, 2)
})
