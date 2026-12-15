// 签到数据源的两处口径：读哪份文件（路径）、查哪个键（前缀）。
//
// 以前 checkinJournal() 硬编码 $HOME/.config/novadesk —— 容器里 HOME=/config/home、
// XDG_CONFIG_HOME=/config，novadesk 的真实配置在 /config/novadesk，那条路径不存在。
// 前缀又写死 workbuddy|，novadesk 落盘的键是 <provider>|<账号键>，别的 provider 全部读不到。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'allkit-cksrc-'))
const cfg = join(dir, 'novadesk')
mkdirSync(cfg, { recursive: true })

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
const isoNow = new Date().toISOString()

writeFileSync(join(cfg, 'plugin-auth.json'), JSON.stringify({
  'workbuddy#aaa': { type: 'oauth', access: 'A', refresh: 'R', expires: Date.now() + 864e5, accountId: '账号A', uid: 'u1', domain: 'www.workbuddy.cn' },
}))

// novadesk 的内置调度账本：键是 <provider>|<账号键>
writeFileSync(join(cfg, 'plugin-checkin.json'), JSON.stringify({
  'workbuddy|workbuddy#aaa': { day: today, at: isoNow, outcome: 'claimed', credit: 100 },
  'trae-cn|trae-cn#bfdpol': { day: today, at: isoNow, outcome: 'claimed', credit: 100 },
  'minimax-code|minimax-code#1aauui': { day: today, at: isoNow, outcome: 'claimed', credit: 400 },
}))

// novadesk 原生签到账本：键是 <provider>|<uid>
writeFileSync(join(cfg, 'workbuddy-checkin.json'), JSON.stringify({
  'workbuddy|u1': { day: today, at: isoNow, outcome: 'claimed', credit: 100, streak: 2 },
}))

const oldCfg = process.env.NOVADESK_CONFIG_DIR
process.env.NOVADESK_CONFIG_DIR = cfg

const { journalDoneOn, builtinDoneOn, builtinEntry } = await import('../lib/schedule.mjs')
const { viewOf } = await import('../lib/view.mjs')

test.after(() => {
  if (oldCfg === undefined) delete process.env.NOVADESK_CONFIG_DIR
  else process.env.NOVADESK_CONFIG_DIR = oldCfg
  rmSync(dir, { recursive: true, force: true })
})

test('journalDoneOn 按 provider 前缀查，trae-cn 命中、workbuddy 不命中', () => {
  const file = join(cfg, 'plugin-checkin.json')
  assert.equal(journalDoneOn('trae-cn#bfdpol', today, file, 'trae-cn'), true)
  assert.equal(journalDoneOn('trae-cn#bfdpol', today, file, 'workbuddy'), false)
  assert.equal(journalDoneOn('minimax-code#1aauui', today, file, 'minimax-code'), true)
  // 不传 provider 时保持既有行为（workbuddy）
  assert.equal(journalDoneOn('workbuddy#aaa', today, file), true)
})

test('builtinDoneOn 与 builtinEntry 同样按 provider 前缀查', () => {
  const file = join(cfg, 'workbuddy-checkin.json')
  assert.equal(builtinDoneOn('u1', today, file, 'workbuddy'), true)
  assert.equal(builtinDoneOn('u1', today, file, 'trae-cn'), false)
  assert.equal(builtinEntry('u1', file, 'workbuddy')?.streak, 2)
  assert.equal(builtinEntry('u1', file, 'trae-cn'), null)
})

test('签到账本按 CONFIG_DIR 找，不按 $HOME/.config/novadesk', async () => {
  const view = await viewOf({ authFile: join(cfg, 'plugin-auth.json'), stateFile: join(dir, 'state.json'), fetchQuota: false, options: {} })
  const a = view.accounts.find((x) => x.key === 'workbuddy#aaa')
  assert.ok(a, '账号应该在快照里')
  assert.equal(a.checkin?.outcome, 'claimed')
  // 来源是 novadesk 的账本，不是 allkit 自己写的 state
  assert.equal(a.checkin?.source, 'novadesk')
})

test('快照不含令牌', async () => {
  const view = await viewOf({ authFile: join(cfg, 'plugin-auth.json'), stateFile: join(dir, 'state.json'), fetchQuota: false, options: {} })
  const text = JSON.stringify(view)
  assert.equal(text.includes('"A"'), false)
  assert.equal(text.includes('access'), false)
})
