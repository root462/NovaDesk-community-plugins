param(
    [string]$NovaDeskPath = 'novadesk'
)
$ErrorActionPreference = 'Stop'
$pelicanProject = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not (Test-Path -LiteralPath $NovaDeskPath -PathType Leaf)) {
    $pelicanCommand = Get-Command novadesk -ErrorAction SilentlyContinue
    if (-not $pelicanCommand) { throw 'NovaDesk was not found. Pass -NovaDeskPath with the executable path.' }
    $NovaDeskPath = $pelicanCommand.Source
}
if (-not (Test-Path -LiteralPath (Join-Path $pelicanProject 'package.json'))) { throw 'Plugin package.json is missing.' }
& $NovaDeskPath plugin add $pelicanProject
if ($LASTEXITCODE -ne 0) { throw "NovaDesk plugin installation failed (exit $LASTEXITCODE)." }
Write-Output 'Installed Model Lab. Open Plugins > Model Lab in NovaDesk.'
