import { randomUUID } from 'node:crypto';

const lockInfo =
  '<D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockinfo>';
const success = (status) => [200, 201, 204].includes(status);
const changed = () =>
  Object.assign(Error('远端快照已变化或正在被其他设备写入，请重新预览。'), { status: 409 });
const failed = (step, status) => Error(`WebDAV ${step}失败（HTTP ${status}）。`);
const temp = () => `.plugin-sync-check-${randomUUID()}`;

// Publish a complete first snapshot in one operation. No empty snapshot becomes visible.
export function lockedWrites(dav, directory, file) {
  const put = (name, body, headers) => dav.code(name, 'PUT', { body, headers });
  const move = (from, to) =>
    dav.code(from, 'MOVE', { headers: { Destination: new URL(to, directory).href, Overwrite: 'F' } });
  async function create(name, bytes) {
    const stage = temp();
    const status = await put(stage, bytes);
    if (!success(status)) throw failed('写入临时文件', status);
    try {
      const result = await move(stage, name);
      if (result === 412 || result === 423) throw changed();
      if (result !== 201) throw failed('创建快照（MOVE，禁止覆盖）', result);
    } finally {
      await dav.code(stage, 'DELETE').catch(() => {});
    }
  }
  async function withLock(name, perform) {
    const response = await dav.call(name, 'LOCK', {
      headers: {
        Depth: '0',
        Timeout: 'Second-180',
        'Content-Type': 'application/xml; charset=utf-8',
        'If-Match': '*',
      },
      body: lockInfo,
    });
    await response.body?.cancel();
    if ([404, 412, 423].includes(response.status)) throw changed();
    const token = response.headers.get('Lock-Token');
    if (![200, 201].includes(response.status)) throw failed('获取独占写锁', response.status);
    if (!/^<[^<>\s()]+>$/.test(token || '')) throw Error('WebDAV LOCK 没有返回有效的 Lock-Token。');
    try {
      if (response.status === 201) {
        // Resource disappeared before LOCK. Remove only the empty resource created by this LOCK.
        if (name === file && (await dav.get())?.bytes.length === 0) {
          await dav.code(name, 'DELETE', { headers: { If: `(${token})` } });
        }
        throw changed();
      }
      return await perform({ If: `(${token})` });
    } finally {
      // A lost unlock response must not turn an acknowledged snapshot write into a failed write.
      await dav.code(name, 'UNLOCK', { headers: { 'Lock-Token': token } }).catch(() => {});
    }
  }
  async function check() {
    const target = temp(),
      other = temp();
    try {
      await create(target, 'first');
      const made = await put(other, 'second');
      if (!success(made)) throw failed('创建测试文件', made);
      const duplicate = await move(other, target);
      if (duplicate !== 412) throw failed('验证 MOVE 拒绝覆盖已有文件', duplicate);
      let oldHeaders;
      await withLock(target, async (headers) => {
        oldHeaders = headers;
        const blocked = await put(target, 'unlocked');
        if (blocked !== 423) throw failed('验证独占锁拒绝无令牌写入', blocked);
        const allowed = await put(target, 'locked', headers);
        if (!success(allowed)) throw failed('持锁写入', allowed);
      });
      const expired = await put(target, 'expired', oldHeaders);
      if (expired !== 412) throw failed('验证已释放的锁令牌失效', expired);
    } finally {
      for (const name of [other, target]) await dav.code(name, 'DELETE').catch(() => {});
    }
  }
  async function write(bytes, expected) {
    if (!expected) return create(file, bytes);
    await withLock(file, async (headers) => {
      const current = await dav.get();
      if (current?.version !== expected.version) throw changed();
      const status = await put(file, bytes, headers);
      if ([412, 423].includes(status)) throw changed();
      if (!success(status)) throw failed('持锁写入快照', status);
    });
  }
  return { check, write };
}
