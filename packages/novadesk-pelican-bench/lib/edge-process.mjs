import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';

// Edge can replace its launcher process during startup. Identify this export's
// processes by their executable and unique profile, rather than a retired PID.
const stopProfile = String.raw`
$ErrorActionPreference = 'Stop'
$edgeProfilePath = $env:NOVADESK_MODEL_LAB_EDGE_PROFILE
$edgeExecutablePath = $env:NOVADESK_MODEL_LAB_EDGE_EXECUTABLE
$pattern = '(?i)(?:^|\s)(?:"--user-data-dir=(?<profile>[^"]+)"|--user-data-dir="(?<profile>[^"]+)"|--user-data-dir=(?<profile>\S+))(?=\s|$)'
$emptyChecks = 0
for ($attempt = 0; $attempt -lt 5; $attempt++) {
  $edgeProcesses = @(Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" | Where-Object {
    if (-not [string]::Equals($_.ExecutablePath, $edgeExecutablePath, [StringComparison]::OrdinalIgnoreCase)) { return $false }
    $argument = [regex]::Match($_.CommandLine, $pattern)
    $argument.Success -and [string]::Equals($argument.Groups['profile'].Value, $edgeProfilePath, [StringComparison]::OrdinalIgnoreCase)
  })
  if (-not $edgeProcesses.Count) { if (++$emptyChecks -ge 2) { exit 0 } }
  else {
    $emptyChecks = 0
    foreach ($candidate in $edgeProcesses) {
      $edgeProcess = Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue
      if ($edgeProcess -and [string]::Equals($edgeProcess.Path, $edgeExecutablePath, [StringComparison]::OrdinalIgnoreCase) -and
          [Math]::Abs(($edgeProcess.StartTime - $candidate.CreationDate).TotalSeconds) -lt 1) {
        Stop-Process -InputObject $edgeProcess -Force -ErrorAction SilentlyContinue
      }
    }
  }
  Start-Sleep -Milliseconds 100
}
throw 'GIF browser profile is still in use'
`;

export function stopEdgeProfile(executable, profile) {
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolveStop, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', stopProfile], {
      windowsHide: true, timeout: 7000,
      env: { ...process.env, NOVADESK_MODEL_LAB_EDGE_PROFILE: resolve(profile), NOVADESK_MODEL_LAB_EDGE_EXECUTABLE: resolve(executable) },
    }, error => error ? reject(Object.assign(new Error('GIF 渲染浏览器未能退出，已保留临时目录'), { code: 'EDGE_CLEANUP' })) : resolveStop());
  });
}
