# Install the DeepTutor agent plugin into NovaDesk.
#
#   powershell -c "irm https://raw.githubusercontent.com/Emilia06120878/novadesk-agent-deeptutor/main/install.ps1 | iex"
#
# Optional: -Home <workspace> overrides discovery; -CheckOnly only prints it.
# Set NOVADESK_BIN to point at the novadesk executable when it is not on PATH.
param(
    [Alias('Home')]
    [string]$Workspace,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$Repo = 'github:Emilia06120878/novadesk-agent-deeptutor'

function Test-DeepTutorHome([string]$Path) {
    if (-not $Path) { return $false }
    return Test-Path -LiteralPath (Join-Path $Path 'data\user\settings\model_catalog.json') -PathType Leaf
}

function Resolve-DeepTutorHome {
    if ($Workspace) {
        $explicit = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Workspace)
        if (-not (Test-DeepTutorHome $explicit)) {
            throw "No data\user\settings\model_catalog.json under $explicit. Start DeepTutor once or pass the correct -Home."
        }
        return $explicit
    }

    # An existing explicit home is authoritative, matching the plugin host.
    if (Test-DeepTutorHome $env:DEEPTUTOR_HOME) {
        return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:DEEPTUTOR_HOME)
    }

    # Otherwise use the managed desktop workspace. LOCALAPPDATA makes this rule
    # independent of user name, drive and application install location.
    if ($env:LOCALAPPDATA) {
        $desktop = Join-Path $env:LOCALAPPDATA 'Open DeepTutor\workspace'
        if (Test-DeepTutorHome $desktop) { return $desktop }
    }

    $candidates = @((Get-Location).Path)
    if ($env:USERPROFILE) {
        $candidates += @(
            (Join-Path $env:USERPROFILE '.deeptutor'),
            (Join-Path $env:USERPROFILE 'DeepTutor\workspace'),
            (Join-Path $env:USERPROFILE 'deeptutor\workspace')
        )
    }
    if ($env:LOCALAPPDATA) {
        $candidates += Join-Path $env:LOCALAPPDATA 'DeepTutor\workspace'
    }
    if ($env:ProgramFiles) {
        $candidates += Join-Path $env:ProgramFiles 'DeepTutor\workspace'
    }
    foreach ($candidate in $candidates) {
        if (Test-DeepTutorHome $candidate) {
            return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($candidate)
        }
    }

    throw 'DeepTutor was not found. Open it once to create its workspace, or run install.ps1 -Home <workspace>.'
}

function Find-NovaDesk {
    if ($env:NOVADESK_BIN -and (Test-Path -LiteralPath $env:NOVADESK_BIN)) {
        return (Resolve-Path -LiteralPath $env:NOVADESK_BIN).Path
    }
    $found = Get-Command novadesk -ErrorAction SilentlyContinue
    if ($found) { return $found.Source }

    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\NovaDesk\novadesk.exe'),
        (Join-Path $env:LOCALAPPDATA 'NovaDesk\novadesk.exe'),
        (Join-Path $env:LOCALAPPDATA 'NovaDesk\novadesk-windows-amd64.exe'),
        (Join-Path $env:ProgramFiles 'NovaDesk\novadesk.exe')
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    return $null
}

$selectedHome = Resolve-DeepTutorHome
$desktopHome = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Open DeepTutor\workspace' } else { $null }
$isDesktopHome = $desktopHome -and ($selectedHome.TrimEnd('\') -ieq $desktopHome.TrimEnd('\'))
Write-Host "DeepTutor workspace: $selectedHome"
if ($CheckOnly) { exit 0 }

# The plugin host reads this variable while targeting its fixed home link.
# Future NovaDesk GUI/CLI processes also need it for explicit CLI/custom layouts.
$env:DEEPTUTOR_HOME = $selectedHome

$novadesk = Find-NovaDesk
if (-not $novadesk) {
    throw 'novadesk was not found. Install NovaDesk first: https://usenovadesk.ai'
}

Write-Host "novadesk: $novadesk"
Write-Host "adding $Repo"
& $novadesk plugin add $Repo
$code = $LASTEXITCODE
if ($null -ne $code -and $code -ne 0) {
    throw "novadesk plugin add failed (exit $code)"
}

Write-Host ''
if ($isDesktopHome) {
    # The fixed home link discovers this standard workspace on every load.
    # Do not leave a persistent variable that could later override a reinstall.
    Write-Host 'Installed. Desktop discovery uses the home link; no environment variable or restart is required.'
} else {
    # Only explicit CLI/custom layouts need persistence for later GUI processes.
    [Environment]::SetEnvironmentVariable('DEEPTUTOR_HOME', $selectedHome, 'User')
    Write-Host 'Installed. Restart NovaDesk so its desktop process inherits DEEPTUTOR_HOME.'
}
Write-Host 'Then:'
Write-Host '  1. NovaDesk -> Agents -> DeepTutor -> pick a model'
Write-Host '  2. DeepTutor -> Settings -> model list -> the NovaDesk profile'
Write-Host ''
& $novadesk ls | Select-String -Pattern 'DeepTutor'
