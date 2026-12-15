import { access, lstat, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { isWithin } from '../files/path-policy.mjs';
import { ENTRY_NAMES } from './budgets.mjs';

export async function isProjectBoundary(root, target, options = {}) {
  const roots = [...(options.projectRoots ?? []), ...(options.explicitRoots ?? []), ...(options.childProjects ?? [])];
  const directory = path.resolve(target);
  if (roots.some(candidate => {
    const resolved = path.resolve(candidate);
    return resolved !== root && isWithin(root, resolved) && isWithin(resolved, directory);
  })) return true;
  let current = directory;
  while (current !== root && isWithin(root, current)) {
    try { await lstat(path.join(current, '.git')); return true; }
    catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
    current = path.dirname(current);
  }
  return false;
}

export async function scanEntries(projectRoot, options = {}) {
  const root = await realpath(projectRoot);
  if (!(await lstat(root)).isDirectory()) throw Object.assign(new Error('项目根路径不是目录。'), { code: 'ENOTDIR' });
  await access(root, constants.R_OK | constants.X_OK);
  const entries = [];
  const issues = new Set();
  for (const name of ENTRY_NAMES) {
    if (options.signal?.aborted) { issues.add('cancelled'); break; }
    try {
      const info = await lstat(path.join(root, name));
      if (info.isFile() || info.isSymbolicLink()) entries.push(name);
    } catch (error) { if (error.code !== 'ENOENT') issues.add('document-access'); }
  }
  if (options.signal?.aborted) issues.add('cancelled');
  return { entries: entries.sort(), partial: issues.size > 0, issues: [...issues] };
}
