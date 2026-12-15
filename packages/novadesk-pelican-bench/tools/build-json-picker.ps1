$ErrorActionPreference = 'Stop'
$novadeskProject = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$novadeskPicker = Join-Path $novadeskProject 'vendor\json-save'
$novadeskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $novadeskCompiler)) { throw 'The Windows .NET Framework C# compiler is required to rebuild the bundled JSON picker.' }
$novadeskBinary = Join-Path $novadeskPicker 'SaveJson.exe'
$novadeskSource = Join-Path $novadeskPicker 'SaveJson.cs'
$novadeskManifest = Join-Path $novadeskPicker 'SaveJson.manifest'
& $novadeskCompiler /nologo /target:winexe /optimize+ /codepage:65001 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/win32manifest:$novadeskManifest" "/out:$novadeskBinary" $novadeskSource
if ($LASTEXITCODE -ne 0) { throw 'JSON picker compilation failed' }
$result = Get-FileHash -LiteralPath $novadeskBinary -Algorithm SHA256
$checksums = Join-Path $novadeskProject 'vendor\windows-helpers.json'
$hashes = Get-Content -LiteralPath $checksums -Raw -Encoding UTF8 | ConvertFrom-Json
$hashes.'json-save/SaveJson.exe' = $result.Hash.ToLowerInvariant()
[IO.File]::WriteAllText($checksums, (($hashes | ConvertTo-Json) + [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
$result
