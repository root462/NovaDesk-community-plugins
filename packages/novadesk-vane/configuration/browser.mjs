import { ensureIconColors } from './icon-colors.mjs';
import { createBackup, loadBackup, restoreBackup, backupLimit } from './backup.mjs';
import { builtin, exactFields, findVersion, flatOptions, legacyBindings, mergeFields, scopes, validateBinding, validateDisplay } from './data.mjs';
import { getAppearance, saveAppearance, validateAppearanceDocument } from './appearance.mjs';
import { commonIcon, libraryIcon } from './icons.mjs';
import { compositionOf } from './composition.mjs';
import { saveExport } from './tools.mjs';

export function browserConfig(storage, scope, activeOnly = false) {
  const state = storage.read(), display = state.displays[scope];
  const { profileId, revision } = display.active;
  const versions = state.appearance.profiles.flatMap(({ id, revisions }) => revisions
    .filter(row => !activeOnly || (id === profileId && row.revision === revision)).map(row => {
    const { name, revision, settings, tokens, effect } = getAppearance(state, storage, id, row.revision);
    return { id: `${id}:${revision}`, profileId: id, revision, name, settings, tokens, effect, ...compositionOf(row), ...(row.assetOnly && {assetOnly: true}), ...(row.effectRef?.builtin && { builtinEffect: row.effectRef.builtin }) };
  }));
  return { generation: state.generation, general: Object.fromEntries(scopes.map(key => [key, state.displays[key].general])), options: flatOptions(state, scope), backdrop: display.backdrop,
    appearance: { active: builtin(profileId) ? profileId : `${profileId}:${revision}`, versions }, icons: state.iconLibrary };
}

function saveBrowser(storage, payload, scope) {
  exactFields(payload, ['generation','display','general','options','appearance'], '设置包含未知字段。');
  if (!Number.isSafeInteger(payload.generation)) throw Error('缺少设置版本。');
  const { display, general, options, appearance } = payload;
  if (general !== undefined) exactFields(general, scopes, '常规设置分端字段无效。');
  return storage.update(payload.generation, (state, addBlob, blob) => {
    const current = state.displays[scope];
    const next = mergeFields(current, display ?? {});
    if (appearance) {
      exactFields(appearance, ['active','versions'], '外观草稿字段无效。');
      const changed = new Map();
      const draftRevisions = new Map();
      for (const version of appearance.versions) {
        if (builtin(version.id)) continue;
        const { profileId, revision } = version;
        const profile = state.appearance.profiles.find(row => row.id === profileId);
        const latest = profile?.revisions.at(-1);
        const previousDraft = draftRevisions.get(profileId) ?? latest?.revision ?? 0;
        if (!draftRevisions.has(profileId) && revision <= previousDraft) continue;
        if (revision !== previousDraft + 1) throw Error('外观修订顺序无效。');
        const patch = { name: version.name, settings: version.settings, tokens: version.tokens, ...compositionOf(version), ...(Object.hasOwn(version,'assetOnly') && {assetOnly: version.assetOnly}),
          ...(Object.hasOwn(version, 'effect') && { effect: version.effect }) };
        const row = saveAppearance(state, { blob }, addBlob, { id: profileId, base_revision: latest?.revision, patch, scope, replaceEffect: true });
        // The persisted revision may be reused if a draft normalizes to the same content.
        draftRevisions.set(profileId, revision);
        changed.set(version.id, { profileId, revision: row.revision });
      }
      const active = appearance.active;
      if (builtin(active)) next.active = { profileId: active, revision: 1 };
      else if (changed.has(active)) next.active = changed.get(active);
      else if (typeof active === 'string' && /^[a-zA-Z0-9_-]{1,64}:\d+$/.test(active)) {
        const [profileId, revision] = active.split(':');
        next.active = { profileId, revision: Number(revision) };
      } else throw Error('外观启用版本无效。');
    }
    if (options) {
      if (!Array.isArray(options.overrides)) throw Error('节点覆盖格式无效。');
      const bindings = legacyBindings(options).filter(row => row.iconId || row.url || row.color);
      const seen = new Set();
      for (const binding of bindings) {
        validateBinding(binding);
        const key = `${binding.role}:${binding.nodeId}`;
        const old = state.bindings.find(row => row.role === binding.role && row.nodeId === binding.nodeId);
        if (seen.has(key)) throw Error('同一节点重复绑定。');
        if (binding.iconId && binding.iconId !== old?.iconId && !commonIcon(binding.role, binding.iconId) &&
            !(binding.iconId.startsWith('local:') && libraryIcon(state, binding.role, binding.iconId.slice(6)))) throw Error('节点引用了无效图标。');
        seen.add(key);
      }
      const urlColors = new Map();
      for (const row of [...state.bindings, ...bindings]) if (row.url && Object.hasOwn(row, 'urlColor')) urlColors.set(row.url, row.urlColor);
      for (const row of bindings) if (row.url && urlColors.has(row.url)) row.urlColor = urlColors.get(row.url);
      state.bindings = bindings;
    }
    for (const key of scopes) {
      if (!general || !Object.hasOwn(general, key)) continue;
      const target = key === scope ? next : state.displays[key];
      exactFields(general[key], key === 'embedded' ? ['window','showStandaloneShortcut'] : ['window'], '常规设置包含未知字段。');
      target.general = mergeFields(target.general, general[key]);
      validateDisplay(key, target);
    }
    validateDisplay(scope, next);
    if (findVersion(state, next.active.profileId, next.active.revision).assetOnly) throw Error('请在方案中使用该背景。');
    if (next.active.profileId === 'builtin-ocean') state.schemaVersion = 3;
    state.displays[scope] = next;
    return next;
  });
}

export async function settingsEndpoint({ key, req, url, headers, storage, tools, nonce }) {
  const scope = url.searchParams.get('scope') || 'standalone';
  const reply = value => Response.json(value, { headers });
  const activeOnly = url.searchParams.get('appearance') === 'active';
  if (!scopes.includes(scope)) return new Response(null, { status: 400, headers });
  if (key === 'api/icon-image' && req.method === 'GET') {
    if (url.searchParams.get('key') !== nonce) return new Response(null, { status: 403, headers });
    const icon = storage.read().iconLibrary.find(row => row.digest === url.searchParams.get('digest'));
    return icon ? new Response(storage.blob(icon.digest), { headers: { ...headers, 'Content-Type': icon.mime } }) : new Response(null, { status: 404, headers });
  }
  if (key === 'api/config' && req.method === 'GET') {
    await ensureIconColors(storage);
    return reply(browserConfig(storage, scope, activeOnly));
  }
  if (key === 'api/backup' && req.method === 'GET') return new Response(createBackup(storage), { headers: { ...headers, 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="vane-backup.zip"' } });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers });
  if (key === 'api/icon-colors') {
    const { colors } = await req.json();
    if (!Array.isArray(colors) || colors.length > 256 || colors.some(row => typeof row.url !== 'string' || row.color !== null && !/^#[0-9a-f]{6}$/i.test(row.color))) throw Error('图标主色无效。');
    const byUrl = new Map(colors.map(row => [row.url, row.color]));
    storage.update(undefined, state => {
      for (const row of state.bindings) if (row.url && byUrl.has(row.url) && !Object.hasOwn(row, 'urlColor')) row.urlColor = byUrl.get(row.url);
    });
    return reply(browserConfig(storage, scope, activeOnly));
  }
  if (key === 'api/config') {
    saveBrowser(storage, await req.json(), scope);
    return reply(browserConfig(storage, scope));
  }
  if (key === 'api/backup') return reply(tools.backup_export.execute({}));
  if (key === 'api/appearance-export') {
    const doc = await req.json();
    validateAppearanceDocument(doc);
    return reply(saveExport(storage, `vane-${doc.id}-v${doc.revision}`, 'json', JSON.stringify(doc, null, 2)));
  }
  if (key === 'api/restore') {
    const generation = Number(url.searchParams.get('generation'));
    if (!url.searchParams.has('generation') || !Number.isSafeInteger(generation)) throw Error('缺少设置版本。');
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > backupLimit) throw Error('备份文件超过 64 MiB。');
    const input = loadBackup(bytes);
    const preview = url.searchParams.get('preview') === '1';
    return reply(storage.update(generation, (state, addBlob) => restoreBackup(state, addBlob, input), preview));
  }
  if (key === 'api/icon-change') {
    const { action, ...options } = await req.json();
    if (!['icons_apply','icon_rename','icon_remove'].includes(action) || options.file !== undefined || !Number.isSafeInteger(options.generation)) throw Error('无效的图库操作。');
    return reply(await tools[action].execute(options, { abort: req.signal }));
  }
  return new Response(null, { status: 404, headers });
}
