import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, dirname, extname, basename } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
const commandLookups = new Map();
let processWorker;
let processPending;
let processRetained;
let processRetainedAt = 0;
function nativeProcesses() {
  if (!processWorker) {
    const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', fileURLToPath(new URL('../scripts/processes.ps1', import.meta.url))], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const worker = { child, request: null, idle: null, errors: '' };
    processWorker = worker;
    const fail = error => {
      if (processWorker === worker) processWorker = undefined;
      clearTimeout(worker.idle);
      worker.request?.reject(error);
      worker.request = null;
      child.kill();
    };
    child.once('error', fail);
    child.once('exit', () => fail(new Error(`原生进程查询已退出。${worker.errors}`)));
    child.stdin.on('error', fail);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => { worker.errors = (worker.errors + text).slice(-2048); });
    createInterface({ input: child.stdout }).on('line', line => {
      if (!worker.request) return;
      try {
        const rows = JSON.parse(line.replace(/^\uFEFF/, ''));
        if (!Array.isArray(rows)) throw new Error(rows?.error || '原生进程查询返回无效数据。');
        worker.request.resolve(rows);
        worker.request = null;
        child.unref();
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream.unref?.();
        worker.idle = setTimeout(() => fail(new Error('进程查询空闲已关闭。')), 60000);
        worker.idle.unref();
      } catch (error) { fail(error); }
    });
  }
  const worker = processWorker;
  clearTimeout(worker.idle);
  worker.child.ref();
  for (const stream of [worker.child.stdin, worker.child.stdout, worker.child.stderr]) stream.ref?.();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (processWorker === worker) processWorker = undefined;
      worker.child.kill();
      worker.request = null;
      reject(new Error('原生进程查询超时，请重试。'));
    }, 8000);
    worker.request = { resolve: rows => { clearTimeout(timer); resolve(rows); }, reject: error => { clearTimeout(timer); reject(error); } };
    worker.child.stdin.write('snapshot\n');
  });
}
const exec = promisify(execFile);
export const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
export async function command(file, args, options = {}) {
  const result = await exec(file, args, { encoding: 'utf8', windowsHide: true, shell: false, timeout: 20000, maxBuffer: 4 * 1024 * 1024, ...options });
  return result.stdout.replace(/^\uFEFF/, '');
}
export async function exists(file) { try { await access(file, constants.F_OK); return true; } catch { return false; } }
export async function where(name) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(name)) throw new Error('无效的程序名称。');
  let lookup = commandLookups.get(name);
  if (!lookup || Date.now() >= lookup.expires) {
    lookup = { expires: Infinity };
    lookup.pending = command(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe'), [name], { timeout: 4000 }).then(text => {
      lookup.expires = Date.now() + 60000;
      return text.trim().split(/\r?\n/).filter(Boolean);
    }, error => {
      commandLookups.delete(name);
      // where.exe exits 1 for an absent command. Execution failures must remain retryable.
      if (error.code === 1) { lookup.expires = Date.now() + 60000; commandLookups.set(name, lookup); }
      return [];
    });
    commandLookups.set(name, lookup);
  }
  return [...await lookup.pending];
}
export async function ps(script) { return JSON.parse((await command(powershell, ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new(); ${script}`])).trim() || 'null'); }
export async function processInventory() {
  if (processPending) return structuredClone(await processPending);
  if (processRetained && Date.now() - processRetainedAt < 2000) return structuredClone(processRetained);
  processPending = nativeProcesses();
  try { processRetained = await processPending; processRetainedAt = Date.now(); return structuredClone(processRetained); }
  finally { processPending = undefined; }
}
export async function appInventory() {
  return await ps(`$ws=New-Object -ComObject WScript.Shell; $links=@(); foreach($root in @([Environment]::GetFolderPath('StartMenu'),[Environment]::GetFolderPath('CommonStartMenu'))){ $links+=@(Get-ChildItem -LiteralPath $root -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {$s=$ws.CreateShortcut($_.FullName); if($s.TargetPath -and [IO.Path]::GetExtension($s.TargetPath) -eq '.exe'){[pscustomobject]@{name=$_.BaseName;file=$s.TargetPath;args=$s.Arguments}}}) }; $codex=@(Get-AppxPackage -Name OpenAI.Codex | Select-Object InstallLocation); [pscustomobject]@{links=$links;codex=$codex} | ConvertTo-Json -Depth 4`);
}
export async function resolveCommand(name) {
  const candidates = await where(name);
  const native = candidates.find(x => /\.(exe|com)$/i.test(x));
  if (native) return { file: native, args: [] };
  const cmd = candidates.find(x => /\.cmd$/i.test(x));
  if (!cmd) return null;
  const node = (await where('node')).find(x => /\.exe$/i.test(x));
  if (!node) return null;
  const source = await readFile(cmd, 'utf8');
  // npm's generated shim points to a script under its own directory. Never execute the batch source.
  const match = /"%(?:dp0|~dp0)%?[\\/]([^"\r\n]+\.(?:mjs|cjs|js))"\s+%\*/i.exec(source);
  const script = match && join(dirname(cmd), match[1]);
  if (script && await exists(script)) return { file: node, args: [script] };
  if (name === 'pi') {
    const script = join(dirname(cmd), 'pi-launcher.js');
    if (await exists(script)) return { file: node, args: [script] };
  }
  if (name === 'dsh') {
    const root = join(process.env.LOCALAPPDATA || '', 'Programs', 'DSH NEXT');
    const file = join(root, 'DSH NEXT.exe');
    const script = join(root, 'resources', 'app.asar', 'lib', 'desktop-cli.js');
    if (await exists(file) && await exists(join(root, 'resources', 'app.asar'))) return { file, args: ['--expose-internals', script], env: { ELECTRON_RUN_AS_NODE: '1', DSH_HOME: process.env.DSH_HOME || join(homedir(), '.dsh'), DSH_DESKTOP_DEFAULT_PROFILE: process.env.DSH_DESKTOP_DEFAULT_PROFILE || 'desktop' } };
  }
  return null;
}
export function spawnDetached(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false, shell: false, ...options });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(child.pid); });
  });
}
export function safeLaunchSpec(spec) {
  if (!spec || !/\.(exe|com)$/i.test(spec.file) || !Array.isArray(spec.args) || [spec.file, ...spec.args].some(x => typeof x !== 'string' || /[\r\n\0;]/.test(x))) throw new Error('启动参数无效。');
  return spec;
}
export function desktopSession(processes, pid = process.pid) {
  const byId = new Map(processes.map(p => [p.ProcessId, p]));
  const visited = new Set();
  for (let p = byId.get(pid); p && !visited.has(p.ProcessId); p = byId.get(p.ParentProcessId)) {
    visited.add(p.ProcessId);
    if (/^novadesk\.(exe|com)$/i.test(p.Name || '')) {
      const cmd = p.CommandLine || '';
      if (!/(?:^|\s)gui(?:\s|$)/i.test(cmd)) return null;
      if (!p.Started) return null;
      return { id: `${p.ProcessId}-${Buffer.from(p.Started).toString('hex')}`, pid: p.ProcessId, startedAt: p.Started };
    }
  }
  return null;
}
export function desktopRunning(row, processes) {
  if (!row.launch) return false;
  const file = row.launch.file.toLowerCase();
  const files = new Set([file, ...(row.launch.aliases || []).map(x => x.toLowerCase())]);
  const script = row.launch.args.find(x => /\.(?:mjs|cjs|js)$/i.test(x))?.toLowerCase();
  return processes.some(p => {
    if (!files.has((p.ExecutablePath || '').toLowerCase())) return false;
    if (row.kind === 'desktop') return typeof p.CommandLine === 'string' && !/(?:^|\s)--type=/.test(p.CommandLine);
    return script ? (p.CommandLine || '').toLowerCase().includes(script) : true;
  });
}
export { basename, extname };
