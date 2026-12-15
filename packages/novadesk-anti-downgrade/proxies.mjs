import { readFile, readdir } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DEFAULT_PROFILE } from './profile.mjs';
import {
  clashBaseDir,
  DEFAULT_SYNC_INTERVAL_MS,
  syncConfiguredSubscriptions,
  listClashSubscriptionNodes,
  resolveClashSubscriptionNode,
  allocateCustomPort,
  applyCustomNodesToClash,
} from './clash-pool.mjs';

const EXPIRY_WARN_DAYS = 7;
const META_TTL_MS = 15_000;

export function normalizeProxyInput(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^direct$/i.test(value)) return 'direct';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  let parsed;
  try { parsed = new URL(withScheme); } catch { throw Error('代理地址格式无效，例如 http://127.0.0.1:17901'); }
  if (!['http:', 'https:', 'socks5:', 'socks5h:', 'socks4:'].includes(parsed.protocol)) {
    throw Error('代理协议仅支持 http://、https:// 或 socks5://');
  }
  if (!parsed.hostname || !parsed.port) {
    throw Error('代理地址必须包含主机与端口，例如 http://127.0.0.1:17901');
  }
  return parsed.href.replace(/\/$/, '');
}

async function readClashExpiries() {
  const map = new Map();
  try {
    const raw = await readFile(join(clashBaseDir(), 'profiles.yaml'), 'utf8');
    let parsed;
    if (typeof Bun !== 'undefined' && Bun.YAML?.parse) {
      parsed = Bun.YAML.parse(raw);
    }
    if (parsed && Array.isArray(parsed.items)) {
      for (const item of parsed.items) {
        if (!item?.uid) continue;
        const expireSec = Number(item?.extra?.expire || 0);
        if (expireSec > 0) {
          map.set(item.uid, {
            uid: item.uid,
            profileName: String(item.name || item.uid).replace(/^['"]+|['"]+$/g, ''),
            expireMs: expireSec * 1000,
          });
        }
      }
      return map;
    }
  } catch {}
  return map;
}

function resolveChain(proxies, startName) {
  const seen = new Set();
  let curName = startName;
  let leafNode = '';
  let frontProxy = '';
  for (let i = 0; i < 6 && curName && !seen.has(curName); i++) {
    seen.add(curName);
    const info = proxies[curName];
    if (!info) break;
    if (typeof info.now === 'string' && info.now) {
      curName = info.now;
      continue;
    }
    leafNode = curName;
    break;
  }
  if (!leafNode) leafNode = curName || '';
  const leaf = proxies[leafNode];
  const rawDialer = String(leaf?.['dialer-proxy'] || '').trim();
  if (rawDialer) {
    let dialerCur = rawDialer;
    const seenDialer = new Set();
    for (let i = 0; i < 6 && dialerCur && !seenDialer.has(dialerCur); i++) {
      seenDialer.add(dialerCur);
      const dInfo = proxies[dialerCur];
      if (!dInfo) break;
      if (typeof dInfo.now === 'string' && dInfo.now) {
        dialerCur = dInfo.now;
        continue;
      }
      break;
    }
    frontProxy = dialerCur || rawDialer;
  }
  return { now: leafNode, frontProxy, rawDialer };
}

function formatFrontInfo(frontProxy, frontLabels = {}) {
  if (!frontProxy) return { short: '', label: '', isFallback: false };
  const mapped = frontLabels?.[frontProxy];
  if (mapped) {
    return {
      short: mapped.short || frontProxy.slice(0, 8),
      label: mapped.long || mapped.short || frontProxy,
      isFallback: mapped.primary === false,
    };
  }
  const hasPrimaryDefined = Object.values(frontLabels || {}).some(v => v?.primary === true);
  const short = /香港|hk/i.test(frontProxy) ? '香港前置' : frontProxy.slice(0, 8);
  return {
    short,
    label: frontProxy,
    isFallback: hasPrimaryDefined,
  };
}

async function clashPipeInfo() {
  if (process.platform !== 'win32') return null;
  const pipes = await readdir('\\\\.\\pipe\\');
  const prod = pipes.find(p => /^verge-mihomo-production-/i.test(p)) || pipes.find(p => /^verge-mihomo-/i.test(p));
  if (!prod) return null;
  let secret = '';
  try {
    const cfg = await readFile(join(clashBaseDir(), 'clash-verge.yaml'), 'utf8');
    secret = cfg.match(/^secret:\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') || '';
  } catch {}
  return { socketPath: `\\\\.\\pipe\\${prod}`, secret };
}

async function clashPipeRequest(path, method = 'GET', bodyObj = null) {
  const info = await clashPipeInfo();
  if (!info) throw Error('未检测到运行中的 Clash Verge 内核管道');
  const body = bodyObj ? JSON.stringify(bodyObj) : '';
  return new Promise((resolve, reject) => {
    const headers = {};
    if (info.secret) headers.Authorization = `Bearer ${info.secret}`;
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const req = http.request({
      socketPath: info.socketPath,
      path,
      method,
      timeout: method === 'PUT' && path.startsWith('/configs') ? 8000 : 2500,
      headers,
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(Error(`Clash API HTTP ${res.statusCode}: ${data.slice(0, 120)}`));
        if (!data) return resolve({});
        try { resolve(JSON.parse(data)); } catch { resolve({}); }
      });
    });
    req.on('timeout', () => { req.destroy(Error('Clash API 超时')); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function detectFrontMode(proxies, frontModes) {
  if (!frontModes || typeof frontModes !== 'object') return '';
  for (const [mode, pairs] of Object.entries(frontModes)) {
    if (!Array.isArray(pairs) || !pairs.length) continue;
    const present = pairs.filter(([g]) => proxies[g]);
    if (present.length && present.every(([g, target]) => proxies[g]?.now === target)) return mode;
  }
  return 'mixed';
}

async function readClashGroupSelections(groupNames, profile) {
  const result = new Map();
  let frontMode = '';
  let hasPoolDialer = false;
  let clashDetected = false;
  if (process.platform !== 'win32') return { groups: result, frontMode, hasPoolDialer, clashDetected };
  try {
    const payload = await clashPipeRequest('/proxies', 'GET');
    const proxies = payload?.proxies || {};
    clashDetected = Object.keys(proxies).length > 0;
    frontMode = detectFrontMode(proxies, profile?.frontModes);
    if (profile?.poolDialer && proxies[profile.poolDialer]) hasPoolDialer = true;
    for (const g of groupNames) {
      const info = proxies[g];
      if (!info) continue;
      const chain = resolveChain(proxies, g);
      const formatted = formatFrontInfo(chain.frontProxy, profile?.frontLabels);
      result.set(g, {
        now: chain.now || info.now || '',
        frontProxy: chain.frontProxy,
        frontShort: formatted.short,
        frontLabel: formatted.label,
        frontIsFallback: formatted.isFallback,
        rawDialer: chain.rawDialer,
        all: Array.isArray(info.all) ? info.all : [],
        type: info.type || '',
      });
    }
  } catch {}
  return { groups: result, frontMode, hasPoolDialer, clashDetected };
}

async function probeSingleProxy(proxyUrl) {
  const started = Date.now();
  try {
    const res = await fetch('https://chatgpt.com/cdn-cgi/trace', {
      proxy: proxyUrl,
      signal: AbortSignal.timeout(8_000),
      redirect: 'error',
    });
    const ms = Date.now() - started;
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, ms, ip: '', loc: '', colo: '', error: `HTTP ${res.status}`, checkedAt: new Date().toISOString() };
    }
    const ip = text.match(/^ip=(.+)$/m)?.[1]?.trim() || '';
    const loc = text.match(/^loc=(.+)$/m)?.[1]?.trim() || '';
    const colo = text.match(/^colo=(.+)$/m)?.[1]?.trim() || '';
    return { ok: true, ms, ip, loc, colo, error: '', checkedAt: new Date().toISOString() };
  } catch (e) {
    return {
      ok: false,
      ms: Date.now() - started,
      ip: '',
      loc: '',
      colo: '',
      error: String(e?.message || e || '连接失败').slice(0, 140),
      checkedAt: new Date().toISOString(),
    };
  }
}

function inferRegion(item) {
  if (item.region) return item.region;
  const text = `${item.name || ''} ${item.note || ''}`;
  if (/台湾|台灣|\bTW\b/i.test(text)) return 'TW';
  if (/美国|美國|\bUS\b|纽约|洛杉矶/i.test(text)) return 'US';
  if (/日本|东京|\bJP\b/i.test(text)) return 'JP';
  if (/新加坡|狮城|\bSG\b/i.test(text)) return 'SG';
  if (/香港|\bHK\b/i.test(text)) return 'HK';
  return 'OTHER';
}

export class ProxyPoolMonitor {
  constructor(state, save, now = () => Date.now(), profile = DEFAULT_PROFILE) {
    this.state = state;
    this.save = save;
    this.now = now;
    this.profile = profile || DEFAULT_PROFILE;
    this.maxPerProxy = Math.max(1, Number(this.profile.maxPerProxy || 3));
    this.hasSync = Boolean(this.profile.subscriptionSync?.sources?.length);
    this.syncIntervalMs = Math.max(5, Number(this.profile.subscriptionSync?.intervalMinutes || 30)) * 60_000 || DEFAULT_SYNC_INTERVAL_MS;
    this.health = new Map();
    this.expiries = new Map();
    this.clashGroups = new Map();
    this.frontMode = '';
    this.hasPoolDialer = Boolean(this.profile.poolDialer);
    this.clashDetected = false;
    this.checking = false;
    this.syncing = false;
    this.syncTimer = null;
    this.initSyncTimer = null;
    this.nextSyncAt = 0;
    this.lastCheckedAt = '';
    this.lastMetaAt = 0;
    this.closed = false;

    const existing = Array.isArray(state.proxyPool) ? state.proxyPool : [];
    const custom = existing.filter(i => i?.id && i.id.startsWith('proxy-'));
    const presets = Array.isArray(this.profile.presetProxies) ? this.profile.presetProxies : [];
    state.proxyPool = [...presets.map(item => ({ ...item })), ...custom];
    if (!Array.isArray(state.customClashNodes)) state.customClashNodes = [];
    if (!state.twHinetSync || typeof state.twHinetSync !== 'object') {
      state.twHinetSync = { autoEnabled: true, lastAt: '', lastResult: null, lastError: '' };
    } else if (typeof state.twHinetSync.autoEnabled !== 'boolean') {
      state.twHinetSync.autoEnabled = true;
    }
  }

  list() {
    return Array.isArray(this.state.proxyPool) ? this.state.proxyPool : [];
  }

  async updateProfile(nextProfile) {
    this.profile = nextProfile || DEFAULT_PROFILE;
    this.maxPerProxy = Math.max(1, Number(this.profile.maxPerProxy || 3));
    this.hasSync = Boolean(this.profile.subscriptionSync?.sources?.length);
    this.syncIntervalMs = Math.max(5, Number(this.profile.subscriptionSync?.intervalMinutes || 30)) * 60_000 || DEFAULT_SYNC_INTERVAL_MS;
    this.hasPoolDialer = Boolean(this.profile.poolDialer);
    this._scheduleSync();
    await this.refreshMetadata(true).catch(() => {});
  }

  async listClashDialerCandidates() {
    if (process.platform !== 'win32') return [];
    try {
      const payload = await clashPipeRequest('/proxies', 'GET');
      const proxies = payload?.proxies || {};
      const skip = new Set(['GLOBAL', 'DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);
      const list = [];
      for (const [name, info] of Object.entries(proxies)) {
        if (!name || skip.has(name) || /^出口/.test(name) || /^自定义-\d+/.test(name)) continue;
        const type = String(info?.type || '');
        if (['Selector', 'Fallback', 'URLTest', 'Socks5', 'Http', 'Vless', 'Vmess', 'Trojan', 'Shadowsocks', 'Hysteria2', 'AnyTLS'].includes(type)) {
          list.push({ name, type, isGroup: ['Selector', 'Fallback', 'URLTest'].includes(type) });
        }
      }
      list.sort((a, b) => (a.isGroup === b.isGroup ? 0 : a.isGroup ? -1 : 1) || a.name.localeCompare(b.name));
      return list;
    } catch {
      return [];
    }
  }

  _scheduleSync() {
    clearTimeout(this.initSyncTimer);
    clearInterval(this.syncTimer);
    this.initSyncTimer = null;
    this.syncTimer = null;
    this.nextSyncAt = 0;
    if (this.closed || !this.hasSync || this.state.twHinetSync?.autoEnabled === false) return;
    const now = this.now();
    const lastMs = Date.parse(this.state.twHinetSync?.lastAt || '') || 0;
    const dueIn = !lastMs || now - lastMs >= this.syncIntervalMs
      ? 10_000
      : Math.max(10_000, this.syncIntervalMs - (now - lastMs));
    this.nextSyncAt = now + dueIn;
    this.initSyncTimer = setTimeout(() => {
      this.initSyncTimer = null;
      if (this.closed || !this.hasSync || this.state.twHinetSync?.autoEnabled === false) return;
      void this.syncSubscriptions({ manual: false, forceReload: false }).catch(() => {});
      this.nextSyncAt = this.now() + this.syncIntervalMs;
      this.syncTimer = setInterval(() => {
        if (this.closed || !this.hasSync || this.state.twHinetSync?.autoEnabled === false) return;
        this.nextSyncAt = this.now() + this.syncIntervalMs;
        void this.syncSubscriptions({ manual: false, forceReload: false }).catch(() => {});
      }, this.syncIntervalMs);
      this.syncTimer.unref?.();
    }, dueIn);
    this.initSyncTimer.unref?.();
  }

  start() {
    void this.refreshMetadata(true).catch(() => {});
    this._scheduleSync();
  }

  close() {
    this.closed = true;
    clearTimeout(this.initSyncTimer);
    clearInterval(this.syncTimer);
    this.initSyncTimer = null;
    this.syncTimer = null;
  }

  async setAutoSync(enabled) {
    if (!this.hasSync) throw Error('当前未配置定时同步订阅');
    if (!this.state.twHinetSync || typeof this.state.twHinetSync !== 'object') {
      this.state.twHinetSync = { autoEnabled: !!enabled, lastAt: '', lastResult: null, lastError: '' };
    } else {
      this.state.twHinetSync.autoEnabled = !!enabled;
    }
    this._scheduleSync();
    await this.save();
    return this.state.twHinetSync.autoEnabled;
  }

  async syncSubscriptions({ manual = false, forceReload = false } = {}) {
    if (!this.hasSync) throw Error('当前未配置需要同步的订阅源');
    if (this.syncing) throw Error('正在同步订阅，请稍候');
    this.syncing = true;
    try {
      const result = await syncConfiguredSubscriptions({
        profile: this.profile,
        clashPipeRequest: process.platform === 'win32' ? clashPipeRequest : null,
        forceReload: manual ? true : forceReload,
        customClashNodes: Array.isArray(this.state.customClashNodes) ? this.state.customClashNodes : [],
      });
      this.state.twHinetSync = {
        ...(this.state.twHinetSync || {}),
        autoEnabled: this.state.twHinetSync?.autoEnabled !== false,
        lastAt: result.at,
        lastResult: result,
        lastError: result.reloadError || (result.partial ? result.sources.filter(s => !s.ok).map(s => `${s.label}:${s.error}`).join('；') : ''),
      };
      await this.save().catch(() => {});
      await this.refreshMetadata(true).catch(() => {});
      if (this.state.twHinetSync.autoEnabled) this._scheduleSync();
      return result;
    } catch (e) {
      const msg = String(e?.message || e || '同步失败').slice(0, 200);
      this.state.twHinetSync = {
        ...(this.state.twHinetSync || {}),
        autoEnabled: this.state.twHinetSync?.autoEnabled !== false,
        lastAt: new Date(this.now()).toISOString(),
        lastError: msg,
      };
      await this.save().catch(() => {});
      throw e;
    } finally {
      this.syncing = false;
    }
  }

  async refreshMetadata(force = false) {
    const now = this.now();
    if (!force && now - this.lastMetaAt < META_TTL_MS) return;
    this.lastMetaAt = now;
    const items = this.list();
    const groups = items.map(i => i.clashGroup).filter(Boolean);
    const [expiries, clashState] = await Promise.all([
      readClashExpiries(),
      readClashGroupSelections(groups, this.profile),
    ]);
    this.expiries = expiries;
    this.clashGroups = clashState.groups;
    this.frontMode = clashState.frontMode;
    this.hasPoolDialer = clashState.hasPoolDialer;
    this.clashDetected = clashState.clashDetected;
  }

  async setFrontMode(mode) {
    const frontModes = this.profile?.frontModes;
    if (!frontModes || !Array.isArray(frontModes[mode])) throw Error('当前未配置该前置模式');
    const currentProxies = (await clashPipeRequest('/proxies', 'GET').catch(() => ({})))?.proxies || {};
    const targets = frontModes[mode].filter(([group, choice]) => {
      const g = currentProxies[group];
      return g && Array.isArray(g.all) && g.all.includes(choice);
    });
    if (!targets.length) throw Error('未检测到可切换的前置策略组');
    const results = await Promise.allSettled(
      targets.map(([group, choice]) => clashPipeRequest(`/proxies/${encodeURIComponent(group)}`, 'PUT', { name: choice }))
    );
    const failed = results.find(r => r.status === 'rejected');
    await this.refreshMetadata(true);
    if (failed) throw Error(`切换前置失败：${failed.reason?.message || failed.reason}`);
    return this.frontMode;
  }

  async checkAll() {
    if (this.checking) return;
    this.checking = true;
    try {
      await this.refreshMetadata(true);
      const items = this.list().slice();
      await Promise.allSettled(items.map(async item => {
        const res = await probeSingleProxy(item.url);
        this.health.set(item.url, res);
      }));
      this.lastCheckedAt = new Date(this.now()).toISOString();
    } finally {
      this.checking = false;
    }
  }

  async add({ name, url, note = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 40) throw Error('代理名称需为 1-40 字');
    const cleanUrl = normalizeProxyInput(url);
    if (!cleanUrl || cleanUrl === 'direct') throw Error('请输入有效的代理地址，例如 http://127.0.0.1:17901');
    const cleanNote = String(note || '').trim().slice(0, 80);
    const items = this.list();
    if (items.some(i => i.url.toLowerCase() === cleanUrl.toLowerCase())) {
      throw Error('该代理地址已在列表中');
    }
    const entry = {
      id: `proxy-${randomBytes(4).toString('hex')}`,
      name: cleanName,
      region: inferRegion({ name: cleanName, note: cleanNote }),
      url: cleanUrl,
      clashGroup: '',
      clashProfileUid: '',
      note: cleanNote,
    };
    this.state.proxyPool = [...items, entry];
    await this.save();
    return entry;
  }

  async listClashNodes() {
    return listClashSubscriptionNodes(this.list(), this.state.customClashNodes || [], this.profile);
  }

  async addFromClash({ profileUid, nodeName, displayName = '', useFront = true } = {}) {
    const cleanUid = String(profileUid || '').trim();
    const cleanNodeName = String(nodeName || '').trim();
    if (!cleanUid || !cleanNodeName) throw Error('请选择一个 Clash 订阅节点');
    const customList = Array.isArray(this.state.customClashNodes) ? this.state.customClashNodes : [];
    if (customList.some(c => c.clashProfileUid === cleanUid && c.sourceNodeName === cleanNodeName)) {
      throw Error('该订阅节点已经添加到代理池中');
    }
    const resolved = await resolveClashSubscriptionNode(cleanUid, cleanNodeName);
    const startPort = (this.profile.presetProxies?.length || 0) > 0 ? 17909 : 17901;
    const port = await allocateCustomPort(this.list(), customList, startPort);
    const id = `proxy-${randomBytes(4).toString('hex')}`;
    const name = String(displayName || '').trim().slice(0, 40) || resolved.suggestedName;
    const clashGroup = `出口-自定义-${port}`;
    const clashNodeName = `自定义-${port}`;
    const listenerName = `codex-custom-${port}`;
    const url = `http://127.0.0.1:${port}`;

    const customSpec = {
      id,
      port,
      listenerName,
      clashGroup,
      clashNodeName,
      clashProfileUid: resolved.profileUid,
      profileName: resolved.profileName,
      sourceNodeName: resolved.sourceNodeName,
      useFront: useFront !== false,
      nodeConfig: resolved.nodeConfig,
    };
    const nextCustom = [...customList, customSpec];
    await applyCustomNodesToClash({
      customClashNodes: nextCustom,
      clashPipeRequest: process.platform === 'win32' ? clashPipeRequest : null,
      profile: this.profile,
    });

    const entry = {
      id,
      name,
      region: resolved.region,
      url,
      clashGroup,
      clashProfileUid: resolved.profileUid,
      sourceNodeName: resolved.sourceNodeName,
      note: `${resolved.profileName} · ${resolved.sourceNodeName}`.slice(0, 80),
    };
    this.state.customClashNodes = nextCustom;
    this.state.proxyPool = [...this.list(), entry];
    await this.save();
    await this.refreshMetadata(true).catch(() => {});
    return entry;
  }

  async remove(id) {
    const targetId = String(id || '').trim();
    const items = this.list();
    const next = items.filter(i => i.id !== targetId);
    if (next.length === items.length) throw Error('未找到该代理');
    const customList = Array.isArray(this.state.customClashNodes) ? this.state.customClashNodes : [];
    const hadCustom = customList.some(c => c.id === targetId);
    const nextCustom = hadCustom ? customList.filter(c => c.id !== targetId) : customList;
    if (hadCustom) {
      await applyCustomNodesToClash({
        customClashNodes: nextCustom,
        clashPipeRequest: process.platform === 'win32' ? clashPipeRequest : null,
        profile: this.profile,
      });
      this.state.customClashNodes = nextCustom;
    }
    this.state.proxyPool = next;
    await this.save();
    if (hadCustom) await this.refreshMetadata(true).catch(() => {});
  }

  snapshot(accounts = [], providerProxy = '', guardAccounts = {}) {
    const now = this.now();
    const maxPer = this.maxPerProxy;
    const isLiveAcc = acc => {
      const sa = guardAccounts?.[acc.user] || {};
      return !acc.paused && !!(acc.on || acc.active) && !acc.lapsed && !acc.error && !sa.authRequired && !sa.guardPaused;
    };
    const boundByUrl = new Map();
    const activeByUrl = new Map();
    let unassignedCount = 0;
    for (const acc of accounts) {
      const p = String(acc.proxy || '').trim();
      if (!p) { unassignedCount++; continue; }
      if (p === 'direct') continue;
      const key = p.toLowerCase();
      const list = boundByUrl.get(key) || [];
      list.push(acc.user);
      boundByUrl.set(key, list);
      if (isLiveAcc(acc)) activeByUrl.set(key, (activeByUrl.get(key) || 0) + 1);
    }

    const alerts = [];
    const seenExpiryProfiles = new Set();
    let overflowCount = 0;
    const items = this.list().map(item => {
      const urlKey = item.url.toLowerCase();
      const boundUsers = boundByUrl.get(urlKey) || [];
      if (boundUsers.length > maxPer) overflowCount += boundUsers.length - maxPer;
      const activeBoundCount = activeByUrl.get(urlKey) || 0;
      const health = this.health.get(item.url) || null;
      const exp = item.clashProfileUid ? this.expiries.get(item.clashProfileUid) : null;
      let expiry = null;
      if (exp) {
        const diffDays = Math.ceil((exp.expireMs - now) / 86_400_000);
        expiry = {
          profileName: exp.profileName,
          expireAt: new Date(exp.expireMs).toISOString(),
          daysLeft: diffDays,
          expired: diffDays <= 0,
          expiringSoon: diffDays > 0 && diffDays <= EXPIRY_WARN_DAYS,
        };
        if (!seenExpiryProfiles.has(item.clashProfileUid)) {
          if (expiry.expired) {
            seenExpiryProfiles.add(item.clashProfileUid);
            alerts.push({ level: 'bad', text: `${exp.profileName} 订阅已到期，请续费更新订阅或切换代理` });
          } else if (expiry.expiringSoon) {
            seenExpiryProfiles.add(item.clashProfileUid);
            alerts.push({ level: 'warn', text: `${exp.profileName} 还有 ${diffDays} 天到期（${new Date(exp.expireMs).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}）` });
          }
        }
      }
      if (health && !health.ok) {
        alerts.push({
          level: 'bad',
          text: `${item.name}（${item.url.replace(/^https?:\/\//, '')}）测速失败${boundUsers.length ? `，影响 ${boundUsers.length} 个已绑定账号` : ''}：${health.error || '不可达'}`,
        });
      }
      const clash = item.clashGroup ? this.clashGroups.get(item.clashGroup) || null : null;
      return {
        ...item,
        region: inferRegion(item),
        boundCount: boundUsers.length,
        activeBoundCount,
        boundUsers,
        health,
        expiry,
        clashNow: clash?.now || '',
        frontProxy: clash?.frontProxy || '',
        frontShort: clash?.frontShort || '',
        frontLabel: clash?.frontLabel || '',
        frontIsFallback: !!clash?.frontIsFallback,
      };
    });

    const syncState = this.state.twHinetSync || {};
    const syncCfg = this.profile.subscriptionSync || {};
    return {
      providerProxy: String(providerProxy || '').trim(),
      frontMode: this.frontMode,
      frontOptions: Array.isArray(this.profile.frontOptions) ? this.profile.frontOptions : [],
      hasPoolDialer: this.hasPoolDialer,
      clashDetected: this.clashDetected,
      maxPerProxy: maxPer,
      unassignedCount,
      overflowCount,
      items,
      alerts,
      checking: this.checking,
      lastCheckedAt: this.lastCheckedAt,
      subSync: {
        configured: this.hasSync,
        buttonLabel: syncCfg.buttonLabel || '同步订阅',
        summaryLabel: syncCfg.summaryLabel || '订阅',
        autoEnabled: syncState.autoEnabled !== false,
        intervalMinutes: Math.round(this.syncIntervalMs / 60_000),
        syncing: this.syncing,
        lastAt: syncState.lastAt || '',
        nextAt: this.nextSyncAt ? new Date(this.nextSyncAt).toISOString() : '',
        lastResult: syncState.lastResult || null,
        lastError: syncState.lastError || '',
      },
    };
  }

  planAutoAssign(accounts = [], guardAccounts = {}, manualUsers = new Set()) {
    const items = this.list();
    if (!items.length) throw Error('代理池为空，请先点击「+ 添加代理」添加出口');
    const maxPer = this.maxPerProxy;
    const candidates = items.filter(item => {
      const h = this.health.get(item.url);
      if (h && !h.ok) return false;
      const exp = item.clashProfileUid ? this.expiries.get(item.clashProfileUid) : null;
      if (exp && exp.expireMs <= this.now()) return false;
      return true;
    });
    const pool = candidates.length ? candidates : items;
    const regionRank = r => r === 'TW' ? 0 : r === 'US' ? 1 : 2;

    const isLiveAcc = acc => {
      const sa = guardAccounts?.[acc.user] || {};
      return !acc.paused && !!(acc.on || acc.active) && !acc.lapsed && !acc.error && !sa.authRequired && !sa.guardPaused;
    };
    const isPausedAcc = acc => {
      const sa = guardAccounts?.[acc.user] || {};
      return !isLiveAcc(acc) && !(sa.authRequired || acc.lapsed || acc.error) && (sa.guardPaused || acc.paused);
    };

    const load = new Map(pool.map((item, idx) => [
      item.url.toLowerCase(),
      { url: item.url, idx, regionRank: regionRank(inferRegion(item)), active: 0, total: 0, members: [] },
    ]));
    const toAssign = [];
    for (const acc of accounts) {
      const normUser = acc.user.trim().toLowerCase();
      const tier = isLiveAcc(acc) ? 0 : isPausedAcc(acc) ? 1 : 2;
      const p = String(acc.proxy || '').trim();
      if (p) {
        const slot = load.get(p.toLowerCase());
        if (slot) {
          slot.members.push({ user: acc.user, normUser, tier, live: tier === 0, manual: manualUsers.has(normUser) });
          slot.total++;
          if (tier === 0) slot.active++;
        }
      } else {
        toAssign.push({ user: acc.user, normUser, tier, live: tier === 0, fromOverflow: false });
      }
    }

    for (const slot of load.values()) {
      if (slot.total <= maxPer) continue;
      slot.members.sort((a, b) => (a.manual ? 0 : 1) - (b.manual ? 0 : 1) || a.tier - b.tier || a.user.localeCompare(b.user));
      const kept = [];
      for (const m of slot.members) {
        if (kept.length < maxPer || m.manual) {
          kept.push(m);
        } else {
          toAssign.push({ ...m, fromOverflow: true });
        }
      }
      slot.members = kept;
      slot.total = kept.length;
      slot.active = kept.filter(m => m.live).length;
    }

    toAssign.sort((a, b) => a.tier - b.tier || a.user.localeCompare(b.user));
    const slots = [...load.values()];
    const assignments = {};
    let skippedOverflow = 0;

    for (const item of toAssign) {
      const available = slots.filter(s => s.total < maxPer);
      if (!available.length) {
        skippedOverflow++;
        continue;
      }
      const bestRegion = Math.min(...available.map(s => s.regionRank));
      const group = available.filter(s => s.regionRank === bestRegion);
      group.sort((a, b) => (item.live ? a.active - b.active : 0) || a.total - b.total || a.idx - b.idx);
      const picked = group[0];
      assignments[item.normUser] = picked.url;
      picked.total++;
      if (item.live) picked.active++;
    }
    return { assignments, skippedOverflow };
  }
}
