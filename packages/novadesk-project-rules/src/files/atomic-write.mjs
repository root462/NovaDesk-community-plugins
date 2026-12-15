import { open, rename, unlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Problem } from '../errors.mjs';
import { preserveAcl, verifyAcl } from './acl.mjs';

export async function atomicWrite(target, bytes, { beforeReplace, afterReplace } = {}) {
  const temporary = path.join(path.dirname(target), '.rules-' + randomUUID() + '.tmp');
  let committed = false;
  try {
    const mode = (await stat(target)).mode;
    const handle = await open(temporary, 'wx', process.platform === 'darwin' ? 0o600 : mode);
    let acl;
    try { acl = await preserveAcl(target, temporary); await handle.truncate(0); await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await beforeReplace?.();
    await verifyAcl(target, acl);
    await rename(temporary, target);
    committed = true;
    await afterReplace?.();
  } catch (error) {
    if (committed) throw new Problem('save-result-unknown', 503, '文件可能已写入，但回读未确认。请勿重试。');
    throw error;
  } finally { await unlink(temporary).catch(() => {}); }
}
