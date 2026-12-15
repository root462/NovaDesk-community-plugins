(() => {
  // 1. Apply NovaDesk theme & design tokens passed via query string
  const params = new URLSearchParams(location.search);
  const themeParam = params.get("theme");
  if (themeParam === "light" || themeParam === "dark") {
    document.documentElement.dataset.theme = themeParam;
  } else if (matchMedia("(prefers-color-scheme: light)").matches) {
    document.documentElement.dataset.theme = "light";
  }

  const rawTokens = params.get("tokens");
  if (rawTokens) {
    try {
      const tokens = JSON.parse(decodeURIComponent(escape(atob(rawTokens))));
      for (const [k, v] of Object.entries(tokens)) {
        if (v) document.documentElement.style.setProperty(`--${k}`, String(v));
      }
    } catch {
      // ignore invalid token param
    }
  }

  const WORKLOAD_PROFILES = {
    agent_loop: {
      id: "agent_loop",
      name: "多轮 Agent 工具协同",
      subtitle: "总耗时 ≈ 轮数 N × TTFT，首字敏捷度 (45%) 与长尾稳定性 (25%) 占主导",
      weights: { resp: 45, tps: 15, stab: 25, eff: 15 },
    },
    interactive_chat: {
      id: "interactive_chat",
      name: "交互问答与长代码生成",
      subtitle: "单轮输出较长，流式吐字速率 Decode tok/s (45%) 与首响 (25%) 共同决定体感",
      weights: { resp: 25, tps: 45, stab: 15, eff: 15 },
    },
    deep_reasoning: {
      id: "deep_reasoning",
      name: "复杂推理与边界攻坚",
      subtitle: "容忍适度思考等待，优先保障推理效能与边界检出质量 (40%) 及长尾可控 (30%)",
      weights: { resp: 15, tps: 15, stab: 30, eff: 40 },
    },
    cost_efficiency: {
      id: "cost_efficiency",
      name: "高频批处理与高性价比",
      subtitle: "强调前缀缓存命中率、思考 Token 克制程度 (35%) 与高吞吐 (30%)",
      weights: { resp: 20, tps: 30, stab: 15, eff: 35 },
    },
  };

  // Client-side scoring functions (mirrors lib/ranking.mjs for instant 0ms slider interaction)
  const clamp = (min, max, val) => Math.max(min, Math.min(max, val));
  const scoreResp = (ttft) => (!ttft || ttft <= 0 ? 0 : clamp(0, 100, Math.round(105 * Math.exp(-ttft / 11500))));
  const scoreTps = (tps) => (!tps || tps <= 0 ? 0 : clamp(0, 100, Math.round(100 * (1 - Math.exp(-tps / 55)))));
  const gradeOf = (s) => (s >= 82 ? "S" : s >= 70 ? "A" : s >= 56 ? "B" : "C");

  const EFFORT_DEPTH_SCORE = {
    none: 22,
    minimal: 32,
    low: 48,
    default: 68,
    medium: 75,
    high: 96,
    xhigh: 94,
    max: 92,
    ultra: 90,
  };

  function scoreTelemetryRow(r, w, profileId = "agent_loop") {
    const resp = scoreResp(r.ttftP50);
    const tps = r.tpsP50 > 0 ? scoreTps(r.tpsP50) : 50;
    const p50 = Number(r.totalP50 || 0);
    const p90 = Number(r.totalP90 || p50);
    const tailRatio = p50 > 0 ? p90 / Math.max(500, p50) : 2;
    const ratioScore = 100 * Math.exp(-Math.max(0, tailRatio - 1.15) / 1.8);
    const p90Score = 100 * Math.exp(-p90 / 32000);
    const slowPen = Number(r.slowShare || 0) * 0.75;
    const stab = clamp(0, 100, Math.round(ratioScore * 0.45 + p90Score * 0.35 + Math.max(0, 100 - slowPen) * 0.2));

    const cacheScore = clamp(0, 100, Number(r.cacheHitRate || 0));
    const avgReas = Number(r.avgReasoning || 0);
    const effortKey = String(r.effort || "default").toLowerCase();
    const depthScore = EFFORT_DEPTH_SCORE[effortKey] ?? 68;

    let eff;
    if (profileId === "deep_reasoning") {
      const sweetThink = avgReas >= 35 && avgReas <= 350 ? 96 : avgReas > 350 ? 74 : 52;
      eff = clamp(0, 100, Math.round(depthScore * 0.5 + sweetThink * 0.25 + cacheScore * 0.25));
    } else {
      const reasEcon = 100 * Math.exp(-Math.max(0, avgReas - 60) / 380);
      const phases = r.phases || {};
      const totP = Math.max(1, (phases.gatewayMs || 0) + (phases.prefillWaitMs || 0) + (phases.thinkWindowMs || 0) + (phases.decodeStreamMs || 0));
      const thinkRestraint = Math.round((1 - Math.min(0.85, (phases.thinkWindowMs || 0) / totP)) * 100);
      eff = clamp(0, 100, Math.round(cacheScore * 0.4 + reasEcon * 0.35 + depthScore * 0.15 + thinkRestraint * 0.1));
    }

    const sum = Math.max(1, w.resp + w.tps + w.stab + w.eff);
    const sampleFactor = r.calls >= 12 ? 1.0 : r.calls >= 5 ? 0.96 : 0.90;
    const composite = Math.round(((resp * w.resp + tps * w.tps + stab * w.stab + eff * w.eff) / sum) * sampleFactor);
    return { resp, tps, stab, eff, composite, grade: gradeOf(composite) };
  }

  function scoreProbeItem(it, w, profileId = "agent_loop") {
    if (it.status !== "ok" || !it.totalMs) return null;
    const resp = scoreResp(it.ttftMs);
    const tps = scoreTps(it.decodeTps);
    const stab = clamp(0, 100, Math.round(105 * Math.exp(-it.totalMs / 15000)));
    const qNote = String(it.qualityNote || "");
    const qScore = qNote.startsWith("✅") ? 100 : qNote.startsWith("⚠️") ? 58 : qNote.startsWith("❌") ? 20 : 85;
    const effortKey = String(it.effort || "default").toLowerCase();
    const depthScore = EFFORT_DEPTH_SCORE[effortKey] ?? 68;
    const ans = Math.max(1, Number(it.answerTokens || 1));
    const reas = Math.max(0, Number(it.reasoningTokens || 0));
    const tokEff = Math.round((ans / (ans + reas * 0.6)) * 100);
    const eff =
      profileId === "deep_reasoning"
        ? clamp(0, 100, Math.round(qScore * 0.55 + depthScore * 0.3 + tokEff * 0.15))
        : clamp(0, 100, Math.round(qScore * 0.55 + tokEff * 0.3 + depthScore * 0.15));

    const sum = Math.max(1, w.resp + w.tps + w.stab + w.eff);
    const composite = Math.round((resp * w.resp + tps * w.tps + stab * w.stab + eff * w.eff) / sum);
    return { resp, tps, stab, eff, composite, grade: gradeOf(composite) };
  }

  // State
  let telemetryState = {
    period: "7d",
    agent: "",
    model: "",
    bucketType: "reasoning",
    profile: "agent_loop",
    weights: { ...WORKLOAD_PROFILES.agent_loop.weights },
    report: null,
  };

  let probeState = {
    models: [],
    selected: new Set(),
    pollingTimer: null,
    currentRun: null,
    history: [],
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtSec(ms) {
    if (ms === null || ms === undefined || ms <= 0) return "—";
    if (ms < 1000) return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function effortChip(effort) {
    const e = String(effort || "default").toLowerCase();
    return `<span class="effort-chip e-${esc(e)}">${esc(effort || "default")}</span>`;
  }

  // Tab Switching
  for (const btn of $$(".tab-btn")) {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      for (const b of $$(".tab-btn")) {
        b.classList.toggle("active", b.dataset.tab === tab);
        b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false");
      }
      $("#view-telemetry").hidden = tab !== "telemetry";
      $("#view-probe").hidden = tab !== "probe";
      if (tab === "probe" && !probeState.models.length) {
        initProbeTab();
      }
    });
  }

  // ---- WEIGHT SLIDERS & PROFILE SELECTOR ----

  function syncWeightUI() {
    const w = telemetryState.weights;
    const sum = Math.max(1, w.resp + w.tps + w.stab + w.eff);
    $("#wSliderResp").value = w.resp;
    $("#wSliderTps").value = w.tps;
    $("#wSliderStab").value = w.stab;
    $("#wSliderEff").value = w.eff;
    $("#wValResp").textContent = `${Math.round((w.resp / sum) * 100)}%`;
    $("#wValTps").textContent = `${Math.round((w.tps / sum) * 100)}%`;
    $("#wValStab").textContent = `${Math.round((w.stab / sum) * 100)}%`;
    $("#wValEff").textContent = `${Math.round((w.eff / sum) * 100)}%`;
  }

  for (const btn of $$("#profileSelector .seg-btn")) {
    btn.addEventListener("click", () => {
      for (const b of $$("#profileSelector .seg-btn")) b.classList.toggle("active", b === btn);
      const pid = btn.dataset.profile;
      const prof = WORKLOAD_PROFILES[pid];
      if (prof) {
        telemetryState.profile = pid;
        telemetryState.weights = { ...prof.weights };
        $("#profileDesc").textContent = `${prof.name}：${prof.subtitle}`;
        syncWeightUI();
        if (telemetryState.report) renderRankedMatrix(telemetryState.report);
        if (probeState.currentRun) renderProbeRun(probeState.currentRun);
      }
    });
  }

  for (const [id, key] of [
    ["#wSliderResp", "resp"],
    ["#wSliderTps", "tps"],
    ["#wSliderStab", "stab"],
    ["#wSliderEff", "eff"],
  ]) {
    $(id).addEventListener("input", (e) => {
      telemetryState.weights[key] = Number(e.target.value);
      for (const b of $$("#profileSelector .seg-btn")) b.classList.remove("active");
      $("#profileDesc").textContent = "自定义四维物理权重：实时根据你的偏好重排全部候选模型与档位";
      syncWeightUI();
      if (telemetryState.report) renderRankedMatrix(telemetryState.report);
      if (probeState.currentRun) renderProbeRun(probeState.currentRun);
    });
  }

  // ---- TELEMETRY TAB ----

  async function loadTelemetry() {
    const q = new URLSearchParams({
      period: telemetryState.period,
      agent: telemetryState.agent,
      model: telemetryState.model,
    });
    try {
      const res = await fetch(`api/telemetry?${q}`);
      const rep = await res.json();
      telemetryState.report = rep;
      renderTelemetry(rep);
    } catch (err) {
      $("#matrixBody").innerHTML = `<tr><td colspan="11" class="empty-cell">读取遥测账单失败：${esc(err?.message || err)}</td></tr>`;
    }
  }

  function renderQuickModelButtons(rep) {
    const box = $("#quickModelFilters");
    // Only rebuild dynamic model buttons when viewing unfiltered list
    if (telemetryState.model && box.children.length > 1) return;
    const topModels = rep.topModels || [];
    box.innerHTML =
      `<button type="button" class="seg-btn ${telemetryState.model === "" ? "active" : ""}" data-qmodel="">全部模型</button>` +
      topModels
        .slice(0, 4)
        .map(
          (m) =>
            `<button type="button" class="seg-btn ${telemetryState.model === m ? "active" : ""}" data-qmodel="${esc(m)}">${esc(m)}</button>`
        )
        .join("");

    for (const btn of box.querySelectorAll(".seg-btn")) {
      btn.addEventListener("click", () => {
        for (const b of box.querySelectorAll(".seg-btn")) b.classList.toggle("active", b === btn);
        telemetryState.model = btn.dataset.qmodel;
        loadTelemetry();
      });
    }
  }

  function renderTelemetry(rep) {
    const s = rep.summary || {};
    $("#tabCallsCount").textContent = `${(s.totalCalls || 0).toLocaleString()} 次`;
    $("#kpiTotalCalls").textContent = (s.totalCalls || 0).toLocaleString();
    $("#kpiErrorSub").textContent = `错误 ${s.errorCalls || 0} 次 · 重试 ${s.retriedCalls || 0} 次`;
    $("#kpiCacheHit").textContent = `${s.cacheHitRate ?? 0}%`;
    $("#kpiTokensSub").textContent = `累计吞吐 ${s.totalTokensM ?? 0}M Tokens`;
    $("#kpiRecoveredSpeed").textContent = `${(s.recoveredSpeedCalls || 0).toLocaleString()} 轮`;
    $("#kpiHiddenSub").textContent = `占全部调用 ${s.hiddenSpeedShare ?? 0}% 的纯工具调用已还原流速`;

    const slowTotal = rep.attribution?.totalSlow || 0;
    const slowPct = s.totalCalls > 0 ? ((slowTotal / s.totalCalls) * 100).toFixed(1) : "0.0";
    $("#kpiSlowCount").textContent = `${slowPct}%`;
    $("#kpiRetrySub").textContent = `共 ${slowTotal.toLocaleString()} 轮耗时 ≥18s 或 TTFT ≥13s`;

    renderQuickModelButtons(rep);

    // Agent dropdown options
    const agentSel = $("#agentSelect");
    const curAgent = telemetryState.agent;
    const agents = rep.agents || [];
    agentSel.innerHTML =
      `<option value="">全部 Agent</option>` +
      agents
        .map((a) => `<option value="${esc(a)}" ${a === curAgent ? "selected" : ""}>${esc(a)}</option>`)
        .join("");

    // Insights
    const insightsBox = $("#insightsBox");
    if (Array.isArray(rep.insights) && rep.insights.length) {
      insightsBox.innerHTML = rep.insights
        .map(
          (ins) => `
          <div class="insight-item ${esc(ins.level)}">
            <div class="insight-title">${esc(ins.title)}</div>
            <div class="insight-detail">${esc(ins.detail)}</div>
          </div>`
        )
        .join("");
    } else {
      insightsBox.innerHTML = "";
    }

    renderRankedMatrix(rep);
    renderAttribution(rep.attribution || {});
    renderBuckets(rep);
    renderHourly(rep.hourly || []);
    renderSlowCalls(rep.recentSlowCalls || []);
  }

  function renderRankedMatrix(rep) {
    const rawRows = rep.matrix || [];
    if (!rawRows.length) {
      $("#podiumGrid").innerHTML = "";
      $("#matrixBody").innerHTML = `<tr><td colspan="11" class="empty-cell">当前筛选条件下暂无调用记录</td></tr>`;
      return;
    }

    const w = telemetryState.weights;
    const scoredRows = rawRows
      .filter((r) => r.ttftP50 > 0)
      .map((r) => ({ ...r, sc: scoreTelemetryRow(r, w, telemetryState.profile) }))
      .sort((a, b) => {
        // Put rows with >= 8 samples ahead of tiny test samples
        const aReliable = a.calls >= 8 ? 1 : 0;
        const bReliable = b.calls >= 8 ? 1 : 0;
        if (aReliable !== bReliable) return bReliable - aReliable;
        return b.sc.composite - a.sc.composite || a.totalP50 - b.totalP50;
      });

    // Top 3 Podium Cards
    const medals = ["🥇 榜首首选", "🥈 次席推荐", "🥉 季军候选"];
    $("#podiumGrid").innerHTML = scoredRows
      .slice(0, 3)
      .map(
        (r, idx) => `
        <div class="podium-card rank-${idx + 1}">
          <div class="podium-top">
            <div class="rank-medal">
              <span>${medals[idx]}</span>
              ${effortChip(r.effort)}
            </div>
            <div class="score-pill">
              <span>${r.sc.composite} 分</span>
              <span class="grade-tag grade-${r.sc.grade}">${r.sc.grade}</span>
            </div>
          </div>
          <div>
            <div class="model-name" style="font-size:14px">${esc(r.model)}</div>
            <div class="provider-tag">${esc(r.provider)} · 基于 ${r.calls.toLocaleString()} 次真实调用</div>
          </div>
          <div class="subscore-row">
            <span class="subscore-chip">TTFT P50 <strong>${fmtSec(r.ttftP50)}</strong> (${r.sc.resp}分)</span>
            <span class="subscore-chip">流速 <strong>${r.tpsP50 > 0 ? r.tpsP50.toFixed(0) : "—"} tok/s</strong> (${r.sc.tps}分)</span>
            <span class="subscore-chip">稳定 <strong>${r.sc.stab}分</strong></span>
            <span class="subscore-chip">效能 <strong>${r.sc.eff}分</strong></span>
          </div>
        </div>`
      )
      .join("");

    // Full Ranked Table
    $("#matrixBody").innerHTML = scoredRows
      .map((r, idx) => {
        const p = r.phases || {};
        const pTotal = Math.max(1, p.gatewayMs + p.prefillWaitMs + p.thinkWindowMs + p.decodeStreamMs);
        const gwPct = ((p.gatewayMs / pTotal) * 100).toFixed(1);
        const prePct = ((p.prefillWaitMs / pTotal) * 100).toFixed(1);
        const thkPct = ((p.thinkWindowMs / pTotal) * 100).toFixed(1);
        const decPct = ((p.decodeStreamMs / pTotal) * 100).toFixed(1);

        const tpsDisplay =
          r.tpsP50 > 0
            ? `<strong>${r.tpsP50.toFixed(0)}</strong> <span class="provider-tag">/ ${r.tpsP90.toFixed(0)} tok/s</span>`
            : `<span class="provider-tag">—</span>`;

        const rankBadge = idx === 0 ? "🥇 #1" : idx === 1 ? "🥈 #2" : idx === 2 ? "🥉 #3" : `#${idx + 1}`;

        return `
          <tr>
            <td class="num"><strong>${rankBadge}</strong></td>
            <td>
              <div class="score-pill">
                <span>${r.sc.composite}</span>
                <span class="grade-tag grade-${r.sc.grade}">${r.sc.grade}</span>
              </div>
              <div class="provider-tag" style="margin-top:3px">敏${r.sc.resp} · 速${r.sc.tps} · 稳${r.sc.stab} · 效${r.sc.eff}</div>
            </td>
            <td>
              <div class="model-name">${esc(r.model)}</div>
              <div class="provider-tag">${esc(r.provider)}</div>
            </td>
            <td>${effortChip(r.effort)}</td>
            <td class="num">${r.calls.toLocaleString()}</td>
            <td class="num">
              <strong>${fmtSec(r.ttftP50)}</strong>
              <span class="provider-tag"> / ${fmtSec(r.ttftP90)}</span>
            </td>
            <td class="num">
              <strong>${fmtSec(r.totalP50)}</strong>
              <span class="provider-tag"> / ${fmtSec(r.totalP90)}</span>
            </td>
            <td class="num">${tpsDisplay}</td>
            <td class="num">
              ${r.avgReasoning} <span class="provider-tag">/ ${r.p90Reasoning}</span>
            </td>
            <td class="num">
              <span style="color:var(--green)">${r.cacheHitRate}%</span>
              <span class="provider-tag"> · ${r.avgContextK}K</span>
            </td>
            <td>
              <div class="phase-bar-wrap" title="网关开销: ${fmtSec(p.gatewayMs)} | 预填充等待: ${fmtSec(p.prefillWaitMs)} | 思考耗时: ${fmtSec(p.thinkWindowMs)} | 流式传输: ${fmtSec(p.decodeStreamMs)}">
                <div class="phase-bar">
                  <div class="phase-seg c-gw" style="width:${gwPct}%"></div>
                  <div class="phase-seg c-pre" style="width:${prePct}%"></div>
                  <div class="phase-seg c-think" style="width:${thkPct}%"></div>
                  <div class="phase-seg c-dec" style="width:${decPct}%"></div>
                </div>
                <div class="phase-labels">
                  <span>预填 ${fmtSec(p.prefillWaitMs)}</span>
                  <span>思考 ${fmtSec(p.thinkWindowMs)}</span>
                  <span>输出 ${fmtSec(p.decodeStreamMs)}</span>
                </div>
              </div>
            </td>
          </tr>`;
      })
      .join("");
  }

  function renderAttribution(attr) {
    const total = Math.max(1, attr.totalSlow || 0);
    const items = [
      {
        label: "🔥 深度思考长尾 (单轮隐藏 Reasoning ≥ 200 tokens)",
        count: attr.heavyReasoning || 0,
        color: "var(--amber)",
      },
      {
        label: "📦 重度上下文膨胀 (单轮输入+缓存 Context ≥ 120K tokens)",
        count: attr.heavyContext || 0,
        color: "var(--accent)",
      },
      {
        label: "🧊 Prompt Cache 冷启动未命中 (新增输入 ≥ 12K tokens)",
        count: attr.cacheColdStart || 0,
        color: "var(--purple)",
      },
      {
        label: "🔄 上游通道报错重试或并发排队 (retried_ms / queued_ms)",
        count: attr.upstreamRetryOrQueue || 0,
        color: "var(--red)",
      },
      {
        label: "🛡️ 本地 PII 隐私脱敏扫描延迟 (astrlink-guard > 500ms)",
        count: attr.localMaskingLag || 0,
        color: "#64748b",
      },
      {
        label: "🌐 纯上游网络抖动 / 账号池响应变慢",
        count: attr.upstreamJitter || 0,
        color: "var(--green)",
      },
    ];

    if (!attr.totalSlow) {
      $("#attributionList").innerHTML = `<div class="empty-cell">当前窗口内无慢请求 (≥18s)</div>`;
      return;
    }

    $("#attributionList").innerHTML = items
      .map((it) => {
        const pct = Math.min(100, Math.round((it.count / total) * 100));
        return `
          <div class="attr-row">
            <div class="attr-head">
              <span>${esc(it.label)}</span>
              <span class="num"><strong>${it.count.toLocaleString()}</strong> 次 (${pct}%)</span>
            </div>
            <div class="attr-track">
              <div class="attr-fill" style="width:${pct}%; background:${it.color}"></div>
            </div>
          </div>`;
      })
      .join("");
  }

  function renderBuckets(rep) {
    const list =
      telemetryState.bucketType === "context"
        ? rep.contextBuckets || []
        : rep.reasoningBuckets || [];
    if (!list.length) {
      $("#bucketBody").innerHTML = `<tr><td colspan="5" class="empty-cell">暂无分组数据</td></tr>`;
      return;
    }
    $("#bucketBody").innerHTML = list
      .slice(0, 24)
      .map(
        (b) => `
        <tr>
          <td><strong>${esc(b.fullModel.split("/").pop())}</strong> <span class="provider-tag">${esc(b.fullModel.split("/")[0])}</span></td>
          <td>${esc(b.bucket)}</td>
          <td class="num">${b.calls.toLocaleString()}</td>
          <td class="num">${fmtSec(b.ttftP50)} <span class="provider-tag">/ ${fmtSec(b.ttftP90)}</span></td>
          <td class="num"><strong>${fmtSec(b.totalP50 ?? b.ttftP50)}</strong> <span class="provider-tag">/ ${fmtSec(b.totalP90 ?? b.ttftP90)}</span></td>
        </tr>`
      )
      .join("");
  }

  function renderHourly(hourly) {
    const maxTtft = Math.max(1000, ...hourly.map((h) => h.ttftP50 || 0));
    $("#hourlyChart").innerHTML = hourly
      .map((h) => {
        const heightPct = h.calls > 0 ? Math.max(6, Math.round((h.ttftP50 / maxTtft) * 115)) : 3;
        const barColor =
          h.ttftP50 >= 12000
            ? "var(--amber)"
            : h.ttftP50 >= 8500
            ? "var(--accent)"
            : "var(--green)";
        const valText = h.calls > 0 ? `${(h.ttftP50 / 1000).toFixed(1)}s` : "";
        return `
          <div class="hr-col" title="${h.label} · 调用 ${h.calls} 次&#10;TTFT P50: ${fmtSec(h.ttftP50)} / P90: ${fmtSec(h.ttftP90)}&#10;速率 P50: ${h.tpsP50} tok/s">
            <span class="hr-val">${valText}</span>
            <div class="hr-bar" style="height:${heightPct}px; background:${h.calls ? barColor : "var(--card-2)"}"></div>
            <span class="hr-lbl">${String(h.hour).padStart(2, "0")}</span>
          </div>`;
      })
      .join("");
  }

  function renderSlowCalls(calls) {
    if (!calls.length) {
      $("#slowCallsBody").innerHTML = `<tr><td colspan="5" class="empty-cell">暂无慢请求记录</td></tr>`;
      return;
    }
    $("#slowCallsBody").innerHTML = calls
      .map((c) => {
        const timeStr = c.t ? new Date(c.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
        return `
          <tr>
            <td>
              <div>${esc(timeStr)}</div>
              <div class="provider-tag">${esc(c.agent)}</div>
            </td>
            <td>
              <div class="model-name">${esc(c.fullModel.split("/").pop())}</div>
              <div>${effortChip(c.effort)}</div>
            </td>
            <td class="num">
              <div>${fmtSec(c.ttft)}</div>
              <div class="provider-tag">总 ${fmtSec(c.ms)}</div>
            </td>
            <td class="num">${c.tps > 0 ? `${c.tps} tok/s` : "—"}</td>
            <td>
              <div class="tag-list">
                ${(c.tags || []).map((t) => `<span class="cause-tag">${esc(t)}</span>`).join("")}
              </div>
            </td>
          </tr>`;
      })
      .join("");
  }

  // Telemetry Filter Event Listeners
  for (const btn of $$("#periodFilters .seg-btn")) {
    btn.addEventListener("click", () => {
      for (const b of $$("#periodFilters .seg-btn")) b.classList.toggle("active", b === btn);
      telemetryState.period = btn.dataset.period;
      loadTelemetry();
    });
  }

  $("#agentSelect").addEventListener("change", (e) => {
    telemetryState.agent = e.target.value;
    loadTelemetry();
  });

  $("#refreshTelemetryBtn").addEventListener("click", loadTelemetry);

  for (const btn of $$("#bucketSwitch .seg-btn")) {
    btn.addEventListener("click", () => {
      for (const b of $$("#bucketSwitch .seg-btn")) b.classList.toggle("active", b === btn);
      telemetryState.bucketType = btn.dataset.btype;
      if (telemetryState.report) renderBuckets(telemetryState.report);
    });
  }

  // ---- PROBE TAB ----

  async function initProbeTab() {
    try {
      const [mRes, sRes] = await Promise.all([
        fetch("api/models"),
        fetch("api/probe/status"),
      ]);
      const mData = await mRes.json();
      const sData = await sRes.json();

      probeState.models = mData.models || [];
      probeState.history = sData.history || [];

      selectTopReasoningModelsPreset();
      renderTargetPicker();

      if (sData.run) {
        probeState.currentRun = sData.run;
        renderProbeRun(sData.run);
        if (sData.run.status === "running") startProbePolling();
      } else if (probeState.history.length) {
        probeState.currentRun = probeState.history[0];
        renderProbeRun(probeState.history[0]);
      }
      renderProbeHistory();
    } catch (err) {
      $("#targetPickerGrid").innerHTML = `<div class="empty-cell">无法加载网关模型列表：${esc(err?.message || err)}</div>`;
    }
  }

  function selectTopReasoningModelsPreset() {
    probeState.selected.clear();
    const topTelemetryModels = new Set((telemetryState.report?.topModels || []).slice(0, 3));
    const candidates = probeState.models.filter((m) => !m.id.startsWith("auto/"));

    // Pick models matching user's top telemetry models first, else first 2 reasoning models
    let pickedModels = candidates.filter((m) => topTelemetryModels.has(m.id.split("/").pop()));
    if (!pickedModels.length) {
      pickedModels = candidates.filter((m) => m.reasoning).slice(0, 2);
    }
    if (!pickedModels.length) {
      pickedModels = candidates.slice(0, 2);
    }

    for (const m of pickedModels) {
      for (const e of ["low", "medium", "high", "xhigh"]) {
        if (m.efforts.includes(e)) probeState.selected.add(`${m.id}|${e}`);
      }
      if (!probeState.selected.size && m.efforts.length) {
        probeState.selected.add(`${m.id}|${m.efforts[0]}`);
      }
    }
  }

  function renderTargetPicker() {
    const grid = $("#targetPickerGrid");
    if (!probeState.models.length) {
      grid.innerHTML = `<div class="empty-cell">未发现网关暴露的模型</div>`;
      return;
    }

    const topSet = new Set(telemetryState.report?.topModels || []);
    const sorted = [...probeState.models].sort((a, b) => {
      const aTop = topSet.has(a.id.split("/").pop()) ? 0 : a.id.startsWith("auto/") ? 2 : 1;
      const bTop = topSet.has(b.id.split("/").pop()) ? 0 : b.id.startsWith("auto/") ? 2 : 1;
      return aTop - bTop || a.id.localeCompare(b.id);
    });

    grid.innerHTML = sorted
      .map((m) => {
        const efforts = m.efforts?.length ? m.efforts : ["default"];
        const buttons = efforts
          .map((e) => {
            const key = `${m.id}|${e}`;
            const on = probeState.selected.has(key) ? "on" : "";
            return `<button type="button" class="effort-toggle ${on}" data-pick="${esc(key)}">${esc(e)}</button>`;
          })
          .join("");

        return `
          <div class="model-pick-card">
            <div class="model-pick-head">
              <span>${esc(m.id.split("/").pop())}</span>
              <span class="provider-tag">${esc(m.provider)}</span>
            </div>
            <div class="effort-check-row">${buttons}</div>
          </div>`;
      })
      .join("");

    for (const btn of $$(".effort-toggle")) {
      btn.addEventListener("click", () => {
        const key = btn.dataset.pick;
        if (probeState.selected.has(key)) probeState.selected.delete(key);
        else probeState.selected.add(key);
        btn.classList.toggle("on", probeState.selected.has(key));
      });
    }
  }

  $("#presetTopModelsBtn").addEventListener("click", () => {
    selectTopReasoningModelsPreset();
    renderTargetPicker();
  });

  $("#startProbeBtn").addEventListener("click", async () => {
    const targets = [];
    for (const key of probeState.selected) {
      const [modelId, effort] = key.split("|");
      const m = probeState.models.find((x) => x.id === modelId);
      targets.push({
        model: modelId,
        name: m?.name || modelId,
        effort,
        prefersResponses: Boolean(m?.prefersResponses),
      });
    }
    if (!targets.length) {
      alert("请至少勾选一个 [模型 × 推理档位] 组合！");
      return;
    }

    const mode = $("#probeModeSelect").value;
    const protocol = $("#probeProtoSelect").value;
    const concurrency = Number($("#probeConcurrencySelect").value || 4);

    try {
      const res = await fetch("api/probe/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targets, mode, protocol, concurrency }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "启动失败");
        return;
      }
      probeState.currentRun = data.run;
      renderProbeRun(data.run);
      startProbePolling();
    } catch (err) {
      alert(`请求失败: ${err?.message || err}`);
    }
  });

  $("#stopProbeBtn").addEventListener("click", async () => {
    await fetch("api/probe/stop", { method: "POST" });
  });

  function startProbePolling() {
    clearInterval(probeState.pollingTimer);
    $("#startProbeBtn").disabled = true;
    $("#stopProbeBtn").hidden = false;

    probeState.pollingTimer = setInterval(async () => {
      try {
        const res = await fetch("api/probe/status");
        const data = await res.json();
        if (data.run) {
          probeState.currentRun = data.run;
          renderProbeRun(data.run);
        }
        if (!data.run || data.run.status !== "running") {
          clearInterval(probeState.pollingTimer);
          $("#startProbeBtn").disabled = false;
          $("#stopProbeBtn").hidden = true;
          probeState.history = data.history || [];
          renderProbeHistory();
        }
      } catch {
        // ignore transient poll error
      }
    }, 450);
  }

  function renderProbeRun(run) {
    if (!run) return;
    $("#probeRunMeta").textContent = `模式：${run.modeName || run.mode} · 进度：${run.completed}/${run.total} · 状态：${run.status.toUpperCase()}`;

    const w = telemetryState.weights;
    const items = (run.items || []).map((it) => ({
      ...it,
      sc: scoreProbeItem(it, w, telemetryState.profile),
    }));

    if (run.status === "completed") {
      items.sort((a, b) => {
        if (!a.sc && !b.sc) return 0;
        if (!a.sc) return 1;
        if (!b.sc) return -1;
        return b.sc.composite - a.sc.composite || a.totalMs - b.totalMs;
      });
    }

    // Recommendation Banner based on current weighted winner
    const recBox = $("#probeRecommendation");
    const winner = items.find((x) => x.sc);
    if (winner && run.status === "completed") {
      const okList = items.filter((x) => x.sc);
      const fastestTtft = [...okList].sort((a, b) => a.ttftMs - b.ttftMs)[0];
      const fastestTps = [...okList].sort((a, b) => (b.decodeTps || 0) - (a.decodeTps || 0))[0];
      recBox.hidden = false;
      recBox.innerHTML = `
        <div>
          <div class="rec-title">🏆 当前权重下实测冠军：${esc(winner.model)} [${esc(winner.effort)} 档] · 综合得分 ${winner.sc.composite} (${winner.sc.grade})</div>
          <div class="section-desc">
            总耗时 <strong>${fmtSec(winner.totalMs)}</strong> · 首字等待 <strong>${fmtSec(winner.ttftMs)}</strong> · 流式速率 <strong>${winner.decodeTps} tok/s</strong> · ${esc(winner.qualityNote)}
          </div>
        </div>
        <div class="provider-tag">
          ⚡ 单项最快首响: <code>${esc(fastestTtft.model.split("/").pop())} (${esc(fastestTtft.effort)})</code> ${fmtSec(fastestTtft.ttftMs)} &nbsp;|&nbsp;
          🚀 单项最高流速: <code>${esc(fastestTps.model.split("/").pop())} (${esc(fastestTps.effort)})</code> ${fastestTps.decodeTps} tok/s
        </div>`;
    } else {
      recBox.hidden = true;
    }

    $("#probeResultsBody").innerHTML = items
      .map((it, idx) => {
        const stLabel =
          it.status === "ok"
            ? "完成"
            : it.status === "running"
            ? "流式测速中…"
            : it.status === "queued"
            ? "排队中"
            : "失败";

        const rankCell = it.sc ? (idx === 0 ? "🥇 #1" : idx === 1 ? "🥈 #2" : idx === 2 ? "🥉 #3" : `#${idx + 1}`) : "—";
        const scoreCell = it.sc
          ? `<div class="score-pill"><span>${it.sc.composite}</span><span class="grade-tag grade-${it.sc.grade}">${it.sc.grade}</span></div>`
          : "—";

        return `
          <tr>
            <td class="num"><strong>${rankCell}</strong></td>
            <td>${scoreCell}</td>
            <td>
              <div class="model-name">${esc(it.model.split("/").pop())}</div>
              <div class="provider-tag">${esc(it.model.split("/")[0])} · ${esc(it.protocol || "")}</div>
            </td>
            <td>${effortChip(it.effort)}</td>
            <td><span class="status-badge st-${esc(it.status)}">${stLabel}</span></td>
            <td class="num"><strong>${fmtSec(it.ttftMs)}</strong></td>
            <td class="num">${fmtSec(it.firstTextMs)}</td>
            <td class="num">${it.thinkMs !== null ? fmtSec(it.thinkMs) : "—"}</td>
            <td class="num"><strong>${fmtSec(it.totalMs)}</strong></td>
            <td class="num">${it.decodeTps ? `<strong style="color:var(--green)">${it.decodeTps} tok/s</strong>` : "—"}</td>
            <td class="num">${it.answerTokens !== null ? `${it.answerTokens} / ${it.reasoningTokens || 0}` : "—"}</td>
            <td>
              ${it.error ? `<span style="color:var(--red)">${esc(it.error)}</span>` : ""}
              ${it.qualityNote ? `<div><strong>${esc(it.qualityNote)}</strong></div>` : ""}
              ${it.preview ? `<div class="preview-snippet" title="${esc(it.preview)}">${esc(it.preview)}</div>` : ""}
            </td>
          </tr>`;
      })
      .join("");
  }

  function renderProbeHistory() {
    const box = $("#probeHistoryList");
    if (!probeState.history.length) {
      box.innerHTML = `<div class="empty-cell">暂无历史测速记录</div>`;
      return;
    }
    box.innerHTML = probeState.history
      .slice(0, 8)
      .map((h, i) => {
        const sw = h.recommendation?.sweetSpot;
        const timeStr = h.startedAt ? new Date(h.startedAt).toLocaleString() : "";
        return `
          <div class="history-item" data-hidx="${i}">
            <div>
              <strong>${esc(h.modeName || h.mode)}</strong>
              <span class="provider-tag"> · ${esc(timeStr)} · 测试 ${h.total} 组</span>
            </div>
            <div>
              ${
                sw
                  ? `<span class="status-badge st-ok">🏆 冠军: ${esc(sw.model.split("/").pop())} (${esc(sw.effort)}) · ${fmtSec(sw.totalMs)} · ${sw.decodeTps} tok/s</span>`
                  : `<span class="provider-tag">${esc(h.status)}</span>`
              }
            </div>
          </div>`;
      })
      .join("");

    for (const el of $$(".history-item")) {
      el.addEventListener("click", () => {
        const run = probeState.history[Number(el.dataset.hidx)];
        if (run) {
          probeState.currentRun = run;
          renderProbeRun(run);
        }
      });
    }
  }

  // Initial Load
  syncWeightUI();
  loadTelemetry();
})();
