import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { defaultOptions, normalizeOptions, validImageUrl } from '../options/index.mjs';

export const scopes = ['embedded', 'standalone'];
export const roles = ['agent', 'provider'];
export const profileId = /^[a-zA-Z0-9_-]{1,64}$/;
export const resourceId = /^[a-zA-Z0-9][\w.-]{0,127}$/;
export const nodeId = /^[^\x00-\x1f\x7f]{1,240}$/u;
export const digest = /^[0-9a-f]{64}$/;
export const hex = /^#[0-9a-f]{6}$/i;
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const appearanceKeys = ['theme', 'canvasMaterial', 'controlMaterial', 'textColor', 'nodePadding', 'ambient', 'motion', 'motionScale', 'effectBrightness'];
export const appearanceSettings = options => Object.fromEntries(appearanceKeys.map(key => [key, options[key] ?? 100]));
export const builtinNames = { default: '回澜', 'builtin-reflection': '流岚', 'builtin-wave': '霞纹', 'builtin-halo': '月晕', 'builtin-stars': '星空', 'builtin-ocean': '深蓝' };
export const builtin = id => Object.hasOwn(builtinNames, id);
export const supportedSchema = version => version === 2 || version === 3;
export const roleOf = role => role === 'client' ? 'agent' : role;
const legacyRole = role => role === 'agent' ? 'client' : role;
const readIfPresent = path => {
  try { return readFileSync(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
};

export function displayDefaults(options = defaultOptions, scope = 'embedded') {
  const { nodeDisplay } = options;
  return {
    general: { window: options.window, ...(scope === 'embedded' && { showStandaloneShortcut: options.showStandaloneShortcut }) },
    nodeDisplay: { ...nodeDisplay, pins: { agent: nodeDisplay.pins.client, provider: nodeDisplay.pins.provider } },
    ...(scope === 'standalone' && { backdrop: { enabled: true, light: '#dce7e9', dark: '#121b26' } }),
  };
}

export function legacyBindings(options) {
  return options.overrides.map(({ role, id, source, value, color, urlColor }) => ({
    role: roleOf(role), nodeId: id, ...(['library', 'local'].includes(source) && { iconId: value }),
    ...(source === 'url' && { url: value, ...(urlColor !== undefined && { urlColor }) }), ...(color && { color }),
  }));
}

export function initialState(source) {
  const options = normalizeOptions(source);
  const settings = appearanceSettings(options);
  const imported = appearanceKeys.some(key => settings[key] !== appearanceSettings(defaultOptions)[key]);
  const active = { profileId: imported ? 'migrated' : 'default', revision: 1 };
  return {
    schemaVersion: 2, generation: 0,
    displays: Object.fromEntries(scopes.map(scope => [scope, { ...displayDefaults(options, scope), active: { ...active } }])),
    appearance: { profiles: imported ? [{ id: 'migrated', revisions: [{ revision: 1, name: '已迁移外观', settings, tokens: {}, effectRef: null }] }] : [] },
    iconLibrary: [], bindings: legacyBindings(options),
  };
}

export function findVersion(state, id, revision) {
  if (builtin(id)) {
    if (revision !== undefined && revision !== 1) throw Error('找不到该内置修订。');
    return { revision: 1, name: builtinNames[id], settings: appearanceSettings(defaultOptions), tokens: {}, effectRef: null };
  }
  const versions = state.appearance.profiles.find(row => row.id === id)?.revisions || [];
  const found = revision === undefined ? versions.at(-1) : versions.find(version => version.revision === revision);
  if (!found) throw Error('找不到该方案或修订。');
  return found;
}

export function flatOptions(state, scope) {
  const { general, nodeDisplay, active } = state.displays[scope];
  const { settings } = findVersion(state, active.profileId, active.revision);
  return { ...defaultOptions, ...settings, ...general,
    nodeDisplay: { ...nodeDisplay, pins: { client: nodeDisplay.pins.agent, provider: nodeDisplay.pins.provider } },
    overrides: state.bindings.map(({ role, nodeId: id, iconId, url, color, urlColor }) => ({ role: legacyRole(role), id,
      ...(iconId && { source: iconId.startsWith('local:') ? 'local' : 'library', value: iconId }),
      ...(url && { source: 'url', value: url, ...(urlColor !== undefined && { urlColor }) }), ...(color && { color }),
    })),
  };
}

export function mergeFields(base, patch) {
  if (!object(patch)) throw Error('配置补丁须为对象。');
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(patch)])].map(key => {
    const next = Object.hasOwn(patch, key) ? patch[key] : base[key];
    return [key, object(next) ? mergeFields(Object.hasOwn(base, key) && object(base[key]) ? base[key] : {}, next) : next];
  }));
}

export function exactFields(value, keys, message) {
  if (!object(value) || Object.keys(value).some(key => !keys.includes(key))) throw Error(message);
}

export function validateDisplay(scope, value) {
  exactFields(value, ['general', 'nodeDisplay', 'active', ...(scope === 'standalone' ? ['backdrop'] : [])], '场景配置字段无效。');
  exactFields(value.general, Object.keys(displayDefaults(defaultOptions, scope).general), '常规设置字段无效。');
  if (!['1','6','24','today','yesterday','7d','30d','all'].includes(value.general.window) ||
      (scope === 'embedded' && typeof value.general.showStandaloneShortcut !== 'boolean')) throw Error('常规设置值无效。');
  exactFields(value.active, ['profileId', 'revision'], '启用版本无效。');
  if (!profileId.test(value.active.profileId) || !Number.isSafeInteger(value.active.revision) || value.active.revision < 1) throw Error('启用版本无效。');
  if (scope === 'standalone') {
    exactFields(value.backdrop, ['enabled', 'light', 'dark'], '底色字段无效。');
    if (typeof value.backdrop.enabled !== 'boolean' || !hex.test(value.backdrop.light) || !hex.test(value.backdrop.dark)) throw Error('底色无效。');
  }
  const display = value.nodeDisplay;
  exactFields(display, ['limit','sort','showIdle','pins'], '节点展示字段无效。');
  if (!Number.isInteger(display.limit) || display.limit < 1 || display.limit > 6 || !['requests','tokens','recent','name'].includes(display.sort) || typeof display.showIdle !== 'boolean') throw Error('节点排序或数量无效。');
  exactFields(display.pins, roles, '节点角色无效。');
  for (const role of roles) {
    const ids = display.pins[role];
    if (!Array.isArray(ids) || ids.length > display.limit || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !nodeId.test(id))) throw Error('固定节点数量或标识无效。');
  }
  return value;
}

export function validateBinding(binding) {
  exactFields(binding, ['role', 'nodeId', 'iconId', 'url', 'color', 'urlColor'], '绑定字段无效。');
  if (!roles.includes(binding.role) || typeof binding.nodeId !== 'string' || !nodeId.test(binding.nodeId) || binding.nodeId !== binding.nodeId.trim()) throw Error('节点身份无效。');
  if (binding.color !== undefined && !hex.test(binding.color)) throw Error('节点颜色无效。');
  if (binding.urlColor !== undefined && (!binding.url || (binding.urlColor !== null && !hex.test(binding.urlColor)))) throw Error('URL 图标主色无效。');
  if (binding.url !== undefined && (!validImageUrl(binding.url) || binding.iconId !== undefined)) throw Error('图片地址须为 HTTPS，且不能与图库图标同时指定。');
  if (binding.iconId !== undefined && (typeof binding.iconId !== 'string' || !/^(local|agent|provider|generic):[\w.-]{1,140}$/.test(binding.iconId))) throw Error('图标引用无效。');
  return binding;
}

export function createConfiguration(directory, legacy = {}) {
  const folder = join(directory, 'vane');
  const config = join(folder, 'config.json');
  const blobs = join(folder, 'blobs', 'sha256');
  const migration = join(folder, 'migration.json');
  let db;
  function lock() {
    if (!db) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      db = new Database(join(folder, 'write-lock.sqlite'), { create: true });
      db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS vane_lock (id INTEGER PRIMARY KEY)');
    }
    return db;
  }
  function atomic(path, bytes) {
    const temp = `${path}.${randomUUID()}.tmp`;
    try { writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true }); renameSync(temp, path); }
    finally { rmSync(temp, { force: true }); }
  }
  function stateFrom(bytes) {
    const state = JSON.parse(bytes);
    if (!supportedSchema(state.schemaVersion) || !Number.isSafeInteger(state.generation)) throw Error('Vane 配置版本无法读取。');
    return state;
  }
  function read() {
    const existing = readIfPresent(config);
    if (existing) return stateFrom(existing);
    return lock().transaction(() => {
      const current = readIfPresent(config);
      if (current) return stateFrom(current);
      const old = legacy.source?.();
      const state = initialState(old?.value ?? legacy.fallback?.());
      const serialized = JSON.stringify(state);
      if (old) {
        atomic(migration, JSON.stringify({ from: old.source, oldDigest: hash(JSON.stringify(old.value)),
          initialDigest: hash(serialized), process: process.pid }));
      }
      atomic(config, serialized);
      if (!readFileSync(config).equals(Buffer.from(serialized))) throw Error('无法核对迁移后的配置。');
      return state;
    }).immediate();
  }
  function blob(key) {
    if (typeof key !== 'string' || !digest.test(key)) throw Error('资源摘要无效。');
    const bytes = readFileSync(join(blobs, key));
    if (hash(bytes) !== key) throw Error('资源内容与摘要不一致。');
    return bytes;
  }
  function readSnapshot() {
    read();
    const file = openSync(config, 'r');
    try {
      return { state: stateFrom(readFileSync(file)), modifiedAt: fstatSync(file).mtimeMs };
    } finally { closeSync(file); }
  }
  function update(generation, operation, dryRun = false) {
    read();
    return lock().transaction(() => {
      const state = stateFrom(readFileSync(config));
      if (generation !== undefined && state.generation !== generation) {
        const error = Error('配置已在其他入口修改，请重新读取。');
        error.status = 409;
        throw error;
      }
      const before = JSON.stringify(state);
      const pending = new Map();
      const addBlob = bytes => {
        const key = hash(bytes);
        pending.set(key, bytes);
        return key;
      };
      const result = operation(state, addBlob, key => pending.get(key) || blob(key));
      if (!dryRun && JSON.stringify(state) !== before) {
        if (state.schemaVersion === 3 && JSON.parse(before).schemaVersion === 2) {
          const rollback = join(folder, 'config.before-appearance-v3.json');
          if (!readIfPresent(rollback)) atomic(rollback, before);
        }
        if (pending.size) mkdirSync(blobs, { recursive: true, mode: 0o700 });
        for (const [key, bytes] of pending) {
          const path = join(blobs, key);
          const old = readIfPresent(path);
          if (!old || hash(old) !== key) atomic(path, bytes);
        }
        state.generation++;
        atomic(config, JSON.stringify(state));
      }
      return { result, generation: state.generation };
    }).immediate();
  }
  async function cleanupMigration(validate) {
    const pending = readIfPresent(migration);
    if (!pending) return;
    const marker = JSON.parse(pending);
    if (marker.process === process.pid) return;
    const state = read();
    validate(state, blob);
    if (state.generation === 0 && hash(readFileSync(config)) !== marker.initialDigest) throw Error('迁移后的配置与首次写入不一致。');
    const old = legacy.source?.();
    if (old && (old.source !== marker.from || hash(JSON.stringify(old.value)) !== marker.oldDigest)) throw Error('历史设置已经变化，未清理。');
    if (old) await legacy.clear(marker.from, old.value);
    rmSync(migration, { force: true });
  }
  return { folder, read, readSnapshot, update, blob, cleanupMigration };
}
