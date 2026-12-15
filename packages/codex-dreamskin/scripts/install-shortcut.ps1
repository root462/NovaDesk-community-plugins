[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$plugin = Split-Path -Parent $PSScriptRoot
$bootstrap = Join-Path $PSScriptRoot 'launch-themed.ps1'
$settings = Join-Path $env:LOCALAPPDATA 'NovaDeskDreamSkin'
. (Join-Path $plugin 'vendor\dreamskin\scripts\common-windows.ps1')
. (Join-Path $plugin 'vendor\dreamskin\scripts\theme-windows.ps1')
Assert-DreamSkinNoReparseComponents -Path $settings
Assert-DreamSkinNoReparseComponents -Path $bootstrap
[IO.Directory]::CreateDirectory($settings) | Out-Null
$stable = Join-Path $settings 'launch-themed.ps1'
Assert-DreamSkinNoReparseComponents -Path $stable
Write-DreamSkinUtf8FileAtomically -Path $stable -Content ([IO.File]::ReadAllText($bootstrap))
$registration = Join-Path $settings 'installation.json'
Assert-DreamSkinNoReparseComponents -Path $registration
Write-DreamSkinUtf8FileAtomically -Path $registration -Content ((@{ schemaVersion = 1; pluginRoot = $plugin } | ConvertTo-Json -Compress))
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'Codex - DreamSkin.lnk'
Assert-DreamSkinNoReparseComponents -Path $shortcutPath
$shell = New-Object -ComObject WScript.Shell
try {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $shortcut.Arguments = '-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + $stable + '"'
  $shortcut.WorkingDirectory = $settings
  $shortcut.Description = 'Launch Codex with the DreamSkin theme and loopback debugging interface.'
  $shortcut.Save()
} finally { [Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) | Out-Null }
[Console]::Out.WriteLine('{"message":"Codex - DreamSkin shortcut created in Start menu."}')
