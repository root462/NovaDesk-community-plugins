import { randomUUID } from 'node:crypto';
import { colorAssets, ensureIconColors } from './icon-colors.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { archive, activity, advisorRelations, ledgerFingerprint, providerCatalog, supportedWindow, trace } from '../projection.mjs';
import { appearanceFile, appearanceHelp, getAppearance, listAppearance, saveAppearance } from './appearance.mjs';
import { backupLimit, createBackup, loadBackup, restoreBackup } from './backup.mjs';
import { builtin, displayDefaults, exactFields, findVersion, hash, mergeFields, roles, scopes, validateDisplay } from './data.mjs';
import { applyIcons, commonIcons, prepareIcons, readLimited, removeIcon, renameIcon, setBinding } from './icons.mjs';
import { hostCalendar } from './host-calendar.mjs';

const string = { type: 'string' }, number = { type: 'integer', minimum: 1 };
const object = { type: 'object' }, boolean = { type: 'boolean' };
const scopeArg = { type: 'string', enum: scopes }, roleArg = { type: 'string', enum: roles };
const pick = values => ({ type: 'string', enum: values });
const dry = { dry_run: boolean };
const windowArg = { window: string };
const scopesOf = scope => {
  if (!scopes.includes(scope)) throw Error('请指定 embedded 或 standalone。');
  return scope;
};
const windowOf = (window = 'last:24h') => {
  if (!supportedWindow.test(window)) throw Error('时间范围无法识别。');
  return window;
};
const lower = value => String(value || '').trim().toLowerCase();
const groupOf = value => ({ 'claude-code': 'claude', 'api': 'shared', '共用入口': 'shared' })[lower(value)] || lower(value) || 'unknown';
const projectRequest = ({ id, at, agent, provider, providerName, model, served, ms, ttft, status, source }) =>
  ({ requestId: id, at, agent, provider, providerName, model, served, ms, ttft, status, source });

export function saveExport(storage, name, extension, content) {
  const bytes = Buffer.from(content), dir = join(storage.folder, 'exports');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sha256 = hash(bytes), file = join(dir, `${name}-${sha256.slice(0, 16)}.${extension}`);
  try { writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST' || hash(readLimited(file, backupLimit)) !== sha256) throw error; }
  return { file, sha256, bytes: bytes.length };
}

export function createToolController({ storage, directory, gateway }) {
  const readCalendar = hostCalendar(directory);
  const json = async (path, signal) => {
    const timeout = signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);
    const response = await fetch(new URL(path, gateway), { signal: timeout, redirect: 'error' });
    if (!response.ok) throw Error(`NovaDesk 数据暂不可读（HTTP ${response.status}）。`);
    return response.json();
  };
  const ledger = (window, limit, offset, signal, route) => json(`/v1/novadesk/usage/requests?${new URLSearchParams({ period: window, via: 'through', computer: 'this', limit, offset, ...(route && { route }) })}`, signal);
  async function routeRows(period, route, signal) {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const page = await ledger(period, 500, offset, signal, route);
      for (const row of page.rows || []) if (row.route_id === route) rows.push(row);
      if (!page.rows?.length || offset + 500 >= page.total) return rows;
    }
  }
  async function precedingOccurrences(period, offset, page, previousRow, separate, signal) {
    const counts = new Map(), stamp = page[0]?.t;
    if (!previousRow || previousRow.t !== stamp) return counts;
    for (const row of page) {
      if (row.t !== stamp) break;
      if (!row.handed_on && (!row.route_id || separate.has(row))) counts.set(ledgerFingerprint(row), 0);
    }
    function increment(row) {
      if (row.handed_on) return;
      const key = ledgerFingerprint(row);
      if (counts.has(key)) counts.set(key, counts.get(key) + 1);
    }
    if (!counts.size) return counts;
    increment(previousRow);
    offset--;
    // Only a timestamp split by the cursor can contain earlier copies of
    // the same row. Read the shared boundary once for all IDs on this page.
    while (counts.size && offset > 0) {
      const limit = Math.min(500, offset);
      offset -= limit;
      const previous = await ledger(period, limit, offset, signal);
      for (let i = (previous.rows?.length || 0) - 1; i >= 0; i--) {
        const row = previous.rows[i];
        if (row.t !== stamp) return counts;
        increment(row);
      }
    }
    return counts;
  }
  const routeSnapshot = signal => json('/v1/novadesk/route-events/snapshot', signal);
  async function nodes(signal) {
    const [configured, accounts, active, recent] = await Promise.allSettled([
      Bun.file(join(directory, 'providers.json')).json(), json('/v1/novadesk/accounts', signal), routeSnapshot(signal), ledger('all', 500, 0, signal),
    ]);
    const catalog = providerCatalog(configured.value, accounts.value);
    const agent = new Map(commonIcons('agent').filter(row => row.group === 'agent' || ['shared','unknown'].includes(row.id)).map(row =>
      [row.id, { role: 'agent', nodeId: row.id, name: row.name, status: 'unobserved' }]));
    const provider = new Map(catalog.providers.map(row => [row.id, { role: 'provider', nodeId: row.id, name: row.name, status: row.enabled === null ? 'unknown' : row.enabled ? 'enabled' : 'disabled' }]));
    for (const row of [...(active.value?.routes || []), ...(recent.value?.rows || [])]) {
      const agentId = groupOf(row.agent), providerId = lower(row.provider);
      agent.set(agentId, { role: 'agent', nodeId: agentId, name: agent.get(agentId)?.name || row.agent || '来源未识别', status: 'observed' });
      if (providerId && !provider.has(providerId)) provider.set(providerId, { role: 'provider', nodeId: providerId, name: row.providerName || row.provider, status: 'unknown' });
    }
    return { complete: catalog.complete, nodes: [...agent.values(), ...provider.values()] };
  }
  const snapshot = () => storage.read();
  const edit = (args, op) => storage.update(args.generation, op, args.dry_run === true);
  const definitions = {};
  function define(name, description, properties, required, execute) {
    definitions[name] = { description, args: { type: 'object', properties, required, additionalProperties: false }, execute };
  }
  define('nodes_list', '列出 Agent 和 NovaDesk 供应商的稳定节点 ID。', { role: roleArg }, [], async ({ role }, ctx) => {
    const result = await nodes(ctx.abort);
    return { ...result, nodes: result.nodes.filter(row => !role || row.role === role) };
  });
  define('icons_list', '列出通用和个人图库图标。', { role: roleArg, source: pick(['common','custom']) }, [], async ({ role, source }) => {
    if (source !== 'common') await ensureIconColors(storage);
    const state = snapshot();
    const result = [];
    for (const kind of role ? [role] : roles) {
      if (source !== 'custom') result.push(...commonIcons(kind).map(row => ({ role: kind, iconId: row.key, name: row.name, source: 'common', mainColor: row.mainColor })));
      if (source !== 'common') result.push(...state.iconLibrary.filter(row => row.role === kind).map(row => ({ role: kind, iconId: row.id, name: row.name, source: 'custom', aliases: row.aliases, mainColor: row.mainColor })));
    }
    return result.map(row => ({ ...row, bindings: state.bindings.filter(b => b.role === row.role && b.iconId === (row.source === 'custom' ? `local:${row.iconId}` : row.iconId)).length }));
  });
  define('bindings_list', '读取显式节点绑定与独立颜色。', { role: roleArg, node_id: string }, [], ({ role, node_id: id }) =>
    snapshot().bindings.filter(row => (!role || row.role === role) && (!id || row.nodeId === id)));
  define('icons_apply', '预检或导入 Vane 图标清单及节点绑定。', { manifest: object, file: string, overwrite: boolean, ...dry }, [], async (args, ctx) => {
    const input = prepareIcons(args);
    await colorAssets(storage, input.assets);
    const directory = input.bindings.length ? (await nodes(ctx.abort)).nodes : [];
    return edit(args, (state, addBlob) => applyIcons(state, addBlob, input, new Set(directory.map(row => `${row.role}:${row.nodeId}`)), args.overwrite === true));
  });
  define('icon_rename', '重命名个人图标。', { role: roleArg, icon_id: string, name: string }, ['role','icon_id','name'], args => edit(args, state => renameIcon(state, args)));
  define('icon_remove', '删除个人图标。被绑定时先返回受影响节点。', { role: roleArg, icon_id: string, unbind: boolean }, ['role','icon_id'], args => edit(args, state => removeIcon(state, args)));
  define('binding_set', '保存图标、HTTPS 地址或独立颜色，也可还原节点默认图。', { role: roleArg, node_id: string, patch: object, ...dry }, ['role','node_id','patch'], args => edit(args, state => setBinding(state, args.role, args.node_id, args.patch)));
  define('activity_get', '读取当前并发请求和光点方向。', {}, [], async (_args, ctx) => {
    const result = await routeSnapshot(ctx.abort);
    const routes = (result.routes || []).map(activity).map(row => ({ ...row,
      direction: row.phase === 'responding' ? 'returning' : ['started','attempt'].includes(row.phase) ? 'outbound' : null }));
    return { cursor: result.cursor, concurrent: routes.filter(row => !['done','dropped'].includes(row.phase)).length, routes };
  });
  define('summary_get', '读取时段指标及首内容 P50。', windowArg, [], async ({ window }, ctx) => {
    const period = windowOf(window);
    const [initial, calendar] = await Promise.all([ledger(period, 500, 0, ctx.abort), readCalendar()]);
    const total = initial.total || initial.rows?.length || 0, result = archive(Math.ceil(total / 500));
    initial.rows?.forEach(result.add);
    for (let offset = 500; offset < total; offset += 500) {
      const page = await ledger(period, 500, offset, ctx.abort);
      if (page.total !== initial.total) throw Error('时段正在刷新，请重试。');
      page.rows?.forEach(result.add);
    }
    if (total > 500) {
      const latest = await ledger(period, 1, 0, ctx.abort);
      if (latest.total !== initial.total || latest.rows?.[0]?.t !== initial.rows?.[0]?.t) throw Error('时段正在刷新，请重试。');
    }
    const { summary: metrics, p50, timed } = result.finish(initial);
    const answeredOrFailed = metrics.calls - metrics.canceled;
    return { ...metrics, ...calendar, noncachedTokens: metrics.input + metrics.output, successRate: answeredOrFailed > 0 ? (answeredOrFailed - metrics.errors) / answeredOrFailed : null, firstContentP50: p50, timed };
  });
  define('requests_list', '按时段及稳定节点 ID 列出归档请求。', { ...windowArg, role: roleArg, node_id: string, cursor: string }, [], async ({ window, role, node_id: id, cursor }, ctx) => {
    const offset = cursor === undefined ? 0 : /^\d{1,9}$/.test(cursor) ? Number(cursor) : NaN;
    if (!Number.isSafeInteger(offset) || Boolean(role) !== Boolean(id)) throw Error('游标或角色和节点参数无效。');
    const period = windowOf(window), overlap = Number(offset > 0);
    const p = await ledger(period, 60 + overlap, offset - overlap, ctx.abort), raw = p.rows || [];
    const page = raw.slice(overlap);
    const relations = advisorRelations(page);
    // Fetch a complete route only when the page cuts through an advisor's
    // timestamp. The cursor still addresses the host's original ledger rows.
    const boundary = page.filter(row => row.kind === 'advisor' && Number.isSafeInteger(row.route_id) && row.route_id > 0 &&
      ((offset > 0 && row.t === page[0].t) || (offset + page.length < p.total && row.t === page.at(-1).t)));
    for (const route of new Set(boundary.map(row => row.route_id))) {
      const candidates = boundary.filter(row => row.route_id === route);
      const proven = advisorRelations(await routeRows(period, route, ctx.abort), candidates);
      for (const row of candidates) {
        if (proven.charges.has(row)) relations.charges.set(row, relations.charges.get(row) || proven.charges.get(row));
        else relations.charges.delete(row);
        if (proven.separate.has(row)) relations.separate.add(row);
        else relations.separate.delete(row);
      }
    }
    const counts = await precedingOccurrences(period, offset, page, overlap ? raw[0] : null, relations.separate, ctx.abort);
    const rows = archive(1, relations, counts);
    for (const row of page) {
      if (!role || (role === 'agent' ? groupOf(row.agent) : lower(row.provider)) === id) rows.add(row);
    }
    return { requests: rows.finish().records.map(projectRequest), cursor: page.length && offset + page.length < p.total ? String(offset + page.length) : null };
  });
  define('request_get', '读取请求可用的路由明细和用量。', { request_id: string }, ['request_id'], async ({ request_id: id }, ctx) => {
    if (typeof id !== 'string') throw Error('请求 ID 无效。');
    const unavailable = { requestId: id, status: 'unavailable', missing: ['ledger','trace'] };
    const detail = row => ({ ...row, id, requestId: id, missing: ['route','attempts','context'] });
    if (/^[a-z0-9]{1,16}$/.test(id)) {
      const route = parseInt(id, 36);
      if (!Number.isSafeInteger(route) || route <= 0 || route.toString(36) !== id) return unavailable;
      const live = await json('/v1/novadesk/trace?after=0', ctx.abort).catch(() => null);
      const seen = live?.routes?.map(trace).find(row => row.id === id);
      if (seen) return { ...seen, requestId: id, missing: [] };
      const result = archive(1);
      (await routeRows('all', route, ctx.abort)).forEach(result.add);
      const record = result.finish().records.find(row => row.id === id);
      return record ? detail(record) : unavailable;
    }
    const current = /^archive-v2-([a-f0-9]{32})-([1-9]\d{0,9})$/.exec(id);
    const legacy = !current && /^archive-([a-f0-9]{20})-([1-9]\d{0,9})$/.exec(id);
    if (!current && !legacy) throw Error('请求 ID 无效。');
    const [, digest, ordinal] = current || legacy;
    const occurrence = Number(ordinal);
    let matches = 0, stamp, selected, selectedIdentity;
    function found(row) {
      if (!row) return unavailable;
      const result = archive(1);
      result.add(row);
      return detail(result.finish().records[0]);
    }
    for (let offset = 0; ; offset += 500) {
      const page = await ledger('all', 500, offset, ctx.abort);
      for (const row of page.rows || []) {
        // Timestamps are sorted and included in both generations of IDs.
        if (stamp !== undefined && stamp !== row.t) return found(selected);
        if (row.handed_on || !Number.isFinite(Date.parse(row.t)) || (legacy && row.route_id && row.kind !== 'advisor')) continue;
        if (ledgerFingerprint(row, Boolean(legacy)) !== digest) continue;
        stamp = row.t;
        if (++matches < occurrence) continue;
        if (current) return found(row);
        // Old ordinals restarted at each offset page. A later row may have
        // been issued exactly the same old ID even if it is distinguishable.
        const identity = ledgerFingerprint(row);
        if (selected && selectedIdentity !== identity) {
          return { requestId: id, status: 'ambiguous', missing: ['identity'], message: '旧请求 ID 对应多条不同记录，请重新列出请求。' };
        }
        selected = row;
        selectedIdentity = identity;
      }
      if (!page.rows?.length || offset + 500 >= page.total) return found(selected);
    }
  });
  define('appearance_schema', '读取外观 Schema、双主题 SVG 样例和看板状态约定。', {}, [], appearanceHelp);
  define('appearance_list', '列出内置与自定义方案修订。', {}, [], () => listAppearance(snapshot()));
  define('appearance_get', '读取指定外观方案原件。', { id: string, revision: number }, ['id'], args => getAppearance(snapshot(), storage, args.id, args.revision));
  define('appearance_save', '保存或预检一个外观修订。', { id: string, base_revision: number, scope: scopeArg, file: string, patch: object, ...dry }, ['id'], args => {
    const file = args.file ? appearanceFile(args.file) : {};
    return edit(args, (state, addBlob) => saveAppearance(state, storage, addBlob, args, file));
  });
  define('appearance_activate', '在内嵌或副屏启用指定外观版本。', { scope: scopeArg, id: string, revision: number }, ['scope','id','revision'], args =>
    edit(args, state => {
      const { revision, assetOnly } = findVersion(state, args.id, args.revision);
      if (assetOnly) throw Error('请在方案中使用该背景。');
      if (args.id === 'builtin-ocean') state.schemaVersion = 3;
      return state.displays[scopesOf(args.scope)].active = { profileId: args.id, revision };
    }));
  define('appearance_export', '导出指定外观或一个主题的 SVG。', { id: string, revision: number, format: pick(['profile','svg']), theme: pick(['light','dark']) }, ['id'], args => {
    const profile = getAppearance(snapshot(), storage, args.id, args.revision);
    if (args.format !== 'svg') return profile;
    if (!profile.effect) throw Error('该版本使用看板默认效果。');
    return args.theme === 'light' && profile.effect.lightSvg ? profile.effect.lightSvg : profile.effect.svg;
  });
  define('appearance_part_apply', '预检或替换当前方案的一个外观分项，并启用新修订。', {
    scope: scopeArg, category: pick(['background','bird','nodes']), id: string, revision: number, generation: number, ...dry,
  }, ['scope','category','id'], args => edit(args, (state, addBlob, blob) => {
    const { id, category } = args;
    const scope = scopesOf(args.scope), display = state.displays[scope];
    const active = display.active;
    const current = findVersion(state, active.profileId, active.revision);
    const patch = {};
    const reader = { blob: blob ?? storage.blob };
    if (category === 'background') {
      patch.effect = getAppearance(state, reader, id, args.revision).effect;
      const before = getAppearance(state, reader, active.profileId, active.revision).effect;
      if (JSON.stringify(before) === JSON.stringify(patch.effect)) return { category, scope, active, unchanged: true };
    } else if (category === 'bird') patch.bird = id;
    else patch.nodes = id;
    if (category === 'bird' && id === (current.bird || 'classic') || category === 'nodes' && id === (current.nodes || 'glass')) {
      return { category, scope, active, unchanged: true };
    }
    const target = builtin(active.profileId) ? `appearance-${randomUUID()}` : active.profileId;
    if (builtin(active.profileId)) patch.name = `${current.name} 副本`;
    const revision = state.appearance.profiles.find(row=>row.id===target)?.revisions.at(-1)?.revision;
    const result = saveAppearance(state, reader, addBlob, { id: target, scope, base_revision: revision,
      patch, replaceEffect: true, fromActive: true });
    display.active = { profileId: target, revision: result.revision };
    return { category, scope, active: display.active, unchanged: Boolean(result.unchanged) };
  }));
  define('settings_get', '读取显示场景配置。', { scope: scopeArg }, [], ({ scope }) => scope ? snapshot().displays[scopesOf(scope)] : snapshot().displays);
  define('settings_update', '更新某场景的常规、底色或节点展示设置。', { scope: scopeArg, patch: object, ...dry }, ['scope','patch'], args => edit(args, state => {
    const scope = scopesOf(args.scope), current = state.displays[scope];
    exactFields(args.patch, ['window', 'showStandaloneShortcut', 'general', 'nodeDisplay', 'backdrop'], '设置字段无效。');
    const { window, showStandaloneShortcut, general, ...patch } = args.patch;
    patch.general = { ...general, ...(window !== undefined && { window }), ...(showStandaloneShortcut !== undefined && { showStandaloneShortcut }) };
    const value = validateDisplay(scope, mergeFields(current, patch));
    state.displays[scope] = value;
    return { previous: current, display: value };
  }));
  define('settings_reset', '恢复某显示场景的常规与展示默认值。', { scope: scopeArg, ...dry }, ['scope'], args => edit(args, state => {
    const scope = scopesOf(args.scope), current = state.displays[scope];
    state.displays[scope] = { ...displayDefaults(undefined, scope), active: current.active };
    return state.displays[scope];
  }));
  define('backup_export', '将完整备份 ZIP 保存到本机 Vane 备份目录。', { format: pick(['full']) }, [], () =>
    saveExport(storage, 'vane-backup', 'zip', createBackup(storage)));
  define('backup_restore', '预检或恢复 Vane ZIP 或旧版 JSON。', { file: string, ...dry }, ['file'], args => {
    const input = loadBackup(readLimited(args.file, backupLimit));
    return edit(args, (state, addBlob) => restoreBackup(state, addBlob, input));
  });
  return definitions;
}
