// 到期预警阈值只有一个来源：options.expiryWarnDays。
//
// 早先 lib/view.mjs 的 buildReminders 把 7 天写死，而 lib/insights.mjs 的
// buildAlerts 读配置：用户在页面上改天数，摘要的「N 项快到期」变了，
// reminders 却不动。这里钉住两者同源。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'allkit-warn-'))
const authFile = join(dir, 'plugin-auth.json')
const stateFile = join(dir, 'state.json')

const DAY = 86400e3
// 一个 10 天后过期、一个 30 天后过期
const accounts = {
  'workbuddy#soon': { type: 'oauth', access: 'A', refresh: 'R', expires: Date.now() + 10 * DAY, accountId: '十天', uid: 'u1', domain: 'www.workbuddy.cn' },
  'workbuddy#far': { type: 'oauth', access: 'B', refresh: 'R2', expires: Date.now() + 30 * DAY, accountId: '三十天', uid: 'u2', domain: 'www.workbuddy.cn' },
}
writeFileSync(authFile, JSON.stringify(accounts))
writeFileSync(stateFile, JSON.stringify({ accounts: {} }))

// lib/pools.mjs 的 CONFIG_DIR 在 import 时求值，必须先摆好环境再动态 import；
// buildMinimax / buildExtra 读的是全局 AUTH_FILE，不是 viewOf 的入参。
process.env.NOVADESK_CONFIG_DIR = dir
const { viewOf } = await import('../lib/view.mjs')

test.after(() => {
  delete process.env.NOVADESK_CONFIG_DIR
  rmSync(dir, { recursive: true, force: true })
})

const remindersOf = async (expiryWarnDays) => {
  const view = await viewOf({ authFile, stateFile, fetchQuota: false, fetchTasks: false, options: { expiryWarnDays } })
  return view.reminders
}

test('阈值 7 天：10 天后过期的账号不出现', async () => {
  const rs = await remindersOf(7)
  assert.equal(rs.filter((r) => r.type === 'login').length, 0)
})

test('阈值 15 天：10 天后过期的账号出现', async () => {
  const rs = await remindersOf(15)
  const login = rs.filter((r) => r.type === 'login')
  assert.equal(login.length, 1)
  assert.equal(login[0].account, '十天')
  assert.match(login[0].text, /登录令牌 10 天后过期/)
})

test('阈值 30 天：两个账号都出现', async () => {
  const rs = await remindersOf(30)
  assert.equal(rs.filter((r) => r.type === 'login').length, 2)
})

test('阈值被钳在 1–30：0 视为默认 7，99 视为 30', async () => {
  assert.equal((await remindersOf(0)).filter((r) => r.type === 'login').length, 0)
  assert.equal((await remindersOf(99)).filter((r) => r.type === 'login').length, 2)
})

test('reminders 与 alerts 的登录类条目数一致（同一阈值）', async () => {
  for (const days of [7, 15, 30]) {
    const view = await viewOf({ authFile, stateFile, fetchQuota: false, fetchTasks: false, options: { expiryWarnDays: days } })
    const loginAlerts = view.alerts.filter((a) => a.kind === 'login').length
    const loginReminders = view.reminders.filter((r) => r.type === 'login').length
    assert.equal(loginReminders, loginAlerts, `阈值 ${days} 天时两者应相等`)
  }
})
