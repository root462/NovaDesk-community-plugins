import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { normalizeOptions } from './index.mjs';

export const novadeskDirectory = () => {
  const xdg = process.env.XDG_CONFIG_HOME || '';
  return join(isAbsolute(xdg) ? xdg : join(homedir(), '.config'), 'novadesk');
};

export function profileDirectory(input) {
  return isAbsolute(input?.directory || '') ? input.directory : novadeskDirectory();
}

export function createOptionsStore({ standalone, configuration, input, initial, packageDirectory, packageName }) {
  const directory = profileDirectory(input);
  const packagePath = realpathSync(packageDirectory);
  const registry = join(directory, 'plugins.json');
  const fallback = normalizeOptions(initial);
  function registration() {
    const installedPath = join(directory, 'plugins', 'node_modules', packageName);
    let dependency;
    try {
      if (realpathSync(installedPath) === packagePath) dependency = JSON.parse(readFileSync(join(directory, 'plugins', 'package.json'), 'utf8')).dependencies?.[packageName];
    } catch { /* A ZIP directory installation has no managed dependency. */ }
    const { plugins } = JSON.parse(readFileSync(registry, 'utf8'));
    const matches = plugins.filter(({ spec }) => {
      if (typeof spec !== 'string') return false;
      const path = spec.replace(/^file:\/\//, '');
      const name = spec.replace(/@[^@/]+$/, '');
      const candidate = isAbsolute(path) ? path : name === packageName || spec === dependency ? installedPath : null;
      try { return candidate && realpathSync(candidate) === packagePath; }
      catch { return false; }
    });
    return matches.length === 1 ? matches[0] : null;
  }
  const hostExecutable = process.env.NOVADESK_EXE;
  const cli = hostExecutable || process.env.VANE_NOVADESK_BIN ||
    (process.platform === 'darwin' && existsSync('/Applications/novadesk.app/Contents/MacOS/novadesk') ? '/Applications/novadesk.app/Contents/MacOS/novadesk' : Bun.which('novadesk'));
  // Use the host's own binary for portable profiles. A fallback CLI must
  // resolve the normal profile this service was started with.
  const localProfile = Boolean(hostExecutable) || directory === novadeskDirectory();
  function read() {
    try {
      if (standalone) return normalizeOptions(JSON.parse(readFileSync(configuration, 'utf8')));
      const entry = registration();
      return entry ? normalizeOptions(entry.options) : fallback;
    } catch {
      return fallback;
    }
  }
  function migrationSource() {
    if (standalone) {
      try { return { source: configuration, value: JSON.parse(readFileSync(configuration, 'utf8')) }; }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }
    try {
      const entry = registration();
      if (entry && entry.options && Object.keys(entry.options).length) return { source: entry.spec, value: entry.options };
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return null;
  }
  async function clearLegacy(source, value) {
    const current = migrationSource();
    if (!current || source !== current.source || JSON.stringify(value) !== JSON.stringify(current.value)) return;
    if (standalone) {
      const owned = join(directory, 'vane-standalone.json');
      if (configuration !== owned) throw Error('显式指定的配置文件已保留。');
      await rm(configuration);
      return;
    }
    const oldKeys = new Set([...Object.keys(normalizeOptions({})), 'icons']);
    const options = Object.fromEntries(Object.entries(current.value).filter(([key]) => !oldKeys.has(key)));
    if (JSON.stringify(options) !== JSON.stringify(current.value)) await write(options);
  }
  async function write(settings) {
    if (standalone) {
      const temporary = `${configuration}.${crypto.randomUUID()}.tmp`;
      try {
        await mkdir(dirname(configuration), { recursive: true });
        await writeFile(temporary, JSON.stringify(settings), { mode: 0o600 });
        await rename(temporary, configuration);
      } finally { await rm(temporary, { force: true }).catch(() => {}); }
    } else {
      const entry = registration();
      if (!localProfile || !cli || !entry || entry.off) throw Error('Vane registration unavailable');
      const child = Bun.spawn([cli, 'plugin', 'options', entry.spec, JSON.stringify(settings)], {
        stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', signal: AbortSignal.timeout(6500),
      });
      if (await child.exited !== 0) throw Error('NovaDesk did not accept the settings');
    }
    return read();
  }
  function serviceKey(instance, { existing = false } = {}) {
    const generated = existing ? null : crypto.randomUUID();
    if (standalone || !input?.directory) return generated;
    // NovaDesk can replace its service process after a settings write. Reuse the
    // same private key within this profile and release so open frames can reconnect.
    const folder = join(directory, 'vane');
    const keyPath = join(folder, `service-${instance}.key`);
    const temporary = `${keyPath}.${generated}.tmp`;
    const readKey = () => {
      const key = readFileSync(keyPath, 'utf8');
      if (!/^[a-f0-9-]{36}$/.test(key)) throw Error('Invalid Vane service key');
      return key;
    };
    try { return readKey(); }
    catch (error) {
      if (existing || error.code !== 'ENOENT') return generated;
    }
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileSync(temporary, generated, { flag: 'wx', mode: 0o600 });
      try { linkSync(temporary, keyPath); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      return readKey();
    } catch { return generated; }
    finally { try { rmSync(temporary, { force: true }); } catch { /* The service can still start. */ } }
  }
  return { read, migrationSource, clearLegacy, serviceKey };
}
