import { createHash } from 'node:crypto';
import { validDay } from './state.mjs';

export const ORIGIN = 'https://jarvisai.to';
export const PROVIDER = 'jarvisai-to';
export const apiKey = auth => auth?.key ?? auth?.access ?? '';
export const panelToken = auth => auth?.panelToken ?? auth?.metadata?.panelToken ?? '';
export const refreshToken = auth => auth?.refresh ?? auth?.metadata?.refreshToken ?? '';
export const identity = auth => String(auth?.uid ?? auth?.metadata?.uid ?? auth?.accountId ?? '');
export const cacheKey = auth => createHash('sha256').update(JSON.stringify([identity(auth), apiKey(auth), panelToken(auth)])).digest('hex');
export const number = value => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : undefined;

export class SiteError extends Error {
  constructor(message, status = 0, captcha = false) { super(message); this.status = status; this.captcha = captcha; }
}

const completeKey = key => typeof key === 'string' && /^sk-[A-Za-z0-9_-]+$/.test(key);
const activeKey = item => item?.status === 'active' && Number.isSafeInteger(Number(item.group_id)) && Number(item.group_id) > 0 && (item.expires_at == null || Date.parse(item.expires_at) > Date.now());
const KEY_NAME = ['NovaDesk', 'JarvisAI'].join(' ');

async function listKeys(session) {
  const items = [];
  for (let page = 1; page <= 10; page++) {
    const result = await session.read('/api/v1/keys?page=' + page + '&page_size=100');
    const entries = Array.isArray(result) ? result : result?.items;
    if (!Array.isArray(entries)) throw new SiteError('API key 列表格式无效，未创建 Key。');
    items.push(...entries);
    if (Array.isArray(result)) return items;
    const more = Number(result.pages) > page || Number(result.total) > items.length;
    if (!more && (result.pages !== undefined || result.total !== undefined || entries.length < 100)) return items;
    if (entries.length === 0) throw new SiteError('API key 分页不完整，未创建 Key。');
  }
  throw new SiteError('API key 列表超过安全分页上限，请手动指定 Key。');
}

// 只在登录流程调用；调用者持有该账号的持久化锁。 / Login only, under the account's durable lock.
export async function resolveApiKey(session, { state, save, groupId = '', allowCreate = true }) {
  const rawGroup = String(groupId).trim();
  if (rawGroup && (!/^[1-9][0-9]*$/.test(rawGroup) || !Number.isSafeInteger(Number(rawGroup)))) throw new SiteError('分组 ID 必须是正整数。');
  const keys = await listKeys(session);
  const available = await session.read('/api/v1/groups/available');
  const entries = Array.isArray(available) ? available : available?.items;
  if (!Array.isArray(entries)) throw new SiteError('分组列表格式无效，未创建 Key。');
  const groups = entries.filter(item => Number.isSafeInteger(Number(item?.id)) && Number(item.id) > 0 && (!item.status || item.status === 'active') && item.platform === 'openai');
  if (rawGroup && !groups.some(item => Number(item.id) === Number(rawGroup))) throw new SiteError('目标分组不是可用的 OpenAI 分组，未创建 Key。');
  const active = keys.filter(activeKey).filter(item => groups.some(group => Number(group.id) === Number(item.group_id))).filter(item => !rawGroup || String(item.group_id) === rawGroup);
  const candidates = active.filter(item => completeKey(item.key));
  let group = rawGroup ? Number(rawGroup) : undefined;
  if (!group && candidates.length) {
    const groups = [...new Set(candidates.map(item => Number(item.group_id)))];
    if (groups.length > 1) throw new SiteError('已有 Key 属于多个分组，请填写目标分组 ID 或手选 API key，避免使用错误渠道。');
    group = groups[0];
  }
  if (candidates.length) {
    candidates.sort((a, b) => Number(b.name === KEY_NAME) - Number(a.name === KEY_NAME) || Number(a.id) - Number(b.id) || a.key.localeCompare(b.key));
    if (state.provisions[group]) { state.provisions[group] = { state: 'done' }; await save(); }
    return candidates[0].key;
  }
  if (active.length) throw new SiteError('已有有效 Key 被网站遮罩；请手动填写其完整值，未额外创建 Key。');
  if (!allowCreate) throw new SiteError('没有可用 Key，自动创建选项已关闭；请手动填写 API key。');
  if (group) {
    if (!groups.some(item => Number(item.id) === group)) throw new SiteError('目标分组不是可用的 OpenAI 分组，未创建 Key。');
  } else {
    if (groups.length !== 1) throw new SiteError('无法唯一确定 OpenAI 分组，请填写网站上的目标分组 ID 后重试。');
    group = Number(groups[0].id);
  }
  if (state.provisions[group]) throw new SiteError('此前创建 Key 的结果需要在网站确认；已检查列表，未重复创建。');
  state.provisions[group] = { state: 'pending' };
  await save();
  try {
    const result = await session.createKey({ name: KEY_NAME, group_id: group });
    if (!completeKey(result?.key) || result.group_id != null && Number(result.group_id) !== group) throw new SiteError('创建回执不明确，请到网站确认后重新登录。');
    state.provisions[group] = { state: 'done' };
    await save();
    return result.key;
  } catch (error) {
    state.provisions[group] = { state: 'uncertain' };
    await save();
    throw error;
  }
}

export function describe(error) {
  if (error instanceof SiteError) return error.message;
  return '网络、存储或宿主操作失败，请查看本地状态后重试。';
}

export async function request(fetcher, path, { token, body, method = 'GET', signal } = {}) {
  const headers = new Headers({ accept: 'application/json' });
  if (token) headers.set('authorization', 'Bearer ' + token);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const timeout = AbortSignal.timeout(10000);
  const response = await fetcher(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const source = await response.text();
  const captcha = /captcha|turnstile|验证码|challenge-platform/i.test(source);
  if (!response.ok) throw new SiteError(captcha ? '请前往贾维斯网页完成人工验证。' : '贾维斯接口返回 HTTP ' + response.status, response.status, captcha);
  let parsed;
  try { parsed = JSON.parse(source); }
  catch { throw new SiteError(captcha ? '请前往贾维斯网页完成人工验证。' : '贾维斯接口未返回有效 JSON。', 200, captcha); }
  if (!parsed || typeof parsed !== 'object' || parsed.error || typeof parsed.code === 'number' && parsed.code !== 0) throw new SiteError('贾维斯接口报告操作失败。', response.status, captcha);
  return Object.hasOwn(parsed, 'data') ? parsed.data : parsed;
}

export function validateStatus(value, auth) {
  if (!value?.user || !value.checkin || !validDay(value.checkin.today) || !Number.isSafeInteger(Number(value.user.id)) || Number(value.user.id) <= 0 || typeof value.checkin.done !== 'boolean') throw new SiteError('签到状态、账号或站点日期无效；未提交签到。');
  const expected = identity(auth);
  if (expected && expected !== String(value.user.id)) throw new SiteError('网页会话账号发生变化，请重新登录；未提交签到。');
  return value;
}

export async function refresh(fetcher, auth, signal) {
  const previous = refreshToken(auth);
  if (!previous) throw new SiteError('网页会话缺少 refresh_token，请在 NovaDesk 重新登录。', 401);
  const data = await request(fetcher, '/api/v1/auth/refresh', { method: 'POST', body: { refresh_token: previous }, signal });
  if (typeof data?.access_token !== 'string' || !data.access_token) throw new SiteError('网页令牌续期响应无效。');
  const expiresIn = number(data.expires_in);
  return {
    access: apiKey(auth),
    refresh: typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : previous,
    panelToken: data.access_token,
    ...(expiresIn > 0 ? { expires: Date.now() + expiresIn * 1000 } : {}),
    metadata: { ...(auth.metadata ?? {}), panelToken: data.access_token, refreshToken: data.refresh_token || previous },
  };
}

export function createSession(input, initial, fetcher, signal) {
  let auth = initial;
  let renewed = false;
  async function renew() {
    const host = input.client?.auth;
    if (typeof host?.lock !== 'function' || typeof host?.set !== 'function') throw new SiteError('NovaDesk 不支持安全令牌续期锁，请更新 NovaDesk 后重新登录。');
    let invoked = false;
    await host.lock({ path: { id: PROVIDER } }, async stored => {
      invoked = true;
      const current = stored ?? auth;
      if (identity(current) !== identity(auth)) throw new SiteError('续期时账号发生变化，已停止操作。');
      if (panelToken(current) !== panelToken(auth) && panelToken(current)) { auth = current; return; }
      const update = await refresh(fetcher, current, signal);
      const next = { ...current, ...update };
      await host.set({ path: { id: PROVIDER }, body: next });
      auth = next;
    });
    if (!invoked) throw new SiteError('NovaDesk 未执行安全令牌锁，已停止续期。');
  }
  return {
    get auth() { return auth; },
    async read(path) {
      try { return await request(fetcher, path, { token: panelToken(auth), signal }); }
      catch (error) {
        if (error.status !== 401 || renewed) throw error;
        renewed = true;
        await renew();
        return request(fetcher, path, { token: panelToken(auth), signal });
      }
    },
    claim() { return request(fetcher, '/perks/api/checkin', { method: 'POST', token: panelToken(auth), signal }); },
    createKey(body) { return request(fetcher, '/api/v1/keys', { method: 'POST', token: panelToken(auth), body, signal }); },
  };
}
