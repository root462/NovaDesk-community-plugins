import path from 'node:path';
import { promises as fs } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { unpack, packed, fileName } from '../sync/files.mjs';
import { keyOf } from '../sync/plan.mjs';
import { jsonChange } from '../sync/transaction.mjs';
import { validateVane, freshDoc, serviceDocs, patchedServiceDocs, commonResource } from './data.mjs';

export async function restoreOperations(profile, items, local, rows) {
  const ops = [];
  for (const item of items) {
    const selected = new Set(item.resources.map((r) => r.id));
    if (item.adapter === 'service-connection') selected.add(commonResource);
    const pulls = rows.filter((row) => selected.has(row.resource));
    if (!pulls.length) continue;
    if (item.adapter === 'service-connection') {
      const docs = await serviceDocs(item);
      for (const c of patchedServiceDocs(item, docs, pulls)) {
        const op = jsonChange(
          c.path,
          c.before,
          c.after,
          freshDoc(c.id),
          c.id === 'login-cards' ? 'cards' : null,
        );
        if (op.patches.length) ops.push({ ...op, hostFile: c.id });
      }
      continue;
    }
    const sources = new Map(item.sources.map((s) => [s.id, s]));
    if (item.adapter === 'vane-backup') {
      const final = { ...local };
      for (const row of pulls) {
        if (row.entry) final[row.key] = row.entry;
        else delete final[row.key];
      }
      const config = final[keyOf('vane', 'config', 'config.json')];
      if (!config) throw Error('不能移除 Vane 配置索引');
      const blobs = new Map();
      for (const [key, e] of Object.entries(final)) {
        const [resource, source, name] = JSON.parse(key);
        if (resource !== 'vane' || source !== 'icons') continue;
        if (name !== 'sha256/' + e.hash) throw Error('Vane 图标内容与路径不一致');
        blobs.set(e.hash, unpack(e));
      }
      const state = JSON.parse(unpack(config));
      await validateVane(item.installedDirectory, state, blobs);
      const api = await import(
        pathToFileURL(path.join(item.installedDirectory, 'configuration/backup.mjs')).href
      );
      const restored = {};
      api.restoreBackup(restored, (bytes) => packed(bytes).hash, { state, resources: blobs });
      const configPull = pulls.find((row) => row.source === 'config');
      if (configPull) configPull.entry = packed(JSON.stringify({ ...state, ...restored, generation: 0 }));
      pulls.sort((a, b) => Number(a.source === 'config') - Number(b.source === 'config'));
    }
    for (const row of pulls) {
      const source = sources.get(row.source);
      if (
        !source ||
        (source.reason &&
          !(item.adapter === 'vane-backup' && source.id === 'icons' && source.reason === 'ENOENT'))
      )
        throw Error('请检查本机路径绑定');
      let before = local[row.key] ?? null,
        after = row.entry;
      let root = source.kind === 'file' ? path.dirname(source.location) : source.location;
      let file = source.kind === 'file' ? source.location : path.join(root, ...fileName(row.name).split('/'));
      if (item.adapter === 'vane-backup') {
        if (source.id === 'config') {
          if (row.name !== 'config.json' || !after) throw Error('Vane 索引无效');
          const raw = await fs.readFile(file);
          const actual = JSON.parse(raw);
          if (packed(JSON.stringify({ ...actual, generation: 0 })).hash !== before?.hash)
            throw Error('Vane 配置已变化');
          ops.push({ type: 'vane-index', file, root, before, after });
          continue;
        } else {
          if (!after) continue; // Unreferenced immutable blobs can still be used by a saved Vane revision.
          if (source.reason === 'ENOENT') root = path.dirname(root);
        }
      } else if (source.kind === 'file' && row.name !== 'file') throw Error('快照文件未登记');
      ops.push({ type: 'file', file, root, before, after });
    }
  }
  // The running NovaDesk notices changes to plugins.json and may reload Bun.
  // Apply the provider files and other local changes before publishing it.
  return ops.sort((a, b) => Number(a.hostFile === 'plugin-registration') - Number(b.hostFile === 'plugin-registration'));
}
