import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
const start = source.indexOf("        useEffect(() => {\n          if (view !== 'running')")
const end = source.indexOf('\n\n        const customOk', start)

test('review polling serializes requests and discards replies from a previous run', async () => {
  assert.ok(start >= 0 && end > start)
  const pending = []
  let state = { job: { state: 'writing' } }
  let view = 'running'

  function startPolling() {
    let tick, stop
    runInNewContext(source.slice(start, end), {
      view, pollRetry: 0,
      useEffect: effect => { stop = effect() },
      setInterval: callback => { tick = callback; return 1 },
      clearInterval() {},
      api: route => new Promise(resolve => pending.push({ route, resolve })),
      setState: update => { state = update(state) },
      setView: value => { view = value },
      setCancelling() {}, setError() {}, setErrorDetail() {}, setNotice() {},
      t: key => key,
    })
    return { tick, stop }
  }

  const previous = startPolling()
  const oldReply = previous.tick()
  await previous.tick()
  assert.equal(pending.length, 1, 'only one request may be pending per run')
  previous.stop()

  state.job = { state: 'reading' }
  const current = startPolling()
  const newReply = current.tick()
  pending[1].resolve({ state: 'writing' })
  await newReply
  pending[0].resolve({ state: 'cancelled' })
  await oldReply
  assert.equal(view, 'running')
  assert.equal(state.job.state, 'writing')

  const currentCancel = current.tick()
  pending[2].resolve({ state: 'cancelled' })
  await currentCancel
  assert.equal(view, 'home')
  current.stop()
})
