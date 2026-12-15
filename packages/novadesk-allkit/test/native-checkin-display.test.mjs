// CARD-09 附带：账号卡上的签到状态显示，原生当天成功时必须显示原生那条，
// 不能被手动结果盖住（手动结果盖上去会让人以为是自己签的，其实可能是 novadesk 签的）。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TODAY = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

// CONFIG_DIR 在 import 时求值，所以先铺好目录和文件，再动态 import 业务模块。
const HOME = mkdtempSync(join(tmpdir(), 'allkit-c09d-'))
const CFG = join(HOME, '.config', 'novadesk')
mkdirSync(CFG, { recursive: true })
process.env.NOVADESK_CONFIG_DIR = CFG

const { buildExtra } = await import('../lib/extra-providers.mjs')

const ACCOUNTS = {
  'trae-cn': { auth: { access: 'jwt', uid: 'u1', deviceId: '123456789012345', accountId: 'acc1' } },
}

function scene({ native = {}, manual = {} }) {
  writeFileSync(join(CFG, 'plugin-auth.json'), JSON.stringify({ accounts: ACCOUNTS }))
  writeFileSync(join(CFG, 'plugin-checkin.json'), JSON.stringify(native))
  writeFileSync(join(CFG, 'allkit-provider-checkin.json'), JSON.stringify({ at: Date.now(), lastAskedAt: 0, byProvider: manual }))
  writeFileSync(join(CFG, 'quotas.json'), JSON.stringify({}))
  writeFileSync(join(CFG, 'credits-daily.json'), JSON.stringify({}))
}

test.after(() => {
  rmSync(HOME, { recursive: true, force: true })
})

test('原生今天成功 + 手动也成功 → 显示原生那条', () => {
  scene({
    native: { 'trae-cn|trae-cn': { day: TODAY, outcome: 'claimed', credit: 100, streak: 5 } },
    manual: { 'trae-cn': { 'trae-cn': { day: TODAY, outcome: 'claimed', credit: 999, streak: 1 } } },
  })
  const ex = buildExtra('trae-cn')
  assert.equal(ex.accounts.length, 1)
  const ck = ex.accounts[0].checkin
  assert.equal(ck.isToday, true)
  assert.equal(ck.credit, 100, '应该显示原生的 100 积分，不是手动的 999')
  assert.equal(ck.streak, 5)
  assert.equal(ex.stats.claimedToday, 1)
})

test('原生今天失败（ineligible）+ 手动成功 → 显示手动那条', () => {
  scene({
    native: { 'trae-cn|trae-cn': { day: TODAY, outcome: 'ineligible', credit: 0 } },
    manual: { 'trae-cn': { 'trae-cn': { day: TODAY, outcome: 'claimed', credit: 100, streak: 2 } } },
  })
  const ex = buildExtra('trae-cn')
  const ck = ex.accounts[0].checkin
  assert.equal(ck.outcome, 'claimed')
  assert.equal(ck.credit, 100)
  assert.equal(ck.isToday, true)
  assert.equal(ex.stats.claimedToday, 1)
})

test('原生记录是昨天的 + 手动今天成功 → 显示手动那条', () => {
  const y = new Date(Date.now() + 8 * 3600e3 - 86400e3).toISOString().slice(0, 10)
  scene({
    native: { 'trae-cn|trae-cn': { day: y, outcome: 'claimed', credit: 100 } },
    manual: { 'trae-cn': { 'trae-cn': { day: TODAY, outcome: 'claimed', credit: 100 } } },
  })
  const ex = buildExtra('trae-cn')
  assert.equal(ex.accounts[0].checkin.isToday, true)
  assert.equal(ex.accounts[0].checkin.outcome, 'claimed')
})
