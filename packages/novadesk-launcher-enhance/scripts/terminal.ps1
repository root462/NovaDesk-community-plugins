param([Parameter(Mandatory=$true)][string]$Spec)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Spec)) | ConvertFrom-Json
$exitCode = 1
try {
  $self = Get-Process -Id $PID -ErrorAction Stop
  $record = @{pid=$PID; started=$self.StartTime.ToUniversalTime().ToString('o'); status='running'; agentId=$data.id}
  $record | ConvertTo-Json -Compress | Set-Content -LiteralPath $data.receipt -Encoding UTF8
  foreach ($property in $data.env.PSObject.Properties) { [Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value, 'Process') }
  $arguments = @($data.args | ForEach-Object {[string]$_})
  & ([string]$data.file) @arguments
  if ($null -eq $LASTEXITCODE) { $exitCode = 0 } else { $exitCode = $LASTEXITCODE }
  @{status='exited';exitCode=$exitCode;agentId=$data.id} | ConvertTo-Json -Compress | Set-Content -LiteralPath $data.receipt -Encoding UTF8
} catch {
  @{status='error';message=$_.Exception.Message;agentId=$data.id} | ConvertTo-Json -Compress | Set-Content -LiteralPath $data.receipt -Encoding UTF8
  Write-Host $_.Exception.Message -ForegroundColor Red
}
if ($exitCode -ne 0) { Write-Host "Agent exited with code $exitCode. Press Enter to close."; Read-Host | Out-Null }
exit $exitCode
