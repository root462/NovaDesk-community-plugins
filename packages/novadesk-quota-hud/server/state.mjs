// This plugin's own state: what the user picked, what the HUD export
// wrote, and whether the floating window should be up. Kept in novadesk's
// config folder (never in plugins.json), written whole, 0600.
//
// It is also the answer to a host restart: on the next load the plugin
// reads it and puts the floating window back if it was up.

import { mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stateDir, stateFile } from './paths.mjs';
import { allowanceWindows } from './quotas.mjs';

export const panelStyles = ['card', 'glass', 'compact', 'list', 'numbers'];

const defaults = {
  style: 'card',
  opacity: 1,          // the window's own background, 0.3–1
  contentOpacity: 1,   // logo, labels, values and meters, 0.1–1
  showTokens: true,    // today's token total after each account's quota
  selection: [],      // HUD slugs chosen for the export
  floatingOrder: [],
  floatingSelection: null, // null follows every account, [] hides all accounts
  hudMode: 'off',     // off | hud | statusline
  refreshSeconds: 60, // how often the window re-reads novadesk
  autoRefreshSeconds: 300, // ask novadesk to query the vendors when a reading is older than this (0 = never)
  command: '',        // the last command a page asked for: open | close
  lastCommandAt: 0,   // and when, so a replay of the same options is ignored
  float: { open: false, pid: 0 },
  exportedAt: 0,
};

export function load(env = process.env) {
  const path = stateFile(env);
  let saved = {};
  try {
    saved = JSON.parse(readFileSync(path, 'utf8'));
  } catch { /* first run */ }
  return {
    ...defaults,
    ...saved,
    style: panelStyles.includes(saved?.style) ? saved.style : defaults.style,
    opacity: Math.min(1, Math.max(0.3, Number(saved?.opacity) || defaults.opacity)),
    contentOpacity: Math.min(1, Math.max(0.1, Number(saved?.contentOpacity) || defaults.contentOpacity)),
    showTokens: saved?.showTokens !== false,
    selection: Array.isArray(saved?.selection) ? saved.selection : [],
    float: { ...defaults.float, ...(saved?.float || {}) },
  };
}

export function save(patch, env = process.env) {
  const path = stateFile(env);
  const next = { ...load(env), ...patch };
  writePrivate(path, next);
  return next;
}

function writePrivate(path, next) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + '.tmp-' + process.pid + '-' + Math.random().toString(16).slice(2);
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch { /* best effort */ }
  renameSync(tmp, path);
}

// This is the panel's display cache. HUD exports always use a fresh account
// inventory. Keep timestamps supplied by NovaDesk when restoring offline rows.
export function cachedReadings(env, port) {
  try {
    const data = JSON.parse(readFileSync(join(stateDir(env), 'readings.json'), 'utf8'));
    const age = Date.now() - data.savedAt;
    if (data.port === port && age >= 0 && age < 86_400_000 && Array.isArray(data.accounts)) {
      return data.accounts.flatMap(account => {
        const windows = allowanceWindows(account?.windows);
        return windows.length ? [{ ...account, balance: '', windows }] : [];
      });
    }
  } catch { /* no compatible display cache */ }
  return [];
}

export function storeReadings(env, port, accounts) {
  writePrivate(join(stateDir(env), 'readings.json'), { port, accounts, savedAt: Date.now() });
}
