(() => {
  const qs = new URLSearchParams(location.search);
  const csrf = document.querySelector('meta[name="hm-csrf"]')?.content || "";
  const PROTECTED = new Set(["main", "master", "output"]);

  let uiLang = qs.get("lang")?.toLowerCase().startsWith("en") ? "en" : "zh";
  let uiDark = qs.get("dark") !== "0";
  let previewTheme = "both";
  let previewMetric = "tokens";
  let currentStatus = null;
  let formReady = false;
  let formDirty = false;
  let toastTimer = null;

  const TEXT = {
    zh: {
      appTitle: "Token 热力图",
      refresh: "刷新",
      refreshing: "刷新中…",
      sync: "同步",
      syncing: "同步中…",
      viewBoth: "双色",
      viewDark: "暗",
      viewLight: "亮",
      metricCalls: "请求",
      metricCost: "费用",
      settingsTitle: "设置",
      save: "保存",
      copy: "复制",
      copied: "已复制",
      copyFailed: "复制失败",
      lblRepo: "仓库",
      lblBranch: "分支",
      lblSyncMode: "更新",
      modeDaily: "每天一次",
      modeManual: "仅手动",
      lblPreset: "预设",
      lblLang: "语言",
      lblSummary: "摘要",
      lblUpdated: "更新时间",
      lblLegend: "图例",
      lblTopModels: "近 7 天 Top 3 模型",
      advanced: "高级",
      lblDir: "目录",
      lblWeeks: "周数",
      lblTz: "时区",
      lblTitle: "标题",
      lblSubtitle: "副标题",
      lblBin: "CLI 路径",
      lblMetrics: "导出",
      lblCache: "含缓存",
      lblForceOrphan: "孤儿分支",
      lblWriteReadme: "分支 README",
      lblFallback: "允许降级",
      logs: "日志",
      noLogs: "无记录",
      authMissing: "未检测到本机 Git / gh 登录态，请先执行 gh auth login 或完成 Git 鉴权",
      branchWarn: (b) => `已拦截保护分支 "${b}" 的孤儿强推`,
      saved: "已保存",
      syncOk: (sha) => `已同步 ${sha.slice(0, 7)}`,
      syncSkip: "无变化",
      stSyncing: "同步中…",
      stUnconf: "未配置",
      stErr: "同步失败",
      stDegraded: "已拦截降级",
    },
    en: {
      appTitle: "Token Heatmap",
      refresh: "Refresh",
      refreshing: "Loading…",
      sync: "Sync",
      syncing: "Syncing…",
      viewBoth: "Both",
      viewDark: "Dark",
      viewLight: "Light",
      metricCalls: "Calls",
      metricCost: "Cost",
      settingsTitle: "Settings",
      save: "Save",
      copy: "Copy",
      copied: "Copied",
      copyFailed: "Copy failed",
      lblRepo: "Repo",
      lblBranch: "Branch",
      lblSyncMode: "Sync",
      modeDaily: "Daily",
      modeManual: "Manual",
      lblPreset: "Preset",
      lblLang: "Lang",
      lblSummary: "Summary",
      lblUpdated: "Updated time",
      lblLegend: "Legend",
      lblTopModels: "7D top 3 models",
      advanced: "Advanced",
      lblDir: "Directory",
      lblWeeks: "Weeks",
      lblTz: "Timezone",
      lblTitle: "Title",
      lblSubtitle: "Subtitle",
      lblBin: "CLI path",
      lblMetrics: "Metrics",
      lblCache: "Cache tokens",
      lblForceOrphan: "Orphan branch",
      lblWriteReadme: "Branch README",
      lblFallback: "Allow fallback",
      logs: "Logs",
      noLogs: "Empty",
      authMissing: "No local Git / gh auth found. Sign in with `gh auth login` or Git credentials.",
      branchWarn: (b) => `Orphan force-push blocked on "${b}"`,
      saved: "Saved",
      syncOk: (sha) => `Synced ${sha.slice(0, 7)}`,
      syncSkip: "Up to date",
      stSyncing: "Syncing…",
      stUnconf: "Unconfigured",
      stErr: "Sync failed",
      stDegraded: "Fallback held",
    },
  };

  const $ = (id) => document.getElementById(id);
  const t = () => TEXT[uiLang] || TEXT.zh;

  function setDirty(dirty) {
    formDirty = Boolean(dirty);
    $("saveCfgBtn").classList.toggle("btn-dirty", formDirty);
  }

  function applyThemeAndLang() {
    document.documentElement.dataset.theme = uiDark ? "dark" : "light";
    document.documentElement.lang = uiLang;
    $("uiThemeBtn").textContent = uiDark ? "☀" : "☾";
    $("uiLangBtn").textContent = uiLang === "zh" ? "EN" : "中";
    const dict = t();
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      if (typeof dict[k] === "string") el.textContent = dict[k];
    });
    updateBranchWarning();
    if (currentStatus) renderStatus(currentStatus);
  }

  function showToast(msg, kind = "ok") {
    const el = $("toast");
    el.textContent = msg;
    el.className = `toast ${kind}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3500);
  }

  function fmtTimeShort(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return "";
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // text/plain simple CORS request avoids preflight from sandbox="allow-scripts" Origin: null
  async function apiPost(path, payload = {}) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ _csrf: csrf, ...payload }),
    });
    const data = await res.json().catch(() => ({ ok: false, error: res.statusText }));
    return { res, data };
  }

  async function apiGet(path) {
    const res = await fetch(path, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function readEmbeddedInit() {
    const el = $("hm-init");
    if (!el || !el.textContent) return null;
    try {
      const parsed = JSON.parse(el.textContent);
      return parsed && typeof parsed === "object" && parsed.config ? parsed : null;
    } catch {
      return null;
    }
  }

  function readFormConfig(extra = {}) {
    const metrics = [];
    if ($("mTokens").checked) metrics.push("tokens");
    if ($("mCalls").checked) metrics.push("calls");
    if ($("mCost").checked) metrics.push("cost");
    if (!metrics.length) metrics.push("tokens");
    return {
      repo: $("fRepo").value.trim(),
      branch: $("fBranch").value.trim() || "novadesk-heatmap",
      dir: $("fDir").value.trim(),
      syncMode: $("fSyncMode").value === "manual" ? "manual" : "daily",
      forceOrphan: $("fForceOrphan").checked,
      writeBranchReadme: $("fWriteReadme").checked,
      preset: $("fPreset").value === "novadesk" ? "novadesk" : "bento",
      lang: $("fLang").value === "en" ? "en" : "zh",
      weeks: Number($("fWeeks").value) || 53,
      title: $("fTitle").value.trim(),
      subtitle: $("fSubtitle").value.trim(),
      metrics,
      includeCache: $("fIncludeCache").checked,
      showSummary: $("fShowSummary").checked,
      showUpdated: $("fShowUpdated").checked,
      showLegend: $("fShowLegend").checked,
      showTopModels: $("fShowTopModels").checked,
      allowFallbackPublish: $("fAllowFallback").checked,
      timezone: $("fTimezone").value.trim() || "local",
      novadeskBin: $("fNovaDeskBin").value.trim(),
      ...extra,
    };
  }

  function fillForm(cfg) {
    $("fRepo").value = cfg.repo || "";
    $("fBranch").value = cfg.branch || "novadesk-heatmap";
    $("fDir").value = cfg.dir || "";
    $("fSyncMode").value = cfg.syncMode === "manual" ? "manual" : "daily";
    $("fForceOrphan").checked = cfg.forceOrphan !== false;
    $("fWriteReadme").checked = cfg.writeBranchReadme !== false;
    $("fPreset").value = cfg.preset === "novadesk" ? "novadesk" : "bento";
    $("fLang").value = cfg.lang === "en" ? "en" : "zh";
    $("fWeeks").value = cfg.weeks || 53;
    $("fTitle").value = cfg.title || "";
    $("fSubtitle").value = cfg.subtitle || "";
    const ms = new Set(Array.isArray(cfg.metrics) && cfg.metrics.length ? cfg.metrics : ["tokens"]);
    $("mTokens").checked = ms.has("tokens");
    $("mCalls").checked = ms.has("calls");
    $("mCost").checked = ms.has("cost");
    $("fIncludeCache").checked = cfg.includeCache !== false;
    $("fShowSummary").checked = cfg.showSummary !== false;
    $("fShowUpdated").checked = cfg.showUpdated !== false;
    $("fShowLegend").checked = cfg.showLegend !== false;
    $("fShowTopModels").checked = Boolean(cfg.showTopModels);
    $("fAllowFallback").checked = Boolean(cfg.allowFallbackPublish);
    $("fTimezone").value = cfg.timezone || "local";
    $("fNovaDeskBin").value = cfg.novadeskBin || "";
    formReady = true;
    setDirty(false);
    $("saveCfgBtn").disabled = false;
    $("syncBtn").disabled = false;
    $("refreshBtn").disabled = false;
    updateBranchWarning();
  }

  function updateBranchWarning() {
    const b = $("fBranch").value.trim();
    const warn = $("branchWarn");
    if ($("fForceOrphan").checked && PROTECTED.has(b)) {
      warn.textContent = t().branchWarn(b);
      warn.hidden = false;
    } else {
      warn.hidden = true;
    }
  }

  function updateSnippet() {
    const repo = $("fRepo").value.trim();
    const card = $("snippetCard");
    if (!repo) {
      card.hidden = true;
      return;
    }
    const branch = $("fBranch").value.trim() || "novadesk-heatmap";
    const dir = $("fDir").value.trim().replace(/^\/+|\/+$/g, "");
    const prefix = dir ? `${dir.split("/").map(encodeURIComponent).join("/")}/` : "";
    const base = `https://raw.githubusercontent.com/${repo}/${branch.split("/").map(encodeURIComponent).join("/")}/${prefix}`;
    const fb = previewMetric === "tokens" ? "heatmap" : `heatmap-${previewMetric}`;
    $("snippetCode").textContent = [
      `<p align="center">`,
      `  <picture>`,
      `    <source media="(prefers-color-scheme: dark)" srcset="${base}${fb}-dark.svg">`,
      `    <source media="(prefers-color-scheme: light)" srcset="${base}${fb}-light.svg">`,
      `    <img alt="NovaDesk ${previewMetric} heatmap" src="${base}${fb}-dark.svg" width="98%">`,
      `  </picture>`,
      `</p>`,
    ].join("\n");
    card.hidden = false;
  }

  function loadImg(imgEl, wrapEl, src) {
    if (typeof imgEl._cancelLoad === "function") {
      imgEl._cancelLoad();
    }
    return new Promise((resolve) => {
      let settled = false;
      wrapEl.classList.add("loading");
      const done = (ok, cancelled) => {
        if (settled) return;
        settled = true;
        imgEl._cancelLoad = null;
        if (!cancelled) {
          wrapEl.classList.remove("loading");
          if (ok) {
            wrapEl.classList.add("loaded");
            imgEl.classList.add("ready");
          }
        }
        resolve(ok);
      };
      imgEl._cancelLoad = () => done(false, true);
      imgEl.onload = () => done(true, false);
      imgEl.onerror = () => done(false, false);
      imgEl.src = src;
    });
  }

  async function updatePreview(refresh = false) {
    const preset = $("fPreset").value || "bento";
    const lang = $("fLang").value || "zh";
    const showSummary = $("fShowSummary").checked ? "1" : "0";
    const showUpdated = $("fShowUpdated").checked ? "1" : "0";
    const showLegend = $("fShowLegend").checked ? "1" : "0";
    const showTopModels = $("fShowTopModels").checked ? "1" : "0";
    const stamp = Date.now();
    const common = `metric=${encodeURIComponent(previewMetric)}&preset=${encodeURIComponent(preset)}&lang=${encodeURIComponent(lang)}&showSummary=${showSummary}&showUpdated=${showUpdated}&showLegend=${showLegend}&showTopModels=${showTopModels}&_=${stamp}`;

    const showDark = previewTheme !== "light";
    const showLight = previewTheme !== "dark";
    const darkWrap = $("previewDarkWrap");
    const lightWrap = $("previewLightWrap");
    darkWrap.classList.toggle("tall", showTopModels === "1");
    lightWrap.classList.toggle("tall", showTopModels === "1");
    darkWrap.hidden = !showDark;
    lightWrap.hidden = !showLight;
    updateSnippet();

    const btn = $("refreshBtn");
    if (refresh) {
      btn.disabled = true;
      btn.textContent = t().refreshing;
    }

    try {
      const tasks = [];
      // On explicit refresh, pass refresh=1 on the first image; server coalesces the single CLI scan
      if (showDark) {
        tasks.push(loadImg($("previewDark"), darkWrap, `./api/preview?theme=dark${refresh ? "&refresh=1" : ""}&${common}`));
      }
      if (showLight) {
        tasks.push(loadImg($("previewLight"), lightWrap, `./api/preview?theme=light${refresh && !showDark ? "&refresh=1" : ""}&${common}`));
      }
      const results = await Promise.all(tasks);
      if (refresh && showDark && showLight && results[0] && previewTheme === "both") {
        // Re-fetch light from the just-refreshed memory cache (< 2ms) so both show identical timestamp
        await loadImg($("previewLight"), lightWrap, `./api/preview?theme=light&${common}&r=1`);
      }
    } finally {
      if (refresh && formReady) {
        btn.disabled = false;
        btn.textContent = t().refresh;
      }
    }
  }

  function renderStatus(st) {
    currentStatus = st;
    const dict = t();
    const s = st.state || {};
    const key = st.running ? "syncing" : s.lastStatus || "idle";
    const box = $("statusText");
    const lbl = $("statusLabel");

    if (key === "syncing") {
      box.className = "status sync";
      lbl.textContent = dict.stSyncing;
      box.hidden = false;
    } else if (key === "error") {
      box.className = "status err";
      lbl.textContent = dict.stErr;
      box.title = s.lastError || "";
      box.hidden = false;
      $("logsFold").open = true;
    } else if (key === "degraded-skipped") {
      box.className = "status warn";
      lbl.textContent = dict.stDegraded;
      box.title = s.lastError || "";
      box.hidden = false;
    } else if (key === "unconfigured" && !st.config?.repo) {
      box.className = "status warn";
      lbl.textContent = dict.stUnconf;
      box.hidden = false;
    } else if (s.lastSyncAt) {
      box.className = "status ok mono";
      lbl.textContent = fmtTimeShort(s.lastSyncAt);
      box.title = s.lastCommitSha ? s.lastCommitSha.slice(0, 7) : "";
      box.hidden = false;
    } else {
      box.hidden = true;
    }

    // Only surface auth banner when local Git/gh probe finished and found no credentials
    const auth = st.auth || {};
    const authWarn = $("authWarn");
    if (!auth.pending && auth.configured === false) {
      authWarn.textContent = dict.authMissing;
      authWarn.hidden = false;
    } else {
      authWarn.hidden = true;
    }

    updateSnippet();

    const logsEl = $("logsList");
    logsEl.replaceChildren();
    const logs = Array.isArray(s.logs) ? s.logs : [];
    if (!logs.length) {
      const empty = document.createElement("div");
      empty.className = "quiet";
      empty.textContent = dict.noLogs;
      logsEl.append(empty);
      return;
    }
    for (const item of logs) {
      const row = document.createElement("div");
      row.className = `log-row ${item.level || "info"}`;
      const ts = document.createElement("span");
      ts.className = "log-time";
      ts.textContent = (item.at || "").replace("T", " ").slice(0, 19);
      const msg = document.createElement("span");
      msg.className = "log-msg";
      msg.textContent = item.message || "";
      row.append(ts, msg);
      logsEl.append(row);
    }
  }

  async function init() {
    applyThemeAndLang();

    // Instant 0ms hydration from server-embedded #hm-init JSON (zero blank form flash)
    const embedded = readEmbeddedInit();
    if (embedded) {
      fillForm(embedded.config);
      renderStatus(embedded);
      void updatePreview(false);
    }

    // Background check to resolve auth status (if still pending) and latest state
    try {
      const st = await apiGet("./api/status");
      if (!formReady || !formDirty) {
        fillForm(st.config);
      }
      renderStatus(st);
      if (!embedded) {
        void updatePreview(false);
      }
    } catch (err) {
      if (!embedded) {
        showToast(String(err.message || err), "err");
      }
    }
  }

  $("uiThemeBtn").onclick = () => {
    uiDark = !uiDark;
    applyThemeAndLang();
  };
  $("uiLangBtn").onclick = () => {
    uiLang = uiLang === "zh" ? "en" : "zh";
    applyThemeAndLang();
  };
  $("refreshBtn").onclick = () => {
    if (!formReady) return;
    void updatePreview(true);
  };

  $("segTheme").onclick = (e) => {
    const btn = e.target.closest("button[data-val]");
    if (!btn) return;
    previewTheme = btn.dataset.val;
    $("segTheme").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    void updatePreview(false);
  };

  $("segMetric").onclick = (e) => {
    const btn = e.target.closest("button[data-val]");
    if (!btn) return;
    previewMetric = btn.dataset.val;
    $("segMetric").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    void updatePreview(false);
  };

  const formIds = [
    "fRepo", "fBranch", "fDir", "fSyncMode", "fPreset", "fLang", "fWeeks",
    "fTimezone", "fTitle", "fSubtitle", "fNovaDeskBin", "mTokens", "mCalls", "mCost",
    "fIncludeCache", "fShowSummary", "fShowUpdated", "fShowLegend", "fShowTopModels",
    "fForceOrphan", "fWriteReadme", "fAllowFallback",
  ];
  const instantPreviewIds = new Set([
    "fPreset", "fLang", "fShowSummary", "fShowUpdated", "fShowLegend", "fShowTopModels",
  ]);
  const snippetIds = new Set(["fRepo", "fBranch", "fDir", "fForceOrphan"]);

  for (const id of formIds) {
    const el = $(id);
    if (!el) continue;
    const onEdit = (isChange) => {
      if (!formReady) return;
      setDirty(true);
      if (snippetIds.has(id)) {
        updateBranchWarning();
        updateSnippet();
      }
      if (isChange && instantPreviewIds.has(id)) {
        void updatePreview(false);
      }
    };
    el.addEventListener("input", () => onEdit(false));
    el.addEventListener("change", () => onEdit(true));
  }

  $("copySnippetBtn").onclick = async () => {
    const text = $("snippetCode").textContent || "";
    try {
      await navigator.clipboard.writeText(text);
      showToast(t().copied, "ok");
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.append(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        showToast(t().copied, "ok");
      } catch {
        showToast(t().copyFailed, "warn");
      }
    }
  };

  $("saveCfgBtn").onclick = async () => {
    if (!formReady) return;
    const btn = $("saveCfgBtn");
    btn.disabled = true;
    try {
      const patch = readFormConfig({ _allowClearRepo: true });
      const prev = currentStatus?.config;
      const needsCollect =
        prev &&
        (prev.weeks !== patch.weeks ||
          prev.includeCache !== patch.includeCache ||
          prev.timezone !== patch.timezone ||
          prev.novadeskBin !== patch.novadeskBin);

      const { res, data } = await apiPost("./api/config", patch);
      if (!res.ok || !data.ok) {
        showToast(data.error || "Save failed", "err");
        return;
      }
      if (data.status) {
        fillForm(data.status.config);
        renderStatus(data.status);
      } else {
        setDirty(false);
      }
      void updatePreview(Boolean(needsCollect));
      showToast(t().saved, "ok");
    } catch (err) {
      showToast(String(err.message || err), "err");
    } finally {
      btn.disabled = false;
    }
  };

  $("syncBtn").onclick = async () => {
    if (!formReady) return;
    const btn = $("syncBtn");
    btn.disabled = true;
    btn.textContent = t().syncing;
    try {
      // Only persist config if the user actually modified the form (never wipe with empty repo)
      if (formDirty) {
        const saved = await apiPost("./api/config", readFormConfig());
        if (!saved.res.ok || !saved.data.ok) {
          showToast(saved.data.error || "Invalid config", "err");
          return;
        }
        if (saved.data.status) {
          fillForm(saved.data.status.config);
        } else {
          setDirty(false);
        }
      }
      const { data } = await apiPost("./api/sync", { force: true });
      if (data.status) renderStatus(data.status);
      void updatePreview(false);
      if (data.ok) {
        showToast(data.skipped ? t().syncSkip : t().syncOk(data.commitSha || ""), "ok");
      } else {
        showToast(data.error || "Sync failed", data.syncStatus === "degraded-skipped" ? "warn" : "err");
      }
    } catch (err) {
      showToast(String(err.message || err), "err");
    } finally {
      btn.disabled = false;
      btn.textContent = t().sync;
    }
  };

  void init();
})();
