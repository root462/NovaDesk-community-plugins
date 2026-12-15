import { createHmac, timingSafeEqual } from 'node:crypto';

export const HOST_PROTOCOL = 'model-lab-host-v1';
export const HOST_PATH = '/_model_lab/host';
export const hostProof = (token, purpose, nonce) => createHmac('sha256', token).update(`${HOST_PROTOCOL}:${purpose}:${nonce}`).digest('hex');
const equal = (a, b) => typeof a === 'string' && /^[a-f0-9]{64}$/.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Each host holds a private HTTP response open. The kernel closes it even if
// NovaDesk kills that host's Windows job, without leaving a disk reference count.
export class HostSessions {
  constructor({ signature, version, port, onEmpty }) {
    this.descriptor = { protocol: HOST_PROTOCOL, signature, version, port };
    this.onEmpty = onEmpty;
    this.clients = new Map();
    this.ready = false;
    this.closing = false;
    this.timer = setTimeout(() => this.empty(), 16000);
    this.timer.unref?.();
  }
  setOwner(owner) { this.owner = owner; }
  empty() {
    if (this.closing || this.clients.size) return;
    this.closing = true;
    clearTimeout(this.timer);
    Promise.resolve().then(this.onEmpty).catch(error => console.error(`[pelican-bench] shutdown: ${error.message}`));
  }
  message(nonce) {
    return JSON.stringify({ ready: this.ready, proof: hostProof(this.owner.token, 'service', nonce), ...this.descriptor }) + '\n';
  }
  setReady() {
    this.ready = true;
    for (const [nonce, res] of this.clients) if (!res.destroyed) res.write(this.message(nonce));
  }
  handle(req, res, path) {
    if (path !== HOST_PATH && path !== HOST_PATH + '/release') return false;
    const nonce = req.headers['x-model-lab-nonce'], release = path.endsWith('/release');
    const respond = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); };
    if (req.method !== 'POST' || typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce)) { respond(403, { error: '无效的宿主连接' }); return true; }
    if (!this.owner || this.closing) { respond(503, { error: '服务正在启动或关闭' }); return true; }
    const proof = hostProof(this.owner.token, release ? 'release' : 'attach', nonce);
    if (!equal(req.headers['x-model-lab-proof'], proof)) { respond(403, { error: '宿主连接身份不匹配' }); return true; }
    if (release) {
      const client = this.clients.get(nonce);
      if (!client) { respond(404, { error: '宿主连接已结束或不存在' }); return true; }
      this.clients.delete(nonce);
      client.end();
      respond(200, { last: this.clients.size === 0, proof: hostProof(this.owner.token, 'released', nonce) });
      if (!this.clients.size) this.empty();
    } else {
      if (this.clients.has(nonce)) { respond(409, { error: '重复的宿主连接' }); return true; }
      clearTimeout(this.timer);
      this.clients.set(nonce, res);
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
      res.write(this.message(nonce));
      res.once('close', () => {
        if (this.clients.get(nonce) !== res) return;
        this.clients.delete(nonce);
        if (!this.clients.size) this.empty();
      });
    }
    return true;
  }
  close() {
    this.closing = true;
    clearTimeout(this.timer);
    for (const res of this.clients.values()) res.end();
    this.clients.clear();
  }
}
