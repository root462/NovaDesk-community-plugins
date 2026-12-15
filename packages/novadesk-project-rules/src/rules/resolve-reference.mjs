import path from 'node:path';
import { stat } from 'node:fs/promises';
import { inspectPath } from '../files/path-policy.mjs';
import { isProjectBoundary } from './entry-scan.mjs';

export async function resolveReference(root, source, reference, options = {}) {
  let target = reference.target;
  const failed = (status, reason) => ({ status, path: target.slice(0, 4096), key: `${status}:${source}:${target}`, reason });
  if (target.length > 4096 || /[\0\r\n]/.test(target)) return failed('invalid', '引用路径过长或包含无效字符。');
  if (/^[a-z][a-z\d+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) return failed('external', '远程或外部引用未读取。');
  if (reference.kind === 'link') {
    target = target.split('#')[0];
    try { target = decodeURIComponent(target); }
    catch { return failed('invalid', '链接编码无法解析。'); }
  }
  if (!/\.md$/i.test(target) || /[*?\[\]${}|<>`]/.test(target) || /^~/.test(target) || /^[a-z]:[^\\/]/i.test(target)) return failed('invalid', '引用不是单个明确的 Markdown 路径。');
  const normalized = target.replaceAll('\\', path.sep).replaceAll('/', path.sep);
  const absolute = path.resolve(root, path.dirname(source), normalized);
  try {
    const inspected = await inspectPath(root, absolute);
    if (await isProjectBoundary(inspected.root, path.dirname(inspected.path), options)) return failed('external', '目标属于独立子项目，未读取。');
    if (inspected.exists && await isProjectBoundary(inspected.root, path.dirname(inspected.physical), options)) return failed('external', '链接目标属于独立子项目，未读取。');
    const relative = path.relative(inspected.root, inspected.path).replaceAll('\\', '/');
    if (!inspected.exists) {
      let parent = path.dirname(inspected.path);
      while (parent !== inspected.root) {
        try {
          const info = await stat(parent);
          if (!info.isDirectory()) return { status: 'inaccessible', path: relative, key: `inaccessible:${absolute}`, reason: '父路径不是目录。' };
          break;
        } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
        parent = path.dirname(parent);
      }
    }
    if (inspected.exists && !inspected.stat.isFile()) return { status: 'invalid', path: relative, key: `invalid:${absolute}`, reason: '目标不是普通文件。' };
    return { status: inspected.exists ? 'available' : 'missing', path: relative, key: inspected.physical ?? inspected.path, inspected };
  } catch (error) {
    return failed(error.code === 'outside-project' ? 'external' : 'inaccessible', error.code === 'outside-project' ? '项目外引用未读取。' : '引用路径不可访问。');
  }
}
