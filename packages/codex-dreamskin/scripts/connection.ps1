[CmdletBinding()]
param([string]$StateRoot = (Join-Path $env:LOCALAPPDATA 'CodexDreamSkin'), [switch]$FunctionsOnly)

$ErrorActionPreference = 'Stop'
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor\dreamskin\scripts'
. (Join-Path $vendor 'common-windows.ps1')


function Get-DreamSkinQuickProcesses {
  param([Parameter(Mandatory = $true)][object]$Codex)
  return @(Get-Process -Name 'ChatGPT' -ErrorAction SilentlyContinue | Where-Object {
    $candidate = $_.Path
    $candidate -and (Test-DreamSkinPathEqual -Left $candidate -Right $Codex.Executable)
  })
}

function Test-DreamSkinQuickPortOwner {
  param([Parameter(Mandatory = $true)][object]$Codex)
  $listeners = [NovaDeskDreamSkin.ConnectionNative]::Listeners(9335)
  if ($listeners.Count -eq 0) { return $false }
  foreach ($listener in $listeners) {
    if ($listener.LocalAddress -notin @('127.0.0.1', '::1')) { return $false }
    $owner = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
    if (-not $owner -or -not $owner.Path -or
      -not (Test-DreamSkinPathEqual -Left $owner.Path -Right $Codex.Executable)) { return $false }
  }
  return $true
}
function Get-DreamSkinQuickCdpIdentity {
  param([Parameter(Mandatory = $true)][object]$Codex)
  if (-not (Test-DreamSkinQuickPortOwner -Codex $Codex)) { return $null }
  $version = Get-DreamSkinQuickJson -Endpoint 'json/version'
  if ($null -eq $version -or -not (Test-DreamSkinWebSocketUrl -Value "$($version.webSocketDebuggerUrl)" -Port 9335)) { return $null }
  $match = [regex]::Match(([Uri]$version.webSocketDebuggerUrl).AbsolutePath, '^/devtools/browser/(?<id>[A-Za-z0-9._-]{1,200})$')
  if (-not $match.Success) { return $null }
  $targets = @(Get-DreamSkinQuickJson -Endpoint 'json/list' | Where-Object { Test-DreamSkinCdpPageTarget -Target $_ -Port 9335 })
  if ($targets.Count -eq 0 -or -not (Test-DreamSkinQuickPortOwner -Codex $Codex)) { return $null }
  return [pscustomobject]@{ BrowserId = $match.Groups['id'].Value; Targets = $targets }
}


function Test-DreamSkinInjectorState {
  param([AllowNull()][object]$State, [AllowNull()][object]$Codex)
  if ($null -eq $State -or [int]$State.port -ne 9335 -or -not $State.injectorPid -or
    -not $State.injectorStartedAt -or -not $State.nodePath -or -not $State.injectorPath -or
    -not $State.browserId -or -not $State.codexPackageFamilyName) { return $false }
  if (-not [IO.Path]::IsPathRooted("$($State.injectorPath)") -or
    [IO.Path]::GetFileName("$($State.injectorPath)") -ine 'injector.mjs' -or
    [IO.Path]::GetFileName("$($State.nodePath)") -ine 'node.exe' -or
    -not (Test-DreamSkinBrowserId -Value "$($State.browserId)")) { return $false }
  if ($PSBoundParameters.ContainsKey('Codex')) { return $null -ne $Codex }
  return $null -ne (Get-DreamSkinCodexInstallFromState -State $State)
}

function Test-DreamSkinInjectorRunning {
  param([AllowNull()][object]$State, [switch]$StateValidated)
  if (-not $StateValidated -and -not (Test-DreamSkinInjectorState -State $State)) { return $false }
  $processId = [int]$State.injectorPid
  $handle = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if (-not $handle) { return $false }
  $processPath = $handle.Path
  $commandLine = [NovaDeskDreamSkin.ConnectionNative]::CommandLine($processId)
  $portPattern = '(?i)(?:^|\s)--port(?:=|\s+)' + [regex]::Escape("$($State.port)") + '(?=$|\s)'
  $browserPattern = '(?:^|\s)(?i:--browser-id)(?:=|\s+)' + [regex]::Escape("$($State.browserId)") + '(?=$|\s)'
  $matches = $processPath -and
    (Test-DreamSkinPathEqual -Left $processPath -Right "$($State.nodePath)") -and
    (Test-DreamSkinCommandLineToken -CommandLine $commandLine -Token "$($State.injectorPath)") -and
    (Test-DreamSkinCommandLineToken -CommandLine $commandLine -Token '--watch') -and
    [regex]::IsMatch($commandLine, $portPattern) -and [regex]::IsMatch($commandLine, $browserPattern) -and
    $handle.StartTime.ToUniversalTime().ToString('o') -eq "$($State.injectorStartedAt)"
  if (-not $matches) { throw 'The recorded DreamSkin watcher PID belongs to another process; state was preserved.' }
  return $true
}

function Get-DreamSkinQuickJson {
  param([string]$Endpoint)
  $request = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:9335/$Endpoint")
  $request.Proxy = $null
  $request.AllowAutoRedirect = $false
  $request.Timeout = 700
  $request.ReadWriteTimeout = 700
  $response = $null
  $reader = $null
  try {
    $response = $request.GetResponse()
    if ([int]$response.StatusCode -ne 200 -or $response.ContentLength -gt 262144) { return $null }
    $reader = [IO.StreamReader]::new($response.GetResponseStream(), [Text.Encoding]::UTF8)
    $buffer = New-Object char[] 262145
    $count = $reader.ReadBlock($buffer, 0, $buffer.Length)
    if ($count -ge $buffer.Length) { return $null }
    $decoded = (-join $buffer[0..([Math]::Max(0, $count - 1))]) | ConvertFrom-Json -ErrorAction Stop
    # Windows PowerShell preserves ConvertFrom-Json arrays as a single pipeline object.
    # Emit their entries so the caller validates each CDP target independently.
    if ($decoded -is [array]) { foreach ($entry in $decoded) { Write-Output $entry }; return }
    return $decoded
  } catch { return $null }
  finally { if ($reader) { $reader.Dispose() }; if ($response) { $response.Dispose() } }
}

function Test-DreamSkinInjectedMarker {
  param([Parameter(Mandatory = $true)][object]$Target)
  $socket = [Net.WebSockets.ClientWebSocket]::new()
  $deadline = [Threading.CancellationTokenSource]::new(1000)
  try {
    $socket.Options.Proxy = $null
    [void]$socket.ConnectAsync([Uri]$Target.webSocketDebuggerUrl, $deadline.Token).GetAwaiter().GetResult()
    # Mirrors upstream renderer-readiness: require the actual installed style, including adopted sheets.
    $expression = "(() => { const s = window.__CODEX_DREAM_SKIN_STATE__; return !!(document.documentElement.getAttribute('data-dream-skin') === 'active' && s && s.themeId && ((s.styleMode === 'adopted' && [...document.adoptedStyleSheets].includes(s.styleSheet)) || (s.styleMode === 'style' && document.getElementById('codex-dream-skin-style') === s.styleNode && s.styleNode?.isConnected))); })()"
    $payload = [Text.Encoding]::UTF8.GetBytes((@{ id = 1; method = 'Runtime.evaluate'; params = @{ expression = $expression; returnByValue = $true } } | ConvertTo-Json -Depth 5 -Compress))
    [void]$socket.SendAsync([ArraySegment[byte]]::new($payload), [Net.WebSockets.WebSocketMessageType]::Text, $true, $deadline.Token).GetAwaiter().GetResult()
    $buffer = New-Object byte[] 32768
    $message = [IO.MemoryStream]::new()
    try {
      while (-not $deadline.IsCancellationRequested) {
        $received = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $deadline.Token).GetAwaiter().GetResult()
        if ($received.MessageType -ne [Net.WebSockets.WebSocketMessageType]::Text) { return $false }
        $message.Write($buffer, 0, $received.Count)
        if ($message.Length -gt 65536) { return $false }
        if ($received.EndOfMessage) {
          $answer = [Text.Encoding]::UTF8.GetString($message.ToArray()) | ConvertFrom-Json
          if ($answer.id -eq 1) { return $answer.result.result.value -is [bool] -and $answer.result.result.value }
          $message.SetLength(0)
        }
      }
    } finally { $message.Dispose() }
  } catch { return $false }
  finally { $socket.Dispose(); $deadline.Dispose() }
  return $false
}

function Get-DreamSkinConnection {
  param([string]$Root)
  $result = [ordered]@{ supported = $false; processRunning = $false; cdpReady = $false; watcherRunning = $false; applied = $false; historicalEnabled = $false }
  try { $current = Get-DreamSkinCodexInstall } catch { return [pscustomobject]$result }
  $result.supported = $true
  $state = $null
  try { $state = Read-DreamSkinState -Path (Join-Path $Root 'state.json') }
  catch { $result.error = $_.Exception.Message }
  $installs = @($current)
  $saved = Resolve-DreamSkinCodexInstallFromState -State $state -RegisteredInstalls $installs
  if ($null -ne $state -and $null -eq $saved) {
    $installs = @(Get-DreamSkinRegisteredCodexInstalls)
    $saved = Resolve-DreamSkinCodexInstallFromState -State $state -RegisteredInstalls $installs
  }
  $result.historicalEnabled = Test-DreamSkinInjectorState -State $state -Codex $saved
  if ($null -ne $state -and -not $result.historicalEnabled) {
    $result.error = 'The saved DreamSkin injector provenance cannot be validated; enable DreamSkin explicitly to reconcile its state.'
  }
  if ($result.historicalEnabled) {
    try { $result.watcherRunning = Test-DreamSkinInjectorRunning -State $state -StateValidated }
    catch { $result.error = $_.Exception.Message }
  }
  foreach ($install in $installs) {
    if ((Get-DreamSkinQuickProcesses -Codex $install).Count -eq 0) { continue }
    $result.processRunning = $true
    if (-not (Test-DreamSkinQuickPortOwner -Codex $install)) { continue }
    $version = Get-DreamSkinQuickJson -Endpoint 'json/version'
    if ($null -eq $version -or -not (Test-DreamSkinWebSocketUrl -Value "$($version.webSocketDebuggerUrl)" -Port 9335) -or
      ([Uri]$version.webSocketDebuggerUrl).AbsolutePath -cnotmatch '^/devtools/browser/[A-Za-z0-9._-]{1,200}$') { continue }
    $targets = @(Get-DreamSkinQuickJson -Endpoint 'json/list' | Where-Object { Test-DreamSkinCdpPageTarget -Target $_ -Port 9335 })
    if ($targets.Count -eq 0 -or -not (Test-DreamSkinQuickPortOwner -Codex $install)) { continue }
    $result.cdpReady = $true
    # A single bounded renderer probe; a responsive CDP socket alone is never an applied skin.
    $result.applied = Test-DreamSkinInjectedMarker -Target $targets[0]
    break
  }
  return [pscustomobject]$result
}

if (-not $FunctionsOnly) {
  try { $result = Get-DreamSkinConnection -Root $StateRoot }
  catch { $result = [ordered]@{ supported = $true; processRunning = $false; cdpReady = $false; watcherRunning = $false; applied = $false; historicalEnabled = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Compress -Depth 4))
}
