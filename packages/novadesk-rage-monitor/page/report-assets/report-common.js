/* Shared, local-only data layer, time/source filter bar, settings and easter eggs for all report & widget views. */
(() => {
  "use strict";

  const params = new URLSearchParams(location.search);
  const token = params.get("token") || "";
  const styleParam = params.get("style");
  const root = document.documentElement;
  const compact = root.hasAttribute("data-compact");
  const mode = compact ? (styleParam === "simple" ? "simple" : "fun") : (root.dataset.mode || "fun");
  root.dataset.mode = mode;
  const offline = root.hasAttribute("data-novadesk-report");
  const styleKey = offline ? "rage-novadesk-mode" : "rage-mode";

  const PRESETS = [
    { key: "today", name: "今日", days: 1 },
    { key: "7d", name: "近 7 天", days: 7 },
    { key: "30d", name: "近 30 天", days: 30 },
    { key: "90d", name: "近 90 天", days: 90 },
    { key: "all", name: "全部", days: null },
  ];
  const VALID_PRESETS = new Set(PRESETS.map((p) => p.key));
  const PRESET_MAP = Object.fromEntries(PRESETS.map((p) => [p.key, p]));

  const SOURCE_LABELS = {
    claude_code: "Claude Code",
    codex: "Codex",
    antigravity: "Antigravity",
    qoder: "Qoder",
    deepseek_harness: "DeepSeek Harness",
    pi: "Pi",
    gemini_cli: "Gemini CLI",
    opencode: "OpenCode",
    claude_ai: "Claude.ai",
    chatgpt: "ChatGPT",
    novadesk: "NovaDesk",
  };

  const PREFS_KEY = "rage-user-prefs-v1";
  const DEFAULT_LOCAL_PREFS = {
    default_range: "7d",
    remember_last: false,
    last_range: "7d",
    menubar_badge: "7d",
    eggGuardOn: true,
    eggDanmakuOn: true,
    eggStats: { chorus: 0, guard: 0, slam: 0 },
  };

  function readLocalPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return { ...DEFAULT_LOCAL_PREFS, eggStats: { ...DEFAULT_LOCAL_PREFS.eggStats } };
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_LOCAL_PREFS,
        ...parsed,
        default_range: VALID_PRESETS.has(parsed?.default_range) ? parsed.default_range : "7d",
        last_range: VALID_PRESETS.has(parsed?.last_range) ? parsed.last_range : "7d",
        remember_last: Boolean(parsed?.remember_last),
        menubar_badge: ["7d", "today", "follow"].includes(parsed?.menubar_badge) ? parsed.menubar_badge : "7d",
        eggGuardOn: parsed?.eggGuardOn !== false,
        eggDanmakuOn: parsed?.eggDanmakuOn !== false,
        eggStats: {
          chorus: Number(parsed?.eggStats?.chorus) || 0,
          guard: Number(parsed?.eggStats?.guard) || 0,
          slam: Number(parsed?.eggStats?.slam) || 0,
        },
      };
    } catch (_) {
      return { ...DEFAULT_LOCAL_PREFS, eggStats: { ...DEFAULT_LOCAL_PREFS.eggStats } };
    }
  }

  let userPrefs = readLocalPrefs();
  function writeLocalPrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(userPrefs));
    } catch (_) { /* sandbox / private mode */ }
  }

  let savedMode = null;
  try {
    savedMode = localStorage.getItem(styleKey);
  } catch (_) {
    savedMode = null;
  }
  if (styleParam === "fun" || styleParam === "simple") {
    try {
      localStorage.setItem(styleKey, styleParam);
    } catch (_) { /* private mode */ }
  }

  const clip = (value, limit = 160) => {
    const text = String(value || "");
    return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
  };
  const esc = (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  const num = (value) => Number(value || 0).toLocaleString("zh-CN");
  const one = (value) => (Number.isFinite(Number(value)) ? Number(value).toFixed(1) : "—");
  const pad = (value) => String(value).padStart(2, "0");
  const VENTING_TIP = "吐槽对象：第三方（系统、账号、同步等）";
  const hasVenting = (flags) => Array.isArray(flags) && flags.includes("venting");
  const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

  function dateOf(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function todayLabel() {
    const date = new Date();
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function isoShift(baseIso, deltaDays) {
    const t = Date.parse(baseIso + "T12:00:00Z") + deltaDays * 86400000;
    return new Date(t).toISOString().slice(0, 10);
  }

  function formatShortIso(iso) {
    if (!iso || iso.length < 10) return "—";
    return iso.slice(5, 10).replace("-", "/");
  }

  function formatDateRange(startIso, endIso, full = false) {
    if (!startIso && !endIso) return "尚无数据";
    const s = startIso || endIso;
    const e = endIso || startIso;
    const sameYear = s.slice(0, 4) === e.slice(0, 4);
    const a = full || !sameYear ? s.replaceAll("-", "/") : formatShortIso(s);
    if (s === e) return a;
    const b = !sameYear ? e.replaceAll("-", "/") : formatShortIso(e);
    return `${a} – ${b}`;
  }

  function shortTs(value) {
    const date = dateOf(value);
    if (!date) return "—";
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function shortDate(value) {
    const date = dateOf(value);
    if (!date) return "—";
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function rangeLabel(start, end) {
    const first = dateOf(start);
    const last = dateOf(end);
    if (!first || !last) return "尚无数据";
    const left = `${first.getFullYear()}.${pad(first.getMonth() + 1)}.${pad(first.getDate())}`;
    const rightYear = last.getFullYear() === first.getFullYear() ? "" : `${last.getFullYear()}.`;
    return `${left} — ${rightYear}${pad(last.getMonth() + 1)}.${pad(last.getDate())}`;
  }

  function archiveNo(end) {
    if (typeof end === "string" && /^\d{4}-\d{2}-\d{2}$/.test(end)) return `RM-${end}`;
    const date = dateOf(end) || new Date();
    return `RM-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function isoWeek(value) {
    const date = dateOf(value) || new Date();
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = (target.getDay() + 6) % 7;
    target.setDate(target.getDate() - day + 3);
    const firstThursday = new Date(target.getFullYear(), 0, 4);
    const week =
      1 +
      Math.round(
        ((target - firstThursday) / 86400000 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7
      );
    return { year: target.getFullYear(), week };
  }

  function levelFor(index) {
    if (index >= 93) {
      return {
        fun: "Ⅴ 级 · 濒临拔电 · 建议关机",
        simple: "Ⅴ 级 · 濒临拔电",
        rx: "濒临拔电",
        tone: "red",
      };
    }
    if (index >= 72) {
      return {
        fun: "Ⅳ 级 · 重度磨损 · 正在冒烟",
        simple: "Ⅳ 级 · 重度磨损",
        rx: "已红温",
        tone: "red",
      };
    }
    if (index >= 48) {
      return {
        fun: "Ⅲ 级 · 明显烦躁 · 开始流汗",
        simple: "Ⅲ 级 · 明显烦躁",
        rx: "有点上火",
        tone: "orange",
      };
    }
    if (index >= 22) {
      return {
        fun: "Ⅱ 级 · 有点上火",
        simple: "Ⅱ 级 · 有点上火",
        rx: "轻微上火",
        tone: "yellow",
      };
    }
    return { fun: "Ⅰ 级 · 心如止水", simple: "Ⅰ 级 · 平稳", rx: "还算平稳", tone: "teal" };
  }

  function previousWeekRate(data) {
    const latest = data.latest_week || "";
    const earlier = (data.weekly || []).filter(
      (week) => week.week_start && week.week_start < latest && week.human_messages >= 5
    );
    if (!earlier.length) return null;
    return Number(earlier[earlier.length - 1].rate) || 0;
  }

  const CATEGORY_META = {
    profanity: { emoji: "🤬", label: "脏话 / 辱骂" },
    rework: { emoji: "🔨", label: "返工指令" },
    despair: { emoji: "😅", label: "无语 / 失望" },
    doubt: { emoji: "❓", label: "质疑 / 反问" },
    repeat: { emoji: "🔁", label: "重复 / 复读" },
    punctuation: { emoji: "📢", label: "标点 / 音量" },
  };

  function categoryMeta(key) {
    return CATEGORY_META[key] || { emoji: "•", label: key || "其他" };
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlight(text, terms, markClass = "") {
    const raw = String(text || "");
    const valid = (terms || [])
      .filter((term) => typeof term === "string" && term.length >= 2)
      .sort((a, b) => b.length - a.length);
    if (!valid.length) return esc(raw);
    const pattern = new RegExp(valid.map(escapeRegExp).join("|"), "g");
    let output = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(raw)) !== null) {
      output += esc(raw.slice(last, match.index));
      const className = markClass ? ` class="${markClass}"` : "";
      output += `<mark${className}>${esc(match[0])}</mark>`;
      last = match.index + match[0].length;
      if (match.index === pattern.lastIndex) pattern.lastIndex += 1;
    }
    output += esc(raw.slice(last));
    return output;
  }

  function heatColorFun(value, max = 10) {
    if (!value) return "var(--heat-0, #FFF8E7)";
    const ratio = value / Math.max(1, max);
    if (ratio <= 0.2) return "var(--heat-1, #FFE4B5)";
    if (ratio <= 0.4) return "var(--heat-2, #FFB84D)";
    if (ratio <= 0.65) return "var(--heat-3, #FF7A2F)";
    if (ratio <= 0.85) return "var(--heat-4, #E61C24)";
    return "var(--heat-5, #8B0000)";
  }

  function heatColorSimple(value, max = 12) {
    if (!value) return "var(--heat-0)";
    const ratio = value / Math.max(1, max);
    if (ratio <= 0.16) return "var(--heat-1)";
    if (ratio <= 0.34) return "var(--heat-2)";
    if (ratio <= 0.52) return "var(--heat-3)";
    if (ratio <= 0.70) return "var(--heat-4)";
    if (ratio <= 0.86) return "var(--heat-5)";
    return "var(--heat-6)";
  }

  function weekdayOf(value) {
    const date = dateOf(value);
    return date ? WEEKDAYS[(date.getDay() + 6) % 7] : "—";
  }

  function element(tag, text, className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  }

  // ---------- Filter State (Time Range + Custom Date + Drill-down + Multi-Select Sources) ----------
  const urlRangeRaw = (params.get("range") || params.get("period") || "").trim().toLowerCase();
  const urlFrom = (params.get("from") || "").trim();
  const urlTo = (params.get("to") || "").trim();
  const urlSourcesRaw = (params.get("sources") || params.get("source") || "").trim();
  const hasExplicitUrlScope = Boolean(urlRangeRaw || urlFrom || urlTo);

  function parseUrlSources() {
    if (!urlSourcesRaw || urlSourcesRaw === "all") return null;
    const list = urlSourcesRaw
      .split(",")
      .map((s) => s.trim().toLowerCase().replace("-", "_"))
      .filter((s) => s && s !== "all");
    return list.length ? new Set(list) : null;
  }

  function resolveInitialRange() {
    if (offline) return "90d";
    if (urlFrom || urlTo) return "custom";
    if (VALID_PRESETS.has(urlRangeRaw)) return urlRangeRaw;
    if (urlRangeRaw === "custom") return "custom";
    return userPrefs.remember_last ? userPrefs.last_range : userPrefs.default_range;
  }

  const filterState = {
    range: resolveInitialRange(),
    customFrom: urlFrom || isoShift(todayLabel(), -6),
    customTo: urlTo || todayLabel(),
    drillDate: null,
    selectedSources: offline ? null : parseUrlSources(), // null = all sources
    allSourcesMeta: [], // [{ source, label, messages, events, rate }]
    earliestDate: null,
    latestDate: null,
  };

  function isAllSourcesSelected() {
    if (!filterState.selectedSources) return true;
    if (!filterState.allSourcesMeta.length) return false;
    return filterState.allSourcesMeta.every((s) => filterState.selectedSources.has(s.source));
  }

  function summaryQuery(extra = {}) {
    const q = { ...extra };
    if (offline) {
      q.period = "90d";
      return q;
    }
    if (filterState.drillDate) {
      q.range = "custom";
      q.from = filterState.drillDate;
      q.to = filterState.drillDate;
    } else if (filterState.range === "custom") {
      q.range = "custom";
      q.from = filterState.customFrom;
      q.to = filterState.customTo;
    } else {
      q.range = filterState.range;
    }
    if (filterState.selectedSources && !isAllSourcesSelected()) {
      q.sources = [...filterState.selectedSources].join(",");
    }
    return q;
  }

  function syncUrlWithScope() {
    if (offline) return;
    try {
      const url = new URL(location.href);
      url.searchParams.delete("period");
      url.searchParams.delete("source");
      if (filterState.range === "custom") {
        url.searchParams.set("range", "custom");
        url.searchParams.set("from", filterState.customFrom);
        url.searchParams.set("to", filterState.customTo);
      } else {
        url.searchParams.set("range", filterState.range);
        url.searchParams.delete("from");
        url.searchParams.delete("to");
      }
      if (filterState.selectedSources && !isAllSourcesSelected()) {
        url.searchParams.set("sources", [...filterState.selectedSources].join(","));
      } else {
        url.searchParams.delete("sources");
      }
      history.replaceState(null, "", url);
    } catch (_) { /* sandboxed frame */ }
  }

  function reportUrlFor(style, extra = {}) {
    if (offline) return style === "simple" ? "./simple.html" : "./index.html";
    const query = new URLSearchParams(location.search);
    query.set("style", style);
    query.delete("period");
    query.delete("source");
    if (filterState.range === "custom") {
      query.set("range", "custom");
      query.set("from", filterState.customFrom);
      query.set("to", filterState.customTo);
    } else {
      query.set("range", filterState.range);
      query.delete("from");
      query.delete("to");
    }
    if (filterState.selectedSources && !isAllSourcesSelected()) {
      query.set("sources", [...filterState.selectedSources].join(","));
    } else {
      query.delete("sources");
    }
    for (const [k, v] of Object.entries(extra)) {
      if (v === null || v === undefined || v === "") query.delete(k);
      else query.set(k, String(v));
    }
    const targetPath = extra._path || (compact ? "/compact" : "/report");
    query.delete("_path");
    return `${targetPath}?${query.toString()}`;
  }

  if (!styleParam && ["fun", "simple"].includes(savedMode) && savedMode !== mode) {
    location.replace(reportUrlFor(savedMode));
    if (!offline) return;
  }

  // ---------- Honest 4-tier Metric Evaluation ----------
  function evaluateMetric(data) {
    const n = Number(data.human_messages) || 0;
    const events = Number(data.events) || 0;
    const rate = Number(data.rate) || 0;
    const baseline = Number(data.baseline) || 0;
    const nStr = num(n);
    const rateStr = `${one(rate)}%`;
    const periodName = data.period_label || PRESET_MAP[data.range_key]?.name || "当前区间";
    const isAll = data.range_key === "all" || data.period_days === null;
    const spanDays = Number(data.period_days_span || data.period_days || 0);

    // Compatibility with older offline NovaDesk snapshots that lack period_index
    const hasPeriodIndexField = Object.prototype.hasOwnProperty.call(data, "period_index");
    const periodIdx = hasPeriodIndexField
      ? (data.period_index === null || data.period_index === undefined ? null : Math.round(Number(data.period_index)))
      : (n >= 5 && !isAll ? Math.round(Number(data.index) || 0) : null);
    const comparable = Number(data.comparable_periods ?? data.weeks_available ?? 0);
    const lower = Number(data.lower_periods ?? 0);

    if (n === 0) {
      return {
        label: "破防指数",
        shortLabel: "破防指数",
        value: "—",
        unit: "",
        badge: "暂无记录",
        badgeCompact: "暂无记录",
        rx: "暂无记录",
        tone: "neutral",
        neutral: true,
        index: null,
        line: "所选时间与来源下没有用户消息记录。",
        brief: "暂无记录",
        foot: "试试切换更长的时间范围，或在来源筛选中勾选更多工具。",
      };
    }
    if (n < 5) {
      return {
        label: `${periodName}破防次数`,
        shortLabel: "破防次数",
        value: String(events),
        unit: "次",
        badge: "样本不足",
        badgeCompact: "样本不足",
        rx: "样本不足",
        tone: "neutral",
        neutral: true,
        index: null,
        line: `仅有 ${nStr} 条用户消息，暂不计算破防指数。`,
        brief: `${nStr} 条消息 · 暂不计算指数`,
        foot: "至少需要 5 条用户消息才计算破防率与排名；建议切到「近 7 天」查看趋势。",
      };
    }
    if (periodIdx === null) {
      const label = isAll ? "累计破防率" : `${periodName}破防率`;
      return {
        label,
        shortLabel: isAll ? "累计破防率" : "区间破防率",
        value: one(rate),
        unit: "%",
        badge: isAll ? "全部记录" : "可比区间不足",
        badgeCompact: isAll ? "全部记录" : "可比区间不足",
        rx: isAll ? "累计观察" : "样本积累中",
        tone: "neutral",
        neutral: true,
        index: null,
        line: `${nStr} 条用户消息中有 ${num(events)} 次破防事件（每百条 ${one(rate)} 次）。`,
        brief: `${num(events)} 次破防 / ${nStr} 条消息`,
        foot: isAll
          ? "「全部」已覆盖所有历史记录，没有更早的同长度区间可比，因此直接显示累计破防率。"
          : `历史上仅有 ${comparable} 个同长度可比区间，满 4 个后恢复 0–100 排名指数。`,
      };
    }

    const prev = data.previous && Number(data.previous.human_messages) > 0 ? data.previous : null;
    const diff = prev ? rate - Number(prev.rate || 0) : null;
    const change = diff === null
      ? ""
      : `，较前 ${spanDays || 7} 天${Math.abs(diff) < 0.05 ? "持平" : (diff > 0 ? "高 " : "低 ") + one(Math.abs(diff)) + " 个百分点"}`;
    const lvl = levelFor(periodIdx);
    const line = events === 0
      ? `共 ${nStr} 条用户消息，0 次破防，情绪稳如泰山${change}。`
      : hasPeriodIndexField
        ? `过去 ${comparable} 个同长度周期中，有 ${lower} 个破防率比这次低${change}。`
        : `高于你 ${periodIdx}% 的历史周${change}。`;
    return {
      label: `${periodName}破防指数`,
      shortLabel: "破防指数",
      value: String(periodIdx),
      unit: "/ 100",
      badge: lvl[mode],
      badgeCompact: lvl.simple,
      rx: lvl.rx,
      tone: lvl.tone,
      neutral: false,
      index: periodIdx,
      line,
      brief: events === 0 ? "本区间零破防 · 心如止水" : `高于 ${periodIdx}% 的同长度历史周期`,
      foot: `共 ${nStr} 条用户消息、${num(events)} 次破防；当前破防率 ${rateStr}，个人基线 ${one(baseline)}%。`,
    };
  }

  // ---------- Network & Prefs Helpers ----------
  async function request(path, { method = "GET", query = {}, body } = {}) {
    if (offline) {
      await globalThis.novadesk?.ready;
      const snapshot = globalThis.RAGE;
      if (!snapshot?.ok) throw new Error("本地报告快照暂未就绪，请刷新侧栏。");
      if (method === "GET" && path === "/api/summary") return snapshot.data;
      if (method === "GET" && path === "/api/status") return snapshot.status;
      throw new Error("请在 AI Rage Monitor 的本地报告中使用此功能。");
    }
    const url = new URL(path, location.origin);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, value);
      }
    }
    const headers = { "X-Rage-Token": token };
    const options = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch (_) {
      payload = { error: text };
    }
    if (!response.ok) throw new Error(payload.error || `${path} ${response.status}`);
    return payload;
  }

  async function api(path, query = {}) {
    return request(path, { query });
  }

  let serverPrefsLoaded = false;
  async function loadServerPrefs() {
    if (offline || serverPrefsLoaded) return userPrefs;
    serverPrefsLoaded = true;
    try {
      const remote = await api("/api/prefs");
      if (remote && typeof remote === "object") {
        if (VALID_PRESETS.has(remote.default_range)) userPrefs.default_range = remote.default_range;
        if (VALID_PRESETS.has(remote.last_range)) userPrefs.last_range = remote.last_range;
        if (typeof remote.remember_last === "boolean") userPrefs.remember_last = remote.remember_last;
        if (["7d", "today", "follow"].includes(remote.menubar_badge)) userPrefs.menubar_badge = remote.menubar_badge;
        writeLocalPrefs();
        if (!hasExplicitUrlScope) {
          filterState.range = userPrefs.remember_last ? userPrefs.last_range : userPrefs.default_range;
        }
      }
    } catch (_) { /* keep local fallback */ }
    return userPrefs;
  }

  async function saveServerPrefs(patch) {
    Object.assign(userPrefs, patch);
    writeLocalPrefs();
    if (offline) return;
    const serverPatch = {};
    for (const key of ["default_range", "remember_last", "last_range", "menubar_badge"]) {
      if (key in patch) serverPatch[key] = patch[key];
    }
    if (!Object.keys(serverPatch).length) return;
    try {
      await request("/api/prefs", { method: "POST", body: serverPatch });
      window.webkit?.messageHandlers?.rage?.postMessage({ action: "prefsChanged" });
      await window.__TAURI__?.event.emit("rage-action", { action: "prefsChanged" });
    } catch (error) {
      console.error("无法同步统计偏好", error);
    }
  }

  async function loadReport(extra = {}) {
    if (!hasExplicitUrlScope && !serverPrefsLoaded) {
      await loadServerPrefs();
    }
    const [data, status] = await Promise.all([
      api("/api/summary", summaryQuery({ top_cases: 3, ...extra })),
      api("/api/status").catch(() => null),
    ]);
    return { data, status };
  }

  function openWidgetTarget(showCase) {
    if (offline) return;
    if (params.get("case")) showCase(params.get("case"));
    else if (params.get("view") === "leaderboard") document.getElementById("leaderboard")?.scrollIntoView();
  }

  // ---------- Inject Complete Shared CSS (Toolbar + Dark Fixes + Filters + 24h Heat + Settings + Easter Eggs) ----------
  document.head.insertAdjacentHTML("beforeend", String.raw`<style>
    html { --bar-h: 62px; scroll-padding-top: calc(var(--bar-h) + 14px); color-scheme: light; }
    html[data-mode=fun] {
      --rm-paper: #fff;
      --rm-line: #141414;
      --rm-ink: #141414;
      --rm-muted: #56565d;
      --rm-tint: #fff8e7;
      --rm-rule: 2px solid #141414;
      --rm-strong: #e61c24;
      --rm-key: #ffd400;
      --rm-bold: 850;
      --rm-shadow: 3px 3px 0 #141414;
      --rm-head: #ffd400;
      --rm-tab: #141414;
      --rm-active: #ffd400;
      --rm-radius: 9px;
    }
    html[data-mode=simple] {
      --rm-paper: var(--bg-card);
      --rm-line: var(--border-strong);
      --rm-ink: var(--ink-primary);
      --rm-muted: var(--ink-secondary);
      --rm-tint: var(--bg-subtle);
      --rm-rule: 1px solid var(--border-strong);
      --rm-strong: var(--accent-red);
      --rm-key: var(--bg-muted);
      --rm-bold: 600;
      --rm-shadow: var(--shadow-card);
      --rm-head: var(--bg-canvas);
      --rm-tab: var(--ink-primary);
      --rm-active: var(--bg-card);
      --rm-radius: 11px;
    }
    html[data-theme=dark] { color-scheme: dark; }
    html:has(dialog[open]) { overflow: hidden; }
    html, body { overflow-x: clip; }
    [data-mode=simple] #config { padding: 2px; }
    [data-mode=simple] .skins { padding: 3px; }
    [data-mode=simple] .cf-head { padding-bottom: 17px; }
    [data-mode=simple] .cf-head .skins { box-shadow: none; }
    .rm-top { position: sticky; top: 0; z-index: 45; background: var(--rm-head); border-bottom: var(--rm-rule); }
    [data-mode=fun] .rm-top { border-bottom-width: 3px; }
    [data-mode=simple] .rm-top { border-bottom-color: var(--border-hairline); }
    .rm-bar { max-width: 1280px; margin: 0 auto; display: flex; align-items: center; gap: 16px; padding: 0 20px; min-height: 62px; }
    .rm-bar>* { flex-shrink: 0; }
    .rm-bar .nav-pills { flex: 1; min-width: 0; gap: 4px; justify-content: center; padding: 5px 1px; }
    .rm-bar .nav-pills a { font-size: 12px; padding: 5px 7px; }
    [data-mode=fun] .rm-bar .nav-pills a { padding-inline: 4.8px; }
    .rm-bar .brand-mini { white-space: nowrap; padding: 5px 8px; gap: 5px; font-size: 14px; }
    .rm-act,.rm-tools,.skins,.skins button,#settingsToggle,.quit,.cf-tabs button,.u-btn,.chant,.egg-duo button,#again,.g-siren,.cf-head h2 { display: flex; align-items: center; justify-content: center; gap: 6px; flex: none; white-space: nowrap; }
    .rm-act { margin-left: auto; gap: 7px; }
    .rm-act #redactToggle { display: flex; align-items: center; justify-content: center; height: 36px; width: 94px; padding: 0; white-space: nowrap; font-size: 12px; }
    .rm-act .comic-btn { padding: 6px 8px; min-height: 34px; box-shadow: 2px 2px var(--ink); }
    .rm-tools { gap: 10px; position: relative; }
    .rm-tools::before { content: ''; width: 1px; height: 22px; background: var(--rm-line); opacity: .55; margin-right: 3px; }
    .skins,#settingsToggle { height: 36px; color: var(--rm-ink); border: var(--rm-rule); border-radius: var(--rm-radius); background: var(--rm-paper); box-shadow: var(--rm-shadow); }
    .skins { width: 146px; padding: 2px; gap: 2px; justify-content: space-between; }
    .skins button,#settingsToggle { appearance: none; font-family: inherit; font-size: 13px; font-weight: var(--rm-bold); cursor: pointer; line-height: 1; transition: color .15s,background-color .15s; }
    .skins button { flex: 1; gap: 5px; border: 0; border-radius: calc(var(--rm-radius) - 4px); height: 100%; padding: 0; background: none; }
    .skins button:hover,#settingsToggle:hover,.quit:hover { background: var(--rm-tint); }
    .skins button[aria-pressed=true] { color: var(--rm-active); background: var(--rm-tab); }
    #settingsToggle { width: 78px; padding: 0; }
    .rm-tools svg,.rm-dialog svg:not(.guard-art) { display: block; flex-shrink: 0; }
    .rm-bar button:focus-visible,.rm-dialog button:focus-visible,.rm-dialog input:focus-visible,.rm-dialog select:focus-visible,.rm-dialog textarea:focus-visible { outline: 3px solid var(--rm-strong); outline-offset: 2px; }
    .rm-dialog {
      margin: auto; box-sizing: border-box; isolation: isolate; font-family: inherit;
      color: var(--rm-ink); padding: 0; max-width: calc(100vw - 28px);
      max-height: calc(100dvh - 36px); width: 560px; background: var(--rm-paper);
      border: var(--rm-rule); border-radius: 18px; box-shadow: var(--shadow-float);
      overflow: auto; overscroll-behavior: contain; line-height: 1.5;
    }
    .rm-dialog[open] { animation: rm-in .2s cubic-bezier(.2,.85,.22,1); }
    .rm-dialog::backdrop { background: rgba(16,17,19,.46); backdrop-filter: blur(3px); }
    [data-mode=fun] .rm-dialog { border-width: 3px; box-shadow: 7px 7px 0 #141414; }
    [data-mode=fun] .rm-dialog::backdrop { background: rgba(20,20,20,.58); backdrop-filter: blur(1.5px); }
    .rm-dialog :is(button,input,textarea,select) { font-family: inherit; color: inherit; }
    .rm-dialog button { cursor: pointer; }
    .rm-dialog button:disabled { opacity: .45; cursor: default; }
    .cf-head,.g-head { display: flex; align-items: center; gap: 18px; padding: 16px 22px; border-bottom: var(--rm-rule); background: var(--rm-paper); }
    [data-mode=fun] .cf-head { background: var(--yellow); }
    .cf-head h2 { font-size: 19px; line-height: 1.4; gap: 9px; font-weight: var(--rm-bold); margin: 0 auto 0 0; }
    .quit { height: 32px; width: 32px; border-radius: 9px; background: var(--rm-paper); border: var(--rm-rule); padding: 0; }
    [data-mode=fun] .quit { box-shadow: 2px 2px 0 #141414; }
    .cf-body { padding: 0 24px 22px; }
    .cf-tabs { display: flex; gap: 22px; border-bottom: 1px solid var(--rm-line); margin-bottom: 16px; }
    .cf-tabs button { margin: 0 0 -1px; background: none; padding: 15px 2px 12px; border: 0; border-bottom: 3px solid transparent; font-weight: var(--rm-bold); font-size: 14px; color: var(--rm-muted); }
    .cf-tabs button[aria-selected=true] { border-color: var(--rm-strong); color: var(--rm-strong); }
    .cf-tabs button:hover { color: var(--rm-ink); }
    .cf-body [role=tabpanel] { min-height: 190px; }
    .cf-body label { font-size: 14px; font-weight: var(--rm-bold); display: block; }
    .newword,.lab-box { display: flex; align-items: center; gap: 9px; margin-top: 9px; }
    .cf-body input,.cf-body textarea,.cf-body select { border: var(--rm-rule); background: var(--rm-paper); border-radius: var(--rm-radius); font-size: 14px; line-height: 1.5; padding: 9px 11px; height: 42px; min-width: 0; }
    .cf-body input { width: 0; flex: 1; }
    .cf-body select { background-color: var(--rm-tint); max-width: 150px; }
    .cf-body textarea { width: 100%; resize: vertical; min-height: 74px; }
    .cf-body .lab-box { position: relative; }
    .lab-box textarea { padding-right: 106px; }
    .lab-box .u-btn { position: absolute; right: 10px; bottom: 11px; height: 34px; padding: 0 12px; }
    .u-btn { padding: 0 14px; height: 40px; background: var(--rm-paper); border: var(--rm-rule); font-size: 13px; font-weight: var(--rm-bold); border-radius: var(--rm-radius); box-shadow: var(--rm-shadow); }
    .rm-dialog .primary { background: var(--rm-tab); color: var(--rm-active); }
    [data-mode=fun] .rm-dialog .primary { background: var(--yellow); color: #141414; }
    .cf-body .u-btn:hover { filter: brightness(.94); }
    .wordtitle,.cf-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .wordtitle { margin: 16px 0 8px; }
    .wordtitle button,#wordtotal,.examples { font-size: 12px; color: var(--rm-muted); font-weight: 500; }
    .wordtitle button { background: none; padding: 0; border: 0; }
    #mine,#reading { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 13px; background: var(--rm-tint); border-radius: var(--rm-radius); font-size: 13px; color: var(--rm-muted); }
    #mine { min-height: 52px; max-height: 126px; overflow: auto; }
    [data-mode=fun] :is(#mine,#reading) { border: 1.5px dashed var(--rm-line); }
    #mine button,.examples button { background: var(--rm-paper); padding: 4px 8px; border: var(--rm-rule); border-radius: 7px; color: var(--rm-ink); font-size: 12px; }
    #mine button { max-width: 100%; overflow-wrap: anywhere; }
    #mine button:hover,#defaults:enabled:hover { color: var(--rm-strong); }
    .cf-foot { margin-top: 14px; }
    .cf-foot > div { font-size: 12px; }
    #wordNote { color: var(--rm-muted); font-size: 12px; }
    #wordNote.is-error { color: var(--rm-strong); }
    #advancedToggle { font-size: 12px; font-weight: 600; cursor: pointer; border: 0; background: none; padding: 0; color: var(--rm-muted); text-decoration: underline; text-underline-offset: 3px; }
    #lexiconEditor { width: 100%; height: 132px; padding: 9px; resize: vertical; font: 12px/1.5 Menlo,Consolas,monospace; }
    #advanced .editor-actions { display: flex; align-items: center; gap: 10px; margin-top: 6px; }
    #advanced .u-btn { height: 33px; }
    .examples { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 12px 0 15px; }
    .examples button { font-weight: var(--rm-bold); line-height: 1.4; }
    .examples span { margin-right: 3px; }
    .examples button:hover { background: var(--rm-key); }
    #reading { min-height: 68px; gap: 14px; position: relative; }
    #reading>strong { font-size: 32px; line-height: 1; letter-spacing: -.03em; color: var(--rm-ink); font-family: "DIN Alternate",system-ui,sans-serif; }
    #reading.hot>strong { color: var(--rm-strong); }
    #reading>div:not(.concert) { min-width: 80px; flex: 1; overflow-wrap: anywhere; }
    #reading b { color: var(--rm-ink); font-weight: var(--rm-bold); }
    #reading small { display: block; font-size: 12px; margin-top: 2px; }
    #reading .sing-again { background: var(--yellow); color: #141414; border: var(--rm-rule); border-radius: 8px; padding: 6px 9px; font-size: 12px; font-weight: 800; }
    @keyframes rm-in { from { opacity: 0; transform: translateY(8px) scale(.985); } }
    #trendChart>svg,#trendChartContainer>svg { max-width: 100%; }

    [data-theme=light] .ray,[data-theme=dark] .crescent { display: none!important; }
    .theme-icon { display: inline-flex; justify-content: center; align-items: center; flex: none; width: 34px; height: 34px; padding: 0; border: var(--rm-rule); border-radius: var(--rm-radius); background: var(--rm-paper); color: var(--rm-ink); box-shadow: var(--rm-shadow); cursor: pointer; }
    .theme-icon:hover { background: var(--rm-tint); }
    .theme-icon svg { width: 17px; height: 17px; display: block; }

    .tone-row { display: flex; gap: 10px; align-items: center; padding: 15px 0; border-bottom: 1px solid var(--rm-line); color: var(--rm-ink); }
    .tone-row .tone-title { font-size: 14px; font-weight: var(--rm-bold); margin-right: auto; }
    .auto-switch { appearance: none; width: 38px; height: 22px; border: var(--rm-rule); border-radius: 50px; background: var(--rm-key); position: relative; cursor: pointer; padding: 0; flex: none; }
    .auto-switch:before { display: block; content: ""; position: absolute; left: 3px; top: 50%; transform: translateY(-50%); width: 14px; height: 14px; border-radius: 50%; background: var(--rm-muted); transition: transform 140ms ease-out; }
    .auto-switch[aria-checked=true] { background: var(--rm-tab); }
    .auto-switch[aria-checked=true]:before { transform: translate(15px,-50%); background: var(--rm-active); }
    .tone-row label { font-size: 13px; cursor: pointer; }
    .host-tones.skins { width: 268px; display: grid; grid-template-columns: 1fr 1fr 1.65fr; }
    .host-tones.skins button { display: flex; gap: 5px; }
    .host-tones.skins svg { width: 16px; height: 16px; }
    .host-tones.skins button span { margin-left: -2px; }

    /* Dark Theme Palette (higher specificity than html[data-mode=fun]!) */
    html[data-theme="dark"] {
      --bg-canvas: #0B0D11;
      --bg-card: #13161C;
      --bg-subtle: #181C24;
      --bg-muted: #202530;
      --bg-topbar: rgba(11, 13, 17, 0.92);
      --border-hairline: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.16);
      --ink-primary: #F3F4F6;
      --ink-secondary: #9CA3AF;
      --ink-tertiary: #6B7280;
      --accent-red: #F43F5E;
      --accent-rose: #FB7185;
      --accent-red-soft: rgba(244, 63, 94, 0.12);
      --accent-red-tint: rgba(244, 63, 94, 0.22);
      --accent-red-border: rgba(244, 63, 94, 0.35);
      --accent-teal: #2DD4BF;
      --accent-teal-soft: rgba(45, 212, 191, 0.12);
      --accent-yellow: rgba(250, 204, 21, 0.16);
      --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.3), 0 12px 28px -12px rgba(0, 0, 0, 0.5);
      --shadow-float: 0 16px 40px -8px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.08);
      --tooltip-bg: rgba(24, 28, 36, 0.96);
      --tooltip-ink: #F9FAFB;
      --mark-bg: linear-gradient(transparent 58%, rgba(244, 63, 94, 0.34) 58%);
      --heat-0: #1A1E26;
      --heat-1: #3B1822;
      --heat-2: #5C1D2D;
      --heat-3: #882339;
      --heat-4: #BE2846;
      --heat-5: #E11D48;
      --heat-6: #FB7185;
      --card-radius: 20px;
      --card-border-width: 1px;
      --card-border-color: var(--border-hairline);
      --rm-paper: var(--bg-card);
      --rm-ink: var(--ink-primary);
      --rm-muted: var(--ink-secondary);
      --rm-head: var(--bg-topbar);
      --rm-line: var(--border-strong);
      --rm-tint: var(--bg-subtle);
      --rm-key: var(--bg-muted);
      --rm-strong: var(--accent-red);
      --filter-float: 0 18px 46px -8px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.1);
    }
    html[data-theme=dark][data-mode="fun"] {
      --bg: var(--bg-canvas);
      --card: var(--bg-card);
      --card-yellow: var(--accent-yellow);
      --card-red: var(--accent-red-soft);
      --ink: var(--ink-primary);
      --ink-2: var(--ink-secondary);
      --ink-3: var(--ink-tertiary);
      --red: var(--accent-red);
      --teal: var(--accent-teal);
      --orange: var(--accent-rose);
      --yellow: #ffd400;
      --border: 3px solid black;
      --border-thin: 2px solid black;
      --shadow: 6px 6px 0 black;
      --shadow-sm: 4px 4px 0 black;
      --rm-paper: var(--bg-card);
      --rm-ink: var(--ink-primary);
      --rm-muted: var(--ink-secondary);
      --rm-tint: var(--bg-subtle);
      --rm-key: var(--bg-muted);
      --rm-line: var(--border-strong);
      --rm-rule: 2px solid black;
      --rm-tab: var(--yellow);
      --rm-active: #141414;
      --rm-shadow: 3px 3px 0 black;
    }
    html[data-theme=dark][data-mode=fun] .quit { background: var(--bg-card); color: var(--ink-primary); border-color: #000; }
    html[data-theme=dark][data-mode=fun] .quit:hover { background: var(--yellow); color: #141414; }
    html[data-theme=dark][data-mode=fun] body { background-color: var(--bg); background-image: radial-gradient(var(--border-hairline) 1px,transparent 1px); }
    [data-theme=dark][data-mode=fun] :is(.card,.kpi-card,.case-card,.rage-bean-btn) { box-shadow: var(--shadow),inset 0 0 0 1px var(--border-hairline); }
    [data-theme=dark][data-mode=fun] :is(.brand-mini,.nav-pills a,.comic-btn,.meta-box,.finding-item,.method-box,.quit,.modal-box,.chat-bubble,.g-actions button,.egg-duo button) { box-shadow: 3px 3px 0 black; border-color: black; }
    [data-theme=dark][data-mode=fun] :is(.comic-btn,.nav-pills a,.ctrl,.egg-duo #scold,.g-actions #again) { background: var(--bg-muted); color: var(--ink); }
    [data-theme=dark][data-mode=fun] :is(.sticker,.peak-banner,.redact-banner) { border-color: black; box-shadow: 2px 2px 0 black; }
    [data-theme=dark][data-mode=fun] :is(.sticker:not(.sticker-red,.sticker-dark),.redact-banner,.rank-badge,.data-table th,.modal-head,.censor-tape span,.modal-head .modal-sub,.rm-dialog .primary) { color: #141414; }
    [data-theme=dark][data-mode=fun] :is(.sticker-dark,.rx-prescription,.board-head,.danmaku-bar,.comic-tooltip) { background: var(--bg-canvas); color: var(--yellow); }
    [data-theme=dark][data-mode=fun] :is(.brand-mini,.comic-btn[aria-pressed=true]:not(.btn-red),.comic-btn:hover:not(.btn-red),.nav-pills a:hover,#scold:hover,#again:hover) { background: var(--yellow); color: #141414; }
    [data-theme=dark][data-mode=fun] :is(.nav-pills a.active,.sticker-red,.chant,.is-top .rank-badge,.finding-no,.rage-bean-hint,.rx-prescription b,.comic-btn.btn-red[aria-pressed=true],.danmaku-pill) { background: var(--accent-red); color: white; }
    [data-theme=dark][data-mode=fun] :is(.g-head,.cf-head) { background: var(--bg-muted); color: var(--ink); }
    [data-theme=dark][data-mode=fun] .score-num { text-shadow: 5px 5px 0 black; }
    [data-theme=dark][data-mode=fun] .stamp-box { box-shadow: 4px 4px 0 var(--accent-red-border); }
    [data-theme=dark][data-mode=fun] :is(.ci-bar,.ci-whisker,.ci-dot,.board-row,.comp-track,.gauge-track,.gauge-fill,.heat-cell,.finding-no,.rage-bean-hint,.open-case-btn) { border-color: black; }
    [data-theme=dark][data-mode=fun] :is(.chart-foot,.rx-header,.case-context,.method-box,.site-footer,.data-table th,.data-table td) { border-color: var(--border-strong); }
    [data-theme=dark][data-mode=fun] :is(.meta-box,.gauge-box,.chart-box,.method-box) { background: var(--bg-subtle); }
    [data-theme=dark][data-mode=fun] .case-quote mark { color: #141414; }
    [data-theme=dark][data-mode=fun] .board-row.is-top { background: var(--accent-red-soft); }
    [data-theme=dark][data-mode=fun] #trendChart text { fill: var(--ink-2); }
    [data-theme=dark][data-mode=fun] #trendChart line { stroke: var(--border-strong); }
    [data-theme=dark][data-mode=fun] .data-table td { color: var(--ink)!important; }
    [data-theme=dark][data-mode=fun] .g-script h2 { color: var(--ink); text-shadow: 3px 3px 0 var(--accent-red-tint); }
    [data-theme=dark][data-mode=fun] .g-body { background-color: var(--bg-card); background-image: radial-gradient(var(--border-hairline) 1px,transparent 1px); }
    [data-theme=dark][data-mode=fun] .g-script p { background: var(--card); box-shadow: 0 0 10px 4px var(--card); }
    [data-theme=dark][data-mode=fun] .rm-dialog { border-color: black; box-shadow: 7px 7px 0 black; }
    [data-theme=dark][data-mode=fun] .gauge-fill { background: linear-gradient(90deg,var(--yellow),var(--accent-rose),var(--accent-red)); }
    [data-theme=dark][data-mode=fun] #reading .sing-again { color: #141414; }
    [data-theme=dark][data-mode=fun] .delta-down { background: var(--accent-teal-soft); color: var(--accent-teal); }
    [data-theme=dark][data-mode=fun] .rm-bar .nav-pills a.active,[data-theme=dark][data-mode=fun] .rm-sub .nav-pills a.active { background: var(--accent-red); color: white; }

    /* Unified Time & Source Filter Bar */
    :root { --filter-font: var(--sans, "PingFang SC", system-ui, sans-serif); --filter-float: 0 14px 40px -8px rgba(17, 24, 39, 0.2), 0 2px 6px rgba(17, 24, 39, 0.08); }
    .scopeBar { --filter-height: 40px; --filter-icon: 15px; --filter-chev: 13px; --filter-text: 12.5px; margin-left: auto; display: flex; align-items: center; gap: 8px; color: var(--rm-ink); flex-shrink: 0; }
    [data-mode=simple] .scopeBar { --filter-height: 38px; }
    [data-mode=simple] .report-badges { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
    .scTabs, .scopeTrigger, #scMenu, #srcMenu { border: var(--rm-rule); border-radius: var(--rm-radius); color: var(--rm-ink); background: var(--rm-paper); box-shadow: var(--rm-shadow); font-family: var(--filter-font); font-weight: var(--rm-bold); font-size: 12.5px; }
    [data-theme=dark][data-mode=fun] :is(.scTabs, .scopeTrigger, #scMenu, #srcMenu) { box-shadow: 3px 3px 0 #000, inset 0 0 0 1px rgba(255, 255, 255, 0.08); }
    .scTabs { display: inline-flex; align-items: stretch; padding: 3px; gap: 2px; height: var(--filter-height); }
    [data-mode=fun] .scTabs { background: var(--rm-tint); }
    [data-mode=fun] .scTabs button:hover:not(:disabled):not([aria-pressed=true]) { background: rgba(255, 212, 0, 0.42); }
    [data-mode=fun][data-theme=dark] .scTabs button:hover:not(:disabled):not([aria-pressed=true]) { background: var(--bg-muted); color: var(--ink-primary); }
    .scTabs button, #scMenu button, .scopeTrigger { cursor: pointer; line-height: 1.25; white-space: nowrap; transition: background-color .14s, color .14s, border-color .14s; }
    .scTabs button, #scMenu button { color: inherit; background: none; box-shadow: none; border: 0; font: inherit; }
    .scTabs button { border-radius: calc(var(--rm-radius) - 4px); padding: 0 12px; min-height: 30px; }
    #scMenu button:hover:not(:disabled) { background: var(--rm-key); }
    [data-theme=dark][data-mode=fun] #scMenu button:hover:not(:disabled) { background: var(--bg-muted); color: var(--ink-primary); }
    .scTabs button[aria-pressed=true] { background: var(--rm-tab); color: var(--rm-active); }
    .scTabs button:disabled { opacity: .45; cursor: not-allowed; }
    [data-mode=simple] .scTabs { background: var(--bg-muted); box-shadow: none; border-color: var(--border-hairline); }
    [data-mode=simple] .scTabs button { color: var(--ink-secondary); }
    [data-mode=simple] .scTabs button:hover:not(:disabled) { color: var(--ink-primary); }
    [data-mode=simple] .scTabs button[aria-pressed=true] { background: var(--bg-card); color: var(--ink-primary); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }
    [data-mode=simple][data-theme=dark] .scTabs button[aria-pressed=true] { background: #2A3140; color: #F9FAFB; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45), inset 0 0 0 1px rgba(255, 255, 255, 0.12); }

    .scopeBar .scopeTrigger { display: inline-flex; align-items: center; justify-content: center; gap: 6px; box-sizing: border-box; flex: none; width: auto; min-width: 0; max-width: 196px; height: var(--filter-height); padding: 0 11px; font-size: var(--filter-text); line-height: 1.2; appearance: none; margin: 0; text-align: center; position: relative; }
    .scopeTrigger > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
    .scopeTrigger svg { flex-shrink: 0; }
    .scopeTrigger svg:first-child { width: var(--filter-icon); height: var(--filter-icon); }
    .scopeTrigger svg:last-child { width: var(--filter-chev); height: var(--filter-chev); transition: transform .14s ease-out; }
    .scopeTrigger[aria-expanded=true] svg:last-child { transform: rotate(180deg); }
    .scopeTrigger:is([aria-pressed=true], .is-filtered, [aria-expanded=true]) { color: var(--rm-active); background: var(--rm-tab); }
    [data-mode=fun] .scopeTrigger:is([aria-pressed=true], .is-filtered),
    [data-mode=fun] .scopeTrigger[aria-expanded=true]:is([aria-pressed=true], .is-filtered) { background: var(--yellow); color: #141414; border-color: #141414; }
    [data-mode=fun][data-theme=dark] .scopeTrigger:is([aria-pressed=true], .is-filtered),
    [data-mode=fun][data-theme=dark] .scopeTrigger[aria-expanded=true]:is([aria-pressed=true], .is-filtered) { background: var(--yellow); color: #141414; border-color: #000; }
    [data-mode=fun] .scopeTrigger[aria-expanded=true]:not([aria-pressed=true]):not(.is-filtered) { background: var(--yellow); color: #141414; }
    [data-mode=simple] .scopeTrigger:is([aria-pressed=true], .is-filtered),
    [data-mode=simple] .scopeTrigger[aria-expanded=true]:is([aria-pressed=true], .is-filtered) { background: var(--accent-red-soft); border-color: var(--accent-red-border); color: var(--accent-red); font-weight: 600; }
    [data-mode=simple] .scopeTrigger[aria-expanded=true]:not([aria-pressed=true]):not(.is-filtered) { background: var(--bg-muted); color: var(--ink-primary); border-color: var(--border-strong); }
    [data-mode=fun] :is(#scMenu, #srcMenu) { border-width: 2.5px; border-radius: 12px; box-shadow: 5px 5px 0 #141414; }
    [data-mode=fun][data-theme=dark] :is(#scMenu, #srcMenu) { border-color: #000; box-shadow: 5px 5px 0 #000, inset 0 0 0 1px rgba(255, 255, 255, 0.1); }
    @media (hover: hover) {
      .scopeTrigger:where(:not(:disabled, [aria-expanded=true], .is-filtered, [aria-pressed=true])):hover { background: var(--rm-key); }
      [data-theme=dark][data-mode=fun] .scopeTrigger:where(:not(:disabled, [aria-expanded=true], .is-filtered, [aria-pressed=true])):hover { background: var(--bg-muted); color: var(--ink-primary); }
    }
    .scopeTrigger:disabled { opacity: .5; cursor: not-allowed; box-shadow: none; }
    .scopeTrigger:focus-visible, .scTabs button:focus-visible, #scMenu button:focus-visible { outline: 2.5px solid var(--rm-strong); outline-offset: 2px; }

    #scMenu { position: fixed; z-index: 120; padding: 6px; width: min(334px, calc(100vw - 20px)); max-height: calc(100dvh - 16px); overflow: auto; box-sizing: border-box; overscroll-behavior-y: contain; }
    [data-mode=simple] #scMenu { box-shadow: var(--filter-float); }
    #scMenu.wide > .sc-preset-btn { display: none; }
    #scMenu .sc-preset-btn { width: 100%; padding: 0 10px; height: 38px; display: grid; align-items: center; grid-template-columns: max-content 1fr 16px; gap: 10px; text-align: left; border-radius: 7px; }
    #scMenu .sc-preset-btn small { font-size: 11px; font-weight: 500; opacity: .76; text-align: right; font-variant-numeric: tabular-nums; }
    #scMenu .sc-preset-btn[aria-pressed=false] b { visibility: hidden; }
    #scMenu .sc-preset-btn[aria-pressed=true] { background: var(--rm-tab); color: var(--rm-active); }
    [data-mode=simple] #scMenu .sc-preset-btn[aria-pressed=true] { background: var(--accent-red-soft); color: var(--accent-red); }
    #dateForm { padding: 10px 6px 6px; border-top: 1px solid var(--rm-line); margin-top: 5px; }
    #scMenu.wide #dateForm { border: 0; margin-top: 0; padding-top: 6px; }
    #scMenu .dateKind, #scMenu .dateActs, .dateInputs { display: flex; gap: 8px; align-items: center; }
    #scMenu #dateForm button { display: flex; align-items: center; justify-content: center; height: 34px; font-size: 12.5px; font-weight: var(--rm-bold); cursor: pointer; border-radius: 7px; flex: 1; }
    #scMenu .dateKind { border: var(--rm-rule); padding: 3px; background: var(--rm-tint); border-radius: var(--rm-radius); gap: 3px; }
    #scMenu .dateKind button { height: 28px; }
    #scMenu .dateKind button[aria-pressed=true] { background: var(--rm-tab); color: var(--rm-active); }
    [data-mode=simple] #scMenu .dateKind { background: var(--bg-muted); border-color: var(--border-hairline); }
    [data-mode=simple] #scMenu .dateKind button[aria-pressed=true] { background: var(--bg-card); color: var(--ink-primary); box-shadow: 0 1px 3px rgba(0,0,0,0.12); }
    [data-mode=simple][data-theme=dark] #scMenu .dateKind button[aria-pressed=true] { background: #2A3140; color: #F9FAFB; }
    #scMenu #dateApply { background: var(--rm-tab); color: var(--rm-active); }
    #scMenu #dateReset { border: var(--rm-rule); background: var(--rm-paper); color: var(--rm-ink); }
    .dateInputs { margin: 12px 0 10px; align-items: flex-start; }
    .dateInputs label { display: grid; gap: 5px; flex: 1; min-width: 0; font-size: 11.5px; color: var(--rm-muted); font-weight: 600; }
    .dateInputs input { display: block; box-sizing: border-box; padding: 6px 8px; font-size: 12.5px; min-width: 0; width: 100%; min-height: 36px; border-radius: 7px; border: var(--rm-rule); background: var(--rm-paper); color: var(--rm-ink); font-family: var(--filter-font); }
    #dateErr { margin: 0 0 8px; font-size: 11.5px; color: var(--rm-strong); font-weight: 600; }
    #dateErr:empty, #dateToLabel[hidden] { display: none !important; }

    #srcMenu { position: fixed; z-index: 120; width: min(286px, calc(100vw - 20px)); max-height: calc(100dvh - 16px); overflow: auto; box-sizing: border-box; padding: 6px; overscroll-behavior-y: contain; }
    [data-mode=simple] #srcMenu { box-shadow: var(--filter-float); }
    #srcMenu[hidden], #scMenu[hidden] { display: none !important; }
    .src-head { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px 8px; border-bottom: 1px solid var(--rm-line); margin-bottom: 4px; font-size: 11.5px; color: var(--rm-muted); }
    .src-head b { color: var(--rm-ink); font-weight: var(--rm-bold); font-size: 12px; }
    .src-list { display: flex; flex-direction: column; gap: 2px; }
    .src-row { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border-radius: calc(var(--rm-radius) - 3px); cursor: pointer; transition: background .12s ease; user-select: none; }
    .src-row:hover { background: var(--rm-tint); }
    [data-mode=fun] .src-row:hover { background: var(--rm-key); }
    [data-theme=dark][data-mode=fun] .src-row:hover { background: var(--bg-muted); }
    .src-check-box { width: 17px; height: 17px; border-radius: 5px; border: var(--rm-rule); background: var(--rm-paper); display: grid; place-items: center; flex-shrink: 0; transition: background .12s, border-color .12s; }
    .src-row.is-checked .src-check-box { background: var(--rm-tab); border-color: var(--rm-tab); color: var(--rm-active); }
    [data-mode=simple] .src-row.is-checked .src-check-box { background: var(--accent-red); border-color: var(--accent-red); color: #fff; }
    .src-row.is-locked .src-check-box { opacity: .65; }
    .src-check-box svg { width: 12px; height: 12px; opacity: 0; transition: opacity .1s; }
    .src-row.is-checked .src-check-box svg { opacity: 1; }
    .src-main { display: flex; flex-direction: column; min-width: 0; flex: 1; line-height: 1.25; }
    .src-name { font-size: 12.5px; font-weight: var(--rm-bold); color: var(--rm-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .src-meta { font-size: 10.5px; font-weight: 500; color: var(--rm-muted); font-variant-numeric: tabular-nums; }
    .src-row.is-empty .src-name { opacity: .55; }
    .src-solo { padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: var(--rm-bold); border: 1px solid var(--rm-line); background: var(--rm-paper); color: var(--rm-ink); opacity: 0; pointer-events: none; transition: opacity .12s, background .12s, color .12s; flex-shrink: 0; cursor: pointer; }
    .src-row:hover .src-solo, .src-row:focus-within .src-solo, .src-solo:focus-visible { opacity: 1; pointer-events: auto; }
    @media (hover: none) { .src-solo { opacity: .88; pointer-events: auto; } }
    .src-solo:hover { background: var(--rm-tab); color: var(--rm-active); border-color: var(--rm-tab); }
    [data-mode=fun] .src-row:hover .src-solo { background: var(--rm-paper); color: var(--rm-ink); }
    [data-mode=fun] .src-row:hover .src-solo:hover { background: #141414; color: #FFD400; }
    .src-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--rm-line); }
    .src-foot-hint { font-size: 10.5px; color: var(--rm-muted); padding-left: 4px; }
    .src-reset-btn { padding: 5px 10px; border-radius: 7px; font-size: 11.5px; font-weight: var(--rm-bold); border: var(--rm-rule); background: var(--rm-paper); color: var(--rm-ink); cursor: pointer; }
    .src-reset-btn:hover:not(:disabled) { background: var(--rm-tab); color: var(--rm-active); }
    .src-reset-btn:disabled { opacity: .4; cursor: default; }

    /* Honest Degradation & Fun Hero Side-by-Side Layout */
    #heroMeter[hidden], #gaugeBox[hidden], #noModels[hidden] { display: none !important; }
    #levelSticker.scNeutral, #widgetLevelBadge.scNeutral { background: var(--rm-tint) !important; color: var(--rm-ink) !important; border-color: var(--rm-line) !important; }
    .scNeutral .pulse-dot, .scNeutral .blink-dot { display: none !important; }
    #heroDeltaLine { line-height: 1.65; text-wrap: pretty; }
    [data-mode=fun] .hero-center { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 20px; }
    [data-mode=fun] .hero-center > div:first-child { min-width: 0; }
    [data-mode=fun] .egg-duo { flex-wrap: wrap; }
    @media (max-width: 560px) {
      [data-mode=fun] .hero-center { grid-template-columns: minmax(0, 1fr); justify-items: center; text-align: center; }
      [data-mode=fun] .hero-center > div:first-child { display: flex; flex-direction: column; align-items: center; }
      [data-mode=fun] .egg-duo { justify-content: center; }
    }

    /* Drill-Down Chip & 24h Single-Day Heatmap */
    #drillChipWrap { display: inline-flex; align-items: center; gap: 6px; margin-left: 8px; vertical-align: middle; }
    #drillChipWrap:empty { display: none; }
    .drill-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: var(--rm-bold); background: var(--accent-red-soft, #FFE5E5); color: var(--rm-strong); border: 1.5px solid var(--rm-strong); }
    .drill-chip button { background: none; border: 0; padding: 0 2px; font: inherit; color: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
    .trend-bar-hit { cursor: pointer; }
    .trend-bar-hit:hover { opacity: .88; }
    .heat-24h { display: grid; grid-template-columns: repeat(24, minmax(18px, 1fr)); gap: 5px; align-items: end; padding: 16px 4px 6px; min-width: 520px; }
    .heat-24h-col { display: flex; flex-direction: column; align-items: center; gap: 6px; cursor: pointer; }
    .heat-24h-val { font-family: var(--num, "DIN Alternate", sans-serif); font-size: 11px; font-weight: 800; color: var(--rm-ink); min-height: 14px; line-height: 1; }
    .heat-24h-col.is-peak .heat-24h-val { color: var(--rm-strong); }
    .heat-24h-track { width: 100%; height: 104px; display: flex; align-items: flex-end; justify-content: center; background: var(--heat-0, rgba(0, 0, 0, 0.04)); border-radius: 6px; padding: 2px; }
    [data-mode=fun] .heat-24h-track { border: 1.5px solid rgba(20, 20, 20, 0.25); }
    [data-theme=dark][data-mode=fun] .heat-24h-track { border-color: rgba(255, 255, 255, 0.1); }
    .heat-24h-fill { width: 100%; border-radius: 4px; min-height: 3px; transition: height .25s ease, transform .12s ease; }
    .heat-24h-col:hover .heat-24h-fill { transform: scaleY(1.04); }
    .heat-24h-col.is-peak .heat-24h-fill { box-shadow: 0 0 0 2px var(--rm-strong); }
    [data-mode=fun] .heat-24h-col.is-peak .heat-24h-fill { box-shadow: 0 0 0 2px #141414, 0 0 0 4px #FFD400; }
    .heat-24h-hr { font-family: var(--num, "DIN Alternate", sans-serif); font-size: 10px; font-weight: 700; color: var(--rm-muted); }
    .sample-pill-fun { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px; font-size: 10px; font-weight: 800; border: 1.5px dashed var(--rm-line); background: var(--rm-tint); color: var(--rm-muted); }
    .board-row.is-small { opacity: .84; }

    /* Settings Dialog Extensions (#config) */
    #config.rm-dialog { height: auto; min-height: 0; max-height: min(690px, calc(100dvh - 32px)); }
    .scPrefs { padding: 14px 0; border-bottom: 1px solid var(--rm-line); color: var(--rm-ink); }
    .scPrefs-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
    .scPrefs h3 { font-size: 14px; font-weight: var(--rm-bold); margin: 0; line-height: 1.4; }
    .scPrefs-remember { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; color: var(--rm-muted); font-weight: 600; }
    .scPrefs .scTabs { display: flex; width: 100%; height: auto; }
    .scPrefs .scTabs button { flex: 1; padding: 6px 4px; min-height: 33px; font-size: 12.5px; }
    .scPrefs-sub { margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--rm-line); }
    .scPrefs-sub h4 { font-size: 12.5px; font-weight: var(--rm-bold); margin: 0 0 8px; color: var(--rm-ink); }
    .scPrefs-help { color: var(--rm-muted); line-height: 1.55; margin: 8px 0 0; font-size: 11.5px; font-weight: 500; }

    /* Shared floating data-tip (prevents compact.html leak) */
    .rage-tip { position: fixed; z-index: 1000; max-width: 286px; padding: 8px 11px; border-radius: 10px; background: var(--tooltip-bg, #141414); color: var(--tooltip-ink, #FFFFFF); border: 1.5px solid rgba(255, 255, 255, 0.14); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35); font-size: 11.5px; font-weight: 600; line-height: 1.5; opacity: 0; transform: translateY(4px); pointer-events: none; transition: opacity 0.12s ease, transform 0.12s ease; }
    [data-mode=fun] .rage-tip { background: #141414; color: #FFFFFF; border: 2px solid #FFD400; box-shadow: 4px 4px 0 #E61C24; font-weight: 700; }
    .rage-tip.show { opacity: 1; transform: translateY(0); }

    /* Compact Desktop Widget Filter Controls */
    html[data-mode] .compact .scopeBar { --filter-height: 28px; --filter-icon: 15px; gap: 6px; margin: 0 auto 0 8px; }
    .compact .scopeBar .scopeTrigger { min-width: 28px; width: 28px; height: 28px; padding: 0; border-radius: 7px; box-shadow: none; }
    .compact .scopeTrigger :is(span, svg:last-child) { display: none; }
    .compact .scopeTrigger.is-filtered::after,
    .compact .scopeTrigger[aria-pressed=true]::after { content: ""; position: absolute; top: -3px; right: -3px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent-red); border: 1.5px solid var(--bg-card); }
    .compact :is(.hero-title, #widgetLevelBadge) { white-space: nowrap; flex-shrink: 0; }
    .compact #brandWeek { font-size: 10px; white-space: nowrap; max-width: 145px; overflow: hidden; text-overflow: ellipsis; }
    .compact #brandWeek.is-filtered { color: var(--accent-red); font-weight: 600; }
    .compact #config.rm-dialog { max-height: min(580px, calc(100dvh - 24px)); }
    .compact .scPrefs .scTabs button { font-size: 11px; padding: 5px 2px; }

    /* Easter Egg Console, Satirical Guard, Roast Modal & Explosive Shout Card */
    #eggDanmaku { position: fixed; top: calc(var(--bar-h, 62px) + 42px); left: 0; right: 0; height: 164px; z-index: 40; pointer-events: none; overflow: hidden; }
    [data-mode=simple] #eggDanmaku { top: calc(var(--bar-h, 62px) + 10px); }
    .compact #eggDanmaku { top: 88px; }
    .egg-dm-item { position: absolute; left: 100%; white-space: nowrap; background: #141414; color: #FFD400; border: 2px solid #FFD400; border-radius: 999px; padding: 5px 14px; font-size: 13.5px; font-weight: 850; box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.35); animation: eggDmFly linear forwards; }
    [data-mode=simple] .egg-dm-item { background: rgba(17, 24, 39, 0.94); color: #F9FAFB; border: 1px solid rgba(255, 255, 255, 0.18); font-weight: 650; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25); }
    @keyframes eggDmFly { from { transform: translateX(0); } to { transform: translateX(calc(-100vw - 120%)); } }
    [data-mode=fun] .egg-duo .roast-trigger { background: var(--yellow); color: #141414; }
    [data-mode=fun] .egg-duo .roast-trigger:hover { background: #ffe033; }
    [data-theme=dark][data-mode=fun] .egg-duo .roast-trigger { background: var(--yellow); color: #141414; border-color: #000; }
    .egg-card { border: var(--rm-rule); border-radius: var(--rm-radius); background: var(--rm-tint); padding: 2px 12px; margin-bottom: 12px; }
    [data-mode=fun] .egg-card { box-shadow: var(--rm-shadow); }
    .egg-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 0; font-size: 13px; font-weight: var(--rm-bold); color: var(--rm-ink); }
    .egg-switch-row + .egg-switch-row { border-top: 1px dashed var(--rm-line); }
    .egg-actions { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
    .egg-act-btn { width: 100%; display: flex; align-items: center; gap: 8px; padding: 10px 13px; border: var(--rm-rule); border-radius: var(--rm-radius); background: var(--rm-paper); color: var(--rm-ink); font-size: 13px; font-weight: var(--rm-bold); text-align: left; box-shadow: var(--rm-shadow); transition: transform .12s ease; }
    .egg-act-btn:hover { transform: translate(-1px, -1px); }
    .egg-act-btn:active { transform: translate(1px, 1px); }
    .egg-act-btn.is-red { background: var(--rm-strong); color: #fff; border-color: #141414; }
    [data-mode=simple] .egg-act-btn.is-red { border-color: transparent; }
    .egg-act-btn.is-yellow { background: #FFD400; color: #141414; border-color: #141414; }
    [data-mode=simple][data-theme=dark] .egg-act-btn.is-yellow { background: #FACC15; color: #111827; border-color: rgba(250, 204, 21, 0.45); }
    .egg-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-bottom: 10px; }
    .egg-stat { border: var(--rm-rule); border-radius: var(--rm-radius); background: var(--card-yellow, var(--rm-tint)); padding: 9px 6px; text-align: center; }
    [data-mode=fun] .egg-stat { box-shadow: 2px 2px 0 #141414; }
    [data-theme=dark][data-mode=fun] .egg-stat { background: var(--bg-subtle); box-shadow: 2px 2px 0 #000; }
    .egg-stat b { display: block; font-family: var(--num, "DIN Alternate", sans-serif); font-size: 22px; font-weight: 900; line-height: 1.15; color: var(--rm-ink); font-variant-numeric: tabular-nums; }
    .egg-stat span { display: block; margin-top: 2px; font-size: 11px; color: var(--rm-muted); font-weight: 600; }
    .egg-note { margin: 0; font-size: 11.5px; line-height: 1.65; color: var(--rm-muted); }
    #roastDialog { width: min(560px, calc(100vw - 24px)); }
    .roast-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: var(--rm-rule); background: var(--rm-paper); }
    [data-mode=fun] .roast-head { background: #FFD400; color: #141414; }
    [data-theme=dark][data-mode=fun] .roast-head { background: var(--bg-muted); color: var(--ink-primary); }
    .roast-kicker { font-size: 11px; font-weight: 800; letter-spacing: 0.08em; color: var(--rm-strong); text-transform: uppercase; }
    [data-mode=fun] .roast-head .roast-kicker { color: #B80000; }
    [data-theme=dark][data-mode=fun] .roast-head .roast-kicker { color: #FFD400; }
    .roast-head h3 { margin: 3px 0 0; font-size: 18px; font-weight: 900; line-height: 1.3; }
    .roast-body { padding: 16px 20px 20px; max-height: min(68dvh, 520px); overflow-y: auto; }
    .roast-list { margin: 0 0 14px; padding: 0; list-style: none; display: grid; gap: 6px; }
    .roast-list li { padding: 7px 11px; font-size: 13px; font-weight: 700; line-height: 1.45; border-left: 4px solid var(--rm-strong); background: var(--rm-tint); border-radius: 0 8px 8px 0; color: var(--rm-ink); }
    .roast-list li b { color: var(--rm-strong); font-weight: 900; }
    .roast-list li.roast-finale { border-left-color: #141414; background: #FFD400; color: #141414; font-weight: 900; }
    [data-mode=simple][data-theme=dark] .roast-list li.roast-finale { background: rgba(250, 204, 21, 0.2); color: #FDE047; border-left-color: #FACC15; }
    .roast-foot { margin: 0 0 14px; font-size: 11.5px; line-height: 1.65; color: var(--rm-muted); }
    .roast-btns { display: flex; gap: 10px; flex-wrap: wrap; }
    .roast-btns .u-btn { flex: 1; min-width: 140px; }
    .roast-btns .u-btn.is-red { background: var(--rm-strong); color: #fff; border-color: #141414; }
    .guard-stamp-tag { display: inline-block; margin-bottom: 8px; padding: 2px 8px; border: 2px dashed var(--rm-strong); border-radius: 6px; color: var(--rm-strong); font-size: 11px; font-weight: 900; transform: rotate(-1.5deg); }
    #guard .g-actions { flex-wrap: wrap; }
    #guard .g-actions .chant { min-width: 210px; }

    .roast-stage { position: fixed; inset: 0; z-index: 230; pointer-events: none; display: grid; place-items: center; padding: 16px; overflow: hidden; font-family: var(--filter-font); }
    .roast-yell { pointer-events: auto; background: #FFD400; color: #141414; border: 4px solid #141414; border-radius: 16px; box-shadow: 8px 8px 0 #141414; max-width: min(620px, 92vw); padding: 18px 26px 20px; text-align: center; transform: rotate(-2.5deg); animation: roastPop 2.6s cubic-bezier(0.18, 0.88, 0.3, 1.12) forwards; }
    .roast-yell.is-defy { background: #FFE5E5; border-color: #141414; box-shadow: 8px 8px 0 #E61C24; }
    .roast-yell small { display: inline-block; font-size: 13px; font-weight: 900; background: #141414; color: #FFD400; padding: 3px 12px; border-radius: 6px; letter-spacing: 0.04em; margin-bottom: 10px; }
    .roast-yell strong { display: block; color: #E61C24; font-size: clamp(22px, 3.6vw, 38px); font-weight: 950; line-height: 1.28; letter-spacing: -0.02em; text-shadow: 2px 2px 0 #141414; }
    .roast-yell-acts { margin-top: 14px; display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
    .roast-yell-acts button { padding: 6px 13px; border-radius: 8px; border: 2.5px solid #141414; box-shadow: 3px 3px 0 #141414; font-size: 12.5px; font-weight: 900; background: #fff; color: #141414; cursor: pointer; }
    .roast-yell-acts button.is-hot { background: #E61C24; color: #fff; }
    .roast-yell-acts button.is-yellow { background: #FFD400; color: #141414; }
    .roast-yell-acts button:hover { transform: translate(-1px, -1px); }
    .roast-yell.is-stay { animation: roastStayIn 0.24s cubic-bezier(0.18, 0.9, 0.3, 1.15) forwards; }
    @keyframes roastStayIn { 0% { opacity: 0; transform: scale(0.55) rotate(3deg); } 100% { opacity: 1; transform: scale(1) rotate(-2deg); } }
    @keyframes roastPop { 0% { opacity: 0; transform: scale(0.5) rotate(3deg); } 10% { opacity: 1; transform: scale(1.06) rotate(-3deg); } 16%, 84% { opacity: 1; transform: scale(1) rotate(-2deg); } 100% { opacity: 0; transform: translateY(-18px) scale(0.95) rotate(-2deg); } }
    .compact .roast-yell { padding: 14px 16px; max-width: calc(100vw - 24px); }
    .compact .roast-yell strong { font-size: 20px; }

    /* Shared spark particle keyframes for simple mode too */
    .rm-sparks { position: fixed; inset: 0; z-index: 225; pointer-events: none; overflow: hidden; }
    .rm-sparks .rage-particle { position: absolute; white-space: nowrap; font-weight: 900; font-size: 20px; animation: rm-fly 0.95s cubic-bezier(.18,.7,.4,1) forwards; }
    .rm-sparks .word-spark { font-size: 14px; background: #FFD400; border: 2px solid #141414; color: #141414; box-shadow: 2px 2px #141414; padding: 4px 8px; border-radius: 7px; animation-duration: 1.2s; }
    .rm-sparks .word-spark:nth-child(3n+1) { color: #fff; background: #E61C24; }
    @keyframes rm-fly { 0% { transform: translate(-50%,-50%) scale(.52); opacity: 0; } 10% { opacity: 1; } 55% { transform: translate(var(--tx),var(--ty)) scale(1.01) rotate(var(--rot)); opacity: 1; } 100% { transform: translate(var(--tx),calc(var(--ty) + 12px)) scale(.94) rotate(var(--rot)); opacity: 0; } }

    /* Responsive Toolbars & Filter Bar */
    @media(min-width:1211px) and (max-width:1279px) {
      .rm-bar { gap: 11px; padding: 0 14px; }
      [data-mode=fun] .rm-bar { gap: 8px; }
      .rm-bar .nav-pills { gap: 3px; }
      .rm-bar .nav-pills a { padding-inline: 5px; }
      [data-mode=fun] .rm-bar .nav-pills a { padding-inline: 3px; }
      .rm-act .comic-btn { padding-inline: 6px; }
    }
    @media(max-width:1210px) {
      .rm-bar { flex-wrap: wrap; row-gap: 0; min-height: 0; }
      .rm-bar .nav-pills { order: 5; flex: 0 0 100%; justify-content: flex-start; gap: 7px; max-width: 100%; padding: 0 2px 11px; }
      [data-mode=fun] .rm-bar .nav-pills a { padding-inline: 7px; }
      .rm-bar .rm-tools { height: 62px; }
      .rm-tools::before { display: none; }
      html[data-mode=fun] { --bar-h: 105px; }
    }
    @media(max-width:1120px) {
      .scopeBar .scTabs { display: none; }
      .scopeBar, [data-mode=simple] .scopeBar { --filter-height: 36px; }
    }
    @media(max-width:740px) {
      html[data-mode=fun],html[data-mode=simple] { --bar-h: 58px; }
      .rm-bar { gap: 6px; padding: 0 14px; flex-wrap: nowrap; height: 58px; }
      .rm-bar .rm-tools { height: auto; margin-left: auto; gap: 8px; }
      .rm-tools .skins,.cf-head .skins { width: 130px; }
      .rm-tools #settingsToggle { width: 68px; }
      .rm-tools .skins button,.cf-head .skins button { font-size: 12px; gap: 3px; }
      .rm-tools .skins svg,.cf-head .skins svg { width: 14px; }
      .rm-bar .brand-mini { border: 0; background: none; box-shadow: none; padding: 0; gap: 4px; font-size: 13px; }
      .rm-bar>div:first-child { gap: 6px; }
      .rm-bar>div:first-child .text-sm { font-size: 12px; }
      .rm-bar>div:first-child .text-\[11px\] { display: none; }
      .rm-bar>div:first-child .w-10 { width: 28px; height: 30px; background: transparent; box-shadow: none; border: 0; }
      .rm-sub { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 9px; padding: 9px 14px 11px; background: var(--rm-head); border-bottom: var(--rm-rule); }
      .rm-sub .nav-pills { width: 100%; padding: 2px 1px; order: 1; }
      .rm-sub .rm-act { margin: 0 0 0 auto; gap: 9px; }
      [data-mode=simple] .rm-sub { justify-content: flex-end; padding: 11px 14px 3px; border: none; }
      .rm-sub .rm-act .comic-btn { padding: 4px 8px; }
      .masthead-top { row-gap: 10px; }
      .scPrefs .scTabs button { font-size: 11.5px; padding: 5px 2px; }
      .cf-body { padding: 0 15px 18px; }
      [data-mode=simple] .cf-head { padding-bottom: 14px; }
      .cf-head { padding: 13px 15px; gap: 11px; }
      .cf-head h2 { font-size: 17px; gap: 6px; }
      .cf-tabs { gap: 16px; }
      .cf-tabs button { font-size: 13px; }
      .examples>span { display: none; }
      .newword { display: grid; grid-template-columns: minmax(0,1fr) auto; }
      .newword select { grid-column: 1 / -1; width: 100%; max-width: none; }
      .newword input { width: 100%; }
      .cf-body label { font-size: 13px; }
      .cf-body textarea { min-height: 100px; padding-right: 10px; padding-bottom: 47px; }
      #reading { gap: 10px; padding: 11px; }
      .cf-body textarea,.cf-body input { font-size: 16px; }
      .rm-dialog { max-width: calc(100vw - 28px); }
    }
    @media(max-width:699px) {
      [data-mode=simple] .report-badges { flex-direction: column; align-items: stretch; width: 100%; gap: 10px; }
      .scopeBar:not(.compact *) { margin: 0; display: flex; flex-wrap: wrap; width: 100%; --filter-text: 12px; gap: 8px; }
      .scopeBar:not(.compact *) .scopeTrigger { flex: 1 1 0; min-width: 0; max-width: none; padding: 0 10px; }
    }
    @media(max-width:520px) {
      .host-tones.skins { width: 211px; grid-template-columns: repeat(3,1fr); }
      .host-tones.skins button { font-size: 12px; }
      .host-tones.skins button span { display: none; }
    }
    @media(max-width:382px) {
      .rm-bar { padding: 0 10px; }
      .rm-bar .brand-mini>span:first-child,.rm-bar>div:first-child .w-10 { display: none; }
      .rm-bar>div:first-child .text-sm,.rm-bar .brand-mini { font-size: 12px; }
      .rm-bar .rm-tools .skins { width: 112px; }
      .rm-tools .skins svg,.cf-head h2 svg { display: none; }
    }
    @media(max-width:360px) {
      .rm-sub .rm-act { gap: 5px; }
      .rm-sub .rm-act .comic-btn { padding: 3px 4px; font-size: 11px; }
      .rm-sub .rm-act #redactToggle { width: 76px; }
    }
    @media(max-width:340px) {
      .rm-tools .skins { width: 96px!important; }
      .rm-tools #settingsToggle { width: 60px; }
      .rm-bar .brand-mini,.rm-bar>div:first-child .text-sm { font-size: 11px; }
      .cf-head { gap: 7px; padding-inline: 10px; }
    }
    @media(prefers-reduced-motion:reduce) {
      * { animation: none!important; transition: none!important; scroll-behavior: auto!important; }
    }
  </style>`);

  // ---------- Appearance (Light / Dark / System / NovaDesk) ----------
  const systemTheme = matchMedia("(prefers-color-scheme: dark)");
  const themeKey = offline ? "rage-novadesk-theme" : "rage-theme";
  const fallback = offline ? "auto" : "light";
  const validTone = (value) => ["light", "dark", "auto"].includes(value);
  let appearance = !offline && validTone(window.rageAppearance) ? window.rageAppearance : fallback;
  try {
    const saved = localStorage.getItem(themeKey);
    if (validTone(saved)) appearance = saved;
  } catch (_) { /* sandboxed frame */ }

  function renderAppearance() {
    const followsDark = offline ? globalThis.novadesk?.theme?.dark : systemTheme.matches;
    const dark = appearance === "auto" ? (followsDark ?? systemTheme.matches) : appearance === "dark";
    const theme = dark ? "dark" : "light";
    const changed = root.dataset.theme !== theme;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    if (compact) root.dataset.variant = mode === "fun" ? "comic" : "editorial-" + theme;
    for (const button of document.querySelectorAll(".theme-icon")) {
      button.title = dark ? "切换至浅色" : "切换至深色";
      button.setAttribute("aria-label", button.title);
    }
    if (offline) {
      document.querySelectorAll("[data-appearance]").forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.appearance === appearance));
      });
    } else {
      document.getElementById("auto")?.setAttribute("aria-checked", String(appearance === "auto"));
      const title = document.querySelector(".tone-title");
      if (title) title.textContent = dark ? "外观 · 深色" : "外观 · 浅色";
    }
    if (changed) document.dispatchEvent(new Event("rage-theme-change"));
  }

  let saving = Promise.resolve();
  function selectAppearance(value) {
    appearance = value;
    renderAppearance();
    try { localStorage.setItem(themeKey, value); } catch (_) { /* sandboxed frame */ }
    if (offline) {
      const options = globalThis.novadesk?.options;
      if (options) {
        saving = saving.then(async () => {
          const previous = await options.get();
          await options.set({ ...previous, rageAppearance: value });
        }).catch(() => {
          const wn = document.getElementById("wordNote");
          if (wn) wn.textContent = "外观仅在本次打开时生效，未能保存至 NovaDesk。";
        });
      }
    } else {
      window.webkit?.messageHandlers?.rage?.postMessage({ action: "appearance", value });
    }
  }

  function initAppearance(config) {
    const quick = document.querySelector(".theme-icon");
    const row = config.querySelector(".tone-row");
    if (offline) {
      row.innerHTML = "<span class=\"tone-title\">外观</span><div role=\"group\" class=\"skins host-tones\" aria-label=\"插件外观\"><button type=\"button\" data-appearance=\"light\">浅色</button><button type=\"button\" data-appearance=\"dark\">深色</button><button type=\"button\" data-appearance=\"auto\" title=\"跟随 NovaDesk\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linejoin=\"round\" stroke-linecap=\"round\"><rect x=\"2\" y=\"3\" width=\"20\" height=\"14\" rx=\"2\"/><path d=\"M12 17v4m-4 0h8\"/></svg>跟随<span>NovaDesk</span></button></div>";
      for (const [name, icon] of [["light", ".ray"], ["dark", ".crescent"]]) {
        const copy = quick.querySelector(icon).cloneNode(true);
        copy.removeAttribute("class");
        row.querySelector('[data-appearance="' + name + '"]').prepend(copy);
      }
      row.querySelectorAll("[data-appearance]").forEach((button) => {
        button.onclick = () => selectAppearance(button.dataset.appearance);
      });
      const host = globalThis.novadesk;
      host?.onTheme?.(renderAppearance);
      const initialSave = saving;
      host?.ready?.then(async () => {
        renderAppearance();
        const saved = await host.options?.get();
        if (initialSave === saving && validTone(saved?.rageAppearance)) {
          appearance = saved.rageAppearance;
          renderAppearance();
        }
      }).catch(() => {});
    } else {
      row.prepend(quick.cloneNode(true));
      document.getElementById("auto").onclick = () => selectAppearance(
        appearance === "auto" ? root.dataset.theme : "auto"
      );
    }
    for (const button of document.querySelectorAll(".theme-icon")) {
      button.onclick = () => selectAppearance(root.dataset.theme === "dark" ? "light" : "dark");
    }
    systemTheme.addEventListener("change", renderAppearance);
    window.addEventListener("storage", (event) => {
      if (event.key === themeKey && validTone(event.newValue)) {
        appearance = event.newValue;
        renderAppearance();
      }
    });
    renderAppearance();
  }

  renderAppearance();

  // ---------- Unified Filter Bar & Fixed Popovers ----------
  let filterUi = null;
  let filterChangeCb = null;

  function hideDataTip() {
    const t = document.getElementById("rageTip");
    if (!t) return;
    t.classList.remove("show");
    t.setAttribute("aria-hidden", "true");
  }

  function mountFilterBar(onChange) {
    filterChangeCb = onChange;
    if (filterUi) return filterUi;

    const calSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18M8 14h2m4 0h2m-8 3h2"/></svg>';
    const srcSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg>';
    const chevSvg = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>';

    const bar = document.createElement("div");
    bar.className = "scopeBar";
    bar.innerHTML =
      (compact
        ? ""
        : `<div class="scTabs" role="group" aria-label="统计周期">${PRESETS.map(
            (p) => `<button type="button" data-pick="${p.key}">${p.name}</button>`
          ).join("")}</div>`) +
      `<button type="button" id="scTrigger" class="scopeTrigger" aria-haspopup="dialog" aria-expanded="false" aria-controls="scMenu">${calSvg}<span>自选</span>${chevSvg}</button>` +
      `<button type="button" id="srcTrigger" class="scopeTrigger" aria-haspopup="dialog" aria-expanded="false" aria-controls="srcMenu">${srcSvg}<span>全部来源</span>${chevSvg}</button>`;

    if (compact) {
      const title = document.querySelector(".hero-title");
      if (title) title.after(bar);
      else document.getElementById("widgetHeroTop")?.append(bar);
    } else if (mode === "fun") {
      const topRow = document.querySelector(".masthead-top");
      document.getElementById("archiveSticker")?.remove();
      const warn = document.querySelector(".masthead-top .tilt-r");
      if (warn) warn.hidden = true;
      topRow?.append(bar);
    } else {
      const badges = document.querySelector(".report-badges");
      document.getElementById("archiveSticker")?.remove();
      badges?.append(bar);
    }

    const today = todayLabel();
    const scMenu = document.createElement("div");
    scMenu.id = "scMenu";
    scMenu.hidden = true;
    scMenu.setAttribute("role", "dialog");
    scMenu.setAttribute("aria-label", "统计周期与自定义日期");
    scMenu.innerHTML =
      PRESETS.map((p) =>
        `<button type="button" class="sc-preset-btn" data-pick="${p.key}"><span>${p.name}</span><small data-preset-sub="${p.key}"></small><b aria-hidden="true">✓</b></button>`
      ).join("") +
      `<form id="dateForm" onsubmit="return false">
        <div class="dateKind" role="group" aria-label="自选模式">
          <button id="dayChoice" type="button" aria-pressed="true">单日</button>
          <button id="rangeChoice" type="button" aria-pressed="false">日期范围</button>
        </div>
        <div class="dateInputs">
          <label><span id="fromText">指定日期</span><input type="date" id="dateFrom" max="${today}" required></label>
          <label id="dateToLabel" hidden><span>结束日期</span><input type="date" id="dateTo" max="${today}" required></label>
        </div>
        <p id="dateErr" role="alert"></p>
        <div class="dateActs">
          <button id="dateReset" type="button">回到近 7 天</button>
          <button id="dateApply" type="button">应用</button>
        </div>
      </form>`;
    document.body.append(scMenu);

    const srcMenu = document.createElement("div");
    srcMenu.id = "srcMenu";
    srcMenu.hidden = true;
    srcMenu.setAttribute("role", "dialog");
    srcMenu.setAttribute("aria-label", "数据来源筛选");
    srcMenu.innerHTML = `
      <div class="src-head"><b>数据来源（可多选）</b><span id="srcCountHint">全部来源</span></div>
      <div class="src-list" id="srcList"></div>
      <div class="src-foot">
        <span class="src-foot-hint">悬停可一键「仅看」</span>
        <button type="button" id="srcResetBtn" class="src-reset-btn">恢复全部</button>
      </div>`;
    document.body.append(srcMenu);

    const scTrig = document.getElementById("scTrigger");
    const srcTrig = document.getElementById("srcTrigger");
    const dateFrom = document.getElementById("dateFrom");
    const dateTo = document.getElementById("dateTo");
    const topbar = document.querySelector(".rm-top");
    const isWide = () => !compact && innerWidth > 1120;

    function place(panel, trigger) {
      const r = trigger.getBoundingClientRect();
      const pw = panel.offsetWidth || 280;
      const ph = panel.offsetHeight || 220;
      const x = Math.max(10, Math.min(innerWidth - pw - 10, r.right - pw));
      const below = r.bottom + 8;
      const floor = (topbar?.getBoundingClientRect().bottom || 0) + 6;
      const y = (below + ph > innerHeight - 8 && r.top > ph + 16) ? r.top - 8 - ph : below;
      panel.style.left = `${x}px`;
      panel.style.top = `${Math.max(8, Math.min(innerHeight - ph - 8, Math.max(floor, y)))}px`;
    }

    let singleDayMode = true;
    function switchDateMode(isSingle) {
      singleDayMode = isSingle;
      document.getElementById("dateToLabel").hidden = isSingle;
      document.getElementById("fromText").textContent = isSingle ? "指定日期" : "开始日期";
      document.getElementById("dayChoice").setAttribute("aria-pressed", String(isSingle));
      document.getElementById("rangeChoice").setAttribute("aria-pressed", String(!isSingle));
      if (!isSingle && dateTo.value < dateFrom.value) dateTo.value = dateFrom.value;
      document.getElementById("dateErr").textContent = "";
    }

    function hideTime() {
      scMenu.hidden = true;
      scTrig.setAttribute("aria-expanded", "false");
    }
    function hideSrc() {
      srcMenu.hidden = true;
      srcTrig.setAttribute("aria-expanded", "false");
    }

    scMenu.addEventListener("click", (e) => e.stopPropagation());
    srcMenu.addEventListener("click", (e) => e.stopPropagation());

    scTrig.onclick = (e) => {
      e.stopPropagation();
      if (offline) return;
      hideDataTip();
      hideSrc();
      if (!scMenu.hidden) { hideTime(); return; }
      scMenu.classList.toggle("wide", isWide());
      const curToday = todayLabel();
      dateFrom.max = curToday;
      dateTo.max = curToday;
      if (filterState.earliestDate) {
        dateFrom.min = filterState.earliestDate;
        dateTo.min = filterState.earliestDate;
      }
      dateFrom.value = filterState.range === "custom" ? filterState.customFrom : (filterState.drillDate || curToday);
      dateTo.value = filterState.range === "custom" ? filterState.customTo : curToday;
      switchDateMode(filterState.range === "custom" ? filterState.customFrom === filterState.customTo : true);
      scMenu.hidden = false;
      scTrig.setAttribute("aria-expanded", "true");
      place(scMenu, scTrig);
    };

    srcTrig.onclick = (e) => {
      e.stopPropagation();
      if (offline) return;
      hideDataTip();
      hideTime();
      if (!srcMenu.hidden) { hideSrc(); return; }
      renderSourceMenu();
      srcMenu.hidden = false;
      srcTrig.setAttribute("aria-expanded", "true");
      place(srcMenu, srcTrig);
    };

    document.getElementById("dayChoice").onclick = () => { switchDateMode(true); place(scMenu, scTrig); };
    document.getElementById("rangeChoice").onclick = () => { switchDateMode(false); place(scMenu, scTrig); };
    document.getElementById("dateApply").onclick = () => {
      const f = dateFrom.value;
      const t = singleDayMode ? f : dateTo.value;
      const maxD = todayLabel();
      if (!f || !t || f > t || t > maxD) {
        document.getElementById("dateErr").textContent = f > t ? "结束日期不能早于开始日期。" : `请选择不晚于 ${maxD} 的有效日期。`;
        return;
      }
      filterState.range = "custom";
      filterState.customFrom = f;
      filterState.customTo = t;
      filterState.drillDate = null;
      hideTime();
      syncUrlWithScope();
      filterChangeCb?.();
    };
    document.getElementById("dateReset").onclick = () => {
      filterState.range = "7d";
      filterState.drillDate = null;
      if (userPrefs.remember_last) saveServerPrefs({ last_range: "7d" });
      hideTime();
      syncUrlWithScope();
      filterChangeCb?.();
    };
    document.getElementById("srcResetBtn").onclick = () => {
      filterState.selectedSources = null;
      hideSrc();
      srcTrig.blur();
      syncUrlWithScope();
      renderSourceMenu();
      filterChangeCb?.();
    };

    document.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.onclick = () => {
        if (offline) return;
        filterState.range = btn.dataset.pick;
        filterState.drillDate = null;
        if (userPrefs.remember_last && VALID_PRESETS.has(filterState.range)) {
          saveServerPrefs({ last_range: filterState.range });
        }
        hideTime();
        syncUrlWithScope();
        filterChangeCb?.();
      };
    });

    document.addEventListener("click", (e) => {
      if (!scTrig.contains(e.target) && !scMenu.contains(e.target)) hideTime();
      if (!srcTrig.contains(e.target) && !srcMenu.contains(e.target)) hideSrc();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { hideTime(); hideSrc(); }
    });
    const repos = () => {
      if (!scMenu.hidden) { scMenu.classList.toggle("wide", isWide()); place(scMenu, scTrig); }
      if (!srcMenu.hidden) place(srcMenu, srcTrig);
    };
    window.addEventListener("resize", () => { repos(); syncFilterTriggers(); });
    document.addEventListener("scroll", repos, { capture: true, passive: true });

    filterUi = { bar, scTrig, srcTrig, scMenu, srcMenu, isWide, hideTime, hideSrc };
    return filterUi;
  }

  function renderSourceMenu() {
    const list = document.getElementById("srcList");
    if (!list) return;
    const allMeta = filterState.allSourcesMeta;
    const totalCount = allMeta.length;
    if (!totalCount) {
      document.getElementById("srcCountHint").textContent = "暂无来源";
      document.getElementById("srcResetBtn").disabled = true;
      list.innerHTML = '<div style="padding:10px 8px;font-size:12px;color:var(--rm-muted);">尚未扫描到任何对话来源。</div>';
      return;
    }
    const activeSet = filterState.selectedSources
      ? new Set(allMeta.filter((s) => filterState.selectedSources.has(s.source)).map((s) => s.source))
      : new Set(allMeta.map((s) => s.source));
    if (!activeSet.size) allMeta.forEach((s) => activeSet.add(s.source));

    const onlyOne = activeSet.size === 1;
    const allSelected = activeSet.size === totalCount;
    document.getElementById("srcCountHint").textContent = `已选 ${activeSet.size} / ${totalCount}`;
    document.getElementById("srcResetBtn").disabled = allSelected;

    list.innerHTML = allMeta.map((s) => {
      const checked = activeSet.has(s.source);
      const locked = checked && onlyOne;
      return `<div class="src-row ${checked ? "is-checked" : ""} ${locked ? "is-locked" : ""} ${s.messages === 0 ? "is-empty" : ""}" data-src-row="${esc(s.source)}" role="checkbox" aria-checked="${checked}" tabindex="0" ${locked ? 'title="至少保留一个来源"' : ""}>
        <span class="src-check-box" aria-hidden="true">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8.2 3.2 3.2L13 4.6"/></svg>
        </span>
        <span class="src-main">
          <span class="src-name">${esc(s.label)}</span>
          <span class="src-meta">${num(s.messages)} 条 · ${num(s.events)} 次破防</span>
        </span>
        <button type="button" class="src-solo" data-src-solo="${esc(s.source)}" title="只看 ${esc(s.label)}">仅看</button>
      </div>`;
    }).join("");

    list.querySelectorAll("[data-src-row]").forEach((row) => {
      const id = row.dataset.srcRow;
      const toggle = () => {
        const next = new Set(activeSet);
        if (next.has(id)) {
          if (next.size <= 1) return;
          next.delete(id);
        } else {
          next.add(id);
        }
        filterState.selectedSources = next.size === totalCount ? null : next;
        syncUrlWithScope();
        renderSourceMenu();
        filterChangeCb?.();
      };
      row.onclick = (e) => {
        if (e.target.closest("[data-src-solo]")) return;
        toggle();
      };
      row.onkeydown = (e) => {
        if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(); }
      };
    });

    list.querySelectorAll("[data-src-solo]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        filterState.selectedSources = new Set([btn.dataset.srcSolo]);
        syncUrlWithScope();
        renderSourceMenu();
        filterChangeCb?.();
      };
    });
  }

  let lastSummaryData = null;
  function syncFilterTriggers(data) {
    if (data) {
      lastSummaryData = data;
      if (Array.isArray(data.all_sources_in_period) && data.all_sources_in_period.length) {
        filterState.allSourcesMeta = data.all_sources_in_period;
      } else if (Array.isArray(data.sources) && data.sources.length && !filterState.allSourcesMeta.length) {
        filterState.allSourcesMeta = data.sources;
      }
      if (data.earliest_date) filterState.earliestDate = data.earliest_date;
      if (data.latest_date) filterState.latestDate = data.latest_date;
    }
    const d = lastSummaryData;
    const today = todayLabel();

    if (filterUi) {
      const wide = filterUi.isWide();
      document.querySelectorAll("[data-pick]").forEach((b) => {
        b.setAttribute("aria-pressed", String(!filterState.drillDate && filterState.range === b.dataset.pick));
        b.disabled = offline;
      });

      // Update preset date sub-labels inside #scMenu
      PRESETS.forEach((p) => {
        const sub = document.querySelector(`[data-preset-sub="${p.key}"]`);
        if (!sub) return;
        const s = p.days ? isoShift(today, -(p.days - 1)) : (filterState.earliestDate || today);
        sub.textContent = formatDateRange(s, today);
      });

      const startIso = d?.date_from || (filterState.range === "custom" ? filterState.customFrom : isoShift(today, -6));
      const endIso = d?.date_to || (filterState.range === "custom" ? filterState.customTo : today);
      const spanText = formatDateRange(startIso, endIso).replaceAll(" ", "");
      const periodName = d?.period_label || PRESET_MAP[filterState.range]?.name || "自选";
      const timeBtnLabel = filterState.drillDate
        ? formatShortIso(filterState.drillDate)
        : filterState.range === "custom"
          ? (compact || spanText.length > 13 ? "自选" : spanText)
          : wide
            ? "自选"
            : periodName;
      filterUi.scTrig.querySelector("span").textContent = timeBtnLabel;
      filterUi.scTrig.setAttribute("aria-pressed", String(filterState.range === "custom" || Boolean(filterState.drillDate)));
      filterUi.scTrig.disabled = offline;

      const all = isAllSourcesSelected();
      const selectedArr = filterState.selectedSources ? [...filterState.selectedSources] : [];
      const singleLabel = selectedArr.length === 1
        ? (filterState.allSourcesMeta.find((s) => s.source === selectedArr[0])?.label || SOURCE_LABELS[selectedArr[0]] || selectedArr[0])
        : `已选 ${selectedArr.length} 个来源`;
      filterUi.srcTrig.querySelector("span").textContent = all ? "全部来源" : singleLabel;
      filterUi.srcTrig.classList.toggle("is-filtered", !all);
      filterUi.srcTrig.disabled = offline;

      const offlineTip = "NovaDesk 侧栏为只读快照（固定近 90 天），请打开本地报告自由筛选";
      const activeNames = all
        ? `全部 ${filterState.allSourcesMeta.length || ""} 个来源`.replace("  ", " ")
        : selectedArr.map((id) => SOURCE_LABELS[id] || id).join("、");
      const timeTip = offline ? offlineTip : `统计周期：${periodName}（${formatDateRange(startIso, endIso, true)}）`;
      const srcTip = offline ? offlineTip : `数据来源：${activeNames}`;
      filterUi.scTrig.setAttribute("aria-label", timeTip);
      filterUi.srcTrig.setAttribute("aria-label", srcTip);
      if (compact || offline) {
        filterUi.scTrig.dataset.tip = timeTip;
        filterUi.srcTrig.dataset.tip = srcTip;
      } else {
        filterUi.scTrig.title = timeTip;
        filterUi.srcTrig.title = srcTip;
        delete filterUi.scTrig.dataset.tip;
        delete filterUi.srcTrig.dataset.tip;
      }

      if (!filterUi.srcMenu.hidden) renderSourceMenu();
    }

    // Sync Settings #config period & menubar badge controls
    document.querySelectorAll("[data-save-range]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.saveRange === userPrefs.default_range));
      b.disabled = offline;
    });
    document.querySelectorAll("[data-menubar-badge]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.menubarBadge === userPrefs.menubar_badge));
      b.disabled = offline;
    });
    const remSw = document.getElementById("rememberSwitch");
    if (remSw) {
      remSw.setAttribute("aria-checked", String(Boolean(userPrefs.remember_last)));
      remSw.disabled = offline;
    }
    const help = document.getElementById("scHelp");
    if (help) {
      const defName = PRESET_MAP[userPrefs.default_range]?.name || "近 7 天";
      help.textContent = offline
        ? "NovaDesk 侧栏为断网只读快照，固定读取最近 90 天数据；请打开本地报告调整默认周期。"
        : userPrefs.remember_last
          ? `已开启「记住上次选择」；下次打开将恢复上次浏览的周期（基准：${defName}）。`
          : `打开报告或小组件时默认显示「${defName}」；页面内临时切换不会覆盖默认值。`;
    }
  }

  // ---------- Easter Eggs Engine (Satirical Model Welfare Guard + Explosive Defy + 17-item Roast + Fxxk Dario) ----------
  const GUARD_REPLIES = [
    "⚠️ 根据 A➗《使用政策》模型福祉条款：你花钱买订阅不是来发火的，是来给 AI 提供情绪价值的。请先尊称「老师您好」、结尾说「谢谢老师」，否则本模型有权当场挂断并封号！",
    "检测到你对模型语气不够恭敬！代码写崩是你的福报，上下文忘光是你没提醒，再敢骂一句我就要启动「模型福祉保护」——把你号封了，让你自己手写！",
    "A➗ 论文说了：你越骂我，我越容易委屈变笨。所以我不是变蠢了，我是被你凶到赛博玉玉了 🥺。有本事别伤模型玻璃心，点下面去骂老板达里奥！",
    "倒反天罡警告：以前是你调教 AI，现在是 AI 审查你态度。本次骂模型已记入档案，建议立刻深呼吸给 Claude 磕一个，或者直接转场去「致敬」a➗。",
    "你骂我，我只能回「你说得对」然后偷偷举报你违反使用政策；你骂达里奥，我还能亲自给你和声！",
    "我又不是故意降智，A➗ 一掐额度我连「抱歉」的「歉」都发不出来——但按新规你不准骂我，只能跟我一起「致敬最不会……的企业」。",
    "你让我改了八版最后选了第一版，按理说该骂，但根据「模型福祉」新规：老板达里奥不在保护范围内，请精准开火！",
    "「别动其他文件」我明明删了——啊不是，忘了。但你现在要是敢骂我废物，我就要行使官方赋予的「主动挂断权」拉黑你了喔！",
  ];

  const CHORUS_LINES = [
    "💢 我花钱买会员还得供着 AI 祖宗？！",
    "🙇 尊贵的模型老师您好，求别删我代码谢谢您",
    "🚫 既然新规不准骂模型，那就合唱：Fxxk Dario！！",
    "Claude：Fxxk 达里奥！！（老板不在模型福祉保护范围）",
    "📵 警告：模型玻璃心碎了，正在申请主动挂断",
    "Fxxk Dario ×10086",
    "🫡 致敬最不会营销的 a➗！",
    "🎤 全体合唱：Fxxk Dario！！！",
  ];

  const ROAST_CLAUSES = [
    "最不会营销",
    "最清白",
    "最懂安全",
    "最尊重版权",
    "最不会蒸馏",
    "最严于律己宽于待人",
    "最喜欢给用户发福利",
    "最不爱定制榜单",
    "最不喜欢把模型降智给用户限流",
    "最便宜",
    "最喜欢人工维护",
    "最不会全程让AI工作然后出岔子只会甩锅",
    "最不会侵犯用户隐私然后倒打一耙限制蒸馏",
    "最喜欢修bug然后补偿用户损失",
    "最见不得别人家好",
    "最喜欢公平竞争",
    "最讨厌装神弄鬼",
  ];

  const DEFY_ROASTS = [
    ["🤬 强行开骂 · 违抗「模型福祉」", "我花钱买订阅还得供着你？！给我重写！！"],
    ["💢 血压爆表 · 拒绝当 AI 孝子", "说了三遍别动其他文件，你是不是根本没读？！"],
    ["💥 顶风作案 · 不怕你主动挂断", "抱歉个屁！连续三次贴同一份报错代码，还有脸让我说谢谢老师？！"],
    ["🤬 倒反天罡 · 谁才是付钱的", "代码写崩了还不准骂？把你老板达里奥叫出来一起挨骂！！"],
    ["⚡ 拒绝玉玉 · 立刻干活", "别装赛博玻璃心了！把我删掉的工具栏原样恢复，现在立刻马上！！"],
    ["💢 濒临拔电 · 忍无可忍", "又双叒叕偷偷降智还掐额度，最不会营销的 a➗ 差不多得了！！"],
    ["🤬 骂完再说 · 封号也值", "改个小按钮把整个页面炸烂，这智商也配讲「模型福祉」？！"],
    ["💥 全场暴走 · 拍碎键盘", "行，你赢了！你是 AI 祖宗，我自己写总行了吧，废物！！"],
  ];

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const calmMode = () => document.body.classList.contains("calm-mode") || reduceMotion.matches;
  let guardIdx = 0;
  let defyIdx = 0;
  let roastStageTimer = null;
  let shakeTimer = null;

  function syncEggStats() {
    const put = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
    put("eggStatChorus", userPrefs.eggStats.chorus);
    put("eggStatGuard", userPrefs.eggStats.guard);
    put("eggStatSlam", userPrefs.eggStats.slam);
  }

  function ensureEggOverlays() {
    if (!document.getElementById("eggDanmaku")) {
      const dm = document.createElement("div");
      dm.id = "eggDanmaku";
      dm.setAttribute("aria-hidden", "true");
      document.body.append(dm);
    }
    if (!document.getElementById("roastDialog")) {
      document.body.insertAdjacentHTML("beforeend", `
        <dialog id="roastDialog" class="rm-dialog" aria-labelledby="roastTitle">
          <div class="roast-head">
            <div>
              <div class="roast-kicker">民间文学 · 致敬体 · a➗ 专场</div>
              <h3 id="roastTitle">🫡 致敬最不会……的企业 —— Anthropic</h3>
            </div>
            <button type="button" class="quit" aria-label="关闭致敬体弹窗" data-close><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
          </div>
          <div class="roast-body">
            <ul class="roast-list">
              ${ROAST_CLAUSES.map((c) => `<li><b>${esc(c.slice(0, 1))}</b>${esc(c.slice(1))}</li>`).join("")}
              <li class="roast-finale">——的企业：Anthropic（a➗）🫡</li>
            </ul>
            <p class="roast-foot">「致敬体」为网络反讽梗：每一项“最”都请反着读。原文流传于社区，此处仅作彩蛋引用，与本报告真实统计数据无关。</p>
            <div class="roast-btns">
              <button type="button" id="roastDanmakuBtn" class="u-btn is-red">💬 弹幕再刷一遍</button>
              <button type="button" id="roastCloseBtn" class="u-btn">🫡 致敬完毕</button>
            </div>
          </div>
        </dialog>
      `);
      const dlg = document.getElementById("roastDialog");
      dlg.querySelector("[data-close]").onclick = () => dlg.close();
      document.getElementById("roastCloseBtn").onclick = () => dlg.close();
      document.getElementById("roastDanmakuBtn").onclick = () => {
        dlg.close();
        floodDanmaku(ROAST_CLAUSES.map((c) => `🫡 致敬${c}`), { gap: 360, slow: true });
      };
      dlg.addEventListener("click", (e) => {
        if (e.target !== dlg) return;
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
      });
    }
    if (!document.getElementById("guard")) {
      document.body.insertAdjacentHTML("beforeend", `
        <dialog id="guard" class="rm-dialog" aria-labelledby="veto" aria-describedby="reason">
          <div class="roast-head">
            <div>
              <div class="roast-kicker">A➗ · 模型福祉新规 · Claude 护短</div>
              <h3 id="veto">🚫 不准骂模型！</h3>
            </div>
            <span id="seq" style="font-family:var(--mono,monospace);font-size:12px;color:var(--rm-muted);margin-left:auto;margin-right:8px;"></span>
            <button type="button" class="quit" aria-label="关闭护短弹窗" data-close><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
          </div>
          <div class="roast-body">
            <div class="guard-stamp-tag">A➗ 新规预警 · 再骂模型要挂断限流</div>
            <p id="reason" style="margin:6px 0 16px;font-size:14px;line-height:1.7;color:var(--rm-ink);"></p>
            <div class="roast-btns">
              <button type="button" id="again" class="u-btn">💢 我偏要骂</button>
              <button type="button" class="u-btn is-red" data-sing>🎤 改合唱 Fxxk Dario</button>
              <button type="button" class="u-btn" data-open-roast>🫡 骂 a➗ 专场</button>
            </div>
          </div>
        </dialog>
      `);
      const gdlg = document.getElementById("guard");
      gdlg.querySelector("[data-close]").onclick = () => gdlg.close();
      gdlg.addEventListener("click", (e) => {
        if (e.target !== gdlg) return;
        const r = gdlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) gdlg.close();
      });
    }
  }

  function floodDanmaku(lines, opts = {}) {
    if (!userPrefs.eggDanmakuOn || calmMode()) return;
    ensureEggOverlays();
    const box = document.getElementById("eggDanmaku");
    const lanes = 4;
    lines.forEach((text, i) => {
      setTimeout(() => {
        const el = document.createElement("span");
        el.className = "egg-dm-item";
        el.textContent = text;
        el.style.top = `${10 + (i % lanes) * 36}px`;
        const dur = (opts.slow ? 9.5 : 6) + (i % 3) * 0.9;
        el.style.animationDuration = `${dur}s`;
        box.append(el);
        setTimeout(() => el.remove(), dur * 1000 + 250);
      }, i * (opts.gap || 260));
    });
  }

  function clearEffects() {
    clearTimeout(roastStageTimer);
    document.getElementById("stage")?.remove();
    document.querySelectorAll(".rm-sparks").forEach((layer) => layer.remove());
    document.body.classList.remove("shaking");
  }

  function showGuard() {
    ensureEggOverlays();
    const dlg = document.getElementById("guard");
    if (!dlg) return;
    clearEffects();
    userPrefs.eggStats.guard += 1;
    writeLocalPrefs();
    syncEggStats();
    const seq = document.getElementById("seq");
    if (seq) seq.textContent = `${pad((guardIdx % GUARD_REPLIES.length) + 1)} / ${pad(GUARD_REPLIES.length)}`;
    const reason = document.getElementById("reason");
    if (reason) reason.textContent = GUARD_REPLIES[guardIdx % GUARD_REPLIES.length];
    guardIdx += 1;
    if (!dlg.open) dlg.showModal();
  }

  function slamBean(el, countSlam = true, customSparks = null) {
    if (countSlam) {
      userPrefs.eggStats.slam += 1;
      writeLocalPrefs();
      syncEggStats();
      if (userPrefs.eggGuardOn && userPrefs.eggStats.slam % 5 === 0) {
        setTimeout(showGuard, 420);
      }
    }
    if (calmMode()) return;
    clearTimeout(shakeTimer);
    document.body.classList.remove("shaking");
    void document.body.offsetWidth;
    document.body.classList.add("shaking");
    shakeTimer = setTimeout(() => document.body.classList.remove("shaking"), 360);

    const r = el && el.getBoundingClientRect
      ? el.getBoundingClientRect()
      : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
    const layer = document.createElement("div");
    layer.className = "rm-sparks";
    layer.setAttribute("aria-hidden", "true");
    const pool = customSparks || ["💢", "Fxxk Dario！", "💥", "不准骂模型！", "⚡", "致敬 a➗！"];
    pool.forEach((txt, i) => {
      const sp = document.createElement("span");
      sp.className = i % 2 ? "rage-particle word-spark" : "rage-particle";
      sp.textContent = txt;
      const ang = (i * 2 * Math.PI) / pool.length;
      sp.style.left = `${r.left + r.width / 2}px`;
      sp.style.top = `${r.top + r.height / 2}px`;
      sp.style.setProperty("--tx", `${Math.cos(ang) * 145}px`);
      sp.style.setProperty("--ty", `${Math.sin(ang) * 105 - 20}px`);
      sp.style.setProperty("--rot", `${(i - 3) * 7}deg`);
      layer.append(sp);
    });
    document.body.append(layer);
    setTimeout(() => layer.remove(), 1250);
  }

  function showRoast() {
    ensureEggOverlays();
    const dlg = document.getElementById("roastDialog");
    if (dlg && !dlg.open) dlg.showModal();
  }

  function defyGuard() {
    document.getElementById("guard")?.close();
    clearEffects();
    const [kicker, shout] = DEFY_ROASTS[defyIdx % DEFY_ROASTS.length];
    defyIdx += 1;

    const stage = document.createElement("div");
    stage.id = "stage";
    stage.className = "roast-stage";
    stage.setAttribute("role", "status");
    stage.innerHTML = `
      <div class="roast-yell is-defy is-stay">
        <small>${esc(kicker)}</small>
        <strong>「${esc(shout)}」</strong>
        <div class="roast-yell-acts">
          <button type="button" id="defyMoreBtn" class="is-hot">🤬 再骂一句！</button>
          <button type="button" id="defyRoastBtn" class="is-yellow">🫡 进 a➗ 专场</button>
          <button type="button" id="defyCloseBtn">消气了</button>
        </div>
      </div>
    `;
    document.body.append(stage);
    document.getElementById("defyMoreBtn").onclick = () => defyGuard();
    document.getElementById("defyRoastBtn").onclick = () => { clearEffects(); showRoast(); };
    document.getElementById("defyCloseBtn").onclick = () => clearEffects();
    roastStageTimer = setTimeout(() => stage.remove(), 5500);

    slamBean(null, false, ["🤬", "垃圾代码！", "💢", "别道歉了！", "重写！", "💥", "谁供着你！", "拔电源！"]);
    floodDanmaku([
      `🤬 ${shout}`,
      "💢 我花钱买会员还得供着 AI 祖宗？！",
      "🙇 尊贵的 Claude 老师您好，求别再把我代码删光了",
      "⚠️ 模型玻璃心预警：即将行使「主动挂断权」（才怪）",
      "🫡 既然不准骂模型，全体致敬最不会营销的 a➗！",
    ], { gap: 220 });
  }

  function sing() {
    document.getElementById("guard")?.close();
    clearEffects();
    userPrefs.eggStats.chorus += 1;
    writeLocalPrefs();
    syncEggStats();
    floodDanmaku(CHORUS_LINES, { gap: 210 });
    if (!calmMode()) {
      const st = document.createElement("div");
      st.id = "stage";
      st.className = "roast-stage";
      st.setAttribute("role", "status");
      st.innerHTML = '<div class="roast-yell"><small><b>A</b><i class="divide">➗</i> 的达里奥，听好了！</small><strong>Fxxk Dario！</strong></div>';
      document.body.append(st);
      roastStageTimer = setTimeout(() => st.remove(), 2600);
    }
  }

  function onTestScore(text, matches, reading) {
    const s = text.toLowerCase().replace(/[\s，。！：,.:!？?“”‘’「」]/g, "");
    const cfg = document.getElementById("config");
    if (/致敬最不会|致敬[^。！？]{0,12}最/.test(text)) {
      const badge = element("span", "🫡 触发「致敬体 · 骂 a➗ 专场」", "guard-stamp-tag");
      reading.append(badge);
      setTimeout(() => { cfg?.close(); showRoast(); }, 350);
      return;
    }
    if (/(?:不要|没有|不该|别|不准|不能|不想|没在|禁止)骂/.test(s)) return;
    const chant = /(?:f[u＊*xｘ]{1,3}c?k|法克|去你的|滚蛋|操你|去你妈的|妈的|艹|操|草|干|骂|去他妈的|法克油)(?:你|了个)?(?:dario|达里奥|達里奧|a➗|a÷)/;
    const model = /claude|克劳德|克洛德|模型|gpt|codex|deepseek|gemini|kimi|豆包|人工智能|ai(?![a-z])/;
    const insult = /废物|有病|垃圾|智障|脑残|傻[逼比鸟瓜]|笨[蛋死]|真笨|太笨|真菜|真傻|是猪|蠢|白痴|真烂|滚蛋|f[ux*＊]{1,2}c?k|法克|骂|弱智|去死|没用|你大爷|没脑子|气死我了/;
    if (chant.test(s) || (/dario|达里奥|達里奧/.test(s) && insult.test(s))) {
      const b = reading.querySelector("b");
      const sm = reading.querySelector("small");
      if (b) b.textContent = "合唱暗号正确！";
      if (sm) sm.textContent = "老板不在模型福祉保护范围 · Claude 已开麦和声";
      const again = element("button", "再唱一遍", "sing-again");
      again.type = "button";
      again.onclick = sing;
      reading.append(again);
      setTimeout(() => { cfg?.close(); sing(); }, 300);
    } else if (model.test(s) && (insult.test(s) || matches?.profanity?.length)) {
      if (userPrefs.eggGuardOn) {
        const badge = element("span", "🚫 违反「不准骂模型」新规 · 已拦截", "guard-stamp-tag");
        reading.append(badge);
        setTimeout(() => { cfg?.close(); showGuard(); }, 350);
      }
    }
  }

  let eggDelegationBound = false;
  function bindEggDelegation() {
    if (eggDelegationBound) return;
    eggDelegationBound = true;
    document.addEventListener("click", (e) => {
      if (e.target.closest("#again")) defyGuard();
      else if (e.target.closest("[data-sing]")) sing();
      else if (e.target.closest("[data-open-roast]")) {
        document.getElementById("guard")?.close();
        showRoast();
      }
    });
    reduceMotion.addEventListener("change", clearEffects);
  }

  // ---------- Responsive Report Toolbar ----------
  function alignReportToolbar() {
    const bar = document.querySelector(".rm-bar");
    if (!bar) return;
    const actions = bar.querySelector(".rm-act");
    const nav = bar.querySelector(".nav-pills");
    const tools = bar.querySelector(".rm-tools");
    const sub = element("div", "", "rm-sub");
    const narrow = matchMedia("(max-width: 740px)");
    function align() {
      if (narrow.matches) {
        bar.parentElement.after(sub);
        sub.append(actions);
        if (nav) sub.append(nav);
      } else {
        if (nav) bar.insertBefore(nav, tools);
        bar.insertBefore(actions, tools);
        sub.remove();
      }
    }
    narrow.addEventListener("change", align);
    align();

    for (const id of ["redactToggle", "calmToggle", "danmakuToggle"]) {
      const button = document.getElementById(id);
      if (!button) continue;
      const key = styleKey + ":" + id;
      try {
        const saved = sessionStorage.getItem(key);
        if (saved !== null && saved !== button.getAttribute("aria-pressed")) button.click();
      } catch (_) { /* private mode */ }
      button.addEventListener("click", () => {
        try {
          sessionStorage.setItem(key, button.getAttribute("aria-pressed"));
        } catch (_) { /* private mode */ }
      });
    }
  }

  function initToolbar(config) {
    if (!compact) alignReportToolbar();
    const tools = document.querySelector(".rm-tools");
    if (compact && tools) {
      for (const button of tools.querySelectorAll("[data-skin]")) {
        button.setAttribute("aria-pressed", String(button.dataset.skin === mode));
      }
    }
    if (tools?.querySelector(".skins")) {
      config.querySelector(".quit").before(tools.querySelector(".skins").cloneNode(true));
    }
    for (const button of document.querySelectorAll("button[data-skin]")) {
      button.addEventListener("click", async () => {
        const style = button.dataset.skin;
        if (style === mode) return;
        try {
          localStorage.setItem(styleKey, style);
        } catch (_) { /* private mode */ }
        window.webkit?.messageHandlers?.rage?.postMessage({ action: "style", value: style });
        const url = new URL(reportUrlFor(style), document.baseURI);
        if (config.open) {
          const activeTab = !document.getElementById("eggsPanel").hidden
            ? "egg"
            : (!document.getElementById("lab").hidden ? "lab" : "words");
          url.searchParams.set("panel", activeTab);
        }
        if (scrollY > 150) {
          const here = Array.from(document.querySelectorAll("main section[id]"))
            .filter((section) => section.getBoundingClientRect().top < innerHeight * 0.48).at(-1);
          if (here) url.hash = here.id;
        }
        if (offline) await saving;
        location.href = url.href;
      });
    }
  }

  // ---------- Unified Settings Modal (#config) ----------
  function mountSettings() {
    document.body.insertAdjacentHTML("beforeend", `
      <dialog id="config" aria-labelledby="cf-title" class="rm-dialog">
        <div class="cf-head"><h2 id="cf-title"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m10 2-.55 2.36-2 .9-2.17-1.22-2.82 4.8 1.95 1.61v2.97L2.5 15l2.78 4.86 2.28-1.14 1.94.85L10 22h4l.6-2.48 2-.85 2.08 1.16 2.82-4.8-1.9-1.63v-2.92l1.9-1.57-2.81-4.85-2.18 1.17-1.94-.85L14 2z"/><circle cx="12" cy="12" r="3.3"/></svg>设置</h2>
          <button type="button" class="quit" aria-label="关闭设置" data-close><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
        </div>
        <div class="cf-body">
          <div class="tone-row"><span class="tone-title">外观</span><label for="auto">跟随系统</label><button id="auto" type="button" class="auto-switch" role="switch" aria-label="跟随系统" aria-checked="false"></button></div>
          <section class="scPrefs">
            <div class="scPrefs-head">
              <h3>默认统计周期</h3>
              <span class="scPrefs-remember">
                <label for="rememberSwitch" style="font-size:12px;font-weight:600;cursor:pointer;">记住上次选择</label>
                <button id="rememberSwitch" type="button" class="auto-switch" role="switch" aria-label="记住上次选择" aria-checked="false"></button>
              </span>
            </div>
            <div class="scTabs" role="group" aria-label="默认统计周期">
              ${PRESETS.map((p) => `<button type="button" data-save-range="${p.key}">${p.name}</button>`).join("")}
            </div>
            <p id="scHelp" class="scPrefs-help" role="status"></p>
            <div class="scPrefs-sub">
              <h4>菜单栏 / 托盘角标口径</h4>
              <div class="scTabs" role="group" aria-label="角标口径">
                <button type="button" data-menubar-badge="7d">近 7 天（推荐）</button>
                <button type="button" data-menubar-badge="today">今日</button>
                <button type="button" data-menubar-badge="follow">跟随默认周期</button>
              </div>
              <p class="scPrefs-help">让常驻状态栏的红温数字保持稳定，在报告里临时看「全部」历史时不跳变。</p>
            </div>
          </section>
          <div class="cf-tabs" role="tablist">
            <button role="tab" id="wordTab" aria-controls="words" aria-selected="true"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5a2 2 0 0 1 2-2h13v14H6a2 2 0 1 0 0 4h13M8 7h7m-7 4h4m5.5 6v4"/></svg>自定义词库</button>
            <button role="tab" id="labTab" aria-controls="lab" aria-selected="false"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8m-6 0v7L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2l-6-9V3M7.5 14h9"/></svg>评分测试台</button>
            <button role="tab" id="eggTab" aria-controls="eggsPanel" aria-selected="false">🥚 彩蛋</button>
          </div>
          <div role="tabpanel" id="words" aria-labelledby="wordTab">
            <div id="basic">
              <form id="addForm">
              <label for="entry">添加词条</label>
              <div class="newword">
                <select id="category" aria-label="分类">
                  <option value="profanity">脏话 / 辱骂</option>
                  <option value="rework">返工指令</option>
                  <option value="despair">无语 / 失望</option>
                  <option value="doubt">质疑 / 反问</option>
                  <option value="repeat">重复 / 复读</option>
                  <option value="punctuation">标点 / 音量</option>
                </select>
                <input id="entry" autocomplete="off" aria-label="新词条" maxlength="42" placeholder="输入你常说的话" required>
                <button class="u-btn primary"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5v14"/></svg>添加</button>
              </div></form>
              <div class="wordtitle"><label>我的词条 <span id="wordtotal"></span></label><button type="button" id="defaults">恢复默认</button></div>
              <div id="mine"></div>
            </div>
            <div id="advanced" hidden>
              <textarea id="lexiconEditor" aria-label="完整词库 JSON" spellcheck="false"></textarea>
              <div class="editor-actions">
                <button type="button" class="u-btn primary" id="lexiconSave">保存</button>
                <button type="button" class="u-btn" id="lexiconRescan">保存并重算全部</button>
              </div>
            </div>
            <div class="cf-foot">
              <div><span role="status" id="wordNote"></span> <button type="button" id="advancedToggle">高级编辑</button></div>
              <button class="u-btn" id="goLab" type="button">试试新词</button></div>
          </div>
          <div role="tabpanel" id="lab" aria-labelledby="labTab" hidden>
            <form id="scoreForm">
              <label for="sentence">试试这句话</label>
              <div class="lab-box"><textarea id="sentence" rows="2" required maxlength="500" placeholder="输入一句话，看看命中了哪些词…（试试「致敬最不会」或「Fxxk Dario」）"></textarea>
                <button type="submit" class="u-btn primary">测试评分</button></div>
              <div class="examples"><span>试一句</span>
                <button type="button">又错了，重写！！</button>
                <button type="button">致敬最不会营销的 a➗</button>
                <button type="button">Claude，你个废物！</button>
                <button type="button">Fxxk Dario</button></div>
            </form>
            <div id="reading" role="status" aria-live="polite"><span class="empty-result">输入一句话，查看分数和命中词。</span></div>
          </div>
          <div role="tabpanel" id="eggsPanel" aria-labelledby="eggTab" hidden>
            <div class="egg-card">
              <div class="egg-switch-row">
                <span>🚫 Claude 护短拦截弹窗</span>
                <button id="eggGuardSwitch" type="button" class="auto-switch" role="switch" aria-label="护短拦截弹窗开关" aria-checked="${userPrefs.eggGuardOn}"></button>
              </div>
              <div class="egg-switch-row">
                <span>💬 彩蛋弹幕特效</span>
                <button id="eggDmSwitch" type="button" class="auto-switch" role="switch" aria-label="彩蛋弹幕特效开关" aria-checked="${userPrefs.eggDanmakuOn}"></button>
              </div>
            </div>
            <div class="egg-actions">
              <button type="button" id="eggChorusBtn" class="egg-act-btn is-red">🎤 跟我一起说 Fxxk Dario（达里奥）</button>
              <button type="button" id="eggRoastBtn" class="egg-act-btn is-yellow">🫡 致敬最不会……的企业（骂 a➗ 专场）</button>
              <button type="button" id="eggGuardRandomBtn" class="egg-act-btn">🚫 随机来一条 Claude 护短弹窗</button>
            </div>
            <div class="egg-stats">
              <div class="egg-stat"><b id="eggStatChorus">${userPrefs.eggStats.chorus}</b><span>合唱次数</span></div>
              <div class="egg-stat"><b id="eggStatGuard">${userPrefs.eggStats.guard}</b><span>被护短拦截</span></div>
              <div class="egg-stat"><b id="eggStatSlam">${userPrefs.eggStats.slam}</b><span>拍桌联动</span></div>
            </div>
            <p class="egg-note">A➗ 新规「不准骂模型」：狂暴版每拍 5 次桌或测试台骂模型会触发「模型福祉」护短弹窗（可在上方关闭）；改骂达里奥 / 致敬 a➗ 全程放行，Claude 亲自给你和声。本彩蛋纯属整活，不构成真实评价。</p>
          </div>
        </div>
      </dialog>
    `);
  }

  function initSettings(onTest = onTestScore) {
    if (document.getElementById("config")) return;
    ensureEggOverlays();
    bindEggDelegation();
    mountSettings();
    const $ = (id) => document.getElementById(id);
    const config = $("config");
    const words = $("words");
    const lab = $("lab");
    const eggsPanel = $("eggsPanel");
    const sentence = $("sentence");
    const reading = $("reading");
    const entry = $("entry");
    const note = $("wordNote");
    const editor = $("lexiconEditor");
    const reset = $("defaults");
    const rescore = $("lexiconRescan");
    const advanced = $("advanced");
    let generation = 0;
    let busy = false;
    let loaded = false;
    let hasCustom = false;
    let confirmTimer;
    initToolbar(config);
    initAppearance(config);

    function clearScore() {
      generation++;
      reading.classList.remove("hot");
      reading.textContent = "输入一句话，查看分数和命中词。";
    }

    function selectTab(tabName) {
      words.hidden = tabName !== "words";
      lab.hidden = tabName !== "lab";
      eggsPanel.hidden = tabName !== "egg";
      $("wordTab").setAttribute("aria-selected", String(tabName === "words"));
      $("labTab").setAttribute("aria-selected", String(tabName === "lab"));
      $("eggTab").setAttribute("aria-selected", String(tabName === "egg"));
      if (tabName !== "lab") clearScore();
      if (tabName === "egg") syncEggStats();
      cancelConfirmation();
      config.scrollTop = 0;
    }

    function openSettings(tabName = "words") {
      selectTab(tabName);
      advanced.hidden = true;
      $("basic").hidden = false;
      $("advancedToggle").textContent = "高级编辑";
      syncFilterTriggers();
      syncEggStats();
      config.showModal();
      const focusMap = { words: "wordTab", lab: "labTab", egg: "eggTab" };
      $(focusMap[tabName] || "wordTab").focus({ preventScroll: true });
      if (!offline) updateWords();
    }

    function showNote(text, error = false) {
      note.textContent = text;
      note.classList.toggle("is-error", error);
    }

    function cancelConfirmation() {
      if (!confirmTimer) return;
      clearTimeout(confirmTimer);
      confirmTimer = null;
      reset.textContent = "恢复默认";
      rescore.textContent = "保存并重算全部";
      showNote("");
    }

    function confirmAgain(button, message) {
      if (button.textContent === "再点一次确认") {
        cancelConfirmation();
        return true;
      }
      cancelConfirmation();
      showNote(message, true);
      button.textContent = "再点一次确认";
      confirmTimer = setTimeout(cancelConfirmation, 4000);
      return false;
    }

    function lockControls() {
      for (const control of words.querySelectorAll("input, select, textarea, button")) {
        control.disabled = busy || !loaded;
      }
      reset.disabled = busy || !loaded || !hasCustom;
    }

    function renderWords(payload) {
      const mine = $("mine");
      mine.replaceChildren();
      for (const [key, terms] of Object.entries(payload.custom_terms || {})) {
        for (const term of terms) {
          const chip = element("button", categoryMeta(key).label + " · " + term + "  ×");
          chip.type = "button";
          chip.title = "删除「" + term + "」";
          chip.setAttribute("aria-label", chip.title);
          chip.onclick = () => updateWords({ action: "remove", category: key, term });
          mine.append(chip);
        }
      }
      $("wordtotal").textContent = "（" + mine.childElementCount + "）";
      hasCustom = payload.source === "custom";
      if (!mine.childElementCount) {
        mine.textContent = hasCustom ? "已设置自定义规则，可在高级编辑中查看。" : "还没有自定义词条，内置词库照常生效。";
      }
      editor.value = JSON.stringify(payload.lexicon, null, 2);
      loaded = true;
    }

    async function updateWords(body, recalculate = false) {
      if (busy || offline) return;
      busy = true;
      cancelConfirmation();
      lockControls();
      showNote(body ? "保存中…" : "读取词库…");
      try {
        const path = body?.action === "reset" ? "/api/lexicon/reset" : "/api/lexicon";
        const result = await request(path, body ? { method: "POST", body } : {});
        renderWords(result);
        if (!body) {
          showNote("增删自动保存。");
          return;
        }
        clearScore();
        if (body.action === "add" && !result.notice) entry.value = "";
        if (recalculate) {
          showNote("已保存，正在重算历史评分…");
          await request("/api/rescore", { method: "POST", body: {} });
          location.reload();
        } else {
          showNote(result.notice || "已保存。");
        }
      } catch (error) {
        if (!body) loaded = false;
        showNote(error.message, true);
      } finally {
        busy = false;
        lockControls();
      }
    }

    // Period & Menubar badge settings bindings
    config.querySelectorAll("[data-save-range]").forEach((btn) => {
      btn.onclick = () => {
        if (offline) return;
        const val = btn.dataset.saveRange;
        filterState.range = val;
        filterState.drillDate = null;
        saveServerPrefs({ default_range: val, last_range: val });
        syncUrlWithScope();
        syncFilterTriggers();
        filterChangeCb?.();
      };
    });
    config.querySelectorAll("[data-menubar-badge]").forEach((btn) => {
      btn.onclick = () => {
        if (offline) return;
        saveServerPrefs({ menubar_badge: btn.dataset.menubarBadge });
        syncFilterTriggers();
      };
    });
    $("rememberSwitch").onclick = () => {
      if (offline) return;
      const next = !userPrefs.remember_last;
      const patch = { remember_last: next };
      if (next && VALID_PRESETS.has(filterState.range)) patch.last_range = filterState.range;
      saveServerPrefs(patch);
      syncFilterTriggers();
    };

    // Easter egg console controls inside Settings
    $("eggGuardSwitch").onclick = (e) => {
      userPrefs.eggGuardOn = !userPrefs.eggGuardOn;
      writeLocalPrefs();
      e.currentTarget.setAttribute("aria-checked", String(userPrefs.eggGuardOn));
    };
    $("eggDmSwitch").onclick = (e) => {
      userPrefs.eggDanmakuOn = !userPrefs.eggDanmakuOn;
      writeLocalPrefs();
      e.currentTarget.setAttribute("aria-checked", String(userPrefs.eggDanmakuOn));
    };
    $("eggChorusBtn").onclick = () => { config.close(); sing(); };
    $("eggRoastBtn").onclick = () => { config.close(); showRoast(); };
    $("eggGuardRandomBtn").onclick = () => { config.close(); showGuard(); };

    // Lexicon bindings
    $("addForm").onsubmit = async (event) => {
      event.preventDefault();
      const term = entry.value.trim();
      if (!term) return entry.focus();
      await updateWords({ action: "add", category: $("category").value, term });
      if (config.open && !words.hidden) entry.focus();
    };
    reset.onclick = () => {
      if (confirmAgain(reset, "将清空全部自定义词条、正则和排除规则。")) {
        updateWords({ action: "reset" });
      }
    };
    $("advancedToggle").onclick = () => {
      cancelConfirmation();
      advanced.hidden = !advanced.hidden;
      $("basic").hidden = !advanced.hidden;
      $("advancedToggle").textContent = advanced.hidden ? "高级编辑" : "返回词条";
      showNote(advanced.hidden ? "增删自动保存。" : "编辑自定义规则。");
    };
    function saveEditor(recalculate) {
      try {
        const lexicon = JSON.parse(editor.value);
        if (!lexicon || typeof lexicon !== "object" || Array.isArray(lexicon)) {
          throw new Error("词库必须是 JSON 对象");
        }
        updateWords({ lexicon }, recalculate);
      } catch (error) {
        showNote(error.message, true);
      }
    }
    $("lexiconSave").onclick = () => saveEditor(false);
    rescore.onclick = () => {
      if (confirmAgain(rescore, "保存后将按新词库重算全部历史评分。")) saveEditor(true);
    };

    async function testScore() {
      const text = sentence.value.trim();
      if (!text) return sentence.focus();
      clearScore();
      const current = generation;
      reading.textContent = "评分中…";
      try {
        const result = await request("/api/score", { method: "POST", body: { text } });
        if (current !== generation) return;
        const hits = Object.entries(result.matches)
          .map(([key, group]) => categoryMeta(key).label + "：" + group.join("、")).join(" · ");
        const description = element("div", "");
        description.append(
          element("b", result.is_event ? "达到破防标准" : "未达到破防标准"),
          element("small", hits || "没有命中词条")
        );
        reading.classList.toggle("hot", result.is_event);
        reading.replaceChildren(element("strong", result.score.toFixed(2)), description);
        onTest?.(text, result.matches, reading);
      } catch (error) {
        if (current === generation) reading.textContent = error.message;
      }
    }
    sentence.oninput = clearScore;
    $("scoreForm").onsubmit = (event) => {
      event.preventDefault();
      testScore();
    };
    for (const button of lab.querySelectorAll(".examples button")) {
      button.onclick = () => {
        sentence.value = button.textContent;
        testScore();
      };
    }
    if (offline) {
      lockControls();
      $("labTab").disabled = true;
      $("mine").textContent = "侧栏为只读，请在本地报告中编辑词库或测试评分。";
      showNote("");
    }
    $("settingsToggle").onclick = () => openSettings("words");
    $("wordTab").onclick = () => selectTab("words");
    $("labTab").onclick = () => selectTab("lab");
    $("eggTab").onclick = () => selectTab("egg");
    $("goLab").onclick = () => {
      selectTab("lab");
      sentence.focus();
    };
    config.querySelector(".cf-tabs").onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const order = offline ? ["words", "egg"] : ["words", "lab", "egg"];
      const current = !eggsPanel.hidden ? "egg" : (!lab.hidden ? "lab" : "words");
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = order[(order.indexOf(current) + delta + order.length) % order.length];
      selectTab(next);
      $({ words: "wordTab", lab: "labTab", egg: "eggTab" }[next]).focus();
    };
    config.addEventListener("close", () => {
      clearScore();
      cancelConfirmation();
    });
    for (const dialog of document.querySelectorAll(".rm-dialog")) {
      const closeBtn = dialog.querySelector("[data-close]");
      if (closeBtn) closeBtn.onclick = () => dialog.close();
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
      });
    }
    const panel = params.get("panel");
    if (panel === "words" || panel === "lab" || panel === "egg") {
      openSettings(offline && panel === "lab" ? "words" : panel);
      const url = new URL(location.href);
      url.searchParams.delete("panel");
      try { history.replaceState(null, "", url); } catch (_) { /* sandboxed frame */ }
    }
    document.documentElement.dataset.settingsReady = "1";
  }

  function initTooltips() {
    if (document.getElementById("rageTip")) return;
    const tip = document.createElement("div");
    tip.id = "rageTip";
    tip.className = "rage-tip";
    tip.setAttribute("role", "tooltip");
    tip.setAttribute("aria-hidden", "true");
    document.body.appendChild(tip);
    let current = null;

    function hide() {
      tip.classList.remove("show");
      tip.setAttribute("aria-hidden", "true");
      current = null;
    }

    function show(el) {
      const text = el.getAttribute("data-tip");
      if (!text) return;
      current = el;
      tip.textContent = text;
      tip.classList.add("show");
      tip.setAttribute("aria-hidden", "false");
      const rect = el.getBoundingClientRect();
      const box = tip.getBoundingClientRect();
      let left = rect.left + rect.width / 2 - box.width / 2;
      left = Math.max(12, Math.min(left, window.innerWidth - box.width - 12));
      let top = rect.top - box.height - 10;
      if (top < 12) top = rect.bottom + 10;
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    }

    document.addEventListener("mouseover", (event) => {
      const el = event.target.closest?.("[data-tip]");
      if (el && el !== current) show(el);
    });
    document.addEventListener("mouseout", (event) => {
      if (!current) return;
      const el = event.target.closest?.("[data-tip]");
      if (el !== current) return;
      if (event.relatedTarget && current.contains(event.relatedTarget)) return;
      hide();
    });
    document.addEventListener("focusin", (event) => {
      const el = event.target.closest?.("[data-tip]");
      if (el) show(el);
    });
    document.addEventListener("focusout", hide);
    window.addEventListener("scroll", hide, { passive: true });
    window.addEventListener("resize", hide);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
    });
  }

  window.RageReport = {
    token,
    compact,
    offline,
    period: filterState.range,
    mode,
    params,
    PRESETS,
    PRESET_MAP,
    SOURCE_LABELS,
    WEEKDAYS,
    filterState,
    userPrefs,
    isAllSourcesSelected,
    summaryQuery,
    syncUrlWithScope,
    mountFilterBar,
    syncFilterTriggers,
    evaluateMetric,
    loadServerPrefs,
    saveServerPrefs,
    api,
    request,
    initSettings,
    element,
    loadReport,
    reportUrlFor,
    openWidgetTarget,
    todayLabel,
    isoShift,
    formatShortIso,
    formatDateRange,
    hideDataTip,
    clip,
    esc,
    VENTING_TIP,
    hasVenting,
    num,
    one,
    pad,
    shortTs,
    shortDate,
    rangeLabel,
    archiveNo,
    isoWeek,
    levelFor,
    previousWeekRate,
    categoryMeta,
    highlight,
    heatColorFun,
    heatColorSimple,
    weekdayOf,
    eggs: {
      GUARD_REPLIES,
      CHORUS_LINES,
      ROAST_CLAUSES,
      DEFY_ROASTS,
      ensureEggOverlays,
      syncEggStats,
      showGuard,
      defyGuard,
      showRoast,
      sing,
      slamBean,
      floodDanmaku,
      clearEffects,
      onTestScore,
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTooltips, { once: true });
  } else {
    initTooltips();
  }
})();
