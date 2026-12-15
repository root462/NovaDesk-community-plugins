(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const state = {
    models: [],
    settings: { favorites: [], timeoutMs: 20000, concurrency: 3, provider: "all", query: "" },
    selected: new Set(),
    results: new Map(),
    run: null,
    history: [],
    favoritesOnly: false,
    failuresOnly: false,
    sort: "name",
    pollTimer: null,
  };

  function applyTheme() {
    const query = new URLSearchParams(location.search);
    const theme = query.get("theme");
    if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
    try {
      const encoded = query.get("tokens");
      if (!encoded) return;
      const tokens = JSON.parse(decodeURIComponent(escape(atob(encoded))));
      const allowed = new Set(["bg", "card", "card-2", "pill", "pill-hover", "line", "line-2", "fg", "fg-2", "muted", "faint", "accent", "accent-soft", "accent-fg", "green", "green-soft", "red", "red-soft", "amber", "amber-soft", "font", "code"]);
      for (const [key, value] of Object.entries(tokens)) {
        const name = key.replace(/^--(?:novadesk-)?/, "");
        if (allowed.has(name) && typeof value === "string" && value.length < 500 && !/[<>]/.test(value)) {
          document.documentElement.style.setProperty(`--${name}`, value);
        }
      }
    } catch { /* 主题令牌不可用时保留内置主题 */ }
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: "omit",
      headers: options.body ? { "content-type": "application/json" } : undefined,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    return body;
  }

  let toastTimer;
  function toast(message) {
    const element = $("#toast");
    element.textContent = message;
    element.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.add("hidden"), 2600);
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  function icon(name) { return `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`; }
  function initials(model) {
    const source = model.provider || model.name || model.id;
    return source.replace(/^(open|the)/i, "").slice(0, 2);
  }
  function formatMs(value) {
    if (!Number.isFinite(value)) return "—";
    return value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(value < 10000 ? 2 : 1)} s`;
  }
  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  }

  const STATUS = {
    untested: ["未测试", ""], queued: ["排队中", ""], running: ["测试中", "running"], ok: ["可用", "ok"],
    auth: ["认证失败", "failed"], rate_limit: ["触发限流", "rate_limit"], unavailable: ["模型不可用", "failed"],
    timeout: ["测试超时", "timeout"], network: ["网络错误", "failed"], upstream: ["上游错误", "failed"],
    rejected: ["请求被拒绝", "failed"], empty: ["空响应", "failed"], error: ["测试失败", "failed"],
    cancelled: ["已取消", ""],
  };
  const FAILURE_STATES = new Set(["auth", "rate_limit", "unavailable", "timeout", "network", "upstream", "rejected", "empty", "error"]);

  function modelById(id) { return state.models.find((model) => model.id === id); }
  function visibleModels() {
    const query = state.settings.query.trim().toLowerCase();
    let list = state.models.filter((model) => {
      if (state.settings.provider !== "all" && model.provider !== state.settings.provider) return false;
      if (query && !`${model.id} ${model.name} ${model.provider}`.toLowerCase().includes(query)) return false;
      if (state.favoritesOnly && !state.settings.favorites.includes(model.id)) return false;
      const result = state.results.get(model.id);
      if (state.failuresOnly && !FAILURE_STATES.has(result?.status)) return false;
      return true;
    });
    const issueRank = (model) => FAILURE_STATES.has(state.results.get(model.id)?.status) ? 0 : state.results.get(model.id)?.status === "ok" ? 2 : 1;
    list = [...list].sort((a, b) => {
      const ar = state.results.get(a.id), br = state.results.get(b.id);
      if (state.sort === "ttft") return (ar?.firstTokenMs ?? Infinity) - (br?.firstTokenMs ?? Infinity) || a.name.localeCompare(b.name);
      if (state.sort === "total") return (ar?.totalMs ?? Infinity) - (br?.totalMs ?? Infinity) || a.name.localeCompare(b.name);
      if (state.sort === "issues") return issueRank(a) - issueRank(b) || (ar?.totalMs ?? Infinity) - (br?.totalMs ?? Infinity);
      return `${a.provider}/${a.name}`.localeCompare(`${b.provider}/${b.name}`);
    });
    return list;
  }

  function renderProviders() {
    const counts = new Map();
    for (const model of state.models) counts.set(model.provider, (counts.get(model.provider) || 0) + 1);
    const providers = [...counts.keys()].sort((a, b) => a.localeCompare(b));
    $("#provider-total").textContent = `${providers.length}`;
    const entries = [["all", "全部模型", state.models.length], ...providers.map((provider) => [provider, provider, counts.get(provider)])];
    $("#provider-list").innerHTML = entries.map(([id, name, count]) => `
      <button class="provider-button ${state.settings.provider === id ? "active" : ""}" data-provider="${escapeHTML(id)}">
        <span class="provider-icon">${id === "all" ? icon("pulse") : escapeHTML(id.slice(0, 1))}</span>
        <span class="provider-name" title="${escapeHTML(name)}">${escapeHTML(name)}</span>
        <span class="provider-count">${count}</span>
      </button>`).join("");
  }

  function renderSummary() {
    const results = [...state.results.values()];
    const ok = results.filter((item) => item.status === "ok");
    const failed = results.filter((item) => FAILURE_STATES.has(item.status));
    const average = ok.length ? ok.reduce((sum, item) => sum + (item.firstTokenMs || 0), 0) / ok.length : null;
    $("#summary").classList.toggle("has-results", results.length > 0);
    $("#stat-ok").textContent = results.length ? ok.length : "—";
    $("#stat-failed").textContent = results.length ? failed.length : "—";
    $("#stat-ttft").textContent = average === null ? "—" : formatMs(average);
    $("#stat-ok-note").textContent = results.length ? `${results.length ? Math.round(ok.length / results.length * 100) : 0}% 可用率` : "等待测试";
    $("#stat-failed-note").textContent = results.length ? `${results.length - ok.length - failed.length} 个取消/排队` : "等待测试";
  }

  function statusBadge(result) {
    const status = result?.status || "untested";
    const [label, className] = STATUS[status] || STATUS.error;
    return `<span class="status-badge ${className}" title="${escapeHTML(result?.error || "")}">${escapeHTML(result?.label && status !== "ok" ? result.label : label)}</span>`;
  }

  function renderRows() {
    const visible = visibleModels();
    const rows = [];
    for (const model of visible) {
      const result = state.results.get(model.id);
      const favorite = state.settings.favorites.includes(model.id);
      const error = result?.error && result.status !== "ok";
      rows.push(`<tr class="${state.selected.has(model.id) ? "selected" : ""}" data-model-row="${escapeHTML(model.id)}">
        <td class="check-cell"><input class="model-check" type="checkbox" data-model="${escapeHTML(model.id)}" aria-label="选择 ${escapeHTML(model.name)}" ${state.selected.has(model.id) ? "checked" : ""}></td>
        <td><div class="model-cell"><span class="model-avatar">${escapeHTML(initials(model))}</span><span class="model-text"><span class="model-name" title="${escapeHTML(model.name)}">${escapeHTML(model.name)}</span><span class="model-id" title="${escapeHTML(model.id)}">${escapeHTML(model.id)}</span></span></div></td>
        <td>${statusBadge(result)}</td>
        <td><span class="metric ${result?.firstTokenMs == null ? "empty" : ""}">${formatMs(result?.firstTokenMs)}</span></td>
        <td><span class="metric ${result?.totalMs == null ? "empty" : ""}">${formatMs(result?.totalMs)}</span></td>
        <td><button class="favorite-button ${favorite ? "active" : ""}" data-favorite="${escapeHTML(model.id)}" aria-label="${favorite ? "取消收藏" : "收藏"} ${escapeHTML(model.name)}" title="${favorite ? "取消收藏" : "收藏"}">${icon("star")}</button></td>
      </tr>`);
      if (error) rows.push(`<tr class="error-row ${state.selected.has(model.id) ? "selected" : ""}"><td></td><td colspan="5"><div class="error-detail">${escapeHTML(result.error)}</div></td></tr>`);
    }
    $("#model-rows").innerHTML = rows.join("");
    $("#empty-state").classList.toggle("hidden", visible.length > 0 || !state.models.length);
    $("table").classList.toggle("hidden", visible.length === 0);
    $("#visible-count").textContent = `显示 ${visible.length} / ${state.models.length} 个模型`;
    const selectedVisible = visible.filter((model) => state.selected.has(model.id)).length;
    const checkAll = $("#check-visible");
    checkAll.checked = visible.length > 0 && selectedVisible === visible.length;
    checkAll.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
    checkAll.disabled = visible.length === 0;
    $("#selected-label").textContent = `已选 ${state.selected.size} 个模型`;
    $("#run-button").disabled = !state.selected.size || !state.models.length;
    $("#failures-filter").disabled = ![...state.results.values()].some((item) => FAILURE_STATES.has(item.status));
    renderSummary();
  }

  function renderRunState() {
    const run = state.run;
    const running = run && ["running", "stopping"].includes(run.status);
    const button = $("#run-button");
    if (running) {
      button.innerHTML = `${icon("stop")}<span>${run.status === "stopping" ? "正在停止…" : "停止体检"}</span>`;
      button.disabled = run.status === "stopping";
      button.title = "停止当前整批体检";
      $("#run-state").className = "run-state running";
      $("#run-state").textContent = `${run.completed} / ${run.total}`;
      $("#results-title").textContent = "正在体检";
      $("#results-meta").textContent = `${run.concurrency} 并发 · ${Math.round(run.timeoutMs / 1000)} 秒超时`;
    } else {
      button.innerHTML = `${icon("play")}<span>开始体检</span>`;
      button.title = "仅测试已勾选的模型";
      $("#run-state").className = "run-state";
      $("#run-state").textContent = run ? (run.status === "cancelled" ? "已停止" : "体检完成") : "";
      $("#results-title").textContent = run ? "体检结果" : "模型列表";
      $("#results-meta").textContent = run ? formatDate(run.startedAt) : `${state.models.length} 个可用模型`;
    }
    $("#export-button").disabled = !state.results.size || running;
  }

  function applyRun(run) {
    if (!run) return;
    if (state.run && state.run.id !== run.id && Date.parse(state.run.startedAt) > Date.parse(run.startedAt)) return;
    state.run = run;
    state.results = new Map(run.results.map((item) => [item.model, item]));
    renderRows();
    renderRunState();
    if (["running", "stopping"].includes(run.status)) schedulePoll();
    else {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
      loadHistory().catch(() => {});
    }
  }

  function schedulePoll() {
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(async () => {
      try {
        const body = await api("/api/run");
        applyRun(body.run);
      } catch (error) {
        toast(`进度更新失败：${error.message}`);
        clearTimeout(state.pollTimer);
      }
    }, 650);
  }

  let settingsSave;
  function saveSettings(patch = {}) {
    state.settings = { ...state.settings, ...patch };
    clearTimeout(settingsSave);
    settingsSave = setTimeout(() => {
      api("/api/settings", { method: "POST", body: JSON.stringify(patch) }).catch((error) => toast(`设置保存失败：${error.message}`));
    }, 250);
  }

  async function loadHistory() {
    const body = await api("/api/history");
    state.history = body.history || [];
    renderHistory();
  }

  function renderHistory() {
    $("#history-list").innerHTML = state.history.length ? state.history.map((run) => {
      const ok = run.results.filter((item) => item.status === "ok").length;
      const failed = run.results.filter((item) => FAILURE_STATES.has(item.status)).length;
      return `<button class="history-item" data-history="${escapeHTML(run.id)}"><span class="history-time">${escapeHTML(formatDate(run.startedAt))}</span><span class="history-counts"><strong>${ok} 可用</strong><span>${failed} 异常</span></span><small>${run.total} 个模型 ${icon("chevron")}</small></button>`;
    }).join("") : '<div class="empty-state"><p>还没有体检记录。</p></div>';
  }

  function reportMarkdown() {
    const run = state.run;
    const results = [...state.results.values()];
    const ok = results.filter((item) => item.status === "ok");
    const failed = results.filter((item) => FAILURE_STATES.has(item.status));
    const lines = [
      "# NovaDesk 模型体检报告", "",
      `- 时间：${run?.startedAt ? new Date(run.startedAt).toLocaleString("zh-CN") : new Date().toLocaleString("zh-CN")}`,
      `- 状态：${run?.status || "手动导出"}`,
      `- 模型：${results.length} 个；可用 ${ok.length}；异常 ${failed.length}`,
      `- 测试：流式 chat completions，提示词 “Reply with exactly: OK”，max_tokens=8`, "",
      "| 模型 | 状态 | 首字延迟 | 总耗时 | 错误 |", "|---|---|---:|---:|---|",
    ];
    for (const item of results) {
      const label = item.status === "ok" ? "可用" : item.label || item.status;
      const error = String(item.error || "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
      lines.push(`| ${item.model.replace(/\|/g, "\\|")} | ${label} | ${formatMs(item.firstTokenMs)} | ${formatMs(item.totalMs)} | ${error || "—"} |`);
    }
    lines.push("", "> 首字延迟只统计首个正文 token；结果受网络、账户额度和上游服务状态影响。", "");
    return lines.join("\n");
  }

  async function bootstrap(refresh = false) {
    try {
      const body = await api(`/api/bootstrap${refresh ? "?refresh=1" : ""}`);
      state.models = body.models || [];
      state.settings = { ...state.settings, ...(body.settings || {}) };
      state.history = body.history || [];
      const valid = new Set(state.models.map((model) => model.id));
      state.settings.favorites = state.settings.favorites.filter((id) => valid.has(id));
      state.selected = new Set([...state.selected].filter((id) => valid.has(id)));
      if (!state.selected.size) state.selected = new Set(state.settings.favorites.filter((id) => valid.has(id)));
      $("#search").value = state.settings.query;
      $("#timeout").value = Math.round(state.settings.timeoutMs / 1000);
      $("#concurrency").value = state.settings.concurrency;
      $("#gateway-banner").classList.toggle("hidden", !body.error);
      $("#gateway-error").textContent = body.error || "";
      renderProviders();
      renderRows();
      renderHistory();
      if (body.run) applyRun(body.run); else renderRunState();
    } catch (error) {
      $("#gateway-banner").classList.remove("hidden");
      $("#gateway-error").textContent = `体检服务连接失败：${error.message}`;
      toast("无法连接模型体检服务");
    }
  }

  $("#provider-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-provider]");
    if (!button) return;
    saveSettings({ provider: button.dataset.provider });
    renderProviders();
    renderRows();
  });
  $("#search").addEventListener("input", (event) => saveSettings({ query: event.target.value }));
  $("#search").addEventListener("input", renderRows);
  $("#timeout").addEventListener("change", (event) => {
    const value = Math.max(3, Math.min(120, Math.round(Number(event.target.value) || 20)));
    event.target.value = value;
    saveSettings({ timeoutMs: value * 1000 });
  });
  $("#concurrency").addEventListener("change", (event) => {
    const value = Math.max(1, Math.min(8, Math.round(Number(event.target.value) || 3)));
    event.target.value = value;
    saveSettings({ concurrency: value });
  });
  $("#sort").addEventListener("change", (event) => { state.sort = event.target.value; renderRows(); });
  $("#favorites-filter").addEventListener("click", (event) => {
    state.favoritesOnly = !state.favoritesOnly;
    event.currentTarget.setAttribute("aria-pressed", String(state.favoritesOnly));
    renderRows();
  });
  $("#failures-filter").addEventListener("click", (event) => {
    state.failuresOnly = !state.failuresOnly;
    event.currentTarget.setAttribute("aria-pressed", String(state.failuresOnly));
    renderRows();
  });
  function setVisible(checked) {
    for (const model of visibleModels()) checked ? state.selected.add(model.id) : state.selected.delete(model.id);
    renderRows();
  }
  $("#select-visible").addEventListener("click", () => setVisible(true));
  $("#check-visible").addEventListener("change", (event) => setVisible(event.target.checked));
  $("#clear-selection").addEventListener("click", () => { state.selected.clear(); renderRows(); });
  $("#reset-filters").addEventListener("click", () => {
    state.favoritesOnly = false;
    state.failuresOnly = false;
    $("#favorites-filter").setAttribute("aria-pressed", "false");
    $("#failures-filter").setAttribute("aria-pressed", "false");
    saveSettings({ provider: "all", query: "" });
    $("#search").value = "";
    renderProviders();
    renderRows();
  });
  $("#model-rows").addEventListener("change", (event) => {
    if (!event.target.matches(".model-check")) return;
    event.target.checked ? state.selected.add(event.target.dataset.model) : state.selected.delete(event.target.dataset.model);
    renderRows();
  });
  $("#model-rows").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-favorite]");
    if (!button) return;
    const id = button.dataset.favorite;
    const favorites = new Set(state.settings.favorites);
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    saveSettings({ favorites: [...favorites] });
    renderRows();
  });
  $("#run-button").addEventListener("click", async () => {
    if (state.run && ["running", "stopping"].includes(state.run.status)) {
      try { await api("/api/run/stop", { method: "POST", body: "{}" }); schedulePoll(); }
      catch (error) { toast(`停止失败：${error.message}`); }
      return;
    }
    if (!state.selected.size) return;
    const names = {};
    for (const id of state.selected) names[id] = modelById(id)?.name || id;
    try {
      const body = await api("/api/run", {
        method: "POST",
        body: JSON.stringify({ models: [...state.selected], names, timeoutMs: state.settings.timeoutMs, concurrency: state.settings.concurrency }),
      });
      state.failuresOnly = false;
      $("#failures-filter").setAttribute("aria-pressed", "false");
      applyRun(body.run);
    } catch (error) { toast(`无法开始体检：${error.message}`); }
  });
  async function refreshModels() {
    const button = $("#refresh-models");
    button.disabled = true;
    try { await bootstrap(true); toast("模型列表已刷新"); }
    finally { button.disabled = false; }
  }
  $("#refresh-models").addEventListener("click", refreshModels);
  $("#gateway-retry").addEventListener("click", refreshModels);
  $("#export-button").addEventListener("click", () => {
    $("#report-text").value = reportMarkdown();
    $("#report-dialog").showModal();
  });
  $("#copy-report").addEventListener("click", async () => {
    const text = $("#report-text");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text.value);
      else { text.select(); document.execCommand("copy"); }
      toast("报告已复制");
    } catch { text.select(); toast("已选中报告，请按 Ctrl+C 复制"); }
  });
  $("#download-report").addEventListener("click", () => {
    const blob = new Blob([$("#report-text").value], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `novadesk-model-health-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("#history-button").addEventListener("click", async () => {
    await loadHistory().catch((error) => toast(error.message));
    $("#history-dialog").showModal();
  });
  $("#history-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-history]");
    if (!button) return;
    const run = state.history.find((item) => item.id === button.dataset.history);
    if (!run) return;
    $("#history-dialog").close();
    applyRun(run);
    toast("已载入历史报告");
  });
  document.querySelectorAll(".dialog-close").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
  document.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    }
  }));
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
      event.preventDefault();
      $("#search").focus();
    }
    if (event.key === "Escape" && state.run?.status === "running") toast("可点击“停止体检”取消剩余测试");
  });

  applyTheme();
  renderRunState();
  bootstrap();
})();
