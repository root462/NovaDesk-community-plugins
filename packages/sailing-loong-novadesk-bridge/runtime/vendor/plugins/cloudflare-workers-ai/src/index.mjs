// Cloudflare Workers AI Plugin for NovaDesk
// LoongPass accepts only models exercised through the official chat endpoint.
// https://developers.cloudflare.com/workers-ai/platform/pricing/

const CF_WORKERS_AI_ID = "cloudflare-workers-ai";
const CF_API = "https://api.cloudflare.com/client/v4";
const CHAT_SDK = "@ai-sdk/openai-compatible";
const FREE_ALLOCATION_NEURONS = 10000; // per day, both plans
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_S = 86400; // novadesk's UsageWindow.span unit is seconds, not ms
const SPENT_ALLOCATION_CODE = 3036; // "you have used up your daily free allocation"

function nextUtcMidnight(now = Date.now()) {
  return new Date((Math.floor(now / DAY_MS) + 1) * DAY_MS);
}

const MODELS = new Map([
  ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    name: "Llama 3.3 70B Instruct FP8 Fast", context: 24000, image: false,
    cost: { input: 0.293, output: 2.253 },
  }],
  ["@cf/meta/llama-4-scout-17b-16e-instruct", {
    name: "Llama 4 Scout 17B 16E Instruct", context: 131000, image: true,
    cost: { input: 0.27, output: 0.85 },
  }],
]);

function accountURL(accountId) {
  return CF_API + "/accounts/" + accountId;
}

function buildModels({ accountId, models, workersPlan }) {
  if (!["free", "verified-free"].includes(workersPlan) || !Array.isArray(models)) return {};
  const result = {};
  for (const [id, meta] of MODELS) {
    if (!models.includes(id)) continue;
    result[id] = {
      id,
      providerID: CF_WORKERS_AI_ID,
      name: meta.name,
      api: { id, url: accountURL(accountId) + "/ai/v1", npm: CHAT_SDK },
      limit: { context: meta.context, output: 4096 },
      capabilities: {
        temperature: true, reasoning: false, attachment: meta.image, toolcall: true,
        input: { text: true, image: meta.image }, output: { text: true }, interleaved: false,
      },
      cost: { ...meta.cost, cache: { read: 0, write: 0 } },
      variants: {},
      status: "active",
    };
  }
  return result;
}

const ACCOUNT_ERROR = "无法核对 Cloudflare 账号，请检查 Account ID、令牌及 Account Settings 读取权限。";
const PLAN_ERROR = "仅支持 Workers Free，请先在 Cloudflare 控制台核对 Workers 套餐。";
const MODEL_ERROR = "无法读取支持的模型，请检查 Workers AI 的读取和编辑权限。";
const USAGE_ERROR = "无法核对今日 Neurons 用量，请检查 Account Analytics 读取权限。";

function localError(e) {
  return [ACCOUNT_ERROR, PLAN_ERROR, MODEL_ERROR, USAGE_ERROR].includes(e?.message) ? e.message : ACCOUNT_ERROR;
}

function validAccountId(value) {
  return typeof value === "string" && /^[0-9a-f]{32}$/i.test(value);
}

function credentials(auth) {
  const key = auth?.key;
  if (typeof key !== "string" || !/^[!-~]+$/.test(key) || !validAccountId(auth?.metadata?.accountId)) {
    throw new Error(ACCOUNT_ERROR);
  }
  const { accountId, models, workersPlan } = auth.metadata;
  return { key, accountId, models, workersPlan };
}

// A plain "Free" zone designation does not establish the Workers plan.
// Treat only a Workers-specific answer as authoritative. A user confirmation
// cannot override an explicit Paid plan, even after a successful sign-in.
function workersPlan(account, confirmed) {
  const name = account.plan?.name ?? account.plan;
  if (typeof name === "string" && /^workers free$/i.test(name.trim())) {
    return { source: "verified-free", label: "Workers Free" };
  }
  if (name != null && !(typeof name === "string" && /^free$/i.test(name.trim()))) {
    throw new Error(PLAN_ERROR);
  }
  return confirmed === "free"
    ? { source: "free", label: "Workers Free（用户确认）" }
    : { source: "unknown", label: "Workers 套餐未知（仅查看额度）" };
}

function dailyUsage(info, accountId) {
  const accounts = info?.data?.viewer?.accounts;
  if ((info?.errors != null && (!Array.isArray(info.errors) || info.errors.length)) ||
      !Array.isArray(accounts) || accounts.length !== 1) throw new Error(USAGE_ERROR);
  const account = accounts[0];
  if (account?.accountTag != null && account.accountTag !== accountId) throw new Error(USAGE_ERROR);
  const rows = account?.aiInferenceAdaptiveGroups;
  if (!Array.isArray(rows)) throw new Error(USAGE_ERROR);
  // Only a successful, empty aggregation is a real zero.
  let used = 0;
  for (const row of rows) {
    const count = row?.sum?.totalNeurons;
    if (!Number.isFinite(count) || count < 0) throw new Error(USAGE_ERROR);
    used += count;
    if (!Number.isFinite(used)) throw new Error(USAGE_ERROR);
  }
  return used;
}

// The request stays in OpenAI chat format. Keep gateway, batch and model
// override options out, including duplicate JSON keys with different values.
const CHAT_FIELDS = new Set([
  "model", "messages", "stream", "stream_options", "max_tokens", "max_completion_tokens",
  "temperature", "top_p", "top_k", "seed", "stop", "frequency_penalty", "presence_penalty",
  "repetition_penalty", "response_format", "tools", "tool_choice", "parallel_tool_calls",
  "logprobs", "top_logprobs", "user", "n",
]);

async function chatBody(req, target, models) {
  if (req.method !== "POST" || req.url !== target) throw new Error("仅支持本账号的 Cloudflare 聊天接口。");
  const body = await req.json().catch(() => null);
  if (typeof body?.model !== "string" || !Object.hasOwn(models, body.model) ||
      !Array.isArray(body.messages) || !body.messages.length ||
      Object.keys(body).some(k => !CHAT_FIELDS.has(k)) || (body.n !== undefined && body.n !== 1)) {
    throw new Error("不支持此 Cloudflare 模型或请求参数。");
  }
  if (!models[body.model].capabilities.input.image) {
    // Workers' text-only schema requires a string even for the assistant
    // message requesting a tool. Preserve the call and its result verbatim.
    for (const message of body.messages) {
      if (message?.role === "assistant" && message.tool_calls?.length && message.content == null) {
        message.content = "";
      }
      if (!Array.isArray(message?.content)) continue;
      if (!message.content.every(p => p?.type === "text" && typeof p.text === "string")) {
        throw new Error("此模型仅支持文本，请使用 Llama 4 Scout 发送图片。");
      }
      message.content = message.content.map(p => p.text).join("");
    }
  }
  return JSON.stringify(body);
}

function untilReset(midnight) {
  return String(Math.max(1, Math.ceil((midnight - Date.now()) / 1000)));
}

// Workers AI sometimes emits a bare number or boolean for a text token in
// SSE, e.g. {"delta":{"content":39}}. Clients aggregating string deltas
// otherwise lose those tokens. Leave tool arguments, usage and nulls alone.
function textDeltas(response) {
  if (!response.ok || !response.body || !/^text\/event-stream\b/i.test(response.headers.get("content-type") ?? "")) {
    return response;
  }
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  let pending = "";
  function line(raw) {
    if (!raw.startsWith("data:") || !/"content"\s*:\s*(?:[-0-9]|true|false)/.test(raw)) return raw;
    let event;
    try { event = JSON.parse(raw.slice(5)); } catch { return raw; }
    if (!Array.isArray(event?.choices)) return raw;
    let changed = false;
    for (const choice of event.choices) {
      const delta = choice?.delta;
      if (typeof delta?.content === "number" || typeof delta?.content === "boolean") {
        delta.content = String(delta.content);
        changed = true;
      }
    }
    return changed ? "data: " + JSON.stringify(event) + (raw.endsWith("\r") ? "\r" : "") : raw;
  }
  const stream = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      const rows = (pending + decoder.decode(chunk, { stream: true })).split("\n");
      pending = rows.pop();
      if (rows.length) controller.enqueue(encoder.encode(rows.map(line).join("\n") + "\n"));
    },
    flush(controller) {
      pending += decoder.decode();
      if (pending) controller.enqueue(encoder.encode(line(pending)));
    },
  }));
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(stream, { status: response.status, statusText: response.statusText, headers });
}

export async function CloudflareWorkersAIPlugin(_input, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const spentUntil = new Map();

  // Only local messages cross the host boundary on failure. Never include
  // the API Token, Account ID or a vendor response in sign-in errors.
  async function read(url, key, signal, error, query) {
    const timeout = AbortSignal.timeout(15_000);
    try {
      const res = await fetchImpl(url, {
        method: query ? "POST" : "GET",
        headers: { authorization: `Bearer ${key}`, ...(query ? { "content-type": "application/json" } : {}) },
        body: query ? JSON.stringify({ query }) : undefined,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: "error",
      });
      if (!res.ok) throw new Error(error);
      const info = await res.json();
      if (query) return info;
      if (info?.success !== true || info.errors?.length) throw new Error(error);
      return info.result;
    } catch {
      throw new Error(error);
    }
  }

  async function snapshot({ key, accountId, workersPlan: confirmed }, signal) {
    const midnight = nextUtcMidnight();
    const query =
      'query { viewer { accounts(filter: {accountTag: "' + accountId +
      '"}) { aiInferenceAdaptiveGroups(limit: 100, filter: {datetimeHour_geq: "' +
      new Date(midnight.getTime() - DAY_MS).toISOString() + '", datetimeHour_lt: "' + midnight.toISOString() +
      '"}) { sum { totalNeurons } } } } }';
    const [account, info] = await Promise.all([
      read(accountURL(accountId), key, signal, ACCOUNT_ERROR),
      read(CF_API + "/graphql", key, signal, USAGE_ERROR, query),
    ]);
    if (account?.id !== accountId) throw new Error(ACCOUNT_ERROR);
    const plan = workersPlan(account, confirmed);
    const used = dailyUsage(info, accountId);
    if (Date.now() >= midnight) throw new Error(USAGE_ERROR);
    return { plan, used, midnight };
  }

  return {
    async config(cfg) {
      cfg.provider ??= {};
      cfg.provider[CF_WORKERS_AI_ID] = {
        name: "Cloudflare Workers AI",
        npm: CHAT_SDK,
        models: {},
      };
    },
    auth: {
      provider: CF_WORKERS_AI_ID,
      maxConcurrency: 1,
      same(a, b) {
        const id = a?.metadata?.accountId;
        return validAccountId(id) && id === b?.metadata?.accountId;
      },
      methods: [
        {
          type: "api",
          label: "Cloudflare API Token",
          prompts: [
            {
              type: "password",
              key: "token",
              message: "API Token 需有 Workers AI 读写、Account Settings 和 Account Analytics 读取权限。",
              placeholder: "Cloudflare API Token",
              validate: v => v?.trim() ? undefined : "请填写 API Token。",
            },
            {
              type: "text",
              key: "accountId",
              message: "Cloudflare 账号 ID（Account ID）",
              placeholder: "32 位十六进制字符",
              validate: v => validAccountId(v?.trim()) ? undefined : "请填写 32 位 Account ID。",
            },
            {
              type: "select",
              key: "workersPlan",
              message: "请核对 Workers 套餐。付费套餐超过每日赠送额度会收费，升级前请停用此账号。",
              options: [
                { value: "unknown", label: "仅在官方确认 Workers Free 时开放模型" },
                { value: "free", label: "我已确认此账号使用 Workers Free" },
              ],
            },
          ],
          async authorize(input, { signal } = {}) {
            const key = typeof input?.token === "string" ? input.token.trim() : "";
            const accountId = typeof input?.accountId === "string" ? input.accountId.trim().toLowerCase() : "";
            if (!/^[!-~]+$/.test(key) || !validAccountId(accountId)) return { type: "failed", error: ACCOUNT_ERROR };
            try {
              const [{ plan }, catalog] = await Promise.all([
                snapshot({ key, accountId, workersPlan: input.workersPlan }, signal),
                read(accountURL(accountId) + "/ai/models/search?per_page=100", key, signal, MODEL_ERROR),
              ]);
              const models = [...MODELS.keys()].filter(id => Array.isArray(catalog) && catalog.some(m => m?.name === id));
              if (!models.length) return { type: "failed", error: MODEL_ERROR };
              return { type: "success", key, metadata: { accountId, workersPlan: plan.source, models } };
            } catch (e) {
              return { type: "failed", error: localError(e) };
            }
          },
        },
      ],
      async loader(getAuth) {
        const auth = credentials(await getAuth());
        const { key: apiKey, accountId } = auth;
        const baseURL = accountURL(accountId) + "/ai/v1";
        const targetURL = baseURL + "/chat/completions";
        const models = buildModels(auth);
        return {
          baseURL,
          apiKey,
          async fetch(input, init) {
            const req = new Request(input, init);
            const body = await chatBody(req, targetURL, models);
            const signal = init?.signal ?? req.signal;
            signal.throwIfAborted();
            const { plan, used, midnight } = await snapshot(auth, signal);
            if (plan.source === "unknown") throw new Error(PLAN_ERROR);
            if (used >= FREE_ALLOCATION_NEURONS || spentUntil.get(accountId) > Date.now()) {
              return Response.json({ errors: [{ code: SPENT_ALLOCATION_CODE, message: "今日 Neurons 额度已用尽。" }] },
                { status: 429, headers: { "Retry-After": untilReset(midnight) } });
            }
            signal.throwIfAborted();
            const resp = await fetchImpl(targetURL, {
              method: "POST",
              headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
              body,
              signal,
              redirect: "error",
            });
            if (resp.status !== 429) return textDeltas(resp);
            // A spent daily free allocation is refused until 00:00 UTC, but
            // Cloudflare's 429 says nothing of when (no Retry-After, no
            // timestamp), so novadesk would retry every 15 minutes until
            // midnight. A 3036 is exactly that refusal — answer it with the
            // real rest. Any other 429 is transient and keeps its own words:
            // a day-long Retry-After on a plain rate limit would bench a
            // working account for hours.
            const text = await resp.text().catch(() => "");
            let spentAllocation = false;
            try {
              spentAllocation = (JSON.parse(text)?.errors ?? []).some(
                (e) => e?.code === SPENT_ALLOCATION_CODE,
              );
            } catch {
              /* non-JSON body: pass through */
            }
            if (!spentAllocation) {
              return new Response(text, { status: resp.status, statusText: resp.statusText, headers: resp.headers });
            }
            spentUntil.set(accountId, midnight.getTime());
            const headersOut = new Headers(resp.headers);
            headersOut.set("Retry-After", untilReset(midnight));
            return new Response(text, { status: resp.status, statusText: resp.statusText, headers: headersOut });
          },
        };
      },
      async usage(getAuth, _provider, { signal } = {}) {
        try {
          const auth = credentials(await getAuth());
          const { plan, used, midnight } = await snapshot(auth, signal);
          const at = midnight.toISOString();
          // A 3036 is stronger evidence of exhaustion than delayed analytics.
          // It establishes zero remaining, not an exact amount spent.
          const lagging = spentUntil.get(auth.accountId) > Date.now() && used < FREE_ALLOCATION_NEURONS;
          const remaining = lagging ? 0 : Math.max(0, FREE_ALLOCATION_NEURONS - used);
          return {
            plan: plan.label,
            creditBatches: [{ at, unit: "neurons", issued: FREE_ALLOCATION_NEURONS, remaining }],
            windows: [{
              name: "每日赠送额度",
              span: DAY_S,
              resetsAt: at,
              runsOutAt: at,
              runsOut: remaining,
              amount: lagging ? null : used,
              balance: remaining,
              used: lagging ? 100 : Math.min(100, (100 * used) / FREE_ALLOCATION_NEURONS),
              limit: FREE_ALLOCATION_NEURONS,
              unit: "neurons",
              walletScope: "account",
            }],
          };
        } catch (e) {
          return { error: localError(e), windows: [] };
        }
      },
    },
    provider: {
      id: CF_WORKERS_AI_ID,
      async models(_provider, { auth } = {}) {
        return auth ? buildModels(credentials(auth)) : {};
      },
    },
  };
}
