import assert from "node:assert/strict";
import test from "node:test";
import { buildBalanceTrend } from "../lib/balance-trends.mjs";
import { balanceHistoryTarget, buildBalances } from "../lib/balances.mjs";

const now = new Date(2026, 11, 11, 14);
const at = (day, hour) => new Date(2026, 11, day, hour).toISOString();
const key = (day) => "2026-12-" + String(day).padStart(2, "0");
const cash = (day, hour, amount) => ({ at: at(day, hour), amount });
const share = (day, hour, left, startDay, endDay) => ({
  at: at(day, hour), left, start: at(startDay, 0), resetsAt: at(endDay, 0),
});
const amountTarget = { mode: "amount", base: "http://127.0.0.1:3425", user: "work", quota: { provider: "relay", kind: "balance", balance: "¥92.00" } };
const expectDay = (line, day) => line.days.find((point) => point.date === key(day));

test("attributes only same-day cash drops and keeps refill, gap, zero and open-day readings distinct", async () => {
  const result = await buildBalanceTrend({
    dir: "/fake/novadesk", now, target: amountTarget,
    fetchImpl: () => assert.fail("the native cash file supplies this account"),
    readFileImpl: async (path) => {
      assert.match(path, /fake[/\\]novadesk[/\\]balance-history\.json$/);
      return JSON.stringify({
        "relay|work": [
          cash(6, 23, 125), cash(7, 8, 120), cash(7, 10, 110), cash(7, 13, 160), cash(7, 22, 145),
          cash(9, 21, 95), cash(10, 10, 95), cash(10, 22, 95), cash(11, 10, 92), cash(11, 20, 2),
        ],
        "relay|other": [cash(8, 9, 999)],
      });
    },
  });
  assert.equal(result.status, "available");
  assert.equal(result.series.length, 1);
  const [line] = result.series;
  assert.equal(line.unit, "¥");
  assert.equal(line.days.length, 30);
  assert.deepEqual(expectDay(line, 7), {
    date: key(7), at: at(7, 22), firstValue: 120, value: 145, change: 20, spend: 25, reset: false, event: "rise",
  });
  assert.deepEqual(expectDay(line, 8), {
    date: key(8), at: null, firstValue: null, value: null, change: null, spend: null, reset: false, event: null,
  });
  assert.deepEqual([expectDay(line, 9).change, expectDay(line, 9).spend], [null, null]);
  assert.deepEqual([expectDay(line, 10).change, expectDay(line, 10).spend], [0, 0]);
  assert.deepEqual([expectDay(line, 11).value, expectDay(line, 11).change, expectDay(line, 11).spend], [92, -3, null]);
});

test("reads separate currency keys and accepts only an exact kept-card fallback", async () => {
  const calls = [];
  const result = await buildBalanceTrend({
    target: { ...amountTarget, quota: { ...amountTarget.quota, balance: "$5.00 · ¥92.00" } }, now,
    readFileImpl: async () => JSON.stringify({
      "relay|work|¥": [cash(9, 10, 99), cash(9, 20, 92)],
      "relay|work": [cash(9, 20, 999)], // unsuffixed legacy points lack a currency
    }),
    fetchImpl: async (url, options) => {
      calls.push(url.pathname);
      assert.equal(options.redirect, "error");
      return Response.json({ data: [
        { provider: "relay", kind: "balance", user: "", balanceTrend: { currency: "$", points: [cash(9, 20, 1000)] } },
        { provider: "relay", kind: "balance", user: "Work", from: "Remote", balanceTrend: { currency: "$", points: [cash(9, 20, 1001)] } },
        { provider: "relay", kind: "balance", user: "Work", balanceTrend: { currency: "$", points: [cash(9, 20, 5)] } },
      ] });
    },
  });
  assert.deepEqual(calls, ["/v1/novadesk/quotas/cards"]);
  assert.deepEqual(result.series.map((line) => [line.unit, expectDay(line, 9).value]), [["$", 5], ["¥", 92]]);
});

test("requests the selected quota identity and preserves window resets and historical gaps", async () => {
  const result = await buildBalanceTrend({
    now, target: {
      mode: "percent", base: "http://127.0.0.1:3425", user: "owner+b@example.invalid",
      quota: { provider: "demo", kind: "subscription", windows: [{ name: "5h" }, { name: "Weekly" }, { name: "Credits", balance: 8 }] },
    },
    readFileImpl: () => assert.fail("subscriptions use the read-only quota endpoint"),
    fetchImpl: async (url) => {
      assert.equal(url.pathname, "/v1/novadesk/quotas/history");
      assert.equal(url.searchParams.get("days"), "32");
      assert.equal(url.searchParams.get("provider"), "demo");
      assert.equal(url.searchParams.get("user"), "owner+b@example.invalid");
      return Response.json({ data: [
        { provider: "demo", user: "owner+a@example.invalid", lines: [{ name: "Weekly", points: [share(11, 12, 33, 8, 15)] }] },
        { provider: "demo", user: "OWNER+B@example.invalid", lines: [
          { name: "5h", points: [{ at: at(11, 8), left: 82 }] },
          { name: "Weekly", points: [share(7, 23, 25, 1, 8), share(8, 8, 100, 8, 15), share(8, 21, 80, 8, 15), share(10, 21, 40, 8, 15)] },
          { name: "Credits", points: [share(11, 12, 10, 8, 15)] },
        ] },
      ] });
    },
  });
  assert.deepEqual(result.series.map((line) => line.name), ["Weekly", "5h"]);
  const day = expectDay(result.series[0], 8);
  assert.deepEqual([day.reset, day.event, day.value, day.spend, day.change], [true, "reset", 80, 20, null]);
  assert.equal(expectDay(result.series[0], 10).change, null);
  assert.equal(expectDay(result.series[0], 11).value, null);
});

test("preserves the readings on both sides of a compressed gap and distinguishes a reset from a rise", async () => {
  const result = await buildBalanceTrend({
    now, target: { mode: "percent", base: "http://127.0.0.1:3425", user: "work", quota: { provider: "demo" } },
    fetchImpl: async () => Response.json({ data: [{ provider: "demo", user: "work", lines: [
      { name: "Weekly", points: [
        share(6, 22, 8, 3, 10),
        share(9, 8, 8, 3, 10), share(9, 22, 6, 3, 10),
        share(10, 8, 100, 10, 17), share(10, 22, 93, 10, 17),
        share(11, 8, 93, 10, 17), share(11, 9, 80, 10, 17), share(11, 12, 84, 10, 17),
      ] },
      { name: "Daily", points: [
        share(10, 8, 20, 10, 11), share(10, 10, 70, 10, 11), share(10, 12, 65, 10, 11),
        { at: at(11, 8), left: 70 },
      ] },
    ] }] }),
  });
  const [weekly, daily] = result.series;
  assert.equal(expectDay(weekly, 7).value, null);
  assert.equal(expectDay(weekly, 8).spend, null);
  assert.deepEqual([expectDay(weekly, 6).value, expectDay(weekly, 9).firstValue, expectDay(weekly, 9).value], [8, 8, 6]);
  assert.equal(expectDay(weekly, 9).change, null);
  assert.deepEqual([expectDay(weekly, 10).event, expectDay(weekly, 10).spend, expectDay(weekly, 10).change], ["reset", 7, null]);
  assert.deepEqual([expectDay(weekly, 11).event, expectDay(weekly, 11).spend, expectDay(weekly, 11).change], ["rise", 13, -9]);
  assert.deepEqual([expectDay(daily, 10).event, expectDay(daily, 10).spend], ["rise", 5]);
  assert.equal(expectDay(daily, 11).event, "cycle");
});

test("history targets do not use ambiguous labels or equate an unnamed balance with a particular key", async () => {
  const snapshot = await buildBalances({
    dir: "/fake/novadesk",
    fetchImpl: async (url) => Response.json({ data: url.pathname.endsWith("/accounts") ? [
      { provider: "relay", kind: "key", id: "one", label: "Same" },
      { provider: "relay", kind: "key", id: "two", label: "Same" },
    ] : [
      { provider: "relay", kind: "plan", user: "Same", windows: [{ name: "Weekly", used: 15 }] },
      { provider: "relay", kind: "balance", balance: "$2.00" },
      { provider: "relay", kind: "balance", user: "one", from: "Remote", balance: "$4.00" },
    ] }),
  });
  const [provider] = snapshot.items.filter((item) => item.trendId);
  assert.equal(snapshot.items.filter((item) => item.trendId).length, 1);
  assert.equal(provider.trendScope, "provider");
  assert.equal(provider.accountId, "");
  assert.equal(balanceHistoryTarget(snapshot, provider.trendId).user, "");
  assert.equal(balanceHistoryTarget(snapshot, "unknown"), undefined);
  assert.doesNotMatch(JSON.stringify(snapshot), /127\.0\.0\.1|historyTargets/);
});
