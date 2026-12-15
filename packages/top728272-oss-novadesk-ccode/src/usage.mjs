import {
  FREE_POOL_USD,
  MINUTE_WINDOW_SECONDS,
  PLAN_FREE,
  PLAN_PRO,
  USAGE_DEFAULT_DAYS,
  USAGE_PATH,
  USAGE_TIMEOUT_MS,
  USAGE_WINDOW_SECONDS,
  RUNTIME_USER_AGENT,
} from "./constants.mjs";
import { apiBase } from "./auth.mjs";
import { HttpError, requestJson } from "./http.mjs";
import { t } from "./i18n.mjs";
import {
  formatCount,
  formatDuration,
  formatUsd,
  isoDate,
  isoOrNull,
  monthStartMs,
  nextMonthStartMs,
  normalizePlan,
  planLabel,
  toNumber,
} from "./util.mjs";

const DAY_MS = 86_400_000;

export function normalizeUsage(payload) {
  const data = payload && typeof payload === "object" ? payload : {};
  const rows = (Array.isArray(data.data) ? data.data : [])
    .map((raw) => {
      const date = String(raw?.date ?? "").trim();
      if (!date) return null;
      return {
        date,
        model: String(raw?.model ?? "").trim(),
        requests: toNumber(raw?.requests, 0),
        inputTokens: toNumber(raw?.input_tokens, 0),
        outputTokens: toNumber(raw?.output_tokens, 0),
        reasoningTokens: toNumber(raw?.reasoning_tokens, 0),
        cacheReadTokens: toNumber(raw?.cache_read_tokens, 0),
        cost: toNumber(raw?.cost, 0),
      };
    })
    .filter(Boolean);
  const totals =
    data.totals && typeof data.totals === "object" ? data.totals : {};
  return {
    from: String(data.from ?? "").trim(),
    to: String(data.to ?? "").trim(),
    totals: {
      requests: toNumber(totals.requests, 0),
      inputTokens: toNumber(totals.input_tokens, 0),
      outputTokens: toNumber(totals.output_tokens, 0),
      cost: toNumber(totals.cost, 0),
    },
    rows,
  };
}

export async function fetchUsage(
  origin,
  key,
  {
    days = USAGE_DEFAULT_DAYS,
    fetchImpl = globalThis.fetch,
    timeoutMs = USAGE_TIMEOUT_MS,
  } = {},
) {
  const url = `${apiBase(origin)}${USAGE_PATH}?days=${Math.max(1, Math.trunc(days))}`;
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
  return normalizeUsage(result.data);
}

export function spendSince(rows, fromDate, toDate = "") {
  let total = 0;
  for (const row of rows ?? []) {
    if (row.date < fromDate) continue;
    if (toDate && row.date > toDate) continue;
    total += toNumber(row.cost, 0);
  }
  return total;
}

export function groupByDate(rows) {
  const map = new Map();
  for (const row of rows ?? []) {
    const current = map.get(row.date) ?? {
      date: row.date,
      cost: 0,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
    current.cost += toNumber(row.cost, 0);
    current.requests += toNumber(row.requests, 0);
    current.inputTokens += toNumber(row.inputTokens, 0);
    current.outputTokens += toNumber(row.outputTokens, 0);
    map.set(row.date, current);
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function groupByModel(rows) {
  const map = new Map();
  for (const row of rows ?? []) {
    const key = row.model || "unknown";
    const current = map.get(key) ?? {
      model: key,
      cost: 0,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
    current.cost += toNumber(row.cost, 0);
    current.requests += toNumber(row.requests, 0);
    current.inputTokens += toNumber(row.inputTokens, 0);
    current.outputTokens += toNumber(row.outputTokens, 0);
    map.set(key, current);
  }
  return [...map.values()].sort((a, b) => b.cost - a.cost);
}

export function summarizeUsage(usage, { now = Date.now() } = {}) {
  const rows = usage?.rows ?? [];
  const today = isoDate(now);
  const weekStart = isoDate(toNumber(now, Date.now()) - 6 * DAY_MS);
  const monthStart = isoDate(monthStartMs(now));
  return {
    today: spendSince(rows, today),
    week: spendSince(rows, weekStart),
    month: spendSince(rows, monthStart),
    monthStartDate: monthStart,
    byDate: groupByDate(rows),
    byModel: groupByModel(rows),
  };
}

export function resolvePlan(keyInfo) {
  const plan = normalizePlan(keyInfo?.plan);
  const paid = toNumber(keyInfo?.credits?.limit, 0) > 0;
  if (plan === PLAN_FREE) return PLAN_FREE;
  if (plan === PLAN_PRO) return PLAN_PRO;
  return paid ? PLAN_PRO : PLAN_FREE;
}

export function poolWindow({
  plan,
  keyInfo,
  summary,
  lang,
  now,
  freePoolUsd,
  known = true,
}) {
  if (plan === PLAN_FREE) {
    const limit = toNumber(freePoolUsd, FREE_POOL_USD);
    const spent = toNumber(summary?.month, 0);
    const remaining = Math.max(0, limit - spent);
    const used = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
    return {
      remaining: known ? remaining : null,
      window: {
        name: t(lang, "usagePlanFreeName"),
        unit: "USD",
        used: known ? Math.round(used * 100) / 100 : 0,
        display: known
          ? t(lang, "usagePlanFreeDisplay", {
              remaining: formatUsd(remaining),
              limit: formatUsd(limit),
            })
          : t(lang, "usageUnknown"),
        resetsAt: new Date(nextMonthStartMs(now)).toISOString(),
        span: USAGE_WINDOW_SECONDS,
      },
    };
  }
  const limit = toNumber(keyInfo?.credits?.limit, 0);
  const remaining = toNumber(keyInfo?.credits?.remaining, 0);
  const used = limit > 0 ? Math.min(100, (1 - remaining / limit) * 100) : 0;
  return {
    remaining,
    window: {
      name: t(lang, "usageCreditsName"),
      unit: "credits",
      used: Math.round(used * 100) / 100,
      display: t(lang, "usageCreditsDisplay", {
        remaining: formatCount(remaining),
        limit: formatCount(limit),
      }),
      span: USAGE_WINDOW_SECONDS,
    },
  };
}

export function expiryWindow({ expiresAt, lang, now }) {
  const raw = String(expiresAt ?? "").trim();
  if (!raw) return null;
  const at = /^\d+$/.test(raw)
    ? toNumber(raw, 0) * (raw.length <= 10 ? 1000 : 1)
    : Date.parse(raw);
  if (!Number.isFinite(at) || at <= 0) return null;
  const left = at - toNumber(now, Date.now());
  return {
    name: t(lang, "usageKeyName"),
    aside: true,
    display:
      left > 0
        ? t(lang, "usageKeyLeft", { time: formatDuration(left, lang) })
        : t(lang, "usageKeyExpired"),
    resetsAt: new Date(at).toISOString(),
  };
}

export function buildUsage({
  keyInfo = null,
  snapshot = null,
  usage = null,
  label = "",
  lang = "en",
  now = Date.now(),
  freePoolUsd = FREE_POOL_USD,
} = {}) {
  const plan = resolvePlan(keyInfo);
  const known = usage !== null && usage !== undefined;
  const summary = summarizeUsage(usage ?? { rows: [] }, { now });
  const usageCard = { windows: [] };

  const planLabelText = planLabel(plan, lang);
  if (planLabelText) usageCard.plan = planLabelText;
  const user = String(label ?? "").trim() || String(keyInfo?.prefix ?? "");
  if (user) usageCard.user = user;

  const pool = poolWindow({
    plan,
    keyInfo,
    summary,
    lang,
    now,
    freePoolUsd,
    known,
  });
  if (Number.isFinite(pool.remaining)) {
    usageCard.balance = formatUsd(pool.remaining);
  }
  usageCard.windows.push(pool.window);

  const topup = toNumber(keyInfo?.topup?.remaining, 0);
  if (topup > 0) {
    usageCard.windows.push({
      name: t(lang, "usageTopupName"),
      unit: "USD",
      display: t(lang, "usageTopupDisplay", { remaining: formatUsd(topup) }),
      aside: true,
    });
  }

  usageCard.windows.push({
    name: t(lang, "usageSpendName"),
    unit: "USD",
    display: known
      ? t(lang, "usageSpendDisplay", {
          today: formatUsd(summary.today),
          week: formatUsd(summary.week),
          month: formatUsd(summary.month),
        })
      : t(lang, "usageUnknown"),
    span: USAGE_WINDOW_SECONDS,
    aside: true,
  });

  if (snapshot) {
    const rpm = toNumber(snapshot.requestsPerMinute, 0);
    if (rpm > 0) {
      usageCard.windows.push({
        name: t(lang, "usageRpmName"),
        unit: "requests",
        used:
          Math.round(
            Math.min(100, (toNumber(snapshot.windowUsed, 0) / rpm) * 100) * 100,
          ) / 100,
        display: t(lang, "usageRpmDisplay", {
          free: formatCount(snapshot.windowFree),
          limit: formatCount(rpm),
        }),
        resetsAt: isoOrNull(snapshot.resetAt) ?? undefined,
        span: MINUTE_WINDOW_SECONDS,
      });
    }
    const cap = toNumber(snapshot.concurrent, 0);
    if (cap > 0) {
      usageCard.windows.push({
        name: t(lang, "usageSlotsName"),
        unit: "slots",
        used:
          Math.round(
            Math.min(100, (toNumber(snapshot.active, 0) / cap) * 100) * 100,
          ) / 100,
        display: t(lang, "usageSlotsDisplay", {
          free: formatCount(snapshot.slotsFree),
          limit: formatCount(cap),
        }),
      });
    }
  }

  const spendCap = keyInfo?.spendCap;
  if (Number.isFinite(spendCap) && spendCap > 0) {
    usageCard.windows.push({
      name: t(lang, "usageCapName"),
      unit: "USD",
      used:
        Math.round(Math.min(100, (summary.month / spendCap) * 100) * 100) / 100,
      display: t(lang, "usageCapDisplay", {
        used: formatUsd(summary.month),
        limit: formatUsd(spendCap),
      }),
      aside: true,
    });
  }

  const expiry = expiryWindow({ expiresAt: keyInfo?.expiresAt, lang, now });
  if (expiry) usageCard.windows.push(expiry);

  return usageCard;
}

export function buildUsageError(message, lang = "en") {
  return {
    error: String(message ?? "").trim() || t(lang, "errUnknown"),
    windows: [],
  };
}
