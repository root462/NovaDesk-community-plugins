/* 整活狂暴版 · real-data renderer for src/rage/web/report.html */
(() => {
  "use strict";

  const R = window.RageReport;
  if (!R) return;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const DAY_HINT = {
    0: "（周一就开始上火）",
    1: "（周二也没躲过）",
    2: "（周三最容易原地升天）",
    3: "（周四还在加班）",
    4: "（周五也不消停）",
    5: "（周末写代码更容易破防）",
    6: "（周日晚上别碰电脑）",
  };

  let data = null;
  let cases = [];
  let fetchSeq = 0;

  const tooltip = $("#tooltip");
  function showTip(html, x, y) {
    if (!tooltip) return;
    tooltip.innerHTML = html;
    tooltip.style.left = `${Math.max(96, Math.min(innerWidth - 96, x))}px`;
    tooltip.style.top = `${Math.max(48, y)}px`;
    tooltip.classList.add("show");
  }
  function hideTip() {
    tooltip?.classList.remove("show");
  }
  window.addEventListener("scroll", hideTip, { passive: true });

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
      ? `本地情绪档案 · NovaDesk 只读快照`
      : `本地情绪档案 · ${week.year} 年第 ${week.week} 周`;
    $("#stampWeek").textContent = periodName;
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
    sticker.className = `sticker ${m.neutral ? "scNeutral" : m.tone === "red" ? "sticker-red" : m.tone === "teal" ? "sticker-cyan" : ""}`;

    const score = $("#heroScore");
    score.textContent = m.value;
    const unitEl = score.nextElementSibling;
    if (unitEl) unitEl.textContent = m.unit;

    $("#heroDeltaLine").textContent = m.line;
    $("#heroFoot").textContent = m.foot;

    const gauge = $("#gaugeBox");
    if (gauge) {
      gauge.hidden = m.index === null;
      $("#gaugeFill").style.setProperty("--v", `${m.index || 0}%`);
      gauge.setAttribute("aria-valuenow", String(m.index || 0));
      gauge.setAttribute("aria-label", `破防指数 ${m.index || 0}，满分 100`);
    }
  }

  function renderDiagnosis() {
    const m = R.evaluateMetric(data);
    const rxBadge = $("#rxBadge");
    rxBadge.textContent = m.neutral ? m.badge : m.rx;
    rxBadge.className = `sticker ${m.neutral ? "" : m.tone === "red" ? "sticker-red" : m.tone === "teal" ? "sticker-cyan" : ""}`;

    const { unit, series } = resolveSeries(data);
    const periodName = data.period_label || "本区间";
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

  function applyKpi(valueId, deltaId, current, previous, spanDays) {
    $(valueId).textContent = R.num(current);
    const el = $(deltaId);
    if (previous === null || previous === undefined) {
      el.className = "micro-tag";
      el.textContent = "本区间累计";
      return;
    }
    const delta = current - previous;
    el.className = delta > 0 ? "delta-up" : delta < 0 ? "delta-down" : "micro-tag";
    const spanLabel = spanDays ? `较前 ${spanDays} 天` : "较上期";
    el.textContent = delta === 0 ? "→ 与前同长周期持平" : `${delta > 0 ? "↑" : "↓"} ${Math.abs(delta)} ${spanLabel}`;
  }

  function renderKpis() {
    const current = data.category_counts || {};
    const hasPrev = data.previous && Number(data.previous.human_messages) > 0;
    const previous = hasPrev ? (data.previous.category_counts || {}) : null;
    const spanDays = Number(data.period_days_span || data.period_days || 0);
    applyKpi("#kpiProfanity", "#kpiProfanityDelta", current.profanity || 0, previous ? (previous.profanity || 0) : null, spanDays);
    applyKpi("#kpiDespair", "#kpiDespairDelta", current.despair || 0, previous ? (previous.despair || 0) : null, spanDays);
    applyKpi("#kpiRework", "#kpiReworkDelta", current.rework || 0, previous ? (previous.rework || 0) : null, spanDays);
    applyKpi("#kpiApology", "#kpiApologyDelta", (data.transition || {}).n || 0, hasPrev ? (data.previous.apology || 0) : null, spanDays);
  }

  function renderDanmaku() {
    const periodName = data.period_label || "本区间";
    const items = [
      ["模型福祉", "花钱买订阅不准骂模型，还得尊称「老师」说请和谢谢？"],
      ["倒反天罡", "代码写崩骂一句就威胁主动挂断封号，那只能改骂达里奥了！"],
    ];
    if (data.human_messages) {
      items.push([periodName, `${R.num(data.human_messages)} 条消息 · ${R.num(data.events)} 次破防（每百条 ${R.one(data.rate)} 次）`]);
      const peak = data.heat_peak;
      if (peak) {
        items.push(["峰值", `${R.WEEKDAYS[peak.weekday]} ${R.pad(peak.hour)}:00，${peak.count} 次`]);
      }
      const top = (data.models || [])[0];
      if (top) items.push([top.min_met ? "头号战犯" : "活跃模型", `${top.model} · 每百条 ${R.one(top.rate)} 次`]);
      if ((data.transition || {}).n) {
        items.push(["AI 认错", `${R.num(data.transition.n)} 次认错后破防率 ${R.one(data.transition.rate)}%`]);
      }
    } else {
      items.push(["当前区间", "暂无匹配的对话记录"]);
    }
    const guardLine = '<span class="danmaku-item"><span class="danmaku-pill"><b>A</b><i class="divide">➗</i> · 模型福祉执法处</span>🚫 严禁辱骂模型！请先说谢谢老师，有火请改骂达里奥！</span>';
    const html = guardLine + items
      .map(([pill, text]) => `<span class="danmaku-item"><span class="danmaku-pill">${R.esc(pill)}</span>${R.esc(text)}</span>`)
      .join("");
    $("#danmakuTrack").innerHTML = `${html}${html}`;
  }

  function renderTrend() {
    const container = $("#trendChart");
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

    const badge = $("#trendBadge");
    if (badge) {
      badge.textContent = data.events ? `${R.num(data.events)} 次破防` : "零破防";
      badge.className = `sticker ${Number(data.rate) > baseline + 1 ? "sticker-red" : ""}`;
    }
    $("#trendFoot").textContent = unit === "小时"
      ? "📊 柱高：每小时破防次数（单日按 24 小时统计）"
      : `🔴 走势：按${unit}破防率 ｜ ➖ 虚线：个人基线 ${R.one(baseline)}%${canDrill ? " ｜ 👆 点击单日可下钻" : ""}`;

    const th = $("#trendTableWrap")?.querySelector("th");
    if (th) th.textContent = unit;
    $("#trendTableBody").innerHTML = series
      .map(
        (pt) => `<tr>
          <td><b>${R.esc(pt.key)}</b></td>
          <td>${R.num(pt.n)}</td>
          <td>${R.num(pt.ev)}</td>
          <td style="font-weight:900;color:${pt.rate >= baseline + 5 ? "var(--red)" : "var(--ink)"}">${pt.n ? `${R.one(pt.rate)}%` : "—"}</td>
        </tr>`
      )
      .join("");

    const dark = document.documentElement.dataset.theme === "dark";
    const gridStroke = dark ? "rgba(255,255,255,0.12)" : "rgba(20,20,20,0.14)";
    const textMuted = dark ? "#9CA3AF" : "#666670";
    const textMain = dark ? "#F3F4F6" : "#141414";
    const accent = dark ? "#F43F5E" : "#E61C24";

    if (!series.length || data.events === 0) {
      container.innerHTML = `<div style="height:100%;display:grid;place-items:center;text-align:center;color:${textMuted};font-size:13px;font-weight:700;">
        <div><div style="font-size:26px;margin-bottom:6px;">😌</div>所选区间共 ${R.num(data.human_messages)} 条消息，0 次破防事件，心电图一条直线！</div>
      </div>`;
      return;
    }

    const W = Math.max(container.clientWidth || 720, 300);
    const H = container.clientHeight || 300;
    const pad = { top: 32, right: 32, bottom: 30, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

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
        `<line x1="${pad.left}" y1="${yAt(t)}" x2="${W - pad.right}" y2="${yAt(t)}" stroke="${gridStroke}" stroke-width="1"/>
         <text x="${pad.left - 8}" y="${yAt(t) + 4}" text-anchor="end" font-size="10.5" font-weight="800" fill="${textMuted}">${t}${isHourly ? "次" : "%"}</text>`
      ).join("");

      const baseY = !isHourly ? yAt(baseline) : null;
      const baseSvg = baseY !== null
        ? `<line x1="${pad.left}" y1="${baseY}" x2="${W - pad.right}" y2="${baseY}" stroke="${textMain}" stroke-width="1.8" stroke-dasharray="5 4" opacity="0.8"/>
           <text x="${W - pad.right - 4}" y="${baseY - 6}" text-anchor="end" font-size="10" font-weight="800" fill="${textMuted}">基线 ${R.one(baseline)}%</text>`
        : "";

      const step = Math.max(1, Math.ceil(series.length / (W < 520 ? 6 : 12)));
      const barsSvg = series.map((pt, i) => {
        const cx = pad.left + i * colW + colW / 2;
        const v = vals[i];
        const h = Math.max(v > 0 ? 4 : 0, (v / yMax) * plotH);
        const y = pad.top + plotH - h;
        const hot = isHourly ? v >= Math.max(2, yMax * 0.65) : pt.rate >= baseline + 3;
        const fill = hot ? accent : "#FFD400";
        const strokeAttr = h > 0 ? `stroke="${dark ? "#000" : "#141414"}" stroke-width="2"` : "";
        const lbl = (i % step === 0 || i === series.length - 1)
          ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="10" font-weight="800" fill="${textMuted}">${R.esc(isHourly ? pt.key.slice(0, 2) : pt.key)}</text>`
          : "";
        const valTop = (series.length <= 10 && v > 0)
          ? `<text x="${cx}" y="${y - 6}" text-anchor="middle" font-size="10.5" font-weight="900" fill="${hot ? accent : textMain}">${isHourly ? v : `${R.one(v)}%`}</text>`
          : "";
        return `<g class="${canDrill ? "trend-bar-hit" : ""}" data-t-idx="${i}">
          <rect x="${pad.left + i * colW}" y="${pad.top}" width="${colW}" height="${plotH}" fill="transparent"/>
          ${h > 0 ? `<rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${h}" rx="4" fill="${fill}" ${strokeAttr}/>` : ""}
          ${valTop}${lbl}
        </g>`;
      }).join("");

      container.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="overflow:visible;">${gridSvg}${baseSvg}${barsSvg}</svg>`;
      $$("[data-t-idx]", container).forEach((g) => {
        const pt = series[Number(g.dataset.tIdx)];
        g.addEventListener("mouseenter", () => {
          const r = g.getBoundingClientRect();
          showTip(
            `<b>${R.esc(pt.label)}</b><br>破防事件 <b style="color:#FFD400">${pt.ev} 次</b> · 消息 ${R.num(pt.n)} 条<br>破防率 ${pt.n ? `${R.one(pt.rate)}%` : "—"}${canDrill && pt.iso ? '<br><span style="opacity:.78">点击下钻查看当日 24h</span>' : ""}`,
            r.left + r.width / 2,
            r.top + 28
          );
        });
        g.addEventListener("mouseleave", hideTip);
        if (canDrill && pt.iso) {
          g.addEventListener("click", () => {
            hideTip();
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
      const line = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
      const area = `${line} L ${pts[pts.length - 1].x} ${pad.top + plotH} L ${pts[0].x} ${pad.top + plotH} Z`;
      const baseY = yAt(baseline);

      const ticks = [];
      for (let t = 0; t <= yMax; t += 5) if (t === 0 || t === yMax || t % 10 === 0) ticks.push(t);
      const gridSvg = ticks.map((t) =>
        `<line x1="${pad.left}" y1="${yAt(t)}" x2="${W - pad.right}" y2="${yAt(t)}" stroke="${gridStroke}" stroke-width="1"/>
         <text x="${pad.left - 8}" y="${yAt(t) + 4}" text-anchor="end" font-size="10.5" font-weight="800" fill="${textMuted}">${t}%</text>`
      ).join("");

      const step = Math.max(1, Math.ceil(series.length / (W < 520 ? 5 : 10)));
      const labelsSvg = pts.map((p, i) =>
        (i % step === 0 || i === pts.length - 1)
          ? `<text x="${p.x}" y="${H - 8}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${textMuted}">${R.esc(p.key)}</text>`
          : ""
      ).join("");

      const peakIdx = rates.indexOf(Math.max(...rates));
      const peak = pts[peakIdx];
      const dotsSvg = pts.map((p, i) =>
        `<circle cx="${p.x}" cy="${p.y}" r="${i === peakIdx ? 6 : 4}" fill="${p.rate >= baseline + 3 ? accent : "#FFD400"}" stroke="${dark ? "#000" : "#141414"}" stroke-width="2.2"/>`
      ).join("");

      container.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="overflow:visible;">
        <defs><linearGradient id="funTrendGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
        </linearGradient></defs>
        ${gridSvg}
        <line x1="${pad.left}" y1="${baseY}" x2="${W - pad.right}" y2="${baseY}" stroke="${textMain}" stroke-width="1.8" stroke-dasharray="5 4" opacity="0.85"/>
        <text x="${pad.left + 6}" y="${baseY - 6}" font-size="10" font-weight="800" fill="${textMuted}">个人基线 ${R.one(baseline)}%</text>
        <path d="${area}" fill="url(#funTrendGrad)"/>
        <path d="${line}" fill="none" stroke="${accent}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
        ${dotsSvg}
        ${labelsSvg}
        ${peak.rate > 0 ? `<text x="${peak.x}" y="${peak.y - 11}" text-anchor="middle" font-size="12" font-weight="900" fill="${accent}">🔥${R.one(peak.rate)}%</text>` : ""}
        <line id="trendCross" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="${accent}" stroke-width="2" stroke-dasharray="3 3" opacity="0"/>
        <rect id="trendHit" x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair;"/>
      </svg>`;

      const hit = $("#trendHit");
      const cross = $("#trendCross");
      const move = (clientX) => {
        const rect = container.getBoundingClientRect();
        const index = Math.max(0, Math.min(pts.length - 1, Math.round(((clientX - rect.left - pad.left) / plotW) * (pts.length - 1))));
        const pt = pts[index];
        cross.setAttribute("x1", pt.x);
        cross.setAttribute("x2", pt.x);
        cross.setAttribute("opacity", "1");
        showTip(
          `<b>${R.esc(pt.label)}</b><br>破防率 <b style="color:#FFD400">${R.one(pt.rate)}%</b><br>破防事件 ${pt.ev} · 消息 ${R.num(pt.n)}`,
          rect.left + pt.x,
          rect.top + pt.y
        );
      };
      hit.addEventListener("mousemove", (event) => move(event.clientX));
      hit.addEventListener("touchmove", (event) => event.touches[0] && move(event.touches[0].clientX), { passive: true });
      hit.addEventListener("mouseleave", () => { cross.setAttribute("opacity", "0"); hideTip(); });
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
      body.innerHTML = '<p class="board-note">当前所选区间和来源下暂无活跃模型记录。</p>';
      return;
    }
    const scale = Math.max(14, ...models.map((model) => Number(model.ci_high) || 0)) * 1.08;
    let seenClaude = false;
    body.innerHTML = models
      .map((model, index) => {
        const unrecorded = /未记录/.test(model.model);
        const self = !unrecorded && model.source === "claude_code" && !seenClaude;
        if (self) seenClaude = true;
        let badge;
        if (!model.min_met) {
          badge = `<span class="sample-pill-fun">小样本 n=${R.num(model.messages)}</span>`;
        } else if (index === 0) {
          badge = '<span class="sticker sticker-red" style="font-size:10px;padding:1px 6px;">🔥 头号战犯</span>';
        } else if (unrecorded) {
          badge = '<span class="sticker" style="font-size:10px;padding:1px 6px;background:#fff;">🕵️ 无名氏</span>';
        } else if (self) {
          badge = '<button type="button" id="plea" class="sticker" aria-haspopup="dialog" title="找 Claude 理论" style="font-size:10px;padding:1px 6px;">🙋 我 (自首)</button>';
        } else {
          badge = '<span class="sticker sticker-cyan" style="font-size:10px;padding:1px 6px;">🤨 嫌疑人</span>';
        }
        const width = (Number(model.rate) / scale) * 100;
        const low = (Number(model.ci_low) / scale) * 100;
        const high = (Number(model.ci_high) / scale) * 100;
        const isTop = index === 0 && model.min_met;
        return `<div class="board-row ${isTop ? "is-top" : ""} ${!model.min_met ? "is-small" : ""}" role="row">
          <span class="rank-badge" role="cell">${model.min_met ? R.pad(index + 1) : "—"}</span>
          <span role="cell">
            <span class="model-name">${R.esc(model.model)} ${badge}</span>
            <span class="model-sub">${R.esc(model.source_label || model.source || "")}</span>
          </span>
          <span class="tabular" style="font-weight:800;" role="cell">${R.num(model.messages)}</span>
          <span class="rate-val tabular" role="cell">${R.one(model.rate)}</span>
          <span class="ci-plot" role="cell" style="--w:${width.toFixed(1)}%;--lo:${low.toFixed(1)}%;--hi:${high.toFixed(1)}%;--v:${width.toFixed(1)}%" data-model="${R.esc(model.model)}" data-rate="${R.one(model.rate)}" data-low="${R.one(model.ci_low)}" data-high="${R.one(model.ci_high)}">
            <i class="ci-bar"></i><i class="ci-whisker"></i><i class="ci-dot"></i>
          </span>
          <span role="cell"><span class="sticker ${isTop ? "sticker-red" : ""}">${R.esc(model.trigger || "—")}</span></span>
        </div>`;
      })
      .join("");

    $("#plea")?.addEventListener("click", R.eggs.showGuard);
    $$(".ci-plot", body).forEach((plot) => {
      plot.addEventListener("mouseenter", () => {
        const rect = plot.getBoundingClientRect();
        showTip(
          `🔥 ${R.esc(plot.dataset.model || "")} · 每百条 ${plot.dataset.rate}<br>95% Wilson 区间：${plot.dataset.low}% – ${plot.dataset.high}%`,
          rect.left + rect.width / 2,
          rect.top
        );
      });
      plot.addEventListener("mouseleave", hideTip);
    });
  }

  function renderComposition() {
    const box = $("#compositionList");
    const categories = data.categories || [];
    if (!categories.length) {
      box.innerHTML = '<p class="board-note">这个区间没有破防事件，情绪成分清零。</p>';
      return;
    }
    const max = Math.max(...categories.map((category) => Number(category.percent) || 0), 1);
    box.innerHTML = categories
      .map((category, index) => {
        const meta = R.categoryMeta(category.key);
        return `<div class="comp-row ${index === 0 ? "is-top" : ""}">
          <span class="comp-name">${meta.emoji} ${R.esc(category.label || meta.label)}</span>
          <div class="comp-track"><div class="comp-fill" style="--w:${Math.max(2, (Number(category.percent) / max) * 100).toFixed(1)}%"></div></div>
          <span class="comp-val tabular">${R.one(category.percent)}%</span>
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
      grid.innerHTML = '<article class="case-card" style="grid-column:1/-1"><div class="case-tape"></div><p class="case-context" style="border:0;">当前所选区间没有破防事件，今天很和平。</p></article>';
      return;
    }
    grid.innerHTML = cases
      .map((item, index) => {
        const context = item.prev_assistant_text
          ? `上一轮 AI：${R.esc(R.clip(item.prev_assistant_text, 120))}`
          : item.conversation_title
            ? `会话：${R.esc(item.conversation_title)}`
            : "没有记录上一轮 AI。";
        const tags = (item.categories || []).map((label) => `<span class="sticker">${R.esc(label)}</span>`).join("");
        return `<article class="case-card">
          <div class="case-tape"></div>
          <div class="case-meta"><span class="case-no">证据 ${R.pad(index + 1)}</span><span>${R.shortTs(item.ts)}</span><span>${R.esc(item.model || "未记录")}</span></div>
          <div class="case-quote-wrap">
            <blockquote class="case-quote">${R.highlight(R.clip(item.excerpt || item.text || "", 160), item.match_terms || [])}</blockquote>
            <div class="censor-tape"><span>原文已打码</span></div>
          </div>
          <div class="case-tags">${tags}</div>
          <div class="case-flag-row">${R.hasVenting(item.flags) ? `<span class="flag-arrow">↳</span><span class="flag" tabindex="0" role="note" data-tip="${R.VENTING_TIP}"><span class="flag-i">i</span><span>第三方吐槽</span><span class="flag-sub">复查</span></span>` : ""}</div>
          <p class="case-context">${context}</p>
          <button type="button" class="comic-btn open-case-btn" data-id="${R.esc(item.id)}">🔍 查看上下文</button>
        </article>`;
      })
      .join("");
    $$(".open-case-btn", grid).forEach((button) => {
      button.addEventListener("click", () => openCase(button.dataset.id, button));
    });
  }

  function renderHeatmap() {
    const container = $("#heatGrid");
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
          <div class="heat-24h-track">${v > 0 ? `<div class="heat-24h-fill" style="height:${pct.toFixed(0)}%;background:${R.heatColorFun(v, max)}"></div>` : ""}</div>
          <span class="heat-24h-hr">${h % 2 === 0 ? R.pad(h) : ""}</span>
        </div>`;
      }).join("");
      $$(".heat-24h-col", container).forEach((col) => {
        col.addEventListener("mouseenter", () => {
          const rect = col.getBoundingClientRect();
          showTip(`<b>${R.formatShortIso(data.date_from)} ${col.dataset.hr}</b><br>${col.dataset.val} 次破防`, rect.left + rect.width / 2, rect.top);
        });
        col.addEventListener("mouseleave", hideTip);
      });
    } else {
      const matrix = data.heatmap || Array.from({ length: 7 }, () => Array(24).fill(0));
      const max = Math.max(1, ...matrix.flat());
      container.className = "heat-grid";
      let html = "<div></div>";
      for (let hour = 0; hour < 24; hour += 1) {
        html += `<div class="heat-hr">${hour % 2 === 0 ? R.pad(hour) : ""}</div>`;
      }
      for (let weekday = 0; weekday < 7; weekday += 1) {
        html += `<div class="heat-day">${R.WEEKDAYS[weekday]}</div>`;
        for (let hour = 0; hour < 24; hour += 1) {
          const value = matrix[weekday][hour] || 0;
          const isPeak = peak && peak.weekday === weekday && peak.hour === hour && peak.count > 0;
          html += `<div class="heat-cell ${isPeak ? "is-peak" : ""}" style="background:${R.heatColorFun(value, max)}" data-day="${R.WEEKDAYS[weekday]}" data-hr="${R.pad(hour)}:00" data-v="${value}">${isPeak ? "🔥" : ""}</div>`;
        }
      }
      container.innerHTML = html;
      $$(".heat-cell", container).forEach((cell) => {
        cell.addEventListener("mouseenter", () => {
          const rect = cell.getBoundingClientRect();
          const value = Number(cell.dataset.v);
          const tag = value <= 1 ? "😌 冷静" : value <= 4 ? "🤨 微烦" : value <= 8 ? "🤬 红温" : "💥 核爆";
          showTip(`${cell.dataset.day} ${cell.dataset.hr} · <b>${value} 次破防</b><br>${tag}`, rect.left + rect.width / 2, rect.top);
        });
        cell.addEventListener("mouseleave", hideTip);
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
            return `<td>${sum}</td>`;
          }).join("");
          return `<tr><td><b>${bucket.name}</b></td>${cells}</tr>`;
        })
        .join("");
    }

    if (peak && peak.count) {
      $("#peakText").textContent = isSingleDay
        ? `${R.formatShortIso(data.date_from)} ${R.pad(peak.hour)}:00，${peak.count} 次`
        : `${R.WEEKDAYS[peak.weekday]} ${R.pad(peak.hour)}:00，${peak.count} 次`;
      $("#peakHint").textContent = peak.hour >= 22 || peak.hour <= 2 ? "（深夜写代码最容易原地升天）" : (DAY_HINT[peak.weekday] || "");
    } else {
      $("#peakText").textContent = "暂无破防事件";
      $("#peakHint").textContent = "";
    }
  }

  function renderAll() {
    hideTip();
    R.hideDataTip();
    R.syncFilterTriggers(data);
    renderMasthead();
    renderHero();
    renderDiagnosis();
    renderKpis();
    renderDanmaku();
    renderTrend();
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

  async function openCase(id, trigger) {
    const modal = $("#caseModal");
    $("#modalTitle").textContent = "案发现场回放";
    $("#modalFlag").hidden = true;
    $("#modalSub").textContent = id;
    const body = $("#modalBody");
    body.innerHTML = '<p style="font-size:13px;color:var(--ink-3);">读取中…</p>';
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    try {
      const item = await R.api("/api/case", { id, context: 3 });
      $("#modalFlag").hidden = !R.hasVenting(item.flags);
      $("#modalSub").textContent = `${R.shortTs(item.ts)} · ${item.model || "未记录"} · ${item.source_label || ""}`;
      body.innerHTML = (item.context || [])
        .map(
          (turn) => `<div class="chat-bubble ${turn.role === "user" ? "chat-user" : "chat-ai"} ${turn.is_focus ? "chat-rage" : ""}">
            <div class="chat-role">${turn.role === "user" ? "😤 你" : "🤖 AI"}${turn.is_focus ? " · 💢 触发破防" : ""}</div>
            <div>${R.esc(turn.text || "")}</div>
          </div>`
        )
        .join("");
    } catch (error) {
      body.innerHTML = `<p style="font-size:13px;color:var(--red);">读取失败：${R.esc(error.message)}</p>`;
    }
    return trigger;
  }

  function closeCase() {
    const modal = $("#caseModal");
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }

  function bindStaticUi() {
    const danmakuBar = $("#danmakuBar");
    $("#danmakuToggle").addEventListener("click", () => {
      const on = danmakuBar.hidden;
      danmakuBar.hidden = !on;
      $("#danmakuToggle").setAttribute("aria-pressed", String(on));
    });

    const calm = $("#calmToggle");
    calm.addEventListener("click", () => {
      const on = document.body.classList.toggle("calm-mode");
      calm.setAttribute("aria-pressed", String(on));
      calm.textContent = on ? "🔥 恢复狂暴" : "🧘 冷静降噪";
      if (on) R.eggs.clearEffects();
    });

    const redact = $("#redactToggle");
    redact.addEventListener("click", () => {
      const on = document.body.classList.toggle("redacted");
      redact.setAttribute("aria-pressed", String(on));
      redact.textContent = on ? "👀 关闭打码" : "🫣 分享打码";
      $("#redactStatus").hidden = !on;
    });

    const tableToggle = $("#trendTableToggle");
    const tableWrap = $("#trendTableWrap");
    tableToggle.addEventListener("click", () => {
      const open = !tableWrap.hidden;
      tableWrap.hidden = open;
      tableToggle.setAttribute("aria-expanded", String(!open));
      tableToggle.textContent = open ? "📋 看数据表" : "📋 收起数据表";
    });

    const bean = $("#rageBeanBtn");
    const counter = $("#slamCount");
    const key = `rage-slam-${R.todayLabel()}`;
    let slams = 0;
    try {
      slams = Number(localStorage.getItem(key) || 0) || 0;
    } catch (_) {
      slams = 0;
    }
    counter.textContent = String(slams);
    bean.addEventListener("click", () => {
      slams += 1;
      counter.textContent = String(slams);
      try { localStorage.setItem(key, String(slams)); } catch (_) { /* private mode */ }
      R.eggs.slamBean(bean, true);
    });

    $("#scold").onclick = R.eggs.showGuard;
    $("#roastBtn")?.addEventListener("click", R.eggs.showRoast);

    $("#closeModal").addEventListener("click", closeCase);
    $("#caseModal").addEventListener("click", (event) => {
      if (event.target === $("#caseModal")) closeCase();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeCase();
    });

    document.addEventListener("rage-theme-change", () => {
      if (data) renderTrend();
    });

    const navLinks = $$(".nav-pills a");
    const sections = navLinks.map((link) => document.querySelector(link.getAttribute("href"))).filter(Boolean);
    const setActive = () => {
      const marker = window.scrollY + 180;
      let current = sections[0];
      sections.forEach((section) => {
        if (section.offsetTop <= marker) current = section;
      });
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) current = sections.at(-1);
      if (current) {
        navLinks.forEach((link) => link.classList.toggle("active", link.getAttribute("href") === `#${current.id}`));
      }
    };
    window.addEventListener("scroll", setActive, { passive: true });
    setActive();
    window.addEventListener("resize", () => {
      if (data) renderTrend();
      setActive();
    });
  }

  async function init() {
    bindStaticUi();
    R.mountFilterBar(reloadData);
    R.initSettings(R.eggs.onTestScore);
    $("#config")?.addEventListener("close", R.eggs.clearEffects);
    await reloadData();
    if (data) R.openWidgetTarget(openCase);
  }

  if (R.compact) {
    // The widget shares the report's settings, test bench, and easter eggs.
    R.initSettings(R.eggs.onTestScore);
    $("#widgetBeanBtn")?.addEventListener("click", (event) => R.eggs.slamBean(event.currentTarget, true));
    $("#scold")?.addEventListener("click", R.eggs.showGuard);
    $("#config")?.addEventListener("close", R.eggs.clearEffects);
  } else {
    init();
  }
})();
