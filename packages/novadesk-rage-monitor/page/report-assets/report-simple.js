/* 简洁版 · real-data renderer for src/rage/web/report-simple.html */
(() => {
  "use strict";

  const R = window.RageReport;
  if (!R) return;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let data = null;
  let cases = [];
  let fetchSeq = 0;

  const tooltip = $("#globalTooltip");
  function showTooltip(html, x, y) {
    if (!tooltip) return;
    tooltip.innerHTML = html;
    tooltip.style.left = `${Math.max(96, Math.min(innerWidth - 96, x))}px`;
    tooltip.style.top = `${Math.max(48, y)}px`;
    tooltip.classList.add("visible");
    tooltip.setAttribute("aria-hidden", "false");
  }
  function hideTooltip() {
    if (!tooltip) return;
    tooltip.classList.remove("visible");
    tooltip.setAttribute("aria-hidden", "true");
  }
  window.addEventListener("scroll", hideTooltip, { passive: true });

  function toastError(message) {
    const banner = $("#errorBanner");
    if (banner) banner.hidden = false;
    const text = $("#errorText");
    if (text) text.textContent = `读取本地数据失败：${message}。请确认 rage serve 仍在运行。`;
    const delta = $("#heroDeltaLine");
    if (delta) delta.textContent = "读取本地数据失败。";
  }

  function clearError() {
    const banner = $("#errorBanner");
    if (banner) banner.hidden = true;
  }

  function resolveSeries(d) {
    if (Array.isArray(d.series) && d.series.length) {
      return {
        unit: d.series_unit || "日",
        series: d.series.map((pt) => ({
          key: pt.key,
          label: pt.label || pt.key,
          iso: pt.iso || "",
          n: Number(pt.human_messages) || 0,
          ev: Number(pt.events) || 0,
          rate: Number(pt.rate) || 0,
          cats: pt.cats || [0, 0, 0, 0],
        })),
      };
    }
    const weeks = (d.weekly || []).slice(-12);
    return {
      unit: "周",
      series: weeks.map((w) => ({
        key: (w.week_start || "").slice(5).replace("-", "/"),
        label: `${(w.week_start || "").slice(5)} 当周`,
        iso: w.week_start || "",
        n: Number(w.human_messages) || 0,
        ev: Number(w.events) || 0,
        rate: Number(w.rate) || 0,
        cats: [0, 0, 0, 0],
      })),
    };
  }

  function renderMasthead() {
    const week = R.isoWeek(data.date_to || data.latest_week || data.period_end);
    const periodName = data.period_label || R.PRESET_MAP[data.range_key]?.name || "当前区间";
    $("#archiveBadge").textContent = R.offline
      ? "本地情绪档案 · NovaDesk 只读快照"
      : `本地情绪档案 · ${week.year} 年第 ${week.week} 周`;
    $("#archiveNo").textContent = R.archiveNo(data.date_to || data.period_end);
    $("#metaPeriod").textContent = data.date_from && data.date_to
      ? `${periodName} · ${R.formatDateRange(data.date_from, data.date_to, true)}`
      : R.rangeLabel(data.period_start, data.period_end);
    $("#metaSample").textContent = `${R.num(data.human_messages)} 条用户消息 / ${R.num(data.human_conversations)} 个会话`;

    const allMeta = R.filterState.allSourcesMeta;
    const allSelected = R.isAllSourcesSelected();
    const activeLabels = (data.sources || []).map((item) => item.label);
    const selectedLabels = R.filterState.selectedSources
      ? [...R.filterState.selectedSources].map((id) => R.SOURCE_LABELS[id] || id)
      : allMeta.map((s) => s.label);
    if (allSelected && allMeta.length) {
      $("#metaSources").textContent = `全部 ${allMeta.length} 个来源（${allMeta.map((s) => s.label).join("、")}）`;
    } else if (selectedLabels.length) {
      $("#metaSources").textContent = selectedLabels.join("、");
    } else {
      $("#metaSources").textContent = activeLabels.join("、") || "—";
    }
  }

  function renderHero() {
    const m = R.evaluateMetric(data);
    const sticker = $("#levelSticker");
    if (sticker?.previousElementSibling) sticker.previousElementSibling.textContent = m.label;
    $("#levelText").textContent = m.badge;
    sticker.classList.toggle("scNeutral", m.neutral);

    $("#heroDeltaLine").textContent = m.line;
    $("#heroFoot").textContent = m.foot;

    const score = $("#heroScore");
    const unitEl = score.nextElementSibling;
    if (unitEl) unitEl.textContent = m.unit;

    const meter = $("#heroMeter");
    if (meter) {
      meter.hidden = m.index === null;
      meter.setAttribute("aria-valuenow", String(m.index || 0));
      meter.setAttribute("aria-label", `破防指数 ${m.index || 0}，满分 100`);
      requestAnimationFrame(() => requestAnimationFrame(() => meter.style.setProperty("--v", `${m.index || 0}%`)));
    }

    if (m.index === null || prefersReduced) {
      score.textContent = m.value;
      return;
    }
    const target = m.index;
    const start = performance.now();
    const duration = 680;
    const tick = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      score.textContent = String(Math.round(eased * target));
      if (progress < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function renderDiagnosis() {
    const periodName = data.period_label || "本区间";
    const { unit, series } = resolveSeries(data);
    $("#findingCount").textContent = `${periodName} · ${R.num(data.events)} 次破防`;

    if (data.events > 0 && series.length) {
      const peakBucket = series.reduce((a, b) => (b.ev > a.ev ? b : a), series[0]);
      const unitWord = { 小时: "一小时", 日: "一天", 周: "一周", 月: "一个月" }[unit] || unit;
      $("#finding1Title").textContent = `破防最多的${unitWord}`;
      $("#finding1Text").textContent =
        `${peakBucket.label} 记录了 ${R.num(peakBucket.ev)} 次破防（${R.num(peakBucket.n)} 条消息，破防率 ${R.one(peakBucket.rate)}%）。`;
      $("#finding1Note").textContent = `${periodName} · 按${unit}统计`;
    } else {
      $("#finding1Title").textContent = data.human_messages ? "本区间零破防" : "本区间无记录";
      $("#finding1Text").textContent = data.human_messages
        ? `收录了 ${R.num(data.human_messages)} 条用户消息，未触发破防事件。`
        : "所选时间和来源没有匹配的对话。";
      $("#finding1Note").textContent = `${periodName} · 按${unit}统计`;
    }

    const transition = data.transition || {};
    if (transition.n) {
      const liftValue = transition.lift_pct;
      const direction =
        liftValue === null || liftValue === undefined
          ? (transition.rate >= transition.baseline ? "升到" : "降到")
          : (liftValue >= 0 ? "升到" : "降到");
      const lift =
        liftValue === null || liftValue === undefined
          ? "相对变化样本不足"
          : Math.abs(liftValue) < 1
            ? "基本持平"
            : `相对${liftValue >= 0 ? "增加" : "减少"} ${Math.abs(liftValue).toFixed(0)}%`;
      $("#finding2Title").textContent = transition.rate >= transition.baseline ? "道歉之后更火" : "认错后情绪缓和";
      $("#finding2Text").textContent =
        `AI 说「抱歉 / 我理解错了」后的下一轮，破防率从 ${R.one(transition.baseline)}% ` +
        `${direction} ${R.one(transition.rate)}%，${lift}。`;
      $("#finding2Note").textContent = `n = ${R.num(transition.n)} 次防御 / 认错回复${transition.reliable ? "" : " · 样本偏小"}`;
    } else if ((data.categories || [])[0]) {
      const topCat = data.categories[0];
      $("#finding2Title").textContent = `最高频触发：${topCat.label}`;
      $("#finding2Text").textContent = `本区间「${topCat.label}」共命中 ${R.num(topCat.events)} 次，占全部信号的 ${R.one(topCat.percent)}%。`;
      $("#finding2Note").textContent = "同一条消息可能命中多个信号";
    } else {
      $("#finding2Title").textContent = "暂无触发信号";
      $("#finding2Text").textContent = "这个区间里没有识别到破防或 AI 认错信号。";
      $("#finding2Note").textContent = "n = 0";
    }

    const models = data.models || [];
    if (models.length) {
      const first = models[0];
      const second = models[1];
      $("#finding3Title").textContent = first.min_met ? "当前最容易让人返工" : "活跃模型（小样本参考）";
      $("#finding3Text").textContent =
        `${first.model} 每 100 条 ${R.one(first.rate)} 次（${first.events} 次 / ${R.num(first.messages)} 条）` +
        (second ? `；${second.model} ${R.one(second.rate)} 次` : "") +
        "。";
      $("#finding3Note").textContent =
        `95% Wilson 区间 ${R.one(first.ci_low)}%–${R.one(first.ci_high)}%${first.min_met ? "" : ` · 未满 ${data.min_model_n || 50} 条`}`;
    } else {
      $("#finding3Title").textContent = "暂无足够模型样本";
      $("#finding3Text").textContent = "所选区间内单个模型消息数不足，暂不列榜。";
      $("#finding3Note").textContent = `门槛：正式排名需 n ≥ ${data.min_model_n || 50}`;
    }
  }

  function setKpi(valueId, deltaId, current, previous, spanDays) {
    $(valueId).textContent = R.num(current);
    const el = $(deltaId);
    const up = "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--accent-red-soft)] t-red";
    const down = "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--accent-teal-soft)] t-teal";
    const flat = "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium surface-subtle t-tertiary";
    if (previous === null || previous === undefined) {
      el.className = flat;
      el.textContent = "本区间累计";
      return;
    }
    const delta = current - previous;
    el.className = delta > 0 ? up : delta < 0 ? down : flat;
    const spanLabel = spanDays ? `较前 ${spanDays} 天` : "较上期";
    el.textContent = delta === 0 ? "→ 与前同长周期持平" : `${delta > 0 ? "↑" : "↓"} ${Math.abs(delta)} ${spanLabel}`;
  }

  function renderKpis() {
    const current = data.category_counts || {};
    const hasPrev = data.previous && Number(data.previous.human_messages) > 0;
    const previous = hasPrev ? (data.previous.category_counts || {}) : null;
    const spanDays = Number(data.period_days_span || data.period_days || 0);
    setKpi("#kpiProfanity", "#kpiProfanityDelta", current.profanity || 0, previous ? (previous.profanity || 0) : null, spanDays);
    setKpi("#kpiDespair", "#kpiDespairDelta", current.despair || 0, previous ? (previous.despair || 0) : null, spanDays);
    setKpi("#kpiRework", "#kpiReworkDelta", current.rework || 0, previous ? (previous.rework || 0) : null, spanDays);
    setKpi("#kpiApology", "#kpiApologyDelta", (data.transition || {}).n || 0, hasPrev ? (data.previous.apology || 0) : null, spanDays);

    const { series } = resolveSeries(data);
    if (series.length) {
      $$('section[aria-label="关键数字"] svg path').forEach((path, idx) => {
        const pts = series.slice(-12).map((s) => (s.cats && s.cats[idx]) || 0);
        const mx = Math.max(1, ...pts);
        const len = Math.max(1, pts.length - 1);
        path.setAttribute("d", pts.map((v, i) => `${i ? "L" : "M"}${(2 + (44 * i) / len).toFixed(1)} ${(17 - (14 * v) / mx).toFixed(1)}`).join(" "));
      });
    }
  }

  function renderTrendChart() {
    const container = $("#trendChartContainer");
    if (!container) return;
    const { unit, series } = resolveSeries(data);
    const baseline = Number(data.baseline) || 0;
    const canDrill = !R.offline && unit === "日" && series.length > 1;
    const periodName = data.period_label || "本区间";
    const spanText = data.date_from && data.date_to ? R.formatDateRange(data.date_from, data.date_to) : "";
    const scopeTrend = $("#scopeTrend");
    if (scopeTrend) {
      scopeTrend.textContent = `${periodName}${spanText ? `（${spanText}）` : ""} · 按${unit}统计${canDrill ? " · 点击任意柱子可下钻单日" : ""}`;
    }

    const drillWrap = $("#drillChipWrap");
    if (drillWrap) {
      if (R.filterState.drillDate) {
        const parentName = R.filterState.range === "custom"
          ? "自选区间"
          : (R.PRESET_MAP[R.filterState.range]?.name || "近 7 天");
        drillWrap.innerHTML = `<span class="drill-chip"><span>正在下钻：${R.formatShortIso(R.filterState.drillDate)} 单日</span><button type="button" id="exitDrillBtn">返回${R.esc(parentName)}</button></span>`;
        $("#exitDrillBtn").onclick = () => {
          R.filterState.drillDate = null;
          reloadData();
        };
      } else {
        drillWrap.innerHTML = "";
      }
    }

    const bl = $("#trendBaselineLabel");
    if (bl) bl.textContent = unit === "小时" ? "单日模式按 24 小时展示破防次数" : `灰虚线：个人基线 ${R.one(baseline)}%`;

    const th = $("#trendTableWrap")?.querySelector("th");
    if (th) th.textContent = unit;
    $("#trendTableBody").innerHTML = series
      .map(
        (pt) => `<tr>
          <td class="py-2 pr-4 font-num font-medium">${R.esc(pt.key)}</td>
          <td class="py-2 pr-4 t-secondary">${R.num(pt.n)}</td>
          <td class="py-2 pr-4 t-secondary">${R.num(pt.ev)}</td>
          <td class="py-2 text-right font-num font-semibold ${pt.rate >= baseline + 5 ? "t-red" : ""}">${pt.n ? `${R.one(pt.rate)}%` : "—"}</td>
        </tr>`
      )
      .join("");

    if (!series.length || data.events === 0) {
      container.innerHTML = `<div class="h-full grid place-items-center text-center text-sm t-tertiary">所选区间共 ${R.num(data.human_messages)} 条消息，0 次破防事件。</div>`;
      return;
    }

    const W = Math.max(container.clientWidth || 720, 300);
    const H = container.clientHeight || 300;
    const pad = { top: 30, right: 32, bottom: 30, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const dark = document.documentElement.dataset.theme === "dark";

    const useBars = unit === "小时" || unit === "日" || series.length === 1;
    if (useBars) {
      const isHourly = unit === "小时";
      const vals = series.map((pt) => (isHourly ? pt.ev : pt.rate));
      const rawMax = Math.max(...vals, isHourly ? 3 : Math.max(20, baseline + 4));
      const yMax = isHourly ? Math.max(3, Math.ceil(rawMax)) : Math.ceil(rawMax / 5) * 5;
      const yAt = (v) => pad.top + plotH - (v / yMax) * plotH;
      const colW = plotW / series.length;
      const barW = Math.max(6, Math.min(34, colW * 0.62));
      const ticks = isHourly
        ? [0, Math.ceil(yMax / 2), yMax].filter((v, i, a) => a.indexOf(v) === i)
        : [0, Math.round(yMax / 3 / 5) * 5, Math.round((yMax * 2) / 3 / 5) * 5, yMax].filter((v, i, a) => a.indexOf(v) === i);

      const gridSvg = ticks.map((t) =>
        `<line x1="${pad.left}" y1="${yAt(t)}" x2="${W - pad.right}" y2="${yAt(t)}" stroke="var(--border-hairline)" stroke-width="1"/>
         <text x="${pad.left - 8}" y="${yAt(t) + 4}" text-anchor="end" fill="var(--ink-tertiary)" font-size="10">${t}${isHourly ? "次" : "%"}</text>`
      ).join("");

      const baseY = !isHourly ? yAt(baseline) : null;
      const baseSvg = baseY !== null
        ? `<line x1="${pad.left}" y1="${baseY}" x2="${W - pad.right}" y2="${baseY}" stroke="var(--ink-secondary)" stroke-width="1.25" stroke-dasharray="4 4" opacity="0.6"/>
           <text x="${W - pad.right - 4}" y="${baseY - 6}" text-anchor="end" fill="var(--ink-secondary)" font-size="10">基线 ${R.one(baseline)}%</text>`
        : "";

      const step = Math.max(1, Math.ceil(series.length / (W < 520 ? 6 : 12)));
      const barsSvg = series.map((pt, i) => {
        const cx = pad.left + i * colW + colW / 2;
        const v = vals[i];
        const h = Math.max(v > 0 ? 4 : 0, (v / yMax) * plotH);
        const y = pad.top + plotH - h;
        const hot = isHourly ? v >= Math.max(2, yMax * 0.65) : pt.rate >= baseline + 3;
        const fill = hot ? "var(--accent-red)" : (dark ? "#4B5563" : "#CBD5E1");
        const lbl = (i % step === 0 || i === series.length - 1)
          ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" fill="var(--ink-tertiary)" font-size="10">${R.esc(isHourly ? pt.key.slice(0, 2) : pt.key)}</text>`
          : "";
        const valTop = (series.length <= 10 && v > 0)
          ? `<text x="${cx}" y="${y - 6}" text-anchor="middle" fill="${hot ? "var(--accent-red)" : "var(--ink-primary)"}" font-size="10.5" font-weight="600">${isHourly ? v : `${R.one(v)}%`}</text>`
          : "";
        return `<g class="${canDrill ? "trend-bar-hit" : ""}" data-t-idx="${i}">
          <rect x="${pad.left + i * colW}" y="${pad.top}" width="${colW}" height="${plotH}" fill="transparent"/>
          ${h > 0 ? `<rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${h}" rx="5" fill="${fill}"/>` : ""}
          ${valTop}${lbl}
        </g>`;
      }).join("");

      container.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="overflow-visible">${gridSvg}${baseSvg}${barsSvg}</svg>`;
      $$("[data-t-idx]", container).forEach((g) => {
        const pt = series[Number(g.dataset.tIdx)];
        g.addEventListener("mouseenter", () => {
          const r = g.getBoundingClientRect();
          showTooltip(
            `<div style="font-weight:600;margin-bottom:2px;">${R.esc(pt.label)}</div>
            <div>破防事件 <b style="color:#FB7185">${pt.ev} 次</b> · 消息 ${R.num(pt.n)} 条</div>
            <div style="opacity:0.82">破防率 ${pt.n ? `${R.one(pt.rate)}%` : "—"}</div>${canDrill && pt.iso ? '<div style="opacity:0.75;margin-top:2px;">点击下钻查看当日 24h</div>' : ""}`,
            r.left + r.width / 2,
            r.top + 28
          );
        });
        g.addEventListener("mouseleave", hideTooltip);
        if (canDrill && pt.iso) {
          g.addEventListener("click", () => {
            hideTooltip();
            R.filterState.drillDate = pt.iso;
            reloadData();
          });
        }
      });
    } else {
      const rates = series.map((pt) => pt.rate);
      const yMax = Math.max(25, Math.ceil(Math.max(...rates, baseline + 4) / 5) * 5);
      const xAt = (i) => pad.left + (i / Math.max(1, series.length - 1)) * plotW;
      const yAt = (v) => pad.top + plotH - (v / yMax) * plotH;
      const pts = series.map((pt, i) => ({ ...pt, x: xAt(i), y: yAt(pt.rate), i }));

      let line = `M ${pts[0].x} ${pts[0].y}`;
      for (let i = 0; i < pts.length - 1; i += 1) {
        const mid = (pts[i].x + pts[i + 1].x) / 2;
        line += ` C ${mid} ${pts[i].y}, ${mid} ${pts[i + 1].y}, ${pts[i + 1].x} ${pts[i + 1].y}`;
      }
      const area = `${line} L ${pts[pts.length - 1].x} ${pad.top + plotH} L ${pts[0].x} ${pad.top + plotH} Z`;
      const baseY = yAt(baseline);

      const ticks = [];
      for (let t = 0; t <= yMax; t += 5) if (t === 0 || t === yMax || t % 10 === 0) ticks.push(t);
      const gridSvg = ticks.map((t) =>
        `<line x1="${pad.left}" y1="${yAt(t)}" x2="${W - pad.right}" y2="${yAt(t)}" stroke="var(--border-hairline)" stroke-width="1"/>
         <text x="${pad.left - 10}" y="${yAt(t) + 4}" text-anchor="end" fill="var(--ink-tertiary)" font-size="10">${t}%</text>`
      ).join("");

      const step = Math.max(1, Math.ceil(series.length / (W < 520 ? 5 : 10)));
      const labelsSvg = pts.map((p, i) =>
        (i % step === 0 || i === pts.length - 1)
          ? `<text x="${p.x}" y="${H - 8}" text-anchor="middle" fill="var(--ink-tertiary)" font-size="10">${R.esc(p.key)}</text>`
          : ""
      ).join("");

      const last = pts[pts.length - 1];
      container.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="overflow-visible">
        <defs><linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent-red)" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="var(--accent-red)" stop-opacity="0"/>
        </linearGradient></defs>
        ${gridSvg}
        <line x1="${pad.left}" y1="${baseY}" x2="${W - pad.right}" y2="${baseY}" stroke="var(--ink-secondary)" stroke-width="1.25" stroke-dasharray="4 4" opacity="0.65"/>
        <text x="${pad.left + 6}" y="${baseY - 6}" fill="var(--ink-secondary)" font-size="10" font-weight="500">基线 ${R.one(baseline)}%</text>
        <path d="${area}" fill="url(#trendGrad)"/>
        <path d="${line}" fill="none" stroke="var(--accent-red)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        ${labelsSvg}
        <circle cx="${last.x}" cy="${last.y}" r="4.5" fill="var(--bg-card)" stroke="var(--accent-red)" stroke-width="2.5"/>
        <line id="trendCrosshair" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="2 2" opacity="0"/>
        <circle id="trendActiveDot" cx="0" cy="0" r="5" fill="var(--accent-red)" stroke="var(--bg-card)" stroke-width="2.5" opacity="0"/>
        <rect id="trendHitArea" x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>
      </svg>`;

      const hitArea = $("#trendHitArea");
      const crosshair = $("#trendCrosshair");
      const activeDot = $("#trendActiveDot");
      const move = (clientX) => {
        const rect = container.getBoundingClientRect();
        const index = Math.max(0, Math.min(pts.length - 1, Math.round(((clientX - rect.left - pad.left) / plotW) * (pts.length - 1))));
        const pt = pts[index];
        crosshair.setAttribute("x1", pt.x);
        crosshair.setAttribute("x2", pt.x);
        crosshair.setAttribute("opacity", "1");
        activeDot.setAttribute("cx", pt.x);
        activeDot.setAttribute("cy", pt.y);
        activeDot.setAttribute("opacity", "1");
        showTooltip(
          `<div style="font-weight:600;margin-bottom:2px;">${R.esc(pt.label)}</div>
          <div>破防率 <b style="color:#FB7185">${R.one(pt.rate)}%</b></div>
          <div style="opacity:0.8">破防事件 ${pt.ev} · 消息 ${R.num(pt.n)}</div>`,
          rect.left + pt.x,
          rect.top + pt.y
        );
      };
      hitArea.addEventListener("mousemove", (event) => move(event.clientX));
      hitArea.addEventListener("touchmove", (event) => event.touches[0] && move(event.touches[0].clientX), { passive: true });
      hitArea.addEventListener("mouseleave", () => {
        crosshair.setAttribute("opacity", "0");
        activeDot.setAttribute("opacity", "0");
        hideTooltip();
      });
    }
  }

  function renderLeaderboard() {
    const body = $("#leaderboardBody");
    const models = (data.models || []).slice(0, 5);
    const formalCount = Number(data.formal_model_count ?? models.filter((m) => m.min_met).length);
    const note = $("#leaderboardNote");
    if (note) {
      note.textContent = formalCount > 0
        ? `每 100 条用户消息的破防事件。n ≥ ${data.min_model_n || 50} 正式排名 · 95% Wilson 区间`
        : `当前区间较短，以下活跃模型未满 ${data.min_model_n || 50} 条消息，标为「小样本」仅供参考`;
    }
    if (!models.length) {
      body.innerHTML = '<p class="py-6 text-sm t-tertiary">当前所选区间和来源下暂无活跃模型记录。</p>';
      return;
    }
    const scale = Math.max(14, ...models.map((model) => Number(model.ci_high) || 0)) * 1.08;
    let seenClaude = false;
    body.innerHTML = models
      .map((model, index) => {
        const unrecorded = /未记录/.test(model.model);
        const self = !unrecorded && model.source === "claude_code" && !seenClaude;
        if (self) seenClaude = true;
        const first = index === 0 && model.min_met;
        const width = (Number(model.rate) / scale) * 100;
        const low = (Number(model.ci_low) / scale) * 100;
        const high = (Number(model.ci_high) / scale) * 100;
        const mark = self && model.min_met
          ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold border border-[var(--accent-red-border)] bg-[var(--accent-red-soft)] t-red leading-none">我</span>'
          : "";
        const sample = model.min_met
          ? ""
          : `<span class="ml-1.5 px-1.5 py-0.5 rounded text-[10px] border border-dashed border-[var(--border-strong)] t-tertiary">小样本 n=${R.num(model.messages)}</span>`;
        const accent = first ? "var(--accent-red)" : "var(--ink-secondary)";
        const fill = first ? "var(--accent-red)" : "var(--ink-primary)";
        const triggerClass = first ? "bg-[var(--accent-red-soft)] t-red" : "surface-subtle t-secondary";
        return `<div class="grid grid-cols-[40px_minmax(160px,1.5fr)_76px_68px_minmax(150px,1.2fr)_72px] gap-4 items-center py-4 border-b border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] rounded-lg px-1 -mx-1 transition-colors ${!model.min_met ? "opacity-80" : ""}" role="row">
          <span class="font-num text-sm ${first ? "font-bold t-red" : "font-medium t-tertiary"}" role="cell">${model.min_met ? R.pad(index + 1) : "—"}</span>
          <span role="cell">
            <b class="flex items-center flex-wrap gap-1.5 text-sm font-semibold t-primary">${R.esc(model.model)}${mark}${sample}</b>
            <small class="block text-[11px] t-tertiary mt-0.5">${R.esc(model.source_label || model.source || "")}</small>
          </span>
          <span class="font-num text-sm text-right t-secondary tabular" role="cell">${R.num(model.messages)}</span>
          <span class="font-num text-base ${first ? "font-bold t-red" : "font-semibold t-primary"} text-right tabular" role="cell">${R.one(model.rate)}</span>
          <span class="ci-plot relative h-6 flex items-center pl-2 cursor-pointer" role="cell" data-model="${R.esc(model.model)}" data-rate="${R.one(model.rate)}" data-low="${R.one(model.ci_low)}" data-high="${R.one(model.ci_high)}">
            <span class="relative w-full h-2 rounded-full bg-[var(--bg-muted)]">
              <span class="absolute top-0 left-0 h-full rounded-full" style="width:${width.toFixed(1)}%;background:${fill};opacity:${first ? "0.25" : "0.15"}"></span>
              <span class="absolute top-1/2 -translate-y-1/2 h-[2px]" style="left:${low.toFixed(1)}%;width:${Math.max(0.5, high - low).toFixed(1)}%;background:${accent}"></span>
              <span class="absolute top-1/2 -translate-y-1/2 w-[1.5px] h-2.5" style="left:${low.toFixed(1)}%;background:${accent}"></span>
              <span class="absolute top-1/2 -translate-y-1/2 w-[1.5px] h-2.5" style="left:${high.toFixed(1)}%;background:${accent}"></span>
              <span class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--bg-card)] border-2 shadow-sm" style="left:${width.toFixed(1)}%;border-color:${first ? "var(--accent-red)" : "var(--ink-primary)"}"></span>
            </span>
          </span>
          <span class="text-right" role="cell"><span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-medium ${triggerClass}">${R.esc(model.trigger || "—")}</span></span>
        </div>`;
      })
      .join("");

    $$(".ci-plot", body).forEach((plot) => {
      plot.addEventListener("mouseenter", () => {
        const rect = plot.getBoundingClientRect();
        showTooltip(
          `${R.esc(plot.dataset.model || "")} · 每百条 ${plot.dataset.rate}<br>95% Wilson 区间：${plot.dataset.low}% – ${plot.dataset.high}%`,
          rect.left + rect.width / 2,
          rect.top
        );
      });
      plot.addEventListener("mouseleave", hideTooltip);
    });
  }

  function renderComposition() {
    const categories = data.categories || [];
    const bar = $("#compositionBar");
    const list = $("#compositionList");
    if (!categories.length) {
      bar.innerHTML = "";
      list.innerHTML = '<p class="text-sm t-tertiary">这个区间没有破防事件。</p>';
      return;
    }
    const max = Math.max(...categories.map((category) => Number(category.percent) || 0), 1);
    const opacities = [85, 60, 40, 25, 15, 10];
    bar.innerHTML = categories
      .map((category, index) => {
        const meta = R.categoryMeta(category.key);
        const style = index === 0
          ? "background:var(--accent-red)"
          : `background:var(--ink-primary);opacity:${(opacities[index] || 10) / 100}`;
        return `<div class="h-full" style="width:${Number(category.percent).toFixed(1)}%;${style}" title="${R.esc(`${category.label || meta.label} ${R.one(category.percent)}%`)}"></div>`;
      })
      .join("");
    list.innerHTML = categories
      .map((category, index) => {
        const meta = R.categoryMeta(category.key);
        const first = index === 0;
        return `<div class="grid grid-cols-[92px_minmax(0,1fr)_48px] items-center gap-4 group">
          <span class="${first ? "text-xs font-semibold t-primary" : "text-xs font-medium t-secondary group-hover:t-primary transition-colors"}">${R.esc(category.label || meta.label)}</span>
          <div class="h-2.5 rounded-full bg-[var(--bg-muted)] overflow-hidden">
            <div class="h-full rounded-full transition-all duration-500" style="width:${Math.max(2, (Number(category.percent) / max) * 100).toFixed(1)}%;${first ? "background:var(--accent-red)" : `background:var(--ink-primary);opacity:${(opacities[index] || 10) / 100}`}"></div>
          </div>
          <span class="font-num text-sm ${first ? "font-bold t-red" : "font-semibold t-primary"} text-right tabular">${R.one(category.percent)}%</span>
        </div>`;
      })
      .join("");
  }

  function renderCases() {
    const grid = $("#casesGrid");
    cases = (data.top_cases || []).slice(0, 3);
    $("#casesSub").textContent = cases.length
      ? `${cases.length} 条用户反馈与上一轮回复`
      : "当前所选区间没有破防事件，暂时没有证物。";
    if (!cases.length) {
      grid.innerHTML = '<div class="surface-card rounded-[20px] p-6 text-sm t-tertiary md:col-span-3">当前所选区间没有破防事件，暂时没有证物。</div>';
      return;
    }
    grid.innerHTML = cases
      .map((item, index) => {
        const context = item.prev_assistant_text
          ? `上一轮：${R.esc(R.clip(item.prev_assistant_text, 120))}`
          : item.conversation_title
            ? `会话：${R.esc(item.conversation_title)}`
            : "没有记录上一轮 AI。";
        const tags = (item.categories || [])
          .map((label) => `<span class="px-2 py-0.5 rounded-md text-[11px] font-medium surface-subtle t-secondary">${R.esc(label)}</span>`)
          .join("");
        return `<article class="surface-card rounded-[20px] p-6 flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between gap-2 text-[11px] font-mono t-tertiary">
              <span class="font-semibold t-red">证据 ${R.pad(index + 1)}</span>
              <span>${R.shortTs(item.ts)}</span>
            </div>
            <div class="mt-1 text-[11px] font-mono t-secondary">${R.esc(item.model || "未记录")} · ${R.esc(item.source_label || "")}</div>
            <blockquote class="redact-target my-5 font-serif text-[17px] leading-relaxed t-primary">${R.highlight(R.clip(item.excerpt || item.text || "", 160), item.match_terms || [], "quote-mark")}</blockquote>
          </div>
          <div>
            <div class="flex flex-wrap gap-1.5 mb-3.5">${tags}</div>
            ${R.hasVenting(item.flags) ? `<div class="simple-flag-row"><span class="s-flag" tabindex="0" role="note" data-tip="${R.VENTING_TIP}"><span class="s-flag-i">i</span><span>第三方吐槽</span><span class="s-flag-sub">复查</span></span></div>` : ""}
            <p class="redact-target pt-3.5 border-t border-[var(--border-hairline)] text-xs leading-relaxed t-tertiary m-0 mb-4">${context}</p>
            <button type="button" data-id="${R.esc(item.id)}" class="open-case-btn inline-flex items-center gap-1.5 text-xs font-medium t-primary hover:t-red transition-colors cursor-pointer">
              <span>查看上下文</span>
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-7-7 7 7-7 7"/></svg>
            </button>
          </div>
        </article>`;
      })
      .join("");
    $$(".open-case-btn", grid).forEach((button) => {
      button.addEventListener("click", () => openCaseModal(button.dataset.id));
    });
  }

  function renderHeatmap() {
    const container = $("#heatmapMatrix");
    if (!container) return;
    const isSingleDay = Number(data.period_days_span) === 1;
    const sub = $("#heatmapSub");
    if (sub) {
      sub.textContent = isSingleDay
        ? `${R.formatShortIso(data.date_from)} 单日 24 小时破防分布（单日自动切为 24 小时条形分布，避免 7×24 空行）`
        : "周几 × 小时的破防事件数。颜色越深越多，汇总表在下面。";
    }
    const details = $("#heatDetails");
    if (details) details.hidden = isSingleDay;

    const peak = data.heat_peak;
    if (isSingleDay) {
      const hrs = Array.isArray(data.hourly_24) && data.hourly_24.length === 24
        ? data.hourly_24
        : Array.from({ length: 24 }, (_, h) => (data.heatmap || []).reduce((sum, row) => sum + (row[h] || 0), 0));
      const max = Math.max(1, ...hrs);
      container.className = "heat-24h";
      container.innerHTML = hrs.map((v, h) => {
        const isPeak = peak && peak.hour === h && v > 0;
        const pct = v > 0 ? Math.max(14, (v / max) * 100) : 0;
        return `<div class="heat-24h-col ${isPeak ? "is-peak" : ""}" data-hr="${R.pad(h)}:00" data-val="${v}">
          <span class="heat-24h-val">${v || ""}</span>
          <div class="heat-24h-track">${v > 0 ? `<div class="heat-24h-fill" style="height:${pct.toFixed(0)}%;background:${R.heatColorSimple(v, max)}"></div>` : ""}</div>
          <span class="heat-24h-hr">${h % 2 === 0 ? R.pad(h) : ""}</span>
        </div>`;
      }).join("");
      $$(".heat-24h-col", container).forEach((col) => {
        col.addEventListener("mouseenter", () => {
          const rect = col.getBoundingClientRect();
          showTooltip(`<b>${R.formatShortIso(data.date_from)} ${col.dataset.hr}</b><br>${col.dataset.val} 次破防`, rect.left + rect.width / 2, rect.top);
        });
        col.addEventListener("mouseleave", hideTooltip);
      });
    } else {
      const matrix = data.heatmap || Array.from({ length: 7 }, () => Array(24).fill(0));
      const max = Math.max(1, ...matrix.flat());
      const hours = Array.from({ length: 24 }, (_, index) => R.pad(index));
      container.className = "min-w-[600px]";
      let html = '<div class="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 items-center"><div></div>';
      hours.forEach((hour, index) => {
        html += `<div class="text-center font-num text-[10px] t-tertiary pb-1">${index % 2 === 0 ? hour : ""}</div>`;
      });
      for (let weekday = 0; weekday < 7; weekday += 1) {
        html += `<div class="text-[11px] t-secondary pr-2 text-right">${R.WEEKDAYS[weekday]}</div>`;
        for (let hour = 0; hour < 24; hour += 1) {
          const value = matrix[weekday][hour] || 0;
          const isPeak = peak && peak.weekday === weekday && peak.hour === hour && peak.count > 0;
          html += `<div class="heat-cell aspect-square rounded-[5px] transition-transform duration-150 hover:scale-125 hover:z-10 cursor-pointer" style="background:${R.heatColorSimple(value, max)};${isPeak ? "box-shadow:0 0 0 2px var(--accent-red),0 0 0 3px var(--bg-subtle);" : ""}" data-day="${R.WEEKDAYS[weekday]}" data-hour="${R.pad(hour)}:00" data-val="${value}" aria-label="${R.WEEKDAYS[weekday]} ${R.pad(hour)}:00，${value} 次破防"></div>`;
        }
      }
      html += "</div>";
      container.innerHTML = html;
      $$(".heat-cell", container).forEach((cell) => {
        cell.addEventListener("mouseenter", () => {
          const rect = cell.getBoundingClientRect();
          showTooltip(`<b>${cell.dataset.day} ${cell.dataset.hour}</b><br>${cell.dataset.val} 次破防`, rect.left + rect.width / 2, rect.top);
        });
        cell.addEventListener("mouseleave", hideTooltip);
      });

      const buckets = [
        { name: "凌晨 0–5", from: 0, to: 5 },
        { name: "上午 6–11", from: 6, to: 11 },
        { name: "下午 12–17", from: 12, to: 17 },
        { name: "傍晚 18–21", from: 18, to: 21 },
        { name: "深夜 22–23", from: 22, to: 23 },
      ];
      $("#heatTableBody").innerHTML = buckets
        .map((bucket) => {
          const cells = R.WEEKDAYS.map((_, weekday) => {
            let sum = 0;
            for (let hour = bucket.from; hour <= bucket.to; hour += 1) sum += matrix[weekday][hour] || 0;
            return `<td class="py-2 px-2 text-right t-secondary">${sum}</td>`;
          }).join("");
          return `<tr><td class="py-2 pr-3 font-medium t-primary">${bucket.name}</td>${cells}</tr>`;
        })
        .join("");
    }

    if (peak && peak.count) {
      $("#peakText").textContent = isSingleDay
        ? `${R.formatShortIso(data.date_from)} ${R.pad(peak.hour)}:00`
        : `${R.WEEKDAYS[peak.weekday]} ${R.pad(peak.hour)}:00`;
      $("#peakHint").textContent = `，${peak.count} 次。`;
    } else {
      $("#peakText").textContent = "暂无";
      $("#peakHint").textContent = "。";
    }
  }

  function renderAll() {
    hideTooltip();
    R.hideDataTip();
    R.syncFilterTriggers(data);
    renderMasthead();
    renderHero();
    renderDiagnosis();
    renderKpis();
    renderTrendChart();
    renderLeaderboard();
    renderComposition();
    renderCases();
    renderHeatmap();
  }

  async function reloadData() {
    const seq = ++fetchSeq;
    try {
      const payload = await R.loadReport({ top_cases: 3 });
      if (seq !== fetchSeq) return;
      clearError();
      data = payload.data;
      renderAll();
    } catch (error) {
      if (seq !== fetchSeq) return;
      console.error(error);
      toastError(error.message || String(error));
    }
  }

  async function openCaseModal(id) {
    const modal = $("#caseModal");
    const body = $("#modalBody");
    $("#modalTitle").textContent = "证据上下文";
    $("#modalFlag").hidden = true;
    $("#modalSubtitle").textContent = id;
    body.innerHTML = '<p class="text-xs t-tertiary">读取中…</p>';
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    $("#closeModalBtn").focus();
    try {
      const item = await R.api("/api/case", { id, context: 3 });
      $("#modalFlag").hidden = !R.hasVenting(item.flags);
      $("#modalSubtitle").textContent = `${R.shortTs(item.ts)} · ${item.model || "未记录"} · ${item.source_label || ""}`;
      body.innerHTML = (item.context || [])
        .map((turn) => {
          const isUser = turn.role === "user";
          const boxClass = turn.is_focus
            ? "border border-[var(--accent-red-border)] bg-[var(--accent-red-soft)] t-primary"
            : isUser
              ? "surface-subtle t-primary"
              : "bg-[var(--bg-muted)] t-secondary";
          const badge = turn.is_focus ? '<span class="text-[10px] font-semibold t-red ml-2">触发破防</span>' : "";
          return `<div class="rounded-xl p-3.5 text-xs leading-relaxed ${boxClass}">
            <div class="text-[10px] font-mono uppercase tracking-wider t-tertiary mb-1.5">${isUser ? "你" : "AI 回复"}${badge}</div>
            <div>${R.esc(turn.text || "")}</div>
          </div>`;
        })
        .join("");
    } catch (error) {
      body.innerHTML = `<p class="text-xs t-red">读取失败：${R.esc(error.message)}</p>`;
    }
  }

  function closeCaseModal() {
    const modal = $("#caseModal");
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }

  function bindUi() {
    document.addEventListener("rage-theme-change", () => {
      if (data) renderTrendChart();
    });

    const redactToggle = $("#redactToggle");
    const redactStatus = $("#redactStatus");
    redactToggle.addEventListener("click", () => {
      const on = document.body.classList.toggle("redacted");
      redactToggle.setAttribute("aria-pressed", String(on));
      redactToggle.setAttribute("aria-label", on ? "关闭分享打码" : "分享打码");
      redactToggle.querySelector(".btn-label").textContent = on ? "关闭打码" : "分享打码";
      redactToggle.style.background = on ? "var(--ink-primary)" : "";
      redactToggle.style.color = on ? "var(--bg-card)" : "";
      redactStatus.hidden = !on;
    });

    const tableToggle = $("#trendTableToggle");
    const tableWrap = $("#trendTableWrap");
    tableToggle.addEventListener("click", () => {
      const open = !tableWrap.hidden;
      tableWrap.hidden = open;
      tableToggle.setAttribute("aria-expanded", String(!open));
      tableToggle.textContent = open ? "看数据表" : "收起数据表";
    });

    $("#closeModalBtn").addEventListener("click", closeCaseModal);
    $("#caseModal").addEventListener("click", (event) => {
      if (event.target === $("#caseModal")) closeCaseModal();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeCaseModal();
    });

    const nav = $(".report-sections");
    const navLinks = $$("a", nav);
    const sections = navLinks.map((link) => document.querySelector(link.getAttribute("href"))).filter(Boolean);
    if (sections.length) {
      let active;
      const setActive = () => {
        const inset = ($(".rm-top")?.offsetHeight || 62) + 28;
        let current = sections[0];
        for (const section of sections) {
          if (section.getBoundingClientRect().top <= inset) current = section;
        }
        if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) current = sections.at(-1);
        if (current === active) return;
        active = current;
        navLinks.forEach((link) => {
          const on = link.hash === "#" + current.id;
          link.classList.toggle("active", on);
          if (on) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        });
        const link = $(".active", nav);
        if (link && nav.scrollWidth > nav.clientWidth) {
          const item = link.getBoundingClientRect();
          const bar = nav.getBoundingClientRect();
          if (item.left < bar.left || item.right > bar.right) {
            nav.scrollLeft += item.left - bar.left - (bar.width - item.width) / 2;
          }
        }
      };
      window.addEventListener("scroll", setActive, { passive: true });
      window.addEventListener("resize", setActive);
      setActive();
    }
    window.addEventListener("resize", () => {
      if (data) renderTrendChart();
    });
  }

  async function init() {
    bindUi();
    R.mountFilterBar(reloadData);
    R.initSettings(R.eggs.onTestScore);
    $("#config")?.addEventListener("close", R.eggs.clearEffects);
    await reloadData();
    if (data) R.openWidgetTarget(openCaseModal);
  }

  init();
})();
