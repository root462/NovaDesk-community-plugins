// Windows: starts the endpoint outside novadesk's job object. novadesk runs its plugin
// host, and whatever the host starts, in a job that kills every process in it once the
// job closes, and lets none break away: each time novadesk quits, or restarts the host
// (a plugin added, updated or switched), the endpoint would be killed with it, before
// it could take CLOUD_CODE_URL out of the user's environment. A process WMI starts
// (Win32_Process.Create) is a child of WMI's own host, in no job of the caller's, and
// runs as the same user in the same session. Its window is hidden (ShowWindow 0), and
// it is given the whole environment, as WMI would otherwise start it with the user's
// default one.
//
// Checked on Windows 11 with novadesk 0.1.5356 and Windows PowerShell 5.1: the process
// is in no job, in the user's session, and outlives the plugin host's job.
import path from 'node:path'
import { execFile } from 'node:child_process'
import { system32 } from './winenv.mjs'

// One argument as the C runtime reads it back from a command line.
export function quoteArg(arg) {
  const s = String(arg)
  if (s && !/[\s"]/.test(s)) return s
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
}

// Only names reach PowerShell's command line; the command line and folder of the
// process to start go in the environment, and are not handed on to it. The script says
// what went wrong on stdout: PowerShell started with -EncodedCommand writes its own
// errors as CLIXML.
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try {',
  '  $line = $env:AGY_NATIVE_START_LINE',
  '  $dir = $env:AGY_NATIVE_START_DIR',
  '  Remove-Item env:AGY_NATIVE_START_LINE, env:AGY_NATIVE_START_DIR',
  "  $vars = [string[]](Get-ChildItem env: | ForEach-Object { $_.Name + '=' + $_.Value })",
  '  $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0; EnvironmentVariables = $vars }',
  '  $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $line; CurrentDirectory = $dir; ProcessStartupInformation = $startup }',
  "  if ($r.ReturnValue -ne 0) { throw ('Win32_Process.Create returned ' + $r.ReturnValue) }",
  "  'pid ' + $r.ProcessId",
  '} catch {',
  "  'error ' + $_.Exception.Message",
  '  exit 1',
  '}',
].join('\n')

// Starts `file args` that way, with `env` and in `cwd`, and resolves with its pid.
export function startOutsideJob(file, args, { env = process.env, cwd, run = execFile, timeout = 60000 } = {}) {
  const line = [file, ...args].map(quoteArg).join(' ')
  const powershell = system32(path.win32.join('WindowsPowerShell', 'v1.0', 'powershell.exe'), env)
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    run(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      timeout,
      env: { ...env, AGY_NATIVE_START_LINE: line, AGY_NATIVE_START_DIR: cwd || path.dirname(file) },
    }, (error, stdout) => {
      const said = String(stdout ?? '').trim()
      const pid = Number(/^pid (\d+)$/m.exec(said)?.[1])
      if (!error && pid > 0) return resolve(pid)
      reject(new Error(/^error (.+)$/m.exec(said)?.[1]?.trim() || error?.message || `no process id in "${said}"`))
    })
  })
}
