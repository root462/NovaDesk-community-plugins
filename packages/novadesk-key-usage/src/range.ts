// The range the reader picks: a preset (today, yesterday, 7 / 30 / 90 days,
// this month, last month, all) or two calendar days, resolved in the
// reader's time zone to [from, until) with the span before it for a
// comparison, and how its chart points are cut (by the hour up to 3 days,
// by the day up to 120, by the week beyond).

import type { Bucket, RangeInfo, RangePreset, RangeSpec } from "./shared/types";
import { RANGE_PRESETS } from "./shared/types";
import { addDays, dayKey, keyOfYmd, startOf, wall, ymdOf, type Ymd } from "./shared/zone";

const HOUR = 3_600_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRange(q: { range?: string | null; from?: string | null; to?: string | null }): RangeSpec {
  const preset = (RANGE_PRESETS as readonly string[]).includes(String(q.range)) ? (q.range as RangePreset) : "today";
  if (preset !== "custom") return { preset };
  const from = DAY_RE.test(String(q.from)) ? String(q.from) : "";
  const to = DAY_RE.test(String(q.to)) ? String(q.to) : "";
  if (!from || !to) return { preset: "today" };
  return from <= to ? { preset, from, to } : { preset, from: to, to: from };
}

const ymd = (k: string): Ymd => {
  const [y, m, d] = k.split("-").map(Number);
  return { y, m, d };
};

export interface Resolved {
  preset: RangePreset;
  fromYmd: Ymd;
  toYmd: Ymd;
  from: number;
  end: number;
  until: number;
  days: number;
  prev: { fromYmd: Ymd; toYmd: Ymd; from: number; until: number } | null;
}

// `first` is the ledger's first day, for "all".
export function resolveRange(spec: RangeSpec, now: number, zone: string, first?: string): Resolved {
  const today = ymdOf(now, zone);
  let a: Ymd;
  let b: Ymd = today;
  switch (spec.preset) {
    case "today":
      a = today;
      break;
    case "yesterday":
      a = b = addDays(today, -1);
      break;
    case "7d":
      a = addDays(today, -6);
      break;
    case "14d":
      a = addDays(today, -13);
      break;
    case "90d":
      a = addDays(today, -89);
      break;
    case "month":
      a = { y: today.y, m: today.m, d: 1 };
      break;
    case "lastMonth": {
      const pm = today.m === 1 ? { y: today.y - 1, m: 12 } : { y: today.y, m: today.m - 1 };
      a = { ...pm, d: 1 };
      b = addDays({ y: today.y, m: today.m, d: 1 }, -1);
      break;
    }
    case "all":
      a = first && DAY_RE.test(first) && first <= keyOfYmd(today) ? ymd(first) : addDays(today, -29);
      break;
    case "custom":
      a = ymd(spec.from!);
      b = ymd(spec.to!);
      if (keyOfYmd(b) > keyOfYmd(today)) b = today;
      if (keyOfYmd(a) > keyOfYmd(b)) a = b;
      break;
    default:
      a = addDays(today, -29);
  }
  const from = startOf(a, zone);
  const end = startOf(addDays(b, 1), zone);
  const until = Math.min(end, now + 1);
  const days = Math.round((end - from) / 86_400_000);

  // the span before: as many days, as far into it as the range is now
  let prev: Resolved["prev"] = null;
  if (spec.preset !== "all") {
    if (spec.preset === "month" || spec.preset === "lastMonth") {
      // the calendar month before, up to the same day and hour
      const pm = a.m === 1 ? { y: a.y - 1, m: 12 } : { y: a.y, m: a.m - 1 };
      const pa = { ...pm, d: 1 };
      const pFrom = startOf(pa, zone);
      const pEndAll = from;
      const pUntil = Math.min(pEndAll, pFrom + (until - from));
      prev = { fromYmd: pa, toYmd: ymdOf(pUntil - 1, zone), from: pFrom, until: pUntil };
    } else {
      const pa = addDays(a, -days);
      const pFrom = startOf(pa, zone);
      const pUntil = Math.min(from, pFrom + (until - from));
      prev = { fromYmd: pa, toYmd: addDays(a, -1), from: pFrom, until: pUntil };
    }
  }
  return { preset: spec.preset, fromYmd: a, toYmd: b, from, end, until, days, prev };
}

export interface Cut {
  granularity: RangeInfo["granularity"];
  step: number;
  buckets: Bucket[];
  starts: number[];
  index: (t: number) => number; // -1 outside
}

const p2 = (n: number) => String(n).padStart(2, "0");

// How the range's chart points are cut.
export function cutRange(r: Resolved, zone: string): Cut {
  if (r.days <= 3) {
    const step = r.days === 1 ? 1 : r.days === 2 ? 1 : 2;
    const starts: number[] = [];
    for (let t = r.from; t < r.end; t += step * HOUR) starts.push(t);
    const buckets = starts.map((t) => {
      const w = wall(t, zone);
      const z = wall(t + step * HOUR - 1, zone);
      const hh = `${p2(w.h)}:00`;
      const label = `${r.days > 1 ? `${w.m}/${w.d} ` : ""}${hh}–${p2(z.h)}:59`;
      const tick = r.days === 1 ? (w.h % 3 === 0 ? hh : "") : w.h === 0 ? `${w.m}/${w.d}` : w.h % 6 === 0 ? hh : "";
      return { start: new Date(t).toISOString(), label, tick };
    });
    return { granularity: "hour", step, buckets, starts, index: (t) => (t >= r.from && t < r.end ? Math.floor((t - r.from) / (step * HOUR)) : -1) };
  }
  const daysList: Ymd[] = [];
  for (let i = 0; i < r.days; i += 1) daysList.push(addDays(r.fromYmd, i));
  if (r.days <= 120) {
    const idx = new Map(daysList.map((d, i) => [keyOfYmd(d), i]));
    const starts = daysList.map((d) => startOf(d, zone));
    const every = r.days <= 16 ? 1 : r.days <= 45 ? 5 : 10;
    const buckets = daysList.map((d, i) => ({
      start: new Date(starts[i]).toISOString(),
      label: keyOfYmd(d),
      tick: i === 0 || d.d === 1 || (every > 1 ? d.d % every === 0 && d.d < 30 : true) ? `${d.m}/${d.d}` : "",
    }));
    return { granularity: "day", step: 1, buckets, starts, index: (t) => (t >= r.from && t < r.end ? idx.get(dayKey(t, zone)) ?? -1 : -1) };
  }
  // by the week, from the range's first day
  const weeks = Math.ceil(r.days / 7);
  const idx = new Map(daysList.map((d, i) => [keyOfYmd(d), Math.floor(i / 7)]));
  const starts: number[] = [];
  const buckets: Bucket[] = [];
  for (let k = 0; k < weeks; k += 1) {
    const a = daysList[k * 7];
    const b = daysList[Math.min(daysList.length - 1, k * 7 + 6)];
    starts.push(startOf(a, zone));
    buckets.push({ start: new Date(starts[k]).toISOString(), label: `${keyOfYmd(a)} – ${keyOfYmd(b)}`, tick: k % 4 === 0 ? `${a.m}/${a.d}` : "" });
  }
  return { granularity: "week", step: 7, buckets, starts, index: (t) => (t >= r.from && t < r.end ? idx.get(dayKey(t, zone)) ?? -1 : -1) };
}
