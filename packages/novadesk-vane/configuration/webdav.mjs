import { randomUUID } from 'node:crypto';
import { directory, seal, openEnvelope, webdavClient, strongETag } from './dav-transport.mjs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { backupLimit, createBackup, loadBackup, restoreBackup, validateState } from './backup.mjs';
import { exactFields, hash, initialState } from './data.mjs';

const magic = Buffer.from('VANE-DAV\x01');
const envelopeLimit = backupLimit + magic.length + 44;
const frequencies = [0, 3, 15, 30, 60];
const modes = ['both','follow','receive'];
const receivesOnly = mode => mode === 'follow' || mode === 'receive';
const fileName = 'vane-sync.v1';
const conditionNotes = {
  etag: '服务器未返回可用的强 ETag。',
  create: '服务器未按预期拒绝重复创建。',
  stale: '服务器未按预期拒绝过期版本写入。',
  write: '服务器未能按当前版本完成条件写入。',
};
const missingSnapshot = '远端目录里没有 Vane 同步快照。请核对两台设备填写的目录。';
const staleError = '确认前配置已变化，请重新点击「立即同步」。';
const sha = /^[a-f0-9]{64}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function connection(input, previous) {
  exactFields(input, ['url','account','password','phrase','minutes','mode'], '连接设置字段无效。');
  const url = directory(input.url), account = input.account ?? '';
  const same = previous?.url === url && previous.account === account;
  const password = input.password || (same ? previous.password : '');
  const phrase = input.phrase || (same ? previous.phrase : '');
  const { minutes, mode } = input;
  if (typeof account !== 'string' || account.length > 512 || /[\r\n:]/.test(account) ||
      typeof password !== 'string' || password.length > 2048 || !frequencies.includes(minutes) || !modes.includes(mode)) {
    throw fail('请检查账号、应用密码和同步选项。');
  }
  if (typeof phrase !== 'string' || phrase.length > 1024) throw fail('同步口令格式无效。');
  if (!phrase) throw fail('请输入同步口令，用于加密快照。');
  if (password && phrase === password) throw fail('请使用与 WebDAV 应用密码不同的同步口令。');
  return { url, account, password, phrase, minutes, mode };
}

const encrypt = (bytes, phrase) => seal(bytes, phrase, magic);
const client = (config, fetcher) => webdavClient(config, fetcher, { fileName, envelopeLimit, probePrefix: '.vane-check-', probeLabel: 'Vane WebDAV' });
async function decrypt(bytes, phrase) {
  const contents = await openEnvelope(bytes, phrase, magic);
  try {
    const input = loadBackup(contents);
    if (!input.state) throw Error();
    return input;
  } catch { throw fail('远端同步快照中的配置或资源校验失败。'); }
}

// The write generation is local. Snapshot equality uses only portable data.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
function contentKey({ generation, ...content }) {
  return hash(JSON.stringify(canonical(content)));
}
const defaultKey = contentKey(initialState());
function summary(state) {
  if (!state) return null;
  return {
    icons: state.iconLibrary.length, bindings: state.bindings.filter(row => row.iconId || row.url || row.color).length,
    profiles: state.appearance.profiles.length, revisions: state.appearance.profiles.reduce((total, row) => total + row.revisions.length, 0),
    displays: Object.fromEntries(Object.entries(state.displays).map(([scope, { active, general, nodeDisplay }]) => [scope, { active, window: general.window, limit: nodeDisplay.limit }])),
  };
}

export async function createWebDAV(storage, { fetcher = fetch, millisecondsPerMinute = 60_000 } = {}) {
  const folder = join(storage.folder, 'sync');
  const settings = join(folder, 'device.json');
  const oldRemoteFile = join(folder, 'replaced-remote.v1');
  async function replace(path, bytes) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx', flush: true });
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
  }
  let config;
  try { config = JSON.parse(await readFile(settings, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let backgroundFailure = null;
  let plan, running = false, timer, next = 0, error = '', stopped = false, waiting = config?.waiting === true;
  const undoPath = hash => join(folder, `undo-${hash}.zip`);
  const save = async updated => { await replace(settings, JSON.stringify(updated)); config = updated; };
  const canSchedule = current => receivesOnly(current?.mode) || current?.capability === 'supported';
  const onlyManual = '此目录的双向同步仅支持手动执行。';
  async function checkConnection(candidate) {
    const remote = client(candidate, fetcher);
    let capability = await remote.test();
    if (candidate.mode === 'receive' && candidate.capability) capability = candidate.capability;
    const current = await remote.get();
    if (current) {
      await decrypt(current.bytes, candidate.phrase);
      if (capability === 'supported' && !strongETag(current.etag)) capability = 'etag';
    } else if (candidate.mode === 'follow') throw fail(`${missingSnapshot} 如尚未上传，请先在配置完整的设备初始化。`);
    waiting = !current && candidate.mode === 'receive';
    const checked = { ...candidate, capability, waiting };
    return canSchedule(checked) ? checked : { ...checked, minutes: 0 };
  }
  const status = () => ({
    enabled: !!config?.enabled, configured: !!config, url: config?.url || '', account: config?.account || '',
    passwordSaved: !!config?.password, phraseSaved: !!config?.phrase, minutes: config?.minutes ?? 0, mode: config?.mode || 'both',
    canSchedule: !config?.enabled || canSchedule(config),
    autoBoth: config?.capability === 'supported',
    waiting,
    capabilityNote: conditionNotes[config?.capability] || (config?.enabled && !config.capability && config.mode === 'both' ? '请重新测试连接，检查自动双向同步能力。' : ''),
    pending: plan?.view ?? null, running, next: next || null, last: config?.last || null,
    undo: Boolean(config?.undo && storage.read().generation >= config.undo.generation), error, backgroundFailure,
    generation: storage.read().generation,
  });
  function schedule() {
    clearTimeout(timer);
    next = 0;
    if (stopped || !config?.enabled || !canSchedule(config) || !config.minutes || plan) return;
    const delay = config.minutes * millisecondsPerMinute;
    next = Date.now() + delay;
    timer = setTimeout(() => { void run(() => prepare('automatic'), true).catch(() => {}); }, delay);
    timer.unref?.();
  }
  async function run(operation, automatic = false) {
    if (running) throw fail('另一次同步操作正在进行。', 409);
    running = true;
    try {
      const result = await operation();
      error = '';
      backgroundFailure = null;
      return result;
    } catch (cause) {
      error = cause.status ? cause.message : '同步未完成，请检查本机配置和存储后重试。';
      if (automatic) backgroundFailure = { at: Date.now(), message: error };
      throw fail(error, cause.status || 500);
    }
    finally { running = false; schedule(); }
  }
  function requireEnabled() {
    if (!config?.enabled) throw fail('请先测试连接并启用 WebDAV。');
  }
  async function prepare(intent) {
    requireEnabled();
    if (!config.capability && config.mode === 'both') await save(await checkConnection(config));
    const automatic = intent === 'automatic';
    const manual = config.capability !== 'supported';
    if (automatic && manual && !receivesOnly(config.mode)) throw fail(onlyManual);
    plan = null;
    const { state: local, modifiedAt: localTime } = storage.readSnapshot();
    const remote = await client(config, fetcher).get();
    const waitingNow = !remote && config.mode === 'receive';
    if (waitingNow !== waiting) { waiting = waitingNow; await save({ ...config, waiting }); }
    if (automatic && waiting) return { waiting: true };
    const source = remote ? await decrypt(remote.bytes, config.phrase) : null;
    const localKey = contentKey(local), remoteKey = source ? contentKey(source.state) : null;
    const base = config.base ?? null, first = !base, receiving = automatic && config.mode === 'receive';
    const following = config.mode === 'follow' || receiving;
    if (receiving && remoteKey === base) return { unchanged: true };
    const localDefault = first && localKey === defaultKey;
    const localChanged = first ? null : localKey !== base;
    const remoteChanged = first || !remote ? null : remoteKey !== base;
    if (!remote && (following || intent === 'restore' || automatic && !first)) throw fail(missingSnapshot);
    if (!remote && localKey === defaultKey) return { empty: true };
    if (localKey === remoteKey) {
      if (intent !== 'preview') await save({ ...config, base: localKey, last: { at: Date.now(), result: 'equal', snapshot: summary(local) } });
      return { unchanged: true };
    }
    const conflict = localChanged === true && remoteChanged === true;
    const restore = intent === 'restore';
    const directions = following || restore || localDefault ? ['pull'] : !remote ? ['push']
      : first || conflict ? ['pull','push'] : [remoteChanged ? 'pull' : 'push'];
    const changes = source ? [
      [local.displays.embedded, source.state.displays.embedded, '内嵌设置'], [local.displays.standalone, source.state.displays.standalone, '副屏设置'],
      [local.appearance, source.state.appearance, '外观方案与历史'], [local.iconLibrary, source.state.iconLibrary, '图标库'], [local.bindings, source.state.bindings, '节点绑定与配色'],
    ].filter(([left,right]) => JSON.stringify(canonical(left)) !== JSON.stringify(canonical(right))).map(([, ,label]) => label) : ['全部 Vane 配置'];
    plan = {
      generation: local.generation, source, remote, local, localKey, remoteKey,
      view: { token: randomUUID(), directions, first, conflict, restore, manual, localDefault, localChanged, remoteChanged,
        localTime: localDefault ? null : localTime, remoteTime: remote?.modifiedAt ?? null, changes,
        local: summary(local), remote: summary(source?.state) },
    };
    if (automatic && (receiving || !first && !conflict)) return commit(plan, directions[0], false);
    return { preview: plan.view };
  }
  async function commit(expected, direction, recheck = true) {
    const remoteClient = client(config, fetcher);
    const conditional = config.capability === 'supported';
    plan = null;
    const matches = current => current?.version === expected.remote?.version && (!conditional || current?.etag === expected.remote?.etag);
    const current = recheck ? await remoteClient.get() : expected.remote;
    if (storage.read().generation !== expected.generation || !matches(current)) throw fail(staleError, 409);
    validateState(expected.local, storage.blob);
    if (direction === 'push') {
      const bytes = await encrypt(createBackup(storage, { ...expected.local, generation: 0 }), config.phrase);
      if (current) await replace(oldRemoteFile, current.bytes);
      if (!conditional && !matches(await remoteClient.get())) throw fail(staleError, 409);
      if (storage.read().generation !== expected.generation) throw fail(staleError, 409);
      await remoteClient.put(bytes, current, conditional);
      await save({ ...config, base: expected.localKey, last: { at: Date.now(), result: 'push', snapshot: expected.view.local, archived: !!current } });
    } else {
      const before = createBackup(storage, expected.local);
      const archive = hash(before), prior = config.undo?.archive;
      await replace(undoPath(archive), before);
      // Persist the recovery pointer before applying the shared snapshot. A crash
      // after the config write still leaves the previous local version available.
      await save({ ...config, undo: { hash: expected.remoteKey, generation: expected.generation + 1, archive } });
      storage.update(expected.generation, (state, add) => restoreBackup(state, add, expected.source));
      await save({ ...config, base: expected.remoteKey, last: { at: Date.now(), result: 'pull', snapshot: expected.view.remote } });
      if (sha.test(prior || '') && prior !== archive) await rm(undoPath(prior), { force: true }).catch(() => {});
    }
    return { direction };
  }
  async function action(command, input) {
    return run(async () => {
      if (command === 'connect') {
        const nextConfig = connection(input, config);
        const same = config?.url === nextConfig.url && config.account === nextConfig.account && config.phrase === nextConfig.phrase;
        const retained = same && config.password === nextConfig.password ? { capability: config.capability } : {};
        await save({ ...(same ? config : {}), ...await checkConnection({ ...nextConfig, ...retained }), enabled: true });
        plan = null;
      } else if (command === 'policy') {
        exactFields(input, ['minutes','mode'], '同步选项无效。');
        const { minutes, mode } = input;
        requireEnabled();
        if (!frequencies.includes(minutes) || !modes.includes(mode)) throw fail('同步选项无效。');
        const updated = { ...config, minutes, mode };
        if (!minutes && mode === config.mode) await save(updated);
        else if (mode !== config.mode || !config.capability) {
          const checked = await checkConnection(updated);
          if (minutes && mode === 'both' && checked.capability !== 'supported') throw fail(onlyManual);
          await save(checked);
        } else {
          if (minutes && !canSchedule(updated)) throw fail(onlyManual);
          await save(updated);
        }
        plan = null;
      } else if (command === 'pause') {
        requireEnabled();
        await save({ ...config, enabled: false });
        plan = null;
      } else if (command === 'cancel') plan = null;
      else if (command === 'confirm') {
        requireEnabled();
        exactFields(input, ['token','direction'], '无效的同步确认。');
        if (!plan || plan.view.token !== input.token || !plan.view.directions.includes(input.direction)) throw fail(staleError, 409);
        return commit(plan, input.direction);
      } else if (command === 'undo') {
        const local = storage.read();
        if (!config?.undo || !sha.test(config.undo.hash) || config.undo.hash !== contentKey(local) || local.generation < config.undo.generation) {
          throw fail('本机配置已有变化，已保留当前内容和恢复前副本。', 409);
        }
        if (!sha.test(config.undo.archive || '')) throw fail('撤销文件索引无效。');
        const archived = await readFile(undoPath(config.undo.archive));
        if (hash(archived) !== config.undo.archive) throw fail('撤销文件校验失败。');
        const previous = loadBackup(archived);
        if (!previous.state) throw fail('撤销文件缺少完整配置。');
        await save({ ...config, minutes: 0, enabled: false });
        storage.update(local.generation, (state, add) => restoreBackup(state, add, previous));
        await save({ ...config, undo: null, last: { at: Date.now(), result: 'undo', snapshot: summary(previous.state) } });
        plan = null;
      } else if (['preview','restore','now'].includes(command)) return prepare(command);
      else throw fail('不支持的同步操作。', 404);
      return {};
    });
  }
  schedule();
  if (config?.enabled && config.mode === 'both' && !config.capability) {
    void run(async () => save(await checkConnection(config))).catch(() => {});
  }
  return { status, action, stop() { stopped = true; clearTimeout(timer); } };
}
