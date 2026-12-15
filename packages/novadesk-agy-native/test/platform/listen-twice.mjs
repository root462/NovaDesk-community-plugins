// While one process listens on 127.0.0.1:<port>, another must get EADDRINUSE there:
// the endpoint's handover counts on it (daemon.mjs takeOver). And once the first is
// gone, the port must be free again at once, even right after it served a request.
// Run it with node and with bun (novadesk runs the endpoint with its own Bun).
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const runtime = process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function listen(server, port) {
  return new Promise(resolve => {
    const fail = error => resolve(error.code || String(error))
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail)
      resolve('LISTENING')
    })
  })
}

if (process.argv[2] === 'hold') {
  const server = http.createServer((req, res) => {
    res.setHeader('connection', 'close')
    res.end('first')
  })
  await listen(server, Number(process.argv[3]))
  process.stdout.write('listening\n')
  setTimeout(() => process.exit(0), 30000)
} else {
  const free = http.createServer()
  await listen(free, 0)
  const port = free.address().port
  await new Promise(resolve => free.close(resolve))

  const holder = spawn(process.execPath, [fileURLToPath(import.meta.url), 'hold', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => {
    holder.stdout.on('data', data => String(data).includes('listening') && resolve())
    holder.on('exit', code => reject(new Error(`the holder exited (${code})`)))
  })
  // a request the holder answers and closes, which leaves its side in TIME_WAIT
  const body = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', agent: false }, res => {
      let text = ''
      res.on('data', chunk => (text += chunk))
      res.on('end', () => resolve(text))
    }).on('error', reject)
  })

  const second = http.createServer((req, res) => res.end('second'))
  const whileHeld = await listen(second, port)
  if (whileHeld === 'LISTENING') await new Promise(resolve => second.close(resolve))

  holder.kill()
  await new Promise(resolve => holder.on('exit', resolve))
  const started = Date.now()
  let afterwards = ''
  for (let i = 0; i < 60; i++) {
    const third = http.createServer()
    afterwards = await listen(third, port)
    if (afterwards === 'LISTENING') {
      await new Promise(resolve => third.close(resolve))
      break
    }
    await sleep(50)
  }
  const took = Date.now() - started
  console.log(`${runtime} on ${process.platform}: holder answered "${body}"; a second listen while it held 127.0.0.1:${port} -> ${whileHeld}; after it exited -> ${afterwards} in ${took} ms`)
  process.exit(whileHeld === 'EADDRINUSE' && afterwards === 'LISTENING' ? 0 : 1)
}
