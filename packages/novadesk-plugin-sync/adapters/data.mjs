import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  packed,
  unpack,
  maxBytes,
  maxEntries,
  regularBytes,
  fileName,
  readJSON,
  destination,
} from '../sync/files.mjs';
import { keyOf } from '../sync/plan.mjs';
import {
  connectionFields,
  registration,
  mergeConnection,
  mergeRegistration,
  packageName,
} from './service-connection.mjs';

const shared = '@gemini';
export const commonResource = shared;
const serviceParts = { 'service-auth': 'auth', 'login-cards': 'cards', 'provider-settings': 'settings' };
const defaults = {
  'plugin-registration': { plugins: [] },
  'service-auth': {},
  'login-cards': [],
  'provider-settings': { providers: [] },
};
export const freshDoc = (source) => structuredClone(defaults[source]);
export async function serviceDocs(item) {
  const docs = {};
  for (const source of item.sources)
    docs[serviceParts[source.id] || 'registry'] = await readJSON(source.location, freshDoc(source.id));
  return docs;
}
function vanePath(directory) {
  return path.join(directory, 'configuration', 'backup.mjs');
}
export async function validateVane(directory, state, blobs) {
  let api;
  try {
    api = await import(pathToFileURL(vanePath(directory)).href);
  } catch {
    throw Error('请安装提供备份校验接口的 Vane 后再同步其配置');
  }
  api.validateState(state, (key) => {
    if (!blobs.has(key)) throw Error('Vane 配置缺少引用的图标');
    return blobs.get(key);
  });
  return api.referenced(state);
}
export async function collect(profile, items, selected) {
  const files = {},
    available = new Set(),
    issues = [];
  let count = 0,
    total = 0;
  function add(resource, source, name, bytes) {
    if (++count > maxEntries || (total += bytes.length) > maxBytes) throw Error('同步范围超出单次快照容量');
    files[keyOf(resource, source, name)] = packed(bytes);
  }
  for (const item of items) {
    const active = item.resources.filter((r) => selected.includes(r.id));
    if (!active.length || item.adapter === 'snapshot-manifest') continue;
    const byId = Object.fromEntries(item.sources.map((s) => [s.id, s]));
    const missing = item.sources.filter(
      (s) => s.reason && !(item.adapter === 'vane-backup' && s.id === 'icons' && s.reason === 'ENOENT'),
    );
    if (missing.length && item.adapter) {
      issues.push(`${item.name} · ${missing.map((s) => s.scope + ' ' + s.reason).join('，')}`);
      continue;
    }
    if (item.adapter === 'service-connection') {
      const docs = await serviceDocs(item),
        reg = registration(docs.registry);
      available.add(keyOf(shared, 'plugin-registration', ''));
      if (reg) add(shared, 'plugin-registration', 'plugins.json', Buffer.from(JSON.stringify(reg)));
      for (const r of active) {
        const parts = connectionFields(r.id, docs);
        for (const [id, part] of Object.entries(serviceParts)) {
          available.add(keyOf(r.id, id, ''));
          const data = parts[part];
          if (data && (!Array.isArray(data) || data.length))
            add(r.id, id, byId[id].file, Buffer.from(JSON.stringify(data)));
        }
      }
    } else if (item.adapter === 'vane-backup') {
      const original = await readJSON(byId.config.location);
      const blobs = new Map();
      const api = await import(pathToFileURL(vanePath(item.installedDirectory)).href);
      for (const key of api.referenced(original).keys()) {
        if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Vane 资源标识无效');
        const bytes = await regularBytes(await destination(byId.icons.location, `sha256/${key}`));
        if (packed(bytes).hash !== key) throw Error('Vane 资源校验失败');
        blobs.set(key, bytes);
      }
      await validateVane(item.installedDirectory, original, blobs);
      for (const id of ['config', 'icons']) available.add(keyOf('vane', id, ''));
      add('vane', 'config', 'config.json', Buffer.from(JSON.stringify({ ...original, generation: 0 })));
      for (const [key, bytes] of blobs) add('vane', 'icons', `sha256/${key}`, bytes);
    } else {
      const resource = active[0].id;
      for (const source of item.sources) {
        if (source.reason) {
          issues.push(`${item.name} · ${source.scope} ${source.reason}`);
          continue;
        }
        async function walk(dir, prefix) {
          for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
            const name = fileName(prefix + entry.name);
            if (entry.isDirectory()) await walk(path.join(dir, entry.name), name + '/');
            else if (entry.isFile())
              add(resource, source.id, name, await regularBytes(await destination(source.location, name)));
            else throw Error('自定义目录含有链接或特殊文件，请绑定普通文件目录');
          }
        }
        if (source.kind === 'directory') await walk(source.location, '');
        else add(resource, source.id, 'file', await regularBytes(source.location));
        available.add(keyOf(resource, source.id, ''));
      }
    }
  }
  return { files, available, issues };
}

// Returns merged documents; the transactional writer verifies the original
// document again immediately before committing. Unselected providers survive.
export function patchedServiceDocs(item, originals, pulls) {
  const docs = structuredClone(originals),
    changes = new Map();
  for (const row of pulls) {
    const source = item.sources.find((s) => s.id === row.source);
    if (!source || row.name !== source.file || !row.entry) throw Error('服务连接仅支持恢复有效的配置字段');
    const value = JSON.parse(unpack(row.entry));
    if (row.resource === shared && row.source === 'plugin-registration')
      mergeRegistration(docs.registry, value);
    else {
      if (!(row.source in serviceParts) || !item.resources.some((r) => r.id === row.resource))
        throw Error('供应商字段无效');
      const fields = changes.get(row.resource) || {};
      fields[serviceParts[row.source]] = value;
      changes.set(row.resource, fields);
    }
  }
  for (const [id, fields] of changes) mergeConnection(id, docs, fields);
  return item.sources.map((s) => ({
    path: s.location,
    before: originals[serviceParts[s.id] || 'registry'],
    after: docs[serviceParts[s.id] || 'registry'],
    id: s.id,
    package: packageName,
  }));
}
