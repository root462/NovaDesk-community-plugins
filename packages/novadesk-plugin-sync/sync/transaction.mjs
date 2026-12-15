import path from 'node:path';
import { withHostLock } from './host-lock.mjs';
import { promises as fs, lstatSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Database } from 'bun:sqlite';
import { atomicWrite, regularBytes, plain, packed, unpack, readJSON } from './files.mjs';

// Store only changed JSON fields in the undo journal, including for shared
// NovaDesk files. Rows in host lists are addressed by their stable identities.
const identity = { providers: 'id', plugins: 'spec', cards: 'id' };
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
function diff(before, after, keys, out, listType) {
  if (same(before, after)) return;
  if (plain(before) && plain(after)) {
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (['__proto__', 'prototype', 'constructor'].includes(k)) throw Error('配置字段无效');
      diff(before[k], after[k], [...keys, k], out, k);
    }
  } else if (Array.isArray(before) && Array.isArray(after) && identity[listType]) {
    const field = identity[listType];
    const ids = new Set([...before, ...after].map((row) => row[field]));
    for (const id of ids) {
      const a = before.find((row) => row[field] === id),
        b = after.find((row) => row[field] === id);
      if (!same(a, b)) {
        if (typeof id !== 'string' || !id) throw Error('无法唯一识别变更的配置记录');
        diff(a, b, [...keys, { field, id }], out);
      }
    }
  } else
    out.push({
      keys,
      before: before === undefined ? { absent: true } : { value: before },
      after: after === undefined ? { absent: true } : { value: after },
    });
}
export function jsonChange(file, before, after, fallback, kind) {
  const patches = [];
  diff(before, after, [], patches, kind);
  return { file, type: 'json', fallback, patches };
}
function applyPatch(document, patch, undo) {
  const from = undo ? patch.after : patch.before,
    to = undo ? patch.before : patch.after;
  let owner = document;
  for (const [n, segment] of patch.keys.entries()) {
    let key = segment;
    if (plain(segment)) {
      if (!Array.isArray(owner)) throw Error('列表结构已变，请重新预览');
      key = owner.findIndex((row) => row?.[segment.field] === segment.id);
    }
    if (!owner || typeof owner !== 'object') throw Error('字段结构已变，请重新预览');
    if (n + 1 < patch.keys.length) {
      owner = owner[key];
      continue;
    }
    const current = Object.hasOwn(owner, key) ? { value: owner[key] } : { absent: true };
    if (same(current, to)) return;
    if (!same(current, from)) throw Error('本机配置已有变化，请重新预览');
    if (Array.isArray(owner)) {
      if (to.absent) owner.splice(key, 1);
      else if (key === -1) owner.push(to.value);
      else owner[key] = to.value;
    } else if (to.absent) delete owner[key];
    else owner[key] = to.value;
  }
}
export async function optionalFile(file) {
  try {
    return packed(await regularBytes(file));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
async function checkParents(file, root, create) {
  const rel = path.relative(root, path.dirname(file));
  if (
    rel.startsWith('..' + path.sep) ||
    rel === '..' ||
    path.isAbsolute(rel) ||
    !(await fs.lstat(root)).isDirectory()
  )
    throw Error('目标超出绑定目录');
  let cursor = root;
  for (const seg of rel.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, seg);
    if (create)
      await fs.mkdir(cursor, { mode: 0o700 }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
    try {
      if (!(await fs.lstat(cursor)).isDirectory()) throw Error('目标祖先目录无效');
    } catch (e) {
      if (!create && e.code === 'ENOENT') return;
      throw e;
    }
  }
}
async function change(op, undo, dry) {
  await checkParents(op.file, op.root || path.dirname(op.file), !dry);
  if (op.type === 'vane-index') {
    const check = () => {
      if (!lstatSync(op.file).isFile()) throw Error('Vane 索引需要重新绑定');
      const value = JSON.parse(readFileSync(op.file));
      const hash = packed(JSON.stringify({ ...value, generation: 0 })).hash;
      const from = undo ? op.after : op.before,
        to = undo ? op.before : op.after;
      if (hash === to.hash) return;
      if (hash !== from.hash) throw Error('Vane 已在其他入口修改，请重新预览');
      if (dry) return;
      const next = JSON.parse(unpack(to));
      next.generation = value.generation + 1;
      const temp = op.file + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temp, op.file);
      } finally {
        rmSync(temp, { force: true });
      }
    };
    if (dry) check();
    else {
      // Honor Vane's writer mutex for both apply and undo. Re-read under the lock.
      const db = new Database(path.join(path.dirname(op.file), 'write-lock.sqlite'), { create: true });
      try {
        db.exec('PRAGMA busy_timeout=3000');
        db.transaction(check).immediate();
      } finally {
        db.close();
      }
    }
    return;
  }
  if (op.type === 'json') {
    const update = async () => {
      const bytes = await optionalFile(op.file);
      const doc = bytes ? JSON.parse(unpack(bytes)) : structuredClone(op.fallback);
      for (const patch of undo ? [...op.patches].reverse() : op.patches) applyPatch(doc, patch, undo);
      if (dry) return;
      const temp = `${op.file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
        const latest = await optionalFile(op.file);
        if (latest?.hash !== bytes?.hash) throw Error('NovaDesk 配置已变化，请重新预览');
        renameSync(temp, op.file);
      } finally { await fs.rm(temp, { force: true }); }
    };
    if (dry) return update();
    const auth = op.hostFile === 'service-auth' || path.basename(op.file) === 'plugin-auth.json';
    return withHostLock(op.file, auth, update);
  } else {
    const bytes = await optionalFile(op.file);
    const from = undo ? op.after : op.before,
      to = undo ? op.before : op.after;
    if ((bytes?.hash ?? null) === (to?.hash ?? null)) return;
    if ((bytes?.hash ?? null) !== (from?.hash ?? null)) throw Error('文件在预览后已变化');
    if (!dry) {
      if (to) await atomicWrite(op.file, unpack(to));
      else await fs.unlink(op.file);
    }
  }
}
export async function preflight(operations, undo = false) {
  for (const op of operations) await change(op, undo, true);
}
export function journal(folder) {
  const file = path.join(folder, 'pending.json'),
    previous = path.join(folder, 'undo.json');
  return {
    pending: () => readJSON(file, null),
    undo: () => readJSON(previous, null),
    async prepare(operations, remoteVersion, nextState) {
      await preflight(operations);
      const entry = { version: 1, operations, remoteVersion, nextState, progress: 0 };
      await atomicWrite(file, JSON.stringify(entry));
      return entry;
    },
    async finish(entry, store) {
      for (let i = entry.progress; i < entry.operations.length; i++) {
        await change(entry.operations[i], false, false);
        entry.progress = i + 1;
        await atomicWrite(file, JSON.stringify(entry));
      }
      if (entry.operations.length)
        await atomicWrite(previous, JSON.stringify({ operations: entry.operations, at: Date.now() }));
      await store.save({ ...store.value, ...entry.nextState });
      await fs.unlink(file);
    },
    async cancel() {
      await fs.rm(file, { force: true });
    },
    async revert(entry, store) {
      const reverse = [...entry.operations].reverse();
      await preflight(reverse, true);
      const ops = reverse.map((op) =>
        op.type === 'json'
          ? {
              ...op,
              patches: [...op.patches].reverse().map((p) => ({ ...p, before: p.after, after: p.before })),
            }
          : { ...op, before: op.after, after: op.before },
      );
      // A crash during undo resumes in exactly the same way as a normal pull.
      const pending = await this.prepare(ops, null, { base: {}, last: Date.now(), recent: null, check: null });
      await this.finish(pending, store);
      await fs.rm(previous, { force: true });
    },
  };
}
