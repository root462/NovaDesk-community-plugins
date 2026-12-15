// The native window outlives its plugin host. The helper owns its PID file
// and holds a per-state-directory lock while the window exists.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMac, stateDir } from './paths.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function sourcePath() { return join(root, 'helper', 'float.m'); }
export function binaryPath(env = process.env) { return join(stateDir(env), 'float-helper'); }

function readText(path) {
  try { return readFileSync(path, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
}

export function readPid(env = process.env) {
  const pid = Number(readText(join(stateDir(env), 'float.pid')).split('\n')[0].trim());
  return Number.isSafeInteger(pid) && pid > 0 ? pid : 0;
}

export function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function ps(args) {
  const r = spawnSync('/bin/ps', ['-ww', ...args], { encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : '';
}

function executablePaths(env) {
  const path = binaryPath(env);
  try { return [path, realpathSync(path)]; } catch { return [path]; }
}

export function isPanel(pid, env = process.env) {
  if (!alive(pid)) return false;
  return executablePaths(env).includes(ps(['-p', String(pid), '-o', 'comm=']).trim());
}

export function runningPid(env = process.env) {
  const pid = readPid(env);
  if (isPanel(pid, env)) return pid;
  if (!existsSync(binaryPath(env))) return 0;
  const binaries = executablePaths(env);
  // Recover older running helpers that lost their PID file. comm is the
  // executable itself, so an argument containing its path never matches.
  for (const line of ps(['-Ao', 'pid=,comm=']).split('\n')) {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (match && binaries.includes(match[2].trim())) return Number(match[1]);
  }
  return 0;
}

export function build(env = process.env) {
  if (!isMac) throw unsupported();
  const src = sourcePath();
  const bin = binaryPath(env);
  const stamp = bin + '.sha256';
  // Packaged sources can have normalized timestamps across releases.
  const digest = createHash('sha256').update(readFileSync(src)).digest('hex');
  if (existsSync(bin) && readText(stamp) === digest && healthy(bin)) return { built: false, binary: bin };
  mkdirSync(stateDir(env), { recursive: true, mode: 0o700 });
  const temporary = bin + '.' + randomUUID();
  try {
    const run = spawnSync('/usr/bin/clang', ['-fobjc-arc', '-O1', '-framework', 'Cocoa', '-framework', 'WebKit', '-o', temporary, src], {
      encoding: 'utf8', timeout: 60_000,
    });
    if (run.error || run.status !== 0) {
      const why = (run.stderr || run.error?.message || 'clang failed').trim();
      const e = new Error('无法编译悬浮窗（需要 macOS 命令行工具）：' + why.split('\n').slice(-3).join(' '));
      e.code = 'build';
      throw e;
    }
    renameSync(temporary, bin);
    writeFileSync(stamp, digest);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  return { built: true, binary: bin };
}

function healthy(bin) {
  const run = spawnSync(bin, ['--check'], { encoding: 'utf8', timeout: 5000 });
  return !run.error && run.status === 0 && run.stdout.trim() === 'ok';
}

export function unsupported() {
  const e = new Error('悬浮窗目前只在 macOS 上可用；在浏览器里打开设置页即可使用其余功能');
  e.code = 'unsupported';
  return e;
}

function shellQuote(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'";
}

// ownedBy says whether the running panel is showing this service's address, so
// one service never closes a window another one is behind.
function rememberOwner(url, env) {
  try { writeFileSync(join(stateDir(env), 'float.owner'), String(url), { mode: 0o600 }); } catch { /* the panel still shows */ }
}

function forgetOwner(env) {
  try { unlinkSync(join(stateDir(env), 'float.owner')); } catch { /* none */ }
}

export function ownedBy(url, env = process.env) {
  const owner = readText(join(stateDir(env), 'float.owner')).trim();
  if (owner) return owner.replace(/\/$/, '') === String(url).replace(/\/$/, '');
  const pid = runningPid(env);
  if (!pid) return false;
  const command = ps(['-p', String(pid), '-o', 'command=']);
  const port = String(new URL(url).port);
  return command.includes(`127.0.0.1:${port}/`) || command.includes(`127.0.0.1:${port} `);
}

export function open(url, env = process.env) {
  if (!isMac) throw unsupported();
  const pid = runningPid(env);
  if (pid) {
    // Only current helpers advertise this signal protocol; an older helper
    // must never receive an unhandled SIGUSR1 during a plugin upgrade.
    const record = readText(join(stateDir(env), 'float.pid')).split('\n');
    if (Number(record[0]) === pid && record[1] === 'reopen-v1' && isPanel(pid, env)) {
      process.kill(pid, 'SIGUSR1');
    }
    rememberOwner(url, env);
    return { pid, started: false };
  }
  const { binary } = build(env);
  const out = openSync(join(stateDir(env), 'float.log'), 'a');
  let child;
  try {
    child = spawn(binary, [url, stateDir(env)], { detached: true, stdio: ['ignore', out, out] });
    child.on('error', () => { /* startup failure is reported below */ });
    child.unref();
  } finally { closeSync(out); }
  // A racing host may have acquired the helper's lock first. Report the
  // winner's published PID, never the PID of a child that lost the lock.
  for (let i = 0; i < 100; i++) {
    const owner = readPid(env);
    if (isPanel(owner, env)) { rememberOwner(url, env); return { pid: owner, started: owner === child.pid }; }
    if (!child.pid) break;
    sleep(30);
  }
  throw new Error('悬浮窗启动失败，请查看 float.log');
}

export function close(env = process.env) {
  if (!isMac) return { closed: false };
  forgetOwner(env);
  const pid = runningPid(env);
  if (!pid) return { closed: false };
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    if (!isPanel(pid, env)) break;
    try { process.kill(pid, signal); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    for (let i = 0; i < 40 && isPanel(pid, env); i++) sleep(30);
  }
  if (isPanel(pid, env)) throw new Error('悬浮窗未能关闭');
  return { closed: true };
}

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

export function status(env = process.env) {
  const running = isMac ? runningPid(env) : 0;
  return {
    supported: isMac,
    running: running !== 0,
    pid: running,
    binary: existsSync(binaryPath(env)) ? binaryPath(env) : '',
  };
}
