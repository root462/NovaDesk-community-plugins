// provider-transfer 单测：导出、dry-run、真写隔离、坏 JSON、不支持 provider、pending 消费。
// 用临时 NOVADESK_CONFIG_DIR 隔离，绝不碰真实 plugin-auth.json。
// 作者：sunnychen
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'allkit-pt-'))
process.env.NOVADESK_CONFIG_DIR = dir
const AUTH = join(dir, 'plugin-auth.json')

function seedAuth(obj) {
  writeFileSync(AUTH, JSON.stringify(obj, null, 2), 'utf8')
}
const BASE = {
  accounts: {
    'trae-cn': { auth: { accountId: 'Sunny_Chen', uid: 'u1', access: 'tok1', refresh: 'r1', expires: 111 } },
    'trae-cn#bfdpol': { auth: { accountId: 'User2', uid: 'u2', access: 'tok2' } },
    'qoder-cn': { auth: { uid: 'q1', accountId: 'Q1', deviceToken: 'dt1' } },
    workbuddy: { auth: { access: 'wb', uid: 'w1' } },
  },
}
seedAuth(BASE)

const mod = await import('../lib/provider-transfer.mjs')
const { exportAccounts, importAccounts, parseExportText, consumePendingProviderExport, providerTransferSummary } = mod

test('导出只含指定 provider，令牌字段保留', () => {
  seedAuth(BASE)
  const r = exportAccounts('trae-cn')
  assert.equal(r.ok, true)
  assert.equal(r.count, 2)
  const file = JSON.parse(readFileSync(r.file, 'utf8'))
  assert.equal(file.provider, 'trae-cn')
  const keys = file.accounts.map((a) => a.key).sort()
  assert.deepEqual(keys, ['trae-cn', 'trae-cn#bfdpol'])
  assert.ok(!file.accounts.some((a) => a.key.startsWith('qoder')))
  const a0 = file.accounts.find((a) => a.key === 'trae-cn')
  assert.equal(a0.auth.access, 'tok1')
  assert.equal(a0.auth.refresh, 'r1')
})

test('qoder 导出保留 deviceToken', () => {
  seedAuth(BASE)
  const r = exportAccounts('qoder-cn')
  assert.equal(r.count, 1)
  const file = JSON.parse(readFileSync(r.file, 'utf8'))
  assert.equal(file.accounts[0].auth.deviceToken, 'dt1')
})

test('导入 dry-run 不写库', () => {
  seedAuth(BASE)
  const before = readFileSync(AUTH, 'utf8')
  const r = importAccounts('trae-cn', [{ key: '', auth: { uid: 'new1', accountId: 'New', access: 'ntok' } }], { dryRun: true })
  assert.equal(r.ok, true)
  assert.equal(r.dryRun, true)
  assert.equal(r.toWrite, 1)
  assert.equal(readFileSync(AUTH, 'utf8'), before)
})

test('真写只影响目标 provider，其它 provider 原样保留', () => {
  seedAuth(BASE)
  const r = importAccounts('trae-cn', [{ key: 'trae-cn#bfdpol', auth: { access: 'tok2b', uid: 'u2' } }], { dryRun: false })
  assert.equal(r.written, 1)
  const after = JSON.parse(readFileSync(AUTH, 'utf8')).accounts
  assert.equal(after['trae-cn#bfdpol'].auth.access, 'tok2b')
  assert.equal(after['trae-cn#bfdpol'].auth.accountId, 'User2') // 与旧值合并，未丢
  assert.equal(after.workbuddy.auth.access, 'wb')
  assert.equal(after['qoder-cn'].auth.deviceToken, 'dt1')
})

test('新账号无键时生成 <provider>#hash，不动已有账号', () => {
  seedAuth(BASE)
  const r = importAccounts('qoder-cn', [{ auth: { uid: 'q2', accountId: 'Q2', deviceToken: 'dt2' } }], { dryRun: false })
  assert.equal(r.written, 1)
  const newKey = r.accounts[0].key
  assert.ok(newKey.startsWith('qoder-cn#'))
  const after = JSON.parse(readFileSync(AUTH, 'utf8')).accounts
  assert.equal(after[newKey].auth.deviceToken, 'dt2')
  assert.equal(after['qoder-cn'].auth.deviceToken, 'dt1')
})

test('parseExportText 兼容裸数组 / {accounts} / 单对象 / 坏 JSON', () => {
  assert.ok(parseExportText('not json').error.length > 0)
  assert.equal(parseExportText(JSON.stringify([{ uid: 'a', access: 't' }])).records.length, 1)
  assert.equal(parseExportText(JSON.stringify({ accounts: [{ uid: 'a', access: 't' }] })).records.length, 1)
  assert.equal(parseExportText(JSON.stringify({ uid: 'a', access: 't' })).records.length, 1)
})

test('不支持的 provider 抛错', () => {
  assert.throws(() => exportAccounts('minimax-code'), /不支持的 provider/)
})

test('consumePendingProviderExport 带 provider 才执行并写汇总', () => {
  seedAuth(BASE)
  const r = consumePendingProviderExport({ pendingProviderExport: { at: Date.now(), provider: 'trae-cn' } })
  assert.ok(r.pending > 0)
  assert.equal(r.ok, true)
  const sum = providerTransferSummary('trae-cn')
  assert.ok(sum.lastExport && sum.lastExport.ok)
})
