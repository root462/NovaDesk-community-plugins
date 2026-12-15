param([string]$NovaDesk = 'novadesk')
$ErrorActionPreference = 'Stop'
$command = Get-Command $NovaDesk -CommandType Application -ErrorAction SilentlyContinue
if (-not $command) { throw 'NovaDesk was not found. Add it to PATH or pass -NovaDesk with its executable path.' }
$process = Start-Process -FilePath $command.Source -ArgumentList @('plugin', 'add', ('"' + $PSScriptRoot + '"')) -WindowStyle Hidden -PassThru -Wait
if ($process.ExitCode -ne 0) { throw 'NovaDesk could not install the plugin.' }
Write-Output 'Installed. Open Plugins > Claude Desktop Review & Model Rules in NovaDesk to configure it.'
