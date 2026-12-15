// A child spawned detached must outlive the process that spawned it, as the endpoint
// outlives novadesk's plugin host (supervisor.mjs startDaemon), and process.kill(pid, 0)
// must tell a live process from one that is gone (handover.mjs alive). Run it with
// node and with bun.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const runtime = process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const [role, file] = process.argv.slice(2)

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

if (role === 'child') {
  fs.writeFileSync(file, String(process.pid))
  setTimeout(() => process.exit(0), 30000)
} else if (role === 'parent') {
  const child = spawn(process.execPath, [self, 'child', file], { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await sleep(50)
  process.exit(0)
} else {
  const pidFile = path.join(os.tmpdir(), `agy-native-detach-${process.pid}`)
  const parent = spawn(process.execPath, [self, 'parent', pidFile], { stdio: 'inherit' })
  await new Promise(resolve => parent.on('exit', resolve))
  await sleep(2000)
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  const afterParent = alive(pid)
  process.kill(pid)
  let afterKill = true
  for (let i = 0; i < 40 && afterKill; i++) {
    await sleep(50)
    afterKill = alive(pid)
  }
  fs.rmSync(pidFile, { force: true })
  console.log(`${runtime} on ${process.platform}: detached child ${pid} alive 2 s after its parent exited: ${afterParent}; alive after kill: ${afterKill}; a pid that never was: ${alive(2 ** 22 - 3)}`)
  process.exit(afterParent && !afterKill ? 0 : 1)
}
