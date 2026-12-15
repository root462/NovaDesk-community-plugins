# What the plugin counts on to hand Antigravity CLOUD_CODE_URL on Windows, where the
# app reads no shell profile: a value in HKCU\Volatile Environment, announced with
# WM_SETTINGCHANGE, reaches programs Explorer starts from then on, and the key is
# volatile, so Windows drops the value at sign-out.
$ErrorActionPreference = 'Stop'
$key = 'HKCU:\Volatile Environment'
$url = 'http://127.0.0.1:47390'
$dir = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$out = Join-Path $dir 'agy-native-probe.txt'
$probe = Join-Path $dir 'agy-native-probe.cmd'
# In a batch file an unset variable reads as nothing: [] means unset.
Set-Content -Path $probe -Encoding ascii -Value "@echo off`r`n> `"$out`" echo [%CLOUD_CODE_URL%]"
$failed = @()

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AgyEnvBlock {
  [DllImport("userenv.dll", SetLastError = true)] static extern bool CreateEnvironmentBlock(out IntPtr env, IntPtr token, bool inherit);
  [DllImport("userenv.dll", SetLastError = true)] static extern bool DestroyEnvironmentBlock(IntPtr env);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  // The variable as a new logon environment of this user has it, or null.
  public static string Get(string name) {
    IntPtr token, env;
    if (!OpenProcessToken(GetCurrentProcess(), 0x000E, out token)) throw new System.ComponentModel.Win32Exception();
    if (!CreateEnvironmentBlock(out env, token, false)) throw new System.ComponentModel.Win32Exception();
    try {
      for (IntPtr p = env; ; ) {
        string s = Marshal.PtrToStringUni(p);
        if (String.IsNullOrEmpty(s)) return null;
        if (s.StartsWith(name + "=", StringComparison.OrdinalIgnoreCase)) return s.Substring(name.Length + 1);
        p = IntPtr.Add(p, (s.Length + 1) * 2);
      }
    } finally { DestroyEnvironmentBlock(env); }
  }
}
'@

# What the plugin runs, through Windows PowerShell 5.1, which every Windows 10 and 11
# has: write or delete the value, then announce the change (.NET broadcasts
# WM_SETTINGCHANGE "Environment" after any user-variable write, here a no-op delete).
function Run-Plugin([string]$command) {
  $broadcast = "[Environment]::SetEnvironmentVariable('AGY_NATIVE_NO_SUCH_VARIABLE', `$null, 'User')"
  $took = Measure-Command { & powershell.exe -NoProfile -NonInteractive -Command "$command; $broadcast" }
  "  (powershell.exe took $([int]$took.TotalMilliseconds) ms)"
}

function Via-Explorer {
  Remove-Item $out -ErrorAction SilentlyContinue
  Start-Process explorer.exe -ArgumentList "`"$probe`""
  for ($i = 0; $i -lt 75 -and -not (Test-Path $out); $i++) { Start-Sleep -Milliseconds 200 }
  if (Test-Path $out) { (Get-Content $out -Raw).Trim() } else { '(explorer ran nothing)' }
}

function Expect([string]$what, $actual, $expected) {
  $ok = "$actual" -eq "$expected"
  "{0} {1}: {2}" -f ($(if ($ok) { 'ok  ' } else { 'FAIL' }), $what, $actual)
  if (-not $ok) { $script:failed += $what }
}

"Windows $([Environment]::OSVersion.Version), PowerShell $($PSVersionTable.PSVersion)"
$explorer = Get-Process explorer -ErrorAction SilentlyContinue
"explorer running: $([bool]$explorer) $(if ($explorer) { "(pid $($explorer.Id -join ','), session $($explorer.SessionId -join ','))" })"
"this process: session $((Get-Process -Id $PID).SessionId)"
"values in Volatile Environment: $((Get-Item $key).Property -join ', ')"

try {
  New-Item -Path "$key\agy-native-probe" | Out-Null
  Remove-Item "$key\agy-native-probe"
  Expect 'Volatile Environment is volatile' 'a stable subkey could be made under it' 'volatile'
} catch {
  "ok   Volatile Environment is volatile: $($_.Exception.Message)"
}

Expect 'before: new logon environment' ([AgyEnvBlock]::Get('CLOUD_CODE_URL')) ''
if ($explorer) { Expect 'before: started by Explorer' (Via-Explorer) '[]' }

"set:"
Run-Plugin "Set-ItemProperty -LiteralPath 'HKCU:\Volatile Environment' -Name CLOUD_CODE_URL -Value '$url'"
Expect 'set: new logon environment' ([AgyEnvBlock]::Get('CLOUD_CODE_URL')) $url
if ($explorer) { Expect 'set: started by Explorer' (Via-Explorer) "[$url]" }
Expect 'set: nothing in HKCU\Environment' ((Get-Item 'HKCU:\Environment').GetValue('CLOUD_CODE_URL')) ''

"removed:"
Run-Plugin "Remove-ItemProperty -LiteralPath 'HKCU:\Volatile Environment' -Name CLOUD_CODE_URL -ErrorAction SilentlyContinue"
Expect 'removed: new logon environment' ([AgyEnvBlock]::Get('CLOUD_CODE_URL')) ''
if ($explorer) { Expect 'removed: started by Explorer' (Via-Explorer) '[]' }

# For the record: does Explorer see a value written without the broadcast?
if ($explorer) {
  Set-ItemProperty -LiteralPath $key -Name CLOUD_CODE_URL -Value $url
  "no broadcast: started by Explorer: $(Via-Explorer)"
  Remove-ItemProperty -LiteralPath $key -Name CLOUD_CODE_URL
  Run-Plugin '$null' | Out-Null
}

if ($failed.Count) { throw "failed: $($failed -join '; ')" }
