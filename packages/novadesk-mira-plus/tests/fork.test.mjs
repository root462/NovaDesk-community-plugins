import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

process.env.MIRASIM_MIN_INTERVAL_MS = '40'
process.env.MIRASIM_SIGNIN_TIMEOUT_MS = '80'
const plugin = await import('../index.mjs')
const { _internal } = plugin

test('pace enforces a per-account minimum interval and releases otherwise', async () => {
  const started = Date.now()
  await _internal.pace('acct-a')
  await _internal.pace('acct-a')
  const elapsed = Date.now() - started
  assert.ok(elapsed >= _internal.MIN_INTERVAL_MS - 5, `elapsed ${elapsed} < ${_internal.MIN_INTERVAL_MS}`)
  const t2 = Date.now()
  await _internal.pace('acct-b')
  assert.ok(Date.now() - t2 < _internal.MIN_INTERVAL_MS, 'first call for a new account must not wait')
})

test('pace aborts promptly when the caller gives up', async () => {
  const ctrl = new AbortController()
  await _internal.pace('acct-c')
  const p = _internal.pace('acct-c', ctrl.signal)
  setTimeout(() => ctrl.abort(), 5)
  await assert.rejects(p)
})

test('retryDelayMs honours Retry-After, clamps, and jitters exponential backoff', () => {
  const h = (v) => new Headers(v === null ? {} : { 'retry-after': String(v) })
  assert.equal(_internal.retryDelayMs(h(2), 0), 2000)
  assert.equal(_internal.retryDelayMs(h(0.1), 0), 500)
  assert.equal(_internal.retryDelayMs(h(999), 0), 60_000)
  for (let i = 0; i < 5; i++) {
    const d0 = _internal.retryDelayMs(h(null), 0)
    assert.ok(d0 >= 680 && d0 <= 920, `attempt0 ${d0}`)
    const d2 = _internal.retryDelayMs(h(null), 2)
    assert.ok(d2 >= 2720 && d2 <= 3680, `attempt2 ${d2}`)
  }
})

test('plugin exposes only the two signature-safe sign-in methods', async () => {
  const hooks = await plugin.MirasimAuthPlugin({ client: {} })
  const labels = hooks.auth.methods.map((m) => m.label)
  assert.deepEqual(labels, ['浏览器登录', '邮箱验证码登录'])
  assert.ok(!labels.some((l) => /桌面/.test(l)))
})

test('pkce builds an S256 verifier/challenge pair', () => {
  const { verifier, challenge } = _internal.pkce()
  assert.match(verifier, /^[A-Za-z0-9_-]{64}$/)
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(verifier, challenge)
})

test('redeemAppCode posts code+verifier to auth host and returns tokens', async (t) => {
  let seen = null
  const s = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    seen = { url: req.url, body: JSON.parse(body), ua: req.headers['user-agent'] }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ access_token: 'acc', refresh_token: 'ref' }))
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => s.close(r)))
  const prev = process.env.MIRASIM_ADMIN_URL
  process.env.MIRASIM_ADMIN_URL = `http://127.0.0.1:${s.address().port}`
  try {
    const out = await _internal.redeemAppCode('the-code', 'the-verifier')
    assert.equal(out.access_token, 'acc')
    assert.equal(seen.url, '/auth/app-code/redeem')
    assert.equal(seen.body.code, 'the-code')
    assert.equal(seen.body.code_verifier, 'the-verifier')
    assert.match(seen.ua, /^mirasim-host\//)
  } finally {
    if (prev === undefined) delete process.env.MIRASIM_ADMIN_URL
    else process.env.MIRASIM_ADMIN_URL = prev
  }
})

test('redeemAppCode surfaces the service refusal instead of a bare status', async (t) => {
  const s = createServer((req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"detail":"invalid sign-in code"}') })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => s.close(r)))
  const prev = process.env.MIRASIM_ADMIN_URL
  process.env.MIRASIM_ADMIN_URL = `http://127.0.0.1:${s.address().port}`
  try {
    await assert.rejects(_internal.redeemAppCode('x', 'y'), /400.*invalid sign-in code/)
  } finally {
    if (prev === undefined) delete process.env.MIRASIM_ADMIN_URL
    else process.env.MIRASIM_ADMIN_URL = prev
  }
})

test('browser sign-in points at the desktop login page with a loopback callback', async () => {
  const step = await _internal.browserSignIn({ provider: 'github' })
  const u = new URL(step.url)
  assert.equal(u.origin + u.pathname, 'https://mira.pro/signin/app')
  assert.equal(u.searchParams.get('client'), 'cli')
  assert.equal(u.searchParams.get('via'), 'github')
  assert.match(u.searchParams.get('challenge'), /^[A-Za-z0-9_-]{43}$/)
  assert.match(u.searchParams.get('loopback'), /^http:\/\/127\.0\.0\.1:\d+\/callback\/[A-Za-z0-9_-]{20,64}$/)
  assert.ok(u.searchParams.get('state'))
  const result = await step.callback()
  assert.equal(result.type, 'failed')
  assert.match(result.error, /超时/)
})
