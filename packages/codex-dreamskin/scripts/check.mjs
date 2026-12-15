import { readdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
for (const file of [manifest.main, manifest.novadesk.page.file]) await readFile(join(root, file));
const files = ['index.mjs'];
for (const directory of ['src', 'web', 'page']) {
  for (const file of await readdir(join(root, directory))) {
    if (/\.(mjs|js)$/.test(file)) files.push(join(directory, file));
  }
}
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${file}\n${result.stderr}`);
}
if (process.platform === 'win32') {
  const file = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = "$count=0; Get-ChildItem -LiteralPath $env:PLUGIN_SCRIPT_DIR -Filter *.ps1 -File | ForEach-Object {$tokens=$null;$issues=$null;[void][Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$tokens,[ref]$issues);$count+=$issues.Count;foreach($issue in $issues){Write-Output $issue.Message}};if($count){exit 1}";
  const result = spawnSync(file, ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', env: { ...process.env, PLUGIN_SCRIPT_DIR: import.meta.dirname } });
  if (result.status !== 0) throw new Error(result.stdout || result.stderr || 'PowerShell parser failed.');
}
console.log(`语法检查通过，共 ${files.length} 个 JavaScript 文件，插件入口与页面文件存在。`);
