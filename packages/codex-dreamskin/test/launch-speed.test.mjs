import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const quote = value => `'${value.replaceAll("'", "''")}'`;

test('startup reuses only the same verified renderer and watcher; explicit restart retains its own path', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dreamskin-launch-speed-'));
  try {
    const vendor = resolve('vendor/dreamskin/scripts');
    const source = await readFile(join(vendor, 'start-dream-skin.ps1'), 'utf8');
    await writeFile(join(directory, 'start-dream-skin.ps1'), source);
    await writeFile(join(directory, 'theme-windows.ps1'), '');
    await writeFile(join(directory, 'localization-windows.ps1'), '');
    await writeFile(join(directory, 'common-windows.ps1'), `
. ${quote(join(vendor, 'common-windows.ps1'))}
function Enter-DreamSkinOperationLock { return 'owned-lock' }
function Exit-DreamSkinOperationLock { $script:released = $true }
function Get-DreamSkinNodeRuntime { return @{ Path = 'C:\\signed\\node.exe'; Version = '22.23.1' } }
function Get-DreamSkinCodexInstall { return @{ Executable = 'C:\\official\\ChatGPT.exe'; PackageRoot = 'C:\\official' } }
function Resolve-DreamSkinLanguage { return 'en' }
function Get-DreamSkinThemePaths { return @{ Root = $env:LOCALAPPDATA; Active = 'C:\\themes\\active'; PauseFile = 'C:\\themes\\paused' } }
function Ensure-DreamSkinManagedDirectory {}
function Resolve-DreamSkinConfigPaths { return @{ ConfigPath = 'unused'; BackupPath = 'unused' } }
function Initialize-DreamSkinThemeStore { return Get-DreamSkinThemePaths }
function Test-DreamSkinPaused { return $script:paused }
function Read-DreamSkinState { return @{ port = 9335; browserId = 'browser-one'; themeDir = 'C:\\themes\\active'; pauseFile = 'C:\\themes\\paused'; injectorPid = 42; injectorStartedAt = 'stamp'; nodePath = 'C:\\signed\\node.exe'; injectorPath = (Join-Path $PSScriptRoot 'injector.mjs') } }
function Get-DreamSkinCodexStatePathCandidate { return Get-DreamSkinCodexInstall }
function Get-DreamSkinCodexInstallFromState { return Get-DreamSkinCodexInstall }
function Get-DreamSkinCodexProcesses { return @(@{ ProcessId = 7 }) }
function Get-DreamSkinVerifiedCdpIdentity {
  $script:identities++
  return @{ BrowserId = $(if ($script:changed -and $script:verified) { 'browser-two' } else { 'browser-one' }) }
}
function Test-DreamSkinPendingAppearanceTransaction { return $false }
function Get-DreamSkinNativeProcessInfo {
  return @{ ProcessId = 42; ExecutablePath = 'C:\\signed\\node.exe'; CommandLine = ('node.exe "' + (Join-Path $PSScriptRoot 'injector.mjs') + '" --watch --theme-dir C:\\themes\\active --pause-file C:\\themes\\paused --port 9335 --browser-id ' + $(if ($script:wrongWatcher) { 'other-browser' } else { 'browser-one' })) }
}
function Get-DreamSkinProcessStartedAt { return $(if ($script:reusedPid) { 'other-stamp' } else { 'stamp' }) }
function Invoke-DreamSkinNative {
  param($FilePath, $ArgumentList, [switch]$SeparateStderr)
  if ($ArgumentList -notcontains '--verify' -or $ArgumentList -notcontains '--browser-id') { throw 'Wrong renderer verification command' }
  $script:verified++
  return @{ ExitCode = $(if ($script:failedVerify) { 1 } else { 0 }); Output = @('{}'); ErrorOutput = @() }
}
function Write-DreamSkinUtf8FileAtomically {}
function Write-DreamSkinStartResult { param($StateRoot, $Token, $Outcome); $script:outcome = $Outcome }
function Stop-DreamSkinRecordedInjector { $script:stopped++; throw 'normal-reconcile-path' }
function Stop-DreamSkinCodex { $script:restarted++; throw 'explicit-restart-path' }
`);
    const harness = `
$ErrorActionPreference = 'Stop'
$env:LOCALAPPDATA = ${quote(directory)}
foreach ($case in @('healthy', 'verify-failed', 'browser-changed', 'wrong-watcher', 'pid-reused', 'paused', 'restart')) {
  $script:released = $false; $script:outcome = ''; $script:stopped = 0; $script:restarted = 0; $script:verified = 0; $script:identities = 0
  $script:failedVerify = $case -eq 'verify-failed'; $script:changed = $case -eq 'browser-changed'; $script:wrongWatcher = $case -eq 'wrong-watcher'; $script:reusedPid = $case -eq 'pid-reused'; $script:paused = $case -eq 'paused'
  $caught = ''
  try { . ${quote(join(directory, 'start-dream-skin.ps1'))} -Port 9335 -ResultToken ('a' * 32) -RestartExisting:($case -eq 'restart') } catch { $caught = $_.Exception.Message }
  if (-not $script:released) { throw "Lock was not released: $case : $caught" }
  if ($case -eq 'healthy') {
    if ($caught -or $script:stopped -or $script:restarted -or $script:verified -ne 1 -or $script:outcome -ne 'success') { throw "Healthy watcher was not reused: $caught" }
  } elseif ($case -eq 'restart') {
    if ($caught -ne 'explicit-restart-path' -or $script:restarted -ne 1 -or $script:verified) { throw "Explicit restart was skipped: $caught" }
  } elseif ($caught -ne 'normal-reconcile-path' -or $script:outcome -eq 'success' -or $script:stopped -ne 1) { throw "Unsafe session reused in $case : $caught" }
}
# Read-only native probe against this test's listener, never the user's app.
. ${quote(join(vendor, 'common-windows.ps1'))}
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
try {
  $probeWatch = [Diagnostics.Stopwatch]::StartNew()
  $port = $listener.LocalEndpoint.Port
  $self = Get-Process -Id $PID
  if (-not (Test-DreamSkinCodexPortOwner -Port $port -Codex @{ Executable = $self.Path })) { throw 'Native TCP owner rejected self' }
  if (Test-DreamSkinCodexPortOwner -Port $port -Codex @{ Executable = 'C:\\foreign\\ChatGPT.exe' }) { throw 'Native TCP owner accepted foreign executable' }
  $info = Get-DreamSkinNativeProcessInfo -ProcessId $PID
  if ($info.ProcessId -ne $PID -or -not $info.CommandLine -or -not $info.ExecutablePath) { throw 'Native process identity missing' }
  $probeWatch.Stop()
  [Console]::WriteLine(('native-owned-listener-and-self-identity-ms=' + $probeWatch.ElapsedMilliseconds))
} finally { $listener.Stop() }
$tokens = $null; $errors = $null
foreach ($file in @(${['common-windows.ps1', 'native-windows.ps1', 'start-dream-skin.ps1'].map(file => quote(join(vendor, file))).join(', ')}, ${quote(resolve('scripts/enable.ps1'))}, ${quote(resolve('scripts/connection.ps1'))})) {
  [void][Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw ($errors | Out-String) }
}
[Console]::WriteLine('seven startup identity/reuse cases, native ownership/process probes, five parsers passed')
`;
    const harnessPath = join(directory, 'launch-speed.ps1');
    await writeFile(harnessPath, harness);
    const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', harnessPath], { timeout: 15000 });
    assert.match(result.stdout, /seven startup identity\/reuse cases, native ownership\/process probes, five parsers passed/);
    console.log(result.stdout.trim());
  } finally { await rm(directory, { recursive: true, force: true }); }
});
