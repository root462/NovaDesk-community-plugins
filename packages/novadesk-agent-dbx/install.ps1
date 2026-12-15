# One-line installer for Windows:
#   powershell -c "irm https://raw.githubusercontent.com/zonsunny/novadesk-agent-dbx/main/install.ps1 | iex"
$ErrorActionPreference = 'Stop'
$Repo = 'github:zonsunny/novadesk-agent-dbx'

$novadesk = Get-Command novadesk -ErrorAction SilentlyContinue
if (-not $novadesk) {
  Write-Error "novadesk not found on PATH. Install NovaDesk first, then run: novadesk plugin add $Repo"
  exit 1
}

Write-Host "Installing $Repo ..."
& $novadesk.Source plugin add $Repo
Write-Host 'Done. Open NovaDesk Agents page (or run `novadesk ls`) and pick a model for DBX.'
