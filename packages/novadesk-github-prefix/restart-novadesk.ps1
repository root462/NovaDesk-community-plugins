# 手动重启 novadesk。页面上那个「重启 novadesk」按钮做的是同一件事，这里是把同一套动作做成双击版：
# 页面被 novadesk 判成「此页面已停止工作」时按钮点不了，就双击同目录的 restart-novadesk.cmd。
$ErrorActionPreference = "SilentlyContinue"

$exe = (Get-Command novadesk-windows-amd64.exe -ErrorAction SilentlyContinue).Source
if (-not $exe) { $exe = "D:ProgrammingTOOLnovadesk-windows-amd64.exe" }
$plugin = $PSScriptRoot

# 前缀只有一份真源：注册表里的用户环境变量。少了这一行，新开的 novadesk 还是读旧前缀。
$env:NOVADESK_MIRRORS       = [Environment]::GetEnvironmentVariable("NOVADESK_MIRRORS", "User")
$env:NOVADESK_GITHUB_MIRROR = [Environment]::GetEnvironmentVariable("NOVADESK_GITHUB_MIRROR", "User")
Write-Host ("前缀 = " + $env:NOVADESK_GITHUB_MIRROR)

$gui = Get-Process novadesk-windows-amd64 -ErrorAction SilentlyContinue |
       Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($gui) {
  Write-Host ("关掉 novadesk（pid " + $gui.Id + "）…")
  & taskkill /PID $gui.Id /T /F | Out-Null
  Start-Sleep -Milliseconds 1500
}
Write-Host "重新打开…"
Start-Process -FilePath $exe
Start-Sleep -Seconds 5
& $exe plugin on $plugin | Out-Null
Write-Host "完成：插件已重新登记。回到 novadesk 的「GitHub 镜像」页，点一次「重试」就好。"
Start-Sleep -Seconds 3
