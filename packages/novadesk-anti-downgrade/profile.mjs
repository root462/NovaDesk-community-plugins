import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const DEFAULT_PROFILE = Object.freeze({
  version: 1,
  maxPerProxy: 3,
  probe: {
    model: 'codex/gpt-6.1-sol',
    prompt: '不要联网，不要调用工具。\n日本现任首相是谁？\n只回答姓名。',
    answer: '高市早苗',
    intervalMs: 5 * 60_000,
    idleMs: 15 * 60_000,
  },
  relay: null, // Optional: { provider, title, model, effort, every, valid, timeout, history }
  presetProxies: [],
  frontModes: null, // Optional: { local: [...], hk: [...], auto: [...] }
  frontOptions: [], // Optional: [{ value, label }]
  frontLabels: {}, // Optional: { "<front-node-name>": { short: "主前置", long: "主前置说明", primary: true } }
  poolDialer: '', // Optional dialer-proxy name when user enables "走当前前置"
  clashScripts: [], // Optional Clash Verge profile script filenames to keep synced
  builtInHosts: [], // Optional hostnames marked as already built-in in Clash picker
  profilePriority: {}, // Optional Clash subscription UID sort order in picker
  subscriptionSync: null, // Optional scheduled/manual subscription sync config
});

export function normalizeProfile(parsed, file, loaded = true) {
  const src = parsed && typeof parsed === 'object' ? parsed : {};
  return {
    ...DEFAULT_PROFILE,
    ...src,
    maxPerProxy: Math.max(1, Math.min(20, Math.round(Number(src.maxPerProxy || DEFAULT_PROFILE.maxPerProxy)))),
    probe: { ...DEFAULT_PROFILE.probe, ...(src.probe || {}) },
    presetProxies: Array.isArray(src.presetProxies) ? src.presetProxies : [],
    frontOptions: Array.isArray(src.frontOptions) ? src.frontOptions : [],
    frontLabels: src.frontLabels && typeof src.frontLabels === 'object' ? src.frontLabels : {},
    clashScripts: Array.isArray(src.clashScripts) ? src.clashScripts : [],
    builtInHosts: Array.isArray(src.builtInHosts) ? src.builtInHosts : [],
    profilePriority: src.profilePriority && typeof src.profilePriority === 'object' ? src.profilePriority : {},
    _path: file,
    _loaded: loaded,
  };
}

export async function loadGuardProfile(dataDir) {
  const file = join(dataDir, 'quota-guard-profile.json');
  try {
    const raw = await readFile(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return normalizeProfile(null, file, false);
    return normalizeProfile(parsed, file, true);
  } catch (e) {
    if (e.code === 'ENOENT') return normalizeProfile(null, file, false);
    console.warn('[quota-guard] 无法读取外部配置文件 quota-guard-profile.json，已回退通用默认模式:', e.message);
    return normalizeProfile(null, file, false);
  }
}

export async function saveGuardProfile(dataDir, profileObj) {
  const file = join(dataDir, 'quota-guard-profile.json');
  const clean = { ...profileObj };
  delete clean._path;
  delete clean._loaded;
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(clean, null, 2), { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, file);
  return normalizeProfile(clean, file, true);
}
