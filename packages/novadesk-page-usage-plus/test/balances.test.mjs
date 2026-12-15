import assert from "node:assert/strict";
import test from "node:test";
import { buildBalances } from "../lib/balances.mjs";

const now = Date.parse("2026-12-06T12:00:00Z");
const keptRoute = "/v1/novadesk/quotas?kept=1";
const accountsRoute = "/v1/novadesk/accounts";

async function fromFixture({ quotas = [], accounts = [], quotaStatus = 200, accountStatus = 200 } = {}) {
  const seen = [];
  const data = await buildBalances({
    dir: "/nonexistent-test-config/novadesk",
    now,
    fetchImpl: async (url, options) => {
      const route = url.pathname + url.search;
      seen.push(route);
      assert.equal(url.origin, "http://127.0.0.1:3425");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers, undefined);
      if (route === keptRoute) return Response.json({ data: quotas }, { status: quotaStatus });
      if (route === accountsRoute) return Response.json({ data: accounts }, { status: accountStatus });
      assert.fail(`Unexpected request ${url}`);
    },
  });
  assert.deepEqual(seen.sort(), [accountsRoute, keptRoute]);
  return data;
}

test("reads only kept NovaDesk quotas and account inventory and keeps plan and key balances separate", async () => {
  const data = await fromFixture({
    quotas: [
      { provider: "codex", name: "ChatGPT", user: "code@example.invalid", kind: "subscription", plan: "Plus", windows: [
        { name: "5h", used: 72.5, remaining: 27.5, resetsAt: "2026-12-06T13:00:00Z" },
        { name: "7d", used: 0, remaining: 100, resetsAt: "2026-12-09T00:00:00Z" },
      ] },
      { provider: "test-key", name: "Test Key", user: "Team", kind: "plan", windows: [
        { name: "Monthly", used: 25, remaining: 75, amount: 50, limit: 200, unit: "credits" },
      ] },
      { provider: "test-key", name: "Test Key", kind: "balance", balance: "¥0.00", sharedBalance: "Team", windows: [] },
    ],
    accounts: [
      { provider: "codex", providerName: "ChatGPT", id: "codex-login", kind: "account", user: "CODE@example.invalid", label: "Work", on: true },
      { provider: "test-key", id: "key-fingerprint", kind: "key", label: "Team", on: true },
      { provider: "aaa-unknown", providerName: "Aaa Unknown", id: "test-unknown", kind: "key", label: "Key …1234", on: true },
      { provider: "off", id: "test-disabled", kind: "key", label: "Key …0000", on: false },
    ],
  });

  assert.equal(data.ok, true);
  assert.equal(data.generatedAt, "2026-12-06T12:00:00.000Z");
  assert.deepEqual(data.coverage, { quotas: "available", accounts: "available" });
  assert.equal(data.items.length, 5);
  const [chat, plan, balance, unknown, disabled] = data.items;
  assert.deepEqual([chat.label, chat.plan, chat.accountId], ["Work", "Plus", "codex-login"]);
  assert.deepEqual(chat.windows.map(({ usedPercent, remainingPercent }) => [usedPercent, remainingPercent]), [[72.5, 27.5], [0, 100]]);
  assert.equal(plan.accountId, balance.accountId);
  assert.deepEqual([plan.kind, plan.windows[0].amount, plan.windows[0].limit], ["plan", 50, 200]);
  assert.deepEqual([balance.kind, balance.balance, balance.sharedBalance], ["balance", "¥0.00", "Team"]);
  assert.deepEqual([unknown.status, unknown.reason, unknown.balance], ["unavailable", "not_reported", ""]);
  assert.deepEqual([disabled.status, disabled.reason], ["unavailable", "disabled"]);
});

test("preserves real readings and unread resets on cards with informational windows", async () => {
  const { items } = await fromFixture({ quotas: [
    {
      provider: "mixed", name: "Mixed", kind: "subscription", readAt: "2026-12-06T01:00:00Z", windows: [
        { name: "Reset marker", used: 0, remaining: 100, notReadSince: "2026-12-06T02:00:00Z" },
        { name: "Elapsed", used: 50, remaining: 50, resetsAt: "2026-12-06T05:00:00Z" },
        { name: "Wallet", used: 0, remaining: 100, balance: 0, unit: "credits", runsOutAt: "2026-12-07T00:00:00Z" },
        { name: "Vendor display", used: 0, remaining: 100, text: true, display: "a few uses left" },
        { name: "Unlimited", used: 0, remaining: 100, unlimited: true, display: "Unlimited detail" },
        { name: "Current window", used: 55, remaining: 45, amount: 11, limit: 20, display: "11 / 20" },
      ],
    },
    { provider: "expired", name: "Expired", kind: "subscription", windows: [
      { name: "Elapsed", used: 50, remaining: 50, resetsAt: "2026-12-06T05:00:00Z" },
    ] },
  ] });

  const [mixed, expired] = items;
  assert.deepEqual([mixed.status, mixed.reason], ["stale", "reset_unread"]);
  assert.deepEqual(mixed.windows.map((window) => window.kind), ["unread", "unread", "balance", "unlimited", "meter"]);
  assert.ok(mixed.windows.slice(0, 4).every((window) => !("remainingPercent" in window)));
  assert.equal(mixed.windows[2].balance, 0);
  assert.equal(mixed.windows[2].runsOutAt, "2026-12-07T00:00:00Z");
  assert.ok(!("display" in mixed.windows[3]));
  assert.deepEqual([mixed.windows[4].remainingPercent, mixed.windows[4].display], [45, "11 / 20"]);
  assert.doesNotMatch(JSON.stringify(mixed), /Vendor display|a few uses left/);
  assert.deepEqual([expired.status, expired.reason], ["unavailable", "reset_unread"]);
});

test("keeps text-only accounts in inventory without verbatim status, routes, or guessed balances", async () => {
  const { items } = await fromFixture({
    quotas: [
      { provider: "studio", name: "Studio", user: "Owner", kind: "subscription", windows: [
        { name: "Sign in", used: 0, remaining: 100, text: true, display: "Signed in" },
        { name: "Routing", used: 0, remaining: 100, text: true, display: "Proxy https://example.invalid/admin" },
        { name: "Local status", used: 0, remaining: 100, text: true, display: "12 calls", notReadSince: "2026-12-06T02:00:00Z" },
        { name: "Wallet", display: "$32.50", resetsAt: "2026-12-06T05:00:00Z" },
      ] },
      { provider: "wallet", kind: "plan", windows: [{ name: "Wallet", balance: 0, unit: "USD", display: "$0.00" }] },
    ],
    accounts: [{ provider: "studio", id: "studio-owner", kind: "account", user: "Owner", on: true }],
  });

  assert.equal(items.length, 2);
  const [wallet, studio] = items;
  assert.deepEqual([wallet.status, wallet.windows[0].balance, wallet.windows[0].display], ["available", 0, "$0.00"]);
  assert.deepEqual([studio.accountId, studio.status, studio.reason, studio.windows], ["studio-owner", "unavailable", "not_reported", []]);
  assert.doesNotMatch(JSON.stringify(studio), /signed in|proxy|example\.invalid|12 calls|32\.50/i);
});

test("does not assign remote or ambiguous account labels and provider-wide balances to arbitrary keys", async () => {
  const { items } = await fromFixture({
    quotas: [
      { provider: "relay", name: "Relay", kind: "balance", balance: "$22.02" },
      { provider: "relay", name: "Relay", kind: "plan", user: "…1234", windows: [{ name: "hour", used: 5, remaining: 95 }] },
      { provider: "codex", name: "ChatGPT", kind: "subscription", user: "person@example.invalid", from: "Remote", balance: "2 credits" },
    ],
    accounts: [
      { provider: "relay", id: "one", label: "…1234", kind: "key", on: true },
      { provider: "relay", id: "two", label: "…1234", kind: "key", on: true },
      { provider: "relay", id: "three", label: "…5678", kind: "key", on: true },
      { provider: "codex", id: "local", user: "person@example.invalid", kind: "account", on: true },
    ],
  });

  assert.equal(items.length, 7);
  assert.deepEqual(items.slice(0, 3).map((item) => item.scope), ["account", "provider", "account"]);
  assert.equal(items.slice(0, 3).every((item) => item.accountId === ""), true);
  assert.equal(items.find((item) => item.accountId === "one").reason, "ambiguous_account");
  assert.equal(items.find((item) => item.accountId === "two").reason, "ambiguous_account");
  assert.equal(items.find((item) => item.accountId === "three").reason, "not_reported");
  assert.equal(items.find((item) => item.accountId === "local").reason, "not_reported");
});

test("keeps available data when one upstream endpoint is unavailable", async () => {
  const older = await fromFixture({
    accountStatus: 404,
    quotas: [{ provider: "demo", kind: "balance", balance: "$1.00" }],
  });
  assert.deepEqual(older.coverage, { quotas: "available", accounts: "unsupported" });
  assert.equal(older.ok, true);
  assert.equal(older.items[0].balance, "$1.00");

  const partial = await fromFixture({
    quotaStatus: 503,
    accounts: [{ provider: "demo", id: "key-id", kind: "key", label: "A key", on: true }],
  });
  assert.deepEqual(partial.coverage, { quotas: "unavailable", accounts: "available" });
  assert.equal(partial.ok, true);
  assert.equal(partial.items[0].reason, "quota_source_unavailable");

  const down = await fromFixture({ quotaStatus: 503, accountStatus: 403 });
  assert.equal(down.ok, false);
  assert.equal(down.coverage.accounts, "permission_required");
});

test("reports safe causes for current failures and preserves valid last-read balances", async () => {
  const privatePart = "must-not-appear-in-response";
  const { items } = await fromFixture({ quotas: [
    { provider: "relay", kind: "balance", error: `Key has no quota of its own. ${privatePart}` },
    { provider: "cached", kind: "balance", readError: `401 ${privatePart}`, balance: "¥12.35", asOf: "2026-12-05T12:34:56Z" },
    { provider: "limited", kind: "balance", error: "Vendor returned 429" },
    { provider: "console", kind: "balance", error: "The balance endpoint was retired. See the provider console." },
    { provider: "deferred", kind: "subscription", readDeferred: true },
  ] });

  assert.equal(items[0].provider, "cached");
  assert.deepEqual([items[0].status, items[0].reason, items[0].balance, items[0].readAt], ["stale", "authorization_failed", "¥12.35", "2026-12-05T12:34:56Z"]);
  const reasons = Object.fromEntries(items.map(({ provider, reason }) => [provider, reason]));
  assert.equal(reasons.relay, "relay_account_quota");
  assert.equal(reasons.limited, "rate_limited");
  assert.equal(reasons.console, "vendor_console");
  assert.equal(reasons.deferred, "not_read");
  assert.equal(JSON.stringify(items).includes(privatePart), false);
});
