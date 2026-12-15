// insights 模块的单测：趋势、体检、预警、摘要。
//
// 全部用例都用假数据，不碰网络、不碰真实账号文件。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'allkit-insights-'))
process.env.NOVADESK_CONFIG_DIR = dir
const { usageTrend, buildHealth, buildAlerts, buildDigest, isSignedToday, dayKey, USAGE_PREFIXES } = await import('../lib/insights.mjs')

const NOW = Date.parse('2026-12-04T04:00:00Z') // 北京时间 12-04 中午
const DAY = 86400e3

test('dayKey 用北京时间，UTC 跨日不算换天', () => {
  // UTC 2026-12-03T17:00 → 北京时间 2026-12-04 01:00
  assert.equal(dayKey(Date.parse('2026-12-03T17:00:00Z')), '2026-12-04')
  assert.equal(dayKey(Date.parse('2026-12-03T15:59:00Z')), '2026-12-03')
})

test('usageTrend 汇总各 provider 的每日消耗，缺日期不补零', () => {
  const file = join(dir, 'credits-daily.json')
  writeFileSync(
    file,
    JSON.stringify({
      'minimax-code|a|窗口': { days: { '2026-12-02': 10, '2026-12-03': 20 } },
      'trae-cn|b|窗口': { days: { '2026-12-03': 5 } },
    }),
  )
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 100 })
  assert.deepEqual(t.days, [
    { date: '2026-12-02', used: 10 },
    { date: '2026-12-03', used: 25 },
  ])
  // 近 7 天有记录的两天，均值 = (10+25)/2 = 17.5
  assert.equal(t.burnPerDay7, 17.5)
  // 100 / 17.5 = 5.7 → 还能用 5 天
  assert.equal(t.daysLeft, 5)
})

test('usageTrend 没有消耗数据时不给耗尽预测', () => {
  const file = join(dir, 'empty-credits.json')
  writeFileSync(file, '{}')
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 100 })
  assert.deepEqual(t.days, [])
  assert.equal(t.burnPerDay7, 0)
  assert.equal(t.daysLeft, null)
})

test('usageTrend 余额为 0 时不报还剩多少天', () => {
  const file = join(dir, 'credits2.json')
  writeFileSync(file, JSON.stringify({ 'p|a|w': { days: { '2026-12-03': 10 } } }))
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 0 })
  assert.equal(t.daysLeft, null)
})

test('usageTrend 同一账号的多个窗口只算一次（Total credits 是合计）', () => {
  const file = join(dir, 'multi-window.json')
  writeFileSync(
    file,
    JSON.stringify({
      'workbuddy|acc1|Credits': { days: { '2026-12-03': 100 } },
      'workbuddy|acc1|Extra credits': { days: { '2026-12-03': 20 } },
      'workbuddy|acc1|Total credits': { days: { '2026-12-03': 120 } },
    }),
  )
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 0 })
  // 只有一笔消耗 120，不是 100+20+120=240
  assert.deepEqual(t.days, [{ date: '2026-12-03', used: 120 }])
})

test('usageTrend 没有 Total credits 时退回 Credits 窗口', () => {
  const file = join(dir, 'no-total.json')
  writeFileSync(
    file,
    JSON.stringify({
      'workbuddy|acc1|Credits': { days: { '2026-12-03': 100 } },
      'workbuddy|acc1|Extra credits': { days: { '2026-12-03': 20 } },
    }),
  )
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 0 })
  assert.deepEqual(t.days, [{ date: '2026-12-03', used: 100 }])
})

test('usageTrend 按 prefixes 只统计指定 provider', () => {
  const file = join(dir, 'prefixes.json')
  writeFileSync(
    file,
    JSON.stringify({
      'workbuddy|a|Credits': { days: { '2026-12-03': 100 } },
      'trae-cn|b|Credits': { days: { '2026-12-03': 7 } },
      'qoder-cn|c|Credits': { days: { '2026-12-03': 3 } },
    }),
  )
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 0, prefixes: USAGE_PREFIXES['trae-cn'] })
  assert.deepEqual(t.days, [{ date: '2026-12-03', used: 7 }])
})

test('usageTrend workbuddy 一族的前缀合成同一个维度', () => {
  const file = join(dir, 'wb-family.json')
  writeFileSync(
    file,
    JSON.stringify({
      'workbuddy|a|Credits': { days: { '2026-12-03': 100 } },
      'workbuddy-ai|b|Credits': { days: { '2026-12-03': 40 } },
      'trae-cn|c|Credits': { days: { '2026-12-03': 7 } },
    }),
  )
  const t = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 0, prefixes: USAGE_PREFIXES.workbuddy })
  assert.deepEqual(t.days, [{ date: '2026-12-03', used: 140 }])
})

// 回归：页面按 provider 分页签画趋势，WorkBuddy 页签曾拿到「所有 provider 合并」的消耗
// 曲线，再配 WorkBuddy 自己的余额算「还能用几天」，把两家的账算成了一家。
// 合并口径（usage）与单 provider 口径（usageByProvider）必须能分开取，且各自用自己的余额。
test('usageTrend 合并口径与单 provider 口径分开算，各自配自己的余额', () => {
  const file = join(dir, 'split.json')
  writeFileSync(
    file,
    JSON.stringify({
      'workbuddy|a|Credits': { days: { '2026-12-03': 100 } },
      'trae-cn|b|Credits': { days: { '2026-12-03': 7 } },
    }),
  )
  const all = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 1000 })
  const wb = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 1000, prefixes: USAGE_PREFIXES.workbuddy })
  const trae = usageTrend({ creditsFile: file, now: NOW, days: 30, balance: 100, prefixes: USAGE_PREFIXES['trae-cn'] })
  // 合并口径：两家加在一起
  assert.equal(all.burnPerDay7, 107)
  assert.equal(all.daysLeft, 9) // 1000 / 107 = 9.3
  // 单 provider 口径：只有自己那家，且用自己那份余额
  assert.equal(wb.burnPerDay7, 100)
  assert.equal(wb.daysLeft, 10)
  assert.equal(trae.burnPerDay7, 7)
  assert.equal(trae.daysLeft, 14) // 100 / 7
  // 合并口径不能被当成单 provider 用：两者必须不相等，否则说明拆分没生效
  assert.notEqual(all.burnPerDay7, wb.burnPerDay7)
})

test('buildHealth 认登录异常、签到失败、保活失败三种', () => {
  const accounts = [
    { key: 'k1', label: '账号一', health: 'error', healthNote: '令牌失效' },
    { key: 'k2', label: '账号二', health: 'ok', checkin: { outcome: 'captcha' } },
    { key: 'k3', label: '账号三', health: 'ok' },
    { key: 'k4', label: '账号四', health: 'ok' },
  ]
  const keepalive = [
    { key: 'k3', lastOutcome: 'failed', lastAttemptAt: NOW - 3600e3 },
    { key: 'k4', lastOutcome: 'ok', lastAttemptAt: NOW - 3600e3 },
  ]
  const h = buildHealth({ accounts, keepalive, now: NOW })
  assert.equal(h.abnormal, 3)
  const byKey = Object.fromEntries(h.items.map((i) => [i.key, i.reason]))
  assert.match(byKey.k1, /令牌失效/)
  assert.match(byKey.k2, /验证码/)
  assert.match(byKey.k3, /保活/)
})

test('buildHealth 不把早于 24 小时的保活失败算成当前异常', () => {
  const accounts = [{ key: 'k1', label: '账号一', health: 'ok' }]
  const keepalive = [{ key: 'k1', lastOutcome: 'failed', lastAttemptAt: NOW - 3 * DAY }]
  const h = buildHealth({ accounts, keepalive, now: NOW })
  assert.equal(h.abnormal, 0)
})

test('buildHealth 正常账号不算异常', () => {
  const accounts = [{ key: 'k1', label: '账号一', health: 'ok', checkin: { outcome: 'ok' } }]
  const h = buildHealth({ accounts, keepalive: [], now: NOW })
  assert.equal(h.abnormal, 0)
  assert.deepEqual(h.items, [])
})

test('buildAlerts 按阈值挑出快到期的登录态与积分包', () => {
  const accounts = [
    { key: 'k1', label: '账号一', expiresAt: NOW + 3 * DAY, packages: [] },
    { key: 'k2', label: '账号二', expiresAt: NOW + 30 * DAY, packages: [] },
    {
      key: 'k3',
      label: '账号三',
      expiresAt: NOW + 30 * DAY,
      packages: [{ name: '月度包', runsOutAt: NOW + 2 * DAY }],
    },
  ]
  const alerts = buildAlerts({ accounts, warnDays: 7, now: NOW })
  assert.equal(alerts.length, 2)
  const kinds = alerts.map((a) => a.kind).sort()
  assert.deepEqual(kinds, ['credits', 'login'])
  const login = alerts.find((a) => a.kind === 'login')
  assert.equal(login.key, 'k1')
  assert.equal(login.daysLeft, 3)
  assert.match(login.text, /3 天后过期/)
})

test('buildAlerts 阈值越大覆盖越多', () => {
  const accounts = [{ key: 'k1', label: '账号一', expiresAt: NOW + 20 * DAY, packages: [] }]
  assert.equal(buildAlerts({ accounts, warnDays: 7, now: NOW }).length, 0)
  assert.equal(buildAlerts({ accounts, warnDays: 30, now: NOW }).length, 1)
})

test('buildDigest 汇总签到数、消耗、异常与到期数', () => {
  const d = buildDigest({
    accounts: [{ key: 'k1' }, { key: 'k2' }],
    health: { abnormal: 1 },
    alerts: [{ key: 'k1' }],
    signed: 1,
    today: '2026-12-04',
    earned: 20,
    used: 35,
  })
  assert.equal(d.total, 2)
  assert.equal(d.signed, 1)
  assert.equal(d.used, 35)
  assert.equal(d.earned, 20)
  assert.equal(d.abnormal, 1)
  assert.equal(d.expiring, 1)
  assert.match(d.text, /今天签到 1\/2/)
  assert.match(d.text, /1 个账号需要处理/)
  assert.match(d.text, /1 项快到期/)
})

test('buildDigest 没有账号时给出可读结论', () => {
  const d = buildDigest({ accounts: [], health: { abnormal: 0 }, alerts: [], signed: 0 })
  assert.match(d.text, /还没有账号/)
})

test('isSignedToday 认三种签到记录形态', () => {
  const today = '2026-12-04'
  // 原生签到写 date
  assert.equal(isSignedToday({ date: today, outcome: 'claimed' }, today), true)
  assert.equal(isSignedToday({ date: '2026-12-03', outcome: 'claimed' }, today), false)
  // provider 面板写 day
  assert.equal(isSignedToday({ day: today, outcome: 'claimed' }, today), true)
  // 手动签到只有 at
  assert.equal(isSignedToday({ at: Date.parse('2026-12-04T02:00:00Z'), outcome: 'done' }, today), true)
  assert.equal(isSignedToday({ at: Date.parse('2026-12-03T02:00:00Z'), outcome: 'done' }, today), false)
  // 没有记录不算签过
  assert.equal(isSignedToday(null, today), false)
  assert.equal(isSignedToday({}, today), false)
})
