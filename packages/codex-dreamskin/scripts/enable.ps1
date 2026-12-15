[CmdletBinding()]
param([switch]$RestartExisting, [switch]$RecoverExisting)

$ErrorActionPreference = 'Stop'
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor\dreamskin\scripts'
. (Join-Path $vendor 'common-windows.ps1')
. (Join-Path $vendor 'theme-windows.ps1')

$root = Join-Path $env:LOCALAPPDATA 'CodexDreamSkin'
if ($RecoverExisting -and $RestartExisting) { throw 'Automatic recovery cannot restart Codex.' }
if ($RecoverExisting) {
  . (Join-Path $PSScriptRoot 'connection.ps1') -FunctionsOnly
  $operationLock = $null
  $daemon = $null
  $committed = $false
  try {
    $operationLock = Enter-DreamSkinOperationLock -TimeoutMilliseconds 0
    $connection = Get-DreamSkinConnection -Root $root
    if ($connection.error) { throw $connection.error }
    if (-not $connection.supported -or -not $connection.processRunning -or -not $connection.cdpReady) {
      throw 'Codex is no longer running with a verified DreamSkin endpoint; no application was opened or restarted.'
    }
    if ($connection.watcherRunning) {
      [Console]::Out.WriteLine('{"outcome":"success","category":"none"}')
      return
    }
    $registered = $null
    foreach ($candidate in @(Get-DreamSkinRegisteredCodexInstalls)) {
      $candidateIdentity = Get-DreamSkinQuickCdpIdentity -Codex $candidate
      if ($null -ne $candidateIdentity) {
        $registered = [pscustomobject]@{ Codex = $candidate; Identity = $candidateIdentity }
        break
      }
    }
    if ($null -eq $registered) {
      throw 'The verified official Codex session changed before recovery.'
    }
    # Respect an explicit upstream pause; recovery must never clear it.
    if (Test-DreamSkinPaused -StateRoot $root) { throw 'DreamSkin is paused; enable it explicitly to resume.' }
    $node = Get-DreamSkinNodeRuntime
    $paths = Get-DreamSkinThemePaths -StateRoot $root
    if (-not (Test-Path -LiteralPath $paths.Active -PathType Container)) { throw 'The active DreamSkin theme is unavailable.' }
    $injector = Join-Path $vendor 'injector.mjs'
    $identity = Get-DreamSkinQuickCdpIdentity -Codex $registered.Codex
    if ($null -eq $identity -or $identity.BrowserId -cne $registered.Identity.BrowserId -or
      (Get-DreamSkinQuickProcesses -Codex $registered.Codex).Count -eq 0) {
      throw 'Codex closed or changed before recovery; no application was opened.'
    }
    $injectorArgs = @((ConvertTo-DreamSkinProcessArgument -Value $injector), '--watch', '--port', '9335',
      '--browser-id', $identity.BrowserId, '--theme-dir', (ConvertTo-DreamSkinProcessArgument -Value $paths.Active),
      '--pause-file', (ConvertTo-DreamSkinProcessArgument -Value $paths.PauseFile))
    $daemon = Start-Process -FilePath $node.Path -ArgumentList $injectorArgs -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $root 'injector.log') -RedirectStandardError (Join-Path $root 'injector-error.log')
    $startedAt = Get-DreamSkinProcessStartedAt -ProcessId $daemon.Id
    if (-not $startedAt) { throw 'The new DreamSkin watcher exited during recovery.' }
    $deadline = [DateTime]::UtcNow.AddSeconds(6)
    $verified = $false
    do {
      $targets = @(Get-DreamSkinQuickJson -Endpoint 'json/list' | Where-Object { Test-DreamSkinCdpPageTarget -Target $_ -Port 9335 })
      if ($targets.Count -gt 0 -and (Test-DreamSkinQuickPortOwner -Codex $registered.Codex)) {
        $verified = Test-DreamSkinInjectedMarker -Target $targets[0]
      }
      if ($verified -or $daemon.HasExited) { break }
      Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $verified -or $daemon.HasExited) { throw 'The restored DreamSkin watcher did not produce a verified skin.' }
    $state = [pscustomobject]@{
      schemaVersion = 3; platform = 'windows'; port = 9335
      injectorPid = $daemon.Id; injectorStartedAt = $startedAt; injectorPath = $injector
      nodePath = $node.Path; nodeVersion = $node.Version
      codexExe = $registered.Codex.Executable; codexPackageRoot = $registered.Codex.PackageRoot
      codexPackageFullName = $registered.Codex.PackageFullName; codexPackageFamilyName = $registered.Codex.PackageFamilyName
      codexVersion = $registered.Codex.Version; browserId = $identity.BrowserId
      themeDir = $paths.Active; pauseFile = $paths.PauseFile
      createdAt = [DateTime]::UtcNow.ToString('o')
    }
    Write-DreamSkinState -Path (Join-Path $root 'state.json') -State $state
    $committed = $true
    [Console]::Out.WriteLine('{"outcome":"success","category":"none"}')
  } catch {
    [Console]::Out.WriteLine((@{ outcome = 'failure'; category = 'state-reconciliation-failed'; detail = $_.Exception.Message } | ConvertTo-Json -Compress))
  } finally {
    if ($daemon -and -not $committed -and -not $daemon.HasExited) { Stop-Process -InputObject $daemon -Force -ErrorAction SilentlyContinue }
    if ($operationLock) { Exit-DreamSkinOperationLock -Mutex $operationLock }
  }
  return
}
$token = [guid]::NewGuid().ToString('N')
$resultPath = Get-DreamSkinStartResultPath -StateRoot $root -Token $token
$startError = $null
try {
  try {
    # Setup validates its downloaded runtime. An installed runtime is validated
    # once by startup, immediately before use, including its Authenticode gate.
    if (-not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $vendor) 'runtime\node') -PathType Container)) {
      & (Join-Path $PSScriptRoot 'ensure-node.ps1') -Quiet
    }
    if (-not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $vendor) 'runtime\node\LICENSE') -PathType Leaf)) {
      throw 'Bundled Node.js license is missing.'
    }
    & (Join-Path $vendor 'start-dream-skin.ps1') -Port 9335 -ResultToken $token -RestartExisting:$RestartExisting | Out-Null
  } catch {
    $startError = $_.Exception.Message
  }

  $result = $null
  if (Test-Path -LiteralPath $resultPath -PathType Leaf) {
    $result = Read-DreamSkinStartResult -StateRoot $root -Token $token
  }
  $restartMessage = 'Codex is open without a verified Dream Skin CDP endpoint. Close it first or explicitly use -RestartExisting.'
  $outcome = 'failure'
  $category = 'internal-start-failure'
  if ($null -ne $result) {
    $category = $result.category
    if ($result.outcome -ceq 'success' -and $null -eq $startError) { $outcome = 'success' }
  }
  if (-not $RestartExisting -and $startError -ceq $restartMessage) { $category = 'restart-required' }
  [Console]::Out.WriteLine(([ordered]@{
    outcome = $outcome
    category = $category
    detail = $startError
  } | ConvertTo-Json -Compress))
} finally {
  if (Test-Path -LiteralPath $resultPath -PathType Leaf) {
    Remove-Item -LiteralPath $resultPath -Force -ErrorAction SilentlyContinue
  }
}
