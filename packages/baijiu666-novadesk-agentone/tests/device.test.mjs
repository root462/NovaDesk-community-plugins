import test from "node:test"
import assert from "node:assert/strict"

import { requestDeviceCode, waitForDeviceToken } from "../src/device.mjs"
import { CODES } from "../src/errors.mjs"

const TOKEN = "TESTONLYaaaaaaaaaaaaaaaaaaaaaaaa"

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function fakeFetch(responses) {
  const calls = []
  let index = 0
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null, headers: init?.headers })
    const next = responses[Math.min(index, responses.length - 1)]
    index += 1
    return typeof next === "function" ? next(url, init) : next
  }
  fetchImpl.calls = calls
  return fetchImpl
}

test("requestDeviceCode: 解析服务端字段（实测形状）", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse({
      device_code: "GMFTegUhftF4ezsc1d0SP3MhXO9BYrlKkDFALhbO",
      user_code: "947APGXZ",
      verification_uri: "https://www.agent-one.dev/device",
      verification_uri_complete: "https://www.agent-one.dev/device?user_code=947APGXZ",
      expires_in: 1800,
      interval: 5,
    }),
  ])
  const flow = await requestDeviceCode({ fetchImpl })
  assert.equal(fetchImpl.calls[0].url, "https://www.agent-one.dev/api/auth/device/code")
  assert.equal(fetchImpl.calls[0].body.client_id, "agent-one-desktop")
  assert.equal(flow.deviceCode, "GMFTegUhftF4ezsc1d0SP3MhXO9BYrlKkDFALhbO")
  assert.equal(flow.userCode, "947APGXZ")
  assert.equal(flow.verificationUriComplete, "https://www.agent-one.dev/device?user_code=947APGXZ")
  assert.equal(flow.interval, 5)
  assert.equal(flow.expiresIn, 1800)
})

test("requestDeviceCode: 失败时把上游原话带出来", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ error: "invalid_client" }, 400)])
  await assert.rejects(() => requestDeviceCode({ fetchImpl }), /HTTP 400/)
})

test("waitForDeviceToken: pending 若干次后成功，body 用 RFC 8628 的 grant_type", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse({ error: "authorization_pending" }, 400),
    jsonResponse({ error: "authorization_pending" }, 400),
    jsonResponse({ access_token: TOKEN, token_type: "Bearer" }),
  ])
  const waits = []
  const token = await waitForDeviceToken({
    deviceCode: "dev-1",
    interval: 5,
    expiresIn: 1800,
    fetchImpl,
    sleep: async (ms) => waits.push(ms),
  })
  assert.equal(token, TOKEN)
  assert.deepEqual(waits, [5000, 5000])
  assert.equal(fetchImpl.calls[0].url, "https://www.agent-one.dev/api/auth/device/token")
  assert.deepEqual(fetchImpl.calls[0].body, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: "dev-1",
    client_id: "agent-one-desktop",
  })
})

test("waitForDeviceToken: slow_down 把间隔加 5 秒", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse({ error: "slow_down" }, 400),
    jsonResponse({ error: "authorization_pending" }, 400),
    jsonResponse({ access_token: TOKEN }),
  ])
  const waits = []
  await waitForDeviceToken({ deviceCode: "d", interval: 5, fetchImpl, sleep: async (ms) => waits.push(ms) })
  assert.deepEqual(waits, [10000, 10000])
})

test("waitForDeviceToken: access_denied 立刻失败", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ error: "access_denied" }, 400)])
  await assert.rejects(
    () => waitForDeviceToken({ deviceCode: "d", fetchImpl, sleep: async () => {} }),
    (error) => error.code === CODES.DEVICE_DENIED
  )
})

test("waitForDeviceToken: expired_token 报过期", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ error: "expired_token" }, 400)])
  await assert.rejects(
    () => waitForDeviceToken({ deviceCode: "d", fetchImpl, sleep: async () => {} }),
    (error) => error.code === CODES.DEVICE_EXPIRED
  )
})

test("waitForDeviceToken: 时间用尽也算过期", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ error: "authorization_pending" }, 400)])
  let clock = 0
  await assert.rejects(
    () =>
      waitForDeviceToken({
        deviceCode: "d",
        interval: 5,
        expiresIn: 10,
        fetchImpl,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms
        },
      }),
    (error) => error.code === CODES.DEVICE_EXPIRED
  )
})

test("waitForDeviceToken: 5xx 继续轮询而不是当场失败", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ message: "gateway timeout" }, 504), jsonResponse({ access_token: TOKEN })])
  const token = await waitForDeviceToken({ deviceCode: "d", interval: 1, fetchImpl, sleep: async () => {} })
  assert.equal(token, TOKEN)
})

test("waitForDeviceToken: aborted 时停下", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ error: "authorization_pending" }, 400)])
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => waitForDeviceToken({ deviceCode: "d", fetchImpl, sleep: async () => {}, signal: controller.signal }),
    (error) => error.code === CODES.DEVICE_DENIED
  )
})
