[CmdletBinding()]
param([string]$NovaDeskPath)

& (Join-Path $PSScriptRoot "install.ps1") @PSBoundParameters
exit $LASTEXITCODE
