import path from 'node:path';
import { lstat } from 'node:fs/promises';
import { inspectPath } from './path-policy.mjs';
import { writableVolume } from './write-policy.mjs';

export function safeCreationName(input) {
  if (typeof input !== 'string' || input.length > 4096 || /[\0*?<>"|]/.test(input)) return false;
  if (/^(?:\\\\|\/\/|[A-Za-z]:[^\\/])/.test(input)) return false;
  const withoutDrive = input.replace(/^[A-Za-z]:/, '');
  if (withoutDrive.includes(':')) return false;
  return withoutDrive.split(/[\\/]/).every(part => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) && !/[. ]$/.test(part === '..' || part === '.' ? '' : part));
}

export async function createPlan(root, target) {
  const unavailable = reason => ({ allowed: false, reason, target: String(target).slice(0, 4096), directories: [] });
  if (!safeCreationName(target) || !/\.md$/i.test(target)) return unavailable('不支持或不安全的 Markdown 路径。');
  try {
    const resolved = await inspectPath(root, target);
    if (!await writableVolume(resolved.root)) return unavailable('此文件系统尚未验证安全创建。');
    if (resolved.linked) return unavailable('链接路径仅可读取，不能创建。');
    const directories = [];
    let parent = path.dirname(resolved.path);
    while (parent !== resolved.root) {
      try { const info = await lstat(parent); if (!info.isDirectory()) return unavailable('父路径不是目录。'); break; }
      catch (error) { if (error.code !== 'ENOENT') throw error; directories.unshift(parent); parent = path.dirname(parent); }
      if (directories.length > 32) return unavailable('目录层级超过限制。');
    }
    if (!await writableVolume(parent)) return unavailable('目标所在文件系统尚未验证安全创建。');
    return { allowed: true, reason: '', target: resolved.path, directories };
  } catch { return unavailable('目标不在可访问的项目目录内。'); }
}
