import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}
function powershell(code, env) {
  const script = `$ErrorActionPreference = 'Stop'; try { ${code} } catch { [Console]::Error.WriteLine($_); exit 1 }`;
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, ...env },
  });
}
function excluded(path) {
  return /(^|\/)(?:runtime|node_modules|artifacts|\.git|state|logs)(\/|$)/i.test(path)
    || /(^|\/)(?:connection\.js(?:\..*)?|state\.json|.*\.pid|\.env(?:\..*)?|.*\.log|.*\.tmp)$/i.test(path);
}
function validatePath(path) {
  if (!path || path.includes('\\') || isAbsolute(path) || path.split('/').some(p => !p || p === '.' || p === '..') || /[:\r\n]/.test(path)) {
    throw new Error(`Unsafe archive path: ${JSON.stringify(path)}`);
  }
}
function inspect(directory, base = directory) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error('Release staging cannot contain symbolic links.');
    validatePath(relative(base, path).replaceAll('\\', '/'));
    if (stat.isDirectory()) inspect(path, base);
    else if (!stat.isFile()) throw new Error('Release staging contains a non-regular file.');
  }
}

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Package releases on Windows x64.');
const manifest = JSON.parse(run('git', ['show', 'HEAD:package.json']));
const working = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (manifest.version !== working.version) throw new Error('Commit the release version before packaging HEAD.');
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(manifest.version)) throw new Error('Invalid release version.');
const entries = run('git', ['ls-tree', '-rz', 'HEAD']).split('\0').filter(Boolean);
const files = entries.map(entry => {
  const match = /^(\d+) blob [0-9a-f]+\t([\s\S]+)$/.exec(entry);
  if (!match || !['100644', '100755'].includes(match[1])) throw new Error('Release HEAD must contain regular files only.');
  validatePath(match[2]);
  return match[2];
}).filter(path => !excluded(path));
// Explicit paths keep generated connection credentials and local state out, even if accidentally tracked.
if (files.join(' ').length > 24000) throw new Error('Archive file list exceeds the safe Windows argument limit.');
run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', join(root, 'scripts', 'ensure-node.ps1'), '-Quiet']);
const runtime = join(root, 'vendor', 'dreamskin', 'runtime', 'node');
for (const name of ['node.exe', 'LICENSE']) {
  if (!lstatSync(join(runtime, name)).isFile()) throw new Error(`Missing runtime ${name}`);
}
const output = resolve(root, '..', 'codex-dreamskin-release-artifacts');
mkdirSync(output, { recursive: true });
const temporary = mkdtempSync(join(tmpdir(), 'dreamskin-release-'));
try {
  const stem = `codex-dreamskin-${manifest.version}`;
  const source = join(output, `${stem}-source.zip`);
  const offline = join(output, `${stem}-windows-x64.zip`);
  run('git', ['archive', '--format=zip', `--output=${source}`, 'HEAD', '--', ...files]);
  const stage = join(temporary, 'stage');
  mkdirSync(stage);
  powershell('Expand-Archive -LiteralPath $env:DREAMSKIN_SOURCE -DestinationPath $env:DREAMSKIN_STAGE', { DREAMSKIN_SOURCE: source, DREAMSKIN_STAGE: stage });
  inspect(stage);
  const target = join(stage, 'vendor', 'dreamskin', 'runtime', 'node');
  mkdirSync(target, { recursive: true });
  for (const name of ['node.exe', 'LICENSE']) copyFileSync(join(runtime, name), join(target, name));
  inspect(stage);
  powershell('Compress-Archive -Path (Join-Path $env:DREAMSKIN_STAGE "*") -DestinationPath $env:DREAMSKIN_OFFLINE -Force', { DREAMSKIN_STAGE: stage, DREAMSKIN_OFFLINE: offline });
  const verification = join(temporary, 'verify');
  powershell('Expand-Archive -LiteralPath $env:DREAMSKIN_OFFLINE -DestinationPath $env:DREAMSKIN_VERIFY', { DREAMSKIN_OFFLINE: offline, DREAMSKIN_VERIFY: verification });
  inspect(verification);
  const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  for (const file of [...files, 'vendor/dreamskin/runtime/node/node.exe', 'vendor/dreamskin/runtime/node/LICENSE']) {
    if (digest(join(stage, file)) !== digest(join(verification, file))) throw new Error(`Extraction mismatch: ${file}`);
  }
  const sums = join(output, 'SHA256SUMS');
  writeFileSync(sums, [source, offline].map(path => `${digest(path)}  ${relative(output, path)}`).join('\n') + '\n');
  console.log([source, offline, sums].join('\n'));
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
