(() => {
  "use strict";

  const Search = window.PromptSearch;
  const TOKEN = document.querySelector('meta[name="prompt-hub-token"]')?.content || "";
  const MAX_IMPORT =
    Number(document.querySelector('meta[name="prompt-hub-max-import"]')?.content) ||
    256 * 1024 * 1024;
  const $ = (id) => document.getElementById(id);

  const els = {
    appShell: $("appShell"),
    backButton: $("backButton"),
    status: $("status"),
    searchInput: $("searchInput"),
    searchClearButton: $("searchClearButton"),
    commandButton: $("commandButton"),
    newButton: $("newButton"),
    themeButton: $("themeButton"),
    themeIconSun: $("themeIconSun"),
    themeIconMoon: $("themeIconMoon"),

    narrowFilterButton: $("narrowFilterButton"),
    narrowFilterLabel: $("narrowFilterLabel"),
    narrowFavButton: $("narrowFavButton"),
    narrowCategoriesButton: $("narrowCategoriesButton"),
    narrowBackupButton: $("narrowBackupButton"),

    navAllButton: $("navAllButton"),
    navFavButton: $("navFavButton"),
    allCount: $("allCount"),
    favCount: $("favCount"),
    categoriesButton: $("categoriesButton"),
    categoryNavList: $("categoryNavList"),
    tagCloud: $("tagCloud"),
    backupButton: $("backupButton"),

    activeFiltersBar: $("activeFiltersBar"),
    listMeta: $("listMeta"),
    list: $("list"),
    emptyState: $("emptyState"),

    placeholder: $("placeholder"),
    detailView: $("detailView"),
    detailTitle: $("detailTitle"),
    detailMeta: $("detailMeta"),
    detailFavButton: $("detailFavButton"),
    detailFavText: $("detailFavText"),
    detailEditButton: $("detailEditButton"),
    detailDeleteButton: $("detailDeleteButton"),
    detailCopyButton: $("detailCopyButton"),
    detailCopyLabel: $("detailCopyLabel"),
    detailBodyStats: $("detailBodyStats"),
    selectAllBodyButton: $("selectAllBodyButton"),
    detailBodyPre: $("detailBodyPre"),

    editorView: $("editorView"),
    editorHeading: $("editorHeading"),
    dirtyBadge: $("dirtyBadge"),
    editorCloseButton: $("editorCloseButton"),
    editor: $("editor"),
    titleInput: $("titleInput"),
    categoryPicker: $("categoryPicker"),
    categoryTrigger: $("categoryTrigger"),
    categoryValueText: $("categoryValueText"),
    categoryPopover: $("categoryPopover"),
    categorySearchInput: $("categorySearchInput"),
    categoryListbox: $("categoryListbox"),
    categoryQuickManageButton: $("categoryQuickManageButton"),
    favoriteSwitch: $("favoriteSwitch"),
    favoriteSwitchText: $("favoriteSwitchText"),
    tagCombobox: $("tagCombobox"),
    tagChips: $("tagChips"),
    tagInput: $("tagInput"),
    addTagButton: $("addTagButton"),
    tagPopover: $("tagPopover"),
    tagSuggestionList: $("tagSuggestionList"),
    editorBodyStats: $("editorBodyStats"),
    bodyInput: $("bodyInput"),
    editorError: $("editorError"),
    saveButton: $("saveButton"),
    cancelButton: $("cancelButton"),
    copyButton: $("copyButton"),
    editorMeta: $("editorMeta"),
    deleteButton: $("deleteButton"),

    toast: $("toast"),
    modal: $("modal"),
    modalDialog: $("modalDialog"),
    modalIconWrap: $("modalIconWrap"),
    modalTitle: $("modalTitle"),
    modalBody: $("modalBody"),
    modalActions: $("modalActions"),
    modalCloseButton: $("modalCloseButton"),

    commandBackdrop: $("commandBackdrop"),
    commandInput: $("commandInput"),
    commandList: $("commandList"),
    commandCount: $("commandCount"),

    filePicker: $("filePicker"),
  };

  const state = {
    categories: [],
    prompts: [],
    filters: { query: "", categoryId: null, tags: [], favoriteOnly: false },
    selectedId: null,
    mode: "view", // "view" | "create" | "edit"
    draft: null,
    draftIsNew: false,
    draftMissing: false,
    editVersion: 0,
    dirty: false,
    bodyDirty: false,
    busy: false,
    loadError: null,
    hasHostTheme: false,
    hostTheme: "light",
    hostTokens: null,
    themeOverride: null,
    theme: "light",
    themeInteraction: 0,
    themeSaving: false,
    themePending: undefined,
    themeConfirmed: null,
    themeKnown: false,
    themeRequestSeq: 0,
    themeConfirmedSeq: 0,
    themeNeedsReconcile: false,
    pane: "list",
    categoryPopoverOpen: false,
    categoryActiveIndex: 0,
    tagPopoverOpen: false,
    tagActiveIndex: 0,
    commandActiveIndex: 0,
    modalReturnFocus: null,
    modalOnClose: null,
    commandReturnFocus: null,
    toastTimer: null,
    copyLabelTimer: null,
  };

  const timeFormat = new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  function clone(value) {
    return structuredClone(value);
  }

  function formatTime(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? timeFormat.format(date) : "";
  }

  function isNarrow() {
    return matchMedia("(max-width: 860px)").matches;
  }

  function isComposing(event) {
    return event.isComposing === true || event.keyCode === 229;
  }

  function categoryNameOf(categoryId) {
    if (!categoryId) return "未分类";
    return state.categories.find((entry) => entry.id === categoryId)?.name || "未分类";
  }

  function createSvgIcon(paths, cls = "icon icon-sm") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", cls);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const def of paths) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", def.tag || "path");
      for (const [k, v] of Object.entries(def)) {
        if (k !== "tag") node.setAttribute(k, v);
      }
      svg.append(node);
    }
    return svg;
  }

  const ICONS = {
    star: [{ tag: "polygon", points: "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" }],
    copy: [
      { tag: "rect", x: "9", y: "9", width: "13", height: "13", rx: "2" },
      { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" },
    ],
    check: [{ tag: "polyline", points: "20 6 9 17 4 12" }],
    folder: [{ d: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }],
    inbox: [
      { tag: "polyline", points: "22 12 16 12 14 15 10 15 8 12 2 12" },
      { d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" },
    ],
    searchOff: [
      { tag: "circle", cx: "11", cy: "11", r: "7" },
      { d: "m20 20-3.5-3.5M8.5 8.5l5 5M13.5 8.5l-5 5" },
    ],
    alert: [
      { tag: "circle", cx: "12", cy: "12", r: "9" },
      { d: "M12 8v4M12 16h.01" },
    ],
    trash: [
      { tag: "polyline", points: "3 6 5 6 21 6" },
      { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" },
    ],
    upload: [
      { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" },
      { tag: "polyline", points: "17 8 12 3 7 8" },
      { tag: "line", x1: "12", y1: "3", x2: "12", y2: "15" },
    ],
    download: [
      { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" },
      { tag: "polyline", points: "7 10 12 15 17 10" },
      { tag: "line", x1: "12", y1: "15" , x2: "12", y2: "3" },
    ],
    plus: [{ d: "M12 5v14M5 12h14" }],
    close: [{ d: "M18 6 6 18M6 6l12 12" }],
  };

  // ---------- API ----------

  async function parseResponse(response) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const baseMessage = data?.error?.message || `请求失败（${response.status}）`;
      const message =
        response.status === 401 || data?.error?.code === "unauthorized"
          ? `${baseMessage}（本地服务可能已重启，当前内容仍保留，建议先复制正文再刷新页面）`
          : baseMessage;
      const error = new Error(message);
      error.code = data?.error?.code;
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function api(path, { method = "GET", body, raw } = {}) {
    const headers = { "X-Prompt-Hub-Token": TOKEN };
    let payload;
    if (raw !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = raw;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const requestUrl = new URL(path, location.href).href;
    let response;
    try {
      response = await fetch(requestUrl, {
        method,
        headers,
        body: payload,
        cache: "no-store",
      });
    } catch (error) {
      const target = location.host || "127.0.0.1";
      const wrapped = new Error(
        `无法连接本地提示词服务（${target}），本次请求未发出。可能原因：服务已停止、NovaDesk 重载/重启导致端口或进程变化，或请求被拦截。当前内容仍保留，可先复制正文后重新打开页面（${error?.message || "network error"}）。`,
      );
      wrapped.code = "network_error";
      wrapped.cause = error;
      throw wrapped;
    }
    return parseResponse(response);
  }

  // ---------- Theme ----------

  function setHostTokensApplied(apply) {
    if (!state.hostTokens) return;
    for (const [key, value] of Object.entries(state.hostTokens)) {
      if (apply) {
        document.documentElement.style.setProperty(`--novadesk-${key}`, value);
      } else {
        document.documentElement.style.removeProperty(`--novadesk-${key}`);
      }
    }
  }

  function isThemeValue(value) {
    return value === null || value === "light" || value === "dark";
  }

  function themeLabel(value) {
    return value === "dark" ? "深色" : "浅色";
  }

  function followLabel() {
    return state.hasHostTheme ? "NovaDesk" : "系统";
  }

  function renderTheme() {
    document.documentElement.dataset.theme = state.theme;
    setHostTokensApplied(state.theme === state.hostTheme);
    const isDark = state.theme === "dark";
    els.themeIconSun.toggleAttribute("hidden", isDark);
    els.themeIconMoon.toggleAttribute("hidden", !isDark);
    const action = isDark ? "切换到浅色主题" : "切换到深色主题";
    const source = state.themeOverride === null
      ? `跟随${followLabel()}`
      : "已手动选择；快速跳转中可恢复跟随";
    els.themeButton.title = `${action}（${source}${state.themeSaving ? "；正在保存…" : ""}）`;
    els.themeButton.setAttribute("aria-label", els.themeButton.title);
    if (state.themeSaving) {
      els.themeButton.setAttribute("aria-busy", "true");
    } else {
      els.themeButton.removeAttribute("aria-busy");
    }
    if (!els.commandBackdrop.hidden) renderCommandList();
  }

  function applyThemeChoice(value) {
    const override = value === "light" || value === "dark" ? value : null;
    state.themeOverride = override;
    state.theme = override ?? state.hostTheme;
    renderTheme();
  }

  function toggleTheme() {
    setThemeOverride(state.theme === "dark" ? "light" : "dark");
  }

  function setThemeOverride(value, { persist = true } = {}) {
    const override = value === "light" || value === "dark" ? value : null;
    if (persist && state.themeSaving) {
      toast("主题偏好正在保存，请稍候再切换");
      return;
    }
    state.themeInteraction += 1;
    state.themeNeedsReconcile = false;
    applyThemeChoice(override);
    if (!persist) return;
    state.themePending = override;
    void flushThemeSaves();
  }

  function noteThemeServerValue(seq, theme) {
    if (seq <= state.themeConfirmedSeq) return false;
    state.themeConfirmed = theme;
    state.themeKnown = true;
    state.themeConfirmedSeq = seq;
    return true;
  }

  function themeResponseOk(data) {
    return Boolean(
      data &&
        Object.prototype.hasOwnProperty.call(data, "theme") &&
        isThemeValue(data.theme),
    );
  }

  async function fetchThemePreference() {
    const seq = ++state.themeRequestSeq;
    const revision = state.themeInteraction;
    const data = await api("api/preferences");
    if (!themeResponseOk(data)) throw new Error("主题偏好响应无效");
    return {
      revision,
      theme: data.theme,
      latest: noteThemeServerValue(seq, data.theme),
    };
  }

  async function reconcileThemeAfterFailure() {
    const revision = state.themeInteraction;
    try {
      const { theme, latest } = await fetchThemePreference();
      if (
        latest &&
        state.themeInteraction === revision &&
        state.themePending === undefined
      ) {
        applyThemeChoice(theme);
        state.themeNeedsReconcile = false;
        return;
      }
    } catch {
      // Keep the last confirmed value.
    }
    if (state.themeInteraction !== revision || state.themePending !== undefined) return;
    applyThemeChoice(state.themeKnown ? state.themeConfirmed : null);
  }

  async function flushThemeSaves() {
    if (state.themeSaving) return;
    state.themeSaving = true;
    renderTheme();
    try {
      while (state.themePending !== undefined) {
        const value = state.themePending;
        state.themePending = undefined;
        const seq = ++state.themeRequestSeq;
        try {
          const saved = await api("api/preferences", {
            method: "PUT",
            body: { theme: value },
          });
          if (!themeResponseOk(saved)) throw new Error("主题偏好响应无效");
          noteThemeServerValue(seq, saved.theme);
          state.themeNeedsReconcile = false;
          if (state.themePending === undefined) {
            applyThemeChoice(saved.theme);
            toast(
              saved.theme === null
                ? `已恢复跟随${followLabel()}主题`
                : `已记住${themeLabel(saved.theme)}主题`,
            );
          }
        } catch (error) {
          if (state.themePending === undefined) {
            state.themeNeedsReconcile = true;
            await reconcileThemeAfterFailure();
            toast(`主题偏好未能保存：${error.message}`, "error");
          }
        }
      }
    } finally {
      state.themeSaving = false;
      renderTheme();
    }
  }

  async function loadThemePreference() {
    const revision = state.themeInteraction;
    try {
      const { theme, latest } = await fetchThemePreference();
      if (!latest) return;
      const unchanged =
        state.themeInteraction === revision && state.themePending === undefined;
      if (unchanged || state.themeNeedsReconcile) {
        applyThemeChoice(theme);
        state.themeNeedsReconcile = false;
      }
    } catch (error) {
      if (state.themeInteraction === revision) {
        toast(`主题偏好读取失败，已跟随${followLabel()}主题：${error.message}`, "error");
      }
    }
  }

  function applyTheme() {
    const params = new URLSearchParams(location.search);
    let tokens = null;
    try {
      tokens = JSON.parse(params.get("tokens") || "null");
    } catch {
      tokens = null;
    }
    if (tokens && typeof tokens === "object") {
      const clean = {};
      for (const [key, value] of Object.entries(tokens)) {
        const text = String(value ?? "").trim();
        if (text) clean[key] = text;
      }
      if (Object.keys(clean).length) state.hostTokens = clean;
    }
    const paramTheme = params.get("theme");
    if (paramTheme === "dark" || paramTheme === "light") {
      state.hostTheme = paramTheme;
      state.hasHostTheme = true;
    } else {
      state.hostTheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      state.hasHostTheme = false;
    }
    state.themeOverride = null;
    state.theme = state.hostTheme;
    state.themeConfirmed = null;
    state.themeKnown = false;
    state.themeRequestSeq = 0;
    state.themeConfirmedSeq = 0;
    state.themeNeedsReconcile = false;
    renderTheme();

    if (!state.hasHostTheme) {
      const media = matchMedia("(prefers-color-scheme: dark)");
      const onChange = () => {
        state.hostTheme = media.matches ? "dark" : "light";
        if (state.themeOverride === null) state.theme = state.hostTheme;
        renderTheme();
      };
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", onChange);
      } else if (typeof media.addListener === "function") {
        media.addListener(onChange);
      }
    }
  }

  // ---------- Feedback ----------

  function toast(message, kind = "") {
    els.toast.replaceChildren();
    els.toast.className = kind === "error" ? "toast error" : "toast";
    els.toast.append(
      createSvgIcon(kind === "error" ? ICONS.alert : ICONS.check, kind === "error" ? "icon icon-sm" : "icon icon-sm toast-ok"),
    );
    const text = document.createElement("span");
    text.textContent = message;
    els.toast.append(text);
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, kind === "error" ? 4200 : 2400);
  }

  function setStatus(text) {
    els.status.textContent = text;
    els.status.hidden = !text;
  }

  function showEditorError(message) {
    els.editorError.textContent = message;
    els.editorError.hidden = false;
  }

  function clearEditorError() {
    els.editorError.hidden = true;
    els.editorError.textContent = "";
  }

  // ---------- Safe Body Preview ----------

  function renderSafeBodyPre(preEl, rawBody) {
    preEl.replaceChildren();
    const text = String(rawBody || "");
    if (text.length > 80_000) {
      preEl.textContent = text;
      return;
    }

    const lines = text.split(/(\n)/);
    if (lines.length > 3000) {
      preEl.textContent = text;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const part of lines) {
      if (part === "\n") {
        frag.append(document.createTextNode("\n"));
        continue;
      }
      if (!part) continue;

      if (/^#{1,6}\s/.test(part)) {
        const span = document.createElement("span");
        span.className = "tok-heading";
        span.textContent = part;
        frag.append(span);
        continue;
      }
      if (/^```/.test(part.trimStart())) {
        const span = document.createElement("span");
        span.className = "tok-fence";
        span.textContent = part;
        frag.append(span);
        continue;
      }

      const varPattern = /(\{\{[^}\n]+\}\})/g;
      let lastIndex = 0;
      let match;
      let hasVar = false;
      while ((match = varPattern.exec(part)) !== null) {
        hasVar = true;
        if (match.index > lastIndex) {
          frag.append(document.createTextNode(part.slice(lastIndex, match.index)));
        }
        const vSpan = document.createElement("span");
        vSpan.className = "tok-var";
        vSpan.textContent = match[0];
        frag.append(vSpan);
        lastIndex = varPattern.lastIndex;
      }
      if (!hasVar) {
        frag.append(document.createTextNode(part));
      } else if (lastIndex < part.length) {
        frag.append(document.createTextNode(part.slice(lastIndex)));
      }
    }

    preEl.append(frag);
  }

  // ---------- Modal ----------

  function openModal({ title, body, actions = [], tone = "", onClose = null }) {
    if (els.modal.hidden) {
      state.modalReturnFocus = document.activeElement;
    }
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();
    state.modalOnClose = onClose;
    els.modalTitle.textContent = title;

    els.modalIconWrap.replaceChildren();
    if (tone === "danger") {
      els.modalIconWrap.className = "dialog-icon-badge tone-danger";
      els.modalIconWrap.append(createSvgIcon(ICONS.trash));
      els.modalIconWrap.hidden = false;
    } else if (tone === "warn") {
      els.modalIconWrap.className = "dialog-icon-badge tone-warn";
      els.modalIconWrap.append(createSvgIcon(ICONS.alert));
      els.modalIconWrap.hidden = false;
    } else if (tone === "info") {
      els.modalIconWrap.className = "dialog-icon-badge tone-info";
      els.modalIconWrap.append(createSvgIcon(ICONS.folder));
      els.modalIconWrap.hidden = false;
    } else {
      els.modalIconWrap.hidden = true;
    }

    els.modalBody.replaceChildren();
    if (typeof body === "string") {
      const p = document.createElement("p");
      p.textContent = body;
      els.modalBody.append(p);
    } else if (body) {
      els.modalBody.append(body);
    }
    els.modalActions.replaceChildren();
    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.className = action.kind === "primary"
        ? "btn btn-primary"
        : action.kind === "danger"
          ? "btn btn-danger-solid"
          : "btn";
      button.addEventListener("click", action.onClick);
      els.modalActions.append(button);
    }
    els.modal.hidden = false;
    const focusable = els.modalDialog.querySelector(
      "input, textarea, select, button:not(#modalCloseButton):not([disabled])",
    );
    (focusable || els.modalCloseButton)?.focus();
  }

  function closeModal() {
    if (els.modal.hidden) return;
    els.modal.hidden = true;
    els.modalBody.replaceChildren();
    els.modalActions.replaceChildren();
    const returnTo = state.modalReturnFocus;
    state.modalReturnFocus = null;
    const onClose = state.modalOnClose;
    state.modalOnClose = null;
    returnTo?.focus?.();
    onClose?.();
  }

  function confirmModal(title, message, confirmLabel, onConfirm, tone = "danger") {
    openModal({
      title,
      body: message,
      tone,
      actions: [
        { label: "取消", onClick: closeModal },
        {
          label: confirmLabel,
          kind: "danger",
          onClick: () => {
            closeModal();
            Promise.resolve(onConfirm()).catch((error) => toast(error.message, "error"));
          },
        },
      ],
    });
  }

  function guardUnsaved(action) {
    if (!state.dirty) {
      action();
      return;
    }
    openModal({
      title: "放弃未保存的修改？",
      body: "当前编辑的内容尚未保存，继续操作会丢失这些修改。",
      tone: "warn",
      actions: [
        { label: "继续编辑", onClick: closeModal },
        {
          label: "放弃修改",
          kind: "danger",
          onClick: () => {
            closeModal();
            state.dirty = false;
            state.bodyDirty = false;
            action();
          },
        },
      ],
    });
  }

  // ---------- Filtering, Rail and List ----------

  function sanitizeFilters() {
    const categoryIds = new Set(state.categories.map((category) => category.id));
    if (
      state.filters.categoryId !== null &&
      state.filters.categoryId !== false &&
      !categoryIds.has(state.filters.categoryId)
    ) {
      state.filters.categoryId = null;
    }
    const existingTags = new Set(Search.tagCounts(state.prompts).map((entry) => entry.tag));
    state.filters.tags = state.filters.tags.filter((tag) => existingTags.has(tag));
    if (document.activeElement !== els.searchInput) {
      els.searchInput.value = state.filters.query;
    }
    els.searchClearButton.hidden = !els.searchInput.value;
  }

  function clearFilters() {
    state.filters = { query: "", categoryId: null, tags: [], favoriteOnly: false };
    els.searchInput.value = "";
    renderAll();
    if (!isNarrow() || state.pane === "list") {
      els.searchInput.focus();
    }
  }

  function renderRail() {
    const total = state.prompts.length;
    const favTotal = state.prompts.filter((prompt) => prompt.favorite === true).length;
    const uncatCount = state.prompts.filter((prompt) => !prompt.categoryId).length;

    els.allCount.textContent = String(total);
    els.favCount.textContent = String(favTotal);

    const isAllActive =
      state.filters.categoryId === null &&
      !state.filters.favoriteOnly &&
      state.filters.tags.length === 0;
    els.navAllButton.setAttribute("aria-current", isAllActive ? "true" : "false");
    els.navFavButton.setAttribute("aria-pressed", state.filters.favoriteOnly ? "true" : "false");

    els.categoryNavList.replaceChildren();
    const catCounts = new Map();
    for (const prompt of state.prompts) {
      if (prompt.categoryId) {
        catCounts.set(prompt.categoryId, (catCounts.get(prompt.categoryId) || 0) + 1);
      }
    }

    const addCatNav = (id, name, count) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "nav-item";
      const active = state.filters.categoryId === id;
      btn.setAttribute("aria-current", active ? "true" : "false");
      btn.append(createSvgIcon(ICONS.folder));

      const lbl = document.createElement("span");
      lbl.className = "nav-label";
      lbl.textContent = name;
      btn.append(lbl);

      const cnt = document.createElement("span");
      cnt.className = "nav-count";
      cnt.textContent = String(count);
      btn.append(cnt);

      btn.addEventListener("click", () => {
        state.filters.categoryId = active ? null : id;
        renderAll();
      });
      els.categoryNavList.append(btn);
    };

    for (const category of state.categories) {
      addCatNav(category.id, category.name, catCounts.get(category.id) || 0);
    }
    addCatNav(false, "未分类", uncatCount);

    els.tagCloud.replaceChildren();
    const tags = Search.tagCounts(state.prompts);
    if (!tags.length) {
      const emptyTag = document.createElement("span");
      emptyTag.className = "tag-empty-hint";
      emptyTag.textContent = "暂无标签";
      els.tagCloud.append(emptyTag);
    } else {
      for (const { tag, count } of tags) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tag-filter-chip";
        const active = state.filters.tags.includes(tag);
        btn.setAttribute("aria-pressed", active ? "true" : "false");

        const label = document.createElement("span");
        label.className = "tag-label";
        label.textContent = `#${tag}`;
        const n = document.createElement("span");
        n.className = "tag-n";
        n.textContent = String(count);
        btn.append(label, n);

        btn.addEventListener("click", () => {
          toggleTagFilter(tag);
          renderAll();
        });
        els.tagCloud.append(btn);
      }
    }

    els.narrowFavButton.setAttribute("aria-pressed", state.filters.favoriteOnly ? "true" : "false");
    const activeParts = [];
    if (state.filters.categoryId === false) activeParts.push("未分类");
    else if (state.filters.categoryId) activeParts.push(categoryNameOf(state.filters.categoryId));
    for (const tag of state.filters.tags) activeParts.push(`#${tag}`);
    els.narrowFilterLabel.textContent = activeParts.length ? activeParts.join(" · ") : "分类与标签";
  }

  function toggleTagFilter(tag) {
    if (state.filters.tags.includes(tag)) {
      state.filters.tags = state.filters.tags.filter((entry) => entry !== tag);
    } else {
      state.filters.tags = [...state.filters.tags, tag];
    }
  }

  function renderActiveFiltersBar() {
    els.activeFiltersBar.replaceChildren();
    const pills = [];

    if (state.filters.favoriteOnly) {
      pills.push({
        label: "★ 仅看收藏",
        clear: () => { state.filters.favoriteOnly = false; },
      });
    }
    if (state.filters.categoryId !== null) {
      const name = state.filters.categoryId === false ? "未分类" : categoryNameOf(state.filters.categoryId);
      pills.push({
        label: `分类：${name}`,
        clear: () => { state.filters.categoryId = null; },
      });
    }
    for (const tag of state.filters.tags) {
      pills.push({
        label: `标签：#${tag}`,
        clear: () => {
          state.filters.tags = state.filters.tags.filter((entry) => entry !== tag);
        },
      });
    }
    if (state.filters.query.trim()) {
      pills.push({
        label: `关键词：“${state.filters.query.trim()}”`,
        clear: () => {
          state.filters.query = "";
          els.searchInput.value = "";
        },
      });
    }

    els.activeFiltersBar.hidden = pills.length === 0;
    if (!pills.length) return;

    for (const p of pills) {
      const span = document.createElement("span");
      span.className = "filter-pill";
      const txt = document.createElement("span");
      txt.className = "filter-pill-text";
      txt.textContent = p.label;
      span.append(txt);

      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.setAttribute("aria-label", `移除筛选 ${p.label}`);
      xBtn.append(createSvgIcon(ICONS.close, "icon icon-sm"));
      xBtn.addEventListener("click", () => {
        p.clear();
        renderAll();
      });
      span.append(xBtn);
      els.activeFiltersBar.append(span);
    }

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "filter-reset";
    resetBtn.textContent = "清空筛选";
    resetBtn.addEventListener("click", clearFilters);
    els.activeFiltersBar.append(resetBtn);
  }

  function renderEmptyState(container, kind) {
    container.replaceChildren();
    container.hidden = false;

    const iconWrap = document.createElement("div");
    iconWrap.className = "empty-icon";
    const iconPaths = kind === "load-error"
      ? ICONS.alert
      : kind === "empty-library"
        ? ICONS.inbox
        : ICONS.searchOff;
    iconWrap.append(createSvgIcon(iconPaths, "icon icon-lg"));
    container.append(iconWrap);

    const title = document.createElement("div");
    title.className = "empty-title";

    const desc = document.createElement("p");
    desc.className = "empty-desc";

    const actions = document.createElement("div");
    actions.className = "empty-actions";

    if (kind === "load-error") {
      title.textContent = "无法读取提示词";
      desc.textContent = state.loadError || "本地服务暂时不可用。";

      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn btn-primary btn-sm";
      retryBtn.textContent = "重试";
      retryBtn.addEventListener("click", () => loadState());
      actions.append(retryBtn);
    } else if (kind === "empty-library") {
      title.textContent = "PromptHub 还是空的";
      desc.textContent = "将常用提示词保存在本机，随时按分类、标签或关键词检索并一键复制。";

      const createBtn = document.createElement("button");
      createBtn.type = "button";
      createBtn.className = "btn btn-primary btn-sm";
      createBtn.textContent = "新建第一条提示词";
      createBtn.addEventListener("click", () => guardUnsaved(startNew));
      actions.append(createBtn);

      const importBtn = document.createElement("button");
      importBtn.type = "button";
      importBtn.className = "btn btn-sm";
      importBtn.textContent = "从 JSON 备份导入";
      importBtn.addEventListener("click", showBackupModal);
      actions.append(importBtn);
    } else if (kind === "no-results") {
      title.textContent = "没有匹配的提示词";
      desc.textContent = "当前关键词或叠加筛选下没有命中记录。可以放宽条件或清空全部筛选。";

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "btn btn-sm";
      resetBtn.textContent = "重置全部筛选";
      resetBtn.addEventListener("click", clearFilters);
      actions.append(resetBtn);

      const createBtn = document.createElement("button");
      createBtn.type = "button";
      createBtn.className = "btn btn-primary btn-sm";
      createBtn.textContent = "按当前思路新建";
      createBtn.addEventListener("click", () => guardUnsaved(startNew));
      actions.append(createBtn);
    } else {
      title.textContent = "选择左侧提示词，或新建一条";
      desc.textContent = "按 / 专注搜索，按 ⌘K 快速跳转并直接复制正文。";
    }

    container.append(title, desc, actions);
  }

  function renderItem(prompt) {
    const isSelected = prompt.id === state.selectedId;
    const item = document.createElement("li");
    item.className = "prompt-card" + (isSelected ? " selected" : "");
    item.dataset.id = prompt.id;

    const main = document.createElement("div");
    main.className = "prompt-card-main";

    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "prompt-card-title-btn";
    titleBtn.textContent = prompt.title;
    if (isSelected) {
      titleBtn.setAttribute("aria-current", "true");
    }
    titleBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openPrompt(prompt.id);
    });
    main.append(titleBtn);

    const snippet = document.createElement("div");
    snippet.className = "prompt-card-snippet";
    snippet.textContent = Search.snippet(prompt.body);
    main.append(snippet);

    const foot = document.createElement("div");
    foot.className = "prompt-card-foot";

    const catChip = document.createElement("span");
    catChip.className = prompt.categoryId ? "chip chip-cat" : "chip";
    catChip.textContent = categoryNameOf(prompt.categoryId);
    foot.append(catChip);

    const tags = Array.isArray(prompt.tags) ? prompt.tags : [];
    for (const tag of tags.slice(0, 2)) {
      const tChip = document.createElement("span");
      tChip.className = "chip";
      tChip.textContent = `#${tag}`;
      foot.append(tChip);
    }
    if (tags.length > 2) {
      const more = document.createElement("span");
      more.className = "chip chip-muted";
      more.textContent = `+${tags.length - 2}`;
      foot.append(more);
    }
    main.append(foot);

    const side = document.createElement("div");
    side.className = "prompt-card-actions";

    const star = document.createElement("button");
    star.type = "button";
    star.className = "row-icon-btn row-star";
    star.title = prompt.favorite ? "取消收藏" : "收藏";
    star.setAttribute("aria-label", `${prompt.favorite ? "取消收藏" : "收藏"}：${prompt.title}`);
    star.setAttribute("aria-pressed", prompt.favorite ? "true" : "false");
    star.append(createSvgIcon(ICONS.star, prompt.favorite ? "icon icon-sm icon-filled" : "icon icon-sm"));
    star.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleFavorite(prompt);
    });

    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "row-icon-btn row-copy";
    copy.title = "一键复制完整正文";
    copy.setAttribute("aria-label", `复制正文：${prompt.title}`);
    copy.append(createSvgIcon(ICONS.copy));
    copy.addEventListener("click", (event) => {
      event.stopPropagation();
      copyBody(prompt.body, `已复制「${prompt.title}」`, copy);
    });

    side.append(star, copy);
    item.append(main, side);

    item.addEventListener("click", () => openPrompt(prompt.id));
    item.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        const nextBtn = item.nextElementSibling?.querySelector(".prompt-card-title-btn");
        if (nextBtn) {
          event.preventDefault();
          nextBtn.focus();
        }
      } else if (event.key === "ArrowUp") {
        const prevBtn = item.previousElementSibling?.querySelector(".prompt-card-title-btn");
        if (prevBtn) {
          event.preventDefault();
          prevBtn.focus();
        }
      }
    });

    return item;
  }

  function resolveSelectedInFiltered(filtered) {
    if (state.mode !== "view" || state.loadError) return;
    if (state.prompts.length === 0) {
      state.selectedId = null;
      return;
    }
    if (filtered.length > 0 && !filtered.some((entry) => entry.id === state.selectedId)) {
      state.selectedId = filtered[0].id;
    }
  }

  function renderList(filtered) {
    const active = document.activeElement;
    const activeCard = active && els.list.contains(active) ? active.closest(".prompt-card") : null;
    const activeId = activeCard?.dataset.id || null;
    const activeSelector = active?.classList.contains("row-star")
      ? ".row-star"
      : active?.classList.contains("row-copy")
        ? ".row-copy"
        : ".prompt-card-title-btn";

    if (state.loadError) {
      els.list.replaceChildren();
      els.list.hidden = true;
      els.listMeta.textContent = "";
      renderEmptyState(els.emptyState, "load-error");
      return;
    }

    const total = state.prompts.length;
    els.listMeta.textContent =
      filtered.length === total ? `共 ${total} 条` : `匹配 ${filtered.length} / ${total} 条`;

    els.list.replaceChildren();
    if (total === 0) {
      els.list.hidden = true;
      renderEmptyState(els.emptyState, "empty-library");
      return;
    }
    if (filtered.length === 0) {
      els.list.hidden = true;
      renderEmptyState(els.emptyState, "no-results");
      return;
    }

    els.list.hidden = false;
    els.emptyState.hidden = true;
    for (const prompt of filtered) {
      els.list.append(renderItem(prompt));
    }

    if (activeId) {
      const again = [...els.list.children].find((element) => element.dataset.id === activeId);
      again?.querySelector(activeSelector)?.focus();
    }
  }

  function renderDetailPane(filteredList) {
    if (state.loadError) {
      els.detailView.hidden = true;
      els.editorView.hidden = true;
      renderEmptyState(els.placeholder, "load-error");
      return;
    }

    if (state.mode === "create" || state.mode === "edit") {
      els.placeholder.hidden = true;
      els.detailView.hidden = true;
      els.editorView.hidden = false;
      els.dirtyBadge.hidden = !state.dirty;
      return;
    }

    els.editorView.hidden = true;

    if (state.prompts.length === 0) {
      els.detailView.hidden = true;
      renderEmptyState(els.placeholder, "empty-library");
      return;
    }

    const current =
      filteredList.length > 0
        ? state.prompts.find((entry) => entry.id === state.selectedId) || filteredList[0]
        : null;

    if (!current) {
      els.detailView.hidden = true;
      renderEmptyState(els.placeholder, filteredList.length === 0 ? "no-results" : "placeholder");
      return;
    }

    els.placeholder.hidden = true;
    els.detailView.hidden = false;

    els.detailTitle.textContent = current.title;
    els.detailMeta.replaceChildren();

    const catChip = document.createElement("span");
    catChip.className = current.categoryId ? "chip chip-cat" : "chip";
    catChip.textContent = categoryNameOf(current.categoryId);
    els.detailMeta.append(catChip);

    for (const tag of current.tags || []) {
      const chipEl = document.createElement("span");
      chipEl.className = "chip";
      chipEl.textContent = `#${tag}`;
      els.detailMeta.append(chipEl);
    }

    if (current.updatedAt) {
      const timeEl = document.createElement("span");
      timeEl.className = "detail-time";
      timeEl.textContent = `更新于 ${formatTime(current.updatedAt)}`;
      els.detailMeta.append(timeEl);
    }

    const fav = current.favorite === true;
    els.detailFavButton.setAttribute("aria-pressed", fav ? "true" : "false");
    els.detailFavText.textContent = fav ? "已收藏" : "收藏";
    const favSvg = els.detailFavButton.querySelector("svg");
    if (favSvg) {
      favSvg.setAttribute("class", fav ? "icon icon-sm icon-filled" : "icon icon-sm");
    }

    renderSafeBodyPre(els.detailBodyPre, current.body);
    const lineCount = String(current.body || "").split("\n").length;
    els.detailBodyStats.textContent = `${lineCount} 行 · ${current.body.length} 字符`;
  }

  function renderAll() {
    sanitizeFilters();
    const filtered = state.loadError
      ? []
      : Search.filterPrompts(state.prompts, state.categories, state.filters);
    resolveSelectedInFiltered(filtered);
    renderRail();
    renderActiveFiltersBar();
    renderList(filtered);
    renderDetailPane(filtered);
  }

  // ---------- Custom Category Select Popover ----------

  function getCategoryOptions() {
    const query = els.categorySearchInput.value.trim().toLowerCase();
    const counts = new Map();
    for (const prompt of state.prompts) {
      const key = prompt.categoryId || "";
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const base = [
      { id: "", name: "未分类", count: counts.get("") || 0 },
      ...state.categories.map((category) => ({
        id: category.id,
        name: category.name,
        count: counts.get(category.id) || 0,
      })),
    ];
    return query ? base.filter((opt) => opt.name.toLowerCase().includes(query)) : base;
  }

  function renderCategoryTrigger() {
    const selectedId = state.draft?.categoryId || "";
    els.categoryValueText.textContent = categoryNameOf(selectedId || null);
  }

  function renderCategoryListbox() {
    const options = getCategoryOptions();
    if (state.categoryActiveIndex >= options.length) {
      state.categoryActiveIndex = Math.max(0, options.length - 1);
    }
    const currentId = state.draft?.categoryId || "";
    els.categoryListbox.replaceChildren();

    if (!options.length) {
      const empty = document.createElement("li");
      empty.className = "popover-empty";
      empty.textContent = "没有匹配的分类";
      els.categoryListbox.append(empty);
      return;
    }

    options.forEach((opt, index) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "popover-option" + (index === state.categoryActiveIndex ? " active" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", opt.id === currentId ? "true" : "false");

      const main = document.createElement("span");
      main.className = "popover-option-main";
      main.append(createSvgIcon(ICONS.folder));
      const lbl = document.createElement("span");
      lbl.className = "popover-option-label";
      lbl.textContent = opt.name;
      main.append(lbl);

      const meta = document.createElement("span");
      meta.className = "popover-option-meta";
      if (opt.id === currentId) {
        meta.append(createSvgIcon(ICONS.check));
      } else {
        meta.textContent = `${opt.count} 条`;
      }

      btn.append(main, meta);
      btn.addEventListener("mouseenter", () => {
        state.categoryActiveIndex = index;
        for (const node of els.categoryListbox.querySelectorAll(".popover-option")) {
          node.classList.remove("active");
        }
        btn.classList.add("active");
      });
      btn.addEventListener("click", () => selectEditorCategory(opt.id));
      li.append(btn);
      els.categoryListbox.append(li);
    });
  }

  function selectEditorCategory(categoryId) {
    if (!state.draft) return;
    const normalized = categoryId || null;
    if (state.draft.categoryId !== normalized) {
      state.draft.categoryId = normalized;
      markDirty();
    }
    renderCategoryTrigger();
    closeCategoryPopover({ restoreFocus: true });
  }

  function openCategoryPopover() {
    closeTagPopover();
    state.categoryPopoverOpen = true;
    els.categorySearchInput.value = "";
    const options = getCategoryOptions();
    const currentId = state.draft?.categoryId || "";
    const currentIdx = options.findIndex((opt) => opt.id === currentId);
    state.categoryActiveIndex = currentIdx >= 0 ? currentIdx : 0;
    renderCategoryListbox();
    els.categoryPopover.hidden = false;
    els.categoryTrigger.setAttribute("aria-expanded", "true");
    els.categorySearchInput.focus();
  }

  function closeCategoryPopover({ restoreFocus = false } = {}) {
    if (!state.categoryPopoverOpen) return;
    state.categoryPopoverOpen = false;
    els.categoryPopover.hidden = true;
    els.categoryTrigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) els.categoryTrigger.focus();
  }

  // ---------- Custom Favorite Switch ----------

  function renderFavoriteSwitch() {
    const checked = state.draft?.favorite === true;
    els.favoriteSwitch.setAttribute("aria-checked", checked ? "true" : "false");
    els.favoriteSwitchText.textContent = checked ? "已设为收藏" : "设为收藏";
  }

  // ---------- Custom Tag Combobox Popover ----------

  function getTagSuggestions() {
    const existing = new Set(state.draft?.tags || []);
    const raw = els.tagInput.value.trim();
    const query = raw.toLowerCase();
    const allTags = Search.tagCounts(state.prompts).filter((entry) => !existing.has(entry.tag));
    const matched = query
      ? allTags.filter((entry) => entry.tag.toLowerCase().includes(query))
      : allTags;

    const items = matched.slice(0, 12).map((entry) => ({
      kind: "existing",
      tag: entry.tag,
      count: entry.count,
    }));

    if (raw && !existing.has(raw) && !allTags.some((entry) => entry.tag === raw)) {
      items.unshift({ kind: "create", tag: raw, count: 0 });
    }
    return items;
  }

  function renderTagPopover() {
    const items = getTagSuggestions();
    if (state.tagActiveIndex >= items.length) {
      state.tagActiveIndex = Math.max(0, items.length - 1);
    }
    els.tagSuggestionList.replaceChildren();

    if (!items.length) {
      const empty = document.createElement("li");
      empty.className = "popover-empty";
      empty.textContent = "输入标签名并按 Enter 添加";
      els.tagSuggestionList.append(empty);
      return;
    }

    items.forEach((item, index) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "popover-option" + (index === state.tagActiveIndex ? " active" : "");
      btn.setAttribute("role", "option");

      const main = document.createElement("span");
      main.className = "popover-option-main";
      if (item.kind === "create") {
        main.append(createSvgIcon(ICONS.plus));
      }
      const lbl = document.createElement("span");
      lbl.className = "popover-option-label";
      lbl.textContent = item.kind === "create" ? `添加新标签 #${item.tag}` : `#${item.tag}`;
      main.append(lbl);

      const meta = document.createElement("span");
      meta.className = "popover-option-meta";
      meta.textContent = item.kind === "create" ? "Enter" : `${item.count} 条`;

      btn.append(main, meta);
      btn.addEventListener("mouseenter", () => {
        state.tagActiveIndex = index;
        for (const node of els.tagSuggestionList.querySelectorAll(".popover-option")) {
          node.classList.remove("active");
        }
        btn.classList.add("active");
      });
      btn.addEventListener("mousedown", (event) => {
        // 阻止输入框失焦闪烁，直接完成选择
        event.preventDefault();
        addSpecificTags([item.tag]);
      });
      li.append(btn);
      els.tagSuggestionList.append(li);
    });
  }

  function openTagPopover() {
    closeCategoryPopover({ restoreFocus: false });
    state.tagPopoverOpen = true;
    state.tagActiveIndex = 0;
    renderTagPopover();
    els.tagPopover.hidden = false;
  }

  function closeTagPopover() {
    if (!state.tagPopoverOpen) return;
    state.tagPopoverOpen = false;
    els.tagPopover.hidden = true;
  }

  // ---------- Editor ----------

  function updateEditorBodyStats() {
    const text = els.bodyInput.value;
    const lines = text ? text.split("\n").length : 0;
    els.editorBodyStats.textContent = `${lines} 行 · ${text.length} 字符`;
  }

  function renderTagChips() {
    els.tagChips.replaceChildren();
    const tags = state.draft?.tags || [];
    for (const tag of tags) {
      const chipEl = document.createElement("span");
      chipEl.className = "tag-chip-edit";
      const txt = document.createElement("span");
      txt.textContent = `#${tag}`;
      chipEl.append(txt);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", `移除标签 ${tag}`);
      remove.append(createSvgIcon(ICONS.close, "icon icon-sm"));
      remove.addEventListener("click", () => {
        state.draft.tags = state.draft.tags.filter((entry) => entry !== tag);
        markDirty();
        renderTagChips();
        if (state.tagPopoverOpen) renderTagPopover();
      });
      chipEl.append(remove);
      els.tagChips.append(chipEl);
    }
  }

  function renderEditor({ fill = false, focusTarget = null } = {}) {
    const draft = state.draft;
    if (!draft) {
      state.mode = "view";
      renderDetailPane(Search.filterPrompts(state.prompts, state.categories, state.filters));
      return;
    }

    els.placeholder.hidden = true;
    els.detailView.hidden = true;
    els.editorView.hidden = false;
    els.dirtyBadge.hidden = !state.dirty;

    if (fill) {
      els.editorHeading.textContent = state.draftIsNew ? "新建提示词" : "编辑提示词";
      els.titleInput.value = draft.title;
      els.bodyInput.value = draft.body;
      els.tagInput.value = "";
      renderCategoryTrigger();
      renderFavoriteSwitch();
      renderTagChips();
      updateEditorBodyStats();
      clearEditorError();
      els.deleteButton.hidden = state.draftIsNew || state.draftMissing;
      els.editorMeta.textContent = state.draftMissing
        ? "原记录已被删除；保存将创建一条新记录"
        : state.draftIsNew
          ? "新提示词"
          : draft.updatedAt
            ? `更新于 ${formatTime(draft.updatedAt)}`
            : "";
    }

    if (focusTarget === "title") {
      els.titleInput.focus();
    } else if (focusTarget === "body") {
      els.bodyInput.focus();
      els.bodyInput.setSelectionRange(0, 0);
    }
  }

  function markDirty() {
    state.editVersion += 1;
    if (!state.dirty) {
      state.dirty = true;
      els.dirtyBadge.hidden = false;
      els.editorMeta.textContent = state.draftMissing
        ? "原记录已被删除；保存将创建一条新记录"
        : "未保存";
    }
    clearEditorError();
  }

  function setBusy(busy, label = "保存中…") {
    state.busy = busy;
    els.saveButton.disabled = busy;
    els.cancelButton.disabled = busy;
    els.editorCloseButton.disabled = busy;
    els.deleteButton.disabled = busy;
    setStatus(busy ? label : "");
  }

  function startNew() {
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();
    state.mode = "create";
    state.draft = {
      id: null,
      title: "",
      body: "",
      categoryId: typeof state.filters.categoryId === "string" ? state.filters.categoryId : null,
      tags: [...state.filters.tags],
      favorite: state.filters.favoriteOnly,
      createdAt: null,
      updatedAt: null,
    };
    state.draftIsNew = true;
    state.draftMissing = false;
    state.editVersion = 0;
    state.dirty = false;
    state.bodyDirty = false;
    setPane("detail");
    renderEditor({ fill: true, focusTarget: "title" });
  }

  function openPrompt(id, { enterEdit = false } = {}) {
    const prompt = state.prompts.find((entry) => entry.id === id);
    if (!prompt) return;
    if (state.dirty && state.selectedId !== id) {
      guardUnsaved(() => openPrompt(id, { enterEdit }));
      return;
    }
    if (state.dirty && state.selectedId === id && !enterEdit) {
      guardUnsaved(() => openPrompt(id, { enterEdit }));
      return;
    }
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();
    state.selectedId = id;
    state.draft = clone(prompt);
    state.draftIsNew = false;
    state.draftMissing = false;
    state.editVersion = 0;
    state.dirty = false;
    state.bodyDirty = false;
    state.mode = enterEdit ? "edit" : "view";
    setPane("detail");
    renderAll();
    if (enterEdit) {
      renderEditor({ fill: true, focusTarget: "title" });
    } else if (isNarrow()) {
      els.detailCopyButton.focus();
    }
  }

  function enterEditMode() {
    if (!state.selectedId) return;
    const prompt = state.prompts.find((entry) => entry.id === state.selectedId);
    if (!prompt) return;
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();
    state.draft = clone(prompt);
    state.draftIsNew = false;
    state.draftMissing = false;
    state.editVersion = 0;
    state.dirty = false;
    state.bodyDirty = false;
    state.mode = "edit";
    setPane("detail");
    renderEditor({ fill: true, focusTarget: "title" });
  }

  function clearEditor() {
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();
    state.draft = null;
    state.draftIsNew = false;
    state.draftMissing = false;
    state.editVersion = 0;
    state.dirty = false;
    state.bodyDirty = false;
    state.mode = "view";
    if (!state.prompts.some((entry) => entry.id === state.selectedId)) {
      const filtered = Search.filterPrompts(state.prompts, state.categories, state.filters);
      state.selectedId = filtered[0]?.id || null;
    }
    if (!state.selectedId || isNarrow()) {
      setPane("list");
    }
    renderAll();
  }

  function cancelEdit() {
    guardUnsaved(() => {
      if (state.draftIsNew || state.draftMissing) {
        clearEditor();
        return;
      }
      const fresh = state.prompts.find((entry) => entry.id === state.selectedId);
      if (!fresh) {
        clearEditor();
        return;
      }
      closeCategoryPopover({ restoreFocus: false });
      closeTagPopover();
      state.draft = clone(fresh);
      state.dirty = false;
      state.bodyDirty = false;
      state.mode = "view";
      renderAll();
    });
  }

  function addSpecificTags(parts) {
    if (!state.draft || !parts.length) return true;
    const nextTags = [...state.draft.tags];
    let added = false;
    for (const raw of parts) {
      const value = String(raw || "").trim();
      if (!value) continue;
      if (value.length > 100) {
        showEditorError("单个标签不能超过 100 个字符");
        return false;
      }
      if (nextTags.includes(value)) continue;
      if (nextTags.length >= 100) {
        showEditorError("标签不能超过 100 个");
        return false;
      }
      nextTags.push(value);
      added = true;
    }
    els.tagInput.value = "";
    if (added) {
      state.draft.tags = nextTags;
      markDirty();
      renderTagChips();
    } else {
      toast("该标签已存在（已自动去重）");
    }
    if (state.tagPopoverOpen) {
      state.tagActiveIndex = 0;
      renderTagPopover();
    }
    return true;
  }

  function addTagFromInput() {
    if (!state.draft) return true;
    const parts = els.tagInput.value
      .split(/[,，]/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (!parts.length) {
      els.tagInput.value = "";
      return true;
    }
    return addSpecificTags(parts);
  }

  function ensurePromptVisibleInFilters(prompt) {
    let adjusted = false;
    if (state.filters.favoriteOnly && prompt.favorite !== true) {
      state.filters.favoriteOnly = false;
      adjusted = true;
    }
    if (state.filters.categoryId === false && prompt.categoryId) {
      state.filters.categoryId = null;
      adjusted = true;
    } else if (
      typeof state.filters.categoryId === "string" &&
      prompt.categoryId !== state.filters.categoryId
    ) {
      state.filters.categoryId = null;
      adjusted = true;
    }
    if (state.filters.tags.length) {
      const promptTags = new Set(Array.isArray(prompt.tags) ? prompt.tags : []);
      const kept = state.filters.tags.filter((tag) => promptTags.has(tag));
      if (kept.length !== state.filters.tags.length) {
        state.filters.tags = kept;
        adjusted = true;
      }
    }
    if (
      state.filters.query.trim() &&
      Search.filterPrompts([prompt], state.categories, { query: state.filters.query }).length === 0
    ) {
      state.filters.query = "";
      els.searchInput.value = "";
      adjusted = true;
    }
    return adjusted;
  }

  async function save({ force = false } = {}) {
    if (!state.draft || state.busy) return;
    if (els.tagInput.value.trim() && !addTagFromInput()) return;
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();

    const draftRef = state.draft;
    const submittedVersion = state.editVersion;
    const isNew = state.draftIsNew || state.draftMissing;
    const draftId = draftRef.id;
    const title = els.titleInput.value.trim();
    const body = els.bodyInput.value;

    if (!title) {
      showEditorError("标题不能为空（已保留当前正文内容）");
      els.titleInput.focus();
      return;
    }
    if ((isNew || state.bodyDirty) && !body.trim()) {
      showEditorError("正文不能为空");
      els.bodyInput.focus();
      return;
    }

    const payload = {
      title,
      categoryId: state.draft.categoryId || null,
      tags: [...state.draft.tags],
      favorite: state.draft.favorite === true,
    };
    if (isNew || state.bodyDirty) payload.body = body;
    if (!isNew && !force) payload.expectedUpdatedAt = state.draft.updatedAt;

    setBusy(true);
    try {
      const saved = isNew
        ? await api("api/prompts", { method: "POST", body: payload })
        : await api(`api/prompts/${encodeURIComponent(draftId)}`, {
            method: "PUT",
            body: payload,
          });
      if (isNew) {
        state.prompts.push(saved);
      } else {
        const index = state.prompts.findIndex((entry) => entry.id === saved.id);
        if (index >= 0) state.prompts[index] = saved;
      }

      if (state.draft !== draftRef) {
        renderAll();
        toast("已保存");
        return;
      }

      const changedAfterSubmit = state.editVersion !== submittedVersion;
      state.selectedId = saved.id;
      if (changedAfterSubmit) {
        draftRef.id = saved.id;
        draftRef.createdAt = saved.createdAt;
        draftRef.updatedAt = saved.updatedAt;
        state.draftIsNew = false;
        state.draftMissing = false;
        state.mode = "edit";
        setPane("detail");
        renderAll();
        els.editorHeading.textContent = "编辑提示词";
        els.dirtyBadge.hidden = false;
        els.deleteButton.hidden = false;
        els.editorMeta.textContent = "已保存；提交后继续输入的内容尚未保存";
        toast("已保存；提交后的修改尚未保存");
        return;
      }

      state.draft = clone(saved);
      state.draftIsNew = false;
      state.draftMissing = false;
      state.dirty = false;
      state.bodyDirty = false;
      state.mode = "view";
      const filtersAdjusted = ensurePromptVisibleInFilters(saved);
      setPane("detail");
      renderAll();
      toast(filtersAdjusted ? "已保存（已重置不匹配的筛选以显示该提示词）" : "已保存");
    } catch (error) {
      if (error.code === "conflict" && error.data?.error?.current) {
        handleConflict(error.data.error.current);
      } else {
        showEditorError(error.message);
        toast(error.message, "error");
      }
    } finally {
      setBusy(false);
    }
  }

  function handleConflict(current) {
    openModal({
      title: "该提示词已在别处修改",
      body: `保存前，这条提示词已被更新（${formatTime(current.updatedAt)}）。你当前的修改还没有保存。`,
      tone: "warn",
      actions: [
        {
          label: "载入最新版本",
          onClick: () => {
            closeModal();
            const index = state.prompts.findIndex((entry) => entry.id === current.id);
            if (index >= 0) state.prompts[index] = current;
            state.draft = clone(current);
            state.dirty = false;
            state.bodyDirty = false;
            renderAll();
            renderEditor({ fill: true, focusTarget: "body" });
          },
        },
        {
          label: "用我的版本覆盖",
          kind: "danger",
          onClick: () => {
            closeModal();
            save({ force: true });
          },
        },
      ],
    });
  }

  function deletePromptById(id) {
    const prompt = state.prompts.find((entry) => entry.id === id);
    if (!prompt) return;
    confirmModal(
      "删除提示词",
      `确定删除「${prompt.title}」吗？删除后无法撤销。`,
      "确认删除",
      async () => {
        await api(`api/prompts/${encodeURIComponent(prompt.id)}`, { method: "DELETE" });
        state.prompts = state.prompts.filter((entry) => entry.id !== prompt.id);
        if (state.selectedId === prompt.id) {
          state.selectedId = null;
          state.draft = null;
          state.dirty = false;
          state.bodyDirty = false;
          state.mode = "view";
        }
        clearEditor();
        toast("已删除");
      },
      "danger",
    );
  }

  function deleteDraft() {
    if (!state.draft) return;
    if (state.draftIsNew || state.draftMissing) {
      const hasContent =
        els.titleInput.value.trim() ||
        els.bodyInput.value.trim() ||
        els.tagInput.value.trim() ||
        state.draft.tags.length > 0;
      if (!hasContent) {
        clearEditor();
        return;
      }
      confirmModal("放弃新提示词", "这条提示词还没有保存，删除后会丢失。", "放弃", clearEditor, "warn");
      return;
    }
    deletePromptById(state.draft.id);
  }

  async function toggleFavorite(prompt) {
    try {
      const updated = await api(`api/prompts/${encodeURIComponent(prompt.id)}`, {
        method: "PATCH",
        body: { favorite: prompt.favorite !== true },
      });
      const index = state.prompts.findIndex((entry) => entry.id === updated.id);
      if (index >= 0) state.prompts[index] = updated;
      if (state.selectedId === updated.id && state.draft && !state.draftIsNew && !state.dirty) {
        state.draft = clone(updated);
      }
      renderAll();
      if (state.mode === "edit" && state.draft?.id === updated.id && !state.dirty) {
        renderEditor({ fill: true });
      }
      toast(updated.favorite ? "已加入收藏" : "已取消收藏");
    } catch (error) {
      toast(error.message, "error");
    }
  }

  // ---------- Clipboard ----------

  async function copyBody(text, success = "已复制完整正文", triggerButton = null) {
    if (!text || !text.trim()) {
      toast("正文为空，无法复制", "error");
      return;
    }
    try {
      await api("api/clipboard", { method: "POST", body: { text } });
      toast(success);
      if (triggerButton === els.detailCopyButton) {
        clearTimeout(state.copyLabelTimer);
        els.detailCopyLabel.textContent = "已复制";
        state.copyLabelTimer = setTimeout(() => {
          els.detailCopyLabel.textContent = "复制正文";
        }, 1200);
      } else if (triggerButton) {
        triggerButton.classList.add("copied");
        setTimeout(() => triggerButton.classList.remove("copied"), 1100);
      }
    } catch (error) {
      showManualCopy(text, error.message);
    }
  }

  function showManualCopy(text, reason) {
    const body = document.createElement("div");
    const note = document.createElement("p");
    note.textContent = `${reason || "系统剪贴板不可用"}。下方已自动选中完整原文，请按 Ctrl+C / ⌘C 手动复制：`;
    const area = document.createElement("textarea");
    area.className = "textarea manual-copy-area";
    area.value = text;
    area.readOnly = true;
    area.setAttribute("aria-label", "待复制的正文");
    body.append(note, area);
    openModal({
      title: "无法写入系统剪贴板",
      body,
      tone: "warn",
      actions: [
        {
          label: "重新全选",
          onClick: () => {
            area.focus();
            area.select();
          },
        },
        { label: "关闭", kind: "primary", onClick: closeModal },
      ],
    });
    area.focus();
    area.select();
  }

  function copyEditor() {
    if (!state.draft) return;
    const text = state.bodyDirty || state.draftIsNew ? els.bodyInput.value : state.draft.body;
    copyBody(text, "已复制当前正文", els.copyButton);
  }

  // ---------- Categories (行内重命名与行内删除确认，零弹窗跳转) ----------

  function showCategories() {
    const body = document.createElement("div");
    const errorEl = document.createElement("p");
    errorEl.className = "form-error";
    errorEl.hidden = true;
    const listWrap = document.createElement("div");
    listWrap.className = "cat-list";

    const addRow = document.createElement("div");
    addRow.className = "cat-add-form";
    const addInput = document.createElement("input");
    addInput.type = "text";
    addInput.className = "input";
    addInput.placeholder = "输入新分类名称…";
    addInput.maxLength = 100;
    addInput.setAttribute("aria-label", "新分类名称");

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "btn btn-primary btn-sm";
    addButton.textContent = "添加分类";
    addRow.append(addInput, addButton);
    body.append(errorEl, listWrap, addRow);

    let pending = false;
    let pendingDeleteId = null;

    const setError = (message) => {
      errorEl.textContent = message || "";
      errorEl.hidden = !message;
    };

    const renderRows = () => {
      listWrap.replaceChildren();

      if (!state.categories.length) {
        const empty = document.createElement("p");
        empty.className = "field-hint";
        empty.textContent = "还没有自定义分类，当前提示词归入「未分类」。";
        listWrap.append(empty);
        return;
      }

      for (const category of state.categories) {
        const wrap = document.createElement("div");
        wrap.className = "cat-item-wrap";

        const row = document.createElement("div");
        row.className = "cat-row";
        const input = document.createElement("input");
        input.type = "text";
        input.className = "input";
        input.value = category.name;
        input.maxLength = 100;
        input.setAttribute("aria-label", `分类名称：${category.name}`);

        const used = state.prompts.filter((prompt) => prompt.categoryId === category.id).length;
        const count = document.createElement("span");
        count.className = "cat-count";
        count.textContent = `${used} 条`;
        count.title = "该分类下的提示词数量";

        const saveButton = document.createElement("button");
        saveButton.type = "button";
        saveButton.className = "btn btn-sm";
        saveButton.textContent = "保存";
        saveButton.disabled = true;

        input.addEventListener("input", () => {
          saveButton.disabled = input.value.trim() === category.name || !input.value.trim();
        });

        const submitRename = async () => {
          if (pending || saveButton.disabled) return;
          setError("");
          pending = true;
          saveButton.disabled = true;
          try {
            const updated = await api(`api/categories/${encodeURIComponent(category.id)}`, {
              method: "PATCH",
              body: { name: input.value },
            });
            const index = state.categories.findIndex((entry) => entry.id === category.id);
            if (index >= 0) state.categories[index] = updated;
            renderAll();
            if (state.draft) renderCategoryTrigger();
            renderRows();
            toast("分类已更新");
          } catch (error) {
            setError(error.message);
            saveButton.disabled = false;
            input.focus();
          } finally {
            pending = false;
          }
        };

        input.addEventListener("keydown", (event) => {
          if (isComposing(event)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            submitRename();
          }
        });
        saveButton.addEventListener("click", submitRename);

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "btn btn-sm btn-danger";
        removeButton.textContent = "删除";
        removeButton.addEventListener("click", async () => {
          if (pending) return;
          setError("");
          if (used > 0) {
            pendingDeleteId = category.id;
            renderRows();
            return;
          }
          pending = true;
          removeButton.disabled = true;
          try {
            await api(`api/categories/${encodeURIComponent(category.id)}`, { method: "DELETE" });
            pendingDeleteId = null;
            await loadState();
            renderRows();
            toast("分类已删除");
          } catch (error) {
            setError(error.message);
            removeButton.disabled = false;
          } finally {
            pending = false;
          }
        });

        row.append(input, count, saveButton, removeButton);
        wrap.append(row);

        if (pendingDeleteId === category.id) {
          const confirmBox = document.createElement("div");
          confirmBox.className = "cat-confirm-box";
          const warn = document.createElement("span");
          warn.textContent = `删除「${category.name}」后，其中 ${used} 条提示词将归入「未分类」。`;
          const btns = document.createElement("div");
          btns.className = "cat-confirm-actions";

          const cxl = document.createElement("button");
          cxl.type = "button";
          cxl.className = "btn btn-sm";
          cxl.textContent = "取消";
          cxl.addEventListener("click", () => {
            pendingDeleteId = null;
            renderRows();
          });

          const ok = document.createElement("button");
          ok.type = "button";
          ok.className = "btn btn-sm btn-danger-solid";
          ok.textContent = "确认删除";
          ok.addEventListener("click", async () => {
            if (pending) return;
            setError("");
            pending = true;
            ok.disabled = true;
            try {
              await api(`api/categories/${encodeURIComponent(category.id)}`, { method: "DELETE" });
              pendingDeleteId = null;
              await loadState();
              renderRows();
              toast("分类已删除，相关提示词归入「未分类」");
            } catch (error) {
              setError(error.message);
              ok.disabled = false;
            } finally {
              pending = false;
            }
          });

          btns.append(cxl, ok);
          confirmBox.append(warn, btns);
          wrap.append(confirmBox);
        }

        listWrap.append(wrap);
      }
    };

    const submitAdd = async () => {
      if (pending) return;
      setError("");
      pending = true;
      addButton.disabled = true;
      try {
        const created = await api("api/categories", {
          method: "POST",
          body: { name: addInput.value },
        });
        state.categories.push(created);
        addInput.value = "";
        renderAll();
        if (state.draft) renderCategoryTrigger();
        renderRows();
        addInput.focus();
        toast("分类已添加");
      } catch (error) {
        setError(error.message);
        addInput.focus();
      } finally {
        pending = false;
        addButton.disabled = false;
      }
    };

    addButton.addEventListener("click", submitAdd);
    addInput.addEventListener("keydown", (event) => {
      if (isComposing(event)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        submitAdd();
      }
    });

    renderRows();
    openModal({
      title: "分类管理",
      body,
      tone: "info",
      actions: [{ label: "完成", kind: "primary", onClick: closeModal }],
    });
  }

  // ---------- Backup & Restore ----------

  async function exportBackup(statusTarget = null) {
    if (state.busy) return;
    setBusy(true, "正在导出…");
    try {
      const result = await api("api/backup/export", { method: "POST" });
      if (statusTarget) {
        statusTarget.replaceChildren();
        const okLine = document.createElement("div");
        okLine.textContent = `已写入 ${result.prompts} 条提示词、${result.categories} 个分类（明文 JSON，请妥善保管）：`;
        const pathBox = document.createElement("div");
        pathBox.className = "mono-box";
        pathBox.textContent = result.path;
        const copyPathBtn = document.createElement("button");
        copyPathBtn.type = "button";
        copyPathBtn.className = "btn btn-sm";
        copyPathBtn.textContent = "复制文件路径";
        copyPathBtn.addEventListener("click", () => copyBody(result.path, "已复制备份路径"));
        statusTarget.append(okLine, pathBox, copyPathBtn);
        statusTarget.hidden = false;
        toast("备份已保存");
        return;
      }

      const body = document.createElement("div");
      const note = document.createElement("p");
      note.textContent = `已写入 ${result.prompts} 条提示词、${result.categories} 个分类。备份是明文 JSON，请妥善保管。`;
      const pathBox = document.createElement("div");
      pathBox.className = "mono-box";
      pathBox.textContent = result.path;
      body.append(note, pathBox);
      openModal({
        title: "备份已保存",
        body,
        actions: [
          { label: "复制路径", onClick: () => copyBody(result.path, "已复制路径") },
          { label: "关闭", kind: "primary", onClick: closeModal },
        ],
      });
    } catch (error) {
      if (statusTarget) {
        statusTarget.replaceChildren();
        const err = document.createElement("div");
        err.className = "form-error";
        err.textContent = error.message;
        statusTarget.append(err);
        statusTarget.hidden = false;
      }
      toast(error.message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function previewImportFile(file, summaryTarget) {
    if (!file) return;
    if (file.size > MAX_IMPORT) {
      const msg = `备份文件超过 ${Math.floor(MAX_IMPORT / 1024 / 1024)} MB，无法导入`;
      summaryTarget.replaceChildren();
      const err = document.createElement("div");
      err.className = "form-error";
      err.textContent = msg;
      summaryTarget.append(err);
      toast(msg, "error");
      return;
    }

    let text;
    try {
      text = (await file.text()).replace(/^\uFEFF/, "");
    } catch (error) {
      const msg = `无法读取文件：${error.message}`;
      summaryTarget.replaceChildren();
      const err = document.createElement("div");
      err.className = "form-error";
      err.textContent = msg;
      summaryTarget.append(err);
      toast(msg, "error");
      return;
    }

    setStatus("正在检查备份…");
    summaryTarget.replaceChildren();
    try {
      const preview = await api("api/backup/import/preview", { method: "POST", raw: text });
      const summary = preview.summary;
      const box = document.createElement("div");
      box.className = "import-summary";

      const head = document.createElement("strong");
      head.textContent = `校验通过：${file.name}`;

      const stats = document.createElement("div");
      stats.className = "import-stats";
      const makeStat = (val, lbl) => {
        const s = document.createElement("div");
        s.className = "import-stat";
        const v = document.createElement("span");
        v.className = "import-stat-val";
        v.textContent = String(val);
        const l = document.createElement("span");
        l.className = "import-stat-lbl";
        l.textContent = lbl;
        s.append(v, l);
        return s;
      };
      stats.append(
        makeStat(summary.promptsAdded, "新增提示词"),
        makeStat(summary.categoriesAdded, "新增分类"),
        makeStat(summary.promptsSkipped, "跳过重复 ID"),
      );

      const note = document.createElement("span");
      note.className = "field-hint";
      note.textContent = "导入按稳定 ID 合并到现有数据，不会删除本地记录。请确认文件来源可信。";

      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "btn btn-sm btn-primary";
      confirmBtn.textContent = "确认合并导入";
      confirmBtn.addEventListener("click", async () => {
        confirmBtn.disabled = true;
        setStatus("正在导入…");
        try {
          const result = await api("api/backup/import/apply", {
            method: "POST",
            body: { previewId: preview.previewId },
          });
          closeModal();
          await loadState();
          toast(
            `导入完成：新增 ${result.summary.promptsAdded} 条，跳过 ${result.summary.promptsSkipped} 条`,
          );
        } catch (error) {
          summaryTarget.replaceChildren();
          const err = document.createElement("div");
          err.className = "form-error";
          err.textContent = error.message;
          summaryTarget.append(err);
          toast(error.message, "error");
        } finally {
          setStatus("");
        }
      });

      box.append(head, stats, note, confirmBtn);
      summaryTarget.append(box);
      box.scrollIntoView?.({ block: "nearest" });
    } catch (error) {
      const err = document.createElement("div");
      err.className = "form-error";
      err.textContent = error.message;
      summaryTarget.append(err);
    } finally {
      setStatus("");
    }
  }

  function showBackupModal() {
    const body = document.createElement("div");
    const intro = document.createElement("p");
    intro.textContent = "备份文件为纯本机明文 UTF-8 JSON（schemaVersion: 1），仅包含分类与提示词正文，不上传任何网络。";
    body.append(intro);

    const exportBox = document.createElement("div");
    exportBox.className = "backup-box";
    const exTitle = document.createElement("div");
    exTitle.className = "backup-box-title";
    exTitle.append(createSvgIcon(ICONS.download), document.createTextNode("导出完整快照到本机 Downloads"));
    const exDesc = document.createElement("div");
    exDesc.className = "backup-box-desc";
    exDesc.textContent = `当前共 ${state.categories.length} 个分类、${state.prompts.length} 条提示词。服务将生成不重名文件，不会覆盖已有备份。`;
    const exResult = document.createElement("div");
    exResult.style.display = "flex";
    exResult.style.flexDirection = "column";
    exResult.style.gap = "6px";
    exResult.hidden = true;

    const exBtns = document.createElement("div");
    exBtns.className = "backup-box-actions";
    const exBtn = document.createElement("button");
    exBtn.type = "button";
    exBtn.className = "btn btn-sm btn-primary";
    exBtn.textContent = "导出备份";
    exBtn.addEventListener("click", () => exportBackup(exResult));
    exBtns.append(exBtn);
    exportBox.append(exTitle, exDesc, exBtns, exResult);

    const importBox = document.createElement("div");
    importBox.className = "backup-box";
    const imTitle = document.createElement("div");
    imTitle.className = "backup-box-title";
    imTitle.append(createSvgIcon(ICONS.upload), document.createTextNode("导入 JSON 备份（先校验预览，确认后合并）"));
    const imDesc = document.createElement("div");
    imDesc.className = "backup-box-desc";
    imDesc.textContent = `上限 ${Math.floor(MAX_IMPORT / 1024 / 1024)} MB。无效文件、未知版本或超出数量上限时不会改动现有数据。`;
    const summaryArea = document.createElement("div");

    els.filePicker.onchange = () => {
      const file = els.filePicker.files?.[0];
      els.filePicker.value = "";
      if (file) previewImportFile(file, summaryArea);
    };

    const dropzone = document.createElement("button");
    dropzone.type = "button";
    dropzone.className = "dropzone";
    dropzone.append(createSvgIcon(ICONS.upload, "icon icon-lg"));
    const dzTitle = document.createElement("span");
    dzTitle.className = "dropzone-title";
    dzTitle.textContent = "点击选择 .json 文件，或将备份拖放到此处";
    const dzSub = document.createElement("span");
    dzSub.className = "dropzone-sub";
    dzSub.textContent = "支持 UTF-8 JSON（schemaVersion: 1）";
    dropzone.append(dzTitle, dzSub);

    dropzone.addEventListener("click", () => {
      els.filePicker.value = "";
      els.filePicker.click();
    });
    dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("dragover");
    });
    dropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      dropzone.classList.remove("dragover");
      const file = event.dataTransfer?.files?.[0];
      if (file) previewImportFile(file, summaryArea);
    });

    importBox.append(imTitle, imDesc, dropzone, summaryArea);
    body.append(exportBox, importBox);

    openModal({
      title: "本地 JSON 备份与恢复",
      body,
      actions: [{ label: "关闭", onClick: closeModal }],
      onClose: () => {
        els.filePicker.onchange = null;
      },
    });
  }

  // ---------- Narrow Filter Modal ----------

  function openNarrowFilterModal() {
    const body = document.createElement("div");

    const render = () => {
      body.replaceChildren();
      const favWrap = document.createElement("div");
      const favBtn = document.createElement("button");
      favBtn.type = "button";
      favBtn.className = "btn btn-sm";
      favBtn.setAttribute("aria-pressed", state.filters.favoriteOnly ? "true" : "false");
      favBtn.textContent = state.filters.favoriteOnly ? "★ 已开启仅看收藏" : "☆ 只看收藏";
      favBtn.addEventListener("click", () => {
        state.filters.favoriteOnly = !state.filters.favoriteOnly;
        renderAll();
        render();
      });
      favWrap.append(favBtn);
      body.append(favWrap);

      const catHeading = document.createElement("strong");
      catHeading.className = "narrow-filter-heading";
      catHeading.textContent = "分类";
      body.append(catHeading);

      const catChips = document.createElement("div");
      catChips.className = "narrow-filter-chips";
      const addCatChip = (id, label) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tag-filter-chip";
        b.setAttribute("aria-pressed", state.filters.categoryId === id ? "true" : "false");
        b.textContent = label;
        b.addEventListener("click", () => {
          state.filters.categoryId = state.filters.categoryId === id ? null : id;
          renderAll();
          render();
        });
        catChips.append(b);
      };
      addCatChip(null, "全部");
      for (const category of state.categories) addCatChip(category.id, category.name);
      addCatChip(false, "未分类");
      body.append(catChips);

      const tagHeading = document.createElement("strong");
      tagHeading.className = "narrow-filter-heading";
      tagHeading.textContent = "标签（可多选叠加）";
      body.append(tagHeading);

      const tagChips = document.createElement("div");
      tagChips.className = "narrow-filter-chips";
      const tags = Search.tagCounts(state.prompts);
      if (!tags.length) {
        const emptyTag = document.createElement("span");
        emptyTag.className = "tag-empty-hint";
        emptyTag.textContent = "暂无标签";
        tagChips.append(emptyTag);
      } else {
        for (const { tag, count } of tags) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "tag-filter-chip";
          b.setAttribute("aria-pressed", state.filters.tags.includes(tag) ? "true" : "false");
          b.textContent = `#${tag} (${count})`;
          b.addEventListener("click", () => {
            toggleTagFilter(tag);
            renderAll();
            render();
          });
          tagChips.append(b);
        }
      }
      body.append(tagChips);
    };

    render();
    openModal({
      title: "筛选分类与标签",
      body,
      actions: [
        {
          label: "管理分类…",
          onClick: () => {
            closeModal();
            showCategories();
          },
        },
        {
          label: "重置筛选",
          onClick: () => {
            clearFilters();
            closeModal();
          },
        },
        { label: "完成", kind: "primary", onClick: closeModal },
      ],
    });
  }

  // ---------- Command Palette (Ctrl/Cmd + K) ----------

  function getCommandItems(query) {
    const matches = Search.filterPrompts(state.prompts, state.categories, { query }).slice(0, 8);
    const prompts = matches.map((prompt) => ({
      kind: "prompt",
      id: prompt.id,
      title: prompt.title,
      sub: `${categoryNameOf(prompt.categoryId)} · ${Search.snippet(prompt.body, 56)}`,
      prompt,
    }));

    const nextTheme = state.theme === "dark" ? "light" : "dark";
    const actions = [
      {
        kind: "action",
        id: "act_new",
        title: "新建提示词",
        sub: "打开编辑器创建新记录",
        run: () => guardUnsaved(startNew),
      },
      {
        kind: "action",
        id: "act_theme",
        title: nextTheme === "dark" ? "切换到深色主题" : "切换到浅色主题",
        sub: "保存为手动选择，重新打开后仍然生效",
        run: () => setThemeOverride(nextTheme),
      },
      {
        kind: "action",
        id: "act_theme_follow",
        title: `跟随${followLabel()}主题`,
        sub:
          state.themeOverride === null
            ? `当前已跟随${followLabel()}；选择浅色或深色会覆盖`
            : `清除手动选择，恢复跟随${followLabel()}`,
        run: () => setThemeOverride(null),
      },
      {
        kind: "action",
        id: "act_cats",
        title: "分类管理",
        sub: "新增、重命名或删除分类",
        run: showCategories,
      },
      {
        kind: "action",
        id: "act_backup",
        title: "本地 JSON 备份与恢复",
        sub: "导出到 Downloads 或导入并预览合并",
        run: showBackupModal,
      },
    ];

    const kw = query.trim().toLowerCase();
    const filteredActions = kw
      ? actions.filter((entry) => `${entry.title} ${entry.sub}`.toLowerCase().includes(kw))
      : actions;

    return { prompts, actions: filteredActions, flat: [...prompts, ...filteredActions] };
  }

  function renderCommandList() {
    const { prompts, actions, flat } = getCommandItems(els.commandInput.value);
    if (state.commandActiveIndex >= flat.length) {
      state.commandActiveIndex = Math.max(0, flat.length - 1);
    }

    els.commandList.replaceChildren();
    els.commandCount.textContent = `${prompts.length} 条匹配`;

    if (!flat.length) {
      const empty = document.createElement("div");
      empty.className = "command-empty";
      empty.textContent = "没有找到匹配的提示词或操作";
      els.commandList.append(empty);
      return;
    }

    let idx = 0;
    const appendGroup = (label, groupItems) => {
      if (!groupItems.length) return;
      const head = document.createElement("div");
      head.className = "command-group-label";
      head.textContent = label;
      els.commandList.append(head);

      for (const item of groupItems) {
        const currentIndex = idx++;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "command-item" + (currentIndex === state.commandActiveIndex ? " active" : "");
        btn.setAttribute("role", "option");

        const main = document.createElement("div");
        main.className = "command-item-main";
        const t = document.createElement("div");
        t.className = "command-item-title";
        t.textContent = item.title;
        const s = document.createElement("div");
        s.className = "command-item-sub";
        s.textContent = item.sub;
        main.append(t, s);
        btn.append(main);

        if (item.kind === "prompt") {
          const copyBadge = document.createElement("span");
          copyBadge.className = "kbd";
          copyBadge.textContent = "复制";
          copyBadge.addEventListener("click", (event) => {
            event.stopPropagation();
            closeCommandPalette();
            copyBody(item.prompt.body, `已复制「${item.prompt.title}」`);
          });
          btn.append(copyBadge);
        }

        btn.addEventListener("mouseenter", () => {
          state.commandActiveIndex = currentIndex;
          for (const node of els.commandList.querySelectorAll(".command-item")) {
            node.classList.remove("active");
          }
          btn.classList.add("active");
        });
        btn.addEventListener("click", () => executeCommandItem(item, false));
        els.commandList.append(btn);
      }
    };

    appendGroup("提示词（回车打开 · Ctrl/⌘+回车直接复制）", prompts);
    appendGroup("操作", actions);
  }

  function executeCommandItem(item, copyDirectly) {
    closeCommandPalette();
    if (item.kind === "prompt") {
      if (copyDirectly) {
        copyBody(item.prompt.body, `已复制「${item.prompt.title}」`);
      } else {
        openPrompt(item.prompt.id);
      }
    } else {
      item.run();
    }
  }

  function openCommandPalette() {
    closeCategoryPopover({ restoreFocus: false });
    closeTagPopover();
    state.commandReturnFocus = document.activeElement;
    els.commandInput.value = "";
    state.commandActiveIndex = 0;
    renderCommandList();
    els.commandBackdrop.hidden = false;
    els.commandInput.focus();
  }

  function closeCommandPalette() {
    if (els.commandBackdrop.hidden) return;
    els.commandBackdrop.hidden = true;
    state.commandReturnFocus?.focus?.();
    state.commandReturnFocus = null;
  }

  // ---------- Data ----------

  function showFatal(error) {
    state.loadError = error.message || "无法读取提示词";
    state.categories = [];
    state.prompts = [];
    renderAll();
    toast(state.loadError, "error");
  }

  async function loadState() {
    try {
      const data = await api("api/state");
      state.loadError = null;
      state.categories = Array.isArray(data.categories) ? data.categories : [];
      state.prompts = Array.isArray(data.prompts) ? data.prompts : [];

      if (state.selectedId && !state.prompts.some((entry) => entry.id === state.selectedId)) {
        if (state.mode === "edit" && state.draft && !state.draftIsNew && state.dirty) {
          state.selectedId = null;
          state.draftMissing = true;
        } else {
          state.selectedId = null;
          state.draft = null;
          state.draftIsNew = false;
          state.draftMissing = false;
          state.dirty = false;
          state.bodyDirty = false;
          if (state.mode === "edit") state.mode = "view";
        }
      }

      if (state.selectedId && state.draft && !state.draftIsNew && !state.dirty) {
        const fresh = state.prompts.find((entry) => entry.id === state.selectedId);
        if (fresh) {
          state.draft = clone(fresh);
        }
      }

      if (state.draft?.categoryId && !state.categories.some((entry) => entry.id === state.draft.categoryId)) {
        state.draft.categoryId = null;
      }

      renderAll();

      if (state.mode === "edit" || state.mode === "create") {
        if (state.draftMissing) {
          els.editorMeta.textContent = "原记录已被删除；保存将创建一条新记录";
          els.deleteButton.hidden = true;
        } else if (!state.dirty && state.draft) {
          renderEditor({ fill: true });
        } else {
          renderCategoryTrigger();
          if (state.categoryPopoverOpen) renderCategoryListbox();
        }
      }
    } catch (error) {
      showFatal(error);
    }
  }

  // ---------- Pane & Events ----------

  function setPane(pane) {
    state.pane = pane;
    document.body.dataset.pane = pane;
    els.appShell.dataset.pane = pane;
    els.backButton.hidden = pane !== "detail";
  }

  function isTyping() {
    const element = document.activeElement;
    return (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement ||
      element?.isContentEditable === true
    );
  }

  function bindEvents() {
    els.searchInput.addEventListener("input", () => {
      state.filters.query = els.searchInput.value;
      renderAll();
    });
    els.searchClearButton.addEventListener("click", () => {
      state.filters.query = "";
      els.searchInput.value = "";
      renderAll();
      els.searchInput.focus();
    });

    els.navAllButton.addEventListener("click", () => {
      state.filters.categoryId = null;
      state.filters.tags = [];
      state.filters.favoriteOnly = false;
      renderAll();
    });
    els.navFavButton.addEventListener("click", () => {
      state.filters.favoriteOnly = !state.filters.favoriteOnly;
      renderAll();
    });
    els.narrowFavButton.addEventListener("click", () => {
      state.filters.favoriteOnly = !state.filters.favoriteOnly;
      renderAll();
    });

    els.newButton.addEventListener("click", () => guardUnsaved(startNew));
    els.commandButton.addEventListener("click", openCommandPalette);
    els.themeButton.addEventListener("click", toggleTheme);

    els.categoriesButton.addEventListener("click", showCategories);
    els.narrowCategoriesButton.addEventListener("click", showCategories);
    els.backupButton.addEventListener("click", showBackupModal);
    els.narrowBackupButton.addEventListener("click", showBackupModal);
    els.narrowFilterButton.addEventListener("click", openNarrowFilterModal);

    // Detail actions
    els.detailFavButton.addEventListener("click", () => {
      const current = state.prompts.find((entry) => entry.id === state.selectedId);
      if (current) toggleFavorite(current);
    });
    els.detailEditButton.addEventListener("click", enterEditMode);
    els.detailDeleteButton.addEventListener("click", () => {
      if (state.selectedId) deletePromptById(state.selectedId);
    });
    els.detailCopyButton.addEventListener("click", () => {
      const current = state.prompts.find((entry) => entry.id === state.selectedId);
      if (current) copyBody(current.body, "已复制完整正文", els.detailCopyButton);
    });
    els.selectAllBodyButton.addEventListener("click", () => {
      const selection = window.getSelection();
      if (!selection) return;
      const range = document.createRange();
      range.selectNodeContents(els.detailBodyPre);
      selection.removeAllRanges();
      selection.addRange(range);
      els.detailBodyPre.focus();
    });

    // Editor events
    els.saveButton.addEventListener("click", () => save());
    els.titleInput.addEventListener("input", markDirty);
    els.bodyInput.addEventListener("input", () => {
      state.bodyDirty = true;
      updateEditorBodyStats();
      markDirty();
    });

    // Category custom select
    els.categoryTrigger.addEventListener("click", () => {
      if (state.categoryPopoverOpen) closeCategoryPopover({ restoreFocus: true });
      else openCategoryPopover();
    });
    els.categoryTrigger.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        openCategoryPopover();
      }
    });
    els.categorySearchInput.addEventListener("input", () => {
      state.categoryActiveIndex = 0;
      renderCategoryListbox();
    });
    els.categorySearchInput.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCategoryPopover({ restoreFocus: true });
        return;
      }
      const options = getCategoryOptions();
      if (!options.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        state.categoryActiveIndex = (state.categoryActiveIndex + 1) % options.length;
        renderCategoryListbox();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        state.categoryActiveIndex = (state.categoryActiveIndex - 1 + options.length) % options.length;
        renderCategoryListbox();
      } else if (event.key === "Enter") {
        event.preventDefault();
        const chosen = options[state.categoryActiveIndex];
        if (chosen) selectEditorCategory(chosen.id);
      }
    });
    els.categoryQuickManageButton.addEventListener("click", () => {
      closeCategoryPopover({ restoreFocus: false });
      showCategories();
    });

    // Favorite switch
    els.favoriteSwitch.addEventListener("click", () => {
      if (!state.draft) return;
      state.draft.favorite = !(state.draft.favorite === true);
      renderFavoriteSwitch();
      markDirty();
    });

    // Tag combobox
    els.tagInput.addEventListener("focus", openTagPopover);
    els.tagInput.addEventListener("input", () => {
      state.tagActiveIndex = 0;
      if (!state.tagPopoverOpen) openTagPopover();
      else renderTagPopover();
    });
    els.tagInput.addEventListener("blur", () => {
      setTimeout(() => {
        if (!els.tagCombobox.contains(document.activeElement)) {
          closeTagPopover();
        }
      }, 100);
    });
    els.tagInput.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        if (state.tagPopoverOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeTagPopover();
        }
        return;
      }
      const suggestions = getTagSuggestions();
      if (event.key === "ArrowDown" && suggestions.length) {
        event.preventDefault();
        if (!state.tagPopoverOpen) openTagPopover();
        else {
          state.tagActiveIndex = (state.tagActiveIndex + 1) % suggestions.length;
          renderTagPopover();
        }
        return;
      }
      if (event.key === "ArrowUp" && suggestions.length) {
        event.preventDefault();
        if (!state.tagPopoverOpen) openTagPopover();
        else {
          state.tagActiveIndex = (state.tagActiveIndex - 1 + suggestions.length) % suggestions.length;
          renderTagPopover();
        }
        return;
      }
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        if (state.tagPopoverOpen && suggestions.length && !els.tagInput.value.includes(",") && !els.tagInput.value.includes("，")) {
          const chosen = suggestions[state.tagActiveIndex];
          if (chosen) {
            addSpecificTags([chosen.tag]);
            return;
          }
        }
        addTagFromInput();
      }
    });
    els.addTagButton.addEventListener("click", addTagFromInput);

    // Close popovers on outside click
    document.addEventListener("click", (event) => {
      if (state.categoryPopoverOpen && !els.categoryPicker.contains(event.target)) {
        closeCategoryPopover({ restoreFocus: false });
      }
      if (state.tagPopoverOpen && !els.tagCombobox.contains(event.target)) {
        closeTagPopover();
      }
    });

    els.cancelButton.addEventListener("click", cancelEdit);
    els.editorCloseButton.addEventListener("click", cancelEdit);
    els.copyButton.addEventListener("click", copyEditor);
    els.deleteButton.addEventListener("click", deleteDraft);

    els.backButton.addEventListener("click", () => {
      const leaveToList = () => {
        closeCategoryPopover({ restoreFocus: false });
        closeTagPopover();
        state.mode = "view";
        state.dirty = false;
        state.bodyDirty = false;
        setPane("list");
        renderAll();
        const selected = state.selectedId
          ? [...els.list.children].find((element) => element.dataset.id === state.selectedId)
          : null;
        selected?.querySelector(".prompt-card-title-btn")?.focus();
      };
      if (state.mode !== "view" && state.dirty) {
        guardUnsaved(leaveToList);
      } else {
        leaveToList();
      }
    });

    // Modal & Command events
    els.modalCloseButton.addEventListener("click", closeModal);
    els.modal.addEventListener("click", (event) => {
      if (event.target === els.modal) closeModal();
    });
    els.modal.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...els.modalDialog.querySelectorAll(
        "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      )].filter((element) => element.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    els.commandBackdrop.addEventListener("click", (event) => {
      if (event.target === els.commandBackdrop) closeCommandPalette();
    });
    els.commandInput.addEventListener("input", () => {
      state.commandActiveIndex = 0;
      renderCommandList();
    });
    els.commandInput.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeCommandPalette();
        return;
      }
      const { flat } = getCommandItems(els.commandInput.value);
      if (!flat.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        state.commandActiveIndex = (state.commandActiveIndex + 1) % flat.length;
        renderCommandList();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        state.commandActiveIndex = (state.commandActiveIndex - 1 + flat.length) % flat.length;
        renderCommandList();
      } else if (event.key === "Enter") {
        event.preventDefault();
        const chosen = flat[state.commandActiveIndex];
        if (chosen) executeCommandItem(chosen, event.ctrlKey || event.metaKey);
      }
    });

    window.addEventListener("keydown", (event) => {
      const command = event.ctrlKey || event.metaKey;
      if (event.key === "Escape") {
        if (state.categoryPopoverOpen) {
          event.preventDefault();
          closeCategoryPopover({ restoreFocus: true });
          return;
        }
        if (state.tagPopoverOpen) {
          event.preventDefault();
          closeTagPopover();
          return;
        }
        if (!els.commandBackdrop.hidden) {
          event.preventDefault();
          closeCommandPalette();
          return;
        }
        if (!els.modal.hidden) {
          event.preventDefault();
          closeModal();
          return;
        }
        if (isNarrow() && state.pane === "detail" && state.mode === "view") {
          setPane("list");
        }
        return;
      }

      if (command && event.key.toLowerCase() === "k") {
        if (!els.modal.hidden) return;
        event.preventDefault();
        if (els.commandBackdrop.hidden) openCommandPalette();
        else closeCommandPalette();
      } else if (command && event.key.toLowerCase() === "n") {
        event.preventDefault();
        if (!els.modal.hidden || !els.commandBackdrop.hidden) return;
        guardUnsaved(startNew);
      } else if (command && event.key.toLowerCase() === "s") {
        if (!els.editorView.hidden && els.modal.hidden && els.commandBackdrop.hidden) {
          event.preventDefault();
          save();
        }
      } else if (
        event.key === "/" &&
        !isTyping() &&
        els.modal.hidden &&
        els.commandBackdrop.hidden
      ) {
        event.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
      }
    });
  }

  // ---------- Start ----------

  if (!Search) {
    document.body.textContent = "界面脚本加载失败，请重新打开页面。";
    return;
  }
  if (!TOKEN) {
    document.body.textContent = "页面缺少访问令牌，请重新打开 PromptHub。";
    return;
  }

  if (new URLSearchParams(location.search).has("test")) {
    Object.defineProperty(window, "__promptHubTest", {
      value: {
        state,
        api,
        loadState,
        save,
        startNew,
        openPrompt,
        enterEditMode,
        clearEditor,
        renderAll,
        setThemeOverride,
        toggleTheme,
        loadThemePreference,
      },
      configurable: true,
    });
  }

  applyTheme();
  bindEvents();
  loadThemePreference();
  loadState();
})();
