import { readDocument, digest, MAX_DOCUMENT_BYTES } from './read-document.mjs';
import { atomicWrite } from './atomic-write.mjs';
import { Problem } from '../errors.mjs';

const pending = new Map();
export async function saveDocument(root, target, version, content) {
  const key = root + '\0' + target;
  const previous = pending.get(key) || Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    const recheck = async () => {
      let document;
      try { document = await readDocument(root, target); }
      catch (error) { if (error.code === 'not-found') throw new Problem('version-conflict', 409, '磁盘文件已删除；编辑内容已保留。'); throw error; }
      if (document.version !== version) throw new Problem('version-conflict', 409, '磁盘文件已修改或替换；编辑内容已保留。');
      if (document.readOnly) throw new Problem('read-only', 403, document.reason);
      return document;
    };
    const document = await recheck();
    const bytes = Buffer.from((document.bom ? '\ufeff' : '') + content, 'utf8');
    if (bytes.length > MAX_DOCUMENT_BYTES) throw new Problem('limit', 413, '保存内容超过 1 MiB。');
    let result;
    await atomicWrite(document.absolutePath, bytes, {
      beforeReplace: recheck,
      afterReplace: async () => {
        result = await readDocument(root, target);
        if (digest(result.bytes) !== digest(bytes)) throw new Error('verification');
      },
    });
    return result;
  });
  pending.set(key, task);
  try { return await task; } finally { if (pending.get(key) === task) pending.delete(key); }
}
