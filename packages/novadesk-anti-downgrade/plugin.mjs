import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Guard, PROBE, SUPPORTED_AGENTS, accountKey, configureProbe, live, parseAccountKey, probeHttpError, probeModelFor } from './engine.mjs';
import { Admission } from './admission.mjs';
import { ProbeNetwork } from './network.mjs';
import { RelayMonitor } from './relay.mjs';
import { codexRelayProbe } from './relay-codex.mjs';
import { ProxyPoolMonitor, normalizeProxyInput } from './proxies.mjs';
import { loadGuardProfile, saveGuardProfile, DEFAULT_PROFILE } from './profile.mjs';

export const VERSION = '2.1.0';
const PROBE_JSON_LIMIT = 65_536;
const PROBE_SSE_LIMIT = 2 * 1024 * 1024;

function extractOutputText(output) {
  if (!Array.isArray(output)) return '';
  const collect = items => {
    const parts = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (Array.isArray(item.content)) {
        for (const content of item.content) {
          if (content && typeof content.text === 'string' && content.type !== 'reasoning_text') parts.push(content.text);
        }
      } else if (typeof item.text === 'string' && item.type !== 'reasoning') {
        parts.push(item.text);
      }
    }
    return parts.join(' ').trim();
  };
  const messages = output.filter(item => item?.type === 'message');
  if (messages.length) {
    const text = collect(messages);
    if (text) return text;
  }
  return collect(output.filter(item => item?.type !== 'reasoning'));
}

function parseCompletedResponse(body) {
  if (!body || typeof body !== 'object') return { kind: 'transport', reason: '探针响应不是有效 JSON' };
  if (body.status && body.status !== 'completed') return { kind: 'transport', reason: `探针未正常完成：${body.status}` };
  const answer = (typeof body.output_text === 'string' && body.output_text.trim()
    ? body.output_text
    : extractOutputText(body.output)).trim();
  return { ok: true, responseId: typeof body.id === 'string' ? body.id : '', answer };
}

function looksLikeSSE(text) {
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  return /^(?:event:|data:|:)/m.test(trimmed);
}

function streamErrorResult(message) {
  const detail = String(message || '上游流式返回错误').trim().slice(0, 350);
  const classified = probeHttpError(502, detail);
  if (classified.kind !== 'transport') return classified;
  return { kind: 'transport', reason: `探针流式响应失败：${detail}` };
}

export async function readProbeResponse(res) {
  const reader = res.body?.getReader();
  if (!reader) return { kind: 'transport', reason: '探针响应没有正文' };

  const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
  const isHttpError = !res.ok;
  let sse = !isHttpError && contentType.includes('text/event-stream');

  const chunks = [];
  let bytes = 0;
  const decoder = new TextDecoder();
  let lineBuffer = '';
  let eventName = '';
  let dataLines = [];
  let responseId = '';
  let completed = null;
  let incomplete = null;
  let streamErr = '';
  let deltas = '';
  const doneTexts = [];
  const items = new Map();

  const dispatchEvent = () => {
    if (!dataLines.length) { eventName = ''; return; }
    const payload = dataLines.join('\n').trim();
    const currentEvent = eventName;
    eventName = '';
    dataLines = [];
    if (!payload || payload === '[DONE]') return;
    let ev;
    try { ev = JSON.parse(payload); } catch { return; }
    if (!ev || typeof ev !== 'object') return;
    const type = ev.type || currentEvent || '';
    if (typeof ev.response?.id === 'string' && ev.response.id) responseId = ev.response.id;
    else if (ev.object === 'response' && typeof ev.id === 'string' && ev.id) responseId = ev.id;

    if (type === 'response.output_text.delta' && typeof ev.delta === 'string') {
      deltas += ev.delta;
    } else if (type === 'response.output_text.done' && typeof ev.text === 'string') {
      doneTexts.push(ev.text);
    } else if (type === 'response.output_item.done' && ev.item && typeof ev.item === 'object') {
      const idx = Number.isInteger(ev.output_index) ? ev.output_index : items.size;
      items.set(idx, ev.item);
    } else if (type === 'response.completed') {
      completed = ev.response && typeof ev.response === 'object' ? ev.response : ev;
    } else if (type === 'response.incomplete') {
      incomplete = ev.response && typeof ev.response === 'object' ? ev.response : ev;
    } else if (type === 'response.failed' || type === 'error') {
      const errObj = ev.response?.error || (ev.error && typeof ev.error === 'object' ? ev.error : null);
      const code = errObj?.code || ev.code || '';
      const msg = errObj?.message || (typeof ev.error === 'string' ? ev.error : '') || ev.message || payload;
      streamErr = code && !String(msg).includes(code) ? `${code}: ${msg}` : msg;
    }
  };

  const feedSSE = text => {
    lineBuffer += text;
    let idx;
    while ((idx = lineBuffer.indexOf('\n')) !== -1) {
      let line = lineBuffer.slice(0, idx);
      lineBuffer = lineBuffer.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line) {
        dispatchEvent();
      } else if (line.startsWith(':')) {
        // SSE keepalive / comment
      } else if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        let value = line.slice(5);
        if (value.startsWith(' ')) value = value.slice(1);
        dataLines.push(value);
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (isHttpError) {
        if (bytes > PROBE_JSON_LIMIT) {
          const keep = PROBE_JSON_LIMIT - (bytes - value.byteLength);
          if (keep > 0) chunks.push(value.subarray(0, keep));
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
        continue;
      }
      if (!sse) {
        if (bytes > PROBE_JSON_LIMIT) {
          await reader.cancel().catch(() => {});
          return { kind: 'transport', reason: '探针响应超过 64 KiB，已停止' };
        }
        chunks.push(value);
        const buf = Buffer.concat(chunks);
        if (looksLikeSSE(buf.toString('utf8'))) {
          sse = true;
          chunks.length = 0;
          feedSSE(decoder.decode(buf, { stream: true }));
          if (streamErr) {
            await reader.cancel().catch(() => {});
            return streamErrorResult(streamErr);
          }
        }
        continue;
      }
      if (bytes > PROBE_SSE_LIMIT) {
        await reader.cancel().catch(() => {});
        return { kind: 'transport', reason: '探针流式响应超过 2 MiB，已停止' };
      }
      feedSSE(decoder.decode(value, { stream: true }));
      if (streamErr) {
        await reader.cancel().catch(() => {});
        return streamErrorResult(streamErr);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (isHttpError) {
    return probeHttpError(res.status, Buffer.concat(chunks).toString('utf8'));
  }

  if (!sse) {
    const text = Buffer.concat(chunks).toString('utf8');
    let body;
    try { body = JSON.parse(text); } catch { return { kind: 'transport', reason: '探针响应不是有效 JSON' }; }
    return parseCompletedResponse(body);
  }

  feedSSE(decoder.decode());
  if (lineBuffer) {
    const line = lineBuffer.endsWith('\r') ? lineBuffer.slice(0, -1) : lineBuffer;
    lineBuffer = '';
    if (line.startsWith('data:')) {
      let value = line.slice(5);
      if (value.startsWith(' ')) value = value.slice(1);
      dataLines.push(value);
    }
  }
  dispatchEvent();

  if (streamErr) return streamErrorResult(streamErr);
  if (completed) {
    if (completed.status && completed.status !== 'completed') {
      return { kind: 'transport', reason: `探针未正常完成：${completed.status}` };
    }
    const sortedItems = [...items.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => item);
    const answer = (
      (typeof completed.output_text === 'string' && completed.output_text.trim()) ||
      extractOutputText(completed.output) ||
      extractOutputText(sortedItems) ||
      doneTexts.join(' ').trim() ||
      deltas.trim()
    ).trim();
    return {
      ok: true,
      responseId: (typeof completed.id === 'string' && completed.id) || responseId || '',
      answer,
    };
  }
  if (incomplete) {
    const detail = incomplete.incomplete_details?.reason ? `（${incomplete.incomplete_details.reason}）` : '';
    return { kind: 'transport', reason: `探针未正常完成：incomplete${detail}` };
  }
  return { kind: 'transport', reason: '探针流式响应未收到完成事件' };
}

const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const DEFAULT_REVOKE_URL = 'https://auth.openai.com/oauth/revoke';
const ALREADY_REVOKED_CODE = /^(refresh_token_reused|refresh_token_expired|refresh_token_invalidated|token_revoked|invalid_token|invalid_grant)$/i;
const ALREADY_REVOKED_TEXT = /already been used|revoked|expired|invalidated/i;

function normalizeProxyUrl(raw) {
  const value = String(raw || '').trim();
  if (!value || /^direct$/i.test(value)) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  if (value.includes('=')) {
    const map = new Map();
    for (const part of value.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) map.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
    }
    const picked = map.get('https') || map.get('http') || map.get('socks');
    if (!picked) return '';
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(picked)) return picked;
    return `${map.has('https') || map.has('http') ? 'http' : 'socks5'}://${picked}`;
  }
  return `http://${value}`;
}

async function windowsSystemProxy() {
  if (process.platform !== 'win32') return '';
  const reg = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  try {
    const { stdout } = await promisify(execFile)(reg, ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { windowsHide: true, timeout: 5_000 });
    if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(stdout)) return '';
    const match = stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    return normalizeProxyUrl(match?.[1] || '');
  } catch { return ''; }
}

async function resolveRevokeProxy(dataDir, targetUrl, user = '') {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return '';
  } catch { return ''; }
  try {
    const providers = JSON.parse(await readFile(join(dataDir, 'providers.json'), 'utf8'));
    const codex = providers.providers?.find(p => p.id === 'codex');
    if (user && codex?.accountProxies) {
      const own = codex.accountProxies[user.trim().toLowerCase()];
      if (typeof own === 'string' && own.trim()) {
        return /^direct$/i.test(own.trim()) ? '' : normalizeProxyUrl(own);
      }
    }
    if (typeof codex?.proxy === 'string' && codex.proxy.trim()) {
      return /^direct$/i.test(codex.proxy.trim()) ? '' : normalizeProxyUrl(codex.proxy);
    }
  } catch {}
  try {
    const settings = JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8'));
    if (typeof settings?.proxy === 'string' && settings.proxy.trim()) return normalizeProxyUrl(settings.proxy);
  } catch {}
  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy;
  if (envProxy) return normalizeProxyUrl(envProxy);
  return windowsSystemProxy();
}

async function revokeOAuthTokens(dataDir, { refreshToken = '', accessToken = '', clientId = CODEX_CLIENT_ID, originator = '', user = '' } = {}) {
  const revokeUrl = process.env.CODEX_REVOKE_TOKEN_URL_OVERRIDE || DEFAULT_REVOKE_URL;
  const parsedUrl = new URL(revokeUrl);
  if (!['https:', 'http:'].includes(parsedUrl.protocol)) throw Error('Token 吊销地址无效');
  const proxy = await resolveRevokeProxy(dataDir, revokeUrl, user);
  const headers = { 'content-type': 'application/json', accept: '*/*', ...(originator ? { originator } : {}) };
  const revokeOne = async (tokenValue, hint) => {
    let res;
    try {
      res = await fetch(revokeUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        redirect: 'error',
        ...(proxy ? { proxy } : {}),
        headers,
        body: JSON.stringify({ token: tokenValue, token_type_hint: hint, client_id: clientId }),
      });
    } catch (e) {
      throw Error(`无法连接 OpenAI 吊销服务：${String(e.message || e).slice(0, 180)}`);
    }
    if (res.ok) return { alreadyInvalid: false };
    const text = await res.text().catch(() => '');
    let parsed; try { parsed = JSON.parse(text); } catch {}
    const code = String(parsed?.error?.code || (typeof parsed?.error === 'string' ? parsed.error : '') || '').trim();
    const message = String(parsed?.error?.message || parsed?.error_description || text || '').trim();
    if (res.status === 400 && (ALREADY_REVOKED_CODE.test(code) || ALREADY_REVOKED_TEXT.test(message))) {
      return { alreadyInvalid: true, code };
    }
    throw Error(`OpenAI 服务端吊销失败（HTTP ${res.status}）${code ? `：${code}` : message ? `：${message.slice(0, 140)}` : ''}`);
  };
  let primary;
  if (refreshToken) {
    primary = await revokeOne(refreshToken, 'refresh_token');
    if (accessToken) await revokeOne(accessToken, 'access_token').catch(() => {});
  } else {
    primary = await revokeOne(accessToken, 'access_token');
  }
  return { revoked: true, alreadyInvalid: !!primary.alreadyInvalid };
}

export const businessRequest = row => (row.agent === 'codex' || row.agent === 't3code')
  && !!String(row.native_session || row.session || '').trim()
  && ![row.session, row.native_session].some(s => /^(quota-probe\/|fp-)/.test(String(s || '')))
  && !/^(ambient_suggestions?|ambient_suggestion_safety|composer_predictions?|memory_consolidation|title_generation)$/.test(String(row.purpose || row.originator || row.source || ''));

const root = dirname(fileURLToPath(import.meta.url));
const defaultData = () => process.env.NOVADESK_CONFIG_DIR || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Programs', 'NovaDesk', 'data');

async function request(url, init = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'error', ...init });
  if (!res.ok) throw new Error(`本地服务 HTTP ${res.status}`);
  return res;
}

async function signInShell(url, command, failure) {
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', '$ErrorActionPreference = "Stop"; ' + command], {
      windowsHide: true, timeout: 10_000, env: { ...process.env, NOVADESK_SIGNIN_URL: url },
    });
  } catch { throw Error(failure); }
}

const openSignIn = url => signInShell(url, 'Start-Process -FilePath $env:NOVADESK_SIGNIN_URL', '无法打开默认浏览器，请从 NovaDesk 的供应商页重新登录');

function buildProviderSaveBody(p, nextAccountProxies) {
  const body = {
    id: p.id,
    models: Array.isArray(p.chosen) ? p.chosen : [],
    noModels: !!p.noModels,
    bestInFamily: !!p.bestInFamily,
    unlisted: !!p.unlisted,
    fallback: Array.isArray(p.fallback) ? p.fallback : [],
    proxy: typeof p.proxy === 'string' ? p.proxy : '',
    accountProxies: nextAccountProxies,
    pinUpstream: !!p.pinUpstream,
    unredacted: !!p.unredacted,
    countFree: !!p.countFree,
    billing: typeof p.billing === 'string' ? p.billing : '',
  };
  if (p.carriesCompaction) body.nativeCompaction = !!p.nativeCompaction;
  for (const key of ['hiddenDrawers', 'hiddenVideomakers', 'contexts', 'outputs', 'compacts', 'maxConcurrency', 'maxAccounts', 'queueLimit', 'queueWait', 'priceRate', 'rateWindows', 'modelPrefs', 'routing', 'affinity', 'sink']) {
    if (p[key] !== undefined) body[key] = p[key];
  }
  return body;
}

export function adapters(dataDir, client, openBrowser = openSignIn, getProfile = () => DEFAULT_PROFILE) {
  const gateway = (process.env.NOVADESK_ADDR ? `http://${process.env.NOVADESK_ADDR}` : 'http://127.0.0.1:3425').replace(/\/$/, '');
  let lastProviderProxy = '';

  async function native(path, body) {
    const conf = JSON.parse(await readFile(join(dataDir, 'web-page.json'), 'utf8'));
    if (conf.mode !== 'local' || !conf.key) throw Error('NovaDesk 本机管理接口未启用');
    const port = conf.port || 3430;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('本机管理端口无效');
    const res = await request(`http://127.0.0.1:${port}/api/${path}`, { method: body ? 'POST' : 'GET', headers: { cookie: `novadesk_web_${port}=${conf.key}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return res.status === 204 ? {} : res.json();
  }

  function mapCodexAccounts(body) {
    const codex = body?.providers?.find(p => p.id === 'codex');
    const codexList = codex?.account?.logins;
    if (!Array.isArray(codexList)) throw Error('本机管理接口没有返回 Codex 账号列表');
    lastProviderProxy = typeof codex.proxy === 'string' ? codex.proxy.trim() : '';
    const pick = (map, user) => map?.[user.trim().toLowerCase()];
    return codexList.map(a => ({
      ...Object.fromEntries(['user', 'on', 'active', 'paused', 'plan', 'lapsed', 'error', 'seen'].map(k => [k, a[k]])),
      agent: 'codex',
      key: accountKey('codex', a.user),
      proxy: String(pick(codex.accountProxies, a.user) || '').trim(),
      usageCap: pick(codex.accountCaps, a.user) || 0,
      windowCaps: pick(codex.accountWindowCaps, a.user) || {},
      windowAmounts: pick(codex.accountWindowAmounts, a.user) || {},
    }));
  }

  async function accounts() {
    return mapCodexAccounts(await native('providers'));
  }

  async function setAccountProxy(user, proxyValue) {
    const rawUser = parseAccountKey(user).user.trim();
    const normUser = rawUser.toLowerCase();
    const normalized = normalizeProxyInput(proxyValue);
    const body = await native('providers');
    const codex = body.providers?.find(p => p.id === 'codex');
    if (!codex || !Array.isArray(codex.account?.logins)) throw Error('未找到 Codex 供应商配置');
    if (!codex.account.logins.some(a => a.user.trim().toLowerCase() === normUser)) throw Error('账号不存在');
    const nextProxies = { ...(codex.accountProxies || {}) };
    if (normalized) nextProxies[normUser] = normalized;
    else delete nextProxies[normUser];
    const saveBody = buildProviderSaveBody(codex, nextProxies);
    const saved = await native('provider/save', saveBody);
    const afterCodex = saved?.providers?.find(p => p.id === 'codex');
    const applied = String(afterCodex?.accountProxies?.[normUser] || '').trim();
    if (applied !== normalized) {
      throw Error('NovaDesk 未确认代理配置变更，请稍后重试');
    }
    const nextAccounts = Array.isArray(afterCodex?.account?.logins) ? mapCodexAccounts(saved) : null;
    return { proxy: applied, accounts: nextAccounts };
  }

  async function setAccountProxiesBatch(assignmentsMap) {
    const entries = Object.entries(assignmentsMap || {});
    if (!entries.length) return { assignedCount: 0, accounts: null };
    const body = await native('providers');
    const codex = body.providers?.find(p => p.id === 'codex');
    if (!codex || !Array.isArray(codex.account?.logins)) throw Error('未找到 Codex 供应商配置');
    const nextProxies = { ...(codex.accountProxies || {}) };
    let assignedCount = 0;
    for (const [rawKey, rawProxy] of entries) {
      const normUser = String(rawKey || '').trim().toLowerCase();
      if (!normUser) continue;
      const normalized = normalizeProxyInput(rawProxy);
      if (!normalized || nextProxies[normUser] === normalized) continue;
      nextProxies[normUser] = normalized;
      assignedCount++;
    }
    if (!assignedCount) return { assignedCount: 0, accounts: mapCodexAccounts(body) };
    const saveBody = buildProviderSaveBody(codex, nextProxies);
    const saved = await native('provider/save', saveBody);
    const afterCodex = saved?.providers?.find(p => p.id === 'codex');
    const nextAccounts = Array.isArray(afterCodex?.account?.logins) ? mapCodexAccounts(saved) : null;
    return { assignedCount, accounts: nextAccounts };
  }

  async function setAccount(key, on, credential) {
    const { user } = parseAccountKey(key);
    const before = await accounts();
    if (!before.some(a => accountKey(a.agent, a.user) === key)) throw Error('账号不存在');
    const action = credential ? 'off-after-signout' : on ? 'on' : 'off';
    try {
      await native(`login/${action}`, { agent: 'codex', user, ...(credential ? { credential } : {}) });
    } catch (e) {
      // Graceful fallback for stock NovaDesk builds without login/off-after-signout
      if (action === 'off-after-signout' && /HTTP 404/.test(String(e?.message || ''))) {
        await native('login/off', { agent: 'codex', user });
      } else {
        throw e;
      }
    }
    const after = await accounts(), target = after.find(a => accountKey(a.agent, a.user) === key);
    const applied = credential ? target?.on === false && target.paused === true : target && live(target) === on;
    if (!applied) throw Error('NovaDesk 未确认账号开关改变');
    for (const a of before.filter(a => accountKey(a.agent, a.user) !== key)) {
      const b = after.find(b => accountKey(b.agent, b.user) === accountKey(a.agent, a.user));
      if (!b || live(a) !== live(b)) throw Error('其他账号启用状态改变，请核对 NovaDesk 供应商页');
    }
  }

  async function cards() { return (await (await request(`${gateway}/v1/novadesk/quotas?kept=1`)).json()).data || []; }

  async function usageTail() {
    let fh;
    try { fh = await open(join(dataDir, 'usage.jsonl'), 'r'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    try {
      const stat = await fh.stat(), size = Math.min(stat.size, 1_000_000), start = stat.size - size;
      const buf = Buffer.alloc(size), { bytesRead } = await fh.read(buf, 0, size, start);
      return buf.subarray(0, bytesRead).toString('utf8').split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
    } finally { await fh.close(); }
  }

  async function concurrency() { return (await request(`${gateway}/v1/novadesk/concurrency`)).json(); }

  function laneFor(row, rows, lanes) {
    const named = lanes[`${row.agent}@${row.user}`];
    return named || (rows.some(a => a.agent === row.agent && a.user === row.user && a.active) ? lanes[row.agent] : null);
  }

  const USAGE_TTL_MS = 20_000;
  let usageCache = null;
  let usageFetchedAt = 0;
  let usageInFlight = null;

  async function readSavedQuotas() {
    try {
      const saved = JSON.parse(await readFile(join(dataDir, 'quotas.json'), 'utf8'));
      return Object.entries(saved).filter(([key]) => key.startsWith('codex/')).map(([key, value]) => ({
        ...value.quota, user: key.slice(6), readAt: value.quota?.readAt || value.at,
      }));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  function refreshUsageInBackground() {
    if (usageInFlight) return usageInFlight;
    usageInFlight = (async () => {
      const [settings, quotas, savedCards] = await Promise.all([
        native('settings').catch(() => null),
        native('usage/quotas').catch(() => null),
        readSavedQuotas().catch(() => usageCache?.savedCards || []),
      ]);
      const next = {
        settings: settings
          ? { left: !!settings.quotaLeft, reads: settings.quotaReads || '', windows: settings.trayWindows?.codex || [] }
          : (usageCache?.settings || { left: false, reads: '', windows: [] }),
        cards: Array.isArray(quotas) ? quotas.filter(q => SUPPORTED_AGENTS.has(q.provider)) : (usageCache?.cards || []),
        savedCards,
        ...(Array.isArray(quotas) ? {} : { error: '暂时无法读取当前用量，显示上次读到的值' }),
      };
      usageCache = next;
      usageFetchedAt = Date.now();
      return next;
    })().finally(() => { usageInFlight = null; });
    return usageInFlight;
  }

  return {
    accounts, cards, setAccount, setAccountProxy, setAccountProxiesBatch,
    providerProxy: () => lastProviderProxy,
    refreshUsage: refreshUsageInBackground,
    async signIn(key) {
      const { user } = parseAccountKey(key);
      const signIn = await native('signin', { agent: 'codex', user });
      if (signIn.state !== 'waiting' || !/^[\w-]+$/.test(signIn.id || ''))
        throw Error('NovaDesk 未能启动浏览器登录');
      const url = new URL(signIn.url || 'about:blank');
      const okPath = url.pathname === '/oauth/authorize' || url.pathname === '/api/accounts/authorize';
      if (url.origin !== 'https://auth.openai.com' || !okPath || url.username || url.password)
        throw Error('NovaDesk 返回的登录地址无效');
      if (signIn.callbackBlocked)
        throw Error('登录回调端口不可用，请从 NovaDesk 的供应商页重新登录，以便粘贴回调地址');
      if (!signIn.opened) await openBrowser(url.href);
      return { id: signIn.id, url: url.href };
    },
    copySignIn: url => signInShell(url, 'Set-Clipboard -Value $env:NOVADESK_SIGNIN_URL', '无法复制登录链接，请重试'),
    async cancelSignIn(id) {
      if (!id) return;
      try { await native(`signin/${encodeURIComponent(id)}/cancel`, {}); } catch {}
    },
    async signInStatus(id) {
      try { return await native(`signin/${encodeURIComponent(id)}`); }
      catch (error) {
        if (error.message === '本地服务 HTTP 404') return { state: 'canceled' };
        throw error;
      }
    },
    async signOut(key) {
      const { user } = parseAccountKey(key);
      let logins;
      try { logins = JSON.parse(await readFile(join(dataDir, 'logins.json'), 'utf8')); }
      catch (e) { throw Error(`无法读取 NovaDesk 登录记录：${String(e.message || e).slice(0, 140)}`); }
      const entry = (Array.isArray(logins) ? logins : []).find(l => l.agent === 'codex' && l.user === user);
      if (!entry) throw Error('在 NovaDesk 登录记录中未找到该账号');
      const refreshToken = String(entry.auth?.tokens?.refresh_token || '').trim();
      const accessToken = String(entry.auth?.tokens?.access_token || '').trim();
      const credential = createHash('sha256').update(refreshToken + '\0' + accessToken).digest('hex');
      if (!refreshToken && !accessToken) {
        if (entry.lapsed) return { revoked: false, alreadyInvalid: true, credential };
        throw Error('该账号没有可吊销的 OAuth Token');
      }
      const revoked = await revokeOAuthTokens(dataDir, { refreshToken, accessToken, clientId: CODEX_CLIENT_ID, originator: 'codex_cli_rs', user });
      return { ...revoked, credential };
    },
    async relayTarget() {
      const profile = typeof getProfile === 'function' ? getProfile() : getProfile;
      const relayProvider = String(profile?.relay?.provider || '').trim();
      if (!relayProvider) return { active: false, generation: '' };
      const data = JSON.parse(await readFile(join(dataDir, 'providers.json'), 'utf8'));
      const p = data.providers?.find(p => p.id === relayProvider);
      return { active: !!(p && !p.off && p.key && p.responses), generation: createHash('sha256').update(JSON.stringify([p?.id || '', p?.key || '', p?.responses || '', p?.proxy || ''])).digest('hex') };
    },
    relayProbe: signal => {
      const profile = typeof getProfile === 'function' ? getProfile() : getProfile;
      return codexRelayProbe(gateway, signal, profile?.relay);
    },
    async listRelayProviders() {
      try {
        const data = JSON.parse(await readFile(join(dataDir, 'providers.json'), 'utf8'));
        return (data.providers || [])
          .filter(p => p && p.id && p.id !== 'codex' && p.responses)
          .map(p => ({ id: p.id, name: p.name || p.id, active: !p.off && !!p.key }));
      } catch {
        return [];
      }
    },
    async activity(now) {
      const result = {};
      for (const row of await usageTail()) {
        const at = Date.parse(row.t || '') + Math.max(0, Number(row.ms) || 0);
        if (!businessRequest(row) || !SUPPORTED_AGENTS.has(row.provider) || !row.providerAccount || !Number.isFinite(at) || now - at > PROBE.idleMs || at > now + 60_000) continue;
        const key = accountKey(row.provider, row.providerAccount);
        result[key] = Math.max(result[key] || 0, at);
      }
      const { data: lanes = {}, active = [] } = await concurrency();
      const activeProviders = new Set(active.filter(r => SUPPORTED_AGENTS.has(r.provider) && businessRequest(r)).map(r => r.provider));
      if (activeProviders.size && Object.keys(lanes).length) for (const row of await accounts()) {
        if (!activeProviders.has(row.agent)) continue;
        const lane = laneFor(row, [row], lanes);
        if (lane && (lane.busy > 0 || lane.waiting > 0)) result[accountKey(row.agent, row.user)] = now;
      }
      return result;
    },
    async usageView(force = false) {
      const now = Date.now();
      if (!force && usageCache && now - usageFetchedAt < USAGE_TTL_MS) {
        return { ...usageCache, refreshing: !!usageInFlight };
      }
      const job = refreshUsageInBackground();
      const raced = await Promise.race([
        job.then(value => ({ ready: true, value })),
        new Promise(resolve => setTimeout(() => resolve({ ready: false }), 150)),
      ]);
      if (raced.ready) return { ...raced.value, refreshing: false };
      if (usageCache) return { ...usageCache, refreshing: true };
      const [settings, savedCards] = await Promise.all([
        native('settings').catch(() => null),
        readSavedQuotas().catch(() => []),
      ]);
      return {
        settings: settings
          ? { left: !!settings.quotaLeft, reads: settings.quotaReads || '', windows: settings.trayWindows?.codex || [] }
          : { left: false, reads: '', windows: [] },
        cards: [],
        savedCards,
        refreshing: true,
      };
    },
    now: () => Date.now(),
    async probe(key) {
      const { user } = parseAccountKey(key);
      const model = probeModelFor(key);
      const session = `quota-probe/${randomBytes(12).toString('hex')}`;
      const res = await fetch(`${gateway}/v1/responses`, {
        method: 'POST', signal: AbortSignal.timeout(12_000), redirect: 'error',
        headers: { authorization: 'Bearer novadesk', accept: 'text/event-stream, application/json', 'content-type': 'application/json', 'X-NovaDesk-Account': encodeURIComponent(user), 'X-NovaDesk-Session': session },
        body: JSON.stringify({ model, input: PROBE.prompt, reasoning: { effort: 'low' }, stream: true, store: false, tools: [], max_output_tokens: 128 }),
      });
      const parsed = await readProbeResponse(res);
      if (!parsed.ok) return parsed;
      const responseId = parsed.responseId || ''; let actual;
      for (let n = 0; responseId && n < 10; n++) {
        actual = (await usageTail()).find(r => r.response_id === responseId && (!r.provider || r.provider === 'codex'));
        if (actual) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return { requestedAccount: user, account: actual?.providerAccount || '', responseId, answer: parsed.answer };
    },
    pause: key => setAccount(key, false),
    async notify(user, reason) { await client?.tui?.showToast?.({ body: { title: '防降智助手', message: `${user} 已暂停：${reason}`, variant: 'warning' } }); },
  };
}

export async function startService({ port = 3494, dataDir = defaultData(), deps, client, pollMs = 60_000, autoStart = true } = {}) {
  const file = join(dataDir, 'quota-guard.json');
  const routingFile = join(dataDir, 'quota-guard-routing.json');
  let state;
  try { state = JSON.parse(await readFile(file, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw Error('检查记录无法读取，已保留原文件：' + e.message); state = { schema: 2, enabled: true, accounts: {} }; }
  delete state.channelMode;
  delete state.bpsEnabled;
  delete state.bpsUsers;
  delete state.bpsRevoked;
  if (state.accounts && typeof state.accounts === 'object') {
    for (const key of Object.keys(state.accounts)) {
      if (key.startsWith('chatgpt-api:')) delete state.accounts[key];
    }
  }

  let writes = Promise.resolve(), lastRouting;
  const save = value => {
    const text = JSON.stringify(value, null, 2);
    const signedOut = Object.fromEntries(Object.entries(value.accounts || {})
      .filter(([user, account]) => !user.startsWith('chatgpt-api:') && account.authRequired && account.signedOutSeen)
      .map(([user, account]) => [user.toLowerCase(), account.signedOutSeen]));
    const routing = JSON.stringify({ enabled: value.routingFilter === true, signedOut, bps: {} });
    writes = writes.catch(() => {}).then(async () => {
      await mkdir(dataDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, text, { mode: 0o600 });
      await rename(tmp, file);
      if (routing !== lastRouting) {
        const routingTmp = `${routingFile}.${process.pid}.tmp`;
        await writeFile(routingTmp, routing, { mode: 0o600 });
        await rename(routingTmp, routingFile);
        lastRouting = routing;
      }
    });
    return writes;
  };

  let profile = await loadGuardProfile(dataDir);
  configureProbe(profile.probe);
  const io = deps || adapters(dataDir, client, openSignIn, () => profile), guard = new Guard(state, { ...io, save });
  const proxyPool = new ProxyPoolMonitor(state, () => guard.save(), io.now, profile);
  const network = new ProbeNetwork(state, io.now), admission = new Admission(guard, io, network);
  guard.deps.networkFailure = (user, reason) => network.failure(user, reason);
  guard.deps.activity = async () => admission.activity();
  guard.deps.externalProbeScheduler = true;

  const relayFile = join(dataDir, 'relay-probe.json');
  let relayState;
  try { relayState = JSON.parse(await readFile(relayFile, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw Error('中转探针记录无法读取'); relayState = { enabled: false, history: [] }; }
  let relayWrites = Promise.resolve();
  const relay = new RelayMonitor(relayState, {
    now: io.now,
    target: io.relayTarget || (async () => ({ active: false, generation: '' })),
    probe: io.relayProbe,
    save(value) {
      const text = JSON.stringify(value, null, 2);
      relayWrites = relayWrites.catch(() => {}).then(async () => {
        const tmp = `${relayFile}.${process.pid}.tmp`; await writeFile(tmp, text, { mode: 0o600 }); await rename(tmp, relayFile);
      });
      return relayWrites;
    },
  }, profile.relay);

  const token = randomBytes(32).toString('hex');
  const equal = s => { const b = Buffer.from(s); const a = Buffer.from(token); return a.length === b.length && timingSafeEqual(a, b); };
  let startingSignIn = false, pendingSignIn, finishingSignIn;

  async function restoreAccount(target) {
    const key = accountKey(target.agent, target.user);
    if (!live(target)) await io.setAccount(key, true);
    const a = guard.account(key);
    Object.assign(a, {
      enabled: true, guardPaused: false, pausePending: false, pauseCategory: '', authRequired: false,
      status: '已恢复', reason: '', probeStatus: '', probeResult: null, probePassedAt: 0,
      probeAt: 0, probeRetryAt: 0, admissionRetryAt: 0, admissionRetryKind: '',
    });
    delete a.pauseEvidence;
    delete a.signedOutSeen;
    await guard.save();
    guard.accounts = await io.accounts();
  }

  async function finishSignIn() {
    const pending = pendingSignIn;
    if (!pending || startingSignIn || guard.busy) return;
    if (Date.now() >= pending.expires) { pendingSignIn = undefined; return; }
    const result = await io.signInStatus(pending.id);
    if (pendingSignIn !== pending || ['waiting', 'installing'].includes(result.state)) return;
    if (result.state !== 'done') { pendingSignIn = undefined; return; }
    const accounts = await io.accounts();
    if (pendingSignIn !== pending || startingSignIn || guard.busy) return;
    const account = accounts.find(a => accountKey(a.agent, a.user) === pending.user);
    const name = parseAccountKey(pending.user).user.toLowerCase();
    const email = name.split(' · ')[0];
    const signedIn = result.user?.toLowerCase();
    const samePlan = result.plan && account?.plan && result.plan.toLowerCase() === account.plan.toLowerCase();
    const anotherWorkspace = accounts.some(a => a !== account && a.user.toLowerCase().split(' · ')[0] === email &&
      a.plan?.toLowerCase() === account?.plan?.toLowerCase());
    if (!account || account.lapsed || account.error || !account.seen || account.seen === pending.seen ||
        !(signedIn === name || signedIn === email && samePlan && !anotherWorkspace)) return;
    pendingSignIn = undefined;
    guard.busy = true;
    try { await restoreAccount(account); }
    catch (error) { guard.error = `登录后恢复失败：${error.message}`; return; }
    finally { guard.busy = false; }
    const key = accountKey(account.agent, account.user);
    await admission.ensure(key, true).catch(async error => {
      if (!guard.account(key).probeResult) {
        await guard.probeNote(key, '探针未执行', error.message, { probe: true, probeRoute: 'codex' });
      }
    });
  }

  function followSignIn() {
    if (!pendingSignIn || finishingSignIn) return finishingSignIn;
    finishingSignIn = finishSignIn().catch(() => {}).finally(() => { finishingSignIn = undefined; });
    return finishingSignIn;
  }

  let server;
  server = Bun.serve({ hostname: '127.0.0.1', port, idleTimeout: 30, async fetch(req) {
    const url = new URL(req.url), host = req.headers.get('host'), origin = req.headers.get('origin');
    const own = `http://127.0.0.1:${server.port}`;
    if (![new URL(own).host, `localhost:${server.port}`].includes(host)) return new Response('Invalid host', { status: 403 });
    if (origin && !['null', own, `http://localhost:${server.port}`].includes(origin)) return new Response('Invalid origin', { status: 403 });
    const headers = { 'cache-control': 'no-store', 'access-control-allow-origin': origin || own, 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-methods': 'GET, POST, OPTIONS', vary: 'Origin', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
    const json = (body, status = 200) => Response.json(body, { status, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (url.pathname === '/health') return json({ app: 'novadesk-quota-guard', version: VERSION });
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!equal((req.headers.get('authorization') || '').replace(/^Bearer /, ''))) return json({ error: 'Unauthorized' }, 401);

        if (url.pathname === '/api/relay/status' && req.method === 'POST') {
          const view = await relay.status(); return json({ ...view, history: undefined });
        }
        if (url.pathname === '/api/relay/enable' && req.method === 'POST') {
          const b = await req.json(); if (typeof b.enabled !== 'boolean') return json({ error: '开关值无效' }, 400);
          await relay.enabled(b.enabled); return json({ ok: true });
        }
        if (url.pathname === '/api/relay/bypass' && req.method === 'POST') {
          const b = await req.json(); if (typeof b.bypass !== 'boolean') return json({ error: '开关值无效' }, 400);
          await relay.bypass(b.bypass); return json({ ok: true });
        }
        if (url.pathname === '/api/relay/turn-switch' && req.method === 'POST') {
          const b = await req.json(); if (typeof b.enabled !== 'boolean') return json({ error: '开关值无效' }, 400);
          await relay.turnLimitSwitch(b.enabled); return json({ ok: true });
        }
        if (url.pathname === '/api/relay/check' && req.method === 'POST') {
          if (relay.state.bypass) return json({ error: '直接通过已开启，无需检测' }, 409);
          if (!relay.state.enabled) return json({ error: '请先开启中转探针监测' }, 409);
          void relay.tick(true).catch(e => console.warn('[relay-probe]', String(e.message).slice(0, 200)));
          return json({ ok: true });
        }

        if (url.pathname.startsWith('/api/business/') && req.method === 'POST') {
          const text = await req.text(); if (text.length > 4096) return json({ error: '请求过大' }, 413);
          const b = JSON.parse(text);
          if (typeof b.lease !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(b.lease)) return json({ error: '业务编号无效' }, 400);
          if (b.provider && b.provider !== 'codex') {
            return json({ allowed: true, lease: b.lease });
          }
          if (url.pathname === '/api/business/release') { admission.release(b.lease); return json({ ok: true }); }
          if (url.pathname === '/api/business/renew') { admission.renew(b.lease); return json({ ok: true }); }
          if (url.pathname === '/api/business/validate') {
            try { return json(await admission.validate(b.lease)); }
            catch (e) { return json({ allowed: false, code: e.code || 'account', reason: String(e.message || e).slice(0, 450) }, 409); }
          }
          if (url.pathname === '/api/business/acquire' && typeof b.user === 'string' && b.user.length <= 320) {
            try { return json(await admission.acquire(b.user, b.lease)); }
            catch (e) { return json({ allowed: false, code: e.code || 'account', reason: String(e.message || e).slice(0, 450) }, 409); }
          }
          return json({ error: '业务接口无效' }, 400);
        }

        if (url.pathname === '/api/proxies/clash-nodes' && req.method === 'GET') {
          const catalog = await proxyPool.listClashNodes();
          return json({ ok: true, ...catalog });
        }
        if (url.pathname === '/api/settings' && req.method === 'GET') {
          const [dialers, providers] = await Promise.all([
            proxyPool.listClashDialerCandidates(),
            io.listRelayProviders ? io.listRelayProviders() : Promise.resolve([]),
          ]);
          return json({
            ok: true,
            settings: {
              maxPerProxy: profile.maxPerProxy,
              probe: {
                model: PROBE.model,
                prompt: PROBE.prompt,
                answer: PROBE.answer,
                intervalMinutes: Math.round(PROBE.intervalMs / 60_000),
              },
              poolDialer: profile.poolDialer || '',
              relay: profile.relay?.provider ? {
                enabled: true,
                provider: profile.relay.provider,
                title: profile.relay.title || `${profile.relay.provider} 中转探针`,
                model: profile.relay.model || 'gpt-6.1-sol',
              } : {
                enabled: false,
                provider: '',
                title: '中转探针',
                model: 'gpt-6.1-sol',
              },
              subscriptionSync: profile.subscriptionSync ? {
                configured: true,
                intervalMinutes: Math.max(5, Number(profile.subscriptionSync.intervalMinutes || 30)),
                summaryLabel: profile.subscriptionSync.summaryLabel || '订阅',
                sourceCount: (profile.subscriptionSync.sources || []).length,
              } : {
                configured: false,
                intervalMinutes: 30,
                summaryLabel: '',
                sourceCount: 0,
              },
            },
            options: {
              clashDetected: proxyPool.clashDetected,
              dialers,
              providers,
            },
          });
        }

        if (url.pathname === '/api/state' && req.method === 'GET') {
          const metaJob = proxyPool.refreshMetadata().catch(() => {});
          await Promise.race([metaJob, new Promise(resolve => setTimeout(resolve, 120))]);
          if (!guard.accounts.length) {
            try { guard.accounts = await io.accounts(); } catch {}
          }
          let usage, usageError = '';
          try { usage = io.usageView ? await io.usageView() : { settings: { left: false, windows: [] }, cards: guard.cards }; }
          catch (e) { usageError = `用量读取失败：${String(e.message || e).slice(0, 200)}`; }
          usageError ||= usage?.error || '';
          const signIn = pendingSignIn && { user: pendingSignIn.user, expires: pendingSignIn.expires };
          return json({
            version: VERSION,
            relay: await relay.status(),
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
            state: { ...state, customClashNodes: undefined },
            accounts: guard.accounts,
            cards: guard.cards,
            usage,
            usageError,
            signIn,
            lastPoll: guard.lastPoll,
            error: guard.error,
            policy: {
              failureRule: '探针网络故障不暂停账号；其他检测失败一次暂停；用量上限跳过，授权失效提示重新登录',
              probe: `业务前检查最多等待25秒；单号超时自动换号，公共网络故障停止逐号尝试；通过有效期 ${Math.round(PROBE.intervalMs / 60_000)} 分钟；无业务即停`,
            },
            probeConfig: {
              model: PROBE.model,
              prompt: PROBE.prompt,
              answer: PROBE.answer,
              intervalMinutes: Math.round(PROBE.intervalMs / 60_000),
            },
            env: {
              clashDetected: proxyPool.clashDetected,
              hasProfile: !!profile._loaded,
            },
          });
        }

        if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
        if (url.pathname === '/api/tick') {
          const metaJob = proxyPool.refreshMetadata(true).catch(() => {});
          try { guard.accounts = await io.accounts(); } catch {}
          await Promise.race([metaJob, new Promise(resolve => setTimeout(resolve, 120))]);
          void guard.tick().then(followSignIn);
          void io.refreshUsage?.().catch(() => {});
          return json({
            ok: true,
            accounts: guard.accounts,
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
          });
        }
        if (url.pathname === '/api/proxies/check') {
          await proxyPool.checkAll();
          return json({ ok: true, proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts) });
        }
        if (url.pathname === '/api/proxies/sync-tw' || url.pathname === '/api/proxies/sync') {
          const syncResult = await proxyPool.syncSubscriptions({ manual: true, forceReload: true });
          return json({
            ok: true,
            sync: syncResult,
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
          });
        }
        if (url.pathname === '/api/proxies/auto-assign') {
          if (!io.setAccountProxiesBatch) return json({ error: '当前环境不支持批量设置代理' }, 501);
          await proxyPool.refreshMetadata().catch(() => {});
          const latestAccounts = await io.accounts();
          const manualSet = new Set((Array.isArray(state.manualProxies) ? state.manualProxies : []).map(u => String(u).trim().toLowerCase()));
          const { assignments, skippedOverflow } = proxyPool.planAutoAssign(latestAccounts, state.accounts, manualSet);
          const result = await io.setAccountProxiesBatch(assignments);
          guard.accounts = result.accounts || await io.accounts();
          return json({
            ok: true,
            assignedCount: result.assignedCount,
            skippedOverflow,
            accounts: guard.accounts,
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
          });
        }

        const text = await req.text(); if (text.length > 4096) return json({ error: '请求过大' }, 413);
        const b = JSON.parse(text || '{}');

        if (url.pathname === '/api/settings') {
          const maxPerProxy = Math.max(1, Math.min(20, Math.round(Number(b.maxPerProxy || profile.maxPerProxy || 3))));
          const pIn = b.probe && typeof b.probe === 'object' ? b.probe : {};
          const intervalMinutes = Math.max(1, Math.min(120, Math.round(Number(pIn.intervalMinutes || Math.round(PROBE.intervalMs / 60_000) || 5))));
          const probeModel = String(pIn.model || PROBE.model).trim().slice(0, 80);
          const probePrompt = String(pIn.prompt || PROBE.prompt).trim().slice(0, 400);
          const probeAnswer = String(pIn.answer || PROBE.answer).trim().slice(0, 80);
          if (!probeModel || !probePrompt || !probeAnswer) {
            return json({ error: '探针模型、题目和标准答案不能为空' }, 400);
          }
          const poolDialer = String(b.poolDialer ?? profile.poolDialer ?? '').trim().slice(0, 80);

          let nextRelay = profile.relay;
          if (b.relay && typeof b.relay === 'object') {
            const rProv = String(b.relay.provider || '').trim().slice(0, 60);
            if (b.relay.enabled && rProv) {
              nextRelay = {
                ...(profile.relay || {}),
                provider: rProv,
                title: String(b.relay.title || `${rProv} 中转探针`).trim().slice(0, 40),
                model: String(b.relay.model || profile.relay?.model || 'gpt-6.1-sol').trim().slice(0, 60),
                effort: profile.relay?.effort || 'low',
                every: profile.relay?.every || 180_000,
                valid: profile.relay?.valid || 300_000,
                timeout: profile.relay?.timeout || 60_000,
                history: profile.relay?.history || 86_400_000,
              };
            } else {
              nextRelay = null;
            }
          }

          let nextSubSync = profile.subscriptionSync;
          if (nextSubSync && b.subscriptionSync && typeof b.subscriptionSync === 'object') {
            const syncMin = Math.max(5, Math.min(720, Math.round(Number(b.subscriptionSync.intervalMinutes || nextSubSync.intervalMinutes || 30))));
            nextSubSync = { ...nextSubSync, intervalMinutes: syncMin };
          }

          const nextProfile = {
            ...profile,
            maxPerProxy,
            probe: {
              ...(profile.probe || {}),
              model: probeModel,
              prompt: probePrompt,
              answer: probeAnswer,
              intervalMs: intervalMinutes * 60_000,
            },
            poolDialer,
            relay: nextRelay,
            subscriptionSync: nextSubSync,
          };
          profile = await saveGuardProfile(dataDir, nextProfile);
          configureProbe(profile.probe);
          await proxyPool.updateProfile(profile);
          relay.updateConfig(profile.relay);
          return json({
            ok: true,
            relay: await relay.status(),
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
            probeConfig: {
              model: PROBE.model,
              prompt: PROBE.prompt,
              answer: PROBE.answer,
              intervalMinutes: Math.round(PROBE.intervalMs / 60_000),
            },
          });
        }
        if (url.pathname === '/api/proxies/front') {
          const frontMode = await proxyPool.setFrontMode(b.mode);
          return json({
            ok: true,
            frontMode,
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
          });
        }
        if (url.pathname === '/api/proxies/sync-tw/auto' || url.pathname === '/api/proxies/sync/auto') {
          if (typeof b.enabled !== 'boolean') return json({ error: '开关值无效' }, 400);
          await proxyPool.setAutoSync(b.enabled);
          return json({
            ok: true,
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
          });
        }
        if (url.pathname === '/api/proxies/add') {
          const entry = await proxyPool.add(b);
          return json({ ok: true, entry, proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts) });
        }
        if (url.pathname === '/api/proxies/add-clash') {
          const entry = await proxyPool.addFromClash(b);
          return json({ ok: true, entry, proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts) });
        }
        if (url.pathname === '/api/proxies/remove') {
          await proxyPool.remove(b.id);
          return json({ ok: true, proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts) });
        }
        if (url.pathname === '/api/account/proxy') {
          if (typeof b.user !== 'string' || !b.user || b.user.length > 320)
            return json({ error: '账号无效' }, 400);
          if (typeof b.proxy !== 'string' || b.proxy.length > 320)
            return json({ error: '代理参数无效' }, 400);
          if (!io.setAccountProxy) return json({ error: '当前环境不支持设置账号代理' }, 501);
          const result = await io.setAccountProxy(b.user, b.proxy);
          const normUser = parseAccountKey(b.user).user.trim().toLowerCase();
          const manual = new Set((Array.isArray(state.manualProxies) ? state.manualProxies : []).map(u => String(u).trim().toLowerCase()));
          if (result.proxy) manual.add(normUser);
          else manual.delete(normUser);
          state.manualProxies = [...manual];
          void guard.save().catch(() => {});
          guard.accounts = result.accounts || await io.accounts();
          return json({
            ok: true,
            user: b.user,
            proxy: result.proxy,
            accounts: guard.accounts,
            proxies: proxyPool.snapshot(guard.accounts, io.providerProxy?.() || '', state.accounts),
          });
        }

        if (url.pathname === '/api/account/signin/copy') {
          const pending = pendingSignIn;
          if (startingSignIn || !pending || pending.user !== b.user || Date.now() >= pending.expires)
            return json({ error: '登录链接已失效，请重新登录' }, 409);
          const status = await io.signInStatus(pending.id);
          if (pendingSignIn !== pending || startingSignIn || status.state !== 'waiting') {
            if (pendingSignIn === pending && status.state !== 'done') pendingSignIn = undefined;
            return json({ error: status.state === 'done' ? '该链接已完成登录' : '登录链接已失效，请重新登录' }, 409);
          }
          await io.copySignIn(pending.url);
          return json({ ok: true });
        }

        if (url.pathname === '/api/account/signout') {
          if (typeof b.user !== 'string' || !b.user || b.user.length > 320)
            return json({ error: '账号无效' }, 400);
          if (guard.busy) return json({ error: '后台正在刷新，请稍后重试' }, 409);
          if (startingSignIn) return json({ error: '正在打开登录页面，请稍后再试' }, 409);
          if (!io.signOut) return json({ error: '当前运行环境不支持退出登录' }, 501);
          const rawUser = parseAccountKey(b.user).user.trim();
          const normRaw = rawUser.toLowerCase();
          guard.busy = true;
          try {
            const list = await io.accounts();
            const codexTarget = list.find(x => x.agent === 'codex' && x.user.toLowerCase() === normRaw);
            if (!codexTarget) return json({ error: '账号不存在' }, 404);
            const codexKey = codexTarget.user;
            if (state.accounts[codexKey]?.probeRunning)
              return json({ error: '该账号正在执行探针，请稍后再退出' }, 409);

            if (pendingSignIn && parseAccountKey(pendingSignIn.user).user.toLowerCase() === normRaw) {
              const id = pendingSignIn.id;
              pendingSignIn = undefined;
              await io.cancelSignIn?.(id);
            }

            let revoke = null;
            let disableError = '';
            const alreadySignedOut = Boolean(state.accounts[codexKey]?.authRequired && codexTarget.paused && !codexTarget.on && !codexTarget.active);
            if (alreadySignedOut) {
              revoke = { revoked: false, alreadyInvalid: true, skipped: true };
            } else {
              revoke = await io.signOut(codexKey);
              try { await io.setAccount(codexKey, false, revoke?.credential); }
              catch (e) { disableError = String(e.message || e).slice(0, 200); }
            }

            const refreshed = await io.accounts().catch(() => null);
            const nowIso = new Date(io.now()).toISOString();
            const afterTarget = refreshed?.find(x => x.agent === 'codex' && x.user === codexKey);
            const a = guard.account(codexKey);
            const baseReason = revoke?.alreadyInvalid ? '已退出登录（服务端 Token 原已失效）' : '已退出登录（服务端 Token 已吊销）';
            Object.assign(a, {
              guardPaused: false,
              pausePending: false,
              pauseCategory: '',
              authRequired: true,
              signedOutSeen: afterTarget?.seen || codexTarget.seen || '',
              status: '需要重新登录',
              reason: baseReason,
              probePassedAt: 0,
              probeDue: 0,
              probeRetryAt: 0,
              admissionRetryAt: 0,
              admissionRetryKind: '',
              updatedAt: nowIso,
            });
            delete a.pauseEvidence;
            await guard.save();
            guard.accounts = refreshed || await io.accounts();
            if (disableError) return json({ error: `OpenAI Token 已吊销并移入「需要重新登录」，但 NovaDesk 停用未确认：${disableError}` }, 409);
            return json({ ok: true, alreadyInvalid: !!revoke?.alreadyInvalid });
          } catch (error) {
            return json({ error: String(error.message || error).slice(0, 450) }, 409);
          } finally { guard.busy = false; }
        }

        if (url.pathname === '/api/account/signin') {
          if (typeof b.user !== 'string' || !b.user || b.user.length > 320)
            return json({ error: '账号无效' }, 400);
          if (startingSignIn) return json({ error: '正在打开登录页面' }, 409);
          startingSignIn = true;
          try {
            const target = (await io.accounts()).find(a => accountKey(a.agent, a.user) === b.user && SUPPORTED_AGENTS.has(a.agent));
            if (!target) return json({ error: '账号不存在' }, 404);
            const targetKey = accountKey(target.agent, target.user);
            if (!target.lapsed && !target.error && !state.accounts[targetKey]?.authRequired)
              return json({ error: '该账号无需重新登录' }, 409);
            const { id, url } = await io.signIn(targetKey);
            pendingSignIn = { id, url, user: targetKey, seen: target.seen, expires: Date.now() + 10 * 60_000 };
            return json({ ok: true });
          } finally { startingSignIn = false; }
        }

        if (url.pathname === '/api/probe/check') {
          if (typeof b.user !== 'string' || !b.user || b.user.length > 320)
            return json({ error: '账号无效' }, 400);
          try {
            await admission.ensure(b.user, true);
            return json({ ok: true });
          } catch (error) { return json({ error: String(error.message || error).slice(0, 450) }, 409); }
        }

        if (url.pathname === '/api/routing-filter') {
          if (typeof b.enabled !== 'boolean') return json({ error: '开关值无效' }, 400);
          state.routingFilter = b.enabled;
          await guard.save();
          return json({ ok: true });
        }

        if (url.pathname === '/api/enable') {
          if (typeof b.enabled !== 'boolean') return json({ error: '开关值无效' }, 400);
          state.enabled = b.enabled; await guard.save(); if (b.enabled) void guard.tick(); return json({ ok: true });
        }

        if (url.pathname === '/api/account') {
          if (guard.busy) return json({ error: '后台正在刷新，请稍后重试' }, 409);
          if (typeof b.user !== 'string' || !guard.accounts.some(a => accountKey(a.agent, a.user) === b.user)) return json({ error: '账号不存在' }, 400);
          guard.busy = true;
          try {
            const a = guard.account(b.user);
            if (Object.hasOwn(b, 'note')) {
              if (typeof b.note !== 'string' || b.note.length > 200)
                return json({ error: '备注最多 200 字' }, 400);
              const previous = a.note;
              const note = b.note.trim();
              if (note) a.note = note;
              else delete a.note;
              try { await guard.save(); }
              catch (error) {
                if (previous === undefined) delete a.note;
                else a.note = previous;
                throw error;
              }
              return json({ ok: true });
            } else if (b.resume) {
              const target = (await io.accounts()).find(x => accountKey(x.agent, x.user) === b.user);
              if (!target) return json({ error: '账号不存在' }, 400);
              if (target.lapsed || target.error || a.authRequired) return json({ error: '登录已失效或已退出，请先重新登录' }, 409);
              if (!a.guardPaused && !target.paused && (target.on || target.active)) return json({ error: '此账号已经启用' }, 409);
              await restoreAccount(target);
              return json({ ok: true });
            } else if (typeof b.enabled === 'boolean') a.enabled = b.enabled;
            else return json({ error: '操作无效' }, 400);
            await guard.save(); guard.accounts = await io.accounts(); return json({ ok: true });
          } finally { guard.busy = false; }
        }

        return json({ error: 'Not found' }, 404);
      }

      if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers });
      if (url.pathname === '/' || url.pathname === '/index.html') {
        const supplied = url.searchParams.get('uiOrigin');
        if (supplied && (!/^https?:$/.test(new URL(supplied).protocol) || new URL(supplied).origin !== supplied)) return json({ error: 'UI origin 无效' }, 400);
        const sources = [...new Set([own, supplied].filter(Boolean))].join(' ');
        const html = (await readFile(join(root, 'ui.html'), 'utf8')).replace('GUARD_TOKEN', token);
        return new Response(html, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `default-src 'self' ${sources}; script-src 'self' ${sources}; connect-src 'self' ${sources}; style-src 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'` } });
      }
      if (url.pathname === '/ui.js') return new Response(await readFile(join(root, 'ui.js')), { headers: { ...headers, 'content-type': 'text/javascript; charset=utf-8' } });
      return new Response('Not found', { status: 404, headers });
    } catch (e) { return json({ error: String(e.message || e).slice(0, 450) }, 500); }
  } });

  await mkdir(dataDir, { recursive: true });
  const gatewayConfig = join(dataDir, 'quota-guard-gateway.json');
  const gatewayTmp = `${gatewayConfig}.${process.pid}.tmp`;
  await writeFile(gatewayTmp, JSON.stringify({ port: server.port, token }), { mode: 0o600 });
  await rename(gatewayTmp, gatewayConfig);
  await guard.save();

  const relayTimer = setInterval(() => void relay.tick().catch(e => { relay.state.passedAt = 0; relay.state.reason = `探针状态读取失败：${String(e.message).slice(0, 200)}`; }), 1000); relayTimer.unref?.();
  void relay.tick().catch(() => {});
  const admissionTimer = setInterval(() => void admission.tick(), 1000); admissionTimer.unref?.();
  const timer = setInterval(() => void guard.tick(), pollMs); timer.unref?.();
  const signInTimer = setInterval(followSignIn, 2000); signInTimer.unref?.();
  if (autoStart) {
    proxyPool.start();
    void guard.tick();
  }

  return {
    guard, admission, relay, proxyPool, port: server.port,
    async close() {
      proxyPool.close();
      clearInterval(signInTimer);
      await finishingSignIn;
      clearInterval(relayTimer);
      await relay.close();
      await relayWrites;
      clearInterval(admissionTimer);
      clearInterval(timer);
      await server.stop(true);
      await writes;
    },
  };
}

// Multiple NovaDesk plugin hosts attach to one scheduler. No detached process.
export async function managedService(options = {}) {
  let owned, checking, closed = false;
  const port = options.port || 3494;
  const defaultPort = 3494;
  async function samePeer(targetPort) {
    let res;
    try { res = await fetch(`http://127.0.0.1:${targetPort}/health`, { signal: AbortSignal.timeout(1000) }); } catch {}
    if (!res) return null;
    let peer; try { peer = await res.json(); } catch {}
    return { ok: !!(res.ok && peer?.app === 'novadesk-quota-guard' && peer?.version === VERSION), peer };
  }
  async function acquire() {
    if (closed || owned) return;
    if (!options.dataDir && port !== defaultPort) {
      const canonical = await samePeer(defaultPort);
      if (canonical?.ok) return;
    }
    const current = await samePeer(port);
    if (current) {
      if (current.ok) return;
      throw Error(`端口 ${port} 被其他版本或程序占用，请重新加载插件`);
    }
    try { owned = await startService({ ...options, port }); }
    catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
  }
  const reconcile = () => checking ??= acquire().finally(() => { checking = null; });
  await reconcile();
  const timer = setInterval(() => void reconcile().catch(e => console.warn('[quota-guard]', e.message)), 15_000); timer.unref?.();
  return { async close() { closed = true; clearInterval(timer); await checking; await owned?.close(); } };
}

export default { id: 'novadesk-quota-guard', async server(input, options = {}) { await managedService({ ...options, client: input.client }); return {}; } };
