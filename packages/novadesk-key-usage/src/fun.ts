// The year behind the calendar and the badges, and today as it happens for
// the live view. Both read the same flat calls as aggregate.ts.

import { blank, keyOf, longestRun, NO_KEY, recentOf } from "./aggregate";
import type { LiveInfo, Series, Totals, YearInfo, YearStats } from "./shared/types";
import { addDays, keyOfYmd, startOf, wall, ymdOf } from "./shared/zone";
import type { Call } from "./source";

const MINUTE = 60_000;
const WEEKS = 53;

const tokensOf = (c: Pick<Call, "input" | "output" | "cacheRead" | "cacheWrite">) => c.input + c.output + c.cacheRead + c.cacheWrite;

// The Monday 52 weeks before this week's, so the calendar is 53 columns.
export function yearStart(now: number, zone: string): number {
  const t = ymdOf(now, zone);
  const wd = (wall(now, zone).wd + 6) % 7; // Monday 0
  return startOf(addDays(t, -wd - (WEEKS - 1) * 7), zone);
}

export function year(calls: Call[], now: number, zone: string): YearInfo {
  const start = yearStart(now, zone);
  const today = keyOfYmd(ymdOf(now, zone));
  const days: string[] = [];
  for (let d = ymdOf(start, zone); ; d = addDays(d, 1)) {
    const k = keyOfYmd(d);
    if (k > today) break;
    days.push(k);
  }
  const idx = new Map(days.map((k, i) => [k, i]));
  const z = () => new Array<number>(days.length).fill(0);
  const total: Series = { calls: z(), errors: z(), input: z(), output: z(), cacheRead: z(), cacheWrite: z(), cost: z() };
  const s: YearStats = {
    tokens: 0, calls: 0, cost: 0, errors: 0, input: 0, cacheRead: 0, cacheWrite: 0,
    activeDays: 0, streak: 0, current: 0, busiest: null, night: 0, early: 0, weekendDays: 0,
    maxCall: 0, models: 0, keys: 0, maxDayCalls: 0, maxDayCost: 0, cleanDay: false,
  };
  const models = new Set<string>();
  const keys = new Set<string>();

  for (const c of calls) {
    const t = c.t.getTime();
    if (t < start || t > now) continue;
    const w = wall(t, zone);
    const i = idx.get(keyOfYmd(w));
    if (i == null) continue;
    const v = tokensOf(c);
    total.input[i] += c.input;
    total.output[i] += c.output;
    total.cacheRead[i] += c.cacheRead;
    total.cacheWrite[i] += c.cacheWrite;
    if (c.cost != null) total.cost[i] += c.cost;
    if (!c.handedOn) {
      total.calls[i] += 1;
      if (c.failed) total.errors[i] += 1;
      if (w.h < 5) s.night += 1;
      else if (w.h < 7) s.early += 1;
    }
    if (v > s.maxCall) s.maxCall = v;
    models.add(keyOf(c, "model").id);
    const k = keyOf(c, "key").id;
    if (k !== NO_KEY) keys.add(k);
  }

  const active: boolean[] = [];
  days.forEach((day, i) => {
    const v = total.input[i] + total.output[i] + total.cacheRead[i] + total.cacheWrite[i];
    const n = total.calls[i];
    total.cost[i] = Math.round(total.cost[i] * 1e6) / 1e6;
    active.push(n > 0);
    s.tokens += v;
    s.calls += n;
    s.cost += total.cost[i];
    s.errors += total.errors[i];
    s.input += total.input[i];
    s.cacheRead += total.cacheRead[i];
    s.cacheWrite += total.cacheWrite[i];
    if (n > 0) {
      s.activeDays += 1;
      const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
      if (wd === 0 || wd === 6) s.weekendDays += 1;
    }
    if (v > 0 && (!s.busiest || v > s.busiest.tokens)) s.busiest = { day, tokens: v };
    if (n > s.maxDayCalls) s.maxDayCalls = n;
    if (total.cost[i] > s.maxDayCost) s.maxDayCost = total.cost[i];
    if (n >= 50 && total.errors[i] === 0) s.cleanDay = true;
  });
  s.cost = Math.round(s.cost * 1e6) / 1e6;
  s.streak = longestRun(active);
  // the run up to today; a today without calls yet doesn't break it
  let j = active.length - 1;
  if (j >= 0 && !active[j]) j -= 1;
  while (j >= 0 && active[j]) {
    s.current += 1;
    j -= 1;
  }
  s.models = models.size;
  s.keys = keys.size;
  return { generatedAt: new Date().toISOString(), timeZone: zone, days, total, stats: s };
}

// The earliest call the live view needs.
export function liveStart(now: number, zone: string): number {
  return Math.min(startOf(ymdOf(now, zone), zone), now - 60 * MINUTE);
}

export function live(calls: Call[], now: number, zone: string): LiveInfo {
  const today = startOf(ymdOf(now, zone), zone);
  const first = Math.floor(now / MINUTE) * MINUTE - 59 * MINUTE;
  const tokens = new Array<number>(60).fill(0);
  const counts = new Array<number>(60).fill(0);
  const totals: Totals = blank();
  const recent: Call[] = [];
  let last5 = 0;
  for (const c of calls) {
    const t = c.t.getTime();
    if (t > now) continue;
    const v = tokensOf(c);
    if (t >= today) {
      if (!c.handedOn) {
        totals.calls += 1;
        if (c.failed) totals.errors += 1;
      }
      totals.input += c.input;
      totals.output += c.output;
      totals.cacheRead += c.cacheRead;
      totals.cacheWrite += c.cacheWrite;
      totals.reasoning += c.reasoning;
      if (c.cost == null) {
        if (v > 0) totals.unpriced += 1;
      } else totals.cost += c.cost;
    }
    const i = Math.floor((t - first) / MINUTE);
    if (i >= 0 && i < 60) {
      tokens[i] += v;
      if (!c.handedOn) counts[i] += 1;
    }
    if (t > now - 5 * MINUTE) last5 += v;
    if (t >= now - 60 * MINUTE || t >= today) recent.push(c);
  }
  recent.sort((a, b) => b.t.getTime() - a.t.getTime());
  return {
    now: new Date(now).toISOString(),
    today: { ...totals, cost: Math.round(totals.cost * 1e6) / 1e6 },
    minutes: { start: new Date(first).toISOString(), tokens, calls: counts },
    perMinute: Math.round(last5 / 5),
    recent: recent.slice(0, 20).map((c) => ({ ...recentOf(c), id: `${c.t.getTime()}|${keyOf(c, "key").id}|${keyOf(c, "model").id}|${tokensOf(c)}` })),
  };
}

