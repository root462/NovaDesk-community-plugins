import { describe, expect, test } from "vitest";
import { aggregate } from "../src/aggregate";
import { resolveDisplay } from "../src/settings";
import { call, type Call } from "../src/source";
import { fmtOf } from "../src/shared/format";
import type { Usage } from "../src/shared/types";
import { at } from "../src/shared/zone";
import { words } from "../web/src/lib/i18n";
import { cumulative, delta, deltaText, filterRows, insights, monthForecast, prevName, rangeName, shareItems, topSeries, trendModel } from "../web/src/lib/model";
import type { RangeSpec } from "../src/shared/types";
import { printout } from "../web/src/print/data";
import { code } from "../web/src/print/more";
import { badges, duration, forScale, health, leaderboard, nice, persona, swing } from "../web/src/lib/fun";
import { year } from "../src/fun";
import { budgetAlerts, expiryAlerts, facts, savings, shifts, upstreamAlerts } from "../web/src/lib/tools";

const TZ = "Asia/Tokyo";
const NOW = at(2026, 12, 4, TZ, 23);
const t = (m: number, d: number, h = 12) => new Date(at(2026, m, d, TZ, h));
const mk = (when: Date, extra: Partial<Call> = {}) => call({ t: when, agent: "claude", provider: "anthropic", model: "claude-x", input: 100, output: 10, cacheRead: 1000, cost: 0.01, ...extra });

function usage(calls: Call[], range: RangeSpec = { preset: "30d" }): Usage {
  const a = aggregate(calls, { now: NOW, timeZone: TZ, range });
  return { ...a, source: { kind: "cli", detail: "" }, display: resolveDisplay({ timeZone: TZ }, {}, "cli"), version: "t" } as Usage;
}

const en = words("en");
const zh = words("zh");

describe("comparisons and forecast", () => {
  test("delta", () => {
    expect(delta(0, 0)).toBeNull();
    expect(delta(5, 0)!.kind).toBe("new");
    expect(deltaText(delta(150, 100), en)).toBe("↑ 50%");
    expect(deltaText(delta(50, 100), zh)).toBe("↓ 50%");
    expect(deltaText(delta(100, 100), zh)).toBe("持平");
    expect(deltaText(delta(2000, 100), en)).toBe("↑ 19×");
  });

  test("the month at the pace so far", () => {
    const u = usage([mk(t(12, 1)), mk(t(12, 3))]);
    const f = monthForecast(u, "total");
    expect(f.sofar).toBe(2 * 1110);
    const frac = (NOW - at(2026, 12, 1, TZ)) / (31 * 86_400_000);
    expect(f.value).toBeCloseTo(2220 / frac, 6);
  });
});

describe("trend models over the picked range", () => {
  const calls: Call[] = [];
  for (let d = 1; d <= 30; d += 1) calls.push(mk(t(11, d), { callerKeyId: d % 2 ? "k1" : "k2", model: d % 3 ? "a" : "b" }));
  for (let d = 1; d <= 4; d += 1) calls.push(mk(t(12, d, 9), { callerKeyId: "k1" }));

  test("every preset and split has a point per bucket", () => {
    for (const preset of ["today", "yesterday", "7d", "30d", "90d", "month", "lastMonth", "all"] as const) {
      const u = usage(calls, { preset });
      for (const by of ["total", "parts", "key", "model", "upstream", "agent"] as const) {
        for (const cum of [false, true]) {
          const m = trendModel(u, { by, metric: "total", w: zh, cumulative: cum, budget: { tokens: 5000 } });
          expect(m.labels, `${preset} ${by}`).toHaveLength(u.range.buckets.length);
          for (const s of m.series) expect(s.values, `${preset} ${by} ${s.id}`).toHaveLength(u.range.buckets.length);
        }
      }
    }
  });

  test("the total, the span before it dashed, and a 7-day average over days", () => {
    const u = usage(calls, { preset: "30d" });
    const m = trendModel(u, { by: "total", metric: "calls", w: en });
    expect(m.series.map((s) => s.id)).toEqual(["total", "prev", "avg7"]);
    expect(m.series[0].total).toBe(30); // Nov 5 – Dec 4
    expect(m.series[1].dashed).toBe(true);
    expect(rangeName(u, en)).toBe("Last 30 days");
    expect(prevName(u, zh)).toContain("较上一期");
  });

  test("token parts stack to the total", () => {
    const u = usage(calls, { preset: "30d" });
    const parts = trendModel(u, { by: "parts", metric: "total", w: en });
    const total = trendModel(u, { by: "total", metric: "total", w: en });
    expect(parts.stacked).toBe(true);
    expect(parts.series.map((s) => s.id).sort()).toEqual(["cacheRead", "input", "output"]);
    const at = (i: number) => parts.series.reduce((a, s) => a + (s.values[i] || 0), 0);
    for (let i = 0; i < 30; i += 1) expect(at(i)).toBe(total.series[0].values[i]);
    expect(trendModel(u, { by: "parts", metric: "io", w: en }).series.map((s) => s.id).sort()).toEqual(["input", "output"]);
    expect(trendModel(u, { by: "parts", metric: "calls", w: en }).stacked).toBe(false);
  });

  test("this month, cumulative: last month, forecast, budget", () => {
    const u = usage(calls, { preset: "month" });
    const m = trendModel(u, { by: "total", metric: "total", w: en, cumulative: true, budget: { tokens: 5000 } });
    expect(m.series.map((s) => s.id)).toEqual(["total", "prev"]);
    expect(m.series[0].values).toEqual([1110, 2220, 3330, 4440]);
    expect(m.guides[0].value).toBe(5000);
    // the forecast needs days left in the range: this month's range ends today
    expect(monthForecast(u, "total").sofar).toBe(4440);
  });

  test("today by the hour, now marked; cumulative stops at now", () => {
    const u = usage(calls, { preset: "today" });
    const m = trendModel(u, { by: "total", metric: "calls", w: en, cumulative: true });
    expect(m.labels[9]).toBe("09:00–09:59");
    expect(m.series[0].values[9]).toBe(1);
    expect(m.series[0].values[23]).toBe(1);
  });

  test("top series and the rest", () => {
    const u = usage(calls, { preset: "30d" });
    const top1 = topSeries(u, u.range.by.key, "key", "calls", 1, en);
    expect(top1).toHaveLength(2);
    expect(top1[1].id).toBe("__other");
    expect(cumulative([1, 2, null, 3], 2)).toEqual([1, 3, 3, null]);
  });
});

describe("share, insights, filter", () => {
  const u = usage([
    mk(t(12, 4), { callerKeyId: "k1", callerKeyName: "alpha", input: 900, cacheRead: 5000 }),
    mk(t(12, 4), { callerKeyId: "k2", callerKeyName: "beta" }),
    mk(t(12, 2), { callerKeyId: "k2", callerKeyName: "beta", failed: true }),
  ]);
  const f = fmtOf({ chineseUnits: false, currency: "usd", rate: 1 });

  test("share over the range", () => {
    expect(shareItems(u, "key", "total", en).map((i) => i.name)).toEqual(["alpha", "beta"]);
  });

  test("insights", () => {
    const by = Object.fromEntries(insights(u, "total", f, en).map((i) => [i.id, i]));
    expect(by.topKey.value).toBe("alpha");
    expect(by.errors.value).toBe("33.3%");
    expect(by.peak.value).toBe("12:00–12:59");
    expect(by.busiest.value).toBe("2026-12-04");
    // cache hit: of every prompt token, the ones read from the cache
    expect(by.cache.value).toBe(`${((7000 / (7000 + 1100)) * 100).toFixed(1)}%`);
  });

  test("the printout: keys, models, totals and a serial", () => {
    const p = printout(u, en);
    expect(p.lines.map((l) => l.name)).toEqual(["alpha", "beta"]);
    expect(p.lines[1].calls).toBe(2);
    expect(p.lines[0].children[0].name).toBe("claude-x");
    expect(p.tokens).toBe(5910 + 1110 * 2);
    expect(p.models[0]).toMatchObject({ name: "claude-x", share: 1 });
    expect(p.number).toMatch(/^\d{8}$/);
    expect(p.period).toBe("2026-11-05 ~ 2026-12-04");
    expect(p.series.length).toBe(30);
  });

  test("filter keeps a parent whose child matches", () => {
    const rows = filterRows(u.dimensions.key, "claude");
    expect(rows.length).toBe(2);
    expect(rows[0].forcedOpen).toBe(true);
    expect(filterRows(u.dimensions.key, "zzz")).toHaveLength(0);
  });
});

describe("the fun parts", () => {
  const f = fmtOf({ chineseUnits: false, currency: "usd", rate: 1 });

  test("badges from the year: earned, or how far along", () => {
    const days = [1, 2, 3, 4].map((d) => mk(t(12, d, 3), { input: 400_000, callerKeyId: `k${d}` }));
    const b = Object.fromEntries(badges(year(days, NOW, TZ).stats, en, f).map((x) => [x.id, x]));
    expect(b.m1.got).toBe(true); // 4 × 401,110
    expect(b.m100.got).toBe(false);
    expect(b.team.got).toBe(true);
    expect(b.week.progress).toBeCloseTo(4 / 7);
    expect(b.owl.now).toBe("4");
    expect(b.owl.goal).toBe("10");
    expect(b.spender.desc).toContain("$100.00");
  });

  test("for scale: books, time and coffee; nothing that rounds to nothing", () => {
    const tot = { calls: 10, errors: 0, input: 0, output: 120_000, cacheRead: 1_640_000, cacheWrite: 0, reasoning: 0, cost: 25, unpriced: 0 };
    const lines = forScale(tot, f, en);
    expect(lines.find((x) => x.id === "threeBody")?.text).toBe("≈ 2 × The Three-Body Problem trilogy");
    expect(lines.find((x) => x.id === "coffee")?.text).toBe("≈ 5 cups of coffee");
    expect(forScale({ ...tot, cost: 0 }, f, en).some((x) => x.id === "coffee")).toBe(false);
    expect(nice(1234.5)).toBe("1,235");
    expect(nice(0.1234)).toBe("0.12");
    expect(duration(90, zh)).toBe("1.5 小时");
    expect(duration(3 * 525_600, en)).toBe("3 years");
  });

  test("persona and swing", () => {
    expect(persona(usage([mk(t(12, 4))]))).toBe("newbie");
    const owls = Array.from({ length: 30 }, (_, i) => mk(t(12, 4, i % 3), { input: 100_000 }));
    expect(persona(usage(owls, { preset: "7d" }))).toBe("owl");
    expect(swing([{ tokens: 10 }, { tokens: 10 }, { tokens: 10 }] as never)).toBe(0);
    expect(swing([{ tokens: 1 }] as never)).toBeNull();
  });

  test("the health check-up flags what is off and scores the rest", () => {
    const calls = Array.from({ length: 20 }, (_, i) => mk(t(12, 4, 12), { failed: i < 4 }));
    const h = health(usage(calls, { preset: "today" }), f, en);
    const by = Object.fromEntries(h.items.map((i) => [i.id, i]));
    expect(by.error.flag).toBe("high");
    expect(by.error.value).toBe("20%");
    expect(by.cache.flag).toBe("ok");
    expect(h.score).toBeGreaterThan(0);
    expect(h.score).toBeLessThan(100);
    expect(h.advice).toContain(en.adv_error);
  });

  test("a narrowed printout says what it is narrowed to; awards and days", () => {
    const calls = [mk(t(12, 4), { callerKeyId: "k1", callerKeyName: "alpha" }), mk(t(12, 3), { callerKeyId: "k2", callerKeyName: "beta", input: 9000 })];
    const all = printout(usage(calls, { preset: "7d" }), en);
    expect(all.only).toBe("");
    expect(all.daily).toHaveLength(7);
    expect(all.mentions.map((m) => m.title)).toEqual([en.aw_cache, en.aw_calls, en.aw_thrift, en.aw_model]);
    const a = aggregate(calls, { now: NOW, timeZone: TZ, range: { preset: "7d" }, filter: { key: "k1" } });
    const one = printout({ ...usage(calls), ...a } as Usage, en, f, "alpha");
    expect(one.only).toBe("alpha");
    expect(one.lines.map((l) => l.name)).toEqual(["alpha"]);
    expect(code("claude-opus-5")).toBe("CO5");
    expect(code("deepseek-v4")).toBe("DV4");
    expect(code("gpt-6.1")).toBe("G61");
  });

  test("the key leaderboard: ranked, shares, and moves against the span before", () => {
    const calls = [
      // this week: beta ahead of alpha; gamma is new
      mk(t(12, 3), { callerKeyId: "a", callerKeyName: "alpha", input: 1000 }),
      mk(t(12, 3), { callerKeyId: "b", callerKeyName: "beta", input: 5000, model: "m2" }),
      mk(t(12, 4), { callerKeyId: "b", callerKeyName: "beta", input: 5000 }),
      mk(t(12, 4), { callerKeyId: "c", callerKeyName: "gamma", input: 10 }),
      // the week before: alpha ahead of beta
      mk(t(11, 25), { callerKeyId: "a", callerKeyName: "alpha", input: 9000 }),
      mk(t(11, 25), { callerKeyId: "b", callerKeyName: "beta", input: 100 }),
    ];
    const b = leaderboard(usage(calls, { preset: "7d" }), "total");
    expect(b.map((s) => s.row.id)).toEqual(["b", "a", "c"]);
    expect(b[0]).toMatchObject({ rank: 1, prevRank: 2, models: 2, lead: 1 });
    expect(b[1]).toMatchObject({ rank: 2, prevRank: 1 });
    expect(b[2].prevRank).toBeNull();
    expect(b.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1);
    expect(b[0].series).toHaveLength(7);
    expect(leaderboard(usage(calls, { preset: "7d" }), "calls").map((s) => s.row.id)[0]).toBe("b");
    // by errors: every key with calls, the failing ones first
    const failing = [...calls, mk(t(12, 4), { callerKeyId: "c", callerKeyName: "gamma", failed: true }), mk(t(12, 4), { callerKeyId: "c", callerKeyName: "gamma", failed: true })];
    const e = leaderboard(usage(failing, { preset: "7d" }), "errors");
    expect(e.map((s) => [s.row.id, s.value])).toEqual([["c", 2], ["b", 0], ["a", 0]]);
    expect(e[0].share).toBe(1);
  });

  test("a single day's insights say how late it went, not its busiest hour twice", () => {
    const u1 = usage([mk(t(12, 4, 9)), mk(t(12, 4, 2))], { preset: "today" });
    const ids = insights(u1, "total", f, en).map((i) => i.id);
    expect(ids).toContain("latest");
    expect(ids).not.toContain("peak");
  });
});

describe("the practical tools", () => {
  const f = fmtOf({ chineseUnits: false, currency: "usd", rate: 1 });

  test("budget alerts: over, near, and on pace to go over", () => {
    const calls = [
      mk(t(12, 2), { callerKeyId: "over", callerKeyName: "over", cost: 60 }),
      mk(t(12, 2), { callerKeyId: "near", callerKeyName: "near", cost: 42 }),
      mk(t(12, 2), { callerKeyId: "pace", callerKeyName: "pace", cost: 20 }),
      mk(t(12, 2), { callerKeyId: "fine", callerKeyName: "fine", cost: 1 }),
    ];
    const u = usage(calls, { preset: "month" });
    const a = budgetAlerts(u, { keyBudgets: { over: { cost: 50 }, near: { cost: 50 }, pace: { cost: 50 }, fine: { cost: 50 } } }, en);
    expect(a.map((x) => [x.id, x.level])).toEqual([
      ["budget:over", "bad"],
      ["budget:near", "warn"],
      ["budget:pace", "warn"], // 40% by the 4th 23:00 of 31 days: ~5× by the end
    ]);
    expect(a[0].text).toBe("over is over its monthly budget: 120% used");
  });

  test("expiry alerts: gone first, then the nearest, none beyond a week", () => {
    const calls = [mk(t(12, 4), { callerKeyId: "a", callerKeyName: "alpha" }), mk(t(12, 4), { callerKeyId: "b", callerKeyName: "beta" })];
    const u = usage(calls, { preset: "today" });
    const a = expiryAlerts(u, { keyExpiry: { a: "2026-12-06", b: "2026-12-01", c: "2026-12-04", far: "2027-01-30" } }, en);
    expect(a.map((x) => [x.id, x.level])).toEqual([
      ["expiry:b", "bad"],
      ["expiry:c", "warn"],
      ["expiry:a", "warn"],
    ]);
    expect(a[1].text).toBe("c expires today (2026-12-04)");
    expect(a[2].text).toBe("alpha expires in 2 days (2026-12-06)");
  });

  test("the leaderboard leaves out calls without a key unless asked", () => {
    const calls = [mk(t(12, 4), { callerKeyId: "a", callerKeyName: "alpha" }), mk(t(12, 4), { input: 99_000 })];
    const u = usage(calls, { preset: "today" });
    expect(leaderboard(u, "total").map((s) => s.row.id)).toEqual(["a"]);
    expect(leaderboard(u, "total")[0].share).toBe(1);
    expect(leaderboard(u, "total", true).map((s) => s.row.id)).toEqual(["none", "a"]);
  });

  test("an upstream failing a fifth of today's calls", () => {
    const calls = Array.from({ length: 10 }, (_, i) => mk(t(12, 4, 10), { account: "bad@x", failed: i < 3 }));
    const a = upstreamAlerts(usage(calls, { preset: "today" }), en);
    expect(a).toHaveLength(1);
    expect(a[0].text).toBe("bad@x failed 30% of today's calls (3 of 10)");
  });

  test("ways to save: a dear model with a cheap one in use, and a cold cache", () => {
    const calls = [
      // alpha pays $10 / 1M on "dear", beta $1 / 1M on "cheap"
      ...Array.from({ length: 5 }, () => mk(t(12, 4), { callerKeyId: "a", callerKeyName: "alpha", model: "dear", input: 100_000, output: 0, cacheRead: 0, cost: 1 })),
      ...Array.from({ length: 5 }, () => mk(t(12, 4), { callerKeyId: "b", callerKeyName: "beta", model: "cheap", input: 0, output: 0, cacheRead: 100_000, cost: 0.1 })),
    ];
    const list = savings(usage(calls, { preset: "today" }), f, en);
    const model = list.find((x) => x.id.startsWith("model:a"));
    expect(model?.save).toBeCloseTo(4.5);
    expect(model?.text).toContain("on cheap ($1.00 / 1M)");
    expect(list.some((x) => x.id === "cache:a")).toBe(true); // alpha's prompt is all fresh
    expect(list.some((x) => x.id === "cache:b")).toBe(false);
    expect(list[0].save).toBeGreaterThanOrEqual(list[list.length - 1].save);
  });

  test("two spans side by side: facts and the biggest moves", () => {
    const calls = [mk(t(12, 4), { callerKeyId: "a" }), mk(t(12, 3), { callerKeyId: "b", input: 5000 }), mk(t(12, 3), { callerKeyId: "a", failed: true })];
    const today = usage(calls, { preset: "today" });
    const fa = facts(today.totals.range);
    expect(fa).toMatchObject({ calls: 1, tokens: 1110, errorRate: 0, perCall: 1110 });
    const m = shifts(today.dimensions.key, today.dimensions.key, "total", en, "prev");
    expect(m.map((x) => x.id)).toEqual(["b", "a"]);
    expect(m[0]).toMatchObject({ a: 0, b: 6010, diff: -6010 });
  });
});
