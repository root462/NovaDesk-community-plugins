// Where things are on this computer: novadesk's config, Claude Code's
// config and its HUD, and this plugin's own state.
//
// novadesk keeps its own files in one folder on every OS: the portable copy,
// else $XDG_CONFIG_HOME/novadesk, else ~/.config/novadesk (appdir.Config). There
// is no %APPDATA% branch anywhere in this plugin. Claude Code reads
// $CLAUDE_CONFIG_DIR or ~/.claude.

import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function home(env = process.env) {
  return env.HOME || env.USERPROFILE || homedir();
}

export function novadeskDir(env = process.env) {
  // novadesk's own appdir.Config(): a portable copy, else $XDG_CONFIG_HOME/novadesk,
  // else ~/.config/novadesk — on Windows and Linux too.
  if (env.NOVADESK_CONFIG_DIR) return env.NOVADESK_CONFIG_DIR;
  const base = env.XDG_CONFIG_HOME || join(home(env), '.config');
  return join(base, 'novadesk');
}

export function claudeDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || join(home(env), '.claude');
}

// hudDir is where Claude Code's HUD keeps its runtime: the status line
// script, envs.json, its providers and its caches. TOKENHUD_HUD_DIR
// overrides it, as QuotaNest's runtime does.
export function hudDir(env = process.env) {
  return env.TOKENHUD_HUD_DIR || join(claudeDir(env), 'hud');
}

// pluginRoot is the directory this package was loaded from, wherever novadesk
// put it (a checkout, or novadesk's own install). State belongs here, not in
// novadesk's config folder, which is novadesk's.
export function pluginRoot() {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

export function packageName() {
  try { return JSON.parse(readFileSync(join(pluginRoot(), 'package.json'), 'utf8')).name || 'novadesk-quota-hud'; }
  catch { return 'novadesk-quota-hud'; }
}

// State must outlive a plugin update: npm and bun replace the whole package
// directory, so .state inside it disappears. It lives in the user's state
// home instead — the plugin's own directory, not novadesk's.
export function stateDir(env = process.env) {
  if (env.QHUD_STATE_DIR) return env.QHUD_STATE_DIR;
  // A test with its own HOME that forgets QHUD_STATE_DIR would write into the
  // real state. Fail loudly instead.
  const real = process.env.HOME || process.env.USERPROFILE;
  if (env.HOME && real && env.HOME !== real && !env.QHUD_ALLOW_REAL_STATE) {
    throw new Error('tests must set QHUD_STATE_DIR when they use a sandbox HOME');
  }
  return join(stateHome(env), 'novadesk-quota-hud');
}

function stateHome(env) {
  // The plugin's own files, not novadesk's, and the same layout everywhere.
  return env.XDG_STATE_HOME || join(home(env), '.local', 'state');
}

// Releases before 0.8.0 kept state in novadesk's config folder; 0.7.0 also
// tried the package directory, which an update erases.
export function legacyStateDirs(env = process.env) {
  return [join(pluginRoot(), '.state'), join(novadeskDir(env), 'quota-hud')];
}

export const legacyStateDir = (env = process.env) => legacyStateDirs(env)[1];

// adoptLegacyState copies an older folder once, file by file: the newer copy
// of each file wins, only real state travels (no pid files, locks or logs),
// and the old folder is removed only when its state.json arrived.
const STATE_FILES = ['state.json', 'export.json', 'readings.json', 'float-window.json'];

export function adoptLegacyState(env = process.env) {
  const target = stateDir(env);
  let adopted = false;
  for (const legacy of legacyStateDirs(env)) {
    if (resolve(legacy) === resolve(target) || !existsSync(join(legacy, 'state.json'))) continue;
    mkdirSync(target, { recursive: true, mode: 0o700 });
    try { chmodSync(target, 0o700); } catch { /* not ours to tighten */ }
    const copied = [];
    for (const name of STATE_FILES) {
      const from = join(legacy, name), to = join(target, name);
      if (!existsSync(from)) continue;
      if (existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs) continue;
      try { cpSync(from, to); copied.push(name); } catch { /* keep going */ }
    }
    const backups = join(legacy, 'backups');
    if (existsSync(backups)) {
      try {
        mkdirSync(join(target, 'backups'), { recursive: true, mode: 0o700 });
        for (const name of readdirSync(backups)) {
          const to = join(target, 'backups', name);
          if (existsSync(to)) continue;
          cpSync(join(backups, name), to);
        }
        copied.push('backups');
      } catch { /* best effort */ }
    }
    if (!existsSync(join(target, 'state.json'))) continue;
    adopted = true;
    // Only remove the old folder once its state actually landed.
    if (copied.length || existsSync(join(target, 'state.json'))) {
      try { rmSync(legacy, { recursive: true, force: true }); } catch { /* left behind */ }
    }
  }
  return adopted;
}

export function stateFile(env = process.env) {
  return join(stateDir(env), 'state.json');
}

// isMac is where the always-on-top window can be drawn: the helper is an
// AppKit panel, built once with the Command Line Tools' clang.
export const isMac = process.platform === 'darwin';

// NovaDesk's interface languages (internal/settings.Langs), without "system".
export const novadeskLanguages = ['en', 'zh', 'zh-TW', 'ja', 'de'];

export function languageForTag(tag) {
  const t = String(tag || '').toLowerCase().replace('_', '-');
  if (t.startsWith('zh-hant') || t.startsWith('zh-tw') || t.startsWith('zh-hk') || t.startsWith('zh-mo')) return 'zh-TW';
  if (t.startsWith('zh')) return 'zh';
  if (t.startsWith('ja')) return 'ja';
  if (t.startsWith('de')) return 'de';
  return 'en';
}

// macOS keeps the interface languages in AppleLanguages (preferred order),
// not in AppleLocale and not in $LANG - a terminal often runs C.UTF-8 while
// the Mac itself is Chinese, which used to make the plugin speak English.
function systemLanguage(env) {
  try {
    const raw = execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 1000 });
    const first = /"([^"]+)"/.exec(raw);
    if (first) return languageForTag(first[1]);
  } catch { /* not a Mac, or no defaults */ }
  try {
    const locale = execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLocale'], { encoding: 'utf8', timeout: 1000 }).trim();
    if (locale) return languageForTag(locale);
  } catch { /* not a Mac */ }
  return languageForTag(env.LC_ALL || env.LANG || '');
}

// The language our pages and the native menu speak: the language NovaDesk is
// set to, and for "system" the Mac's own, resolved the same way.
export function novadeskLanguage(env = process.env) {
  let chosen = '';
  try { chosen = JSON.parse(readFileSync(join(novadeskConfigDir(env), 'settings.json'), 'utf8')).lang || ''; }
  catch { /* no settings yet: follow the Mac */ }
  return novadeskLanguages.includes(chosen) ? chosen : systemLanguage(env);
}
