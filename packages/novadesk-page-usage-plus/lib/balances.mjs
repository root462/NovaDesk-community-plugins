import { createHash } from "node:crypto";
import { gatewayBase } from "./config.mjs";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const QUOTA_KINDS = new Set(["subscription", "plan", "balance"]);
const REQUEST_TIMEOUT = 5000;
const historyTargets = new WeakMap();

const string = (value) => typeof value === "string" ? value.trim() : "";
const number = (value) => Number.isFinite(value) ? value : null;
const enabled = (account) => typeof account?.on === "boolean" ? account.on : null;
const timestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : "";
const folded = (value) => string(value).toLowerCase();

export async function readNovaDeskList(base, path, fetchImpl = fetch) {
  if (!base) return { status: "gateway_not_local", rows: [] };
  try {
    const response = await fetchImpl(new URL(path, base), {
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (response.status === 404 || response.status === 405) return { status: "unsupported", rows: [] };
    if (response.status === 401 || response.status === 403) return { status: "permission_required", rows: [] };
    if (!response.ok) return { status: "unavailable", rows: [] };
    const reply = await response.json();
    return Array.isArray(reply?.data) ? { status: "available", rows: reply.data } : { status: "unavailable", rows: [] };
  } catch {
    return { status: "unavailable", rows: [] };
  }
}

// Vendor error bodies can repeat URLs or credentials. Expose stable reasons only.
function readReason(error) {
  const message = folded(error);
  if (!message) return "";
  if (/nothing read|not (yet )?read|no reading/.test(message)) return "not_read";
  if (/allow querying user quota|key has no quota of its own/.test(message)) return "relay_account_quota";
  if (/admin key|management key|balance token|access token and user id/.test(message)) return "balance_permission_required";
  if (/quota|balance/.test(message) && /no longer|discontinued|retired/.test(message)) return "vendor_console";
  if (/\b429\b|rate.limit|too many requests/.test(message)) return "rate_limited";
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|expired|sign.in again|invalid (api )?key/.test(message)) return "authorization_failed";
  if (/timed out|timeout|no answer in time|deadline exceeded/.test(message)) return "timed_out";
  return "read_failed";
}

function windowFor(window, readAt, now) {
  const name = string(window?.name);
  if (!name) return null;
  const resetsAt = timestamp(window.resetsAt);
  const notReadSince = timestamp(window.notReadSince);
  const balance = number(window.balance);
  const unlimited = window.unlimited === true;
  // Text windows can describe sign-in, local activity, or provider settings.
  // NovaDesk fills their percentage fields too, but they aren't readings.
  const textOnly = window.text === true && balance === null && !unlimited;
  if (textOnly) return null;

  const usedPercent = number(window.used);
  const remainingPercent = number(window.remaining);
  const isShare = !unlimited && balance === null;
  const hasShare = usedPercent !== null || remainingPercent !== null;
  const reset = Date.parse(resetsAt);
  const resetAwaitingRead = hasShare && reset <= now && !(Date.parse(readAt) > reset);
  if (isShare && (notReadSince || resetAwaitingRead)) {
    return { name, kind: "unread", resetsAt, notReadSince: notReadSince || resetsAt };
  }
  if (isShare && !hasShare) return null;

  const display = window.text === true ? "" : string(window.display);
  const unit = string(window.unit);
  const lane = string(window.lane);
  const pool = string(window.pool);
  const common = {
    name, resetsAt, unit, lane, pool,
    aside: window.aside === true,
    credits: window.credits === true,
    runsOutAt: timestamp(window.runsOutAt),
    runsOut: number(window.runsOut),
    outlasts: number(window.outlasts),
  };
  if (balance !== null) return { ...common, kind: "balance", balance, display };
  if (unlimited) return { ...common, kind: "unlimited" };
  return {
    ...common,
    kind: "meter",
    usedPercent,
    remainingPercent,
    amount: number(window.amount),
    limit: number(window.limit),
    display,
  };
}

function accountFor(quota, accounts) {
  // Remote quota cards may have the same user label as a local account.
  if (string(quota.from)) return { account: null, ambiguous: [] };
  const kind = quota.kind === "subscription" ? "account" : "key";
  const candidates = accounts.filter((account) => account.provider === quota.provider && account.kind === kind);
  const user = folded(quota.user);
  const alias = folded(quota.alias);
  // An unnamed key reading can be provider-wide. Attach it to a key only when
  // the provider has one listed key, or NovaDesk explicitly names its account.
  if (!user && !alias && kind === "key") {
    return { account: candidates.length === 1 ? candidates[0] : null, ambiguous: [] };
  }
  const byUser = user ? candidates.filter((account) => user === folded(account.user) || user === folded(account.id)) : [];
  const named = byUser.length ? byUser : candidates.filter((account) => {
    const label = folded(account.label);
    return label && (label === user || label === alias);
  });
  return { account: named.length === 1 ? named[0] : null, ambiguous: named.length > 1 ? named : [] };
}

function quotaItem(quota, account, now) {
  const asOf = timestamp(quota.asOf);
  const readAt = timestamp(quota.readAt) || asOf;
  const rawWindows = Array.isArray(quota.windows) ? quota.windows : [];
  const windows = rawWindows.map((window) => windowFor(window, readAt, now)).filter(Boolean);
  const balance = string(quota.balance);
  const hasValue = !!balance || windows.some((window) => window.kind !== "unread");
  const failed = readReason(quota.readError) || readReason(quota.error);
  const reason = failed || (windows.some((window) => window.kind === "unread") ? "reset_unread" : "");
  const usedPreviousRead = !!reason || quota.readDeferred === true;
  const withoutReading = rawWindows.length && !quota.readDeferred ? "not_reported" : "not_read";
  const from = string(quota.from);
  const user = string(quota.user);
  const alias = string(quota.alias);
  const label = alias || string(account?.label) || user || string(quota.seat);
  return {
    provider: quota.provider,
    name: string(quota.name) || string(account?.providerName) || quota.provider,
    accountId: string(account?.id),
    label,
    scope: quota.kind === "subscription" || account || user || alias ? "account" : "provider",
    kind: quota.kind,
    status: hasValue ? (usedPreviousRead ? "stale" : "available") : "unavailable",
    reason: reason || (hasValue && quota.readDeferred !== true ? "" : withoutReading),
    on: enabled(account),
    plan: string(quota.plan) || string(account?.plan),
    balance,
    windows,
    readAt,
    sharedBalance: string(quota.sharedBalance),
    from,
  };
}

function inventoryItem(account, quotaStatus, matchingUnclear) {
  let reason = quotaStatus === "available" ? "not_reported" : "quota_source_unavailable";
  if (matchingUnclear) reason = "ambiguous_account";
  else if (account.on === false) reason = "disabled";
  return {
    provider: account.provider,
    name: string(account.providerName) || account.provider,
    accountId: account.id,
    label: string(account.label) || string(account.user),
    scope: "account",
    kind: account.kind === "account" ? "subscription" : "key",
    status: "unavailable",
    reason,
    on: enabled(account),
    plan: string(account.plan),
    balance: "",
    windows: [],
    readAt: "",
    sharedBalance: "",
    from: "",
  };
}

export async function buildBalances({ dir, now = Date.now(), fetchImpl = fetch } = {}) {
  let base;
  try {
    const configured = new URL(await gatewayBase(dir));
    if (LOOPBACK.has(configured.hostname) && !configured.username && !configured.password) base = configured.origin;
  } catch {
    /* Only the configured local gateway can supply account information. */
  }

  // kept=1 is supported since our minimum NovaDesk version. It reads existing
  // snapshots without having NovaDesk query or refresh vendors on our behalf.
  const [quotas, inventory] = await Promise.all([
    readNovaDeskList(base, "/v1/novadesk/quotas?kept=1", fetchImpl),
    readNovaDeskList(base, "/v1/novadesk/accounts", fetchImpl),
  ]);
  const accounts = inventory.rows.filter((account) => string(account?.provider) && string(account.id) && (account.kind === "account" || account.kind === "key"));
  const matched = new Set();
  const ambiguous = new Set();
  const items = [];
  const candidates = new Map();
  for (const quota of quotas.rows) {
    if (!string(quota?.provider) || !QUOTA_KINDS.has(quota.kind)) continue;
    const { account, ambiguous: unclear } = accountFor(quota, accounts);
    if (account) matched.add(account);
    for (const candidate of unclear) ambiguous.add(candidate);
    const item = quotaItem(quota, account, now);
    items.push(item);
    const user = typeof quota.user === "string" ? quota.user.toLowerCase() : "";
    if (!base || item.from || unclear.length || (!user && item.scope === "account" && !account)) continue;
    if (!user && (item.kind === "subscription" || string(quota.alias))) continue;
    const mode = item.kind === "balance" || (item.balance && !quota.windows?.length) ? "amount" : "percent";
    if (mode === "amount" && (quota.provider.includes("|") || user.includes("|"))) continue;
    // NovaDesk stores histories by provider and its raw user, independent of display aliases.
    const id = createHash("sha256").update(JSON.stringify([mode, quota.provider, user])).digest("hex").slice(0, 32);
    if (candidates.has(id)) candidates.set(id, null);
    else candidates.set(id, { item, source: { base, user, quota, mode } });
  }
  for (const account of accounts) {
    if (!matched.has(account)) items.push(inventoryItem(account, quotas.status, ambiguous.has(account)));
  }

  const ranks = { available: 0, stale: 1, unavailable: 2 };
  const snapshot = {
    ok: quotas.status === "available" || inventory.status === "available",
    generatedAt: new Date(now).toISOString(),
    coverage: { quotas: quotas.status, accounts: inventory.status },
    items: items.sort((a, b) => ranks[a.status] - ranks[b.status] || a.name.localeCompare(b.name) || a.label.localeCompare(b.label)),
  };
  const targets = new Map();
  for (const [id, target] of candidates) {
    if (!target) continue;
    target.item.trendId = id;
    if (!target.source.user) target.item.trendScope = "provider";
    targets.set(id, target.source);
  }
  historyTargets.set(snapshot, targets);
  return snapshot;
}

export function balanceHistoryTarget(snapshot, id) {
  return historyTargets.get(snapshot)?.get(id);
}
