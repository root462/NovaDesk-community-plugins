// src/errors.ts
class SandBaseError extends Error {
  code;
  hint;
  constructor(code, message, hint) {
    super(message);
    this.name = "SandBaseError";
    this.code = code;
    this.hint = hint;
  }
  toJSON() {
    return { error: { code: this.code, message: this.message, ...this.hint ? { hint: this.hint } : {} } };
  }
}

// src/http.ts
var DEFAULT_TIMEOUT_MS = 120000;
function trimBody(text, max = 4000) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}
async function callJson(opts, method, path, body) {
  const fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort);
  try {
    const headers = {
      Authorization: "Bearer " + opts.apiKey,
      Accept: "application/json"
    };
    if (body !== undefined)
      headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetchImpl(opts.baseUrl + path, {
        method,
        headers,
        signal: controller.signal,
        ...body !== undefined ? { body: JSON.stringify(body) } : {}
      });
    } catch (err) {
      const aborted = controller.signal.aborted;
      throw new SandBaseError(aborted ? "timeout" : "network", aborted ? "SandBase request timed out after " + timeoutMs + " ms (" + method + " " + path + ")." : "SandBase request failed: " + (err instanceof Error ? err.message : String(err)));
    }
    const text = await res.text();
    if (res.status === 401) {
      throw new SandBaseError("auth", "SandBase rejected the API key (HTTP 401).", "Check SANDBASE_API_KEY; keys start with sk-.");
    }
    if (res.status === 402) {
      throw new SandBaseError("insufficient_balance", "SandBase reports insufficient balance (HTTP 402).", "Top up or use a capability covered by free_api_quota.");
    }
    if (!res.ok) {
      throw new SandBaseError("http_" + res.status, "SandBase returned HTTP " + res.status + " for " + method + " " + path + ": " + trimBody(text));
    }
    if (!text.trim())
      return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new SandBaseError("bad_response", "SandBase returned non-JSON content for " + method + " " + path + ": " + trimBody(text));
    }
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

// src/mcp.ts
var DEFAULT_MCP_TIMEOUT_MS = 180000;
async function rpc(opts, method, params, sessionId) {
  const fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS;
  const controller = new AbortController;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort);
  try {
    const headers = {
      Authorization: "Bearer " + opts.apiKey,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream"
    };
    if (sessionId)
      headers["mcp-session-id"] = sessionId;
    const res = await fetchImpl(opts.baseUrl + "/v1/mcp", {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
    });
    const text = await res.text();
    if (!res.ok) {
      throw new SandBaseError("http_" + res.status, "SandBase MCP gateway returned HTTP " + res.status + ": " + text.slice(0, 500));
    }
    const payload = text.trim().replace(/^data:\s*/gm, "");
    const lastLine = payload.split(`
`).filter((line) => line.trim().startsWith("{")).pop() ?? payload;
    const parsed = JSON.parse(lastLine);
    if (parsed.error) {
      throw new SandBaseError("mcp_error", "SandBase MCP gateway error (" + (parsed.error.code ?? "?") + "): " + (parsed.error.message ?? ""));
    }
    return parsed;
  } catch (err) {
    if (err instanceof SandBaseError)
      throw err;
    if (opts.signal?.aborted || err instanceof Error && err.name === "AbortError") {
      throw new SandBaseError("aborted", "SandBase MCP call aborted: " + method);
    }
    throw new SandBaseError("network", "SandBase MCP call failed: " + (err instanceof Error ? err.message : String(err)), "A handshake (initialize + mcp-session-id) is required for every /v1/mcp session.");
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
async function initialize(opts) {
  const res = await rpc(opts, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "agent2api-sandbase-plugin", version: "0.1.0" }
  });
  const result = res.result;
  if (!result) {
    throw new SandBaseError("mcp_error", "SandBase MCP initialize returned no result.");
  }
  return String(res.sessionId ?? "");
}
var cachedSession = null;
async function ensureSession(opts) {
  if (cachedSession && cachedSession.key === opts.apiKey)
    return cachedSession.id;
  const id = await initialize(opts);
  cachedSession = { key: opts.apiKey, id };
  return id;
}
async function mcpCall(opts, tool, args) {
  const sessionId = await ensureSession(opts);
  let res;
  try {
    res = await rpc(opts, "tools/call", { name: tool, arguments: args }, sessionId);
  } catch (err) {
    if (err instanceof SandBaseError && (err.code === "http_404" || err.code === "http_400" || err.code === "mcp_error")) {
      cachedSession = null;
      const retrySession = await ensureSession(opts);
      res = await rpc(opts, "tools/call", { name: tool, arguments: args }, retrySession);
    } else {
      throw err;
    }
  }
  const result = res.result;
  if (result?.isError) {
    const text = Array.isArray(result.content) ? result.content.map((p) => p.text ?? "").join("") : "";
    throw new SandBaseError("tool_error", text || "SandBase reported a tool error.");
  }
  if (result?.structuredContent !== undefined)
    return result.structuredContent;
  const text = Array.isArray(result?.content) ? result.content.map((p) => p.text ?? "").join("") : "";
  if (!text)
    return result ?? {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}
async function mcpAccount(opts) {
  const account = await mcpCall(opts, "sandbase_account", {});
  return account ?? {};
}

// src/config.ts
var DEFAULT_BASE_URL = "https://api.sandbase.ai";
var MAX_KEY_LENGTH = 4096;
var FORBIDDEN = /[\s\u0000-\u001f\u007f]/;
function normalizeApiKey(raw, source) {
  const key = raw.trim();
  if (!key) {
    throw new SandBaseError("configuration", source + " is empty. Create a key in SandBase Console > Developer > API Keys.");
  }
  if (key.length > MAX_KEY_LENGTH || FORBIDDEN.test(key)) {
    throw new SandBaseError("configuration", source + " is malformed (too long, or contains whitespace or control characters).");
  }
  return key;
}
function readEnv(input) {
  const fromInput = input?.novadesk?.env;
  if (fromInput && typeof fromInput === "object")
    return fromInput;
  return {};
}
function readBaseUrl(input) {
  const env = readEnv(input);
  const raw = env.SANDBASE_BASE_URL;
  const value = typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_BASE_URL;
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(value)) {
    throw new SandBaseError("configuration", "SANDBASE_BASE_URL must be an https origin without a path, such as https://api.sandbase.ai");
  }
  return value.replace(/\/+$/, "");
}

// src/auth.ts
var VERIFY_TIMEOUT_MS = 1e4;
var CATALOG_TTL_MS = 5 * 60 * 1000;
var USAGE_TTL_MS = 60000;
function initial() {
  return { key: null, verifiedAt: null, balance: null, freeRemaining: null, error: null };
}
var PROVIDER_ID = "sandbase";
var PROVIDER_NAME = "SandBase";
var PROVIDER_API = "https://api.sandbase.ai/v1";
var ICON = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iYmciIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjMTYyMzNmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzA3MGIxNCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ic2FuZCIgeDE9IjAiIHkxPSIxIiB4Mj0iMSIgeTI9IjAiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNjODg3NGQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjZjZkNzlhIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KICA8cmVjdCB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgcng9IjMwIiBmaWxsPSJ1cmwoI2JnKSIvPgogIDxyZWN0IHg9IjI2IiB5PSI4NCIgd2lkdGg9Ijc2IiBoZWlnaHQ9IjE0IiByeD0iNyIgZmlsbD0idXJsKCNzYW5kKSIgb3BhY2l0eT0iMC41Ii8+CiAgPHJlY3QgeD0iMzIiIHk9IjY0IiB3aWR0aD0iNjQiIGhlaWdodD0iMTQiIHJ4PSI3IiBmaWxsPSJ1cmwoI3NhbmQpIiBvcGFjaXR5PSIwLjc4Ii8+CiAgPHJlY3QgeD0iMzgiIHk9IjQ0IiB3aWR0aD0iNTIiIGhlaWdodD0iMTQiIHJ4PSI3IiBmaWxsPSJ1cmwoI3NhbmQpIi8+CiAgPGNpcmNsZSBjeD0iNjQiIGN5PSIyNyIgcj0iNi41IiBmaWxsPSIjOGZkNmZmIi8+Cjwvc3ZnPgo=";
var PROVIDER_NPM = "@ai-sdk/openai-compatible";
function createSandBaseAuth(runtime = {}) {
  const input = runtime.input;
  const env = runtime.env ?? readEnv(input);
  let state = initial();
  let usageCache = null;
  let modelCache = null;
  const keyFromEnv = () => {
    const raw = env.SANDBASE_API_KEY;
    if (typeof raw !== "string" || !raw.trim())
      return null;
    try {
      return normalizeApiKey(raw, "SANDBASE_API_KEY");
    } catch {
      return null;
    }
  };
  const key = () => {
    const stored = state.key;
    if (stored)
      return stored;
    const fromEnv = keyFromEnv();
    if (fromEnv)
      return fromEnv;
    throw Object.assign(new Error("No SandBase API key is configured."), {
      code: "configuration",
      hint: "Save the key on the SandBase plugin row in Agent2API, or set SANDBASE_API_KEY in the environment that starts Agent2API."
    });
  };
  const fetchAccount = async (rawKey) => {
    const now = runtime.now?.() ?? Date.now();
    if (usageCache && usageCache.key === rawKey && now - usageCache.at < USAGE_TTL_MS) {
      return usageCache.info;
    }
    const opts = {
      baseUrl: readBaseUrl(input),
      apiKey: rawKey,
      timeoutMs: VERIFY_TIMEOUT_MS,
      ...runtime.fetchImpl ? { fetchImpl: runtime.fetchImpl } : {}
    };
    const balance = await callJson(opts, "GET", "/v1/account/balance");
    let freeQuota = null;
    try {
      const account = await mcpAccount({
        baseUrl: opts.baseUrl,
        apiKey: rawKey,
        timeoutMs: VERIFY_TIMEOUT_MS,
        ...runtime.fetchImpl ? { fetchImpl: runtime.fetchImpl } : {}
      });
      const q = account.free_api_quota;
      if (q && typeof q.daily_limit === "number" && typeof q.remaining === "number") {
        freeQuota = {
          daily_limit: q.daily_limit,
          remaining: q.remaining,
          resets_at: typeof q.resets_at === "string" ? q.resets_at : "",
          used_today: typeof q.used_today === "number" ? q.used_today : Math.max(0, q.daily_limit - q.remaining)
        };
      }
    } catch {}
    const info = {
      balance: typeof balance.balance === "string" ? balance.balance : null,
      bonusBalance: typeof balance.bonus_balance === "string" ? balance.bonus_balance : null,
      cashBalance: typeof balance.cash_balance === "string" ? balance.cash_balance : null,
      currency: "USD",
      freeQuota,
      spentToday: 0
    };
    try {
      const history = await callJson(opts, "GET", "/v1/account/history?page=1&page_size=100");
      const day = new Date(now).toISOString().slice(0, 10);
      let spent = 0;
      for (const item of history.items ?? []) {
        if (typeof item.created_at !== "string" || !item.created_at.startsWith(day))
          continue;
        const cost = Number(item.user_cost);
        if (Number.isFinite(cost) && cost > 0)
          spent += cost;
      }
      info.spentToday = spent;
    } catch {}
    usageCache = { key: rawKey, at: now, info };
    return info;
  };
  const verify = async (rawKey) => {
    const info = await fetchAccount(rawKey);
    return { at: usageCache?.at ?? Date.now(), info };
  };
  const remember = async (authValue) => {
    const value = authValue;
    if (value?.type === "api" && typeof value.key === "string" && value.key.trim()) {
      try {
        state = { ...initial(), key: normalizeApiKey(value.key, "SandBase plugin credential") };
      } catch (err) {
        state = { ...initial(), error: err instanceof Error ? err.message : String(err) };
      }
    }
  };
  const hooks = {
    config: async (cfg) => {
      cfg.provider ??= {};
      cfg.provider[PROVIDER_ID] ??= {
        name: PROVIDER_NAME,
        api: PROVIDER_API,
        npm: PROVIDER_NPM,
        models: {}
      };
    },
    auth: {
      provider: PROVIDER_ID,
      icon: ICON,
      methods: [
        {
          type: "api",
          label: "SandBase API Key",
          placeholder: "sk-…",
          prompts: [
            {
              type: "password",
              key: "key",
              message: "SandBase API Key（Console → Developer → API Keys 创建）",
              placeholder: "sk-…",
              validate: (value) => {
                if (typeof value !== "string")
                  return "请粘贴 SandBase API Key。";
                try {
                  normalizeApiKey(value, "SandBase API Key");
                  return null;
                } catch {
                  return "Key 不能为空，也不能含空格或换行。";
                }
              }
            }
          ],
          async authorize(inputs = {}, context = {}) {
            let rawKey;
            try {
              rawKey = normalizeApiKey(typeof inputs.key === "string" ? inputs.key : "", "SandBase API Key");
            } catch {
              return { type: "failed", error: "SandBase API Key 为空或格式不正确，未保存。" };
            }
            if (context.signal?.aborted)
              return { type: "failed", error: "已取消，未保存。" };
            try {
              const result = await verify(rawKey);
              state = {
                key: rawKey,
                verifiedAt: result.at,
                balance: result.info.balance,
                freeRemaining: null,
                error: null
              };
              return { type: "success", key: rawKey };
            } catch (err) {
              return { type: "failed", error: err instanceof Error ? err.message : "验证失败，未保存。" };
            }
          }
        }
      ],
      async loader(getAuth) {
        await remember(await getAuth());
        return {};
      },
      async usage(getAuth) {
        if (getAuth)
          await remember(await getAuth().catch(() => null));
        let rawKey;
        try {
          rawKey = key();
        } catch {
          return {
            plan: "SandBase",
            user: "未配置",
            windows: [],
            error: "未连接 SandBase。请在 SandBase 插件行配置 API Key，或设置 SANDBASE_API_KEY 环境变量。"
          };
        }
        const info = await fetchAccount(rawKey);
        state = {
          key: rawKey,
          verifiedAt: usageCache?.at ?? null,
          balance: info.balance,
          freeRemaining: info.freeQuota?.remaining ?? null,
          error: null
        };
        const amount = Number(info.balance);
        const quotaWindow = info.freeQuota ? [{
          name: "每日免费数据 API",
          window: "daily",
          used: 100 * info.freeQuota.used_today / Math.max(1, info.freeQuota.daily_limit),
          amount: info.freeQuota.used_today,
          limit: info.freeQuota.daily_limit,
          remaining: info.freeQuota.remaining,
          unit: "次",
          resetsAt: Date.parse(info.freeQuota.resets_at),
          display: "剩 " + info.freeQuota.remaining + "/" + info.freeQuota.daily_limit + " 次"
        }] : [];
        const spentToday = info.spentToday ?? 0;
        const balanceTotal = Number.isFinite(amount) ? amount + spentToday : 0;
        const balanceWindow = Number.isFinite(amount) && balanceTotal > 0 ? [{
          name: "余额",
          window: "余额",
          aside: true,
          balance: amount,
          unit: "USD",
          used: spentToday / balanceTotal * 100,
          amount: spentToday,
          limit: balanceTotal,
          display: (amount >= 0.01 ? amount.toFixed(2) : amount.toFixed(4)) + " USD"
        }] : [];
        return {
          plan: "SandBase",
          user: "余额 " + (Number.isFinite(amount) ? amount.toFixed(2) + " USD" : "未知") + " · 免费次数 " + (info.freeQuota ? info.freeQuota.remaining + "/" + info.freeQuota.daily_limit : "未知"),
          windows: [...quotaWindow, ...balanceWindow],
          balance: (Number.isFinite(amount) ? amount >= 0.01 ? amount.toFixed(2) : amount.toFixed(4) : info.balance) + " USD"
        };
      }
    },
    provider: {
      id: PROVIDER_ID,
      async models(provider, context = {}) {
        let rawKey;
        try {
          rawKey = key();
        } catch {
          const authValue = context.auth;
          if (authValue?.type === "api" && typeof authValue.key === "string" && authValue.key.trim()) {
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
          timeoutMs: 20000,
          ...runtime.fetchImpl ? { fetchImpl: runtime.fetchImpl } : {}
        };
        const out = {};
        for (const type of ["llm"]) {
          const res = await callJson(opts, "GET", "/v1/models?type=" + type);
          for (const m of res.data ?? []) {
            if (typeof m.id === "string" && m.id)
              out[m.id] = { id: m.id, name: m.id };
          }
        }
        modelCache = { key: rawKey, at: now, models: out };
        return out;
      }
    }
  };
  return { hooks, key, state: () => ({ ...state }) };
}

// index.ts
var SandBasePlugin = async (input) => {
  const auth = createSandBaseAuth({ input: input ?? Object.create(null) });
  return auth.hooks;
};
export {
  SandBasePlugin
};
