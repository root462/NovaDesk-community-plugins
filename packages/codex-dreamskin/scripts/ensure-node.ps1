[CmdletBinding()]
param([string]$ArchivePath, [switch]$Quiet)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor\dreamskin'
. (Join-Path $vendor 'scripts\common-windows.ps1')
. (Join-Path $vendor 'scripts\theme-windows.ps1')
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'node-runtime.json') -Raw | ConvertFrom-Json
if ($manifest.version -cne '22.23.1' -or
    $manifest.url -cne 'https://nodejs.org/dist/v22.23.1/node-v22.23.1-win-x64.zip' -or
    $manifest.sha256 -cne '7df0bc9375723f4a86b3aa1b7cc73342423d9677a8df4538aca31a049e309c29') {
  throw 'Invalid pinned Node.js runtime manifest.'
}
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') {
  throw 'Automatic Node.js setup currently requires Windows x64.'
}
$runtime = Join-Path $vendor 'runtime'
$target = Join-Path $runtime 'node'
$node = Join-Path $target 'node.exe'
Assert-DreamSkinNoReparseComponents -Path $runtime
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$hasher = [System.Security.Cryptography.SHA256]::Create()
try { $identity = ([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($target.ToLowerInvariant())))).Replace('-', '') }
finally { $hasher.Dispose() }
$mutex = [Threading.Mutex]::new($false, ('Local\NovaDeskDreamSkinNode-' + $identity))
$locked = $false
$work = $null
try {
  try { $locked = $mutex.WaitOne(240000) } catch [Threading.AbandonedMutexException] { $locked = $true }
  if (-not $locked) { throw 'Another Node.js setup is still running. Try again shortly.' }
  Assert-DreamSkinNoReparseComponents -Path $target
  if (Test-Path -LiteralPath $target) {
    $verified = Get-DreamSkinValidatedNodeRuntime -Path $node
    if (-not (Test-Path -LiteralPath (Join-Path $target 'LICENSE') -PathType Leaf)) { throw 'Bundled Node.js license is missing.' }
    if (-not $Quiet) { [Console]::Out.WriteLine((@{ version = $verified.Version; installed = $false } | ConvertTo-Json -Compress)) }
    return
  }
  $work = Join-Path $runtime ('.node-setup-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  if ($ArchivePath) {
    $archive = [IO.Path]::GetFullPath($ArchivePath)
    Assert-DreamSkinNoReparseComponents -Path $archive
  } else {
    $archive = Join-Path $work 'node.zip'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $request = [Net.HttpWebRequest]::Create($manifest.url)
    $request.AllowAutoRedirect = $false
    $request.Timeout = 120000
    $request.ReadWriteTimeout = 120000
    $response = $request.GetResponse()
    try {
      if ([int]$response.StatusCode -ne 200 -or $response.ContentLength -gt 64MB) { throw 'Invalid Node.js download response.' }
      $source = $response.GetResponseStream()
      $destination = [IO.File]::Open($archive, [IO.FileMode]::CreateNew)
      try {
        $buffer = New-Object byte[] 65536
        $total = 0L
        while (($count = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
          $total += $count
          if ($total -gt 64MB) { throw 'Node.js download exceeds 64 MiB.' }
          $destination.Write($buffer, 0, $count)
        }
      } finally { $destination.Dispose(); $source.Dispose() }
    } finally { $response.Dispose() }
  }
  $archiveStream = [IO.File]::OpenRead($archive)
  $archiveHasher = [Security.Cryptography.SHA256]::Create()
  try {
    if ($archiveStream.Length -gt 64MB) { throw 'Node.js archive exceeds 64 MiB.' }
    $archiveHash = ([BitConverter]::ToString($archiveHasher.ComputeHash($archiveStream))).Replace('-', '').ToLowerInvariant()
  } finally { $archiveStream.Dispose(); $archiveHasher.Dispose() }
  if ($archiveHash -cne $manifest.sha256) {
    throw 'Node.js archive SHA-256 verification failed. Nothing was installed.'
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($archive)
  $staging = Join-Path $work 'node'
  New-Item -ItemType Directory -Path $staging | Out-Null
  try {
    foreach ($name in @('node.exe', 'LICENSE')) {
      $expected = 'node-v22.23.1-win-x64/' + $name
      $entries = @($zip.Entries | Where-Object { $_.FullName -ceq $expected })
      if ($entries.Count -ne 1 -or $entries[0].Length -lt 1 -or $entries[0].Length -gt 128MB) { throw 'Invalid Node.js archive entry.' }
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entries[0], (Join-Path $staging $name), $false)
    }
  } finally { $zip.Dispose() }
  $verified = Get-DreamSkinValidatedNodeRuntime -Path (Join-Path $staging 'node.exe')
  if ($verified.Version -cne $manifest.version) { throw 'Node.js runtime version does not match the pinned manifest.' }
  Assert-DreamSkinNoReparseComponents -Path $target
  [IO.Directory]::Move($staging, $target)
  if (-not $Quiet) { [Console]::Out.WriteLine((@{ version = $verified.Version; installed = $true } | ConvertTo-Json -Compress)) }
} finally {
  if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
  if ($locked) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
