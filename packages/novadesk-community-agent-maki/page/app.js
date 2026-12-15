// The Maki page app. It is served by the plugin's local service, so it is
// on that origin and may fetch /api/* directly. Theme and language come in
// as query parameters the boot frame sets before navigating here.

(function () {
  "use strict";

  const params = new URLSearchParams(location.search);
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  const lang = params.get("lang") || "en";
  const chinese = /^zh(?:-|$)/i.test(lang);
  const dict = chinese
    ? {
        sessions: "会话",
        usage: "用量",
        library: "资料库",
        apply: "应用设置",
        refresh: "刷新",
        loading: "加载中…",
        empty: "暂无会话",
        tokens: "tokens",
        noModel: "尚未选择模型",
        synced: "已应用",
        syncFail: "应用失败",
        models: "可用模型",
        mcp: "MCP 服务器",
        skills: "技能",
        none: "无",
        messages: "条消息",
        cancel: "收起",
        detail: "详情",
      }
    : {
        sessions: "Sessions",
        usage: "Usage",
        library: "Library",
        apply: "Apply settings",
        refresh: "Refresh",
        loading: "Loading…",
        empty: "No sessions",
        tokens: "tokens",
        noModel: "No model chosen yet",
        synced: "Applied",
        syncFail: "Apply failed",
        models: "Available models",
        mcp: "MCP servers",
        skills: "Skills",
        none: "None",
        messages: "messages",
        cancel: "Collapse",
        detail: "Details",
      };

  document.documentElement.setAttribute("data-theme", theme);
  document.title = chinese ? "Maki 会话" : "Maki sessions";
  document.getElementById("title").textContent = chinese ? "Maki 会话" : "Maki sessions";

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const fmt = (n) => Number(n || 0).toLocaleString("en-US");

  async function get(path) {
    const res = await fetch(path, { headers: { Accept: "application/json" } });
    return res.json();
  }

  // ---- tabs ----
  const tabs = document.querySelectorAll(".tabs button");
  const panels = { sessions: $("panel-sessions"), usage: $("panel-usage"), library: $("panel-library") };
  tabs.forEach((button) =>
    button.addEventListener("click", () => {
      tabs.forEach((b) => b.classList.toggle("active", b === button));
      Object.entries(panels).forEach(([key, panel]) =>
        panel.classList.toggle("active", key === button.dataset.tab)
      );
      if (button.dataset.tab === "usage") loadUsage();
      if (button.dataset.tab === "library") loadLibrary();
    })
  );

  // ---- sessions ----
  let overview = null;

  async function loadOverview() {
    $("sessions-status").textContent = dict.loading;
    const data = await get("/api/overview");
    overview = data;
    $("model").textContent = data.currentModel ? data.currentModel : dict.noModel;
    renderSessions(data);
    renderLibrary(data);
    $("sessions-status").textContent = data.sessions.length + (chinese ? " 条" : "");
  }

  function renderSessions(data) {
    const body = $("sessions-body");
    body.innerHTML = "";
    if (!data.sessions || !data.sessions.length) {
      body.appendChild(el("div", "empty", dict.empty));
      return;
    }
    const sorted = [...data.sessions].sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
    for (const s of sorted) {
      const row = el("div", "row");
      const left = el("div");
      left.appendChild(el("div", "title", s.title || s.id));
      left.appendChild(el("div", "sub", s.cwd || s.id));
      row.appendChild(left);
      row.appendChild(el("div", "sub", fmtTime(s.updated_at)));
      const detail = el("div", "card detail");
      detail.hidden = true;
      row.addEventListener("click", async () => {
        if (!detail.hidden) {
          detail.hidden = true;
          return;
        }
        detail.innerHTML = dict.loading;
        body.appendChild(detail);
        detail.hidden = false;
        const res = await get("/api/session/" + encodeURIComponent(s.id));
        detail.innerHTML = "";
        if (!res.ok) {
          detail.textContent = res.error || "error";
          return;
        }
        const t = res.transcript || {};
        const count = Array.isArray(t.messages) ? t.messages.length : 0;
        detail.textContent = `${s.id}\n${count} ${dict.messages}\n${JSON.stringify(t, null, 2)}`;
      });
      const wrap = el("div");
      wrap.style.width = "100%";
      wrap.appendChild(row);
      wrap.appendChild(detail);
      body.appendChild(wrap);
    }
  }

  function renderLibrary(data) {
    const body = $("library-body");
    body.innerHTML = "";
    const card = el("div", "card");
    card.appendChild(section(dict.models, data.models && data.models.length ? data.models : [dict.none]));
    card.appendChild(section(dict.mcp, data.mcp && data.mcp.length ? data.mcp : [dict.none]));
    card.appendChild(section(dict.skills, data.skills && data.skills.length ? data.skills : [dict.none]));
    body.appendChild(card);
  }

  function section(label, items) {
    const wrap = el("div");
    wrap.style.marginBottom = "12px";
    wrap.appendChild(el("div", "k", label));
    const chips = el("div", "chips");
    chips.style.marginTop = "6px";
    for (const item of items) chips.appendChild(el("span", "chip", String(item)));
    wrap.appendChild(chips);
    return wrap;
  }

  // ---- usage ----
  async function loadUsage() {
    $("usage-status").textContent = dict.loading;
    const data = await get("/api/usage");
    if (!data.ok) {
      $("usage-status").textContent = data.error || dict.syncFail;
      return;
    }
    const body = $("usage-body");
    body.innerHTML = "";
    const s = data.summary;
    const grid = el("div", "grid");
    grid.appendChild(stat(dict.sessions, s.total));
    grid.appendChild(stat(dict.tokens, fmt(s.tokens)));
    grid.appendChild(stat("in", fmt(s.input)));
    grid.appendChild(stat("out", fmt(s.output)));
    grid.appendChild(stat("cache", fmt(s.cacheWrite + s.cacheRead)));
    body.appendChild(grid);

    const card = el("div", "card");
    card.style.marginTop = "14px";
    card.appendChild(el("div", "k", "by model"));
    if (!s.byModel.length) {
      card.appendChild(el("div", "empty", dict.empty));
    } else {
      for (const m of s.byModel) {
        const total = m.input + m.output + m.cacheWrite + m.cacheRead;
        const row = el("div", "row");
        const left = el("div");
        left.appendChild(el("div", "title", m.model));
        left.appendChild(el("div", "sub", m.sessions + " " + (chinese ? "条会话" : "sessions")));
        row.appendChild(left);
        row.appendChild(el("div", "sub", fmt(total) + " " + dict.tokens));
        const bar = el("div", "bar");
        bar.appendChild(el("i", null)).style.width = Math.min(100, (total / s.tokens) * 100) + "%";
        const wrap = el("div");
        wrap.style.width = "100%";
        wrap.appendChild(row);
        wrap.appendChild(bar);
        card.appendChild(wrap);
      }
    }
    body.appendChild(card);
    $("usage-status").textContent = "";
  }

  function stat(k, v) {
    const node = el("div", "stat");
    node.appendChild(el("div", "k", k));
    node.appendChild(el("div", "v", v));
    return node;
  }

  async function loadLibrary() {
    if (overview) renderLibrary(overview);
    else loadOverview();
  }

  // ---- actions ----
  $("refresh").addEventListener("click", loadOverview);
  $("usage-refresh").addEventListener("click", loadUsage);
  $("sync").addEventListener("click", async () => {
    const res = await get("/api/sync");
    $("sessions-status").textContent = res.ok ? dict.synced : res.error || dict.syncFail;
    await loadOverview();
  });

  function fmtTime(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    return d.toLocaleString(lang === "zh" ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  // Expose a tiny surface for manual checks in a browser console.
  window.MakiApp.start = { loadOverview, loadUsage, loadLibrary };
  loadOverview();
})();
