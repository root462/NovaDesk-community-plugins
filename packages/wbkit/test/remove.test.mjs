import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeAccount, consumePendingDelete } from '../lib/remove.mjs'

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'wbkit-remove-'))
  const authFile = join(dir, 'auth.json')
  const poolStateFile = join(dir, 'pool-state.json')
  const checkinFile = join(dir, 'checkin.json')
  const tasksDir = join(dir, 'tasks')
  const auth = {
    workbuddy: { type: 'oauth', access: 'A1', uid: 'uid-a', accountId: '账号A', domain: 'www.codebuddy.cn' },
    'workbuddy#bbb': { type: 'oauth', access: 'B1', uid: 'uid-b', accountId: '账号B', domain: 'www.codebuddy.cn' },
    'workbuddy-ai': { type: 'oauth', access: 'C1', uid: 'uid-c', accountId: '账号C', domain: 'www.workbuddy.ai' },
    // 别的插件 / 别的供应商：一根手指都不能碰
    'other-provider': { type: 'oauth', access: 'X', uid: 'uid-x' },
    workbuddyTasks: { type: 'oauth', access: 'T', uid: 'uid-t' },
  }
  writeFileSync(authFile, JSON.stringify(auth, null, 2))
  writeFileSync(poolStateFile, JSON.stringify({
    accounts: {
      workbuddy: { uid: 'uid-a', region: 'cn' },
      'workbuddy#bbb': { uid: 'uid-b', region: 'cn' },
      'workbuddy-ai': { uid: 'uid-c', region: 'intl' },
    },
  }))
  writeFileSync(checkinFile, JSON.stringify({
    accounts: {
      'uid-a': { key: 'workbuddy', uid: 'uid-a', date: '2026-12-14' },
      'workbuddy#bbb': { key: 'workbuddy#bbb', date: '2026-12-14' },
      'uid-c': { key: 'workbuddy-ai', uid: 'uid-c', date: '2026-12-14' },
    },
  }))
  return { dir, authFile, poolStateFile, checkinFile, tasksDir }
}

test('按 key 删除：只删目标，兄弟账号与其它 provider 原样保留', () => {
  const { authFile, poolStateFile, checkinFile, tasksDir } = setup()
  const r = removeAccount({ key: 'workbuddy#bbb', authFile, poolStateFile, checkinFile, tasksDir })
  assert.equal(r.ok, true)
  assert.equal(r.removed.length, 1)
  assert.equal(r.removed[0].key, 'workbuddy#bbb')
  assert.equal(r.removed[0].label, '账号B')
  assert.equal(r.remaining, 2)

  const auth = JSON.parse(readFileSync(authFile, 'utf8'))
  assert.equal(auth['workbuddy#bbb'], undefined)
  assert.equal(auth.workbuddy.uid, 'uid-a')
  assert.equal(auth['workbuddy-ai'].uid, 'uid-c')
  assert.equal(auth['other-provider'].uid, 'uid-x')
  assert.equal(auth.workbuddyTasks.uid, 'uid-t')
  // writeAuth 留的备份
  assert.equal(existsSync(`${authFile}.pool.bak`), true)
})

test('按完整 uid 删除：workbuddy 与 codebuddy 两套前缀下的同一账号一起清', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wbkit-remove-dup-'))
  const authFile = join(dir, 'auth.json')
  writeFileSync(authFile, JSON.stringify({
    workbuddy: { type: 'oauth', access: 'A', uid: 'uid-dup' },
    'codebuddy#k': { type: 'oauth', access: 'B', uid: 'uid-dup' },
    'workbuddy#other': { type: 'oauth', access: 'C', uid: 'uid-other' },
  }))
  const r = removeAccount({
    uid: 'uid-dup',
    authFile,
    poolStateFile: join(dir, 'none.json'),
    checkinFile: join(dir, 'none.json'),
    tasksDir: join(dir, 'tasks'),
  })
  assert.equal(r.ok, true)
  assert.deepEqual(r.removed.map((x) => x.key).sort(), ['codebuddy#k', 'workbuddy'])
  const auth = JSON.parse(readFileSync(authFile, 'utf8'))
  assert.deepEqual(Object.keys(auth), ['workbuddy#other'])
})

test('不存在时 key / uid 都不做前缀模糊匹配', () => {
  const { authFile, poolStateFile, checkinFile, tasksDir } = setup()
  const before = readFileSync(authFile, 'utf8')
  assert.equal(removeAccount({ key: 'workbuddy#nope', authFile, poolStateFile, checkinFile, tasksDir }).ok, false)
  assert.equal(removeAccount({ uid: 'uid-', authFile, poolStateFile, checkinFile, tasksDir }).ok, false)
  assert.equal(readFileSync(authFile, 'utf8'), before)
})

test('两个参数都没给：报错且不写文件', () => {
  const { authFile, poolStateFile, checkinFile, tasksDir } = setup()
  const before = readFileSync(authFile, 'utf8')
  const r = removeAccount({ authFile, poolStateFile, checkinFile, tasksDir })
  assert.equal(r.ok, false)
  assert.match(r.error, /key 或 uid/)
  assert.equal(readFileSync(authFile, 'utf8'), before)
})

test('删除时清掉状态文件里记着它的条目，不相关记录保留', () => {
  const { authFile, poolStateFile, checkinFile, tasksDir } = setup()
  mkdirSync(tasksDir, { recursive: true })
  const actionsFile = join(tasksDir, 'actions.json')
  const tasksAccountsFile = join(tasksDir, 'tasks-accounts.json')
  const historyFile = join(tasksDir, 'history.json')
  writeFileSync(actionsFile, JSON.stringify({
    byUid: { 'uid-a': { action: 'checkin' }, 'workbuddy#bbb': { action: 'growth' }, 'uid-c': { action: 'travel' } },
    lastAt: 1,
  }))
  writeFileSync(tasksAccountsFile, JSON.stringify({ workbuddy: false, 'workbuddy#bbb': false, 'uid-c': false }))
  writeFileSync(historyFile, JSON.stringify([{ uid: 'uid-a', leg: 'growth' }]))

  const r = removeAccount({ key: 'workbuddy#bbb', authFile, poolStateFile, checkinFile, tasksDir })
  assert.equal(r.ok, true)
  assert.deepEqual(r.warnings, [])

  const poolState = JSON.parse(readFileSync(poolStateFile, 'utf8'))
  assert.equal(poolState.accounts['workbuddy#bbb'], undefined)
  assert.equal(poolState.accounts.workbuddy.uid, 'uid-a')

  const checkin = JSON.parse(readFileSync(checkinFile, 'utf8'))
  assert.equal(checkin.accounts['workbuddy#bbb'], undefined)
  assert.equal(checkin.accounts['uid-a'].date, '2026-12-14')

  const actions = JSON.parse(readFileSync(actionsFile, 'utf8'))
  assert.equal(actions.byUid['workbuddy#bbb'], undefined)
  assert.equal(actions.lastAt, 1)

  const tk = JSON.parse(readFileSync(tasksAccountsFile, 'utf8'))
  assert.equal(tk['workbuddy#bbb'], undefined)
  assert.equal(tk.workbuddy, false)

  // 历史记录保留
  assert.equal(JSON.parse(readFileSync(historyFile, 'utf8')).length, 1)
})

test('页面 pendingDelete：消费一次成功，同一个时间戳不重复执行', () => {
  const { authFile, poolStateFile, checkinFile, tasksDir } = setup()
  const stateFile = join(tasksDir, 'delete-state.json')
  const opts = { authFile, poolStateFile, checkinFile, tasksDir, stateFile, restart: false }

  assert.equal(consumePendingDelete({}, opts).skipped, 'no-request')

  const at = 1700000000000
  const r = consumePendingDelete({ pendingDelete: { at, key: 'workbuddy#bbb' } }, opts)
  assert.equal(r.pending, at)
  assert.equal(r.ok, true)
  assert.equal(r.removed[0].key, 'workbuddy#bbb')
  assert.equal(JSON.parse(readFileSync(authFile, 'utf8'))['workbuddy#bbb'], undefined)
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).lastAt, at)

  // 同一个 at 再来一次：当作过期请求，不再删第二个账号
  const again = consumePendingDelete({ pendingDelete: { at, key: 'workbuddy' } }, opts)
  assert.equal(again.skipped, 'stale')
  assert.equal(JSON.parse(readFileSync(authFile, 'utf8')).workbuddy.uid, 'uid-a')
})
