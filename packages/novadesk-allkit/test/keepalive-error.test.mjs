// 保活失败原因要透到页面上：用户看到的是「invalid_grant: refresh token revoked」，
// 而不是一句「登录态可能已失效」。同时保证敏感片段不外泄。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'allkit-kaerr-'))
process.env.NOVADESK_CONFIG_DIR = dir
writeFileSync(join(dir, 'plugin-auth.json'), JSON.stringify({}))

const { buildHealth } = await import('../lib/insights.mjs')
const { probeOnce, redactSecrets, keepaliveSummary } = await import('../lib/provider-keepalive.mjs')

const NOW = Date.UTC(2026, 0, 1, 0, 0, 0)

test.after(() => {
  delete process.env.NOVADESK_CONFIG_DIR
  rmSync(dir, { recursive: true, force: true })
})

test('保活失败时摘要带出上游真实原因', () => {
  const accounts = [{ key: 'k1', label: '账号一', health: 'ok' }]
  const keepalive = [{
    key: 'k1',
    lastOutcome: 'failed',
    lastAttemptAt: NOW - 3600e3,
    lastError: 'invalid_grant: refresh token revoked (http 401)',
  }]
  const h = buildHealth({ accounts, keepalive, now: NOW })
  assert.equal(h.abnormal, 1)
  assert.match(h.items[0].reason, /invalid_grant/)
  assert.match(h.items[0].reason, /保活失败/)
})

test('没有原因文本时退回笼统文案', () => {
  const accounts = [{ key: 'k1', label: '账号一', health: 'ok' }]
  const keepalive = [{ key: 'k1', lastOutcome: 'failed', lastAttemptAt: NOW - 3600e3 }]
  const h = buildHealth({ accounts, keepalive, now: NOW })
  assert.match(h.items[0].reason, /登录态可能已失效/)
})

test('原因里的令牌片段被抹掉', () => {
  const accounts = [{ key: 'k1', label: '账号一', health: 'ok' }]
  const keepalive = [{
    key: 'k1',
    lastOutcome: 'failed',
    lastAttemptAt: NOW - 3600e3,
    lastError: '401 Bearer eyJhbGciOiJIUzI1NiJ9.abcdef refresh_token=rt-9f8e7d6c access=at-112233',
  }]
  const h = buildHealth({ accounts, keepalive, now: NOW })
  const reason = h.items[0].reason
  assert.equal(reason.includes('eyJhbGciOiJIUzI1NiJ9'), false)
  assert.equal(reason.includes('rt-9f8e7d6c'), false)
  assert.equal(reason.includes('at-112233'), false)
  assert.match(reason, /保活失败/)
})

test('redactSecrets 覆盖常见形态', () => {
  assert.equal(redactSecrets('Bearer abc.def-ghi'), 'Bearer ***')
  assert.equal(redactSecrets('sk-abcdef123456'), 'sk-***')
  assert.equal(redactSecrets('refresh_token=xyz'), 'refresh_token=***')
  assert.equal(redactSecrets('access: 789'), 'access: ***')
  assert.equal(redactSecrets('invalid_grant: refresh token revoked (http 401)'), 'invalid_grant: refresh token revoked (http 401)')
})

test('HTTP 非 2xx 的响应体原因被放进 error（原来这里是空串）', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => null },
    text: async () => '{"error":"invalid_grant: refresh token revoked"}',
  })
  const r = await probeOnce({ base: 'http://x', model: 'm', fetchImpl })
  assert.equal(r.outcome, 'failed')
  assert.match(r.error, /invalid_grant/)
})

test('网络异常的原因也进 error', async () => {
  const fetchImpl = async () => { throw new Error('fetch failed: ECONNREFUSED') }
  const r = await probeOnce({ base: 'http://x', model: 'm', fetchImpl })
  assert.equal(r.outcome, 'failed')
  assert.match(r.error, /ECONNREFUSED/)
})

test('provider 级汇总带 lastError（页面保活条要用）', () => {
  const s = keepaliveSummary({
    settings: { enabled: true },
    byAccount: {
      'workbuddy#a': { provider: 'workbuddy', lastOutcome: 'failed', lastError: 'boom', lastAttemptAt: 100, attempts: 1, renewals: 0, nextDueAt: 0 },
      'workbuddy#b': { provider: 'workbuddy', lastOutcome: 'ok', lastError: '', lastAttemptAt: 50, attempts: 1, renewals: 1, nextDueAt: 0 },
    },
  })
  assert.equal(s.byProvider.workbuddy.lastError, 'boom')
})
