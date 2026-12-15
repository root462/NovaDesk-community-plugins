// 页面要显示什么，全部在这里算，不碰 DOM——test/ 里直接测。
// 与 @novadesk-community/page-usage 的 view.js 同一种组织方式：一个 classic script，
// 挂在 globalThis.UsagePlusView 上。
(() => {
  const TEXT = {
    zh: {
      title: "用量速览Pro",
      pageNav: "页面",
      periodNav: "用量周期",
      usagePageNav: "用量预览",
      balancesPageNav: "渠道余额",
      balancePageTitle: "剩余额度",
      callTrend: "调用趋势",
      trendMetric: "趋势指标",
      trendRequests: "请求",
      trendTokensUnknown: "这段时间未报告 Token 用量",
      usageDetails: "用量明细",
      usageShare: "用量占比",
      unassigned: "未归类",
      channelShare: "渠道分布",
      modelShare: "模型分布",
      distribution: "生图分布",
      requests: "次请求",
      shareUnavailable: "缺少完整的模型用量",
      toolUsage: "工具用量",
      totalCost: "总费用",
      costSource: "NovaDesk 计价",
      elapsed: "累积耗时",
      hour: "小时",
      minute: "分",
      second: "秒",
      millisecond: "毫秒",
      fastest: "最快",
      slowest: "最慢",
      average: "平均",
      canceled: "取消",
      refresh: "刷新",
      dataUpdated: "更新于",
      notUpdated: "暂无更新时间",
      repoAddress: "GitHub 仓库地址",
      expand: "展开",
      collapse: "收起",
      today: "今天",
      d7: "7 天",
      d30: "30 天",
      comparison: { today: "较昨日", "7d": "较上周", "30d": "较上月" },
      calls: "调用",
      errors: "错误",
      tokens: "Token",
      cost: "费用",
      search: "搜索",
      mcp: "MCP",
      image: "生图",
      models: "模型",
      providers: "供应商",
      accounts: "账号",
      agents: "Agent",
      channel: "渠道",
      account: "账号",
      apiKey: "Key",
      unnamed: "(账号未标注)",
      quota: "Tavily 额度",
      quotaUsed: "已用",
      quotaUnlimited: "不限量",
      quotaUnknown: "读不到额度",
      searchTrend: "搜索趋势",
      imageTrend: "生图趋势",
      successRate: "成功率",
      ok: "成功",
      since: "起始于",
      ofCalls: "的调用",
      input: "输入",
      output: "输出",
      cacheRead: "缓存读",
      chartCache: "缓存命中",
      chartTokenTotal: "总 Token",
      chartCachePartial: "部分调用未报告缓存",
      failed: "失败",
      avgMs: "平均耗时",
      last: "最近",
      key: "Key",
      keyOrModel: "Key / 模型",
      tool: "工具",
      server: "服务器",
      keys: "Key",
      empty: "这段时间没有数据。",
      emptySearch: "这段时间没有搜索。",
      nativeSearch: "模型自带搜索",
      byHour: "按小时",
      byDay: "按天",
      noChannel: "不经渠道",
      emptyMcp: "这段时间没有 MCP 调用。",
      emptyImage: "这段时间没有生图。",
      unused: "未使用",
      times: "次",
      loading: "读取中…",
      switching: "正在切换…",
      switchFailed: "切换失败，已保留当前内容",
      failedLoad: "读取用量失败",
      retry: "重试",
    },
    en: {
      title: "novadesk-page-usage-plus",
      pageNav: "Pages",
      periodNav: "Usage period",
      usagePageNav: "Usage",
      balancesPageNav: "Balances",
      balancePageTitle: "Remaining balance",
      callTrend: "Call trend",
      trendMetric: "Trend metric",
      trendRequests: "Requests",
      trendTokensUnknown: "No token usage reported for this period",
      usageDetails: "Usage details",
      toolUsage: "Tool usage",
      usageShare: "Usage share",
      unassigned: "Unattributed",
      channelShare: "Channels",
      modelShare: "Models",
      distribution: "Image usage by",
      requests: "requests",
      shareUnavailable: "Incomplete model usage",
      totalCost: "Total cost",
      costSource: "NovaDesk pricing",
      elapsed: "Total duration",
      hour: "h",
      minute: "m",
      second: "s",
      millisecond: "ms",
      fastest: "Max",
      slowest: "Min",
      average: "Avg",
      canceled: "Canceled",
      refresh: "Refresh",
      dataUpdated: "Updated",
      notUpdated: "No update yet",
      repoAddress: "GitHub repository URL",
      expand: "Expand",
      collapse: "Collapse",
      today: "Today",
      d7: "7 days",
      d30: "30 days",
      comparison: { today: "vs yesterday", "7d": "vs prior 7d", "30d": "vs prior 30d" },
      calls: "Calls",
      errors: "Errors",
      tokens: "Tokens",
      cost: "Cost",
      search: "Search",
      mcp: "MCP",
      image: "Images",
      models: "Models",
      providers: "Providers",
      accounts: "Accounts",
      agents: "Agents",
      channel: "Channel",
      account: "Account",
      apiKey: "Key",
      unnamed: "(account not recorded)",
      quota: "Tavily quota",
      quotaUsed: "used",
      quotaUnlimited: "no limit",
      quotaUnknown: "quota unavailable",
      searchTrend: "Search trend",
      imageTrend: "Image trend",
      successRate: "Success rate",
      ok: "OK",
      since: "Since",
      ofCalls: "of calls",
      input: "in",
      output: "out",
      cacheRead: "cache read",
      chartCache: "Cache hits",
      chartTokenTotal: "Total tokens",
      chartCachePartial: "Some calls did not report cache reads",
      failed: "Failed",
      avgMs: "Avg time",
      last: "Last",
      key: "Key",
      keyOrModel: "Key / model",
      tool: "Tool",
      server: "Server",
      keys: "Keys",
      empty: "Nothing in this period.",
      emptySearch: "No searches in this period.",
      nativeSearch: "Provider-native search",
      byHour: "per hour",
      byDay: "per day",
      noChannel: "no channel",
      emptyMcp: "No MCP calls in this period.",
      emptyImage: "No images in this period.",
      unused: "unused",
      times: "calls",
      loading: "Loading…",
      switching: "Switching…",
      switchFailed: "Couldn't switch. Showing previous data.",
      failedLoad: "Couldn't read usage",
      retry: "Try again",
    },
  };

  const PERIODS = ["today", "7d", "30d"];
  const TABS = ["models", "agents", "providers", "accounts", "search", "image", "mcp"];
  const comparisonPercent = new Intl.NumberFormat("en-US", {
    style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 2, notation: "compact",
  });

  function text(lang) {
    return String(lang || "").toLowerCase().startsWith("zh") ? TEXT.zh : TEXT.en;
  }

  function count(n) {
    n = Number(n) || 0;
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 1 : 2) + "B";
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 1 : 2) + "M";
    if (a >= 1e5) return (n / 1e3).toFixed(0) + "K";
    return Math.round(n).toLocaleString("en-US");
  }

  function costUnit(billing, provider) {
    if (!Number.isFinite(billing?.rate) || billing.rate <= 0) return { sign: "$", rate: 1 };
    const inYuan = billing.currency === "provider"
      ? provider && provider !== "session-unknown" ? billing.yuanProviders?.includes(provider) : billing.totalCurrency === "cny"
      : billing.currency === "cny";
    return inYuan ? { sign: "¥", rate: billing.rate } : { sign: "$", rate: 1 };
  }

  function money(n, billing, provider) {
    const { sign, rate } = costUnit(billing, provider);
    const amount = (Number(n) || 0) * rate;
    if (!amount) return sign + "0";
    if (amount < 0.01) return "<" + sign + "0.01";
    return sign + amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function ms(n) {
    n = Number(n) || 0;
    if (n <= 0) return "—";
    if (n < 1000) return Math.round(n) + "ms";
    if (n < 60_000) return (n / 1000).toFixed(n < 10_000 ? 1 : 0) + "s";
    const m = Math.floor(n / 60_000);
    const s = Math.round((n % 60_000) / 1000);
    return `${m}m${String(s).padStart(2, "0")}s`;
  }

  function pct(part, whole) {
    if (!whole) return "0%";
    const p = (part / whole) * 100;
    if (p > 0 && p < 0.01) return "<0.01%";
    const digits = p > 0 && p < 0.1 ? 2 : p > 0 && p < 1 ? 1 : 0;
    return `${p.toFixed(digits)}%`;
  }

  // ISO → "12-04 15:01"（本地时间，窗口在哪就按哪）
  function when(iso) {
    const t = Date.parse(iso || "");
    if (!Number.isFinite(t)) return "—";
    const d = new Date(t);
    const p = (x) => String(x).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function sinceText(data, lang) {
    const t = text(lang);
    const d = new Date(data?.since || "");
    if (!data?.since || isNaN(d)) return "";
    const day = d.toLocaleDateString(lang || "en", { year: "numeric", month: "short", day: "numeric" });
    return `${t.since} ${day}`;
  }

  // 四个磁贴：调用、Token、费用、耗时
  function outcomes(row) {
    const calls = Math.max(0, Number(row?.calls) || 0);
    const failed = Math.max(0, Number(row?.errors) || 0);
    const canceled = Math.max(0, Number(row?.canceled) || 0);
    return { calls, failed, canceled, succeeded: Math.max(0, calls - failed - canceled) };
  }

  function durationParts(value, t) {
    if (!Number.isFinite(value) || value <= 0) return [];
    if (value < 1000) return [{ amount: count(value), unit: t.millisecond }];
    const seconds = Math.floor(value / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    if (hours) return [{ amount: count(hours), unit: t.hour }, { amount: count(minutes % 60), unit: t.minute }];
    if (minutes) return [{ amount: count(minutes), unit: t.minute }, { amount: count(seconds % 60), unit: t.second }];
    return [{ amount: count(seconds), unit: t.second }];
  }

  function tiles(data, lang) {
    const t = text(lang);
    const s = data?.totals || {};
    const { calls, failed, canceled, succeeded } = outcomes(s);
    const input = Number(s.input) || 0;
    const output = Number(s.output) || 0;
    const cache = Number(s.cacheRead) || 0;
    const cost = Number(s.cost) || 0;
    const sub = [];
    if (input) sub.push(`${t.input} ${count(input)}`);
    if (output) sub.push(`${t.output} ${count(output)}`);
    if (cache) sub.push(`${t.cacheRead} ${count(cache)}`);
    const readings = [{ label: t.ok, value: count(succeeded) }, { label: t.failed, value: count(failed), failed: failed > 0 }];
    const timing = data?.timing;
    const parts = durationParts(timing?.durationMs, t);
    const speedFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
    const speeds = ["fastest", "slowest", "average"].map((key) => ({
      label: t[key],
      shortLabel: t === TEXT.zh ? t[key].slice(1) : "",
      value: Number.isFinite(timing?.[key]) ? speedFormat.format(timing[key]) : "—",
    }));
    const previous = data?.comparison?.since === data?.since ? data?.comparison : null;
    const comparisonLabel = t.comparison[data?.period];
    const dates = previous?.from === previous?.to ? previous?.from : [previous?.from, previous?.to].filter(Boolean).join(" – ");
    const compare = (metric, current) => {
      if (!data?.totals || !comparisonLabel) return null;
      const baseline = previous?.[metric];
      const value = baseline > 0 && Number.isFinite(current) ? comparisonPercent.format((current - baseline) / baseline) : "—";
      const direction = value.startsWith("+") ? "increase" : value.startsWith("-") ? "decrease" : "";
      return { label: comparisonLabel, value, direction, dates };
    };
    return [
      {
        key: "calls",
        label: t.calls,
        value: data?.totals ? count(calls) : "—",
        comparison: compare("calls", s.calls),
        readings: data?.totals ? readings : null,
        note: canceled ? `${t.canceled} ${count(canceled)} ${t.times}` : "",
      },
      {
        key: "tokens",
        label: t.tokens,
        value: data?.totals ? count(input + output) : "—",
        comparison: compare("tokens", Number.isFinite(s.input) && Number.isFinite(s.output) ? input + output : null),
        sub: sub.join(" · "),
      },
      { key: "cost", label: t.totalCost, value: data?.totals ? money(cost, data.billing) : "—", sub: data?.totals ? t.costSource : "" },
      {
        key: "timing",
        label: t.elapsed,
        value: parts.length ? parts.map(({ amount, unit }) => `${amount} ${unit}`).join(" ") : "—",
        parts,
        readings: speeds,
        unit: "tok/s",
      },
    ];
  }

  // 三个类目卡：搜索、MCP、生图（点一下切到对应页签）
  function kinds(data, lang) {
    const t = text(lang);
    const c = data?.counts || {};
    const total = Number(data?.totals?.calls) || 0;
    const one = (key, label, n) => ({
      key,
      label,
      value: n == null ? "—" : count(n),
      sub: n != null && total ? pct(n, total) + " " + t.ofCalls : "",
    });
    return [one("search", t.search, c.search), one("mcp", t.mcp, c.mcp), one("image", t.image, c.image)];
  }

  function bucketTime(value) {
    const stamp = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d):\d\d(?:\.\d+)?(Z|[+-]\d\d:\d\d)$/.exec(value ?? "");
    if (!stamp || !Number.isFinite(Date.parse(stamp[0]))) return null;
    // 桶按网关时区划分。格式化其日历日期，避免在异地打开时跨到前一天。
    return { day: new Date(`${stamp[1]}T00:00:00Z`), clock: stamp[2], offset: stamp[3] };
  }

  // 时序柱：轴标签用短日期，交互标签保留桶及精确数值。
  function bars(data, lang, metric = "calls") {
    const series = Array.isArray(data?.series) ? data.series : [];
    if (!series.length) return { bars: [], labels: [], start: "", ceiling: 1, ticks: [] };
    const every = series.length <= 12 ? 1 : Math.ceil(series.length / 8);
    const locale = text(lang) === TEXT.zh ? "zh-CN" : "en-US";
    const labels = text(lang);
    const shortDate = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
    const axisDate = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "UTC" });
    const fullDate = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
    const quantity = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const moneyValues = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    const smallCosts = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4 });
    const costDisplay = costUnit(data?.billing);
    const shortTokens = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
    const tokenCount = (value) => {
      if (!Number.isFinite(value)) return "—";
      if (value < 1_000) return quantity.format(value);
      const units = ["K", "M", "B"];
      let unit = 0;
      let scaled = value / 1_000;
      while (unit < units.length - 1 && Math.round(scaled * 100) >= 100_000) {
        scaled /= 1_000;
        unit++;
      }
      return shortTokens.format(scaled) + units[unit];
    };
    const hourly = data?.bucket === "hour";
    const times = series.map((point) => bucketTime(point.time));
    const clockCounts = new Map();
    for (const time of hourly ? times : []) {
      if (!time) continue;
      const key = `${time.day.getTime()}:${time.clock}`;
      clockCounts.set(key, (clockCounts.get(key) || 0) + 1);
    }
    const points = series.map((point, index) => {
      const time = times[index];
      const label = String(point.label ?? "");
      const tick = time ? hourly ? time.clock : shortDate.format(time.day) : label;
      const axisTick = time && !hourly ? axisDate.format(time.day) : tick;
      const repeatedClock = hourly && time && clockCounts.get(`${time.day.getTime()}:${time.clock}`) > 1;
      const zone = repeatedClock ? ` (UTC${time.offset === "Z" ? "" : time.offset})` : "";
      const period = time ? hourly ? `${fullDate.format(time.day)} · ${time.clock}${zone}` : fullDate.format(time.day) : label;
      const calls = Number(point.calls) || 0;
      const cost = (Number(point.cost) || 0) * costDisplay.rate;
      const costText = Math.abs(cost) >= 0.01 ? moneyValues.format(cost) : smallCosts.format(cost);
      const details = [
        { label: labels.calls, value: quantity.format(calls) },
        { label: labels.cost, value: costDisplay.sign + costText },
        { label: labels.errors, value: quantity.format(Number(point.errors) || 0) },
      ];
      // NovaDesk's default token total is input plus output. Cache reads are reported separately.
      const total = Number.isFinite(point.input) && Number.isFinite(point.output) ? point.input + point.output : null;
      const tokens = [
        { label: labels.input, value: tokenCount(point.input) },
        { label: labels.output, value: tokenCount(point.output) },
        { label: labels.chartCache, value: tokenCount(point.cacheRead) },
        { label: labels.chartTokenTotal, value: tokenCount(total) },
      ];
      const note = point.cacheUnknownCalls > 0 ? labels.chartCachePartial : "";
      return {
        tick, axisTick, period, calls, details, tokens, note,
        value: metric === "tokens" ? total : calls,
        title: [period, ...[...details, ...tokens].map(({ label, value }) => `${label} ${value}`), note].filter(Boolean).join(" · "),
      };
    });
    const max = Math.max(1, ...points.map(({ value }) => value ?? 0));
    for (const point of points) point.h = (point.value ?? 0) / max;
    const rough = Math.max(1, max / 3);
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= rough) * magnitude;
    const ceiling = step * 3;
    const axisNumber = metric === "tokens" ? tokenCount : count;
    const start = bucketTime(data?.since);
    return {
      bars: points,
      labels: points.map(({ tick }, i) => i % every === 0 ? tick : ""),
      start: start ? shortDate.format(start.day) : "",
      ceiling,
      ticks: points.every((point) => point.value === null) ? [] : [3, 2, 1, 0].map((n) => axisNumber(n * step)),
    };
  }

  function sharePercent(value, total) {
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(value) || value < 0 || value > total) return "—";
    const percent = value * 100 / total;
    if (value > 0 && percent < .05) return "<0.1%";
    if (value < total && percent >= 99.95) return ">99.9%";
    return percent.toFixed(1) + "%";
  }

  const tokensOf = (row) => (row?.input || 0) + (row?.output || 0);

  // 明细保留供应商。环图按模型名合并，分母与页首一致，缺少归属的量单列。
  function modelShares(data, metric, lang) {
    const totals = data?.totals;
    const total = metric === "calls" ? totals?.calls : tokensOf(totals);
    const byName = new Map();
    let tokens = tokensOf(totals);
    let calls = totals?.calls || 0;
    for (const row of data?.models || []) {
      const item = byName.get(row.name) || { name: row.name, index: byName.size, tokens: 0, calls: 0 };
      item.tokens += tokensOf(row);
      item.calls += row.calls || 0;
      byName.set(row.name, item);
      tokens -= tokensOf(row);
      calls -= row.calls || 0;
    }
    const rows = [...byName.values()];
    const missing = metric === "calls" ? calls : tokens;
    if (missing < 0) return { total, rows: [] };
    if (missing > 0) rows.push({ name: text(lang).unassigned, index: rows.length, tokens: Math.max(0, tokens), calls: Math.max(0, calls) });
    return {
      total,
      rows: rows.filter((r) => r[metric] > 0).sort((a, b) => b[metric] - a[metric]),
    };
  }

  // 同名渠道也可能是不同的供应商，分组用 ID，名称只用于显示。
  function imageGroups(image, dimension, lang) {
    const channels = dimension === "channel";
    const byKey = new Map();
    for (const row of image?.models || []) {
      if (!(row.calls > 0)) continue;
      const provider = row.providerName || row.provider || text(lang).unassigned;
      const key = channels ? row.provider || provider : row.model;
      const group = byKey.get(key) || { name: channels ? provider : row.model, calls: 0, items: [] };
      group.calls += row.calls;
      group.items.push({ name: channels ? row.model : provider, calls: row.calls });
      byKey.set(key, group);
    }
    const descending = (a, b) => b.calls - a.calls;
    const groups = [...byKey.values()].sort(descending);
    for (const group of groups) group.items.sort(descending);
    return groups;
  }

  // 表格：{columns:[{label,num}], rows:[{group}|{cells:[{text,num,mono,muted,bad,sub}]}], empty}
  function table(data, tab, lang, open, metric = "tokens") {
    const t = text(lang);
    const cost = (value, provider) => money(value, data?.billing, provider);
    const usageColumns = [
      { label: t.calls, num: true, share: metric === "calls" },
      { label: t.tokens, num: true, share: metric === "tokens" },
    ];
    const usageCells = (row, muted = false) => {
      const values = [row.calls, tokensOf(row)];
      const total = metric === "calls" ? data?.totals?.calls : tokensOf(data?.totals);
      return usageColumns.map(({ share }, i) => ({
        text: count(values[i]), num: true, muted, share, sub: share ? sharePercent(values[i], total) : "",
      }));
    };
    const toolCalls = (row, total, muted = false) => ({
      text: count(row.calls), num: true, primary: !muted, muted, share: true, sub: sharePercent(row.calls, total),
    });
    const successColumn = { label: t.successRate, num: true };
    const successRate = (row, muted = false) => {
      const { calls, failed, succeeded } = outcomes(row);
      return {
        text: calls ? `${((succeeded / calls) * 100).toFixed(2)}%` : "—",
        sub: t === TEXT.zh ? `${t.failed} ${count(failed)} ${t.times}` : `${t.failed} ${count(failed)}`,
        num: true,
        primary: !muted,
        muted,
        successRate: true,
      };
    };
    if (tab === "models") {
      const rows = Array.isArray(data?.models) ? data.models : [];
      return {
        columns: [{ label: t.models }, ...usageColumns, { label: t.cost, num: true }, successColumn],
        rows: rows.map((r) => ({
          cells: [
            { text: r.name, mono: true, sub: r.providerName },
            ...usageCells(r),
            { text: cost(r.cost, r.provider), num: true, primary: true },
            successRate(r),
          ],
        })),
        empty: t.empty,
      };
    }

    if (tab === "providers") {
      const rows = Array.isArray(data?.providers) ? data.providers : [];
      return {
        columns: [{ label: t.providers }, ...usageColumns, { label: t.cost, num: true }, { label: t.keys, num: true }, successColumn],
        rows: rows.map((r) => ({
          cells: [
            { text: r.name, sub: r.id },
            ...usageCells(r),
            { text: cost(r.cost, r.id), num: true, primary: true },
            { text: r.keys ? String(r.keys) : "—", num: true },
            successRate(r),
          ],
        })),
        empty: t.empty,
      };
    }

    if (tab === "accounts") {
      const providers = Array.isArray(data?.accounts) ? data.accounts : [];
      const opened = open && typeof open.has === "function" ? open : new Set();
      const rows = [];
      for (const p of providers) {
        rows.push({ group: `${p.name} · ${count(p.calls)} ${t.times}` });
        for (const n of p.nodes) {
          const key = `${p.id}|${n.id}`;
          const isOpen = opened.has(key);
          const label = n.kind === "unknown" ? t.unnamed : n.label;
          rows.push({
            key,
            expandable: n.models.length > 0,
            open: isOpen,
            cells: [
              {
                text: label,
                mono: n.kind === "key",
                sub: n.kind === "key" ? t.apiKey : n.kind === "account" ? t.account : "",
              },
              ...usageCells(n),
              { text: cost(n.cost, p.id), num: true, primary: true },
              successRate(n),
            ],
          });
          if (!isOpen) continue;
          for (const m of n.models) {
            rows.push({
              depth: 1,
              cells: [
                { text: m.name, mono: true, muted: true },
                ...usageCells(m, true),
                { text: cost(m.cost, p.id), num: true, muted: true, primary: true },
                successRate(m, true),
              ],
            });
          }
        }
      }
      return {
        columns: [
          { label: t.account },
          ...usageColumns,
          { label: t.cost, num: true },
          successColumn,
        ],
        rows,
        empty: t.empty,
      };
    }

    if (tab === "agents") {
      const list = Array.isArray(data?.agents) ? data.agents : [];
      return {
        columns: [
          { label: t.agents },
          ...usageColumns,
          { label: t.cost, num: true },
          successColumn,
        ],
        rows: list.map((a) => ({
          cells: [
            { text: a.name, sub: a.id !== a.name ? a.id : "" },
            ...usageCells(a),
            { text: cost(a.cost), num: true, primary: true },
            successRate(a),
          ],
        })),
        empty: t.empty,
      };
    }

    if (tab === "search") {
      const channels = Array.isArray(data?.search?.channels) ? data.search.channels : [];
      const native = data?.search?.native || { total: 0, models: [] };
      const nativeModels = Array.isArray(native.models) ? native.models : [];
      const rows = [];
      // 模型自带的搜索（provider 自己的 web search，没有 key）先列一组，
      // 免得被当成「渠道」——它不消耗任何搜索 API 的额度。
      if (native.total) {
        rows.push({ group: `${t.nativeSearch} · ${count(native.total)} ${t.times} · ${t.noChannel}`, groupShare: sharePercent(native.total, data.search.total) });
        for (const m of nativeModels) {
          rows.push({
            cells: [
              { text: m.name, mono: true, sub: m.providerName },
              toolCalls(m, data.search.total),
              { text: count(m.failed), num: true, bad: m.failed > 0 },
              { text: m.avgMs ? ms(m.avgMs) : "—", num: true },
              { text: m.last ? when(m.last) : "—", num: true },
            ],
          });
        }
      }
      for (const ch of channels) {
        const unused = !ch.calls;
        rows.push({ group: `${ch.name} · ${count(ch.calls)} ${t.times}${unused ? " · " + t.unused : ""}`, muted: unused, groupShare: sharePercent(ch.calls, data.search.total) });
        for (const k of ch.keys) {
          rows.push({
            muted: k.configured,
            cells: [
              { text: k.key, mono: true, muted: k.configured },
              toolCalls(k, data.search.total, k.configured),
              { text: count(k.failed), num: true, bad: k.failed > 0 },
              { text: k.calls ? ms(k.avgMs) : "—", num: true, muted: k.configured },
              { text: k.last ? when(k.last) : "—", num: true, muted: k.configured },
            ],
          });
        }
      }
      return {
        columns: [{ label: t.keyOrModel }, { label: t.calls, num: true, share: true }, { label: t.failed, num: true }, { label: t.avgMs, num: true }, { label: t.last, num: true }],
        rows,
        empty: t.emptySearch,
      };
    }

    if (tab === "image") {
      const img = data?.image || {};
      const rows = Array.isArray(img.models) ? img.models : [];
      return {
        columns: [
          { label: t.models },
          { label: t.channel },
          { label: t.calls, num: true, share: true },
          { label: t.failed, num: true },
          { label: t.avgMs, num: true },
        ],
        rows: rows.map((r) => ({
          cells: [
            { text: r.model, mono: true },
            { text: r.providerName || r.provider || "—", muted: !r.providerName },
            toolCalls(r, img.total),
            { text: count(r.failed), num: true, bad: r.failed > 0 },
            { text: ms(r.avgMs), num: true },
          ],
        })),
        empty: t.emptyImage,
      };
    }

    // mcp
    const servers = Array.isArray(data?.mcp?.servers) ? data.mcp.servers : [];
    const rows = [];
    for (const s of servers) {
      rows.push({ group: `${s.host} · ${count(s.calls)} ${t.times}` });
      for (const tool of s.tools) {
        rows.push({
          cells: [
            { text: tool.name, mono: true },
            { text: count(tool.calls), num: true, primary: true },
            { text: count(tool.failed), num: true, bad: tool.failed > 0 },
            { text: ms(tool.avgMs), num: true },
          ],
        });
      }
    }
    return {
      columns: [{ label: t.tool }, { label: t.calls, num: true }, { label: t.failed, num: true }, { label: t.avgMs, num: true }],
      rows,
      empty: t.emptyMcp,
    };
  }

  // 搜索的迷你柱：今天按小时、7/30 天按天（服务端补了空桶）
  function searchBars(data) {
    const pts = Array.isArray(data?.search?.series) ? data.search.series : [];
    const max = Math.max(1, ...pts.map((p) => Number(p.calls) || 0));
    const every = pts.length <= 12 ? 1 : Math.ceil(pts.length / 8);
    return {
      bucket: data?.period === "today" ? "hour" : "day",
      bars: pts.map((p) => ({
        h: (Number(p.calls) || 0) / max,
        calls: Number(p.calls) || 0,
        title: `${p.label} · ${count(Number(p.calls) || 0)}`,
      })),
      labels: pts.map((p, i) => (i % every === 0 ? String(p.label ?? "") : "")),
    };
  }

  function imageBars(data) {
    const pts = data?.image?.series || [];
    const hourly = data?.period === "today";
    const max = Math.max(0, ...pts.map((p) => p.calls));
    const step = Math.max(1, 10 ** Math.floor(Math.log10(max || 1)) / 2);
    const ceiling = Math.max(2, Math.ceil(max / (2 * step)) * 2 * step);
    const intervals = hourly ? 5 : 3;
    const labels = new Set(Array.from({ length: intervals + 1 }, (_, i) => Math.round(i * (pts.length - 1) / intervals)));
    const peak = max ? pts.findIndex((p) => p.calls === max) : -1;
    const bars = pts.map(({ label, calls }, i) => ({
      calls, h: calls / ceiling, peak: i === peak,
      time: hourly ? label + ":00" : label,
      tick: labels.has(i) ? label : "",
    }));
    return { bars, ticks: [0, ceiling / 2, ceiling], hourly };
  }

  // Tavily 每把 key 的额度
  function quotas(data, lang) {
    const t = text(lang);
    const list = Array.isArray(data?.search?.tavily) ? data.search.tavily : [];
    return list.map((q) => ({
      key: q.key,
      known: Boolean(q.known),
      text: q.known
        ? q.unlimited
          ? `${q.used} ${t.quotaUsed} · ${t.quotaUnlimited}`
          : `${count(q.used)} / ${count(q.limit)}`
        : t.quotaUnknown,
      // 读的时候失败了，但手上还有上次读到的数：显示数，标一下是旧的
      stale: Boolean(q.stale) && Boolean(q.known),
      plan: q.plan || "",
      share: q.known && q.limit ? Math.min(1, q.used / q.limit) : 0,
      bad: Boolean(q.usedUp) || (!q.known && !q.stale),
      err: q.err || "",
    }));
  }

  globalThis.UsagePlusView = {
    PERIODS, TABS, text, count, money, ms, pct, when, sinceText,
    tiles, kinds, bars, table, searchBars, imageBars, quotas, sharePercent, modelShares, imageGroups,
  };
})();
