// One Go client per daemon carries Google traffic. Requests and streams use
// newline-delimited JSON on private pipes; no extra port or token is involved.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const READY_TIMEOUT = 5000
const STOP_TIMEOUT = 2000
const MAX_LINE = 96 * 1024 * 1024
const redact = text => String(text).replace(/(Bearer\s+)[^\s"']+/gi, '$1<REDACTED>')

export function nativeBinary({ platform = process.platform, arch = process.arch } = {}) {
  const name = `agy-native-forwarder-${platform}-${arch}${platform === 'win32' ? '.exe' : ''}`
  return fileURLToPath(new URL(`../native/${name}`, import.meta.url))
}

export function createGoTransport({ origin, proxy = '', executable, env = process.env, spawnProcess = spawn, log = () => {} } = {}) {
  let child
  let ready
  let exited = false
  let closing = false
  let closePromise
  let exitedPromise
  let nextID = 0
  let buffer = ''
  let errorText = ''
  const calls = new Map()
  const newError = message => new Error(redact(message))

  function fail(error) {
    for (const call of [...calls.values()]) call.fail(error)
  }

  function stopChild(force = false) {
    if (!child || exited) return
    try { child.kill(force ? 'SIGKILL' : 'SIGTERM') } catch {}
  }

  function start() {
    if (closing || exited) return Promise.reject(newError('Go forwarder is closing'))
    if (ready) return ready
    const file = executable || nativeBinary()
    if (!executable && !fs.existsSync(file)) return Promise.reject(newError(`Go forwarder is not packaged for ${process.platform}/${process.arch}`))
    ready = new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        stopChild(true)
        reject(newError('Go forwarder did not become ready'))
      }, READY_TIMEOUT)
      timer.unref?.()
      const failStart = error => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error instanceof Error ? error : newError(String(error)))
      }
      try {
        child = spawnProcess(file, proxy ? [proxy] : [], {
          stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
          // Only the helper's explicit proxy argument may affect upstream connections.
          env: proxy ? { ...env, HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' } : env,
        })
      } catch (error) {
        failStart(error)
        return
      }
      // exit stops new work immediately; close is used separately for reaping.
      exitedPromise = new Promise(resolve => {
        // Register on the OS process, not only on stream shutdown.
        child.once('exit', resolve)
        if (child.pid === undefined) child.once('close', resolve)
      })
      const stopped = reason => {
        if (exited) return
        exited = true
        const suffix = errorText.trim() ? `: ${errorText.trim()}` : ''
        const error = newError(`Go forwarder ${reason}${suffix}`)
        failStart(error)
        fail(error)
        if (!closing && errorText.trim()) log('warn', error.message)
      }
      child.once('error', error => stopped(error.message))
      child.stdin.on('error', error => {
        failStart(error)
        fail(newError(`Go forwarder stdin: ${error.message}`))
        stopChild(true)
      })
      child.once('exit', code => stopped(`exited (${code})`))
      child.stderr.on('data', chunk => { errorText = (errorText + chunk).slice(-2048) })
      child.stdout.on('data', chunk => {
        buffer += chunk.toString('utf8')
        if (buffer.length > MAX_LINE && !buffer.includes('\n')) {
          stopChild()
          fail(newError('Go forwarder sent an oversized frame'))
          return
        }
        for (;;) {
          const newline = buffer.indexOf('\n')
          if (newline < 0) break
          const line = buffer.slice(0, newline)
          buffer = buffer.slice(newline + 1)
          let message
          try { message = JSON.parse(line) } catch {
            stopChild()
            fail(newError('Go forwarder sent an invalid frame'))
            continue
          }
          if (message.type === 'ready') {
            if (message.version !== '1') {
              failStart(newError('Go forwarder protocol version is unsupported'))
              stopChild()
            } else if (!settled) {
              settled = true
              clearTimeout(timer)
              resolve()
            }
            continue
          }
          const call = calls.get(message.id)
          if (!call) continue
          if (message.type === 'head') call.head(message)
          else if (message.type === 'data') call.data(message.data || '')
          else if (message.type === 'end') call.end()
          else if (message.type === 'error') call.fail(newError(message.error || 'Go request failed'))
          else call.fail(newError('Go forwarder sent an unknown frame'))
        }
      })
    })
    return ready
  }

  function sendFrame(frame) {
    if (!child || exited || !child.stdin.writable) return false
    try {
      const text = JSON.stringify(frame) + '\n'
      if (Buffer.byteLength(text) > MAX_LINE) {
        if (frame.type === 'request') calls.get(frame.id)?.fail(newError('request frame exceeds the Go forwarding limit'))
        return false
      }
      child.stdin.write(text)
      return true
    } catch {
      return false
    }
  }

  async function send({ method = 'POST', pathAndQuery = '/', headers = [], body = Buffer.alloc(0), signal } = {}) {
    if (signal?.aborted) throw newError('aborted')
    // Safe to wait: no request has reached the helper yet.
    await start()
    if (closing || exited) throw newError('Go forwarder is not running')
    if (signal?.aborted) throw newError('aborted')
    const id = ++nextID
    return new Promise((resolve, reject) => {
      let responded = false
      let finished = false
      let failure
      let ended = false
      const chunks = []
      let waiting
      const settle = () => {
        if (!waiting) return
        const next = waiting
        waiting = undefined
        next()
      }
      const iterator = {
        async next() {
          while (!chunks.length) {
            if (failure) throw failure
            if (ended) return { done: true, value: undefined }
            await new Promise(resolveNext => { waiting = resolveNext })
          }
          const value = chunks.shift()
          sendFrame({ type: 'ack', id })
          return { done: false, value }
        },
        async return() {
          if (!finished) sendFrame({ type: 'cancel', id })
          ended = true
          finish()
          return { done: true, value: undefined }
        },
        [Symbol.asyncIterator]() { return this },
      }
      const finish = () => {
        finished = true
        chunks.length = 0
        calls.delete(id)
        signal?.removeEventListener('abort', onAbort)
        settle()
      }
      const failCall = reason => {
        if (finished) return
        failure = reason
        if (!responded) reject(reason)
        finish()
      }
      const onAbort = () => {
        sendFrame({ type: 'cancel', id })
        failCall(newError('aborted'))
      }
      calls.set(id, {
        fail: failCall,
        head(message) {
          if (finished || responded) return
          responded = true
          const responseHeaders = new Headers()
          for (const header of message.headers || []) {
            try { responseHeaders.append(header.name, header.value) } catch {}
          }
          resolve({
            status: message.status,
            headers: responseHeaders,
            body: iterator,
            async text() {
              const chunks = []
              for await (const chunk of iterator) chunks.push(chunk)
              return Buffer.concat(chunks).toString('utf8')
            },
          })
        },
        data(data) {
          if (finished) return
          chunks.push(Buffer.from(data, 'base64'))
          settle()
        },
        end() {
          if (finished) return
          ended = true
          finished = true
          calls.delete(id)
          signal?.removeEventListener('abort', onAbort)
          settle()
        },
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      if (!sendFrame({ type: 'request', id, method, url: origin + pathAndQuery, headers, body: Buffer.from(body || []).toString('base64') })) {
        failCall(newError('request could not be written to the Go forwarder'))
      }
    })
  }

  function close() {
    if (closePromise) return closePromise
    closing = true
    fail(newError('Go forwarder is closing'))
    if (!child || exited) return Promise.resolve()
    closePromise = new Promise(resolve => {
      const timer = setTimeout(() => { stopChild(true) }, STOP_TIMEOUT)
      timer.unref?.()
      child.once('close', () => { clearTimeout(timer); resolve() })
      sendFrame({ type: 'shutdown' })
      try { child.stdin.end() } catch { stopChild() }
    })
    return closePromise
  }

  return {
    send,
    close,
    start,
    get running() { return Boolean(child && !exited) },
    get exited() { return exitedPromise || Promise.resolve() },
  }
}
