import { join } from 'node:path';
import { homedir } from 'node:os';
import { readJson } from './storage.mjs';
import { pluginSkinState, plugins } from './discovery.mjs';
export class SkinBridge {
  constructor({ credentialFile = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'NovaDeskDreamSkin', 'connection-47823.json'), fetcher = fetch, getPlugins = plugins } = {}) { this.file = credentialFile; this.fetcher = fetcher; this.getPlugins = getPlugins; }
  async connection() {
    const data = await readJson(this.file, null);
    if (!data) return null;
    if (data.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(data.accessKey)) throw new Error('DreamSkin 连接凭据损坏，请在 NovaDesk 中打开 DreamSkin。');
    return `http://127.0.0.1:47823/_dreamskin/${data.accessKey}/`;
  }
  async request(base, route, body) {
    const response = await this.fetcher(new URL(route, base), { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json', Origin: new URL(base).origin }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(body === undefined ? 12000 : 360000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || result.error || 'DreamSkin 请求失败。');
    return result;
  }
  async status() {
    let base;
    let failure;
    try { base = await this.connection(); if(base) return { availability: 'reachable', ...await this.request(base, 'api/connection') }; } catch(e) { failure = e.message; }
    let availability;
    try { availability = pluginSkinState(await this.getPlugins()); } catch { availability = 'unknown'; }
    if (availability === 'enabled') availability = 'unreachable';
    return { availability, enabled: null, phase: availability, message: failure || ({ absent: '未安装 DreamSkin，可直接启动 Codex。', disabled: 'DreamSkin 插件已停用，可直接启动 Codex。', unreachable: 'DreamSkin 已安装，但服务暂不可达。请打开 DreamSkin 工作台后重试。', unknown: '无法确认 DreamSkin 状态。请检查 NovaDesk 插件列表。' })[availability] };
  }
  async enable({ restartToken } = {}) {
    const base = await this.connection();
    if (!base) throw new Error('DreamSkin 服务尚未建立连接。请打开 DreamSkin 工作台。');
    return this.request(base, 'api/enable', restartToken ? { restartToken } : {});
  }
  async shortcut() {
    const base = await this.connection();
    if (!base) throw new Error('DreamSkin 服务尚未建立连接。');
    return this.request(base, 'api/shortcut', {});
  }
}
