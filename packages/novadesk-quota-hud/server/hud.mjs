// Only explicit export/removal calls write Claude's HUD or its settings.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeDir, hudDir, stateDir } from './paths.mjs';
import { novadeskPort } from './novadesk.mjs';
export { novadeskPort } from './novadesk.mjs';
import { toHudWindows } from './quotas.mjs';

export const owner = 'quota-hud';
const here = dirname(fileURLToPath(import.meta.url));
const runtimeFiles = ['statusline.mjs', 'ref-usage-provider.mjs', 'source-readers.mjs', 'hud-runtime.mjs'];
const wrapperName = '.novadesk-statusline.mjs';
const wrapperState = '.novadesk-statusline.json';
const usesWrapper = (mode) => mode === 'statusline' || mode === 'replace';
const sharedModule = '.novadesk-quotas.mjs';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const validSlug = (value) => typeof value === 'string' && /^mqp-[a-zA-Z0-9._-]+$/.test(value);
const owned = (slug, entry) => validSlug(slug) && entry?.managedBy === owner;
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const problem = (code, message) => Object.assign(new Error(message), { code });
const collision = (name) => problem('hud-collision', `HUD 名称或文件已被占用：${name}。请检查现有配置，或选择「状态栏」模式。`);
const folders = (env) => ({ claude: resolve(claudeDir(env)), hud: resolve(hudDir(env)), state: resolve(stateDir(env)) });

function identity(account) {
  return { provider: account.provider, kind: account.kind, user: account.user || '', name: account.name || '', from: account.from || '' };
}

export function entryFor(account, dirs) {
  const slug = account.slug;
  return {
    schemaVersion: 2, managedBy: owner, label: account.label,
    buckets: { five_hour: '5h', seven_day: '周', monthly: '月' },
    source: 'cache', cache: join(dirs.hud, `.${slug}-hud-cache.json`),
    fetch: join(dirs.hud, 'providers', slug, 'fetch.sh'),
    credential: { keyFile: join(dirs.hud, `.${slug}-hud-auth.json`) },
    query: { quotaMode: 'script', url: '', quotaAuthModes: ['apikey'] },
    novadesk: identity(account),
  };
}

function parseObject(bytes, path) {
  try {
    const value = JSON.parse(bytes.toString());
    if (object(value)) return value;
  } catch { /* report the offending file without printing its contents */ }
  throw problem('invalid-json', `${path} 不是有效的 JSON 对象，请修复后再写入。`);
}

function fileState(path) {
  const stat = fs.lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw problem('invalid-file', `${path} 不是常规文件。`);
  return { bytes: fs.readFileSync(path), mode: stat.mode & 0o777 };
}

const same = (left, right) => left === right || (!!left && !!right && left.mode === right.mode && left.bytes.equals(right.bytes));

// Snapshot original bytes and permissions while planning. All mutations, including
// removal and backups, share one rollback journal. Never recursively delete a directory.
class FileTransaction {
  before = new Map();
  changes = new Map();
  created = [];
  emptyDirs = new Set();
  directories = new Map();

  directory(path) {
    const id = directoryId(path);
    if (this.directories.has(path) && this.directories.get(path) !== id) throw problem('hud-changed', `${path} 已更改，请重试。`);
    this.directories.set(path, id);
    return id !== null;
  }

  verifyParents(path) {
    for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
      if (this.directories.has(dir)) this.directory(dir);
    }
  }

  inspect(path) {
    if (!this.before.has(path)) this.before.set(path, fileState(path));
    return this.before.get(path);
  }

  read(path) {
    const file = this.inspect(path);
    return file ? parseObject(file.bytes, path) : {};
  }

  set(path, bytes, mode) {
    const before = this.inspect(path);
    const after = bytes === null ? null : { bytes: Buffer.from(bytes), mode: mode ?? before?.mode ?? 0o644 };
    if (!same(before, after)) this.changes.set(path, after);
  }

  mkdir(path) {
    if (fs.existsSync(path)) return;
    this.mkdir(dirname(path));
    try {
      fs.mkdirSync(path, { mode: 0o700 });
      this.created.push(path);
      this.directories.set(path, directoryId(path));
    } catch (error) { if (error.code !== 'EEXIST' || !this.directory(path)) throw error; }
  }

  replace(path, file) {
    if (!file) { fs.unlinkSync(path); return; }
    this.mkdir(dirname(path));
    const tmp = `${path}.tmp-${randomUUID()}`;
    fs.writeFileSync(tmp, '', { flag: 'wx', mode: 0o600 });
    try {
      fs.writeFileSync(tmp, file.bytes);
      fs.chmodSync(tmp, file.mode);
      fs.renameSync(tmp, path);
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  commit(dirs) {
    if (!this.changes.size) return;
    const applied = [];
    const removedDirs = [];
    let release;
    try {
      for (const dir of this.directories.keys()) this.directory(dir);
      this.mkdir(dirs.state);
      release = claimExport(dirs.state);
      for (const [path, before] of this.before) {
        this.verifyParents(path);
        if (!same(fileState(path), before)) throw problem('hud-changed', `${path} 已更改，请重试。`);
      }
      // Publish the changed configuration before unlinking assets from old entries.
      const ordered = [...this.changes].sort(([, a], [, b]) => Number(a === null) - Number(b === null));
      for (const [path, after] of ordered) {
        this.verifyParents(path);
        if (!same(fileState(path), this.before.get(path))) throw problem('hud-changed', `${path} 已更改，请重试。`);
        this.replace(path, after);
        applied.push(path);
      }
      for (const path of this.emptyDirs) {
        this.verifyParents(path);
        if (!this.directory(path)) continue;
        const mode = fs.statSync(path).mode & 0o777;
        if (tryEmptyDirectory(path)) removedDirs.push({ path, mode });
      }
    } catch (error) {
      const failed = [];
      for (const { path, mode } of removedDirs.reverse()) {
        try {
          this.verifyParents(path);
          fs.mkdirSync(path, { mode });
          this.directories.set(path, directoryId(path));
        } catch { failed.push(path); }
      }
      for (const path of applied.reverse()) {
        try {
          this.verifyParents(path);
          if (!same(fileState(path), this.changes.get(path))) throw new Error('changed during rollback');
          this.replace(path, this.before.get(path));
        } catch { failed.push(path); }
      }
      if (failed.length) throw problem('rollback-failed', `${error.message}；未能恢复 ${failed.join(', ')}`);
      throw error;
    } finally {
      if (release && this.directory(dirs.state)) release();
      for (const path of this.created.reverse()) {
        this.verifyParents(path);
        if (this.directory(path)) tryEmptyDirectory(path);
      }
    }
  }
}

// Unique claim names let another exporter reap a confirmed dead process without
// ever unlinking a successor's lock. Live contenders withdraw and can retry.
function claimExport(directory) {
  const name = `.export-${process.pid}-${randomUUID()}.claim`;
  const path = join(directory, name);
  const release = () => fs.unlinkSync(path);
  fs.writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
  try {
    for (const other of fs.readdirSync(directory)) {
      const pid = /^\.export-([1-9]\d*)-[\da-f-]{36}\.claim$/.exec(other)?.[1];
      if (!pid || other === name) continue;
      try { process.kill(Number(pid), 0); }
      catch (error) {
        if (error.code !== 'ESRCH') throw error;
        fs.rmSync(join(directory, other), { force: true });
        continue;
      }
      throw problem('export-busy', '另一次 HUD 导出正在进行，请重试。');
    }
  } catch (error) { release(); throw error; }
  return release;
}

function tryEmptyDirectory(path) {
  try { fs.rmdirSync(path); return true; } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    return false;
  }
}

function directoryId(path) {
  const stat = fs.lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw problem('invalid-directory', `${path} 不是常规目录。`);
  return stat ? `${stat.dev}.${stat.ino}` : null;
}

function configuration(tx, dirs) {
  for (const dir of Object.values(dirs)) tx.directory(dir);
  const settings = tx.read(join(dirs.claude, 'settings.json'));
  const envs = tx.read(join(dirs.hud, 'envs.json'));
  let record = tx.read(join(dirs.state, 'export.json'));
  // A plugin update used to erase this record while Claude kept running our
  // wrapper. The wrapper's own state still knows the original command and the
  // exported accounts, so recover from it instead of reporting "not applied".
  if (!record.mode && String(settings.statusLine?.command || '').includes(wrapperName)) {
    const state = tx.read(join(dirs.hud, wrapperState));
    if (usesWrapper(state.mode) && Array.isArray(state.accounts)) {
      record = {
        ...record,
        mode: state.mode,
        slugs: state.accounts.map(a => a.slug).filter(validSlug),
        previousStatusline: typeof state.previous === 'string' && state.previous.trim()
          ? { type: 'command', command: state.previous.trim() } : null,
        recovered: true,
      };
    }
  }
  for (const field of ['env', 'statusLine']) {
    if (field in settings && !object(settings[field])) throw problem('invalid-settings', `Claude settings.json 的 ${field} 必须是对象。`);
  }
  for (const field of ['ACCOUNT_ENVS', 'ACCOUNT_ENV']) {
    if (settings.env && field in settings.env && typeof settings.env[field] !== 'string') throw problem('invalid-settings', `Claude settings.json 的 ${field} 必须是字符串。`);
  }
  if (record.slugs !== undefined && (!Array.isArray(record.slugs) || !record.slugs.every(validSlug))) throw problem('invalid-record', 'export.json 中的账号列表无效。');
  const list = record.accountList, hookup = record.hookup;
  if ((record.previousStatusline != null && !object(record.previousStatusline)) ||
      (usesWrapper(record.mode) && !Object.hasOwn(record, 'previousStatusline')) ||
      (hookup != null && (!object(hookup.installed) || (hookup.previous != null && !object(hookup.previous)))) ||
      (list != null && (typeof list.written !== 'string' || (list.original !== null && typeof list.original !== 'string'))) ||
      (record.files != null && !object(record.files))) throw problem('invalid-record', 'export.json 中的导出记录无效，请检查备份。');
  return { settings, envs, record };
}

function shellQuote(s) {
  if (/^[a-zA-Z0-9_@%+=:,./-]+$/.test(s)) return s;
  return '"' + s.replace(/(["\\$`])/g, '\\$1') + '"';
}
const nodeCommand = (path) => `node ${shellQuote(path)}`;

// Recognize direct node invocations only. Do not execute arbitrary settings commands
// during preflight, or accept another file with the same basename.
function callsRuntime(command, dirs, environment) {
  if (typeof command !== 'string') return false;
  const match = /^(node|(?:\/[a-zA-Z0-9_.+-]+)+\/node)[ \t]+(.+)$/.exec(command.trim());
  if (!match) return false;
  if (match[1] !== 'node') {
    try { fs.accessSync(match[1], fs.constants.X_OK); if (!fs.statSync(match[1]).isFile()) return false; }
    catch { return false; }
  }
  const argument = match[2];
  const path = join(dirs.hud, 'statusline.mjs');
  const quoted = '"' + path.replace(/(["\\$`])/g, '\\$1') + '"';
  if (argument === shellQuote(path) || argument === quoted || (!path.includes("'") && argument === `'${path}'`)) return true;
  const home = environment.HOME;
  const claude = environment.CLAUDE_CONFIG_DIR;
  const hud = environment.TOKENHUD_HUD_DIR;
  const suffix = '/hud/statusline.mjs';
  const homeSuffix = '/.claude' + suffix;
  if (home && argument === '~' + homeSuffix && resolve(home + homeSuffix) === path) return true;
  const prefixes = [
    ['$HOME', home, homeSuffix], ['${HOME}', home, homeSuffix],
    ['$CLAUDE_CONFIG_DIR', claude, suffix], ['${CLAUDE_CONFIG_DIR}', claude, suffix],
    ['${CLAUDE_CONFIG_DIR:-$HOME/.claude}', claude || (home && join(home, '.claude')), suffix],
    ['$TOKENHUD_HUD_DIR', hud, '/statusline.mjs'], ['${TOKENHUD_HUD_DIR}', hud, '/statusline.mjs'],
  ];
  return prefixes.some(([prefix, value, tail]) => {
    if (typeof value !== 'string' || !value || resolve(value + tail) !== path) return false;
    const raw = prefix + tail;
    return argument === `"${raw}"` || argument === `"${prefix}"${tail}` ||
      (argument === raw && !/[\s*?\[\]]/.test(value));
  });
}

function runtimeInfo(dirs, settings, line, env) {
  const missing = runtimeFiles.filter((name) => {
    try { const path = join(dirs.hud, name); fs.accessSync(path, fs.constants.R_OK); return !fs.statSync(path).isFile(); }
    catch { return true; }
  });
  let issue = '';
  let code = 'incompatible-statusline';
  if (missing.length) {
    code = 'no-hud';
    issue = `没有找到 Claude Code HUD 的完整运行时：${dirs.hud} 缺少 ${missing.join(', ')}。`;
  } else if (['TOKENHUD_HUD_DIR', 'CLAUDE_CONFIG_DIR'].some((key) => settings.env?.[key] && resolve(String(settings.env[key])) !== dirs[key === 'CLAUDE_CONFIG_DIR' ? 'claude' : 'hud'])) {
    issue = 'Claude settings.json 的运行时目录与当前 HUD 目录不一致。';
  } else if ((line?.type && line.type !== 'command') || (line && 'command' in line && !callsRuntime(line.command, dirs, { ...env, ...settings.env }))) {
    issue = '当前 Claude statusLine 命令未接入这个 token-hud 运行时。';
  }
  return { installed: !missing.length, entryCompatible: !issue, entryIssue: issue ? `${issue}请选择「状态栏」模式以保留现有命令并追加额度。` : '', code };
}

function list(settings) {
  return (settings.env?.ACCOUNT_ENVS ?? settings.env?.ACCOUNT_ENV ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function wrapperActive(dirs, settings, record) {
  return usesWrapper(record.mode) && settings.statusLine?.type === 'command' && settings.statusLine.command === nodeCommand(join(dirs.hud, wrapperName));
}

// Keep changes a user made to unrelated fields while our command was active.
function restoreLine(current, installed, previous) {
  const restored = new Map(Object.entries(previous || {}));
  for (const key of new Set([...Object.keys(current), ...Object.keys(installed)])) {
    if (JSON.stringify(current[key]) === JSON.stringify(installed[key])) continue;
    if (Object.hasOwn(current, key)) restored.set(key, current[key]);
    else restored.delete(key);
  }
  return previous || restored.size ? Object.fromEntries(restored) : null;
}

export function hudStatus({ env = process.env } = {}) {
  const dirs = folders(env);
  try {
    const { envs, settings, record } = configuration(new FileTransaction(), dirs);
    const entries = Object.keys(envs).filter((slug) => owned(slug, envs[slug])).sort();
    const accountEnvs = list(settings);
    const wrapped = wrapperActive(dirs, settings, record);
    const line = wrapped ? record.previousStatusline : settings.statusLine;
    const runtime = runtimeInfo(dirs, settings, line, env);
    const hookup = record.hookup;
    const original = hookup && line?.type === hookup.installed.type && line?.command === hookup.installed.command ? hookup.previous : line;
    const selected = wrapped ? record.slugs || [] : accountEnvs.filter((slug) => entries.includes(slug));
    return { ...runtime, hasExistingStatusline: Boolean(original?.command), dir: dirs.hud, entries, accountEnvs, selected, mode: wrapped ? record.mode : selected.length ? 'hud' : 'off',
      exportedAt: record.at ?? null, labels: record.labels || {}, statusline: settings.statusLine?.command || '' };
  } catch (e) {
    return { installed: runtimeInfo(dirs, {}, null).installed, dir: dirs.hud, entries: [], accountEnvs: [], selected: [], mode: 'off', exportedAt: null, labels: {}, statusline: '', entryCompatible: false, entryIssue: e.message, error: e.message };
  }
}

export function freeLabel(label, taken) {
  if (!taken.has(label)) return label;
  const marked = `${label} ·novadesk`;
  let candidate = marked;
  for (let i = 2; taken.has(candidate); i++) candidate = `${marked} ${i}`;
  return candidate;
}

const fetchShell = '#!/bin/sh\n' +
  '# novadesk-quota-hud: this account\'s last reading, asked of the local novadesk.\n' +
  'dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\n' +
  'node=${TOKENHUD_NODE:-node}\n' +
  'exec "$node" "$dir/fetch.mjs"\n';

function assetsFor(account) {
  const base = join('providers', account.slug);
  return [
    [join(base, 'fetch.sh'), Buffer.from(fetchShell), 0o755],
    [join(base, 'fetch.mjs'), fs.readFileSync(join(here, 'hud-fetch.mjs')), 0o644],
    [join(base, sharedModule), fs.readFileSync(join(here, 'quotas.mjs')), 0o644],
    [join(base, 'account.json'), json({ slug: account.slug, ...identity(account), label: account.label }), 0o600],
    [`.${account.slug}-hud-auth.json`, json({ key: `novadesk-${account.slug}` }), 0o600],
  ];
}

function wrapperAssets(accounts, previousCommand, env, mode) {
  return [
    [wrapperName, fs.readFileSync(join(here, 'hud-statusline.mjs')), 0o644],
    [sharedModule, fs.readFileSync(join(here, 'quotas.mjs')), 0o644],
    [wrapperState, json({ mode, previous: previousCommand, port: novadeskPort(env), accounts: accounts.map((a) => ({
      slug: a.slug, label: a.label, ...identity(a),
      snapshot: { windows: a.windows, readAt: a.readAt, error: a.error, freshness: a.freshness },
    })) }), 0o600],
  ];
}

// Older exports predate content hashes. Their generated files have recognizable
// signatures. A bare mqp- name supplies no evidence of file or entry ownership.
function legacyAsset(name, file, slug) {
  const text = file.bytes.toString();
  if (name === 'fetch.sh') return text === fetchShell;
  if (name === 'fetch.mjs') return text.startsWith('#!/usr/bin/env node\n// The adapter Claude Code\'s HUD runs for one novadesk account:');
  if (name === wrapperName) return text.startsWith('#!/usr/bin/env node') && text.includes('Claude Code supplies its session JSON');
  if (name === sharedModule) return text.includes('readingsCacheName') && text.includes('quotaConfigDir');
  if (name === wrapperState) return Array.isArray(parseObject(file.bytes, name).accounts);
  if (name === 'account.json') return parseObject(file.bytes, name).slug === slug;
  if (name === `.${slug}-hud-auth.json`) return parseObject(file.bytes, name).key === `novadesk-${slug}`;
  return false;
}

function updateAccountList(settings, existing, entries, record) {
  const before = record.accountList;
  const legacySlugs = record.mode === 'hud' ? record.slugs || [] : [];
  const removable = new Set([...Object.keys(existing).filter((slug) => owned(slug, existing[slug])), ...legacySlugs.filter((slug) => !(slug in existing))]);
  if (before && before.written === settings.env?.ACCOUNT_ENVS && legacySlugs.every((slug) => removable.has(slug))) {
    if (before.original === null) delete settings.env.ACCOUNT_ENVS;
    else settings.env.ACCOUNT_ENVS = before.original;
    if (!before.hadEnv && !Object.keys(settings.env).length) delete settings.env;
  }
  const current = list(settings);
  const foreign = current.filter((slug) => !removable.has(slug));
  if (!entries.length && current.length === foreign.length) return null;
  const prior = { original: settings.env?.ACCOUNT_ENVS ?? null, hadEnv: Boolean(settings.env) };
  const written = [...foreign, ...entries.map((a) => a.slug)].join(',');
  settings.env = { ...settings.env, ACCOUNT_ENVS: written };
  // If a user edited their list since export, preserve its foreign members on removal.
  if (foreign.length !== current.length) prior.original = foreign.join(',');
  return entries.length ? { ...prior, written } : null;
}

export function exportHud({ accounts = [], mode = 'hud', env = process.env, now = Date.now() } = {}) {
  return changeHud({ accounts, mode, env, now, dirs: folders(env) });
}

export function removeHud({ env = process.env, dirs = folders(env) } = {}) {
  return changeHud({ accounts: [], mode: 'off', env, now: Date.now(), dirs });
}

function changeHud({ accounts, mode, env, now, dirs }) {
  const wrap = usesWrapper(mode);
  if (!wrap && mode !== 'hud' && mode !== 'off') throw problem('invalid-mode', '未知的 HUD 写入模式。');
  const tx = new FileTransaction();
  const { envs, settings, record } = configuration(tx, dirs);
  const originalSettings = JSON.stringify(settings);
  const originalEnvs = JSON.stringify(envs);
  const existing = { ...envs };
  const wrapper = nodeCommand(join(dirs.hud, wrapperName));
  const wasWrapped = wrapperActive(dirs, settings, record);
  // Releases before the file manifest wrote only type and command to the wrapper.
  const installedWrapper = { ...(record.files ? record.previousStatusline : {}), type: 'command', command: wrapper };
  let line = wasWrapped ? restoreLine(settings.statusLine, installedWrapper, record.previousStatusline) : settings.statusLine;
  let hookup = record.hookup || null;
  if (mode === 'hud') {
    const runtime = runtimeInfo(dirs, settings, line, env);
    if (!runtime.entryCompatible) throw problem(runtime.code, runtime.entryIssue);
  }
  if (hookup && (line?.type !== hookup.installed.type || line?.command !== hookup.installed.command)) hookup = null;
  if (mode === 'off' && hookup) { line = restoreLine(line, hookup.installed, hookup.previous); hookup = null; }
  const wrapperPath = join(dirs.hud, wrapperName);
  if (wrap && String(line?.command || '').includes(wrapperPath)) throw collision(wrapperPath);
  if (wrap && line && ((line.type && line.type !== 'command') || ('command' in line && typeof line.command !== 'string'))) throw problem('invalid-settings', '现有 Claude statusLine 不是可包装的命令。');

  const selected = mode === 'off' ? [] : accounts.map(a => ({ ...a, windows: toHudWindows(a) }));
  const entries = mode === 'hud' ? selected : [];
  const seen = new Set();
  for (const a of selected) {
    if (!validSlug(a.slug) || seen.has(a.slug)) throw problem('invalid-account', `无效或重复的账号标识：${a.slug}`);
    seen.add(a.slug);
    if (a.windows.length === 0) {
      throw problem('unsupported-account', `${a.label} 没有可换算为已用百分比的额度周期。`);
    }
  }
  const foreign = Object.entries(envs).filter(([slug, entry]) => !owned(slug, entry));
  const protectedPaths = new Set(foreign.flatMap(([, e]) => [e?.cache, e?.fetch, e?.credential?.keyFile]).filter((p) => typeof p === 'string').map((p) => resolve(p)));
  const taken = new Set(foreign.map(([, entry]) => entry?.label).filter(Boolean));
  const accountEnvs = list(settings);
  // A user may have removed the entry by hand. A prior explicit export can still
  // identify its generated files; an entry that has been taken over always wins.
  const oldSlugs = new Set(Object.keys(envs).filter((slug) => owned(slug, envs[slug])));
  if (record.mode === 'hud') for (const slug of record.slugs || []) if (!(slug in envs)) oldSlugs.add(slug);
  for (const a of entries) {
    if (!oldSlugs.has(a.slug) && (a.slug in envs || accountEnvs.includes(a.slug))) throw collision(a.slug);
    if (envs[a.slug]?.novadesk && digestOf(identity(envs[a.slug].novadesk)) !== digestOf(identity(a))) throw collision(a.slug);
    a.label = freeLabel(a.label || a.name || a.slug, taken);
    taken.add(a.label);
  }
  const accountList = updateAccountList(settings, existing, entries, record);
  const files = {};
  function asset(relative, bytes, modeBits, legacy, slug) {
    const path = join(dirs.hud, relative);
    if (protectedPaths.has(path)) throw collision(path);
    const previous = tx.inspect(path);
    if (previous) {
      const digest = record.files?.[relative];
      // The wrapper is ours while Claude still runs it: an update may rewrite
      // it even when this release's template differs from the recorded bytes.
      const ours = wasWrapped && relative === wrapperName
        && previous.bytes.subarray(0, 32).toString().startsWith('#!/usr/bin/env node')
        && previous.bytes.includes('.novadesk-quotas.mjs');
      if (!ours && !(digest ? hash(previous.bytes) === digest : legacy && legacyAsset(basename(path), previous, slug))) throw collision(path);
    }
    tx.set(path, bytes, modeBits);
    if (bytes !== null) files[relative] = hash(bytes);
  }

  const removal = [...oldSlugs].filter((slug) => !entries.some((a) => a.slug === slug));
  if (entries.length || removal.length) tx.directory(join(dirs.hud, 'providers'));
  for (const slug of removal) {
    const base = join('providers', slug);
    const dir = join(dirs.hud, base);
    tx.directory(dir);
    for (const name of ['fetch.sh', 'fetch.mjs', 'account.json', sharedModule]) asset(join(base, name), null, undefined, true, slug);
    asset(`.${slug}-hud-auth.json`, null, undefined, true, slug);
    const cachePath = join(dirs.hud, `.${slug}-hud-cache.json`);
    const cache = tx.inspect(cachePath);
    // The worker binds caches to the exact entry revision and keeps its .lock directory stable.
    if (cache && envs[slug] && !protectedPaths.has(cachePath) && parseObject(cache.bytes, cachePath).configuration === digestOf(envs[slug])) tx.set(cachePath, null);
    tx.emptyDirs.add(dir);
    delete envs[slug];
  }
  for (const a of entries) {
    const legacy = oldSlugs.has(a.slug);
    const dir = join(dirs.hud, 'providers', a.slug);
    const cache = join(dirs.hud, `.${a.slug}-hud-cache.json`);
    if ((tx.directory(dir) && !legacy) || protectedPaths.has(cache) || (!legacy && tx.inspect(cache))) throw collision(a.slug);
    for (const [name, bytes, bits] of assetsFor(a)) asset(name, bytes, bits, legacy, a.slug);
    envs[a.slug] = entryFor(a, dirs);
  }
  const envsPath = join(dirs.hud, 'envs.json');
  const createdEnvs = record.createdEnvs === true || (!tx.inspect(envsPath) && entries.length > 0);
  if (JSON.stringify(envs) !== originalEnvs) tx.set(envsPath, createdEnvs && !Object.keys(envs).length ? null : json(envs), 0o600);

  let previousStatusline = null;
  // Both wrapper modes preserve the original HUD; replace only changes its quota section.
  const legacyWrapper = usesWrapper(record.mode) && !record.files;
  if (wrap) {
    previousStatusline = line ?? null;
    const previousCommand = line?.command || '';
    for (const [name, bytes, bits] of wrapperAssets(selected, previousCommand, env, mode)) asset(name, bytes, bits, legacyWrapper);
    settings.statusLine = { ...line, type: 'command', command: wrapper };
  } else {
    if (wasWrapped || record.hookup) {
      if (line == null) delete settings.statusLine;
      else settings.statusLine = line;
    }
    if (mode === 'hud' && (!line?.command || !line.type)) {
      const installed = { ...line, type: 'command', command: line?.command || nodeCommand(join(dirs.hud, 'statusline.mjs')) };
      hookup = { previous: line ?? null, installed };
      settings.statusLine = installed;
    }
    if (usesWrapper(record.mode) && !String(settings.statusLine?.command || '').includes(wrapperPath)) {
      for (const name of [wrapperState, wrapperName, sharedModule]) asset(name, null, undefined, legacyWrapper);
    }
  }
  const settingsPath = join(dirs.claude, 'settings.json');
  const createdSettings = record.createdSettings === true || !tx.inspect(settingsPath);
  if (JSON.stringify(settings) !== originalSettings) {
    const bytes = createdSettings && !Object.keys(settings).length ? null : json(settings);
    tx.set(settingsPath, bytes, tx.inspect(settingsPath)?.mode ?? 0o600);
  }
  const written = selected.map(({ slug, label }) => ({ slug, label }));
  const recordPath = join(dirs.state, 'export.json');
  if (mode !== 'off' || tx.changes.size || (record.mode && record.mode !== 'off')) {
    const labels = Object.fromEntries(written.map((a) => [a.slug, a.label]));
    tx.set(recordPath, json({ ...record, at: now, mode, slugs: written.map((a) => a.slug), labels, files, accountList, previousStatusline, hookup,
      createdSettings: mode !== 'off' && createdSettings, createdEnvs: mode === 'hud' && createdEnvs }), 0o600);
  }
  const backups = join(dirs.state, 'backups');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID();
  for (const path of [settingsPath, join(dirs.hud, 'envs.json')]) {
    const previous = tx.inspect(path);
    if (previous && tx.changes.has(path)) {
      tx.directory(backups);
      tx.set(join(backups, `${stamp}-${basename(path)}`), previous.bytes, 0o600);
    }
  }
  tx.commit(dirs);
  trimBackups(backups);
  return { ok: true, mode, hud: dirs.hud, written, entries: Object.keys(envs).filter((slug) => owned(slug, envs[slug])).length, accountEnvs: list(settings), statusline: settings.statusLine?.command || '' };
}

function trimBackups(path) {
  try {
    if (!directoryId(path)) return;
    const files = fs.readdirSync(path).filter((f) => /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[\da-f-]{36})?-(?:settings|envs)\.json$/.test(f)).sort();
    for (const name of files.slice(0, -20)) fs.unlinkSync(join(path, name));
  } catch { /* retention is best effort, committed backups stay usable */ }
}

export function digestOf(entry) {
  const canonical = (v) => Array.isArray(v) ? v.map(canonical)
    : object(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;
  return hash(JSON.stringify(canonical(entry)));
}
