import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { atomicWrite, readJSON, plain } from './sync/files.mjs';
import registry from './presets/registry.json' with { type: 'json' };
export const catalog = await Promise.all(
  registry.presets.map((name) => readJSON(new URL(`./presets/${name}`, import.meta.url))),
);
export const emptyRules = () => ({ selected: [], directions: {}, files: {}, custom: [] });
export async function openState(profile) {
  const folder = path.join(profile, 'plugin-sync');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, 'device.json');
  const initial = {
    version: 1,
    id: randomUUID(),
    name: os.hostname(),
    dav: null,
    schedule: { mode: 'manual', minutes: 15 },
    bindings: {},
    rules: emptyRules(),
    base: {},
    devices: {},
    last: null,
  };
  try {
    await writeFile(file, JSON.stringify(initial), { flag: 'wx', mode: 0o600, flush: true });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  let state = JSON.parse(await readFile(file));
  if (state.version !== 1 || !plain(state.bindings) || typeof state.id !== 'string')
    throw Error('设备配置格式无效');
  return {
    folder,
    get value() {
      return state;
    },
    async save(updated) {
      await atomicWrite(file, JSON.stringify(updated));
      state = updated;
    },
  };
}
