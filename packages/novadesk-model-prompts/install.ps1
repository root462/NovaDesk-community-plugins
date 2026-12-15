param([string]$NovaDeskPath)
$ErrorActionPreference = 'Stop'
if (-not $NovaDeskPath) {
    $novadeskCommand = Get-Command novadesk -ErrorAction SilentlyContinue
    if ($novadeskCommand) { $NovaDeskPath = $novadeskCommand.Source }
    else { $NovaDeskPath = Join-Path $env:LOCALAPPDATA 'Programs\novadesk\novadesk.exe' }
}
if (-not (Test-Path -LiteralPath $NovaDeskPath -PathType Leaf)) { throw 'NovaDesk was not found. Run install.ps1 -NovaDeskPath with the path to novadesk.exe.' }
$consoleLauncher = [IO.Path]::ChangeExtension($NovaDeskPath, '.com')
if (Test-Path -LiteralPath $consoleLauncher -PathType Leaf) { $NovaDeskPath = $consoleLauncher }
$configurationRoot = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $env:USERPROFILE '.config' }
$pluginRoot = Join-Path $configurationRoot 'novadesk\plugins'
$pluginDestination = Join-Path $pluginRoot 'novadesk-model-prompts'
New-Item -ItemType Directory -Force -Path $pluginDestination | Out-Null
if ([IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\') -ne [IO.Path]::GetFullPath($pluginDestination).TrimEnd('\')) {
    $runtimeEntries = @('package.json','index.mjs','prompts.middleware.js','lib','page','README.md','LICENSE','install.ps1','install.cmd')
    foreach ($entryName in $runtimeEntries) {
        $entryPath = Join-Path $PSScriptRoot $entryName
        if (Test-Path -LiteralPath $entryPath) { Copy-Item -LiteralPath $entryPath -Destination $pluginDestination -Recurse -Force }
    }
}
& $NovaDeskPath plugin add $pluginDestination
$pluginConfiguration = Join-Path $configurationRoot 'novadesk\plugins.json'
$registered = $false
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    if (Test-Path -LiteralPath $pluginConfiguration) {
        $configuration = Get-Content -Raw -LiteralPath $pluginConfiguration | ConvertFrom-Json
        $registered = @($configuration.plugins | Where-Object { $_.spec -eq $pluginDestination }).Count -gt 0
        if ($registered) { break }
    }
    Start-Sleep -Milliseconds 150
}
if (-not $registered) { throw 'NovaDesk did not register the plugin. Add the destination folder in Plugins manually.' }
Write-Host 'Installed. Open NovaDesk > Plugins > Model Prompts.'
Write-Host $pluginDestination
