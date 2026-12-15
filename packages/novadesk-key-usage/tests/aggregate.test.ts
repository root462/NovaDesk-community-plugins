import { describe, expect, test } from "vitest";
import { aggregate, earliestStart, longestRun, NO_KEY, periods } from "../src/aggregate";
import { live, year, yearStart } from "../src/fun";
import { call, callFromCSV, callFromRecord, type Call } from "../src/source";
import { parseCSV, parseCSVObjects } from "../src/csv";
import { totalTokens, ioTokens, cacheHitRate, metricOf } from "../src/shared/metrics";
import { at, dayKey } from "../src/shared/zone";

const TZ = "Asia/Tokyo";
// Fri Dec 4 2026, 23:00 in Tokyo
const NOW = at(2026, 12, 4, TZ, 23);
const t = (m: number, d: number, h = 12, zone = TZ) => new Date(at(2026, m, d, zone, h));
const mk = (when: Date, extra: Partial<Call> = {}) =>
  call({ t: when, agent: "claude", provider: "anthropic", model: "claude-x", input: 100, output: 10, cost: 0.01, ...extra });

describe("time zones", () => {
  test("windows start at the reader's midnights, whatever the computer's zone", () => {
    const p = periods(NOW, TZ);
    expect(dayKey(p.today, TZ)).toBe("2026-12-04");
    expect(new Date(p.today).toISOString()).toBe("2026-12-03T15:00:00.000Z");
    expect(dayKey(p.week, TZ)).toBe("2026-11-28");
    expect(dayKey(p.month, TZ)).toBe("2026-12-01");
    expect(dayKey(p.prevMonth, TZ)).toBe("2026-11-01");
    expect(dayKey(earliestStart(NOW, TZ), TZ)).toBe("2026-11-01");
    // 90 days reach further back, and the span before them further still
    expect(dayKey(earliestStart(NOW, TZ, { preset: "90d" }), TZ)).toBe("2026-06-08");
  });

  test("the same calls counted in UTC and in Tokyo give different todays", () => {
    // 2026-12-04 08:00 Tokyo = 2026-12-03 23:00 UTC
    const calls = [mk(new Date("2026-12-03T23:00:00Z"))];
    const now = Date.parse("2026-12-04T10:00:00Z");
    expect(aggregate(calls, { now, timeZone: TZ }).totals.today.calls).toBe(1);
    expect(aggregate(calls, { now, timeZone: "UTC" }).totals.today.calls).toBe(0);
  });

  test("a DST zone keeps 24 hours a day except its switch day", () => {
    // New York leaves DST on 2026-11-01: that day has 25 hours
    expect(at(2026, 11, 2, "America/New_York") - at(2026, 11, 1, "America/New_York")).toBe(25 * 3600_000);
    expect(at(2026, 11, 3, "America/New_York") - at(2026, 11, 2, "America/New_York")).toBe(24 * 3600_000);
  });
});

describe("windows and comparisons", () => {
  test("calls fall into today, 7 days and this month", () => {
    const r = aggregate([mk(t(12, 4)), mk(t(12, 2)), mk(t(11, 29)), mk(t(11, 20))], { now: NOW, timeZone: TZ });
    expect(r.totals.today.calls).toBe(1);
    expect(r.totals.week.calls).toBe(3);
    expect(r.totals.month.calls).toBe(2);
    expect(r.calls).toBe(1); // the picked range: today by default
  });

  test("each window against the same span before it", () => {
    const r = aggregate(
      [
        mk(t(12, 4, 10)), // today
        mk(t(12, 3, 9)), // yesterday 09:00: before "now" (23:00) yesterday
        mk(t(12, 3, 23, TZ)), // yesterday 23:00: not before it
        mk(t(11, 26)), // in the 7 days before the week
        mk(t(11, 3)), // last month by the 4th's 23:00
        mk(t(11, 10)), // last month, past "by now"
      ],
      { now: NOW, timeZone: TZ },
    );
    expect(r.prev.today.calls).toBe(1);
    expect(r.prev.week.calls).toBe(1);
    expect(r.prev.month.calls).toBe(1);
  });
});

describe("tokens", () => {
  // The case that read wrong: a call that is mostly a cached prompt.
  const heavy = { input: 84, output: 66_537, cacheRead: 10_723_436, cacheWrite: 343_247 };

  test("the total counts every token read and written, as vendors bill", () => {
    const r = aggregate([mk(t(12, 4), { ...heavy, cost: 5.19 })], { now: NOW, timeZone: TZ });
    const w = r.totals.today;
    expect(totalTokens(w)).toBe(84 + 66_537 + 10_723_436 + 343_247);
    expect(ioTokens(w)).toBe(66_621);
    expect(metricOf(w, "total")).toBe(11_133_304);
    expect(cacheHitRate(w)).toBeCloseTo(10_723_436 / (84 + 10_723_436 + 343_247), 6);
  });

  test("series keep the four parts apart", () => {
    const r = aggregate([mk(t(12, 4, 10), { ...heavy })], { now: NOW, timeZone: TZ, range: { preset: "7d" } });
    const i = r.range.buckets.findIndex((b) => b.label === "2026-12-04");
    expect(r.range.total.cacheRead[i]).toBe(10_723_436);
    expect(r.range.total.output[i]).toBe(66_537);
    const h = r.cards.hourly.todayIndex + 10;
    expect(r.cards.hourly.total.cacheWrite[h]).toBe(343_247);
  });

  test("tables are ranked by the total, not by input + output", () => {
    const r = aggregate(
      [
        mk(t(12, 4), { callerKeyId: "io", input: 50_000, output: 1_000, cacheRead: 0 }),
        mk(t(12, 4), { callerKeyId: "cached", input: 100, output: 100, cacheRead: 2_000_000 }),
      ],
      { now: NOW, timeZone: TZ },
    );
    expect(r.dimensions.key.map((k) => k.id)).toEqual(["cached", "io"]);
  });

  test("handed-on tries count tokens, not calls; unpriced is not zero cost", () => {
    const r = aggregate([mk(t(12, 4), { handedOn: true, failed: true }), mk(t(12, 4), { cost: null }), mk(t(12, 4), { failed: true })], { now: NOW, timeZone: TZ });
    const w = r.totals.today;
    expect(w.calls).toBe(2);
    expect(w.errors).toBe(1);
    expect(ioTokens(w)).toBe(330);
    expect(w.unpriced).toBe(1);
    expect(w.cost).toBeCloseTo(0.02, 9);
  });
});

describe("groups", () => {
  test("gateway keys by id, with models below and a no-key row", () => {
    const r = aggregate(
      [
        mk(t(12, 4), { callerKeyId: "k1", callerKeyName: "alice", model: "m1" }),
        mk(t(12, 4), { callerKeyId: "k1", callerKeyName: "alice", model: "m2", input: 1000 }),
        mk(t(12, 3), { callerKeyId: "k2", callerKeyName: "bob", model: "m1" }),
        mk(t(12, 3)),
      ],
      { now: NOW, timeZone: TZ },
    );
    const keys = r.dimensions.key;
    expect(keys.map((k) => k.id).sort()).toEqual(["k1", "k2", NO_KEY].sort());
    const alice = keys.find((k) => k.id === "k1")!;
    expect(alice.label).toBe("alice");
    expect(alice.children!.map((c) => c.label)).toEqual(["m2", "m1"]);
    const m1 = r.dimensions.model.find((m) => m.id === "anthropic/m1")!;
    expect(m1.children!.map((c) => c.id).sort()).toEqual(["k1", "k2"]);
  });

  test("a renamed key takes its newest name", () => {
    const r = aggregate([mk(t(12, 1), { callerKeyId: "k", callerKeyName: "old" }), mk(t(12, 3), { callerKeyId: "k", callerKeyName: "new" }), mk(t(12, 2), { callerKeyId: "k", callerKeyName: "mid" })], { now: NOW, timeZone: TZ });
    expect(r.dimensions.key[0].label).toBe("new");
  });

  test("upstream: accounts, API keys and bare providers", () => {
    const r = aggregate([mk(t(12, 4), { account: "a@x.com" }), mk(t(12, 4), { providerKeyName: "prod" }), mk(t(12, 4))], { now: NOW, timeZone: TZ });
    expect(r.dimensions.upstream.map((u) => u.kind).sort()).toEqual(["account", "api-key", "provider"]);
  });
});

describe("the picked range", () => {
  const calls = [mk(t(12, 4, 10), { callerKeyId: "k1" }), mk(t(12, 1)), mk(t(11, 15), { callerKeyId: "k1" }), mk(t(11, 28, 0)), mk(t(9, 10), { callerKeyId: "old" })];

  test("30 days by the day, per key, with the 30 before", () => {
    const r = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "30d" } });
    expect(r.range).toMatchObject({ fromDay: "2026-11-05", toDay: "2026-12-04", days: 30, granularity: "day" });
    expect(r.range.buckets).toHaveLength(30);
    expect(r.range.buckets[0].label).toBe("2026-11-05");
    expect(r.range.by.key.k1.calls[10]).toBe(1); // Nov 15
    expect(r.range.by.key[NO_KEY].calls[26]).toBe(1); // Dec 1
    expect(r.totals.range.calls).toBe(4);
    expect(r.range.prev).toMatchObject({ fromDay: "2026-10-06", toDay: "2026-11-04" });
    expect(r.monthDays).toBe(31);
  });

  test("today by the hour; yesterday; this month against last month", () => {
    const d = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "today" } });
    expect(d.range.granularity).toBe("hour");
    expect(d.range.buckets).toHaveLength(24);
    expect(d.range.total.calls[10]).toBe(1);
    expect(d.range.nowIndex).toBe(23);
    expect(d.range.heat.calls[5 * 24 + 10]).toBe(1); // Friday 10:00
    const y = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "yesterday" } });
    expect(y.range).toMatchObject({ fromDay: "2026-12-03", toDay: "2026-12-03", nowIndex: 24 });
    const m = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "month" } });
    expect(m.range).toMatchObject({ fromDay: "2026-12-01", toDay: "2026-12-04", days: 4 });
    expect(m.range.prev).toMatchObject({ fromDay: "2026-11-01" });
    expect(m.prev.range.calls).toBe(0); // Nov 15 and 28 are past "Nov 4, 23:00"
  });

  test("90 days, and all of it by the week from the ledger's first day", () => {
    const n = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "90d" } });
    expect(n.range).toMatchObject({ days: 90, granularity: "day" });
    expect(n.totals.range.calls).toBe(5);
    const a = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "all" } });
    expect(a.range.fromDay).toBe("2026-09-10");
    expect(a.range.prev).toBeNull();
    expect(a.range.granularity).toBe("day");
    const old = [...calls, mk(t(1, 5))];
    const w = aggregate(old, { now: NOW, timeZone: TZ, range: { preset: "all" } });
    expect(w.range.granularity).toBe("week");
    expect(w.range.buckets[0].label.startsWith("2026-01-05 – 2026-01-11")).toBe(true);
    expect(w.totals.range.calls).toBe(6);
    expect(w.firstDay).toBe("2026-01-05");
  });

  test("custom days, cut to today, swapped when backwards", () => {
    const c = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "custom", from: "2026-11-28", to: "2026-12-31" } });
    expect(c.range).toMatchObject({ fromDay: "2026-11-28", toDay: "2026-12-04", days: 7 });
    expect(c.totals.range.calls).toBe(3);
    const two = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "custom", from: "2026-12-03", to: "2026-12-04" } });
    expect(two.range).toMatchObject({ granularity: "hour", step: 1 });
    expect(two.range.buckets).toHaveLength(48);
  });

  test("rows carry the range and the span before it; recent calls newest first", () => {
    const r = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "7d" } });
    const k1 = r.dimensions.key.find((k) => k.id === "k1")!;
    expect(k1.windows.range.calls).toBe(1);
    expect(k1.prev.calls).toBe(0);
    expect(r.range.recent[0].t > r.range.recent[1].t).toBe(true);
  });
});

describe("days, highlights and anomalies", () => {
  test("14 days by the day; each day's tokens, calls and top model", () => {
    const calls = [
      mk(t(12, 4, 10), { model: "big", input: 5000 }),
      mk(t(12, 4, 11)),
      mk(t(11, 21, 9)), // the range's first day
      mk(t(11, 20, 9)), // the day before it: the span before
    ];
    const r = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "14d" } });
    expect(r.range).toMatchObject({ fromDay: "2026-11-21", toDay: "2026-12-04", days: 14, granularity: "day" });
    expect(r.range.daily).toHaveLength(14);
    expect(r.range.daily[0]).toMatchObject({ day: "2026-11-21", calls: 1, tokens: 110 });
    expect(r.range.daily[13]).toMatchObject({ day: "2026-12-04", calls: 2, tokens: 5010 + 110, top: "big" });
    expect(r.range.highlights.activeDays).toBe(2);
    expect(r.prev.range.calls).toBe(1);
  });

  test("the dearest and biggest calls, the latest at night, the streak", () => {
    const calls = [
      mk(t(12, 1, 23), { cost: 0.5 }),
      mk(t(12, 2, 3), { cost: 2, input: 9 }), // 03:00: later at night than 23:00
      mk(t(12, 3, 6), { input: 90_000 }), // 06:00: the earliest, from 05:00
      mk(t(12, 4, 12), { cost: 1 }),
    ];
    const h = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "7d" } }).range.highlights;
    expect(h.topCost.map((c) => c.cost)).toEqual([2, 1, 0.5, 0.01]);
    expect(h.topTokens[0].input).toBe(90_000);
    expect(new Date(h.latest!.t).getTime()).toBe(t(12, 2, 3).getTime());
    expect(new Date(h.earliest!.t).getTime()).toBe(t(12, 3, 6).getTime());
    expect(h.night).toBe(1);
    expect(h.streak).toBe(4);
    expect(longestRun([true, false, true, true, false])).toBe(2);
  });

  test("a key far busier today than by now on a usual day", () => {
    const calls: Call[] = [];
    // a steady key, 200K a day; a bursting one, 50K a day and 1M today
    for (let d = 1; d <= 7; d += 1) {
      calls.push(mk(t(12, 4 - d, 9), { callerKeyId: "steady", input: 200_000 }));
      calls.push(mk(t(12, 4 - d, 9), { callerKeyId: "burst", input: 50_000 }));
      calls.push(mk(t(12, 4 - d, 23, TZ), { callerKeyId: "burst", input: 5_000_000 })); // after "now" (23:00 on the day): not counted
    }
    calls.push(mk(t(12, 4, 9), { callerKeyId: "steady", input: 210_000 }));
    calls.push(mk(t(12, 4, 9), { callerKeyId: "burst", input: 1_000_000 }));
    const a = aggregate(calls, { now: at(2026, 12, 4, TZ, 22), timeZone: TZ }).anomalies;
    const keys = a.filter((x) => x.dim === "key");
    expect(keys.map((x) => x.id)).toEqual(["burst"]);
    expect(keys[0].usual).toBe(50_010);
    // a ledger that starts today has no usual day: nothing is flagged
    const fresh = aggregate([mk(t(12, 4, 9), { callerKeyId: "new", input: 1_000_000 })], { now: at(2026, 12, 4, TZ, 22), timeZone: TZ });
    expect(fresh.anomalies).toEqual([]);
  });

  test("a filter narrows everything to one key and one model", () => {
    const calls = [
      mk(t(12, 4, 9), { callerKeyId: "a", model: "m1" }),
      mk(t(12, 4, 9), { callerKeyId: "a", model: "m2" }),
      mk(t(12, 4, 9), { callerKeyId: "b", model: "m1" }),
    ];
    const r = aggregate(calls, { now: NOW, timeZone: TZ, filter: { key: "a", model: "anthropic/m1" } });
    expect(r.totals.range.calls).toBe(1);
    expect(r.dimensions.key.map((x) => x.id)).toEqual(["a"]);
    expect(r.filter).toEqual({ key: "a", model: "anthropic/m1" });
    expect(aggregate(calls, { now: NOW, timeZone: TZ, filter: { key: "a" } }).totals.range.calls).toBe(2);
  });
});

describe("the year and the live view", () => {
  test("53 weeks from a Monday; streaks; badges' numbers", () => {
    const start = yearStart(NOW, TZ);
    expect(new Date(start + 12 * 3_600_000).getUTCDay()).toBe(1);
    const calls = [mk(t(12, 1, 2)), mk(t(12, 2, 6)), mk(t(12, 3, 12)), mk(t(12, 4, 12), { input: 2_000_000, callerKeyId: "k" }), mk(t(11, 28, 12))];
    const y = year(calls, NOW, TZ);
    expect(y.days[0]).toBe(dayKey(start, TZ));
    expect(y.days.at(-1)).toBe("2026-12-04");
    expect(y.days.length).toBeGreaterThan(52 * 7);
    expect(y.stats).toMatchObject({ activeDays: 5, streak: 4, current: 4, night: 1, early: 1, keys: 1, weekendDays: 1, maxCall: 2_000_010 });
    expect(y.stats.busiest?.day).toBe("2026-12-04");
  });

  test("today's totals, the last hour by the minute, the burn rate", () => {
    const now = NOW + 45_000; // 45s into the minute: the last point
    const calls = [mk(new Date(now - 30_000), { input: 600 }), mk(new Date(now - 3 * 60_000)), mk(new Date(now - 2 * 3_600_000))];
    const l = live(calls, now, TZ);
    expect(l.today.calls).toBe(3);
    expect(l.minutes.tokens).toHaveLength(60);
    expect(l.minutes.tokens[59]).toBe(610);
    expect(l.perMinute).toBe(Math.round((610 + 110) / 5));
    expect(l.recent[0].input).toBe(600);
    expect(new Set(l.recent.map((c) => c.id)).size).toBe(3);
  });
});

describe("sources", () => {
  test("novadesk usage --csv rows", () => {
    const csv = [
      "time,agent,requested_model,provider,model,input_tokens,output_tokens,cache_write_tokens,cache_read_tokens,reasoning_tokens,cost_usd,status,error,provider_key_id,provider_key_name,provider_account,error_message,rejected,caller_key_id,caller_key_name,handed_on",
      '2026-12-03T22:53:43Z,cursor,,cursor,grok,82167,918,0,19200,0,0.179442,200,false,,,a@b.c,"bad, ""quoted""\nline",false,ck1,team-a,false',
      "2026-12-03T22:54:43Z,cursor,,cursor,grok,1,1,0,0,0,,500,true,,,,,false,,,true",
      "2026-12-03T22:55:43Z,cursor,,cursor,grok,1,1,0,0,0,,403,true,,,,,true,,,false",
    ].join("\n");
    const rows = parseCSVObjects(csv);
    expect(rows[0].error_message).toBe('bad, "quoted"\nline');
    const calls = rows.map(callFromCSV).filter(Boolean) as Call[];
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ callerKeyId: "ck1", callerKeyName: "team-a", account: "a@b.c", input: 82167, cacheRead: 19200, cost: 0.179442 });
    expect(calls[1]).toMatchObject({ cost: null, failed: true, handedOn: true });
  });

  test("usage.jsonl records", () => {
    const c = callFromRecord({ t: "2026-12-03T16:12:17Z", provider: "p", host: "api.x as me@x.com", model: "m", in: 5, out: 6, cache_read: 7, cache_write: 8, status: 200, callerKeyId: "k", cost: 0.5 })!;
    expect(c).toMatchObject({ account: "me@x.com", callerKeyId: "k", cacheRead: 7, cacheWrite: 8, cost: 0.5 });
    expect(callFromRecord({ t: "x" })).toBeNull();
    expect(callFromRecord({ t: "2026-12-03T16:12:17Z", rejected: true })).toBeNull();
  });

  test("csv keeps empty trailing fields", () => {
    expect(parseCSV("a,b,\n1,,3\n")).toEqual([["a", "b", ""], ["1", "", "3"]]);
  });
});
