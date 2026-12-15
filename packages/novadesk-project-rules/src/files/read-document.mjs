import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { inspectPath } from './path-policy.mjs';
import { Problem } from '../errors.mjs';
import { writableVolume } from './write-policy.mjs';

export const MAX_DOCUMENT_BYTES = 1024 * 1024;
export const digest = value => createHash('sha256').update(value).digest('hex');
export const identity = stat => `${stat.dev}:${stat.ino}`;

export async function readDocument(root, target) {
  const inspected = await inspectPath(root, target);
  if (!inspected.exists) throw new Problem('not-found', 404, '文件不存在。');
  if (!inspected.stat.isFile()) throw new Problem('unsafe-path', 403, '目标不是普通文件。');
  const handle = await open(inspected.physical, 'r');
  try {
    const stat = await handle.stat({ bigint: true });
    if (identity(stat) !== identity(inspected.stat)) throw new Problem('identity-changed', 409);
    if (stat.size > BigInt(MAX_DOCUMENT_BYTES)) throw new Problem('limit', 413, '文档超过 1 MiB，未读取。');
    const storage = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);
    let total = 0;
    while (total < storage.length) {
      const { bytesRead } = await handle.read(storage, total, storage.length - total, null);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > MAX_DOCUMENT_BYTES) throw new Problem('limit', 413);
    const after = await handle.stat({ bigint: true });
    const current = await inspectPath(root, target);
    if (!current.exists || identity(current.stat) !== identity(stat) || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs) throw new Problem('identity-changed', 409, '读取期间文件发生变化。');
    const bytes = storage.subarray(0, total);
    const bom = bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191]));
    let content;
    let reason = '';
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bom ? bytes.subarray(3) : bytes); if (content.includes('\0')) throw new Error('encoding'); }
    catch { content = new TextDecoder().decode(bytes); reason = '编码无法安全往返，文件仅可读取。'; }
    if (inspected.linked || stat.nlink > 1n) reason = '链接或共享文件仅可读取。';
    if (/^(?:\\\\|\/\/)/.test(inspected.root)) reason = '网络文件系统尚未验证，仅可读取。';
    if (!await writableVolume(inspected.physical)) reason = '仅支持 macOS 本地 APFS/HFS+ 或 Windows 本地固定 NTFS 磁盘写入；此位置仅可读取。';
    return { path: path.relative(inspected.root, inspected.path).replaceAll('\\', '/'), absolutePath: inspected.path, physical: inspected.physical, content, version: `${identity(stat)}:${digest(bytes)}`, readOnly: Boolean(reason), reason, stat, bom, bytes };
  } finally { await handle.close(); }
}
