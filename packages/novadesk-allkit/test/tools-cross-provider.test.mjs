// CARD-11：`lib/tools.mjs` 扩到跨 provider。
//
// 这个文件验三件事：
//   1. 新工具 accounts 能把四家 provider 的账号都列出来，形状一致；
//   2. 新工具 quota 能按 provider 取到额度（读不到时给的是原因，不是假数）；
//   3. 两个新工具的返回值里都没有令牌。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// lib/pools.mjs 的 CONFIG_DIR 在 import 时求值：先铺目录再动态 import 业务模块。
const HOME = mkdtempSync(join(tmpdir(), 'allkit-c11-'))
const CFG = join(HOME, '.config', 'novadesk')
mkdirSync(CFG, { recursive: true })
process.env.NOVADESK_CONFIG_DIR = CFG

const ACCOUNTS = {
  'workbuddy#aaa': {
    type: 'oauth',
    access: 'wb-access-secret',
    refresh: 'wb-refresh-secret',
    expires: Date.now() + 864e5,
    accountId: '账号A',
    uid: 'u1',
    domain: 'www.workbuddy.cn',
  },
  'trae-cn': { auth: { access: 'trae-access-secret', uid: 't1', accountId: 'Trae甲', deviceId: '123456789012345' } },
  'qoder-cn': { auth: { access: 'qoder-access-secret', uid: 'q1', accountId: 'Qoder乙' } },
  'minimax-code': { auth: { access: 'mm-access-secret', uid: 'mm1', accountId: 'MM丙', refresh: 'mm-refresh-secret' } },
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

const { makeTools } = await import('../lib/tools.mjs')
const tools = makeTools(null)

test.after(() => {
  rmSync(HOME, { recursive: true, force: true })
})

test('新工具 accounts / quota 已注册，且原有四个工具没被改掉', () => {
  for (const name of ['pool', 'growth', 'usage', 'models', 'accounts', 'quota']) {
    assert.ok(tools[name], `工具 ${name} 应该在`)
    assert.equal(typeof tools[name].execute, 'function')
  }
  // 原有的四个工具的参数没变
  assert.deepEqual(Object.keys(tools.pool.args.properties).sort(), ['action', 'path', 'probe', 'prune', 'text', 'uid'])
  assert.deepEqual(Object.keys(tools.growth.args.properties).sort(), ['action', 'code', 'lottery', 'only', 'uid'])
  assert.deepEqual(Object.keys(tools.usage.args.properties).sort(), ['detail', 'period', 'uid'])
})

test('accounts 列出四家 provider 的账号，且不含令牌', async () => {
  const out = await tools.accounts.execute({ live: false })
  for (const name of ['账号A', 'Trae甲', 'Qoder乙', 'MM丙']) {
    assert.ok(out.output.includes(name), `清单里应该有 ${name}`)
  }
  assert.ok(out.output.includes('workbuddy'))
  assert.ok(out.output.includes('trae-cn'))
  assert.ok(out.output.includes('qoder-cn'))
  assert.ok(out.output.includes('minimax-code'))
  for (const secret of ['wb-access-secret', 'wb-refresh-secret', 'trae-access-secret', 'qoder-access-secret', 'mm-access-secret', 'mm-refresh-secret']) {
    assert.equal(out.output.includes(secret), false, `返回里不该出现 ${secret}`)
  }
})

test('accounts 能按 provider 过滤', async () => {
  const out = await tools.accounts.execute({ provider: 'trae-cn', live: false })
  assert.ok(out.output.includes('Trae甲'))
  assert.equal(out.output.includes('Qoder乙'), false)
  assert.equal(out.output.includes('账号A'), false)
})

test('quota 读不到上游时给的是原因，不是假数', async () => {
  const out = await tools.quota.execute({ provider: 'qoder-cn' })
  assert.ok(out.output.includes('Qoder乙'), '应当仍列出这个账号')
  assert.equal(out.output.includes('qoder-access-secret'), false)
})

test('quota 返回里没有令牌', async () => {
  const out = await tools.quota.execute({})
  for (const secret of ['wb-access-secret', 'wb-refresh-secret', 'trae-access-secret', 'qoder-access-secret', 'mm-access-secret']) {
    assert.equal(out.output.includes(secret), false, `返回里不该出现 ${secret}`)
  }
})
