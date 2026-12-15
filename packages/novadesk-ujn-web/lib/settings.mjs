import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROVIDER_ID = 'ujn-web';
export const PROVIDER_NAME = 'UJN Web';

export const WEBVPN_ORIGIN = 'https://webvpn.ujn.edu.cn';
/**
 * The campus portal's app list: signing in here lands the user on a page where
 * ChatUJN is one click away, so the plugin opens it instead of asking the user
 * to find the app inside the WebVPN portal by hand.
 */
export const ENTRY_URL = 'http://one.ujn.edu.cn/up/view?m=up#act=up/appstore/applist';

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0';

export const DATA_DIR_NAME = 'ujn-web';
export const DATA_DIR_ENV = 'UJN_WEB_DATA_DIR';

const KNOWN_OPTIONS = {
  webvpnOrigin: { type: 'string', default: WEBVPN_ORIGIN },
  entryURL: { type: 'string', default: ENTRY_URL },
  requestTimeoutMs: { type: 'integer', default: 570000 },
  contextLimit: { type: 'integer', default: 262144 },
  outputLimit: { type: 'integer', default: 8192 },
  modelCacheMs: { type: 'integer', default: 600000 },
};

export function knownOptionKeys() {
  return Object.keys(KNOWN_OPTIONS);
}

function fail(key, expected, value) {
  throw new Error(`Invalid plugin option "${key}": expected ${expected}, got ${JSON.stringify(value)}`);
}

function check(key, rule, value) {
  if (rule.type === 'string') {
    if (typeof value !== 'string' || value.trim() === '') fail(key, 'a non-empty string', value);
    return value.trim();
  }
  if (rule.type === 'integer') {
    if (!Number.isInteger(value) || value <= 0) fail(key, 'a positive integer', value);
    return value;
  }
  if (typeof value !== 'boolean') fail(key, 'a boolean', value);
  return value;
}

/** Resolve plugin options against the whitelist. Unknown keys throw. */
export function settings(options = {}) {
  const given = options && typeof options === 'object' ? options : {};
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(KNOWN_OPTIONS, key)) {
      throw new Error(`Unknown plugin option: ${key}. Known options: ${knownOptionKeys().join(', ')}`);
    }
  }
  const resolved = {};
  for (const [key, rule] of Object.entries(KNOWN_OPTIONS)) {
    resolved[key] = Object.hasOwn(given, key) && given[key] !== undefined ? check(key, rule, given[key]) : rule.default;
  }
  return resolved;
}

export function resolveDataDir(directory) {
  const override = process.env[DATA_DIR_ENV];
  if (override && override.trim() !== '') return path.resolve(override.trim());
  return path.join(directory || process.cwd(), DATA_DIR_NAME);
}

/**
 * The plugin's icon as the data URI the host shows, read from the file npm
 * packs — the same picture `package.json`'s `novadesk.icon` carries.
 */
export function pluginIcon() {
  try {
    const svg = fs.readFileSync(fileURLToPath(new URL('../docs/logo.svg', import.meta.url)), 'utf8');
    return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  } catch {
    return '';
  }
}
