(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };

  function apiUrl(relPath) {
    return new URL(relPath, location.href).href;
  }

  function initialTheme() {
    try {
      const p = new URLSearchParams(location.search).get("theme");
      if (p === "light" || p === "dark") return p;
      return localStorage.getItem("agy_dash_theme") || "system";
    } catch {
      return "system";
    }
  }

  const state = {
    view: "session",
    period: "all",
    ctxCap: 1000000,
    search: "",
    overview: null,
    selectedId: null,
    detail: null,
    openTurns: new Set(),
    theme: initialTheme(),
  };

  const THEME_ICONS = {
    system: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2.5" width="12" height="8.5" rx="1.5"/><path d="M5.5 13.5h5M8 11v2.5"/></svg>',
    light: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1"/></svg>',
    dark: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M13 9.7A5.3 5.3 0 0 1 6.3 3a5.5 5.5 0 1 0 6.7 6.7z"/></svg>',
  };
  const THEME_LABELS = { system: "主题：跟随系统", light: "主题：浅色", dark: "主题：深色" };

  function applyTheme() {
    if (state.theme === "light" || state.theme === "dark") {
      document.documentElement.dataset.theme = state.theme;
    } else {
      delete document.documentElement.dataset.theme;
    }
    const btn = $("#themeBtn");
    btn.innerHTML = THEME_ICONS[state.theme] || THEME_ICONS.system;
    btn.title = THEME_LABELS[state.theme] || THEME_LABELS.system;
  }

  function cycleTheme() {
    const order = ["system", "light", "dark"];
    state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
    try { localStorage.setItem("agy_dash_theme", state.theme); } catch {}
    applyTheme();
  }

  function fmtTokens(n) {
    if (n === null || n === undefined) return "—";
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M";
    if (n >= 10_000) return (n / 1_000).toFixed(1) + "K";
    if (n >= 1_000) return (n / 1_000).toFixed(2) + "K";
    return String(n);
  }

  function fmtExact(n) {
    if (n === null || n === undefined) return "—";
    return Number(n).toLocaleString("en-US");
  }

  function fmtTps(v) {
    if (v === null || v === undefined || !isFinite(v)) return "—";
    return v.toFixed(1);
  }

  function fmtPct(r) {
    if (r === null || r === undefined || !isFinite(r)) return "—";
    return (r * 100).toFixed(1) + "%";
  }

  function fmtRelTime(ms) {
    if (!ms) return "";
    const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diff < 60) return "刚刚";
    if (diff < 3600) return Math.floor(diff / 60) + "m 前";
    if (diff < 86400) return Math.floor(diff / 3600) + "h 前";
    return Math.floor(diff / 86400) + "d 前";
  }

  function fmtClock(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function shortWorkspace(ws) {
    if (!ws) return "";
    const parts = ws.replace(/\\/g, "/").split("/").filter(Boolean);
    return parts.length > 2 ? parts.slice(-2).join("/") : ws;
  }

  async function loadOverview(keepSelection = true) {
    const res = await fetch(apiUrl(`api/overview?period=${encodeURIComponent(state.period)}`));
    if (!res.ok) throw new Error(`overview HTTP ${res.status}`);
    const data = await res.json();
    state.overview = data;

    const convs = data.conversations || [];
    if (!keepSelection || !state.selectedId || !convs.some((c) => c.conversation_id === state.selectedId)) {
      state.selectedId = convs.length ? convs[0].conversation_id : null;
      state.openTurns.clear();
    }

    renderSidebar();
    updateLiveBar();

    if (state.view === "global") {
      renderGlobal();
    } else if (state.selectedId) {
      await loadConversation(state.selectedId, true);
    } else {
      renderEmptySession();
    }
  }

  async function loadConversation(id, preserveScroll = true) {
    const scrollEl = $("#mainScroll");
    const prevScroll = preserveScroll ? scrollEl.scrollTop : 0;

    const res = await fetch(apiUrl(`api/conversation/${encodeURIComponent(id)}`));
    if (!res.ok) {
      renderEmptySession();
      return;
    }
    const detail = await res.json();
    state.detail = detail;
    renderSession();
    if (preserveScroll) scrollEl.scrollTop = prevScroll;
  }

  function updateLiveBar() {
    const gw = $("#liveIndicator");
    const txt = $("#liveText");
    const n = state.overview ? state.overview.conversations.length : 0;
    gw.classList.add("ok");
    txt.textContent = `实时监听 · ${n} 个会话`;
  }

  function renderSidebar() {
    const list = $("#convList");
    list.replaceChildren();
    const convs = (state.overview && state.overview.conversations) || [];
    const q = state.search.trim().toLowerCase();

    const filtered = q
      ? convs.filter((c) =>
          (c.title || "").toLowerCase().includes(q) ||
          (c.workspace || "").toLowerCase().includes(q) ||
          (c.primary_model || "").toLowerCase().includes(q)
        )
      : convs;

    if (!filtered.length) {
      list.append(el("div", "empty-box", q ? "未找到匹配的会话" : "未发现本地 Antigravity 日志"));
      return;
    }

    for (const c of filtered) {
      const btn = el("button", "conv-item" + (c.conversation_id === state.selectedId ? " on" : "") + (c.nesting_depth > 0 ? " child" : ""));
      btn.type = "button";

      const r1 = el("div", "conv-row-1");
      r1.append(el("span", "conv-title", c.title || c.conversation_id.slice(0, 8)));

      const tps = c.avg_tokens_per_sec;
      const badge = el("span", "conv-tps" + (tps ? "" : " muted"), tps ? `${fmtTps(tps)}/s` : "—");
      r1.append(badge);

      const r2 = el("div", "conv-row-2");
      const ws = shortWorkspace(c.workspace) || c.primary_model || "会话";
      r2.append(
        el("span", "conv-ws", ws),
        el("span", "conv-stats", `${fmtTokens(c.latest_context_tokens)} · ${c.turn_count}轮 · ${fmtRelTime(c.last_modified_ms)}`)
      );

      btn.append(r1, r2);
      btn.onclick = async () => {
        state.selectedId = c.conversation_id;
        state.openTurns.clear();
        if (state.view !== "session") {
          setView("session");
        }
        renderSidebar();
        await loadConversation(c.conversation_id, false);
      };
      list.append(btn);
    }
  }

  function setView(view) {
    state.view = view;
    for (const b of document.querySelectorAll("#viewSeg .opt")) {
      b.classList.toggle("on", b.dataset.view === view);
    }
    $("#sessionPane").hidden = view !== "session";
    $("#globalPane").hidden = view !== "global";

    if (view === "global") {
      stopLiveTicker();
      $("#pageTitle").textContent = "全局 Token 速度与消耗总览";
      $("#pageMeta").replaceChildren();
      if (state.overview) {
        $("#pageMeta").append(el("span", "meta-pill", `${state.overview.global.conversation_count} 会话`));
        $("#pageMeta").append(el("span", "meta-pill", `${state.overview.global.request_count} 次请求`));
      }
      renderGlobal();
    } else if (state.detail) {
      renderSession();
    }
  }

  function renderSessionHeader(ov) {
    $("#pageTitle").textContent = ov.title || ov.conversation_id;
    const meta = $("#pageMeta");
    meta.replaceChildren();
    if (ov.workspace) {
      meta.append(el("span", "meta-pill", shortWorkspace(ov.workspace)));
    }
    if (ov.primary_model) {
      meta.append(el("span", "meta-pill mono", ov.primary_model));
    }
    meta.append(el("span", "meta-pill", `${ov.turn_count} 轮 · ${ov.request_count} 次调用`));
  }

  function renderEmptySession() {
    $("#pageTitle").textContent = "暂无会话数据";
    $("#pageMeta").replaceChildren();
    $("#ctxTop").replaceChildren(el("div", "empty-box", "未检测到包含 Token 记录的 transcript.jsonl"));
    $("#liveDispatch").replaceChildren();
    $("#sessionKpis").replaceChildren();
    $("#speedChartBody").replaceChildren(el("div", "chart-empty", "暂无数据"));
    $("#contextChartBody").replaceChildren(el("div", "chart-empty", "暂无数据"));
    $("#turnsList").replaceChildren();
  }

  function renderSession() {
    if (!state.detail) return renderEmptySession();
    const { overview: ov, turns } = state.detail;
    if (state.view === "session") {
      renderSessionHeader(ov);
    }

    const route = $("#ctxRoute");
    route.replaceChildren();
    if (ov.primary_model) route.append(el("code", "", ov.primary_model));
    if (ov.workspace) route.append(el("span", "", shortWorkspace(ov.workspace)));

    const liveState = $("#ctxLiveState");
    const isActive = (Date.now() - ov.last_modified_ms) < 120_000 || ov.status === "CASCADE_RUN_STATUS_RUNNING";
    liveState.className = "ctx-state" + (isActive ? " live" : "");
    liveState.innerHTML = `<i></i><span>${isActive ? "活跃会话" : fmtRelTime(ov.last_modified_ms) || "已归档"}</span>`;

    const pct = Math.min(100, (ov.latest_context_tokens / state.ctxCap) * 100);
    const healthCls = pct >= 85 ? "bad" : pct >= 60 ? "warn" : "ok";
    const healthTxt = pct >= 85 ? "建议 /compact" : pct >= 60 ? "中高水位" : "健康";

    const ctxTop = $("#ctxTop");
    ctxTop.replaceChildren();

    const leftStat = el("div", "ctx-stat");
    const lk = el("div", "ctx-k");
    lk.append(el("span", "", "当前上下文占用"), el("span", `ctx-health ${healthCls}`, `${pct.toFixed(1)}% · ${healthTxt}`));
    const lbig = el("div", "ctx-big");
    lbig.innerHTML = `<b>${fmtTokens(ov.latest_context_tokens)}</b><span class="unit">/ ${fmtTokens(state.ctxCap)} tokens</span>`;
    const bar = el("span", `ctx-bar ${healthCls}`);
    const fill = el("i");
    fill.style.width = `${Math.max(1.5, pct).toFixed(1)}%`;
    bar.append(fill);
    const lsub = el("div", "ctx-sub", `精确值 ${fmtExact(ov.latest_context_tokens)} · 峰值 ${fmtTokens(ov.peak_context_tokens)}`);
    leftStat.append(lk, lbig, bar, lsub);

    const rightStat = el("div", "ctx-stat");
    const rk = el("div", "ctx-k");
    rk.append(el("span", "", "Token 输出速度"));
    if (ov.avg_tokens_per_sec) {
      rk.append(el("span", "ctx-health ok", `均速 ${fmtTps(ov.avg_tokens_per_sec)} tok/s`));
    }
    const rbig = el("div", "ctx-big");
    const showSpd = ov.latest_tokens_per_sec ?? ov.avg_tokens_per_sec;
    rbig.innerHTML = `<b>${fmtTps(showSpd)}</b><span class="unit">tok/s（最新实测）</span>`;
    const rsub = el(
      "div",
      "ctx-sub",
      ov.peak_tokens_per_sec
        ? `单次峰值 ${fmtTps(ov.peak_tokens_per_sec)} tok/s · 基于工具步骤间隔实时测算`
        : "等待包含工具步骤或实时流完成的请求测速"
    );
    rightStat.append(rk, rbig, rsub);
    ctxTop.append(leftStat, rightStat);

    renderLiveDispatch(state.detail.dispatch, ov);

    const kpis = $("#sessionKpis");
    kpis.replaceChildren(
      makeKpi("平均输出速度", ov.avg_tokens_per_sec ? fmtTps(ov.avg_tokens_per_sec) : "—", "tok/s",
        ov.peak_tokens_per_sec ? `峰值 ${fmtTps(ov.peak_tokens_per_sec)} tok/s` : "暂无完整区间样本"),
      makeKpi("累计流式输出", fmtTokens(ov.total_output_tokens), "tokens",
        `精确 ${fmtExact(ov.total_output_tokens)} · 共 ${ov.request_count} 次响应`),
      makeKpi("累计新增输入", fmtTokens(ov.total_input_tokens), "tokens",
        `精确 ${fmtExact(ov.total_input_tokens)} · 未命中缓存`),
      makeKpi("上下文缓存命中率", fmtPct(ov.cache_hit_rate), "",
        `复用 ${fmtTokens(ov.total_cache_read_tokens)} tokens`)
    );

    renderSessionSpeedChart(turns, ov.avg_tokens_per_sec);
    renderSessionTurnContextChart(turns);
    renderTurnsList(turns);
  }

  let tickerTimer = null;
  let activePollTimer = null;

  function stopLiveTicker() {
    if (tickerTimer) {
      clearInterval(tickerTimer);
      tickerTimer = null;
    }
  }

  function renderLiveDispatch(dispatch, ov) {
    stopLiveTicker();
    const box = $("#liveDispatch");
    if (!dispatch) {
      box.replaceChildren();
      return;
    }

    const head = el("div", "ld-head");
    const pill = el("span", `ld-pill ${dispatch.phase || "idle"}`);
    pill.innerHTML = `<i></i><span>${escapeHtml(dispatch.phase_label || "等待用户输入")}</span>`;
    head.append(pill);

    const liveStats = el("div", "ld-live-stats");
    head.append(liveStats);

    if (dispatch.active_tools && dispatch.active_tools.length) {
      const toolsWrap = el("div", "tool-pills");
      dispatch.active_tools.forEach((n) => toolsWrap.append(el("span", "tool-pill", n)));
      head.append(toolsWrap);
    }

    box.replaceChildren(head);

    if (dispatch.phase === "generating") {
      const shimmer = el("div", "ld-shimmer");
      shimmer.append(el("i"));
      box.append(shimmer);

      const baseTps = Math.max(5, Number(dispatch.estimated_tps) || 65);
      const startMs = dispatch.phase_started_ms || Date.now();
      const updateTick = () => {
        const elapsed = Math.max(0.2, Math.min(300, (Date.now() - startMs) / 1000));
        const wave = 1 + 0.025 * Math.sin(elapsed * 2.9) + 0.012 * Math.cos(elapsed * 5.3);
        const curTps = baseTps * wave;
        const estTok = Math.max(1, Math.round(elapsed * baseTps));
        liveStats.innerHTML =
          `<span class="ld-live-val">~${curTps.toFixed(1)} tok/s</span>` +
          `<span>已生成 ~${fmtExact(estTok)} tokens</span>` +
          `<span class="muted">耗时 ${elapsed.toFixed(1)}s</span>` +
          `<span class="ld-est-badge">拟实时预估</span>`;
      };
      updateTick();
      tickerTimer = setInterval(updateTick, 100);
    } else if (dispatch.phase === "running_tool") {
      const startMs = dispatch.phase_started_ms || Date.now();
      const updateToolTick = () => {
        const elapsed = Math.max(0.1, Math.min(600, (Date.now() - startMs) / 1000));
        liveStats.innerHTML =
          `<span>工具执行中 · 耗时 <b>${elapsed.toFixed(1)}s</b></span>` +
          `<span class="muted">参考均速 ${fmtTps(dispatch.estimated_tps)} tok/s</span>`;
      };
      updateToolTick();
      tickerTimer = setInterval(updateToolTick, 200);
    } else {
      const lastSpd = ov.latest_tokens_per_sec ?? ov.avg_tokens_per_sec;
      liveStats.innerHTML =
        `<span class="muted">最近单步 ${fmtTps(lastSpd)} tok/s · 近期参考均速 ${fmtTps(dispatch.estimated_tps)} tok/s</span>`;
    }

    const events = dispatch.recent_events || [];
    if (events.length) {
      const strip = el("div", "dispatch-strip");
      events.forEach((ev, idx) => {
        if (idx > 0) strip.append(el("span", "ds-arrow", "→"));
        let txt = ev.label;
        if (ev.kind === "model" && ev.output_tokens !== null) {
          txt = `模型 ${fmtTokens(ev.output_tokens)}${ev.tokens_per_sec ? " · " + ev.tokens_per_sec.toFixed(0) + "/s" : ""}`;
        } else if (ev.kind === "tool" && ev.tools && ev.tools.length) {
          txt = `⚙ ${ev.tools[0]}${ev.tools.length > 1 ? "+" + (ev.tools.length - 1) : ""}`;
        }
        const chip = el("span", `ds-step ${ev.kind}`);
        chip.innerHTML = `<i class="ds-dot"></i><span>${escapeHtml(txt)}</span>`;
        chip.addEventListener("mouseenter", (me) => {
          const tip =
            `<b>Step #${ev.step_index} · ${escapeHtml(ev.label)}</b> · <span class="muted">${fmtClock(ev.created_at)}</span>` +
            (ev.output_tokens !== null ? `<br>流式输出：${fmtExact(ev.output_tokens)} tokens` : "") +
            (ev.duration_secs ? `<br>耗时：${ev.duration_secs.toFixed(1)}s · 速度：<b>${ev.tokens_per_sec.toFixed(1)} tok/s</b>` : "") +
            (ev.tools && ev.tools.length ? `<br>工具：${escapeHtml(ev.tools.join(", "))}` : "");
          showTip(me, tip);
        });
        chip.addEventListener("mousemove", moveTip);
        chip.addEventListener("mouseleave", hideTip);
        strip.append(chip);
      });

      if (dispatch.phase !== "idle") {
        strip.append(el("span", "ds-arrow", "→"));
        const liveChip = el("span", "ds-step active");
        liveChip.innerHTML = `<i class="ds-dot"></i><span>${escapeHtml(dispatch.phase_label)}…</span>`;
        strip.append(liveChip);
      }

      box.append(strip);
      strip.scrollLeft = strip.scrollWidth;
    }

    const subs = dispatch.child_subagents || [];
    if (subs.length) {
      const subRow = el("div", "subagents-strip");
      subRow.append(el("span", "muted", "子 Agent 调度:"));
      for (const s of subs) {
        const isRun = s.status === "CASCADE_RUN_STATUS_RUNNING" || s.not_fully_idle;
        const btn = el("button", "sub-chip" + (isRun ? " running" : ""));
        btn.type = "button";
        btn.innerHTML = `<i></i><span>${escapeHtml(s.title)}</span><span class="muted">${fmtTokens(s.total_output_tokens)} tok</span>`;
        btn.onclick = async () => {
          state.selectedId = s.conversation_id;
          state.openTurns.clear();
          renderSidebar();
          await loadConversation(s.conversation_id, false);
        };
        subRow.append(btn);
      }
      box.append(subRow);
    }

    if (activePollTimer) {
      clearTimeout(activePollTimer);
      activePollTimer = null;
    }
    if (dispatch.phase !== "idle" && state.view === "session" && state.selectedId === ov.conversation_id) {
      activePollTimer = setTimeout(() => {
        loadConversation(ov.conversation_id, true).catch(() => {});
      }, 1500);
    }
  }

  function makeKpi(label, value, unit, sub) {
    const box = el("div", "kpi");
    const b = el("b");
    b.textContent = value;
    if (unit) {
      b.append(el("i", "u", unit));
    }
    box.append(b, el("span", "", label), el("small", "", sub));
    return box;
  }

  function renderSessionSpeedChart(turns, avgTps) {
    const body = $("#speedChartBody");
    const meta = $("#speedChartMeta");
    const points = [];
    for (const t of turns) {
      for (const s of t.steps) {
        if (s.tokens_per_sec && s.tokens_per_sec > 0) {
          points.push({
            label: `T${t.turn_index}·S${s.step_index}`,
            tps: s.tokens_per_sec,
            out: s.output_tokens,
            dur: s.duration_secs,
            model: s.model,
            time: fmtClock(s.created_at),
          });
        }
      }
    }

    meta.textContent = points.length ? `${points.length} 次实测请求` : "无实测样本";
    if (!points.length) {
      body.replaceChildren(el("div", "chart-empty", "当前会话暂无可测速的连续工具调用步骤"));
      return;
    }

    renderSpeedLineSvg(body, points, avgTps, (p) =>
      `<b>${p.label}</b> · <span class="muted">${p.time}</span><br>` +
      `速度：<b>${p.tps.toFixed(1)} tok/s</b><br>` +
      `输出：${fmtExact(p.out)} tokens · 耗时 ${p.dur.toFixed(1)}s<br>` +
      `<span class="muted">${p.model}</span>`
    );
  }

  function renderSpeedLineSvg(container, points, avgTps, tooltipFn) {
    const W = 520, H = 190;
    const pad = { l: 38, r: 12, t: 14, b: 24 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    const maxVal = Math.max(...points.map((p) => p.tps), avgTps || 0, 10) * 1.15;
    const xAt = (i) => points.length === 1 ? pad.l + iw / 2 : pad.l + (i / (points.length - 1)) * iw;
    const yAt = (v) => pad.t + ih - (v / maxVal) * ih;

    let svgHtml = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
    for (let i = 0; i <= 3; i++) {
      const val = (maxVal * i) / 3;
      const y = yAt(val);
      svgHtml += `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="var(--line-2)" stroke-width="1"/>`;
      svgHtml += `<text x="${pad.l - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${Math.round(val)}</text>`;
    }

    if (avgTps && avgTps > 0) {
      const ay = yAt(avgTps);
      svgHtml += `<line x1="${pad.l}" y1="${ay.toFixed(1)}" x2="${W - pad.r}" y2="${ay.toFixed(1)}" stroke="var(--c3)" stroke-dasharray="4 3" stroke-width="1.2" opacity="0.75"/>`;
    }

    const coords = points.map((p, i) => [xAt(i), yAt(p.tps)]);
    const linePath = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    if (coords.length > 1) {
      const areaPath = `${linePath} L${coords[coords.length - 1][0].toFixed(1)},${(pad.t + ih).toFixed(1)} L${coords[0][0].toFixed(1)},${(pad.t + ih).toFixed(1)} Z`;
      svgHtml += `<path d="${areaPath}" fill="var(--c3)" opacity="0.14"/>`;
      svgHtml += `<path d="${linePath}" fill="none" stroke="var(--c3)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    }

    coords.forEach(([x, y], i) => {
      svgHtml += `<circle class="pt" data-idx="${i}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="var(--card)" stroke="var(--c3)" stroke-width="2" style="cursor:pointer"/>`;
    });

    const xMarks = points.length === 1 ? [0] : [0, Math.floor((points.length - 1) / 2), points.length - 1];
    const seen = new Set();
    for (const idx of xMarks) {
      if (seen.has(idx)) continue;
      seen.add(idx);
      svgHtml += `<text x="${xAt(idx).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="10" fill="var(--muted)">${escapeHtml(points[idx].label)}</text>`;
    }
    svgHtml += `</svg>`;
    container.innerHTML = svgHtml;

    const svgEl = container.querySelector("svg");
    svgEl.querySelectorAll(".pt").forEach((dot) => {
      dot.addEventListener("mouseenter", (ev) => {
        const idx = Number(dot.dataset.idx);
        dot.setAttribute("r", "5.2");
        showTip(ev, tooltipFn(points[idx]));
      });
      dot.addEventListener("mousemove", moveTip);
      dot.addEventListener("mouseleave", () => {
        dot.setAttribute("r", "3.6");
        hideTip();
      });
    });
  }

  function renderSessionTurnContextChart(turns) {
    const body = $("#contextChartBody");
    if (!turns.length) {
      body.replaceChildren(el("div", "chart-empty", "暂无轮次消耗数据"));
      return;
    }

    const W = 520, H = 190;
    const pad = { l: 44, r: 12, t: 14, b: 24 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    const totals = turns.map((t) => t.sum_cache_read_tokens + t.sum_input_tokens + t.sum_output_tokens);
    const maxVal = Math.max(...totals, 1000) * 1.12;
    const stepW = iw / turns.length;
    const barW = Math.max(4, Math.min(28, stepW * 0.65));

    let svgHtml = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
    for (let i = 0; i <= 3; i++) {
      const val = (maxVal * i) / 3;
      const y = pad.t + ih - (val / maxVal) * ih;
      svgHtml += `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="var(--line-2)" stroke-width="1"/>`;
      svgHtml += `<text x="${pad.l - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtTokens(Math.round(val))}</text>`;
    }

    turns.forEach((t, i) => {
      const cx = pad.l + i * stepW + (stepW - barW) / 2;
      const hCache = (t.sum_cache_read_tokens / maxVal) * ih;
      const hIn = (t.sum_input_tokens / maxVal) * ih;
      const hOut = (t.sum_output_tokens / maxVal) * ih;

      const yCache = pad.t + ih - hCache;
      const yIn = yCache - hIn;
      const yOut = yIn - hOut;

      svgHtml += `<g class="bar-grp" data-idx="${i}" style="cursor:pointer">`;
      svgHtml += `<rect x="${cx.toFixed(1)}" y="${pad.t}" width="${barW.toFixed(1)}" height="${ih}" fill="transparent"/>`;
      if (hCache > 0.5) svgHtml += `<rect x="${cx.toFixed(1)}" y="${yCache.toFixed(1)}" width="${barW.toFixed(1)}" height="${hCache.toFixed(1)}" fill="var(--c1)" opacity="0.38" rx="1"/>`;
      if (hIn > 0.5) svgHtml += `<rect x="${cx.toFixed(1)}" y="${yIn.toFixed(1)}" width="${barW.toFixed(1)}" height="${hIn.toFixed(1)}" fill="var(--c1)" rx="1"/>`;
      if (hOut > 0.5) svgHtml += `<rect x="${cx.toFixed(1)}" y="${yOut.toFixed(1)}" width="${barW.toFixed(1)}" height="${hOut.toFixed(1)}" fill="var(--c3)" rx="1"/>`;
      svgHtml += `</g>`;

      if (turns.length <= 12 || i === 0 || i === turns.length - 1 || i % Math.ceil(turns.length / 6) === 0) {
        svgHtml += `<text x="${(cx + barW / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="10" fill="var(--muted)">T${t.turn_index}</text>`;
      }
    });
    svgHtml += `</svg>`;
    body.innerHTML = svgHtml;

    body.querySelectorAll(".bar-grp").forEach((g) => {
      g.addEventListener("mouseenter", (ev) => {
        const t = turns[Number(g.dataset.idx)];
        showTip(
          ev,
          `<b>第 ${t.turn_index} 轮</b> · ${t.request_count} 次请求<br>` +
          `缓存复用：${fmtExact(t.sum_cache_read_tokens)} (${fmtPct(t.avg_cache_hit_rate)})<br>` +
          `新增输入：${fmtExact(t.sum_input_tokens)}<br>` +
          `流式输出：${fmtExact(t.sum_output_tokens)}<br>` +
          `峰值上下文：${fmtExact(t.peak_context_tokens)}`
        );
      });
      g.addEventListener("mousemove", moveTip);
      g.addEventListener("mouseleave", hideTip);
    });
  }

  function renderTurnsList(turns) {
    const list = $("#turnsList");
    list.replaceChildren();
    $("#turnsCount").textContent = `${turns.length} 轮`;

    if (!turns.length) {
      list.append(el("div", "empty-box", "暂无对话轮次记录"));
      return;
    }

    const ordered = [...turns].reverse();
    if (state.openTurns.size === 0 && ordered.length > 0) {
      state.openTurns.add(ordered[0].turn_index);
    }

    for (const t of ordered) {
      const isOpen = state.openTurns.has(t.turn_index);
      const item = el("div", "call-item" + (isOpen ? " open" : ""));

      const btn = el("button", "call");
      btn.type = "button";
      btn.setAttribute("aria-expanded", String(isOpen));

      const chev = el("span", "call-chev");
      chev.innerHTML = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 2.5L7.8 6 4.2 9.5"/></svg>';

      const badge = el("span", "turn-badge", `第 ${t.turn_index} 轮`);
      const prompt = el("span", "turn-prompt", t.user_preview || "(无文本输入)");

      const metrics = el("div", "turn-metrics");
      metrics.append(
        makeMetricCell(`${t.request_count} 次`, "模型调用", "hide-sm"),
        makeMetricCell(fmtTokens(t.sum_input_tokens), "新增输入"),
        makeMetricCell(`${fmtTokens(t.sum_cache_read_tokens)} (${fmtPct(t.avg_cache_hit_rate)})`, "缓存命中", "hide-sm"),
        makeMetricCell(fmtTokens(t.sum_output_tokens), "返回输出"),
        makeMetricCell(fmtTokens(t.peak_context_tokens), "峰值上下文"),
        el("span", "tm-speed" + (t.avg_tokens_per_sec ? "" : " na"), t.avg_tokens_per_sec ? `${fmtTps(t.avg_tokens_per_sec)} tok/s` : "—")
      );

      btn.append(chev, badge, prompt, metrics);
      btn.onclick = () => {
        if (state.openTurns.has(t.turn_index)) {
          state.openTurns.delete(t.turn_index);
        } else {
          state.openTurns.add(t.turn_index);
        }
        renderTurnsList(turns);
      };

      item.append(btn);
      if (isOpen) {
        item.append(buildStepsTable(t.steps));
      }
      list.append(item);
    }

    const allOpen = ordered.every((t) => state.openTurns.has(t.turn_index));
    $("#expandAllBtn").textContent = allOpen ? "全部收起" : "全部展开";
  }

  function makeMetricCell(val, lbl, extraCls = "") {
    const box = el("div", "tm-cell" + (extraCls ? " " + extraCls : ""));
    box.append(el("span", "tm-val", val), el("span", "tm-lbl", lbl));
    return box;
  }

  function buildStepsTable(steps) {
    const wrap = el("div", "call-details");
    const table = el("table", "step-table");
    const thead = el("thead");
    thead.innerHTML =
      "<tr><th class=\"l\">Step</th><th class=\"l\">时间</th><th class=\"l\">模型</th>" +
      "<th>新增输入</th><th>缓存读取</th><th>命中率</th><th>总上下文</th><th>流式输出</th><th>耗时</th><th>速度</th><th class=\"l\">工具调用</th></tr>";

    const tbody = el("tbody");
    for (const s of steps) {
      const tr = el("tr");
      const toolsHtml = s.tool_names && s.tool_names.length
        ? `<div class="tool-pills">${s.tool_names.map((n) => `<span class="tool-pill">${escapeHtml(n)}</span>`).join("")}</div>`
        : `<span class="muted">最终回复</span>`;

      tr.innerHTML =
        `<td class="l mono">#${s.step_index}</td>` +
        `<td class="l mono">${fmtClock(s.created_at)}</td>` +
        `<td class="l mono">${escapeHtml(s.model || "—")}</td>` +
        `<td>${fmtExact(s.input_tokens)}</td>` +
        `<td>${fmtExact(s.cache_read_tokens)}</td>` +
        `<td>${fmtPct(s.cache_hit_rate)}</td>` +
        `<td class="strong">${fmtExact(s.total_context)}</td>` +
        `<td class="strong">${fmtExact(s.output_tokens)}</td>` +
        `<td>${s.duration_secs ? s.duration_secs.toFixed(1) + "s" : "—"}</td>` +
        `<td class="spd${s.tokens_per_sec ? "" : " na"}">${s.tokens_per_sec ? fmtTps(s.tokens_per_sec) + " tok/s" : "—"}</td>` +
        `<td class="l">${toolsHtml}</td>`;
      tbody.append(tr);
    }

    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }

  function renderGlobal() {
    if (!state.overview) return;
    const g = state.overview.global;
    const kpis = $("#globalKpis");
    kpis.replaceChildren(
      makeKpi("全局平均速度", g.avg_tokens_per_sec ? fmtTps(g.avg_tokens_per_sec) : "—", "tok/s",
        `最新 ${fmtTps(g.latest_tokens_per_sec)} · 峰值 ${fmtTps(g.peak_tokens_per_sec)} tok/s`),
      makeKpi("累计流式输出", fmtTokens(g.total_output_tokens), "tokens",
        `共 ${g.measured_request_count}/${g.request_count} 次请求完成测速`),
      makeKpi("累计新增输入", fmtTokens(g.total_input_tokens), "tokens",
        `跨 ${g.conversation_count} 个会话 · ${g.turn_count} 轮对话`),
      makeKpi("全局缓存命中率", fmtPct(g.cache_hit_rate), "",
        `累计复用 ${fmtTokens(g.total_cache_read_tokens)} tokens`)
    );

    const pts = (state.overview.recent_speeds || []).map((p) => ({
      label: `S${p.step_index}`,
      tps: p.tokens_per_sec,
      out: p.output_tokens,
      dur: p.duration_secs,
      model: p.model,
      title: p.conversation_title,
      time: fmtClock(p.created_at),
    }));

    $("#globalSpeedMeta").textContent = pts.length ? `最近 ${pts.length} 次实测请求` : "无数据";
    const chartBody = $("#globalSpeedChartBody");
    if (!pts.length) {
      chartBody.replaceChildren(el("div", "chart-empty", "当前时间范围内暂无实测速度数据"));
    } else {
      renderSpeedLineSvg(chartBody, pts, g.avg_tokens_per_sec, (p) =>
        `<b>${escapeHtml(p.title)}</b><br>` +
        `Step #${p.label.slice(1)} · <span class="muted">${p.time}</span><br>` +
        `速度：<b>${p.tps.toFixed(1)} tok/s</b>（${fmtExact(p.out)} tok / ${p.dur.toFixed(1)}s）<br>` +
        `<span class="muted">${escapeHtml(p.model)}</span>`
      );
    }

    const convs = state.overview.conversations || [];
    $("#globalConvCount").textContent = `${convs.length} 会话`;
    const list = $("#globalConvList");
    list.replaceChildren();
    if (!convs.length) {
      list.append(el("div", "empty-box", "当前时间范围内无会话"));
      return;
    }

    for (const c of convs) {
      const btn = el("button", "g-row");
      btn.type = "button";

      const info = el("div", "g-info");
      info.append(
        el("div", "g-title", c.title || c.conversation_id),
        el("div", "g-sub", `${shortWorkspace(c.workspace) || "默认工作区"} · ${c.primary_model || "—"} · ${fmtRelTime(c.last_modified_ms)}`)
      );

      btn.append(
        info,
        makeMetricCell(`${c.turn_count} 轮 / ${c.request_count} 次`, "对话规模"),
        makeMetricCell(fmtTokens(c.total_input_tokens), "新增输入"),
        makeMetricCell(`${fmtTokens(c.total_cache_read_tokens)} (${fmtPct(c.cache_hit_rate)})`, "缓存命中"),
        makeMetricCell(fmtTokens(c.total_output_tokens), "流式输出"),
        el("span", "tm-speed" + (c.avg_tokens_per_sec ? "" : " na"), c.avg_tokens_per_sec ? `${fmtTps(c.avg_tokens_per_sec)} tok/s` : "—")
      );

      btn.onclick = async () => {
        state.selectedId = c.conversation_id;
        state.openTurns.clear();
        setView("session");
        renderSidebar();
        await loadConversation(c.conversation_id, false);
      };
      list.append(btn);
    }
  }

  const tipEl = $("#chartTip");
  function showTip(ev, html) {
    tipEl.innerHTML = html;
    tipEl.hidden = false;
    moveTip(ev);
  }
  function moveTip(ev) {
    const pad = 12;
    let x = ev.clientX + pad;
    let y = ev.clientY + pad;
    const rect = tipEl.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 10) x = ev.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = ev.clientY - rect.height - pad;
    tipEl.style.left = x + "px";
    tipEl.style.top = y + "px";
  }
  function hideTip() {
    tipEl.hidden = true;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    }[ch]));
  }

  function connectSse() {
    const es = new EventSource(apiUrl("api/events"));
    es.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(ev.data || "{}");
        if (msg.type === "updated") {
          await loadOverview(true);
        }
      } catch {}
    };
    es.onerror = () => {
      const gw = $("#liveIndicator");
      gw.classList.remove("ok");
      $("#liveText").textContent = "重连监听中…";
    };
    es.onopen = () => updateLiveBar();
  }

  function init() {
    applyTheme();
    $("#themeBtn").onclick = cycleTheme;
    $("#refreshBtn").onclick = () => loadOverview(true).catch(console.error);
    $("#sideToggle").onclick = () => document.body.classList.toggle("side-collapsed");

    $("#searchInput").addEventListener("input", (e) => {
      state.search = e.target.value || "";
      renderSidebar();
    });

    document.querySelectorAll("#viewSeg .opt").forEach((b) => {
      b.onclick = () => setView(b.dataset.view);
    });

    document.querySelectorAll("#periodSeg .opt").forEach((b) => {
      b.onclick = async () => {
        state.period = b.dataset.period;
        document.querySelectorAll("#periodSeg .opt").forEach((x) => x.classList.toggle("on", x === b));
        await loadOverview(true);
      };
    });

    document.querySelectorAll("#ctxCapSeg .opt").forEach((b) => {
      b.onclick = () => {
        state.ctxCap = Number(b.dataset.cap) || 1000000;
        document.querySelectorAll("#ctxCapSeg .opt").forEach((x) => x.classList.toggle("on", x === b));
        renderSession();
      };
    });

    $("#expandAllBtn").onclick = () => {
      if (!state.detail) return;
      const turns = state.detail.turns || [];
      const allOpen = turns.length > 0 && turns.every((t) => state.openTurns.has(t.turn_index));
      if (allOpen) {
        state.openTurns.clear();
      } else {
        for (const t of turns) state.openTurns.add(t.turn_index);
      }
      renderTurnsList(turns);
    };

    loadOverview(false).catch((err) => {
      console.error(err);
      $("#liveIndicator").classList.add("err");
      $("#liveText").textContent = "加载失败";
    });
    connectSse();
  }

  init();
})();
