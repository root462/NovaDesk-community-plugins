import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';

const DEFAULT_LOCALE = 'zh';
const localeStorage = new AsyncLocalStorage();
let hostLocale = '';

function underTest() {
  return Boolean(process.env.NODE_TEST_CONTEXT) || (process.argv[1] || '').endsWith('.test.mjs');
}

/** NovaDesk's own language, when it names one. "system" names none. */
function novadeskLanguage(directory) {
  if (!directory) return '';
  try {
    const lang = JSON.parse(fs.readFileSync(path.join(directory, 'settings.json'), 'utf8'))?.lang;
    if (typeof lang !== 'string') return '';
    const value = lang.trim();
    return /^(system|auto|default)$/i.test(value) ? '' : value;
  } catch {
    return '';
  }
}

/** The language the plugin shows: NovaDesk's when it names one, Chinese otherwise. */
export function resolveLocale(directory) {
  return novadeskLanguage(directory) || DEFAULT_LOCALE;
}

/** Pin the language for everything the plugin shows after this call. */
export function setHostLocale(directory) {
  hostLocale = resolveLocale(directory);
  return hostLocale;
}

export function isChinese(locale = currentLocale()) {
  return /^zh/i.test(locale);
}

export function currentLocale() {
  const scoped = localeStorage.getStore();
  if (scoped) return scoped;
  if (underTest()) return DEFAULT_LOCALE;
  return hostLocale || DEFAULT_LOCALE;
}

/** Run `fn` with an explicit locale, regardless of the host's. */
export function withLocale(locale, fn) {
  return localeStorage.run(locale, fn);
}

/** Pick the Chinese text by default, the English one for an English host. */
export function t(en, zh) {
  return isChinese(currentLocale()) ? zh : en;
}

/** A host label: Chinese unless the host asks for another language it has. */
export function labelFields(en, zh) {
  return { label: zh, labels: { en, zh } };
}

/** The text of a sign-in field: Chinese unless the host asks for another language it has. */
export function messageFields(en, zh) {
  return { message: zh, messages: { en, zh } };
}
