import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const strongETag = value => /^"[!\x23-\x7e\x80-\xff]*"$/.test(value || '');
const putOK = status => [200,201,204].includes(status);
const authError = '服务器拒绝访问，请检查 WebDAV 账号和应用密码。';
const permissionError = '服务器拒绝此操作，请检查 WebDAV 目录权限。';
const staleError = '确认前配置已变化，请重新点击「立即同步」。';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function directory(value) {
  let url;
  try { url = new URL(value); } catch { throw fail('请输入有效的 HTTPS 目录地址。'); }
  if (typeof value !== 'string' || value.length > 2048 || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw fail('请输入不含凭据、查询参数和片段的 HTTPS 目录地址。');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
  return url.href;
}

const receivesOnly = mode => mode === "follow" || mode === "receive";

export async function seal(bytes, phrase, magic) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await deriveKey(phrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(magic);
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([magic, salt, iv, cipher.getAuthTag(), encrypted]);
}

export async function openEnvelope(bytes, phrase, magic) {
  const start = magic.length;
  if (bytes.length <= start + 44 || !bytes.subarray(0, start).equals(magic)) throw fail('远端文件不是有效的同步快照。');
  let contents;
  try {
    const key = await deriveKey(phrase, bytes.subarray(start, start + 16), 32);
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(start + 16, start + 28));
    cipher.setAAD(magic);
    cipher.setAuthTag(bytes.subarray(start + 28, start + 44));
    contents = Buffer.concat([cipher.update(bytes.subarray(start + 44)), cipher.final()]);
  } catch { throw fail('远端快照无法解密。请检查同步口令或快照完整性。'); }
  return contents;
}

async function limitedBody(response, envelopeLimit) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > envelopeLimit) throw Object.assign(fail('远端快照超过大小限制。'), { code: 'DAV_BODY_LIMIT' });
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}

export function webdavClient(config, fetcher, { fileName, envelopeLimit, probePrefix, probeLabel, detailedProbe = false, requestPolicy }) {
  // Consumers may opt into a request policy. Snapshot reads include the bounded
  // body in the same attempt so bytes and version headers can never be mixed.
  const request = async (name, method, { headers, body } = {}, readBody) => {
    const send = signal => fetcher(new URL(name, config.url), {
      method, redirect: 'manual', signal, body,
      headers: { ...(config.account && { Authorization: `Basic ${Buffer.from(`${config.account}:${config.password}`).toString('base64')}` }), ...headers },
    });
    let response, bytes;
    if (requestPolicy) {
      const stage = name === fileName ? 'snapshot' : name ? 'probe' : 'directory';
      ({ response, bytes } = await requestPolicy(method, stage, send, readBody));
    } else {
      try { response = await send(AbortSignal.timeout(15_000)); }
      catch { throw fail('无法连接 WebDAV 服务器，或请求超时。', 502); }
      if (readBody && response.status === 200) {
        try { bytes = await readBody(response); }
        catch (error) { throw error.status ? error : fail('同步下载中断，请重试。', 502); }
      }
    }
    if ([401,403].includes(response.status) || response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw fail(response.status < 400 ? 'WebDAV 地址发生重定向，请填写最终 HTTPS 目录。'
        : response.status === 401 ? authError : permissionError, 502);
    }
    return { response, bytes };
  };
  const call = async (name, method, options) => (await request(name, method, options)).response;
  async function code(name, method, options) {
    const response = await call(name, method, options);
    await response.body?.cancel();
    return response.status;
  }
  async function checkDirectory() {
    const status = await code('', 'PROPFIND', { headers: { Depth:'0' } });
    if (![200,207].includes(status)) throw fail(status === 404 ? 'WebDAV 目录不存在，请检查地址。' : `无法检查 WebDAV 目录（HTTP ${status}）。`, 502);
  }
  const readHeaders = { 'Cache-Control':'no-cache, no-transform', 'Accept-Encoding':'identity' };
  async function get() {
    const { response, bytes } = await request(fileName, 'GET', { headers: readHeaders }, r => limitedBody(r, envelopeLimit));
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 404) { await checkDirectory(); return null; }
      throw fail(`无法读取 WebDAV 快照（HTTP ${response.status}）。`, 502);
    }
    const etag = response.headers.get('etag');
    const modifiedAt = Date.parse(response.headers.get('last-modified') || '') || null;
    return { etag, bytes, version: hash(bytes), modifiedAt };
  }
  async function put(bytes, remote, conditional) {
    if (conditional && remote && !strongETag(remote.etag)) throw fail('远端快照缺少可用的强 ETag，请重新测试连接。');
    const conditions = !conditional ? {} : remote ? { 'If-Match':remote.etag } : { 'If-None-Match':'*' };
    const status = await code(fileName, 'PUT', { body: bytes, headers: { 'Content-Type':'application/octet-stream', ...conditions } });
    if (status === 412 || status === 409) throw fail(staleError, 409);
    if (!putOK(status)) throw fail(`无法上传 WebDAV 快照（HTTP ${status}）。`, 502);
  }
  async function versionProbe(name, etag, options) {
    if (!strongETag(etag)) return detailedProbe ? { reason: 'etag', weak: !!etag } : 'etag';
    for (const [condition, accepted, reason] of [
      [{ 'If-None-Match':'*' }, status => status === 412, 'create'],
      [{ 'If-Match':`"${randomUUID()}"` }, status => status === 412, 'stale'],
      [{ 'If-Match':etag }, putOK, 'write'],
    ]) {
      const status = await code(name, 'PUT', { ...options, headers: { ...options.headers, ...condition } });
      if (!accepted(status)) {
        if (detailedProbe && status >= 500 && status !== 501) throw fail(`WebDAV 条件写入检查失败（HTTP ${status}）。`, 502);
        return detailedProbe ? { reason, status } : reason;
      }
    }
    if (detailedProbe) {
      const status = await code(name, 'PUT', { ...options, headers: { ...options.headers, 'If-Match': etag } });
      if (status !== 412) {
        if (status >= 500 && status !== 501) throw fail(`WebDAV 旧版本检查失败（HTTP ${status}）。`, 502);
        return { reason: 'stale', status };
      }
    }
    return 'supported';
  }
  async function test() {
    await checkDirectory();
    if (receivesOnly(config.mode)) return 'read-only';
    const probe = `${probePrefix}${randomUUID()}`;
    const body = Buffer.from(`${probeLabel} connection check`);
    const headers = { 'Content-Type':'application/octet-stream' };
    const made = await code(probe, 'PUT', { body, headers });
    if (!putOK(made)) throw fail(`无法写入 WebDAV 测试文件（HTTP ${made}）。`, 502);
    try {
      const readTag = async () => {
        const response = await call(probe, 'GET', { headers: readHeaders });
        await response.body?.cancel();
        if (response.status !== 200) throw fail(`无法读回 WebDAV 测试文件（HTTP ${response.status}）。`, 502);
        return response.headers.get('etag');
      };
      let etag = await readTag();
      if (detailedProbe && etag?.startsWith('W/')) {
        await new Promise(resolve => setTimeout(resolve, 1100));
        etag = await readTag();
      }
      return await versionProbe(probe, etag, { body:Buffer.from(`${probeLabel} version check`), headers });
    } finally { await code(probe, 'DELETE').catch(() => {}); }
  }
  return { get, put, test, call, code };
}
