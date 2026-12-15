import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { Problem } from '../errors.mjs';

export function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

export async function inspectPath(projectRoot, input) {
  if (typeof input !== 'string' || !input || input.length > 4096 || input.includes('\0')) throw new Problem('unsafe-path', 403);
  if (input.replace(/^[A-Za-z]:/, '').includes(':') || /^\\\\[?.]\\/.test(input)) throw new Problem('unsafe-path', 403);
  const root = await realpath(projectRoot);
  const target = path.resolve(root, input);
  if (!isWithin(root, target)) throw new Problem('outside-project', 403, '项目外文件未读取。');
  let current = root;
  let linked = false;
  for (const part of path.relative(root, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) linked = true;
      const actual = await realpath(current);
      if (!isWithin(root, actual)) throw new Problem('outside-project', 403, '链接指向项目外，未读取。');
    } catch (error) {
      if (error.code === 'ENOENT') return { root, path: target, exists: false, linked };
      throw error;
    }
  }
  const physical = await realpath(target);
  if (!isWithin(root, physical)) throw new Problem('outside-project', 403);
  return { root, path: target, physical, exists: true, linked, stat: await lstat(physical, { bigint: true }) };
}
