import { callJson } from './http.ts';
import { mcpAccount } from './mcp.ts';
import { normalizeApiKey, readEnv, readBaseUrl, type PluginInput } from './config.ts';

export interface AuthState {
  key: string | null;
  verifiedAt: number | null;
  balance: string | null;
  freeRemaining: number | null;
  error: string | null;
}

const VERIFY_TIMEOUT_MS = 10_000;
const CATALOG_TTL_MS = 5 * 60 * 1000;
const USAGE_TTL_MS = 60_000;

function initial(): AuthState {
  return { key: null, verifiedAt: null, balance: null, freeRemaining: null, error: null };
}

export interface AuthRuntime {
  input?: PluginInput;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

interface FreeQuota {
  daily_limit: number;
  remaining: number;
  resets_at: string;
  used_today: number;
}

interface AccountInfo {
  balance: string | null;
  bonusBalance: string | null;
  cashBalance: string | null;
  currency: string;
  freeQuota: FreeQuota | null;
  /** 今天（UTC）已消耗的 USD，用于余额进度条的分母；取不到为 null。 */
  spentToday: number | null;
}

const PROVIDER_ID = 'sandbase';
const PROVIDER_NAME = 'SandBase';
const PROVIDER_API = 'https://api.sandbase.ai/v1';
// 面板用 data URI 显示插件图标（宿主读取 auth.icon，不认包里的 svg 路径）。
const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iYmciIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjMTYyMzNmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzA3MGIxNCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ic2FuZCIgeDE9IjAiIHkxPSIxIiB4Mj0iMSIgeTI9IjAiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNjODg3NGQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjZjZkNzlhIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KICA8cmVjdCB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgcng9IjMwIiBmaWxsPSJ1cmwoI2JnKSIvPgogIDxyZWN0IHg9IjI2IiB5PSI4NCIgd2lkdGg9Ijc2IiBoZWlnaHQ9IjE0IiByeD0iNyIgZmlsbD0idXJsKCNzYW5kKSIgb3BhY2l0eT0iMC41Ii8+CiAgPHJlY3QgeD0iMzIiIHk9IjY0IiB3aWR0aD0iNjQiIGhlaWdodD0iMTQiIHJ4PSI3IiBmaWxsPSJ1cmwoI3NhbmQpIiBvcGFjaXR5PSIwLjc4Ii8+CiAgPHJlY3QgeD0iMzgiIHk9IjQ0IiB3aWR0aD0iNTIiIGhlaWdodD0iMTQiIHJ4PSI3IiBmaWxsPSJ1cmwoI3NhbmQpIi8+CiAgPGNpcmNsZSBjeD0iNjQiIGN5PSIyNyIgcj0iNi41IiBmaWxsPSIjOGZkNmZmIi8+Cjwvc3ZnPgo=';
const PROVIDER_NPM = '@ai-sdk/openai-compatible';

export function createSandBaseAuth(runtime: AuthRuntime = {}) {
  const input = runtime.input;
  const env = runtime.env ?? readEnv(input);
  let state: AuthState = initial();
  let usageCache: { key: string; at: number; info: AccountInfo } | null = null;
  let modelCache: { key: string; at: number; models: Record<string, unknown> } | null = null;

  const keyFromEnv = (): string | null => {
    const raw = env.SANDBASE_API_KEY;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      return normalizeApiKey(raw, 'SANDBASE_API_KEY');
    } catch {
      return null;
    }
  };

  const key = (): string => {
    const stored = state.key;
    if (stored) return stored;
    const fromEnv = keyFromEnv();
    if (fromEnv) return fromEnv;
    throw Object.assign(new Error('No SandBase API key is configured.'), {
      code: 'configuration',
      hint: 'Save the key on the SandBase plugin row in Agent2API, or set SANDBASE_API_KEY in the environment that starts Agent2API.',
    });
  };

  const fetchAccount = async (rawKey: string): Promise<AccountInfo> => {
    const now = runtime.now?.() ?? Date.now();
    if (usageCache && usageCache.key === rawKey && now - usageCache.at < USAGE_TTL_MS) {
      return usageCache.info;
    }
    const opts = {
      baseUrl: readBaseUrl(input),
      apiKey: rawKey,
      timeoutMs: VERIFY_TIMEOUT_MS,
      ...(runtime.fetchImpl ? { fetchImpl: runtime.fetchImpl } : {}),
    };
    const balance = await callJson<Record<string, unknown>>(opts, 'GET', '/v1/account/balance');
    // 免费次数只在 MCP sandbase_account 里，REST 没有；MCP 失败时仍返回 REST 余额。
    let freeQuota: FreeQuota | null = null;
    try {
      const account = await mcpAccount({
        baseUrl: opts.baseUrl,
        apiKey: rawKey,
        timeoutMs: VERIFY_TIMEOUT_MS,
        ...(runtime.fetchImpl ? { fetchImpl: runtime.fetchImpl } : {}),
      });
      const q = (account as { free_api_quota?: FreeQuota }).free_api_quota;
      if (q && typeof q.daily_limit === 'number' && typeof q.remaining === 'number') {
        freeQuota = {
          daily_limit: q.daily_limit,
          remaining: q.remaining,
          resets_at: typeof q.resets_at === 'string' ? q.resets_at : '',
          used_today: typeof q.used_today === 'number' ? q.used_today : Math.max(0, q.daily_limit - q.remaining),
        };
      }
    } catch {
      // 余额查询不因免费额度不可用而整体失败。
    }
    const info: AccountInfo = {
      balance: typeof balance.balance === 'string' ? balance.balance : null,
      bonusBalance: typeof balance.bonus_balance === 'string' ? balance.bonus_balance : null,
      cashBalance: typeof balance.cash_balance === 'string' ? balance.cash_balance : null,
      currency: 'USD',
      freeQuota,
      spentToday: 0,
    };
    try {
      const history = await callJson<{ items?: Array<{ created_at?: string; user_cost?: string }> }>(
        opts,
        'GET',
        '/v1/account/history?page=1&page_size=100',
      );
      const day = new Date(now).toISOString().slice(0, 10);
      let spent = 0;
      for (const item of history.items ?? []) {
        if (typeof item.created_at !== 'string' || !item.created_at.startsWith(day)) continue;
        const cost = Number(item.user_cost);
        if (Number.isFinite(cost) && cost > 0) spent += cost;
      }
      info.spentToday = spent;
    } catch {
      // 历史不可用时进度条按满额显示，不影响余额本身。
    }
    usageCache = { key: rawKey, at: now, info };
    return info;
  };

  const verify = async (rawKey: string) => {
    const info = await fetchAccount(rawKey);
    return { at: usageCache?.at ?? Date.now(), info };
  };

  const remember = async (authValue: unknown): Promise<void> => {
    const value = authValue as { type?: unknown; key?: unknown } | null;
    if (value?.type === 'api' && typeof value.key === 'string' && value.key.trim()) {
      try {
        state = { ...initial(), key: normalizeApiKey(value.key, 'SandBase plugin credential') };
      } catch (err) {
        state = { ...initial(), error: err instanceof Error ? err.message : String(err) };
      }
    }
  };

  const hooks = {
    config: async (cfg: { provider?: Record<string, unknown> }) => {
      cfg.provider ??= {};
      cfg.provider[PROVIDER_ID] ??= {
        name: PROVIDER_NAME,
        api: PROVIDER_API,
        npm: PROVIDER_NPM,
        models: {},
      };
    },

    auth: {
      provider: PROVIDER_ID,
      icon: ICON,
      methods: [
        {
          type: 'api' as const,
          label: 'SandBase API Key',
          placeholder: 'sk-…',
          prompts: [
            {
              type: 'password' as const,
              key: 'key',
              message: 'SandBase API Key（Console → Developer → API Keys 创建）',
              placeholder: 'sk-…',
              validate: (value: unknown): string | null => {
                if (typeof value !== 'string') return '请粘贴 SandBase API Key。';
                try {
                  normalizeApiKey(value, 'SandBase API Key');
                  return null;
                } catch {
                  return 'Key 不能为空，也不能含空格或换行。';
                }
              },
            },
          ],
          async authorize(
            inputs: Record<string, unknown> = {},
            context: { signal?: AbortSignal } = {},
          ) {
            let rawKey: string;
            try {
              rawKey = normalizeApiKey(typeof inputs.key === 'string' ? inputs.key : '', 'SandBase API Key');
            } catch {
              return { type: 'failed' as const, error: 'SandBase API Key 为空或格式不正确，未保存。' };
            }
            if (context.signal?.aborted) return { type: 'failed' as const, error: '已取消，未保存。' };
            try {
              const result = await verify(rawKey);
              state = {
                key: rawKey,
                verifiedAt: result.at,
                balance: result.info.balance,
                freeRemaining: null,
                error: null,
              };
              return { type: 'success' as const, key: rawKey };
            } catch (err) {
              return { type: 'failed' as const, error: err instanceof Error ? err.message : '验证失败，未保存。' };
            }
          },
        },
      ],
      async loader(getAuth: () => Promise<unknown>) {
        await remember(await getAuth());
        return {};
      },
      async usage(getAuth?: () => Promise<unknown>) {
        // 宿主调用 usage(getAuth, providerInfo) 时先同步保存的 key：环境变量之外，
        // 面板里保存过 key 的账号在这里才拿得到。
        if (getAuth) await remember(await getAuth().catch(() => null));
        let rawKey: string;
        try {
          rawKey = key();
        } catch {
          return {
            plan: 'SandBase',
            user: '未配置',
            windows: [],
            error: '未连接 SandBase。请在 SandBase 插件行配置 API Key，或设置 SANDBASE_API_KEY 环境变量。',
          };
        }
        const info = await fetchAccount(rawKey);
        state = {
          key: rawKey,
          verifiedAt: usageCache?.at ?? null,
          balance: info.balance,
          freeRemaining: info.freeQuota?.remaining ?? null,
          error: null,
        };
        const amount = Number(info.balance);
        // 宿主 reports.mjs 用 String(balance) 作为余额文案、number(balance) 作为数值；
        // 字符串不是 number，available 本就是 null，因此这里直接带单位，面板才显示 USD。
        const quotaWindow = info.freeQuota ? [{
          name: '每日免费数据 API',
          window: 'daily',
          used: (100 * info.freeQuota.used_today) / Math.max(1, info.freeQuota.daily_limit),
          amount: info.freeQuota.used_today,
          limit: info.freeQuota.daily_limit,
          remaining: info.freeQuota.remaining,
          unit: '次',
          resetsAt: Date.parse(info.freeQuota.resets_at),
          display: '剩 ' + info.freeQuota.remaining + '/' + info.freeQuota.daily_limit + ' 次',
        }] : [];
        // 余额也做成一条窗口：账号卡那个框只渲染 windows，这样它才和次数并排显示。
        // 进度条要有分母：总量 = 当前余额 + 今日已消耗；没有消耗时按满额显示。
        const spentToday = info.spentToday ?? 0;
        const balanceTotal = Number.isFinite(amount) ? amount + spentToday : 0;
        const balanceWindow = Number.isFinite(amount) && balanceTotal > 0 ? [{
          name: '余额',
          window: '余额',
          // aside：主框内联显示，同时让弹窗里那条裸 balanceView 被宿主去重过滤。
          aside: true,
          balance: amount,
          unit: 'USD',
          used: (spentToday / balanceTotal) * 100,
          amount: spentToday,
          limit: balanceTotal,
          display: (amount >= 0.01 ? amount.toFixed(2) : amount.toFixed(4)) + ' USD',
        }] : [];
        return {
          plan: 'SandBase',
          user: '余额 ' + (Number.isFinite(amount) ? amount.toFixed(2) + ' USD' : '未知') + ' · 免费次数 ' + (info.freeQuota ? info.freeQuota.remaining + '/' + info.freeQuota.daily_limit : '未知'),
          windows: [...quotaWindow, ...balanceWindow],
          balance: (Number.isFinite(amount) ? (amount >= 0.01 ? amount.toFixed(2) : amount.toFixed(4)) : info.balance) + ' USD',
        };
      },
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider: { models?: Record<string, unknown> }, context: { auth?: unknown } = {}) {
        let rawKey: string;
        try {
          rawKey = key();
        } catch {
          const authValue = context.auth as { type?: unknown; key?: unknown } | null;
          if (authValue?.type === 'api' && typeof authValue.key === 'string' && authValue.key.trim()) {
            rawKey = authValue.key;
          } else {
            return provider.models ?? {};
          }
        }
        const now = runtime.now?.() ?? Date.now();
        if (modelCache && modelCache.key === rawKey && now - modelCache.at < CATALOG_TTL_MS) {
          return modelCache.models;
        }
        const opts = {
          baseUrl: readBaseUrl(input),
          apiKey: rawKey,
          timeoutMs: 20_000,
          ...(runtime.fetchImpl ? { fetchImpl: runtime.fetchImpl } : {}),
        };
        const out: Record<string, unknown> = {};
        for (const type of ['llm'] as const) {
          const res = await callJson<{ data?: Array<{ id?: string }> }>(opts, 'GET', '/v1/models?type=' + type);
          for (const m of res.data ?? []) {
            if (typeof m.id === 'string' && m.id) out[m.id] = { id: m.id, name: m.id };
          }
        }
        modelCache = { key: rawKey, at: now, models: out };
        return out;
      },
    },
  };

  return { hooks, key, state: () => ({ ...state }) };
}
