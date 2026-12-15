import { createHash } from "node:crypto";

import { PLAN_FREE, PLAN_PRO } from "./constants.mjs";
import { t } from "./i18n.mjs";

export function trimSlash(value) {
  return String(value ?? "")
    .trim()
    .replace(/\/+$/, "");
}

export function toNumber(value, fallback = 0) {
  if (typeof value === "number")
    return Number.isFinite(value) ? value : fallback;
  if (typeof value !== "string") return fallback;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : fallback;
}

export function optionalNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

export function sha256Hex(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

export function maskKey(key) {
  const raw = String(key ?? "").trim();
  if (!raw) return "";
  if (raw.length <= 10) return `${raw.slice(0, 2)}...${raw.slice(-2)}`;
  return `${raw.slice(0, 6)}...${raw.slice(-4)}`;
}

export function formatUsd(value) {
  const n = toNumber(value, 0);
  if (n === 0) return "$0.00";
  const abs = Math.abs(n);
  if (abs >= 1) {
    const whole = n.toFixed(2);
    if (Math.abs(Number(whole) - n) < 1e-9) return `$${whole}`;
    return `$${n.toFixed(4)}`;
  }
  if (abs >= 0.0001) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(6)}`;
}

export function formatCount(value) {
  const n = toNumber(value, 0);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export function formatDuration(ms, lang = "zh") {
  const total = Math.max(0, Math.floor(toNumber(ms, 0) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (lang === "en") {
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${Math.max(1, minutes)}m`;
  }
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${Math.max(1, minutes)} 分钟`;
}

export function normalizePlan(value) {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  if (raw === PLAN_FREE) return PLAN_FREE;
  if (raw === PLAN_PRO) return PLAN_PRO;
  return "";
}

export function planLabel(plan, lang = "en") {
  const value = normalizePlan(plan);
  if (value === PLAN_FREE) return t(lang, "planFree");
  if (value === PLAN_PRO) return t(lang, "planPro");
  return "";
}

export function stripVendorPrefix(model) {
  const raw = String(model ?? "").trim();
  const slash = raw.indexOf("/");
  if (slash <= 0 || slash === raw.length - 1) return raw;
  const head = raw.slice(0, slash);
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(head)) return raw;
  return raw.slice(slash + 1);
}

export function isoOrNull(ms) {
  const at = toNumber(ms, 0);
  return at > 0 ? new Date(at).toISOString() : null;
}

export function isoDate(ms) {
  return new Date(toNumber(ms, 0)).toISOString().slice(0, 10);
}

export function monthStartMs(now = Date.now()) {
  const d = new Date(toNumber(now, Date.now()));
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function nextMonthStartMs(now = Date.now()) {
  const d = new Date(toNumber(now, Date.now()));
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

export function abortError() {
  const err = new Error("aborted");
  err.name = "AbortError";
  return err;
}

export function parseErrorBody(body) {
  const text = String(body ?? "");
  try {
    const data = JSON.parse(text);
    if (typeof data?.error === "string")
      return { message: data.error, type: "", code: String(data.code ?? "") };
    if (data?.error && typeof data.error === "object")
      return {
        message: String(data.error.message ?? data.error.code ?? ""),
        type: String(data.error.type ?? ""),
        code: String(data.error.code ?? data.code ?? ""),
      };
    if (typeof data?.message === "string")
      return { message: data.message, type: "", code: String(data.code ?? "") };
  } catch {
    return { message: text.slice(0, 300).trim(), type: "", code: "" };
  }
  return { message: text.slice(0, 300).trim(), type: "", code: "" };
}

export function describeError(err, { lang = "zh" } = {}) {
  const status = toNumber(err?.status, 0);
  const code = String(err?.code ?? err?.upstream?.code ?? "").trim();
  const type = String(err?.upstream?.type ?? "").trim();
  const raw = String(err?.message ?? err ?? "");
  const upstream = String(err?.upstream?.message ?? "").trim();
  const vendor = upstream && !upstream.startsWith("<") ? upstream : "";

  if (status === 401) return t(lang, "errSignInExpired");
  if (status === 402) return vendor || t(lang, "errInsufficient");
  if (status === 403) {
    if (code === "plan_required" || type === "permission_error")
      return t(lang, "errPlanRequired");
    return vendor || t(lang, "errForbidden");
  }
  if (status === 429) return t(lang, "errRateLimited");
  if (status === 502 || code === "api_error") return t(lang, "errModelDown");
  if (status >= 500) return vendor || t(lang, "errUpstream", { status });
  if (/timeout|timed out|AbortError/i.test(raw)) return t(lang, "errTimeout");
  if (/redirect/i.test(raw)) return t(lang, "errRedirect");
  return raw || t(lang, "errUnknown");
}
