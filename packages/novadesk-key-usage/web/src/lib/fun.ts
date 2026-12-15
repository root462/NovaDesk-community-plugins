// The playful numbers, with no React: badges from the year, the range "for
// scale", the recap's persona and the health check-up. Tested directly.
import { cacheHitRate, metricOf, seriesOf, totalTokens } from "@shared/metrics";
import { compact, money, pct, type Fmt } from "@shared/format";
import type { DayStat, Row, Totals, Usage, YearStats } from "@shared/types";
import type { Words } from "./i18n";

// ---- badges ----------------------------------------------------------------

export interface Badge {
  id: string;
  name: string;
  desc: string;
  got: boolean;
  progress: number; // 0..1
  now: string;
  goal: string;
}

const BADGES: { id: string; of: (s: YearStats) => number; goal: number; tokens?: boolean; money?: boolean; ratio?: boolean }[] = [
  { id: "week", of: (s) => s.streak, goal: 7 },
  { id: "month", of: (s) => s.streak, goal: 30 },
  { id: "m1", of: (s) => s.tokens, goal: 1e6, tokens: true },
  { id: "m100", of: (s) => s.tokens, goal: 1e8, tokens: true },
  { id: "b1", of: (s) => s.tokens, goal: 1e9, tokens: true },
  { id: "cache", of: (s) => cacheHitRate({ ...s, output: 0, reasoning: 0, unpriced: 0 } as Totals) ?? 0, goal: 0.9, ratio: true },
  { id: "owl", of: (s) => s.night, goal: 10 },
  { id: "bird", of: (s) => s.early, goal: 10 },
  { id: "marathon", of: (s) => s.maxDayCalls, goal: 1000 },
  { id: "whale", of: (s) => s.maxCall, goal: 1e6, tokens: true },
  { id: "collector", of: (s) => s.models, goal: 5 },
  { id: "team", of: (s) => s.keys, goal: 3 },
  { id: "weekend", of: (s) => s.weekendDays, goal: 10 },
  { id: "clean", of: (s) => (s.cleanDay ? 1 : 0), goal: 1 },
  { id: "spender", of: (s) => s.maxDayCost, goal: 100, money: true },
];

export function badges(s: YearStats, w: Words, f: Fmt): Badge[] {
  return BADGES.map((b) => {
    const v = b.of(s);
    const show = (x: number) => (b.tokens ? compact(x, f) : b.money ? money(x, f) : b.ratio ? pct(x, 0) : Math.round(x).toLocaleString("en-US"));
    const [name, desc] = w.badge[b.id] ?? [b.id, ""];
    return {
      id: b.id,
      name,
      desc: b.money ? desc.replace("$100", money(b.goal, f)) : desc,
      got: v >= b.goal,
      progress: Math.max(0, Math.min(1, v / b.goal)),
      now: show(Math.min(v, b.goal * 10)),
      goal: show(b.goal),
    };
  });
}

// ---- for scale ---------------------------------------------------------------

// Rough sizes in tokens (a token ≈ a Chinese character, ¾ of an English word).
const THREE_BODY = 880_000;
const RED_CHAMBER = 730_000;
const HARRY = 1_450_000;
const WIKI = 6.5e9;
const READ_PER_MIN = 300;
const TYPE_PER_MIN = 80;
const THESIS = 12_000;
const POST = 100;

// 1234.5 → "1,235"; 12.34 → "12.3"; 0.1234 → "0.12"
export function nice(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 100) return Math.round(n).toLocaleString("en-US");
  if (n >= 10) return n.toFixed(1).replace(/\.0$/, "");
  return n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function duration(minutes: number, w: Words): string {
  if (minutes >= 525_600) return w.u_year(nice(minutes / 525_600));
  if (minutes >= 1440) return w.u_day(nice(minutes / 1440));
  if (minutes >= 60) return w.u_hour(nice(minutes / 60));
  return w.u_min(nice(minutes));
}

export type ScaleId = "threeBody" | "reading" | "coffee" | "theses" | "redChamber" | "wiki" | "typing" | "harry" | "posts";

export function forScale(t: Totals, f: Fmt, w: Words): { id: ScaleId; text: string }[] {
  const tokens = totalTokens(t);
  if (!tokens) return [];
  const cupPrice = f.currency === "cny" ? 30 : 5;
  const cups = (t.cost * f.rate) / cupPrice;
  const all: [ScaleId, string][] = [
    ["threeBody", w.f_threeBody(nice(tokens / THREE_BODY))],
    ["reading", w.f_reading(duration(tokens / READ_PER_MIN, w))],
    ["coffee", w.f_coffee(nice(cups))],
    ["theses", w.f_theses(nice(t.output / THESIS))],
    ["redChamber", w.f_redChamber(nice(tokens / RED_CHAMBER))],
    ["wiki", w.f_wiki(pct(tokens / WIKI, tokens / WIKI >= 0.01 ? 1 : 3))],
    ["typing", w.f_typing(duration(t.output / TYPE_PER_MIN, w))],
    ["harry", w.f_harry(nice(tokens / HARRY))],
    ["posts", w.f_posts(nice(t.output / POST))],
  ];
  // nothing rounds to nothing
  return all.filter(([, text]) => !/≈ 0(?![\d.])|的 0%|of 0%/.test(text)).map(([id, text]) => ({ id, text }));
}

// ---- the key leaderboard ---------------------------------------------------------

export type BoardBy = "total" | "calls" | "cost" | "errors";

const boardValue = (t: Totals, by: BoardBy) => (by === "errors" ? t.errors : metricOf(t, by));

export interface Standing {
  row: Row;
  rank: number;
  value: number;
  share: number; // of every key's
  lead: number; // value / the leader's, for the bar
  prevRank: number | null; // null: none in the span before
  prev: number;
  topModel: string;
  models: number;
  hit: number | null;
  series: number[]; // the range point by point, up to now
}

// The gateway keys ranked over the picked range, each against its place in
// the span before it.
// Calls without a gateway key (this computer's own agents) are left out
// unless `noKey` asks for them.
export function leaderboard(u: Usage, by: BoardBy, noKey = false): Standing[] {
  const keys = noKey ? u.dimensions.key : u.dimensions.key.filter((r) => r.kind !== "none");
  // by errors: every key with calls, the ones without errors last
  const live = keys.filter((r) => (by === "errors" ? r.windows.range.calls : boardValue(r.windows.range, by)) > 0);
  const rank = (rows: Row[], v: (r: Row) => number) =>
    new Map(
      [...rows]
        .filter((r) => v(r) > 0)
        .sort((a, b) => v(b) - v(a))
        .map((r, i) => [r.id, i + 1]),
    );
  const before = rank(keys, (r) => boardValue(r.prev, by));
  const sorted = [...live].sort((a, b) => boardValue(b.windows.range, by) - boardValue(a.windows.range, by) || b.windows.range.calls - a.windows.range.calls);
  const total = sorted.reduce((a, r) => a + boardValue(r.windows.range, by), 0);
  const top = sorted.length ? boardValue(sorted[0].windows.range, by) : 0;
  const upto = Math.min(u.range.buckets.length, u.range.nowIndex + 1);
  return sorted.map((row, i) => {
    const value = boardValue(row.windows.range, by);
    const kids = (row.children ?? []).filter((c) => totalTokens(c.windows.range) > 0).sort((a, b) => totalTokens(b.windows.range) - totalTokens(a.windows.range));
    return {
      row,
      rank: i + 1,
      value,
      share: total ? value / total : 0,
      lead: top ? value / top : 0,
      prevRank: before.get(row.id) ?? null,
      prev: boardValue(row.prev, by),
      topModel: kids[0]?.label ?? "",
      models: kids.length,
      hit: cacheHitRate(row.windows.range),
      series: (by === "errors" ? (u.range.by.key[row.id]?.errors ?? []) : seriesOf(u.range.by.key[row.id], by, u.range.buckets.length)).slice(0, upto),
    };
  });
}

// ---- the recap ----------------------------------------------------------------

// How much the days differ: the coefficient of variation of their tokens.
export function swing(days: DayStat[]): number | null {
  if (days.length < 3) return null;
  const v = days.map((d) => d.tokens);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  if (!mean) return null;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return sd / mean;
}

// The range's days up to today: a day still to come is not a quiet one.
export function pastDays(u: Usage): DayStat[] {
  const today = u.startDays.today;
  return u.range.daily.filter((d) => d.day <= today);
}

export function topModelShare(u: Usage): { name: string; share: number } | null {
  const total = totalTokens(u.totals.range);
  let best: { name: string; v: number } | null = null;
  for (const r of u.dimensions.model) {
    const v = totalTokens(r.windows.range);
    if (v > 0 && (!best || v > best.v)) best = { name: r.label, v };
  }
  return best && total ? { name: best.name, share: best.v / total } : null;
}

export function persona(u: Usage): string {
  const t = u.totals.range;
  const tokens = totalTokens(t);
  const h = u.range.highlights;
  if (tokens < 1e6 || t.calls < 20) return "newbie";
  if (h.night / Math.max(1, t.calls) >= 0.15) return "owl";
  const top = topModelShare(u);
  if (top && top.share >= 0.8) return "loyal";
  if ((cacheHitRate(t) ?? 0) >= 0.96) return "saver";
  const models = u.dimensions.model.filter((r) => totalTokens(r.windows.range) > 0).length;
  if (models >= 4 && top && top.share < 0.5) return "explorer";
  const days = pastDays(u);
  const cv = swing(days);
  if (cv != null && cv >= 0.8) return "burst";
  if (days.length >= 7 && h.activeDays / days.length >= 0.9) return "marathon";
  return "steady";
}

// The busiest hour of the day over the range, from the weekday × hour heat.
export function busiestHour(u: Usage): number | null {
  const v = seriesOf(u.range.heat, "total");
  const byHour = new Array(24).fill(0);
  v.forEach((x, i) => (byHour[i % 24] += x));
  const max = Math.max(...byHour);
  return max > 0 ? byHour.indexOf(max) : null;
}

export function busiestDay(u: Usage): DayStat | null {
  let best: DayStat | null = null;
  for (const d of u.range.daily) if (d.tokens > 0 && (!best || d.tokens > best.tokens)) best = d;
  return best;
}

// ---- the health check-up --------------------------------------------------------

export type Flag = "ok" | "high" | "low";
export interface HealthItem {
  id: "cache" | "error" | "perCall" | "costCall" | "output" | "swing" | "night" | "active";
  value: string;
  ref: string;
  flag: Flag;
  score: number | null; // 0..1, null when it doesn't count
}
export interface Health {
  items: HealthItem[];
  score: number; // 0..100
  grade: number; // 0..3
  advice: string[];
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));

export function health(u: Usage, f: Fmt, w: Words): Health {
  const t = u.totals.range;
  const calls = Math.max(1, t.calls);
  const hit = cacheHitRate(t);
  const err = t.calls ? t.errors / t.calls : 0;
  const perCall = totalTokens(t) / calls;
  const costCall = t.cost / calls;
  const io = t.input + t.output;
  const out = io ? t.output / io : null;
  const days = pastDays(u);
  const cv = swing(days);
  const night = t.calls ? u.range.highlights.night / t.calls : 0;
  const active = days.length ? u.range.highlights.activeDays / days.length : null;
  const items: HealthItem[] = [
    { id: "cache", value: pct(hit), ref: "≥ 60%", flag: hit == null || hit >= 0.6 ? "ok" : "low", score: hit == null ? null : clamp(hit / 0.9) },
    { id: "error", value: pct(err, 2), ref: "≤ 2%", flag: err <= 0.02 ? "ok" : "high", score: clamp(1 - err / 0.1) },
    { id: "perCall", value: compact(perCall, f), ref: "—", flag: "ok", score: null },
    { id: "costCall", value: money(costCall, f), ref: `≤ ${money(0.5, f)}`, flag: costCall <= 0.5 ? "ok" : "high", score: clamp(1 - (costCall - 0.5) / 2) },
    { id: "output", value: pct(out), ref: "5% – 60%", flag: out == null || (out >= 0.05 && out <= 0.6) ? "ok" : out < 0.05 ? "low" : "high", score: null },
    { id: "swing", value: cv == null ? "—" : pct(cv, 0), ref: "≤ 60%", flag: cv == null || cv <= 0.6 ? "ok" : "high", score: cv == null ? null : clamp(1 - (cv - 0.6) / 1.4) },
    { id: "night", value: pct(night), ref: "≤ 10%", flag: night <= 0.1 ? "ok" : "high", score: clamp(1 - (night - 0.1) / 0.4) },
    { id: "active", value: active == null ? "—" : pct(active, 0), ref: "≥ 30%", flag: active == null || active >= 0.3 ? "ok" : "low", score: null },
  ];
  const counted = items.filter((i) => i.score != null);
  const score = counted.length ? Math.round((100 * counted.reduce((a, i) => a + (i.score ?? 0), 0)) / counted.length) : 0;
  const grade = score >= 90 ? 3 : score >= 75 ? 2 : score >= 60 ? 1 : 0;
  const flagged = new Set(items.filter((i) => i.flag !== "ok").map((i) => i.id));
  const advice = [
    flagged.has("cache") && w.adv_cache,
    flagged.has("error") && w.adv_error,
    flagged.has("costCall") && w.adv_cost,
    flagged.has("swing") && w.adv_swing,
    flagged.has("night") && w.adv_night,
  ].filter(Boolean) as string[];
  return { items, score, grade, advice: advice.length ? advice : [w.adv_fine] };
}
