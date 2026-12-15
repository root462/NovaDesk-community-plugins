import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { aggregateUsage } from "../lib/aggregator.mjs";
import { parseSQLiteTimestampMs, rollupRunningAgentRows } from "../lib/agents.mjs";
import { computeTheilSenSlope, createQuotaEstimator } from "../lib/estimator.mjs";
import {
  computeCacheSavingsUSD,
  computeCostUSD,
  formatModelDisplayName,
  getModelPrice,
  isGeminiQuotaFamily,
  normalizePricingKey,
} from "../lib/pricing.mjs";
import {
  createStatusLineBridge,
  evaluateQuotaSnapshot,
  parseAgyUsageCliToSnapshot,
} from "../lib/quota.mjs";
import { createTranscriptIndex } from "../lib/transcript.mjs";
import { startServer } from "../server.mjs";

test("pricing catalog normalizes codenames, applies long-context and scheduled rates", () => {
  assert.equal(normalizePricingKey("Orchestrator (Neon-n)"), "gemini 4 neon");
  assert.equal(normalizePricingKey("models/gemini-3.8-flash-medium"), "gemini 3.8 flash");
  assert.equal(normalizePricingKey("claude-opus-5-5-high"), "claude opus 5.5");
  assert.equal(isGeminiQuotaFamily("gemini-4-neon-high"), true);
  assert.equal(isGeminiQuotaFamily("claude-sonnet-5-5-high"), false);
  assert.equal(formatModelDisplayName("claude-opus-5-5-high"), "Claude Opus 5.5 High");

  const neon = getModelPrice("gemini-4-neon-high");
  assert.ok(neon);
  assert.equal(neon.inputPerMillion, 3.0);
  assert.equal(computeCostUSD(neon, 500_000, 1_000_000, 100_000), 1.5 + 0.15 + 1.5);
  assert.equal(computeCacheSavingsUSD(neon, 1_000_000, 0), 2.85);

  const carbonBefore = getModelPrice("gemini-4-carbon", Date.UTC(2026, 10, 30));
  const carbonAfter = getModelPrice("gemini-4-carbon", Date.UTC(2026, 11, 2));
  assert.equal(carbonBefore.inputPerMillion, 2.0);
  assert.equal(carbonAfter.inputPerMillion, 4.0);

  const g25Pro = getModelPrice("gemini-2.5-pro");
  assert.equal(computeCostUSD(g25Pro, 100_000, 150_000, 0), (100_000 * 2.5 + 150_000 * 0.25) / 1e6);
});

test("quota evaluator parses agy CLI JSON, computes safe lines, settling phase, and auto-zero", () => {
  const nowMs = Date.UTC(2026, 10, 30, 8, 0, 0);
  const cliJson = {
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description: "Gemini 4 Neon, Hydrogen",
            buckets: [
              {
                id: "gemini-5h",
                window: "5h",
                remaining_fraction: 0.3, // 70% used
                reset_time: new Date(nowMs + 2.5 * 3600 * 1000).toISOString(), // 50% elapsed -> over pace
              },
              {
                id: "gemini-weekly",
                window: "weekly",
                remaining_fraction: 0.6, // 40% used
                reset_time: new Date(nowMs + 4.5 * 86400 * 1000).toISOString(), // day 3/7 -> ~42% safe line
              },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              {
                id: "3p-5h",
                window: "5h",
                remaining_fraction: 0.85, // 15% used
                reset_time: new Date(nowMs + 4.8 * 3600 * 1000).toISOString(), // first 10% settling phase
              },
              {
                id: "3p-weekly",
                window: "weekly",
                remaining_fraction: 0.2,
                reset_time: new Date(nowMs - 60 * 1000).toISOString(), // elapsed -> auto-zero
              },
            ],
          },
        ],
      },
    },
  };

  const snap = parseAgyUsageCliToSnapshot(cliJson, {
    nowMs,
    accountMeta: { email: "test@example.com", planTier: "Ultra" },
  });
  const report = evaluateQuotaSnapshot(snap, nowMs);

  assert.equal(report.hasSnapshot, true);
  assert.equal(report.email, "test@example.com");
  assert.equal(report.planTier, "Ultra");
  assert.equal(report.buckets.length, 4);

  const g5h = report.buckets.find((b) => b.bucketId === "gemini-5h");
  assert.equal(g5h.usedPercentageInt, 70);
  assert.equal(g5h.safeLinePercentageInt, 50);
  assert.equal(g5h.isOverPace, true);

  const p5h = report.buckets.find((b) => b.bucketId === "3p-5h");
  assert.equal(p5h.isPaceSettling, true);
  assert.equal(p5h.isOverPace, false);

  const pWeek = report.buckets.find((b) => b.bucketId === "3p-weekly");
  assert.equal(pWeek.isResetElapsed, true);
  assert.equal(pWeek.usedPercentageInt, 0);
  assert.equal(pWeek.remainingPercentageInt, 100);
});

test("quota estimator computes Theil-Sen slope and blends with cross-cycle prior", () => {
  const samples = [
    { u: 0.1, costUSD: 25, tokens: 1_000_000, requests: 10 },
    { u: 0.2, costUSD: 35, tokens: 2_000_000, requests: 20 },
    { u: 0.3, costUSD: 45, tokens: 3_000_000, requests: 30 },
  ];
  // Slope is (45-25)/(0.3-0.1) = 100 despite +15 cross-device offset at u=0
  const slope = computeTheilSenSlope(samples, null, (s) => s.costUSD);
  assert.ok(Math.abs(slope - 100) < 1e-6);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-agy-est-"));
  try {
    const estimator = createQuotaEstimator({ filePath: path.join(tmpDir, "cal.json") });
    const reset1 = Date.UTC(2026, 11, 3, 0, 0, 0);
    const est1 = estimator.observeAndEstimateWeekly({
      accountKey: "u@example.com",
      resetTimeMs: reset1,
      usedFraction: 0.1,
      spentCostUSD: 12,
      spentTokens: 5_000_000,
      requestCount: 15,
    });
    assert.ok(est1);
    assert.ok(Math.abs(est1.fullCostUSD - 120) < 1e-6);

    // Cycle rollover -> should retain prior (~120)
    const reset2 = reset1 + 7 * 86400 * 1000;
    const est2 = estimator.observeAndEstimateWeekly({
      accountKey: "u@example.com",
      resetTimeMs: reset2,
      usedFraction: 0.005,
      spentCostUSD: 0.5,
      spentTokens: 100_000,
      requestCount: 1,
    });
    assert.ok(est2);
    assert.equal(est2.usedPriorOnly, true);
    assert.ok(Math.abs(est2.fullCostUSD - 120) < 1e-6);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("dual-directory transcript index merges, deduplicates, backfills unknown models, and aggregates", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-agy-tr-"));
  try {
    const desktopBrain = path.join(tmpDir, "desktop-brain");
    const cliBrain = path.join(tmpDir, "cli-brain");
    const dLogDir = path.join(desktopBrain, "conv-shared", ".system_generated", "logs");
    const cLogDir = path.join(cliBrain, "conv-shared", ".system_generated", "logs");
    const cOnlyDir = path.join(cliBrain, "conv-cli-only", ".system_generated", "logs");
    fs.mkdirSync(dLogDir, { recursive: true });
    fs.mkdirSync(cLogDir, { recursive: true });
    fs.mkdirSync(cOnlyDir, { recursive: true });

    const nowMs = Date.UTC(2026, 10, 30, 8, 0, 0);
    const line1 = JSON.stringify({
      step_index: 1,
      created_at: new Date(nowMs - 40_000).toISOString(),
      model: "unknown",
      input_tokens: 1000,
      cache_read_tokens: 9000,
      output_tokens: 300,
    });
    const line2 = JSON.stringify({
      step_index: 2,
      created_at: new Date(nowMs - 20_000).toISOString(),
      model: "gemini-4-neon-high",
      input_tokens: 2000,
      cache_read_tokens: 8000,
      output_tokens: 600,
    });
    const line3 = JSON.stringify({
      step_index: 1,
      created_at: new Date(nowMs - 10_000).toISOString(),
      model: "claude-sonnet-5-5-high",
      input_tokens: 5000,
      cache_read_tokens: 15000,
      output_tokens: 500,
    });

    // Write identical conv-shared into both desktop and CLI dirs to verify dedup
    fs.writeFileSync(path.join(dLogDir, "transcript.jsonl"), `${line1}\n${line2}\n`);
    fs.writeFileSync(path.join(cLogDir, "transcript.jsonl"), `${line1}\n${line2}\n`);
    fs.writeFileSync(path.join(cOnlyDir, "transcript.jsonl"), `${line3}\n`);

    const index = createTranscriptIndex({
      brainDirs: [
        { source: "desktop", dir: desktopBrain },
        { source: "cli", dir: cliBrain },
      ],
      ledgerPath: path.join(tmpDir, "ledger.json"),
    });

    const scan = index.refresh();
    assert.equal(scan.conversationCount, 2);
    assert.equal(scan.records.length, 3);
    assert.ok(scan.records.every((r) => r.model !== "unknown"));

    const report = aggregateUsage({
      records: scan.records,
      conversationCount: scan.conversationCount,
      sourceCounts: scan.sourceCounts,
      nowMs,
    });

    assert.equal(report.today.requestCount, 3);
    assert.equal(report.today.cacheReadTokens, 32000);
    assert.equal(report.today.uncachedInputTokens, 8000);
    assert.equal(report.today.cacheHitRate, 0.8);
    assert.equal(report.byModel.length, 2);
    assert.equal(report.dailyTrend.length, 14);
    assert.ok(report.outputSpeed.displayTokPerSec > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("running agent rollup nests multi-level subagents under top-level task", () => {
  const nowMs = Date.UTC(2026, 10, 30, 8, 0, 0);
  assert.ok(parseSQLiteTimestampMs("2026-11-30 07:55:00.12345+00:00"));

  const rolled = rollupRunningAgentRows(
    [
      {
        conversation_id: "root-1",
        title: "Build NovaDesk plugin",
        nesting_depth: 0,
        parent_conversation_id: "",
        last_modified_time: "2026-11-30 07:59:00.123+00:00",
      },
      {
        conversation_id: "child-1",
        title: "Subagent A",
        nesting_depth: 1,
        parent_conversation_id: "root-1",
        last_modified_time: "2026-11-30 07:59:10+00:00",
      },
      {
        conversation_id: "grandchild-1",
        title: "Subagent B",
        nesting_depth: 2,
        parent_conversation_id: "child-1",
        last_modified_time: "2026-11-30 07:59:20+00:00",
      },
    ],
    "cli",
    nowMs,
  );

  assert.equal(rolled.length, 1);
  assert.equal(rolled[0].id, "root-1");
  assert.equal(rolled[0].subagentCount, 2);
});

test("statusLine bridge safely chains existing command and restores cleanly on uninstall", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-agy-bridge-"));
  try {
    const settingsPath = path.join(tmpDir, "settings.json");
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ statusLine: { type: "command", command: "echo custom", enabled: true } }),
    );
    const bridge = createStatusLineBridge(tmpDir);
    assert.equal(bridge.status().installed, false);

    const installed = bridge.install();
    assert.equal(installed.state, "installed_chained");
    assert.equal(installed.originalCommand, "echo custom");

    const uninstalled = bridge.uninstall();
    assert.equal(uninstalled.installed, false);
    const restored = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    assert.equal(restored.statusLine.command, "echo custom");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("HTTP server serves healthz, dashboard, prefs, and static assets on loopback", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-agy-srv-"));
  const srv = await startServer({
    port: 13496,
    brainDirs: [],
    ledgerPath: path.join(tmpDir, "ledger.json"),
    calibrationPath: path.join(tmpDir, "cal.json"),
    prefsPath: path.join(tmpDir, "prefs.json"),
    bridgeSnapshotPath: path.join(tmpDir, "none.json"),
    cachedSnapshotPath: path.join(tmpDir, "cached.json"),
    cliConfigDir: tmpDir,
    autoSyncQuota: false,
    detectAgents: async () => ({
      desktopAlive: false,
      cliAlive: true,
      desktopCount: 0,
      cliCount: 0,
      totalCount: 0,
      desktopAgents: [],
      cliAgents: [],
      allAgents: [],
    }),
  });

  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const health = await fetch(`${base}/api/healthz`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.service, "novadesk-antigravity-usage");
    assert.ok(typeof srv.pageKey === "string" && srv.pageKey.length >= 32);

    // Unauthenticated API access must be rejected
    const unauthDash = await fetch(`${base}/api/dashboard`);
    assert.equal(unauthDash.status, 401);

    // Unauthenticated Origin: null cannot access API, and cross-site origins are forbidden
    const nullUnauthRes = await fetch(`${base}/api/dashboard`, {
      headers: { Origin: "null" },
    });
    assert.equal(nullUnauthRes.status, 401);

    const evilOriginRes = await fetch(`${base}/api/dashboard`, {
      headers: { Origin: "https://evil.example", "X-Plugin-Key": srv.pageKey },
    });
    assert.equal(evilOriginRes.status, 403);
    assert.equal(evilOriginRes.headers.get("access-control-allow-origin"), null);

    // HTML page never sends Access-Control-Allow-Origin (so sandboxed third-party frames cannot read the key)
    const htmlRes = await fetch(`${base}/`, { headers: { Origin: "null" } });
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get("access-control-allow-origin"), null);
    const html = await htmlRes.text();
    assert.ok(html.includes("Antigravity"));
    const metaMatch = html.match(/<meta name="ag-usage-key" content="([^"]+)">/);
    assert.ok(metaMatch, "board HTML should include injected ag-usage-key meta tag");
    const keyFromHtml = metaMatch[1];
    assert.equal(keyFromHtml, srv.pageKey);

    // Sandboxed NovaDesk iframe sends Origin: null with the injected X-Plugin-Key
    const dash = await fetch(`${base}/api/dashboard`, {
      headers: { Origin: "null", "X-Plugin-Key": keyFromHtml },
    }).then((r) => r.json());
    assert.equal(dash.ok, true);
    assert.equal(dash.local.dailyTrend.length, 14);

    const saved = await fetch(`${base}/api/prefs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Plugin-Key": keyFromHtml },
      body: JSON.stringify({ currency: "CNY", usdToCnyRate: 7.3 }),
    }).then((r) => r.json());
    assert.equal(saved.prefs.currency, "CNY");
    assert.equal(saved.prefs.usdToCnyRate, 7.3);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("plugin entry exports only default {id, server} and boot.js respects connect-src none", async () => {
  const entryMod = await import("../index.mjs");
  const namedFns = Object.entries(entryMod)
    .filter(([k, v]) => k !== "default" && typeof v === "function");
  assert.equal(namedFns.length, 0, `unexpected named function exports: ${namedFns.map(([k]) => k).join(", ")}`);
  assert.equal(entryMod.default?.id, "novadesk-antigravity-usage");
  assert.equal(typeof entryMod.default?.server, "function");

  const bootSrc = fs.readFileSync(new URL("../page/boot.js", import.meta.url), "utf8");
  assert.equal(/\bfetch\s*\(/.test(bootSrc), false, "page/boot.js must not call fetch under CSP connect-src none");
  assert.equal(/\bXMLHttpRequest\b/.test(bootSrc), false, "page/boot.js must not use XMLHttpRequest");
});
