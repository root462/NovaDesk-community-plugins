import { realpath, stat, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const ENTRY_NAMES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];
export async function exists(file) { try { await access(file); return true; } catch { return false; } }

export async function findProjectRoot(directory, explicitRoots = []) {
  const start = await realpath(directory);
  if (!(await stat(start)).isDirectory()) throw new Error('not-directory');
  const known = new Set(explicitRoots);
  let current = start;
  let ruleRoot;
  while (current !== path.parse(current).root && current !== os.homedir()) {
    if (known.has(current) || await exists(path.join(current, '.git'))) return current;
    if (!ruleRoot && (await Promise.all(ENTRY_NAMES.map(name => exists(path.join(current, name))))).some(Boolean)) ruleRoot = current;
    current = path.dirname(current);
  }
  return ruleRoot || start;
}
