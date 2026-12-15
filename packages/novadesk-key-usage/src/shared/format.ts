// Numbers as NovaDesk's own window writes them: K / M / B, or 万 / 亿 when its
// Settings › "Chinese units" (chineseUnits) is on, and money in the
// currency it is set to show. Units follow that setting, not the language:
// a Chinese window with the switch off writes 2.55M, as NovaDesk does.

import type { Display } from "./types";

export interface Fmt {
  chineseUnits: boolean;
  currency: "usd" | "cny";
  rate: number;
}

export function fmtOf(d: Pick<Display, "chineseUnits" | "currency" | "rate">): Fmt {
  return { chineseUnits: Boolean(d.chineseUnits), currency: d.currency === "cny" ? "cny" : "usd", rate: d.currency === "cny" && d.rate > 0 ? d.rate : 1 };
}

function trim(x: number): string {
  const a = Math.abs(x);
  const s = a >= 100 ? x.toFixed(0) : a >= 10 ? x.toFixed(1) : x.toFixed(2);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

// A count: 2554079 → "2.55M" or "255万".
export function compact(n: number, f: Fmt): string {
  n = Number(n) || 0;
  const a = Math.abs(n);
  if (f.chineseUnits) {
    if (a >= 1e8) return `${trim(n / 1e8)}亿`;
    if (a >= 1e4) return `${trim(n / 1e4)}万`;
    return String(Math.round(n));
  }
  if (a >= 1e12) return `${trim(n / 1e12)}T`;
  if (a >= 1e9) return `${trim(n / 1e9)}B`;
  if (a >= 1e6) return `${trim(n / 1e6)}M`;
  if (a >= 1e3) return `${trim(n / 1e3)}K`;
  return String(Math.round(n));
}

// Every digit: 2,554,079.
export function full(n: number): string {
  return Math.round(Number(n) || 0).toLocaleString("en-US");
}

export function money(usd: number, f: Fmt, opts: { axis?: boolean } = {}): string {
  const v = (Number(usd) || 0) * f.rate;
  const sign = f.currency === "cny" ? "¥" : "$";
  if (v === 0) return `${sign}0`;
  if (!opts.axis && Math.abs(v) < 0.01) return `<${sign}0.01`;
  if (Math.abs(v) >= 10_000) return `${sign}${compact(v, f)}`;
  if (Math.abs(v) >= 1000) return `${sign}${Math.round(v).toLocaleString("en-US")}`;
  if (opts.axis && Math.abs(v) >= 10) return `${sign}${trim(v)}`;
  return `${sign}${v.toFixed(2)}`;
}

export function pct(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return "—";
  return `${(x * 100).toFixed(digits).replace(/\.0+$/, "")}%`;
}

// "5000万", "50M", "1.2亿", "50,000,000", "$12.5" → a number; NaN if none.
export function parseAmount(raw: unknown): number {
  const s = String(raw ?? "").trim().replace(/[,\s_]/g, "").replace(/^[$¥]/, "");
  if (!s) return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)(k|m|b|t|万|亿)?$/i);
  if (!m) return NaN;
  const mult: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12, 万: 1e4, 亿: 1e8 };
  return Number(m[1]) * (mult[String(m[2] || "").toLowerCase()] || 1);
}
