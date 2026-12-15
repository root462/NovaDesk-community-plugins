import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { digest } from './plan.mjs';

export const maxBytes = 48 * 1024 * 1024;
export const maxEntries = 5000;
export const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export function fileName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    name.length > 4096 ||
    name
      .split('/')
      .some(
        (part) =>
          !part ||
          part === '.' ||
          part === '..' ||
          /[<>:"\\|?*\x00-\x1f]|[ .]$/.test(part) ||
          /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
      )
  )
    throw Error('文件名不能跨平台安全使用');
  return name;
}
export async function readJSON(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}
export async function atomicWrite(file, bytes) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600, flush: true });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
export function packed(bytes) {
  const data = Buffer.from(bytes);
  if (data.length > maxBytes) throw Error('文件超过同步容量');
  return { hash: digest(data), data: data.toString('base64') };
}
export function unpack(entry) {
  if (!plain(entry) || typeof entry.data !== 'string' || entry.data.length > Math.ceil(maxBytes / 3) * 4)
    throw Error('快照文件记录无效');
  const bytes = Buffer.from(entry.data, 'base64');
  if (bytes.toString('base64') !== entry.data || digest(bytes) !== entry.hash)
    throw Error('快照文件校验失败');
  return bytes;
}
export async function regularBytes(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > maxBytes) throw Error('仅支持大小在限制内的普通文件');
  const f = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const actual = await f.stat();
    if (!actual.isFile() || actual.size > maxBytes || actual.dev !== stat.dev || actual.ino !== stat.ino)
      throw Error('文件已变化，请重新预览');
    const bytes = await f.readFile();
    if (bytes.length > maxBytes) throw Error('文件超过同步容量');
    return bytes;
  } finally {
    await f.close();
  }
}
// Only a locally bound, existing root can authorize a destination. Remote
// device mappings are display metadata and never passed in here.
export async function destination(root, name, createParents = false) {
  fileName(name);
  const original = await fs.realpath(root);
  const stat = await fs.lstat(root);
  if (!stat.isDirectory()) throw Error('绑定目录无效');
  let current = original;
  for (const part of name.split('/').slice(0, -1)) {
    current = path.join(current, part);
    if (createParents)
      await fs.mkdir(current, { mode: 0o700 }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
    if (!(await fs.lstat(current)).isDirectory()) throw Error('目录中含有符号链接或其他文件');
  }
  const target = path.join(original, ...name.split('/'));
  const existing = await fs.lstat(target).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (existing && !existing.isFile()) throw Error('目标不是普通文件');
  return target;
}
