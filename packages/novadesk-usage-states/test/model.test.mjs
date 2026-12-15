import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// The page's model is a plain script, as the page loads it: loaded the same way here
const U = (() => { vm.runInThisContext(readFileSync(new URL("../ui/model.js", import.meta.url), "utf8"), { filename: "model.js" }); return globalThis.UsageStates; })();

test("left: the share a window has left, and when it has none", () => {
  assert.equal(U.left({ used: 22.4 }), 78);
  assert.equal(U.left({ used: 130 }), 0, "overspent is nothing left");
  assert.equal(U.left({ used: -1 }), 100);
  assert.equal(U.left({ text: true, display: "In use" }), null, "a text row");
  assert.equal(U.left({}), null, "never read: 0 would be a reading, absent isn't");
  assert.equal(U.left({ balance: 5, unit: "USD" }), null, "a wallet's balance");
  assert.equal(U.left({ used: 40, unlimited: true }), 60, "unlimited is said by its word, its share still draws");
});

test("alarm: a window the account can't spend, used up, its reset not come", () => {
  const now = Date.parse("2026-12-11T03:00:00Z");
  const soon = "2026-12-11T08:00:00Z", past = "2026-12-11T02:00:00Z";
  assert.equal(U.alarm({ name: "7 days", used: 100 }, now), true);
  assert.equal(U.alarm({ name: "5 hours", used: 99.6 }, now), true, "rounded, as the figure is shown");
  assert.equal(U.alarm({ name: "5 hours", used: 99 }, now), false);
  assert.equal(U.alarm({ name: "5 hours", used: 100, resetsAt: past }, now), false, "its reset has come: a reading not made yet");
  assert.equal(U.alarm({ name: "5 hours", used: 100, resetsAt: soon }, now), true);
  for (const quiet of [{ aside: true }, { credits: true }, { extra: true }, { unlimited: true }, { text: true }, { balance: 12 }, { used: undefined }]) {
    assert.equal(U.alarm({ name: "7 days", used: 100, ...quiet }, now), false, JSON.stringify(quiet));
  }
  assert.equal(U.alarm(null), false);
});

test("state: the alarm first, whatever the switch; a failed reading; else the switch", () => {
  const spent = [{ name: "5 hours", used: 100 }];
  const free = [{ name: "5 hours", used: 10 }];
  assert.equal(U.state({ windows: free }, free), "on");
  assert.equal(U.state({ windows: spent }, spent), "out");
  assert.equal(U.state({ off: true, windows: free }, free), "off");
  assert.equal(U.state({ off: true, windows: spent }, spent), "out", "switched off, and a window used up: the news is the window");
  assert.equal(U.state({ off: true, windows: [] }, []), "off");
  assert.equal(U.state({ error: "no answer" }, []), "err");
  assert.equal(U.state({ teamError: "HTTP 500", windows: spent }, spent), "err", "a team's quota not read isn't an alarm");
});

test("columnOf: a column is how long its windows run, not what they are called", () => {
  assert.deepEqual(U.columnOf({ name: "5 hours" }), { key: "s:5", head: "5 hours" });
  assert.deepEqual(U.columnOf({ name: "5h" }), { key: "s:5", head: "5h" }, "a name that says the length alone heads its column");
  assert.deepEqual(U.columnOf({ name: "7 days" }), { key: "s:168", head: "7 days" });
  assert.deepEqual(U.columnOf({ name: "Weekly" }), { key: "s:168", head: "Weekly" });
  assert.deepEqual(U.columnOf({ name: "MCP · Month" }), { key: "s:720", head: "Month" });
  assert.deepEqual(U.columnOf({ name: "Monthly" }), { key: "s:720", head: "Monthly" });
  assert.deepEqual(U.columnOf({ name: "A month", period: 30 * 86400 }), { key: "s:720", head: "Month" }, "the period novadesk sends says the length");
  assert.deepEqual(U.columnOf({ name: "Credits" }), { key: "n:Credits", head: "Credits" });
  assert.deepEqual(U.columnOf({ name: "", period: 6 * 3600 }), { key: "s:6", head: "6 h" });
});

// Rows as the service gives them: a subscription with accounts, a team's
// plan, a key's own, a switched-off one, and a wallet.
const ROWS = [
  { provider: "sub", name: "订阅", user: "one", plan: "Free", windows: [
    { name: "Credits", used: 100, remaining: 0, aside: true },
    { name: "Extra credits", used: 39.5, aside: true },
    { name: "Total credits", used: 52.6 },
  ] },
  { provider: "sub", name: "订阅", user: "two", plan: "Free", windows: [], error: "WorkBuddy refused this account's sign-in (401)" },
  { provider: "team-a", name: "团队A", plan: "GLM Coding Team", team: true, windows: [
    { name: "5 hours", used: 0, amount: 30000, limit: 30000, unit: "credits" },
    { name: "7 days", used: 5, amount: 113889, limit: 120000, unit: "credits" },
  ] },
  { provider: "team-b", name: "团队B", plan: "max", team: true, teamError: "HTTP 500", windows: [{ name: "7 days", used: 100 }] },
  { provider: "own-c", name: "个人C", plan: "max", windows: [
    { name: "MCP · Month", used: 1, aside: true },
    { name: "5 hours", used: 22 },
    { name: "7 days", used: 100 },
  ] },
  { provider: "own-off", name: "关着的", off: true, plan: "max", windows: [{ name: "5 hours", used: 0 }] },
  { provider: "wallet", name: "钱包", balance: "$5.00", windows: [] },
];

test("build: the columns most rows have, a length's first", () => {
  const model = U.build(ROWS);
  assert.deepEqual(model.columns, [
    { key: "s:5", head: "5 hours" },
    { key: "s:168", head: "7 days" },
    { key: "s:720", head: "Month" },
    { key: "n:Credits", head: "Credits" },
  ]);
  assert.equal(model.more, true, "the windows past the fourth column go in one more");
  assert.equal(model.accounts, true);
});

test("build: a row's state, its windows in their columns, and the rest aside", () => {
  const model = U.build(ROWS);
  const row = (provider) => model.groups.find((g) => g.provider === provider).rows.find((r) => r.row.user !== "two");
  assert.equal(row("team-a").state, "on");
  assert.equal(row("team-b").state, "err");
  assert.equal(row("own-c").state, "out");
  assert.equal(row("own-off").state, "off");
  assert.equal(row("wallet").state, "on");

  assert.deepEqual(row("team-a").cols.get("s:5").map((x) => [x.w.name, x.name]), [["5 hours", ""]], "named for its length alone: the column says it");
  assert.deepEqual(row("team-a").extra, []);
  assert.deepEqual(row("own-c").cols.get("s:720").map((x) => x.name), ["MCP"], "named by the part that isn't its length");
  assert.deepEqual(row("sub").cols.get("s:5"), [], "no five-hour window: an empty cell");
  assert.deepEqual(row("sub").cols.get("n:Credits").map((x) => [x.w.name, x.name]), [["Credits", ""]], "the fourth column, named for its one window");
  assert.deepEqual(row("sub").extra.map((x) => x.name), ["Extra credits", "Total credits"]);
  assert.deepEqual(model.groups.find((g) => g.provider === "sub").rows[1].extra, [], "a failed reading shows its message, not windows");
});

test("build: a provider's accounts are one row, as its worst account, with the mean of each column", () => {
  const model = U.build(ROWS);
  const sub = model.groups.find((g) => g.provider === "sub");
  assert.equal(sub.several, true);
  assert.equal(sub.state, "err", "one account's sign-in refused: said over the other, at work");
  assert.equal(sub.off, false);
  assert.equal(U.mean(sub.rows, "s:5"), null, "no account of it has a five-hour window");
  assert.equal(model.groups.find((g) => g.provider === "team-a").several, false);

  const two = U.build([
    { provider: "p", name: "P", user: "a", windows: [{ name: "5 hours", used: 20 }] },
    { provider: "p", name: "P", user: "b", windows: [{ name: "5 hours", used: 40 }] },
    { provider: "p", name: "P", user: "c", windows: [] },
  ]).groups[0];
  assert.equal(two.rows.length, 3);
  assert.equal(U.mean(two.rows, "s:5"), 70);
  assert.equal(two.state, "on");
  assert.deepEqual(U.build([
    { provider: "p", name: "P", user: "a", windows: [{ name: "5 hours", used: 100 }] },
    { provider: "p", name: "P", user: "b", windows: [{ name: "5 hours", used: 0 }] },
  ]).groups[0].state, "out", "one at 0% is the news, not the average over the others");
});

test("build: the counts, and a table with nothing to draw", () => {
  assert.deepEqual(U.build(ROWS).counts, { on: 3, out: 1, off: 1, err: 2 });
  const none = U.build([]);
  assert.deepEqual(none.columns, []);
  assert.equal(none.more, false);
  assert.equal(none.groups.length, 0);
  assert.equal(none.accounts, false);
  const onlyWallet = U.build([{ provider: "w", name: "W", balance: "5 USD", windows: [] }]);
  assert.equal(onlyWallet.more, true, "a balance with no window has a column of its own");
});

test("build: a family's tiers are one window, the most used of them", () => {
  const [{ rows: [{ ws }] }] = U.build([{ provider: "p", name: "P", windows: [
    { name: "Opus", family: "Claude", used: 30 },
    { name: "Sonnet", family: "Claude", used: 80 },
    { name: "Haiku", family: "Claude", used: 10 },
    { name: "5 hours", used: 50 },
  ] }]).groups;
  assert.deepEqual(ws.map((w) => [w.name, w.used]), [["Claude", 80], ["5 hours", 50]]);
});
