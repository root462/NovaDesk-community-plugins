import { spawn } from 'node:child_process';
import path from 'node:path';
import { inspectPath } from './path-policy.mjs';
import { Problem } from '../errors.mjs';
import { isProjectBoundary } from '../rules/entry-scan.mjs';

export function explorerArguments(target) {
  if (typeof target !== 'string' || !path.win32.isAbsolute(target) || /["\u0000-\u001f]/.test(target) || /^\\\\[?.]\\/.test(target) || /[\\/]$/.test(target)) throw new Problem('unsafe-path', 403);
  return ['/select,', '"' + target + '"'];
}

export async function revealDocument(root, target, { launch = spawn, platform = process.platform, windowsRoot = process.env.SystemRoot || 'C:\\Windows', dispatchTimeout = 5000, projectRoots = [] } = {}) {
  if (!['win32', 'darwin'].includes(platform)) throw new Problem('unsupported-platform', 503, '当前仅支持 macOS Finder 和 Windows 资源管理器。');
  let inspected;
  try { inspected = await inspectPath(root, target); }
  catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(error.code === 'ENOENT' ? 'not-found' : 'unsafe-path', error.code === 'ENOENT' ? 404 : 403, '无法安全定位此文件。');
  }
  if (!inspected.exists) throw new Problem('not-found', 404, '文件已不存在。');
  if (!inspected.stat.isFile()) throw new Problem('unsafe-path', 403, '只能定位已存在的普通文件。');
  try {
    if (await isProjectBoundary(inspected.root, path.dirname(inspected.path), { projectRoots }) || await isProjectBoundary(inspected.root, path.dirname(inspected.physical), { projectRoots })) throw new Problem('unsafe-path', 403);
  } catch { throw new Problem('unsafe-path', 403, '无法安全定位此文件。'); }
  const args = platform === 'darwin' ? ['-R', inspected.path] : explorerArguments(inspected.path);
  const executable = platform === 'darwin' ? '/usr/bin/open' : path.win32.join(windowsRoot, 'explorer.exe');
  if (platform === 'win32' && !path.win32.isAbsolute(executable)) throw new Problem('reveal-failed', 503, '无法定位系统资源管理器。');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Problem('reveal-unconfirmed', 503, '尚未确认文件夹定位请求；请勿连续重试。')), dispatchTimeout);
    const failed = () => { clearTimeout(timer); reject(new Problem('reveal-failed', 503, '无法启动文件夹定位。')); };
    try {
      const child = launch(executable, args, { shell: false, windowsVerbatimArguments: platform === 'win32', windowsHide: false, stdio: 'ignore' });
      child.once('error', failed);
      child.once('spawn', () => { clearTimeout(timer); child.unref(); resolve({ requested: true }); });
    } catch { failed(); }
  });
}
