import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeTelemetry, computeRecordSpeed, decomposeLatency } from "../lib/telemetry.mjs";
import { rankProbeCandidates, rankTelemetryCandidates, WORKLOAD_PROFILES } from "../lib/ranking.mjs";
import { startServer } from "../lib/server.mjs";

test("computeRecordSpeed recovers tool-call stream speed from flow_ms when first_text_ms is absent", () => {
  const toolTurn = {
    out: 398,
    reasoning: 68,
    reasoning_hidden: true,
    ms: 11713,
    ttft_ms: 8122,
    first_text_ms: 0,
    flow_ms: 2498,
  };
  const speed = computeRecordSpeed(toolTurn);
  assert.equal(speed.kind, "flow");
  // (398 - 68) * 1000 / 2498 = 132.1 tok/s
  assert.ok(speed.tps > 130 && speed.tps < 135);
});

test("decomposeLatency splits gateway, prefill, reasoning and decode windows", () => {
  const rec = {
    ms: 12000,
    sent_ms: 200,
    ttft_ms: 6200,
    first_text_ms: 8200,
    out: 300,
    reasoning: 100,
  };
  const d = decomposeLatency(rec);
  assert.equal(d.gatewayMs, 200);
  assert.equal(d.prefillWaitMs, 6000);
  assert.equal(d.thinkWindowMs, 2000);
  assert.equal(d.decodeStreamMs, 3800);
  assert.equal(d.totalMs, 12000);
});

test("analyzeTelemetry aggregates matrix, attribution and insights from usage.jsonl", async () => {
  const dir = mkdtempSync(join(tmpdir(), "speed-lab-test-"));
  const usageFile = join(dir, "usage.jsonl");
  const now = new Date().toISOString();
  const sampleLines = [
    JSON.stringify({
      t: now,
      agent: "codex",
      provider: "sorrycode-gpt",
      model: "gpt-6.1-terra",
      effort: "high",
      status: 200,
      in: 1200,
      cache_read: 45000,
      out: 260,
      reasoning: 60,
      reasoning_hidden: true,
      ms: 7800,
      sent_ms: 120,
      ttft_ms: 5200,
      flow_ms: 1600,
    }),
    JSON.stringify({
      t: now,
      agent: "codex",
      provider: "sorrycode-gpt",
      model: "gpt-6.1-terra",
      effort: "xhigh",
      status: 200,
      in: 2000,
      cache_read: 160000,
      out: 650,
      reasoning: 450,
      reasoning_hidden: true,
      ms: 26500,
      sent_ms: 600,
      own_ms: 600,
      ttft_ms: 16500,
      flow_ms: 2000,
    }),
  ];
  writeFileSync(usageFile, sampleLines.join("\n") + "\n", "utf8");

  const rep = await analyzeTelemetry({ usagePath: usageFile, period: "7d" });
  assert.equal(rep.summary.totalCalls, 2);
  assert.equal(rep.summary.recoveredSpeedCalls, 2);
  assert.equal(rep.matrix.length, 2);
  assert.equal(rep.attribution.totalSlow, 1);
  assert.equal(rep.attribution.heavyReasoning, 1);
  assert.equal(rep.attribution.heavyContext, 1);
  assert.equal(rep.attribution.localMaskingLag, 1);
});

test("startServer serves /api/ping and /api/telemetry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "speed-lab-srv-"));
  const usageFile = join(dir, "usage.jsonl");
  writeFileSync(
    usageFile,
    JSON.stringify({
      t: new Date().toISOString(),
      agent: "codex",
      provider: "sorrycode-gpt",
      model: "gpt-6.1-sol",
      effort: "medium",
      status: 200,
      in: 1000,
      cache_read: 20000,
      out: 200,
      reasoning: 40,
      ms: 6500,
      ttft_ms: 4200,
      first_text_ms: 4500,
      flow_ms: 1800,
    }) + "\n",
    "utf8"
  );

  const srv = await startServer({ port: 0, usagePath: usageFile, historyPath: join(dir, "hist.json") });
  try {
    const pingRes = await fetch(`http://127.0.0.1:${srv.port}/api/ping`);
    assert.equal(pingRes.status, 200);
    const pingData = await pingRes.json();
    assert.equal(pingData.service, "novadesk-speed-lab");

    const telRes = await fetch(`http://127.0.0.1:${srv.port}/api/telemetry?period=7d`);
    assert.equal(telRes.status, 200);
    const telData = await telRes.json();
    assert.equal(telData.summary.totalCalls, 1);
    assert.equal(telData.matrix[0].fullModel, "sorrycode-gpt/gpt-6.1-sol");
  } finally {
    await srv.close();
  }
});

test("rankTelemetryCandidates and rankProbeCandidates shift rankings when workload weights change", () => {
  const candidates = [
    {
      provider: "p1",
      model: "fast-ttft-moderate-tps",
      fullModel: "p1/fast-ttft-moderate-tps",
      effort: "high",
      calls: 50,
      ttftP50: 2800,
      ttftP90: 4200,
      totalP50: 6500,
      totalP90: 8500,
      tpsP50: 55,
      tpsP90: 65,
      avgReasoning: 45,
      cacheHitRate: 95,
      slowShare: 2,
      phases: { gatewayMs: 100, prefillWaitMs: 2200, thinkWindowMs: 500, decodeStreamMs: 3700 },
    },
    {
      provider: "p1",
      model: "slow-ttft-ultra-tps",
      fullModel: "p1/slow-ttft-ultra-tps",
      effort: "low",
      calls: 50,
      ttftP50: 11500,
      ttftP90: 16000,
      totalP50: 13500,
      totalP90: 19000,
      tpsP50: 145,
      tpsP90: 170,
      avgReasoning: 30,
      cacheHitRate: 95,
      slowShare: 8,
      phases: { gatewayMs: 100, prefillWaitMs: 10400, thinkWindowMs: 1000, decodeStreamMs: 2000 },
    },
  ];

  const agentRanked = rankTelemetryCandidates(candidates, WORKLOAD_PROFILES.agent_loop.weights);
  assert.equal(agentRanked[0].model, "fast-ttft-moderate-tps");

  // Under heavy throughput preference (90% TPS weight), the high-TPS model wins
  const tpsRanked = rankTelemetryCandidates(candidates, { resp: 5, tps: 90, stab: 0, eff: 5 });
  assert.equal(tpsRanked[0].model, "slow-ttft-ultra-tps");

  const probeRanked = rankProbeCandidates(
    [
      { model: "p1/m-fast", effort: "high", status: "ok", ttftMs: 2200, totalMs: 6500, decodeTps: 55, answerTokens: 250, reasoningTokens: 40, qualityNote: "✅ 满分" },
      { model: "p1/m-slow", effort: "xhigh", status: "ok", ttftMs: 12000, totalMs: 22000, decodeTps: 55, answerTokens: 250, reasoningTokens: 500, qualityNote: "✅ 满分" },
    ],
    WORKLOAD_PROFILES.agent_loop.weights
  );
  assert.equal(probeRanked[0].model, "p1/m-fast");
  assert.ok(probeRanked[0].scores.composite > probeRanked[1].scores.composite);
});

test("startServer defaults to OS-assigned ephemeral port (0) without conflicts and package.json has no port options", async () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.novadesk?.options, undefined);
  assert.equal(pkg.novadesk?.page?.service, undefined);

  const srv1 = await startServer();
  const srv2 = await startServer();
  try {
    assert.ok(srv1.port > 1024);
    assert.ok(srv2.port > 1024);
    assert.notEqual(srv1.port, srv2.port);
  } finally {
    await srv1.close();
    await srv2.close();
  }
});


