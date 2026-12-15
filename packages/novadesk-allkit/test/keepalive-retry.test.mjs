// 失败重试与「需重登」判定的单测：不联网、不写真实配置目录。
// 覆盖 CARD-02：非鉴权失败有限重试、鉴权失败标 needsRelogin 并停手、resting 不计失败。
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isAuthFailure,
  scheduleAfterAttempt,
  runOnce,
  readKeepaliveState,
  DEFAULT_SETTINGS,
} from '../lib/provider-keepalive.mjs'

const MIN = 60_000
const HOUR = 3_600_000

function tmpFile() {
  const dir = mkdtempSync(join(tmpdir(), 'allkit-ka-retry-'))
  return { dir, file: join(dir, 'state.json'), auth: join(dir, 'plugin-auth.json') }
}

test('isAuthFailure 认 401/403 与吊销类文本', () => {
  assert.equal(isAuthFailure(401, ''), true)
  assert.equal(isAuthFailure(403, ''), true)
  assert.equal(isAuthFailure(0, 'refresh token revoked'), true)
  assert.equal(isAuthFailure(0, 'invalid_grant'), true)
  assert.equal(isAuthFailure(400, 'authentication failed'), true)
  assert.equal(isAuthFailure(500, 'internal server error'), false)
  assert.equal(isAuthFailure(0, 'ECONNRESET'), false)
})

test('scheduleAfterAttempt：鉴权失败标需重登并 park 到 unknownInterval', () => {
  const now = 1_000_000_000_000
  const r = scheduleAfterAttempt({ ok: false, outcome: 'failed', status: 401, error: 'refused (401)', consecutiveFail: 0, settings: { jitterSec: 0 }, now, account: { key: 'a', provider: 'workbuddy', expires: now + HOUR } })
  assert.equal(r.needsRelogin, true)
  assert.equal(r.consecutiveFail, 1)
  assert.equal(r.nextDueAt, now + DEFAULT_SETTINGS.unknownIntervalMs)
})

test('scheduleAfterAttempt：非鉴权失败短间隔重试，连续 6 次后退避', () => {
  const now = 1_000_000_000_000
  const acc = { key: 'a', provider: 'trae-cn', expires: now + HOUR }
  const one = scheduleAfterAttempt({ ok: false, outcome: 'failed', status: 503, error: 'upstream', consecutiveFail: 0, settings: { jitterSec: 0 }, now, account: acc })
  assert.equal(one.needsRelogin, false)
  assert.equal(one.consecutiveFail, 1)
  assert.equal(one.nextDueAt, now + DEFAULT_SETTINGS.retryMs)
  // 第 6 次（consecutiveFail 由 5 起算）退避到 unknownInterval
  const six = scheduleAfterAttempt({ ok: false, outcome: 'failed', status: 503, error: 'upstream', consecutiveFail: 5, settings: { jitterSec: 0 }, now, account: acc })
  assert.equal(six.consecutiveFail, 6)
  assert.equal(six.nextDueAt, now + DEFAULT_SETTINGS.unknownIntervalMs)
})

test('scheduleAfterAttempt：resting 不算失败，按到期正常排期', () => {
  const now = 1_000_000_000_000
  const acc = { key: 'a', provider: 'workbuddy', expires: now + 5 * HOUR }
  const r = scheduleAfterAttempt({ ok: false, outcome: 'resting', status: 429, error: 'rests until ...', consecutiveFail: 3, settings: { jitterSec: 0 }, now, account: acc })
  assert.equal(r.consecutiveFail, 0)
  assert.equal(r.needsRelogin, false)
  assert.ok(r.nextDueAt > now) // 正常到期排期，不是 retry
})

test('runOnce 401 失败：记 needsRelogin + 停手，不再排到令牌到期', async () => {
  const { dir, file, auth } = tmpFile()
  try {
    const now = 1_000_000_000_000
    writeFileSync(auth, JSON.stringify({ accounts: {} }))
    const accounts = [{ key: 'workbuddy#bad', provider: 'workbuddy', accountId: '135****2796', expires: now + 5 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { 'workbuddy#bad': { nextDueAt: now - 1 } }, events: [] }
    const fetchStub = async () => ({ ok: false, status: 401, headers: { get: () => null }, text: async () => 'refused this account (401); refresh token revoked (http 401)' })
    await runOnce({ accounts, settings: { enabled: true, jitterSec: 0 }, state, now, fetchImpl: fetchStub, modelFor: () => 'workbuddy/hy4flash-free', base: 'http://x', file, authFile: auth })
    const st = readKeepaliveState(file).byAccount['workbuddy#bad']
    assert.equal(st.lastOutcome, 'failed')
    assert.equal(st.needsRelogin, true)
    assert.equal(st.consecutiveFail, 1)
    assert.ok(st.nextDueAt <= now + DEFAULT_SETTINGS.unknownIntervalMs + 1000)
    assert.ok(st.nextDueAt < now + 24 * HOUR) // 不再排到 12-30 那种远未来
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runOnce 500 失败：短间隔重试，needsRelogin 为假', async () => {
  const { dir, file, auth } = tmpFile()
  try {
    const now = 1_000_000_000_000
    writeFileSync(auth, JSON.stringify({ accounts: {} }))
    const accounts = [{ key: 'trae-cn#a', provider: 'trae-cn', accountId: 'a', expires: now + 2 * MIN }]
    const state = { settings: { enabled: true, jitterSec: 0 }, byAccount: { 'trae-cn#a': { nextDueAt: now - 1 } }, events: [] }
    const fetchStub = async () => ({ ok: false, status: 500, headers: { get: () => null }, text: async () => 'boom' })
    await runOnce({ accounts, settings: { enabled: true, jitterSec: 0 }, state, now, fetchImpl: fetchStub, modelFor: () => 'trae-cn/glm-5.3-flash', base: 'http://x', file, authFile: auth })
    const st = readKeepaliveState(file).byAccount['trae-cn#a']
    assert.equal(st.needsRelogin, false)
    assert.equal(st.consecutiveFail, 1)
    assert.equal(st.nextDueAt, now + DEFAULT_SETTINGS.retryMs)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
