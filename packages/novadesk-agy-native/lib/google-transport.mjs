// Go carries Google traffic. An in-flight request is never replayed; only new
// requests after an observed process exit may use a fresh helper.
import { createGoTransport } from './go-transport.mjs'
import { proxyAgent } from './upstream.mjs'

export function createGoogleTransport({ origin, proxy, log = () => {}, executable, env, spawnProcess } = {}) {
  const local = (() => { try { return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(origin).hostname) } catch { return false } })()
  if (local) { proxy = ''; env = { ...env, HTTPS_PROXY: '', https_proxy: '' } }
  let go
  let kind = 'starting'
  let starting
  let closed = false
  let restarting

  function make() {
    go = createGoTransport({ origin, proxy, executable, env, spawnProcess, log })
  }

  function initialize() {
    if (closed) return Promise.reject(new Error('Google transport is closed'))
    if (!starting) {
      if (!go) make()
      starting = go.start().then(
        () => { kind = 'go'; log('info', 'Google transport: Go net/http, ALPN http/1.1') },
        error => {
          kind = 'bun-fallback'
          log('warn', `Google transport: Go unavailable (${error.message}); using Bun fetch, whose TLS and added headers differ from Antigravity`)
        },
      )
    }
    return starting
  }

  async function restart() {
    if (closed) throw new Error('Google transport is closed')
    if (restarting) return restarting
    restarting = (async () => {
      kind = 'restarting'
      const old = go
      starting = undefined
      go = undefined
      await old.close()
      make()
      await initialize()
      restarting = undefined
    })()
    return restarting
  }

  async function send(request) {
    await initialize()
    if (kind === 'go' && !go.running) kind = 'go-crashed'
    if (kind === 'go-crashed') await restart()
    if (kind === 'go') return go.send(request)
    if (kind !== 'bun-fallback') throw new Error('Google transport is restarting')
    const headers = new Headers()
    for (const header of request.headers || []) headers.append(header.name, header.value)
    return fetch(origin + request.pathAndQuery, {
      method: request.method || 'POST', headers, body: request.body, signal: request.signal, redirect: 'manual',
      ...(proxy ? await proxyAgent(proxy) : {}),
    })
  }

  initialize()
  return {
    start: initialize,
    get kind() { return kind === 'go' && go && !go.running ? 'go-crashed' : kind },
    get healthy() { return !closed && kind === 'go' && go?.running },
    send,
    close() {
      closed = true
      return go?.close() || Promise.resolve()
    },
  }
}
