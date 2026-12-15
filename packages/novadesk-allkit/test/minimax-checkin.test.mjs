// MiniMax 手动签到的消费端：页面写 pendingMinimaxCheckin，插件加载时要真的去消费。
// 这条链以前只差最后一段 —— 按钮写了 options，没人读，看着像点了没反应。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

const dir = mkdtempSync(join(tmpdir(), 'allkit-mmck-'))
const cfg = join(dir, 'novadesk')
mkdirSync(cfg, { recursive: true })
writeFileSync(join(cfg, 'plugin-auth.json'), JSON.stringify({
  'minimax-code': { type: 'oauth', access: 'MM_ACCESS', refresh: 'R', accountId: '486261582108045317', uid: '486261582108045317', expires: Date.now() + 864e5 },
  'minimax-code#second': { type: 'oauth', access: 'MM_ACCESS_2', refresh: 'R', accountId: 'mm-2', expires: Date.now() + 864e5 },
  // 非 MiniMax 账号不该被这套流程碰到
  'workbuddy': { type: 'oauth', access: 'WB_ACCESS', refresh: 'R', accountId: 'wb', expires: Date.now() + 864e5 },
}))

const oldCfg = process.env.NOVADESK_CONFIG_DIR
process.env.NOVADESK_CONFIG_DIR = cfg

let claimCalls = 0
globalThis.fetch = async (url) => {
  const path = String(url)
  if (path.includes('/signin/status')) {
    return { status: 200, text: async () => JSON.stringify({ base_resp: { status_code: 0 } }) }
  }
  if (path.includes('/signin/claim')) {
    claimCalls++
    return { status: 200, text: async () => JSON.stringify({ base_resp: { status_code: 0, status_msg: '签到成功' }, data: { credit: 400 } }) }
  }
  throw new Error('unexpected ' + path)
}

const { consumePendingMinimaxCheckin } = await import('../lib/minimax-checkin.mjs')

test.after(() => {
  if (oldCfg === undefined) delete process.env.NOVADESK_CONFIG_DIR
  else process.env.NOVADESK_CONFIG_DIR = oldCfg
  rmSync(dir, { recursive: true, force: true })
})

test('没有请求时不消费', async () => {
  const r = await consumePendingMinimaxCheckin({})
  assert.deepEqual(r, { skipped: 'no-request' })
  assert.equal(claimCalls, 0)
})

test('有 pending 就真的去签，且只签 MiniMax 账号', async () => {
  const at = Date.now()
  const r = await consumePendingMinimaxCheckin({ pendingMinimaxCheckin: { at } })
  assert.equal(r.pending, at)
  assert.equal(r.ok, true)
  // 两个 MiniMax 账号各打一次，WorkBuddy 不在内
  assert.equal(r.results.length, 2)
  assert.equal(claimCalls, 2)
  assert.ok(r.results.every((x) => x.outcome === 'claimed'))
  assert.ok(r.results.every((x) => String(x.accountId).startsWith('mm-') || x.accountId === '486261582108045317'))
  // 复用同一个时间戳：去重靠 lastAskedAt 比对，同一次请求不该被消费两遍
  const before = claimCalls
  const again = await consumePendingMinimaxCheckin({ pendingMinimaxCheckin: { at } })
  assert.deepEqual(again, { skipped: 'no-request' })
  assert.equal(claimCalls, before)
})

test('结果落盘，页面刷新能读到', () => {
  const file = join(cfg, 'allkit-minimax-checkin.json')
  assert.ok(existsSync(file), 'allkit-minimax-checkin.json 应该存在')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
  const keys = Object.keys(saved.byKey ?? {})
  assert.equal(keys.length, 2)
  for (const k of keys) {
    assert.equal(saved.byKey[k].day, today)
    assert.equal(saved.byKey[k].outcome, 'claimed')
    assert.equal(saved.byKey[k].credit, 400)
  }
})

// 插件加载时的接线要单独起进程验：CONFIG_DIR 是 import 时算的常量，
// 同一个进程里改 NOVADESK_CONFIG_DIR 已经晚了解析时机。
test('插件加载时会把 pendingMinimaxCheckin 消费掉（index.mjs 的接线）', () => {
  const home = mkdtempSync(join(tmpdir(), 'allkit-mmw-'))
  const homeCfg = join(home, '.config', 'novadesk')
  mkdirSync(homeCfg, { recursive: true })
  writeFileSync(join(homeCfg, 'plugin-auth.json'), JSON.stringify({
    'minimax-code': { type: 'oauth', access: 'MM_ACCESS', refresh: 'R', accountId: '486261582108045317', expires: Date.now() + 864e5 },
  }))
  const runner = join(home, 'runner.mjs')
  writeFileSync(runner, `
globalThis.fetch = async (url) => {
  const p = String(url)
  if (p.includes('/signin/status')) return { status: 200, text: async () => JSON.stringify({ base_resp: { status_code: 0 } }) }
  if (p.includes('/signin/claim')) return { status: 200, text: async () => JSON.stringify({ base_resp: { status_code: 0, status_msg: '签到成功' }, data: { credit: 400 } }) }
  return { status: 200, text: async () => '{}' }
}
const { WorkBuddyKit } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'index.mjs')).href)})
await WorkBuddyKit({ client: null }, { service: 'off', pendingMinimaxCheckin: { at: Date.now() } })
console.log('DONE')
`)
  try {
    const out = execFileSync(process.execPath, [runner], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, NOVADESK_CONFIG_DIR: homeCfg, ALLKIT_LOAD_SYNC: '1' },
      timeout: 60000,
    })
    assert.match(out, /DONE/, '插件加载应该跑完')
    assert.ok(existsSync(join(homeCfg, 'allkit-minimax-checkin.json')), '应该写出 MiniMax 签到结果文件')
    const saved = JSON.parse(readFileSync(join(homeCfg, 'allkit-minimax-checkin.json'), 'utf8'))
    assert.equal(saved.byKey['minimax-code'].outcome, 'claimed')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
