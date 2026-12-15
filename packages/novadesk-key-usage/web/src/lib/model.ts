// The page's derived numbers, with no React: comparisons, the month's
// forecast, the trend chart over the picked range, the share donut and the
// insights. Tested directly.
import { cacheHitRate, metricOf, seriesOf } from "@shared/metrics";
import { compact, money, pct, type Fmt } from "@shared/format";
import type { Dim, Metric, RangePreset, Row, Series, Usage, WinKey } from "@shared/types";
import { md } from "@shared/zone";
import type { Words } from "./i18n";

const DAY = 86_400_000;
const HOUR = 3_600_000;

export type SplitBy = "total" | "parts" | Dim;

// ---- numbers ---------------------------------------------------------------

export function fmtMetric(v: number, m: Metric, f: Fmt, axis = false): string {
  if (m === "cost") return money(v, f, { axis });
  if (m === "calls") return axis ? compact(v, { ...f, chineseUnits: false }) : Math.round(v).toLocaleString("en-US");
  return compact(v, f);
}

export interface Delta {
  kind: "up" | "down" | "flat" | "new";
  ratio: number;
}

export function delta(cur: number, prev: number): Delta | null {
  if (!cur && !prev) return null;
  if (!prev) return { kind: "new", ratio: Infinity };
  const ratio = (cur - prev) / prev;
  if (Math.abs(ratio) < 0.005) return { kind: "flat", ratio: 0 };
  return { kind: ratio > 0 ? "up" : "down", ratio };
}

export function deltaText(d: Delta | null, w: Words): string {
  if (!d) return "";
  if (d.kind === "new") return w.newly;
  if (d.kind === "flat") return w.flat;
  const r = Math.abs(d.ratio);
  const p = r >= 10 ? `${Math.round(r)}×` : pct(r, r >= 1 ? 0 : 1);
  return `${d.kind === "up" ? "↑" : "↓"} ${p}`;
}

// The month at the pace so far: what it comes to by its end.
export function monthForecast(u: Usage, m: Metric) {
  const start = Date.parse(u.starts.month);
  const end = Date.parse(u.monthEnd);
  const now = Date.parse(u.now);
  const elapsed = Math.max(0, now - start);
  const sofar = metricOf(u.totals.month, m);
  if (elapsed < HOUR || !sofar) return { sofar, value: sofar, thin: true };
  return { sofar, value: (sofar * (end - start)) / elapsed, thin: elapsed < 3 * DAY };
}

// ---- the picked range, in words --------------------------------------------

export function rangeName(u: Usage, w: Words): string {
  const r = u.range;
  if (r.preset === "custom") return r.fromDay === r.toDay ? md(r.fromDay) : `${md(r.fromDay)} – ${md(r.toDay)}`;
  return w[`p_${r.preset}` as const];
}

export function rangeSpan(u: Usage): string {
  const r = u.range;
  return r.fromDay === r.toDay ? r.fromDay : `${r.fromDay} – ${r.toDay}`;
}

export function prevName(u: Usage, w: Words): string {
  const p = u.range.prev;
  if (!p) return "";
  const map: Partial<Record<RangePreset, string>> = { today: w.vsToday, yesterday: w.vsDayBefore, month: w.vsMonth, lastMonth: w.vsMonthBefore };
  return map[u.range.preset] ?? `${w.vsBefore} (${p.fromDay === p.toDay ? md(p.fromDay) : `${md(p.fromDay)} – ${md(p.toDay)}`})`;
}

export function winName(win: WinKey, u: Usage, w: Words): string {
  return win === "range" ? rangeName(u, w) : w[win];
}

// ---- labels ----------------------------------------------------------------

export function rowLabel(row: Pick<Row, "kind" | "label" | "id" | "sub">, w: Words): { name: string; sub: string } {
  if (row.kind === "none") return { name: w.noKey, sub: "" };
  if (row.kind === "key") return { name: row.label, sub: row.label !== row.id ? row.id : "" };
  if (row.kind === "model") return { name: row.label, sub: row.sub };
  if (row.kind === "account") return { name: row.label, sub: `${row.sub} · ${w.account}` };
  if (row.kind === "api-key") return { name: row.label, sub: `${row.sub} · ${w.apiKey}` };
  return { name: row.label, sub: row.sub || "" };
}

// A series id's name: from the table's rows, or from the id itself.
export function labelOf(u: Usage, dim: Dim, id: string, w: Words): string {
  const row = u.dimensions[dim]?.find((r) => r.id === id);
  if (row) return rowLabel(row, w).name;
  if (dim === "key") return id === "none" ? w.noKey : id;
  if (dim === "model") return id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
  if (dim === "upstream") {
    const [p, who] = id.split("\u001f");
    return who || p;
  }
  return id;
}

export function filterRows(rows: Row[], query: string): (Row & { forcedOpen?: boolean })[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  const hit = (r: Row) => `${r.label} ${r.id} ${r.sub}`.toLowerCase().includes(q);
  const out: (Row & { forcedOpen?: boolean })[] = [];
  for (const r of rows) {
    if (hit(r)) out.push(r);
    else {
      const kids = (r.children ?? []).filter(hit);
      if (kids.length) out.push({ ...r, children: kids, forcedOpen: true });
    }
  }
  return out;
}

// Rows with nothing in any window shown are left out (a key used only in
// the span before the range).
export function liveRows<T extends Row>(rows: T[]): T[] {
  return rows.filter((r) => r.windows.range.calls || r.windows.month.calls || r.windows.week.calls || metricOf(r.windows.range, "total") || metricOf(r.windows.month, "total"));
}

export function sortRows<T extends Row>(rows: T[], m: Metric, win: WinKey): T[] {
  return [...rows].sort(
    (a, b) =>
      metricOf(b.windows[win], m) - metricOf(a.windows[win], m) ||
      metricOf(b.windows.range, m) - metricOf(a.windows.range, m) ||
      metricOf(b.windows.month, m) - metricOf(a.windows.month, m) ||
      a.label.localeCompare(b.label),
  );
}

// ---- chart series ----------------------------------------------------------

export interface ModelSeries {
  id: string;
  name: string;
  values: (number | null)[];
  total?: number;
  dashed?: boolean;
  area?: boolean;
  other?: boolean;
  role?: "total" | "prev" | "forecast" | "avg" | "part";
}

export interface TrendModel {
  labels: string[];
  ticks: { i: number; text: string }[];
  series: ModelSeries[];
  guides: { id: string; name: string; value: number }[];
  markers: { i: number; text?: string }[];
  stacked: boolean;
  keepOrder: boolean;
}

const sum = (a: (number | null)[], from = 0, to = a.length) => {
  let s = 0;
  for (let i = Math.max(0, from); i < Math.min(a.length, to); i += 1) s += a[i] || 0;
  return s;
};

const PARTS = ["cacheRead", "input", "output", "cacheWrite"] as const;

export function cumulative(values: (number | null)[], upto?: number): (number | null)[] {
  let acc = 0;
  return values.map((v, i) => {
    if (upto != null && i > upto) return null;
    acc += v || 0;
    return acc;
  });
}

// The `top` biggest series of a map, and the rest as one.
export function topSeries(u: Usage, map: Record<string, Series>, dim: Dim, m: Metric, top: number, w: Words): ModelSeries[] {
  const all = Object.entries(map || {}).map(([id, s]) => {
    const values = seriesOf(s, m);
    return { id, values, total: sum(values) };
  });
  const live = all.filter((s) => s.total > 0).sort((a, b) => b.total - a.total);
  const out: ModelSeries[] = live.slice(0, top).map((s) => ({ ...s, name: labelOf(u, dim, s.id, w) }));
  const rest = live.slice(top);
  if (rest.length) {
    const values = new Array<number>(u.range.buckets.length).fill(0);
    for (const s of rest) s.values.forEach((v, i) => (values[i] += v));
    out.push({ id: "__other", name: `${w.other} (${rest.length})`, values, total: sum(values), other: true });
  }
  return out;
}

// The trend over the picked range: its own points (hours, days or weeks),
// the span before it dashed beside the total, a moving average over days,
// and, cumulative, the month's forecast and budget when the range is this
// month.
export function trendModel(u: Usage, o: { by: SplitBy; metric: Metric; w: Words; cumulative?: boolean; budget?: { tokens?: number; cost?: number }; top?: number }): TrendModel {
  const { by, w, metric } = o;
  const r = u.range;
  const n = r.buckets.length;
  const parts = by === "parts" && (metric === "total" || metric === "io");
  const top = o.top ?? 6;
  const upto = Math.min(n - 1, r.nowIndex); // the last point that has begun
  const cut = (vals: (number | null)[]) => vals.map((v, i) => (i > upto ? null : v));
  const cum = (vals: (number | null)[]) => (o.cumulative ? cumulative(vals, upto) : cut(vals));
  const out: TrendModel = {
    labels: r.buckets.map((b) => b.label),
    ticks: r.buckets.map((b, i) => ({ i, text: b.tick })).filter((t) => t.text),
    series: [],
    guides: [],
    markers: [],
    stacked: parts,
    keepOrder: false,
  };

  if (parts) {
    const ids = metric === "io" ? (["input", "output"] as const) : PARTS;
    out.series = ids
      .map((p) => {
        const values = cum(r.total[p]);
        return { id: p, name: w[p], values, total: o.cumulative ? (values[upto] ?? 0) : sum(r.total[p]), role: "part" as const };
      })
      .filter((s) => (s.total ?? 0) > 0);
  } else if (by === "total" || by === "parts") {
    const vals = seriesOf(r.total, metric);
    const values = cum(vals);
    out.series.push({ id: "total", name: rangeName(u, w), values, area: true, total: o.cumulative ? (values[upto] ?? 0) : sum(vals), role: "total" });
    if (r.prevTotal) {
      const pv = seriesOf(r.prevTotal, metric);
      const pvals = o.cumulative ? cumulative(pv) : pv;
      out.series.push({ id: "prev", name: w.prevSpan, values: pvals, dashed: true, total: sum(pv), role: "prev" });
    }
    if (!o.cumulative && r.granularity === "day" && n >= 14) {
      out.series.push({
        id: "avg7",
        name: w.avg7,
        values: cut(vals.map((_, i) => sum(vals, Math.max(0, i - 6), i + 1) / (i + 1 - Math.max(0, i - 6)))),
        dashed: true,
        role: "avg",
      });
    }
    // this month, cumulative: where it ends at the pace so far, and the budget
    if (o.cumulative && r.preset === "month") {
      const f = monthForecast(u, metric);
      if (f.value > 0 && upto < n - 1) {
        const base = (values[upto] as number) || 0;
        const per = (f.value - base) / (n - 1 - upto);
        out.series.push({ id: "forecast", name: w.forecastLine, values: values.map((_, i) => (i < upto ? null : base + per * (i - upto))), dashed: true, total: f.value, role: "forecast" });
      }
      const b = metric === "total" ? o.budget?.tokens : metric === "cost" ? o.budget?.cost : 0;
      if (b && b > 0) out.guides.push({ id: "budget", name: w.budgetLine, value: b });
    }
    out.keepOrder = true;
  } else {
    out.series = topSeries(u, r.by[by], by, metric, top, w).map((s) => {
      const values = cum(s.values);
      return { ...s, values, total: o.cumulative ? (values[upto] ?? 0) : s.total };
    });
  }
  if (r.nowIndex < n && r.nowIndex > 0) out.markers.push({ i: r.nowIndex, text: w.now });
  return out;
}

// The last 14 days of one row, for a table sparkline (within the range
// when it is by the day, else the range's own points).
export function sparkValues(u: Usage, dim: Dim, id: string, m: Metric, n = 14): number[] {
  const s = u.range.by[dim]?.[id];
  const vals = seriesOf(s, m, u.range.buckets.length);
  return vals.slice(-Math.max(n, Math.min(vals.length, 30)));
}

export function shareItems(u: Usage, dim: Dim, m: Metric, w: Words, top = 6) {
  const rows = (u.dimensions[dim] || [])
    .map((r) => ({ r, v: metricOf(r.windows.range, m) }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
  const out = rows.slice(0, top).map(({ r, v }) => {
    const l = rowLabel(r, w);
    return { id: r.id, name: l.name, sub: l.sub, value: v, other: false };
  });
  const rest = rows.slice(top);
  if (rest.length) out.push({ id: "__other", name: `${w.other} (${rest.length})`, sub: "", value: rest.reduce((a, b) => a + b.v, 0), other: true });
  return out;
}

// ---- insights over the picked range -----------------------------------------

export interface Insight {
  id: string;
  label: string;
  value: string;
  sub: string;
  tone?: "up" | "down";
}

export function insights(u: Usage, m: Metric, f: Fmt, w: Words): Insight[] {
  const F = (v: number) => fmtMetric(v, m, f);
  const r = u.range;
  const t = u.totals.range;
  const out: Insight[] = [];
  const top = (dim: Dim) => [...(u.dimensions[dim] || [])].filter((x) => metricOf(x.windows.range, m) > 0).sort((a, b) => metricOf(b.windows.range, m) - metricOf(a.windows.range, m))[0];
  const all = metricOf(t, m);

  const tk = top("key");
  out.push(tk ? { id: "topKey", label: w.topKey, value: rowLabel(tk, w).name, sub: `${F(metricOf(tk.windows.range, m))} · ${pct(metricOf(tk.windows.range, m) / (all || 1), 0)}` } : { id: "topKey", label: w.topKey, value: w.noData, sub: "" });
  const tm = top("model");
  out.push(tm ? { id: "topModel", label: w.topModel, value: tm.label, sub: `${tm.sub} · ${F(metricOf(tm.windows.range, m))}` } : { id: "topModel", label: w.topModel, value: w.noData, sub: "" });

  // the key that grew most against the span before the range
  if (r.prev) {
    let best: { row: Row; cur: number; before: number; score: number } | null = null;
    for (const row of u.dimensions.key) {
      const cur = metricOf(row.windows.range, m);
      const before = metricOf(row.prev, m);
      if (!cur) continue;
      const score = before ? (cur - before) / before : Number.MAX_SAFE_INTEGER - 1 / cur;
      if (!best || score > best.score) best = { row, cur, before, score };
    }
    if (best) {
      const d = delta(best.cur, best.before);
      out.push({ id: "growth", label: w.fastest, value: rowLabel(best.row, w).name, sub: `${w.vsBefore} · ${deltaText(d, w)}`, tone: d?.kind === "up" ? "up" : d?.kind === "down" ? "down" : undefined });
    }
  }

  // the busiest point of the range
  const vals = seriesOf(r.total, m);
  const bi = vals.indexOf(Math.max(...vals));
  if (vals[bi] > 0) out.push({ id: "busiest", label: r.granularity === "hour" ? w.busiestHour : r.granularity === "week" ? w.busiestWeek : w.busiestDay, value: r.buckets[bi].label, sub: F(vals[bi]) });

  const hit = cacheHitRate(t);
  out.push({ id: "cache", label: w.cacheHitRate, value: pct(hit), sub: `${w.cacheRead} ${compact(t.cacheRead, f)} · ${w.cacheWrite} ${compact(t.cacheWrite, f)}` });
  out.push({ id: "errors", label: w.errorRate, value: t.calls ? pct(t.errors / t.calls) : "—", sub: `${w.errors(t.errors)} / ${w.calls(t.calls)}`, tone: t.calls && t.errors / t.calls > 0.05 ? "down" : undefined });
  out.push({
    id: "perCall",
    label: w.perCall,
    value: t.calls ? `${compact(metricOf(t, m === "io" ? "io" : "total") / t.calls, f)} Token` : "—",
    sub: t.calls ? money(t.cost / t.calls, f) : "",
  });

  const byHour = new Array<number>(24).fill(0);
  seriesOf(r.heat, m).forEach((v, i) => (byHour[i % 24] += v));
  const peak = byHour.indexOf(Math.max(...byHour));
  const peakTotal = sum(byHour);
  const hh = String(peak).padStart(2, "0");
  // one day's busiest hour is its busiest point already: say how late it went
  const late = r.highlights?.latest;
  if (r.days === 1 && late) {
    const at = new Intl.DateTimeFormat("en-GB", { timeZone: u.timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(late.t));
    out.push({ id: "latest", label: w.wrapNight, value: at, sub: labelOf(u, "model", late.model, w) });
  } else out.push({ id: "peak", label: w.peak, value: peakTotal ? `${hh}:00–${hh}:59` : "—", sub: peakTotal ? `${pct(byHour[peak] / peakTotal, 0)} · ${F(byHour[peak])}` : "" });

  // per day over the days of the range that have begun
  const begun = Math.max(1, Math.min(r.days, Math.ceil((Date.parse(r.until) - Date.parse(r.from)) / DAY)));
  if (r.days > 1) out.push({ id: "avg", label: w.dailyAvg, value: F(all / begun), sub: w.overDays(begun) });
  return out.slice(0, 8);
}
