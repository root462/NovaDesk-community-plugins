// Manages the per-user CLOUD_CODE_URL environment variable on Windows
// (HKCU\Environment). Uses reg.exe for fast (~15ms) synchronous registry updates
// and broadcasts WM_SETTINGCHANGE asynchronously via -EncodedCommand (zero
// quoting issues) so Explorer, taskbar, Start Menu and new terminals pick up
// the change immediately without blocking the event loop.
import { execFileSync, spawn } from 'node:child_process'

export const ENV_NAME = 'CLOUD_CODE_URL'

const BROADCAST_PS = `
Add-Type -Namespace AgyWin -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true, CharSet = System.Runtime.InteropServices.CharSet.Auto)]
public static extern System.IntPtr SendMessageTimeout(
  System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam,
  uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);
'@
$res = [System.UIntPtr]::Zero
[void][AgyWin.Native]::SendMessageTimeout([System.IntPtr]0xffff, 0x001A, [System.UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$res)
`.trim()

export const BROADCAST_ENCODED = Buffer.from(BROADCAST_PS, 'utf16le').toString('base64')

function runHidden(file, args, timeout = 4000) {
  return execFileSync(file, args, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
  })
}

function defaultBroadcast() {
  try {
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
      '-EncodedCommand', BROADCAST_ENCODED,
    ], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref?.()
  } catch {}
}

export function readWinUserEnv(name = ENV_NAME, execFn = runHidden) {
  try {
    const out = execFn('reg.exe', ['query', 'HKCU\\Environment', '/v', name], 4000)
    const match = new RegExp(`^\\s*${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, 'mi').exec(out)
    return match ? match[1].trim() : ''
  } catch {
    return ''
  }
}

export function writeWinUserEnv(name = ENV_NAME, value = null, execFn = runHidden, broadcastFn = defaultBroadcast) {
  if (value) {
    execFn('reg.exe', ['add', 'HKCU\\Environment', '/v', name, '/t', 'REG_SZ', '/d', String(value), '/f'], 4000)
  } else {
    try {
      execFn('reg.exe', ['delete', 'HKCU\\Environment', '/v', name, '/f'], 4000)
    } catch (error) {
      if (!readWinUserEnv(name, execFn)) return
      throw error
    }
  }
  broadcastFn()
}

export function createWinEnvSync({
  name = ENV_NAME,
  readFn = readWinUserEnv,
  writeFn = writeWinUserEnv,
} = {}) {
  let known
  return {
    sync(desired) {
      const want = desired ? String(desired) : ''
      if (known === undefined) known = readFn(name)
      if (known === want) {
        return { changed: false, active: Boolean(want), value: want }
      }
      try {
        writeFn(name, want || null)
        known = want
        return { changed: true, active: Boolean(want), value: want }
      } catch (error) {
        return { changed: false, active: Boolean(known), value: known, error: error?.message || String(error) }
      }
    },
  }
}
