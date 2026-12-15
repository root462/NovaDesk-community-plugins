// Whether novadesk still has this plugin switched on. The host may start the
// service in the background, so without this a plugin turned off or removed
// would keep a window on screen and keep asking novadesk to poll vendors.
import { readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { novadeskDir, packageName, pluginRoot } from './paths.mjs';

function packageNameAt(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name; } catch { return ''; }
}

function real(path) {
  try { return realpathSync(path); } catch { return resolve(path); }
}

function pluginsDir(env) {
  return join(novadeskDir(env), 'plugins');
}

// A spec names this plugin when it is its npm name (with or without a
// version or npm: prefix), a path that resolves to this package, or a
// github: repository of the same name. Anything else is "not this one".
export function matchesSpec(spec, env = process.env) {
  if (typeof spec !== 'string' || !spec.trim()) return false;
  const name = packageName();
  let value = spec.trim();
  if (value === name || value === `npm:${name}`) return true;
  if (value.startsWith(`${name}@`)) return true;
  if (value.startsWith('npm:')) value = value.slice(4).replace(/@[^@/]+$/, '');
  if (value === name) return true;
  if (value.startsWith('github:')) {
    const repo = value.slice('github:'.length).replace(/^\/+/, '').split('/').pop() || '';
    return repo.replace(/\.git$/, '') === name || repo.replace(/\.git$/, '') === basename(pluginRoot());
  }
  if (value.startsWith('http')) return false;
  const candidates = [];
  if (value.startsWith('file:')) candidates.push(value.slice(5));
  candidates.push(value);
  const here = real(pluginRoot());
  for (const candidate of candidates) {
    for (const base of [process.cwd(), pluginsDir(env), pluginRoot()]) {
      const dir = real(resolve(base, candidate));
      if (dir === here || packageNameAt(dir) === name) return true;
    }
  }
  return false;
}

// pluginState is "on" (still installed and switched on), "off" (switched
// off), "absent" (novadesk's list is there and has no such plugin) or "unknown"
// (the list cannot be read, or is not where this copy of novadesk keeps it — a
// portable novadesk, for one). Only a list that was read and lacks the plugin
// counts as removed.
export function pluginState(env = process.env) {
  let source;
  try {
    source = readFileSync(join(novadeskDir(env), 'plugins.json'), 'utf8');
  } catch {
    return 'unknown';
  }
  let list;
  try { list = JSON.parse(source); } catch { return 'unknown'; }
  const entries = Array.isArray(list?.plugins) ? list.plugins : null;
  if (!entries) return 'unknown';
  const mine = entries.filter(entry => matchesSpec(entry?.spec, env));
  if (!mine.length) return 'absent';
  // An exact path entry is the install that is running now; prefer it over a
  // leftover npm name, so switching that one off actually stops it.
  const here = real(pluginRoot());
  const exact = mine.filter(entry => real(resolve(String(entry.spec))) === here);
  const relevant = exact.length ? exact : mine;
  return relevant.some(entry => entry?.off !== true) ? 'on' : 'off';
}
