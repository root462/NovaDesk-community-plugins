import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import {
  buildAntigravitySummaryPayload,
  buildAuthFilesResponse,
  buildClaudeUsagePayload,
  buildCodexCreditsPayload,
  buildCodexUsagePayload,
  buildGrokUsagePayload,
  buildHttpQuotaResponse,
  buildModelGroups,
  buildOtherProviderExports,
  buildOtherProvidersCarrier,
  classifyNovaDeskQuotas,
  handleManagementApiCall,
  mapProvider,
  OTHER_ANTIGRAVITY_CARRIER_KEY,
  OTHER_CARRIER_KEY,
  otherProviderBindingKey,
  selectExposedAccounts,
} from "../lib/adapter.mjs";
import { createConfigStore, defaultConfig, normalizeConfig, resolveNovaDeskBaseUrl } from "../lib/config.mjs";
import { formatMergedLabel, normalizeLang, resolveLang } from "../lib/i18n.mjs";
import { renderUiHtml } from "../lib/ui.mjs";
import { clusterResetWaves, poolQuotasByPlan, summarizeProviderQuotas } from "../lib/pool.mjs";
import { isAllowedHostHeader, startServer } from "../lib/server.mjs";
import {
  inspectT3CodeHub,
  isEphemeralCliPort,
  listAntigravityInstances,
  listT3ProviderInstances,
  removeT3CodeHub,
  resolveAccountAntigravityInstanceId,
  resolveAntigravityInstanceId,
  resolveOtherProviderInstanceId,
  resolveProviderAccountInstanceId,
  resolveT3SettingsPath,
  syncT3CodeHub,
  T3_ANTIGRAVITY_HTTP_PATH,
  T3_ANTIGRAVITY_HTTP_SOURCE_ID,
  T3_CLAUDE_HTTP_SOURCE_ID,
  T3_CODEX_HTTP_PATH,
  T3_CODEX_HTTP_SOURCE_ID,
  T3_GROK_HTTP_SOURCE_ID,
  T3_HTTP_PATH,
  T3_HTTP_SOURCE_ID,
  T3_SECRET_REDACTED,
  T3_SOURCE_ID,
} from "../lib/t3wire.mjs";

const NOW_ISO = "2026-11-21T00:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

const SAMPLE_QUOTAS = [
  {
    provider: "claude",
    name: "Claude Code",
    kind: "subscription",
    plan: "max",
    user: "alice@example.com",
    last: true,
    windows: [
      { name: "5 hours", used: 32, remaining: 68, resetsAt: "2026-11-21T03:00:00Z" },
      { name: "7 days", used: 45, remaining: 55, resetsAt: "2026-11-26T00:00:00Z" },
      { name: "7 days · Opus", used: 20, remaining: 80, resetsAt: "2026-11-26T00:00:00Z" },
      { name: "7 days · Fable", used: 60, remaining: 40, resetsAt: "2026-11-26T00:00:00Z" },
      { name: "Usage credits", used: 12.5, remaining: 87.5, amount: 25, limit: 200 },
    ],
  },
  {
    provider: "claude",
    name: "Claude Code",
    kind: "subscription",
    plan: "max",
    user: "bob@example.com",
    windows: [
      { name: "5 hours", used: 10, remaining: 90, resetsAt: "2026-11-21T02:00:00Z" },
      { name: "7 days", used: 100, remaining: 0, resetsAt: "2026-11-25T00:00:00Z" },
    ],
  },
  {
    provider: "claude",
    name: "Claude Code",
    kind: "subscription",
    plan: "pro",
    user: "carol@example.com",
    windows: [
      { name: "5 hours", used: 15, remaining: 85, resetsAt: "2026-11-21T04:00:00Z" },
    ],
  },
  {
    provider: "codex",
    name: "Codex",
    kind: "subscription",
    plan: "Pro",
    user: "codex@example.com",
    last: true,
    windows: [
      { name: "5 hours", used: 25, remaining: 75, resetsAt: "2026-11-21T04:00:00Z" },
      { name: "7 days", used: 40, remaining: 60, resetsAt: "2026-11-27T00:00:00Z" },
    ],
    resets: {
      count: 2,
      until: "2026-12-01T00:00:00Z",
      each: [{ until: "2026-12-01T00:00:00Z" }, { until: "2026-12-15T00:00:00Z" }],
    },
  },
  {
    provider: "agy-cli",
    name: "Antigravity",
    kind: "subscription",
    plan: "pro",
    user: "g@gmail.com",
    windows: [
      { name: "Gemini · 5 hours", pool: "Gemini", used: 30, remaining: 70, resetsAt: "2026-11-21T04:30:00Z" },
      { name: "Claude & GPT · 7 days", pool: "Claude & GPT", used: 50, remaining: 50, resetsAt: "2026-11-25T00:00:00Z" },
    ],
  },
  {
    provider: "grok",
    name: "Grok",
    kind: "subscription",
    plan: "supergrok",
    user: "grok@example.com",
    windows: [
      { name: "Weekly", used: 42, remaining: 58, resetsAt: "2026-11-28T00:00:00Z" },
    ],
  },
  {
    provider: "workbuddy",
    name: "WorkBuddy",
    kind: "subscription",
    plan: "pro",
    user: "wb@example.com",
    windows: [
      { name: "Credits", used: 50, remaining: 50, amount: 500, limit: 1000, unit: "credits" },
    ],
  },
  {
    provider: "deepseek",
    name: "DeepSeek",
    kind: "balance",
    balance: "$12.50",
    windows: [],
  },
];

describe("config & security helpers", () => {
  test("generates random managementKey on first start and regenerates on empty/flag", () => {
    const store = createConfigStore({ configDir: null });
    const k1 = store.get().managementKey;
    assert.ok(k1.startsWith("mgp_") && k1.length >= 24, "should generate random key");
    assert.notEqual(k1, "novadesk-t3code-local");

    const k2 = store.update({ managementKey: "" }).managementKey;
    assert.ok(k2.startsWith("mgp_") && k2 !== k1, "clearing key must regenerate a fresh random key");

    const k3 = store.update({ regenerateKey: true }).managementKey;
    assert.ok(k3.startsWith("mgp_") && k3 !== k2);
  });

  test("resolveNovaDeskBaseUrl and strict Host header validation", () => {
    assert.equal(resolveNovaDeskBaseUrl("", { NOVADESK_ADDR: "127.0.0.1:4000" }), "http://127.0.0.1:4000");
    assert.equal(resolveNovaDeskBaseUrl("", { NOVADESK_ADDR: "0.0.0.0:3425" }), "http://127.0.0.1:3425");
    assert.equal(resolveNovaDeskBaseUrl("http://192.168.1.10:3425/", {}), "http://192.168.1.10:3425");

    assert.equal(isAllowedHostHeader("127.0.0.1:3478", 3478), true);
    assert.equal(isAllowedHostHeader("localhost:3478", 3478), true);
    assert.equal(isAllowedHostHeader("[::1]:3478", 3478), true);
    assert.equal(isAllowedHostHeader("evil.example:3478", 3478), false);
    assert.equal(isAllowedHostHeader("sub.localhost:3478", 3478), false);
    assert.equal(isAllowedHostHeader("127.0.0.1:9999", 3478), false);
  });
});

describe("provider classification & payload translation", () => {
  test("keys omit plan so Plus->Pro upgrades preserve account identity", () => {
    const a1 = classifyNovaDeskQuotas([
      { provider: "codex", user: "u@example.com", plan: "plus", kind: "subscription", windows: [] },
    ]).t3Accounts[0];
    const a2 = classifyNovaDeskQuotas([
      { provider: "codex", user: "u@example.com", plan: "pro", kind: "subscription", windows: [] },
    ]).t3Accounts[0];
    assert.equal(a1.key, "codex:u@example.com:");
    assert.equal(a2.key, a1.key);
    assert.equal(a1.planKey, "codex:plus");
    assert.equal(a2.planKey, "codex:pro");
  });

  test("builds CLIProxyAPI auth-files and translates all 4 providers accurately", () => {
    const { t3Accounts, otherAccounts } = classifyNovaDeskQuotas(SAMPLE_QUOTAS);
    assert.equal(t3Accounts.length, 6);
    assert.equal(otherAccounts.length, 2);

    const res = buildAuthFilesResponse(t3Accounts);
    assert.equal(res.files.length, 6);
    const agy = res.files.find((f) => f.provider === "antigravity");
    assert.ok(agy.project_id);

    const claude = buildClaudeUsagePayload(SAMPLE_QUOTAS[0], NOW_MS);
    assert.deepEqual(claude.five_hour, { utilization: 32, resets_at: "2026-11-21T03:00:00.000Z" });
    assert.equal(claude.limits.length, 2);
    assert.equal(claude.extra_usage.used_credits, 25);

    const codex = buildCodexUsagePayload(SAMPLE_QUOTAS[3], NOW_MS);
    assert.equal(codex.plan_type, "pro");
    assert.equal(codex.rate_limit.primary_window.reset_at, Math.floor(Date.parse("2026-11-21T04:00:00Z") / 1000));
    const credits = buildCodexCreditsPayload(SAMPLE_QUOTAS[3], NOW_MS);
    assert.equal(credits.credits.length, 2);

    const agySummary = buildAntigravitySummaryPayload(SAMPLE_QUOTAS[4], NOW_MS);
    assert.equal(agySummary.buckets[0].bucketId, "gemini-5h");
    assert.equal(agySummary.buckets[1].bucketId, "3p-weekly");

    const grok = buildGrokUsagePayload(SAMPLE_QUOTAS[5], NOW_MS);
    assert.equal(grok.config.creditUsagePercent, 42);
    assert.equal(grok.config.currentPeriod.start, "2026-11-21T00:00:00.000Z");

    // Stale asOf window dropped in per-account payload too
    const staleClaude = buildClaudeUsagePayload(
      {
        provider: "claude",
        asOf: "2026-11-20T00:00:00Z",
        windows: [{ name: "5 hours", used: 99, resetsAt: "2026-11-20T05:00:00Z" }],
      },
      NOW_MS,
    );
    assert.equal(staleClaude.five_hour, undefined);
  });

  test("returns 502 for broken accounts and 404 for Antigravity userinfo", () => {
    const { t3Accounts } = classifyNovaDeskQuotas([
      { provider: "claude", user: "broken@example.com", kind: "subscription", error: "401", windows: [] },
      SAMPLE_QUOTAS[4],
    ]);
    assert.equal(
      handleManagementApiCall(
        t3Accounts,
        { auth_index: t3Accounts[0].key, url: "https://api.anthropic.com/api/oauth/usage" },
        NOW_MS,
      ).status_code,
      502,
    );
    assert.equal(
      handleManagementApiCall(
        t3Accounts,
        { auth_index: t3Accounts[1].key, url: "https://www.googleapis.com/oauth2/v2/userinfo" },
        NOW_MS,
      ).status_code,
      404,
    );
  });
});

describe("3-level plan/account filtering & pooled reset strategies", () => {
  test("plan-level exclusion and explicit plan selection work with per-account exceptions", () => {
    const { t3Accounts } = classifyNovaDeskQuotas(SAMPLE_QUOTAS);

    // Exclude entire claude:pro plan
    const cfgExclPlan = { ...defaultConfig(), excludedPlans: ["claude:pro"] };
    const out1 = selectExposedAccounts(t3Accounts, cfgExclPlan, NOW_MS);
    assert.equal(out1.some((a) => a.quota.user === "carol@example.com"), false);
    assert.equal(out1.some((a) => a.quota.user === "alice@example.com"), true);

    // Exclude claude:max plan, but explicitly keep alice
    const aliceKey = t3Accounts.find((a) => a.quota.user === "alice@example.com").key;
    const cfgExcept = {
      ...defaultConfig(),
      excludedPlans: ["claude:max"],
      selectedAccounts: [aliceKey],
    };
    const out2 = selectExposedAccounts(t3Accounts, cfgExcept, NOW_MS);
    assert.equal(out2.some((a) => a.quota.user === "alice@example.com"), true);
    assert.equal(out2.some((a) => a.quota.user === "bob@example.com"), false);

    // Only-selected mode selecting claude:max plan picks both alice and bob
    const cfgOnlyPlan = {
      ...defaultConfig(),
      selectionMode: "only-selected",
      selectedPlans: ["claude:max"],
    };
    const out3 = selectExposedAccounts(t3Accounts, cfgOnlyPlan, NOW_MS);
    assert.deepEqual(
      out3.map((a) => a.quota.user).sort(),
      ["alice@example.com", "bob@example.com"],
    );
  });

  test("pooled reset strategies: none omits resetsAt, earliest vs latest pick exact bounds", () => {
    const { t3Accounts } = classifyNovaDeskQuotas(SAMPLE_QUOTAS);
    const claudeMax = t3Accounts.filter((a) => a.planKey === "claude:max");

    const pooledNone = poolQuotasByPlan(claudeMax, NOW_MS, { resetStrategy: "none" });
    assert.equal(pooledNone.length, 1);
    assert.equal(pooledNone[0].displayLabel, "2 accounts · max");
    assert.equal(pooledNone[0].quota.user, "2 accounts · max");
    const wNone = pooledNone[0].quota.windows.find((w) => w.name === "5 hours");
    assert.equal(wNone.used, 66); // alice 32 + bob held 100 -> 66
    assert.equal(wNone.resetsAt, undefined, "none strategy must omit misleading single resetsAt");
    // Bob's 5h window is held by his exhausted 7-day window (2026-11-25T00:00:00Z):
    // it counts as used, but its wait belongs to the 7-day row, so neither his own
    // 5h reset (02:00, which frees nothing) nor his week's reset sets the 5h time.
    assert.equal(wNone.held, 1);
    assert.equal(wNone.soonestResetAt, "2026-11-21T03:00:00.000Z");
    assert.equal(wNone.latestResetAt, "2026-11-21T03:00:00.000Z");
    assert.equal(wNone.soonestResetCount, 1);
    assert.equal(wNone.resetCoverageComplete, true);

    for (const strategy of ["earliest", "latest", "average"]) {
      const pooled = poolQuotasByPlan(claudeMax, NOW_MS, { resetStrategy: strategy, lang: "zh-CN" });
      assert.equal(
        pooled[0].quota.windows.find((w) => w.name === "5 hours").resetsAt,
        "2026-11-21T03:00:00.000Z",
        `${strategy}: a held account never stretches the 5h reset to its week's reset`,
      );
      // The 7-day row still carries the held account's week reset.
      const weekly = pooled[0].quota.windows.find((w) => w.name === "7 days");
      assert.ok(weekly.latestResetAt >= "2026-11-25T00:00:00.000Z");
    }

    // Incomplete reset coverage (unclocked consumed account, stale or unreadable account)
    // must NOT promise a full-refill ("latest") or aligned timestamp.
    const unclocked = summarizeProviderQuotas(
      [
        { provider: "claude", plan: "pro", windows: [{ name: "5 hours", used: 40, resetsAt: "2026-11-21T03:00:00Z" }] },
        { provider: "claude", plan: "pro", windows: [{ name: "5 hours", used: 60 }] },
      ],
      NOW_MS,
      { resetStrategy: "latest" },
    );
    assert.equal(unclocked.windows[0].resetCoverageComplete, false);
    assert.equal(unclocked.windows[0].allResetsAligned, false);
    assert.equal(unclocked.windows[0].resetsAt, undefined, "latest must omit resetsAt when consumed accounts lack reset times");

    const withUnknown = summarizeProviderQuotas(
      [
        { provider: "claude", plan: "pro", windows: [{ name: "5 hours", used: 40, resetsAt: "2026-11-21T03:00:00Z" }] },
        { provider: "claude", plan: "pro", error: "429", windows: [] },
      ],
      NOW_MS,
      { resetStrategy: "when-aligned" },
    );
    // An unreadable account is left out of the figure (as NovaDesk's mergeQuotas does),
    // so it neither drags the percentage nor hides the counted accounts' refill time.
    assert.equal(withUnknown.unknown, 1);
    assert.equal(withUnknown.windows[0].used, 40);
    assert.equal(withUnknown.windows[0].resetCoverageComplete, true);
    assert.equal(withUnknown.windows[0].allResetsAligned, true);
    assert.equal(withUnknown.windows[0].resetsAt, "2026-11-21T03:00:00.000Z");

    // Stale asOf still excluded in summary
    const summary = summarizeProviderQuotas(
      [
        { provider: "claude", plan: "pro", asOf: "2026-11-20T10:00:00Z", windows: [{ name: "5 hours", used: 95, resetsAt: "2026-11-20T15:00:00Z" }] },
        { provider: "claude", plan: "pro", windows: [{ name: "5 hours", used: 20, resetsAt: "2026-11-21T04:00:00Z" }] },
      ],
      NOW_MS,
    );
    assert.equal(summary.windows[0].used, 20);
  });

  test("an account with nothing used never sets when the pool has all reset", () => {
    // Live shape: a week that just reset reads 0% used with a reset 7 days out.
    // It has nothing to bring back, so the pool's last reset is the used account's.
    const now = Date.parse("2026-11-21T01:00:00Z");
    const quotas = [
      { provider: "claude", plan: "pro", windows: [{ name: "7 days", used: 14, resetsAt: "2026-11-25T20:00:00Z" }] },
      { provider: "claude", plan: "pro", windows: [{ name: "7 days", used: 0, resetsAt: "2026-11-27T23:59:00Z" }] },
      { provider: "claude", plan: "pro", windows: [{ name: "7 days", used: 30, resetsAt: "2026-11-22T06:00:00Z" }] },
    ];
    const latest = summarizeProviderQuotas(quotas, now, { resetStrategy: "latest" }).windows[0];
    assert.equal(latest.accounts, 3);
    assert.equal(latest.used, Math.round((10 * 44) / 3) / 10);
    assert.equal(latest.resetsAt, "2026-11-25T20:00:00.000Z");
    const earliest = summarizeProviderQuotas(quotas, now, { resetStrategy: "earliest" }).windows[0];
    assert.equal(earliest.resetsAt, "2026-11-22T06:00:00.000Z");
    // Nothing used anywhere: nothing to wait for, so no time is shown.
    const fresh = summarizeProviderQuotas([quotas[1], quotas[1]], now, { resetStrategy: "latest" }).windows[0];
    assert.equal(fresh.resetsAt, undefined);
  });

  test("a stale weekly window (its reset already passed) never hides the pool's full-refill time", () => {
    // Shape of the real Claude pool behind the report: one cached account's 7-day
    // window was used up and reset before now, so its reading is stale. The others
    // still have refills to come; the latest of them is the full-refill time.
    const now = Date.parse("2026-11-21T00:50:00Z");
    const quotas = [
      { provider: "claude", plan: "pro", windows: [
        { name: "5 hours", used: 44, resetsAt: "2026-11-21T05:40:00Z" },
        { name: "7 days", used: 32, resetsAt: "2026-11-25T04:00:00Z" },
      ] },
      { provider: "claude", plan: "pro", asOf: "2026-11-18T18:53:18Z", windows: [
        { name: "5 hours", used: 0 },
        { name: "7 days", used: 100, resetsAt: "2026-11-21T00:00:00Z" },
      ] },
      { provider: "claude", plan: "pro", asOf: "2026-11-18T18:53:18Z", windows: [
        { name: "5 hours", used: 0 },
        { name: "7 days", used: 100, resetsAt: "2026-11-21T10:00:00Z" },
      ] },
      { provider: "claude", plan: "pro", asOf: "2026-11-19T16:05:46Z", windows: [
        { name: "5 hours", used: 0 },
        { name: "7 days", used: 0 },
      ] },
      { provider: "claude", plan: "pro", asOf: "2026-11-19T06:31:29Z", windows: [
        { name: "5 hours", used: 0 },
        { name: "7 days", used: 13, resetsAt: "2026-11-25T20:00:00Z" },
      ] },
    ];

    for (const strategy of ["latest", "earliest", "average"]) {
      const weekly = summarizeProviderQuotas(quotas, now, { resetStrategy: strategy })
        .windows.find((w) => w.name === "7 days");
      assert.equal(weekly.stale, 1);
      assert.equal(weekly.accounts, 4);
      assert.equal(weekly.used, Math.round((10 * (32 + 100 + 0 + 13)) / 4) / 10);
      assert.equal(weekly.resetCoverageComplete, true);
      assert.ok(weekly.resetsAt, `${strategy} must show a weekly reset time`);
    }

    const pooled = poolQuotasByPlan(
      quotas.map((quota, i) => ({ key: `k${i}`, canonical: "claude", t3Provider: "claude", quota })),
      now,
      { resetStrategy: "latest", lang: "zh-CN" },
    );
    const payload = buildClaudeUsagePayload(pooled[0].quota, now);
    assert.equal(payload.seven_day.resets_at, "2026-11-25T20:00:00.000Z");
    // The account held by its used-up week (until 10:00Z) counts as used, but its
    // wait is the week's: the 5-hour time is the last real 5-hour reset.
    assert.equal(payload.five_hour.resets_at, "2026-11-21T05:40:00.000Z");
    assert.equal(payload.five_hour.utilization, Math.round((10 * (44 + 100 + 0 + 0 + 0)) / 5) / 10);
  });

  test("configurable resetMergeWindowSecs (seconds & minutes) clusters nearby waves and controls when-aligned strategy", () => {
    const closeQuotas = [
      {
        provider: "claude",
        plan: "max",
        user: "a@example.com",
        windows: [{ name: "5 hours", used: 60, resetsAt: "2026-11-21T02:00:00Z" }],
      },
      {
        provider: "claude",
        plan: "max",
        user: "b@example.com",
        windows: [{ name: "5 hours", used: 80, resetsAt: "2026-11-21T02:00:25Z" }],
      },
    ];
    const itemsClose = classifyNovaDeskQuotas(closeQuotas).t3Accounts;

    // 25s apart <= 30s window -> aligned, emits latestResetAt
    const aligned = poolQuotasByPlan(itemsClose, NOW_MS, {
      resetStrategy: "when-aligned",
      resetMergeWindowSecs: 30,
    });
    const wAligned = aligned[0].quota.windows[0];
    assert.equal(wAligned.allResetsAligned, true);
    assert.equal(wAligned.resetWaves.length, 1);
    assert.equal(wAligned.resetWaves[0].count, 2);
    assert.equal(wAligned.resetWaves[0].restorePercent, 70);
    assert.equal(wAligned.resetsAt, "2026-11-21T02:00:25.000Z");

    // 25s apart > 10s window -> NOT aligned, when-aligned omits resetsAt
    const split10s = poolQuotasByPlan(itemsClose, NOW_MS, {
      resetStrategy: "when-aligned",
      resetMergeWindowSecs: 10,
    });
    const wSplit = split10s[0].quota.windows[0];
    assert.equal(wSplit.allResetsAligned, false);
    assert.equal(wSplit.resetWaves.length, 2);
    assert.equal(wSplit.resetsAt, undefined);

    // Anchor-based clustering prevents chaining (0s, +20s, +40s with 30s window -> [2, 1])
    const waves = clusterResetWaves(
      [
        { ms: NOW_MS + 3_600_000, used: 100 },
        { ms: NOW_MS + 3_620_000, used: 100 },
        { ms: NOW_MS + 3_640_000, used: 100 },
      ],
      3,
      30,
    );
    assert.equal(waves.length, 2);
    assert.equal(waves[0].count, 2);
    assert.equal(waves[0].restorePercent, 67);
    assert.equal(waves[1].count, 1);
    assert.equal(waves[1].restorePercent, 33);

    // Config validation for resetMergeWindowSecs + legacy resetMergeWindowMins conversion
    const store = createConfigStore({ configDir: null });
    assert.equal(store.get().resetMergeWindowSecs, 300);
    assert.equal(store.update({ resetMergeWindowSecs: 0 }).resetMergeWindowSecs, 0);
    assert.equal(store.update({ resetMergeWindowSecs: 30 }).resetMergeWindowSecs, 30);
    assert.equal(store.update({ resetMergeWindowMins: 2 }).resetMergeWindowSecs, 120);
    assert.equal(store.update({ resetMergeWindowSecs: -5 }).resetMergeWindowSecs, 120);
    assert.equal(store.update({ resetMergeWindowSecs: 99999 }).resetMergeWindowSecs, 120);
  });

  test("buildModelGroups groups channels across providers by model family without summing scales", () => {
    const { t3Accounts, otherAccounts } = classifyNovaDeskQuotas(SAMPLE_QUOTAS);
    const cfg = { ...defaultConfig(), excludedPlans: ["claude:pro"] };
    const exposed = selectExposedAccounts(t3Accounts, cfg, NOW_MS);
    const groups = buildModelGroups(t3Accounts, otherAccounts, exposed, cfg, NOW_MS);

    const claudeGroup = groups.find((g) => g.id === "claude");
    assert.ok(claudeGroup);
    // Claude max (synced), Antigravity 3P shared pool (synced), Claude pro (unchecked)
    assert.equal(claudeGroup.channels.some((c) => c.provider === "claude" && c.plan === "max" && c.syncedAccounts === 2), true);
    assert.equal(claudeGroup.channels.some((c) => c.provider === "claude" && c.plan === "pro" && c.syncedAccounts === 0), true);
    const agyClaude = claudeGroup.channels.find((c) => c.provider === "antigravity");
    assert.ok(agyClaude);
    assert.equal(agyClaude.sharedPool, true);
    assert.equal(agyClaude.windows.every((w) => !/gemini/i.test(w.name)), true);

    const codexGroup = groups.find((g) => g.id === "codex");
    assert.ok(codexGroup);
    assert.equal(codexGroup.channels.some((c) => c.provider === "codex"), true);
    assert.equal(codexGroup.channels.some((c) => c.provider === "antigravity" && c.sharedPool), true);

    const geminiGroup = groups.find((g) => g.id === "gemini");
    assert.ok(geminiGroup);
    assert.equal(geminiGroup.channels.length, 1);
    assert.equal(geminiGroup.channels[0].provider, "antigravity");
    assert.equal(geminiGroup.channels[0].windows.every((w) => /gemini/i.test(w.name)), true);

    const otherGroup = groups.find((g) => g.id === "other");
    assert.ok(otherGroup);
    assert.equal(otherGroup.channels.some((c) => c.provider === "workbuddy" && !c.t3Supported), true);
    assert.equal(otherGroup.channels.some((c) => c.provider === "deepseek" && c.balances.length === 1), true);
  });

  test("adaptive auto mode pools providers exceeding threshold while keeping smaller providers expanded", () => {
    const many = [
      ...Array.from({ length: 6 }, (_, i) => ({
        provider: "claude",
        plan: "pro",
        user: `c${i + 1}@example.com`,
        kind: "subscription",
        windows: [{ name: "5 hours", used: 20, resetsAt: "2026-11-21T03:00:00Z" }],
      })),
      {
        provider: "codex",
        plan: "plus",
        user: "x1@example.com",
        kind: "subscription",
        windows: [{ name: "5 hours", used: 10, resetsAt: "2026-11-21T03:00:00Z" }],
      },
      {
        provider: "codex",
        plan: "plus",
        user: "x2@example.com",
        kind: "subscription",
        windows: [{ name: "5 hours", used: 40, resetsAt: "2026-11-21T04:00:00Z" }],
      },
    ];
    const { t3Accounts } = classifyNovaDeskQuotas(many);

    // Default threshold = 4 -> 6 Claude accounts auto-pool to 1; 2 Codex accounts stay expanded (2)
    const cfg4 = { ...defaultConfig(), mode: "auto", autoPoolThreshold: 4 };
    const exp4 = selectExposedAccounts(t3Accounts, cfg4, NOW_MS);
    const claudeOut = exp4.filter((a) => a.canonical === "claude");
    const codexOut = exp4.filter((a) => a.canonical === "codex");
    assert.equal(claudeOut.length, 1);
    assert.equal(claudeOut[0].pooledCount, 6);
    assert.equal(codexOut.length, 2);

    // Threshold = 6 -> 6 Claude accounts stay expanded too
    const cfg6 = { ...defaultConfig(), mode: "auto", autoPoolThreshold: 6 };
    const exp6 = selectExposedAccounts(t3Accounts, cfg6, NOW_MS);
    assert.equal(exp6.filter((a) => a.canonical === "claude").length, 6);

    // Threshold = 1 -> both Claude (6) and Codex (2) auto-pool
    const cfg1 = { ...defaultConfig(), mode: "auto", autoPoolThreshold: 1 };
    const exp1 = selectExposedAccounts(t3Accounts, cfg1, NOW_MS);
    assert.equal(exp1.filter((a) => a.canonical === "claude").length, 1);
    assert.equal(exp1.filter((a) => a.canonical === "codex").length, 1);

    // Config store validates autoPoolThreshold bounds (1..50)
    const store = createConfigStore({ configDir: null });
    assert.equal(store.get().mode, "auto");
    assert.equal(store.get().autoPoolThreshold, 4);
    assert.equal(store.update({ autoPoolThreshold: 6 }).autoPoolThreshold, 6);
    assert.equal(store.update({ autoPoolThreshold: 0 }).autoPoolThreshold, 6);
    assert.equal(store.update({ autoPoolThreshold: 99 }).autoPoolThreshold, 6);
  });
});

describe("T3 Code settings wiring, SECRET_REDACTED handling, and live port switch", () => {
  test("recognizes T3 Code SECRET_REDACTED placeholder and preserves disabled state", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-t3wire-redact-"));
    const settingsPath = path.join(tmpDir, "userdata", "settings.json");
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({ providerInstances: { novadesk: {} } }, null, 2));

    try {
      // Initial sync writes literal key
      const r1 = syncT3CodeHub({
        settingsPath,
        url: "http://127.0.0.1:3478",
        managementKey: "mgp_key_one",
      });
      assert.equal(r1.changed, true);
      assert.ok(r1.wiredKeyHash);

      // Simulate T3 Code moving key to encrypted secret store and writing "••••••"
      const afterT3 = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      afterT3.usageLimitSources[T3_SOURCE_ID].managementKey = T3_SECRET_REDACTED;
      fs.writeFileSync(settingsPath, JSON.stringify(afterT3, null, 2));

      // On NovaDesk restart: inspect sees upToDate=true and sync is a no-op!
      const insp = inspectT3CodeHub({
        settingsPath,
        url: "http://127.0.0.1:3478",
        managementKey: "mgp_key_one",
        lastWiredKeyHash: r1.wiredKeyHash,
      });
      assert.equal(insp.upToDate, true);
      assert.equal(insp.secretManagedByT3, true);

      const r2 = syncT3CodeHub({
        settingsPath,
        url: "http://127.0.0.1:3478",
        managementKey: "mgp_key_one",
        lastWiredKeyHash: r1.wiredKeyHash,
      });
      assert.equal(r2.changed, false);
      assert.equal(r2.status, "up-to-date");

      // If user rotates key -> detected as mismatch and re-written
      const inspRotated = inspectT3CodeHub({
        settingsPath,
        url: "http://127.0.0.1:3478",
        managementKey: "mgp_key_two",
        lastWiredKeyHash: r1.wiredKeyHash,
      });
      assert.equal(inspRotated.upToDate, false);
      assert.equal(inspRotated.keyMatches, false);

      // If user disables hub in T3 Code -> auto sync preserves enabled: false
      const disabledData = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      disabledData.usageLimitSources[T3_SOURCE_ID].enabled = false;
      fs.writeFileSync(settingsPath, JSON.stringify(disabledData, null, 2));

      const rDisabled = syncT3CodeHub({
        settingsPath,
        url: "http://127.0.0.1:3478",
        managementKey: "mgp_key_one",
        lastWiredKeyHash: r1.wiredKeyHash,
      });
      assert.equal(rDisabled.changed, false);
      assert.equal(rDisabled.status, "disabled-in-t3");
      const inspDisabled = inspectT3CodeHub({
        settingsPath,
        url: "http://127.0.0.1:3478",
        managementKey: "mgp_key_one",
        lastWiredKeyHash: r1.wiredKeyHash,
      });
      assert.equal(inspDisabled.disabledInT3, true);
      assert.equal(inspDisabled.upToDate, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("enforces X-UI-Token + Host check, coalesces live fetches, and hot-switches port", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-e2e-"));
    const settingsPath = path.join(tmpDir, "t3", "userdata", "settings.json");
    const novadeskDir = path.join(tmpDir, "novadesk");
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.mkdirSync(novadeskDir, { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({}, null, 2));
    fs.writeFileSync(
      path.join(novadeskDir, "plugins.json"),
      JSON.stringify({ plugins: [{ spec: "github:uiuing/novadesk-t3code-quotas", options: { port: 3478 } }] }),
    );

    let novadeskHits = 0;
    const mockNovaDesk = http.createServer((req, res) => {
      novadeskHits += 1;
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: SAMPLE_QUOTAS }));
      }, 20);
    });
    await new Promise((r) => mockNovaDesk.listen(0, "127.0.0.1", r));
    const novadeskPort = mockNovaDesk.address().port;

    // Reserve a busy port to test 409 conflict handling
    const busyServer = http.createServer((_req, res) => res.end());
    await new Promise((r) => busyServer.listen(0, "127.0.0.1", r));
    const busyPort = busyServer.address().port;

    // Pick a free port for hot-rebind
    const probeServer = http.createServer();
    await new Promise((r) => probeServer.listen(0, "127.0.0.1", r));
    const nextFreePort = probeServer.address().port;
    await new Promise((r) => probeServer.close(r));

    const app = await startServer({
      configDir: novadeskDir,
      portOverride: 0,
      t3SettingsPath: settingsPath,
      hostOptions: {
        novadeskUrl: `http://127.0.0.1:${novadeskPort}`,
        novadeskApiKey: "super-secret-novadesk-key",
        keptOnly: false,
      },
    });

    try {
      const base = `http://127.0.0.1:${app.port}`;
      const key = app.configStore.get().managementKey;

      // Missing X-UI-Token rejected with 403
      const noTok = await fetch(`${base}/api/status`);
      assert.equal(noTok.status, 403);

      // Valid X-UI-Token succeeds and never leaks novadeskApiKey
      const statusRes = await fetch(`${base}/api/status`, {
        headers: { "X-UI-Token": app.uiToken },
      });
      assert.equal(statusRes.status, 200);
      const status = await statusRes.json();
      assert.equal(status.config.novadeskApiKey, undefined);
      assert.equal(status.config.hasNovaDeskApiKey, true);
      assert.equal(status.config.mode, "auto");
      assert.equal(status.config.autoPoolThreshold, 4);
      assert.equal(status.config.resetMergeWindowSecs, 300);
      assert.ok(Array.isArray(status.accountTree) && status.accountTree.length === 4);
      assert.equal(status.accountTree[0].effectiveMode, "auto-per-account");
      assert.ok(Array.isArray(status.modelGroups) && status.modelGroups.length >= 4);

      // Persist resetMergeWindowSecs (e.g., 30 seconds) & autoPoolThreshold via /api/config.
      // Display-only config changes reuse cached quotas and return updated status inline without hitting NovaDesk.
      novadeskHits = 0;
      const rwRes = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: { "X-UI-Token": app.uiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ resetMergeWindowSecs: 30, autoPoolThreshold: 6 }),
      });
      assert.equal(rwRes.status, 200);
      const rwJson = await rwRes.json();
      assert.equal(rwJson.config.resetMergeWindowSecs, 30);
      assert.equal(rwJson.config.autoPoolThreshold, 6);
      assert.equal(rwJson.status.config.resetMergeWindowSecs, 30);
      assert.equal(rwJson.status.totalT3Accounts, 6);
      assert.equal(novadeskHits, 0, "display config changes must not re-fetch NovaDesk");

      // Changing fetch source (keptOnly) invalidates cache; parallel management calls coalesce into 1 fetch.
      await fetch(`${base}/api/config`, {
        method: "POST",
        headers: { "X-UI-Token": app.uiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ keptOnly: true }),
      });
      await fetch(`${base}/api/config`, {
        method: "POST",
        headers: { "X-UI-Token": app.uiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ keptOnly: false }),
      });
      novadeskHits = 0;
      const filesRes = await fetch(`${base}/v0/management/auth-files`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      const { files } = await filesRes.json();
      await Promise.all(
        files.slice(0, 3).map((f) =>
          fetch(`${base}/v0/management/api-call`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              auth_index: f.auth_index,
              method: "GET",
              url: "https://api.anthropic.com/api/oauth/usage",
              header: {},
            }),
          }),
        ),
      );
      assert.equal(novadeskHits, 1, "live cache (30s) should serve follow-up management calls without hitting NovaDesk again");

      // Busy port returns 409 without disturbing active port
      const busyRes = await fetch(`${base}/api/port`, {
        method: "POST",
        headers: { "X-UI-Token": app.uiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ port: busyPort }),
      });
      assert.equal(busyRes.status, 409);

      // Simulate T3 Code redacting managementKey before port switch
      const t3Before = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.ok(t3Before.usageLimitSources?.[T3_CODEX_HTTP_SOURCE_ID]);
      t3Before.usageLimitSources[T3_CODEX_HTTP_SOURCE_ID].managementKey = T3_SECRET_REDACTED;
      fs.writeFileSync(settingsPath, JSON.stringify(t3Before, null, 2));

      // Live switch to nextFreePort succeeds, updates plugins.json & T3 Code settings.json
      const switchRes = await fetch(`${base}/api/port`, {
        method: "POST",
        headers: { "X-UI-Token": app.uiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ port: nextFreePort }),
      });
      assert.equal(switchRes.status, 200);
      assert.equal(app.port, nextFreePort);

      const newHealth = await fetch(`http://127.0.0.1:${nextFreePort}/health`);
      assert.equal(newHealth.status, 200);
      assert.equal((await newHealth.json()).port, nextFreePort);

      const updatedPlugins = JSON.parse(fs.readFileSync(path.join(novadeskDir, "plugins.json"), "utf8"));
      assert.equal(updatedPlugins.plugins[0].options.port, nextFreePort);

      const t3After = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.equal(
        t3After.usageLimitSources[T3_CODEX_HTTP_SOURCE_ID].url,
        `http://127.0.0.1:${nextFreePort}${T3_CODEX_HTTP_PATH}`,
      );
      assert.equal(t3After.usageLimitSources[T3_CODEX_HTTP_SOURCE_ID].managementKey, T3_SECRET_REDACTED);
    } finally {
      await app.close();
      await new Promise((r) => mockNovaDesk.close(r));
      await new Promise((r) => busyServer.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("guards: missing T3 settings returns 404 on /api/t3/wire, invalid JSON untouched, ephemeral CLI detected", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-guard-"));
    const missingPath = path.join(tmpDir, "missing", "settings.json");
    const app = await startServer({
      configDir: null,
      portOverride: 0,
      t3SettingsPath: missingPath,
    });
    try {
      const res = await fetch(`http://127.0.0.1:${app.port}/api/t3/wire`, {
        method: "POST",
        headers: { "X-UI-Token": app.uiToken },
      });
      assert.equal(res.status, 404);
      assert.equal(fs.existsSync(missingPath), false);

      const corruptPath = path.join(tmpDir, "corrupt.json");
      fs.writeFileSync(corruptPath, "{ invalid");
      assert.equal(
        syncT3CodeHub({ settingsPath: corruptPath, url: "http://127.0.0.1:3478", managementKey: "k" }).status,
        "invalid-settings",
      );
      assert.equal(fs.readFileSync(corruptPath, "utf8"), "{ invalid");

      assert.equal(
        resolveT3SettingsPath({ T3CODE_HOME: "~/my-t3" }, "/Users/test"),
        "/Users/test/my-t3/userdata/settings.json",
      );
      fs.writeFileSync(
        path.join(tmpDir, "plugins.json"),
        JSON.stringify({ plugins: [{ spec: "github:uiuing/novadesk-t3code-quotas", options: { port: 3478 } }] }),
      );
      assert.equal(isEphemeralCliPort({ configDir: tmpDir, runningPort: 3478 }), false);
      assert.equal(isEphemeralCliPort({ configDir: tmpDir, runningPort: 59999 }), true);
      assert.equal(removeT3CodeHub({ settingsPath: missingPath }).status, "t3-not-found");
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("i18n, count chip and reset pick", () => {
  // Mirrors T3 Code's accountInitials() in UsageLimitsPooled.tsx.
  const initials = (email) => {
    const [local = "", domain = ""] = email.split("@");
    return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
  };

  test("merged rows use clean labels without synthetic @ placeholders", () => {
    const label5 = formatMergedLabel({ count: 5, plan: "Max", lang: "en" });
    assert.equal(label5, "5 accounts · Max");
    assert.equal(initials(label5), "5");
    assert.ok(!label5.includes("@"));

    const label12Plan = formatMergedLabel({ count: 12, plan: "pro", lang: "zh-CN" });
    assert.equal(label12Plan, "pro · 12 个账号");
    assert.equal(initials(label12Plan), "P");
    assert.ok(!label12Plan.includes("@"));

    const label12NoPlan = formatMergedLabel({ count: 12, plan: "", lang: "zh-TW" });
    assert.equal(label12NoPlan, "×12 個帳號");
    assert.equal(initials(label12NoPlan), "×");
    assert.ok(!label12NoPlan.includes("@"));

    const many = Array.from({ length: 12 }, (_, i) => ({
      provider: "claude", plan: "max", user: `u${i}@example.com`,
      windows: [{ name: "5 hours", used: 10, resetsAt: i === 0 ? "2026-11-21T02:00:00Z" : "2026-11-21T05:00:00Z" }],
    }));
    const { t3Accounts } = classifyNovaDeskQuotas(many, { lang: "zh-CN" });
    const exposed = selectExposedAccounts(
      t3Accounts,
      { ...defaultConfig(), mode: "auto", pooledResetStrategy: "latest" },
      NOW_MS,
      { lang: "zh-CN" },
    );
    assert.equal(exposed.length, 1);
    assert.equal(exposed[0].displayLabel, "max · 12 个账号（全部重置）");
    const files = buildAuthFilesResponse(exposed).files;
    assert.equal(files[0].email, "max · 12 个账号（全部重置）");
    assert.equal(initials(files[0].email), "M");
  });

  test("language resolution and reset pick normalization", () => {
    assert.equal(normalizeLang("zh"), "zh-CN");
    assert.equal(normalizeLang("zh-Hant-TW"), "zh-TW");
    assert.equal(normalizeLang("zh_HK.UTF-8"), "zh-TW");
    assert.equal(normalizeLang("ja"), "en");
    assert.equal(resolveLang({ language: "zh-TW", novadeskLang: "en" }, {}), "zh-TW");
    assert.equal(resolveLang({ language: "auto", novadeskLang: "zh" }, {}), "zh-CN");
    assert.equal(resolveLang({ language: "auto" }, { LANG: "en_US.UTF-8" }), "en");

    const base = defaultConfig();
    assert.equal(base.pooledResetStrategy, "when-aligned");
    assert.equal(base.pooledResetPick, "latest");
    assert.equal(base.language, "auto");
    const on = normalizeConfig({ pooledResetStrategy: "average" }, base);
    assert.equal(on.pooledResetPick, "average");
    const off = normalizeConfig({ pooledResetStrategy: "when-aligned" }, on);
    assert.equal(off.pooledResetPick, "average", "switching off remembers the pick");
    assert.equal(normalizeConfig({ language: "xx", novadeskLang: "zh-TW" }, base).language, "auto");
    assert.equal(normalizeConfig({ novadeskLang: "zh-Hant" }, base).novadeskLang, "zh-TW");
  });

  test("control page script parses and ships all three languages", () => {
    const html = renderUiHtml({ uiToken: "tok</script>" });
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    assert.doesNotThrow(() => new Function(script));
    assert.ok(!script.includes("tok</script>"));
    for (const word of ["显示方式", "顯示方式", "Display"]) assert.ok(html.includes(word));
  });
});

describe("cache source safety & mutation serialization", () => {
  test("rejects superseded old-source fetches, isolates ?live=1, and preserves 503 error on display save", async () => {
    let releaseOldFetch;
    const oldFetchDone = new Promise((r) => { releaseOldFetch = r; });
    let failNew = false;

    const fakeFetch = async (url) => {
      if (url.startsWith("http://old-novadesk.local")) {
        await oldFetchDone;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ provider: "claude", plan: "pro", user: "old@example.com", windows: [{ name: "5 hours", used: 10 }] }],
          }),
        };
      }
      if (failNew) {
        return { ok: false, status: 503, text: async () => "down" };
      }
      const isLive = !url.includes("kept=1");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{
            provider: "claude",
            plan: isLive ? "max" : "pro",
            user: isLive ? "live@example.com" : "kept@example.com",
            windows: [{ name: "5 hours", used: 20 }],
          }],
        }),
      };
    };

    const app = await startServer({
      configDir: null,
      portOverride: 0,
      t3SettingsPath: null,
      fetchImpl: fakeFetch,
      hostOptions: { novadeskUrl: "http://old-novadesk.local", keptOnly: true },
    });

    try {
      const base = `http://127.0.0.1:${app.port}`;
      const hdr = { "X-UI-Token": app.uiToken };
      const jsonHdr = { ...hdr, "Content-Type": "application/json" };

      // Start a slow fetch on old-novadesk.local
      const oldStatusPromise = fetch(`${base}/api/status`, { headers: hdr });
      await new Promise((r) => setTimeout(r, 15));

      // Switch to new-novadesk.local BEFORE old fetch finishes
      const swRes = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: jsonHdr,
        body: JSON.stringify({ novadeskUrl: "http://new-novadesk.local" }),
      });
      const swJson = await swRes.json();
      assert.equal(swJson.status, undefined, "source change must not inline old status");

      // Let the old fetch finish late — it must NOT pollute the new source's cache
      releaseOldFetch();
      const oldStatus = await (await oldStatusPromise).json();
      assert.equal(oldStatus.config.novadeskUrl, "http://old-novadesk.local", "GET status must pair its tree with the same request config snapshot");

      // Display save now must NOT inline old-novadesk accounts under new-novadesk URL
      const saveAfterOld = await (await fetch(`${base}/api/config`, {
        method: "POST",
        headers: jsonHdr,
        body: JSON.stringify({ mode: "pooled" }),
      })).json();
      assert.equal(saveAfterOld.status, undefined, "superseded old-source fetch must not populate cache for new source");

      // ?live=1 must NOT populate the keptOnly cache used by inline config status
      const liveStatus = await (await fetch(`${base}/api/status?live=1`, { headers: hdr })).json();
      assert.equal(liveStatus.exposed[0].displayLabel, "live@example.com");
      const saveAfterLive = await (await fetch(`${base}/api/config`, {
        method: "POST",
        headers: jsonHdr,
        body: JSON.stringify({ mode: "auto" }),
      })).json();
      assert.equal(saveAfterLive.status, undefined, "?live=1 cache must not be mistaken for keptOnly snapshot");

      // Warm keptOnly cache, then trigger a 503 manual refresh
      const warm = await (await fetch(`${base}/api/status`, { headers: hdr })).json();
      assert.equal(warm.exposed[0].displayLabel, "kept@example.com");
      failNew = true;
      const errStatus = await (await fetch(`${base}/api/status?refresh=1`, { headers: hdr })).json();
      assert.match(errStatus.novadeskError, /503/);

      // Follow-up display save must preserve the 503 error instead of reviving stale quotas
      const saveAfterErr = await (await fetch(`${base}/api/config`, {
        method: "POST",
        headers: jsonHdr,
        body: JSON.stringify({ mode: "per-account" }),
      })).json();
      assert.match(saveAfterErr.status.novadeskError, /503/);
      assert.equal(saveAfterErr.status.exposedCount, 0);
    } finally {
      await app.close();
    }
  });

  test("serializes concurrent /api/port and /api/config key rotation so T3 settings keep new port + new key", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-race-"));
    const settingsPath = path.join(tmpDir, "settings.json");
    fs.writeFileSync(settingsPath, JSON.stringify({ usageLimitSources: {} }));

    const probe = http.createServer();
    await new Promise((r) => probe.listen(0, "127.0.0.1", r));
    const nextPort = probe.address().port;
    await new Promise((r) => probe.close(r));

    const app = await startServer({
      configDir: tmpDir,
      portOverride: 0,
      t3SettingsPath: settingsPath,
      hostOptions: { autoWireT3Code: true },
    });

    try {
      const oldPort = app.port;
      const oldUrl = `http://127.0.0.1:${oldPort}`;
      const jsonHdr = { "X-UI-Token": app.uiToken, "Content-Type": "application/json" };

      // Start key rotation request on oldPort (passes Host check), hold its body open
      // until /api/port finishes switching to nextPort, then finish sending the body.
      const keyReqPromise = new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: oldPort,
            path: "/api/config",
            method: "POST",
            headers: jsonHdr,
          },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () =>
              resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }),
            );
          },
        );
        req.on("error", reject);
        req.write('{"regenerateKey":');
        setTimeout(() => {
          req.end("true}");
        }, 40);
      });

      await new Promise((r) => setTimeout(r, 10));
      const portRes = await fetch(`${oldUrl}/api/port`, {
        method: "POST",
        headers: jsonHdr,
        body: JSON.stringify({ port: nextPort }),
      });
      const keyRes = await keyReqPromise;
      assert.equal(portRes.status, 200);
      assert.equal(keyRes.status, 200);
      const keyJson = keyRes.json;

      const t3 = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      const src = t3.usageLimitSources[T3_CODEX_HTTP_SOURCE_ID];
      assert.equal(
        src.url,
        `http://127.0.0.1:${nextPort}${T3_CODEX_HTTP_PATH}`,
        "T3 Code settings must never regress to the old port",
      );
      assert.equal(src.managementKey, keyJson.config.managementKey, "T3 Code settings must keep the rotated key");
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("remote NovaDesk providers and non-native provider carrier", () => {
  test("maps remote-prefixed providers (<remote>/<provider>) to native T3 groups without colliding with local accounts", () => {
    assert.deepEqual(mapProvider("ram/codex"), { canonical: "codex", t3Provider: "codex", remotePrefix: "ram" });
    assert.deepEqual(mapProvider("edge/agy-cli"), { canonical: "antigravity", t3Provider: "antigravity", remotePrefix: "edge" });
    assert.deepEqual(mapProvider("ram/claude"), { canonical: "claude", t3Provider: "claude", remotePrefix: "ram" });
    assert.equal(mapProvider("ram/devin"), null);

    const quotas = [
      {
        provider: "codex",
        name: "Codex",
        kind: "subscription",
        plan: "team",
        user: "same@example.com · Team",
        windows: [
          { name: "5 hours", used: 20, remaining: 80, resetsAt: "2026-11-21T04:00:00Z" },
          { name: "7 days", used: 10, remaining: 90, resetsAt: "2026-11-27T00:00:00Z" },
        ],
      },
      {
        provider: "ram/codex",
        name: "Codex · RAM",
        kind: "subscription",
        plan: "team",
        user: "same@example.com · Team",
        windows: [
          { name: "5 hours", used: 35, remaining: 65, resetsAt: "2026-11-21T05:00:00Z" },
          { name: "7 days", used: 15, remaining: 85, resetsAt: "2026-11-27T00:00:00Z" },
        ],
      },
      {
        provider: "ram/agy-cli",
        name: "Antigravity · RAM",
        kind: "subscription",
        user: "g@gmail.com",
        windows: [
          { name: "Gemini · 5 hours", pool: "Gemini", used: 12, remaining: 88, resetsAt: "2026-11-21T04:00:00Z" },
        ],
      },
    ];

    const { t3Accounts, otherAccounts } = classifyNovaDeskQuotas(quotas, { lang: "zh-CN" });
    assert.equal(t3Accounts.length, 3);
    assert.equal(otherAccounts.length, 0);

    const [localCodex, ramCodex, ramAgy] = t3Accounts;
    assert.equal(localCodex.key, "codex:same@example.com · team:");
    assert.equal(ramCodex.key, "codex:same@example.com · team:ram");
    assert.equal(ramCodex.displayLabel, "same@example.com · Team（来自 RAM）");
    assert.equal(ramAgy.t3Provider, "antigravity");
    assert.equal(ramAgy.displayLabel, "g@gmail.com（来自 RAM）");

    const auth = buildAuthFilesResponse(t3Accounts);
    assert.equal(auth.files.length, 3);
    assert.equal(auth.files[0].email, "same@example.com · Team");
    assert.equal(auth.files[1].email, "same@example.com · Team（来自 RAM）");
    assert.notEqual(auth.files[0].id_token.chatgpt_account_id, auth.files[1].id_token.chatgpt_account_id);
    assert.equal(auth.files[2].provider, "antigravity");
    assert.ok(auth.files[2].project_id);
  });

  test("carries non-native providers into synthetic NovaDesk Claude account when enabled and respects toggle", () => {
    const quotas = [
      SAMPLE_QUOTAS[3], // codex
      {
        provider: "workbuddy",
        name: "WorkBuddy",
        kind: "subscription",
        user: "再睡五分钟吧",
        windows: [
          { name: "Credits", used: 72.9, remaining: 27.1, resetsAt: "2026-11-30T15:59:59Z" },
          { name: "Total credits", used: 5.8, remaining: 94.2, resetsAt: "2026-11-30T15:59:59Z" },
        ],
      },
      {
        provider: "workbuddy",
        name: "WorkBuddy",
        kind: "subscription",
        user: "另一个中文号",
        windows: [{ name: "Credits", used: 10, remaining: 90, resetsAt: "2026-11-30T15:59:59Z" }],
      },
      {
        provider: "ram/devin",
        name: "Devin · RAM",
        kind: "subscription",
        user: "u@example.com",
        windows: [{ name: "7 days", used: 22, remaining: 78, resetsAt: "2026-11-29T08:00:00Z" }],
      },
      {
        provider: "zcode",
        name: "ZCode",
        kind: "subscription",
        error: "no plan",
        windows: [],
      },
      {
        provider: "ram/~keys",
        name: "RAM",
        kind: "plan",
        windows: [{ unlimited: true, name: "Limit", used: 0, remaining: 100 }],
      },
    ];

    const { t3Accounts, otherAccounts } = classifyNovaDeskQuotas(quotas, { lang: "zh-CN" });
    assert.equal(t3Accounts.length, 1);
    assert.equal(otherAccounts.length, 5);

    const carrier = buildOtherProvidersCarrier(otherAccounts, NOW_MS);
    assert.ok(carrier);
    assert.equal(carrier.key, OTHER_CARRIER_KEY);
    assert.equal(carrier.carriedCount, 3, "should skip errored zcode and unlimited ram/~keys");

    // Default target is "http": CLIProxyAPI only carries native codex; other accounts go to HTTP source
    const exposedHttp = selectExposedAccounts(t3Accounts, defaultConfig(), NOW_MS, {
      lang: "zh-CN",
      otherAccounts,
    });
    assert.equal(exposedHttp.length, 1);
    const httpPayload = buildHttpQuotaResponse(exposedHttp, otherAccounts, {
      target: "http",
      showAccountNames: true,
      nowMs: NOW_MS,
    });
    assert.equal(httpPayload.version, 1);
    assert.equal(httpPayload.accounts.length, 3);
    assert.deepEqual(
      httpPayload.accounts.map((a) => a.label),
      ["WorkBuddy · 再睡五分钟吧", "WorkBuddy · 另一个中文号", "Devin · RAM"],
    );
    assert.equal(httpPayload.accounts[0].windows.length, 2, "HTTP quota source preserves all drawable windows");

    const exposedGrok = selectExposedAccounts(
      t3Accounts,
      { ...defaultConfig(), otherProvidersT3Target: "grok" },
      NOW_MS,
      {
        lang: "zh-CN",
        otherAccounts,
      },
    );
    // Grok target: 1 native codex + 3 individual xai accounts
    assert.equal(exposedGrok.length, 4);
    const grokAuth = buildAuthFilesResponse(exposedGrok, { showAccountNames: true });
    const xaiFiles = grokAuth.files.filter((f) => f.provider === "xai");
    assert.equal(xaiFiles.length, 3);
    assert.deepEqual(
      xaiFiles.map((f) => f.id),
      ["WorkBuddy · 再睡五分钟吧", "WorkBuddy · 另一个中文号", "Devin · RAM"],
    );
    assert.equal(xaiFiles.every((f) => f.email === undefined), true);
    const codexFile = grokAuth.files.find((f) => f.provider === "codex");
    assert.equal(codexFile.id, "codex@example.com");
    assert.equal(codexFile.email, undefined);
    const grokReply = handleManagementApiCall(
      exposedGrok,
      { auth_index: xaiFiles[0].auth_index, url: "https://cli-chat-proxy.grok.com/v1/billing?format=credits" },
      NOW_MS,
    );
    assert.equal(grokReply.status_code, 200);
    const grokBody = JSON.parse(grokReply.body);
    assert.equal(grokBody.config.creditUsagePercent, 72.9);
    assert.equal(grokBody.config.currentPeriod.type, "USAGE_PERIOD_TYPE_CUSTOM");
    assert.equal(grokBody.config.currentPeriod.start, undefined, "unknown window duration must not fabricate start=now");

    const devinReply = handleManagementApiCall(
      exposedGrok,
      { auth_index: xaiFiles[2].auth_index, url: "https://cli-chat-proxy.grok.com/v1/billing?format=credits" },
      NOW_MS,
    );
    const devinBody = JSON.parse(devinReply.body);
    assert.equal(devinBody.config.currentPeriod.type, "USAGE_PERIOD_TYPE_CUSTOM");
    assert.ok(devinBody.config.currentPeriod.start, "known 7-day window keeps accurate start time");

    // Claude target: single synthetic "NovaDesk" account with weekly_scoped limits
    const exposedClaude = selectExposedAccounts(
      t3Accounts,
      { ...defaultConfig(), otherProvidersT3Target: "claude" },
      NOW_MS,
      { lang: "zh-CN", otherAccounts },
    );
    assert.equal(exposedClaude.length, 2);
    const auth = buildAuthFilesResponse(exposedClaude);
    const carrierAuth = auth.files.find((f) => f.auth_index === OTHER_CARRIER_KEY);
    assert.deepEqual(carrierAuth, {
      id: "NovaDesk",
      auth_index: OTHER_CARRIER_KEY,
      provider: "claude",
      disabled: false,
    });

    const reply = handleManagementApiCall(
      exposedClaude,
      { auth_index: OTHER_CARRIER_KEY, url: "https://api.anthropic.com/api/oauth/usage" },
      NOW_MS,
    );
    assert.equal(reply.status_code, 200);
    const body = JSON.parse(reply.body);
    assert.equal(body.limits.length, 3);
    assert.equal(body.limits[0].percent, 72.9);
    // Two Chinese WorkBuddy names share the ASCII slug "workbuddy_", so second gets " #2"
    assert.equal(body.limits[0].scope.model.display_name, "WorkBuddy · 再睡五分钟吧");
    assert.equal(body.limits[1].scope.model.display_name, "WorkBuddy · 另一个中文号 #2");
    assert.equal(body.limits[2].scope.model.display_name, "Devin · RAM");

    // Antigravity target: single synthetic "NovaDesk" account with custom groups buckets
    const exposedAgy = selectExposedAccounts(
      t3Accounts,
      { ...defaultConfig(), otherProvidersT3Target: "antigravity" },
      NOW_MS,
      { lang: "zh-CN", otherAccounts },
    );
    assert.equal(exposedAgy.length, 2);
    const agyAuth = buildAuthFilesResponse(exposedAgy);
    const agyCarrier = agyAuth.files.find((f) => f.auth_index === OTHER_ANTIGRAVITY_CARRIER_KEY);
    assert.deepEqual(agyCarrier, {
      id: "NovaDesk",
      auth_index: OTHER_ANTIGRAVITY_CARRIER_KEY,
      provider: "antigravity",
      disabled: false,
      project_id: "novadesk-other-providers",
    });
    const agyReply = handleManagementApiCall(
      exposedAgy,
      {
        auth_index: OTHER_ANTIGRAVITY_CARRIER_KEY,
        url: "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
      },
      NOW_MS,
    );
    assert.equal(agyReply.status_code, 200);
    const agyBody = JSON.parse(agyReply.body);
    assert.equal(agyBody.groups.length, 3);
    assert.equal(agyBody.groups[0].displayName, "WorkBuddy · 再睡五分钟吧");
    assert.equal(agyBody.groups[0].buckets[0].displayName, "Credits");
    assert.equal(agyBody.groups[2].displayName, "Devin · RAM");
    assert.equal(agyBody.groups[2].buckets[0].window, "weekly");

    // Off target (and legacy includeOtherProvidersInT3: false)
    assert.equal(buildOtherProviderExports(otherAccounts, "off", NOW_MS).length, 0);
    const exposedOff = selectExposedAccounts(
      t3Accounts,
      { ...defaultConfig(), otherProvidersT3Target: "off" },
      NOW_MS,
      { lang: "zh-CN", otherAccounts },
    );
    assert.equal(exposedOff.length, 1);
  });

  test("separates Antigravity into dedicated Antigravity HTTP source, isolates NovaDesk other HTTP source, and supports multi-instance binding", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-http-quota-"));
    const settingsPath = path.join(tmpDir, "t3", "userdata", "settings.json");
    const novadeskDir = path.join(tmpDir, "novadesk");
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.mkdirSync(novadeskDir, { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          providerInstances: {
            antigravity_disabled: { driver: "antigravity", enabled: false },
            antigravity: { driver: "antigravity", displayName: "Antigravity_Ultra", enabled: true },
          },
        },
        null,
        2,
      ),
    );

    const quotas = [
      SAMPLE_QUOTAS[3], // codex
      {
        provider: "antigravity-bridge",
        name: "antigravity-bridge",
        kind: "subscription",
        user: "checkwang9@gmail.com",
        windows: [
          { name: "Gemini · 7 days", used: 8.92, remaining: 91.08, resetsAt: "2026-11-28T00:00:00Z" },
          { name: "Gemini · 5 hours", used: 1.0, remaining: 99.0, resetsAt: "2026-11-21T05:00:00Z" },
          { name: "Claude & GPT · 7 days", used: 0, remaining: 100 },
          { name: "Claude & GPT · 5 hours", used: 0, remaining: 100 },
        ],
      },
      {
        provider: "antigravity-bridge",
        name: "antigravity-bridge",
        kind: "subscription",
        user: "renhaha6",
        windows: [
          { name: "Gemini · 7 days", used: 0.13, remaining: 99.87 },
          { name: "Gemini · 5 hours", used: 0, remaining: 100 },
        ],
      },
      {
        provider: "qoder-cn",
        name: "Qoder CN",
        kind: "subscription",
        user: "uuid-1234",
        windows: [{ name: "Add-on credits", used: 55.7, remaining: 44.3 }],
      },
    ];

    assert.equal(mapProvider("antigravity-bridge")?.canonical, "antigravity");
    assert.equal(
      resolveAntigravityInstanceId({ settingsPath, configuredInstanceId: "auto" }),
      "antigravity",
    );
    assert.equal(resolveAntigravityInstanceId({ settingsPath, configuredInstanceId: "none" }), "");

    const srv = await startServer({
      configDir: novadeskDir,
      t3SettingsPath: settingsPath,
      portOverride: 0,
      hostOptions: { sidebarHttpSync: false },
      now: () => NOW_MS,
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: quotas }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    try {
      const cfg = srv.configStore.get();
      // Auto-wire writes cliproxy hub + dedicated Antigravity HTTP source + NovaDesk Other HTTP source
      const wiredSettings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.equal(wiredSettings.usageLimitSources[T3_SOURCE_ID].kind, "cliproxy");
      assert.equal(wiredSettings.usageLimitSources[T3_ANTIGRAVITY_HTTP_SOURCE_ID].kind, "http");
      assert.equal(wiredSettings.usageLimitSources[T3_ANTIGRAVITY_HTTP_SOURCE_ID].label, "Antigravity");
      assert.equal(
        wiredSettings.usageLimitSources[T3_ANTIGRAVITY_HTTP_SOURCE_ID].url,
        `http://127.0.0.1:${srv.port}${T3_ANTIGRAVITY_HTTP_PATH}`,
      );
      assert.equal(wiredSettings.usageLimitSources[T3_HTTP_SOURCE_ID].kind, "http");
      assert.equal(wiredSettings.usageLimitSources[T3_HTTP_SOURCE_ID].label, "NovaDesk");
      assert.equal(
        wiredSettings.usageLimitSources[T3_HTTP_SOURCE_ID].url,
        `http://127.0.0.1:${srv.port}${T3_HTTP_PATH}`,
      );
      assert.deepEqual(Object.keys(wiredSettings.usageLimitSources), [
        T3_SOURCE_ID,
        T3_ANTIGRAVITY_HTTP_SOURCE_ID,
        T3_HTTP_SOURCE_ID,
      ]);

      // Even if an older v0.3.0 settings.json had novadesk-http-quotas before novadesk-antigravity-quotas,
      // syncT3CodeHub reorders Antigravity above NovaDesk while preserving •••••• secrets.
      fs.writeFileSync(
        settingsPath,
        JSON.stringify(
          {
            ...wiredSettings,
            usageLimitSources: {
              [T3_SOURCE_ID]: { ...wiredSettings.usageLimitSources[T3_SOURCE_ID], managementKey: T3_SECRET_REDACTED },
              [T3_HTTP_SOURCE_ID]: { ...wiredSettings.usageLimitSources[T3_HTTP_SOURCE_ID], managementKey: T3_SECRET_REDACTED },
              [T3_ANTIGRAVITY_HTTP_SOURCE_ID]: { ...wiredSettings.usageLimitSources[T3_ANTIGRAVITY_HTTP_SOURCE_ID], managementKey: T3_SECRET_REDACTED },
            },
          },
          null,
          2,
        ),
      );
      const reordered = syncT3CodeHub({
        settingsPath,
        url: `http://127.0.0.1:${srv.port}`,
        managementKey: cfg.managementKey,
        lastWiredKeyHash: cfg.lastWiredKeyHash,
      });
      assert.equal(reordered.changed, true);
      const afterReorder = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.deepEqual(Object.keys(afterReorder.usageLimitSources), [
        T3_SOURCE_ID,
        T3_ANTIGRAVITY_HTTP_SOURCE_ID,
        T3_HTTP_SOURCE_ID,
      ]);
      assert.equal(afterReorder.usageLimitSources[T3_ANTIGRAVITY_HTTP_SOURCE_ID].managementKey, T3_SECRET_REDACTED);

      // 401 without Bearer token on both HTTP endpoints
      assert.equal((await fetch(`http://127.0.0.1:${srv.port}${T3_ANTIGRAVITY_HTTP_PATH}`)).status, 401);
      assert.equal((await fetch(`http://127.0.0.1:${srv.port}${T3_HTTP_PATH}`)).status, 401);

      // CLIProxyAPI auth-files excludes antigravity so T3 Code 0.1.13+ has no unreadProviders notice
      const authRes = await fetch(`http://127.0.0.1:${srv.port}/v0/management/auth-files`, {
        headers: { Authorization: `Bearer ${cfg.managementKey}` },
      });
      assert.equal(authRes.status, 200);
      const authBody = await authRes.json();
      assert.equal(authBody.files.length, 1);
      assert.equal(authBody.files[0].provider, "codex");

      // Dedicated Antigravity HTTP source returns ONLY Antigravity with clean account labels
      const agyRes = await fetch(`http://127.0.0.1:${srv.port}${T3_ANTIGRAVITY_HTTP_PATH}`, {
        headers: { Authorization: `Bearer ${cfg.managementKey}` },
      });
      assert.equal(agyRes.status, 200);
      const agyBody = await agyRes.json();
      assert.equal(agyBody.version, 1);
      assert.equal(agyBody.accounts.length, 2);
      assert.equal(agyBody.accounts[0].label, "checkwang9@gmail.com");
      assert.equal(agyBody.accounts[0].providerInstanceId, "antigravity");
      assert.equal(agyBody.accounts[0].windows.length, 4);
      assert.equal(agyBody.accounts[0].windows[0].kind, "session");
      assert.equal(agyBody.accounts[0].windows[0].label, "Session");
      assert.equal(agyBody.accounts[0].windows[0].windowDurationMins, 300);
      assert.equal(agyBody.accounts[0].windows[1].kind, "weekly");
      assert.equal(agyBody.accounts[0].windows[1].label, "Weekly");
      assert.equal(agyBody.accounts[0].windows[1].windowDurationMins, 10080);
      assert.equal(agyBody.accounts[0].windows[2].label, "Claude & GPT session");
      assert.equal("resetsAt" in agyBody.accounts[0].windows[2], false, "must omit resetsAt when absent");
      assert.equal(agyBody.accounts[0].windows[3].label, "Claude & GPT weekly");
      assert.equal(agyBody.accounts[1].label, "renhaha6");
      assert.equal(agyBody.accounts[1].providerInstanceId, "antigravity");

      // NovaDesk Other HTTP source returns ONLY non-native providers (no Antigravity mixed in)
      const httpRes = await fetch(`http://127.0.0.1:${srv.port}${T3_HTTP_PATH}`, {
        headers: { Authorization: `Bearer ${cfg.managementKey}` },
      });
      assert.equal(httpRes.status, 200);
      const httpBody = await httpRes.json();
      assert.equal(httpBody.version, 1);
      assert.equal(httpBody.accounts.length, 1);
      assert.equal(httpBody.accounts[0].label, "Qoder CN");
      assert.equal("providerInstanceId" in httpBody.accounts[0], false);

      // Multi-instance Antigravity auto-matching + explicit antigravityInstanceMap override.
      // Custom displayName wins over stale historical instanceId slugs after renaming in T3 Code.
      const multiInstances = [
        { id: "antigravity_2", displayName: "Antigravity_Pro_Outlook", enabled: true },
        { id: "antigravity_agy_outlook", displayName: "AGY-Ultra", enabled: true },
        { id: "antigravity", displayName: "Antigravity_Out", enabled: false },
      ];
      const classifiedMulti = classifyNovaDeskQuotas([
        { provider: "antigravity-bridge", user: "outlook", windows: [{ name: "Gemini · 5 hours", used: 10 }] },
        { provider: "antigravity-bridge", user: "wang", windows: [{ name: "Gemini · 5 hours", used: 20 }] },
        { provider: "antigravity-bridge", user: "renhaha6", windows: [{ name: "Gemini · 5 hours", used: 30 }] },
      ]).t3Accounts;
      assert.equal(
        resolveAccountAntigravityInstanceId({
          item: classifiedMulti[0],
          instances: multiInstances,
        }),
        "antigravity_2",
        "matches custom displayName rather than stale renamed instanceId",
      );
      assert.equal(
        resolveAccountAntigravityInstanceId({
          item: classifiedMulti[1],
          instances: multiInstances,
        }),
        "",
        "ambiguous account stays unbound until mapped when multiple instances exist",
      );
      assert.equal(
        resolveAccountAntigravityInstanceId({
          item: classifiedMulti[1],
          instances: multiInstances,
          instanceMap: { [classifiedMulti[1].key]: "antigravity_2" },
        }),
        "antigravity_2",
      );
      assert.equal(
        resolveAccountAntigravityInstanceId({
          item: classifiedMulti[0],
          instances: multiInstances,
          instanceMap: { [classifiedMulti[0].key]: "none" },
        }),
        "",
      );

      // Switching otherProvidersT3Target to "off" removes novadesk-http-quotas while keeping Antigravity card
      const offRes = await fetch(`http://127.0.0.1:${srv.port}/api/config`, {
        method: "POST",
        headers: { "X-UI-Token": srv.uiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ otherProvidersT3Target: "off" }),
      });
      assert.equal(offRes.status, 200);
      const afterOff = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.ok(afterOff.usageLimitSources[T3_ANTIGRAVITY_HTTP_SOURCE_ID], "Antigravity source stays wired");
      assert.equal(afterOff.usageLimitSources[T3_HTTP_SOURCE_ID], undefined, "empty NovaDesk HTTP source removed");
      assert.equal(listAntigravityInstances({ settingsPath }).length, 2);

      // Remove cleans up all managed entries
      const rem = removeT3CodeHub({ settingsPath });
      assert.equal(rem.changed, true);
      const afterRemove = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.equal(afterRemove.usageLimitSources, undefined);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("v0.5.0: syncs Codex, Antigravity, and bound non-native providers to top-right sidebar via dedicated HTTP sources without empty warnings", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-sidebar-http-"));
    const settingsPath = path.join(tmpDir, "t3", "userdata", "settings.json");
    const novadeskDir = path.join(tmpDir, "novadesk");
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.mkdirSync(novadeskDir, { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          providerInstances: {
            codex: { driver: "codex", displayName: "Codex", enabled: true },
            claudeAgent: { driver: "claudeAgent", displayName: "Claude", enabled: true },
            antigravity_agy_outlook: { driver: "antigravity", displayName: "AGY-Ultra", enabled: true },
            antigravity_2: { driver: "antigravity", displayName: "Antigravity_Pro", enabled: true },
          },
        },
        null,
        2,
      ),
    );

    const quotas = [
      {
        provider: "ram/codex",
        name: "Codex · RAM",
        kind: "subscription",
        plan: "team",
        user: "team1@example.com",
        windows: [
          { name: "5 hours", used: 10, remaining: 90, resetsAt: "2026-11-21T04:00:00Z" },
          { name: "7 days", used: 20, remaining: 80, resetsAt: "2026-11-27T00:00:00Z" },
        ],
      },
      {
        provider: "ram/codex",
        name: "Codex · RAM",
        kind: "subscription",
        plan: "team",
        user: "team2@example.com",
        windows: [
          { name: "5 hours", used: 30, remaining: 70, resetsAt: "2026-11-21T04:02:00Z" },
          { name: "7 days", used: 40, remaining: 60, resetsAt: "2026-11-27T00:01:00Z" },
        ],
      },
      {
        provider: "antigravity-bridge",
        name: "antigravity-bridge",
        kind: "subscription",
        user: "ULTR",
        windows: [
          { name: "Gemini · 7 days", used: 12, remaining: 88, resetsAt: "2026-11-28T00:00:00Z" },
          { name: "Gemini · 5 hours", used: 5, remaining: 95, resetsAt: "2026-11-21T05:00:00Z" },
        ],
      },
      {
        provider: "ram/devin",
        name: "Devin · RAM",
        kind: "subscription",
        user: "devin-user",
        windows: [{ name: "7 days", used: 10, remaining: 90, resetsAt: "2026-11-27T00:00:00Z" }],
      },
      {
        provider: "qoder-cn",
        name: "Qoder CN",
        kind: "subscription",
        user: "uuid-1234",
        windows: [{ name: "Add-on credits", used: 55.7, remaining: 44.3 }],
      },
    ];

    const srv = await startServer({
      configDir: novadeskDir,
      t3SettingsPath: settingsPath,
      portOverride: 0,
      now: () => NOW_MS,
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: quotas }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const uiHdr = { "X-UI-Token": srv.uiToken, "Content-Type": "application/json" };
      const key = srv.configStore.get().managementKey;
      const authHdr = { Authorization: `Bearer ${key}` };

      assert.equal(listT3ProviderInstances({ settingsPath }).length, 4);

      // Fetch status to trigger live quota reconciliation
      const stRes = await fetch(`${base}/api/status`, { headers: { "X-UI-Token": srv.uiToken } });
      assert.equal(stRes.status, 200);
      const stBody = await stRes.json();
      assert.equal(stBody.config.sidebarHttpSync, true);
      assert.equal(stBody.t3Wire.upToDate, true);

      // Keeps cliproxy (`novadesk-quotas`) for colored PoolBar progress bars on Usage -> Limits AND
      // wires non-empty HTTP cards in canonical order: cliproxy -> Codex -> Antigravity -> NovaDesk
      // (omitting empty novadesk-claude-quotas and novadesk-grok-quotas)
      const wired = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.deepEqual(Object.keys(wired.usageLimitSources), [
        T3_SOURCE_ID,
        T3_CODEX_HTTP_SOURCE_ID,
        T3_ANTIGRAVITY_HTTP_SOURCE_ID,
        T3_HTTP_SOURCE_ID,
      ]);
      assert.equal(wired.usageLimitSources[T3_CLAUDE_HTTP_SOURCE_ID], undefined);
      assert.equal(wired.usageLimitSources[T3_GROK_HTTP_SOURCE_ID], undefined);
      assert.equal(wired.usageLimitSources[T3_SOURCE_ID].kind, "cliproxy");
      assert.equal(wired.usageLimitSources[T3_CODEX_HTTP_SOURCE_ID].label, "Codex");

      // Codex HTTP source pools the 2 Team accounts sharing providerInstanceId="codex" into 1 clean sidebar entry
      const codexRes = await fetch(`${base}${T3_CODEX_HTTP_PATH}`, { headers: authHdr });
      assert.equal(codexRes.status, 200);
      const codexBody = await codexRes.json();
      assert.equal(codexBody.version, 1);
      assert.equal(codexBody.accounts.length, 1);
      assert.equal(codexBody.accounts[0].providerInstanceId, "codex");
      assert.equal(codexBody.accounts[0].windows.length, 2);
      assert.equal(codexBody.accounts[0].windows[0].usedPercent, 20);
      assert.equal(codexBody.accounts[0].windows[1].usedPercent, 30);

      // Switching mode to "per-account" expands the 2 Codex accounts separately
      await fetch(`${base}/api/config`, {
        method: "POST",
        headers: uiHdr,
        body: JSON.stringify({ mode: "per-account" }),
      });
      const codexExpanded = await (await fetch(`${base}${T3_CODEX_HTTP_PATH}`, { headers: authHdr })).json();
      assert.equal(codexExpanded.accounts.length, 2);
      assert.equal(codexExpanded.accounts[0].providerInstanceId, "codex");
      assert.equal(codexExpanded.accounts[1].providerInstanceId, "codex");

      // Antigravity ULTR account auto-matches AGY-Ultra (antigravity_agy_outlook)
      const agyBody = await (await fetch(`${base}${T3_ANTIGRAVITY_HTTP_PATH}`, { headers: authHdr })).json();
      assert.equal(agyBody.accounts.length, 1);
      assert.equal(agyBody.accounts[0].label, "ULTR");
      assert.equal(agyBody.accounts[0].providerInstanceId, "antigravity_agy_outlook");

      // Bind non-native "Devin · RAM" (other-provider:ram/devin) -> "claudeAgent" for Claude top-right sidebar
      const devinBindKey = otherProviderBindingKey("ram/devin");
      assert.equal(devinBindKey, "other-provider:ram/devin");
      const bindRes = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: uiHdr,
        body: JSON.stringify({
          mode: "auto",
          instanceBindings: { [devinBindKey]: "claudeAgent" },
        }),
      });
      assert.equal(bindRes.status, 200);
      const bindJson = await bindRes.json();
      assert.equal(bindJson.config.instanceBindings[devinBindKey], "claudeAgent");
      assert.equal(
        resolveOtherProviderInstanceId({
          providerId: "ram/devin",
          instanceBindings: bindJson.config.instanceBindings,
        }),
        "claudeAgent",
      );
      assert.equal(
        resolveProviderAccountInstanceId({
          item: { key: "codex:team:u1", canonical: "codex" },
          instances: listT3ProviderInstances({ settingsPath }),
        }),
        "codex",
      );

      const otherBody = await (await fetch(`${base}${T3_HTTP_PATH}`, { headers: authHdr })).json();
      assert.equal(otherBody.accounts.length, 2);
      const devinRow = otherBody.accounts.find((a) => a.label === "Devin · RAM");
      const qoderRow = otherBody.accounts.find((a) => a.label === "Qoder CN");
      assert.equal(devinRow.providerInstanceId, "claudeAgent");
      assert.equal(devinRow.windows[0].usedPercent, 10);
      assert.equal("providerInstanceId" in qoderRow, false);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("v0.5.2: keeps retrying in background when port is held during rolling restart and takes over once released", async () => {
    const holder = http.createServer((_req, res) => res.end("old"));
    await new Promise((r) => holder.listen(0, "127.0.0.1", r));
    const port = holder.address().port;

    const app = await startServer({
      configDir: null,
      t3SettingsPath: null,
      portOverride: port,
      maxBindAttempts: Number.POSITIVE_INFINITY,
      retryDelayMs: 5,
      slowRetryDelayMs: 10,
    });

    try {
      assert.equal(app.listening, false);
      // Hold port past FAST_BIND_ATTEMPTS (40 * 5ms = 200ms) into slow-retry phase, then release
      await new Promise((r) => setTimeout(r, 260));
      await new Promise((r) => holder.close(r));

      const bound = await app.ready;
      assert.equal(bound, port);
      assert.equal(app.listening, true);

      const health = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(health.status, 200);
      assert.equal((await health.json()).port, port);
    } finally {
      try {
        await new Promise((r) => holder.close(() => r()));
      } catch {}
      await app.close();
    }
  });

  test("v0.6.0: adapts to T3 Code v0.1.16+ native Antigravity Keychain, #55118/#55141 short labels & ordering, and cross-plan single-instance pooling", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-v060-"));
    const settingsPath = path.join(tmpDir, "t3", "userdata", "settings.json");
    const novadeskDir = path.join(tmpDir, "novadesk");
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.mkdirSync(novadeskDir, { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          providerInstances: {
            codex: { driver: "codex", displayName: "Codex", enabled: true, usageAccess: "allowed" },
            claudeAgent: { driver: "claudeAgent", displayName: "Claude", enabled: true, usageAccess: "allowed" },
            antigravity_agy_outlook: {
              driver: "antigravity",
              displayName: "AGY-Ultra",
              enabled: true,
              usageAccess: "allowed",
            },
          },
        },
        null,
        2,
      ),
    );

    const quotas = [
      {
        provider: "ram/codex",
        name: "ChatGPT · RAM",
        kind: "subscription",
        plan: "plus",
        user: "plus@example.com",
        windows: [
          { name: "7 days", used: 1, remaining: 99, resetsAt: "2026-11-27T00:00:00Z" },
          { name: "5 hours", used: 3, remaining: 97, resetsAt: "2026-11-21T04:00:00Z" },
        ],
      },
      {
        provider: "ram/codex",
        name: "ChatGPT · RAM",
        kind: "subscription",
        plan: "team",
        user: "team1@example.com",
        windows: [
          { name: "5 hours", used: 0, remaining: 100, resetsAt: "2026-11-21T04:00:00Z" },
          { name: "7 days", used: 0, remaining: 100, resetsAt: "2026-11-27T00:00:00Z" },
        ],
      },
      {
        provider: "ram/codex",
        name: "ChatGPT · RAM",
        kind: "subscription",
        plan: "team",
        user: "team2@example.com",
        windows: [
          { name: "5 hours", used: 0, remaining: 100, resetsAt: "2026-11-21T04:00:00Z" },
          { name: "7 days", used: 0, remaining: 100, resetsAt: "2026-11-27T00:00:00Z" },
        ],
      },
      {
        provider: "antigravity-bridge",
        name: "antigravity-bridge",
        kind: "subscription",
        user: "ULTRA",
        windows: [
          { name: "Claude & GPT · 7 days", used: 12 },
          { name: "Gemini · 7 days", used: 20, resetsAt: "2026-11-28T00:00:00Z" },
          { name: "Claude & GPT · 5 hours", used: 5 },
          { name: "Gemini · 5 hours", used: 10, resetsAt: "2026-11-21T05:00:00Z" },
        ],
      },
      {
        provider: "ram/devin",
        name: "Devin · RAM",
        kind: "subscription",
        user: "devin@example.com",
        windows: [{ name: "7 days", used: 15, resetsAt: "2026-11-27T00:00:00Z" }],
      },
    ];

    const srv = await startServer({
      configDir: novadeskDir,
      t3SettingsPath: settingsPath,
      portOverride: 0,
      now: () => NOW_MS,
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: quotas }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const uiHdr = { "X-UI-Token": srv.uiToken, "Content-Type": "application/json" };
      const key = srv.configStore.get().managementKey;
      const authHdr = { Authorization: `Bearer ${key}` };

      const instances = listT3ProviderInstances({ settingsPath });
      const agyInst = instances.find((i) => i.id === "antigravity_agy_outlook");
      assert.equal(agyInst.nativeUsageEnabled, true);
      assert.equal(instances.find((i) => i.id === "codex").nativeUsageEnabled, false);

      // 1) Antigravity auto-binding skips instances where T3 Code v0.1.16+ natively reads usage
      const agyBody = await (await fetch(`${base}${T3_ANTIGRAVITY_HTTP_PATH}`, { headers: authHdr })).json();
      assert.equal(agyBody.accounts.length, 1);
      assert.equal("providerInstanceId" in agyBody.accounts[0], false, "does not duplicate native AGY-Ultra sidebar");
      assert.deepEqual(
        agyBody.accounts[0].windows.map((w) => [w.label, w.kind, w.windowDurationMins]),
        [
          ["Session", "session", 300],
          ["Weekly", "weekly", 10080],
          ["Claude & GPT session", "session", 300],
          ["Claude & GPT weekly", "weekly", 10080],
        ],
      );

      // 2) Cross-plan Codex (1 Plus + 2 Team) collapses into 1 weighted sidebar group in auto AND pooled modes
      for (const mode of ["auto", "pooled"]) {
        await fetch(`${base}/api/config`, {
          method: "POST",
          headers: uiHdr,
          body: JSON.stringify({ mode }),
        });
        const codexBody = await (await fetch(`${base}${T3_CODEX_HTTP_PATH}`, { headers: authHdr })).json();
        assert.equal(codexBody.accounts.length, 1, `mode=${mode} produces single sidebar group`);
        assert.equal(codexBody.accounts[0].providerInstanceId, "codex");
        assert.deepEqual(
          codexBody.accounts[0].windows.map((w) => [w.label, w.usedPercent, w.windowDurationMins]),
          [
            ["Session", 1, 300],
            ["Weekly", 0.3, 10080],
          ],
        );
        // Both labels satisfy T3 Code #55118 side-by-side rule (length <= 9 && !includes("·"))
        for (const w of codexBody.accounts[0].windows) {
          assert.ok(w.label.length <= 9 && !w.label.includes("·"));
        }
      }

      // 3) Explicit manual binding still overrides native avoidance when requested
      await fetch(`${base}/api/config`, {
        method: "POST",
        headers: uiHdr,
        body: JSON.stringify({
          instanceBindings: {
            "antigravity:ultra:": "antigravity_agy_outlook",
            [otherProviderBindingKey("ram/devin")]: "claudeAgent",
          },
        }),
      });
      const agyManual = await (await fetch(`${base}${T3_ANTIGRAVITY_HTTP_PATH}`, { headers: authHdr })).json();
      assert.equal(agyManual.accounts[0].providerInstanceId, "antigravity_agy_outlook");

      // 4) Devin "7 days" normalizes to crisp "Weekly" with windowDurationMins=10080
      const otherBody = await (await fetch(`${base}${T3_HTTP_PATH}`, { headers: authHdr })).json();
      assert.equal(otherBody.accounts[0].providerInstanceId, "claudeAgent");
      assert.equal(otherBody.accounts[0].windows[0].label, "Weekly");
      assert.equal(otherBody.accounts[0].windows[0].windowDurationMins, 10080);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
