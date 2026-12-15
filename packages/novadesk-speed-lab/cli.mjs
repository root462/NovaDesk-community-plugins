#!/usr/bin/env node
import { analyzeTelemetry } from "./lib/telemetry.mjs";
import { listGatewayModels, probeSingleTarget, PROBE_MODES } from "./lib/probe.mjs";
import { rankProbeCandidates, rankTelemetryCandidates, WORKLOAD_PROFILES } from "./lib/ranking.mjs";

const args = process.argv.slice(2);
const cmd = args[0] || "report";

function fmtSec(ms) {
  if (!ms || ms <= 0) return "—";
  return `${(ms / 1000).toFixed(1)}s`;
}

if (cmd === "report") {
  const period = args.find((a) => ["24h", "7d", "30d", "all"].includes(a)) || "7d";
  const modelArg = args.find((a) => a.startsWith("--model="))?.split("=")[1] || "";
  const agentArg = args.find((a) => a.startsWith("--agent="))?.split("=")[1] || "";
  const profileArg = args.find((a) => a.startsWith("--profile="))?.split("=")[1] || "agent_loop";
  const prof = WORKLOAD_PROFILES[profileArg] || WORKLOAD_PROFILES.agent_loop;

  const rep = await analyzeTelemetry({
    period,
    modelFilter: modelArg,
    agentFilter: agentArg,
  });

  const ranked = rankTelemetryCandidates(rep.matrix, prof.weights, { minCalls: 8, profileId: prof.id });

  console.log(`\n===================================================================================================`);
  console.log(`⚡ NovaDesk Speed & Effort Lab · 第一性原理加权选型排行榜 (窗口: ${period} | 场景: ${prof.name})`);
  console.log(`   权重配比: 首响敏捷度 ${prof.weights.resp}% · 流式吞吐率 ${prof.weights.tps}% · 长尾稳定性 ${prof.weights.stab}% · 推理效能 ${prof.weights.eff}%`);
  console.log(`===================================================================================================`);
  console.log(
    `总调用: ${rep.summary.totalCalls.toLocaleString()} 次 | 错误: ${rep.summary.errorCalls} | 重试: ${rep.summary.retriedCalls} | 缓存命中率: ${rep.summary.cacheHitRate}% | 还原纯工具流速度: ${rep.summary.recoveredSpeedCalls} 次\n`
  );

  if (rep.insights.length) {
    console.log(`📌 核心诊断发现：`);
    for (const ins of rep.insights) {
      const icon = ins.level === "warn" ? "⚠️" : ins.level === "accent" ? "🎯" : "💡";
      console.log(`  ${icon} ${ins.title}`);
      console.log(`     ${ins.detail}`);
    }
    console.log("");
  }

  console.log(`🏆 [${prof.name}] 综合加权选型排行榜 (Top 12, 样本 ≥ 3):`);
  console.log(
    `${"Rank".padEnd(5)} | ${"Score".padEnd(8)} | ${"Candidate (Provider/Model)".padEnd(32)} | ${"Effort".padEnd(7)} | ${"Calls".padStart(6)} | ${"TTFT P50/P90".padStart(14)} | ${"Total P50/P90".padStart(15)} | ${"Decode TPS".padStart(11)} | ${"Subscores (敏/速/稳/效)"}`
  );
  console.log("-".repeat(134));
  for (const row of ranked.slice(0, 12)) {
    const ttftStr = `${fmtSec(row.ttftP50)} / ${fmtSec(row.ttftP90)}`;
    const totStr = `${fmtSec(row.totalP50)} / ${fmtSec(row.totalP90)}`;
    const tpsStr = row.tpsP50 > 0 ? `${row.tpsP50.toFixed(0)} tok/s` : "—";
    const sc = row.scores;
    const subStr = `${sc.resp}/${sc.tps}/${sc.stab}/${sc.eff}`;
    console.log(
      `${("#" + row.rank).padEnd(5)} | ${`${sc.composite} (${sc.grade})`.padEnd(8)} | ${row.fullModel.slice(0, 32).padEnd(32)} | ${row.effort.padEnd(7)} | ${String(row.calls).padStart(6)} | ${ttftStr.padStart(14)} | ${totStr.padStart(15)} | ${tpsStr.padStart(11)} | ${subStr}`
    );
  }

  // Also show top #1 winner across all 4 workload profiles
  console.log(`\n🧭 四大典型工作负载的榜首最优解对比：`);
  for (const [pid, p] of Object.entries(WORKLOAD_PROFILES)) {
    const rList = rep.rankingsByProfile?.[pid] || [];
    const top = rList[0];
    if (top) {
      console.log(
        `  • ${p.name.padEnd(14)} ➔ 🥇 ${top.fullModel} [${top.effort}] · 综合 ${top.scores.composite}分 (${top.scores.grade}) · TTFT ${fmtSec(top.ttftP50)} · 流速 ${top.tpsP50.toFixed(0)} tok/s`
      );
    }
  }
  console.log("");
} else if (cmd === "probe") {
  const mode = args.includes("--bug") ? "bug_reasoning" : "code_stream";
  const profileArg = args.find((a) => a.startsWith("--profile="))?.split("=")[1] || "agent_loop";
  const prof = WORKLOAD_PROFILES[profileArg] || WORKLOAD_PROFILES.agent_loop;

  // Dynamically discover top reasoning models from gateway & telemetry
  const [rep, gwModels] = await Promise.all([
    analyzeTelemetry({ period: "7d" }),
    listGatewayModels().catch(() => []),
  ]);

  const topNames = new Set((rep.topModels || []).slice(0, 2));
  let pickedModels = gwModels.filter((m) => !m.id.startsWith("auto/") && topNames.has(m.id.split("/").pop()));
  if (!pickedModels.length) {
    pickedModels = gwModels.filter((m) => !m.id.startsWith("auto/") && m.reasoning).slice(0, 2);
  }

  const targets = [];
  for (const m of pickedModels) {
    for (const e of ["low", "medium", "high", "xhigh"]) {
      if (m.efforts.includes(e)) {
        targets.push({ model: m.id, effort: e, prefersResponses: m.prefersResponses });
      }
    }
  }

  console.log(`\n🚀 正在并发执行 [${PROBE_MODES[mode].name}] (${targets.length} 组候选)...`);
  const rawResults = await Promise.all(
    targets.map(async (t) => {
      try {
        const r = await probeSingleTarget(t, { mode, timeoutMs: 60_000 });
        return { ...t, ...r };
      } catch (e) {
        return { ...t, status: "error", error: String(e?.message || e) };
      }
    })
  );

  const ranked = rankProbeCandidates(rawResults, prof.weights, { profileId: prof.id });

  console.log(`\n🏁 实时并发实测加权排行榜 (场景: ${prof.name}):`);
  console.log(
    `${"Rank".padEnd(5)} | ${"Score".padEnd(8)} | ${"Model".padEnd(28)} | ${"Effort".padEnd(7)} | ${"TTFT".padStart(7)} | ${"Total".padStart(7)} | ${"Decode TPS".padStart(11)} | ${"Out/Reas".padStart(10)} | Quality`
  );
  console.log("-".repeat(118));
  for (const r of ranked) {
    console.log(
      `${("#" + r.rank).padEnd(5)} | ${`${r.scores.composite} (${r.scores.grade})`.padEnd(8)} | ${r.model.padEnd(28)} | ${r.effort.padEnd(7)} | ${fmtSec(r.ttftMs).padStart(7)} | ${fmtSec(r.totalMs).padStart(7)} | ${(r.decodeTps + " tok/s").padStart(11)} | ${`${r.answerTokens}/${r.reasoningTokens}`.padStart(10)} | ${r.qualityNote}`
    );
  }

  console.log(`\n🧭 本轮实测在不同工作负载下的最优推荐：`);
  for (const p of Object.values(WORKLOAD_PROFILES)) {
    const top = rankProbeCandidates(rawResults, p.weights, { profileId: p.id })[0];
    if (top) {
      console.log(
        `  • ${p.name.padEnd(14)} ➔ 🏆 ${top.model} [${top.effort}] (${top.scores.composite}分/${top.scores.grade}) · TTFT ${fmtSec(top.ttftMs)} · 流速 ${top.decodeTps} tok/s`
      );
    }
  }
  console.log("");
} else {
  console.log("Usage: novadesk-speed-lab [report [24h|7d|30d|all] [--profile=agent_loop|interactive_chat|deep_reasoning|cost_efficiency] | probe [--bug]]");
}
