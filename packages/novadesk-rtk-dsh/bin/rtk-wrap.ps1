param([Parameter(Mandatory=$true)][string]$Command)
$ErrorActionPreference = 'SilentlyContinue'

if (Get-Command rtk -CommandType Application -ErrorAction SilentlyContinue) {
  # Explicit shims: no dynamic scriptblock creation, so this also works better
  # under a constrained PowerShell language mode.
  if (Get-Command git -CommandType Application -ErrorAction SilentlyContinue) { function global:git { & rtk git @args } }
  if (Get-Command gh -CommandType Application -ErrorAction SilentlyContinue) { function global:gh { & rtk gh @args } }
  if (Get-Command glab -CommandType Application -ErrorAction SilentlyContinue) { function global:glab { & rtk glab @args } }
  if (Get-Command aws -CommandType Application -ErrorAction SilentlyContinue) { function global:aws { & rtk aws @args } }
  if (Get-Command psql -CommandType Application -ErrorAction SilentlyContinue) { function global:psql { & rtk psql @args } }
  if (Get-Command dotnet -CommandType Application -ErrorAction SilentlyContinue) { function global:dotnet { & rtk dotnet @args } }
  if (Get-Command docker -CommandType Application -ErrorAction SilentlyContinue) { function global:docker { & rtk docker @args } }
  if (Get-Command kubectl -CommandType Application -ErrorAction SilentlyContinue) { function global:kubectl { & rtk kubectl @args } }
  if (Get-Command oc -CommandType Application -ErrorAction SilentlyContinue) { function global:oc { & rtk oc @args } }
  if (Get-Command grep -CommandType Application -ErrorAction SilentlyContinue) { function global:grep { & rtk grep @args } }
  if (Get-Command rg -CommandType Application -ErrorAction SilentlyContinue) { function global:rg { & rtk rg @args } }
  if (Get-Command curl -CommandType Application -ErrorAction SilentlyContinue) { function global:curl { & rtk curl @args } }
  if (Get-Command wget -CommandType Application -ErrorAction SilentlyContinue) { function global:wget { & rtk wget @args } }
  if (Get-Command npm -CommandType Application -ErrorAction SilentlyContinue) { function global:npm { & rtk npm @args } }
  if (Get-Command pnpm -CommandType Application -ErrorAction SilentlyContinue) { function global:pnpm { & rtk pnpm @args } }
  if (Get-Command npx -CommandType Application -ErrorAction SilentlyContinue) { function global:npx { & rtk npx @args } }
  if (Get-Command bun -CommandType Application -ErrorAction SilentlyContinue) { function global:bun { & rtk bun @args } }
  if (Get-Command bunx -CommandType Application -ErrorAction SilentlyContinue) { function global:bunx { & rtk bunx @args } }
  if (Get-Command cargo -CommandType Application -ErrorAction SilentlyContinue) { function global:cargo { & rtk cargo @args } }
  if (Get-Command tsc -CommandType Application -ErrorAction SilentlyContinue) { function global:tsc { & rtk tsc @args } }
  if (Get-Command vitest -CommandType Application -ErrorAction SilentlyContinue) { function global:vitest { & rtk vitest @args } }
  if (Get-Command jest -CommandType Application -ErrorAction SilentlyContinue) { function global:jest { & rtk jest @args } }
  if (Get-Command ctest -CommandType Application -ErrorAction SilentlyContinue) { function global:ctest { & rtk ctest @args } }
  if (Get-Command prisma -CommandType Application -ErrorAction SilentlyContinue) { function global:prisma { & rtk prisma @args } }
  if (Get-Command playwright -CommandType Application -ErrorAction SilentlyContinue) { function global:playwright { & rtk playwright @args } }
  if (Get-Command prettier -CommandType Application -ErrorAction SilentlyContinue) { function global:prettier { & rtk prettier @args } }
  if (Get-Command ng -CommandType Application -ErrorAction SilentlyContinue) { function global:ng { & rtk ng @args } }

  # cat -> rtk read for a single file; otherwise keep PowerShell's Get-Content.
  Remove-Item Alias:cat -Force -ErrorAction SilentlyContinue
  function global:cat {
    if ($args.Count -eq 1 -and -not ([string]$args[0]).StartsWith('-')) { & rtk read @args }
    else { Get-Content @args }
  }
}

$global:LASTEXITCODE = 0
$ok = $true
try { Invoke-Expression $Command; $ok = $? } catch { exit 1 }
if (-not $ok) { exit 1 }
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
exit 0
