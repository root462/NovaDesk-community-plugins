import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ledger, sourceOf } from "../history.mjs";
import { summarize } from "../board.mjs";
import { defaults, initialize, writeJSON } from "../storage.mjs";
import { Runner } from "../runner.mjs";

const at = s => Date.parse(`${s}+08:00`);
const log = (time, message, account = "cn:a") => ({ at: new Date(at(time)).toISOString(), account, message });

test("every package row is a grant: when it was made, how much, what's left", () => {
  const got = summarize([
    { PackageName: "国内运营裂变包", CapacitySize: 100, CapacityRemain: 100, CreateTime: at("2026-11-07T00:01:59"), CycleEndTime: "2026-11-27 00:01:59" },
    { PackageName: "国内运营裂变包", CapacitySize: 10, CapacityRemain: 0, CreateTime: at("2026-11-06T21:01:18"), CycleEndTime: "2026-11-26 21:01:18" },
    { PackageName: "国内运营裂变包", CapacitySize: 100, CapacityRemain: 0, CreateTime: at("2026-09-01T00:00:00"), CycleEndTime: "2026-09-21 00:00:00" }
  ], at("2026-11-07T20:00:00"));
  assert.deepEqual(got.grants.map(g => [g.credit, g.left]), [[100, 100], [10, 0]], "newest first, a month back");
  assert.equal(got.balance, 100);
});

test("a grant is named by the run-log line that gave its amount, else NovaDesk's check-in", () => {
  const logs = [
    log("2026-11-06T21:01:10", "猫猫归来：已领取 10 积分"),
    log("2026-11-07T09:07:20", "体验「资料库」：已领奖，100 积分 / 5 能量"),
    log("2026-11-07T09:07:40", "猫猫归来：已领取 7 积分")
  ];
  const grant = (time, credit) => ({ at: at(time), credit });
  assert.equal(sourceOf(grant("2026-11-06T21:01:18", 10), logs), "猫猫旅行");
  assert.equal(sourceOf(grant("2026-11-07T09:07:15", 100), logs), "成长任务", "the amount picks the line, not only the time");
  assert.equal(sourceOf(grant("2026-11-07T09:07:41", 7), logs), "猫猫旅行");
  assert.equal(sourceOf(grant("2026-11-07T13:06:38", 5), logs), "", "nothing near: unnamed");
  // A draw's prize is written minutes later; its start time is the draw's.
  const draw = [log("2026-11-07T09:00:29", "成长抽奖 1/1：{\"prize_name\":\"100 积分\"}")];
  assert.equal(sourceOf({ at: at("2026-11-07T09:07:15"), start: at("2026-11-07T09:00:29"), credit: 100 }, draw), "成长抽奖");
  const checkin = { at: at("2026-11-07T00:01:50"), credit: 100 };
  assert.equal(sourceOf(grant("2026-11-07T00:01:59", 100), [], checkin), "每日签到");
  assert.equal(sourceOf(grant("2026-11-07T00:01:59", 50), [], checkin), "", "a different credit amount is not the check-in");
  assert.equal(sourceOf(grant("2026-11-05T00:07:07", 100), []), "", "time and amount alone do not establish a check-in");
  const week = ledger({ grants: [{ ...grant("2026-11-07T09:07:15", 100), name: "国内运营裂变包", left: 100 }, { ...grant("2026-11-06T21:01:18", 10), name: "国内运营裂变包", left: 0 }, { ...grant("2026-10-20T09:00:00", 50), name: "x", left: 0 }] },
    { credit: 36.5 }, logs, 0, at("2026-11-07T20:00:00"));
  assert.deepEqual([week.gained, week.used, week.sources, week.entries.map(e => e.source)], [110, 36.5, [["成长任务", 100], ["猫猫旅行", 10]], ["成长任务", "猫猫旅行"]]);
  // Both grants lack evidence, even if one looks like a late check-in.
  const late = ledger({ grants: [{ at: at("2026-11-04T09:00:00"), credit: 100, name: "x", left: 0 }, { at: at("2026-11-04T02:14:11"), credit: 100, name: "x", left: 0 }] }, {}, [], 0, at("2026-11-07T20:00:00"));
  assert.deepEqual(late.entries.map(e => e.source), ["来源未确认", "来源未确认"]);
});

test("the grant reason from a resource row takes precedence and other attributes stay private", () => {
  const now = at("2026-11-07T12:00:00"), made = at("2026-11-07T09:00:00");
  const row = { PackageName: "国内运营裂变包", CapacitySize: 100, CapacityRemain: 100, CreateTime: made };
  const balance = summarize([
    { ...row, AccountAttributes: [{ Key: "private", Value: "private-attribute" }, { Key: "grantReason", Value: " 官方活动发放 " }] },
    { ...row, CreateTime: made + 20_000, AccountAttributes: [{ Key: "grantReason", Value: {} }] },
    { ...row, CreateTime: made + 40_000, AccountAttributes: {} }
  ], now);
  const logs = [log("2026-11-07T09:00:00", "成长抽奖 1/1：纪念杯（实物奖，请到成长中心填写收件信息）"),
    log("2026-11-07T09:00:20", "成长抽奖未开放，已跳过"), log("2026-11-07T09:00:40", "已兑换连登 7d 档位")];
  const got = ledger(balance, {}, logs, 0, now);
  assert.deepEqual(got.entries.map(e => e.source), ["来源未确认", "来源未确认", "官方活动发放"]);
  assert.equal(ledger(balance, {}, [], { at: made, credit: 100 }, now).entries.at(-1).source, "官方活动发放", "upstream supersedes the NovaDesk record");
  assert.doesNotMatch(JSON.stringify({ balance, got }), /AccountAttributes|private-attribute/);
});

test("the board view carries each account's ledger, not its raw grants", t => {
  const dir = mkdtempSync(join(tmpdir(), "wb-plus-ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initialize(dir); mkdirSync(join(dir, "novadesk"));
  writeJSON(join(dir, "config.json"), { ...defaults, spread: 0, novadeskDir: join(dir, "novadesk") });
  const runner = new Runner(dir);
  runner.state.jobs.unshift({ id: "j", actions: ["travel"], accounts: ["cn:a"], status: "succeeded", logs: [log("2026-11-07T21:01:10", "猫猫归来：已领取 10 积分")] });
  const account = { id: "cn:a", key: "workbuddy#a", name: "示例个人账号", realm: "cn", errors: {}, usage: { credit: 3 }, balance: { balance: 10, size: 10, packages: [], grants: [{ at: Date.now() - 60_000, credit: 10, name: "国内运营裂变包", left: 10 }] } };
  const enterprise = { ...account, id: "cn:enterprise", key: "workbuddy#enterprise", name: "示例企业账号", enterprise: true,
    balance: { ...account.balance, balance: 600, size: 800, grants: [{ at: Date.now(), name: "积分包", credit: 30, grantReason: "Buddy 加油站签到" }] } };
  runner.board = { at: Date.now(), accounts: [account, enterprise] };
  const [row, team] = runner.boardView().accounts;
  assert.equal(row.balance.grants, undefined);
  assert.deepEqual([row.ledger.gained, row.ledger.used, row.ledger.entries.length], [10, 3, 1]);
  assert.equal(team.balance.grants, undefined);
  assert.equal(team.balance.balance, 600, "the allowance is still shown separately");
  assert.equal(team.ledger, undefined, "even an enterprise grant with a known reason never feeds personal receipts");
});

// WorkBuddy AI gives its daily activity reward as a reasonless Bonus Pack of 30 or 50.
test("a WorkBuddy AI Bonus Pack of 30 or 50 is its daily activity reward; elsewhere it stays unnamed", () => {
  const now = Date.parse("2026-11-08T12:00:00Z");
  const balance = { grants: [
    { at: now - 3600_000, credit: 30, name: "Bonus Pack", left: 30 },
    { at: now - 2 * 86400_000, credit: 50, name: "Bonus Pack", left: 50 },
    { at: now - 3 * 86400_000, credit: 250, name: "Bonus Pack", left: 0 }
  ] };
  const intl = ledger(balance, null, [], 0, now, 7, "intl");
  assert.deepEqual(intl.entries.map(e => e.source), ["每日活跃奖励", "每日活跃奖励", "来源未确认"]);
  assert.deepEqual(intl.sources, [["来源未确认", 250], ["每日活跃奖励", 80]]);
  assert.deepEqual(ledger(balance, null, [], 0, now).entries.map(e => e.source), ["来源未确认", "来源未确认", "来源未确认"]);
  balance.grants[0].grantReason = "活动发放";
  assert.deepEqual(ledger(balance, null, [], 0, now, 7, "intl").entries.map(e => [e.source, e.activityReward]),
    [["活动发放", true], ["每日活跃奖励", undefined], ["来源未确认", undefined]]);
});

test("international Bonus Pack sources do not override known categories or guess unknown rewards", () => {
  const now = at("2026-11-28T22:00:00"), made = at("2026-11-28T02:45:00");
  const cases = [
    [undefined, "每日活跃奖励", "active", undefined],
    ["活动发放", "活动发放", "campaign", true],
    ["官方活动发放", "官方活动发放", "campaign", undefined],
    ["成长抽奖", "成长抽奖", "other", undefined],
    ["未知礼包", "未知礼包", "other", undefined],
    ["Campaign gift", "Campaign gift", "active", true],
    ["每日活跃奖励", "每日活跃奖励", "active", undefined]
  ];
  for (const [reason, source, module, flag] of cases) {
    const balance = summarize([{ PackageName: "Bonus Pack", CapacitySize: 30, CapacityRemain: 24, CreateTime: made,
      ...(reason && { AccountAttributes: [{ Key: "grantReason", Value: reason }] }) }], now);
    const got = ledger(balance, { credit: 6 }, [], null, now, 7, "intl");
    assert.deepEqual(got.earned, { day: "2026-11-28", total: 30, modules: { [module]: 30 } }, reason || "no reason");
    assert.deepEqual([got.entries[0].source, got.entries[0].activityReward], [source, flag], reason || "no reason");
    assert.deepEqual([got.gained, got.used, got.sources, balance.balance], [30, 6, [[source, 30]], 24]);
  }

  const grant = { at: made, credit: 30, name: "Bonus Pack", left: 30 };
  const draw = [log("2026-11-28T02:45:30", "成长抽奖 1/1：30 积分", "intl:a")];
  for (const reason of [undefined, "Campaign gift"]) {
    const got = ledger({ grants: [{ ...grant, grantReason: reason }] }, {}, draw, null, now, 7, "intl");
    assert.equal(got.entries[0].source, reason || "成长抽奖");
    assert.equal(got.entries[0].activityReward, undefined, "a matching draw log rules out inferring a daily reward");
    assert.deepEqual(got.earned.modules, { other: 30 });
  }
});

test("China categorizes Buddy check-ins and only refines broad growth-plan grants with a matching log", () => {
  const now = at("2026-11-28T22:00:00");
  const packageRow = (time, credit, reason) => ({ PackageName: "示例积分包", CreateTime: at(time),
    CapacitySize: credit, CapacityRemain: credit, AccountAttributes: [{ Key: "grantReason", Value: reason }] });
  const balance = summarize([
    packageRow("2026-11-28T00:05:00", 100, "Buddy 加油站签到"),
    packageRow("2026-11-28T12:00:00", 7, "成长计划奖励"),
    packageRow("2026-11-28T13:00:00", 50, "成长计划奖励"),
    packageRow("2026-11-28T14:00:00", 30, "成长计划奖励"),
    packageRow("2026-11-28T15:00:00", 10, "官方活动发放")
  ], now);
  const logs = [
    log("2026-11-28T00:05:15", "体验「资料库」：已领奖，100 积分 / 5 能量"),
    log("2026-11-28T12:01:00", "猫猫归来：已领取 7 积分"),
    log("2026-11-28T13:01:00", "体验「资料库」：已领奖，50 积分 / 5 能量"),
    log("2026-11-28T14:00:00", "猫猫归来：已领取 9 积分"),
    log("2026-11-28T15:00:00", "猫猫归来：已领取 10 积分")
  ];
  const got = ledger(balance, { credit: 2 }, logs, null, now);
  assert.deepEqual(got.earned, { day: "2026-11-28", total: 197,
    modules: { campaign: 10, other: 30, growth: 50, travel: 7, checkin: 100 } });
  assert.deepEqual(got.sources, [["Buddy 加油站签到", 100], ["成长计划奖励", 87], ["官方活动发放", 10]],
    "retain upstream names in the ledger even when a log refines its dashboard category");
  assert.deepEqual([got.gained, got.used, balance.balance], [197, 2, 197]);
  assert.ok(got.entries.every(entry => !entry.activityReward));
});

test("a broad growth grant enters streak only for a unique, nearby redemption of its exact amount", () => {
  const now = at("2026-11-10T22:00:00"), made = at("2026-11-10T20:00:01");
  const grant = { at: made, credit: 150, name: "示例积分包", left: 150, grantReason: "成长计划奖励" };
  const redemption = log("2026-11-10T20:00:02", "已兑换连登 28d 档位");
  const tiers = [["28d", 150], ["14d", 50]];
  const ledgerOf = (grants, logs, credits = tiers) => ledger({ grants }, { credit: 3 }, logs, null, now, 7, "cn", credits);
  const got = ledgerOf([grant, { ...grant, at: made + 10_000, credit: 50 }], [redemption]);
  assert.deepEqual(got.earned, { day: "2026-11-10", total: 200, modules: { streak: 150, other: 50 } });
  assert.deepEqual([got.gained, got.used, got.sources], [200, 3, [["成长计划奖励", 200]]]);
  const delayed = { ...grant, at: made + 60_000, start: made };
  assert.deepEqual(ledgerOf([delayed], [redemption]).earned.modules, { streak: 150 }, "a recorded cycle start is separate from the posting time");

  for (const [grants, logs, credits, why] of [
    [[grant], [], tiers, "amount alone"],
    [[grant], [redemption], [], "missing tier amounts"],
    [[grant], [redemption], [["28d", 149]], "different configured amount"],
    [[grant], [redemption], [["28d", 150], ["28d", 149]], "conflicting tier amounts"],
    [[{ ...grant, at: made + 7000 }], [redemption], tiers, "after the strict matching window"],
    [[grant, { ...grant, at: made + 2000 }], [redemption], tiers, "two candidate grants"],
    [[grant], [redemption, log("2026-11-10T20:00:03", "已兑换连登 28d 档位")], tiers, "two candidate redemptions"],
    [[grant], [log("2026-11-10T20:00:02", "连登兑换、补签与抽奖检查完毕")], tiers, "no successful redemption"],
    [[grant], [redemption, log("2026-11-10T20:00:02", "成长抽奖 1/1：150 积分")], tiers, "a same-amount draw is conflicting evidence"]
  ]) {
    assert.deepEqual(ledgerOf(grants, logs, credits).earned.modules, { other: grants.length * 150 }, why);
  }
  assert.deepEqual(ledgerOf([{ ...grant, grantReason: "官方活动发放" }], [redemption]).earned.modules, { campaign: 150 },
    "a specific upstream reason outranks the redemption log");
});

test("the board uses only the account's own redemption record and does not publish tier evidence", t => {
  const dir = mkdtempSync(join(tmpdir(), "wb-plus-redemption-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initialize(dir); mkdirSync(join(dir, "novadesk"));
  writeJSON(join(dir, "config.json"), { ...defaults, spread: 0, novadeskDir: join(dir, "novadesk") });
  const runner = new Runner(dir), now = Date.now(), date = new Date(now).toISOString();
  const account = id => ({ id, realm: "cn", name: "示例账号", errors: {}, streak: { days: 7, tierCredits: [["7d", 9]] },
    balance: { balance: 9, size: 9, packages: [], grants: [{ at: now, credit: 9, name: "示例积分包", grantReason: "成长计划奖励" }] } });
  runner.state.jobs.unshift({ id: "j", actions: ["bonus"], accounts: ["cn:a", "cn:b"], status: "succeeded",
    logs: [{ at: date, account: "cn:a", message: "已兑换连登 7d 档位" }] });
  runner.board = { at: now, accounts: [account("cn:a"), account("cn:b")] };
  const [a, b] = runner.boardView().accounts;
  assert.deepEqual(a.ledger.earned.modules, { streak: 9 });
  assert.deepEqual(b.ledger.earned.modules, { other: 9 });
  assert.deepEqual([a.streak, b.streak], [{ days: 7 }, { days: 7 }]);
});

// 获得 and 用掉 sit side by side, so both cover the same seven calendar days.
test("the ledger's week is seven calendar days in Beijing, the days its usage total covers", () => {
  const now = at("2026-11-10T22:00:00"), grant = time => ({ at: at(time), credit: 5, name: "x", left: 5 });
  const got = ledger({ grants: [grant("2026-11-10T20:56:00"), grant("2026-11-04T00:00:30"), grant("2026-11-03T23:30:00")] }, { credit: 1 }, [], 0, now);
  assert.deepEqual([got.entries.length, got.gained], [2, 10], "11-03 23:30 is inside the last 168 hours but before the week's first day");
});

test("today's Beijing receipts include grants before display truncation, with unknown sources kept in other", () => {
  const midnight = at("2026-11-10T00:00:00"), now = midnight + 3600_000;
  const row = (at, credit, reason) => ({ CreateTime: at, CapacitySize: credit, CapacityRemain: 0,
    ...(reason ? { AccountAttributes: [{ Key: "grantReason", Value: reason }] } : {}) });
  const balance = summarize([
    ...Array.from({ length: 125 }, (_, i) => row(midnight + i, 1.25, "成长任务")),
    row(midnight + 1000, 3, "官方活动发放"), row(midnight + 2000, 0.5),
    row(midnight - 1, 100, "每日签到"), row(now + 1, 90, "猫猫旅行")
  ], now);
  const got = ledger(balance, {}, [], null, now);
  assert.equal(got.entries.length, 40);
  assert.deepEqual(got.earned, { day: "2026-11-10", total: 159.75, modules: { other: 0.5, campaign: 3, growth: 156.25 } });
  assert.equal(ledger({ grants: [] }, {}, [], null, now).earned.total, 0);
});
