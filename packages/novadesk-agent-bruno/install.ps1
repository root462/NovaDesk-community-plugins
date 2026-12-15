# One-line installer for Windows:
#   powershell -c "irm https://raw.githubusercontent.com/d0ngyu/novadesk-agent-bruno/main/install.ps1 | iex"
$ErrorActionPreference = 'Stop'
$Repo = 'github:d0ngyu/novadesk-agent-bruno'

$novadesk = Get-Command novadesk -ErrorAction SilentlyContinue
if (-not $novadesk) {
  Write-Error "novadesk not found on PATH. Install NovaDesk first, then run: novadesk plugin add $Repo"
  exit 1
}

Write-Host "Installing $Repo ..."
& $novadesk.Source plugin add $Repo
Write-Host 'Done. Open NovaDesk -> Agents -> Bruno and pick a model, then restart Bruno.'

