// The practical numbers, with no React: budget and upstream alerts, ways to
// save, and two spans or two items side by side. Tested directly.
import { cacheHitRate, metricOf, totalTokens } from "@shared/metrics";
import { money, pct, type Fmt } from "@shared/format";
import { daysLeft, SOON_DAYS } from "@shared/expiry";
import type { Metric, Prefs, Row, Totals, Usage } from "@shared/types";
import type { Words } from "./i18n";
import { rowLabel } from "./model";

// ---- alerts --------------------------------------------------------------------

export interface Alert {
  id: string;
  kind: "anomaly" | "budget" | "errors" | "expiry";
  level: "warn" | "bad";
  tag: string;
  text: string;
}

// How far a key is into its month's budget: the larger of tokens and cost,
// so far and at the month's pace.
export function budgetUse(u: Usage, row: Row, b: { tokens?: number; cost?: number }): { used: number; pace: number } {
  const t = row.windows.month;
  const start = Date.parse(u.starts.month);
  const end = Date.parse(u.monthEnd);
  const now = Date.parse(u.now);
  const k = now > start ? (end - start) / (now - start) : 1;
  const used = Math.max(b.tokens ? totalTokens(t) / b.tokens : 0, b.cost ? t.cost / b.cost : 0);
  return { used, pace: now - start >= 86_400_000 ? used * k : used };
}

export function budgetAlerts(u: Usage, prefs: Prefs, w: Words): Alert[] {
  const out: Alert[] = [];
  for (const row of u.dimensions.key) {
    const b = prefs.keyBudgets?.[row.id];
    if (!b) continue;
    const { used, pace } = budgetUse(u, row, b);
    const name = rowLabel(row, w).name;
    if (used >= 1) out.push({ id: `budget:${row.id}`, kind: "budget", level: "bad", tag: w.alertBudgetTag, text: w.alertBudgetOver(name, pct(used, 0)) });
    else if (used >= 0.8) out.push({ id: `budget:${row.id}`, kind: "budget", level: "warn", tag: w.alertBudgetTag, text: w.alertBudget(name, pct(used, 0)) });
    else if (pace >= 1.1) out.push({ id: `budget:${row.id}`, kind: "budget", level: "warn", tag: w.alertBudgetTag, text: w.alertBudgetPace(name, pct(pace, 0)) });
  }
  // over first
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1));
}

// A key past its last day, or within a week of it; gone first. A key with no
// calls in the data is named by its id.
export function expiryAlerts(u: Usage, prefs: Prefs, w: Words, options: Row[] = u.dimensions.key): Alert[] {
  const out: (Alert & { n: number })[] = [];
  for (const [id, day] of Object.entries(prefs.keyExpiry ?? {})) {
    const n = daysLeft(day, u.startDays.today);
    if (n > SOON_DAYS) continue;
    const row = options.find((r) => r.id === id) ?? u.dimensions.key.find((r) => r.id === id);
    const name = row ? rowLabel(row, w).name : id;
    out.push({ id: `expiry:${id}`, kind: "expiry", level: n < 0 ? "bad" : "warn", tag: w.alertExpiryTag, text: n < 0 ? w.alertExpired(name, day) : w.alertExpires(name, day, n), n });
  }
  return out.sort((a, b) => a.n - b.n).map(({ n: _n, ...a }) => a);
}

// An upstream failing a fifth of today's calls or more (10 calls at least).
export function upstreamAlerts(u: Usage, w: Words): Alert[] {
  return u.dimensions.upstream
    .filter((r) => r.windows.today.calls >= 10 && r.windows.today.errors / r.windows.today.calls >= 0.2)
    .map((r) => {
      const t = r.windows.today;
      return { id: `errors:${r.id}`, kind: "errors" as const, level: t.errors / t.calls >= 0.5 ? ("bad" as const) : ("warn" as const), tag: w.alertErrorTag, text: w.alertUpstream(rowLabel(r, w).name, pct(t.errors / t.calls, 0), t.errors, t.calls) };
    });
}

// ---- ways to save ----------------------------------------------------------------

export interface Saving {
  id: string;
  kind: "model" | "cache";
  save: number; // USD over the range
  text: string;
}

const perM = (t: Pick<Totals, "cost" | "input" | "output" | "cacheRead" | "cacheWrite">) => {
  const n = totalTokens(t);
  return n > 0 && t.cost > 0 ? (t.cost / n) * 1e6 : 0;
};

// Typical prices relative to fresh input, to spread a call's cost over its
// parts when only the total is known (as the printouts do).
const WEIGHTS = { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 };

export function savings(u: Usage, f: Fmt, w: Words): Saving[] {
  const all = u.totals.range;
  const tokens = totalTokens(all);
  if (!tokens || all.cost <= 0) return [];
  const floor = Math.max(0.01, all.cost * 0.01);
  // models this range already leans on, at the price they actually came to
  const priced = u.dimensions.model
    .map((r) => ({ name: r.label, p: perM(r.windows.range), tokens: totalTokens(r.windows.range) }))
    .filter((m) => m.p > 0 && m.tokens >= tokens * 0.05);
  const out: Saving[] = [];
  for (const key of u.dimensions.key) {
    const name = rowLabel(key, w).name;
    const kt = key.windows.range;
    if (kt.cost <= 0) continue;
    // a dear model with a much cheaper one in use elsewhere
    let best: Saving | null = null;
    for (const c of key.children ?? []) {
      const ct = c.windows.range;
      const p = perM(ct);
      if (!p || ct.cost < kt.cost * 0.2) continue;
      const alt = priced.filter((m) => m.name !== c.label && m.p <= p * 0.5).sort((a, b) => a.p - b.p)[0];
      if (!alt) continue;
      const save = ct.cost - (totalTokens(ct) * alt.p) / 1e6;
      if (save >= floor && (!best || save > best.save))
        best = { id: `model:${key.id}:${c.id}`, kind: "model", save, text: w.sv_model(name, c.label, money(ct.cost, f), money(p, f), alt.name, money(alt.p, f), money(save, f)) };
    }
    if (best) out.push(best);
    // a prompt mostly sent fresh: what a 90% cache hit would spare
    const hit = cacheHitRate(kt);
    if (hit != null && hit < 0.8) {
      const units = kt.input * WEIGHTS.input + kt.output * WEIGHTS.output + kt.cacheRead * WEIGHTS.cacheRead + kt.cacheWrite * WEIGHTS.cacheWrite;
      const unit = units > 0 ? kt.cost / units : 0;
      const prompt = kt.input + kt.cacheRead + kt.cacheWrite;
      const save = (0.9 - hit) * prompt * unit * (1 - WEIGHTS.cacheRead);
      if (save >= floor) out.push({ id: `cache:${key.id}`, kind: "cache", save, text: w.sv_cache(name, pct(hit, 0), money(save, f)) });
    }
  }
  return out.sort((a, b) => b.save - a.save);
}

// ---- side by side ------------------------------------------------------------------

export interface Facts {
  tokens: number;
  calls: number;
  cost: number;
  hit: number | null;
  errorRate: number | null;
  perCall: number | null;
  costPerCall: number | null;
  perM: number | null;
  outShare: number | null;
}

export function facts(t: Totals): Facts {
  const io = t.input + t.output;
  return {
    tokens: totalTokens(t),
    calls: t.calls,
    cost: t.cost,
    hit: cacheHitRate(t),
    errorRate: t.calls ? t.errors / t.calls : null,
    perCall: t.calls ? totalTokens(t) / t.calls : null,
    costPerCall: t.calls ? t.cost / t.calls : null,
    perM: perM(t) || null,
    outShare: io ? t.output / io : null,
  };
}

export interface Shift {
  id: string;
  name: string;
  a: number;
  b: number;
  diff: number;
  ratio: number | null; // null: none in b
}

// Each row of a dimension in span a against span b, biggest moves first.
export function shifts(a: Row[], b: Row[], m: Metric, w: Words, win: "range" | "prev" = "range"): Shift[] {
  const of = (r: Row) => (win === "prev" ? r.prev : r.windows.range);
  const byId = new Map<string, Shift>();
  for (const r of a) byId.set(r.id, { id: r.id, name: rowLabel(r, w).name, a: metricOf(r.windows.range, m), b: 0, diff: 0, ratio: null });
  for (const r of b) {
    const s = byId.get(r.id) ?? { id: r.id, name: rowLabel(r, w).name, a: 0, b: 0, diff: 0, ratio: null };
    s.b = metricOf(of(r), m);
    byId.set(r.id, s);
  }
  return [...byId.values()]
    .map((s) => ({ ...s, diff: s.a - s.b, ratio: s.b ? (s.a - s.b) / s.b : null }))
    .filter((s) => s.a || s.b)
    .sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
}

export function childCount(r: Row | undefined): number {
  return (r?.children ?? []).filter((c) => totalTokens(c.windows.range) > 0).length;
}

