// Shared paths and small helpers for the Enjoy NovaDesk plugin.
//
// The agent descriptor (enjoy.agent.mjs) is a pure moejs module and imports
// nothing. These helpers are for the Bun plugin host, the doctor tool and the
// tests, all of which run under Node or Bun.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PLUGIN_ID = 'enjoy';

/** The bridge file NovaDesk writes; the plugin host reads it. */
export const BRIDGE_FILE = 'enjoy-novadesk.json';

/** The plugin's own folder under ~/.config/novadesk. */
export const PLUGIN_DIR = 'enjoy';

/** What the plugin keeps of what it wrote, so it can put it back. */
export const STATE_FILE = '.novadesk-enjoy-state.json';

/** The rows of Enjoy's user_settings table this plugin owns. */
export const SETTING_OPENAI = 'openai';
export const SETTING_GPT_ENGINE = 'gpt_engine';

/** The keys of gpt_engine.models, each of which may name its own model. */
export const ENGINE_MODEL_KEYS = [
  'default',
  'lookup',
  'translate',
  'analyze',
  'extractStory',
];

export function homeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

export function configRoot(env = process.env) {
  return path.join(homeDir(env), '.config', 'novadesk');
}

export function pluginDir(env = process.env) {
  return path.join(configRoot(env), PLUGIN_DIR);
}

export function bridgePath(env = process.env) {
  return path.join(configRoot(env), BRIDGE_FILE);
}

export function statePath(env = process.env) {
  return path.join(configRoot(env), STATE_FILE);
}

/** Expand a leading ~ and $VAR / ${VAR} in a path, as NovaDesk does. */
export function expandPath(value, env = process.env) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  const home = homeDir(env);
  const withHome =
    raw === '~'
      ? home
      : raw.startsWith('~/') || raw.startsWith('~\\')
        ? path.join(home, raw.slice(2))
        : raw;
  return withHome.replace(/\$(\w+)|\$\{(\w+)\}|%(\w+)%/g, (match, a, b, c) => {
    const found = env[a || b || c];
    return found == null ? match : found;
  });
}

export function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * Like readJSON, but tells a file that does not exist from one that cannot be
 * read. A sync must never treat unreadable user configuration as an empty
 * document and overwrite it.
 */
export function readJSONFile(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return { exists: true, value: JSON.parse(text) };
  } catch (error) {
    return { exists: fs.existsSync(file), error: error.message };
  }
}

/** Write JSON atomically: a temp file beside it, then a rename over it. */
export function writeJSON(file, value) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}

export function writeJSONIfChanged(file, value) {
  if (JSON.stringify(readJSON(file)) === JSON.stringify(value)) return false;
  writeJSON(file, value);
  return true;
}

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
