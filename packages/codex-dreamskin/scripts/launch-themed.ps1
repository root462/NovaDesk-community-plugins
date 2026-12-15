[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
function Show-Message([string]$Text, [int]$Type = 48) {
  $shell = New-Object -ComObject WScript.Shell
  try { return $shell.Popup($Text, 0, 'Codex DreamSkin', $Type) }
  finally { [Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) | Out-Null }
}
try {
  function Assert-LocalPath([string]$Path) {
    $current = [IO.Path]::GetFullPath($Path)
    while ($current) {
      if ([IO.File]::Exists($current) -or [IO.Directory]::Exists($current)) {
        if (([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'DreamSkin shortcut path contains a reparse point.' }
      }
      $parent = [IO.Path]::GetDirectoryName($current)
      if ($parent -eq $current) { break }
      $current = $parent
    }
  }
  $root = Join-Path $env:LOCALAPPDATA 'NovaDeskDreamSkin'
  Assert-LocalPath (Join-Path $root 'installation.json')
  $registration = [IO.File]::ReadAllText((Join-Path $root 'installation.json')) | ConvertFrom-Json
  if ($registration.schemaVersion -ne 1 -or -not [IO.Path]::IsPathRooted($registration.pluginRoot)) { throw 'Invalid DreamSkin installation registration.' }
  $plugin = [IO.Path]::GetFullPath($registration.pluginRoot)
  $enable = Join-Path $plugin 'scripts\enable.ps1'
  if (-not [IO.File]::Exists($enable)) { throw 'DreamSkin installation moved. Open the plugin and create the shortcut again.' }
  Assert-LocalPath $enable
  Assert-LocalPath (Join-Path $plugin 'vendor\dreamskin\scripts\common-windows.ps1')
  . (Join-Path $plugin 'vendor\dreamskin\scripts\common-windows.ps1')
  . (Join-Path $plugin 'vendor\dreamskin\scripts\theme-windows.ps1')
  . (Join-Path $plugin 'scripts\connection.ps1') -FunctionsOnly
  $connection = Get-DreamSkinConnection -Root (Join-Path $env:LOCALAPPDATA 'CodexDreamSkin')
  if ($connection.applied -and $connection.watcherRunning -and -not $connection.error) {
    [Console]::Out.WriteLine('{"outcome":"success","message":"DreamSkin is already applied."}')
    return
  }
  if ($connection.processRunning -and $connection.cdpReady -and -not $connection.error) {
    $output = @(& $enable -RecoverExisting)
  } else {
    $output = @(& $enable)
  }
  $result = ($output | Select-Object -Last 1) | ConvertFrom-Json
  if ($result.category -eq 'restart-required') {
    if ((Show-Message 'Codex must restart to apply DreamSkin. Save your work first. Restart Codex now?' 52) -ne 6) { return }
    $output = @(& $enable -RestartExisting)
    $result = ($output | Select-Object -Last 1) | ConvertFrom-Json
  }
  if ($result.outcome -ne 'success') { throw ('DreamSkin could not start: ' + $result.category + ' ' + $result.detail) }
  [Console]::Out.WriteLine('{"outcome":"success","message":"DreamSkin launch verified."}')
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  [void](Show-Message $_.Exception.Message)
  exit 1
}
