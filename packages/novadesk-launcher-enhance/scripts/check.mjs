import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
async function scan(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) await scan(p); } else if (/\.(?:mjs|js)$/.test(e.name)) execFileSync(process.execPath, ['--check', p], { stdio: 'inherit' }); } }
await scan(fileURLToPath(new URL('..', import.meta.url)));
if (process.platform === 'win32') {
  const file = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = "$count=0; Get-ChildItem -LiteralPath $env:PLUGIN_SCRIPT_DIR -Filter *.ps1 -File | ForEach-Object {$tokens=$null;$issues=$null;[void][Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$tokens,[ref]$issues);$count+=$issues.Count;foreach($issue in $issues){Write-Output $issue.Message}};if($count){exit 1}";
  execFileSync(file, ['-NoProfile', '-NonInteractive', '-Command', command], { stdio: 'inherit', env: { ...process.env, PLUGIN_SCRIPT_DIR: fileURLToPath(new URL('.', import.meta.url)) } });
}
console.log('JavaScript syntax checks passed.');
