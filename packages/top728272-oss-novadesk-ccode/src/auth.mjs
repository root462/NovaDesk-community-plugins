import {
  API_BASE_PATH,
  DEFAULT_API_ORIGIN,
  KEY_PATH,
  KEY_TIMEOUT_MS,
  RUNTIME_USER_AGENT,
} from "./constants.mjs";
import { accountId } from "./credentials.mjs";
import { HttpError, requestJson } from "./http.mjs";
import { t } from "./i18n.mjs";
import {
  describeError,
  maskKey,
  normalizePlan,
  optionalNumber,
  toNumber,
  trimSlash,
} from "./util.mjs";

export function apiBase(origin) {
  return `${trimSlash(origin || DEFAULT_API_ORIGIN)}${API_BASE_PATH}`;
}

export function normalizeKeyInfo(payload) {
  const data = payload && typeof payload === "object" ? payload : {};
  const credits =
    data.credits && typeof data.credits === "object" ? data.credits : {};
  const topup =
    data.topup_credits && typeof data.topup_credits === "object"
      ? data.topup_credits
      : {};
  const limits =
    data.rate_limits && typeof data.rate_limits === "object"
      ? data.rate_limits
      : {};
  return {
    id: String(data.id ?? "").trim(),
    prefix: String(data.prefix ?? "").trim(),
    plan: normalizePlan(data.plan) || String(data.plan ?? "").trim(),
    credits: {
      limit: toNumber(credits.limit, 0),
      used: toNumber(credits.used, 0),
      remaining: toNumber(credits.remaining, 0),
    },
    topup: { remaining: toNumber(topup.remaining, 0) },
    rateLimits: {
      requestsPerMinute: optionalNumber(limits.requests_per_minute),
      tokensPerMinute: optionalNumber(limits.tokens_per_minute),
      concurrentRequests: optionalNumber(limits.concurrent_requests),
    },
    spendCap: optionalNumber(data.spend_cap),
    expiresAt: String(data.expires_at ?? "").trim(),
  };
}

export async function fetchKeyInfo(
  origin,
  key,
  { fetchImpl = globalThis.fetch, timeoutMs = KEY_TIMEOUT_MS } = {},
) {
  const url = `${apiBase(origin)}${KEY_PATH}`;
  const result = await requestJson(url, {
    fetchImpl,
    timeoutMs,
    headers: {
      Authorization: `Bearer ${key}`,
      "User-Agent": RUNTIME_USER_AGENT,
      Accept: "application/json",
    },
  });
  if (!result.ok) {
    throw new HttpError({
      op: `GET ${url}`,
      status: result.status,
      body: result.text,
      contentType: result.contentType,
      headers: result.headers,
    });
  }
  return normalizeKeyInfo(result.data);
}

export async function verifyKey(
  origin,
  key,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = KEY_TIMEOUT_MS,
    lang = "en",
  } = {},
) {
  try {
    const info = await fetchKeyInfo(origin, key, { fetchImpl, timeoutMs });
    return { ok: true, info };
  } catch (err) {
    const status = toNumber(err?.status, 0);
    if (status === 401)
      return { ok: false, status, error: t(lang, "errKeyInvalid") };
    if (status >= 400 && status < 500)
      return { ok: false, status, error: describeError(err, { lang }) };
    return { ok: true, transient: true, error: describeError(err, { lang }) };
  }
}

export function successResult({ key, info, label, dataDir }) {
  const keyId = String(info?.id ?? "").trim();
  return {
    type: "success",
    key,
    accountId: `ccode:${keyId || accountId(key)}`,
    metadata: {
      label: String(label ?? "").trim(),
      plan: String(info?.plan ?? "").trim(),
      keyId,
      keyPrefix: maskKey(String(info?.prefix ?? "").trim() || key),
      dataDir: String(dataDir ?? "").trim(),
    },
  };
}
