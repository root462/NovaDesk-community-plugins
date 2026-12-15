import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sessionDirectory } from './connection.mjs';
const execute = promisify(execFile);

async function checkAncestors(file) {
  for (let current = file; ; current = dirname(current)) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('快捷方式路径不能包含符号链接。'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(current) === current) break;
  }
}

export async function updateShortcutRegistration() {
  const directory = sessionDirectory();
  const file = join(directory, 'installation.json');
  try {
    await checkAncestors(file);
    const registration = JSON.parse(await readFile(file, 'utf8'));
    if (registration.schemaVersion !== 1) throw new Error('快捷方式注册信息无效。');
  } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ schemaVersion: 1, pluginRoot: fileURLToPath(new URL('../', import.meta.url)) }), { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

export async function installShortcut() {
  if (process.platform !== 'win32') throw new Error('启动快捷方式目前仅支持 Windows。');
  await execute(join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', fileURLToPath(new URL('../scripts/install-shortcut.ps1', import.meta.url)),
  ], { windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024, encoding: 'utf8' });
  return { message: '已创建「Codex - DreamSkin」开始菜单快捷方式。下次通过此入口启动，主题会自动应用。' };
}
