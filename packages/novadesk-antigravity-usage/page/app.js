(() => {
  const params = new URLSearchParams(location.search);
  const apiKey = document.querySelector('meta[name="ag-usage-key"]')?.getAttribute("content") || "";

  function apiHeaders(extra = {}) {
    const headers = { ...extra };
    if (apiKey) headers["X-Plugin-Key"] = apiKey;
    return headers;
  }
  const initialLang = (params.get("lang") || navigator.language || "zh").toLowerCase().startsWith("zh")
    ? "zh"
    : "en";
  const initialTheme = params.get("theme") === "light"
    ? "light"
    : params.get("theme") === "dark"
      ? "dark"
      : window.matchMedia?.("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";

  const I18N = {
    zh: {
      title: "Antigravity 用量监控",
      syncQuota: "同步官方额度",
      syncing: "同步中…",
      quotaHeading: "官方配额与安全线",
      kpiSpendTitle: "API 等效消耗",
      kpiCacheTitle: "缓存命中与省费",
      kpiSpeedTitle: "估算输出速度",
      agentsHeading: "运行中 Agent 监控",
      trendHeading: "14 天消耗趋势",
      modelsHeading: "按模型消耗拆分",
      today: "今日",
      week: "本周",
      month: "本月",
      fiveHour: "5 小时",
      allTime: "累计",
      cost: "费用",
      tokens: "Tokens",
      overPace: "超速",
      settling: "预热期",
      resetDone: "窗口已重置",
      safeLine: (p) => `安全线 ${p}%`,
      remaining: (p) => `剩 ${p}%`,
      resetsIn: (s) => `${s} 后重置`,
      updatedAgo: (s) => `更新于 ${s}`,
      stale: "已过期",
      sourceCli: "agy CLI 官方快照",
      sourceBridge: "statusLine 实时快照",
      noQuotaTitle: "尚未获取到官方配额快照",
      noQuotaDesc: "点击右上角「同步官方额度」将通过本机 agy CLI 拉取 5h / 每周配额（零 Token 消耗、不抓包）。",
      cliMissing: "未检测到本机 agy CLI（agy-real / agy），仅展示本地 transcript 用量统计。",
      projectedFull: "本周满额预计等效消耗",
      priorHint: "（含历史周期校准）",
      requests: (n) => `${n} 次响应`,
      saved: (v) => `省 ${v}`,
      cacheRead: "缓存命中",
      newInput: "新增输入",
      output: "输出",
      liveNow: "刚刚活跃",
      idle: "空闲",
      speedSub: (r5, r1, cnt, model) =>
        cnt > 0
          ? `近 1h ${cnt} 次采样${r5 && r1 ? ` · 1h 均速 ${r1} tok/s` : ""}${model ? ` · ${model}` : ""}`
          : "近 1 小时暂无新的输出速度样本",
      noAgents: "当前没有运行中的 Antigravity Desktop / CLI 任务",
      processSummary: (d, c) => `Desktop: ${d ? "运行中" : "未运行"} · CLI: ${c ? "运行中" : "未运行"}`,
      subagents: (n) => `+${n} 子 Agent`,
      noModels: "当前时间窗口内暂无模型调用记录",
      unpricedNote: (ms) => `含未收录定价模型：${ms.join(", ")}`,
      periodDay: (c, t, r) => `第 ${c}/${t} 天 · 剩 ${r} 天`,
      footer: "官方配额来自本机 agy CLI，消耗统计基于 Desktop + CLI 本地 transcript.jsonl 增量解析，零抓包、零凭据读取。",
      settingsTitle: "监控设置",
      lblCurrency: "显示币种",
      lblRate: "USD → CNY 汇率",
      lblBillingDay: "月账单起始日（0 = 滚动 30 天）",
      lblRefreshSec: "官方额度自动同步间隔（秒）",
      lblAutoSync: "自动在后台同步官方额度",
      cancel: "取消",
      save: "保存设置",
      bridgeTitle: "CLI statusLine 桥接（可选）",
      bridgeDesc: "安全链式包装 ~/.gemini/antigravity-cli/settings.json，实时捕获当前会话上下文占比与订阅档位（安装前自动备份）。",
      bridgeInstalled: "已安装",
      bridgeChained: "已链式安装",
      bridgeNotInstalled: "未安装",
      bridgeInstallBtn: "一键安全安装",
      bridgeUninstallBtn: "还原并卸载",
      contextLabel: (p) => `当前上下文 ${Math.round(p)}%`,
      conversationsTag: (d, c, total) => `${total} 会话 (Desktop ${d} · CLI ${c})`,
      dayHover: (day, cost, tok, hit, req) =>
        `${day} · ${cost} · ${tok} tokens · 缓存 ${hit}% · ${req} 次`,
      trendTotal: (cost, tok) => `14 天合计 ${cost} · ${tok} tokens`,
    },
    en: {
      title: "Antigravity Usage Monitor",
      syncQuota: "Sync Official Quota",
      syncing: "Syncing…",
      quotaHeading: "Official Quotas & Safe Pace Line",
      kpiSpendTitle: "API-Equivalent Spend",
      kpiCacheTitle: "Cache Hit & Savings",
      kpiSpeedTitle: "Est. Output Speed",
      agentsHeading: "Running Agents",
      trendHeading: "14-Day Usage Trend",
      modelsHeading: "Usage by Model",
      today: "Today",
      week: "Week",
      month: "Month",
      fiveHour: "5-Hour",
      allTime: "All Time",
      cost: "Cost",
      tokens: "Tokens",
      overPace: "Over Pace",
      settling: "Settling",
      resetDone: "Window Reset",
      safeLine: (p) => `Safe ${p}%`,
      remaining: (p) => `${p}% left`,
      resetsIn: (s) => `Resets in ${s}`,
      updatedAgo: (s) => `Updated ${s}`,
      stale: "Stale",
      sourceCli: "agy CLI snapshot",
      sourceBridge: "statusLine live snapshot",
      noQuotaTitle: "No Official Quota Snapshot Yet",
      noQuotaDesc: "Click 'Sync Official Quota' to fetch 5-hour & weekly buckets via local agy CLI (zero tokens spent, no packet capture).",
      cliMissing: "Local agy CLI (agy-real / agy) not found. Showing local transcript analytics only.",
      projectedFull: "Projected full-week equivalent spend",
      priorHint: " (calibrated with prior cycle)",
      requests: (n) => `${n} replies`,
      saved: (v) => `Saved ${v}`,
      cacheRead: "Cache Hit",
      newInput: "New Input",
      output: "Output",
      liveNow: "Active",
      idle: "Idle",
      speedSub: (r5, r1, cnt, model) =>
        cnt > 0
          ? `${cnt} samples in 1h${r5 && r1 ? ` · 1h avg ${r1} tok/s` : ""}${model ? ` · ${model}` : ""}`
          : "No output speed samples in the past hour",
      noAgents: "No active Antigravity Desktop / CLI tasks right now",
      processSummary: (d, c) => `Desktop: ${d ? "Running" : "Idle"} · CLI: ${c ? "Running" : "Idle"}`,
      subagents: (n) => `+${n} subagents`,
      noModels: "No model calls recorded in this window",
      unpricedNote: (ms) => `Unpriced models: ${ms.join(", ")}`,
      periodDay: (c, t, r) => `Day ${c}/${t} · ${r}d left`,
      footer: "Official quotas from local agy CLI; spend computed incrementally from Desktop + CLI transcript.jsonl. Zero packet capture.",
      settingsTitle: "Monitor Settings",
      lblCurrency: "Currency",
      lblRate: "USD → CNY Rate",
      lblBillingDay: "Monthly Billing Day (0 = rolling 30d)",
      lblRefreshSec: "Auto Quota Sync Interval (sec)",
      lblAutoSync: "Auto-sync official quota in background",
      cancel: "Cancel",
      save: "Save",
      bridgeTitle: "CLI statusLine Bridge (Optional)",
      bridgeDesc: "Safely chains ~/.gemini/antigravity-cli/settings.json to capture live context window & plan tier (backs up automatically).",
      bridgeInstalled: "Installed",
      bridgeChained: "Chained",
      bridgeNotInstalled: "Not Installed",
      bridgeInstallBtn: "Install Bridge",
      bridgeUninstallBtn: "Uninstall & Restore",
      contextLabel: (p) => `Context ${Math.round(p)}%`,
      conversationsTag: (d, c, total) => `${total} convs (Desktop ${d} · CLI ${c})`,
      dayHover: (day, cost, tok, hit, req) =>
        `${day} · ${cost} · ${tok} tokens · Cache ${hit}% · ${req} reqs`,
      trendTotal: (cost, tok) => `14d total ${cost} · ${tok} tokens`,
    },
  };

  const state = {
    lang: initialLang,
    theme: initialTheme,
    usageWindow: "week",
    trendMetric: "cost",
    data: null,
    syncing: false,
    hoveredDayKey: null,
  };

  const $ = (id) => document.getElementById(id);
  const t = () => I18N[state.lang] || I18N.zh;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    $("themeBtn").textContent = state.theme === "dark" ? "☀" : "☾";
  }

  function formatTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
    if (v >= 10_000) return `${(v / 1_000).toFixed(1)}K`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
    return String(Math.round(v));
  }

  function formatMoney(usd, prefs) {
    const v = Number(usd) || 0;
    const isCny = prefs?.currency === "CNY";
    const amount = isCny ? v * (prefs?.usdToCnyRate || 7.25) : v;
    const sym = isCny ? "¥" : "$";
    if (amount >= 100) return `${sym}${amount.toFixed(1)}`;
    if (amount >= 1) return `${sym}${amount.toFixed(2)}`;
    if (amount >= 0.01) return `${sym}${amount.toFixed(2)}`;
    if (amount > 0) return `${sym}${amount.toFixed(3)}`;
    return `${sym}0.00`;
  }

  function formatDuration(sec) {
    if (sec == null || !Number.isFinite(sec)) return "";
    const s = Math.max(0, Math.round(sec));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (state.lang === "zh") {
      if (d > 0) return `${d} 天 ${h} 小时`;
      if (h > 0) return `${h} 小时 ${m} 分`;
      return `${Math.max(1, m)} 分钟`;
    }
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${Math.max(1, m)}m`;
  }

  function formatRelativeAge(sec) {
    if (sec == null || !Number.isFinite(sec)) return "";
    const s = Math.max(0, Math.round(sec));
    if (state.lang === "zh") {
      if (s < 10) return "刚刚";
      if (s < 60) return `${s} 秒前`;
      if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
      return `${Math.floor(s / 3600)} 小时前`;
    }
    if (s < 10) return "just now";
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    return `${Math.floor(s / 3600)}h ago`;
  }

  function formatResetClock(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${month}/${day} ${hh}:${mm}`;
  }

  function levelColor(fraction, overPace) {
    if (overPace || fraction >= 0.9) return "#E5584F";
    if (fraction >= 0.75) return "#E57A4B";
    if (fraction >= 0.55) return "#E3A24B";
    if (fraction >= 0.35) return "#9EC95A";
    return "#5EC27B";
  }

  function applyStaticLabels() {
    const w = t();
    document.documentElement.lang = state.lang;
    document.title = w.title;
    $("titleText").textContent = w.title;
    $("langBtn").textContent = state.lang === "zh" ? "EN" : "中";
    $("quotaHeading").textContent = w.quotaHeading;
    $("kpiSpendTitle").textContent = w.kpiSpendTitle;
    $("kpiCacheTitle").textContent = w.kpiCacheTitle;
    $("kpiSpeedTitle").textContent = w.kpiSpeedTitle;
    $("agentsHeading").textContent = w.agentsHeading;
    $("trendHeading").textContent = w.trendHeading;
    $("modelsHeading").textContent = w.modelsHeading;
    $("footerNote").textContent = w.footer;
    $("settingsTitle").textContent = w.settingsTitle;
    $("lblCurrency").textContent = w.lblCurrency;
    $("lblRate").textContent = w.lblRate;
    $("lblBillingDay").textContent = w.lblBillingDay;
    $("lblRefreshSec").textContent = w.lblRefreshSec;
    $("lblAutoSync").textContent = w.lblAutoSync;
    $("cancelSettingsBtn").textContent = w.cancel;
    $("saveSettingsBtn").textContent = w.save;
    $("bridgeTitle").textContent = w.bridgeTitle;
    $("bridgeDesc").textContent = w.bridgeDesc;

    document.querySelectorAll("#windowTabs .seg-btn").forEach((btn) => {
      const key = btn.dataset.window;
      btn.textContent = w[key] || key;
      btn.classList.toggle("active", key === state.usageWindow);
    });
    document.querySelectorAll("#trendMetricTabs .seg-btn").forEach((btn) => {
      const key = btn.dataset.metric;
      btn.textContent = w[key] || key;
      btn.classList.toggle("active", key === state.trendMetric);
    });

    const syncBtn = $("syncBtn");
    syncBtn.classList.toggle("is-syncing", state.syncing);
    syncBtn.disabled = state.syncing;
    $("syncBtnLabel").textContent = state.syncing ? w.syncing : w.syncQuota;
  }

  function renderBanner(data) {
    const banner = $("alertBanner");
    const w = t();
    const syncErr = state.lang === "zh" ? data.syncState?.lastError : data.syncState?.lastErrorEn || data.syncState?.lastError;
    if (!data.cliBinaryFound) {
      banner.className = "banner warn";
      banner.textContent = w.cliMissing;
      return;
    }
    if (syncErr) {
      banner.className = data.syncState?.lastErrorCode === "auth_required" ? "banner error" : "banner warn";
      banner.textContent = syncErr;
      return;
    }
    banner.className = "banner hidden";
    banner.textContent = "";
  }

  function renderHeader(data) {
    const w = t();
    const { official, local, prefs } = data;
    $("currencyBtn").textContent = prefs.currency === "CNY" ? "CNY ¥" : "USD $";

    const planBadge = $("planBadge");
    if (official.planTier) {
      planBadge.textContent = official.planTier;
      planBadge.classList.remove("hidden");
    } else {
      planBadge.classList.add("hidden");
    }

    const srcBadge = $("sourceBadge");
    const sc = local.sourceCounts || { desktop: 0, cli: 0 };
    srcBadge.textContent = w.conversationsTag(sc.desktop || 0, sc.cli || 0, local.conversationCount || 0);
    srcBadge.classList.remove("hidden");

    const parts = [];
    if (official.email) parts.push(official.email);
    if (official.hasSnapshot) {
      parts.push(official.source === "statusline-bridge" ? w.sourceBridge : w.sourceCli);
    }
    if (official.activeModelName) parts.push(official.activeModelName);
    $("accountMeta").textContent = parts.join(" · ") || w.footer;
  }

  function renderQuotas(data) {
    const w = t();
    const { official, weeklyCapacityEstimate, prefs } = data;
    const updatedEl = $("quotaUpdated");
    if (official.hasSnapshot) {
      const ageStr = formatRelativeAge(official.staleAgeSeconds);
      updatedEl.textContent = `${w.updatedAgo(ageStr)}${official.isStale ? ` (${w.stale})` : ""}`;
    } else {
      updatedEl.textContent = "";
    }

    const ctxPill = $("contextPill");
    const ctxPct = official.contextWindow?.used_percentage;
    if (typeof ctxPct === "number" && Number.isFinite(ctxPct)) {
      ctxPill.textContent = w.contextLabel(ctxPct);
      ctxPill.classList.remove("hidden");
    } else {
      ctxPill.classList.add("hidden");
    }

    const container = $("quotaBody");
    if (!official.hasSnapshot || !official.buckets?.length) {
      container.innerHTML = `
        <div class="empty-state">
          <strong>${escapeHtml(w.noQuotaTitle)}</strong>
          <span>${escapeHtml(w.noQuotaDesc)}</span>
        </div>
      `;
    } else {
      container.innerHTML = official.buckets
        .map((b) => {
          const title = state.lang === "zh" ? b.displayName : b.displayNameEn;
          const color = levelColor(b.usedFraction, b.isOverPace);
          const badges = [];
          if (b.isOverPace) {
            badges.push(`<span class="badge badge-red">${escapeHtml(w.overPace)}</span>`);
          } else if (b.isPaceSettling) {
            badges.push(`<span class="badge badge-muted">${escapeHtml(w.settling)}</span>`);
          }
          if (b.isResetElapsed) {
            badges.push(`<span class="badge badge-green">${escapeHtml(w.resetDone)}</span>`);
          }

          const tickHtml =
            b.safeLineFraction != null
              ? `<div class="safe-tick" style="left:${(b.safeLineFraction * 100).toFixed(1)}%" title="${escapeHtml(w.safeLine(b.safeLinePercentageInt))}"></div>`
              : "";

          const leftMeta = [
            w.remaining(b.remainingPercentageInt),
            b.safeLinePercentageInt != null ? w.safeLine(b.safeLinePercentageInt) : null,
          ]
            .filter(Boolean)
            .join(" · ");

          const rightMeta = b.resetTime
            ? b.isResetElapsed
              ? w.resetDone
              : `${w.resetsIn(formatDuration(b.remainingSecondsUntilReset))} (${formatResetClock(b.resetTime)})`
            : "";

          const noteHtml = b.modelsNote
            ? `<div class="quota-models-note" title="${escapeHtml(b.modelsNote)}">${escapeHtml(b.modelsNote)}</div>`
            : "";

          return `
            <div class="quota-item ${b.isOverPace ? "over-pace" : ""}">
              <div class="quota-top">
                <div class="quota-name">
                  <span>${escapeHtml(title)}</span>
                  ${badges.join("")}
                </div>
                <div class="quota-pct" style="color:${color}">${b.usedPercentageInt}%</div>
              </div>
              <div class="quota-track-wrap">
                <div class="quota-fill" style="width:${Math.min(100, b.usedFraction * 100).toFixed(1)}%;background:${color}"></div>
                ${tickHtml}
              </div>
              <div class="quota-meta-row">
                <span>${escapeHtml(leftMeta)}</span>
                <span>${escapeHtml(rightMeta)}</span>
              </div>
              ${noteHtml}
            </div>
          `;
        })
        .join("");
    }

    const capEl = $("capacityFooter");
    if (weeklyCapacityEstimate && weeklyCapacityEstimate.fullCostUSD > 0) {
      const hint = weeklyCapacityEstimate.isBlendedWithPrior || weeklyCapacityEstimate.usedPriorOnly ? w.priorHint : "";
      capEl.innerHTML = `
        <span>${escapeHtml(w.projectedFull)}${escapeHtml(hint)}</span>
        <span><strong>${escapeHtml(formatMoney(weeklyCapacityEstimate.fullCostUSD, prefs))}</strong> · ~${escapeHtml(formatTokens(weeklyCapacityEstimate.fullTokens))} tokens</span>
      `;
      capEl.classList.remove("hidden");
    } else {
      capEl.classList.add("hidden");
    }
  }

  function renderKPIs(data) {
    const w = t();
    const { local, prefs } = data;
    const summary = local[state.usageWindow] || local.week;

    $("kpiSpendValue").textContent = formatMoney(summary.estimatedCostUSD, prefs);

    const periodBadge = $("kpiPeriodTag");
    const period =
      state.usageWindow === "week"
        ? local.weekPeriod
        : state.usageWindow === "month"
          ? local.monthPeriod
          : null;
    if (period) {
      periodBadge.textContent = w.periodDay(period.currentDay, period.totalDays, period.remainingDays);
      periodBadge.classList.remove("hidden");
    } else {
      periodBadge.classList.add("hidden");
    }

    const unpriced = summary.unpricedModels?.length
      ? ` · ${w.unpricedNote(summary.unpricedModels.slice(0, 2))}`
      : "";
    $("kpiSpendSub").textContent = `${formatTokens(summary.totalTokens)} tokens · ${w.requests(summary.requestCount)}${unpriced}`;

    $("kpiQuickWindows").innerHTML = [
      { label: w.fiveHour, val: formatMoney(local.fiveHour.estimatedCostUSD, prefs) },
      { label: w.today, val: formatMoney(local.today.estimatedCostUSD, prefs) },
      { label: w.allTime, val: formatMoney(local.allTime.estimatedCostUSD, prefs) },
    ]
      .map(
        (item) => `
        <div class="mini-stat">
          <div class="mini-stat-label">${escapeHtml(item.label)}</div>
          <div class="mini-stat-val">${escapeHtml(item.val)}</div>
        </div>
      `,
      )
      .join("");

    // Cache & Tokens card
    $("kpiReqCount").textContent = w.requests(summary.requestCount);
    $("kpiCacheRate").textContent = `${Math.round((summary.cacheHitRate || 0) * 100)}%`;

    const savedEl = $("kpiCacheSaved");
    if (summary.cacheSavingsUSD > 0) {
      savedEl.textContent = w.saved(formatMoney(summary.cacheSavingsUSD, prefs));
      savedEl.classList.remove("hidden");
    } else {
      savedEl.classList.add("hidden");
    }

    const totalTok = Math.max(1, summary.totalTokens);
    const cachePct = (summary.cacheReadTokens / totalTok) * 100;
    const inputPct = (summary.uncachedInputTokens / totalTok) * 100;
    const outputPct = (summary.outputTokens / totalTok) * 100;
    $("tokenBreakdownBar").innerHTML = `
      <div class="stacked-seg seg-cache" style="width:${cachePct.toFixed(1)}%"></div>
      <div class="stacked-seg seg-input" style="width:${inputPct.toFixed(1)}%"></div>
      <div class="stacked-seg seg-output" style="width:${outputPct.toFixed(1)}%"></div>
    `;
    $("tokenLegend").innerHTML = `
      <span class="legend-item"><i class="legend-dot seg-cache"></i>${escapeHtml(w.cacheRead)} ${escapeHtml(formatTokens(summary.cacheReadTokens))}</span>
      <span class="legend-item"><i class="legend-dot seg-input"></i>${escapeHtml(w.newInput)} ${escapeHtml(formatTokens(summary.uncachedInputTokens))}</span>
      <span class="legend-item"><i class="legend-dot seg-output"></i>${escapeHtml(w.output)} ${escapeHtml(formatTokens(summary.outputTokens))}</span>
    `;

    // Output speed card
    const sp = local.outputSpeed || {};
    $("speedStatusPill").innerHTML = `
      <span class="dot ${sp.isRecentlyActive ? "live" : ""}"></span>
      <span>${escapeHtml(sp.isRecentlyActive ? w.liveNow : w.idle)}</span>
    `;
    $("kpiSpeedValue").textContent = sp.displayTokPerSec != null ? sp.displayTokPerSec.toFixed(1) : "--";
    $("kpiSpeedSub").textContent = w.speedSub(
      sp.recent5mTokPerSec,
      sp.recent1hTokPerSec,
      sp.recent1hReplyCount || 0,
      sp.latestModelName,
    );
    renderSparkline(sp.sparkline || []);
  }

  function renderSparkline(points) {
    const box = $("speedSparkline");
    if (!points.length) {
      box.innerHTML = `<span class="meta-text">—</span>`;
      return;
    }
    const max = Math.max(...points, 1);
    const min = Math.min(...points, 0);
    const span = Math.max(1, max - min);
    const w = 240;
    const h = 38;
    const coords = points.map((v, idx) => {
      const x = points.length === 1 ? w / 2 : (idx / (points.length - 1)) * w;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return [x, y];
    });
    const linePath = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${coords[coords.length - 1][0].toFixed(1)},${h} L${coords[0][0].toFixed(1)},${h} Z`;
    const last = coords[coords.length - 1];

    box.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="sp-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#4F8CFF" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="#4F8CFF" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#sp-fill)"/>
        <path d="${linePath}" fill="none" stroke="#4F8CFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" fill="#4F8CFF"/>
      </svg>
    `;
  }

  function renderAgents(data) {
    const w = t();
    const ra = data.runningAgents || { allAgents: [], totalCount: 0, desktopAlive: false, cliAlive: false };
    const badge = $("agentsCountBadge");
    badge.textContent = String(ra.totalCount || 0);
    badge.className = ra.totalCount > 0 ? "badge badge-green" : "badge badge-muted";
    $("agentsProcessMeta").textContent = w.processSummary(ra.desktopAlive, ra.cliAlive);

    const body = $("agentsBody");
    if (!ra.allAgents?.length) {
      body.innerHTML = `<div class="empty-state">${escapeHtml(w.noAgents)}</div>`;
      return;
    }

    body.innerHTML = ra.allAgents
      .map((ag) => {
        const subBadge =
          ag.subagentCount > 0
            ? `<span class="badge badge-accent">${escapeHtml(w.subagents(ag.subagentCount))}</span>`
            : "";
        const age = ag.lastModifiedMs ? formatRelativeAge((Date.now() - ag.lastModifiedMs) / 1000) : "";
        return `
          <div class="agent-chip">
            <div class="agent-chip-top">
              <div class="agent-title" title="${escapeHtml(ag.title)}">${escapeHtml(ag.title)}</div>
              <span class="badge ${ag.source === "cli" ? "badge-accent" : "badge-muted"}">${ag.source.toUpperCase()}</span>
            </div>
            <div class="agent-meta">
              <span>${escapeHtml(ag.id.slice(0, 8))} · ${escapeHtml(age)}</span>
              ${subBadge}
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderTrend(data) {
    const w = t();
    const { local, prefs } = data;
    const days = local.dailyTrend || [];
    const totalCost = days.reduce((s, d) => s + (d.estimatedCostUSD || 0), 0);
    const totalTok = days.reduce((s, d) => s + (d.totalTokens || 0), 0);
    $("trendSummary").textContent = w.trendTotal(formatMoney(totalCost, prefs), formatTokens(totalTok));

    const values = days.map((d) => (state.trendMetric === "cost" ? d.estimatedCostUSD : d.totalTokens));
    const maxVal = Math.max(...values, 1e-9);
    const chart = $("trendChart");
    const tooltip = $("trendTooltip");

    chart.innerHTML = days
      .map((d, idx) => {
        const val = values[idx];
        const pct = maxVal > 0 ? Math.max(val > 0 ? 4 : 1.5, (val / maxVal) * 100) : 1.5;
        const isToday = idx === days.length - 1;
        const showLabel = idx === 0 || idx === days.length - 1 || idx % 2 === 1;
        const labelText = d.dayKey.slice(5);
        return `
          <div class="trend-col ${isToday ? "is-today" : ""}" data-day="${escapeHtml(d.dayKey)}">
            <div class="trend-bar-wrap">
              <div class="trend-bar" style="height:${pct.toFixed(1)}%"></div>
            </div>
            <span class="trend-label">${showLabel ? escapeHtml(labelText) : ""}</span>
          </div>
        `;
      })
      .join("");

    const showDayInfo = (dayKey) => {
      const d = days.find((x) => x.dayKey === dayKey) || days[days.length - 1];
      if (!d) {
        tooltip.classList.add("hidden");
        return;
      }
      tooltip.textContent = w.dayHover(
        d.dayKey,
        formatMoney(d.estimatedCostUSD, prefs),
        formatTokens(d.totalTokens),
        Math.round((d.cacheHitRate || 0) * 100),
        d.requestCount || 0,
      );
      tooltip.classList.remove("hidden");
    };

    chart.querySelectorAll(".trend-col").forEach((col) => {
      col.addEventListener("mouseenter", () => {
        state.hoveredDayKey = col.dataset.day;
        showDayInfo(col.dataset.day);
      });
    });

    showDayInfo(state.hoveredDayKey || (days[days.length - 1]?.dayKey ?? ""));
  }

  function renderModels(data) {
    const w = t();
    const { local, prefs } = data;
    const list =
      state.usageWindow === "today"
        ? local.todayByModel
        : state.usageWindow === "month"
          ? local.monthByModel
          : local.byModel;
    $("modelsWindowBadge").textContent = w[state.usageWindow] || state.usageWindow;

    const container = $("modelsList");
    if (!list?.length) {
      $("modelsTotalSub").textContent = "";
      container.innerHTML = `<div class="empty-state">${escapeHtml(w.noModels)}</div>`;
      return;
    }

    const totalCost = list.reduce((s, m) => s + (m.estimatedCostUSD || 0), 0);
    const totalTokens = list.reduce((s, m) => s + (m.totalTokens || 0), 0);
    $("modelsTotalSub").textContent = `${list.length} models`;

    container.innerHTML = list
      .slice(0, 10)
      .map((m) => {
        const ratio =
          totalCost > 0 && m.estimatedCostUSD != null
            ? (m.estimatedCostUSD / totalCost) * 100
            : totalTokens > 0
              ? (m.totalTokens / totalTokens) * 100
              : 0;
        const costText = m.estimatedCostUSD != null ? formatMoney(m.estimatedCostUSD, prefs) : "—";
        const hitPct = Math.round((m.cacheHitRate || 0) * 100);
        return `
          <div class="model-row">
            <div class="model-row-top">
              <span class="model-name" title="${escapeHtml(m.model)}">${escapeHtml(m.displayName)}</span>
              <span class="model-cost">${escapeHtml(costText)}</span>
            </div>
            <div class="model-bar-track">
              <div class="model-bar-fill ${m.family === "3p" ? "family-3p" : ""}" style="width:${Math.max(2, ratio).toFixed(1)}%"></div>
            </div>
            <div class="model-sub">
              <span>${escapeHtml(formatTokens(m.totalTokens))} tok · ${escapeHtml(w.requests(m.requestCount))}</span>
              <span>${escapeHtml(w.cacheRead)} ${hitPct}%</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderBridgeState(bridge) {
    const w = t();
    const badge = $("bridgeStatusBadge");
    const btn = $("bridgeToggleBtn");
    if (bridge?.installed) {
      badge.textContent = bridge.state === "installed_chained" ? w.bridgeChained : w.bridgeInstalled;
      badge.className = "badge badge-green";
      btn.textContent = w.bridgeUninstallBtn;
      btn.dataset.action = "uninstall";
    } else {
      badge.textContent = w.bridgeNotInstalled;
      badge.className = "badge badge-muted";
      btn.textContent = w.bridgeInstallBtn;
      btn.dataset.action = "install";
    }
  }

  function renderAll() {
    applyTheme();
    applyStaticLabels();
    if (!state.data) return;
    renderBanner(state.data);
    renderHeader(state.data);
    renderQuotas(state.data);
    renderKPIs(state.data);
    renderAgents(state.data);
    renderTrend(state.data);
    renderModels(state.data);
    renderBridgeState(state.data.bridge);
  }

  async function fetchDashboard(force = false) {
    try {
      const res = await fetch(`api/dashboard${force ? "?force=1" : ""}`, {
        cache: "no-store",
        headers: apiHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!state.data && data.prefs?.usageWindow) {
        state.usageWindow = data.prefs.usageWindow;
      }
      state.data = data;
      state.syncing = Boolean(data.syncState?.syncing);
      renderAll();
    } catch (err) {
      const banner = $("alertBanner");
      banner.className = "banner error";
      banner.textContent = `Load error: ${err?.message || err}`;
    }
  }

  async function syncOfficialQuota() {
    if (state.syncing) return;
    state.syncing = true;
    applyStaticLabels();
    try {
      const res = await fetch("api/sync-quota", {
        method: "POST",
        headers: apiHeaders(),
      });
      const body = await res.json();
      if (body?.dashboard) {
        state.data = body.dashboard;
      }
    } catch (err) {
      const banner = $("alertBanner");
      banner.className = "banner error";
      banner.textContent = `Sync error: ${err?.message || err}`;
    } finally {
      state.syncing = false;
      renderAll();
    }
  }

  async function savePrefs(patch) {
    const res = await fetch("api/prefs", {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      await fetchDashboard(true);
    }
  }

  // Event bindings
  $("syncBtn").addEventListener("click", syncOfficialQuota);

  $("currencyBtn").addEventListener("click", () => {
    const next = state.data?.prefs?.currency === "CNY" ? "USD" : "CNY";
    savePrefs({ currency: next });
  });

  $("langBtn").addEventListener("click", () => {
    state.lang = state.lang === "zh" ? "en" : "zh";
    renderAll();
  });

  $("themeBtn").addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme();
  });

  document.querySelectorAll("#windowTabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.usageWindow = btn.dataset.window;
      renderAll();
      savePrefs({ usageWindow: state.usageWindow }).catch(() => {});
    });
  });

  document.querySelectorAll("#trendMetricTabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.trendMetric = btn.dataset.metric;
      renderAll();
    });
  });

  function openSettings() {
    const prefs = state.data?.prefs || {};
    $("prefCurrency").value = prefs.currency || "USD";
    $("prefRate").value = prefs.usdToCnyRate ?? 7.25;
    $("prefBillingDay").value = prefs.billingDay ?? 0;
    $("prefRefreshSec").value = prefs.quotaRefreshSeconds ?? 180;
    $("prefAutoSync").checked = prefs.autoSyncQuota !== false;
    $("bridgeFeedback").textContent = "";
    renderBridgeState(state.data?.bridge);
    $("settingsModal").classList.remove("hidden");
  }

  function closeSettings() {
    $("settingsModal").classList.add("hidden");
  }

  $("settingsBtn").addEventListener("click", openSettings);
  $("closeSettingsBtn").addEventListener("click", closeSettings);
  $("cancelSettingsBtn").addEventListener("click", closeSettings);
  $("settingsModal").addEventListener("click", (e) => {
    if (e.target === $("settingsModal")) closeSettings();
  });

  $("saveSettingsBtn").addEventListener("click", async () => {
    await savePrefs({
      currency: $("prefCurrency").value,
      usdToCnyRate: Number($("prefRate").value),
      billingDay: Number($("prefBillingDay").value),
      quotaRefreshSeconds: Number($("prefRefreshSec").value),
      autoSyncQuota: $("prefAutoSync").checked,
    });
    closeSettings();
  });

  $("bridgeToggleBtn").addEventListener("click", async () => {
    const action = $("bridgeToggleBtn").dataset.action || "install";
    const fb = $("bridgeFeedback");
    fb.textContent = "…";
    try {
      const res = await fetch(`api/bridge/${action}`, {
        method: "POST",
        headers: apiHeaders(),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (state.data) state.data.bridge = body.bridge;
      renderBridgeState(body.bridge);
      fb.textContent = "OK";
    } catch (err) {
      fb.textContent = err?.message || "Failed";
    }
  });

  applyTheme();
  applyStaticLabels();
  fetchDashboard(true);
  setInterval(() => fetchDashboard(false), 10_000);
})();
