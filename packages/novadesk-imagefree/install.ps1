$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$novadesk = $null
$cmd = Get-Command novadesk -ErrorAction SilentlyContinue
if ($cmd) { $novadesk = $cmd.Source }
if (-not $novadesk) {
  $candidate = Join-Path $env:LOCALAPPDATA 'Programs\novadesk\novadesk.exe'
  if (Test-Path $candidate) { $novadesk = $candidate }
}
if (-not $novadesk) { throw '找不到 novadesk，请先安装 NovaDesk。' }
& $novadesk plugin add $here
if ($LASTEXITCODE -ne 0) { throw '添加插件失败。' }
'imagefree' | & $novadesk plugin login imagefree
if ($LASTEXITCODE -ne 0) { throw '启用插件失败。' }
Write-Host ''
Write-Host '安装完成。模型 id: imagefree/imagefree'
