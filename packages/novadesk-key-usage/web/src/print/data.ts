// What the printouts print, from the page's data: the picked range's lines
// per key and model, its totals and days, the check-up and the awards —
// narrowed to one key and/or model when the dialog asks. Kept apart from
// the drawing so a test can read it.
import { cacheHitRate, totalTokens } from "@shared/metrics";
import { fmtOf, type Fmt } from "@shared/format";
import type { DayStat, Row, Totals, Usage } from "@shared/types";
import { busiestHour, health, type Health } from "@/lib/fun";
import type { Words } from "@/lib/i18n";
import { rangeName, rowLabel } from "@/lib/model";

export interface Line {
  name: string;
  sub: string;
  tokens: number;
  calls: number;
  cost: number;
  unpriced: number;
  parts: Pick<Totals, "input" | "output" | "cacheRead" | "cacheWrite">;
  children: { name: string; tokens: number; calls: number; cost: number }[];
  last: string; // HH:MM of its newest call, in the reader's zone
  hit: number | null;
}

export interface Mention {
  title: string;
  name: string;
  value: string; // filled in by the drawing, which knows the format
  metric: "hit" | "calls" | "perM" | "share";
  amount: number;
}

export interface Printout {
  title: string;
  period: string;
  periodDays: number;
  issued: string;
  number: string;
  zone: string;
  totals: Totals;
  tokens: number;
  lines: Line[];
  models: { name: string; tokens: number; share: number }[];
  hit: number | null;
  series: number[]; // the range's total tokens point by point
  peak: { label: string; tokens: number } | null;
  // the cache discount: what the cached prompt would have cost as fresh
  // input, at a typical 10% cache-read price — an estimate, said so
  cacheSaved: number;
  only: string; // the key and/or model it is narrowed to, "" for all
  fromDay: string;
  toDay: string;
  today: string;
  daily: DayStat[];
  hour: number | null; // the busiest hour of the day
  health: Health;
  mentions: Mention[];
}

const hhmm = (iso: string, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

const lineOf = (r: Row, w: Words, zone: string): Line => ({
  name: rowLabel(r, w).name,
  sub: rowLabel(r, w).sub,
  tokens: totalTokens(r.windows.range),
  calls: r.windows.range.calls,
  cost: r.windows.range.cost,
  unpriced: r.windows.range.unpriced,
  parts: r.windows.range,
  children: (r.children ?? [])
    .filter((c) => c.windows.range.calls || totalTokens(c.windows.range))
    .sort((a, b) => totalTokens(b.windows.range) - totalTokens(a.windows.range))
    .map((c) => ({ name: rowLabel(c, w).name, tokens: totalTokens(c.windows.range), calls: c.windows.range.calls, cost: c.windows.range.cost })),
  last: hhmm(r.last, zone),
  hit: cacheHitRate(r.windows.range),
});

// A stable number for the printout: the range and the moment it was read.
function serial(u: Usage): string {
  let h = 2166136261;
  for (const ch of `${u.range.fromDay}${u.range.toDay}${u.generatedAt}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return String(h % 100000000).padStart(8, "0");
}

// The honourable mentions: among keys with a hundredth of the tokens or
// more, the best cache, the most calls, the least cost per million tokens;
// and the favourite model.
function mentionsOf(lines: Line[], models: Printout["models"], tokens: number, w: Words): Mention[] {
  const big = lines.filter((l) => l.tokens >= tokens / 100);
  const best = <T,>(xs: T[], v: (x: T) => number) => xs.reduce<T | null>((a, x) => (a == null || v(x) > v(a) ? x : a), null);
  const out: Mention[] = [];
  const hit = best(big.filter((l) => l.hit != null), (l) => l.hit ?? 0);
  if (hit) out.push({ title: w.aw_cache, name: hit.name, value: "", metric: "hit", amount: hit.hit ?? 0 });
  const calls = best(big, (l) => l.calls);
  if (calls) out.push({ title: w.aw_calls, name: calls.name, value: "", metric: "calls", amount: calls.calls });
  const thrift = best(big.filter((l) => l.cost > 0), (l) => -l.cost / l.tokens);
  if (thrift) out.push({ title: w.aw_thrift, name: thrift.name, value: "", metric: "perM", amount: (thrift.cost / thrift.tokens) * 1e6 });
  if (models[0]) out.push({ title: w.aw_model, name: models[0].name, value: "", metric: "share", amount: models[0].share });
  return out;
}

export function printout(u: Usage, w: Words, f: Fmt = fmtOf(u.display), only = ""): Printout {
  const t = u.totals.range;
  const lines = u.dimensions.key
    .filter((r) => r.windows.range.calls || totalTokens(r.windows.range))
    .sort((a, b) => totalTokens(b.windows.range) - totalTokens(a.windows.range))
    .map((r) => lineOf(r, w, u.timeZone));
  const tokens = totalTokens(t);
  const models = u.dimensions.model
    .map((r) => ({ name: r.label, tokens: totalTokens(r.windows.range) }))
    .filter((m) => m.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .map((m) => ({ ...m, share: tokens ? m.tokens / tokens : 0 }));
  const R = u.range;
  const series = R.total.input.map((v, i) => v + R.total.output[i] + R.total.cacheRead[i] + R.total.cacheWrite[i]).slice(0, Math.min(R.buckets.length, R.nowIndex + 1));
  const pi = series.indexOf(Math.max(0, ...series));
  // fresh input's share of the cost is unknown per call; estimate the cache
  // discount as 90% of what the cache reads would cost at the range's mean
  // price per fresh-equivalent token
  const priced = t.input + t.output * 5 + t.cacheRead * 0.1 + t.cacheWrite * 1.25;
  const perUnit = priced > 0 ? t.cost / priced : 0;
  const cacheSaved = t.cacheRead * 0.9 * perUnit;
  const issued = new Intl.DateTimeFormat("sv-SE", { timeZone: u.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(u.generatedAt));
  return {
    title: rangeName(u, w),
    period: R.fromDay === R.toDay ? R.fromDay : `${R.fromDay} ~ ${R.toDay}`,
    periodDays: R.days,
    issued,
    number: serial(u),
    zone: u.timeZone,
    totals: t,
    tokens,
    lines,
    models,
    hit: cacheHitRate(t),
    series,
    peak: pi >= 0 && series[pi] > 0 ? { label: R.buckets[pi].label, tokens: series[pi] } : null,
    cacheSaved,
    only,
    fromDay: R.fromDay,
    toDay: R.toDay,
    today: u.startDays.today,
    daily: R.daily ?? [],
    hour: busiestHour(u),
    health: health(u, f, w),
    mentions: mentionsOf(lines, models, tokens, w),
  };
}
