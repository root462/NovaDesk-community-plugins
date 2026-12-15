[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('status','background','use','save','import')][string]$Operation,
  [string]$StateRoot,
  [string]$PayloadPath
)
$ErrorActionPreference = 'Stop'
$scriptRoot = $PSScriptRoot
$vendorRoot = Join-Path (Split-Path -Parent $scriptRoot) 'vendor\dreamskin\scripts'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
. (Join-Path $vendorRoot 'common-windows.ps1')
. (Join-Path $vendorRoot 'theme-windows.ps1')

function Read-Payload {
  if ($PayloadPath) {
    if (-not (Test-Path -LiteralPath $PayloadPath -PathType Leaf)) { throw 'Dream Skin adapter payload is missing.' }
    return (Get-Content -LiteralPath $PayloadPath -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop)
  }
  $text = [Console]::In.ReadToEnd()
  if (-not $text) { return [pscustomobject]@{} }
  return ($text | ConvertFrom-Json -ErrorAction Stop)
}
function Json-Output([object]$Value) {
  $Value | ConvertTo-Json -Depth 16 -Compress
}
function Path-Root([string]$Value) {
  if ($Value) { return [System.IO.Path]::GetFullPath($Value) }
  return [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'CodexDreamSkin'))
}
function Decode-Image([string]$Data, [string]$Extension, [string]$Root) {
  if (-not $Data -or $Data.Length % 4 -ne 0 -or $Data -notmatch '^[A-Za-z0-9+/]*={0,2}$') { throw '背景图片编码无效。' }
  if ($Extension -notin @('.png','.jpg','.jpeg','.webp')) { throw '不支持的背景图片格式。' }
  try { $bytes = [Convert]::FromBase64String($Data) } catch { throw '背景图片编码无效。' }
  if ($bytes.Length -lt 1 -or $bytes.Length -gt 10MB) { throw '背景图片大小必须在 1 到 10 MiB 之间。' }
  Ensure-DreamSkinManagedDirectory -Path $Root -Root $Root
  $temp = Join-Path $Root ('.adapter-image-' + [guid]::NewGuid().ToString('N') + $Extension)
  Assert-DreamSkinNoReparseComponents -Path $temp
  try {
    [System.IO.File]::WriteAllBytes($temp, $bytes)
    Assert-DreamSkinImageFile -Path $temp
    return $temp
  } catch { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue; throw }
}
$root = Path-Root $StateRoot
$payload = Read-Payload
if ($Operation -ne 'status' -and -not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $vendorRoot) 'runtime\node\node.exe') -PathType Leaf)) {
  & (Join-Path $scriptRoot 'ensure-node.ps1') -Quiet
}
switch ($Operation) {
  'status' {
    $paths = Get-DreamSkinThemePaths -StateRoot $root
    $active = $null
    if (Test-Path -LiteralPath $paths.Active -PathType Container) {
      try {
        $loaded = Read-DreamSkinTheme -ThemeDirectory $paths.Active -SkipImageMetadata
        $active = [pscustomobject]@{ Id = "$($loaded.Theme.id)"; Name = if ($loaded.Theme.name) { "$($loaded.Theme.name)" } else { "$($loaded.Theme.id)" }; ImagePath = $loaded.ImagePath; Theme = $loaded.Theme }
      } catch { $active = $null }
    }
    $themes = @()
    if (Test-Path -LiteralPath $paths.Saved -PathType Container) {
      foreach ($item in @(Get-DreamSkinSavedThemes -StateRoot $root -SkipImageMetadata)) {
        $imagePath = $null
        try { $imagePath = (Read-DreamSkinTheme -ThemeDirectory $item.Path -SkipImageMetadata).ImagePath } catch {}
        $themes += [pscustomobject]@{ Id = "$($item.Id)"; Name = "$($item.Name)"; Path = "$($item.Path)"; ImagePath = $imagePath }
      }
    }
    Json-Output ([pscustomobject]@{ active = $active; themes = @($themes) })
  }
  'background' {
    $extension = "$($payload.extension)".ToLowerInvariant()
    $temp = Decode-Image "$($payload.data)" $extension $root
    try {
      $name = "$($payload.name)".Trim()
      if ($name.Length -gt 80) { throw '主题名称过长。' }
      $current = $null
      try { $current = (Read-DreamSkinTheme -ThemeDirectory (Get-DreamSkinThemePaths -StateRoot $root).Active -SkipImageMetadata).Theme } catch {}
      $result = if ($null -ne $current) { Set-DreamSkinActiveThemeImage -ImagePath $temp -StateRoot $root } else { Set-DreamSkinActiveTheme -ImagePath $temp -Name $name -StateRoot $root }
      Json-Output ([pscustomobject]@{ Id = "$($result.Theme.id)"; Name = if ($result.Theme.name) { "$($result.Theme.name)" } else { "$($result.Theme.id)" }; ImagePath = $result.ImagePath; Theme = $result.Theme })
    } finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
  }
  'use' {
    $id = "$($payload.id)"
    if (-not $id -or $id.Length -gt 80) { throw '主题 ID 无效。' }
    $match = @(Get-DreamSkinSavedThemes -StateRoot $root -SkipImageMetadata | Where-Object { "$($_.Id)" -ceq $id })
    if ($match.Count -ne 1) { throw '找不到指定的本地主题。' }
    $result = Use-DreamSkinSavedTheme -ThemeDirectory $match[0].Path -StateRoot $root
    Json-Output ([pscustomobject]@{ Id = "$($result.Theme.id)"; Name = if ($result.Theme.name) { "$($result.Theme.name)" } else { "$($result.Theme.id)" }; ImagePath = $result.ImagePath; Theme = $result.Theme })
  }
  'save' {
    $name = "$($payload.name)".Trim()
    $result = Save-DreamSkinCurrentTheme -Name $name -StateRoot $root
    Json-Output ([pscustomobject]@{ Id = "$($result.Theme.id)"; Name = if ($result.Theme.name) { "$($result.Theme.name)" } else { "$($result.Theme.id)" }; ImagePath = $result.ImagePath; Theme = $result.Theme })
  }
  'import' {
    $archive = "$($payload.archivePath)"
    $bytes = -1
    if ($null -ne $payload.packageBytes) { $bytes = [int64]$payload.packageBytes }
    $sha = if ($payload.packageSha256) { "$($payload.packageSha256)" } else { $null }
    $result = Import-DreamSkinThemeZip -ArchivePath $archive -StateRoot $root -ExpectedArchiveBytes $bytes -ExpectedArchiveSha256 $sha
    Json-Output $result
  }
}
