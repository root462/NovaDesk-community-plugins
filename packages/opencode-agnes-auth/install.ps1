$ErrorActionPreference = 'Stop'

function Invoke-NovaDeskCommand {
    param([string]$Executable, [string[]]$TaskArguments)
    $outputFile = [IO.Path]::GetTempFileName()
    $errorFile = [IO.Path]::GetTempFileName()
    try {
        $arguments = @($TaskArguments | ForEach-Object { '"' + $_ + '"' })
        $process = Start-Process -FilePath $Executable -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput $outputFile -RedirectStandardError $errorFile
        $outputText = Get-Content -LiteralPath $outputFile -Raw -Encoding UTF8
        if ($process.ExitCode -ne 0) {
            $errorText = Get-Content -LiteralPath $errorFile -Raw -Encoding UTF8
            throw "NovaDesk failed (exit $($process.ExitCode)): $errorText"
        }
        return $outputText
    } finally {
        Remove-Item -LiteralPath $outputFile, $errorFile -Force -ErrorAction SilentlyContinue
    }
}

try {
    $novadeskCommand = Get-Command novadesk -ErrorAction SilentlyContinue
    $novadeskExe = if ($novadeskCommand) { $novadeskCommand.Source } else { $null }
    if (-not $novadeskExe) {
        $novadeskExe = Get-Process -Name 'novadesk-windows-amd64' -ErrorAction SilentlyContinue |
            Where-Object { $_.Path } | Select-Object -First 1 -ExpandProperty Path
    }
    if (-not $novadeskExe) {
        $downloadedNovaDesk = Join-Path $env:USERPROFILE 'Downloads\novadesk-windows-amd64.exe'
        if (Test-Path -LiteralPath $downloadedNovaDesk) { $novadeskExe = $downloadedNovaDesk }
    }
    if (-not $novadeskExe) { throw 'NovaDesk was not found. Start NovaDesk and run this installer again.' }

    Write-Host 'Installing the Agnes provider into NovaDesk...'
    $installOutput = Invoke-NovaDeskCommand -Executable $novadeskExe -TaskArguments @('plugin', 'add', $PSScriptRoot)
    Write-Host $installOutput
    $listing = Invoke-NovaDeskCommand -Executable $novadeskExe -TaskArguments @('plugin', 'list', '--json') | ConvertFrom-Json
    $provider = $listing.providers | Where-Object { $_.spec -eq $PSScriptRoot -and $_.id -in @('agnes', 'agnes-plugin') }
    if (-not $provider) { throw 'NovaDesk did not load the Agnes provider. See the installation output above.' }
    Write-Host ''
    Write-Host 'Installed. In NovaDesk, open Plugins, find Agnes AI, and sign in with your Agnes API key.'
    Write-Host 'Video requires NovaDesk 0.1.2077 or later.'
    exit 0
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
