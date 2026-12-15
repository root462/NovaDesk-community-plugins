// Persisted user preferences for the Antigravity Usage Monitor NovaDesk page plugin.

import fs from "node:fs";
import path from "node:path";
import { defaultDataDir } from "./quota.mjs";

export const DEFAULT_PREFS = {
  currency: "USD",
  usdToCnyRate: 7.25,
  billingDay: 0, // 0 = rolling 30 days, 1..31 = monthly anchor day
  autoSyncQuota: true,
  quotaRefreshSeconds: 180,
  usageWindow: "week", // "today" | "week" | "month"
};

export function sanitizePrefs(raw = {}, base = DEFAULT_PREFS) {
  const currency = raw.currency === "CNY" ? "CNY" : raw.currency === "USD" ? "USD" : base.currency;
  const rateNum = Number(raw.usdToCnyRate);
  const usdToCnyRate =
    Number.isFinite(rateNum) && rateNum >= 1 && rateNum <= 50 ? Math.round(rateNum * 100) / 100 : base.usdToCnyRate;
  const billNum = Number(raw.billingDay);
  const billingDay =
    Number.isInteger(billNum) && billNum >= 0 && billNum <= 31 ? billNum : base.billingDay;
  const refreshNum = Number(raw.quotaRefreshSeconds);
  const quotaRefreshSeconds =
    Number.isFinite(refreshNum) && refreshNum >= 30 && refreshNum <= 3600
      ? Math.round(refreshNum)
      : base.quotaRefreshSeconds;
  const autoSyncQuota =
    typeof raw.autoSyncQuota === "boolean" ? raw.autoSyncQuota : base.autoSyncQuota;
  const usageWindow = ["today", "week", "month"].includes(raw.usageWindow)
    ? raw.usageWindow
    : base.usageWindow;

  return {
    currency,
    usdToCnyRate,
    billingDay,
    autoSyncQuota,
    quotaRefreshSeconds,
    usageWindow,
  };
}

export function createPrefsStore({
  filePath = path.join(defaultDataDir(), "preferences.json"),
  initialOptions = {},
} = {}) {
  const defaults = sanitizePrefs(initialOptions, DEFAULT_PREFS);

  function load() {
    if (!filePath) return { ...defaults };
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      return sanitizePrefs(parsed, defaults);
    } catch {
      return { ...defaults };
    }
  }

  function save(patch) {
    const next = sanitizePrefs(patch, load());
    if (filePath) {
      try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
        const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
        fs.renameSync(tmp, filePath);
      } catch {
        // Non-fatal
      }
    }
    return next;
  }

  return { load, save };
}
