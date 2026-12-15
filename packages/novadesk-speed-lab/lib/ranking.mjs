/**
 * First-Principles Multi-Dimensional Evaluation & Weighted Ranking Engine
 *
 * Evaluates any (Provider × Model × Effort) candidate across 4 orthogonal physical dimensions:
 * 1. Responsiveness (首响敏捷度, 0–100): How fast the first token/tool action arrives (TTFT).
 * 2. Throughput     (流式吞吐率, 0–100): Streamed token generation rate after first token (Decode tok/s).
 * 3. Stability      (长尾稳定性, 0–100): P90/P50 tail jitter control, low slow-call share, and completion speed.
 * 4. Efficiency     (推理效能比, 0–100): Reasoning token economy, prompt cache hit rate, and task accuracy.
 */

export const WORKLOAD_PROFILES = {
  agent_loop: {
    id: "agent_loop",
    name: "多轮 Agent 工具协同",
    subtitle: "总耗时 ≈ 轮数 N × TTFT，首字敏捷度与长尾稳定性占主导",
    weights: { resp: 45, tps: 15, stab: 25, eff: 15 },
  },
  interactive_chat: {
    id: "interactive_chat",
    name: "交互问答与长代码生成",
    subtitle: "单轮输出较长，流式吐字速率 (Decode tok/s) 与首响共同决定体感",
    weights: { resp: 25, tps: 45, stab: 15, eff: 15 },
  },
  deep_reasoning: {
    id: "deep_reasoning",
    name: "复杂推理与边界攻坚",
    subtitle: "容忍适度思考等待，优先保障边界检出质量、缓存与长尾可控",
    weights: { resp: 15, tps: 15, stab: 30, eff: 40 },
  },
  cost_efficiency: {
    id: "cost_efficiency",
    name: "高频批处理与高性价比",
    subtitle: "强调前缀缓存命中率、思考 Token 克制程度与高吞吐",
    weights: { resp: 20, tps: 30, stab: 15, eff: 35 },
  },
};

const EFFORT_DEPTH_SCORE = {
  none: 22,
  minimal: 32,
  low: 48,
  default: 68,
  medium: 75,
  high: 96,
  xhigh: 94, // slight penalty vs high for diminishing returns
  max: 92,
  ultra: 90,
};

function clamp(min, max, val) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Physical mapping of TTFT (ms) -> 0..100 score.
 * ~1.5s -> 92, ~3.5s -> 77, ~6s -> 62, ~10s -> 44, ~18s -> 22
 */
export function scoreResponsiveness(ttftMs) {
  if (!ttftMs || ttftMs <= 0) return 0;
  return clamp(0, 100, Math.round(105 * Math.exp(-ttftMs / 11500)));
}

/**
 * Physical mapping of Decode TPS (tok/s) -> 0..100 score.
 * ~30 tok/s -> 42, ~55 tok/s -> 63, ~90 tok/s -> 81, ~150 tok/s -> 93
 */
export function scoreThroughput(tps) {
  if (!tps || tps <= 0) return 0;
  return clamp(0, 100, Math.round(100 * (1 - Math.exp(-tps / 55))));
}

/**
 * Score stability (0..100) for a historical telemetry row.
 * Considers P90/P50 tail ratio, slow request percentage, and P90 absolute ceiling.
 */
export function scoreTelemetryStability(row) {
  const p50 = Number(row.totalP50 || 0);
  const p90 = Number(row.totalP90 || p50);
  if (p50 <= 0) return 0;

  const tailRatio = p90 / Math.max(500, p50); // Ideal ~1.2 - 1.6
  const ratioScore = 100 * Math.exp(-Math.max(0, tailRatio - 1.15) / 1.8);
  const slowPenalty = Number(row.slowShare || 0) * 0.75; // 0..75
  const p90Score = 100 * Math.exp(-p90 / 32000);

  return clamp(0, 100, Math.round(ratioScore * 0.45 + p90Score * 0.35 + Math.max(0, 100 - slowPenalty) * 0.2));
}

/**
 * Score efficiency (0..100) for a historical telemetry row.
 * Considers prompt cache hit rate and reasoning token restraint.
 */
export function scoreTelemetryEfficiency(row, profileId = "agent_loop") {
  const cacheScore = clamp(0, 100, Number(row.cacheHitRate || 0));
  const avgReas = Number(row.avgReasoning || 0);
  const effortKey = String(row.effort || "default").toLowerCase();
  const depthScore = EFFORT_DEPTH_SCORE[effortKey] ?? 68;

  if (profileId === "deep_reasoning") {
    // In deep reasoning mode, reward sufficient thinking depth (high/medium) + cache hit rate,
    // while still penalizing runaway >500 token stalls.
    const sweetThink = avgReas >= 35 && avgReas <= 350 ? 96 : avgReas > 350 ? 74 : 52;
    return clamp(0, 100, Math.round(depthScore * 0.5 + sweetThink * 0.25 + cacheScore * 0.25));
  }

  // Moderate reasoning (0..120 tokens) is economical; >400 tokens has diminishing returns
  const reasEconomy = 100 * Math.exp(-Math.max(0, avgReas - 60) / 380);

  const phases = row.phases || {};
  const totalPhase = Math.max(
    1,
    (phases.gatewayMs || 0) +
      (phases.prefillWaitMs || 0) +
      (phases.thinkWindowMs || 0) +
      (phases.decodeStreamMs || 0)
  );
  const thinkShare = (phases.thinkWindowMs || 0) / totalPhase;
  const thinkRestraint = Math.round((1 - Math.min(0.85, thinkShare)) * 100);

  return clamp(0, 100, Math.round(cacheScore * 0.4 + reasEconomy * 0.35 + depthScore * 0.15 + thinkRestraint * 0.1));
}

/**
 * Score stability (0..100) for a single active probe item.
 */
export function scoreProbeStability(item) {
  const totalMs = Number(item.totalMs || 0);
  if (item.status !== "ok" || totalMs <= 0) return 0;
  // End-to-end completion speed & low thinking bloat
  const e2eScore = 105 * Math.exp(-totalMs / 15000);
  return clamp(0, 100, Math.round(e2eScore));
}

/**
 * Score efficiency & quality (0..100) for a single active probe item.
 */
export function scoreProbeEfficiency(item, profileId = "agent_loop") {
  if (item.status !== "ok") return 0;
  const qNote = String(item.qualityNote || "");
  const qualityScore = qNote.startsWith("✅")
    ? 100
    : qNote.startsWith("⚠️")
    ? 58
    : qNote.startsWith("❌")
    ? 20
    : 85;

  const effortKey = String(item.effort || "default").toLowerCase();
  const depthScore = EFFORT_DEPTH_SCORE[effortKey] ?? 68;

  const ans = Math.max(1, Number(item.answerTokens || 1));
  const reas = Math.max(0, Number(item.reasoningTokens || 0));
  const tokenEfficiency = Math.round((ans / (ans + reas * 0.6)) * 100);

  if (profileId === "deep_reasoning") {
    return clamp(0, 100, Math.round(qualityScore * 0.55 + depthScore * 0.3 + tokenEfficiency * 0.15));
  }
  return clamp(0, 100, Math.round(qualityScore * 0.55 + tokenEfficiency * 0.3 + depthScore * 0.15));
}

export function gradeOf(score) {
  if (score >= 82) return "S";
  if (score >= 70) return "A";
  if (score >= 56) return "B";
  return "C";
}

export function normalizeWeights(weights = {}) {
  const resp = Math.max(0, Number(weights.resp ?? 45));
  const tps = Math.max(0, Number(weights.tps ?? 15));
  const stab = Math.max(0, Number(weights.stab ?? 25));
  const eff = Math.max(0, Number(weights.eff ?? 15));
  const sum = resp + tps + stab + eff || 100;
  return {
    resp: resp / sum,
    tps: tps / sum,
    stab: stab / sum,
    eff: eff / sum,
    raw: { resp: Math.round((resp / sum) * 100), tps: Math.round((tps / sum) * 100), stab: Math.round((stab / sum) * 100), eff: Math.round((eff / sum) * 100) },
  };
}

/**
 * Rank telemetry matrix rows by weighted multi-dimensional score.
 */
export function rankTelemetryCandidates(
  matrix = [],
  weights = WORKLOAD_PROFILES.agent_loop.weights,
  { minCalls = 8, profileId = "agent_loop" } = {}
) {
  const w = normalizeWeights(weights);
  const eligible = matrix.filter((r) => r.calls >= minCalls && r.ttftP50 > 0);
  const pool = eligible.length >= 2 ? eligible : matrix.filter((r) => r.calls >= 3 && r.ttftP50 > 0);
  const finalPool = pool.length ? pool : matrix.filter((r) => r.ttftP50 > 0);

  const scored = finalPool.map((r) => {
    const respScore = scoreResponsiveness(r.ttftP50);
    const tpsScore = r.tpsP50 > 0 ? scoreThroughput(r.tpsP50) : 50;
    const stabScore = scoreTelemetryStability(r);
    const effScore = scoreTelemetryEfficiency(r, profileId);

    // Sample-size confidence factor: full weight at >=12 calls, slight discount for tiny test samples
    const sampleFactor = r.calls >= 12 ? 1.0 : r.calls >= 5 ? 0.96 : 0.90;
    const rawComposite =
      respScore * w.resp + tpsScore * w.tps + stabScore * w.stab + effScore * w.eff;
    const composite = Math.round(rawComposite * sampleFactor);

    const confidence = r.calls >= 50 ? "high" : r.calls >= 10 ? "medium" : "low";

    return {
      ...r,
      scores: {
        resp: respScore,
        tps: tpsScore,
        stab: stabScore,
        eff: effScore,
        composite,
        grade: gradeOf(composite),
        confidence,
      },
    };
  });

  scored.sort((a, b) => b.scores.composite - a.scores.composite || a.totalP50 - b.totalP50);
  return scored.map((item, idx) => ({ ...item, rank: idx + 1 }));
}

/**
 * Rank active probe items by weighted multi-dimensional score.
 */
export function rankProbeCandidates(
  items = [],
  weights = WORKLOAD_PROFILES.agent_loop.weights,
  { profileId = "agent_loop" } = {}
) {
  const w = normalizeWeights(weights);
  const okItems = items.filter((it) => it.status === "ok" && it.totalMs > 0);

  const scored = okItems.map((it) => {
    const respScore = scoreResponsiveness(it.ttftMs);
    const tpsScore = scoreThroughput(it.decodeTps);
    const stabScore = scoreProbeStability(it);
    const effScore = scoreProbeEfficiency(it, profileId);

    const composite = Math.round(
      respScore * w.resp + tpsScore * w.tps + stabScore * w.stab + effScore * w.eff
    );

    return {
      ...it,
      scores: {
        resp: respScore,
        tps: tpsScore,
        stab: stabScore,
        eff: effScore,
        composite,
        grade: gradeOf(composite),
      },
    };
  });

  scored.sort((a, b) => b.scores.composite - a.scores.composite || a.totalMs - b.totalMs);
  return scored.map((item, idx) => ({ ...item, rank: idx + 1 }));
}
