import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { catalog, openState, emptyRules } from './state.mjs';
import { bindingKey, discover, localPath, customDefinition } from './discovery.mjs';
import { transport } from './sync/webdav.mjs';
import { atomicWrite, plain } from './sync/files.mjs';
import { differences, signature, directions, resolveAction, keyOf } from './sync/plan.mjs';
import { journal } from './sync/transaction.mjs';
import { collect, commonResource } from './adapters/data.mjs';
import { providerIds } from './adapters/service-connection.mjs';
import { restoreOperations } from './adapters/restore.mjs';

function rulesOf(input) {
  if (
    !plain(input) ||
    !Array.isArray(input.selected) ||
    input.selected.some((id) => typeof id !== 'string') ||
    !plain(input.directions) ||
    !plain(input.files) ||
    !Array.isArray(input.custom)
  )
    throw Error('共享规则结构无效');
  for (const value of [...Object.values(input.directions), ...Object.values(input.files)])
    if (!directions.includes(value)) throw Error('同步方向无效');
  return {
    selected: [...new Set(input.selected)],
    directions: { ...input.directions },
    files: { ...input.files },
    custom: input.custom.map(customDefinition),
  };
}
function report(state, items) {
  return {
    deviceId: state.id,
    displayName: state.name,
    reportedAt: new Date().toISOString(),
    paths: items.flatMap((item) =>
      item.sources.map((s) => ({
        itemId: item.package,
        pathId: s.id,
        resolvedPath: s.location,
        bindingStatus: s.mode,
      })),
    ),
  };
}
function otherDevicePlugins(items, devices, currentId) {
  const local = new Set(items.map(item => item.package));
  const missing = new Map();
  for (const device of Object.values(devices)) {
    if (device.deviceId === currentId) continue;
    for (const entry of device.paths) {
      const name = entry.itemId;
      if (local.has(name) || name.startsWith('custom-') || !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) continue;
      if (!missing.has(name)) missing.set(name, new Set());
      missing.get(name).add(device.displayName);
    }
  }
  return [...missing].sort(([a], [b]) => a.localeCompare(b)).map(([name, registeredOn]) => ({
    name, devices: [...registeredOn],
  }));
}
const intersects = (a, b) => a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);
const stalePreview = (message) => Object.assign(Error(message), { syncState: 'preview-stale' });
const pendingResult = (message, cause) => Object.assign(Error(`${message}${cause.message}`, { cause }), { uncertain: true });
function connection(input, previous) {
  if (!plain(input) || typeof input.url !== 'string' || typeof input.account !== 'string')
    throw Error('请填写连接信息');
  const same = input.url === previous?.url && input.account === previous?.account;
  const password = input.password || (same && previous.password) || '',
    phrase = input.phrase || (same && previous.phrase);
  if (typeof phrase !== 'string' || !phrase || phrase === password || /[\r\n:]/.test(input.account))
    throw Error('请输入独立的快照加密口令和有效账号');
  return { url: input.url, account: input.account, password, phrase };
}

export async function createService(
  profile,
  { fetcher = fetch, makeTransport = transport, clock = Date.now, launch = spawn } = {},
) {
  const store = await openState(profile),
    log = journal(store.folder);
  let busy = false,
    closed = false,
    draft = null,
    tested = null,
    timer = null,
    nextCheck = null,
    checking = false;
  const current = () => store.value;
  const list = () => discover(profile, current());
  const channel = (config = current().dav) => {
    if (!config) throw Error('请先配置 WebDAV');
    return makeTransport(config, fetcher, {
      record: event => atomicWrite(path.join(store.folder, 'network-diagnostic.json'), JSON.stringify(event)),
    });
  };
  const save = (changes) => store.save({ ...current(), ...changes });
  async function recover() {
    const pending = await log.pending();
    if (!pending) return;
    try {
      if (pending.remoteVersion) {
        const { snapshot, remote } = await channel().read();
        if (!(snapshot.commits || []).includes(pending.remoteVersion.id)) {
          if ((remote?.version ?? null) === pending.remoteVersion.before && pending.progress === 0) {
            await log.cancel();
            return;
          }
          throw Error('上次上传的结果未能确认，请保留本机恢复记录并检查 WebDAV 版本');
        }
      }
      await log.finish(pending, store);
    } catch (error) {
      throw pendingResult('上次同步结果待核对。', error);
    }
  }
  async function readPreviewSnapshot() {
    try {
      return await channel().read();
    } catch (error) {
      throw Object.assign(error, { syncState: 'preview-read-failed' });
    }
  }
  async function status() {
    const s = current();
    const items = await list();
    const devices = Object.fromEntries(
      Object.entries(s.devices).map(([id, d]) => [
        id,
        {
          id,
          name: d.displayName,
          reportedAt: d.reportedAt,
          paths: d.paths.map((p) => ({
            package: p.itemId,
            id: p.pathId,
            location: /^https?:\/\//i.test(p.resolvedPath) ? '' : p.resolvedPath,
            mode: /^https?:\/\//i.test(p.resolvedPath) ? '尚未上报本机路径' : p.bindingStatus,
          })),
        },
      ]),
    );
    return {
      name: s.name,
      id: s.id,
      connected: !!s.dav,
      url: s.dav?.url || '',
      account: s.dav?.account || '',
      schedule: s.schedule,
      nextCheck,
      checking,
      last: s.last,
      recent: s.recent ?? null,
      check: s.check ?? null,
      error: s.check?.message || '',
      undo: !!(await log.undo()),
      pending: !!(await log.pending()),
      items,
      otherPlugins: otherDevicePlugins(items, s.devices, s.id),
      devices,
      catalog,
      version: '0.7.2',
    };
  }
  async function checkedBindings(item, changes) {
    if (!plain(changes)) throw Error('路径映射无效');
    const bindings = { ...current().bindings };
    for (const [id, value] of Object.entries(changes)) {
      const source = item.sources.find((s) => s.id === id);
      if (!source || source.kind === 'manifest') throw Error('路径不属于该同步项');
      const key = bindingKey(item.package, id);
      if (!value) {
        delete bindings[key];
        continue;
      }
      const file = localPath(value);
      const stat = await fs.lstat(file);
      if (source.kind === 'directory' ? !stat.isDirectory() : !stat.isFile())
        throw Error('请选择对应类型的普通文件或目录');
      const real = await fs.realpath(file);
      if (intersects(real, await fs.realpath(store.folder)))
        throw Error('请选择 Plugin Sync 工作目录之外的路径');
      if (!item.adapter && intersects(real, await fs.realpath(profile)))
        throw Error('NovaDesk 配置档请使用对应插件预设');
      bindings[key] = real;
    }
    return bindings;
  }
  async function preview(input = {}) {
    await recover();
    const { remote, snapshot } = await readPreviewSnapshot();
    const s = current();
    if (!snapshot.devices[s.id]) throw Error('本机登记已移除，请重新登记设备并绑定本机路径');
    if (
      snapshot.rules &&
      s.rulesBase &&
      !input.restore &&
      signature(snapshot.rules) !== s.rulesBase &&
      signature(s.rules) !== s.rulesBase &&
      signature(s.rules) !== signature(snapshot.rules)
    )
      throw Error('两端的同步规则都已修改，请先从服务器恢复规则并核对选择');
    const inherited =
      snapshot.rules && (input.restore || signature(s.rules) === s.rulesBase)
        ? rulesOf(snapshot.rules)
        : s.rules;
    const items = await discover(profile, { ...s, rules: inherited });
    const selectable = items
      .filter((i) => i.adapter !== 'snapshot-manifest' && !i.unavailable)
      .flatMap((i) => i.resources.map((r) => r.id));
    const rules = rulesOf({
      ...inherited,
      selected: input.item
        ? [input.item]
        : inherited.selected.length
          ? inherited.selected.filter((id) => selectable.includes(id))
          : selectable,
    });
    if (input.item && !selectable.includes(input.item)) throw Error('同步项不存在');
    const local = await collect(profile, items, selectable);
    const skippedPlugins = otherDevicePlugins(items, snapshot.devices, s.id).map(plugin => ({
      ...plugin, reason: '本机尚未启用或安装。',
    })).concat(items.filter(item => item.unavailable).map(item => ({
      name: item.package, devices: [s.name], reason: item.unavailable, minimumVersion: item.minimumVersion,
    })));
    const issues = [...local.issues, ...skippedPlugins.map(plugin =>
      `${plugin.name} 由 ${plugin.devices.join('、')} 上报。${plugin.reason} 已跳过此插件。`)];
    const rows = differences(local.files, snapshot.files, s.base, local.available);
    if (input.restore) {
      if (!remote) throw Error('远端尚无快照');
      for (const key of [...selectable, commonResource]) rules.directions[key] = 'pull';
      rules.files = {};
    }
    const id = randomUUID();
    draft = {
      id,
      at: clock(),
      items,
      selectable,
      remote,
      snapshot,
      rules,
      local,
      skippedPlugins,
      issues,
      rows,
      restore: !!input.restore,
    };
    const previousApplied = typeof input.previousPlan === 'string' && s.lastAppliedPlan === input.previousPlan;
    return { id, items, rules, rows, restore: !!input.restore, available: [...new Set([...local.available].map(key => JSON.parse(key)[0]))], issues, localIssues: local.issues, skippedPlugins, previousApplied };
  }
  async function apply(input, mode = 'manual') {
    if (!draft || draft.id !== input.plan || clock() - draft.at > 15 * 60_000)
      throw stalePreview('当前同步计划已失效，请重新预览。');
    const { items, selectable, remote, snapshot, local, rows, restore, skippedPlugins, issues } = draft;
    const rules = rulesOf({
      ...draft.rules,
      ...(input.rules
        ? { selected: input.rules.selected, directions: input.rules.directions, files: input.rules.files }
        : {}),
    });
    if (!rules.selected.length || rules.selected.some((id) => !selectable.includes(id)))
      throw Error('请选择有效同步项');
    const selected = new Set(rules.selected);
    if (providerIds.some((id) => selected.has(id))) selected.add(commonResource);
    const latest = await readPreviewSnapshot();
    if ((latest.remote?.version ?? null) !== (remote?.version ?? null))
      throw stalePreview('远端快照已变化，请重新预览。');
    const activeItems = await discover(profile, { ...current(), rules });
    if (activeItems.some(item => item.unavailable && item.resources.some(resource => selected.has(resource.id))))
      throw stalePreview('所选插件的安装版本已变化，请重新预览。');
    const check = await collect(profile, activeItems, rules.selected);
    if (!selected.size || ![...check.available].some((k) => selected.has(JSON.parse(k)[0])))
      throw Error('所选项目均未绑定可用的本机路径');
    const expected = Object.fromEntries(
      Object.entries(local.files).filter(([k]) => selected.has(JSON.parse(k)[0])),
    );
    const fingerprints = (files) =>
      Object.keys(files)
        .sort()
        .map((k) => [k, files[k].hash]);
    if (
      signature(fingerprints(check.files)) !== signature(fingerprints(expected)) ||
      signature(items.map((i) => i.sources.map((s) => [s.location, s.reason]))) !==
        signature(activeItems.map((i) => i.sources.map((s) => [s.location, s.reason])))
    )
      throw stalePreview('本机内容或绑定已变化，请重新预览。');
    const next = structuredClone(snapshot),
      pulls = [],
      base = { ...current().base };
    let pushed = 0, skipped = 0;
    for (const row of rows) {
      if (!selected.has(row.resource)) continue;
      let action =
        resolveAction(row, rules, restore);
      if (restore && action === 'push') throw Error('恢复操作只允许拉取或跳过');
      if (mode === 'receive' && action === 'push') action = 'skip';
      if (action === 'conflict') throw Object.assign(Error('有冲突尚未决定，请打开预览处理。'), { syncState: 'preview-conflict' });
      if (action === 'skip') {
        skipped++;
        continue;
      }
      if (action === 'pull') pulls.push({ ...row, entry: next.files[row.key] ?? null });
      else {
        if (check.files[row.key]) next.files[row.key] = check.files[row.key];
        else delete next.files[row.key];
        pushed++;
      }
      base[row.key] = next.files[row.key]?.hash ?? null;
    }
    for (const [k, v] of Object.entries(check.files)) if (v.hash === next.files[k]?.hash) base[k] = v.hash;
    const ops = await restoreOperations(profile, items, local.files, pulls);
    const s = current(),
      id = randomUUID(),
      mayWrite = mode !== 'receive' && !restore;
    next.devices[s.id] = report(s, items);
    next.rules = rules;
    next.commits = [...(next.commits || []).slice(-63), id];
    const restoredProviders = providerIds.filter(id => pulls.some(row => row.resource === id));
    if (pulls.some(row => row.resource === commonResource)) {
      for (const id of providerIds) if (selected.has(id) && !restoredProviders.includes(id)) restoredProviders.push(id);
    }
    const recent = {
      pushed, pulled: pulls.length, skipped, skippedPlugins, restoredProviders,
      at: clock(), mode: restore ? 'restore' : mode,
    };
    const changes = {
      base,
      rules,
      last: recent.at,
      recent,
      check: mode === 'manual' ? null : { at: recent.at, kind: 'success' },
      lastAppliedPlan: draft.id,
      devices: mayWrite ? next.devices : snapshot.devices,
      rulesBase: signature(rules),
    };
    const pending = await log.prepare(
      ops,
      mayWrite ? { id, before: remote?.version ?? null } : null,
      changes,
    );
    // The journal owns this attempt from here. A lost response must never
    // allow the same preview to issue a second write.
    draft = null;
    if (mayWrite) {
      try {
        await channel().write(next, remote);
      } catch (error) {
        if (error.status === 409) {
          try { await log.cancel(); } catch (cause) { throw pendingResult('本机同步记录待核对。', cause); }
          throw stalePreview('远端快照已变化或正在被其他设备写入，请重新预览。');
        }
        throw pendingResult('远端写入回执待核对。', error);
      }
    }
    try {
      await log.finish(pending, store);
    } catch (error) {
      throw pendingResult('本机应用进度待核对。', error);
    }
    return { ...recent, issues };
  }
  function schedule() {
    clearInterval(timer);
    nextCheck = null;
    const { mode, minutes } = current().schedule;
    if (!current().dav || mode === 'manual') return;
    const interval = minutes * 60_000;
    nextCheck = clock() + interval;
    timer = setInterval(async () => {
      nextCheck = clock() + interval;
      if (closed || busy || (draft && clock() - draft.at < 15 * 60_000)) return;
      checking = busy = true;
      try {
        if (!current().last) return;
        const p = await preview();
        await apply({ plan: p.id }, mode);
      } catch (e) {
        const needsReview = e.uncertain || ['preview-conflict', 'preview-stale'].includes(e.syncState);
        // Keep the completed result available even if a later background check failed.
        const check = { at: clock(), kind: needsReview ? 'review' : 'failed', message: e.message };
        try { await save({ check }); } catch { /* The next check can retry a local state write. */ }
      } finally {
        checking = busy = false;
        draft = null;
      }
    }, interval);
    timer.unref?.();
  }
  async function execute(action, input = {}) {
    if (closed) throw Error('Plugin Sync 已交接给新实例，请重新打开页面或重试工具调用。');
    if (action === 'status') return status();
    if (action === 'items_list') return list();
    if (busy) throw Error('已有操作正在执行');
    busy = true;
    try {
      await recover();
      const s = current();
      if (action === 'refresh') {
        if (s.dav) {
          const { snapshot } = await channel().read();
          await save({ devices: snapshot.devices });
        }
        return await status();
      }
      if (action === 'preview') return await preview(input);
      if (action === 'apply') return await apply(input);
      if (action === 'resolve') {
        if (
          !draft ||
          draft.id !== input.plan ||
          !draft.rows.some((row) => row.key === input.key) ||
          !directions.includes(input.action)
        )
          throw Error('文件规则无效');
        draft.rules.files[input.key] = input.action;
        return { plan: draft.id };
      }
      if (action === 'cancel') {
        if (draft?.id === input.plan) draft = null;
        return {};
      }
      if (action === 'path_set' && input.plan) {
        if (!draft || draft.id !== input.plan) throw Error('请重新预览后绑定路径');
        const item = draft.items.find(entry => entry.package === input.item);
        if (!item) throw Error('同步项不存在');
        await save({ bindings: await checkedBindings(item, input.bindings) });
        draft = null;
        return {};
      }
      // Inspecting a path does not alter any input to the active plan.
      if (action !== 'open_folder') draft = null;
      if (action === 'test') {
        tested = null;
        const settings = connection(input, s.dav);
        const dav = channel(settings);
        const { remote } = await dav.read();
        const writeMode = await dav.test(remote);
        tested = { signature: signature(settings), writeMode };
        return { ok: true, writeMode };
      }
      if (action === 'connect') {
        const name = String(input.name || '').trim(),
          dav = connection(input, s.dav);
        if (!name || name.length > 100 || tested?.signature !== signature(dav))
          throw Error('请填写本机名称并测试当前连接');
        dav.writeMode = tested.writeMode;
        const client = channel(dav),
          { remote, snapshot } = await client.read();
        const changed = s.dav?.url !== dav.url || s.dav?.account !== dav.account;
        const rules = changed && snapshot.rules ? rulesOf(snapshot.rules) : s.rules;
        const bindings = !changed && !snapshot.devices[s.id] ? {} : s.bindings;
        const state = { ...s, name, dav, rules, bindings };
        snapshot.devices[s.id] = report(state, await discover(profile, state));
        await client.write(snapshot, remote);
        await save({
          name,
          dav,
          rules,
          bindings,
          devices: snapshot.devices,
          ...(changed ? { base: {}, last: null, recent: null, check: null, lastAppliedPlan: null, rulesBase: signature(rules) } : {}),
        });
        schedule();
        return { ok: true };
      }
      if (action === 'disconnect') {
        await save({ dav: null, devices: {}, base: {}, last: null, recent: null, check: null, lastAppliedPlan: null });
        tested = null;
        schedule();
        return {};
      }
      if (action === 'schedule') {
        if (!['manual', 'receive', 'both'].includes(input.mode) || ![3, 15, 30, 60].includes(input.minutes))
          throw Error('定时设置无效');
        await save({ schedule: { mode: input.mode, minutes: input.minutes } });
        schedule();
        return {};
      }
      if (action === 'undo') {
        const entry = await log.undo();
        if (!entry) throw Error('没有同步前副本');
        await log.revert(entry, store);
        return {};
      }
      if (action === 'remove_device') {
        if (!input.id || input.id === s.id) throw Error('请选择其他设备');
        const client = channel(),
          { remote, snapshot } = await client.read();
        delete snapshot.devices[input.id];
        await client.write(snapshot, remote);
        await save({ devices: snapshot.devices });
        return {};
      }
      if (action === 'custom_save') {
        const def = customDefinition(input),
          bindings = await checkedBindings(def, input.bindings || {});
        const custom = s.rules.custom.filter((r) => r.package !== def.package).concat(def);
        await save({ rules: { ...s.rules, custom }, bindings });
        return {};
      }
      if (action === 'custom_delete') {
        if (!s.rules.custom.some((r) => r.package === input.item)) throw Error('仅能删除自定义项');
        const rules = structuredClone(s.rules);
        rules.custom = rules.custom.filter((r) => r.package !== input.item);
        rules.selected = rules.selected.filter((id) => id !== input.item);
        delete rules.directions[input.item];
        for (const key of Object.keys(rules.files))
          if (JSON.parse(key)[0] === input.item) delete rules.files[key];
        const bindings = Object.fromEntries(
          Object.entries(s.bindings).filter(([k]) => JSON.parse(k)[0] !== input.item),
        );
        await save({ rules, bindings });
        return {};
      }
      const item = (await list()).find(
        (i) => i.package === input.item || i.resources.some((r) => r.id === input.item),
      );
      if (!item) throw Error('同步项不存在');
      if (action === 'path_set') {
        await save({
          bindings: await checkedBindings(item, input.bindings || { [input.source]: input.path }),
        });
        return {};
      }
      if (action === 'open_folder') {
        const source = item.sources.find((s) => s.id === input.source);
        if (!source || source.reason) throw Error('当前设备没有可打开的路径');
        const folder = source.kind === 'directory' ? source.location : path.dirname(source.location);
        const exe = { darwin: 'open', win32: 'explorer.exe', linux: 'xdg-open' }[os.platform()];
        const proc = launch(exe, [folder], { detached: true, stdio: 'ignore' });
        await new Promise((resolve, reject) => {
          proc.once('spawn', resolve);
          proc.once('error', reject);
        });
        proc.unref();
        return {};
      }
      throw Error('未知操作');
    } finally {
      busy = false;
    }
  }
  schedule();
  const close = () => {
    closed = true;
    clearInterval(timer);
  };
  return {
    execute, close,
    tryRetire() {
      if (busy) return false;
      close();
      return true;
    },
  };
}
