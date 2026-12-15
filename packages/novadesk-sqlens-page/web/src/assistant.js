/**
 * Sqlens AI 对话栏。
 *
 * 负责模型选择、会话恢复、历史会话管理、流式消息渲染与生成结果插入。
 * 所有网络请求都走页面现有的 api/stream 客户端，令牌与 SSE 细节由
 * api.js 统一处理。
 */

import { api, stream } from "./api.js";
import { enhanceMarkdown, renderMarkdown } from "./markdown.js";
import { t } from "./locale.js";

const SESSION_KEY = "sqlens.assistant.session";
const WIDTH_KEY = "sqlens.assistant.width";
const COLLAPSED_KEY = "sqlens.assistant.collapsed";
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 260;
const MAX_WIDTH = 560;
const NARROW_BREAKPOINT = 1100;
const HISTORY_PAGE = 50;
const CONFIG_POLL_MS = 30000;
const CONFIG_STALE_MS = 5000;
/** 作用：返回未启用 AI 时的提示文案，渲染时再取当前语言。 */
function disabledNotice() {
  return t("请到 novadesk Agents 页面启用 Sqlens 并选择模型");
}

/** 作用：返回未连接数据库时的提示文案，渲染时再取当前语言。 */
function connectionNotice() {
  return t("请先连接数据库后再发送");
}

const SPARK_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.2l1.4 3.8 3.8 1.4-3.8 1.4L10 13.6 8.6 9.8 4.8 8.4l3.8-1.4z"/><path d="M15.2 13.2l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/></svg>';

/** 读取本地存储中的字符串。 */
function readStorage(key) {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

/** 写入本地存储；不可用时静默忽略。 */
function writeStorage(key, value) {
  try {
    if (value === null || value === undefined || value === "") {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, String(value));
    }
  } catch {
    /* 本地存储不可用时只在本次页面内生效 */
  }
}

/** 转义用于拼接 HTML 的文本。 */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 格式化会话时间。 */
function formatTime(value) {
  const timestamp = Number(value) || 0;
  if (!timestamp) { return ""; }
  try {
    return new Date(timestamp).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

/** 归一化服务端返回的历史工具名。 */
function normalizeTools(tools) {
  if (!Array.isArray(tools)) { return []; }
  return tools.map(item => {
    if (typeof item === "string") { return { name: item, status: "ok" }; }
    return {
      name: String(item?.name || ""),
      status: String(item?.status || "ok"),
      summary: item?.summary ? String(item.summary) : "",
      message: item?.message ? String(item.message) : "",
      durationMs: Number(item?.durationMs) || 0,
    };
  }).filter(item => item.name);
}

/**
 * 初始化对话栏。
 *
 * 主页面在编辑器初始化后调用，并通过 hooks 提供当前连接上下文、
 * 插入编辑器、剪贴板与弹窗能力，避免对话模块反向依赖
 * main.js 的内部状态。
 */
export async function initAssistant(hooks) {
  const pane = document.getElementById("assistantPane");
  const row = document.getElementById("editorRow");
  if (!pane || !row) { return; }

  const els = {
    row,
    pane,
    inner: document.getElementById("assistantInner"),
    messages: document.getElementById("assistantMessages"),
    notice: document.getElementById("assistantNotice"),
    input: document.getElementById("assistantInput"),
    compose: document.getElementById("assistantCompose"),
    send: document.getElementById("btnAssistantSend"),
    model: document.getElementById("assistantModel"),
    historyPanel: document.getElementById("assistantHistoryPanel"),
    historyList: document.getElementById("assistantHistoryList"),
    historyButton: document.getElementById("btnAssistantHistory"),
    newButton: document.getElementById("btnAssistantNew"),
    toggleButton: document.getElementById("btnAssistantToggle"),
    historyClear: document.getElementById("btnAssistantHistoryClear"),
    historyClose: document.getElementById("btnAssistantHistoryClose"),
    resizer: document.getElementById("assistantResizer"),
  };

  const state = {
    enabled: false,
    models: [],
    conversation: null,
    messages: [],
    sending: false,
    controller: null,
    historyItems: [],
    historyTotal: 0,
    historyLoading: false,
    historyError: "",
    historyLoaded: false,
    collapsed: readStorage(COLLAPSED_KEY) === "1",
    narrowExpanded: false,
    width: clampWidth(Number(readStorage(WIDTH_KEY)) || DEFAULT_WIDTH),
  };
  // 配置刷新使用单飞请求，避免聚焦、定时器与发送前检查同时触发多次。
  let configRefreshing = null;
  let configFetchedAt = 0;

  /** 限制对话栏宽度。 */
  function clampWidth(value) {
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
  }

  /** 应用对话栏宽度与折叠状态。 */
  function applyLayout() {
    const narrow = window.innerWidth < NARROW_BREAKPOINT;
    // 窄屏默认自动折叠，但允许用户临时展开；窗口恢复宽屏后清除该状态。
    if (!narrow) { state.narrowExpanded = false; }
    const collapsed = (narrow && !state.narrowExpanded) || state.collapsed;
    document.documentElement.style.setProperty("--assistant-w", `${state.width}px`);
    els.row.classList.toggle("assistant-collapsed", collapsed);
    // 左侧栏顶部图标与对话栏折叠状态保持双向同步。
    if (els.toggleButton) {
      els.toggleButton.setAttribute("aria-pressed", collapsed ? "false" : "true");
      els.toggleButton.title = collapsed ? t("打开 AI 对话") : t("隐藏 AI 对话");
      els.toggleButton.setAttribute("aria-label", els.toggleButton.title);
    }
    if (narrow && collapsed) {
      els.pane.title = t("窗口较窄，对话栏已自动折叠");
    } else {
      els.pane.removeAttribute("title");
    }
  }

  /** 展开或折叠对话栏，并记录用户选择。 */
  function setCollapsed(collapsed, persist = true) {
    state.collapsed = Boolean(collapsed);
    if (!collapsed && window.innerWidth < NARROW_BREAKPOINT) {
      state.narrowExpanded = true;
    }
    if (collapsed) { state.narrowExpanded = false; }
    if (persist) { writeStorage(COLLAPSED_KEY, state.collapsed ? "1" : "0"); }
    applyLayout();
    if (!state.collapsed) {
      // 展开后重新测量工具标签行数，避免隐藏期间测量结果全部为 0。
      renderMessages();
      els.input.focus();
    }
  }

  /** 读取当前页面上下文并整理为对话请求字段。 */
  function currentContext() {
    let context = {};
    try {
      context = hooks.getContext?.() || {};
    } catch (error) {
      console.warn("[sqlens] 读取对话上下文失败", error);
    }
    return {
      ...(context.connectionId ? { connectionId: String(context.connectionId) } : {}),
      ...(context.name ? { name: String(context.name) } : {}),
      ...(context.type ? { type: String(context.type) } : {}),
      ...(context.database ? { database: String(context.database) } : {}),
      ...(context.schema ? { schema: String(context.schema) } : {}),
      ...(context.sql ? { sql: String(context.sql) } : {}),
      ...(context.selection ? { selection: String(context.selection) } : {}),
    };
  }

  /** 判断当前页面是否已连接数据库。 */
  function isDatabaseConnected() {
    try {
      return Boolean(hooks.getContext?.()?.connected);
    } catch (error) {
      console.warn("[sqlens] 读取连接状态失败", error);
      return false;
    }
  }

  /** 显示对话栏提示条。 */
  function showNotice(text) {
    if (!text) {
      els.notice.hidden = true;
      els.notice.textContent = "";
      return;
    }
    els.notice.hidden = false;
    els.notice.textContent = text;
  }

  /** 根据配置刷新模型下拉框。 */
  function renderModels() {
    const models = state.models;
    els.model.innerHTML = "";
    if (!models.length) {
      const option = document.createElement("option");
      option.textContent = t("未配置模型");
      option.value = "";
      els.model.appendChild(option);
      els.model.disabled = true;
      els.model.title = option.textContent;
      return;
    }
    for (const model of models) {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.name || model.id;
      els.model.appendChild(option);
    }
    els.model.disabled = false;
    const current = state.conversation?.model;
    const selected = models.some(item => item.id === current) ? current : models[0].id;
    els.model.value = selected;
    if (state.conversation && state.conversation.model !== selected) {
      state.conversation.model = selected;
    }
    els.model.title = els.model.options[els.model.selectedIndex]?.textContent || t("选择模型");
  }

  /**
   * 应用最新对话配置。
   *
   * 仅在启用状态或模型列表变化时重绘，避免定时刷新打断用户输入；
   * force 用于首次加载，确保提示条与禁用状态一定被初始化。
   *
   * @returns {boolean} 配置是否发生变化
   */
  function applyConfig(config, force = false) {
    const enabled = Boolean(config?.enabled);
    const models = Array.isArray(config?.models) ? config.models : [];
    const changed = enabled !== state.enabled
      || models.length !== state.models.length
      || models.some((model, index) => model.id !== state.models[index]?.id
        || model.name !== state.models[index]?.name);
    state.enabled = enabled;
    state.models = models;
    if (changed || force) {
      showNotice(enabled ? "" : (config?.notice || disabledNotice()));
      renderModels();
      updateComposer();
    }
    return changed;
  }

  /**
   * 拉取最新对话配置。
   *
   * NovaDesk Agents 页面调整模型授权后 agent.json 会更新，daemon 按
   * mtime 重新读取；页面在聚焦、切回标签页、定时轮询与发送前调用
   * 本方法，无需刷新页面或重启服务。
   */
  async function refreshConfig(force = false) {
    if (configRefreshing) { return configRefreshing; }
    configRefreshing = (async () => {
      try {
        const config = await api("/assistant/config");
        configFetchedAt = Date.now();
        const changed = applyConfig(config, force);
        if (changed) {
          console.info(
            "[sqlens] AI 对话配置已更新",
            config.enabled ? `${state.models.length} 个模型` : "未启用",
          );
        }
        return config;
      } catch (error) {
        console.info("[sqlens] AI 对话配置刷新失败", error?.message || error);
        return null;
      } finally {
        configRefreshing = null;
      }
    })();
    return configRefreshing;
  }

  /** 返回当前选中的模型。 */
  function selectedModel() {
    return els.model.value || state.models[0]?.id || "";
  }

  /** 更新发送按钮与输入框状态。 */
  function updateComposer() {
    const connected = isDatabaseConnected();
    // 连接成功后清掉上一次发送留下的未连接提示，避免按钮已可用而提示仍然常驻。
    if (connected && els.notice.textContent === connectionNotice()) {
      showNotice("");
    }
    // 未连接数据库时禁用发送；生成中按钮切换为「停止」并保持可点击。
    const canSend = state.enabled && connected;
    // 发送与停止共用同一按钮：生成中保持可点击，文案切换为「停止」。
    els.send.disabled = state.sending ? !state.enabled : !canSend;
    els.send.textContent = state.sending ? t("停止") : t("发送");
    els.send.title = state.sending ? t("停止生成") : (connected ? t("发送") : t("请先连接数据库"));
    els.send.classList.toggle("stop", state.sending);
    els.input.disabled = !state.enabled;
    els.model.disabled = !state.enabled || !state.models.length;
    els.newButton.disabled = !state.enabled || state.sending;
    els.historyButton.disabled = false;
  }

  /** 生成代码卡片按钮。 */
  function codeButton(action, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-act";
    button.dataset.action = action;
    button.textContent = label;
    return button;
  }

  /**
   * 补齐代码卡片操作。
   *
   * markdown 模块已生成「插入编辑器」与「运行」按钮，这里统一改为
   * 「插入」，并补充带图标的复制按钮，交互仍由容器委托处理。
   */
  function enhanceCodeCards(root, code) {
    for (const card of root.querySelectorAll(".code-card")) {
      const insert = card.querySelector('[data-action="insert-code"]');
      if (insert) {
        insert.innerHTML = `${SPARK_ICON}<span>${t("插入")}</span>`;
      }
      const pre = card.querySelector("pre");
      const source = insert?.dataset.code || pre?.textContent || code || "";
      for (const button of card.querySelectorAll("[data-action]")) {
        if (button !== insert && !button.dataset.code) {
          button.dataset.code = source;
        }
      }
      const head = card.querySelector(".code-card-head");
      if (!head) { continue; }
      if (!head.querySelector('[data-action="copy-code"]')) {
        const copy = codeButton("copy-code", t("复制"));
        copy.dataset.code = source;
        copy.innerHTML = `${COPY_ICON}<span>${t("复制")}</span>`;
        head.appendChild(copy);
      }
    }
  }

  /**
   * 渲染工具调用状态。
   *
   * 标签超过两行时默认折叠，按钮可展开查看全部；展开状态记录在
   * 消息对象上，流式重绘后保持不丢失。
   */
  function toolsNode(tools, message) {
    if (!tools.length) { return null; }
    const wrap = document.createElement("div");
    wrap.className = "assistant-tools-wrap";
    wrap.dataset.expanded = message?.toolsExpanded ? "1" : "0";
    const strip = document.createElement("div");
    strip.className = "assistant-tools";
    for (const tool of tools) {
      const chip = document.createElement("span");
      const status = ["running", "ok", "error"].includes(tool.status) ? tool.status : "ok";
      chip.className = `assistant-tool ${status}`;
      const dot = document.createElement("i");
      chip.appendChild(dot);
      const label = document.createElement("span");
      label.textContent = tool.name;
      chip.appendChild(label);
      const detail = tool.message || tool.summary;
      if (detail) { chip.title = detail; }
      strip.appendChild(chip);
    }
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "assistant-tools-toggle";
    toggle.hidden = true;
    toggle.addEventListener("click", () => {
      const expanded = wrap.dataset.expanded !== "1";
      wrap.dataset.expanded = expanded ? "1" : "0";
      if (message) { message.toolsExpanded = expanded; }
      wrap.classList.toggle("expanded", expanded);
      wrap.classList.toggle("collapsed", !expanded && wrap.dataset.overflow === "1");
      toggle.textContent = expanded ? t("收起") : `${t("展开全部（")}${tools.length}${t("）")}`;
      console.info("[sqlens] AI 工具标签", expanded ? "展开" : "折叠", tools.length);
    });
    wrap.appendChild(strip);
    wrap.appendChild(toggle);
    return wrap;
  }

  /**
   * 按实际换行情况更新工具标签折叠状态。
   *
   * 标签占满两行以内时完全展示；超过两行时按第三行起点计算折叠
   * 高度，确保只露出两行并显示展开按钮。
   */
  function refreshToolsCollapse(root) {
    for (const wrap of root.querySelectorAll(".assistant-tools-wrap")) {
      const strip = wrap.querySelector(".assistant-tools");
      const toggle = wrap.querySelector(".assistant-tools-toggle");
      if (!strip || !toggle) { continue; }
      const tops = [...new Set(Array.from(strip.children, chip => chip.offsetTop))]
        .sort((a, b) => a - b);
      const overflow = tops.length > 2;
      wrap.dataset.overflow = overflow ? "1" : "0";
      toggle.hidden = !overflow;
      if (!overflow) {
        wrap.classList.remove("collapsed", "expanded");
        wrap.style.removeProperty("--tools-collapsed-height");
        continue;
      }
      // 折叠高度取第三行起点减去行间距，保证恰好展示两行。
      const gap = 4;
      wrap.style.setProperty("--tools-collapsed-height", `${Math.max(0, tops[2] - tops[0] - gap)}px`);
      const expanded = wrap.dataset.expanded === "1";
      wrap.classList.toggle("expanded", expanded);
      wrap.classList.toggle("collapsed", !expanded);
      toggle.textContent = expanded ? t("收起") : `${t("展开全部（")}${strip.children.length}${t("）")}`;
    }
  }

  /** 构造一条消息节点。 */
  function messageNode(message) {
    const node = document.createElement("div");
    node.className = `assistant-msg ${message.role}`;
    const role = document.createElement("div");
    role.className = "assistant-role";
    role.textContent = message.role === "user" ? t("你") : "Sqlens AI";
    node.appendChild(role);

    const bubble = document.createElement("div");
    bubble.className = "assistant-bubble";
    if (message.role === "user") {
      bubble.textContent = message.content || "";
    } else {
      const tools = normalizeTools(message.tools);
      const toolsWrap = toolsNode(tools, message);
      if (toolsWrap) { bubble.appendChild(toolsWrap); }
      const body = document.createElement("div");
      body.className = "assistant-markdown";
      if (message.content) {
        body.innerHTML = renderMarkdown(message.content);
        enhanceMarkdown(body);
        enhanceCodeCards(body);
      }
      if (!message.content && !message.error) {
        body.innerHTML = '<span class="assistant-typing"><i></i><i></i><i></i></span>';
      }
      bubble.appendChild(body);
      if (message.notice) {
        const note = document.createElement("div");
        note.className = "assistant-inline-note";
        note.textContent = message.notice;
        bubble.appendChild(note);
      }
      if (message.error) {
        const error = document.createElement("div");
        error.className = "assistant-error";
        error.textContent = message.error;
        bubble.appendChild(error);
      }
    }
    node.appendChild(bubble);
    return node;
  }

  /** 渲染空会话引导。 */
  function emptyNode() {
    const empty = document.createElement("div");
    empty.className = "assistant-empty";
    empty.innerHTML = `
      <div class="assistant-empty-icon">${SPARK_ICON}</div>
      <b>${t("描述要查询的内容")}</b>
      <span>${t("可以直接说「统计最近 7 天订单量」，或粘贴一段 SQL 让 AI 改写。生成的语句会先预览，再由你插入编辑器。")}</span>
      <div class="assistant-samples">
        <button type="button" data-sample="列出当前库中有哪些表，并说明主要用途">${t("列出当前库中的表")}</button>
        <button type="button" data-sample="为订单表生成最近 7 天的按天统计 SQL">${t("生成按天统计 SQL")}</button>
        <button type="button" data-sample="检查当前编辑器中的 SQL 是否有性能问题">${t("检查当前 SQL")}</button>
      </div>`;
    return empty;
  }

  /** 渲染全部消息。 */
  function renderMessages() {
    if (!els.messages) { return; }
    const atBottom = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
    els.messages.innerHTML = "";
    if (!state.messages.length) {
      els.messages.appendChild(emptyNode());
      return;
    }
    for (const message of state.messages) {
      els.messages.appendChild(messageNode(message));
    }
    // 节点挂载后才能测量实际换行，超过两行的工具标签在此折叠。
    refreshToolsCollapse(els.messages);
    if (atBottom || state.sending) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
  }

  /** 应用一个会话对象并重绘。 */
  function applyConversation(conversation) {
    state.conversation = conversation;
    state.messages = Array.isArray(conversation?.messages)
      ? conversation.messages.map(item => ({
        ...item,
        tools: normalizeTools(item.tools),
      }))
      : [];
    renderModels();
    renderMessages();
    updateComposer();
  }

  /** 读取当前连接上下文，用于写入会话元信息。 */
  function conversationConnection() {
    const context = currentContext();
    return {
      ...(context.connectionId ? { id: context.connectionId } : {}),
      ...(context.name ? { name: context.name } : {}),
      ...(context.type ? { type: context.type } : {}),
      ...(context.database ? { database: context.database } : {}),
      ...(context.schema ? { schema: context.schema } : {}),
    };
  }

  /**
   * 进入未落盘的草稿会话。
   *
   * 页面初始化、点击新建、删除当前会话以及清空历史时都只切换本地草稿，
   * 避免产生没有消息的空会话文件；首次发送消息时再创建真实会话。
   */
  function startDraftConversation() {
    const connection = conversationConnection();
    writeStorage(SESSION_KEY, "");
    applyConversation({
      id: "",
      title: "新会话",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      model: selectedModel(),
      ...(Object.keys(connection).length ? { connection } : {}),
      messages: [],
    });
    console.info("[sqlens] 已进入 AI 草稿会话");
  }

  /** 首次发送时创建并持久化会话。 */
  async function createConversation() {
    const data = await api("/assistant/conversations", {
      method: "POST",
      body: {
        model: selectedModel(),
        connection: conversationConnection(),
      },
    });
    const conversation = data.conversation;
    writeStorage(SESSION_KEY, conversation.id);
    applyConversation(conversation);
    console.info("[sqlens] 新建 AI 会话", conversation.id);
    return conversation;
  }

  /** 加载指定会话；不存在时返回 null。 */
  async function loadConversation(id) {
    if (!id) { return null; }
    try {
      const data = await api(`/assistant/conversations/${encodeURIComponent(id)}`);
      return data.conversation || null;
    } catch (error) {
      console.info("[sqlens] AI 会话恢复失败，将进入草稿会话", error?.message || error);
      return null;
    }
  }

  /** 恢复上次会话；不存在时停留在草稿，首次发送再创建。 */
  async function restoreConversation() {
    const id = readStorage(SESSION_KEY);
    const conversation = await loadConversation(id);
    const emptyDefault = conversation
      && Array.isArray(conversation.messages)
      && conversation.messages.length === 0
      && String(conversation.title || "新会话").trim() === "新会话";
    if (conversation && !emptyDefault) {
      applyConversation(conversation);
      console.info("[sqlens] 恢复 AI 会话", conversation.id);
      return;
    }
    startDraftConversation();
  }

  /** 更新当前会话的模型与连接元信息。 */
  async function syncConversationMeta() {
    if (!state.conversation?.id) { return; }
    try {
      const data = await api(`/assistant/conversations/${encodeURIComponent(state.conversation.id)}`, {
        method: "PUT",
        body: {
          model: selectedModel(),
          connection: conversationConnection(),
        },
      });
      if (data.conversation) { state.conversation = data.conversation; }
    } catch (error) {
      console.info("[sqlens] 更新 AI 会话元信息失败", error?.message || error);
    }
  }

  /** 停止当前生成。 */
  function stopGeneration() {
    if (state.controller) {
      state.controller.abort();
      state.controller = null;
    }
  }

  /**
   * 触发一次发送并兜底展示失败原因。
   *
   * 发送入口可能被沙箱宿主拦截表单提交，因此按钮、回车与表单提交统一
   * 走这里；创建会话等前置请求失败时也必须有提示，不能静默结束。
   */
  function requestSend() {
    void sendMessage().catch(error => {
      console.error("[sqlens] 发送 AI 消息失败", error);
      showNotice(error?.message || String(error));
    });
  }

  /** 发送一条消息并消费流式响应。 */
  async function sendMessage(messageText) {
    const content = String(messageText ?? els.input.value).trim();
    if (!content || state.sending || !state.enabled) { return; }
    // 未连接数据库时不生成查询，按钮已置为禁用态，Enter 发送同样拦截。
    if (!isDatabaseConnected()) {
      showNotice(connectionNotice());
      updateComposer();
      return;
    }
    // 发送前确保模型列表为最新，避免 Agent 页面刚调整后提交已失效的模型。
    if (Date.now() - configFetchedAt > CONFIG_STALE_MS) {
      await refreshConfig();
    }
    if (!state.enabled) {
      showNotice(disabledNotice());
      return;
    }
    if (!state.conversation?.id) {
      await createConversation();
    }
    const model = selectedModel();
    if (!model) {
      showNotice(t("请先在 novadesk Agents 页面为 Sqlens 选择模型"));
      return;
    }

    console.info("[sqlens] 发送 AI 消息", state.conversation?.id || "draft", model);
    state.sending = true;
    state.controller = new AbortController();
    els.input.value = "";
    updateComposer();
    showNotice("");
    await syncConversationMeta();

    const userMessage = {
      id: `local-user-${Date.now()}`,
      role: "user",
      content,
      createdAt: Date.now(),
    };
    const assistantMessage = {
      id: `local-assistant-${Date.now()}`,
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      tools: [],
      notice: "",
      error: "",
    };
    state.messages.push(userMessage, assistantMessage);
    renderMessages();
    els.messages.scrollTop = els.messages.scrollHeight;

    let finished = false;
    try {
      await stream("/assistant/chat", {
        method: "POST",
        body: {
          conversationId: state.conversation.id,
          model,
          message: content,
          context: currentContext(),
        },
        signal: state.controller.signal,
        onEvent: event => {
          if (!event || typeof event !== "object") { return; }
          if (event.type === "delta" && event.content) {
            assistantMessage.content += String(event.content);
            renderMessages();
            return;
          }
          if (event.type === "tool") {
            const tools = normalizeTools(assistantMessage.tools);
            const existing = tools.find(item => item.name === event.name && item.status === "running");
            if (existing) {
              Object.assign(existing, event, { name: event.name });
            } else {
              tools.push({
                name: String(event.name || ""),
                status: String(event.status || "ok"),
                summary: event.summary ? String(event.summary) : "",
                message: event.message ? String(event.message) : "",
                durationMs: Number(event.durationMs) || 0,
              });
            }
            assistantMessage.tools = tools;
            renderMessages();
            return;
          }
          if (event.type === "notice") {
            assistantMessage.notice = String(event.message || "");
            renderMessages();
            return;
          }
          if (event.type === "done") {
            finished = true;
            if (event.title && state.conversation) {
              state.conversation.title = String(event.title);
            }
            if (Array.isArray(event.tools)) {
              const tools = normalizeTools(assistantMessage.tools);
              for (const name of event.tools) {
                if (!tools.some(item => item.name === name)) {
                  tools.push({ name: String(name), status: "ok" });
                }
              }
              assistantMessage.tools = tools;
            }
            renderMessages();
            return;
          }
          if (event.type === "error") {
            finished = true;
            assistantMessage.error = String(event.message || t("对话失败"));
            renderMessages();
          }
        },
      });
      if (!finished && !assistantMessage.content && !assistantMessage.error) {
        assistantMessage.error = t("模型没有返回内容，请重试");
      }
    } catch (error) {
      if (error?.name === "AbortError") {
        if (!assistantMessage.content) {
          assistantMessage.notice = t("已停止生成");
        }
      } else {
        assistantMessage.error = error?.message || String(error);
        console.error("[sqlens] AI 对话失败", error);
      }
      renderMessages();
    } finally {
      state.sending = false;
      state.controller = null;
      updateComposer();
      if (els.historyPanel.hidden === false) {
        void loadHistory(true);
      }
    }
  }

  /** 渲染历史会话列表。 */
  function renderHistory() {
    els.historyList.innerHTML = "";
    // 没有会话时禁用清空按钮，避免触发无意义的确认弹窗。
    if (els.historyClear) { els.historyClear.disabled = !state.historyItems.length; }
    if (!state.historyItems.length) {
      const empty = document.createElement("div");
      empty.className = "assistant-history-empty";
      empty.textContent = state.historyError
        ? `${t("历史会话读取失败：")}${state.historyError}`
        : (state.historyLoading && !state.historyLoaded
          ? t("正在加载历史会话…")
          : t("还没有历史会话。发送第一条消息后，会话会出现在这里。"));
      els.historyList.appendChild(empty);
      return;
    }
    for (const item of state.historyItems) {
      const node = document.createElement("div");
      node.className = "assistant-history-item";
      node.dataset.id = item.id;
      if (item.id === state.conversation?.id) { node.classList.add("active"); }

      const main = document.createElement("button");
      main.type = "button";
      main.className = "assistant-history-main";
      main.dataset.action = "history-open";
      main.dataset.id = item.id;
      main.innerHTML = `
        <span class="assistant-history-title">${escapeHtml(item.title || t("新会话"))}</span>
        <span class="assistant-history-meta">${escapeHtml(formatTime(item.updatedAt))}${item.messageCount ? ` · ${item.messageCount} ${t("条")}` : ""}${item.model ? ` · ${escapeHtml(item.model)}` : ""}${item.connectionName ? ` · ${escapeHtml(item.connectionName)}` : ""}</span>`;
      node.appendChild(main);

      const actions = document.createElement("div");
      actions.className = "assistant-history-actions";
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "ibtn sm";
      rename.dataset.action = "history-rename";
      rename.dataset.id = item.id;
      rename.dataset.title = item.title || t("新会话");
      rename.title = t("重命名");
      rename.setAttribute("aria-label", t("重命名会话"));
      rename.innerHTML = `
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 16h3.2L16 7.2 12.8 4 4 12.8V16Z"/><path d="M11.3 5.5l3.2 3.2"/>
        </svg>`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "ibtn sm danger";
      remove.dataset.action = "history-delete";
      remove.dataset.id = item.id;
      remove.dataset.title = item.title || t("新会话");
      remove.title = t("删除");
      remove.setAttribute("aria-label", t("删除会话"));
      remove.innerHTML = `
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 6h12"/><path d="M8 6V4.5h4V6"/><path d="M5.5 6l.7 9h7.6l.7-9"/><path d="M8.5 9v3.5M11.5 9v3.5"/>
        </svg>`;
      actions.appendChild(rename);
      actions.appendChild(remove);
      node.appendChild(actions);
      els.historyList.appendChild(node);
    }
    if (state.historyItems.length < state.historyTotal) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "assistant-history-more";
      more.textContent = state.historyLoading ? t("加载中…") : t("加载更多");
      more.disabled = state.historyLoading;
      more.addEventListener("click", () => { void loadHistory(false); });
      els.historyList.appendChild(more);
    }
  }

  /** 加载历史会话；reset 为 true 时从第一页开始。 */
  async function loadHistory(reset) {
    if (state.historyLoading) { return; }
    state.historyLoading = true;
    // 先按加载态重绘一次，让「加载更多」立即给出反馈。
    renderHistory();
    const offset = reset ? 0 : state.historyItems.length;
    try {
      const data = await api(`/assistant/conversations?offset=${offset}&limit=${HISTORY_PAGE}`);
      const items = Array.isArray(data.items) ? data.items : [];
      state.historyTotal = Number(data.total) || 0;
      state.historyItems = reset ? items : state.historyItems.concat(items);
      state.historyError = "";
    } catch (error) {
      console.info("[sqlens] 加载历史会话失败", error?.message || error);
      state.historyError = String(error?.message || error);
    } finally {
      state.historyLoading = false;
      state.historyLoaded = true;
      renderHistory();
    }
  }

  /** 打开或收起历史会话面板。 */
  function toggleHistory(show) {
    const next = show === undefined ? els.historyPanel.hidden : Boolean(show);
    els.historyPanel.hidden = !next;
    if (next) {
      void loadHistory(true);
    }
  }

  /** 切换到指定会话。 */
  async function openConversation(id) {
    if (!id) { return; }
    if (state.sending) { stopGeneration(); }
    const conversation = await loadConversation(id);
    if (!conversation) {
      hooks.toast?.(t("会话不存在或已被删除"), "err");
      await loadHistory(true);
      return;
    }
    writeStorage(SESSION_KEY, conversation.id);
    applyConversation(conversation);
    toggleHistory(false);
    console.info("[sqlens] 切换 AI 会话", conversation.id);
  }

  /** 重命名会话。 */
  function renameConversation(id, currentTitle) {
    hooks.prompt?.({
      title: t("重命名会话"),
      label: t("会话标题"),
      value: currentTitle || t("新会话"),
      confirmText: t("保存"),
      onConfirm: async value => {
        const data = await api(`/assistant/conversations/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: { title: value },
        });
        if (data.conversation && state.conversation?.id === id) {
          state.conversation.title = data.conversation.title;
        }
        hooks.closeModal?.();
        await loadHistory(true);
        hooks.toast?.(t("会话已重命名"), "ok");
      },
    });
  }

  /** 删除会话。 */
  function deleteConversation(id, title) {
    hooks.confirm?.({
      title: t("删除会话"),
      message: `${t("确定删除「")}${title || t("新会话")}${t("」？删除后无法恢复。")}`,
      confirmText: t("删除"),
      onConfirm: async () => {
        try {
          await api(`/assistant/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
        } catch (error) {
          console.info("[sqlens] 删除 AI 会话失败", error?.message || error);
        }
        hooks.closeModal?.();
        if (state.conversation?.id === id) {
          startDraftConversation();
        }
        await loadHistory(true);
        hooks.toast?.(t("会话已删除"), "ok");
      },
    });
  }

  /** 清空全部历史会话，并进入本地草稿继续使用。 */
  function clearConversations() {
    hooks.confirm?.({
      title: t("清空历史会话"),
      message: t("确定清空全部历史会话？清空后无法恢复。"),
      confirmText: t("清空"),
      onConfirm: async () => {
        // 生成中先中断请求，避免删除后仍有消息写回会话目录。
        if (state.sending) { stopGeneration(); }
        try {
          const data = await api("/assistant/conversations", { method: "DELETE" });
          const removed = Number(data?.removed) || 0;
          state.historyItems = [];
          state.historyTotal = 0;
          console.info("[sqlens] 已清空 AI 会话", removed);
          startDraftConversation();
          await loadHistory(true);
          hooks.closeModal?.();
          hooks.toast?.(`${t("已清空")} ${removed} ${t("个会话")}`, "ok");
        } catch (error) {
          console.info("[sqlens] 清空 AI 会话失败", error?.message || error);
          hooks.closeModal?.();
          hooks.toast?.(error?.message || String(error), "err");
        }
      },
    });
  }

  /** 处理消息区点击：插入、复制、运行与示例问题。 */
  function onMessagesClick(event) {
    const sample = event.target.closest?.("[data-sample]");
    if (sample) {
      els.input.value = sample.dataset.sample || "";
      els.input.focus();
      return;
    }
    const target = event.target.closest?.("[data-action]");
    if (!target) { return; }
    const action = target.dataset.action;
    const code = target.dataset.code || "";
    if (action === "insert-code") {
      if (!code.trim()) { return; }
      hooks.insertCode?.(code);
      hooks.toast?.(t("已插入"), "ok");
      return;
    }
    if (action === "copy-code") {
      void hooks.copyText?.(code, t("生成内容"));
      return;
    }
    if (action === "run-code") {
      if (!code.trim()) { return; }
      hooks.runCode?.(code);
    }
  }

  /** 处理历史列表点击。 */
  function onHistoryClick(event) {
    const target = event.target.closest?.("[data-action]");
    if (!target) { return; }
    const id = target.dataset.id;
    const action = target.dataset.action;
    if (action === "history-open") {
      void openConversation(id);
      return;
    }
    if (action === "history-rename") {
      renameConversation(id, target.dataset.title);
      return;
    }
    if (action === "history-delete") {
      deleteConversation(id, target.dataset.title);
    }
  }

  /** 绑定对话栏交互。 */
  function wire() {
    // 生成过程中按钮切换为「停止」；阻止默认提交并中断当前请求。
    els.send.addEventListener("click", event => {
      event.preventDefault();
      if (state.sending) {
        stopGeneration();
        return;
      }
      requestSend();
    });
    els.compose.addEventListener("submit", event => {
      event.preventDefault();
      requestSend();
    });
    els.input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        requestSend();
      }
    });
    els.input.addEventListener("input", () => {
      els.input.style.height = "auto";
      els.input.style.height = `${Math.min(160, els.input.scrollHeight)}px`;
    });
    els.messages.addEventListener("click", onMessagesClick);
    els.historyList.addEventListener("click", onHistoryClick);
    els.historyList.addEventListener("scroll", () => {
      if (state.historyLoading || state.historyItems.length >= state.historyTotal) { return; }
      if (els.historyList.scrollTop + els.historyList.clientHeight >= els.historyList.scrollHeight - 40) {
        void loadHistory(false);
      }
    });
    els.historyButton.addEventListener("click", () => { toggleHistory(); });
    els.historyClear?.addEventListener("click", () => { clearConversations(); });
    els.historyClose.addEventListener("click", () => { toggleHistory(false); });
    els.toggleButton?.addEventListener("click", () => {
      const collapsed = els.row.classList.contains("assistant-collapsed");
      setCollapsed(!collapsed);
    });
    els.newButton.addEventListener("click", () => {
      if (state.sending) { stopGeneration(); }
      startDraftConversation();
      toggleHistory(false);
      hooks.toast?.(t("已新建会话"), "ok");
    });
    els.model.addEventListener("change", () => {
      if (state.conversation) {
        state.conversation.model = selectedModel();
        void syncConversationMeta();
      }
    });
    // Agent 页面调整模型授权后无需重启：窗口聚焦、切回标签页、
    // 定时轮询与展开下拉时都会刷新模型列表。
    window.addEventListener("focus", () => { void refreshConfig(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") { void refreshConfig(); }
    });
    window.setInterval(() => {
      if (document.visibilityState === "visible") { void refreshConfig(); }
    }, CONFIG_POLL_MS);
    els.model.addEventListener("pointerdown", () => { void refreshConfig(); });
    els.model.addEventListener("focus", () => { void refreshConfig(); });

    // 拖动条只调整对话栏宽度，结果控制台保持整行宽度。
    els.resizer.addEventListener("pointerdown", event => {
      event.preventDefault();
      els.resizer.setPointerCapture(event.pointerId);
      document.body.classList.add("col-drag");
      const startX = event.clientX;
      const startWidth = state.width;
      const move = moveEvent => {
        state.width = clampWidth(startWidth + moveEvent.clientX - startX);
        applyLayout();
      };
      const up = () => {
        document.body.classList.remove("col-drag");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        writeStorage(WIDTH_KEY, state.width);
        // 宽度变化会改变标签换行，拖动结束后重新测量折叠状态。
        refreshToolsCollapse(els.messages);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    els.resizer.addEventListener("dblclick", () => {
      state.width = DEFAULT_WIDTH;
      applyLayout();
      refreshToolsCollapse(els.messages);
      writeStorage(WIDTH_KEY, state.width);
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !els.historyPanel.hidden) {
        toggleHistory(false);
      }
    });
    window.addEventListener("resize", () => {
      applyLayout();
      refreshToolsCollapse(els.messages);
    });
    // 连接建立或断开时立即同步发送按钮，避免等待下一次交互才更新。
    window.addEventListener("sqlens:connection-changed", () => { updateComposer(); });
  }

  // 初始化时先应用本地布局，避免页面出现明显的宽度跳变。
  applyLayout();
  wire();
  updateComposer();
  renderMessages();

  try {
    const config = await api("/assistant/config");
    configFetchedAt = Date.now();
    applyConfig(config, true);
    if (state.enabled) {
      try {
        await restoreConversation();
      } catch (error) {
        showNotice(`${t("会话加载失败：")}${error?.message || error}`);
        console.error("[sqlens] AI 会话加载失败", error);
      }
    }
    console.info("[sqlens] AI 对话栏已就绪", config.enabled ? `${state.models.length} 个模型` : "未启用");
  } catch (error) {
    state.enabled = false;
    showNotice(t("对话配置读取失败，请确认 novadesk 服务正常后刷新页面"));
    renderModels();
    updateComposer();
    console.error("[sqlens] AI 对话栏初始化失败", error);
  }
}
