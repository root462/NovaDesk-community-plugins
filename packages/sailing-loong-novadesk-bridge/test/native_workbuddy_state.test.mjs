// WorkBuddy keeps what it learned of a run in a state file: since 0.2.55 the bytes of a chat, since
// 0.2.61 also the models its site said are offline. LoongPass names that file inside its private
// runtime directory (PluginRuntime.start), so the pinned plugin must keep to that name and write
// nothing under the home or data directory another host also uses.
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const plugin = pathToFileURL(resolve('runtime/vendor/plugins/workbuddy/index.mjs')).href
// Where the plugin would keep its state on its own: the data directory, and the home
// directory's share folder on macOS and Linux or local application data on Windows.
const ownPlaces = (data, home) => [
  join(data, 'opencode-workbuddy-auth'),
  join(home, '.local', 'share', 'opencode-workbuddy-auth'),
  join(data, 'local', 'opencode-workbuddy-auth'),
]

// A home, a data directory and the state file LoongPass's private runtime directory holds; run
// starts the plugin there once. The host runs without NODE_ENV=test, under which the plugin keeps
// no file at all.
async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-state-'))
  const home = join(root, 'home'), data = join(root, 'data'), state = join(root, 'private', 'workbuddy-state.json')
  const run = script => {
    const child = spawnSync(process.execPath, ['-e', script], {
      cwd: root, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, NODE_ENV: 'production', HOME: home, USERPROFILE: home, XDG_DATA_HOME: data,
        LOCALAPPDATA: join(data, 'local'), OPENCODE_WORKBUDDY_STATE: state },
    })
    expect(child.status, child.stderr).toBe(0)
  }
  return { root, home, data, state, run, done: () => rm(root, { recursive: true, force: true }) }
}

test('the WorkBuddy plugin keeps its chat state where LoongPass names it and nowhere else', async () => {
  const { home, data, state, run, done } = await sandbox()
  try {
    const start = `await import(${JSON.stringify(plugin)}); process.exit(0)`
    run(start)
    const first = JSON.parse(await readFile(state, 'utf8'))
    expect(first.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(first.sites).toEqual({})
    if (process.platform !== 'win32') expect((await stat(state)).mode & 0o777).toBe(0o600)
    for (const place of ownPlaces(data, home))
      expect(await stat(place).catch(error => error.code)).toBe('ENOENT')
    // A later run goes on with what the first kept.
    run(start)
    expect(JSON.parse(await readFile(state, 'utf8')).salt).toBe(first.salt)
  } finally {
    await done()
  }
})

test('a model WorkBuddy says is offline is kept in the same file and leaves the list', async () => {
  const { root, home, data, state, run, done } = await sandbox()
  const offline = 'gemini-4-hydrogen', served = 'gemini-4-argon'
  try {
    // Every request is answered here: the site's list, one chat refused as a model WorkBuddy no
    // longer serves, and any later chat with a stream.
    run(`
      let chats = 0
      globalThis.fetch = async url => {
        if (String(url).endsWith('/v3/config')) return Response.json({ code: 0, data: {
          agents: [{ name: 'cli', models: [${JSON.stringify(offline)}, ${JSON.stringify(served)}] }],
          models: [${JSON.stringify(offline)}, ${JSON.stringify(served)}].map(id => ({ id, credits: 'x1.00' })) } })
        if (chats++ === 0) return Response.json({ code: 11166, msg: 'model [gemini-4-hydrogen] is offline since 2026-12-03 (replacement: gemini-3.5-flash)' }, { status: 400 })
        return new Response('data: [DONE]\\n\\n', { headers: { 'content-type': 'text/event-stream' } })
      }
      const { WorkBuddyAIAuthPlugin } = await import(${JSON.stringify(plugin)})
      const hooks = await WorkBuddyAIAuthPlugin({ client: {} })
      const cfg = { provider: {} }
      await hooks.config(cfg)
      const loader = await hooks.auth.loader(async () => ({ type: 'oauth', access: 'access', uid: 'uid', expires: Date.now() + 3600000 }))
      const list = async () => Object.keys(await hooks.provider.models(cfg.provider['workbuddy-ai'], { auth: { type: 'api', key: 'ck_test0000000000abcdefgh' } }))
      const before = await list()
      const refused = await loader.fetch('https://www.workbuddy.ai/v2/chat/completions', { method: 'POST', body: JSON.stringify({ model: ${JSON.stringify(offline)}, stream: true, messages: [{ role: 'user', content: 'hi' }] }) })
      ;(await import('node:fs')).writeFileSync('seen.json', JSON.stringify({ before, status: refused.status, after: await list() }))
    `)
    const seen = JSON.parse(await readFile(join(root, 'seen.json'), 'utf8'))
    expect(seen.status).toBe(400)
    expect(seen.before).toContain(offline)
    expect(seen.after).not.toContain(offline)
    expect(seen.after).toContain(served)
    const kept = JSON.parse(await readFile(state, 'utf8')).sites['workbuddy-ai'].offline
    expect(Object.keys(kept)).toEqual([offline])
    expect(kept[offline]).toBeNumber()
    if (process.platform !== 'win32') expect((await stat(state)).mode & 0o777).toBe(0o600)
    for (const place of ownPlaces(data, home))
      expect(await stat(place).catch(error => error.code)).toBe('ENOENT')
  } finally {
    await done()
  }
})
