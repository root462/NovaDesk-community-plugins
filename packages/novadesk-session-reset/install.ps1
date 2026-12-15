[CmdletBinding()]
param(
    [string]$NovaDeskPath,
    [string]$ProviderId
)

$ErrorActionPreference = 'Stop'

try {
    if ($PSBoundParameters.ContainsKey('ProviderId') -and [string]::IsNullOrWhiteSpace($ProviderId)) {
        throw 'ProviderId must not be empty. Omit it to choose providers in the plugin page.'
    }
    if ([string]::IsNullOrWhiteSpace($NovaDeskPath)) {
        $command = Get-Command novadesk -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $command) {
            throw 'NovaDesk was not found. Install it or pass -NovaDeskPath with the full path to novadesk.com or novadesk.exe.'
        }
        $NovaDeskPath = $command.Source
    }

    $NovaDeskPath = (Resolve-Path -LiteralPath $NovaDeskPath -ErrorAction Stop).ProviderPath
    if (-not (Test-Path -LiteralPath $NovaDeskPath -PathType Leaf)) {
        throw 'NovaDeskPath must point to the NovaDesk executable.'
    }

    & $NovaDeskPath plugin add 'github:gungod-99/novadesk-session-reset#main'
    if ($LASTEXITCODE -ne 0) {
        throw "NovaDesk plugin installation failed (exit $LASTEXITCODE)."
    }

    if ($PSBoundParameters.ContainsKey('ProviderId')) {
        $options = @{
            all = $false
            rules = @(@{
                providerId = $ProviderId
                enabled = $true
                maxModelTurns = 80
                keepRecentModelTurns = 24
                dropReasoning = $true
            })
            diagnostics = $false
        } | ConvertTo-Json -Compress
        if ($PSVersionTable.PSVersion.Major -lt 7 -or
            ($PSVersionTable.PSVersion.Major -eq 7 -and $PSVersionTable.PSVersion.Minor -lt 3) -or
            $PSNativeCommandArgumentPassing -eq 'Legacy') {
            $options = $options.Replace('"', '\"')
        }
        & $NovaDeskPath plugin options 'novadesk-session-reset' $options
        if ($LASTEXITCODE -ne 0) {
            throw "The plugin was installed, but provider configuration failed (exit $LASTEXITCODE)."
        }
    }

    $null = & $NovaDeskPath plugin list --json
    if ($LASTEXITCODE -ne 0) {
        throw "The plugin was installed, but listing plugins failed (exit $LASTEXITCODE)."
    }
    Write-Output 'Installed novadesk-session-reset. Open NovaDesk > Plugins > Conversation history, then choose your providers, adjust rules, and save. Existing plugin options are preserved unless -ProviderId is passed.'
} catch {
    Write-Error $_
    exit 1
}
