/**
 * React 结果面板与旧页面外壳之间的桥接层。
 *
 * 旧页面负责连接、Schema、编辑器和历史；React 只负责结果区。桥接层把
 * React 发出的 VS Code 风格消息翻译为 daemon HTTP 请求，并把查询结果
 * 重放给后挂载的面板，保证两套 UI 的时序互不依赖。
 */

import { api, stream } from "./api.js";
import { localeFromHash, setLocale, t } from "./locale.js";

const DEFAULT_PAGE_SIZE = 1000;
/** 图表最多渲染的行数，与 React 图表组件的上限保持一致。 */
const CHART_MAX_ROWS = 500;
/** 仪表盘表格卡片读取的行数，与卡片展示上限保持一致。 */
const TABLE_ROW_CAP = 100;

/** 每个结果页签的查询上下文；React 只发实例 id，其余字段由这里补齐。 */
const contexts = new Map();
const handlers = new Set();
let lastResultMessage = null;
/** 图表页签的展示配置，由 ChartView 在配置变化时回传。 */
const chartConfigs = new Map();
/** 当前仪表盘页签聚焦的仪表盘 id；为空时使用列表中的第一个。 */
let currentDashboardId = "";
/** 仪表盘页签固定实例 id，重复打开只激活已有页签。 */
const DASHBOARD_INSTANCE_ID = "dashboard";
/** MCP 配置页签固定实例 id，重复打开只激活已有页签。 */
const MCP_INSTANCE_ID = "mcp-server";
/** AI 活动页签固定实例 id，重复打开只激活已有页签。 */
const AI_ACTIVITY_INSTANCE_ID = "ai-activity";
/** 最近一次活动快照；面板晚于事件挂载时用它回放，避免列表短暂为空。 */
let activitySnapshot = { entries: [], pending: [] };
/** 活动流是否已订阅，避免重复建立 SSE 连接。 */
let activityStreamStarted = false;
/** 活动流断线后的重连定时器；页面存活期间按固定间隔重试。 */
let activityRetryTimer = 0;
/** 本页面会话是否已因新调用自动打开过活动页签。 */
let activityAutoOpened = false;
/** 订阅建立时的首条记录 id，用于区分历史回放与新调用。 */
let activityBaselineId = "";

/** 监听旧页面主动推送的总数，避免表预览首屏等待 COUNT。 */
window.addEventListener("sqlens:total-rows", event => {
  const instanceId = event.detail?.instanceId;
  const totalRows = event.detail?.totalRows;
  if (!instanceId || !Number.isFinite(Number(totalRows))) { return; }
  remember(instanceId, { totalRows: Number(totalRows) });
  emit({ type: "totalRowsCount", instanceId, data: { totalRows: Number(totalRows) } });
  console.info("[panel-bridge] table count applied", instanceId, Number(totalRows));
});

/** 读取 URL fragment 中的页面参数。 */
function pageParams() {
  return new URLSearchParams(location.hash.replace(/^#/, ""));
}

/** 生成稳定且可读的结果页签标题。 */
function titleFor(message, context) {
  if (message.tabTitle) { return String(message.tabTitle); }
  if (context?.tableName) {
    return context.schemaName ? `${context.schemaName}.${context.tableName}` : context.tableName;
  }
  return t("Query Result");
}

/**
 * 由 SQL 生成紧凑页签标题。
 *
 * 取第一行有效语句并压缩空白，超长时截断，与旧页面和源扩展保持一致。
 */
function sqlTitle(sql) {
  const line = String(sql || "")
    .split("\n")
    .map(item => item.replace(/--[^\n]*/, "").trim())
    .find(item => item.length > 0);
  const text = (line || t("Query")).replace(/\s+/g, " ");
  return text.length > 28 ? `${text.slice(0, 28)}…` : text;
}

/** 生成表结构页签标题。 */
function structureTitle(table) {
  return t("Structure: {0}", table);
}

/** 生成图表页签标题。 */
function chartTitle(context) {
  if (!context?.tableName) { return t("Chart"); }
  return t("Chart · {0}", context.tableName);
}

/** 生成仪表盘页签标题。 */
function dashboardTitle() {
  return t("Dashboard");
}

/** 生成 ER 图页签标题。 */
function erDiagramTitle(schema) {
  return schema ? t("ER Diagram: {0}", schema) : t("ER Diagram");
}

/** 生成 MCP 配置页签标题。 */
function mcpTitle() {
  return t("MCP Config");
}

/** 生成 AI 活动页签标题。 */
function aiActivityTitle() {
  return t("AI Activity");
}

/** 转义 HTML 文本与属性值，供桥接层自建的弹层使用。 */
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);
}

/** 把提示交给旧页面统一展示，避免桥接层直接操作 toast 节点。 */
function notify(message, kind = "ok") {
  window.dispatchEvent(new CustomEvent("sqlens:toast", { detail: { message, kind } }));
}

/** 通知旧页面刷新左栏 Schema，结构变更后保持树与结果一致。 */
function notifySchemaChanged(connectionId, schemaName) {
  window.dispatchEvent(new CustomEvent("sqlens:schema-changed", {
    detail: { connectionId, schemaName },
  }));
}

/**
 * 请求旧页面切换到 React 结果区。
 *
 * 图表与仪表盘由桥接层直接建立页签，此时旧页面可能仍停留在旧结果视图；
 * 通过事件让外壳把结果区切到 React，用户才能看到新页签。
 */
function showResults(kind) {
  window.dispatchEvent(new CustomEvent("sqlens:show-results", { detail: { kind } }));
}

/** 把任意错误转换为可展示的文本。 */
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

/** 向所有 React 订阅者广播消息。 */
function emit(message) {
  for (const handler of handlers) {
    try {
      handler(message);
    } catch (error) {
      console.error("[panel-bridge] subscriber failed", error);
    }
  }
}

/** 读取实例上下文；不存在时返回空对象，避免调用方逐处判空。 */
function contextOf(instanceId) {
  return contexts.get(instanceId) || {};
}

/** 合并并保存实例上下文。 */
function remember(instanceId, patch) {
  if (!instanceId) { return contextOf(instanceId); }
  const next = { ...contextOf(instanceId), ...patch };
  contexts.set(instanceId, next);
  return next;
}

/** 把查询结果包装成 React 可识别的页签消息。 */
function resultMessage(instanceId, result, context, extra = {}) {
  return {
    type: "queryResult",
    instanceId,
    tabKind: extra.tabKind || "dataGrid",
    tabTitle: titleFor(extra, context),
    activate: extra.activate !== false,
    data: result,
    tableName: context.tableName,
    schemaName: context.schemaName,
    pageSize: context.pageSize || DEFAULT_PAGE_SIZE,
    hasMore: Boolean(context.hasMore),
    serverPaged: Boolean(context.serverPaged),
    totalRows: context.totalRows,
    querySql: context.querySql,
    loadingRows: Boolean(extra.loadingRows),
  };
}

/** 查询结果序列化后缓存，供 React 晚于查询挂载时重放。 */
function cacheResult(message) {
  lastResultMessage = message;
  if (message.instanceId) {
    remember(message.instanceId, {
      kind: "dataGrid",
      lastResult: message.data,
      lastMessage: message,
    });
  }
  emit(message);
}

/**
 * 展示一份结果。
 *
 * 旧页面在查询完成、表预览、Redis 键读取后调用此方法。上下文包含
 * 连接、表名与原始 SQL，供后续分页、编辑和 DDL 使用。
 */
function showQueryResult(payload) {
  const instanceId = payload.instanceId;
  const context = remember(instanceId, {
    connectionId: payload.connectionId,
    driverType: payload.driverType || contextOf(instanceId).driverType,
    tableName: payload.tableName,
    schemaName: payload.schemaName,
    tabTitle: payload.tabTitle,
    querySql: payload.querySql,
    columns: payload.data?.columns || [],
    pageSize: payload.pageSize || DEFAULT_PAGE_SIZE,
    hasMore: Boolean(payload.hasMore),
    serverPaged: Boolean(payload.serverPaged),
    totalRows: payload.totalRows,
  });
  const message = resultMessage(instanceId, payload.data, context, payload);
  cacheResult(message);
}

/**
 * 展示执行结果页签。
 *
 * 写语句、无结果集语句和执行失败都走这里：结果页签持久保留执行时间、
 * 影响行数、服务端消息与错误，不随一次 toast 消失。
 */
function showExecutionResult(payload) {
  const sql = String(payload.sql ?? payload.querySql ?? "");
  const data = {
    sql,
    affectedRows: payload.data?.affectedRows ?? payload.affectedRows ?? 0,
    executionTime: payload.data?.executionTime ?? payload.executionTime,
    messages: payload.data?.messages ?? payload.messages ?? [],
    ...(payload.data?.error ? { error: payload.data.error } : {}),
  };
  const failed = typeof data.error === "string" && data.error.length > 0;
  const instanceId = payload.instanceId || `exec-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
  const message = {
    type: "execResult",
    instanceId,
    tabKind: "execResult",
    tabTitle: payload.tabTitle || sqlTitle(sql),
    icon: failed ? "close" : "checkCircle",
    activate: payload.activate !== false,
    querySql: sql,
    data,
  };
  remember(instanceId, {
    kind: "execResult",
    connectionId: payload.connectionId,
    lastMessage: message,
  });
  emit(message);
}

/**
 * 展示执行计划页签。
 *
 * 每条连接只保留一个计划页签；再次执行 EXPLAIN 时通过 remount 触发面板
 * 重新挂载，随后由 ready 重放最新计划。缓存消息本身不带 remount，避免
 * 重放时反复重挂载。
 */
function showQueryPlan(payload) {
  const instanceId = payload.instanceId || `query-plan-${payload.connectionId || "default"}`;
  const base = {
    type: "planData",
    instanceId,
    tabKind: "queryPlan",
    tabTitle: payload.tabTitle || t("Query Plan"),
    activate: payload.activate !== false,
    querySql: payload.sql,
    data: {
      sql: payload.sql,
      driverType: payload.driverType,
      plan: payload.plan,
    },
  };
  remember(instanceId, {
    kind: "queryPlan",
    connectionId: payload.connectionId,
    lastMessage: base,
  });
  emit(payload.remount === false ? base : { ...base, remount: true });
}

/**
 * 打开表结构页签。
 *
 * 与源扩展一致：页签先建立，结构数据在收到 ready 后按实例拉取，这样
 * 重新挂载、重命名和外部变更都能复用同一条加载路径。
 */
function showTableStructure(payload) {
  const instanceId = payload.instanceId
    || `table-structure-${payload.connectionId}-${payload.schemaName || "default"}-${payload.tableName}`;
  const context = remember(instanceId, {
    kind: "structureView",
    connectionId: payload.connectionId,
    tableName: payload.tableName,
    schemaName: payload.schemaName,
    driverType: payload.driverType,
    tabTitle: payload.tabTitle || structureTitle(payload.tableName),
    lastMessage: null,
  });
  emit({
    type: "structureData",
    instanceId,
    tabKind: "structureView",
    tabTitle: context.tabTitle,
    activate: payload.activate !== false,
    data: null,
  });
}

/**
 * 打开 ER 图页签。
 *
 * 与源扩展一致：页签先建立，扫描在收到 ready 后执行；重复点击同一个
 * 连接与范围时只重新扫描并激活已有页签，不堆叠新页签。
 */
function showErDiagram(payload) {
  const instanceId = payload.instanceId
    || `er-diagram-${payload.connectionId}-${payload.schema || "all"}`;
  const context = remember(instanceId, {
    kind: "erDiagram",
    connectionId: payload.connectionId,
    schemaName: payload.schema,
    driverType: payload.driverType,
    tabTitle: payload.tabTitle || erDiagramTitle(payload.schema),
    lastMessage: null,
  });
  // 面板收到 reload 后回到加载态并重新发送 ready；新页签挂载时本身也会
  // 发送 ready，因此新建与重复打开可以共用同一条加载路径。
  emit({
    type: "reloadERDiagram",
    instanceId,
    tabKind: "erDiagram",
    tabTitle: context.tabTitle,
    activate: payload.activate !== false,
  });
  showResults("erDiagram");
  console.info("[panel-bridge] open er diagram tab", instanceId);
}

/**
 * 扫描并回发 ER 图数据。
 *
 * 扫描失败时回发 error，避免面板一直停留在加载态；错误文案带上表名，
 * 便于定位是哪张表读取失败。
 */
async function loadErDiagram(instanceId) {
  const context = contextOf(instanceId);
  if (!context.connectionId) { return; }
  const query = new URLSearchParams();
  if (context.schemaName) { query.set("schema", context.schemaName); }
  const suffix = query.toString() ? `?${query}` : "";
  try {
    const response = await api(
      `/connections/${encodeURIComponent(context.connectionId)}/er-diagram${suffix}`,
    );
    emit({
      type: "erDiagramData",
      instanceId,
      data: response.tables || [],
    });
    console.info("[panel-bridge] er diagram loaded", instanceId, (response.tables || []).length);
  } catch (error) {
    console.error("[panel-bridge] load er diagram failed", error);
    emit({
      type: "error",
      instanceId,
      data: { message: `${t("加载 ER 图失败：")}${errorText(error)}` },
    });
  }
}

/** 组装图表页签消息；行数按图表上限截断，避免消息体过大。 */
function chartMessage(instanceId, context, options = {}) {
  const rows = Array.isArray(context.rows) ? context.rows : [];
  return {
    type: "chartData",
    instanceId,
    tabKind: "chart",
    tabTitle: options.tabTitle || context.tabTitle || chartTitle(context),
    activate: options.activate !== false,
    data: {
      columns: context.columns || [],
      rows: rows.slice(0, CHART_MAX_ROWS),
      tableName: context.tableName,
      querySql: context.querySql,
    },
  };
}

/**
 * 打开或刷新数据网格对应的图表页签。
 *
 * 每个来源页签固定一个图表实例，重复点击只刷新同一页签；图表元数据
 * 保存在实例上下文中，供后续添加到仪表盘使用。
 */
function visualizeResult(message) {
  const sourceId = message.instanceId;
  const source = contextOf(sourceId);
  const result = source.lastResult || {};
  const columns = Array.isArray(result.columns) && result.columns.length
    ? result.columns
    : (source.columns || []);
  const rows = Array.isArray(result.rows) ? result.rows : [];
  if (!columns.length || rows.length === 0) {
    notify(t("Nothing to visualize here."), "err");
    return;
  }

  const chartId = `chart-${sourceId}`;
  const context = remember(chartId, {
    kind: "chart",
    sourceInstanceId: sourceId,
    connectionId: source.connectionId,
    tableName: source.tableName,
    schemaName: source.schemaName,
    querySql: source.querySql,
    columns,
    rows,
    tabTitle: chartTitle(source),
  });
  emit({ ...chartMessage(chartId, context), remount: true });
  showResults("chart");
  console.info("[panel-bridge] open chart tab", chartId, rows.length);
}

/**
 * 记录图表当前的展示配置。
 *
 * 配置只保存在桥接层，供“添加到仪表盘”复用；不广播给其他面板。
 */
function rememberChartConfig(message) {
  if (!message.instanceId) { return; }
  chartConfigs.set(message.instanceId, message.data?.config || null);
}

/**
 * 读取并回发表结构。
 *
 * 表注释不在结构接口中，单独从表列表补齐；表列表失败不影响结构主体。
 */
async function loadStructure(instanceId, options = {}) {
  const context = contextOf(instanceId);
  if (!context.connectionId || !context.tableName) { return; }
  const query = new URLSearchParams({ table: context.tableName });
  if (context.schemaName) { query.set("schema", context.schemaName); }
  try {
    const [structure, tables] = await Promise.all([
      api(`/connections/${encodeURIComponent(context.connectionId)}/tables/structure?${query}`),
      (async () => {
        const listQuery = new URLSearchParams();
        if (context.schemaName) { listQuery.set("schema", context.schemaName); }
        const response = await api(`/connections/${encodeURIComponent(context.connectionId)}/tables?${listQuery}`);
        return response.tables || [];
      })().catch(() => []),
    ]);
    const tableComment = tables.find(item => item.name === context.tableName)?.comment || "";
    const message = {
      type: "structureData",
      instanceId,
      tabKind: "structureView",
      tabTitle: options.tabTitle || context.tabTitle,
      activate: options.activate === true,
      data: {
        tableName: context.tableName,
        schemaName: context.schemaName,
        tableComment,
        columns: structure.columns || [],
        indexes: structure.indexes || [],
        foreignKeys: structure.foreignKeys || [],
        ddl: structure.ddl || "",
      },
    };
    remember(instanceId, { lastMessage: message, tabTitle: message.tabTitle });
    emit(message);
  } catch (error) {
    console.error("[panel-bridge] load structure failed", error);
    notify(`${t("读取表结构失败：")}${errorText(error)}`, "err");
    emit({
      type: "structureData",
      instanceId,
      data: {
        tableName: context.tableName,
        schemaName: context.schemaName,
        columns: [],
        indexes: [],
        foreignKeys: [],
        ddl: "",
      },
    });
  }
}

/**
 * 执行结构编辑生成的多条语句。
 *
 * 逐条执行由 daemon 负责；全部成功后重新拉取结构并刷新左栏，重命名时
 * 同步更新页签标题。
 */
async function executeDdl(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  const sql = String(message.data?.sql || "");
  const renameTo = message.data?.renameTo;
  if (!context.connectionId) {
    notify(t("当前页签缺少连接信息"), "err");
    return;
  }
  try {
    await api(`/connections/${encodeURIComponent(context.connectionId)}/execute`, {
      method: "POST",
      body: { sql },
    });
    if (renameTo) {
      remember(instanceId, {
        tableName: renameTo,
        tabTitle: structureTitle(renameTo),
      });
    }
    notify(t("Structure updated"), "ok");
    await loadStructure(instanceId, { tabTitle: contextOf(instanceId).tabTitle });
    notifySchemaChanged(context.connectionId, context.schemaName);
  } catch (error) {
    notify(`${t("结构变更失败：")}${errorText(error)}`, "err");
  }
}

/** 读取仪表盘列表；接口异常时返回空列表，由调用方决定提示方式。 */
async function listDashboards() {
  const data = await api("/dashboards");
  return Array.isArray(data?.dashboards) ? data.dashboards : [];
}

/**
 * 确定当前仪表盘。
 *
 * 优先使用最近一次添加或打开的仪表盘；该仪表盘已被删除时回退到列表
 * 中的第一个，保持页面始终有可展示的对象。
 */
async function currentDashboard() {
  const list = await listDashboards();
  return list.find(item => item.id === currentDashboardId) || list[0] || null;
}

/**
 * 打开仪表盘页签。
 *
 * 仪表盘使用固定实例 id，重复点击只激活已有页签；首次打开后立即执行
 * 全部卡片查询，并把结果推给 React 面板。
 */
async function openDashboard() {
  const existing = contextOf(DASHBOARD_INSTANCE_ID).kind === "dashboard";
  remember(DASHBOARD_INSTANCE_ID, {
    kind: "dashboard",
    tabTitle: dashboardTitle(),
  });
  if (existing) {
    // 已打开的仪表盘直接刷新并激活，避免先清空再加载造成闪烁。
    await refreshDashboard({ activate: true });
  } else {
    // 首次打开先建立页签，面板挂载后的 ready 会触发首次查询。
    emit({
      type: "dashboardData",
      instanceId: DASHBOARD_INSTANCE_ID,
      tabKind: "dashboard",
      tabTitle: dashboardTitle(),
      activate: true,
      remount: true,
      data: { dashboard: null, results: {} },
    });
  }
  console.info("[panel-bridge] open dashboard tab", existing ? "activate" : "create");
  showResults("dashboard");
}

/**
 * 打开 MCP 配置页签。
 *
 * 端点与令牌由插件进程写入 novadesk Library，页面从 Library 读取展示。页签
 * 使用固定实例 id，重复点击只刷新状态并激活已有页签；状态在面板 ready
 * 后才拉取，避免首个消息早于订阅者注册。
 */
function showMcpServer() {
  remember(MCP_INSTANCE_ID, {
    kind: "mcp",
    tabTitle: mcpTitle(),
  });
  emit({
    type: "mcpStatus",
    instanceId: MCP_INSTANCE_ID,
    tabKind: "mcp",
    tabTitle: mcpTitle(),
    activate: true,
    remount: true,
    data: null,
  });
  showResults("mcp");
  console.info("[panel-bridge] open mcp config tab", MCP_INSTANCE_ID);
}

/**
 * 拉取 MCP 状态并回发给面板。
 *
 * 令牌在服务端已脱敏，页面只展示掩码；失败时回发 error，避免面板
 * 长时间停留在加载态。
 */
async function loadMcpStatus(instanceId = MCP_INSTANCE_ID) {
  try {
    const status = await api("/mcp/status");
    emit({ type: "mcpStatus", instanceId, data: status });
    console.info("[panel-bridge] mcp status loaded", status?.endpoint, status?.writeMode);
  } catch (error) {
    emit({ type: "error", instanceId, data: { message: `${t("读取 MCP 配置失败：")}${errorText(error)}` } });
  }
}

/**
 * 打开 AI 活动页签。
 *
 * 页签先建立，面板挂载后的 ready 会触发活动拉取；同时把已有快照
 * 一并推给面板，避免首帧空白。
 */
function showAiActivity(payload = {}) {
  remember(AI_ACTIVITY_INSTANCE_ID, {
    kind: "aiActivity",
    tabTitle: aiActivityTitle(),
  });
  emit({
    type: "aiActivityData",
    instanceId: AI_ACTIVITY_INSTANCE_ID,
    tabKind: "aiActivity",
    tabTitle: aiActivityTitle(),
    activate: payload.activate !== false,
    data: activitySnapshot,
  });
  showResults("aiActivity");
  startActivityStream();
  console.info("[panel-bridge] open ai activity tab", activitySnapshot.entries.length);
}

/**
 * 拉取 AI 活动快照并回发给面板。
 *
 * 面板重新挂载或页面刚打开时调用；失败只回发错误，不阻断其他页签。
 */
async function loadAiActivity(instanceId = AI_ACTIVITY_INSTANCE_ID) {
  try {
    const snapshot = await api("/ai-activity");
    activitySnapshot = {
      entries: Array.isArray(snapshot?.entries) ? snapshot.entries : [],
      pending: Array.isArray(snapshot?.pending) ? snapshot.pending : [],
    };
    emit({ type: "aiActivityData", instanceId, data: activitySnapshot });
    console.info("[panel-bridge] ai activity loaded", activitySnapshot.entries.length);
  } catch (error) {
    emit({ type: "error", instanceId, data: { message: `${t("读取 AI 活动失败：")}${errorText(error)}` } });
  }
}

/**
 * 判断活动页签当前是否已经建立。
 *
 * 仅在页签已存在时静默推送，避免每次工具调用都弹出新页签。
 */
function activityTabOpen() {
  return contextOf(AI_ACTIVITY_INSTANCE_ID).kind === "aiActivity";
}

/**
 * 推送最新活动快照。
 *
 * 页签已打开时直接更新列表；页签未打开且出现新的 AI 调用时，按源扩展
 * 的默认行为自动打开一次，让用户能立即看到 agent 的调用。
 */
function pushActivitySnapshot(snapshot) {
  const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
  const pending = Array.isArray(snapshot?.pending) ? snapshot.pending : [];
  const newestId = entries[0]?.id || "";
  // 首帧只是历史回放，不触发自动打开；之后出现新的 id 才视为新调用。
  const hasBaseline = Boolean(activityBaselineId);
  const hasNew = hasBaseline && Boolean(newestId) && newestId !== activityBaselineId;
  activitySnapshot = { entries, pending };
  if (!hasBaseline) { activityBaselineId = newestId; }
  if (activityTabOpen()) {
    emit({ type: "aiActivityData", instanceId: AI_ACTIVITY_INSTANCE_ID, data: activitySnapshot });
  }
  if (hasNew && !activityTabOpen() && !activityAutoOpened) {
    activityAutoOpened = true;
    showAiActivity();
    console.info("[panel-bridge] ai activity auto opened", newestId);
    return;
  }
  activityBaselineId = newestId || activityBaselineId;
}

/**
 * 订阅 daemon 的活动流。
 *
 * 页面只建立一个 SSE 连接；连接失败时退化为手动刷新，不重复重连，
 * 避免 novadesk 页面在后台被反复唤醒。
 */
function startActivityStream() {
  if (activityStreamStarted) { return; }
  activityStreamStarted = true;
  void stream("/ai-activity/stream", {
    onEvent: snapshot => {
      pushActivitySnapshot(snapshot);
    },
  }).catch(error => {
    activityStreamStarted = false;
    console.error("[panel-bridge] ai activity stream failed", error);
    // daemon 可能尚未启动或正在重启；稍后重连，保证页面停留期间仍能收到记录。
    if (activityRetryTimer) { return; }
    activityRetryTimer = setTimeout(() => {
      activityRetryTimer = 0;
      startActivityStream();
    }, 10_000);
  });
}

/** 清空 AI 活动记录，并同步刷新已打开的页签。 */
async function clearAiActivity(instanceId = AI_ACTIVITY_INSTANCE_ID) {
  try {
    await api("/ai-activity", { method: "DELETE" });
    activitySnapshot = { entries: [], pending: [] };
    activityBaselineId = "";
    emit({ type: "aiActivityData", instanceId, data: activitySnapshot });
    notify(t("AI 活动已清空"), "ok");
    console.info("[panel-bridge] ai activity cleared");
  } catch (error) {
    notify(`${t("清空 AI 活动失败：")}${errorText(error)}`, "err");
  }
}

/**
 * 复制 MCP 客户端配置。
 *
 * 完整令牌只在此处进入剪贴板，不回显到页面，避免误截图泄露。
 */
async function copyMcpConfig(instanceId = MCP_INSTANCE_ID) {
  try {
    const config = await api("/mcp/config");
    const ok = await writeClipboard(JSON.stringify(config, null, 2), t("MCP 配置"));
    notify(ok ? t("MCP 配置已复制到剪贴板") : t("已打开手动复制窗口，请按 ⌘C 复制"), ok ? "ok" : "err");
    console.info("[panel-bridge] mcp config copied", ok);
  } catch (error) {
    notify(`${t("复制 MCP 配置失败：")}${errorText(error)}`, "err");
  }
}

/**
 * 更新 MCP 访问策略。
 *
 * 只读、允许写入与允许 DDL 三项共同决定工具侧判定；写入后重新拉取
 * 状态，保证页面显示与服务端一致。
 */
async function updateMcpPolicy(instanceId, patch) {
  try {
    await api("/settings", { method: "PUT", body: patch });
    await loadMcpStatus(instanceId);
    notify(t("MCP 访问策略已更新"), "ok");
    console.info("[panel-bridge] mcp policy updated", JSON.stringify(patch));
  } catch (error) {
    notify(`${t("更新 MCP 策略失败：")}${errorText(error)}`, "err");
  }
}

/**
 * 执行仪表盘中的全部卡片查询并回发结果。
 *
 * 单个卡片失败只写入该卡片的 error，不影响其他卡片；仪表盘不存在时
 * 自动创建默认仪表盘，保证首次打开可用。
 */
async function refreshDashboard(options = {}) {
  try {
    let dashboard = await currentDashboard();
    if (!dashboard) {
      const created = await api("/dashboards", {
        method: "POST",
        body: { name: dashboardTitle() },
      });
      dashboard = created?.dashboard || null;
      if (dashboard) { currentDashboardId = dashboard.id; }
    }
    if (!dashboard) {
      emit({
        type: "dashboardData",
        instanceId: DASHBOARD_INSTANCE_ID,
        data: { dashboard: null, results: {} },
      });
      return;
    }

    const results = {};
    for (const widget of dashboard.widgets || []) {
      const maxRows = widget.kind === "table" ? TABLE_ROW_CAP : CHART_MAX_ROWS;
      try {
        const response = await api("/query", {
          method: "POST",
          body: { connectionId: widget.connectionId, sql: widget.sql, maxRows },
        });
        results[widget.id] = {
          columns: response.result?.columns || [],
          rows: response.result?.rows || [],
        };
      } catch (error) {
        console.error("[panel-bridge] dashboard widget failed", widget.id, error);
        results[widget.id] = { columns: [], rows: [], error: errorText(error) };
      }
    }

    emit({
      type: "dashboardData",
      instanceId: DASHBOARD_INSTANCE_ID,
      tabKind: "dashboard",
      tabTitle: dashboardTitle(),
      activate: options.activate === true,
      data: { dashboard, results },
    });
    console.info("[panel-bridge] refresh dashboard", dashboard.id, Object.keys(results).length);
  } catch (error) {
    console.error("[panel-bridge] refresh dashboard failed", error);
    notify(`${t("读取仪表盘失败：")}${errorText(error)}`, "err");
  }
}

/** 删除仪表盘中的一张卡片并立即刷新。 */
async function removeDashboardWidget(message) {
  const widgetId = message.widgetId || message.data?.widgetId;
  try {
    const dashboard = await currentDashboard();
    if (dashboard && widgetId) {
      await api(`/dashboards/${encodeURIComponent(dashboard.id)}/widgets/${encodeURIComponent(widgetId)}`, {
        method: "DELETE",
      });
      console.info("[panel-bridge] remove dashboard widget", dashboard.id, widgetId);
    }
    await refreshDashboard();
  } catch (error) {
    console.error("[panel-bridge] remove dashboard widget failed", error);
    notify(`${t("删除卡片失败：")}${errorText(error)}`, "err");
  }
}

/**
 * 解析页签可添加的查询来源。
 *
 * 图表页签使用图表上下文与最新配置；数据网格使用查询上下文。缺少 SQL
 * 或连接时返回空对象，由调用方提示用户。
 */
function dashboardSource(instanceId) {
  const context = contextOf(instanceId);
  if (context.kind === "chart") {
    const config = chartConfigs.get(instanceId);
    return {
      connectionId: context.connectionId,
      sql: context.querySql,
      tableName: context.tableName,
      chartConfig: config || null,
    };
  }
  return {
    connectionId: context.connectionId,
    sql: context.querySql,
    tableName: context.tableName,
    chartConfig: null,
  };
}

/** 关闭桥接层自建的弹层，交给旧页面统一的关闭逻辑。 */
function closeBridgeModal() {
  const scrim = document.getElementById("modalScrim");
  const modal = document.getElementById("modal");
  if (scrim) { scrim.hidden = true; }
  if (modal) { modal.innerHTML = ""; }
}

/** 把卡片写入指定仪表盘，成功后打开仪表盘页签。 */
async function appendDashboardWidget(dashboardId, source) {
  const config = source.chartConfig;
  const body = {
    title: source.tableName || (config ? t("Chart") : t("Query")),
    connectionId: source.connectionId,
    sql: source.sql,
    kind: config?.kind || "table",
    x: config?.x,
    y: config?.y,
  };
  const response = await api(`/dashboards/${encodeURIComponent(dashboardId)}/widgets`, {
    method: "POST",
    body,
  });
  currentDashboardId = dashboardId;
  closeBridgeModal();
  notify(t("Added to dashboard"), "ok");
  console.info("[panel-bridge] add dashboard widget", dashboardId, body.title);
  if (response?.dashboard?.id) { currentDashboardId = response.dashboard.id; }
  await openDashboard();
}

/** 弹层右上角的关闭图标，避免依赖旧页面的图标函数。 */
const CLOSE_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg>';

/**
 * 把当前页签的查询添加到仪表盘。
 *
 * 先让用户选择已有仪表盘或新建；新建时在同一弹层内输入名称，避免使用
 * 浏览器原生输入框打断页面交互。
 */
async function addToDashboard(message) {
  const source = dashboardSource(message.instanceId);
  if (!source.sql || !source.connectionId) {
    notify(t("Nothing to add to a dashboard from this tab."), "err");
    return;
  }

  let dashboards = [];
  try {
    dashboards = await listDashboards();
  } catch (error) {
    notify(`${t("读取仪表盘失败：")}${errorText(error)}`, "err");
    return;
  }

  const scrim = document.getElementById("modalScrim");
  const modal = document.getElementById("modal");
  if (!scrim || !modal) {
    notify(t("Modal is unavailable"), "err");
    return;
  }

  /** 渲染仪表盘选择列表。 */
  const renderChoices = () => {
    modal.innerHTML = `
      <div class="modal-head">${escapeHtml(t("Add to Dashboard"))}
        <button class="ibtn" type="button" data-close title="${t("关闭")}">${CLOSE_ICON}</button>
      </div>
      <div class="modal-body">
        <p class="modal-note">${escapeHtml(t("Choose an existing dashboard or create a new one."))}</p>
        <div class="dash-pick-list">
          ${dashboards.map(item => `
            <button class="btn ghost dash-pick" type="button" data-dashboard="${escapeHtml(item.id)}">
              <span>${escapeHtml(item.name)}</span>
              <span class="dash-pick-count">${(item.widgets || []).length}</span>
            </button>`).join("")}
          <button class="btn ghost dash-pick" type="button" data-new="1">
            <span>${escapeHtml(t("New Dashboard…"))}</span>
          </button>
        </div>
      </div>`;
    modal.querySelectorAll("[data-dashboard]").forEach(button => {
      button.addEventListener("click", () => {
        void appendDashboardWidget(button.dataset.dashboard, source).catch(error => {
          console.error("[panel-bridge] add dashboard widget failed", error);
          notify(`${t("添加失败：")}${errorText(error)}`, "err");
        });
      });
    });
    modal.querySelector("[data-new]")?.addEventListener("click", renderCreateForm);
  };

  /** 渲染新建仪表盘表单。 */
  const renderCreateForm = () => {
    modal.innerHTML = `
      <div class="modal-head">${escapeHtml(t("New Dashboard"))}
        <button class="ibtn" type="button" data-close title="${t("关闭")}">${CLOSE_ICON}</button>
      </div>
      <div class="modal-body">
        <label class="prompt-field">
          <span class="field-label">${escapeHtml(t("Name"))}</span>
          <input class="text-input" id="dashboardName" type="text" value="${escapeHtml(dashboardTitle())}" autocomplete="off" spellcheck="false">
        </label>
      </div>
      <div class="modal-foot">
        <button class="btn ghost" type="button" data-back>${escapeHtml(t("Back"))}</button>
        <button class="btn primary" type="button" id="dashboardCreate">${escapeHtml(t("Create and Add"))}</button>
      </div>`;
    const input = modal.querySelector("#dashboardName");
    const confirm = modal.querySelector("#dashboardCreate");
    modal.querySelector("[data-back]")?.addEventListener("click", renderChoices);
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      confirm.disabled = true;
      try {
        const created = await api("/dashboards", { method: "POST", body: { name } });
        const dashboard = created?.dashboard;
        if (!dashboard) { throw new Error(t("服务端没有返回仪表盘")); }
        await appendDashboardWidget(dashboard.id, source);
      } catch (error) {
        confirm.disabled = false;
        console.error("[panel-bridge] create dashboard failed", error);
        notify(`${t("新建仪表盘失败：")}${errorText(error)}`, "err");
      }
    };
    confirm.addEventListener("click", () => { void submit(); });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        void submit();
      }
    });
    setTimeout(() => { input.focus(); input.select(); }, 0);
  };

  renderChoices();
  scrim.hidden = false;
}

/**
 * 清空全部结果页签与上下文。
 *
 * 清空结果时需要同时通知 React 关闭页签，否则旧结果已从页面状态移除，
 * 结果区仍会保留一个可交互的旧页签。
 */
function clearResults() {
  for (const instanceId of [...contexts.keys()]) {
    const kind = contextOf(instanceId).kind;
    // 清空结果只关闭结果页签，结构页签由用户自行管理。
    if (kind === "dataGrid" || kind === "execResult") {
      emit({ type: "closePanelTab", instanceId });
    }
  }
  for (const [instanceId, context] of [...contexts.entries()]) {
    if (context.kind === "dataGrid" || context.kind === "execResult") {
      contexts.delete(instanceId);
    }
  }
  lastResultMessage = null;
}

/**
 * 在剪贴板不可用时打开手动复制弹窗。
 *
 * novadesk 页面运行在 sandbox iframe 中，未授予 clipboard-write 权限时
 * 异步剪贴板与 execCommand 都会失败；此时把内容放进只读文本域并自动
 * 全选，由用户按系统复制快捷键完成复制。
 */
function showManualCopy(text, label = t("MCP 配置")) {
  const scrim = document.createElement("div");
  scrim.className = "modal-scrim manual-copy-scrim";
  scrim.innerHTML = `
    <div class="modal manual-copy-modal" role="dialog" aria-modal="true">
      <div class="modal-head">${t("手动复制")} ${escapeHtml(label)}
        <button class="ibtn" type="button" data-close title="${t("关闭")}">×</button>
      </div>
      <div class="modal-body">
        <p class="modal-note">${t("当前页面受浏览器沙箱限制，无法直接写入剪贴板。内容已全选，请按")} <b>⌘C</b>${t("（Windows 为")} <b>Ctrl+C</b>${t("）复制。")}</p>
        <textarea class="manual-copy-text" readonly spellcheck="false"></textarea>
      </div>
      <div class="modal-foot">
        <button class="btn ghost" type="button" data-close>${t("关闭")}</button>
      </div>
    </div>`;
  const textarea = scrim.querySelector(".manual-copy-text");
  textarea.value = text;
  /** 关闭弹窗并移除全局按键监听。 */
  const close = () => {
    scrim.remove();
    document.removeEventListener("keydown", onKeydown, true);
  };
  /** 弹窗内按 Escape 关闭，避免遮罩长期挡住页面。 */
  function onKeydown(event) {
    if (event.key === "Escape") { close(); }
  }
  scrim.addEventListener("click", event => {
    // 与页面其余弹窗保持一致：只允许显式关闭，点击遮罩不关闭。
    if (event.target.closest("[data-close]")) { close(); }
  });
  document.addEventListener("keydown", onKeydown, true);
  document.body.appendChild(scrim);
  textarea.focus();
  textarea.select();
  console.info("[panel-bridge] manual copy dialog opened", label, text.length);
}

/**
 * 把文本写入剪贴板，优先使用异步 API，失败时回退到隐藏文本域。
 *
 * 两条路径都失败时打开手动复制弹窗，保证沙箱环境下仍能取到配置。
 */
async function writeClipboard(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.info("[panel-bridge] async clipboard unavailable", errorText(error));
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.opacity = "0";
    textarea.setAttribute("readonly", "");
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    textarea.remove();
    if (!ok) {
      showManualCopy(text, label);
    }
    return ok;
  }
}

/**
 * 保存图表或 ER 图的 PNG。
 *
 * 页面运行在受限 iframe 中，`<a download>` 会被静默丢弃，无法判断文件
 * 是否真正生成；因此改由 daemon 写入下载目录，并返回真实路径。
 */
async function saveImageFile(filename, dataUrl) {
  if (!dataUrl) {
    notify(t("Nothing to export"), "err");
    return;
  }
  try {
    const response = await api("/export/results", {
      method: "POST",
      body: {
        filename: filename || "diagram.png",
        base64: dataUrl,
      },
    });
    const file = response?.export || {};
    console.info("[panel-bridge] image exported", file.path, file.bytes);
    notify(t("Exported {0} to {1}", file.filename || filename || t("image"), file.directory || t("Downloads")), "ok");
  } catch (error) {
    console.error("[panel-bridge] image export failed", errorText(error));
    notify(t("Image export failed: {0}", errorText(error)), "err");
  }
}

/**
 * 由本机 daemon 把 PNG 写入系统剪贴板。
 *
 * 受限 iframe 无法使用异步剪贴板；这里把 canvas 的 PNG data URL 发给
 * daemon，由其调用 macOS 系统命令完成复制，并把真实结果回传页面。
 */
async function copyImageToClipboard(filename, dataUrl) {
  if (!dataUrl) {
    notify(t("The image is empty and cannot be exported"), "err");
    return false;
  }
  try {
    const response = await api("/export/results", {
      method: "POST",
      body: {
        clipboard: true,
        filename: filename || "diagram.png",
        base64: dataUrl,
      },
    });
    console.info("[panel-bridge] image copied to system clipboard", response?.export?.bytes);
    return true;
  } catch (error) {
    console.error("[panel-bridge] image clipboard copy failed", errorText(error));
    notify(t("Copy failed. Check clipboard permissions."), "err");
    return false;
  }
}

/** 读取结果行；React 导出时直接携带当前结果。 */
function rowsForExport(message, context) {
  const payload = message.data || {};
  if (Array.isArray(payload.rows) && Array.isArray(payload.columns)) {
    return { columns: payload.columns, rows: payload.rows };
  }
  const result = context.lastResult || { columns: [], rows: [] };
  return {
    columns: result.columns.map(column => column.name),
    rows: result.rows || [],
  };
}

/**
 * 合并分页结果列与首屏列元数据。
 *
 * 分页接口重新执行 SELECT，列头由驱动生成，不含注释、主键等目录信息；
 * 按列名把上下文中的元数据合并回来，列顺序仍以分页结果为准。驱动对
 * 分页结果只能给出 VAR_STRING 一类通用类型，因此类型等目录信息以首屏
 * 元数据为准，避免翻页后表头类型退化。
 */
function mergeColumnMeta(columns, knownColumns) {
  const resultColumns = Array.isArray(columns) ? columns : [];
  const known = new Map(
    (Array.isArray(knownColumns) ? knownColumns : [])
      .filter(column => column && column.name)
      .map(column => [column.name, column]),
  );
  return resultColumns.map(column => {
    const meta = known.get(column.name);
    if (!meta) { return column; }
    return {
      ...column,
      ...meta,
      name: column.name,
      comment: column.comment || meta.comment,
    };
  });
}

/** 读取一页数据并回发 pageData。 */
async function fetchPage(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  if (!context.tableName) {
    emit({ type: "error", instanceId, data: { message: t("The current results have no table name to page") } });
    return;
  }
  const data = message.data || {};
  const pageSize = context.pageSize || DEFAULT_PAGE_SIZE;
  try {
    const response = await api("/grid/page", {
      method: "POST",
      body: {
        connectionId: context.connectionId,
        table: context.tableName,
        schema: context.schemaName,
        page: data.page || 0,
        pageSize,
        sortStates: data.sortStates || [],
        whereFilter: data.whereFilter,
        columnFilters: data.columnFilters || [],
        columns: context.columns || [],
      },
    });
    // /grid/page 的列头由驱动重新生成，注释等元数据会丢失；按列名
    // 合并首屏上下文中的列信息，保证翻页后表头提示保持一致。
    const resultColumns = mergeColumnMeta(response.result?.columns, context.columns);
    const result = response.result ? { ...response.result, columns: resultColumns } : response.result;
    remember(instanceId, { hasMore: response.hasMore, columns: resultColumns });
    emit({
      type: "pageData",
      instanceId,
      data: result,
      page: response.page,
      hasMore: response.hasMore,
      pageSize,
      sortStates: data.sortStates || [],
      querySql: response.querySql,
    });
  } catch (error) {
    emit({ type: "error", instanceId, data: { message: errorText(error) } });
  }
}

/**
 * 读取任意 SQL 的一页数据并回发 pageData。
 *
 * 仅用于 daemon 确认可安全改写的服务端分页结果；复杂 SQL 不会进入此路径，
 * 避免注入 OFFSET 后改变原有语义。
 */
async function fetchQueryPage(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  if (!context.querySql || !context.serverPaged) {
    emit({ type: "error", instanceId, data: { message: t("The current result does not support server-side pagination") } });
    return;
  }
  const data = message.data || {};
  const pageSize = context.pageSize || DEFAULT_PAGE_SIZE;
  try {
    const response = await api("/query", {
      method: "POST",
      body: {
        connectionId: context.connectionId,
        sql: context.querySql,
        maxRows: pageSize,
        page: data.page || 0,
        pageSize,
        sortStates: data.sortStates || [],
        whereFilter: data.whereFilter,
        columnFilters: data.columnFilters || [],
        columns: (context.columns || []).map(column => ({ name: column.name })),
      },
    });
    const result = response.result;
    const resultColumns = mergeColumnMeta(result?.columns, context.columns);
    const pageResult = result ? { ...result, columns: resultColumns } : result;
    const hasMore = Boolean(result?.pagination?.applied && result.pagination?.hasMore);
    remember(instanceId, { hasMore, columns: resultColumns });
    emit({
      type: "pageData",
      instanceId,
      data: pageResult,
      page: data.page || 0,
      hasMore,
      pageSize,
      sortStates: data.sortStates || [],
      querySql: context.querySql,
    });
    console.info("[panel-bridge] query page loaded", instanceId, data.page || 0, hasMore);
  } catch (error) {
    emit({ type: "error", instanceId, data: { message: errorText(error) } });
  }
}

/** 统计筛选后的总行数并回发 totalRowsCount。 */
async function countRows(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  const data = message.data || {};
  try {
    if (!context.tableName && context.serverPaged && context.querySql) {
      const response = await api("/query/count", {
        method: "POST",
        body: {
          connectionId: context.connectionId,
          sql: context.querySql,
          whereFilter: data.whereFilter,
          columnFilters: data.columnFilters || [],
          columns: context.columns || [],
        },
      });
      if (!response.available) {
        console.info("[panel-bridge] query count unavailable", instanceId, response.reason || "unknown");
        return;
      }
      emit({
        type: "totalRowsCount",
        instanceId,
        data: { totalRows: response.totalRows },
        querySql: response.querySql,
      });
      return;
    }
    if (!context.tableName) { return; }
    const response = await api("/grid/count", {
      method: "POST",
      body: {
        connectionId: context.connectionId,
        table: context.tableName,
        schema: context.schemaName,
        whereFilter: data.whereFilter,
        columnFilters: data.columnFilters || [],
        columns: context.columns || [],
      },
    });
    emit({
      type: "totalRowsCount",
      instanceId,
      data: { totalRows: response.totalRows },
      querySql: response.querySql,
    });
  } catch (error) {
    emit({ type: "error", instanceId, data: { message: errorText(error) } });
  }
}

/** 预览网格变更 SQL。 */
async function previewSql(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  try {
    const response = await api("/grid/preview", {
      method: "POST",
      body: {
        connectionId: context.connectionId,
        table: context.tableName,
        schema: context.schemaName,
        querySql: context.querySql,
        columns: context.columns || [],
        rows: message.data?.rows || [],
      },
    });
    emit({ type: "previewSQLResult", instanceId, data: response });
  } catch (error) {
    emit({ type: "previewSQLError", instanceId, data: { message: errorText(error) }, querySql: context.querySql });
  }
}

/** 应用网格变更并刷新当前页。 */
async function saveChanges(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  try {
    await api("/grid/apply", {
      method: "POST",
      body: {
        connectionId: context.connectionId,
        table: context.tableName,
        schema: context.schemaName,
        querySql: context.querySql,
        columns: context.columns || [],
        rows: message.data?.rows || [],
      },
    });
    if (String(context.driverType || "").toLowerCase() === "redis" && context.tableName) {
      // Redis 的网格目标是键分组或编码键名，不能用通用 SELECT 分页回读。
      // 直接重新读取当前页，避免依赖 React 是否把 reload 消息回发到桥接层。
      await fetchPage({ instanceId, data: { page: 0 } });
      console.info("[panel-bridge] redis grid saved, reloading native rows", instanceId, context.tableName);
    } else if (context.tableName) {
      await fetchPage({ instanceId, data: { page: 0 } });
    } else if (context.serverPaged && context.querySql) {
      await fetchQueryPage({ instanceId, data: { page: 0 } });
    } else if (context.querySql) {
      const response = await api("/query", {
        method: "POST",
        body: { connectionId: context.connectionId, sql: context.querySql, maxRows: context.pageSize },
      });
      remember(instanceId, { columns: response.result?.columns || [] });
      cacheResult(resultMessage(instanceId, response.result, contextOf(instanceId)));
    }
  } catch (error) {
    emit({ type: "error", instanceId, data: { message: errorText(error) }, querySql: context.querySql });
  }
}

/** 复制整表或当前筛选结果。 */
async function copyTableData(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  if (!context.tableName) {
    emit({ type: "copyResult", instanceId, success: false, message: t("当前结果没有可复制的表名") });
    return;
  }
  const data = message.data || {};
  try {
    const response = await api("/grid/copy", {
      method: "POST",
      body: {
        connectionId: context.connectionId,
        table: context.tableName,
        schema: context.schemaName,
        format: data.format,
        includeHeader: data.includeHeader,
        sortStates: data.sortStates || [],
        whereFilter: data.whereFilter,
        columnFilters: data.columnFilters || [],
        columns: context.columns || [],
      },
    });
    const ok = await writeClipboard(response.text);
    emit({
      type: "copyResult",
      instanceId,
      success: ok,
      message: ok ? `Copied ${response.rowCount.toLocaleString()} rows` : "Copy failed",
    });
  } catch (error) {
    emit({ type: "copyResult", instanceId, success: false, message: errorText(error) });
  }
}

/** 导出当前结果；由 daemon 写入本机下载目录并返回真实路径。 */
async function exportResults(message) {
  const instanceId = message.instanceId;
  const context = contextOf(instanceId);
  const { columns, rows } = rowsForExport(message, context);
  const format = message.data?.format || "csv";
  try {
    const response = await api("/export/results", {
      method: "POST",
      body: {
        format,
        columns,
        rows,
        tableName: context.tableName || message.data?.tableName || undefined,
      },
    });
    const file = response?.export || {};
    console.info("[panel-bridge] query result exported", file.path, file.bytes);
    emit({
      type: "copyResult",
      instanceId,
      success: true,
      message: t("Exported {0} to {1}", file.filename || t("query result"), file.directory || t("Downloads")),
    });
  } catch (error) {
    console.error("[panel-bridge] query result export failed", errorText(error));
    emit({ type: "copyResult", instanceId, success: false, message: errorText(error) });
  }
}

/** 处理 React 发来的消息。 */
async function post(message) {
  if (!message || typeof message !== "object") { return; }
  switch (message.type) {
    case "ready": {
      // 面板实例重新挂载时优先回放自己的结果；旧外壳的全局 ready 则
      // 回放最近一次结果，保证首次挂载也能拿到数据。
      const context = message.instanceId ? contextOf(message.instanceId) : null;
      if (message.instanceId && context?.kind === "structureView") {
        // 结构页签每次挂载都重新读取，避免展示过期结构。
        await loadStructure(message.instanceId, { activate: false });
      } else if (message.instanceId && context?.kind === "chart") {
        // 图表页签重新挂载时重放最近一次结果，不重复触发重挂载。
        emit(chartMessage(message.instanceId, context, { activate: false }));
      } else if (message.instanceId && context?.kind === "dashboard") {
        // 仪表盘重新挂载后重新执行全部卡片，展示最新数据。
        await refreshDashboard();
      } else if (message.instanceId && context?.kind === "erDiagram") {
        // ER 图每次挂载或重试都重新扫描，避免展示过期结构。
        await loadErDiagram(message.instanceId);
      } else if (message.instanceId && context?.kind === "mcp") {
        // MCP 配置页签每次挂载都重新读取，保证端点与策略为最新值。
        await loadMcpStatus(message.instanceId);
      } else if (message.instanceId && context?.kind === "aiActivity") {
        // AI 活动页签每次挂载都重新读取，保证面板拿到最新调用记录。
        await loadAiActivity(message.instanceId);
      } else if (message.instanceId && context?.lastMessage) {
        emit(context.lastMessage);
      } else if (message.instanceId && context?.lastResult) {
        emit(resultMessage(message.instanceId, context.lastResult, context, { activate: true }));
      } else if (lastResultMessage) {
        emit(lastResultMessage);
      }
      return;
    }
    case "fetchPage":
      if (contextOf(message.instanceId).serverPaged) {
        await fetchQueryPage(message);
      } else {
        await fetchPage(message);
      }
      return;
    case "countRows":
      await countRows(message);
      return;
    case "previewSQL":
      await previewSql(message);
      return;
    case "saveChanges":
      await saveChanges(message);
      return;
    case "copyTableData":
      await copyTableData(message);
      return;
    case "exportQueryResults":
      await exportResults(message);
      return;
    case "reload": {
      const context = contextOf(message.instanceId);
      if (context.tableName) {
        await fetchPage({ ...message, data: { page: 0 } });
      } else if (context.serverPaged && context.querySql) {
        await fetchQueryPage({ ...message, data: { page: 0 } });
      } else if (context.querySql) {
        const response = await api("/query", {
          method: "POST",
          body: { connectionId: context.connectionId, sql: context.querySql, maxRows: context.pageSize },
        });
        remember(message.instanceId, { columns: response.result?.columns || [] });
        cacheResult(resultMessage(message.instanceId, response.result, contextOf(message.instanceId)));
      }
      return;
    }
    case "getDDL": {
      const context = contextOf(message.instanceId);
      if (!context.tableName) {
        emit({ type: "ddlData", instanceId: message.instanceId, data: { ddl: "" } });
        return;
      }
      try {
        const query = new URLSearchParams({ table: context.tableName });
        if (context.schemaName) { query.set("schema", context.schemaName); }
        const response = await api(`/connections/${encodeURIComponent(context.connectionId)}/tables/ddl?${query}`);
        emit({ type: "ddlData", instanceId: message.instanceId, data: { ddl: response.ddl } });
      } catch (error) {
        emit({ type: "error", instanceId: message.instanceId, data: { message: errorText(error) } });
      }
      return;
    }
    case "getDriverType": {
      const context = contextOf(message.instanceId);
      emit({
        type: "driverType",
        instanceId: message.instanceId,
        data: { type: context.driverType || "mysql" },
      });
      return;
    }
    case "getTableList": {
      const context = contextOf(message.instanceId);
      if (!context.connectionId) { return; }
      try {
        const query = new URLSearchParams();
        const schemaName = message.data?.schemaName || context.schemaName;
        if (schemaName) { query.set("schema", schemaName); }
        const response = await api(`/connections/${encodeURIComponent(context.connectionId)}/tables?${query}`);
        emit({
          type: "tableList",
          instanceId: message.instanceId,
          data: { tables: response.tables || [] },
        });
      } catch (error) {
        emit({
          type: "error",
          instanceId: message.instanceId,
          data: { message: `${t("读取表列表失败：")}${errorText(error)}` },
        });
      }
      return;
    }
    case "executeDDL":
      await executeDdl(message);
      return;
    case "visualizeResult":
      visualizeResult(message);
      return;
    case "chartState":
      rememberChartConfig(message);
      return;
    case "addToDashboard":
      await addToDashboard(message);
      return;
    case "dashboardRefresh":
      await refreshDashboard();
      return;
    case "dashboardRemoveWidget":
      await removeDashboardWidget(message);
      return;
    case "saveImage":
      await saveImageFile(message.data?.fileName, message.data?.base64);
      return;
    case "copyImage":
      emit({
        type: "copyImageResult",
        instanceId: message.instanceId,
        success: await copyImageToClipboard(message.data?.fileName, message.data?.base64),
      });
      return;
    case "mcpGetStatus":
      await loadMcpStatus(message.instanceId);
      return;
    case "mcpCopyEndpoint": {
      const endpoint = message.data?.endpoint || "";
      const ok = await writeClipboard(endpoint, t("MCP 端点"));
      notify(ok ? t("MCP 端点已复制") : t("已打开手动复制窗口，请按 ⌘C 复制"), ok ? "ok" : "err");
      return;
    }
    case "mcpCopyConfig":
      await copyMcpConfig(message.instanceId);
      return;
    case "mcpToggleReadOnly":
      await updateMcpPolicy(message.instanceId, { readOnly: Boolean(message.data?.readOnly) });
      return;
    case "mcpToggleWrite":
      // 开启写权限必须同时退出只读模式，否则服务端仍按只读拦截。
      await updateMcpPolicy(message.instanceId, {
        readOnly: message.data?.readOnly === undefined ? false : Boolean(message.data.readOnly),
        allowWrite: Boolean(message.data?.allowWrite),
      });
      return;
    case "mcpToggleDdl":
      // 开启 DDL 时同样退出只读模式，保证开关立即生效。
      await updateMcpPolicy(message.instanceId, {
        readOnly: message.data?.readOnly === undefined ? false : Boolean(message.data.readOnly),
        allowDdl: Boolean(message.data?.allowDdl),
      });
      return;
    case "clearAiActivity":
      await clearAiActivity(message.instanceId || AI_ACTIVITY_INSTANCE_ID);
      return;
    case "openAiResultTab": {
      // 当前 MCP 调用不保留独立结果页签，只提示用户记录中可查看 SQL。
      const entry = activitySnapshot.entries.find(item => item.id === message.activityId);
      notify(entry?.sql ? `${t("该调用没有独立结果页签，SQL 见活动记录")}` : t("该调用没有独立结果页签"), "ok");
      return;
    }
    case "aiActivityResult":
      // novadesk 版写权限为开关式，没有逐次确认流程，这里仅记录忽略。
      console.info("[panel-bridge] ai activity action ignored", JSON.stringify(message.data || {}));
      return;
    case "closePanelTab":
      contexts.delete(message.instanceId);
      chartConfigs.delete(message.instanceId);
      if (lastResultMessage?.instanceId === message.instanceId) {
        lastResultMessage = null;
      }
      return;
    case "panelActiveTabChanged":
      return;
    default:
      return;
  }
}

/**
 * 安装全局桥接对象。
 *
 * 旧页面只依赖该对象派发结果，不直接操作 React 根节点，因此历史与日志
 * 页签仍可完全复用旧渲染逻辑。
 */
function install() {
  setLocale(localeFromHash());
  window.__SQLENS_PANEL__ = {
    postMessage: message => { void post(message); },
    post: message => { void post(message); },
    getState: instanceId => {
      const key = instanceId ? `sqlens.reactPanel.${instanceId}` : "sqlens.reactPanel.global";
      try {
        return JSON.parse(sessionStorage.getItem(key) || "null");
      } catch {
        return undefined;
      }
    },
    setState: (state, instanceId) => {
      const key = instanceId ? `sqlens.reactPanel.${instanceId}` : "sqlens.reactPanel.global";
      try {
        sessionStorage.setItem(key, JSON.stringify(state));
      } catch {
        /* 存储不可用时忽略 */
      }
    },
    subscribe: handler => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    emit,
    showQueryResult,
    showExecutionResult,
    showQueryPlan,
    showTableStructure,
    showErDiagram,
    openDashboard,
    showMcpServer,
    showAiActivity,
    startActivityStream,
    clear: clearResults,
    clearResults,
  };
}

install();

export {
  showQueryResult,
  showExecutionResult,
  showQueryPlan,
  showTableStructure,
  showErDiagram,
  openDashboard,
  showMcpServer,
  showAiActivity,
  startActivityStream,
  clearResults,
  emit,
};
