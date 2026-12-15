import { expect, test } from 'bun:test'

test('MiniMax uses the desktop wait for a slow login and respects device code expiry', async () => {
  const previous = process.env.LOONGPASS_BROWSER_LOGIN_TIMEOUT_MS
  process.env.LOONGPASS_BROWSER_LOGIN_TIMEOUT_MS = '1800000'
  const now = Date.now()
  let expiry = {}
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: () => Response.json({
      device_code: 'synthetic-device', user_code: 'synthetic-user',
      verification_uri: 'https://example.invalid/verify', ...expiry,
    }),
  })
  try {
    const { _internal } = await import('../runtime/vendor/plugins/minimax/index.mjs?browser-login-test')
    const site = { ..._internal.SITES['minimax-code-global'], account: server.url.origin }
    async function deadline(fields) {
      expiry = fields
      return (await _internal.startDevice(site)).deadline
    }
    expect(await deadline({})).toBeGreaterThanOrEqual(now + 1800000)
    const before = Date.now()
    const shorter = await deadline({ expires_in: 90 })
    expect(shorter).toBeGreaterThanOrEqual(before + 90000)
    expect(shorter).toBeLessThanOrEqual(Date.now() + 90000)
    expect(await deadline({ expired_in: now - 1 })).toBe(now - 1)
  } finally {
    server.stop(true)
    if (previous === undefined) delete process.env.LOONGPASS_BROWSER_LOGIN_TIMEOUT_MS
    else process.env.LOONGPASS_BROWSER_LOGIN_TIMEOUT_MS = previous
  }
})
