import { createReadStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import readline from "node:readline";
import { rankTelemetryCandidates, WORKLOAD_PROFILES } from "./ranking.mjs";

export function defaultUsagePath(env = process.env) {
  if (env.NOVADESK_USAGE_PATH) return env.NOVADESK_USAGE_PATH;
  const root = env.XDG_CONFIG_HOME
    ? join(env.XDG_CONFIG_HOME, "novadesk")
    : join(homedir(), ".config", "novadesk");
  return join(root, "usage.jsonl");
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

function mean(arr) {
  if (!arr.length) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

/**
 * Compute observed streaming TPS for a record.
 * Returns { tps, kind: "text" | "flow" | "none" }
 */
export function computeRecordSpeed(r) {
  const out = Number(r.out || 0);
  const reas = Number(r.reasoning || 0);
  const ms = Number(r.ms || 0);
  const ttft = Number(r.ttft_ms || 0);
  const firstText = Number(r.first_text_ms || 0);
  const flow = Number(r.flow_ms || 0);
  const ansTokens = Math.max(0, out - reas);

  if (ansTokens < 8 || ttft <= 0 || ms <= ttft) {
    return { tps: 0, kind: "none" };
  }

  // 1. Official NovaDesk text decode window (when visible text was streamed)
  if (firstText > 0 && ms - firstText >= 100) {
    const w = ms - firstText;
    // Check burst guard (HeldShare = 4)
    if (flow > 0 && flow * 4 < w) {
      return { tps: 0, kind: "none" };
    }
    const tps = (ansTokens * 1000) / w;
    if (tps > 0 && tps <= 2000) {
      return { tps, kind: "text" };
    }
  }

  // 2. Reconstructed stream flow TPS (critical for /v1/responses tool-call turns where first_text_ms is 0!)
  if (flow >= 120) {
    const tps = (ansTokens * 1000) / flow;
    if (tps > 0 && tps <= 2000) {
      return { tps, kind: "flow" };
    }
  }

  // 3. Fallback when reasoning == 0 and no firstText
  if (reas === 0 && !r.reasoning_hidden && ms - ttft >= 120) {
    const tps = (ansTokens * 1000) / (ms - ttft);
    if (tps > 0 && tps <= 2000) {
      return { tps, kind: "text" };
    }
  }

  return { tps: 0, kind: "none" };
}

/**
 * Decompose a single request's latency into 4 distinct phases (in ms):
 * 1. gatewayMs: NovaDesk local overhead (masking / routing / retries / queue)
 * 2. prefillWaitMs: Upstream prefill + initial wait until first token/reasoning event
 * 3. thinkWindowMs: Hidden or visible reasoning window before answer/tool output
 * 4. decodeStreamMs: Actual token streaming duration
 */
export function decomposeLatency(r) {
  const ms = Math.max(0, Number(r.ms || 0));
  const ttft = Math.max(0, Number(r.ttft_ms || 0));
  const sent = Math.max(0, Number(r.sent_ms || r.own_ms || 0));
  const firstText = Math.max(0, Number(r.first_text_ms || 0));
  const flow = Math.max(0, Number(r.flow_ms || 0));
  const reas = Math.max(0, Number(r.reasoning || 0));

  if (ms <= 0) {
    return { gatewayMs: 0, prefillWaitMs: 0, thinkWindowMs: 0, decodeStreamMs: 0, totalMs: 0 };
  }

  const gatewayMs = Math.min(ms, sent);
  if (ttft <= 0) {
    return {
      gatewayMs,
      prefillWaitMs: Math.max(0, ms - gatewayMs),
      thinkWindowMs: 0,
      decodeStreamMs: 0,
      totalMs: ms,
    };
  }

  // If firstText > ttft, the gap [ttft, firstText] is explicit reasoning time.
  // If firstText == 0 (e.g., encrypted reasoning + tool call on /v1/responses),
  // OpenAI finishes encrypted reasoning before emitting the summary/tool call at ttft,
  // or streams tool args over flow_ms. We estimate reasoning share inside [sent, ttft] when reasoning > 0.
  let prefillWaitMs = Math.max(0, ttft - gatewayMs);
  let thinkWindowMs = 0;
  let decodeStreamMs = Math.max(0, ms - ttft);

  if (firstText > ttft && firstText <= ms) {
    thinkWindowMs = firstText - ttft;
    decodeStreamMs = ms - firstText;
  } else if (reas > 0) {
    // Estimate thinking portion inside TTFT for hidden reasoning (approx 18ms/token capped at 75% of prefillWaitMs)
    const estThink = Math.min(prefillWaitMs * 0.78, reas * 22);
    thinkWindowMs = Math.round(estThink);
    prefillWaitMs = Math.max(0, prefillWaitMs - thinkWindowMs);
  }

  return {
    gatewayMs: Math.round(gatewayMs),
    prefillWaitMs: Math.round(prefillWaitMs),
    thinkWindowMs: Math.round(thinkWindowMs),
    decodeStreamMs: Math.round(decodeStreamMs),
    totalMs: Math.round(ms),
  };
}

/**
 * Parse usage.jsonl and produce a comprehensive performance & attribution report.
 */
export async function analyzeTelemetry({
  usagePath = defaultUsagePath(),
  period = "7d",      // "24h" | "7d" | "30d" | "all"
  agentFilter = "",   // e.g. "codex", "dsh", "" for all excluding probes
  modelFilter = "",   // substring or ""
  includeProbes = false,
} = {}) {
  if (!existsSync(usagePath)) {
    return {
      usagePath,
      exists: false,
      summary: { totalCalls: 0, errorCalls: 0 },
      matrix: [],
      reasoningBuckets: [],
      contextBuckets: [],
      attribution: {},
      hourly: [],
      recentSlowCalls: [],
      agents: [],
      models: [],
    };
  }

  const now = Date.now();
  const periodMs = {
    "24h": 24 * 3600 * 1000,
    "7d": 7 * 24 * 3600 * 1000,
    "30d": 30 * 24 * 3600 * 1000,
    all: Infinity,
  }[period] ?? 7 * 24 * 3600 * 1000;
  const cutoff = periodMs === Infinity ? 0 : now - periodMs;

  const allAgents = new Set();
  const allModels = new Set();
  const groups = new Map();
  const modelReasoningMap = new Map();
  const modelContextMap = new Map();
  const hourlyBuckets = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    calls: 0,
    ttfts: [],
    totals: [],
    tpsList: [],
  }));

  let totalCalls = 0;
  let errorCalls = 0;
  let retriedCalls = 0;
  let totalCost = 0;
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let totalReasoning = 0;
  let hiddenSpeedCalls = 0;
  let recoveredSpeedCalls = 0;

  // Attribution counters for slow calls (ms >= 15000 or ttft >= 12000)
  const slowReasons = {
    totalSlow: 0,
    heavyReasoning: 0,     // reasoning >= 200 tokens
    heavyContext: 0,       // in + cache_read >= 120,000 tokens
    cacheColdStart: 0,     // in >= 12,000 && cache_read < in
    upstreamRetryOrQueue: 0, // retried_ms > 500 || queued_ms > 500
    localMaskingLag: 0,    // own_ms >= 500 || masking_ms >= 400
    upstreamJitter: 0,     // none of the above, pure upstream slow response
  };

  const recentSlowCalls = [];

  const rl = readline.createInterface({
    input: createReadStream(usagePath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line || line[0] !== "{") continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }

    const tMs = r.t ? Date.parse(r.t) : 0;
    if (cutoff > 0 && tMs > 0 && tMs < cutoff) continue;

    const agent = String(r.agent || "other");
    const isProbe = agent === "novadesk-speed-lab" || agent === "worker-bench-probe" || String(r.req || "").startsWith("quality-probe/");
    if (!includeProbes && isProbe) continue;

    const provider = String(r.provider || "");
    const model = String(r.model || "");
    if (!provider || !model) continue;

    allAgents.add(agent);
    allModels.add(`${provider}/${model}`);

    if (agentFilter && agent !== agentFilter) continue;
    if (modelFilter && !`${provider}/${model}`.toLowerCase().includes(modelFilter.toLowerCase())) continue;

    if (r.handed_on) continue; // intermediate failed attempt before failover

    totalCalls++;
    const status = Number(r.status || 0);
    if (status >= 400 || r.err) {
      errorCalls++;
      continue;
    }

    const ms = Number(r.ms || 0);
    const ttft = Number(r.ttft_ms || 0);
    const firstText = Number(r.first_text_ms || 0);
    const inp = Number(r.in || 0);
    const cr = Number(r.cache_read || 0);
    const out = Number(r.out || 0);
    const reas = Number(r.reasoning || 0);
    const effort = String(r.effort || "default");
    const retriedMs = Number(r.retried_ms || 0);
    const queuedMs = Number(r.queued_ms || 0);
    const ownMs = Number(r.own_ms || 0);
    const maskingMs = Number(r.masking_ms || 0);

    if (retriedMs > 0 || Number(r.tries || 1) > 1) retriedCalls++;
    totalInput += inp;
    totalCacheRead += cr;
    totalOutput += out;
    totalReasoning += reas;

    const speed = computeRecordSpeed(r);
    if (r.reasoning_hidden && firstText <= 0) {
      hiddenSpeedCalls++;
      if (speed.kind === "flow") recoveredSpeedCalls++;
    }

    const phases = decomposeLatency(r);

    // Group by Provider × Model × Effort
    const gKey = `${provider}|${model}|${effort}`;
    let g = groups.get(gKey);
    if (!g) {
      g = {
        provider,
        model,
        fullModel: `${provider}/${model}`,
        effort,
        calls: 0,
        ttfts: [],
        firstTexts: [],
        totals: [],
        tpsText: [],
        tpsAll: [],
        inputs: 0,
        cacheReads: 0,
        outputs: 0,
        reasonings: [],
        retriedCount: 0,
        hiddenToolTurns: 0,
        gatewayMsSum: 0,
        prefillWaitMsSum: 0,
        thinkWindowMsSum: 0,
        decodeStreamMsSum: 0,
        slowCount: 0,
      };
      groups.set(gKey, g);
    }

    g.calls++;
    if (ttft > 0) g.ttfts.push(ttft);
    if (firstText > 0) g.firstTexts.push(firstText);
    if (ms > 0) g.totals.push(ms);
    if (speed.tps > 0) {
      g.tpsAll.push(speed.tps);
      if (speed.kind === "text") g.tpsText.push(speed.tps);
    }
    g.inputs += inp;
    g.cacheReads += cr;
    g.outputs += out;
    g.reasonings.push(reas);
    if (retriedMs > 0 || Number(r.tries || 1) > 1) g.retriedCount++;
    if (r.reasoning_hidden && firstText <= 0) g.hiddenToolTurns++;

    g.gatewayMsSum += phases.gatewayMs;
    g.prefillWaitMsSum += phases.prefillWaitMs;
    g.thinkWindowMsSum += phases.thinkWindowMs;
    g.decodeStreamMsSum += phases.decodeStreamMs;

    // Hourly bucket (local time)
    if (tMs > 0 && ttft > 0) {
      const hr = new Date(tMs).getHours();
      const hb = hourlyBuckets[hr];
      hb.calls++;
      hb.ttfts.push(ttft);
      hb.totals.push(ms);
      if (speed.tps > 0) hb.tpsList.push(speed.tps);
    }

    // Reasoning bucket analysis per model
    if (ttft > 0) {
      const rBucketName =
        reas === 0
          ? "0 (无思考)"
          : reas < 100
          ? "1–99 (轻量思考)"
          : reas <= 400
          ? "100–400 (中度思考)"
          : "400+ (深度思考长尾)";
      const rbKey = `${provider}/${model}|${rBucketName}`;
      let rb = modelReasoningMap.get(rbKey);
      if (!rb) {
        rb = { fullModel: `${provider}/${model}`, bucket: rBucketName, order: reas === 0 ? 0 : reas < 100 ? 1 : reas <= 400 ? 2 : 3, calls: 0, ttfts: [], totals: [] };
        modelReasoningMap.set(rbKey, rb);
      }
      rb.calls++;
      rb.ttfts.push(ttft);
      rb.totals.push(ms);

      // Context size bucket analysis per model
      const ctxTotal = inp + cr;
      const cBucketName =
        ctxTotal < 30_000
          ? "< 30K (轻上下文)"
          : ctxTotal < 100_000
          ? "30K–100K (中等上下文)"
          : ctxTotal < 160_000
          ? "100K–160K (重度上下文)"
          : "160K+ (超长上下文)";
      const cbKey = `${provider}/${model}|${cBucketName}`;
      let cb = modelContextMap.get(cbKey);
      if (!cb) {
        cb = {
          fullModel: `${provider}/${model}`,
          bucket: cBucketName,
          order: ctxTotal < 30_000 ? 0 : ctxTotal < 100_000 ? 1 : ctxTotal < 160_000 ? 2 : 3,
          calls: 0,
          ttfts: [],
          totals: [],
          cacheHits: 0,
          cacheTotals: 0,
        };
        modelContextMap.set(cbKey, cb);
      }
      cb.calls++;
      cb.ttfts.push(ttft);
      cb.totals.push(ms);
      cb.cacheHits += cr;
      cb.cacheTotals += ctxTotal;
    }

    // Slow call diagnosis (>= 18s total or >= 13s TTFT)
    if (ms >= 18_000 || ttft >= 13_000) {
      g.slowCount++;
      slowReasons.totalSlow++;
      const tags = [];
      if (reas >= 200) {
        slowReasons.heavyReasoning++;
        tags.push(`深度思考 (${reas} tok)`);
      }
      if (inp + cr >= 120_000) {
        slowReasons.heavyContext++;
        tags.push(`大上下文 (${Math.round((inp + cr) / 1000)}K)`);
      }
      if (inp >= 12_000 && cr < inp) {
        slowReasons.cacheColdStart++;
        tags.push(`缓存未命中 (新增 ${Math.round(inp / 1000)}K)`);
      }
      if (retriedMs >= 500 || queuedMs >= 500 || Number(r.tries || 1) > 1) {
        slowReasons.upstreamRetryOrQueue++;
        tags.push(`上游重试/排队 (${Math.round((retriedMs + queuedMs) / 1000)}s)`);
      }
      if (ownMs >= 500 || maskingMs >= 400) {
        slowReasons.localMaskingLag++;
        tags.push(`本地脱敏开销 (${ownMs}ms)`);
      }
      if (!tags.length) {
        slowReasons.upstreamJitter++;
        tags.push("上游通道响应抖动");
      }

      if (recentSlowCalls.length < 40) {
        recentSlowCalls.push({
          t: r.t,
          agent,
          fullModel: `${provider}/${model}`,
          effort,
          ms,
          ttft,
          in: inp,
          cacheRead: cr,
          out,
          reasoning: reas,
          tps: Math.round(speed.tps * 10) / 10,
          tags,
        });
      } else {
        recentSlowCalls.shift();
        recentSlowCalls.push({
          t: r.t,
          agent,
          fullModel: `${provider}/${model}`,
          effort,
          ms,
          ttft,
          in: inp,
          cacheRead: cr,
          out,
          reasoning: reas,
          tps: Math.round(speed.tps * 10) / 10,
          tags,
        });
      }
    }
  }

  // Format matrix rows
  const matrix = [];
  for (const g of groups.values()) {
    g.ttfts.sort((a, b) => a - b);
    g.totals.sort((a, b) => a - b);
    g.tpsAll.sort((a, b) => a - b);
    g.tpsText.sort((a, b) => a - b);
    g.reasonings.sort((a, b) => a - b);

    const totalPrompt = g.inputs + g.cacheReads;
    const cacheHitRate = totalPrompt > 0 ? Math.round((g.cacheReads / totalPrompt) * 1000) / 10 : 0;

    matrix.push({
      provider: g.provider,
      model: g.model,
      fullModel: g.fullModel,
      effort: g.effort,
      calls: g.calls,
      ttftP50: Math.round(percentile(g.ttfts, 0.5)),
      ttftP90: Math.round(percentile(g.ttfts, 0.9)),
      totalP50: Math.round(percentile(g.totals, 0.5)),
      totalP90: Math.round(percentile(g.totals, 0.9)),
      tpsP50: Math.round(percentile(g.tpsAll, 0.5) * 10) / 10,
      tpsP90: Math.round(percentile(g.tpsAll, 0.9) * 10) / 10,
      tpsTextP50: Math.round(percentile(g.tpsText, 0.5) * 10) / 10,
      avgReasoning: Math.round(mean(g.reasonings)),
      p90Reasoning: Math.round(percentile(g.reasonings, 0.9)),
      cacheHitRate,
      avgContextK: Math.round(totalPrompt / Math.max(1, g.calls) / 100) / 10,
      hiddenToolShare: Math.round((g.hiddenToolTurns / Math.max(1, g.calls)) * 1000) / 10,
      slowShare: Math.round((g.slowCount / Math.max(1, g.calls)) * 1000) / 10,
      retriedCount: g.retriedCount,
      phases: {
        gatewayMs: Math.round(g.gatewayMsSum / g.calls),
        prefillWaitMs: Math.round(g.prefillWaitMsSum / g.calls),
        thinkWindowMs: Math.round(g.thinkWindowMsSum / g.calls),
        decodeStreamMs: Math.round(g.decodeStreamMsSum / g.calls),
      },
    });
  }

  matrix.sort((a, b) => b.calls - a.calls);

  const reasoningBuckets = [...modelReasoningMap.values()]
    .map((b) => {
      b.ttfts.sort((x, y) => x - y);
      b.totals.sort((x, y) => x - y);
      return {
        fullModel: b.fullModel,
        bucket: b.bucket,
        order: b.order,
        calls: b.calls,
        ttftP50: Math.round(percentile(b.ttfts, 0.5)),
        ttftP90: Math.round(percentile(b.ttfts, 0.9)),
        totalP50: Math.round(percentile(b.totals, 0.5)),
        totalP90: Math.round(percentile(b.totals, 0.9)),
      };
    })
    .sort((a, b) => a.fullModel.localeCompare(b.fullModel) || a.order - b.order);

  const contextBuckets = [...modelContextMap.values()]
    .map((b) => {
      b.ttfts.sort((x, y) => x - y);
      b.totals.sort((x, y) => x - y);
      return {
        fullModel: b.fullModel,
        bucket: b.bucket,
        order: b.order,
        calls: b.calls,
        ttftP50: Math.round(percentile(b.ttfts, 0.5)),
        ttftP90: Math.round(percentile(b.ttfts, 0.9)),
        totalP50: Math.round(percentile(b.totals, 0.5)),
        cacheHitRate: b.cacheTotals > 0 ? Math.round((b.cacheHits / b.cacheTotals) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => a.fullModel.localeCompare(b.fullModel) || a.order - b.order);

  const hourly = hourlyBuckets.map((hb) => {
    hb.ttfts.sort((a, b) => a - b);
    hb.totals.sort((a, b) => a - b);
    hb.tpsList.sort((a, b) => a - b);
    return {
      hour: hb.hour,
      label: `${String(hb.hour).padStart(2, "0")}:00`,
      calls: hb.calls,
      ttftP50: Math.round(percentile(hb.ttfts, 0.5)),
      ttftP90: Math.round(percentile(hb.ttfts, 0.9)),
      totalP50: Math.round(percentile(hb.totals, 0.5)),
      tpsP50: Math.round(percentile(hb.tpsList, 0.5) * 10) / 10,
    };
  });

  // Generate actionable insights based on actual telemetry (100% model-agnostic)
  const insights = buildInsights(matrix, slowReasons, hiddenSpeedCalls, recoveredSpeedCalls, totalCalls);

  // Compute default rankings for each workload profile
  const rankingsByProfile = {};
  for (const [pid, prof] of Object.entries(WORKLOAD_PROFILES)) {
    rankingsByProfile[pid] = rankTelemetryCandidates(matrix, prof.weights, { profileId: pid });
  }

  // Extract top models by call volume for quick UI filter buttons
  const modelCallTotals = new Map();
  for (const row of matrix) {
    modelCallTotals.set(row.model, (modelCallTotals.get(row.model) || 0) + row.calls);
  }
  const topModels = [...modelCallTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([m]) => m);

  return {
    usagePath,
    exists: true,
    period,
    agentFilter,
    modelFilter,
    summary: {
      totalCalls,
      errorCalls,
      retriedCalls,
      cacheHitRate:
        totalInput + totalCacheRead > 0
          ? Math.round((totalCacheRead / (totalInput + totalCacheRead)) * 1000) / 10
          : 0,
      totalTokensM: Math.round(((totalInput + totalCacheRead + totalOutput) / 1_000_000) * 100) / 100,
      hiddenSpeedShare: totalCalls > 0 ? Math.round((hiddenSpeedCalls / totalCalls) * 1000) / 10 : 0,
      recoveredSpeedCalls,
    },
    profiles: WORKLOAD_PROFILES,
    rankingsByProfile,
    topModels,
    insights,
    matrix,
    reasoningBuckets,
    contextBuckets,
    attribution: slowReasons,
    hourly,
    recentSlowCalls: recentSlowCalls.reverse().slice(0, 25),
    agents: [...allAgents].sort(),
    models: [...allModels].sort(),
  };
}

const EFFORT_RANK = { none: 0, minimal: 1, low: 2, medium: 3, default: 3, high: 4, xhigh: 5, max: 6, ultra: 7 };

function buildInsights(matrix, slowReasons, hiddenSpeedCalls, recoveredSpeedCalls, totalCalls) {
  const list = [];
  if (!totalCalls) return list;

  // 1. Model-agnostic Effort Diminishing Returns Detector:
  // Group rows by fullModel and check if a high-tier effort (xhigh/max/ultra) has significantly worse
  // P50/P90 latency than a moderate effort (medium/high) or heavy tail latency.
  const byModel = new Map();
  for (const row of matrix) {
    if (row.calls < 10) continue;
    const arr = byModel.get(row.fullModel) || [];
    arr.push(row);
    byModel.set(row.fullModel, arr);
  }

  for (const [fullModel, rows] of byModel.entries()) {
    rows.sort((a, b) => (EFFORT_RANK[a.effort] ?? 3) - (EFFORT_RANK[b.effort] ?? 3));
    const extreme = rows.find((r) => ["xhigh", "max", "ultra"].includes(r.effort) && r.calls >= 15);
    const moderate = rows.find((r) => ["high", "medium", "low"].includes(r.effort) && r.calls >= 10);

    if (extreme && moderate && extreme.totalP90 > moderate.totalP90 * 1.25) {
      list.push({
        level: "warn",
        title: `推理档位边际收益预警：${fullModel} 在 [${extreme.effort}] 档位长尾显著拉长`,
        detail: `该模型在 ${extreme.effort} 档位 (${extreme.calls} 次调用) P90 总耗时达 ${(extreme.totalP90 / 1000).toFixed(1)}s（均思考 ${extreme.avgReasoning} tok），相比 ${moderate.effort} 档位 (P50 ${(moderate.totalP50 / 1000).toFixed(1)}s / P90 ${(moderate.totalP90 / 1000).toFixed(1)}s) 存在明显思考边际递减。日常多轮任务建议降档至 ${moderate.effort}。`,
      });
    } else if (extreme && extreme.totalP90 >= 20000) {
      list.push({
        level: "warn",
        title: `极高推理档位长尾提醒：${fullModel} [${extreme.effort}] P90 耗时达 ${(extreme.totalP90 / 1000).toFixed(1)}s`,
        detail: `共监测到 ${extreme.calls} 次 ${extreme.effort} 档位调用，P90 思考消耗达 ${extreme.p90Reasoning} tokens。在多轮工具循环中，每次起步等待都会乘以调用轮数 N，建议对比 high / medium 档位。`,
      });
    }
  }

  if (hiddenSpeedCalls > 0) {
    const pct = Math.round((hiddenSpeedCalls / totalCalls) * 100);
    list.push({
      level: "info",
      title: `已为你还原 ${recoveredSpeedCalls} 次「纯工具调用轮次」的真实流式速率 (占总调用 ${pct}%)`,
      detail: `当模型进行隐藏思考后直接输出工具调用 (无正文 first_text_ms) 时，常规统计会留空 tok/s。系统已通过底层 flow_ms (中间 80% 字节流窗口) 还原了真实传输流速。`,
    });
  }

  if (slowReasons.totalSlow > 0) {
    const topCauses = [
      { name: "深度思考长尾 (Reasoning ≥ 200 tok)", count: slowReasons.heavyReasoning },
      { name: "重度上下文膨胀 (Context ≥ 120K)", count: slowReasons.heavyContext },
      { name: "Prompt Cache 冷启动未命中", count: slowReasons.cacheColdStart },
      { name: "上游通道重试或并发排队", count: slowReasons.upstreamRetryOrQueue },
      { name: "本地 PII 隐私脱敏耗时", count: slowReasons.localMaskingLag },
    ].sort((a, b) => b.count - a.count);
    const primary = topCauses[0];
    if (primary && primary.count > 0) {
      list.push({
        level: "accent",
        title: `慢请求头号物理归因：${primary.name}（在 ${slowReasons.totalSlow} 次慢请求中占 ${Math.round((primary.count / slowReasons.totalSlow) * 100)}%）`,
        detail: `体感“忽快忽慢”主要由该因素拉长了首动作等待 (TTFT)，而非模型底层解码速率退化。`,
      });
    }
  }

  return list.slice(0, 4);
}
