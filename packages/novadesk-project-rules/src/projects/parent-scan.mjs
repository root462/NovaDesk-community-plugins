import { realpath, opendir } from 'node:fs/promises';
import path from 'node:path';
import { ENTRY_NAMES } from './project-roots.mjs';

const excluded = new Set(['.git', 'node_modules', '.worktrees', 'vendor', 'dist', 'build', '.cache', '.next', 'target']);
export async function scanParents(roots, { maxEntries = 50000, maxDepth = 32 } = {}) {
  const records = [];
  let count = 0;
  let partial = false;
  const visited = new Set();
  async function visit(directory, depth) {
    if (count >= maxEntries || depth > maxDepth) { partial = true; return; }
    try {
      const actual = await realpath(directory);
      if (visited.has(actual)) return;
      visited.add(actual);
      const entries = [];
      const handle = await opendir(actual);
      for await (const entry of handle) {
        if (count >= maxEntries) { partial = true; break; }
        count++;
        entries.push(entry);
      }
      if (entries.some(entry => entry.name === '.git' || ENTRY_NAMES.includes(entry.name))) records.push({ path: actual, source: 'scan', last: '' });
      for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink() && !excluded.has(entry.name)) await visit(path.join(actual, entry.name), depth + 1);
    } catch { partial = true; }
  }
  for (const root of roots) await visit(root, 0);
  return { records, source: { name: 'scan', status: partial ? 'limited' : 'ok' } };
}
