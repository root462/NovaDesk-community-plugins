import { explainResponse } from "./response.mjs";
import { SITES, meta, ACCOUNT_PROMPTS, authorizeAccount, usableModelKey,
  tokenBalanceWithFallback, passwordCheckin, accountError } from "./account.mjs";
import { Models } from "@opencode-ai/models";
import { buildModelCatalog, MODELS_DEV_BASE_URL, PRICING_FALLBACK, enrichModel } from "./models.mjs";

const PROVIDER = "agentrouter";
const ENDPOINT = SITES.org.api;
function isAgentRouterProvider(id) {
  return id === PROVIDER || (typeof id === "string" && id.startsWith(`${PROVIDER}-`));
}
// Match NovaDesk's Codex CLI header preset exactly. These headers are always
// sent on model requests; there is no option to omit or replace them.
const DEFAULT_HEADERS = {
  "User-Agent": "codex_cli_rs/0.167.0 (Mac OS 26.6.0; arm64) Apple_Terminal/455",
  originator: "codex_cli_rs",
  version: "0.167.0",
  Accept: "application/json",
};
const catalogClient = Models.make({ baseUrl: MODELS_DEV_BASE_URL });

// Compatibility helpers for existing endpoint/header metadata. Authentication
// headers are assigned by their own operation, never copied across purposes.
function parseHeaders(text) {
  const out = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const s = line.trim(), at = s.indexOf(":");
    if (!s || s.startsWith("#") || at < 1) continue;
    const name = s.slice(0, at).trim(), value = s.slice(at + 1).trim();
    if (name && value) out[name] = value;
  }
  return out;
}

function applyHeaders(h, extra) {
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null || v === "") h.delete(k);
    else h.set(k, String(v));
  }
  return h;
}

function modelHeaders(provider) {
  const out = {};
  for (const m of Object.values(provider?.models ?? {})) {
    if (m && typeof m.headers === "object" && m.headers) Object.assign(out, m.headers);
  }
  return out;
}

function headersOf(provider, auth) {
  const out = {
    ...modelHeaders(provider),
    ...parseHeaders(provider?.headers), ...parseHeaders(meta(auth, "headers")),
  };
  // The Codex preset is authoritative: custom metadata may add other
  // headers, but cannot replace or omit these four.
  for (const name of Object.keys(out)) {
    if (/^(authorization|proxy-authorization|cookie|new-api-user|x-api-key|user-agent|originator|version|accept)$/i.test(name)) {
      delete out[name];
    }
  }
  return Object.assign(out, DEFAULT_HEADERS);
}

function isURLish(v) { return /^https?:\/\/\S+$/i.test(String(v ?? "").trim()); }

function apiBase(provider, auth) {
  const said = String(meta(auth, "endpoint") ?? provider?.endpoint ?? "").trim();
  if (isURLish(said)) {
    const root = said.replace(/\/+$/, "");
    return /\/v1$/i.test(root) ? root : `${root}/v1`;
  }
  const base = String(meta(auth, "apiBase") ?? "").trim();
  return base ? base.replace(/\/+$/, "") : `${ENDPOINT}/v1`;
}
function geminiBase(openAIBase) {
  const root = String(openAIBase ?? "").replace(/\/+$/, "");
  if (/\/v1beta$/i.test(root)) return root;
  const trimmed = root.replace(/\/v1$/i, "");
  return /\/v1beta$/i.test(trimmed) ? trimmed : `${trimmed}/v1beta`;
}

function siteBase(provider, auth) {
  // Existing metadata remains usable; new accounts keep an explicit trusted
  // site, with no fifth sign-in question. The plugin option site can be air.
  const said = String(meta(auth, "siteURL") ?? provider?.siteURL ?? "").trim();
  if (said) return said.replace(/\/+$/, "");
  return (SITES[meta(auth, "site") ?? provider?.site] ?? SITES.org).site;
}

function apiKey(auth) { return typeof auth?.key === "string" ? auth.key.trim() : ""; }

const MODALITY_NAMES = ["text", "image", "audio", "video", "pdf"];

function modalityFlags(values) {
  if (!Array.isArray(values)) return undefined;
  return Object.fromEntries(MODALITY_NAMES.map(name => [name,
    values.some(value => typeof value === "string" && (value === name || value.startsWith(`${name}/`)))]));
}

function capabilityFlags(entry) {
  const modalities = entry?.modalities && typeof entry.modalities === "object" ? entry.modalities : {};
  const input = modalityFlags(modalities.input);
  const output = modalityFlags(modalities.output);
  const reasoning = typeof entry?.reasoning === "boolean" ? entry.reasoning : undefined;
  const toolcall = typeof entry?.tool_call === "boolean" ? entry.tool_call : undefined;
  const temperature = typeof entry?.temperature === "boolean" ? entry.temperature : undefined;
  const attachment = typeof entry?.attachment === "boolean" ? entry.attachment
    : input ? Object.entries(input).some(([kind, enabled]) => kind !== "text" && enabled) : undefined;
  return {
    ...(input ? { input } : {}),
    ...(output ? { output } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(toolcall !== undefined ? { toolcall } : {}),
    ...(attachment !== undefined ? { attachment } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
  };
}

function modelsFrom(items, prices = new Map(),
  { openAIAPI = `${SITES.org.api}/v1`, anthropicAPI = SITES.org.site, catalog } = {}) {
  const geminiAPI = geminiBase(openAIAPI);
  const out = {};
  for (const item of items ?? []) {
    const id = String(item?.id ?? item?.model_name ?? "");
    if (!id) continue;
    const source = enrichModel({ ...item, id }, prices.get(id), catalog);
    if (!source) continue;
    const npm = source.provider?.npm ?? "@ai-sdk/openai-compatible";
    out[id] = {
      id,
      name: source.name ?? id,
      api: { id: item?.api_id ?? id,
        url: npm === "@ai-sdk/anthropic" ? anthropicAPI
          : npm === "@ai-sdk/google" ? geminiAPI : openAIAPI, npm },
      ...(source.description ? { description: source.description } : {}),
      ...(source.limit ? { limit: source.limit } : {}),
      capabilities: capabilityFlags(source),
      ...(source.variants ? { variants: source.variants } : {}),
      ...(typeof source.temperature === "boolean" ? { temperature: source.temperature } : {}),
      ...(source.release_date ? { release_date: source.release_date } : {}),
      ...(source.status ? { status: source.status } : {}),
    };
  }
  return out;
}

function declaredModels() {
  return Object.fromEntries(PRICING_FALLBACK.map(m => [m.model_name, enrichModel(m, {})]));
}

async function pricingOf(site, signal) {
  try {
    const res = await fetch(`${site}/api/pricing`, { headers: { Accept: "application/json" }, redirect: "manual", signal });
    if (!res.ok) return new Map();
    const json = await res.json();
    if (json?.success !== true || !Array.isArray(json.data)) return new Map();
    return new Map(json.data.filter(m => typeof m?.model_name === "string").map(m => [m.model_name, m]));
  } catch { return new Map(); }
}

async function catalogOf(signal) {
  try {
    const payload = await catalogClient.catalog({ signal });
    return buildModelCatalog(payload?.models, payload?.providers);
  } catch { return new Map(); }
}

async function modelsOf(provider, { auth } = {}) {
  const key = apiKey(auth);
  const site = siteBase(provider, auth);
  const api = apiBase(provider, auth);
  const customEndpoint = meta(auth, "endpoint") ?? provider?.endpoint;
  const anthropicAPI = isURLish(customEndpoint) ? api : site;
  const endpoints = { openAIAPI: api, anthropicAPI };
  const signal = AbortSignal.timeout(30_000);
  const pricesPromise = pricingOf(site, signal);
  const catalogPromise = catalogOf(signal);
  if (!usableModelKey(key)) {
    const [prices, catalog] = await Promise.all([pricesPromise, catalogPromise]);
    return modelsFrom(PRICING_FALLBACK, prices, { ...endpoints, catalog });
  }
  try {
    const [res, prices, catalog] = await Promise.all([
      fetch(`${api}/models`, {
        headers: { ...headersOf(provider, auth), Authorization: `Bearer ${key}` },
        redirect: "manual", signal,
      }),
      pricesPromise,
      catalogPromise,
    ]);
    // The account's own model list is authoritative. An empty or failed list
    // means no models are known for this account; never fill in fallback IDs.
    if (!res.ok) return {};
    const json = await res.json();
    if (!Array.isArray(json?.data)) return {};
    return modelsFrom(json.data, prices, { ...endpoints, catalog });
  } catch {
    return {};
  }
}

async function usageOf(getAuth, provider, context) {
  const auth = await getAuth();
  if (!auth) return { windows: [] };
  // Balance prefers the site selected for model roots and falls back to the
  // other trusted AgentRouter site when that site is unavailable.
  const primary = siteBase(provider, auth);
  const alternate = primary === SITES.air.site ? SITES.org.site : SITES.air.site;
  const result = await tokenBalanceWithFallback(primary, alternate, auth, context?.signal);
  if (!result.ok) return {
    error: accountError(result.why, "余额查询") + "；剩余额度未知。未使用密码或 API Key 回退查询。",
    windows: [], ...(result.why === "rejected" || result.why === "identity" ? { signIn: "expired" } : {}),
  };
  const bal = result.balance;
  const rateValue = Number(provider?.quotaPerUnit ?? 500000);
  const rate = Number.isFinite(rateValue) && rateValue > 0 ? rateValue : 500000;
  const dollars = n => Math.round(n / rate * 100) / 100;
  const left = dollars(bal.quota), spent = dollars(bal.used), whole = dollars(bal.total);
  const used = bal.total > 0 ? Math.min(100, Math.max(0, bal.used / bal.total * 100)) : 0;
  return {
    plan: bal.name || undefined, balance: `$${left.toFixed(2)}`,
    windows: [{ name: "Balance", used: Math.round(used * 10) / 10,
      remaining: Math.round((100 - used) * 10) / 10, amount: spent, limit: whole, unit: "usd",
      display: `$${left.toFixed(2)} / $${whole.toFixed(2)}` }],
  };
}

async function checkinOf(getAuth, provider, context) {
  const auth = await getAuth();
  if (!auth) return { outcome: "ineligible", message: "AgentRouter：尚未配置账号" };
  return passwordCheckin(siteBase(provider, auth), auth, context?.signal);
}

export const AgentRouterAuthPlugin = async (input, options = {}) => {
  return {
    config: async cfg => {
      cfg.provider ??= {};
      cfg.provider[PROVIDER] ??= {
        name: "AgentRouter", npm: "@ai-sdk/openai", api: `${ENDPOINT}/v1`,
        models: declaredModels(),
      };
    },
    auth: {
      provider: PROVIDER,
      methods: [
        { type: "api", label: "AgentRouter 国际站（agentrouter.org）", prompts: ACCOUNT_PROMPTS,
          // A method choice renders as buttons in NovaDesk. Each credential is
          // then its own native field: username, password, API key, token.
          authorize: (inputs, context) => authorizeAccount(inputs, "org", context?.signal) },
        { type: "api", label: "AgentRouter 国内站（ps.air-outer.com）", prompts: ACCOUNT_PROMPTS,
          authorize: (inputs, context) => authorizeAccount(inputs, "air", context?.signal) },
      ],
      async loader(getAuth, provider) {
        const auth = (await getAuth()) ?? {};
        return {
          apiKey: apiKey(auth) || "agentrouter",
          async fetch(input, init = {}) {
            const key = apiKey(auth);
            if (!usableModelKey(key)) return Response.json({ error: {
              type: "invalid_request_error", code: "agentrouter_missing_api_key",
              message: "尚未配置模型 API Key，请在四项凭据入口填写。系统访问令牌和账号密码不能用于模型调用。",
            } }, { status: 400 });
            const h = new Headers(input instanceof Request ? input.headers : undefined);
            new Headers(init.headers ?? {}).forEach((v, k) => h.set(k, v));
            applyHeaders(h, headersOf(provider, auth));
            for (const name of ["Cookie", "Proxy-Authorization", "New-Api-User", "X-Api-Key"]) h.delete(name);
            h.set("Authorization", `Bearer ${key}`);
            return explainResponse(await fetch(input, { ...init, headers: h }), {
              retryAfterSeconds: meta(auth, "retryAfterSeconds") ?? options?.retryAfterSeconds,
            });
          },
        };
      },
      usage: usageOf, checkin: checkinOf,
    },
    provider: { id: PROVIDER, models: (provider, context) => modelsOf(provider, context) },
    "chat.headers": async (input, output) => {
      if (!isAgentRouterProvider(input?.model?.providerID) && !isAgentRouterProvider(input?.provider?.info?.id)) return;
      if (input.sessionID) output.headers["x-session-id"] = input.sessionID;
    },
  };
};

export default AgentRouterAuthPlugin;
export const _internal = { PROVIDER, SITES, DEFAULT_HEADERS,
  parseHeaders, headersOf, applyHeaders, apiBase, siteBase, isURLish, declaredModels };
