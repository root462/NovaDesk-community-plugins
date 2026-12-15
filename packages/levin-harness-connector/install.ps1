# Install Levin for novadesk from GitHub in one command, and pin the model entry
# novadesk may write. Windows.
#
# Lévin Harness has a Windows build: the GitHub releases carry
# Levin-Harness-<version>-x64.exe. Install that first. This script has not been
# run on a real Windows machine yet — it is reviewed, not proven.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Create
#   powershell -ExecutionPolicy Bypass -File install.ps1 -List
#
# One line from the web, no clone:
#
#   irm https://raw.githubusercontent.com/YaoYinYing/levin-harness-connector/main/install.ps1 | iex
#
# Why a script at all: novadesk runs agent plugins in moejs, with no fs and no
# process.env, so a plugin cannot look at Levin's config to find out which entry
# to write — and novadesk's JSON editor only replaces key paths that already
# exist, so a wrong or missing choice destroys the whole llmConfigs array. This
# script does the one part a plugin cannot: read the config, choose an entry,
# and pin its id into the installed copy of slot.js.
#
# Everything is idempotent: running it twice re-pins and reloads, nothing else.
[CmdletBinding()]
param(
  [switch]$Create,   # no usable entry yet: append one to Levin's config first (quit Levin)
  [switch]$List,     # only print Levin's model entries and their ids
  [switch]$Link,     # also put a `novadesk` command on PATH (%LOCALAPPDATA%\Microsoft\WindowsApps)
  [string]$NovaDesk,   # novadesk.exe or novadesk-cli.exe, if not found automatically
  [string]$Spec = "github:YaoYinYing/levin-harness-connector"
)

$ErrorActionPreference = 'Stop'
$name = 'levin-harness-connector'   # the package: plugin add/off/on
$agent = 'levin-harness'             # the agent id: model selection

function Say([string]$m) { Write-Host $m }
function Die([string]$m) { Write-Error "install.ps1: $m"; exit 1 }

# novadesk on Windows is novadesk.exe (the app) or novadesk-cli.exe (the command line,
# from the release assets). Neither is on PATH by default.
function Resolve-NovaDesk {
  if ($NovaDesk) {
    if (-not (Test-Path $NovaDesk)) { Die "NovaDesk=$NovaDesk does not exist" }
    return (Resolve-Path $NovaDesk).Path
  }
  $onPath = Get-Command novadesk, novadesk-cli -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($onPath) { return $onPath.Source }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\novadesk\novadesk.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\novadesk\novadesk-cli.exe'),
    (Join-Path $env:LOCALAPPDATA 'novadesk\novadesk.exe'),
    (Join-Path $env:ProgramFiles 'novadesk\novadesk.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'novadesk\novadesk.exe'),
    (Join-Path $env:USERPROFILE 'novadesk\novadesk.exe'),
    (Join-Path $env:USERPROFILE 'Downloads\novadesk-windows-amd64.exe'),
    (Join-Path $env:USERPROFILE 'Downloads\novadesk-cli-windows-amd64.exe')
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c)) { return (Resolve-Path $c).Path }
  }
  return $null
}

$novadeskExe = Resolve-NovaDesk
if (-not $novadeskExe) {
  Die @"
no novadesk found. Looked on PATH, then in %LOCALAPPDATA%\Programs\novadesk,
%LOCALAPPDATA%\novadesk, %ProgramFiles%\novadesk and your Downloads.
If it lives elsewhere:
    powershell -ExecutionPolicy Bypass -File install.ps1 -NovaDesk "C:\path\to\novadesk.exe"
"@
}
Say "-> novadesk: $novadeskExe"

if ($Link) {
  # A .cmd shim, so `novadesk` works in a new shell. WindowsApps is already on PATH.
  $binDir = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps'
  $shim = Join-Path $binDir 'novadesk.cmd'
  New-Item -ItemType Directory -Force -Path $binDir | Out-Null
  # %* passes arguments through; the quotes keep a path with spaces intact
  Set-Content -Path $shim -Encoding ASCII -Value "@echo off`r`n`"$novadeskExe`" %*"
  Say "-> wrote $shim"
  if (-not (($env:PATH -split ';') -contains $binDir)) {
    Say "  note: $binDir is not on PATH in this session; open a new terminal to use plain 'novadesk'"
  }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Die "node is not on PATH. Install Node.js 18 or newer (https://nodejs.org) and run this again."
}

Say "-> installing $Spec"
& $novadeskExe plugin add $Spec
if ($LASTEXITCODE -ne 0) { Die "novadesk plugin add failed (exit $LASTEXITCODE)" }

# The installed copy, not a clone: novadesk loads plugins from its own folder, so
# that is the slot.js novadesk reads.
$cfgDir = if ($env:NOVADESK_CONFIG_DIR) { $env:NOVADESK_CONFIG_DIR }
elseif ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME 'novadesk' }
else { Join-Path $env:USERPROFILE '.config\novadesk' }
$pluginDir = Get-ChildItem -Path (Join-Path $cfgDir 'plugins\node_modules') -Directory -ErrorAction SilentlyContinue |
  Where-Object { Test-Path (Join-Path $_.FullName 'package.json') } |
  Where-Object { (Get-Content (Join-Path $_.FullName 'package.json') -Raw | ConvertFrom-Json).name -eq $name } |
  Select-Object -First 1
if (-not $pluginDir) { Die "could not find the installed $name under $cfgDir\plugins\node_modules" }
Say "-> plugin lives at $($pluginDir.FullName)"

$pinArgs = @((Join-Path $pluginDir.FullName 'tools\pin-slot.mjs'))
if ($Create) { $pinArgs += '--create' }
if ($List) { $pinArgs += '--list' }
Say "-> pinning the Levin model entry novadesk may write"
& node @pinArgs
if ($LASTEXITCODE -ne 0) { Die "pinning failed (see above)" }
if ($List) { exit 0 }

# A plugin's agent module is compiled when novadesk starts, so a new pin is only
# read after the plugin is loaded again.
& $novadeskExe plugin off $name 2>$null | Out-Null
& $novadeskExe plugin on $name 2>$null | Out-Null

Say ""
Say "Done. In novadesk -> Agents -> the Levin row, pick a model."
Say "Levin reads its model when a chat starts: send the next message or open a new chat."
Say "Undo: pick Levin's previous model in that row, or `"$novadeskExe`" $agent default."
