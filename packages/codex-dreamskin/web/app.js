"use strict";

const $ = (id) => document.getElementById(id);
const state = {
  status: null,
  connection: null,
  draft: {},
  dirty: false,
  busy: false,
  statusLoading: false,
  statusRequest: 0,
  imageRevision: Date.now(),
  view: "editor",
  market: { loaded: false, loading: false, offset: 0, limit: 12, total: 0, controller: null },
  downloaded: new Set(),
  connectionError: null,
  reconnecting: false,
  project: null,
};

const colorFields = [
  ["overlayColor", "背景遮罩", "#000000"],
  ["textColor", "文字", "#e9eef5"],
  ["accentColor", "强调色", "#8fb7ff"],
  ["composerColor", "输入框", "#1d2b41"],
  ["menuColor", "侧栏", "#172335"],
];
const materialFields = [
  ["overlayOpacity", "背景遮罩浓度", 0, 100, "%", 35],
  ["composerBlur", "输入框模糊", 0, 60, "px", 0],
  ["menuBlur", "侧栏模糊", 0, 60, "px", 0],
  ["borderOpacity", "边框可见度", 0, 100, "%", 14],
];
const compositionFields = [
  ["imageFocusX", "水平焦点", 0, 100, "%", 50],
  ["imageFocusY", "垂直焦点", 0, 100, "%", 50],
  ["imageZoom", "图片缩放", 100, 200, "%", 100],
];
const baseFields = new Set(["transparency", "followTheme", "transparencyEnabled"]);
const colorCanvas = document.createElement("canvas");
colorCanvas.width = 1;
colorCanvas.height = 1;
const colorContext = colorCanvas.getContext("2d", { willReadFrequently: true });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showNotice(message, error = false) {
  $("notice-text").textContent = message;
  $("notice").classList.toggle("error", error);
  $("notice").hidden = false;
}

let disconnectedAt = 0;
const editorVersion = document.querySelector('meta[name="dreamskin-version"]')?.content;

async function api(path, body, signal) {
  let response;
  try {
    response = await fetch(`api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal || AbortSignal.timeout(body === undefined ? 12_000 : 360_000),
      cache: "no-store",
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    disconnectedAt ||= Date.now();
    const failure = new Error(Date.now() - disconnectedAt >= 60_000
      ? "本地服务尚未恢复。请在 NovaDesk 侧栏关闭并重新打开 DreamSkin 页面；若仍失败，请退出并重新启动 NovaDesk。已应用的皮肤不受影响。"
      : "编辑器与 NovaDesk 本地服务暂时断开，正在恢复连接。已应用到 Codex 的皮肤不受影响。");
    failure.connection = true;
    throw failure;
  }
  const serviceVersion = response.headers.get("X-DreamSkin-Version");
  if (response.ok && editorVersion && serviceVersion && serviceVersion !== editorVersion) {
    $("reload-editor").hidden = false;
    if (path === "status" && !state.dirty && !state.busy) location.reload();
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error(`本地服务返回了无法读取的响应（${response.status}）。请刷新页面重试。`);
  }
  if (response.status === 404) {
    $("reload-editor").hidden = false;
    const failure = new Error("编辑器连接地址已过期，请在 NovaDesk 侧栏重新打开 Codex DreamSkin。已应用的皮肤不受影响。");
    failure.connection = true;
    throw failure;
  }
  if (!response.ok || result.error) throw new Error(result.error || `操作失败（${response.status}），请重试。`);
  disconnectedAt = 0;
  return result;
}

function relativeImage(path) {
  if (typeof path !== "string" || !path) return "";
  const resolved = new URL(path, location.href);
  const base = new URL(".", location.href);
  if (resolved.origin !== base.origin || !resolved.pathname.startsWith(`${base.pathname}api/`)) return "";
  resolved.searchParams.set("v", state.imageRevision);
  return `${resolved.pathname.slice(base.pathname.length)}${resolved.search}`;
}

function themeImage(id) {
  return relativeImage(`api/image?theme=${encodeURIComponent(id)}`);
}

function copyPreferences(preferences) {
  return structuredClone(preferences && typeof preferences === "object" ? preferences : {});
}

function overrides() {
  return state.draft.appearanceOverrides || {};
}

function setPreference(key, value) {
  if (baseFields.has(key)) state.draft[key] = value;
  else {
    if (!state.draft.appearanceOverrides || typeof state.draft.appearanceOverrides !== "object") state.draft.appearanceOverrides = {};
    if (value === undefined) delete state.draft.appearanceOverrides[key];
    else state.draft.appearanceOverrides[key] = value;
    if (!Object.keys(state.draft.appearanceOverrides).length) delete state.draft.appearanceOverrides;
  }
  state.dirty = JSON.stringify(state.draft) !== JSON.stringify(state.status?.active?.preferences || {});
  updateAvailability();
  updatePreview();
  if (key === "shell") syncControls();
}

function validColor(color, fallback) {
  return typeof color === "string" && CSS.supports("color", color) ? color : fallback;
}

function colorBytes(color) {
  colorContext.clearRect(0, 0, 1, 1);
  colorContext.fillStyle = color;
  colorContext.fillRect(0, 0, 1, 1);
  return colorContext.getImageData(0, 0, 1, 1).data;
}

function colorHex(color) {
  return `#${Array.from(colorBytes(color).subarray(0, 3), (value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function numeric(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function themeColors() {
  const theme = state.status?.active?.theme || {};
  return theme.colors && Object.keys(theme.colors).length ? theme.colors : theme.palette || {};
}

function lightShell() {
  const shell = overrides().shell;
  const appearance = state.status?.active?.theme?.appearance;
  return shell === "light" || (shell !== "dark" && (appearance === "light" || (appearance !== "dark" && matchMedia("(prefers-color-scheme: light)").matches)));
}

function previewDefaults() {
  return lightShell()
    ? { textColor: "#24364b", accentColor: "#3565cf", composerColor: "#f4f7fc", menuColor: "#e9eff7" }
    : { textColor: "#e9eef5", accentColor: "#8fb7ff", composerColor: "#1d2b41", menuColor: "#172335" };
}

function effectiveColor(key, fallback) {
  const colors = themeColors();
  const themeKeys = { textColor: "text", accentColor: "accent", composerColor: "panel", menuColor: "background" };
  return validColor(overrides()[key], validColor(colors[themeKeys[key]], previewDefaults()[key] || fallback));
}

function defaultNumber(key, fallback) {
  const art = state.status?.active?.theme?.art || {};
  if (key === "imageFocusX") return Math.round(numeric(art.focusX, .5) * 100);
  if (key === "imageFocusY") return Math.round(numeric(art.focusY, .5) * 100);
  if (key === "imageZoom") return Math.round(numeric(art.zoom, 1) * 100);
  return fallback;
}

function buildControls() {
  for (const [key, label, fallback] of colorFields) {
    const row = element("div", "color-row");
    const name = element("label", "", label);
    name.htmlFor = key;
    const input = element("input");
    input.type = "color";
    input.id = key;
    input.dataset.pref = key;
    input.dataset.fallback = fallback;
    const output = element("output");
    output.id = `value-${key}`;
    output.htmlFor = key;
    const reset = element("button", "text-button", "还原");
    reset.type = "button";
    reset.setAttribute("aria-label", `还原${label}为主题设置`);
    reset.addEventListener("click", () => {
      setPreference(key, undefined);
      syncControls();
    });
    row.append(name, input, output, reset);
    $("color-controls").append(row);
  }
  for (const [container, fields] of [["material-controls", materialFields], ["composition-controls", compositionFields]]) {
    for (const [key, label, min, max, unit] of fields) {
      const row = element("div", "range-control");
      const name = element("label", "", label);
      name.htmlFor = key;
      const output = element("output");
      output.id = `value-${key}`;
      output.htmlFor = key;
      const input = element("input");
      input.id = key;
      input.type = "range";
      input.min = min;
      input.max = max;
      input.dataset.pref = key;
      input.dataset.unit = unit;
      row.append(name, output, input);
      $(container).append(row);
    }
  }
  $("preference-fields").addEventListener("input", (event) => {
    const input = event.target;
    const key = input.dataset.pref;
    if (!key) return;
    const value = input.type === "checkbox" ? input.checked : input.type === "range" ? Number(input.value) : input.value;
    setPreference(key, value);
    if (input.type === "range") $( `value-${key}`).textContent = `${value}${input.dataset.unit || "%"}`;
    if (input.type === "color") $(`value-${key}`).textContent = input.value;
  });
}

function syncControls() {
  const values = overrides();
  $("shell").value = ["light", "dark"].includes(values.shell) ? values.shell : "auto";
  $("followTheme").checked = state.draft.followTheme === true;
  $("transparencyEnabled").checked = state.draft.transparencyEnabled !== false;
  $("transparency").value = numeric(state.draft.transparency, 30);
  $("value-transparency").textContent = `${$("transparency").value}%`;
  for (const [key, , fallback] of colorFields) {
    const color = effectiveColor(key, fallback);
    $(key).value = colorHex(color);
    $(`value-${key}`).textContent = values[key] ? colorHex(color) : "主题默认";
  }
  for (const [key, , , , unit, fallback] of [...materialFields, ...compositionFields]) {
    $(key).value = numeric(values[key], defaultNumber(key, fallback));
    $(`value-${key}`).textContent = `${$(key).value}${unit}`;
  }
  updateAvailability();
}

function updateAvailability() {
  const active = Boolean(state.status?.active);
  const locked = state.busy || state.statusLoading;
  $("preference-fields").disabled = !active || locked;
  $("transparency").disabled = state.draft.followTheme === true || state.draft.transparencyEnabled === false;
  document.querySelectorAll("[data-mutation]").forEach((button) => { button.disabled = locked; });
  $("save-preferences").disabled = !active || !state.dirty || locked;
  $("save-copy").disabled = !active || !$("copy-name").value.trim() || locked;
  $("copy-name").disabled = !active || locked;
  $("revert-preferences").disabled = !state.dirty || locked;
  $("refresh-status").disabled = locked;
  $("retry-status").disabled = locked;
  $("dirty-state").textContent = !active ? "等待主题" : state.dirty ? "有未保存修改" : "已同步";
  $("dirty-state").classList.toggle("unsaved", state.dirty);
  $("controls-note").textContent = active ? "未调整的项目沿用主题设置。" : "先上传背景、下载主题或导入主题 ZIP。";
  document.querySelectorAll(".download-button").forEach((button) => {
    button.disabled = locked || state.downloaded.has(button.dataset.version);
  });
}

function updatePreview() {
  const active = state.status?.active;
  const image = active ? relativeImage(active.image) : "";
  const preview = $("preview");
  const values = overrides();
  const light = lightShell();
  const fallbacks = previewDefaults();
  const text = effectiveColor("textColor", fallbacks.textColor);
  const accent = effectiveColor("accentColor", fallbacks.accentColor);
  const composer = effectiveColor("composerColor", fallbacks.composerColor);
  const menu = effectiveColor("menuColor", fallbacks.menuColor);
  const colors = themeColors();
  const panelColor = validColor(colors.panel, fallbacks.composerColor);
  const explicitAlpha = colorBytes(panelColor)[3] / 255;
  const themeAlpha = explicitAlpha < 1 ? explicitAlpha : .7;
  const alpha = state.draft.transparencyEnabled === false ? 1 : state.draft.followTheme === true ? themeAlpha : 1 - numeric(state.draft.transparency, 30) / 100;
  const overlay = validColor(values.overlayColor, "#000000");
  const overlayRgb = colorBytes(overlay);
  const css = preview.style;
  css.setProperty("--preview-text", text);
  css.setProperty("--preview-accent", accent);
  css.setProperty("--preview-composer", colorBytes(composer).subarray(0, 3).join(", "));
  css.setProperty("--preview-menu", colorBytes(menu).subarray(0, 3).join(", "));
  css.setProperty("--preview-main", light ? "245, 248, 252" : "25, 37, 55");
  css.setProperty("--main-alpha", alpha * .35);
  css.setProperty("--preview-surface-alpha", alpha);
  css.setProperty("--preview-overlay", `rgba(${overlayRgb[0]}, ${overlayRgb[1]}, ${overlayRgb[2]}, ${numeric(values.overlayOpacity, 35) / 100})`);
  css.setProperty("--composer-blur", `${numeric(values.composerBlur, 0)}px`);
  css.setProperty("--menu-blur", `${numeric(values.menuBlur, 0)}px`);
  css.setProperty("--preview-border", numeric(values.borderOpacity, 14) / 100);
  css.setProperty("--focus-x", `${numeric(values.imageFocusX, defaultNumber("imageFocusX", 50))}%`);
  css.setProperty("--focus-y", `${numeric(values.imageFocusY, defaultNumber("imageFocusY", 50))}%`);
  css.setProperty("--zoom", numeric(values.imageZoom, defaultNumber("imageZoom", 100)) / 100);
  const accentRgb = colorBytes(accent);
  css.setProperty("--accent-ink", (accentRgb[0] * .299 + accentRgb[1] * .587 + accentRgb[2] * .114) > 155 ? "#14273f" : "#ffffff");
  $("preview-theme-name").textContent = active?.name || "尚未选择主题";
  $("preview-empty").hidden = Boolean(active);
  $("preview-image").hidden = !image;
  if (image && $("preview-image").getAttribute("src") !== image) $("preview-image").src = image;
  if (!image) $("preview-image").removeAttribute("src");
  $("background-description").textContent = state.dirty ? "上传前将保存当前修改 · PNG、JPEG、WebP" : active ? "更换当前主题的背景 · PNG、JPEG、WebP" : "上传图片开始创建 · PNG、JPEG、WebP";
}

function renderStatus() {
  const status = state.status;
  renderConnection();
  $("local-count").textContent = String(status.themes?.length || 0);
  syncControls();
  updatePreview();
  renderLocal();
  renderDiagnostics();
}

function renderConnection() {
  const current = state.connection;
  if (!current) return;
  const labels = {
    unsupported: "当前平台不支持", stopped: "等待启动 Codex", "restart-required": "需要重启 Codex",
    connecting: "正在应用主题", applied: "主题已生效", error: "主题需要修复",
  };
  $("skin-phase").textContent = labels[current.phase] || "正在检测 Codex";
  $("skin-phase").dataset.phase = current.phase || "connecting";
  $("skin-process").textContent = current.processRunning ? "运行中" : "未运行";
  $("skin-cdp").textContent = current.cdpReady ? "已开启" : "未开启";
  $("skin-injector").textContent = current.watcherRunning ? "运行中" : "未运行";
  $("skin-renderer").textContent = current.phase === "applied" ? "已验证" : "待验证";
  $("skin-message").textContent = current.message || "";
  $("skin-recovery").textContent = current.autoRestore?.lastError
    ? `自动恢复失败：${current.autoRestore.lastError}`
    : current.autoRestore?.recovering ? "正在自动恢复主题…"
    : current.autoRestore?.monitoring && current.enabled ? "已开启后台恢复 · 下次请通过 NovaDesk 启动器启动 Codex，保留主题所需接口。"
    : "通过 NovaDesk 启动器启动 Codex，可同时准备主题所需的连接参数。";
  $("connection-label").textContent = labels[current.phase] || "已连接本地服务";
  $("connection-dot").className = current.phase === "applied" ? "connected" : current.restartRequired ? "error" : "";
  $("connection-detail").textContent = current.message || "";
  $("runtime-state").textContent = current.message || "";
  if (!state.busy) $("enable-runtime").textContent = current.restartRequired ? "重启 Codex 并应用主题" : current.processRunning ? "应用 / 修复主题" : "启动 Codex 并应用主题";
}

let connectionReading = false;
async function refreshConnection() {
  if (connectionReading || document.hidden) return;
  connectionReading = true;
  try {
    state.connection = await api("connection");
    renderConnection();
  } catch (error) {
    $("skin-phase").textContent = "状态检测暂不可用";
    $("skin-message").textContent = error.message;
  } finally { connectionReading = false; }
}

async function loadStatus({ keepDraft = false } = {}) {
  const request = ++state.statusRequest;
  state.statusLoading = true;
  updateAvailability();
  try {
    const status = await api("status");
    if (request !== state.statusRequest) return;
    const sameTheme = status.active?.id === state.status?.active?.id;
    state.status = status;
    if (!(keepDraft && sameTheme && state.dirty)) {
      state.draft = copyPreferences(status.active?.preferences);
      state.dirty = false;
    }
    $("status-loading").hidden = true;
    $("status-error").hidden = true;
    $("editor-content").hidden = false;
    renderStatus();
    if (state.reconnecting) {
      state.reconnecting = false;
      state.imageRevision = Date.now();
      updatePreview();
      if (state.view === "market") loadMarket(state.market.offset);
    }
    if (state.connectionError && $("notice-text").textContent === state.connectionError) $("notice").hidden = true;
    state.connectionError = null;
  } catch (error) {
    if (request !== state.statusRequest) return;
    $("status-loading").hidden = true;
    $("status-error").hidden = false;
    $("status-error-text").textContent = error.message;
    $("connection-label").textContent = error.connection ? "编辑器正在重新连接" : "读取本地配置失败";
    $("connection-detail").textContent = error.message;
    if (error.connection) state.connectionError = error.message;
    if (error.connection) state.reconnecting = true;
    $("connection-dot").className = "error";
    if (!state.status) {
      $("editor-content").hidden = true;
      renderLocal();
    }
    throw error;
  } finally {
    if (request === state.statusRequest) {
      state.statusLoading = false;
      updateAvailability();
    }
  }
}

async function mutation(button, pendingLabel, action) {
  if (state.busy || state.statusLoading) return;
  state.busy = true;
  const label = button.textContent;
  button.textContent = pendingLabel;
  updateAvailability();
  try {
    await action();
  } catch (error) {
    showNotice(error.message, true);
  } finally {
    state.busy = false;
    if (button.isConnected && button.textContent === pendingLabel) button.textContent = label;
    updateAvailability();
  }
}

async function persistPreferences() {
  const active = state.status?.active;
  if (!active || !state.dirty) return;
  const preferences = copyPreferences(state.draft);
  await api("preferences", { themeId: active.id, preferences });
  state.status.active.preferences = preferences;
  state.dirty = false;
  updateAvailability();
}

function renderDiagnostics() {
  const info = state.project;
  const status = state.status;
  if (!info) return;
  $("about-version").textContent = `v${info.version}`;
  $("about-platform").textContent = `${info.platform} / ${info.architecture}${info.supported ? " · 支持" : " · 换肤暂不支持此平台"}`;
  $("about-engine").textContent = info.upstreamCommit.slice(0, 12);
  $("about-node").textContent = info.runtime.present ? `文件已准备 · 固定版本 ${info.runtime.version} · 使用前校验签名` : `尚未准备 · 将自动下载 ${info.runtime.version}`;
  $("about-codex").textContent = status?.live?.connected ? "调试接口可用，实际皮肤以启用校验为准" : "未连接或尚未启用";
  $("about-themes").textContent = status ? String(status.themes.length) : "尚未读取";
  $("diagnostic-summary").value = JSON.stringify({ product: info.name, version: info.version,
    platform: info.platform, architecture: info.architecture, supported: info.supported,
    node: { expectedVersion: info.runtime.version, filesPresent: info.runtime.present },
    codexDebugConnected: Boolean(status?.live?.connected), localThemeCount: status?.themes?.length ?? null,
    upstreamCommit: info.upstreamCommit }, null, 2);
}

async function loadProject() {
  try {
    state.project = await api("project");
    $("about-error").hidden = true;
    renderDiagnostics();
  } catch (error) {
    $("about-error").textContent = error.message;
    $("about-error").hidden = false;
  }
}

function changeView() {
  const requested = location.hash.slice(1);
  state.view = ["editor", "market", "local", "about"].includes(requested) ? requested : "editor";
  document.querySelectorAll(".view").forEach((view) => { view.hidden = view.id !== `view-${state.view}`; });
  document.querySelectorAll(".nav-link").forEach((link) => {
    if (link.dataset.view === state.view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (state.view === "market" && !state.market.loaded && !state.market.loading) loadMarket(0);
  if (state.view === "about") loadProject();
}

function addImage(container, src, alt) {
  const image = element("img");
  image.alt = alt;
  image.loading = "lazy";
  image.src = src;
  image.addEventListener("error", () => {
    container.replaceChildren(element("span", "image-unavailable", "暂无预览图"));
  }, { once: true });
  container.append(image);
}

function showMarketState(title, detail, retry = false) {
  const container = $("market-state");
  container.replaceChildren(element("h2", "", title));
  if (detail) container.append(element("p", "", detail));
  if (retry) {
    const button = element("button", "button secondary", "重新加载");
    button.type = "button";
    button.addEventListener("click", () => loadMarket(state.market.offset));
    container.append(button);
  }
  container.hidden = false;
}

function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderMarket(items) {
  const grid = $("market-grid");
  grid.replaceChildren();
  for (const item of items) {
    const id = String(item.id);
    const card = element("article", "theme-card");
    const art = element("div", "theme-art");
    addImage(art, relativeImage(`api/thumbnail?id=${encodeURIComponent(id)}`), `${item.name || "主题"}预览`);
    const body = element("div", "theme-card-body");
    body.append(element("h2", "", item.name || "未命名主题"));
    body.append(element("p", "theme-author", item.authorDisplayName || "社区作者"));
    const meta = element("p", "theme-meta");
    if (item.version !== undefined) meta.append(element("span", "", `版本 ${item.version}`));
    if (item.downloadCount !== undefined) meta.append(element("span", "", `${new Intl.NumberFormat("zh-CN").format(Number(item.downloadCount) || 0)} 次下载`));
    const size = formatBytes(item.packageBytes);
    if (size) meta.append(element("span", "", size));
    body.append(meta);
    const feedback = element("p", "card-feedback");
    feedback.setAttribute("role", "status");
    const actions = element("div", "theme-actions");
    const note = element("span");
    const button = element("button", "button secondary download-button", state.downloaded.has(id) ? "已下载" : "下载到本地");
    button.type = "button";
    button.dataset.version = id;
    button.dataset.mutation = "";
    button.setAttribute("aria-label", `下载 ${item.name || "主题"} 到本地`);
    if (state.downloaded.has(id)) note.textContent = "在本地主题中应用";
    button.addEventListener("click", () => mutation(button, "下载中…", async () => {
      feedback.textContent = "正在下载并安装主题…";
      feedback.classList.remove("error");
      try {
        const result = await api("download", { versionId: id });
        state.downloaded.add(id);
        note.textContent = "在本地主题中应用";
        button.textContent = "已下载";
        feedback.textContent = result.message || "已保存到本地主题。";
        showNotice(result.message || "主题已下载。打开「本地主题」选择应用。");
        await loadStatus({ keepDraft: true });
      } catch (error) {
        feedback.textContent = error.message;
        feedback.classList.add("error");
        throw error;
      }
    }));
    actions.append(note, button);
    body.append(actions, feedback);
    card.append(art, body);
    grid.append(card);
  }
  updateAvailability();
}

async function loadMarket(offset) {
  state.market.controller?.abort();
  const controller = new AbortController();
  state.market.controller = controller;
  state.market.loading = true;
  state.market.offset = offset;
  $("market-grid").replaceChildren();
  $("market-pagination").hidden = true;
  $("market-count").textContent = "正在加载市场…";
  showMarketState("正在读取官方主题", "主题封面和下载信息来自 Dream Skin 市场。");
  const params = new URLSearchParams({ sort: $("market-sort").value, q: $("market-query").value.trim(), offset: String(offset) });
  try {
    const result = await api(`market?${params}`, undefined, controller.signal);
    if (controller.signal.aborted) return;
    state.market.loaded = true;
    state.market.total = Number(result.total) || 0;
    state.market.limit = Math.max(1, Number(result.limit) || 12);
    state.market.offset = Number(result.offset) || 0;
    $("market-count").textContent = `共 ${state.market.total} 个主题`;
    const items = Array.isArray(result.items) ? result.items : [];
    $("market-state").hidden = items.length > 0;
    if (!items.length) showMarketState("没有找到主题", $("market-query").value.trim() ? "试试其他关键词，或清空搜索查看全部主题。" : "市场暂时没有可显示的主题，请稍后刷新。");
    renderMarket(items);
    const page = Math.floor(state.market.offset / state.market.limit) + 1;
    const pages = Math.max(1, Math.ceil(state.market.total / state.market.limit));
    $("market-page").textContent = `${page} / ${pages}`;
    $("market-prev").disabled = state.market.offset === 0;
    $("market-next").disabled = state.market.offset + state.market.limit >= state.market.total;
    $("market-pagination").hidden = state.market.total <= state.market.limit;
  } catch (error) {
    if (error.name === "AbortError") return;
    state.market.loaded = false;
    $("market-count").textContent = "市场加载失败";
    showMarketState("无法读取主题市场", error.message, true);
  } finally {
    if (state.market.controller === controller) state.market.loading = false;
  }
}

function confirmThemeSwitch() {
  if (!state.dirty) return Promise.resolve("discard");
  return new Promise((resolve) => {
    const dialog = $("switch-dialog");
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

function renderLocal() {
  const grid = $("local-grid");
  grid.replaceChildren();
  const themes = state.status?.themes || [];
  const empty = $("local-state");
  empty.hidden = themes.length > 0;
  empty.replaceChildren();
  if (!state.status) {
    empty.append(element("h2", "", "本地主题尚未读取"), element("p", "", "请在外观定制中重新连接本地服务。"));
    const button = element("button", "button secondary", "重新连接");
    button.type = "button";
    button.addEventListener("click", () => { location.hash = "editor"; refreshStatus(); });
    empty.append(button);
    return;
  }
  if (!themes.length) {
    empty.append(element("h2", "", "还没有本地主题"), element("p", "", "从主题市场下载，导入主题 ZIP，或上传背景创建自己的外观。"));
    const button = element("button", "button primary", "浏览主题市场");
    button.type = "button";
    button.addEventListener("click", () => { location.hash = "market"; });
    empty.append(button);
  }
  for (const theme of themes) {
    const active = theme.id === state.status.active?.id;
    const card = element("article", `theme-card${active ? " active" : ""}`);
    const art = element("div", "theme-art");
    addImage(art, themeImage(theme.id), `${theme.name || "主题"}预览`);
    const body = element("div", "theme-card-body");
    body.append(element("h2", "", theme.name || "未命名主题"));
    const actions = element("div", "theme-actions");
    const label = element("span", "", active ? "当前使用" : "已保存在本地");
    const button = element("button", `button ${active ? "secondary" : "primary"}`, active ? "编辑外观" : "应用主题");
    button.type = "button";
    button.dataset.mutation = "";
    button.setAttribute("aria-label", `${active ? "编辑" : "应用"} ${theme.name || "主题"}`);
    button.addEventListener("click", async () => {
      if (state.busy || state.statusLoading) return;
      if (active) { location.hash = "editor"; return; }
      const decision = await confirmThemeSwitch();
      if (decision === "cancel" || !decision) return;
      await mutation(button, "应用中…", async () => {
        if (decision === "save") await persistPreferences();
        const result = await api("use", { id: theme.id });
        state.imageRevision = Date.now();
        await loadStatus();
        location.hash = "editor";
        showNotice(result.message || `已切换到「${theme.name || "主题"}」。`);
      });
    });
    actions.append(label, button);
    body.append(actions);
    card.append(art, body);
    grid.append(card);
  }
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result).split(",")[1]), { once: true });
    reader.addEventListener("error", () => reject(new Error("无法读取文件，请重新选择。")), { once: true });
    reader.addEventListener("abort", () => reject(new Error("文件读取已取消。")), { once: true });
    reader.readAsDataURL(file);
  });
}

async function refreshStatus() {
  try {
    await loadStatus({ keepDraft: true });
  } catch (error) {
    showNotice(error.message, true);
    if (error.connection) state.connectionError = error.message;
  }
}

function bindEvents() {
  $("reload-editor").addEventListener("click", () => location.reload());
  $("create-shortcut").addEventListener("click", () => mutation($("create-shortcut"), "创建中…", async () => {
    const result = await api("shortcut", {});
    showNotice(result.message);
  }));
  const reconnect = () => {
    if (!document.hidden && !state.busy && !state.statusLoading) refreshStatus();
  };
  addEventListener("focus", reconnect);
  addEventListener("focus", refreshConnection);
  document.addEventListener("visibilitychange", refreshConnection);
  setInterval(refreshConnection, 2_000);
  refreshConnection();
  document.addEventListener("visibilitychange", reconnect);
  setInterval(reconnect, 15_000);
  addEventListener("hashchange", changeView);
  addEventListener("beforeunload", (event) => {
    if (state.dirty) { event.preventDefault(); event.returnValue = ""; }
  });
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { syncControls(); updatePreview(); });
  $("dismiss-notice").addEventListener("click", () => { $("notice").hidden = true; });
  $("refresh-status").addEventListener("click", refreshStatus);
  $("retry-status").addEventListener("click", refreshStatus);
  $("prepare-runtime").addEventListener("click", () => mutation($("prepare-runtime"), "正在下载或校验…", async () => {
    const result = await api("runtime", {});
    await loadProject();
    showNotice(result.message);
  }));
  $("copy-diagnostics").addEventListener("click", async () => {
    const field = $("diagnostic-summary");
    if (!field.value) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(field.value);
      showNotice("诊断摘要已复制，可粘贴到问题报告中。");
    } catch {
      field.focus(); field.select();
      showNotice("此窗口不允许自动复制，摘要已选中，请按 Ctrl+C。");
    }
  });
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => { location.hash = button.dataset.go; }));
  $("switch-dialog").addEventListener("click", (event) => {
    const button = event.target.closest("[data-decision]");
    if (button) $("switch-dialog").close(button.dataset.decision);
  });
  $("cancel-restart").addEventListener("click", () => $("restart-dialog").close("cancel"));
  $("confirm-restart").addEventListener("click", () => $("restart-dialog").close("restart"));
  $("preferences-form").addEventListener("submit", (event) => {
    event.preventDefault();
    mutation($("save-preferences"), "保存中…", async () => {
      await persistPreferences();
      await loadStatus();
      showNotice("外观修改已保存。连接中的 Codex 将读取新设置。");
    });
  });
  $("revert-preferences").addEventListener("click", () => {
    state.draft = copyPreferences(state.status?.active?.preferences);
    state.dirty = false;
    syncControls();
    updatePreview();
  });
  $("copy-name").addEventListener("input", updateAvailability);
  $("save-copy").addEventListener("click", () => mutation($("save-copy"), "另存中…", async () => {
    const name = $("copy-name").value.trim();
    if (!name) throw new Error("请为新主题输入名称。");
    await persistPreferences();
    const result = await api("save", { name });
    $("copy-name").value = "";
    await loadStatus();
    showNotice(result.message || `已将「${name}」保存到本地主题。`);
  }));
  $("enable-runtime").addEventListener("click", () => mutation($("enable-runtime"), "正在启用…", async () => {
    let result = await api("enable", {});
    if (result.outcome === "restart-required") {
      const dialog = $("restart-dialog");
      dialog.returnValue = "cancel";
      const decision = new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
      dialog.showModal();
      if (await decision !== "restart") return;
      $("enable-runtime").textContent = "正在重启并验证…";
      try { result = await api("enable", { restartToken: result.restartToken }); }
      finally { $("enable-runtime").textContent = "正在启用…"; }
    }
    await loadStatus({ keepDraft: true });
    $("runtime-state").textContent = result.message;
    showNotice(result.message);
  }));
  $("upload-background").addEventListener("click", () => $("background-file").click());
  $("background-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    mutation($("upload-background"), "上传中…", async () => {
      const extensions = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
      const extension = extensions[file.type];
      if (!extension) throw new Error("请选择 PNG、JPEG 或 WebP 图片。");
      if (file.size > 10 * 1024 * 1024) throw new Error("背景图片不能超过 10 MiB，请选择更小的图片。");
      await persistPreferences();
      const result = await api("background", { name: file.name.replace(/\.[^.]+$/, ""), data: await fileBase64(file), extension });
      state.imageRevision = Date.now();
      await loadStatus();
      showNotice(result.message || "背景图片已更新。可以继续调整外观。" );
    });
  });
  $("import-theme").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    mutation($("import-theme"), "导入中…", async () => {
      if (!/\.zip$/i.test(file.name)) throw new Error("请选择 Dream Skin 主题 ZIP 文件。");
      if (file.size > 32 * 1024 * 1024) throw new Error("主题 ZIP 不能超过 32 MiB，请选择更小的文件。");
      const result = await api("import", { data: await fileBase64(file) });
      state.imageRevision = Date.now();
      await loadStatus({ keepDraft: true });
      showNotice(result.message || "主题已导入，在本地主题中选择应用。" );
    });
  });
  let searchTimer;
  $("market-query").addEventListener("input", () => {
    clearTimeout(searchTimer);
    state.market.controller?.abort();
    searchTimer = setTimeout(() => loadMarket(0), 350);
  });
  $("market-search").addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(searchTimer);
    loadMarket(0);
  });
  $("market-sort").addEventListener("change", () => { clearTimeout(searchTimer); loadMarket(0); });
  $("retry-market").addEventListener("click", () => { clearTimeout(searchTimer); loadMarket(state.market.offset); });
  $("market-prev").addEventListener("click", () => loadMarket(Math.max(0, state.market.offset - state.market.limit)));
  $("market-next").addEventListener("click", () => loadMarket(state.market.offset + state.market.limit));
  $("preview-image").addEventListener("error", () => {
    $("preview-image").hidden = true;
    $("background-description").textContent = "背景图片读取失败，请重新上传图片或刷新状态。";
  });
}

buildControls();
bindEvents();
changeView();
refreshStatus();
