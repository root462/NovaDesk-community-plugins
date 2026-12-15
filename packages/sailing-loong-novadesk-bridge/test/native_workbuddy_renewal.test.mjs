import { expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const runtime = resolve('runtime')
const now = Date.UTC(2026, 10, 20)
const day = 86_400_000
const accessAt = time => ['e30', Buffer.from(JSON.stringify({ iat: time / 1000 })).toString('base64url'), 'fixture'].join('.')
// A token minted to live 28 days and 26 days old: renewed before a request (ahead).
const longJwt = (at, tag) => ['e30', Buffer.from(JSON.stringify({
  iat: Math.floor((at - 26 * day) / 1000), exp: Math.floor((at + 2 * day) / 1000), tag,
})).toString('base64url'), 'fixture'].join('.')

test('WorkBuddy CN preserves idle browser grants through the native renewal owner', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-renewal-'))
  const authPath = join(directory, 'plugin-auth.json')
  const preload = join(directory, 'fixture.mjs')
  const stale = accessAt(now - 8 * day)
  const grants = {
    stale: { access: stale },
    opaque: { access: 'opaque', tokenObtainedAt: now - 7 * day },
    fresh: { access: accessAt(now - 6 * day) },
    soon: { access: accessAt(now - day), expires: now + 60_000 },
    desktop: { source: 'desktop', access: stale },
    noRefresh: { access: stale, refresh: '' },
    expiredRefresh: { access: stale, refreshExpiresAt: now - 1 },
    future: { access: accessAt(now + 2 * day) },
    malformed: { access: 'opaque' },
    key: { type: 'api', key: 'synthetic' },
  }
  const records = Object.fromEntries(Object.entries(grants).map(([id, grant]) => [
    'workbuddy#' + id,
    { type: 'oauth', uid: id, refresh: id, expires: now + 20 * day, ...grant },
  ]))
  await writeFile(authPath, JSON.stringify(records))
  // Both issuance and renewal are synthetic. A renewal deliberately returns
  // an access token whose iat still predates the latest successful exchange.
  await writeFile(preload, `
    import { appendFileSync } from 'node:fs'
    Date.now = () => ${now}
    globalThis.fetch = async (input, init) => {
      const { pathname } = new URL(input)
      const signIn = {
        '/v2/plugin/auth/state': { state: 'fixture', authUrl: 'https://fixture.invalid/authorize' },
        '/v2/plugin/auth/token': { accessToken: 'issued-opaque', refreshToken: 'issued-refresh', expiresAt: ${now + 30 * day} },
        '/v2/plugin/login/account': { uid: 'issued', type: 'personal' },
        '/v2/plugin/accounts': { accounts: [] },
      }
      if (Object.hasOwn(signIn, pathname)) return Response.json({ code: 0, data: signIn[pathname] })
      if (pathname !== '/v2/plugin/auth/token/refresh' || init.method !== 'POST')
        throw Error('Unexpected synthetic request: ' + pathname)
      const slot = new Headers(init.headers).get('X-Refresh-Token')
      appendFileSync('calls', slot + '\\n')
      return Response.json({ code: 0, data: {
        accessToken: ${JSON.stringify(stale)}, refreshToken: 'rotated-' + slot, expiresAt: ${now + 28 * day}
      } })
    }
  `)
  const child = spawn(process.execPath, ['--preload', preload, join(runtime, 'vendor/novadesk/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const exited = once(child, 'exit')
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let sequence = 0
  async function rpc(method, params) {
    const id = ++sequence
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    for (;;) {
      const line = await output.next()
      if (line.done) throw Error('Native host exited before its reply')
      const reply = JSON.parse(line.value)
      if (reply.id !== id) continue
      if (reply.error) throw Error(reply.error.message)
      return reply.result
    }
  }
  const maintain = id => rpc('keepSignedIn', { provider: 'workbuddy', account: 'workbuddy#' + id })
  try {
    const initialized = await rpc('init', {
      authPath, directory, plugins: [{ spec: 'workbuddy', target: join(runtime, 'vendor/plugins/workbuddy/index.mjs') }],
    })
    expect(initialized.plugins[0].error).toBeUndefined()
    for (const id of ['stale', 'opaque', 'soon']) {
      expect(await maintain(id), id).toMatchObject({ due: true, renewed: true })
      expect(await maintain(id), id).toMatchObject({ due: false, renewed: false })
    }
    for (const id of ['fresh', 'desktop', 'noRefresh', 'expiredRefresh', 'future', 'malformed', 'key']) {
      expect(await maintain(id), id).toMatchObject({ due: false, renewed: false })
    }
    expect((await readFile(join(directory, 'calls'), 'utf8')).trim().split('\n')).toEqual(['stale', 'opaque', 'soon'])
    const started = await rpc('authorize', { provider: 'workbuddy', method: 0 })
    const issued = await rpc('callback', { session: started.session })
    expect(issued.ok).toBe(true)
    const saved = JSON.parse(await readFile(authPath, 'utf8'))
    expect(saved[issued.account]).toMatchObject({ access: 'issued-opaque', tokenObtainedAt: now, expires: now + 30 * day })
    expect(saved['workbuddy#opaque']).toMatchObject({ tokenObtainedAt: now, expires: now + 28 * day })
    expect(saved['workbuddy#desktop']).toEqual(records['workbuddy#desktop'])
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1500)
    await exited
    clearTimeout(timer)
    await rm(directory, { recursive: true, force: true })
  }
})

test('WorkBuddy in-request renewal adopts same-account lock rotations, rejects slot replacements, and warns when keeping a live token', async () => {
  const { WorkBuddyAuthPlugin } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const realFetch = globalThis.fetch
  const base = Date.now()
  const baseGrant = (suffix) => ({
    type: 'oauth',
    uid: 'uid-' + suffix,
    domain: 'www.workbuddy.cn',
    access: longJwt(base, suffix),
    refresh: 'old-refresh-' + suffix,
    expires: base + 2 * day,
    tokenObtainedAt: base,
  })
  try {
    // 1. Same-account peer rotation observed under client.auth.lock avoids spending the old refresh token.
    let calls = []
    let sets = 0
    globalThis.fetch = async (input, init = {}) => {
      const { pathname } = new URL(String(input))
      calls.push({ pathname, auth: new Headers(init.headers).get('authorization') })
      if (pathname === '/v2/plugin/auth/token/refresh') throw Error('Refresh must not be spent after peer rotation')
      if (pathname.startsWith('/billing/meter/')) return Response.json({ code: 0, data: {} })
      throw Error('Unexpected path: ' + pathname)
    }
    const grant = baseGrant('peer')
    const peer = { ...grant, access: 'peer-access', refresh: 'peer-refresh', expires: base + 28 * day }
    const lockedHooks = await WorkBuddyAuthPlugin({
      client: {
        auth: {
          set: async () => { sets++ },
          lock: async (_opts, fn) => fn(peer),
        },
      },
    })
    await lockedHooks.auth.usage(async () => structuredClone(grant))
    expect(sets).toBe(0)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(c => c.auth === 'Bearer peer-access')).toBe(true)

    // 2. Replacement account (different UID, different domain, or desktop) in the same slot is rejected under auth.lock.
    for (const replacement of [
      { ...baseGrant('rep-uid'), uid: 'other-uid', access: 'other-access', refresh: 'other-refresh' },
      { ...baseGrant('rep-dom'), domain: 'www.codebuddy.cn', access: 'other-access', refresh: 'other-refresh' },
      { ...baseGrant('rep-desk'), source: 'desktop', access: 'other-access', refresh: '' },
    ]) {
      calls = []
      sets = 0
      const slotGrant = baseGrant(replacement.source === 'desktop' ? 'rep-desk' : replacement.uid === 'other-uid' ? 'rep-uid' : 'rep-dom')
      const replacedHooks = await WorkBuddyAuthPlugin({
        client: {
          auth: {
            set: async () => { sets++ },
            lock: async (_opts, fn) => fn(replacement),
          },
        },
      })
      const result = await replacedHooks.auth.usage(async () => structuredClone(slotGrant))
      expect(result.error).toContain('account changed')
      expect(sets).toBe(0)
      expect(calls).toEqual([])
    }
  } finally {
    globalThis.fetch = realFetch
  }

  // 3. Through native host.js: a failed ahead renewal logs a warning without leaking tokens and keeps the live access token.
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-warn-'))
  const authPath = join(directory, 'plugin-auth.json')
  const preload = join(directory, 'fixture.mjs')
  const warnAccess = longJwt(base, 'live-warn-access')
  await writeFile(authPath, JSON.stringify({
    'workbuddy#warn': {
      type: 'oauth',
      uid: 'uid-warn',
      domain: 'www.workbuddy.cn',
      access: warnAccess,
      refresh: 'live-warn-refresh',
      expires: base + 2 * day,
      tokenObtainedAt: base,
    },
  }))
  await writeFile(preload, `
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async (input, init = {}) => {
      const { pathname } = new URL(String(input))
      appendFileSync('calls.jsonl', JSON.stringify({ pathname, auth: new Headers(init.headers).get('authorization') }) + '\\n')
      if (pathname === '/v2/plugin/auth/token/refresh') {
        return new Response(JSON.stringify({ code: 503, message: 'service unavailable' }), { status: 503 })
      }
      if (pathname.startsWith('/billing/meter/')) return Response.json({ code: 0, data: {} })
      throw Error('Unexpected path: ' + pathname)
    }
  `)
  const child = spawn(process.execPath, ['--preload', preload, join(runtime, 'vendor/novadesk/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const exited = once(child, 'exit')
  const events = []
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let sequence = 0
  async function rpc(method, params) {
    const id = ++sequence
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    for (;;) {
      const line = await output.next()
      if (line.done) throw Error('Native host exited before its reply')
      const reply = JSON.parse(line.value)
      if (reply.id !== id) {
        events.push(reply)
        continue
      }
      if (reply.error) throw Error(reply.error.message)
      return reply.result
    }
  }
  try {
    const initialized = await rpc('init', {
      authPath, directory, plugins: [{ spec: 'workbuddy', target: join(runtime, 'vendor/plugins/workbuddy/index.mjs') }],
    })
    expect(initialized.plugins[0].error).toBeUndefined()
    const usage = await rpc('usage', { provider: 'workbuddy', account: 'workbuddy#warn' })
    expect(usage.error).toBe('')
    const seenCalls = (await readFile(join(directory, 'calls.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    expect(seenCalls.some(c => c.pathname === '/v2/plugin/auth/token/refresh')).toBe(true)
    expect(seenCalls.filter(c => c.pathname.startsWith('/billing/meter/')).every(c => c.auth === 'Bearer ' + warnAccess)).toBe(true)
    const warnings = events.filter(e => e.event === 'log' && e.level === 'warn')
    expect(warnings.some(w => w.message.includes('ahead of its end failed') && w.message.includes('current access token is kept'))).toBe(true)
    for (const w of warnings) {
      expect(w.message).not.toContain(warnAccess)
      expect(w.message).not.toContain('live-warn-refresh')
    }
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1500)
    await exited
    clearTimeout(timer)
    await rm(directory, { recursive: true, force: true })
  }
}, 20_000)

test('WorkBuddy keeps renewing an account whose unsaved renewal moved its domain', async () => {
  const { _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const site = _internal.SITES.workbuddy
  const realFetch = globalThis.fetch
  const base = Date.now()
  const stored = {
    type: 'oauth', uid: 'uid-moved', domain: 'www.workbuddy.cn', access: longJwt(base, 'moved'),
    refresh: 'moved-refresh-1', expires: base + 2 * day, tokenObtainedAt: base - 26 * day,
  }
  const spent = []
  // Each renewal names another domain than the one stored, and none of them can be saved.
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    if (pathname !== '/v2/plugin/auth/token/refresh') throw Error('Unexpected path: ' + pathname)
    spent.push(new Headers(init.headers).get('x-refresh-token'))
    return Response.json({ code: 0, data: {
      accessToken: stored.access, refreshToken: 'moved-refresh-' + (spent.length + 1), domain: 'moved.example.test', expiresAt: base + 2 * day,
    } })
  }
  const client = {
    auth: { set: async () => { throw Error('synthetic refused save') }, lock: async (_opts, fn) => fn(structuredClone(stored)) },
    app: { log: async () => {} },
  }
  try {
    // Both calls read the stored sign-in, which still holds the first refresh token.
    const first = await _internal.fresh(site, client, structuredClone(stored))
    expect(spent).toEqual(['moved-refresh-1'])
    expect(first).toMatchObject({ uid: 'uid-moved', domain: 'moved.example.test', refresh: 'moved-refresh-2' })
    const second = await _internal.fresh(site, client, structuredClone(stored))
    expect(spent).toEqual(['moved-refresh-1', 'moved-refresh-2'])
    expect(second).toMatchObject({ uid: 'uid-moved', domain: 'moved.example.test', refresh: 'moved-refresh-3' })
    expect(_internal.unsavedSignIns.has('workbuddy\nmoved-refresh-1')).toBe(true)
  } finally {
    globalThis.fetch = realFetch
    for (const token of ['moved-refresh-1', 'moved-refresh-2']) {
      _internal.unsavedSignIns.delete('workbuddy\n' + token)
      _internal.renewed.delete('workbuddy\n' + token)
      _internal.aheadHeld.delete('workbuddy\n' + token)
    }
  }
})

test('WorkBuddy spends a refused refresh token once and leaves a slot replaced afterwards alone', async () => {
  const { _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const site = _internal.SITES.workbuddy
  const realFetch = globalThis.fetch
  const base = Date.now()
  const mine = {
    type: 'oauth', uid: 'uid-revoked', domain: 'www.workbuddy.cn', access: longJwt(base, 'revoked'),
    refresh: 'revoked-refresh', expires: base + 2 * day, tokenObtainedAt: base - 26 * day,
  }
  const other = { ...mine, uid: 'uid-other', access: 'other-access', refresh: 'other-refresh' }
  let stored = mine
  const spent = []
  let saves = 0, locks = 0
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    if (pathname !== '/v2/plugin/auth/token/refresh') throw Error('Unexpected path: ' + pathname)
    spent.push(new Headers(init.headers).get('x-refresh-token'))
    // the 12153 of plugins#2156: WorkBuddy revoked this refresh token
    return new Response(JSON.stringify({ code: 12153, msg: 'refresh token failed:idsvc token: invalid_grant: refresh token revoked (http 401)' }), { status: 401 })
  }
  const save = async () => { saves++ }
  const client = {
    auth: { set: save, lock: async (_opts, fn) => { locks++; return fn(structuredClone(stored)) } },
    app: { log: async () => {} },
  }
  try {
    // the renewal ahead of a request spends the token once and keeps the live access token
    const first = await _internal.fresh(site, client, structuredClone(mine))
    expect(first).toMatchObject({ uid: 'uid-revoked', access: mine.access, refresh: 'revoked-refresh' })
    expect(locks).toBe(1)
    // the slot now holds another account. Once the failed renewal's hold has
    // elapsed, the refused token is neither spent again nor taken into the
    // lock, so the other account's tokens can't be taken or saved over
    stored = other
    expect(_internal.aheadHeld.has('workbuddy\nrevoked-refresh')).toBe(true)
    _internal.aheadHeld.delete('workbuddy\nrevoked-refresh')
    const second = await _internal.fresh(site, client, structuredClone(mine))
    expect(second).toMatchObject({ uid: 'uid-revoked', access: mine.access, refresh: 'revoked-refresh' })
    expect(locks).toBe(1)
    expect(spent).toEqual(['revoked-refresh'])
    expect(saves).toBe(0)
  } finally {
    globalThis.fetch = realFetch
    for (const token of ['revoked-refresh', 'other-refresh']) {
      _internal.refusedRefresh.delete('workbuddy\n' + token)
      _internal.renewed.delete('workbuddy\n' + token)
      _internal.renewing.delete('workbuddy\n' + token)
      _internal.aheadHeld.delete('workbuddy\n' + token)
    }
  }
})
