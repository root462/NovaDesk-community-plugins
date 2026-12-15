import { davPolicy } from './dav-policy.mjs';
import { lockedWrites } from './dav-lock.mjs';
import { directory, seal, openEnvelope, webdavClient, strongETag } from './dav-transport.mjs';
import { fileName, maxBytes, maxEntries, plain, unpack } from './files.mjs';
const magic = Buffer.from('NOVADESK-PLUGIN-SYNC\x01');
const envelopeLimit = 72 * 1024 * 1024;
export const emptySnapshot = () => ({ version: 1, files: {}, devices: {}, rules: null });
export function validateSnapshot(value) {
  if (
    !plain(value) ||
    value.version !== 1 ||
    !plain(value.files) ||
    !plain(value.devices) ||
    !(value.rules === null || plain(value.rules))
  )
    throw Error('同步快照格式不受支持');
  for (const [id, d] of Object.entries(value.devices)) {
    if (
      !plain(d) ||
      id !== d.deviceId ||
      typeof d.displayName !== 'string' ||
      !Number.isFinite(Date.parse(d.reportedAt)) ||
      !Array.isArray(d.paths) ||
      d.paths.some(
        (p) =>
          !plain(p) ||
          ['itemId', 'pathId', 'resolvedPath', 'bindingStatus'].some((k) => typeof p[k] !== 'string'),
      )
    )
      throw Error('设备映射格式无效');
  }
  if (
    value.commits !== undefined &&
    (!Array.isArray(value.commits) ||
      value.commits.length > 64 ||
      value.commits.some((id) => typeof id !== 'string'))
  )
    throw Error('快照写入记录无效');
  let total = 0;
  const entries = Object.entries(value.files);
  if (entries.length > maxEntries) throw Error('同步文件数量超限');
  for (const [key, entry] of entries) {
    const tuple = JSON.parse(key);
    if (
      !Array.isArray(tuple) ||
      tuple.length !== 3 ||
      tuple.some((part) => typeof part !== 'string') ||
      JSON.stringify(tuple) !== key
    )
      throw Error('快照路径无效');
    for (const part of tuple) fileName(part);
    total += unpack(entry).length;
    if (total > maxBytes) throw Error('快照总容量超限');
  }
  return value;
}
export function transport(config, fetcher = fetch, policyOptions) {
  const url = directory(config.url);
  const fileName = 'novadesk-plugin-sync.v1';
  const dav = webdavClient({ ...config, url }, fetcher, {
    fileName, detailedProbe: true, requestPolicy: davPolicy(policyOptions),
    envelopeLimit,
    probePrefix: '.plugin-sync-check-',
    probeLabel: 'Plugin Sync',
  });
  const locks = lockedWrites(dav, url, fileName);
  return {
    async test(remote) {
      let result = await dav.test();
      if (result === 'supported') {
        if (!remote || strongETag(remote.etag)) return 'etag';
        result = { reason: 'etag', weak: !!remote.etag };
      }
      const notes = {
        etag: result.weak ? '文件返回了弱或无效的 ETag' : '文件没有返回 ETag',
        create: '重复创建文件时未收到预期的 HTTP 412',
        stale: '使用过期版本写入时未收到预期的 HTTP 412',
        write: '服务器未接受当前版本的条件写入',
      };
      const detail = notes[result.reason] + (result.status ? `（HTTP ${result.status}）` : '');
      try { await locks.check(); } catch (error) {
        throw Error(`${detail}。备用的 WebDAV 写锁检测也未通过：${error.message}`);
      }
      return 'lock';
    },
    async read() {
      let remote;
      try {
        remote = await dav.get();
      } catch (error) {
        throw Error(`读取远端快照失败。${error.message}`, { cause: error });
      }
      if (!remote) return { remote: null, snapshot: emptySnapshot() };
      const data = await openEnvelope(remote.bytes, config.phrase, magic);
      return {
        remote: { etag: remote.etag, version: remote.version },
        snapshot: validateSnapshot(JSON.parse(data)),
      };
    },
    async write(snapshot, remote) {
      const data = Buffer.from(JSON.stringify(validateSnapshot(snapshot)));
      if (data.length + 128 > envelopeLimit) throw Error('快照总容量超限');
      const bytes = await seal(data, config.phrase, magic);
      if (config.writeMode === 'lock') return locks.write(bytes, remote);
      if (remote?.etag?.startsWith('W/')) {
        await new Promise(resolve => setTimeout(resolve, 1100));
        const current = await dav.get();
        if (current?.version !== remote.version) throw Object.assign(Error('远端快照已变化，请重新预览。'), { status: 409 });
        remote = current;
      }
      await dav.put(bytes, remote, true);
    },
  };
}
