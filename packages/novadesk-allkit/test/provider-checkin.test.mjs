// provider-checkin 单测：Trae CN / Qoder CN 手动签到的分诊逻辑。
// 用 mock fetch 覆盖官方接口的已签 / 领取成功 / 9074 / 9095 / 401 / 无活动分支。
//
// 作者：sunnychen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _internal } from '../lib/provider-checkin.mjs'

const { traeCheckinOne, qoderCheckinOne, ugDevice } = _internal

const ok = (body, status = 200) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })

// 覆盖 globalThis.fetch 跑一次；handler 按 (url, init) 返回伪响应。
async function withFetch(handler, fn) {
  const orig = globalThis.fetch
  globalThis.fetch = async (url, init) => handler(String(url), init)
  try {
    return await fn()
  } finally {
    globalThis.fetch = orig
  }
}

const TRAE_AUTH = { access: 'jwt-token', uid: 'u-trae-1', deviceId: '123456789012345' }

test('trae: 状态页 checked_in → done 且带额度', async () => {
  const r = await withFetch(
    (url) => {
      if (url.endsWith('/status')) return ok({ checked_in: true, credits: 100 })
      throw new Error('不应调用 claim')
    },
    () => traeCheckinOne(TRAE_AUTH),
  )
  assert.equal(r.outcome, 'done')
  assert.equal(r.credit, 100)
})

test('trae: 未签 → claim 成功 → 再读状态已签 = claimed', async () => {
  let statusCalls = 0
  const r = await withFetch(
    (url) => {
      if (url.endsWith('/status')) {
        statusCalls++
        return ok(statusCalls === 1 ? { checked_in: false, enable: true } : { checked_in: true, credits: 100 })
      }
      if (url.endsWith('/claim')) return ok({ code: 0, credits: 100 })
      throw new Error('unexpected ' + url)
    },
    () => traeCheckinOne(TRAE_AUTH),
  )
  assert.equal(r.outcome, 'claimed')
  assert.equal(r.credit, 100)
})

test('trae: claim 返回 9095 → ineligible', async () => {
  const r = await withFetch(
    (url) => {
      if (url.endsWith('/status')) return ok({ checked_in: false, enable: true })
      if (url.endsWith('/claim')) return ok({ code: 9095, message: '该设备今天已签到' })
      throw new Error('unexpected ' + url)
    },
    () => traeCheckinOne(TRAE_AUTH),
  )
  assert.equal(r.outcome, 'ineligible')
})

test('trae: claim 9074 → 无客户端头再签一次成功 → claimed', async () => {
  let claimCalls = 0
  let statusCalls = 0
  const r = await withFetch(
    (url) => {
      if (url.endsWith('/status')) {
        statusCalls++
        return ok(statusCalls === 1 ? { checked_in: false, enable: true } : { checked_in: true, credits: 50 })
      }
      if (url.endsWith('/claim')) {
        claimCalls++
        return claimCalls === 1 ? ok({ code: 9074, message: '设备校验失败' }) : ok({ code: 0, credits: 50 })
      }
      throw new Error('unexpected ' + url)
    },
    () => traeCheckinOne(TRAE_AUTH),
  )
  assert.equal(claimCalls, 2)
  assert.equal(r.outcome, 'claimed')
  assert.equal(r.credit, 50)
})

test('trae: 状态页 401 → failed（登录过期）', async () => {
  const r = await withFetch(
    (url) => (url.endsWith('/status') ? ok('unauthorized', 401) : ok({})),
    () => traeCheckinOne(TRAE_AUTH),
  )
  assert.equal(r.outcome, 'failed')
})

test('qoder: 有 CLAIMABLE 活动 → claim CLAIMED = claimed', async () => {
  const r = await withFetch(
    (url, init) => {
      if (url.endsWith('/campaigns')) {
        return ok({
          campaigns: [
            {
              campaignId: 'c1',
              actionType: 'CLAIM_BENEFIT',
              claimStatus: 'CLAIMABLE',
              startAt: '2020-01-01T00:00:00Z',
              endAt: '2099-01-01T00:00:00Z',
              benefit: { amount: 50 },
            },
          ],
        })
      }
      if (url.endsWith('/c1/claim') && init?.method === 'POST') return ok({ status: 'CLAIMED', benefit: { amount: 50 } })
      throw new Error('unexpected ' + url)
    },
    () => qoderCheckinOne({ deviceToken: 'dt-1' }),
  )
  assert.equal(r.outcome, 'claimed')
  assert.equal(r.credit, 50)
})

test('qoder: 活动已 CLAIMED 且进行中 → done', async () => {
  const r = await withFetch(
    () =>
      ok({
        campaigns: [
          {
            campaignId: 'c1',
            actionType: 'CLAIM_BENEFIT',
            claimStatus: 'CLAIMED',
            startAt: '2020-01-01T00:00:00Z',
            endAt: '2099-01-01T00:00:00Z',
            benefit: { amount: 50 },
          },
        ],
      }),
    () => qoderCheckinOne({ deviceToken: 'dt-1' }),
  )
  assert.equal(r.outcome, 'done')
  assert.equal(r.credit, 50)
})

test('qoder: 无活动 → ineligible', async () => {
  const r = await withFetch(
    () => ok({ campaigns: [] }),
    () => qoderCheckinOne({ deviceToken: 'dt-1' }),
  )
  assert.equal(r.outcome, 'ineligible')
})

test('qoder: campaigns 401 → failed', async () => {
  const r = await withFetch(
    () => ok('unauthorized', 401),
    () => qoderCheckinOne({ deviceToken: 'dt-1' }),
  )
  assert.equal(r.outcome, 'failed')
})

test('qoder: 没有 deviceToken → inactive', async () => {
  const r = await qoderCheckinOne({})
  assert.equal(r.outcome, 'inactive')
})

test('ugDevice: 15 位透传、非 15 位稳定派生 15 位数字', () => {
  assert.equal(ugDevice({ deviceId: '123456789012345' }), '123456789012345')
  const a = ugDevice({ deviceId: 'abc', uid: 'u1' })
  const b = ugDevice({ deviceId: 'abc', uid: 'u1' })
  assert.match(a, /^\d{15}$/)
  assert.equal(a, b)
})
