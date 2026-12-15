# Load this plugin into a throw-away novadesk: a separate HOME means the real
# novadesk, its plugins and its sign-ins are never touched.
#
#   pwsh -File scripts/try.ps1
#   pwsh -File scripts/try.ps1 -Login        # also sign in through the browser
#
# novadesk must be on PATH, or set $env:NOVADESK to the executable.

param(
  [string]$NovaDesk = $env:NOVADESK,
  [switch]$Login,
  [int]$Port = 3499
)

$ErrorActionPreference = "Stop"
$pluginDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $NovaDesk) {
  $cmd = Get-Command novadesk -ErrorAction SilentlyContinue
  if ($cmd) { $NovaDesk = $cmd.Source } else { throw "novadesk not found; set -NovaDesk <path to novadesk.exe> or `$env:NOVADESK" }
}

$sandbox = Join-Path ([System.IO.Path]::GetTempPath()) ("novadesk-sandbox-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $sandbox | Out-Null
New-Item -ItemType Directory -Path (Join-Path $sandbox ".config") | Out-Null
New-Item -ItemType Directory -Path (Join-Path $sandbox ".cache") | Out-Null

$env:HOME = $sandbox
$env:XDG_CONFIG_HOME = Join-Path $sandbox ".config"
$env:XDG_CACHE_HOME = Join-Path $sandbox ".cache"
$env:NOVADESK_ADDR = "127.0.0.1:$Port"

function Invoke-NovaDesk {
  param([string[]]$Arguments)
  & $NovaDesk @Arguments
}

Write-Host "sandbox: $sandbox" -ForegroundColor Cyan
Write-Host "`n== plugin add" -ForegroundColor Green
Invoke-NovaDesk @("plugin", "add", $pluginDir)
Write-Host "`n== plugin --json" -ForegroundColor Green
Invoke-NovaDesk @("plugin", "--json")

if ($Login) {
  Write-Host "`n== plugin login workrally (a browser window will open)" -ForegroundColor Green
  Invoke-NovaDesk @("plugin", "login", "workrally")
}

Write-Host "`n== provider test workrally" -ForegroundColor Green
Invoke-NovaDesk @("provider", "test", "workrally")
Write-Host "`n== quota" -ForegroundColor Green
Invoke-NovaDesk @("quota")

Write-Host "`nThe sandbox is kept at $sandbox so you can inspect plugin-auth.json." -ForegroundColor Yellow
Write-Host "Delete it when you are done." -ForegroundColor Yellow