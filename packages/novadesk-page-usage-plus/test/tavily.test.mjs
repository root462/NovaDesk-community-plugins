import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTavilyUsage } from "../lib/tavily.mjs";

test("key 自己有上限：用 key 的 usage/limit", () => {
  const q = parseTavilyUsage({ key: { usage: 12, limit: 1000 }, account: { current_plan: "Dev" } });
  assert.equal(q.known, true);
  assert.equal(q.used, 12);
  assert.equal(q.limit, 1000);
  assert.equal(q.of, "key");
  assert.equal(q.plan, "Dev");
  assert.equal(q.usedUp, false);
});

test("key 无上限时用账号套餐", () => {
  const q = parseTavilyUsage({
    key: { usage: 3, limit: null },
    account: { plan_limit: 1000, plan_usage: 40, current_plan: "Researcher" },
  });
  assert.equal(q.known, true);
  assert.equal(q.of, "plan");
  assert.equal(q.used, 40);
  assert.equal(q.limit, 1000);
  assert.equal(q.plan, "Researcher");
});

test("套餐不限量", () => {
  const q = parseTavilyUsage({ key: { usage: 7, limit: null }, account: { plan_limit: null } });
  assert.equal(q.known, true);
  assert.equal(q.unlimited, true);
  assert.equal(q.used, 7);
});

test("用尽判定：key 到顶即用尽，套餐可走 paygo", () => {
  const key = parseTavilyUsage({ key: { usage: 1000, limit: 1000 } });
  assert.equal(key.usedUp, true);
  const planNoPaygo = parseTavilyUsage({
    key: { usage: 9, limit: null },
    account: { plan_limit: 1000, plan_usage: 1000, paygo_limit: 0, paygo_usage: 0 },
  });
  assert.equal(planNoPaygo.usedUp, true);
  const planPaygo = parseTavilyUsage({
    key: { usage: 9, limit: null },
    account: { plan_limit: 1000, plan_usage: 1000, paygo_limit: 50, paygo_usage: 10 },
  });
  assert.equal(planPaygo.paygoLeft, 40); // 50 额度 − 10 已用
  assert.equal(planPaygo.usedUp, false);
});

test("读不到就是 unknown，绝不当 0", () => {
  assert.equal(parseTavilyUsage(null).known, false);
  assert.equal(parseTavilyUsage({}).known, false);
  assert.equal(parseTavilyUsage({ key: { usage: 1 } }).known, false, "没有 limit");
});
