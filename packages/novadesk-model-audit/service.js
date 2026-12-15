import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(fileURLToPath(import.meta.url));
export const PORT = 3499;
const SAMPLING = { temperature: 1, topP: 1, maxTokens: 96, reasoningEffort: 'low', thinking: true };
const NOTIFICATIONS = { type: 'none', url: '', secretEnv: '' };
const DEFAULTS = {
  intervalHours: 24, jitterMinutes: 60, dailyRequestLimit: 4000,
  alpha: 0.01, autoDisable: false, consecutiveRequired: 2,
  gatewayUrl: 'http://127.0.0.1:3425/v1', novadeskCli: 'novadesk', usageFile: '',
  modelPairs: [], sampling: SAMPLING, notifications: NOTIFICATIONS,
};
const RANGES = {
  intervalHours: [1, 168], jitterMinutes: [0, 240], dailyRequestLimit: [0, 4000],
  alpha: [0.001, 0.1], consecutiveRequired: [2, 10],
};

function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须是 JSON 对象`);
  if (Object.keys(value).some(key => !Object.hasOwn(allowed, key))) throw new Error(`${label} 含未知字段`);
}

function validText(value) {
  return typeof value === 'string' && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}

function httpUrl(value) {
  if (!validText(value) || !/^https?:\/\//i.test(value) || /[\s?#\\]/.test(value)) return false;
  const url = URL.parse(value);
  return Boolean(url && !url.username && !url.password);
}

function range(key, value, min, max, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${key} 必须为 ${min}–${max} 之间的${integer ? '整数' : '数值'}`);
  }
}

export function validateSettings(value, previous = DEFAULTS) {
  fields(value, DEFAULTS, '设置');
  const settings = { ...previous, ...value };
  for (const [key, [min, max]] of Object.entries(RANGES)) range(key, settings[key], min, max, key !== 'alpha');
  if (typeof settings.autoDisable !== 'boolean') throw new Error('autoDisable 必须为布尔值');
  if (!httpUrl(settings.gatewayUrl)) throw new Error('gatewayUrl 必须是无凭据的 HTTP(S) URL');
  if (!validText(settings.novadeskCli) || !settings.novadeskCli) throw new Error('novadeskCli 必须是非空命令名或文件路径');
  if (!validText(settings.usageFile)) throw new Error('usageFile 必须是文件路径或空字符串');

  const modelId = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[^\s\x00-\x1f\x7f]+$/;
  if (!Array.isArray(settings.modelPairs)) throw new Error('modelPairs 必须为数组');
  for (const pair of settings.modelPairs) {
    fields(pair, { model: '', reference: '' }, '模型对');
    if (![pair.model, pair.reference].every(id => typeof id === 'string' && modelId.test(id))) {
      throw new Error('模型对的 model 和 reference 必须使用 provider/model 格式');
    }
  }

  fields(settings.sampling, SAMPLING, 'sampling');
  const sampling = { ...previous.sampling, ...settings.sampling };
  range('temperature', sampling.temperature, 0, 2);
  if (!Number.isFinite(sampling.topP) || sampling.topP <= 0 || sampling.topP > 1) throw new Error('topP 必须大于 0 且不超过 1');
  range('maxTokens', sampling.maxTokens, 1, 8192, true);
  if (!['none', 'low', 'medium', 'high'].includes(sampling.reasoningEffort)) throw new Error('reasoningEffort 无效');
  if (typeof sampling.thinking !== 'boolean') throw new Error('thinking 必须为布尔值');

  fields(settings.notifications, NOTIFICATIONS, 'notifications');
  const notifications = { ...previous.notifications, ...settings.notifications };
  if (!['none', 'bark', 'webhook'].includes(notifications.type)) throw new Error('notifications.type 必须为 none、bark 或 webhook');
  if ((notifications.url !== '' || notifications.type !== 'none') && !httpUrl(notifications.url)) {
    throw new Error('notifications.url 必须是无凭据的 HTTP(S) URL');
  }
  if (typeof notifications.secretEnv !== 'string' || !/^(?:[A-Za-z_][A-Za-z0-9_]*)?$/.test(notifications.secretEnv)) {
    throw new Error('notifications.secretEnv 必须是环境变量名或空字符串');
  }
  if (notifications.type === 'bark' && !notifications.secretEnv) throw new Error('Bark 必须配置 secretEnv');
  return { ...settings, sampling, notifications };
}

export function servicePort(port) {
  const configured = process.env.NOVADESK_MODEL_AUDIT_PORT;
  const value = port ?? (configured === undefined ? PORT : /^\d+$/.test(configured) ? Number(configured) : NaN);
  if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error('服务端口无效');
  return value;
}

async function readOptional(path, fallback) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function readJSON(path, fallback = {}) {
  return JSON.parse(await readOptional(path, JSON.stringify(fallback)));
}

async function readLines(path, warnings) {
  const text = await readOptional(path, '');
  const records = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line)); }
    catch { warnings.push(`${basename(path)} 第 ${index + 1} 行尚未完整或不是有效 JSON，已跳过`); }
  }
  return records;
}

function localDay(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : new Intl.DateTimeFormat('en-CA').format(date);
}

function count(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0; }

export function requestStats(records) {
  const empty = () => ({ requests: 0, responses: 0, inputTokens: 0, outputTokens: 0, tokens: 0, failed: 0, usageMissing: 0 });
  const total = empty();
  const today = { ...total };
  const routes = new Map();
  const day = localDay(Date.now());
  for (const record of records) {
    if (!record || !['sent', 'response'].includes(record.event)) continue;
    const response = record.event === 'response';
    const inputTokens = response ? count(record.prompt_tokens) : 0;
    const outputTokens = response ? count(record.completion_tokens) : 0;
    const delta = { requests: response ? 0 : 1, responses: response ? 1 : 0, inputTokens, outputTokens,
      tokens: inputTokens + outputTokens,
      failed: response && record.status !== 200 ? 1 : 0, usageMissing: response && record.usage_missing ? 1 : 0 };
    const model = (response ? record.requested : record.model) ?? '未记录';
    if (!routes.has(model)) routes.set(model, { model, ...empty() });
    const route = routes.get(model);
    const counters = [total, route];
    if (localDay(record.ts ?? record.timestamp ?? record.at ?? record.time) === day) counters.push(today);
    for (const counter of counters) for (const field of Object.keys(delta)) counter[field] += delta[field];
  }
  return { day, total, today, routes: [...routes.values()] };
}

export function launchAudit(mode, root) {
  return new Promise((resolve, reject) => {
    const python = process.env.NOVADESK_MODEL_AUDIT_PYTHON || join(root, '.venv',
      ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
    const child = spawn(python, [join(root, 'audit.py'), mode], {
      cwd: root, windowsHide: true, stdio: 'ignore',
    });
    child.once('spawn', () => resolve(child));
    child.once('error', reject);
  });
}

export async function startService({
  port: configuredPort, root = ROOT, legacyRoot = process.env.NOVADESK_MODEL_AUDIT_LEGACY_DIR,
  mode = process.env.NOVADESK_MODEL_AUDIT_MODE, launch = launchAudit,
} = {}) {
  const port = servicePort(configuredPort);
  const schedule = port !== 0 && mode !== 'no-scheduler' && port === servicePort();
  const legacyEnabled = Boolean(legacyRoot);
  const data = join(root, 'data');
  const token = randomBytes(32).toString('hex');
  const tokenBytes = Buffer.from(token);
  let daemon, manual, launching = false, runtimeError = null, settingsWrite = Promise.resolve();
  const loadSettings = async () => validateSettings(await readJSON(join(data, 'settings.json')));
  const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
  const server = Bun.serve({
    hostname: '127.0.0.1', port, maxRequestBodySize: 16384,
    async fetch(request) {
      const host = request.headers.get('host');
      const allowed = [`127.0.0.1:${server.port}`, `localhost:${server.port}`];
      if (!allowed.includes(host)) return json({ error: '不允许的 Host' }, 403);
      const path = new URL(request.url).pathname;
      if (path.startsWith('/api/') && request.method !== 'OPTIONS') {
        const supplied = Buffer.from(request.headers.get('x-audit-token') || '');
        if (supplied.length !== tokenBytes.length || !timingSafeEqual(supplied, tokenBytes)) return json({ error: '需要有效的页面控制令牌' }, 401);
      }
      const origin = request.headers.get('origin');
      if (origin && origin !== 'null' && !allowed.map(value => `http://${value}`).includes(origin)) return json({ error: '不允许的 Origin' }, 403);
      const cors = { vary: 'Origin', ...(origin ? { 'access-control-allow-origin': origin } : {}) };
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'Content-Type, X-Audit-Token' } });
      try {
        if (path === '/health' && request.method === 'GET') return json({ app: 'novadesk-model-audit', root, port: server.port }, 200, cors);
        if (path === '/api/state' && request.method === 'GET') {
          const warnings = [];
          const [state, settings, history, requests, legacyState, legacyHistory] = await Promise.all([
            readJSON(join(data, 'state.json')), loadSettings(),
            readLines(join(data, 'history.jsonl'), warnings), readLines(join(data, 'requests.jsonl'), warnings),
            legacyEnabled ? readJSON(join(legacyRoot, 'state.json')) : {},
            legacyEnabled ? readLines(join(legacyRoot, 'log.jsonl'), warnings) : [],
          ]);
          return json({
            state: { nextRun: null, ...state,
              running: Boolean(state.running || manual || launching),
              lastError: [state.lastError, runtimeError].filter(Boolean).join('\n') || null },
            settings, history, requests: requestStats(requests),
            legacy: { enabled: legacyEnabled, state: legacyState, history: legacyHistory }, warnings,
          }, 200, cors);
        }
        if (path === '/api/settings' && request.method === 'POST') {
          if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return json({ error: '请发送 application/json' }, 415, cors);
          let patch;
          try { patch = await request.json(); }
          catch { return json({ error: '请求不是有效的 JSON' }, 400, cors); }
          const operation = settingsWrite.then(async () => {
            const saved = await loadSettings();
            let settings;
            try { settings = validateSettings(patch, saved); }
            catch (error) { return json({ error: error.message }, 400, cors); }
            await mkdir(data, { recursive: true });
            const temporary = join(data, `.settings-${crypto.randomUUID()}.tmp`);
            try {
              await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx' });
              await rename(temporary, join(data, 'settings.json'));
            } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
            return json({ settings }, 200, cors);
          });
          settingsWrite = operation.catch(() => {});
          return await operation;
        }
        if (path === '/api/run' && request.method === 'POST') {
          if (manual || launching) return json({ error: '巡检正在运行' }, 409, cors);
          launching = true;
          try {
            const state = await readJSON(join(data, 'state.json'));
            if (state.running) return json({ error: '巡检正在运行' }, 409, cors);
            await loadSettings();
            try { manual = await launch('run', root); }
            catch { runtimeError = '无法启动巡检进程，请检查 Python 配置'; return json({ error: runtimeError }, 503, cors); }
            runtimeError = null;
            manual.once('exit', (code, signal) => {
              manual = undefined;
              if (code !== 0) runtimeError = `巡检进程退出（${signal || code}），请检查巡检状态`;
            });
            return json({ accepted: true, message: '已提交巡检；Python 文件锁决定本次是否执行' }, 202, cors);
          } finally { launching = false; }
        }
        if ((path === '/' || path === '/index.html') && request.method === 'GET') {
          const html = await readFile(new URL('./page/index.html', import.meta.url), 'utf8');
          return new Response(html.replace('<!-- SERVICE -->', `<script>window.__MODEL_AUDIT_SERVICE__=true;window.__AUDIT_TOKEN__=${JSON.stringify(token)};</script>`), {
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
              'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
              'content-security-policy': `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:${server.port} http://localhost:${server.port}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'` },
          });
        }
        return json({ error: '接口不存在或请求方法不支持' }, 404, cors);
      } catch (error) {
        const reason = error instanceof SyntaxError ? '文件包含无效的 JSON' : error.code || '请检查巡检配置';
        return json({ error: `读取或保存巡检数据失败：${reason}` }, 500, cors);
      }
    },
  });
  const stopChildren = () => { daemon?.kill(); manual?.kill(); };
  process.once('exit', stopChildren);
  // The Python daemon owns scheduling and its file lock, never a Bun timer.
  if (schedule) {
    try {
      await loadSettings();
      daemon = await launch('daemon', root);
      daemon.once('exit', (code, signal) => {
        daemon = undefined;
        runtimeError = `调度进程退出（${signal || code}），请重新启动服务`;
      });
    } catch { runtimeError = '无法启动调度进程，请检查 settings.json 和 Python 配置'; }
  }
  return { port: server.port, stop(closeActiveConnections = true) {
    process.removeListener('exit', stopChildren);
    stopChildren();
    server.stop(closeActiveConnections);
  } };
}

if (import.meta.main) {
  const service = await startService();
  console.log(`模型一致性巡检：http://127.0.0.1:${service.port}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { service.stop(); process.exit(0); });
}
