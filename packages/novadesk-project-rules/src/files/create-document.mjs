import { open, mkdir } from 'node:fs/promises';
import { createPlan, safeCreationName } from './create-policy.mjs';
import { inspectPath } from './path-policy.mjs';
import { readDocument } from './read-document.mjs';
import { Problem } from '../errors.mjs';

export async function createDocument(root, target) {
  if (!safeCreationName(target) || !/\.md$/i.test(target)) throw new Problem('unsafe-path', 403);
  if ((await inspectPath(root, target)).exists) return readDocument(root, target);
  const plan = await createPlan(root, target);
  if (!plan.allowed) throw new Problem('unsafe-path', 403, plan.reason);
  for (const directory of plan.directories) {
    const check = await inspectPath(root, directory);
    if (check.linked) throw new Problem('unsafe-path', 403);
    try { await mkdir(check.path); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    if ((await inspectPath(root, directory)).linked) throw new Problem('unsafe-path', 403);
  }
  const checked = await createPlan(root, target);
  if (!checked.allowed) throw new Problem('unsafe-path', 403, checked.reason);
  let committed = false;
  try {
    try {
      const handle = await open(checked.target, 'wx', 0o644);
      committed = true;
      try { await handle.sync(); } finally { await handle.close(); }
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
    return await readDocument(root, target);
  } catch (error) {
    if (committed) throw new Problem('save-result-unknown', 503, '文件可能已创建，但回读未确认。请勿重试。');
    throw error;
  }
}
