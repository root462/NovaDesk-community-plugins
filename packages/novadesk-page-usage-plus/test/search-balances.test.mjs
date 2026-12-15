import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("search balances use official Tavily credentials only and safely migrate legacy cache", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "usage-plus-search-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, "novadesk-usage-plus-tavily.json");
  const variables = ["TMPDIR", "TMP", "TEMP"];
  const original = Object.fromEntries(variables.map((name) => [name, process.env[name]]));
  for (const name of variables) process.env[name] = dir;
  t.after(() => {
    for (const name of variables) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  });

  // Import after selecting the per-test cache path, before any quota read.
  const { buildSearchBalances } = await import("../lib/search-balances.mjs");
  const { tavilyQuotas } = await import("../lib/tavily.mjs");
  const meter = "tvly-fake-key-cap-meter";
  const plan = "tvly-fake-account-plan";
  const unlimited = "tvly-fake-unlimited-plan";
  const disabled = "tvly-fake-key-disabled";
  const providerOff = "tvly-fake-channel-disabled";
  const custom = "tvly-fake-custom-endpoint";
  const failed = "tvly-fake-invalid-key";
  const old = "tvly-fake-expired-reading";
  const unrelated = "tvly-fake-unlisted-legacy";
  const nonTavily = "unrelated-search-fixture";
  const now = Date.now();
  const at = now - 360_000;
  await writeFile(cacheFile, JSON.stringify({
    [old]: { at, quota: { known: true, used: 50, limit: 200, of: "key", plan: old, paygoLeft: 0 } },
    [unrelated]: { at: now, quota: { known: false, err: "HTTP 401 echoed " + unrelated } },
  }));
  await writeFile(join(dir, "providers.json"), JSON.stringify({ searches: [
    { vendor: "tavily", key: meter + "; " + plan + " " + meter,
      keyList: [{ key: meter }, { key: disabled, off: true }, { key: plan }] },
    { vendor: "tavily", key: providerOff, off: true },
    { vendor: "tavily", key: custom, url: "https://tavily.invalid/search" },
    { vendor: "tavily", key: unlimited, url: "https://api.tavily.com/search/" },
    { vendor: "tavily", key: [failed, old].join(",") },
    { vendor: "tavily" },
    { vendor: "brave", key: nonTavily },
    { vendor: "searxng" },
  ] }));

  const seen = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.tavily.com/usage");
    assert.equal(init.redirect, "error");
    const key = init.headers.authorization.slice(7);
    seen.push(key);
    if (key === meter) return Response.json({ key: { usage: 120, limit: 100 }, account: { current_plan: meter } });
    if (key === plan) return Response.json({
      key: { usage: 3, limit: null },
      account: { current_plan: "Researcher", plan_usage: 25, plan_limit: 100, paygo_usage: 5, paygo_limit: 10 },
    });
    if (key === unlimited) return Response.json({ key: { usage: 3, limit: null }, account: { plan_limit: null } });
    if (key === old) return new Response("do not expose " + old, { status: 429 });
    if (key === failed) return new Response("do not expose " + failed, { status: 401 });
    assert.fail("Unexpected Tavily request");
  };

  const data = await buildSearchBalances({ dir, now, fetchImpl });
  assert.deepEqual(new Set(seen), new Set([meter, plan, unlimited, old, failed]));
  assert.equal(seen.length, 5);
  assert.equal(data.ok, true);
  assert.deepEqual(data.coverage, { searches: "available" });
  assert.equal(data.items.length, 11);
  const statuses = data.items.map((item) => item.status);
  assert.deepEqual(statuses, [
    "available", "available", "available", "stale",
    ...Array(7).fill("unavailable"),
  ]);
  const used = data.items.find((item) => item.status === "available" && item.windows[0].name === "key_quota");
  assert.equal(used.plan, "");
  assert.equal(used.scope, "key");
  assert.deepEqual(used.windows[0], {
    name: "key_quota", kind: "meter", unit: "credits", amount: 120, limit: 100, usedPercent: 120, remainingPercent: 0,
  });
  const subscribed = data.items.find((item) => item.plan === "Researcher");
  assert.equal(subscribed.scope, "account");
  assert.equal(subscribed.windows[0].remainingPercent, 75);
  assert.deepEqual(subscribed.windows[1], { name: "paygo_credits", kind: "balance", unit: "credits", balance: 5, scope: "account" });
  assert.ok(data.items.some((item) => item.windows[0]?.kind === "unlimited"));
  const stale = data.items.find((item) => item.status === "stale");
  assert.equal(stale.reason, "rate_limited");
  assert.equal(stale.readAt, new Date(at).toISOString());
  assert.equal(stale.windows[0].remainingPercent, 75);
  const reasons = data.items.filter((item) => item.status === "unavailable").map((item) => item.reason).sort();
  assert.deepEqual(reasons, [
    "authorization_failed", "disabled", "disabled", "search_custom_endpoint", "search_key_missing", "search_quota_unavailable", "search_quota_unavailable",
  ]);

  const persisted = await readFile(cacheFile, "utf8");
  const disk = JSON.parse(persisted);
  assert.equal(disk.version, 1);
  assert.ok(Object.keys(disk.entries).every((id) => /^[a-f0-9]{64}$/.test(id)));
  assert.equal(disk.entries[createHash("sha256").update(unrelated).digest("hex")].quota.reason, "authorization_failed");
  if (process.platform !== "win32") assert.equal((await stat(cacheFile)).mode & 0o777, 0o600);
  for (const secret of [meter, plan, unlimited, disabled, providerOff, custom, failed, old, unrelated, nonTavily]) {
    assert.ok(!persisted.includes(secret));
    assert.ok(!JSON.stringify(data).includes(secret));
  }

  const noNetwork = () => assert.fail("Cache should suppress the retry");
  const [reused] = await tavilyQuotas([old], { fetchImpl: noNetwork });
  assert.equal(reused.stale, true);
  assert.equal(reused.readAt, stale.readAt);
  assert.equal(reused.reason, "rate_limited");
  const { tavilyQuotas: afterRestart } = await import("../lib/tavily.mjs?cache-restart");
  const [onDisk] = await afterRestart([old], { fetchImpl: noNetwork });
  assert.equal(onDisk.stale, true);
  assert.equal(onDisk.readAt, stale.readAt);
  assert.equal(onDisk.reason, "rate_limited");

  await writeFile(join(dir, "providers.json"), JSON.stringify({ searches: "invalid" }));
  const invalid = await buildSearchBalances({ dir, now, fetchImpl: noNetwork });
  assert.deepEqual(invalid.coverage, { searches: "unavailable" });
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.items, []);
});
