import { readFileSync } from 'node:fs';
import { createSession, request, refresh, validateStatus, resolveApiKey, apiKey, panelToken, refreshToken, cacheKey, identity, number, describe, SiteError, ORIGIN, PROVIDER } from './lib/client.mjs';
import { createStore, nextReset } from './lib/state.mjs';

const ICON = 'data:image/png;base64,' + readFileSync(new URL('./icon.png', import.meta.url)).toString('base64');

const MODELS = {
  'gpt-6.1-sol': { name: 'GPT-6.1 Sol', limit: { context: 270000 }, reasoning: true, tool_call: true, variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} } },
  'gpt-6-astra': { name: 'GPT-6 Astra', limit: { context: 270000 }, reasoning: true, tool_call: true, variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} } },
  'gpt-6.3-astra': { name: 'GPT-6.3 Astra', limit: { context: 270000 }, reasoning: true, tool_call: true, variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {}, persistent: {} } },
};

function usageValue(profile, status, profileFailed) {
  const windows = [];
  const balance = number(profile?.balance);
  if (balance !== undefined) windows.push({ name: 'Sol 账户余额', balance, unit: 'USD', models: ['gpt-6.1-sol'] });
  else windows.push({ name: '账户余额', aside: true, display: profileFailed ? '暂时无法读取账户余额' : '上游未提供可识别的余额' });
  const cap = number(status.astra?.cap);
  const used = number(status.astra?.used);
  const left = number(status.astra?.left);
  if (cap !== undefined && used !== undefined && left !== undefined) windows.push({ name: 'Astra 今日额度', amount: used, limit: cap, used: cap > 0 ? used / cap * 100 : 100, unit: 'USD', models: ['gpt-6-astra', 'gpt-6.3-astra'], resetsAt: nextReset(status.checkin.today), free: true, display: '$' + left.toFixed(2) + ' / $' + cap.toFixed(2) + ' 剩余' });
  else windows.push({ name: 'Astra 今日额度', aside: true, display: '上游未提供可识别的 Astra 额度' });
  windows.push({ name: '每日签到', aside: true, display: status.checkin.done ? '今天已签到' : '今天尚未签到', resetsAt: nextReset(status.checkin.today) });
  return { ...(balance !== undefined ? { balance: '$' + balance.toFixed(2) } : {}), windows };
}

function failure(error) {
  if (error.captcha) return { outcome: 'captcha', message: '请打开 https://jarvisai.to/perks/ 完成人工验证；插件不会代解验证码。' };
  return { outcome: 'failed', message: describe(error) };
}

export default async function JarvisAIPlugin(input = {}, options = {}) {
  const fetcher = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const store = createStore(input.directory ?? input.worktree);
  const cachedUsage = new Map();
  const invalidate = auth => { for (const [key, entry] of cachedUsage) if (entry.uid === identity(auth)) cachedUsage.delete(key); };
  const autoCheckin = () => typeof input.novadesk?.option === 'function' ? input.novadesk.option(PROVIDER, 'auto-checkin') === true : options.autoCheckin === true;
  const autoCreateKey = () => typeof input.novadesk?.option === 'function' ? input.novadesk.option(PROVIDER, 'auto-create-key') !== false : options.autoCreateKey !== false;
  async function readStatus(session) { return validateStatus(await session.read('/perks/api/status'), session.auth); }

  return {
    config: async config => {
      config.provider ??= {};
      config.provider[PROVIDER] ??= { name: 'JarvisAI 贾维斯公益站', npm: '@ai-sdk/openai', api: ORIGIN + '/v1', models: structuredClone(MODELS) };
    },
    auth: {
      provider: PROVIDER,
      icon: ICON,
      options: [
        { key: 'auto-checkin', label: 'Automatic daily check-in per account', labels: { zh: '各账号每日自动签到' }, description: 'Each account submits at most once per site day. Also enable provider check-in in NovaDesk.', descriptions: { zh: '每个账号每天最多提交一次；同时需要在 NovaDesk 开启该供应商的每日签到。' }, default: false },
        { key: 'auto-create-key', label: 'Create a key during sign-in if none is usable', labels: { zh: '登录时无可用 Key 则创建' }, description: 'Reuse existing keys first; may create one key in the selected OpenAI group during sign-in only.', descriptions: { zh: '优先复用已有 Key；只在登录时为目标 OpenAI 分组创建一把，不改绑、不删除。' }, default: true },
      ],
      methods: [
        { type: 'api', label: 'JarvisAI API key（仅调用模型）', placeholder: 'sk-…' },
        {
          type: 'oauth',
          label: '添加网页账号（复用已有 Key，无可用 Key 时创建）',
          prompts: [
            { type: 'password', key: 'apiKey', message: 'JarvisAI API key（可留空；自动复用，无可用 Key 时创建）' },
            { type: 'password', key: 'panelToken', message: '网页登录 access_token' },
            { type: 'password', key: 'refreshToken', message: '网页登录 refresh_token' },
            { type: 'text', key: 'groupId', message: 'OpenAI 分组 ID（可留空，多个渠道时指定）' },
          ],
          async authorize(values = {}, { signal } = {}) {
            if (![values.panelToken, values.refreshToken].every(value => typeof value === 'string' && value.trim())) return { type: 'failed', error: '请在 NovaDesk 的隐藏输入框填写 access_token、refresh_token；API key 可留空。' };
            const auth = { type: 'oauth', access: typeof values.apiKey === 'string' ? values.apiKey.trim() : '', panelToken: values.panelToken.trim(), refresh: values.refreshToken.trim() };
            return {
              url: ORIGIN + '/perks/', method: 'auto', instructions: '正在验证你已导入的本人网页会话；不要把令牌发到聊天中。',
              async callback(_code, context = {}) {
                try {
                  const session = createSession(input, auth, fetcher, context.signal ?? signal);
                  const profile = await session.read('/api/v1/auth/me');
                  const status = await readStatus(session);
                  if (String(profile?.id) !== String(status.user.id) || status.user.banned === true) throw new SiteError('账号验证失败或账号已停用。');
                  const uid = String(status.user.id);
                  const key = apiKey(session.auth) || await store.transaction(uid, (state, save) => resolveApiKey(session, { state, save, groupId: values.groupId, allowCreate: autoCreateKey() }));
                  let expires = Date.now() + 30 * 60000;
                  try { const payload = JSON.parse(Buffer.from(panelToken(session.auth).split('.')[1], 'base64url').toString()); if (number(payload.exp) > 0) expires = Number(payload.exp) * 1000; } catch {}
                  return { type: 'success', access: key, panelToken: panelToken(session.auth), refresh: refreshToken(session.auth), expires, uid, accountId: uid, ...(typeof profile.email === 'string' ? { username: profile.email } : {}), metadata: { uid } };
                } catch (error) { return { type: 'failed', error: describe(error) }; }
              },
            };
          },
        },
      ],
      async loader(getAuth) {
        const auth = await getAuth();
        if (!apiKey(auth)) return {};
        return {
          baseURL: ORIGIN + '/v1', apiKey: apiKey(auth),
          async fetch(target, init = {}) {
            const url = new URL(target?.url ?? String(target));
            if (url.origin !== ORIGIN || url.username || url.password || !url.pathname.startsWith('/v1/')) throw new SiteError('拒绝向非贾维斯模型接口发送凭据。');
            const current = await getAuth();
            if (!apiKey(current)) throw new SiteError('缺少 JarvisAI API key。');
            const headers = new Headers(init.headers ?? target?.headers);
            headers.delete('x-api-key');
            headers.delete('cookie');
            headers.set('authorization', 'Bearer ' + apiKey(current));
            return fetcher(target, { ...init, headers, redirect: 'error' });
          },
        };
      },
      refreshLead: 5 * 60000,
      async refresh(auth) {
        if (!refreshToken(auth)) return {};
        try { return await refresh(fetcher, auth); }
        catch (error) { if (error.status === 401) error.signIn = 'expired'; throw error; }
      },
      async usage(getAuth, _provider, { signal } = {}) {
        try {
          const auth = await getAuth();
          if (!panelToken(auth)) return { error: '仅有模型 API key；请导入网页会话以读取本人额度。', windows: [] };
          const key = cacheKey(auth);
          const cached = cachedUsage.get(key);
          if (cached && Date.now() < cached.until) return cached.value;
          const session = createSession(input, auth, fetcher, signal);
          const status = await readStatus(session);
          let profile;
          let profileFailed = false;
          try { profile = await session.read('/api/v1/auth/me'); } catch { profileFailed = true; }
          if (profile && String(profile.id) !== String(status.user.id)) throw new SiteError('额度读取期间账号发生变化，请重新登录。');
          const value = usageValue(profile, status, profileFailed);
          invalidate(session.auth);
          for (const [key, entry] of cachedUsage) if (entry.until <= Date.now()) cachedUsage.delete(key);
          if (cachedUsage.size >= 100) cachedUsage.delete(cachedUsage.keys().next().value);
          cachedUsage.set(cacheKey(session.auth), { uid: identity(session.auth), value, until: Math.min(Date.now() + 60000, Date.parse(nextReset(status.checkin.today))) });
          return value;
        } catch (error) { return { error: describe(error), windows: [] }; }
      },
      async checkin(getAuth, _provider, { signal } = {}) {
        if (!autoCheckin()) return { outcome: 'inactive', message: '插件的各账号每日自动签到尚未开启。' };
        try {
          const auth = await getAuth();
          if (!apiKey(auth) || !panelToken(auth) || !refreshToken(auth)) return { outcome: 'ineligible', message: '请先通过 NovaDesk 导入本人的 API key 和网页会话。' };
          const session = createSession(input, auth, fetcher, signal);
          const status = await readStatus(session);
          if (status.user.banned === true) return { outcome: 'ineligible', message: '贾维斯显示账号已停用。' };
          return await store.transaction(String(status.user.id), async (state, save) => {
            const day = status.checkin.today;
            if (status.checkin.done) {
              state.attempts[day] = { state: 'done' };
              await save();
              invalidate(session.auth);
              return { outcome: 'done', message: '贾维斯网页确认今天已签到。' };
            }
            if (state.attempts[day]) return { outcome: 'failed', message: '今天已提交过一次签到；暂未从网页确认，不再重复提交。' };
            state.attempts[day] = { state: 'pending' };
            await save();
            try {
              const result = await session.claim();
              const amount = number(result?.amount);
              const streak = number(result?.streak);
              if (amount === undefined || streak === undefined || !Number.isSafeInteger(streak)) throw new SiteError('签到回执缺少有效的奖励或连签天数；需在网页确认。');
              state.attempts[day] = { state: 'done' };
              await save();
              invalidate(session.auth);
              return { outcome: 'claimed', credit: amount, streak, message: amount === 0 && result.capped === true ? '签到已记录，签到额度已到上限，本次没有增加余额。' : '签到成功，获得 $' + amount + '，连续 ' + streak + ' 天。' };
            } catch (error) {
              state.attempts[day] = { state: 'uncertain' };
              await save();
              invalidate(session.auth);
              return failure(error);
            }
          });
        } catch (error) { return failure(error); }
      },
    },
    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const fallback = provider?.models && Object.keys(provider.models).length ? provider.models : MODELS;
        if (!apiKey(auth)) return structuredClone(fallback);
        try {
          const data = await request(fetcher, '/v1/models', { token: apiKey(auth) });
          const entries = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
          const listed = {};
          for (const entry of entries) if (Object.hasOwn(MODELS, entry?.id)) listed[entry.id] = { ...MODELS[entry.id], ...(fallback[entry.id] ?? {}) };
          return Object.keys(listed).length ? listed : structuredClone(fallback);
        } catch { return structuredClone(fallback); }
      },
    },
  };
}
