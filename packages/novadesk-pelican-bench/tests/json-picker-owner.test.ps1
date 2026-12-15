# RYP: exercise the production owner resolver against actual Windows window handles.
$ErrorActionPreference = 'Stop'
$pickerAssembly = [Reflection.Assembly]::LoadFrom((Join-Path $PSScriptRoot '../vendor/json-save/SaveJson.exe'))
$pickerType = $pickerAssembly.GetType('SaveJson', $true)
$ownerResolver = $pickerType.GetMethod('ResolveParentWindow', [Reflection.BindingFlags]'NonPublic,Static')
if (-not $ownerResolver) { throw 'The native picker cannot resolve a visible NovaDesk owner when its background parent has no window' }
$novadeskWindow = Get-Process -Name novadesk -ErrorAction Stop | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
if (-not $novadeskWindow) { throw 'A visible NovaDesk window is required for native owner acceptance' }
$cases = @(
  [pscustomobject]@{name='existing NovaDesk owner';pid=$novadeskWindow.Id},
  [pscustomobject]@{name='exited background parent';pid=2147483000},
  [pscustomobject]@{name='headless test process';pid=$PID}
)
foreach ($case in $cases) {
  $resolved = [IntPtr]$ownerResolver.Invoke($null, @([int]$case.pid))
  if ($resolved -ne $novadeskWindow.MainWindowHandle) { throw "Invalid owner for $($case.name): $resolved" }
  [pscustomobject]@{case=$case.name;pass=$true;owner=$resolved.ToInt64();expected=$novadeskWindow.MainWindowHandle.ToInt64()}
}
