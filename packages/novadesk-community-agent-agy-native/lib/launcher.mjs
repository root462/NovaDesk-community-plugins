// Locates, launches and restarts the official Antigravity desktop app with
// CLOUD_CODE_URL pointed at this plugin's local endpoint.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'

function defaultExists(target) {
  try {
    fs.accessSync(target)
    return true
  } catch {
    return false
  }
}

function defaultExec(file, args, timeout = 5000) {
  return new Promise(resolve => {
    execFile(file, args, { windowsHide: true, timeout }, (error, stdout, stderr) => {
      resolve({ ok: !error, code: error?.code ?? 0, stdout: String(stdout || ''), stderr: String(stderr || '') })
    })
  })
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function fromPath(names, env, exists, sep) {
  const raw = env.PATH || env.Path || ''
  if (!raw) return undefined
  for (const dir of raw.split(sep)) {
    const clean = dir.trim().replace(/^"|"$/g, '')
    if (!clean) continue
    for (const name of names) {
      const full = path.join(clean, name)
      if (exists(full)) return full
    }
  }
  return undefined
}

export function findAntigravity({
  appPath = '',
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  exists = defaultExists,
} = {}) {
  const custom = typeof appPath === 'string' ? appPath.trim().replace(/^"|"$/g, '') : ''
  if (custom) {
    if (exists(custom)) {
      return { ok: true, target: custom, kind: platform === 'darwin' && custom.endsWith('.app') ? 'mac-app' : 'bin', source: 'custom' }
    }
    return { ok: false, target: custom, source: 'custom', error: `指定的路径不存在：${custom}` }
  }

  if (platform === 'win32') {
    const candidates = [
      env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe'),
      env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs', 'Antigravity', 'Antigravity.exe'),
      env.ProgramFiles && path.win32.join(env.ProgramFiles, 'Antigravity', 'Antigravity.exe'),
      env['ProgramFiles(x86)'] && path.win32.join(env['ProgramFiles(x86)'], 'Antigravity', 'Antigravity.exe'),
    ].filter(Boolean)
    for (const candidate of candidates) {
      if (exists(candidate)) return { ok: true, target: candidate, kind: 'bin', source: 'auto' }
    }
    const found = fromPath(['Antigravity.exe', 'antigravity.exe'], env, exists, ';')
    if (found) return { ok: true, target: found, kind: 'bin', source: 'auto' }
    return { ok: false, target: '', source: 'auto', error: '未自动找到 Antigravity.exe，请在页面下方填入安装路径' }
  }

  if (platform === 'darwin') {
    const apps = [
      '/Applications/Antigravity.app',
      path.posix.join(home, 'Applications', 'Antigravity.app'),
    ]
    for (const app of apps) {
      if (exists(app)) return { ok: true, target: app, kind: 'mac-app', source: 'auto' }
    }
    const found = fromPath(['antigravity'], env, exists, ':')
    if (found) return { ok: true, target: found, kind: 'bin', source: 'auto' }
    return { ok: false, target: '', source: 'auto', error: '未找到 Antigravity.app，请在页面下方填入路径' }
  }

  const linuxCandidates = ['/usr/bin/antigravity', '/usr/local/bin/antigravity', '/opt/Antigravity/antigravity']
  for (const candidate of linuxCandidates) {
    if (exists(candidate)) return { ok: true, target: candidate, kind: 'bin', source: 'auto' }
  }
  const found = fromPath(['antigravity'], env, exists, ':')
  if (found) return { ok: true, target: found, kind: 'bin', source: 'auto' }
  return { ok: false, target: '', source: 'auto', error: '未找到 antigravity 可执行文件，请在页面下方填入路径' }
}

async function isRunning(imageName, platform, execFn) {
  if (platform === 'win32') {
    const res = await execFn('tasklist.exe', ['/FI', `IMAGENAME eq ${imageName}`, '/NH'], 4000)
    return res.ok && res.stdout.toLowerCase().includes(imageName.toLowerCase())
  }
  const res = await execFn('pgrep', ['-x', imageName], 3000)
  return res.ok && res.stdout.trim().length > 0
}

export async function stopAntigravity({
  target = '',
  platform = process.platform,
  execFn = defaultExec,
  sleepFn = defaultSleep,
} = {}) {
  const imageName = platform === 'win32'
    ? (path.win32.basename(target || '') || 'Antigravity.exe')
    : (platform === 'darwin' ? 'Antigravity' : (path.posix.basename(target || '') || 'antigravity'))

  if (!(await isRunning(imageName, platform, execFn))) return { stopped: false }

  if (platform === 'win32') {
    await execFn('taskkill.exe', ['/IM', imageName, '/T'], 4000)
    for (let i = 0; i < 8; i++) {
      await sleepFn(250)
      if (!(await isRunning(imageName, platform, execFn))) return { stopped: true }
    }
    await execFn('taskkill.exe', ['/F', '/IM', imageName, '/T'], 4000)
    for (let i = 0; i < 10; i++) {
      await sleepFn(250)
      if (!(await isRunning(imageName, platform, execFn))) return { stopped: true }
    }
    return { stopped: true }
  }

  if (platform === 'darwin') {
    await execFn('osascript', ['-e', 'tell application "Antigravity" to quit'], 4000)
    for (let i = 0; i < 12; i++) {
      await sleepFn(250)
      if (!(await isRunning(imageName, platform, execFn))) return { stopped: true }
    }
    return { stopped: true }
  }

  await execFn('pkill', ['-TERM', '-x', imageName], 4000)
  for (let i = 0; i < 12; i++) {
    await sleepFn(250)
    if (!(await isRunning(imageName, platform, execFn))) return { stopped: true }
  }
  return { stopped: true }
}

export function launchAntigravity({
  port,
  appPath = '',
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  exists = defaultExists,
  spawnFn = spawn,
} = {}) {
  const located = findAntigravity({ appPath, platform, env, home, exists })
  if (!located.ok) return located

  const url = `http://127.0.0.1:${port}`
  const childEnv = { ...env, CLOUD_CODE_URL: url }
  try {
    let child
    if (located.kind === 'mac-app') {
      child = spawnFn('open', ['-a', located.target], { detached: true, stdio: 'ignore', env: childEnv })
    } else {
      child = spawnFn(located.target, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env: childEnv,
      })
    }
    child.unref?.()
    return { ok: true, pid: child.pid, target: located.target, url, source: located.source }
  } catch (error) {
    return { ok: false, target: located.target, url, error: `启动失败：${error?.message || error}` }
  }
}

export async function restartAntigravity({
  port,
  appPath = '',
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  exists = defaultExists,
  spawnFn = spawn,
  execFn = defaultExec,
  sleepFn = defaultSleep,
} = {}) {
  const located = findAntigravity({ appPath, platform, env, home, exists })
  if (!located.ok) return located
  const stop = await stopAntigravity({ target: located.target, platform, execFn, sleepFn })
  const launched = launchAntigravity({ port, appPath: located.target, platform, env, home, exists, spawnFn })
  return { ...launched, restarted: stop.stopped }
}
