/**
 * Sqlens 页面主逻辑。
 *
 * 三栏结构：左侧自上而下分为连接、收藏 SQL 与 Schema 三块，右侧 SQL 编辑器与结果控制台。页面只通过
 * 带令牌的 /api 访问本机 daemon，数据库凭据不会进入浏览器。
 */

import { api, onUnauthorized, setToken, stream, UnauthorizedError } from "./api.js";
import { applyTheme, listenTheme, readInitialTheme } from "./theme.js";
import { localeFromHash, setLocale, t } from "./locale.js";
import { createEditor } from "./editor.js";
import { initAssistant } from "./assistant.js";
import {
  clearResults as clearReactResults,
  openDashboard as openReactDashboard,
  showExecutionResult as showReactExecutionResult,
  showErDiagram as showReactErDiagram,
  showQueryPlan as showReactQueryPlan,
  showQueryResult as showReactQueryResult,
  showMcpServer as showReactMcpServer,
  showAiActivity as showReactAiActivity,
  startActivityStream as startReactActivityStream,
  showTableStructure as showReactTableStructure,
} from "./panel-bridge.js";

const $ = id => document.getElementById(id);

/**
 * 页面 DOM 引用。
 *
 * React 工作台先挂载外壳，旧逻辑随后启动，因此不能在模块加载时缓存节点。
 * 这里使用惰性读取，既保留原有的 dom.xxx 调用方式，也避免启动顺序导致空引用。
 */
const dom = new Proxy({}, {
  get(_target, key) {
    if (typeof key !== "string") { return undefined; }
    return $(key);
  },
});

/* ── 图标与基础工具 ───────────────────────────────────────── */

const PATHS = {
  caret: '<path d="M7 5l6 5-6 5"/>',
  chevron: '<path d="M5 7.5L10 12l5-4.5"/>',
  chevronRight: '<path d="M7.5 5.5L12 10l-4.5 4.5"/>',
  chevronDown: '<path d="M5.5 7.5L10 12l4.5-4.5"/>',
  database: '<ellipse cx="10" cy="5.5" rx="5.6" ry="2.4"/><path d="M4.4 5.5v4.4c0 1.3 2.5 2.4 5.6 2.4s5.6-1.1 5.6-2.4V5.5"/><path d="M4.4 9.9v4.3c0 1.3 2.5 2.4 5.6 2.4 1 0 2-.1 2.8-.4"/>',
  table: '<rect x="3.2" y="4" width="13.6" height="12" rx="1.6"/><path d="M3.2 8h13.6M7.6 8v8"/>',
  column: '<path d="M4 5.5h12M4 10h12M4 14.5h12"/>',
  eye: '<path d="M2.6 10S5.4 5.6 10 5.6 17.4 10 17.4 10 14.6 14.4 10 14.4 2.6 10 2.6 10z"/><circle cx="10" cy="10" r="2.2"/>',
  plus: '<path d="M10 4.5v11M4.5 10h11"/>',
  refresh: '<path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16 4.5V9h-4.5"/>',
  plug: '<path d="M6.5 3.5v4M13.5 3.5v4"/><path d="M4.5 7.5h11v1.8a5.5 5.5 0 0 1-11 0z"/><path d="M10 14.8v2"/>',
  unplug: '<path d="M7 4v3.5M13 4v3.5"/><path d="M5 7.5h10v1.6a5 5 0 0 1-10 0z"/><path d="M10 14v2"/><path d="M3.5 3.5l13 13"/>',
  trash: '<path d="M4.5 6h11M8 6V4.6h4V6M6.2 6l.7 9.2h6.2L13.8 6"/>',
  edit: '<path d="M12.4 3.9l3.7 3.7-8.3 8.3-4.2.5.5-4.2z"/>',
  insert: '<path d="M7.5 5.5L4 9l3.5 3.5M12.5 5.5L16 9l-3.5 3.5"/><path d="M10 3.5v11"/>',
  play: '<path d="M6.4 4.6a1 1 0 0 1 1.5-.87l7 5.4a1 1 0 0 1 0 1.74l-7 5.4a1 1 0 0 1-1.5-.87V4.6z"/>',
  copy: '<rect x="7" y="7" width="8.4" height="9" rx="1.6"/><path d="M12.4 7V5.6A1.6 1.6 0 0 0 10.8 4H5.6A1.6 1.6 0 0 0 4 5.6v7.2a1.6 1.6 0 0 0 1.6 1.6H7"/>',
  close: '<path d="M5 5l10 10M15 5L5 15"/>',
  search: '<circle cx="9" cy="9" r="5.2"/><path d="M13 13l3.2 3.2"/>',
  settings: '<path d="M16.27 8.7l1.66.24v2.12l-1.66.24-1.32 3.19 1.01 1.34-1.51 1.51-1.34-1.01-3.19 1.32-.24 1.66H8.94l-.24-1.66-3.19-1.32-1.34 1.01-1.51-1.51 1.01-1.34-1.32-3.19-1.66-.24V8.94l1.66-.24 1.32-3.19-1.01-1.34 1.51-1.51 1.34 1.01 3.19-1.32.24-1.66h2.12l.24 1.66 3.19 1.32 1.34-1.01 1.51 1.51-1.01 1.34z"/><circle cx="10" cy="10" r="2.6"/>',
  empty: '<path d="M4 5.5h12v9H4z"/><path d="M7 9h6M7 11.5h4"/>',
  download: '<path d="M10 3.5v9M6.2 9l3.8 3.8L13.8 9"/><path d="M4 16.5h12"/>',
  filter: '<path d="M3.5 5.5h13l-5 5.5v4.2l-3 1.3v-5.5z"/>',
  columns: '<rect x="3.5" y="4" width="13" height="12" rx="1.4"/><path d="M7.2 4v12M12.8 4v12"/>',
  history: '<path d="M4 10a6 6 0 1 0 1.8-4.3"/><path d="M4 4.5V9h4.5"/><path d="M10 7v3.4l2.4 1.5"/>',
  more: '<circle cx="5" cy="10" r="1.3"/><circle cx="10" cy="10" r="1.3"/><circle cx="15" cy="10" r="1.3"/>',
  file: '<path d="M6 3.5h5.2L14.5 7v9.5H6z"/><path d="M11.2 3.5V7h3.3"/>',
  upload: '<path d="M10 13.5v-9M6.2 8L10 4.2 13.8 8"/><path d="M4 16.5h12"/>',
  folder: '<path d="M3.5 6.2h5l1.5 1.8h6.5v7.3H3.5z"/>',
  link: '<path d="M8.2 11.8l3.6-3.6"/><path d="M6.7 13.3l-1 1a2.6 2.6 0 0 1-3.7-3.7l2.1-2.1A2.6 2.6 0 0 1 7.8 8"/><path d="M13.3 6.7l1-1a2.6 2.6 0 0 1 3.7 3.7l-2.1 2.1A2.6 2.6 0 0 1 12.2 12"/>',
  key: '<circle cx="6.4" cy="13.6" r="3.1"/><path d="M8.6 11.4L16 4M12.8 7.2l2.2 2.2M14.9 5.1l2.2 2.2"/>',
  share: '<circle cx="15" cy="4.5" r="2.2"/><circle cx="5" cy="10" r="2.2"/><circle cx="15" cy="15.5" r="2.2"/><path d="M7 9.1l6-3.4M7 10.9l6 3.4"/>',
};

// 左栏连接行可用的数据库类型图标；与服务端 DatabaseType 保持一致。
const CONNECTION_ICON_TYPES = new Set([
  "mysql", "mariadb", "postgresql", "sqlite", "redis",
  "clickhouse", "elasticsearch", "mongodb", "mssql",
]);

/**
 * 非关系型数据源的官方语法示例。
 *
 * Redis 使用 redis-cli 原生命令；Elasticsearch 使用 Kibana Console 的
 * `METHOD /path` 与 JSON 请求体格式，均为对应产品官方语法，不自造 SQL。
 */
const NATIVE_SYNTAX_EXAMPLES = {
  redis: {
    label: "Redis 命令行",
    note: "与 redis-cli 一致，每行一条命令。点击示例插入编辑器。",
    examples: [
      { title: "连通性", command: "PING" },
      { title: "写入字符串", command: "SET user:1001 alice" },
      { title: "写入哈希字段", command: "HSET user:1001 name alice age 24" },
      { title: "写入列表", command: "RPUSH queue:tasks \"task-1\" \"task-2\"" },
      { title: "写入集合", command: "SADD user:1001:tags vip" },
      { title: "写入有序集合", command: "ZADD leaderboard 100 user:1001" },
      { title: "写入流", command: "XADD orders * product A amount 100" },
      { title: "设置过期时间", command: "EXPIRE user:1001 3600" },
      { title: "浏览字符串键", command: "SCAN 0 MATCH user:* COUNT 100" },
      { title: "读取字符串", command: "GET user:1001" },
      { title: "读取哈希", command: "HGETALL user:1001" },
      { title: "读取列表", command: "LRANGE queue:tasks 0 -1" },
      { title: "读取集合", command: "SMEMBERS user:1001:tags" },
      { title: "读取有序集合", command: "ZRANGE leaderboard 0 9 WITHSCORES" },
      { title: "查看流信息", command: "XINFO STREAM orders" },
      { title: "查看键类型与 TTL", command: "TYPE user:1001\nTTL user:1001" },
    ],
  },
  elasticsearch: {
    label: "Elasticsearch Console",
    note: "与 Kibana Dev Tools 一致，第一行为 METHOD /path，空行后为 JSON 请求体。",
    examples: [
      { title: "查看索引", command: "GET /_cat/indices?v" },
      { title: "创建索引", command: "PUT /my-index" },
      { title: "写入文档", command: "PUT /my-index/_doc/1001\n{\n  \"name\": \"alice\",\n  \"age\": 24\n}" },
      { title: "批量写入文档", command: "POST /_bulk\n{\"index\":{\"_index\":\"my-index\",\"_id\":\"1001\"}}\n{\"name\":\"alice\",\"age\":24}" },
      { title: "搜索文档", command: "GET /my-index/_search\n{\n  \"query\": {\n    \"match_all\": {}\n  },\n  \"size\": 10\n}" },
      { title: "条件搜索", command: "POST /my-index/_search\n{\n  \"query\": {\n    \"bool\": {\n      \"must\": [\n        { \"match\": { \"name\": \"alice\" } }\n      ]\n    }\n  }\n}" },
      { title: "查看 Mapping", command: "GET /my-index/_mapping" },
      { title: "统计文档", command: "GET /my-index/_count" },
    ],
  },
  mongodb: {
    label: "MongoDB Shell",
    note: "与 mongosh 一致，每行一条命令。点击示例插入编辑器。",
    examples: [
      { title: "切换数据库", command: "use test" },
      { title: "查询文档", command: "db.users.find({}).limit(10)" },
      { title: "查询单个文档", command: "db.users.findOne({ name: \"alice\" })" },
      { title: "统计文档", command: "db.users.countDocuments({})" },
      { title: "去重查询", command: "db.users.distinct(\"name\", {})" },
      { title: "聚合查询", command: "db.users.aggregate([{ $match: { active: true } }, { $limit: 10 }])" },
      { title: "写入文档", command: "db.users.insertOne({ name: \"alice\", age: 24 })" },
      { title: "批量写入文档", command: "db.users.insertMany([{ name: \"alice\" }, { name: \"bob\" }])" },
      { title: "更新文档", command: "db.users.updateOne({ name: \"alice\" }, { $set: { age: 25 } })" },
      { title: "批量更新文档", command: "db.users.updateMany({ active: true }, { $set: { verified: true } })" },
      { title: "替换文档", command: "db.users.replaceOne({ name: \"alice\" }, { name: \"alice\", age: 26 })" },
      { title: "删除文档", command: "db.users.deleteOne({ name: \"alice\" })" },
      { title: "批量删除文档", command: "db.users.deleteMany({ active: false })" },
    ],
  },
  clickhouse: {
    label: "ClickHouse SQL",
    note: "与 clickhouse-client 一致，每行一条 SQL。点击示例插入编辑器。",
    examples: [
      { title: "连通性", command: "SELECT 1;" },
      { title: "查看数据库", command: "SHOW DATABASES" },
      { title: "查看数据表", command: "SHOW TABLES" },
      { title: "查看建表语句", command: "SHOW CREATE TABLE my_table" },
      { title: "查看字段结构", command: "DESCRIBE TABLE my_table" },
      { title: "查询数据", command: "SELECT * FROM my_table LIMIT 10" },
      { title: "统计行数", command: "SELECT count() FROM my_table" },
      { title: "插入数据", command: "INSERT INTO my_table (name, age) VALUES ('alice', 24)" },
    ],
  },
};

/**
 * 按连接类型返回编辑器默认语句。
 *
 * Redis 与 Elasticsearch 继续使用官方原生命令；关系型数据源保持
 * `SELECT 1;` 作为连通性检查语句。
 */
function defaultNativeStatement(conn) {
  const type = normalizeConnectionIconType(conn?.type);
  if (type === "redis") { return "PING"; }
  if (type === "elasticsearch") { return "GET /_cat/indices?v"; }
  return "SELECT 1;";
}

/**
 * 判断语句是否属于历史默认模板。
 *
 * 旧版本会把连通性语句写入真实文档；恢复草稿时将这些内容归一为空文档，
 * 再由编辑器以占位提示展示，用户输入的自定义语句不受影响。
 */
function isDefaultStatement(sql) {
  const defaults = new Set(["SELECT 1;", "PING", "GET /_cat/indices?v"]);
  Object.values(NATIVE_SYNTAX_EXAMPLES).forEach(guide => {
    guide.examples.forEach(example => defaults.add(example.command));
  });
  return defaults.has(String(sql || "").trim());
}

/**
 * 归一化连接类型。
 *
 * 导入或手工填写时可能出现 postgres、sqlserver、es 等别名，
 * 统一映射到图标文件名使用的标准类型。
 */
function normalizeConnectionIconType(type) {
  const value = String(type || "").trim().toLowerCase();
  return ({
    postgres: "postgresql",
    sqlserver: "mssql",
    es: "elasticsearch",
  })[value] || value;
}

/**
 * 生成连接类型图标。
 *
 * 未连接使用灰色图标，已连接使用品牌彩色图标；连接配置了自定义颜色时，
 * 用灰色图标作为遮罩填充自定义色，保留原有颜色标识能力。
 */
function connectionTypeIcon(item) {
  const type = normalizeConnectionIconType(item.type);
  const mediaBase = (typeof window !== "undefined" && window.__MEDIA_BASE__) || "assets/icons";
  const connected = Boolean(item.connected);
  const customColor = item.color && /^#[0-9a-f]{3,8}$/i.test(item.color) ? item.color : "";
  if (!CONNECTION_ICON_TYPES.has(type)) {
    // 未知类型回退到通用数据库图标，避免行内出现空白占位。
    return `<img class="conn-type-icon ${connected ? "" : "off"}" src="${esc(`${mediaBase}/database.svg`)}" alt="" aria-hidden="true">`;
  }
  if (connected && customColor) {
    const maskUrl = esc(`${mediaBase}/db-${type}-grey.svg`);
    return `<span class="conn-type-icon tinted" style="--icon-color:${customColor};-webkit-mask-image:url('${maskUrl}');mask-image:url('${maskUrl}')" aria-hidden="true"></span>`;
  }
  const suffix = connected ? "" : "-grey";
  return `<img class="conn-type-icon ${connected ? "" : "off"}" src="${esc(`${mediaBase}/db-${type}${suffix}.svg`)}" alt="" aria-hidden="true">`;
}

/** 生成内联图标；filled 为 true 时使用填充。 */
function icon(name, filled = false) {
  const attrs = filled
    ? 'fill="currentColor" stroke="none"'
    : 'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg viewBox="0 0 20 20" aria-hidden="true" ${attrs}>${PATHS[name] || ""}</svg>`;
}

/** HTML 转义，覆盖文本与属性两种场景。 */
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);
}

/** 日志时间戳使用 HH:MM:SS。 */
function formatLogTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) { return ""; }
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(part => String(part).padStart(2, "0"))
    .join(":");
}

/** 数字或空值统一显示。 */
function fmtNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString("zh-CN") : "--";
}

/** 简单防抖。 */
function debounce(fn, delay) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/* ── 全局状态 ─────────────────────────────────────────────── */

/** 空分组持久化键，与 VS Code 扩展的 globalState 键名保持一致。 */
const CONNECTION_GROUPS_KEY = "sqlens.connectionGroups";

const state = {
  connections: [],
  activeId: "",
  databases: [],
  currentDatabase: "",
  schemas: [],
  tables: new Map(),
  columns: new Map(),
  schemaExpanded: new Set(),
  tableExpanded: new Set(),
  // 表与视图分组的折叠状态，键为 schema 与分组类型的组合。
  tableGroupsCollapsed: new Set(),
  // 左栏三块的高度比例，首次使用时从 localStorage 读取。
  railPaneSizes: null,
  savedQueries: [],
  savedLoading: false,
  groupCollapsed: new Set(),
  knownGroups: new Set(),
  declaredGroups: new Set(loadDeclaredGroups()),
  lastActiveGroup: "",
  sectionCollapsed: new Set(),
  schemaLoading: new Set(),
  tableLoading: new Set(),
  selectedTable: null,
  // 编辑器页签：每个页签独立保存 SQL 文本与展示标题。
  editorTabs: [],
  activeEditorTabId: "",
  // 表行双击判定：单击会整体重绘左栏并替换 DOM 节点，原生 dblclick 不可靠，
  // 这里记录上一次单击的表与时间戳，由 click 事件自行判定双击。
  lastTableClick: null,
  // 当前单击选中的连接：仅用于高亮，不建立连接；双击才连接或激活。
  selectedConnectionId: "",
  // 连接行双击判定，思路与表行一致：单击重绘后原生 dblclick 落不到同一节点。
  lastConnClick: null,
  settings: null,
  // 左栏浮层菜单状态：表操作与右键菜单共用同一套渲染与关闭逻辑。
  // kind 为 table 时表示表的“更多”菜单，其余值对应右键目标类型。
  tableMenu: null,
  redis: {
    groups: [],
    keys: new Map(),
    hasMore: new Map(),
    expanded: new Set(),
    loading: new Set(),
    page: new Map(),
    loaded: false,
    // 当前打开的键条目视图，保存后据此刷新；为空表示普通表或查询结果。
    current: null,
  },
  filter: "",
  query: {
    running: false,
    controller: null,
    result: null,
    sql: "",
    error: "",
    resultIndex: 0,
    useReact: false,
    reactInstanceId: "",
    // 结果页签类型：dataGrid 为查询结果，execResult 为无结果集或失败。
    reactKind: "",
  },
  resultView: {
    filter: "",
    sort: [],
    columnFilters: {},
    filterMatchCase: false,
    filterRow: false,
    view: "table",
    quickRow: null,
    quickFilter: "",
    page: 1,
    pageSize: 100,
    hidden: new Set(),
    menu: "",
    selected: null,
    editMode: false,
    edits: new Map(),
    addedRows: [],
    undoStack: [],
    redoStack: [],
    editingCell: null,
  },
  history: [],
  logs: [],
  logsController: null,
  consoleTab: "result",
  rowsInitialized: false,
};

let editor;
let draftTimer = 0;
let editorTabSeq = 0;
let logRetryTimer = 0;
let sessionExpired = false;
let savedDraft = "";
let addedRowSeq = 0;
let gridSaving = false;

const DRAFT_KEY = "sqlens.draft";
const EDITOR_TABS_KEY = "sqlens.tabs";
/** 左栏三块高度比例的持久化键，值为连接、Schema、收藏的 flex-grow 比例。 */
const RAIL_PANE_SIZES_KEY = "sqlens.railPaneSizes";
/** 拖拽时每块保留的最小高度，保证标题行和至少一行内容可见。 */
const RAIL_PANE_MIN_HEIGHT = 56;
/** 三块默认高度比例，与样式表中的初始值保持一致。 */
const RAIL_PANE_DEFAULT_SIZES = [34, 40, 26];

/* ── 提示与状态 ───────────────────────────────────────────── */

/** 显示一条短提示。 */
function toast(message, kind = "") {
  // 通知区一次只保留最新消息，新消息出现时替换上一条，避免多条浮层遮挡内容。
  dom.toasts.querySelectorAll(".toast:not(.sticky)").forEach(item => item.remove());
  const item = document.createElement("div");
  item.className = "toast";
  item.textContent = message;
  dom.toasts.appendChild(item);
  console.info(`[sqlens] ${message}`);
  setTimeout(() => item.remove(), 4200);
}

/**
 * 显示常驻提示。
 *
 * 会话失效一类的问题无法通过重试恢复，提示需要一直保留到用户重新打开
 * 页面；短提示会在 4.2 秒后消失，不适合承担这种告知职责。
 */
function persistentNotice(message, kind = "") {
  dom.toasts.querySelectorAll(".toast.sticky").forEach(item => item.remove());
  const item = document.createElement("div");
  item.className = "toast sticky";
  item.textContent = message;
  dom.toasts.appendChild(item);
}

/** 更新左下角状态灯与文字。 */
function setStatus(mode, text) {
  // 会话失效后，启动流程里的异步回调仍可能到达；状态灯保持失效提示，
  // 避免用户看到“未连接”而误以为只是没选连接。
  if (sessionExpired) { return; }
  dom.globalDot.dataset.state = mode;
  dom.globalStatus.textContent = t(text);
}

/**
 * 翻译 index.html 中带 data-i18n 标记的静态文案。
 *
 * 页面外壳由 index.html 直接渲染，无法在模板里调用 t()，因此启动时按标记
 * 回填文本、标题、无障碍标签与输入占位符；语言切换后再次调用即可刷新。
 */
function translateStaticShell() {
  document.querySelectorAll("[data-i18n]").forEach(node => {
    node.textContent = t(node.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-title]").forEach(node => {
    node.title = t(node.dataset.i18nTitle);
  });
  document.querySelectorAll("[data-i18n-aria-label]").forEach(node => {
    node.setAttribute("aria-label", t(node.dataset.i18nAriaLabel));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(node => {
    node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder));
  });
}

/** 当前活动连接；没有活动连接时退回第一个已连接连接。 */
function activeConnection() {
  return state.connections.find(item => item.id === state.activeId)
    || state.connections.find(item => item.connected)
    || null;
}

/**
 * 组装 AI 对话所需的编辑器上下文。
 *
 * 只传递连接标识、驱动类型、数据库与当前文本，不包含账号密码；
 * 完整表结构由模型按需通过工具读取。
 */
function assistantContext() {
  const conn = activeConnection();
  const database = state.currentDatabase || "";
  const schema = database && state.schemas.includes(database) ? database : "";
  const sql = editor?.getValue() || "";
  const selection = editor?.getSelection() || "";
  return {
    ...(conn ? {
      connectionId: conn.id,
      name: conn.name,
      type: conn.type,
      connected: Boolean(conn.connected),
    } : {}),
    ...(database ? { database } : {}),
    ...(schema ? { schema } : {}),
    ...(sql ? { sql } : {}),
    ...(selection ? { selection } : {}),
  };
}

/** 根据连接类型选择标识符引用方式。 */
function quoteIdent(name, type) {
  const text = String(name || "");
  if (/^[A-Za-z_][\w$]*$/.test(text)) { return text; }
  if (type === "mysql" || type === "mariadb") { return `\`${text.replace(/`/g, "``")}\``; }
  if (type === "mssql") { return `[${text.replace(/]/g, "]]")}]`; }
  return `"${text.replace(/"/g, '""')}"`;
}

/** 生成 schema.table 形式的完整表名。 */
function qualifiedTable(table, schema) {
  const conn = activeConnection();
  const type = conn?.type;
  const parts = [];
  if (schema) { parts.push(quoteIdent(schema, type)); }
  parts.push(quoteIdent(table, type));
  return parts.join(".");
}

/* ── 左侧栏渲染 ───────────────────────────────────────────── */

/** 判断文本是否命中筛选框。 */
function matchesFilter(text) {
  return !state.filter || String(text || "").toLowerCase().includes(state.filter);
}

/**
 * 整理表或字段注释，供左栏树展示。
 *
 * MySQL 会把视图的类型名写成注释 `VIEW`，这类占位文本不作为业务注释
 * 展示；连续空白压缩为单个空格。左栏宽度有限，注释与名称同行展示，
 * 超过 8 个字符即截断，完整内容由悬浮提示补全。
 */
function treeComment(comment, limit = 8) {
  const text = String(comment ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.toUpperCase() === "VIEW") { return ""; }
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/**
 * 组装表行悬浮提示，覆盖表名、注释、对象类型与总记录数。
 *
 * 记录数来自各驱动在 listTables 时返回的统计值（通常为估算值），
 * 未取到时省略该项；对象类型仅在与普通表不同时展示（如视图）。
 */
function tableTooltip(schema, table) {
  const lines = [`${t("表名：")}${schema ? `${schema}.` : ""}${table.name}`];
  const comment = String(table.comment ?? "").replace(/\s+/g, " ").trim();
  if (comment && comment.toUpperCase() !== "VIEW") { lines.push(`${t("注释：")}${comment}`); }
  const type = String(table.type || "table");
  const typeName = { view: t("视图"), materializedView: t("物化视图"), foreignTable: t("外部表") }[type];
  if (typeName) { lines.push(`${t("类型：")}${typeName}`); }
  const rowCount = Number(table.rowCount);
  if (Number.isFinite(rowCount) && rowCount >= 0) { lines.push(`${t("总记录数：")}${rowCount.toLocaleString()}${t("（估算）")}`); }
  return lines.join("\n");
}

/**
 * 组装字段行悬浮提示，覆盖字段名、类型、注释及主键、非空属性。
 *
 * 类型优先使用规范化类型，缺失时回退到数据库原始类型文本。
 */
function columnTooltip(column) {
  const lines = [`${t("字段：")}${column.name}`];
  const type = String(column.type || column.rawType || "").trim();
  if (type) { lines.push(`${t("类型：")}${type}`); }
  const comment = String(column.comment ?? "").replace(/\s+/g, " ").trim();
  if (comment) { lines.push(`${t("注释：")}${comment}`); }
  if (column.isPrimaryKey) { lines.push(t("主键")); }
  if (column.nullable === false) { lines.push(t("非空")); }
  return lines.join("\n");
}

/**
 * 按对象类型拆分表与视图。
 *
 * 普通表、外部表归入 Tables；视图与物化视图归入 Views。
 * 返回固定顺序的分组，便于 Schema 树稳定展示。
 */
function tableGroups(tables) {
  const groups = [
    { key: "tables", label: "Tables", icon: "table", items: [] },
    { key: "views", label: "Views", icon: "eye", items: [] },
  ];
  for (const table of tables) {
    const type = String(table.type || "table");
    const group = type === "view" || type === "materializedView" ? groups[1] : groups[0];
    group.items.push(table);
  }
  return groups;
}

/** 渲染左侧三栏：连接、Schema 与收藏 SQL 自上而下各占一块，块内独立滚动。 */
function renderRail() {
  const conn = activeConnection();
  // 三个分区各自滚动：真正滚动的是分区内的 .sec-body，整体替换 innerHTML
  // 会把滚动容器一并重建并让 scrollTop 归零，因此先记录偏移，重绘后写回。
  const panes = [dom.railConnections, dom.railSchema, dom.railSaved];
  const scrollTops = panes.map(container => container?.querySelector(".sec-body")?.scrollTop || 0);
  dom.railMeta.textContent = `${state.connections.length} ${t("连接")}`;
  dom.railConnections.innerHTML = renderConnectionsSection(conn);
  dom.railSchema.innerHTML = renderSchemaSection(conn);
  dom.railSaved.innerHTML = renderSavedQueriesSection();
  panes.forEach((container, index) => {
    const top = scrollTops[index];
    const body = container?.querySelector(".sec-body");
    if (body && top) { body.scrollTop = top; }
  });
  syncPaneCollapsed();
}

/**
 * 把分区折叠状态同步到外层栏位。
 *
 * 宿主内嵌浏览器的版本可能不支持 `:has()`，因此折叠态直接写成类名，
 * 保证折叠后栏位仍保留标题行高度，而不是被压成 0。
 */
function syncPaneCollapsed() {
  for (const pane of dom.railStack.querySelectorAll(".rail-pane")) {
    const collapsed = Boolean(pane.querySelector(".sec.collapsed"));
    pane.classList.toggle("is-collapsed", collapsed);
  }
  applyRailPaneSizes();
}

/**
 * 读取左栏三块的高度比例。
 *
 * 存储缺失或内容损坏时回退到默认比例，避免异常数据把某一块压成 0。
 */
function readRailPaneSizes() {
  if (Array.isArray(state.railPaneSizes) && state.railPaneSizes.length === 3) {
    return state.railPaneSizes;
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(RAIL_PANE_SIZES_KEY) || "null");
    if (Array.isArray(parsed) && parsed.length === 3
      && parsed.every(value => Number.isFinite(value) && value > 0)) {
      state.railPaneSizes = parsed;
      return state.railPaneSizes;
    }
  } catch { /* 存储不可用时使用默认比例 */ }
  state.railPaneSizes = [...RAIL_PANE_DEFAULT_SIZES];
  return state.railPaneSizes;
}

/**
 * 把高度比例写入左栏三块。
 *
 * 折叠块保持标题行高度，不参与剩余空间分配；展开时自动恢复原比例。
 */
function applyRailPaneSizes() {
  const sizes = readRailPaneSizes();
  dom.railStack.querySelectorAll(".rail-pane").forEach((pane, index) => {
    pane.style.flexGrow = pane.classList.contains("is-collapsed") ? "0" : String(sizes[index]);
  });
}

/**
 * 按像素高度设置左栏三块比例，并同步到内存。
 *
 * 拖拽只改变相邻两块，第三块保持原像素高度；统一换算为百分比后，
 * 窗口缩放时三块仍按用户设定的比例伸缩。
 */
function setRailPaneSizesByHeight(heights) {
  const panes = [...dom.railStack.querySelectorAll(".rail-pane")];
  const previousSizes = readRailPaneSizes();
  const openIndexes = panes
    .map((pane, index) => pane.classList.contains("is-collapsed") ? -1 : index)
    .filter(index => index >= 0);
  const openTotal = openIndexes.reduce((sum, index) => sum + heights[index], 0);
  if (!Number.isFinite(openTotal) || openTotal <= 0) { return; }
  const collapsedWeight = panes.reduce(
    (sum, pane, index) => pane.classList.contains("is-collapsed") ? sum + previousSizes[index] : sum,
    0,
  );
  const openWeight = Math.max(0, 100 - collapsedWeight);
  state.railPaneSizes = heights.map((value, index) => (
    openIndexes.includes(index) ? (value / openTotal) * openWeight : previousSizes[index]
  ));
  applyRailPaneSizes();
}

/** 保存左栏三块高度比例，刷新页面后沿用上次拖拽结果。 */
function saveRailPaneSizes() {
  try {
    localStorage.setItem(RAIL_PANE_SIZES_KEY, JSON.stringify(readRailPaneSizes()));
  } catch { /* 存储不可用时仅本次生效 */ }
}

/** 判断连接是否直接使用本地文件。 */
function isFileConnection(conn) {
  return /^(sqlite|duckdb)$/i.test(String(conn?.type || ""));
}

/** 连接所属分组；没有分组时归入“未分组”。 */
function connectionGroupName(item) {
  const group = String(item.group || "").trim();
  return group || "未分组";
}

/**
 * 读取页面声明的分组名称。
 *
 * 空分组没有连接可供聚合，只能单独保存；读取失败时返回空数组，
 * 不影响连接列表正常渲染。
 */
function loadDeclaredGroups() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CONNECTION_GROUPS_KEY) || "[]");
    if (!Array.isArray(parsed)) { return []; }
    return parsed
      .filter(name => typeof name === "string" && name.trim())
      .map(name => name.trim());
  } catch {
    return [];
  }
}

/** 保存页面声明的分组名称。 */
function saveDeclaredGroups(groups) {
  try {
    localStorage.setItem(CONNECTION_GROUPS_KEY, JSON.stringify([...groups]));
  } catch {
    // 存储不可用时分组只在本次会话内有效。
  }
}

/**
 * 同步连接分组折叠状态。
 *
 * 首次加载时只展开当前活动连接所在分组，其余分组默认折叠；后续刷新
 * 保留用户的手动选择，避免每次连接都重置。
 */
function syncConnectionGroups() {
  const active = activeConnection();
  const activeGroup = active ? connectionGroupName(active) : "";
  let firstLoad = state.knownGroups.size === 0;
  const groups = new Set(state.declaredGroups);
  for (const item of state.connections) {
    groups.add(connectionGroupName(item));
  }
  for (const group of groups) {
    if (state.knownGroups.has(group)) { continue; }
    state.knownGroups.add(group);
    if (firstLoad && group !== activeGroup) {
      state.groupCollapsed.add(group);
    }
  }
  if (activeGroup && state.lastActiveGroup !== activeGroup) {
    // 活动连接变化时展开其分组，保证当前上下文可见。
    state.groupCollapsed.delete(activeGroup);
  }
  state.lastActiveGroup = activeGroup;
}

/** 当前连接可切换的数据库名，统一把驱动返回的对象归一化为字符串。 */
function databaseNames(conn) {
  const names = state.databases.filter(Boolean);
  if (!isFileConnection(conn) && conn?.database && !names.includes(conn.database)) {
    names.unshift(conn.database);
  }
  return names;
}

/**
 * 连接分区。
 *
 * 连接按 group 分组展示，行内只保留名称、类型与连接状态；
 * 地址、端口和默认库不再出现在左栏，避免信息拥挤。
 */
function renderConnectionsSection(conn) {
  const filtered = state.connections.filter(item =>
    matchesFilter(`${item.name} ${item.type} ${connectionGroupName(item)}`));
  const groups = new Map();
  for (const group of state.declaredGroups) {
    groups.set(group, []);
  }
  for (const item of filtered) {
    const name = connectionGroupName(item);
    if (!groups.has(name)) { groups.set(name, []); }
    groups.get(name).push(item);
  }

  // 有筛选时隐藏未命中的空分组，避免结果里混入无关目录。
  const entries = [...groups.entries()].filter(([group, items]) =>
    items.length > 0 || !state.filter || group.toLowerCase().includes(state.filter));

  const rows = entries.map(([group, items]) => {
    const collapsed = state.groupCollapsed.has(group);
    const groupRows = items.map(item => {
      const dotColor = item.color && /^#[0-9a-f]{3,8}$/i.test(item.color) ? item.color : "";
      const detail = [item.type, item.host, item.port, item.database].filter(value => value != null && value !== "").join(" · ");
      // 单击选中与当前活动连接分开标记：on 表示已激活，sel 表示刚被单击选中。
      const selected = state.selectedConnectionId === item.id;
      return `
        <div class="row conn-row ${item.active ? "on" : ""} ${selected ? "sel" : ""}" data-action="connection" data-id="${esc(item.id)}" tabindex="0" role="button" title="${esc(item.name)}${detail ? ` · ${esc(detail)}` : ""}${t("（双击连接）")}">
          <span class="conn-dot ${item.connected ? "" : "off"}" style="${dotColor ? `--c:${dotColor}` : ""}"></span>
          <span class="row-name">${esc(item.name)}</span>
          <span class="conn-type-slot">${connectionTypeIcon(item)}</span>
          <span class="row-actions">
            <button class="ibtn" type="button" data-action="edit-connection" data-id="${esc(item.id)}" title="${t("编辑连接")}">
              ${icon("edit")}
            </button>
            <button class="ibtn" type="button" data-action="copy-connection-uri" data-id="${esc(item.id)}" title="${t("复制连接 URI")}">
              ${icon("link")}
            </button>
            <button class="ibtn" type="button" data-action="delete-connection" data-id="${esc(item.id)}" title="${t("删除连接")}">
              ${icon("trash")}
            </button>
            <button class="ibtn" type="button" data-action="${item.connected ? "disconnect" : "connect"}" data-id="${esc(item.id)}" title="${item.connected ? t("断开") : t("连接")}">
              ${icon(item.connected ? "unplug" : "plug")}
            </button>
          </span>
        </div>`;
    }).join("");
    return `
      <div class="conn-group ${collapsed ? "collapsed" : ""}">
        <button class="conn-group-head" type="button" data-action="toggle-group" data-group="${esc(group)}" aria-expanded="${collapsed ? "false" : "true"}">
          <span class="conn-group-caret ${collapsed ? "" : "open"}">${icon("chevronRight")}</span>
          <span class="conn-group-folder" aria-hidden="true">${icon("folder")}</span>
          <span class="conn-group-name">${esc(group)}</span>
          <span class="conn-group-count">${items.length}</span>
        </button>
        <div class="conn-group-body" ${collapsed ? "hidden" : ""}>${groupRows}</div>
      </div>`;
  }).join("");

  const empty = state.connections.length
    ? `<div class="sec-empty">${t("没有匹配的连接")}</div>`
    : `<div class="sec-empty">${t("还没有连接。点击右上角“新增连接”即可在页面内添加，配置与 VS Code 扩展共用")} <b>~/.config/sqlens/connections.json</b>${t("。")}</div>`;

  return `
    <section class="sec conn-sec ${isSectionCollapsed("connections") ? "collapsed" : ""}">
      <div class="sec-head">
        <button class="sec-toggle" type="button" data-action="toggle-section" data-section="connections">
          <span class="sec-caret ${isSectionCollapsed("connections") ? "" : "open"}">${icon("chevronRight")}</span>${t("连接")}<span class="sec-count">${state.connections.length}</span>
        </button>
        <div class="sec-actions">
          <button class="ibtn" type="button" data-action="import-connections" title="${t("导入连接")}">${icon("upload")}</button>
          <button class="ibtn" type="button" data-action="export-connections" title="${t("导出连接")}">${icon("download")}</button>
          <button class="ibtn" type="button" data-action="add-group" title="${t("新建分组")}">${icon("folder")}</button>
          <button class="ibtn" type="button" data-action="add-connection" title="${t("新增连接")}">${icon("plus")}</button>
          <button class="ibtn" type="button" data-action="refresh-connections" title="${t("刷新连接")}">${icon("refresh")}</button>
        </div>
      </div>
      <div class="sec-body">${rows || empty}</div>
    </section>`;
}

/**
 * 收藏 SQL 分区。
 *
 * 数据来自与 sqlens-vscode 共用的 saved-queries 目录；平铺展示当前打开连接的收藏，
 * 点击查询打开到编辑器，悬停后可重命名或删除。
 */
function renderSavedQueriesSection() {
  const conn = activeConnection();
  // 收藏已随连接隔离：只平铺当前打开连接下的收藏，不再重复展示连接分组。
  const group = conn
    ? (state.savedQueries || []).find(item => item.connectionId === conn.id)
    : null;
  const queries = (group?.queries || []).filter(query =>
    matchesFilter(`${group?.connectionName || group?.connectionId || ""} ${query.name}`));
  const rows = queries.map(query => `
      <div class="tree-row saved-query-row" data-action="open-saved-query" data-connection-id="${esc(group.connectionId)}" data-name="${esc(query.name)}" tabindex="0" role="button" title="${esc(query.name)}">
        ${icon("file")}
        <span class="tree-name">${esc(query.name)}</span>
        <span class="tree-actions">
          <button class="ibtn" type="button" data-action="rename-saved-query" data-connection-id="${esc(group.connectionId)}" data-name="${esc(query.name)}" title="${t("重命名")}">${icon("edit")}</button>
          <button class="ibtn" type="button" data-action="delete-saved-query" data-connection-id="${esc(group.connectionId)}" data-name="${esc(query.name)}" title="${t("删除")}">${icon("trash")}</button>
        </span>
      </div>`);

  const empty = state.savedLoading
    ? `<div class="sec-empty">${t("正在读取收藏…")}</div>`
    : !conn
      ? `<div class="sec-empty">${t("双击连接后查看该连接的收藏 SQL。")}</div>`
      : group
        ? `<div class="sec-empty">${t("没有匹配的收藏 SQL")}</div>`
        : `<div class="sec-empty">${t("「")}<b>${esc(conn.name)}</b>${t("」还没有收藏的 SQL。保存后写入")} <b>~/.config/sqlens/saved-queries</b>${t("，与 VS Code 的 Sqlens 扩展共用。")}</div>`;

  return `
    <section class="sec saved-sec ${isSectionCollapsed("saved") ? "collapsed" : ""}">
      <div class="sec-head">
        <button class="sec-toggle" type="button" data-action="toggle-section" data-section="saved">
          <span class="sec-caret ${isSectionCollapsed("saved") ? "" : "open"}">${icon("chevronRight")}</span>${t("收藏 SQL")}<span class="sec-count">${queries.length}</span>
        </button>
        <div class="sec-actions">
          <button class="ibtn" type="button" data-action="refresh-saved-queries" title="${t("刷新收藏")}">${icon("refresh")}</button>
        </div>
      </div>
      <div class="sec-body">${rows.join("") || empty}</div>
    </section>`;
}

/** 数据库选择器：连接可选多个库时出现，单库连接直接隐藏。 */
function renderDatabasePicker(conn) {
  if (!conn?.connected || databaseNames(conn).length <= 1) { return ""; }
  const names = databaseNames(conn);
  const current = state.currentDatabase || conn.database || names[0];
  return `
    <div class="db-pick" title="${t("切换当前数据库")}">
      ${icon("database")}
      <button class="db-pick-value" type="button" data-action="toggle-database-menu" aria-label="${t("数据库")}" aria-haspopup="menu" aria-expanded="false">
        <span class="db-pick-name">${esc(current)}</span>
        <span class="db-pick-chevron" aria-hidden="true">${icon("chevronDown")}</span>
      </button>
      <div class="db-pick-menu" role="menu" aria-label="${t("数据库列表")}" hidden></div>
    </div>`;
}

/** 打开数据库选择器，并用页面内菜单替代原生下拉弹层。 */
function openDatabaseMenu(button) {
  const picker = button.closest(".db-pick");
  const menu = picker?.querySelector(".db-pick-menu");
  const conn = activeConnection();
  if (!picker || !menu || !conn) { return; }
  if (!menu.hidden) {
    menu.hidden = true;
    picker.classList.remove("open");
    button.setAttribute("aria-expanded", "false");
    return;
  }
  closeDatabaseMenu();
  const names = databaseNames(conn);
  const current = state.currentDatabase || conn.database || names[0];
  menu.innerHTML = names.map(name => `
    <button class="db-pick-menu-item ${name === current ? "on" : ""}" type="button" role="menuitem" data-action="choose-database" data-database="${esc(name)}">
      <span class="db-pick-menu-check" aria-hidden="true">${name === current ? "✓" : ""}</span>
      <span class="db-pick-menu-name">${esc(name)}</span>
    </button>`).join("");
  menu.hidden = false;
  picker.classList.add("open");
  button.setAttribute("aria-expanded", "true");
  console.log(`[sqlens] 打开数据库选择器 ${names.length} 项`);
}

/** 关闭当前数据库选择器菜单。 */
function closeDatabaseMenu() {
  document.querySelectorAll(".db-pick-menu:not([hidden])").forEach(menu => {
    menu.hidden = true;
    const picker = menu.closest(".db-pick");
    picker?.classList.remove("open");
    const button = picker?.querySelector(".db-pick-value");
    button?.setAttribute("aria-expanded", "false");
  });
}

/** Schema 与表树。 */
function renderSchemaSection(conn) {
  if (!conn) {
    return sectionShell("schema", "Schema", `<div class="sec-empty">${t("双击连接后加载 schema。")}</div>`);
  }
  if (!conn.connected) {
    return sectionShell("schema", "Schema", `<div class="sec-empty">${t("连接")} <b>${esc(conn.name)}</b> ${t("后加载数据库结构。")}</div>`);
  }
  // Redis 没有 schema 概念，左栏按 key 类型分组展示，单独渲染。
  if (isRedisConnection(conn)) {
    return renderRedisSection(conn);
  }
  if (!state.schemas.length) {
    return sectionShell("schema", "Schema", `${renderDatabasePicker(conn)}<div class="sec-empty">${t("没有可显示的 schema，或当前数据库暂不支持结构浏览。")}</div>`);
  }

  const filtering = Boolean(state.filter);
  // 单库连接隐藏重复的库名根节点，直接以 Tables / Views 分组作为根节点。
  const showSchemaRoot = state.schemas.length > 1;
  const rows = [];
  for (const schema of state.schemas) {
    const name = schema.name || schema;
    // 输入表名筛选时自动展开库，直接展示匹配的表。
    const expanded = showSchemaRoot
      ? state.schemaExpanded.has(name) || filtering
      : true;
    const tables = state.tables.get(name) || [];
    const loading = state.schemaLoading.has(name);
    const visibleTables = tables.filter(table =>
      matchesFilter(`${table.name} ${table.comment || ""} ${name}`));
    // 筛选时显示命中数量，平时显示表总数。
    const count = filtering
      ? `${visibleTables.length}`
      : (tables.length ? `${tables.length}` : "");
    if (showSchemaRoot) {
      rows.push(`
        <div class="tree-row schema-row ${expanded ? "open" : ""}" data-action="toggle-schema" data-schema="${esc(name)}" tabindex="0" role="button">
          <span class="tree-caret ${expanded ? "open" : ""}">${icon("chevronRight")}</span>
          ${icon("database")}
          <span class="tree-name">${esc(name)}</span>
          <span class="tree-meta">${count}</span>
        </div>`);
      if (!expanded) { continue; }
    }
    if (loading) {
      rows.push(`<div class="tree-loading ${showSchemaRoot ? "nested" : "root"}">${t("正在加载表…")}</div>`);
      continue;
    }
    if (!visibleTables.length) {
      rows.push(`<div class="tree-loading ${showSchemaRoot ? "nested" : "root"}">${tables.length || filtering ? t("没有匹配的表") : t("没有表")}</div>`);
      continue;
    }
    const groupClass = showSchemaRoot ? "nested" : "root";
    for (const group of tableGroups(visibleTables)) {
      if (!group.items.length) { continue; }
      const groupKey = `${name}\u0000${group.key}`;
      // 筛选时强制展开分组，保证命中的表或视图可见。
      const groupOpen = filtering || !state.tableGroupsCollapsed.has(groupKey);
      rows.push(`<div class="tree-group ${groupClass}">`);
      rows.push(`
        <div class="tree-row table-group-row ${groupClass} ${groupOpen ? "open" : ""}" data-action="toggle-table-group" data-schema="${esc(name)}" data-group="${group.key}" tabindex="0" role="button" title="${group.label}">
          <span class="tree-caret ${groupOpen ? "open" : ""}">${icon("chevronRight")}</span>
          ${icon(group.icon)}
          <span class="tree-name">${group.label}</span>
          <span class="tree-meta">${group.items.length}</span>
        </div>`);
      if (groupOpen) {
        for (const table of group.items) {
          const key = `${name}\u0000${table.name}`;
          const open = state.tableExpanded.has(key);
          const columns = state.columns.get(key) || [];
          const columnLoading = state.tableLoading.has(key);
          const tableComment = treeComment(table.comment);
          const tooltip = tableTooltip(name, table);
          rows.push(`
            <div class="tree-row table-row grouped ${state.selectedTable?.table === table.name && state.selectedTable?.schema === name ? "on" : ""}" data-action="select-table" data-schema="${esc(name)}" data-table="${esc(table.name)}" tabindex="0" role="button" title="${esc(tooltip)}">
              <span class="tree-caret ${open ? "open" : ""}">${icon("chevronRight")}</span>
              ${icon(group.icon)}
              <span class="tree-name selectable" title="${esc(tooltip)}">${esc(table.name)}</span>
              ${tableComment ? `<span class="tree-desc" title="${esc(tooltip)}">${esc(tableComment)}</span>` : ""}
              <span class="tree-actions">
                <button class="ibtn" type="button" data-action="insert-table" data-schema="${esc(name)}" data-table="${esc(table.name)}" title="${t("插入表名")}">${icon("insert")}</button>
                <button class="ibtn" type="button" data-action="preview-table" data-schema="${esc(name)}" data-table="${esc(table.name)}" title="${t("预览 100 行")}">${icon("play", true)}</button>
                <button class="ibtn" type="button" data-action="table-menu" data-schema="${esc(name)}" data-table="${esc(table.name)}" title="${t("更多表操作")}">${icon("more")}</button>
              </span>
            </div>`);
          if (!open) { continue; }
          if (columnLoading) {
            rows.push(`<div class="tree-loading nested">${t("正在加载列…")}</div>`);
            continue;
          }
          for (const column of columns) {
            const type = column.type || column.rawType || "";
            const comment = treeComment(column.comment);
            const tooltip = columnTooltip(column);
            rows.push(`
              <div class="tree-row column-row grouped" data-schema="${esc(name)}" data-table="${esc(table.name)}" data-column="${esc(column.name)}" title="${esc(tooltip)}">
                ${icon("column")}
                <span class="tree-name selectable" title="${esc(tooltip)}">${esc(column.name)}</span>
                ${comment ? `<span class="tree-desc" title="${esc(tooltip)}">${esc(comment)}</span>` : ""}
                ${column.isPrimaryKey ? '<span class="pk-mark">PK</span>' : ""}
                <span class="col-type">${esc(String(type).slice(0, 28))}</span>
              </div>`);
          }
        }
      }
      rows.push(`</div>`);
    }
  }

  const actions = `
    <button class="ibtn" type="button" data-action="create-table" title="${t("新建表")}">${icon("plus")}</button>
    <button class="ibtn" type="button" data-action="er-diagram" title="${t("ER 图")}">${icon("share")}</button>
    <button class="ibtn" type="button" data-action="create-database" title="${t("新建数据库")}">${icon("database")}</button>`;
  return sectionShell("schema", "Schema", `${renderDatabasePicker(conn)}${rows.join("")}`, `<span class="sec-count">${state.schemas.length}</span>`, "schema", isSectionCollapsed("schema") ? "chevronRight" : "chevronDown", actions);
}

/** 判断连接是否为 Redis；Redis 走独立的键浏览分支。 */
function isRedisConnection(conn) {
  return String(conn?.type || "").toLowerCase() === "redis";
}

/**
 * Redis 键浏览分区。
 *
 * 第一层为 key 类型分组，展开后按 SCAN 分页读取键；点击键在结果区展示条目。
 */
function renderRedisSection(conn) {
  const groups = state.redis.groups;
  const rows = [];
  for (const group of groups) {
    const name = group.name;
    const expanded = state.redis.expanded.has(name) || Boolean(state.filter);
    const loading = state.redis.loading.has(name);
    const keys = (state.redis.keys.get(name) || [])
      .filter(item => matchesFilter(item.key));
    const count = Number.isFinite(Number(group.rowCount)) ? `${group.rowCount}` : "";
    rows.push(`
      <div class="tree-row schema-row ${expanded ? "open" : ""}" data-action="toggle-redis-group" data-group="${esc(name)}" tabindex="0" role="button">
        <span class="tree-caret ${expanded ? "open" : ""}">${icon("chevronRight")}</span>
        ${icon("database")}
        <span class="tree-name">${esc(name)}</span>
        <span class="tree-meta">${esc(count)}</span>
      </div>`);
    if (!expanded) { continue; }
    if (loading) {
      rows.push(`<div class="tree-loading">${t("正在扫描键…")}</div>`);
      continue;
    }
    if (!keys.length) {
      rows.push(`<div class="tree-loading">${state.filter ? t("没有匹配的键") : t("没有键")}</div>`);
      continue;
    }
    for (const item of keys) {
      rows.push(`
        <div class="tree-row table-row ${state.redis.current?.key === item.key && state.redis.current?.group === name ? "on" : ""}" data-action="redis-key" data-group="${esc(name)}" data-key="${esc(item.key)}" data-type="${esc(item.type || "")}" tabindex="0" role="button" title="${esc(item.key)}">
          ${icon("key")}
          <span class="tree-name">${esc(item.key)}</span>
          <span class="tree-meta">${esc(item.type || "")}</span>
        </div>`);
    }
    if (state.redis.hasMore.get(name)) {
      rows.push(`<div class="tree-row redis-more" data-action="redis-more" data-group="${esc(name)}" tabindex="0" role="button"><span class="tree-name">${t("加载更多键…")}</span></div>`);
    }
  }

  const empty = state.redis.groups.length
    ? `<div class="sec-empty">${t("没有匹配的键分组")}</div>`
    : `<div class="sec-empty">${state.redis.loaded ? t("当前库没有可浏览的键分组。") : t("正在读取 Redis 键分组…")}</div>`;
  const actions = `<button class="ibtn" type="button" data-action="refresh-redis" title="${t("刷新键分组")}">${icon("refresh")}</button>`;
  return sectionShell(
    "schema",
    "Keys",
    `${renderDatabasePicker(conn)}${rows.join("") || empty}`,
    `<span class="sec-count">${state.redis.groups.length}</span>`,
    "schema",
    isSectionCollapsed("schema") ? "chevronRight" : "chevronDown",
    actions,
  );
}

/** 判断某个左栏分区是否处于折叠状态。 */
function isSectionCollapsed(section) {
  return state.sectionCollapsed.has(section);
}

/** 通用分区外壳；所有分区统一使用右箭头，展开时旋转 90 度。 */
function sectionShell(section, title, body, extra = "", className = section, caret = "", actions = "") {
  const collapsed = isSectionCollapsed(section);
  const open = caret ? caret === "chevronDown" : !collapsed;
  return `
    <section class="sec ${className}-sec ${collapsed ? "collapsed" : ""}">
      <div class="sec-head">
        <button class="sec-toggle" type="button" data-action="toggle-section" data-section="${section}">
          <span class="sec-caret ${open ? "open" : ""}">${icon("chevronRight")}</span>${title}${extra}
        </button>
        ${actions ? `<div class="sec-actions">${actions}</div>` : ""}
      </div>
      <div class="sec-body">${body}</div>
    </section>`;
}

/** 更新编辑器目标与连接状态信息。 */
function updateContext() {
  const conn = activeConnection();

  const target = conn
    ? `${conn.type}${state.currentDatabase ? ` · ${state.currentDatabase}` : ""}`
    : t("未选择连接");
  dom.editorTarget.textContent = target;
  dom.editorDialect.innerHTML = conn ? editorSyntaxBadge(conn) : "";
  if (!conn?.connected) {
    setStatus(state.query.running ? "run" : "idle", state.query.running ? t("执行中") : t("未连接"));
  } else if (!state.query.running) {
    setStatus("ok", `${conn.name} ${t("已连接")}`);
  }
  // 对话栏据此刷新底部的连接上下文提示，不直接读取页面内部状态。
  window.dispatchEvent(new CustomEvent("sqlens:connection-changed"));
}

/**
 * 生成编辑器右下角的语法类型图标。
 *
 * 复用连接品牌彩色图标；未连接或未知类型保持原有文本展示。
 */
function editorSyntaxBadge(conn) {
  const type = normalizeConnectionIconType(conn?.type);
  const hasSyntaxHelp = Boolean(NATIVE_SYNTAX_EXAMPLES[type]);
  if (!CONNECTION_ICON_TYPES.has(type)) {
    return conn ? esc(conn.type.toUpperCase()) : "";
  }
  const mediaBase = (typeof window !== "undefined" && window.__MEDIA_BASE__) || "assets/icons";
  if (!hasSyntaxHelp) {
  return `<span class="syntax-badge disabled" title="${esc(t("暂无官方语法样例"))}">
      <img src="${esc(`${mediaBase}/db-${type}-grey.svg`)}" alt="" aria-hidden="true">
    </span>`;
  }
  return `<button class="syntax-badge" id="syntaxBadge" type="button" data-type="${esc(type)}" title="${esc(t("查看官方语法样例"))}" aria-label="${esc(t("查看官方语法样例"))}">
    <img src="${esc(`${mediaBase}/db-${type}.svg`)}" alt="" aria-hidden="true">
  </button>`;
}

/**
 * 展示数据源官方语法样例浮层。
 *
 * 点击示例插入当前编辑器；浮层不会覆盖样例内容，边界不足时向内收拢。
 */
function openSyntaxHelp(button) {
  const type = normalizeConnectionIconType(button.dataset.type);
  const guide = NATIVE_SYNTAX_EXAMPLES[type];
  if (!guide) { return; }
  closeSyntaxHelp();
  const label = t(guide.label);
  console.info("[sqlens] open native syntax help", type);
  const element = document.createElement("div");
  element.className = "syntax-help";
  element.setAttribute("role", "menu");
  element.innerHTML = `
    <div class="syntax-help-head">
      <b>${esc(label)}</b>
      <button class="ibtn" type="button" data-syntax-close title="${esc(t("关闭"))}">${icon("close")}</button>
    </div>
    <p class="syntax-help-note">${esc(t(guide.note))}</p>
    <div class="syntax-help-list">
      ${guide.examples.map((example, index) => `
        <div class="syntax-example">
          <div class="syntax-example-head">
            <span>${esc(t(example.title))}</span>
            <button class="btn ghost sm" type="button" data-syntax-insert="${index}">${esc(t("插入"))}</button>
          </div>
          <pre class="syntax-code">${esc(example.command)}</pre>
        </div>
      `).join("")}
    </div>`;
  document.body.appendChild(element);

  const rect = element.getBoundingClientRect();
  const source = button.getBoundingClientRect();
  const left = Math.min(source.left, window.innerWidth - rect.width - 8);
  const bottom = Math.max(8, source.top - Math.min(rect.height, 320) - 8);
  element.style.left = `${Math.max(8, left)}px`;
  element.style.top = `${bottom}px`;
  element.dataset.badgeType = type;
  element.querySelector("[data-syntax-close]")?.addEventListener("click", closeSyntaxHelp);
  element.addEventListener("click", event => {
    const insertButton = event.target.closest("[data-syntax-insert]");
    if (!insertButton) { return; }
    const example = guide.examples[Number(insertButton.dataset.syntaxInsert)];
    if (example) { editor?.insert(example.command); }
    closeSyntaxHelp();
  });
}

/** 关闭语法样例浮层。 */
function closeSyntaxHelp() {
  if (document.querySelector(".syntax-help")) {
    console.info("[sqlens] 关闭语法样例浮层");
  }
  document.querySelector(".syntax-help")?.remove();
}

/* ── 连接与 Schema 操作 ───────────────────────────────────── */

/** 读取连接列表。 */
async function loadConnections() {
  const data = await api("/connections");
  state.connections = data.connections || [];
  state.activeId = data.activeId || "";
  syncConnectionGroups();
  renderRail();
  updateContext();
}

/** 各数据库类型的默认端口，切换类型时用于带出合理初始值。 */
const CONNECTION_DEFAULT_PORTS = {
  mysql: 3306,
  mariadb: 3306,
  postgresql: 5432,
  redis: 6379,
  mongodb: 27017,
  mssql: 1433,
  clickhouse: 8123,
  elasticsearch: 9200,
  sqlite: 0,
};

/** 连接表单支持的数据库类型及显示名。 */
const CONNECTION_TYPE_OPTIONS = [
  ["mysql", "MySQL"],
  ["mariadb", "MariaDB"],
  ["postgresql", "PostgreSQL"],
  ["sqlite", "SQLite"],
  ["redis", "Redis"],
  ["mongodb", "MongoDB"],
  ["mssql", "SQL Server"],
  ["clickhouse", "ClickHouse"],
  ["elasticsearch", "Elasticsearch"],
];

/** 判断连接类型是否使用本地文件而非网络地址。 */
function isFileType(type) {
  return /^(sqlite|duckdb)$/i.test(String(type || ""));
}

/** 生成连接表单中的一个输入行。 */
function connField(label, key, value, options = {}) {
  const type = options.type || "text";
  const attrs = [
    `class="${type === "number" ? "num-input" : "text-input"}"`,
    `data-field="${key}"`,
    `type="${type}"`,
    `value="${esc(value ?? "")}"`,
    options.placeholder ? `placeholder="${esc(options.placeholder)}"` : "",
    options.autocomplete ? `autocomplete="${esc(options.autocomplete)}"` : "",
    options.spellcheck === false ? 'spellcheck="false"' : "",
    options.rows ? `rows="${Number(options.rows)}"` : "",
  ].filter(Boolean).join(" ");
  const control = type === "textarea"
    ? `<textarea ${attrs}>${esc(value ?? "")}</textarea>`
    : `<input ${attrs}>`;
  return `
    <label class="conn-field">
      <span class="field-label">${esc(label)}</span>
      ${control}
    </label>`;
}

/** 生成连接表单中的下拉行。 */
function connSelect(label, key, options, value) {
  return `
    <label class="conn-field">
      <span class="field-label">${esc(label)}</span>
      <select class="text-input" data-field="${key}">
        ${options.map(([optionValue, text]) =>
          `<option value="${esc(optionValue)}" ${String(value) === optionValue ? "selected" : ""}>${esc(text)}</option>`).join("")}
      </select>
    </label>`;
}

/** 生成连接表单中的开关行。 */
function connSwitch(label, key, checked) {
  return `
    <div class="field conn-switch">
      <div class="field-main">
        <div class="field-label">${esc(label)}</div>
      </div>
      <label class="switch"><input type="checkbox" data-field="${key}" ${checked ? "checked" : ""}><i></i></label>
    </div>`;
}

/**
 * 读取连接类型专属配置。
 *
 * 页面提交前统一序列化 options，页面中不展示的类型保持原值；这样既能支持
 * Redis 的集群与哨兵、MongoDB 的连接串，又不影响编辑时的既有高级配置。
 */
function readConnectionOptions(type, connection) {
  const value = key => dom.modal.querySelector(`[data-field="${key}"]`);
  const text = key => String(value(key)?.value ?? "").trim();
  const secret = key => String(value(key)?.value ?? "");
  const checked = key => Boolean(value(key)?.checked);
  const options = { ...(connection.options || {}) };
  const normalizedType = normalizeConnectionIconType(type);

  if (normalizedType === "redis") {
    options.redisMode = text("redisMode") || "standalone";
    options.redisNodes = text("redisNodes").split("\n").map(node => node.trim()).filter(Boolean);
    if (options.redisMode === "sentinel") {
      options.redisSentinelName = text("redisSentinelName");
    } else {
      delete options.redisSentinelName;
    }
  }
  if (normalizedType === "mongodb") {
    options.connectionString = text("connectionString");
    options.authSource = text("authSource");
      if (options.connectionString) {
        const explicitPassword = options.connectionString.match(/:\/\/[^:@/]+:([^@/]+)@/)?.[1];
        if (explicitPassword) { options.connectionString = options.connectionString.replace(explicitPassword, "{{PASSWORD}}"); }
      }
  }
  if (normalizedType === "elasticsearch") {
    options.cloudId = text("cloudId");
    if (secret("apiKey")) { options.apiKey = secret("apiKey"); }
  }
  if (normalizedType === "clickhouse") {
    options.tls = checked("chTls");
  }
  if (normalizedType === "mssql") {
    options.encrypt = checked("mssqlEncrypt");
    options.trustServerCertificate = checked("mssqlTrustCert");
    options.authentication = text("mssqlAuth");
    if (options.authentication === "ntlm") {
      options.domain = text("mssqlDomain");
    } else {
      delete options.domain;
    }
    if (options.authentication.startsWith("azure-active-directory")) {
      options.clientId = text("mssqlClientId");
      options.tenantId = text("mssqlTenantId");
      if (secret("mssqlClientSecret")) { options.clientSecret = secret("mssqlClientSecret"); }
    } else {
      delete options.clientId;
      delete options.tenantId;
      delete options.clientSecret;
    }
  }
  if (normalizedType === "redis") {
    options.tls = checked("redisTls");
  }
  if (normalizedType === "elasticsearch") {
    options.tlsVerify = !checked("esSkipTlsVerify");
  }

  console.info("[sqlens] read connection options", normalizedType, Object.keys(options));
  return options;
}

/**
 * 读取连接表单当前填写的值。
 *
 * 密码类字段按需保留原值或清除，类型专属参数统一写入 options。
 */
function readConnectionForm(connection = {}) {
  const value = key => dom.modal.querySelector(`[data-field="${key}"]`);
  const text = key => String(value(key)?.value ?? "").trim();
  const secret = key => String(value(key)?.value ?? "");
  const checked = key => Boolean(value(key)?.checked);
  const type = text("type") || "mysql";

  const body = {
    name: text("name"),
    type,
    group: text("group"),
    color: text("color"),
    host: text("host"),
    port: Number(text("port")) || 0,
    username: text("username"),
    database: text("database"),
    filepath: text("filepath"),
    options: readConnectionOptions(type, connection),
    ssl: { mode: text("sslMode") || "preferred" },
    ssh: {
      enabled: checked("sshEnabled"),
      host: text("sshHost"),
      port: Number(text("sshPort")) || 22,
      username: text("sshUsername"),
      authMethod: text("sshAuthMethod") || "password",
      privateKeyPath: text("sshPrivateKeyPath"),
    },
  };

  // 密码留空表示保留已保存凭据，勾选清除时才发送 null。
  if (checked("clearPassword")) { body.password = null; }
  else if (secret("password")) { body.password = secret("password"); }
  if (checked("clearSshPassword")) { body.ssh.password = null; }
  else if (secret("sshPassword")) { body.ssh.password = secret("sshPassword"); }
  if (checked("clearSshPassphrase")) { body.ssh.passphrase = null; }
  else if (secret("sshPassphrase")) { body.ssh.passphrase = secret("sshPassphrase"); }

  if (isFileType(type)) {
    body.database = body.filepath;
  }
  return body;
}

/**
 * 打开连接表单。
 *
 * 新增时使用空表单与默认端口；编辑时先读取脱敏配置，密码框保持为空，
 * 由占位文案提示“留空不修改”。
 *
 * @param {{mode:"create"|"edit", id?:string}} options
 */
async function openConnectionForm(options) {
  let connection = {
    name: "",
    type: "mysql",
    group: "",
    color: "",
    host: "127.0.0.1",
    port: 3306,
    username: "",
    database: "",
    filepath: "",
    ssl: { mode: "preferred" },
    ssh: { enabled: false, host: "", port: 22, username: "", authMethod: "password", privateKeyPath: "~/.ssh/id_rsa" },
    hasPassword: false,
  };
  if (options.mode === "edit") {
    try {
      const data = await api(`/connections/${encodeURIComponent(options.id)}`);
      connection = data.connection;
    } catch (error) {
      toast(error.message || String(error), "err");
      return;
    }
  }

  const ssh = connection.ssh || {};
  const secretHint = connection.hasPassword ? t("已保存，留空不修改") : t("未设置");
  dom.modal.classList.add("conn-modal");
  dom.modal.innerHTML = `
    <div class="modal-head">${options.mode === "edit" ? t("编辑连接") : t("新增连接")}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body">
      <div class="conn-grid">
        ${connField(t("名称"), "name", connection.name, { placeholder: t("例如：生产订单库") })}
        ${connSelect(t("类型"), "type", CONNECTION_TYPE_OPTIONS, connection.type)}
        ${connField(t("分组"), "group", connection.group, { placeholder: t("未分组") })}
        ${connField(t("颜色"), "color", connection.color, { placeholder: "#4c8dff" })}
      </div>
      <div class="conn-grid conn-net">
        ${connField(t("主机"), "host", connection.host, { placeholder: "127.0.0.1", spellcheck: false })}
        ${connField(t("端口"), "port", connection.port, { type: "number" })}
        ${connField(t("用户名"), "username", connection.username, { autocomplete: "off", spellcheck: false })}
        ${connField(t("密码"), "password", "", { type: "password", placeholder: secretHint, autocomplete: "new-password" })}
        ${connField(t("默认数据库"), "database", connection.database, { spellcheck: false })}
        ${connSelect(t("SSL 模式"), "sslMode", [
          ["disabled", t("禁用")],
          ["preferred", t("优先")],
          ["required", t("必需")],
          ["verify-ca", t("校验 CA")],
          ["verify-full", t("完整校验")],
        ], connection.ssl?.mode || "preferred")}
      </div>
      <div class="conn-grid conn-file" hidden>
        ${connField(t("数据库文件"), "filepath", connection.filepath || connection.database, { placeholder: "/path/to/database.db", spellcheck: false })}
      </div>
      <div class="conn-type-options">
        <div class="conn-grid conn-redis" hidden>
          ${connSelect(t("Redis 模式"), "redisMode", [
            ["standalone", t("单机")],
            ["cluster", t("集群")],
            ["sentinel", t("哨兵")],
          ], connection.options?.redisMode || "standalone")}
          ${connField(t("集群/哨兵节点（每行 host:port）"), "redisNodes", (connection.options?.redisNodes || []).join("\n"), { type: "textarea", rows: 4, placeholder: "127.0.0.1:7000\n127.0.0.1:7001", spellcheck: false })}
          ${connField(t("哨兵主节点名称"), "redisSentinelName", connection.options?.redisSentinelName || "", { placeholder: "mymaster", spellcheck: false })}
          <div class="conn-check"><label><input type="checkbox" data-field="redisTls" ${connection.options?.tls ? "checked" : ""}> ${t("启用 TLS")}</label></div>
        </div>
        <div class="conn-grid conn-mongodb" hidden>
          ${connField(t("连接字符串（可选）"), "connectionString", connection.options?.connectionString || "", { placeholder: "mongodb+srv://cluster.example.com/db", spellcheck: false })}
          ${connField(t("认证源（可选）"), "authSource", connection.options?.authSource || "", { placeholder: "admin", spellcheck: false })}
        </div>
        <div class="conn-grid conn-elasticsearch" hidden>
          ${connField(t("Cloud ID（可选）"), "cloudId", connection.options?.cloudId || "", { placeholder: "deployment:base64...", spellcheck: false })}
          ${connField(t("API Key（可选）"), "apiKey", "", { type: "password", placeholder: connection.options?.apiKey ? t("已保存，留空不修改") : t("未设置"), autocomplete: "new-password" })}
          <div class="conn-check"><label><input type="checkbox" data-field="esSkipTlsVerify" ${connection.options?.tlsVerify === false ? "checked" : ""}> ${t("跳过证书校验")}</label></div>
        </div>
        <div class="conn-grid conn-clickhouse" hidden>
          <div class="conn-check"><label><input type="checkbox" data-field="chTls" ${connection.options?.tls ? "checked" : ""}> ${t("使用 HTTPS")}</label></div>
        </div>
        <div class="conn-grid conn-mssql" hidden>
          ${connSelect(t("认证方式"), "mssqlAuth", [
            ["sql", t("SQL Server 身份验证")],
            ["ntlm", "Windows（NTLM）"],
            ["azure-active-directory-service-principal-secret", t("Azure AD（服务主体）")],
          ], connection.options?.authentication || "sql")}
          ${connField(t("域（NTLM）"), "mssqlDomain", connection.options?.domain || "", { placeholder: "MYDOMAIN", spellcheck: false })}
          ${connField(t("客户端 ID（Azure AD）"), "mssqlClientId", connection.options?.clientId || "", { spellcheck: false })}
          ${connField(t("租户 ID（Azure AD）"), "mssqlTenantId", connection.options?.tenantId || "", { spellcheck: false })}
          ${connField(t("客户端密钥（Azure AD）"), "mssqlClientSecret", "", { type: "password", placeholder: connection.options?.clientSecret ? t("已保存，留空不修改") : t("未设置"), autocomplete: "new-password" })}
          <div class="conn-check"><label><input type="checkbox" data-field="mssqlEncrypt" ${connection.options?.encrypt !== false ? "checked" : ""}> ${t("加密连接")}</label></div>
          <div class="conn-check"><label><input type="checkbox" data-field="mssqlTrustCert" ${connection.options?.trustServerCertificate ? "checked" : ""}> ${t("信任服务器证书")}</label></div>
        </div>
      </div>
      <label class="conn-check conn-clear-pass">
        <input type="checkbox" data-field="clearPassword"> ${t("清除已保存的密码")}
      </label>
      <div class="conn-section-title">${t("SSH 隧道")}</div>
      ${connSwitch(t("启用 SSH 隧道"), "sshEnabled", ssh.enabled)}
      <div class="conn-grid conn-ssh" ${ssh.enabled ? "" : "hidden"}>
        ${connField(t("SSH 主机"), "sshHost", ssh.host, { placeholder: t("跳板机地址"), spellcheck: false })}
        ${connField(t("SSH 端口"), "sshPort", ssh.port || 22, { type: "number" })}
        ${connField(t("SSH 用户名"), "sshUsername", ssh.username, { autocomplete: "off", spellcheck: false })}
        ${connSelect(t("认证方式"), "sshAuthMethod", [
          ["password", t("密码")],
          ["privateKey", t("私钥")],
          ["agent", "SSH Agent"],
        ], ssh.authMethod || "password")}
        ${connField(t("SSH 密码"), "sshPassword", "", { type: "password", placeholder: ssh.hasPassword ? t("已保存，留空不修改") : t("未设置"), autocomplete: "new-password" })}
        ${connField(t("私钥路径"), "sshPrivateKeyPath", ssh.privateKeyPath, { placeholder: "~/.ssh/id_rsa", spellcheck: false })}
        ${connField(t("私钥口令"), "sshPassphrase", "", { type: "password", placeholder: ssh.hasPassphrase ? t("已保存，留空不修改") : t("未设置"), autocomplete: "new-password" })}
      </div>
      <label class="conn-check conn-ssh" ${ssh.enabled ? "" : "hidden"}>
        <input type="checkbox" data-field="clearSshPassword"> ${t("清除已保存的 SSH 密码")}
      </label>
      <label class="conn-check conn-ssh" ${ssh.enabled ? "" : "hidden"}>
        <input type="checkbox" data-field="clearSshPassphrase"> ${t("清除已保存的私钥口令")}
      </label>
      <p class="modal-note conn-hint">${t("连接配置与 VS Code 扩展共用")} <b>~/.config/sqlens/connections.json</b>${t("，密码不会回填到页面。")}</p>
    </div>
    <div class="modal-foot">
      <span class="conn-test-result" id="connTestResult"></span>
      <button class="btn ghost" type="button" id="connTest">${t("测试连接")}</button>
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn primary" type="button" id="connSave">${t("保存")}</button>
    </div>`;
  // 连接表单为持久弹窗：点击遮罩不再关闭，避免误操作丢失填写内容。
  dom.modalScrim.hidden = false;
  console.log("[sqlens] 打开连接表单", options.mode, options.id || "new");

  /** 根据当前类型切换网络字段与文件字段。 */
  const syncTypeFields = () => {
    const type = String(dom.modal.querySelector('[data-field="type"]').value || "mysql");
    const normalizedType = normalizeConnectionIconType(type);
    const fileMode = isFileType(type);
    dom.modal.querySelector(".conn-net").hidden = fileMode;
    dom.modal.querySelector(".conn-file").hidden = !fileMode;
    for (const key of ["redis", "mongodb", "elasticsearch", "clickhouse", "mssql"]) {
      const node = dom.modal.querySelector(`.conn-${key}`);
      if (node) { node.hidden = normalizedType !== key; }
    }
    if (normalizedType === "redis") {
      const mode = dom.modal.querySelector('[data-field="redisMode"]')?.value || "standalone";
      dom.modal.querySelector('[data-field="redisNodes"]').closest(".conn-field").hidden = mode === "standalone";
      const sentinel = dom.modal.querySelector('[data-field="redisSentinelName"]').closest(".conn-field");
      sentinel.hidden = mode !== "sentinel";
    }
    if (normalizedType === "mssql") {
      const auth = dom.modal.querySelector('[data-field="mssqlAuth"]')?.value || "sql";
      const secretFields = ["mssqlDomain", "mssqlClientId", "mssqlTenantId", "mssqlClientSecret"];
      for (const key of secretFields) {
        dom.modal.querySelector(`[data-field="${key}"]`).closest(".conn-field").hidden =
          !(auth === "ntlm" && key === "mssqlDomain") &&
          !(auth.startsWith("azure-active-directory") && ["mssqlClientId", "mssqlTenantId", "mssqlClientSecret"].includes(key));
      }
    }
    console.info("[sqlens] connection form type fields", normalizedType);
  };

  /** 切换 SSH 开关时同步展开隧道字段。 */
  const syncSshFields = () => {
    const enabled = dom.modal.querySelector('[data-field="sshEnabled"]').checked;
    for (const node of dom.modal.querySelectorAll(".conn-ssh")) { node.hidden = !enabled; }
  };

  dom.modal.querySelector('[data-field="type"]').addEventListener("change", event => {
    const type = event.target.value;
    const portInput = dom.modal.querySelector('[data-field="port"]');
    const previousDefault = CONNECTION_DEFAULT_PORTS[connection.type];
    if (!portInput.value || Number(portInput.value) === previousDefault) {
      portInput.value = CONNECTION_DEFAULT_PORTS[type] ?? 0;
    }
    connection.type = type;
    syncTypeFields();
  });
  dom.modal.querySelector('[data-field="redisMode"]').addEventListener("change", syncTypeFields);
  dom.modal.querySelector('[data-field="mssqlAuth"]').addEventListener("change", syncTypeFields);
  dom.modal.querySelector('[data-field="sshEnabled"]').addEventListener("change", syncSshFields);
  syncTypeFields();

  /** 调用测试接口，结果直接显示在弹窗底部。 */
  dom.modal.querySelector("#connTest").addEventListener("click", async event => {
    const button = event.currentTarget;
    const output = dom.modal.querySelector("#connTestResult");
    button.disabled = true;
    output.textContent = t("测试中…");
    output.dataset.state = "";
    try {
      const body = readConnectionForm(connection);
      const result = await api("/connections/test", {
        method: "POST",
        body: options.mode === "edit" ? { ...body, id: options.id } : body,
      });
      output.textContent = result.success ? (result.message || t("连接成功")) : (result.message || t("连接失败"));
      output.dataset.state = result.success ? "ok" : "err";
    } catch (error) {
      output.textContent = error.message || String(error);
      output.dataset.state = "err";
    } finally {
      button.disabled = false;
    }
  });

  /** 保存连接；编辑活动连接时按需重新建连。 */
  dom.modal.querySelector("#connSave").addEventListener("click", async event => {
    const button = event.currentTarget;
      const body = readConnectionForm(connection);
    if (!body.name) {
      toast(t("连接名称不能为空"), "err");
      dom.modal.querySelector('[data-field="name"]').focus();
      return;
    }
    button.disabled = true;
    try {
      const wasActive = options.mode === "edit" && state.activeId === options.id;
      const wasConnected = wasActive && Boolean(state.connections.find(item => item.id === options.id)?.connected);
      if (options.mode === "edit") {
        await api(`/connections/${encodeURIComponent(options.id)}`, { method: "PUT", body });
      } else {
        await api("/connections", { method: "POST", body });
      }
      closeModal();
      await loadConnections();
      if (wasActive && wasConnected) {
        await connectConnection(options.id, { silent: true })
          .catch(error => toast(`${t("连接已保存，但重新连接失败：")}${error.message || error}`, "err"));
      }
      toast(options.mode === "edit" ? t("连接已更新") : t("连接已新增"), "ok");
    } catch (error) {
      toast(error.message || String(error), "err");
    } finally {
      button.disabled = false;
    }
  });

  dom.modal.querySelector('[data-field="name"]').focus();
}

/**
 * 删除连接。
 *
 * 删除前要求确认；若删除的是当前活动连接，同时清空页面中的库表上下文。
 */
function deleteConnection(id) {
  const conn = state.connections.find(item => item.id === id);
  if (!conn) { return; }
  openConfirm({
    title: t("删除连接"),
    message: `${t("确定删除「")}${conn.name}${t("」？该操作只删除连接配置，不会修改数据库。")}`,
    confirmText: t("删除"),
    onConfirm: async () => {
      const wasActive = state.activeId === id;
      await api(`/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
      // 删除后同步清理选中态，避免左栏高亮指向已不存在的连接。
      if (state.selectedConnectionId === id) { state.selectedConnectionId = ""; }
      if (wasActive) {
        state.activeId = "";
        state.databases = [];
        state.schemas = [];
        state.currentDatabase = "";
        state.tables.clear();
        state.columns.clear();
        state.schemaExpanded.clear();
        state.tableExpanded.clear();
        state.tableGroupsCollapsed.clear();
        state.selectedTable = null;
        state.query.result = null;
        state.query.error = "";
        state.query.sql = "";
        dom.consoleMeta.textContent = "";
      }
      closeModal();
      await loadConnections();
      renderConsole();
      toast(t("连接已删除"), "ok");
    },
  });
}

/**
 * 新建连接分组。
 *
 * 空分组没有连接可供聚合，需单独写入页面存储；名称与已有分组重复时
 * 直接展开该分组，不重复创建。
 */
function createConnectionGroup() {
  openPrompt({
    title: t("新建分组"),
    label: t("分组名称"),
    placeholder: t("例如：生产环境"),
    confirmText: t("创建"),
    onConfirm: async name => {
      if (state.declaredGroups.has(name)) {
        toast(t("分组已存在"), "err");
        return;
      }
      const groups = new Set(state.declaredGroups);
      groups.add(name);
      state.declaredGroups = groups;
      saveDeclaredGroups(groups);
      state.knownGroups.add(name);
      state.groupCollapsed.delete(name);
      closeModal();
      renderRail();
      toast(`${t("已创建分组「")}${name}${t("」")}`, "ok");
    },
  });
}

/** 生成导入预览条目中的一行。 */
function importPreviewRow(item, selected, edit) {
  const name = edit?.name ?? item.name;
  const group = edit?.group ?? item.group ?? "";
  const address = item.filepath || [item.host, item.port].filter(value => value != null && value !== "").join(":");
  const detail = [address, item.username, item.database].filter(Boolean).join(" · ");
  const warnings = item.issues || [];
  return `
    <div class="imp-row ${selected ? "on" : ""}" data-index="${item.index}">
      <label class="imp-check">
        <input type="checkbox" data-imp-select="${item.index}" ${selected ? "checked" : ""}>
      </label>
      <div class="imp-main">
        <div class="imp-head">
          <span class="imp-type">${esc(item.type)}</span>
          <span class="imp-name">${esc(name)}</span>
          ${item.hasPassword ? `<span class="imp-badge">${t("含密码")}</span>` : ""}
          ${warnings.length ? `<span class="imp-warn" title="${esc(warnings.join("\n"))}">⚠ ${warnings.length}</span>` : ""}
        </div>
        ${detail ? `<div class="imp-detail">${esc(detail)}</div>` : ""}
        ${selected ? `
          <div class="imp-edit">
            <label class="imp-field">
              <span class="field-label">${t("名称")}</span>
              <input class="text-input" type="text" data-imp-name="${item.index}" value="${esc(name)}" autocomplete="off" spellcheck="false">
            </label>
            <label class="imp-field">
              <span class="field-label">${t("分组")}</span>
              <input class="text-input" type="text" data-imp-group="${item.index}" value="${esc(group)}" placeholder="${t("未分组")}" autocomplete="off" spellcheck="false">
            </label>
          </div>` : ""}
        ${selected && warnings.length ? `<div class="imp-issues">${esc(warnings.join(" · "))}</div>` : ""}
      </div>
    </div>`;
}

/**
 * 打开连接导入弹窗。
 *
 * 支持粘贴文本或选择本地文件；解析后展示脱敏预览，允许逐条勾选、
 * 修改名称与分组，确认后由 daemon 统一写入共享连接文件。
 */
function openImportConnections() {
  let step = "source";
  let text = "";
  let preview = null;
  let selected = new Set();
  let edits = {};
  let defaultGroup = "";
  let busy = false;

  /** 按当前步骤重绘弹窗内容。 */
  const render = () => {
    dom.modal.classList.add("import-modal");
    if (step === "preview" && preview) {
      const warningCount = preview.items.reduce((sum, item) => sum + (item.issues?.length || 0), 0);
      const rows = preview.items.map(item =>
        importPreviewRow(item, selected.has(item.index), edits[item.index])).join("");
      dom.modal.innerHTML = `
        <div class="modal-head">${t("导入连接")}
          <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
        </div>
        <div class="modal-body">
          <div class="imp-meta">
            <span>${t("来源：")}${esc(preview.formatLabel || preview.format)} ${t("· 共")} ${preview.items.length} ${t("条")}</span>
            ${warningCount ? `<span class="imp-warn">⚠ ${warningCount} ${t("条警告")}</span>` : ""}
          </div>
          <div class="imp-list">${rows || `<div class="sec-empty">${t("没有可导入的连接")}</div>`}</div>
          ${preview.droppedIssues?.length ? `
            <div class="imp-dropped">
              <div class="imp-dropped-title">${t("已忽略")} ${preview.droppedIssues.length} ${t("条记录")}</div>
              ${preview.droppedIssues.map(issue => `<div>${esc(issue)}</div>`).join("")}
            </div>` : ""}
        </div>
        <div class="modal-foot">
          <span class="imp-summary">${t("已选")} ${selected.size} / ${preview.items.length}</span>
          <button class="btn ghost" type="button" id="impBack">${t("上一步")}</button>
          <button class="btn primary" type="button" id="impCommit" ${selected.size ? "" : "disabled"}>${t("导入")} ${selected.size} ${t("条")}</button>
        </div>`;
      dom.modal.querySelector("#impBack").addEventListener("click", () => {
        step = "source";
        render();
      });
      dom.modal.querySelector("#impCommit").addEventListener("click", () => { void commit(); });
      for (const input of dom.modal.querySelectorAll("[data-imp-select]")) {
        input.addEventListener("change", event => {
          const index = Number(event.target.dataset.impSelect);
          if (event.target.checked) { selected.add(index); } else { selected.delete(index); }
          render();
        });
      }
      for (const input of dom.modal.querySelectorAll("[data-imp-name], [data-imp-group]")) {
        input.addEventListener("input", event => {
          const isName = event.target.dataset.impName !== undefined;
          const index = Number(isName ? event.target.dataset.impName : event.target.dataset.impGroup);
          if (!Number.isInteger(index) || index < 0) { return; }
          const item = preview.items.find(entry => entry.index === index);
          const current = edits[index] || { name: item?.name ?? "", group: item?.group ?? "" };
          edits[index] = isName
            ? { ...current, name: event.target.value }
            : { ...current, group: event.target.value };
        });
      }
      return;
    }

    dom.modal.innerHTML = `
      <div class="modal-head">${t("导入连接")}
        <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
      </div>
      <div class="modal-body">
        <p class="modal-note">${t("支持 sqlens JSON、连接 URI、CSV / TSV、.env、Spring 配置以及 DBeaver、DataGrip、Navicat、TablePlus 导出文件。")}</p>
        <label class="imp-file">
          <input type="file" id="impFile" accept=".json,.csv,.tsv,.txt,.env,.ncx,.yml,.yaml,.properties">
          <span class="btn sm">${icon("upload")}${t("选择文件")}</span>
          <span class="imp-file-name">${text ? t("已读取内容，可在下方核对") : t("未选择文件")}</span>
        </label>
        <label class="prompt-field">
          <span class="field-label">${t("或粘贴连接内容")}</span>
          <textarea class="text-input imp-textarea" id="impText" rows="8" spellcheck="false" placeholder="${t("示例：mysql://user@host:3306/db&#10;或 DATABASE_URL=postgres://host/db")}">${esc(text)}</textarea>
        </label>
        <label class="prompt-field">
          <span class="field-label">${t("默认分组（可选）")}</span>
          <input class="text-input" type="text" id="impGroup" value="${esc(defaultGroup)}" placeholder="${t("留空则沿用文件中的分组")}" autocomplete="off" spellcheck="false">
        </label>
        ${preview?.error ? `<div class="imp-error">${esc(preview.error)}</div>` : ""}
      </div>
      <div class="modal-foot">
        <button class="btn ghost" type="button" data-close>${t("取消")}</button>
        <button class="btn primary" type="button" id="impPreview" ${text.trim() ? "" : "disabled"}>${t("预览")}</button>
      </div>`;

    const fileInput = dom.modal.querySelector("#impFile");
    const textarea = dom.modal.querySelector("#impText");
    const groupInput = dom.modal.querySelector("#impGroup");
    const previewButton = dom.modal.querySelector("#impPreview");
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) { return; }
      try {
        text = await file.text();
        defaultGroup = defaultGroup || groupFromFilename(file.name);
        render();
        toast(`${t("已读取")} ${file.name}`, "ok");
      } catch (error) {
        toast(error.message || String(error), "err");
      }
    });
    textarea.addEventListener("input", () => {
      text = textarea.value;
      previewButton.disabled = !text.trim();
    });
    groupInput.addEventListener("input", () => { defaultGroup = groupInput.value; });
    previewButton.addEventListener("click", () => { void parse(); });
  };

  /** 读取文件名推导默认分组，失败时返回空字符串。 */
  const groupFromFilename = name => {
    const base = String(name || "").replace(/\.[^.]+$/, "").trim();
    return base && !/^(connections?|export|data)$/i.test(base) ? base : "";
  };

  /** 调用预览接口，成功后进入预览步骤。 */
  const parse = async () => {
    if (busy) { return; }
    if (!text.trim()) {
      toast(t("请先粘贴连接内容或选择文件"), "err");
      return;
    }
    busy = true;
    try {
      const result = await api("/connections/import/preview", { method: "POST", body: { text } });
      preview = result;
      if (result.error) {
        toast(result.error, "err");
        render();
        return;
      }
      selected = new Set((result.items || []).map(item => item.index));
      edits = {};
      for (const item of result.items || []) {
        if (defaultGroup) {
          edits[item.index] = { name: item.name, group: defaultGroup };
        }
      }
      step = "preview";
      render();
    } catch (error) {
      toast(error.message || String(error), "err");
    } finally {
      busy = false;
    }
  };

  /** 提交勾选条目；成功后刷新连接列表并提示数量。 */
  const commit = async () => {
    if (busy || !preview) { return; }
    const picks = [...selected]
      .sort((left, right) => left - right)
      .map(index => {
        const item = preview.items.find(entry => entry.index === index);
        const edit = edits[index] || {};
        return {
          index,
          name: String(edit.name ?? item?.name ?? "").trim() || undefined,
          group: String(edit.group ?? item?.group ?? defaultGroup ?? "").trim() || undefined,
        };
      });
    if (!picks.length) {
      toast(t("请至少选择一条连接"), "err");
      return;
    }
    busy = true;
    const button = dom.modal.querySelector("#impCommit");
    if (button) { button.disabled = true; }
    try {
      const result = await api("/connections/import", { method: "POST", body: { text, picks } });
      closeModal();
      await loadConnections();
      toast(`${t("已导入")} ${result?.count ?? picks.length} ${t("条连接")}`, "ok");
    } catch (error) {
      toast(error.message || String(error), "err");
      if (button) { button.disabled = false; }
    } finally {
      busy = false;
    }
  };

  render();
  dom.modalScrim.hidden = false;
}

/**
 * 打开连接导出弹窗。
 *
 * 默认导出全部连接且不包含密码；勾选“包含密码”时先要求二次确认，
 * 避免明文凭据在无提示的情况下落盘。
 */
function openExportConnections() {
  if (!state.connections.length) {
    toast(t("还没有可导出的连接"), "err");
    return;
  }
  let selected = new Set(state.connections.map(item => item.id));
  let includePasswords = false;
  let confirmingSecrets = false;
  let busy = false;

  /** 按当前勾选状态重绘导出弹窗。 */
  const render = () => {
    const rows = state.connections.map(item => `
      <label class="exp-row">
        <input type="checkbox" data-exp-id="${esc(item.id)}" ${selected.has(item.id) ? "checked" : ""}>
        <span class="imp-type">${esc(item.type)}</span>
        <span class="imp-name">${esc(item.name)}</span>
        <span class="exp-group">${esc(connectionGroupName(item))}</span>
      </label>`).join("");
    dom.modal.classList.add("import-modal");
    dom.modal.innerHTML = `
      <div class="modal-head">${t("导出连接")}
        <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
      </div>
      <div class="modal-body">
        <p class="modal-note">${t("导出为 sqlens JSON，可在其他机器或 VS Code 扩展中导入。")}</p>
        <div class="exp-list">${rows}</div>
        <label class="conn-check exp-secret">
          <input type="checkbox" id="expPasswords" ${includePasswords ? "checked" : ""}>
          ${t("包含密码与 SSH 凭据（明文保存，请谨慎使用）")}
        </label>
        ${confirmingSecrets ? `
          <div class="imp-error exp-confirm">
            <div>${t("导出文件会包含数据库密码与 SSH 凭据，任何拿到文件的人都能读取。")}</div>
            <div class="exp-confirm-actions">
              <button class="btn sm ghost" type="button" id="expSecretCancel">${t("取消")}</button>
              <button class="btn sm danger" type="button" id="expSecretOk">${t("确认包含明文密码")}</button>
            </div>
          </div>` : ""}
      </div>
      <div class="modal-foot">
        <span class="imp-summary">${t("已选")} ${selected.size} / ${state.connections.length}</span>
        <button class="btn ghost" type="button" data-close>${t("取消")}</button>
        <button class="btn primary" type="button" id="expSubmit" ${selected.size && !confirmingSecrets ? "" : "disabled"}>${t("导出")}</button>
      </div>`;
    dom.modal.querySelector("#expPasswords").addEventListener("change", event => {
      const input = event.target;
      if (!input.checked) {
        includePasswords = false;
        confirmingSecrets = false;
        render();
        return;
      }
      input.checked = false;
      confirmingSecrets = true;
      render();
    });
    dom.modal.querySelector("#expSecretCancel")?.addEventListener("click", () => {
      confirmingSecrets = false;
      render();
    });
    dom.modal.querySelector("#expSecretOk")?.addEventListener("click", () => {
      includePasswords = true;
      confirmingSecrets = false;
      render();
      toast(t("已启用明文凭据导出"), "err");
    });
    for (const input of dom.modal.querySelectorAll("[data-exp-id]")) {
      input.addEventListener("change", event => {
        const id = event.target.dataset.expId;
        if (event.target.checked) { selected.add(id); } else { selected.delete(id); }
        render();
      });
    }
    dom.modal.querySelector("#expSubmit").addEventListener("click", () => { void submit(); });
  };

  /** 调用导出接口并写入本机下载目录。 */
  const submit = async () => {
    if (busy || !selected.size) { return; }
    busy = true;
    const button = dom.modal.querySelector("#expSubmit");
    button.disabled = true;
    try {
      const ids = [...selected].join(",");
      const result = await api(`/connections/export?ids=${encodeURIComponent(ids)}&includePasswords=${includePasswords ? "true" : "false"}`);
      // 与查询结果导出共用 daemon 写盘，避免受限 iframe 静默丢弃下载。
      const file = await saveExportFile(result.filename, result.content);
      closeModal();
      toast(`${t("已导出")} ${result.count} ${t("条连接到")} ${file.directory || t("下载目录")}`, "ok");
    } catch (error) {
      toast(error.message || String(error), "err");
      button.disabled = false;
    } finally {
      busy = false;
    }
  };

  render();
  dom.modalScrim.hidden = false;
}

/**
 * 复制连接 URI。
 *
 * 默认不包含密码，复制结果可直接交给其他客户端或文档使用。
 */
async function copyConnectionUri(id) {
  const conn = state.connections.find(item => item.id === id);
  if (!conn) { return; }
  try {
    const data = await api(`/connections/${encodeURIComponent(id)}/uri`);
    await writeClipboard(data.uri || "", `${t("「")}${conn.name}${t("」的 URI")}`);
  } catch (error) {
    toast(error.message || t("复制失败，请检查剪贴板权限"), "err");
  }
}

/** 连接指定连接并加载数据库结构。 */
async function connectConnection(id, options = {}) {
  const conn = state.connections.find(item => item.id === id);
  if (!conn) { return; }
  if (!options.silent) { toast(`${t("正在连接")} ${conn.name}…`); }
  setStatus("run", t("连接中"));
  try {
    await api(`/connections/${encodeURIComponent(id)}/connect`, { method: "POST", retry: true });
    state.activeId = id;
    await loadConnections();
    await loadDatabaseContext();
    if (!options.silent) { toast(`${t("已连接")} ${conn.name}`, "ok"); }
  } catch (error) {
    setStatus("err", t("连接失败"));
    throw error;
  }
}

/** 断开连接并刷新状态。 */
async function disconnectConnection(id) {
  await api(`/connections/${encodeURIComponent(id)}/disconnect`, { method: "POST" });
  state.databases = [];
  state.schemas = [];
  state.tables.clear();
  state.columns.clear();
  state.schemaExpanded.clear();
  state.tableExpanded.clear();
  state.tableGroupsCollapsed.clear();
  await loadConnections();
  updateContext();
  renderRail();
}

/** 选择连接；未连接时先建立连接。 */
async function selectConnection(id) {
  const conn = state.connections.find(item => item.id === id);
  if (!conn) { return; }
  // 双击连接后保持该行选中态，便于左栏持续显示当前操作对象。
  state.selectedConnectionId = id;
  state.groupCollapsed.delete(connectionGroupName(conn));
  try {
    if (!conn.connected) {
      await connectConnection(id);
    } else {
      await api(`/connections/${encodeURIComponent(id)}/activate`, { method: "POST" });
      state.activeId = id;
      await loadConnections();
      await loadDatabaseContext();
    }
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/**
 * 把页面选中的数据库同步给 daemon 驱动。
 *
 * 页面连接后会自动选中一个库（沿用上次选择或取第一个），但 daemon 侧
 * 驱动仍停留在连接配置里的默认库（常为空）。不同步时执行 SQL 会报
 * "No database selected"，因此这里按需补一次切换请求。
 */
async function syncSelectedDatabase(conn) {
  if (!conn || !conn.connected || !state.currentDatabase) { return; }
  // 文件型连接与 Elasticsearch 没有 USE 语义，跳过。
  if (/^(sqlite|duckdb|elasticsearch)$/i.test(String(conn.type || ""))) { return; }
  if (conn.database === state.currentDatabase) { return; }
  try {
    await api(`/connections/${encodeURIComponent(conn.id)}/database`, {
      method: "POST",
      body: { database: state.currentDatabase },
    });
    conn.database = state.currentDatabase;
    console.info(`[sqlens] synced current database ${state.currentDatabase} for ${conn.name}`);
  } catch (error) {
    // 同步失败不阻断结构浏览；真正的错误会在执行 SQL 时暴露出来。
    console.warn(`[sqlens] sync current database failed: ${error.message || error}`);
  }
}

/** 加载数据库列表与 schema。 */
async function loadDatabaseContext() {
  const conn = activeConnection();
  closeTableMenu();
  const tab = activeEditorTab();
  if (tab && editor && isDefaultStatement(tab.sql)) {
    const statement = defaultNativeStatement(conn);
    editor.setPlaceholder(statement);
    console.info(`[sqlens] 已按连接类型更新编辑器占位提示: ${statement}`);
  }
  // 结构变化后补全缓存必须重建，否则会提示上一个连接的表与字段。
  completionTableLoad = null;
  state.tables.clear();
  state.columns.clear();
  state.tableExpanded.clear();
  state.tableGroupsCollapsed.clear();
  state.selectedTable = null;
  if (!conn || !conn.connected) {
    state.databases = [];
    state.schemas = [];
    renderRail();
    updateContext();
    return;
  }

  editor?.setDialect(conn.type);
  const [databases, schemas] = await Promise.all([
    api(`/connections/${encodeURIComponent(conn.id)}/databases`).catch(() => ({ databases: [] })),
    // Redis 没有 schema 概念，跳过 schema 请求；数据库下拉仍需保留 db0…dbN。
    isRedisConnection(conn)
      ? Promise.resolve({ schemas: [] })
      : api(`/connections/${encodeURIComponent(conn.id)}/schemas`).catch(() => ({ schemas: [] })),
  ]);
  state.databases = (databases.databases || [])
    .map(item => typeof item === "string" ? item : item?.name)
    .filter(Boolean);
  const names = databaseNames(conn);
  state.currentDatabase = state.currentDatabase && names.includes(state.currentDatabase)
    ? state.currentDatabase
    : (names.includes(conn.database) ? conn.database : names[0] || "");
  state.schemas = (schemas.schemas || []).map(item => typeof item === "string" ? { name: item } : item);

  // MySQL、MariaDB、ClickHouse 等驱动没有独立 schema 层，用当前数据库名合成逻辑 schema。
  if (!isRedisConnection(conn) && !state.schemas.length) {
    const fallback = state.currentDatabase || conn.database || "";
    if (fallback) { state.schemas = [{ name: fallback, isDefault: true }]; }
  }

  // 页面自动选中的库必须写回驱动，否则界面显示已选库、执行时却报未选择库。
  await syncSelectedDatabase(conn);

  // Redis 左栏按键分组浏览，不加载表结构。
  if (isRedisConnection(conn)) {
    resetRedisState();
    await loadRedisGroups().catch(error => toast(error.message, "err"));
    renderRail();
    updateContext();
    return;
  }

  state.schemaExpanded = new Set(state.schemas.filter(item => item.isDefault).map(item => item.name));
  if (!state.schemaExpanded.size && state.schemas[0]) { state.schemaExpanded.add(state.schemas[0].name); }

  // 默认展开的 schema 立即加载表，减少一次点击。
  for (const name of state.schemaExpanded) {
    await loadTables(name).catch(() => undefined);
  }
  renderRail();
  updateContext();
}

/** 读取指定 schema 的表。 */
async function loadTables(schema) {
  const conn = activeConnection();
  if (!conn) { return; }
  state.schemaLoading.add(schema);
  renderRail();
  try {
    const query = new URLSearchParams({ schema });
    const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables?${query}`);
    state.tables.set(schema, (data.tables || []).map(item => typeof item === "string" ? { name: item } : item));
  } finally {
    state.schemaLoading.delete(schema);
    renderRail();
  }
}

/** 展开或收起 schema。 */
async function toggleSchema(schema) {
  if (state.schemaExpanded.has(schema)) {
    state.schemaExpanded.delete(schema);
    renderRail();
    return;
  }
  state.schemaExpanded.add(schema);
  renderRail();
  if (!state.tables.has(schema)) {
    await loadTables(schema).catch(error => toast(error.message, "err"));
  }
}

/** 展开或收起 Schema 树中的表、视图分组。 */
function toggleTableGroup(schema, group) {
  const key = `${schema}\u0000${group}`;
  console.log(`[sqlens] 切换对象分组 ${key}`);
  if (state.tableGroupsCollapsed.has(key)) {
    state.tableGroupsCollapsed.delete(key);
  } else {
    state.tableGroupsCollapsed.add(key);
  }
  renderRail();
}

/** 读取指定表的列。 */
async function loadColumns(schema, table) {
  const conn = activeConnection();
  if (!conn) { return; }
  const key = `${schema}\u0000${table}`;
  state.tableLoading.add(key);
  renderRail();
  try {
    const query = new URLSearchParams({ table, schema });
    const data = await api(`/connections/${encodeURIComponent(conn.id)}/columns?${query}`);
    state.columns.set(key, (data.columns || []).map(item => typeof item === "string" ? { name: item, type: "" } : item));
  } finally {
    state.tableLoading.delete(key);
    renderRail();
  }
}

/** 展开表并选中；有列缓存时直接切换。 */
async function toggleTable(schema, table) {
  const key = `${schema}\u0000${table}`;
  state.selectedTable = { schema, table };
  state.redis.current = null;
  if (state.tableExpanded.has(key)) {
    state.tableExpanded.delete(key);
    renderRail();
    updateContext();
    return;
  }
  state.tableExpanded.add(key);
  renderRail();
  updateContext();
  if (!state.columns.has(key)) {
    await loadColumns(schema, table).catch(error => toast(error.message, "err"));
  }
}

/**
 * 仅选中表，不展开字段。
 *
 * 单击表行用于选中与复制表名，展开/收起字段改由双击触发，
 * 避免单击误展开导致列表跳动。
 */
function selectTable(schema, table) {
  console.log(`[sqlens] 选中表 ${schema}.${table}`);
  state.selectedTable = { schema, table };
  state.redis.current = null;
  renderRail();
  updateContext();
}

/** 切换数据库。 */
async function switchDatabase(database) {
  const conn = activeConnection();
  if (!conn || !database || database === state.currentDatabase) { return; }
  closeTableMenu();
  try {
    await api(`/connections/${encodeURIComponent(conn.id)}/database`, {
      method: "POST",
      body: { database },
    });
    state.currentDatabase = database;
    // 同步缓存，后续 syncSelectedDatabase 不必重复发送同一个库。
    conn.database = database;
    // Redis 的库切换只改变键空间，schema 与表树不参与，直接重载键分组。
    if (isRedisConnection(conn)) {
      await loadRedisGroups();
      renderRail();
      updateContext();
      return;
    }
    state.schemas = [];
    completionTableLoad = null;
    state.tables.clear();
    state.columns.clear();
    state.tableGroupsCollapsed.clear();
    const data = await api(`/connections/${encodeURIComponent(conn.id)}/schemas?database=${encodeURIComponent(database)}`);
    state.schemas = (data.schemas || []).map(item => typeof item === "string" ? { name: item } : item);
    // 没有独立 schema 层的驱动，用目标数据库名作为逻辑 schema。
    if (!state.schemas.length) {
      const fallback = database || state.currentDatabase || conn.database || "";
      if (fallback) { state.schemas = [{ name: fallback, isDefault: true }]; }
    }
    state.schemaExpanded = new Set(state.schemas.filter(item => item.isDefault).map(item => item.name));
    if (!state.schemaExpanded.size && state.schemas[0]) { state.schemaExpanded.add(state.schemas[0].name); }
    await Promise.all([...state.schemaExpanded].map(name => loadTables(name).catch(() => undefined)));
    renderRail();
    updateContext();
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/* ── 表与库运维 ───────────────────────────────────────────── */

/** 支持结构变更与表运维的驱动类型，与 daemon 的 TableAdminService 保持一致。 */
const RELATIONAL_TABLE_TYPES = new Set(["mysql", "mariadb", "postgresql", "sqlite", "mssql"]);

/** 支持读取建表语句与数据导入导出的驱动类型。 */
const TABLE_DATA_TYPES = new Set([...RELATIONAL_TABLE_TYPES, "clickhouse"]);

/** 支持在页面新建数据库的驱动类型。 */
const CREATE_DATABASE_TYPES = new Set(["mysql", "mariadb", "postgresql"]);

/** 建表表单的常用类型，按驱动给出候选项。 */
const COMMON_COLUMN_TYPES = {
  mysql: [
    "INT", "BIGINT", "VARCHAR(255)", "TEXT", "TINYINT", "SMALLINT", "MEDIUMINT",
    "DECIMAL(10,2)", "FLOAT", "DOUBLE", "DATE", "TIME", "DATETIME", "TIMESTAMP",
    "JSON", "BLOB", "CHAR(36)", "BINARY", "VARBINARY",
  ],
  mariadb: [
    "INT", "BIGINT", "VARCHAR(255)", "TEXT", "TINYINT", "SMALLINT", "MEDIUMINT",
    "DECIMAL(10,2)", "FLOAT", "DOUBLE", "DATE", "TIME", "DATETIME", "TIMESTAMP",
    "JSON", "BLOB", "CHAR(36)",
  ],
  postgresql: [
    "integer", "bigint", "character varying(255)", "text", "boolean", "smallint",
    "numeric(10,2)", "real", "double precision", "date", "time without time zone",
    "timestamp without time zone", "jsonb", "bytea", "uuid", "json", "interval",
  ],
  sqlite: [
    "INTEGER", "TEXT", "REAL", "NUMERIC", "BLOB", "INT", "VARCHAR(255)",
    "DATETIME", "BOOLEAN",
  ],
  mssql: [
    "INT", "BIGINT", "NVARCHAR(255)", "NVARCHAR(MAX)", "VARCHAR(255)", "BIT",
    "DECIMAL(10,2)", "FLOAT", "DATE", "TIME", "DATETIME2", "UNIQUEIDENTIFIER",
    "VARBINARY(MAX)",
  ],
  clickhouse: [
    "String", "UInt8", "UInt16", "UInt32", "UInt64", "Int8", "Int16", "Int32",
    "Int64", "Float32", "Float64", "Date", "DateTime", "UUID", "Decimal(10, 2)",
  ],
};

/** 判断当前连接是否支持结构变更与表运维操作。 */
function supportsRelationalTableAdmin(conn) {
  return RELATIONAL_TABLE_TYPES.has(String(conn?.type || "").toLowerCase());
}

/** 判断当前连接是否支持表数据导入导出。 */
function supportsTableData(conn) {
  return TABLE_DATA_TYPES.has(String(conn?.type || "").toLowerCase());
}

/** 打开表操作菜单，记录位置后由浮层渲染。 */
function openTableMenu(target) {
  const schema = target.dataset.schema || "";
  const table = target.dataset.table || "";
  if (!table) { return; }
  const tableInfo = (state.tables.get(schema) || []).find(item => item.name === table);
  const rect = target.getBoundingClientRect();
  // kind 区分“更多”按钮与右键菜单，两者共用同一套浮层渲染。
  closeTableMenu();
  state.tableMenu = {
    kind: "table",
    schema,
    table,
    type: tableInfo?.type || "table",
    x: rect.left,
    y: rect.bottom + 4,
  };
  renderTableMenu();
}

/** 关闭表操作菜单。 */
function closeTableMenu() {
  if (!state.tableMenu) { return; }
  state.tableMenu = null;
  document.querySelector(".tree-menu")?.remove();
}

/**
 * 生成表操作菜单条目。
 *
 * 条目与 sqlens VS Code 扩展的右键菜单保持一致，视图仅保留打开操作；
 * 不支持结构变更或数据导入导出的驱动会自动收敛菜单项。
 */
function tableMenuEntries(menu) {
  const conn = activeConnection();
  const relational = supportsRelationalTableAdmin(conn);
  const dataCapable = supportsTableData(conn);
  const isView = menu.type !== "table";
  const entries = [{ action: "open", label: t("打开表") }];
  if (dataCapable) {
    entries.push({ divider: true });
    if (!isView && relational) {
      entries.push(
        { action: "structure", label: t("查看结构") },
        { action: "ddl", label: t("查看 DDL") },
      );
    }
    entries.push({ action: "copy-ddl", label: t("复制建表语句") });
    if (!isView && relational) {
      entries.push({ action: "test-data", label: t("生成测试数据") });
    }
    entries.push({ action: "export", label: t("导出数据") });
    if (!isView) {
      entries.push({ action: "import", label: t("导入数据") });
    }
    if (!isView && relational) {
      entries.push(
        { divider: true },
        { action: "rename", label: t("重命名") },
        { action: "copy", label: t("复制表") },
        { divider: true },
        { action: "truncate", label: t("清空表"), danger: true },
        { action: "drop", label: t("删除表"), danger: true },
      );
    }
  }
  return entries;
}

/**
 * 渲染左栏浮层菜单。
 *
 * 浮层挂到 body 并使用 fixed 定位，避免左栏重绘时被覆盖；
 * 表操作与右键菜单共用 .tree-menu 样式与关闭逻辑。
 */
function renderTableMenu() {
  const menu = state.tableMenu;
  if (!menu) { return; }
  // 只移除旧的浮层节点，保留本次菜单状态。
  document.querySelector(".tree-menu")?.remove();
  const entries = menu.entries || tableMenuEntries(menu);

  const element = document.createElement("div");
  element.className = "tree-menu";
  element.setAttribute("role", "menu");
  element.innerHTML = entries.map(entry => entry.divider
    ? '<div class="tree-menu-sep" role="separator"></div>'
    : `<button class="tree-menu-item ${entry.danger ? "tree-menu-danger" : ""}" type="button" role="menuitem" data-menu-action="${entry.action}"${entry.disabled ? " disabled" : ""}>${esc(entry.label)}</button>`).join("");
  document.body.appendChild(element);

  // 贴近视口边缘时向内收，避免菜单被裁切。
  const rect = element.getBoundingClientRect();
  const left = Math.min(menu.x, window.innerWidth - rect.width - 8);
  const top = Math.min(menu.y, window.innerHeight - rect.height - 8);
  element.style.left = `${Math.max(8, left)}px`;
  element.style.top = `${Math.max(8, top)}px`;
  element.addEventListener("click", event => {
    const button = event.target.closest("[data-menu-action]");
    if (!button) { return; }
    event.stopPropagation();
    void runTableMenuAction(button.dataset.menuAction);
  });
  setTimeout(() => element.querySelector(".tree-menu-item")?.focus(), 0);
}

/**
 * 执行浮层菜单动作。
 *
 * 表操作沿用原有分支；右键菜单按 kind 分派到各自的处理函数，
 * 两侧动作互不影响，避免表操作逻辑被右键分支污染。
 */
async function runTableMenuAction(action) {
  const menu = state.tableMenu;
  if (!menu) { return; }
  // 连接、分组、收藏、Schema 等右键菜单走独立分支。
  if (menu.kind !== "table" && menu.kind !== "table-row") {
    closeTableMenu();
    try {
      await runContextMenuAction(action, menu.context || {}, menu);
    } catch (error) {
      toast(error.message || String(error), "err");
    }
    return;
  }
  const { schema, table } = menu;
  closeTableMenu();
  try {
    if (action === "copy-table-name") {
      await writeClipboard(qualifiedTable(table, schema), t("表名"));
      return;
    }
    if (action === "insert-table-name") {
      editor.insert(qualifiedTable(table, schema));
      editor.focus();
      return;
    }
    if (action === "open") { await previewTable(schema, table); return; }
    if (action === "structure") { await openTableStructure(schema, table); return; }
    if (action === "ddl") { await showTableDdl(schema, table); return; }
    if (action === "copy-ddl") { await copyCreateTable(schema, table); return; }
    if (action === "test-data") { openTestDataForm(schema, table); return; }
    if (action === "export") { openExportTable(schema, table); return; }
    if (action === "import") { openImportTable(schema, table); return; }
    if (action === "rename") { openRenameTable(schema, table, "rename"); return; }
    if (action === "copy") { openRenameTable(schema, table, "copy"); return; }
    if (action === "truncate") { confirmTableAction(schema, table, "truncate"); return; }
    if (action === "drop") { confirmTableAction(schema, table, "drop"); return; }
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/**
 * 写入剪贴板。
 *
 * 优先使用异步剪贴板 API；宿主沙箱未授予权限时回退到隐藏文本域，
 * 两条路径都失败再提示用户，避免右键复制静默无效。
 */
async function writeClipboard(text, label = t("内容")) {
  const value = String(text ?? "");
  if (!value) {
    toast(`${t("没有可复制的")}${label}`, "err");
    return false;
  }
  try {
    await navigator.clipboard.writeText(value);
    toast(`${t("已复制")}${label}`, "ok");
    return true;
  } catch (error) {
    console.info("[sqlens] async clipboard unavailable, fallback to execCommand", error?.message || error);
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.opacity = "0";
    textarea.setAttribute("readonly", "");
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    const ok = document.execCommand("copy");
    textarea.remove();
    if (ok) {
      toast(`${t("已复制")}${label}`, "ok");
      return true;
    }
  } catch (error) {
    console.info("[sqlens] execCommand clipboard failed", error?.message || error);
  }
  toast(t("复制失败，请检查剪贴板权限"), "err");
  return false;
}

/** 右键菜单条目工厂，统一生成普通项与分隔线。 */
function menuEntry(action, label, extra = {}) {
  return { action, label, ...extra };
}

/**
 * 根据右键目标生成菜单条目。
 *
 * 返回 null 表示该位置不提供菜单，调用方不拦截浏览器默认行为。
 */
function contextMenuEntries(target) {
  // 编辑器页签：提供批量关闭操作。
  const editorTab = target.closest(".editor-tab");
  if (editorTab) {
    const tabId = editorTab.querySelector("[data-tab]")?.dataset.tab || "";
    if (!tabId) { return null; }
    return {
      kind: "editor-tab",
      context: { tabId },
      entries: [
        menuEntry("close-other-editor-tabs", t("关闭其他"), {
          disabled: state.editorTabs.length <= 1,
        }),
        menuEntry("close-all-editor-tabs", t("关闭全部")),
      ],
    };
  }

  // 连接行：连接状态、编辑、复制与删除。
  const connRow = target.closest(".conn-row");
  if (connRow) {
    const item = state.connections.find(entry => entry.id === connRow.dataset.id);
    if (!item) { return null; }
    return {
      kind: "connection",
      context: { id: item.id },
      entries: [
        menuEntry("toggle-connect", item.connected ? t("断开连接") : t("连接")),
        menuEntry("edit", t("编辑连接")),
        menuEntry("copy-uri", t("复制连接 URI")),
        menuEntry("save-current", t("收藏当前 SQL")),
        { divider: true },
        menuEntry("refresh", t("刷新连接")),
        menuEntry("delete", t("删除连接"), { danger: true }),
      ],
    };
  }

  // 连接分组标题：分组维护。
  const groupHead = target.closest(".conn-group-head");
  if (groupHead) {
    return {
      kind: "group",
      context: { group: groupHead.dataset.group || "" },
      entries: [
        menuEntry("toggle", t("展开 / 收起")),
        menuEntry("add-group", t("新建分组")),
        menuEntry("rename-group", t("重命名分组")),
        { divider: true },
        menuEntry("delete-group", t("删除分组"), { danger: true }),
      ],
    };
  }

  // 收藏 SQL 行：打开、重命名、复制与删除。
  const savedRow = target.closest(".saved-query-row");
  if (savedRow) {
    return {
      kind: "saved",
      context: {
        connectionId: savedRow.dataset.connectionId || "",
        name: savedRow.dataset.name || "",
      },
      entries: [
        menuEntry("open", t("打开")),
        menuEntry("copy-sql", t("复制 SQL")),
        { divider: true },
        menuEntry("rename", t("重命名")),
        menuEntry("delete", t("删除"), { danger: true }),
      ],
    };
  }

  // 字段行：复制与插入完整列名；点击仍不插入，保持既有交互。
  const columnRow = target.closest(".column-row");
  if (columnRow) {
    const schema = columnRow.dataset.schema || "";
    const table = columnRow.dataset.table || "";
    const column = columnRow.dataset.column || "";
    return {
      kind: "column",
      context: { schema, table, column },
      entries: [
        menuEntry("copy-column", t("复制列名")),
        menuEntry("copy-qualified", t("复制表名.列名")),
        { divider: true },
        menuEntry("insert-column", t("插入列名")),
      ],
    };
  }

  // 表行：复用“更多”菜单条目，并补充复制与插入表名。
  const tableRow = target.closest(".table-row");
  if (tableRow && tableRow.dataset.table) {
    // Redis 键行同样使用 table-row 样式，但动作是打开键值，不提供表级操作。
    if (tableRow.dataset.action === "redis-key") {
      return {
        kind: "redis-key",
        context: {
          group: tableRow.dataset.group || "",
          key: tableRow.dataset.key || "",
          type: tableRow.dataset.type || "",
        },
        entries: [
          menuEntry("open-redis-key", t("打开键值")),
          menuEntry("copy-redis-key", t("复制键名")),
        ],
      };
    }
    const schema = tableRow.dataset.schema || "";
    const table = tableRow.dataset.table || "";
    const tableInfo = (state.tables.get(schema) || []).find(item => item.name === table);
    const entries = tableMenuEntries({
      schema,
      table,
      type: tableInfo?.type || "table",
    });
    entries.push(
      { divider: true },
      menuEntry("copy-table-name", t("复制表名")),
      menuEntry("insert-table-name", t("插入表名")),
    );
    return {
      kind: "table-row",
      context: { schema, table },
      entries,
    };
  }

  // Schema 行：展开、刷新与结构管理。
  const schemaRow = target.closest(".schema-row");
  if (schemaRow) {
    if (schemaRow.dataset.action === "toggle-redis-group") {
      return {
        kind: "schema",
        context: { group: schemaRow.dataset.group || "" },
        entries: [
          menuEntry("toggle-redis", t("展开 / 收起")),
          menuEntry("refresh-redis", t("刷新键分组")),
        ],
      };
    }
    return {
      kind: "schema",
      context: { schema: schemaRow.dataset.schema || "" },
      entries: [
        menuEntry("toggle", t("展开 / 收起")),
        menuEntry("refresh-schema", t("刷新表")),
        { divider: true },
        menuEntry("create-table", t("新建表")),
        menuEntry("create-database", t("新建数据库")),
        menuEntry("er-diagram", t("查看 ER 图")),
      ],
    };
  }

  // 分区标题：提供该分区最常用的批量操作。
  const sectionHead = target.closest(".sec-head");
  if (sectionHead) {
    const section = sectionHead.querySelector(".sec-toggle")?.dataset.section || "";
    if (section === "connections") {
      return {
        kind: "section",
        context: { section },
        entries: [
          menuEntry("add-connection", t("新增连接")),
          menuEntry("add-group", t("新建分组")),
          menuEntry("refresh", t("刷新连接")),
        ],
      };
    }
    if (section === "saved") {
      return {
        kind: "section",
        context: { section },
        entries: [
          menuEntry("save-current", t("收藏当前 SQL")),
          menuEntry("refresh", t("刷新收藏")),
        ],
      };
    }
    if (section === "schema") {
      return {
        kind: "section",
        context: { section },
        entries: [
          menuEntry("create-table", t("新建表")),
          menuEntry("create-database", t("新建数据库")),
          menuEntry("refresh-schema", t("刷新 Schema")),
          menuEntry("er-diagram", t("查看 ER 图")),
        ],
      };
    }
    return null;
  }

  return null;
}

/**
 * 打开右键菜单。
 *
 * 在左栏命中可操作节点时阻止浏览器默认菜单；未命中时保留默认行为，
 * 便于在空白处使用系统菜单。
 */
function openContextMenu(event) {
  const target = event.target;
  const spec = contextMenuEntries(target);
  if (!spec) { return; }
  event.preventDefault();
  event.stopPropagation();
  closeTableMenu();
  const menu = {
    kind: spec.kind,
    context: spec.context,
    entries: spec.entries,
    x: event.clientX,
    y: event.clientY,
  };
  // 表行右键复用表操作分支，需要补齐 schema 与表名。
  if (spec.kind === "table-row") {
    menu.schema = spec.context.schema;
    menu.table = spec.context.table;
    const tableInfo = (state.tables.get(menu.schema) || []).find(item => item.name === menu.table);
    menu.type = tableInfo?.type || "table";
  }
  state.tableMenu = menu;
  console.info("[sqlens] context menu", spec.kind, spec.entries.length);
  renderTableMenu();
}

/**
 * 执行右键菜单动作。
 *
 * 按菜单类型分派，动作失败统一由调用方捕获并提示。
 */
async function runContextMenuAction(action, context, menu = state.tableMenu) {
  const conn = activeConnection();
  const kind = menu?.kind || "";
  if (kind === "editor-tab") {
    if (action === "close-other-editor-tabs") {
      closeOtherEditorTabs(context.tabId);
      return;
    }
    if (action === "close-all-editor-tabs") {
      closeAllEditorTabs();
      return;
    }
  }
  if (action === "refresh") {
    if (kind === "saved") {
      await loadSavedQueries();
      toast(t("收藏已刷新"), "ok");
      return;
    }
    await loadConnections();
    toast(t("连接已刷新"), "ok");
    return;
  }
  if (action === "add-group") { createConnectionGroup(); return; }
  if (action === "rename-group") { renameConnectionGroup(context.group); return; }
  if (action === "delete-group") { deleteConnectionGroup(context.group); return; }
  if (action === "toggle") {
    if (kind === "group") {
      const group = context.group;
      if (state.groupCollapsed.has(group)) { state.groupCollapsed.delete(group); }
      else { state.groupCollapsed.add(group); }
      renderRail();
      return;
    }
    if (kind === "schema") {
      await toggleSchema(context.schema);
      return;
    }
  }
  if (action === "toggle-redis") {
    await toggleRedisGroup(context.group);
    return;
  }
  if (action === "refresh-redis") {
    await loadRedisGroups();
    toast(t("Redis 键分组已刷新"), "ok");
    return;
  }
  if (action === "toggle-connect") {
    const item = state.connections.find(entry => entry.id === context.id);
    if (item?.connected) { await disconnectConnection(context.id); }
    else { await connectConnection(context.id); }
    return;
  }
  if (action === "edit") { await openConnectionForm({ mode: "edit", id: context.id }); return; }
  if (action === "copy-uri") { await copyConnectionUri(context.id); return; }
  if (action === "save-current") { saveCurrentQuery(); return; }
  // 删除动作按菜单来源分派：收藏行删除收藏，连接行删除连接，避免误删连接配置。
  if (action === "delete") {
    if (kind === "saved") { deleteSavedQuery(context.connectionId, context.name); return; }
    deleteConnection(context.id);
    return;
  }
  if (action === "open") { await openSavedQuery(context.connectionId, context.name); return; }
  if (action === "rename") { renameSavedQuery(context.connectionId, context.name); return; }
  if (action === "copy-sql") {
    const query = findSavedQuery(context.connectionId, context.name);
    if (!query) { toast(t("收藏 SQL 不存在，可能已被其他编辑器删除"), "err"); return; }
    await writeClipboard(query.sql, " SQL");
    return;
  }
  if (action === "copy-column") { await writeClipboard(context.column, t("列名")); return; }
  if (action === "copy-qualified") {
    await writeClipboard(`${qualifiedTable(context.table, context.schema)}.${quoteIdent(context.column, conn?.type)}`, t("表名.列名"));
    return;
  }
  if (action === "insert-column") {
    editor.insert(quoteIdent(context.column, conn?.type));
    editor.focus();
    return;
  }
  if (action === "refresh-schema") {
    await loadDatabaseContext();
    toast(t("Schema 已刷新"), "ok");
    return;
  }
  if (action === "open-redis-key") {
    await openRedisKey(context.group, context.key, context.type);
    return;
  }
  if (action === "copy-redis-key") { await writeClipboard(context.key, t("键名")); return; }
  if (action === "create-table") { openCreateTable(); return; }
  if (action === "create-database") { openCreateDatabase(); return; }
  if (action === "er-diagram") { await openErDiagram(); return; }
  if (action === "add-connection") { await openConnectionForm({ mode: "create" }); return; }
}

/**
 * 重命名连接分组。
 *
 * 分组名只存在于连接配置与页面声明列表，重命名时逐条更新组内连接，
 * 保证与 VS Code 扩展共用同一份分组信息。
 */
function renameConnectionGroup(group) {
  openPrompt({
    title: t("重命名分组"),
    label: t("分组名称"),
    value: group,
    placeholder: t("例如：生产环境"),
    confirmText: t("保存"),
    onConfirm: async nextName => {
      if (!nextName || nextName === group) { closeModal(); return; }
      if (state.declaredGroups.has(nextName) || state.knownGroups.has(nextName)) {
        toast(t("分组已存在"), "err");
        return;
      }
      const members = state.connections.filter(item => connectionGroupName(item) === group);
      for (const item of members) {
        await api(`/connections/${encodeURIComponent(item.id)}`, {
          method: "PUT",
          body: { group: nextName },
        });
      }
      const groups = new Set(state.declaredGroups);
      groups.delete(group);
      if (!members.length) { groups.add(nextName); }
      state.declaredGroups = groups;
      saveDeclaredGroups(groups);
      state.knownGroups.delete(group);
      state.knownGroups.add(nextName);
      state.groupCollapsed.delete(nextName);
      closeModal();
      await loadConnections();
      toast(`${t("分组已重命名为「")}${nextName}${t("」")}`, "ok");
    },
  });
}

/**
 * 删除连接分组。
 *
 * 组内连接不会删除，统一移动到“未分组”，避免误删数据库配置。
 */
function deleteConnectionGroup(group) {
  const members = state.connections.filter(item => connectionGroupName(item) === group);
  openConfirm({
    title: t("删除分组"),
    message: members.length
      ? `${t("确定删除分组「")}${group}${t("」？组内")} ${members.length} ${t("个连接将移动到“未分组”，连接配置本身不会删除。")}`
      : `${t("确定删除空分组「")}${group}${t("」？")}`,
    confirmText: t("删除"),
    onConfirm: async () => {
      for (const item of members) {
        await api(`/connections/${encodeURIComponent(item.id)}`, {
          method: "PUT",
          body: { group: "" },
        });
      }
      const groups = new Set(state.declaredGroups);
      groups.delete(group);
      state.declaredGroups = groups;
      saveDeclaredGroups(groups);
      state.knownGroups.delete(group);
      state.groupCollapsed.delete(group);
      closeModal();
      await loadConnections();
      toast(t("分组已删除"), "ok");
    },
  });
}

/** 读取表的完整结构，包括列、索引、外键与 DDL。 */
async function fetchTableStructure(schema, table) {
  const conn = activeConnection();
  if (!conn) { throw new Error(t("请先选择并连接数据库")); }
  const query = new URLSearchParams({ table });
  if (schema) { query.set("schema", schema); }
  return api(`/connections/${encodeURIComponent(conn.id)}/tables/structure?${query}`);
}

/**
 * 打开表结构页签。
 *
 * 结构数据由 React 面板在挂载后按实例 id 拉取，编辑列、索引与外键也
 * 在该页签内完成；同一连接、schema 与表复用固定实例 id。
 */
async function openTableStructure(schema, table) {
  let conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (!conn.connected) {
    try { await connectConnection(conn.id); conn = activeConnection(); }
    catch (error) { toast(error.message || String(error), "err"); return; }
  }
  if (!conn) { return; }
  const instanceId = `table-structure-${conn.id}-${schema || "default"}-${table}`;
  state.query.useReact = true;
  state.query.reactKind = "structureView";
  showReactTableStructure({
    instanceId,
    connectionId: conn.id,
    tableName: table,
    schemaName: schema,
    driverType: conn.type,
  });
  showReactConsole();
  state.consoleTab = "result";
  setConsoleTab("result");
  dom.consoleMeta.textContent = `${t("表结构 ·")} ${table}`;
  console.info("[sqlens] dispatch table structure", instanceId);
}

/**
 * 打开 ER 图页签。
 *
 * 关系型连接按当前数据库或 schema 生成图；Redis、MongoDB 等非关系型
 * 驱动没有外键概念，直接提示并停止，不建立空页签。
 */
async function openErDiagram() {
  let conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (!supportsRelationalTableAdmin(conn)) {
    toast(`${conn.type} ${t("连接不支持 ER 图，请选择关系型数据库")}`, "err");
    return;
  }
  if (!conn.connected) {
    try { await connectConnection(conn.id); conn = activeConnection(); }
    catch (error) { toast(error.message || String(error), "err"); return; }
  }
  if (!conn) { return; }
  // MySQL 的 schema 即数据库；PostgreSQL 与 SQL Server 使用当前展开的
  // schema，未展开时按连接整体扫描，避免默认只看 public 或 dbo。
  const scope = conn.type === "mysql" || conn.type === "mariadb"
    ? (state.currentDatabase || conn.database || undefined)
    : (state.schemaExpanded.size === 1 ? [...state.schemaExpanded][0] : undefined);
  state.query.useReact = true;
  state.query.reactKind = "erDiagram";
  showReactErDiagram({
    connectionId: conn.id,
    schema: scope,
    driverType: conn.type,
  });
  showReactConsole();
  state.consoleTab = "result";
  setConsoleTab("result");
  dom.consoleMeta.textContent = scope ? `${t("ER 图 ·")} ${scope}` : t("ER 图");
  console.info("[sqlens] dispatch er diagram", conn.id, scope || "all");
}

/**
 * 打开 MCP 配置页签。
 *
 * MCP 端点由插件进程在 37421 提供并写入 novadesk Library，页面只做只读
 * 展示与访问策略切换，不提供启停与令牌重置。
 */
function openMcpServer() {
  state.query.useReact = true;
  state.query.reactKind = "mcp";
  showReactMcpServer();
  showReactConsole();
  state.consoleTab = "result";
  setConsoleTab("result");
  dom.consoleMeta.textContent = t("MCP 配置");
  console.info("[sqlens] dispatch mcp config tab");
}

/**
 * 打开 AI 活动页签。
 *
 * 活动记录由 daemon 在每次 MCP 工具调用后写入；页签只做展示与清空，
 * 便于用户核对 agent 实际执行了哪些查询。
 */
function openAiActivity() {
  state.query.useReact = true;
  state.query.reactKind = "aiActivity";
  showReactAiActivity();
  showReactConsole();
  state.consoleTab = "result";
  setConsoleTab("result");
  dom.consoleMeta.textContent = t("AI 活动");
  console.info("[sqlens] dispatch ai activity tab");
}

/** 查看表 DDL。 */
async function showTableDdl(schema, table) {
  const conn = activeConnection();
  if (!conn) { throw new Error(t("请先选择并连接数据库")); }
  const query = new URLSearchParams({ table });
  if (schema) { query.set("schema", schema); }
  const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables/ddl?${query}`);
  dom.modal.classList.add("wide");
  dom.modal.innerHTML = `
    <div class="modal-head">${esc(table)} DDL
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body"><pre class="ddl-pre">${esc(data.ddl || t("该驱动没有返回建表语句"))}</pre></div>`;
  dom.modalScrim.hidden = false;
}

/** 复制建表语句。 */
async function copyCreateTable(schema, table) {
  const data = await fetchTableStructure(schema, table);
  if (!data.ddl) { throw new Error(t("该驱动没有返回建表语句")); }
  await writeClipboard(data.ddl, t("建表语句"));
}

/** 打开测试数据行数输入框，生成语句后插入编辑器。 */
function openTestDataForm(schema, table) {
  openPrompt({
    title: t("生成测试数据"),
    label: t("生成行数（1–1000）"),
    value: "10",
    confirmText: t("生成"),
    onConfirm: async value => {
      const rowCount = Number(value);
      if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > 1000) {
        toast(t("请输入 1 到 1000 之间的整数"), "err");
        return;
      }
      const conn = activeConnection();
      if (!conn) { throw new Error(t("请先选择并连接数据库")); }
      const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables/test-data`, {
        method: "POST",
        body: { connectionId: conn.id, table, schema, rowCount },
      });
      closeModal();
      insertCode(data.sql || "");
      toast(`${t("已生成")} ${data.statements || rowCount} ${t("条 INSERT 语句")}`, "ok");
    },
  });
}

/** 读取整表数据，不追加行数限制。 */
async function fetchTableExport(schema, table) {
  const conn = activeConnection();
  if (!conn) { throw new Error(t("请先选择并连接数据库")); }
  const query = new URLSearchParams({ table });
  if (schema) { query.set("schema", schema); }
  return api(`/connections/${encodeURIComponent(conn.id)}/tables/export?${query}`);
}

/** 把整表导出结果序列化为 CSV 文本。 */
function serializeExportCsv(columns, rows) {
  const lines = [columns.map(name => delimitedCell(name, ",")).join(",")];
  for (const row of rows) {
    lines.push(columns.map((_, index) => delimitedCell(row[index], ",")).join(","));
  }
  return lines.join("\r\n");
}

/** 把整表导出结果序列化为 JSON 文本，列名作为对象键。 */
function serializeExportJson(columns, rows) {
  const records = rows.map(row => {
    const record = {};
    columns.forEach((name, index) => { record[name] = row[index] ?? null; });
    return record;
  });
  return JSON.stringify(records, null, 2);
}

/** 把整表导出结果序列化为 INSERT 语句。 */
function serializeExportSql(schema, table, columns, rows) {
  const conn = activeConnection();
  const columnList = columns.map(name => quoteIdent(name, conn?.type)).join(", ");
  const target = qualifiedTable(table, schema);
  return rows
    .map(row => `INSERT INTO ${target} (${columnList}) VALUES (${columns.map((_, index) => sqlLiteral(row[index])).join(", ")});`)
    .join("\n");
}

/** 打开整表导出弹窗，按 CSV、JSON 或 SQL 格式下载全部数据。 */
function openExportTable(schema, table) {
  let busy = false;
  dom.modal.innerHTML = `
    <div class="modal-head">${t("导出数据 ·")} ${esc(table)}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body">
      <p class="modal-note">${t("导出整表数据，不受结果集预览行数限制。")}</p>
      <label class="prompt-field">
        <span class="field-label">${t("导出格式")}</span>
        <select class="text-input" id="exportTableFormat">
          <option value="csv">CSV</option>
          <option value="json">JSON</option>
          <option value="sql">${t("SQL（INSERT 语句）")}</option>
        </select>
      </label>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn primary" type="button" id="exportTableConfirm">${t("导出")}</button>
    </div>`;
  dom.modalScrim.hidden = false;

  const confirm = dom.modal.querySelector("#exportTableConfirm");
  confirm.addEventListener("click", async () => {
    if (busy) { return; }
    busy = true;
    confirm.disabled = true;
    confirm.textContent = t("导出中…");
    try {
      const format = dom.modal.querySelector("#exportTableFormat").value;
      const data = await fetchTableExport(schema, table);
      const columns = data.columns || [];
      const rows = data.rows || [];
      let content = "";
      let extension = format;
      if (format === "json") {
        content = serializeExportJson(columns, rows);
      } else if (format === "sql") {
        content = serializeExportSql(schema, table, columns, rows);
      } else {
        content = serializeExportCsv(columns, rows);
      }
      const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
      const base = String(table || "table").replace(/[^\w.-]/g, "_");
      const file = await saveExportFile(`${base}-${stamp}.${extension}`, content);
      closeModal();
      toast(`${t("已导出")} ${rows.length} ${t("行到")} ${file.path || file.filename}`, "ok");
    } catch (error) {
      toast(error.message || String(error), "err");
      busy = false;
      confirm.disabled = false;
      confirm.textContent = t("导出");
    }
  });
  confirm.focus();
}

/**
 * 解析 CSV 文本。
 *
 * 支持引号包裹、字段内逗号与换行、转义双引号、CRLF 与 UTF-8 BOM；
 * 返回按行拆分的二维数组，空行由调用方过滤。
 */
function parseCsvText(text) {
  const source = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let entry = "";
  let inQuotes = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '"') {
      if (inQuotes && next === '"') {
        entry += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push(entry);
      entry = "";
    } else if ((char === "\r" || char === "\n") && !inQuotes) {
      if (char === "\r" && next === "\n") { index += 1; }
      row.push(entry);
      rows.push(row);
      row = [];
      entry = "";
    } else {
      entry += char;
    }
  }
  if (entry || row.length) {
    row.push(entry);
    rows.push(row);
  }
  return rows;
}

/** 把 CSV 文本转换为对象数组，首行作为列名。 */
function csvToRows(text) {
  const parsed = parseCsvText(text);
  if (parsed.length < 2) {
    throw new Error(t("CSV 至少需要表头行和一行数据"));
  }
  const headers = parsed[0].map(name => name.trim());
  if (!headers.some(Boolean)) {
    throw new Error(t("CSV 表头不能为空"));
  }
  const rows = [];
  for (let index = 1; index < parsed.length; index += 1) {
    const values = parsed[index];
    if (!values.length || (values.length === 1 && values[0] === "")) { continue; }
    const record = {};
    headers.forEach((name, position) => {
      if (!name) { return; }
      record[name] = values[position] !== undefined ? values[position] : null;
    });
    rows.push(record);
  }
  if (!rows.length) {
    throw new Error(t("CSV 没有可导入的数据行"));
  }
  return rows;
}

/** 把 JSON 文本转换为对象数组。 */
function jsonToRows(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text || "").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(t("JSON 文件格式不正确"));
  }
  if (!Array.isArray(parsed)) {
    throw new Error(t("JSON 文件必须是对象数组"));
  }
  const rows = parsed.filter(item => item && typeof item === "object" && !Array.isArray(item));
  if (!rows.length) {
    throw new Error(t("JSON 没有可导入的对象行"));
  }
  return rows;
}

/** 打开导入数据弹窗，解析本地 CSV 或 JSON 后按批提交。 */
function openImportTable(schema, table) {
  let rows = [];
  let busy = false;
  let offset = 0;
  dom.modal.classList.add("import-modal");
  dom.modal.innerHTML = `
    <div class="modal-head">${t("导入数据 ·")} ${esc(table)}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body">
      <p class="modal-note">${t("支持 CSV（首行为表头）与 JSON（对象数组）。数据按每批 100 行提交。")}</p>
      <label class="imp-file">
        <input type="file" id="importTableFile" accept=".csv,.json">
        <span class="btn sm">${icon("upload")}${t("选择文件")}</span>
        <span class="imp-file-name" id="importTableFileName">${t("未选择文件")}</span>
      </label>
      <div class="imp-meta" id="importTableSummary"></div>
      <div class="imp-error" id="importTableError" hidden></div>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn primary" type="button" id="importTableConfirm" disabled>${t("导入")}</button>
    </div>`;
  dom.modalScrim.hidden = false;

  const fileInput = dom.modal.querySelector("#importTableFile");
  const fileName = dom.modal.querySelector("#importTableFileName");
  const summary = dom.modal.querySelector("#importTableSummary");
  const errorBox = dom.modal.querySelector("#importTableError");
  const confirm = dom.modal.querySelector("#importTableConfirm");

  /** 在弹窗内展示解析错误。 */
  const showError = message => {
    errorBox.textContent = message;
    errorBox.hidden = false;
  };

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) { return; }
    rows = [];
    offset = 0;
    confirm.disabled = true;
    errorBox.hidden = true;
    summary.textContent = "";
    fileName.textContent = file.name;
    try {
      const text = await file.text();
      rows = file.name.toLowerCase().endsWith(".json") ? jsonToRows(text) : csvToRows(text);
      const columns = Object.keys(rows[0] || {});
      summary.textContent = `${t("共")} ${rows.length} ${t("行 ·")} ${columns.length} ${t("列：")}${columns.slice(0, 6).join(", ")}${columns.length > 6 ? "…" : ""}`;
      confirm.disabled = false;
      toast(`${t("已读取")} ${file.name}`, "ok");
    } catch (error) {
      showError(error.message || String(error));
    }
  });

  confirm.addEventListener("click", async () => {
    if (busy || !rows.length) { return; }
    busy = true;
    confirm.disabled = true;
    confirm.textContent = t("导入中…");
    const conn = activeConnection();
    if (!conn) {
      showError(t("请先选择并连接数据库"));
      busy = false;
      confirm.disabled = false;
      confirm.textContent = t("导入");
      return;
    }
    let inserted = 0;
    const errors = [];
    try {
      for (let index = offset; index < rows.length; index += 100) {
        const chunk = rows.slice(index, index + 100);
        summary.textContent = `${t("正在导入")} ${index + 1}–${index + chunk.length} / ${rows.length} ${t("行…")}`;
        const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables/import`, {
          method: "POST",
          body: { connectionId: conn.id, table, schema, rows: chunk },
        });
        inserted += Number(data.inserted) || 0;
        if (Array.isArray(data.errors) && data.errors.length) {
          errors.push(...data.errors);
          // 失败的批次整体回滚，重试时从该批起点继续，避免重复写入。
          offset = index;
          break;
        }
        offset = index + chunk.length;
      }
      if (errors.length) {
        summary.textContent = `${t("本次已导入")} ${inserted} ${t("行，剩余")} ${rows.length - offset} ${t("行待重试")}`;
        showError(errors.slice(0, 3).join("；"));
        toast(`${t("导入完成，")}${errors.length} ${t("个批次失败")}`, "err");
        busy = false;
        confirm.disabled = false;
        confirm.textContent = t("重试");
        return;
      }
      closeModal();
      await loadTables(schema).catch(() => undefined);
      toast(`${t("已导入")} ${inserted} ${t("行")}`, "ok");
    } catch (error) {
      showError(error.message || String(error));
      toast(t("导入失败"), "err");
      busy = false;
      confirm.disabled = false;
      confirm.textContent = t("重试");
    }
  });
}

/** 打开重命名或复制表弹窗。 */
function openRenameTable(schema, table, action) {
  const copy = action === "copy";
  openPrompt({
    title: copy ? t("复制表") : t("重命名表"),
    label: copy ? t("新表名") : t("新表名"),
    value: copy ? `${table}_copy` : table,
    confirmText: copy ? t("复制") : t("重命名"),
    onConfirm: async newName => {
      if (newName === table) {
        toast(t("新表名与原表名相同"), "err");
        return;
      }
      const conn = activeConnection();
      if (!conn) { throw new Error(t("请先选择并连接数据库")); }
      const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables/${action}`, {
        method: "POST",
        body: { connectionId: conn.id, table, schema, newName },
      });
      if (!copy) { state.columns.delete(`${schema}\u0000${table}`); }
      state.columns.delete(`${schema}\u0000${data.name}`);
      closeModal();
      await loadTables(schema);
      toast(copy ? `${t("已复制为")} ${data.name}` : `${t("已重命名为")} ${data.name}`, "ok");
    },
  });
}

/** 二次确认后执行清空或删除表。 */
function confirmTableAction(schema, table, action) {
  const drop = action === "drop";
  openConfirm({
    title: drop ? t("删除表") : t("清空表"),
    message: drop
      ? `${t("确定删除表「")}${table}${t("」？该操作不可恢复。")}`
      : `${t("确定清空表「")}${table}${t("」的全部数据？该操作不可恢复。")}`,
    confirmText: drop ? t("删除") : t("清空"),
    onConfirm: async () => {
      const conn = activeConnection();
      if (!conn) { throw new Error(t("请先选择并连接数据库")); }
      await api(`/connections/${encodeURIComponent(conn.id)}/tables/${action}`, {
        method: "POST",
        body: { connectionId: conn.id, table, schema },
      });
      if (drop) {
        state.columns.delete(`${schema}\u0000${table}`);
        state.tableExpanded.delete(`${schema}\u0000${table}`);
        if (state.selectedTable?.table === table && state.selectedTable?.schema === schema) {
          state.selectedTable = null;
        }
      }
      closeModal();
      await loadTables(schema);
      toast(drop ? `${t("已删除表")} ${table}` : `${t("已清空表")} ${table}`, "ok");
    },
  });
}

/** 生成建表弹窗中的一列输入行。 */
function createTableColumnRow(values = {}) {
  const types = COMMON_COLUMN_TYPES[String(activeConnection()?.type || "").toLowerCase()] || COMMON_COLUMN_TYPES.mysql;
  return `
    <div class="ct-col" data-col-row>
      <input class="text-input" data-col="name" value="${esc(values.name || "")}" placeholder="${t("列名")}" autocomplete="off" spellcheck="false">
      <input class="text-input mono" data-col="type" list="ctTypeList" value="${esc(values.type || "")}" placeholder="${t("类型")}" autocomplete="off" spellcheck="false">
      <label class="ct-check" title="${t("可空")}"><input type="checkbox" data-col="nullable" ${values.nullable === false ? "" : "checked"}>${t("空")}</label>
      <input class="text-input" data-col="default" value="${esc(values.defaultValue || "")}" placeholder="${t("默认值")}" autocomplete="off" spellcheck="false">
      <label class="ct-check" title="${t("主键")}"><input type="checkbox" data-col="pk" ${values.isPrimaryKey ? "checked" : ""}>${t("主键")}</label>
      <label class="ct-check" title="${t("自增")}"><input type="checkbox" data-col="auto" ${values.isAutoIncrement ? "checked" : ""}>${t("自增")}</label>
      <input class="text-input" data-col="comment" value="${esc(values.comment || "")}" placeholder="${t("注释")}" autocomplete="off" spellcheck="false">
      <button class="ibtn" type="button" data-ct-remove title="${t("删除该列")}">${icon("trash")}</button>
    </div>`;
}

/** 打开建表弹窗。 */
function openCreateTable() {
  const conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (!supportsRelationalTableAdmin(conn)) {
    toast(`${conn.type} ${t("暂不支持页面建表")}`, "err");
    return;
  }
  const types = COMMON_COLUMN_TYPES[String(conn.type).toLowerCase()] || COMMON_COLUMN_TYPES.mysql;
  const schemas = state.schemas.map(item => item.name || item).filter(Boolean);
  const schema = schemas.includes(state.currentDatabase) ? state.currentDatabase : (schemas[0] || "");
  dom.modal.classList.add("wide");
  dom.modal.innerHTML = `
    <div class="modal-head">${t("新建表")}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body">
      <div class="ct-head">
        <label class="ct-field"><span class="field-label">${t("表名")}</span>
          <input class="text-input" id="ctTableName" type="text" autocomplete="off" spellcheck="false" placeholder="table_name">
        </label>
        ${schemas.length ? `<label class="ct-field"><span class="field-label">Schema</span>
          <select class="text-input" id="ctSchema">${schemas.map(name => `<option value="${esc(name)}" ${name === schema ? "selected" : ""}>${esc(name)}</option>`).join("")}</select>
        </label>` : ""}
        <label class="ct-field"><span class="field-label">${t("表注释")}</span>
          <input class="text-input" id="ctComment" type="text" autocomplete="off" spellcheck="false" placeholder="${t("可选，仅 MySQL 生效")}">
        </label>
      </div>
      <datalist id="ctTypeList">${types.map(type => `<option value="${esc(type)}"></option>`).join("")}</datalist>
      <div class="ct-cols-head"><span>${t("列定义")}</span><button class="btn ghost sm" type="button" id="ctAddColumn">${icon("plus")}${t("添加列")}</button></div>
      <div class="ct-cols" id="ctColumns">
        ${createTableColumnRow({ name: "id", type: types[0] || "INT", nullable: false, isPrimaryKey: true, isAutoIncrement: true })}
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn primary" type="button" id="ctSubmit">${t("创建")}</button>
    </div>`;
  dom.modalScrim.hidden = false;

  dom.modal.querySelector("#ctAddColumn").addEventListener("click", () => {
    dom.modal.querySelector("#ctColumns").insertAdjacentHTML("beforeend", createTableColumnRow({ type: types[0] || "" }));
  });
  dom.modal.querySelector("#ctColumns").addEventListener("click", event => {
    if (!event.target.closest("[data-ct-remove]")) { return; }
    const row = event.target.closest("[data-col-row]");
    const rows = dom.modal.querySelectorAll("[data-col-row]");
    if (rows.length <= 1) { toast(t("至少保留一列"), "err"); return; }
    row?.remove();
  });
  dom.modal.querySelector("#ctSubmit").addEventListener("click", async event => {
    const button = event.currentTarget;
    const table = dom.modal.querySelector("#ctTableName").value.trim();
    if (!table) { toast(t("表名不能为空"), "err"); return; }
    const columns = [...dom.modal.querySelectorAll("[data-col-row]")].map(row => {
      const field = name => row.querySelector(`[data-col="${name}"]`);
      return {
        name: field("name").value.trim(),
        type: field("type").value.trim(),
        nullable: field("nullable").checked,
        defaultValue: field("default").value.trim(),
        isPrimaryKey: field("pk").checked,
        isAutoIncrement: field("auto").checked,
        comment: field("comment").value.trim(),
      };
    }).filter(column => column.name || column.type);
    if (!columns.length) { toast(t("至少填写一列"), "err"); return; }
    button.disabled = true;
    try {
      const body = {
        connectionId: conn.id,
        table,
        schema: dom.modal.querySelector("#ctSchema")?.value || undefined,
        comment: dom.modal.querySelector("#ctComment").value.trim() || undefined,
        columns,
      };
      const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables/create`, { method: "POST", body });
      closeModal();
      await loadTables(body.schema || state.currentDatabase || "");
      toast(`${t("已创建表")} ${table}`, "ok");
      console.info("[sqlens] created table", data.sql);
    } catch (error) {
      toast(error.message || String(error), "err");
    } finally {
      button.disabled = false;
    }
  });
  dom.modal.querySelector("#ctTableName").focus();
}

/** 打开建库弹窗，仅网络型数据库支持。 */
function openCreateDatabase() {
  const conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (isFileConnection(conn) || !CREATE_DATABASE_TYPES.has(String(conn.type).toLowerCase())) {
    toast(`${conn.type} ${t("不支持在页面新建数据库")}`, "err");
    return;
  }
  openPrompt({
    title: t("新建数据库"),
    label: t("数据库名称"),
    placeholder: t("例如：orders"),
    confirmText: t("创建"),
    onConfirm: async database => {
      await api(`/connections/${encodeURIComponent(conn.id)}/databases`, {
        method: "POST",
        body: { connectionId: conn.id, database },
      });
      const data = await api(`/connections/${encodeURIComponent(conn.id)}/databases`);
      state.databases = (data.databases || [])
        .map(item => typeof item === "string" ? item : item?.name)
        .filter(Boolean);
      closeModal();
      renderRail();
      toast(`${t("已创建数据库")} ${database}`, "ok");
    },
  });
}

/* ── Redis 键浏览 ─────────────────────────────────────────── */

/** 清空 Redis 键浏览缓存。 */
function resetRedisState() {
  state.redis.groups = [];
  state.redis.keys.clear();
  state.redis.hasMore.clear();
  state.redis.expanded.clear();
  state.redis.loading.clear();
  state.redis.page.clear();
  state.redis.loaded = false;
  state.redis.current = null;
}

/** 加载 Redis 键类型分组。 */
async function loadRedisGroups() {
  const conn = activeConnection();
  if (!conn) { return; }
  resetRedisState();
  try {
    const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables`);
    state.redis.groups = data.tables || [];
  } catch (error) {
    state.redis.groups = [];
    throw error;
  } finally {
    state.redis.loaded = true;
    renderRail();
  }
}

/** 按分组分页读取 Redis 键。 */
async function loadRedisKeys(group, page) {
  const conn = activeConnection();
  if (!conn) { return; }
  state.redis.loading.add(group);
  renderRail();
  try {
    const query = new URLSearchParams({ group, page: String(page) });
    // 左栏筛选同时作为 MATCH 模式下发，减少大库扫描结果。
    if (state.filter) { query.set("filter", `*${state.filter}*`); }
    const data = await api(`/connections/${encodeURIComponent(conn.id)}/keys?${query}`);
    const rows = data.result?.rows || [];
    const items = rows.map(row => ({ key: String(row[0] ?? ""), type: String(row[1] ?? "") }));
    const current = page > 0 ? (state.redis.keys.get(group) || []) : [];
    const merged = page > 0 ? [...current, ...items] : items;
    state.redis.keys.set(group, merged);
    state.redis.hasMore.set(group, Boolean(data.hasMore));
    state.redis.page.set(group, page);
  } finally {
    state.redis.loading.delete(group);
    renderRail();
  }
}

/** 展开或收起 Redis 键分组。 */
async function toggleRedisGroup(group) {
  if (state.redis.expanded.has(group)) {
    state.redis.expanded.delete(group);
    renderRail();
    return;
  }
  state.redis.expanded.add(group);
  renderRail();
  if (!state.redis.keys.has(group)) {
    await loadRedisKeys(group, 0).catch(error => toast(error.message, "err"));
  }
}

/**
 * 左栏筛选变化后重新扫描 Redis 键。
 *
 * 筛选既作用于已缓存的键，也作为 MATCH 模式下发给服务端；重新拉取可以
 * 避免已展开分组只显示旧缓存中的少量命中项。
 */
async function refreshRedisFilter() {
  const conn = activeConnection();
  if (!conn || !isRedisConnection(conn) || !state.redis.groups.length) { return; }
  console.debug("[sqlens] redis filter changed, rescanning groups", state.filter);
  const groups = state.redis.groups.filter(group =>
    state.filter || state.redis.expanded.has(group.name));
  await Promise.all(
    groups.map(group =>
      loadRedisKeys(group.name, 0).catch(error => toast(error.message, "err"))),
  );
}

/** 读取单个 Redis 键的条目并在结果区展示。 */
async function openRedisKey(group, key, type) {
  const conn = activeConnection();
  if (!conn) { return; }
  const query = new URLSearchParams({ key, type: type || "string", page: "0" });
  const data = await api(`/connections/${encodeURIComponent(conn.id)}/keys?${query}`);
  state.redis.current = { group, key, type: type || "string" };
  // 编码后的表名同时携带类型与键名，网格保存时驱动可无歧义地还原目标。
  const table = redisKeyTable(type || "string", key);
  state.selectedTable = { schema: group, table };
  state.query.result = data.result;
  state.query.sql = "";
  state.query.error = "";
  state.query.resultIndex = 0;
  state.query.useReact = true;
  state.query.reactKind = "dataGrid";
  state.query.reactInstanceId = `redis-key-${conn.id}-${table}`;
  resetResultView();
  state.consoleTab = "result";
  showReactQueryResult({
    instanceId: state.query.reactInstanceId,
    connectionId: conn.id,
    driverType: conn.type,
    tableName: table,
    schemaName: group,
    tabKind: "dataGrid",
    tabTitle: key,
    activate: true,
    data: data.result,
    pageSize: Number(dom.limitSelect.value) || state.resultView.pageSize || 10,
    hasMore: Boolean(data.hasMore),
    querySql: "",
  });
  dom.consoleMeta.textContent = `${fmtNumber(data.result?.rows?.length || 0)} ${t("行")}`;
  renderRail();
  setConsoleTab("result");
  console.info("[sqlens] dispatch redis key grid", state.query.reactInstanceId, type || "string");
}

/**
 * 把 Redis 类型与键名编码为网格可识别的表名。
 *
 * 与 daemon 端 encodeRedisKeyTable 保持一致，使用 base64url 避免键名中的
 * 任意字符与分隔符冲突。
 */
function redisKeyTable(type, key) {
  const bytes = new TextEncoder().encode(`${type}\u0000${key}`);
  let binary = "";
  for (const byte of bytes) { binary += String.fromCharCode(byte); }
  return "rk:" + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * 把编辑器中的 Redis 原生命令映射为可编辑网格目标。
 *
 * 只识别官方读取命令，命令无法明确对应单个键时不提供编辑目标，
 * 避免把普通查询错误地当成可写表格。
 */
function redisGridTargetFromCommand(sql) {
  const line = String(sql || "")
    .split(/\r?\n/)
    .map(item => item.replace(/--.*$/, "").trim())
    .find(Boolean) || "";
  const match = line.match(/^([A-Za-z]+)\s+(\S+)/);
  if (!match) { return null; }
  const command = match[1].toUpperCase();
  const key = match[2];
  if (["GET", "SET", "TYPE", "TTL", "EXPIRE", "PERSIST", "DEL", "UNLINK"].includes(command)) {
    return { type: "string", key };
  }
  if (["HGET", "HGETALL", "HSET", "HDEL", "HSCAN", "HMGET"].includes(command)) {
    return { type: "hash", key };
  }
  if (["LRANGE", "LLEN", "LPUSH", "RPUSH", "LSET", "LREM"].includes(command)) {
    return { type: "list", key };
  }
  if (["SMEMBERS", "SISMEMBER", "SADD", "SREM", "SCARD"].includes(command)) {
    return { type: "set", key };
  }
  if (["ZRANGE", "ZSCORE", "ZADD", "ZREM", "ZCARD"].includes(command)) {
    return { type: "zset", key };
  }
  if (command === "XINFO") {
    const streamMatch = line.match(/^XINFO\s+STREAM\s+(\S+)/i);
    return streamMatch ? { type: "stream", key: streamMatch[1] } : null;
  }
  if (["XRANGE", "XADD", "XDEL", "XLEN"].includes(command)) {
    return { type: "stream", key };
  }
  return null;
}

/* ── 草稿 ─────────────────────────────────────────────────── */

/** 读取本地编辑器草稿；没有草稿时返回空语句，由编辑器占位提示展示默认值。 */
function loadDraft() {
  try {
    const value = localStorage.getItem(DRAFT_KEY);
    if (typeof value !== "string") { return ""; }
    return isDefaultStatement(value) ? "" : value;
  } catch {
    return "";
  }
}

/** 生成编辑器页签标识。 */
function nextEditorTabId() {
  editorTabSeq += 1;
  return `tab-${Date.now().toString(36)}-${editorTabSeq}`;
}

/** 返回当前页签。 */
function activeEditorTab() {
  return state.editorTabs.find(tab => tab.id === state.activeEditorTabId) || null;
}

/**
 * 把编辑器当前内容写回所属页签。
 *
 * 收藏页签带固定标题，用户改动内容后改为按 SQL 内容显示标题，
 * 避免页签名称与实际语句不一致。
 */
function captureActiveTab() {
  const tab = activeEditorTab();
  if (!tab || !editor) { return; }
  const value = editor.getValue();
  if (value === tab.sql) { return; }
  tab.sql = value;
  if (tab.title && tab.titleBase !== undefined && value !== tab.titleBase) {
    tab.title = "";
    tab.titleBase = undefined;
  }
}

/** 返回页签展示标题；空页签显示“未命名”。 */
function editorTabTitle(tab) {
  if (tab.title) { return tab.title; }
  return String(tab.sql || "").trim() ? queryTabTitle(tab.sql) : t("未命名");
}

/** 渲染编辑器页签栏，并把当前页签滚入可视区域。 */
function renderEditorTabs() {
  const host = dom.editorTabs;
  if (!host) { return; }
  if (!state.editorTabs.length) {
    host.innerHTML = `<button class="editor-tab-add" type="button" data-action="editor-tab-add" title="${esc(t("新建查询"))}">+</button>`;
    return;
  }
  host.innerHTML = state.editorTabs.map(tab => {
    const active = tab.id === state.activeEditorTabId;
    const title = editorTabTitle(tab);
    return `<div class="editor-tab ${active ? "active" : ""}" role="presentation">
      <button class="editor-tab-label" type="button" role="tab" aria-selected="${active}" data-action="editor-tab" data-tab="${esc(tab.id)}" title="${esc(title)}">${esc(title)}</button>
      <button class="editor-tab-close" type="button" data-action="editor-tab-close" data-tab="${esc(tab.id)}" title="${t("关闭页签")}" aria-label="${t("关闭页签")}">×</button>
    </div>`;
  }).join("") + `<button class="editor-tab-add" type="button" data-action="editor-tab-add" title="${esc(t("新建查询"))}">+</button>`;
  host.querySelector(".editor-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** 把全部页签与当前页签写入本地存储。 */
function persistEditorTabs() {
  try {
    localStorage.setItem(EDITOR_TABS_KEY, JSON.stringify({
      activeId: state.activeEditorTabId,
      tabs: state.editorTabs.map(tab => ({ id: tab.id, sql: tab.sql, title: tab.title || "" })),
    }));
  } catch {
    /* 本地存储不可用时页签只在本次会话内有效 */
  }
}

/**
 * 恢复页签；旧版本只有单份草稿时迁移为单个页签。
 */
function restoreEditorTabs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(EDITOR_TABS_KEY) || "null");
    if (parsed && Array.isArray(parsed.tabs)) {
      const tabs = parsed.tabs
        .filter(tab => tab && typeof tab.sql === "string")
        .map(tab => ({
          id: String(tab.id || nextEditorTabId()),
          sql: isDefaultStatement(tab.sql) ? "" : tab.sql,
          title: typeof tab.title === "string" ? tab.title : "",
        }));
      if (tabs.length) {
        const activeId = tabs.some(tab => tab.id === parsed.activeId) ? parsed.activeId : tabs[0].id;
        console.info("[sqlens] 恢复编辑器页签", tabs.length);
        return { tabs, activeId };
      }
    }
  } catch (error) {
    console.warn("[sqlens] 页签恢复失败，回退到单份草稿", error);
  }
  const tab = { id: nextEditorTabId(), sql: loadDraft(), title: "" };
  return { tabs: [tab], activeId: tab.id };
}

/** 切换页签；切换前先把当前编辑内容写回旧页签。 */
function selectEditorTab(id) {
  const tab = state.editorTabs.find(item => item.id === id);
  if (!tab) { return; }
  if (tab.id === state.activeEditorTabId) {
    editor.focus();
    return;
  }
  captureActiveTab();
  state.activeEditorTabId = tab.id;
  editor.setValue(tab.sql, true);
  renderEditorTabs();
  scheduleDraftSave();
  console.info("[sqlens] 切换编辑器页签", tab.id);
}

/**
 * 新建页签并切换过去。
 *
 * title 仅用于收藏 SQL 一类有明确名称的内容；用户改动后恢复按内容命名。
 */
function addEditorTab(sql = "", title = "") {
  captureActiveTab();
  const tab = {
    id: nextEditorTabId(),
    sql: String(sql || ""),
    title: String(title || ""),
    titleBase: title ? String(sql || "") : undefined,
  };
  state.editorTabs.push(tab);
  state.activeEditorTabId = tab.id;
  editor.setValue(tab.sql, true);
  renderEditorTabs();
  scheduleDraftSave();
  console.info("[sqlens] 新建编辑器页签", tab.id, title || "未命名");
  return tab;
}

/** 关闭页签；关闭最后一个时保留一个空白页签。 */
function closeEditorTab(id) {
  const index = state.editorTabs.findIndex(tab => tab.id === id);
  if (index < 0) { return; }
  const closingActive = state.activeEditorTabId === id;
  if (closingActive) { captureActiveTab(); }
  state.editorTabs.splice(index, 1);
  if (!state.editorTabs.length) {
    const tab = { id: nextEditorTabId(), sql: "", title: "" };
    state.editorTabs.push(tab);
    state.activeEditorTabId = tab.id;
    editor.setValue(tab.sql, true);
  } else if (closingActive) {
    const next = state.editorTabs[Math.min(index, state.editorTabs.length - 1)];
    state.activeEditorTabId = next.id;
    editor.setValue(next.sql, true);
  }
  renderEditorTabs();
  scheduleDraftSave();
  console.info("[sqlens] 关闭编辑器页签", id);
}

/** 关闭除指定页签之外的所有编辑器页签。 */
function closeOtherEditorTabs(id) {
  const keep = state.editorTabs.find(tab => tab.id === id);
  if (!keep) { return; }
  captureActiveTab();
  const kept = state.editorTabs.find(tab => tab.id === id);
  const keepSql = kept?.sql ?? keep.sql;
  state.editorTabs = [kept || keep];
  state.activeEditorTabId = id;
  editor.setValue(keepSql, true);
  renderEditorTabs();
  scheduleDraftSave();
  console.info("[sqlens] 关闭其他编辑器页签", id);
}

/** 关闭全部编辑器页签，并保留一个默认页签用于继续编写。 */
function closeAllEditorTabs() {
  captureActiveTab();
  const tab = { id: nextEditorTabId(), sql: "", title: "" };
  state.editorTabs = [tab];
  state.activeEditorTabId = tab.id;
  editor.setValue(tab.sql, true);
  renderEditorTabs();
  scheduleDraftSave();
  console.info("[sqlens] 关闭全部编辑器页签");
}

/** 立即把编辑器内容写入本地草稿与页签存储。 */
function saveDraftNow() {
  if (!editor) { return; }
  captureActiveTab();
  persistEditorTabs();
  renderEditorTabs();
  const value = editor.getValue() || "";
  if (value === savedDraft) { return; }
  savedDraft = value;
  try {
    localStorage.setItem(DRAFT_KEY, value);
  } catch {
    /* 本地存储不可用时不影响查询 */
  }
}

/** 编辑器变化后的草稿防抖保存。 */
function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraftNow, 700);
}

/* ── 查询与结果 ───────────────────────────────────────────── */

/**
 * 判断当前结果是否适合交给 React 结果区渲染。
 *
 * 单结果集查询、执行结果、执行计划与表结构页签都走 React；多结果集
 * 查询仍由旧结果视图处理，避免丢失结果集页签。
 */
function shouldUseReactResult() {
  if (!state.query.useReact) { return false; }
  // 图表、仪表盘与 ER 图页签由桥接层直接建立，不依赖旧查询结果。
  if (["execResult", "queryPlan", "structureView", "chart", "dashboard", "erDiagram", "mcp", "aiActivity"].includes(state.query.reactKind)) { return true; }
  const result = state.query.result;
  return Boolean(
    result?.columns?.length &&
    !(result.resultSets?.length),
  );
}

/** 显示 React 结果区，并隐藏旧结果视图。 */
function showReactConsole() {
  if (dom.reactResultsRoot) { dom.reactResultsRoot.hidden = false; }
  if (dom.legacyConsole) { dom.legacyConsole.hidden = true; }
}

/** 显示旧结果视图，并隐藏 React 结果区。 */
function showLegacyConsole() {
  if (dom.reactResultsRoot) { dom.reactResultsRoot.hidden = true; }
  if (dom.legacyConsole) { dom.legacyConsole.hidden = false; }
}

/**
 * 从 SQL 生成结果页签标题。
 *
 * 取第一行有效语句并压缩空白，超长时截断，与源扩展的页签命名一致。
 */
function queryTabTitle(sql) {
  const line = String(sql || "")
    .split("\n")
    .map(item => item.replace(/--[^\n]*/, "").trim())
    .find(item => item.length > 0);
  const text = (line || "Query").replace(/\s+/g, " ");
  return text.length > 28 ? `${text.slice(0, 28)}…` : text;
}

/**
 * 判断查询错误是否可以靠“重连 + 重新选库”自动恢复。
 *
 * 只覆盖连接失效与未选库两类确定性错误；语法错误、权限错误不重试，
 * 避免把同一条错误执行两次。
 */
function isRecoverableQueryError(error) {
  const message = String(error?.message || error || "");
  return /connection is not open|no active connection|connection not found|no database selected|protocol_connection_lost|econnreset|econnrefused/i.test(message);
}

/**
 * 运行编辑器或指定 SQL。
 *
 * options.keepEditor 为 true 时不把临时语句写回编辑器，供预览、执行计划和
 * 结构查询等辅助操作使用。
 */
async function runQuery(sqlOverride, options = {}) {
  if (state.query.running) { return; }
  const sql = String(sqlOverride ?? editor.getValue()).trim();
  if (!sql) { toast(t("SQL 为空"), "err"); return; }
  if (sqlOverride !== undefined && !options.keepEditor) { editor.setValue(sql, true); }

  let conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (!conn.connected) {
    try { await connectConnection(conn.id); conn = activeConnection(); }
    catch (error) { toast(error.message || String(error), "err"); return; }
  }

  // 安全模式只约束页面入口；AI 工具仍按 readOnly、allowWrite、allowDdl 独立判定。
  if (state.settings?.safeMode !== false && !options.confirmed && isWriteSql(sql, conn.type)) {
    openConfirm({
      title: t("确认执行写语句"),
      message: `${t("当前连接为「")}${conn.name}${t("」，以下语句会修改数据或结构：\\n")}${sql.slice(0, 600)}${sql.length > 600 ? "…" : ""}`,
      confirmText: t("执行"),
      onConfirm: async () => {
        closeModal();
        await runQuery(sql, { ...options, confirmed: true });
      },
    });
    return;
  }

  // 自动收藏在真正执行前完成，失败不阻断查询。
  if (state.settings?.autoSaveQueries) {
    await autoSaveQuery(conn, sql).catch(error => toast(`${t("自动收藏失败：")}${error.message || error}`, "err"));
  }

  await saveDraftNow();
  state.query.running = true;
  state.query.error = "";
  state.query.result = null;
  state.query.sql = sql;
  // 执行新查询后，结果区不再对应左栏的 Redis 键条目。
  state.redis.current = null;
  state.query.resultIndex = 0;
  state.query.useReact = false;
  state.query.reactInstanceId = "";
  state.query.reactKind = "";
  resetResultView();
  state.consoleTab = "result";
  state.query.controller = new AbortController();
  dom.btnRun.disabled = true;
  dom.btnCancel.hidden = false;
  dom.consoleMeta.textContent = t("执行中…");
  setStatus("run", t("查询执行中"));
  renderConsole();
  const startedAt = Date.now();

  try {
    const maxRows = Number(dom.limitSelect.value) || 10;
    // 使用闭包发请求，重连后连接 id 与当前库可能变化，重试时自动取最新值。
    const requestQuery = () => api("/query", {
      method: "POST",
      body: {
        connectionId: conn.id,
        sql,
        maxRows,
        // 简单 SELECT 由 daemon 改写为 LIMIT pageSize + 1 OFFSET page * pageSize；
        // 复杂 SQL 会保持原语义，页面按单次取数上限展示。
        page: 0,
        pageSize: maxRows,
      },
      signal: state.query.controller.signal,
    });
    let data;
    try {
      data = await requestQuery();
    } catch (error) {
      // 连接被 daemon 回收或驱动未选库时自动恢复一次：重连、重新同步库再重试，
      // 避免用户看到“连接未 open / No database selected”后还要手动操作。
      if (error?.name === "AbortError" || !isRecoverableQueryError(error)) { throw error; }
      console.warn("[sqlens] query failed, retrying after reconnect:", error?.message || error);
      await connectConnection(conn.id, { silent: true });
      conn = activeConnection() || conn;
      await syncSelectedDatabase(conn);
      data = await requestQuery();
    }
    state.query.result = data.result;
    const result = data.result;
    const serverPaged = Boolean(result?.pagination?.applied);
    const hasMore = serverPaged ? Boolean(result.pagination?.hasMore) : false;
    // 单结果集查询交给 React 数据网格；写语句与失败交给执行结果页签。
    if (result?.columns?.length && !result.resultSets?.length) {
      const instanceId = `query-${conn.id}-${sql}`;
      state.query.useReact = true;
      state.query.reactInstanceId = instanceId;
      state.query.reactKind = "dataGrid";
      // Redis 查询结果同样走可编辑网格：按原生命令映射到键分组或单键目标，
      // 两种入口因此共用页签标题、工具栏与保存链路。
      const redisTarget = isRedisConnection(conn) ? redisGridTargetFromCommand(sql) : null;
      showReactQueryResult({
        instanceId,
        connectionId: conn.id,
        driverType: conn.type,
        tableName: redisTarget?.key ? redisKeyTable(redisTarget.type, redisTarget.key) : redisTarget?.group,
        schemaName: redisTarget?.type || "",
        tabKind: "dataGrid",
        tabTitle: queryTabTitle(sql),
        activate: true,
        data: result,
        pageSize: Number(dom.limitSelect.value) || state.resultView.pageSize || 10,
        serverPaged,
        hasMore,
        totalRows: null,
        querySql: sql,
      });
      console.info("[sqlens] dispatch react query result", instanceId, result.rows?.length || 0, "serverPaged", serverPaged);
    } else {
      const instanceId = `exec-${conn.id}-${sql}`;
      state.query.useReact = true;
      state.query.reactInstanceId = instanceId;
      state.query.reactKind = "execResult";
      showReactExecutionResult({
        instanceId,
        connectionId: conn.id,
        sql,
        tabTitle: queryTabTitle(sql),
        data: {
          affectedRows: result?.affectedRows ?? 0,
          executionTime: result?.executionTime,
          messages: result?.messages || [],
        },
      });
      showReactConsole();
      console.info("[sqlens] dispatch react execution result", instanceId, result?.affectedRows ?? 0);
    }
    dom.consoleMeta.textContent = result.affectedRows
      ? `${fmtNumber(result.affectedRows)} ${t("行受影响 ·")} ${result.executionTime} ms`
      : `${fmtNumber(result.rows?.length || 0)} ${t("行 ·")} ${result.executionTime} ms${result.truncated ? " " + t("· 已截断") : ""}`;
    setStatus("ok", t("查询完成"));
    pushHistory({
      sql,
      at: startedAt,
      ms: Number(result.executionTime) || (Date.now() - startedAt),
      rows: result.rows?.length || 0,
      affectedRows: Number(result.affectedRows) || 0,
      error: "",
      connection: conn.name,
      database: state.currentDatabase || "",
    });
  } catch (error) {
    if (error?.name !== "AbortError") {
      state.query.error = error.message || String(error);
      const instanceId = `exec-${conn.id}-${sql}`;
      state.query.useReact = true;
      state.query.reactInstanceId = instanceId;
      state.query.reactKind = "execResult";
      showReactExecutionResult({
        instanceId,
        connectionId: conn.id,
        sql,
        tabTitle: queryTabTitle(sql),
        data: { error: `${t("查询失败：")}${state.query.error}` },
      });
      showReactConsole();
      console.info("[sqlens] dispatch react query error", instanceId, state.query.error);
      dom.consoleMeta.textContent = t("执行失败");
      setStatus("err", t("查询失败"));
      pushHistory({
        sql,
        at: startedAt,
        ms: Date.now() - startedAt,
        rows: 0,
        affectedRows: 0,
        error: state.query.error,
        connection: conn.name,
        database: state.currentDatabase || "",
      });
    } else {
      dom.consoleMeta.textContent = t("已取消");
      setStatus("ok", t("已取消"));
    }
  } finally {
    state.query.running = false;
    state.query.controller = null;
    dom.btnRun.disabled = false;
    dom.btnCancel.hidden = true;
    renderConsole();
    updateContext();
  }
}

/**
 * 判断 SQL 是否包含写语句。
 *
 * Redis 每行一条命令，按首词判断；其余驱动跳过注释与字符串后匹配
 * 语句关键字，避免把 SELECT 中的普通单词误判为写操作。
 */
function isWriteSql(sql, type) {
  const text = String(sql || "");
  if (String(type || "").toLowerCase() === "redis") {
    return text.split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line && !line.startsWith("#"))
      .some(line => /^(set|mset|hset|hmset|lpush|rpush|sadd|zadd|xadd|del|unlink|expire|rename|flushdb|flushall|eval|script)\b/i.test(line));
  }
  const stripped = stripSqlComments(text);
  return /(^|;)\s*(insert|update|delete|create|alter|drop|truncate|replace|merge|grant|revoke|rename|call|exec|execute)\b/i.test(stripped);
}

/** 去掉 SQL 行注释与块注释，保留字符串原文。 */
function stripSqlComments(sql) {
  let output = "";
  let quote = "";
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];
    if (quote) {
      output += char;
      if (char === "\\" && quote !== "`") { output += next || ""; index += 1; continue; }
      if (char === quote) {
        if (next === quote) { output += next; index += 1; continue; }
        quote = "";
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") { quote = char; output += char; continue; }
    if (char === "-" && next === "-") {
      while (index < sql.length && sql[index] !== "\n") { index += 1; }
      output += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) { index += 1; }
      index += 1;
      output += " ";
      continue;
    }
    output += char;
  }
  return output;
}

/**
 * 把当前 SQL 写入收藏目录。
 *
 * 同一连接下按 SQL 文本去重；已存在时直接返回，不覆盖用户已改名的收藏。
 */
async function autoSaveQuery(conn, sql) {
  const normalized = String(sql || "").trim();
  if (!normalized) { return; }
  await loadSavedQueries();
  const group = state.savedQueries.find(item => item.connectionId === conn.id);
  if (group?.queries?.some(query => String(query.sql || "").trim() === normalized)) { return; }
  await api("/saved-queries", {
    method: "POST",
    body: {
      connectionId: conn.id,
      connectionName: conn.name,
      name: defaultQueryName(normalized),
      sql: normalized,
    },
  });
  state.sectionCollapsed.delete("saved");
  await loadSavedQueries();
}

/** 取消当前查询。 */
async function cancelQuery() {
  const conn = activeConnection();
  state.query.controller?.abort();
  if (conn) {
    await api("/cancel", { method: "POST", body: { connectionId: conn.id } }).catch(() => undefined);
  }
}

/** 去掉 SQL 末尾分号，便于拼接 EXPLAIN 前缀。 */
function stripSqlTerminator(sql) {
  return String(sql || "").trim().replace(/;+\s*$/, "");
}

/**
 * 为当前编辑器 SQL 生成执行计划。
 *
 * 计划由 daemon 按驱动生成，页面只负责派发到 React 计划页签；同一连接
 * 复用固定实例 id，再次点击会刷新同一个页签。
 */
async function explainQuery() {
  let conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (!conn.connected) {
    try { await connectConnection(conn.id); conn = activeConnection(); }
    catch (error) { toast(error.message || String(error), "err"); return; }
  }
  if (!conn) { return; }
  const sql = stripSqlTerminator(editor.getValue());
  if (!sql) { toast(t("SQL 为空"), "err"); return; }

  dom.consoleMeta.textContent = t("生成执行计划…");
  setStatus("run", t("生成执行计划"));
  try {
    const response = await api("/explain", {
      method: "POST",
      body: { connectionId: conn.id, sql },
    });
    const instanceId = `query-plan-${conn.id}`;
    state.query.useReact = true;
    state.query.reactKind = "queryPlan";
    showReactQueryPlan({
      instanceId,
      connectionId: conn.id,
      sql,
      driverType: response.driverType || conn.type,
      plan: response.plan,
      remount: true,
    });
    showReactConsole();
    state.consoleTab = "result";
    setConsoleTab("result");
    dom.consoleMeta.textContent = t("执行计划");
    setStatus("ok", t("计划已生成"));
    console.info("[sqlens] dispatch query plan", instanceId, response.driverType);
  } catch (error) {
    const message = error.message || String(error);
    dom.consoleMeta.textContent = t("计划失败");
    setStatus("err", t("计划失败"));
    toast(`${t("生成执行计划失败：")}${message}`, "err");
    console.error("[sqlens] explain failed", error);
  }
}

/** 返回全部结果集，主结果位于第一位。 */
function resultSets() {
  const result = state.query.result;
  if (!result) { return []; }
  return [
    { columns: result.columns || [], rows: result.rows || [] },
    ...(result.resultSets || []).map(extra => ({ columns: extra.columns || [], rows: extra.rows || [] })),
  ];
}

/** 返回当前激活的结果集。 */
function activeResultSet() {
  const sets = resultSets();
  if (!sets.length) { return null; }
  return sets[Math.min(state.query.resultIndex, sets.length - 1)];
}

/** 每次执行新查询时重置筛选、排序与分页。 */
function resetResultView() {
  state.resultView = {
    filter: "",
    sort: [],
    columnFilters: {},
    filterMatchCase: false,
    filterRow: false,
    view: "table",
    quickRow: null,
    quickFilter: "",
    page: 1,
    pageSize: state.resultView.pageSize || 100,
    hidden: new Set(),
    menu: "",
    selected: null,
    editMode: false,
    edits: new Map(),
    addedRows: [],
    undoStack: [],
    redoStack: [],
    editingCell: null,
  };
}

/** 读取列名，兼容字符串与对象两种列描述。 */
function columnName(column) {
  return String(column?.name ?? column ?? "");
}

/** 读取列类型，缺失时返回空串。 */
function columnType(column) {
  return String(column?.type || column?.rawType || "");
}

/** 把单元格归一化为可复制、可筛选的文本。 */
function cellText(cell) {
  if (cell === null || cell === undefined) { return "NULL"; }
  if (typeof cell === "object") {
    try { return JSON.stringify(cell); } catch { return String(cell); }
  }
  return String(cell);
}

/** 比较两个单元格，数字优先按数值排序，空值始终排在末尾。 */
function compareCells(left, right) {
  const leftEmpty = left === null || left === undefined;
  const rightEmpty = right === null || right === undefined;
  if (leftEmpty || rightEmpty) { return leftEmpty === rightEmpty ? 0 : (leftEmpty ? 1 : -1); }
  if (typeof left === "number" && typeof right === "number") { return left - right; }
  return String(left).localeCompare(String(right), "zh-CN", { numeric: true, sensitivity: "base" });
}

/** 列筛选支持的操作符与显示文案。 */
const COLUMN_FILTER_OPERATORS = [
  { value: "contains", label: t("包含"), needsValue: true },
  { value: "eq", label: t("等于"), needsValue: true },
  { value: "neq", label: t("不等于"), needsValue: true },
  { value: "gt", label: t("大于"), needsValue: true },
  { value: "gte", label: t("大于等于"), needsValue: true },
  { value: "lt", label: t("小于"), needsValue: true },
  { value: "lte", label: t("小于等于"), needsValue: true },
  { value: "startsWith", label: t("前缀"), needsValue: true },
  { value: "endsWith", label: t("后缀"), needsValue: true },
  { value: "regex", label: t("正则"), needsValue: true },
  { value: "empty", label: t("空字符串"), needsValue: false },
  { value: "notEmpty", label: t("非空字符串"), needsValue: false },
  { value: "null", label: t("为 NULL"), needsValue: false },
  { value: "notNull", label: t("非 NULL"), needsValue: false },
];

/** 根据列类型选择默认筛选操作符，数值列默认使用“大于”。 */
function defaultFilterOperator(column) {
  const type = `${columnType(column)} ${column?.normalizedType || ""}`.toLowerCase();
  if (/\b(date|time|timestamp|datetime)\b/.test(type)) { return "gte"; }
  if (/\b(int|integer|numeric|decimal|number|float|double|real|money)\b/.test(type)) { return "gt"; }
  return "contains";
}

/** 判断某个列筛选是否已经生效。 */
function isColumnFilterActive(filter) {
  if (!filter) { return false; }
  const spec = COLUMN_FILTER_OPERATORS.find(item => item.value === filter.operator);
  if (spec && !spec.needsValue) { return true; }
  return String(filter.value || "").trim() !== "";
}

/** 按单个列筛选判断单元格是否命中。 */
function matchesColumnFilter(value, filter, matchCase) {
  if (!isColumnFilterActive(filter)) { return true; }
  const operator = filter.operator || "contains";
  const isNull = value === null || value === undefined;
  const isEmpty = isNull || String(value) === "";
  if (operator === "null") { return isNull; }
  if (operator === "notNull") { return !isNull; }
  if (operator === "empty") { return isEmpty; }
  if (operator === "notEmpty") { return !isEmpty; }
  if (isEmpty) { return false; }

  const needleRaw = String(filter.value || "").trim();
  if (!needleRaw) { return true; }
  const valueText = String(value);
  const haystack = matchCase ? valueText : valueText.toLowerCase();
  const needle = matchCase ? needleRaw : needleRaw.toLowerCase();

  switch (operator) {
    case "contains": return haystack.includes(needle);
    case "startsWith": return haystack.startsWith(needle);
    case "endsWith": return haystack.endsWith(needle);
    case "eq": return haystack === needle;
    case "neq": return haystack !== needle;
    case "regex": {
      try {
        return new RegExp(needleRaw, matchCase ? "" : "i").test(valueText);
      } catch {
        return false;
      }
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const valueNumber = typeof value === "number" ? value : Number(valueText);
      const needleNumber = Number(needleRaw);
      if (!Number.isNaN(valueNumber) && !Number.isNaN(needleNumber)) {
        if (operator === "gt") { return valueNumber > needleNumber; }
        if (operator === "gte") { return valueNumber >= needleNumber; }
        if (operator === "lt") { return valueNumber < needleNumber; }
        return valueNumber <= needleNumber;
      }
      const cmp = valueText.localeCompare(needleRaw, "zh-CN", { numeric: true });
      if (operator === "gt") { return cmp > 0; }
      if (operator === "gte") { return cmp >= 0; }
      if (operator === "lt") { return cmp < 0; }
      return cmp <= 0;
    }
    default:
      return true;
  }
}

/** 当前结果集是否允许编辑。 */
function resultEditable(set) {
  if (!set || !set.rows.length) { return false; }
  const conn = activeConnection();
  return Boolean(conn?.connected);
}

/**
 * 返回当前结果集的行编辑状态。
 *
 * 以结果集中的原始行号为键保存，切换筛选、排序或分页时仍能对应到
 * 同一行，避免编辑内容错位。
 */
function rowEditState(index) {
  return state.resultView.edits.get(index) || null;
}

/** 返回结果集中用于展示的行，包含新增行并标注编辑状态。 */
function gridRows(set) {
  const rows = set.rows.map((row, index) => {
    const edit = rowEditState(index);
    return {
      row: edit ? edit.data : (Array.isArray(row) ? row : [row]),
      original: Array.isArray(row) ? row : [row],
      index,
      status: edit ? edit.status : "unchanged",
      changedCols: edit ? edit.changedCols : [],
      addedKey: "",
    };
  });
  for (const added of state.resultView.addedRows) {
    rows.push({
      row: added.data,
      original: [],
      index: rows.length,
      status: "added",
      changedCols: added.data
        .map((cell, index) => (cell === null || cell === undefined ? -1 : index))
        .filter(index => index >= 0),
      addedKey: added.key,
    });
  }
  return rows;
}

/**
 * 按行号查找当前展示行。
 *
 * 行号来自 gridRows 的统一模型：原始行使用结果集下标，新增行紧跟在
 * 原始行之后。复制、行详情与编辑都通过这里取值，避免读到旧数据。
 */
function gridRowByIndex(set, index) {
  if (!set) { return null; }
  return gridRows(set).find(item => item.index === Number(index)) || null;
}

/** 判断当前是否已有未保存的网格变更。 */
function hasGridChanges() {
  return state.resultView.edits.size > 0 || state.resultView.addedRows.length > 0;
}

/**
 * 保存一次编辑快照，供撤销使用。
 *
 * 只复制顶层 Map 与数组；单元格数组在修改时整体替换，不做原地写入，
 * 因此浅拷贝足以还原到操作前的状态。
 */
function pushGridUndo() {
  state.resultView.undoStack.push({
    edits: new Map(state.resultView.edits),
    addedRows: state.resultView.addedRows.map(item => ({ key: item.key, data: item.data.slice() })),
  });
  if (state.resultView.undoStack.length > 100) { state.resultView.undoStack.shift(); }
  state.resultView.redoStack = [];
}

/** 恢复一份编辑快照；快照为空时返回 false。 */
function restoreGridSnapshot(snapshot) {
  if (!snapshot) { return false; }
  state.resultView.edits = new Map(snapshot.edits);
  state.resultView.addedRows = snapshot.addedRows.map(item => ({ key: item.key, data: item.data.slice() }));
  state.resultView.editingCell = null;
  state.resultView.quickRow = null;
  return true;
}

/** 撤销上一次网格编辑。 */
function undoGridEdit() {
  if (!state.resultView.undoStack.length) { return; }
  state.resultView.redoStack.push({
    edits: new Map(state.resultView.edits),
    addedRows: state.resultView.addedRows.map(item => ({ key: item.key, data: item.data.slice() })),
  });
  restoreGridSnapshot(state.resultView.undoStack.pop());
  renderResultTable();
}

/** 重做上一次撤销的网格编辑。 */
function redoGridEdit() {
  if (!state.resultView.redoStack.length) { return; }
  state.resultView.undoStack.push({
    edits: new Map(state.resultView.edits),
    addedRows: state.resultView.addedRows.map(item => ({ key: item.key, data: item.data.slice() })),
  });
  restoreGridSnapshot(state.resultView.redoStack.pop());
  renderResultTable();
}

/** 放弃全部未保存的网格编辑。 */
function discardGridEdits() {
  if (!hasGridChanges()) { return; }
  state.resultView.edits = new Map();
  state.resultView.addedRows = [];
  state.resultView.undoStack = [];
  state.resultView.redoStack = [];
  state.resultView.editingCell = null;
  state.resultView.quickRow = null;
  renderResult();
  toast(t("已放弃未保存的修改"));
}

/** 按列类型把输入文本转换为可提交的值。 */
function parseCellInput(text, column) {
  const raw = String(text ?? "");
  const type = columnType(column).toLowerCase();
  const trimmed = raw.trim();
  if (trimmed.toUpperCase() === "NULL") { return null; }
  if (/^(bool|bit|boolean)/.test(type)) {
    if (/^(true|1|t|yes)$/i.test(trimmed)) { return true; }
    if (/^(false|0|f|no)$/i.test(trimmed)) { return false; }
    return raw;
  }
  if (/^(int|smallint|bigint|tinyint|mediumint|serial|numeric|decimal|real|double|float|money|number)/.test(type)) {
    const number = Number(trimmed);
    return trimmed !== "" && Number.isFinite(number) ? number : raw;
  }
  if (/(json|jsonb)/.test(type)) {
    try { return JSON.parse(raw); } catch { return raw; }
  }
  return raw;
}

/**
 * 判断两个单元格的值是否等价。
 *
 * 编辑输入框以文本回显，字符串 "NULL" 与真正的 null 必须区分开，
 * 因此这里按类型比较，只有对象才退化为 JSON 文本比较。
 */
function sameCellValue(left, right) {
  if (left === right) { return true; }
  if (left === null || left === undefined || right === null || right === undefined) { return false; }
  if (typeof left === "object" && typeof right === "object") {
    try { return JSON.stringify(left) === JSON.stringify(right); } catch { return false; }
  }
  return false;
}

/**
 * 提交一个单元格的编辑。
 *
 * 原始行记录为 modified 并保留原始数据用于生成 WHERE；新增行直接改写
 * 新增行数据。值与原始值一致时清除该行的修改状态。
 */
function commitCellEdit(set, rowIndex, colIndex, value) {
  const item = gridRowByIndex(set, rowIndex);
  if (!item) { return; }
  if (item.status === "added") {
    const target = state.resultView.addedRows.find(added => added.key === item.addedKey);
    if (!target) { return; }
    if (sameCellValue(target.data[colIndex], value)) { return; }
    pushGridUndo();
    const data = target.data.slice();
    data[colIndex] = value;
    target.data = data;
    renderResultTable();
    return;
  }
  if (item.status === "deleted") { return; }

  const original = item.original.slice();
  const previous = rowEditState(rowIndex);
  const data = (previous ? previous.data : original).slice();
  if (sameCellValue(data[colIndex], value)) { return; }
  data[colIndex] = value;
  const changedCols = data
    .map((cell, index) => ({ cell, index }))
    .filter(entry => !sameCellValue(entry.cell, original[entry.index]))
    .map(entry => entry.index);

  pushGridUndo();
  if (!changedCols.length) {
    state.resultView.edits.delete(rowIndex);
  } else {
    state.resultView.edits.set(rowIndex, {
      status: "modified",
      data,
      original,
      changedCols,
    });
  }
  renderResultTable();
}

/** 在结果末尾追加一行空数据。 */
function addGridRow(set) {
  if (!set) { return; }
  pushGridUndo();
  addedRowSeq += 1;
  state.resultView.addedRows.push({
    key: `new-${addedRowSeq}`,
    data: set.columns.map(() => null),
  });
  state.resultView.page = Math.max(1, Math.ceil(gridRows(set).length / state.resultView.pageSize));
  renderResultTable();
  toast(t("已新增一行，双击单元格填写数据"), "ok");
}

/**
 * 进入单元格编辑态。
 *
 * 仅在编辑模式下允许，双击单元格或编辑模式下单击单元格都会走到这里。
 * 同时同步选中状态，便于删除行等操作定位到当前行。
 */
function beginCellEdit(rowIndex, colIndex) {
  if (!state.resultView.editMode) { return; }
  state.resultView.selected = { row: Number(rowIndex), col: Number(colIndex) };
  state.resultView.editingCell = { row: Number(rowIndex), col: Number(colIndex) };
  renderResultTable();
}

/** 退出单元格编辑态并重绘表格，用于取消编辑或提交完成后的收尾。 */
function endCellEdit() {
  state.resultView.editingCell = null;
  renderResultTable();
}

/**
 * 提交当前编辑框的值，并按需把焦点移动到相邻单元格。
 *
 * 提交前先清空 editingCell，避免重绘引发的 blur 再次提交同一单元格。
 */
function commitEditingCell(set, input, move) {
  const cell = state.resultView.editingCell;
  if (!set || !cell || !input) { return; }
  const rowIndex = Number(input.dataset.row);
  const colIndex = Number(input.dataset.col);
  const column = set.columns[colIndex];
  const value = parseCellInput(input.value, column);
  state.resultView.editingCell = null;
  commitCellEdit(set, rowIndex, colIndex, value);
  if (move) { moveCellEdit(set, rowIndex, colIndex, move); }
}

/**
 * 把编辑焦点移动到相邻单元格。
 *
 * 列方向在当前可见列之间循环；到达行尾时切换到当前页的下一行，
 * 到达行首时切换到上一行。
 */
function moveCellEdit(set, rowIndex, colIndex, direction) {
  const columns = visibleColumnIndexes(set);
  if (!columns.length) { return; }
  const rows = filteredResultRows(set);
  const pages = Math.max(1, Math.ceil(rows.length / state.resultView.pageSize));
  const start = (Math.min(state.resultView.page, pages) - 1) * state.resultView.pageSize;
  const pageRows = rows.slice(start, start + state.resultView.pageSize);
  let rowPosition = pageRows.findIndex(item => item.index === Number(rowIndex));
  if (rowPosition < 0) { rowPosition = 0; }
  let colPosition = columns.indexOf(Number(colIndex));
  if (colPosition < 0) { colPosition = 0; }

  let nextCol = colPosition + direction;
  let nextRow = rowPosition;
  if (nextCol >= columns.length) { nextCol = 0; nextRow += 1; }
  if (nextCol < 0) { nextCol = columns.length - 1; nextRow -= 1; }
  if (nextRow < 0 || nextRow >= pageRows.length) {
    state.resultView.editingCell = null;
    renderResultTable();
    return;
  }

  state.resultView.selected = { row: pageRows[nextRow].index, col: columns[nextCol] };
  state.resultView.editingCell = { row: pageRows[nextRow].index, col: columns[nextCol] };
  renderResultTable();
}

/** 标记选中行或新增行待删除；再次点击可取消删除标记。 */
function toggleDeleteGridRow(set, rowIndex) {
  const item = gridRowByIndex(set, rowIndex);
  if (!item) { return; }
  pushGridUndo();
  if (item.status === "added") {
    state.resultView.addedRows = state.resultView.addedRows.filter(added => added.key !== item.addedKey);
  } else if (item.status === "deleted") {
    state.resultView.edits.delete(item.index);
  } else {
    state.resultView.edits.set(item.index, {
      status: "deleted",
      data: item.row.slice(),
      original: item.original.slice(),
      changedCols: [],
    });
  }
  state.resultView.quickRow = null;
  renderResultTable();
}

/** 组装网格保存请求中的行变更。 */
function gridChanges(set) {
  const rows = [];
  for (const edit of state.resultView.edits.values()) {
    rows.push({
      status: edit.status,
      data: edit.data,
      original: edit.original,
      changedCols: edit.changedCols || [],
    });
  }
  for (const added of state.resultView.addedRows) {
    rows.push({ status: "added", data: added.data, original: [], changedCols: [] });
  }
  return rows;
}

/** 构造网格编辑请求体，连接与目标表从当前上下文推导。 */
function gridRequest(set) {
  const conn = activeConnection();
  return {
    connectionId: conn?.id,
    table: state.selectedTable?.table,
    schema: state.selectedTable?.schema,
    querySql: state.query.sql,
    columns: set.columns,
    rows: gridChanges(set),
  };
}

/** 预览待保存的变更 SQL，并在弹窗中展示与复制。 */
async function previewGridChanges() {
  const set = activeResultSet();
  if (!set || !hasGridChanges()) { toast(t("没有需要保存的变更"), "err"); return; }
  try {
    const data = await api("/grid/preview", { method: "POST", body: gridRequest(set) });
    const sql = String(data?.sql || "");
    dom.modal.innerHTML = `
      <div class="modal-head">${t("变更预览")}
        <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
      </div>
      <div class="modal-body"><pre class="sql-preview">${esc(sql || t("-- 没有可执行的语句"))}</pre></div>
      <div class="modal-foot">
        <button class="btn ghost" type="button" data-close>${t("关闭")}</button>
        <button class="btn" type="button" id="copyPreviewSql">${t("复制 SQL")}</button>
      </div>`;
    dom.modalScrim.hidden = false;
    dom.modal.querySelector("#copyPreviewSql")?.addEventListener("click", () => {
      void writeClipboard(sql, t("预览 SQL"));
    });
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/** 保存网格变更，成功后重新执行原查询刷新结果。 */
async function saveGridChanges() {
  const set = activeResultSet();
  if (!set || !hasGridChanges() || gridSaving) { return; }
  gridSaving = true;
  const sql = state.query.sql;
  try {
    const data = await api("/grid/apply", { method: "POST", body: gridRequest(set) });
    const applied = Number(data?.applied) || 0;
    state.resultView.edits = new Map();
    state.resultView.addedRows = [];
    state.resultView.undoStack = [];
    state.resultView.redoStack = [];
    state.resultView.editingCell = null;
    state.resultView.quickRow = null;
    toast(`${t("已保存")} ${fmtNumber(applied)} ${t("处变更")}`, "ok");
    if (state.redis.current) {
      // Redis 键条目与键列表都直接回读，不能用 showResult 时的标题当命令执行。
      const { group, key, type } = state.redis.current;
      await openRedisKey(group, key, type);
      await loadRedisKeys(group, 0).catch(() => {});
    } else if (sql) {
      await runQuery(sql, { keepEditor: true });
    } else {
      renderResult();
    }
  } catch (error) {
    toast(error.message || String(error), "err");
  } finally {
    gridSaving = false;
  }
}

/** 返回经过关键字筛选、列筛选与多列排序后的行，保留原始行号。 */
function filteredResultRows(set) {
  const keyword = state.resultView.filter.trim().toLowerCase();
  let rows = gridRows(set);
  if (keyword) {
    rows = rows.filter(item =>
      item.row.some(cell => cellText(cell).toLowerCase().includes(keyword)));
  }

  const filters = Object.entries(state.resultView.columnFilters)
    .filter(([, filter]) => isColumnFilterActive(filter));
  if (filters.length) {
    rows = rows.filter(item => filters.every(([index, filter]) =>
      matchesColumnFilter(item.row[Number(index)], filter, state.resultView.filterMatchCase)));
  }

  const sort = state.resultView.sort.filter(item => item && Number.isInteger(item.index));
  if (sort.length) {
    rows = rows.slice().sort((a, b) => {
      for (const item of sort) {
        const cmp = compareCells(a.row[item.index], b.row[item.index]);
        if (cmp) { return item.direction === "desc" ? -cmp : cmp; }
      }
      return 0;
    });
  }
  return rows;
}

/** 返回当前可见列的索引列表。 */
function visibleColumnIndexes(set) {
  return set.columns.map((_, index) => index)
    .filter(index => !state.resultView.hidden.has(index));
}

/** 切换控制台页签。 */
function setConsoleTab(tab) {
  state.consoleTab = tab;
  for (const [name, button] of [["result", dom.tabResult], ["history", dom.tabHistory], ["logs", dom.tabLogs]]) {
    const active = name === tab;
    button.classList.toggle("on", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  }
  $("btnClearConsole").title = tab === "logs" ? t("清空日志") : tab === "history" ? t("清空执行历史") : t("清空结果");
  // 结果页签按当前结果来源选择 React 或旧视图；历史与日志始终使用旧视图。
  if (tab === "result" && shouldUseReactResult()) {
    showReactConsole();
  } else {
    showLegacyConsole();
  }
  console.info("[sqlens] switch console tab", tab);
  renderConsole();
}

/** 渲染控制台（结果、历史或日志）。 */
function renderConsole() {
  if (state.consoleTab === "logs") { renderLogs(); return; }
  if (state.consoleTab === "history") { renderHistory(); return; }
  renderResult();
}

/** 渲染 SQL 回显条；Redis 原生命令由结果页签标题呈现，不重复显示命令。 */
function renderSqlEcho() {
  const sql = state.query.sql || "";
  if (!sql) { return ""; }
  return `
    <div class="result-sql" title="${esc(sql)}">
      <span class="result-sql-label">SQL</span>
      <code>${esc(sql.replace(/\s+/g, " ").trim())}</code>
      <button class="ibtn sm" type="button" data-action="copy-sql" title="${t("复制 SQL")}">${icon("copy")}</button>
    </div>`;
}

/** 返回某一列的排序状态；未参与排序时返回 undefined。 */
function sortState(index) {
  return state.resultView.sort.find(item => item.index === index);
}

/**
 * 切换某一列的排序。
 *
 * 普通点击替换为单列排序，并在升序、降序、取消之间循环；
 * Shift 点击在现有排序条件上追加或切换该列，实现多列排序。
 */
function toggleSortColumn(index, additive) {
  const current = sortState(index);
  if (additive) {
    if (!current) {
      state.resultView.sort.push({ index, direction: "asc" });
    } else if (current.direction === "asc") {
      current.direction = "desc";
    } else {
      state.resultView.sort = state.resultView.sort.filter(item => item.index !== index);
    }
  } else if (!current) {
    state.resultView.sort = [{ index, direction: "asc" }];
  } else if (current.direction === "asc") {
    state.resultView.sort = [{ index, direction: "desc" }];
  } else {
    state.resultView.sort = [];
  }
  state.resultView.page = 1;
  renderResultTable();
}

/** 读取某一列的筛选条件，不存在时返回默认操作符。 */
function columnFilter(index, column) {
  return state.resultView.columnFilters[index] || {
    operator: defaultFilterOperator(column),
    value: "",
  };
}

/** 渲染结果工具栏中的下拉菜单。 */
function renderResultMenu(set, menu) {
  if (menu === "columns") {
    return `
      <div class="result-menu">
        <div class="result-menu-head">${t("显示列")}
          <button class="result-menu-link" type="button" data-action="show-all-columns">${t("全部显示")}</button>
        </div>
        ${set.columns.map((column, index) => `
          <label class="result-menu-item">
            <input type="checkbox" data-action="toggle-column" data-index="${index}" ${state.resultView.hidden.has(index) ? "" : "checked"}>
            <span>${esc(columnName(column))}</span>
            ${columnType(column) ? `<em>${esc(columnType(column))}</em>` : ""}
          </label>`).join("")}
      </div>`;
  }
  if (menu === "export") {
    const items = [
      ["csv", t("CSV 文件")],
      ["tsv", t("TSV 文件")],
      ["json", t("JSON 文件")],
      ["sql", t("SQL 脚本")],
      ["xml", t("XML 文件")],
    ];
    return `
      <div class="result-menu">
        <div class="result-menu-head">${t("导出当前筛选结果")}</div>
        ${items.map(([format, label]) => `
          <button class="result-menu-item" type="button" data-action="export-format" data-format="${format}">
            <span>${label}</span>
          </button>`).join("")}
      </div>`;
  }
  const items = [
    ["csv", t("CSV（含表头）")],
    ["csv-noheader", t("CSV（无表头）")],
    ["tsv", t("TSV（含表头）")],
    ["tsv-noheader", t("TSV（无表头）")],
    ["json", "JSON"],
    ["xml", "XML"],
    ["insert", t("INSERT 语句")],
    ["update", t("UPDATE 语句")],
  ];
  return `
    <div class="result-menu">
      <div class="result-menu-head">${t("复制当前筛选结果")}</div>
      ${items.map(([format, label]) => `
        <button class="result-menu-item" type="button" data-action="copy-format" data-format="${format}">
          <span>${label}</span>
        </button>`).join("")}
    </div>`;
}

/** 把一行数据转换成以列名为键的对象，仅包含指定列。 */
function rowRecord(row, set, columns) {
  const record = {};
  for (const index of columns) {
    record[columnName(set.columns[index])] = row[index] ?? null;
  }
  return record;
}

/**
 * 渲染结果编辑工具栏。
 *
 * 仅在结果集可编辑且处于表格视图时出现；所有按钮都通过 data-action
 * 交由结果容器统一处理。
 */
function renderGridEditBar(set) {
  if (!resultEditable(set) || state.resultView.view !== "table") { return ""; }
  const dirty = hasGridChanges();
  const selected = state.resultView.selected;
  return `
    <div class="grid-edit-bar ${state.resultView.editMode ? "on" : ""}">
      <button class="result-tool ${state.resultView.editMode ? "on" : ""}" type="button" data-action="toggle-grid-edit" title="${t("开启后可双击单元格编辑")}">${icon("edit")}${t("编辑模式")}</button>
      ${state.resultView.editMode ? `
        <button class="result-tool" type="button" data-action="add-grid-row" title="${t("在结果末尾新增一行")}">${icon("plus")}${t("新增行")}</button>
        <button class="result-tool" type="button" data-action="delete-grid-row" ${selected ? "" : "disabled"} title="${t("标记选中行待删除")}">${icon("trash")}${t("删除行")}</button>
        <button class="result-tool" type="button" data-action="undo-grid" ${state.resultView.undoStack.length ? "" : "disabled"} title="${t("撤销")}">${t("撤销")}</button>
        <button class="result-tool" type="button" data-action="redo-grid" ${state.resultView.redoStack.length ? "" : "disabled"} title="${t("重做")}">${t("重做")}</button>
        <button class="result-tool" type="button" data-action="preview-grid" ${dirty ? "" : "disabled"} title="${t("预览将要执行的 SQL")}">${t("预览 SQL")}</button>
        <button class="result-tool primary" type="button" data-action="save-grid" ${dirty ? "" : "disabled"} title="${t("保存全部变更")}">${icon("download")}${t("保存")}${dirty ? ` (${gridChanges(set).length})` : ""}</button>
        <button class="result-tool" type="button" data-action="discard-grid" ${dirty ? "" : "disabled"} title="${t("放弃全部未保存修改")}">${t("放弃")}</button>
      ` : ""}
    </div>`;
}

/** 渲染结果状态条，集中展示耗时、影响行数与服务端消息。 */
function renderResultStatus(result, total) {
  const affected = Number(result.affectedRows) > 0
    ? `<span><b>${fmtNumber(result.affectedRows)}</b> ${t("行受影响")}</span>`
    : "";
  const messages = (result.messages || []).filter(Boolean);
  const messageText = messages.length
    ? `<span class="result-message" title="${esc(messages.join("\n"))}">${esc(messages[0])}</span>`
    : "";
  const warning = result.truncated ? `<span class="warn">${t("结果已截断")}</span>` : "";
  const time = Number.isFinite(Number(result.executionTime))
    ? `<span class="result-time"><b>${fmtNumber(result.executionTime)}</b> ms</span>`
    : "";
  return `
    <span class="result-count" id="resultCount">${state.resultView.filter ? `${t("匹配")} ${fmtNumber(total)} ${t("行")}` : `${t("共")} ${fmtNumber(total)} ${t("行")}`}</span>
    ${time}${warning}${affected}${messageText}`;
}

/**
 * 直接展示一份结果，不经过查询接口。
 *
 * 表预览、Redis 键条目与结构类操作共用结果区，需要重置筛选、排序与
 * 分页状态，并把控制台切回结果页签。
 */
function showResult(result, sql) {
  state.query.useReact = false;
  state.query.reactInstanceId = "";
  state.query.reactKind = "";
  state.query.result = result;
  state.query.error = "";
  state.query.sql = sql || "";
  state.query.resultIndex = 0;
  resetResultView();
  state.consoleTab = "result";
  setConsoleTab("result");
  dom.consoleMeta.textContent = `${fmtNumber(result?.rows?.length || 0)} ${t("行")}`;
}

/** 渲染查询结果主视图。 */
function renderResult() {
  if (shouldUseReactResult()) {
    showReactConsole();
    return;
  }
  showLegacyConsole();
  if (state.query.error) {
    dom.legacyConsole.innerHTML = `
      <div class="result-view">
        ${renderSqlEcho()}
        <div class="result-error">
          <b>${t("查询失败")}</b>
          <pre>${esc(state.query.error)}</pre>
        </div>
      </div>`;
    return;
  }
  const result = state.query.result;
  if (!result) {
    dom.legacyConsole.innerHTML = `
      <div class="result-empty">
        ${icon("empty")}
        <b>${esc(t(state.query.running ? "正在执行查询" : "还没有结果"))}</b>
        <span>${esc(t(state.query.running ? "可以点击编辑器右上角的取消按钮。" : "在编辑器中按 ⌘↵ 或 ⌘R 运行 SQL。"))}</span>
      </div>`;
    return;
  }

  const sets = resultSets();
  const index = Math.min(state.query.resultIndex, sets.length - 1);
  const active = sets[index];
  const tabs = sets.length > 1
    ? `<div class="result-tabs">${sets.map((_, i) => `<button class="result-tab ${i === index ? "on" : ""}" type="button" data-action="result-set" data-index="${i}">${t("结果")} ${i + 1}</button>`).join("")}</div>`
    : "";
  const total = filteredResultRows(active).length;
  const hasFilters = Object.values(state.resultView.columnFilters).some(isColumnFilterActive);

  const toolbar = active.columns.length
    ? `
      <div class="result-toolbar">
        ${tabs}
        <label class="result-filter">
          ${icon("search")}
          <input id="resultFilter" type="search" placeholder="${t("筛选结果")}" value="${esc(state.resultView.filter)}" autocomplete="off" spellcheck="false">
        </label>
        <button class="result-tool ${state.resultView.filterRow ? "on" : ""}" type="button" data-action="toggle-filter-row" title="${t("按列筛选")}">${icon("filter")}${t("列筛选")}</button>
        <div class="view-switch" role="group" aria-label="${t("结果视图")}">
          <button type="button" class="${state.resultView.view === "table" ? "on" : ""}" data-action="view-mode" data-view="table" title="${t("表格视图")}">${t("表格")}</button>
          <button type="button" class="${state.resultView.view === "json" ? "on" : ""}" data-action="view-mode" data-view="json" title="${t("JSON 视图")}">JSON</button>
        </div>
        <div class="result-menu-anchor">
          <button class="result-tool ${state.resultView.menu === "columns" ? "on" : ""}" type="button" data-action="result-menu" data-menu="columns">${icon("columns")}${t("列")}</button>
          ${state.resultView.menu === "columns" ? renderResultMenu(active, "columns") : ""}
        </div>
        <div class="result-menu-anchor">
          <button class="result-tool ${state.resultView.menu === "copy" ? "on" : ""}" type="button" data-action="result-menu" data-menu="copy">${icon("copy")}${t("复制")}</button>
          ${state.resultView.menu === "copy" ? renderResultMenu(active, "copy") : ""}
        </div>
        <div class="result-menu-anchor">
          <button class="result-tool ${state.resultView.menu === "export" ? "on" : ""}" type="button" data-action="result-menu" data-menu="export">${icon("download")}${t("导出")}</button>
          ${state.resultView.menu === "export" ? renderResultMenu(active, "export") : ""}
        </div>
        ${hasFilters ? `<button class="result-tool" type="button" data-action="clear-column-filters">${t("清空列筛选")}</button>` : ""}
        <div class="grid-edit-slot" id="gridEditSlot">${renderGridEditBar(active)}</div>
        <span class="pane-spacer"></span>
        ${renderResultStatus(result, total)}
      </div>`
    : `<div class="result-toolbar">${tabs}<span class="pane-spacer"></span>${renderResultStatus(result, 0)}</div>`;

  dom.legacyConsole.innerHTML = `
    <div class="result-view">
      ${renderSqlEcho()}
      ${toolbar}
      ${active.columns.length
        ? `<div class="result-body"><div class="result-main" id="resultMain"></div><aside class="quick-view" id="quickView" hidden></aside></div><div class="result-foot" id="resultFoot"></div>`
        : `<div class="result-empty"><b>${t("语句执行完成")}</b><span>${Number(result.affectedRows) > 0 ? `${fmtNumber(result.affectedRows)} ${t("行受影响。")}` : t("没有返回结果集。")}</span></div>`}
      ${result.truncated ? `<div class="more-rows">${t("结果已按 LIMIT 截断，可在编辑器上方调整行数上限。")}</div>` : ""}
    </div>`;
  renderResultTable();
}

/** 渲染当前列的筛选控件。 */
function renderColumnFilter(set, index) {
  const column = set.columns[index];
  const filter = columnFilter(index, column);
  const spec = COLUMN_FILTER_OPERATORS.find(item => item.value === filter.operator);
  const needsValue = !spec || spec.needsValue;
  return `
    <div class="col-filter">
      <select data-action="filter-operator" data-index="${index}" title="${t("筛选方式")}">
        ${COLUMN_FILTER_OPERATORS.map(item => `<option value="${item.value}" ${item.value === filter.operator ? "selected" : ""}>${esc(item.label)}</option>`).join("")}
      </select>
      <input type="search" data-action="filter-value" data-index="${index}" value="${esc(filter.value || "")}" placeholder="${needsValue ? t("输入筛选值") : t("无需输入")}" ${needsValue ? "" : "disabled"} autocomplete="off" spellcheck="false">
    </div>`;
}

/** 渲染结果表头，含多列排序标记。 */
function renderResultHeader(set, columns) {
  return columns.map(index => {
    const column = set.columns[index];
    const sorted = sortState(index);
    const position = sorted ? state.resultView.sort.findIndex(item => item.index === index) + 1 : 0;
    const mark = sorted ? `${sorted.direction === "asc" ? "↑" : "↓"}${state.resultView.sort.length > 1 ? position : ""}` : "";
    return `
      <th class="${column?.isPrimaryKey ? "pk" : ""} ${sorted ? "sorted" : ""}">
        <button class="th-sort-btn" type="button" data-action="sort-column" data-index="${index}" title="${t("按")} ${esc(columnName(column))} ${t("排序；Shift 点击追加多列排序")}">
          <span class="th-name">${esc(columnName(column))}</span>
          ${columnType(column) ? `<span class="th-type">${esc(columnType(column))}</span>` : ""}
          <span class="th-sort">${mark}</span>
        </button>
      </th>`;
  }).join("");
}

/** 渲染按列筛选行。 */
function renderResultFilterRow(set, columns) {
  if (!state.resultView.filterRow) { return ""; }
  return `
    <tr class="filter-row">
      <th class="rownum"></th>
      ${columns.map(index => `<th>${renderColumnFilter(set, index)}</th>`).join("")}
    </tr>`;
}

/** 渲染表格视图主体。 */
function renderResultGrid(set, columns, pageRows) {
  const header = renderResultHeader(set, columns);
  const editing = state.resultView.editMode ? state.resultView.editingCell : null;
  const body = pageRows.map(item => `
    <tr data-row="${item.index}" class="${state.resultView.quickRow === item.index ? "current" : ""} ${item.status === "added" ? "row-added" : ""} ${item.status === "modified" ? "row-modified" : ""} ${item.status === "deleted" ? "row-deleted" : ""}">
      <td class="rownum" data-action="row-detail" data-index="${item.index}" title="${item.status === "added" ? t("新增行") : t("打开行详情")}">${item.status === "added" ? "+" : item.index + 1}</td>
      ${columns.map(col => {
        const cell = item.row[col];
        const selected = state.resultView.selected?.row === item.index && state.resultView.selected?.col === col;
        const isEditing = editing && editing.row === item.index && editing.col === col;
        const dirty = item.status === "added" || (item.changedCols || []).includes(col);
        if (isEditing) {
          return `<td class="cell-editing ${dirty ? "cell-dirty" : ""}" data-row="${item.index}" data-col="${col}"><input class="cell-input" type="text" data-action="cell-input" data-row="${item.index}" data-col="${col}" value="${esc(cellText(cell) === "NULL" ? "" : cellText(cell))}" placeholder="NULL" spellcheck="false" autocomplete="off"></td>`;
        }
        let cls = "";
        let content = esc(cellText(cell));
        if (cell === null || cell === undefined) { cls = "cell-null"; content = "NULL"; }
        else if (typeof cell === "number") { cls = "cell-num"; }
        else if (typeof cell === "boolean") { cls = "cell-bool"; }
        else if (typeof cell === "object") { cls = "cell-json"; }
        return `<td class="${cls} ${selected ? "sel" : ""} ${dirty ? "cell-dirty" : ""}" data-action="select-cell" data-row="${item.index}" data-col="${col}" title="${esc(cellText(cell))}">${content}</td>`;
      }).join("")}
    </tr>`).join("");

  return `
    <div class="table-scroll" id="resultTableScroll">
      <table class="grid">
        <thead>
          <tr><th class="rownum">#</th>${header}</tr>
          ${renderResultFilterRow(set, columns)}
        </thead>
        <tbody>${body || `<tr><td colspan="${columns.length + 1}"><span class="muted">${t("没有匹配的数据行")}</span></td></tr>`}</tbody>
      </table>
    </div>`;
}

/** 渲染 JSON 视图，展示当前页可见列。 */
function renderResultJson(set, columns, pageRows) {
  const records = pageRows.map(item => rowRecord(item.row, set, columns));
  return `<div class="result-json"><pre>${esc(JSON.stringify(records, null, 2))}</pre></div>`;
}

/** 格式化行详情中的完整值。 */
function detailValueText(value) {
  if (value === null || value === undefined) { return "NULL"; }
  if (typeof value === "object") {
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
  }
  const text = String(value);
  const trimmed = text.trim();
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try { return JSON.stringify(JSON.parse(trimmed), null, 2); } catch { /* 保持原文 */ }
  }
  return text;
}

/** 渲染右侧行详情面板。 */
function renderQuickView(set) {
  const host = document.getElementById("quickView");
  if (!host) { return; }
  const rowIndex = state.resultView.quickRow;
  const item = rowIndex === null || rowIndex === undefined ? null : gridRowByIndex(set, rowIndex);
  if (!item) {
    host.hidden = true;
    host.innerHTML = "";
    document.querySelector(".result-body")?.classList.remove("with-quick");
    return;
  }
  document.querySelector(".result-body")?.classList.add("with-quick");
  const row = item.row;
  const keyword = state.resultView.quickFilter.trim().toLowerCase();
  const fields = set.columns
    .map((column, index) => ({ column, index, value: row[index] }))
    .filter(field => !state.resultView.hidden.has(field.index))
    .filter(field => !keyword || columnName(field.column).toLowerCase().includes(keyword));
  host.hidden = false;
  host.innerHTML = `
    <div class="quick-head">
      <b>${item.status === "added" ? t("新增行") : `${t("行")} ${rowIndex + 1}`}</b>
      <span class="pane-spacer"></span>
      <button class="ibtn sm" type="button" data-action="copy-row-json" data-row="${rowIndex}" title="${t("复制整行 JSON")}">${icon("copy")}</button>
      <button class="ibtn sm" type="button" data-action="close-quick" title="${t("关闭行详情")}">${icon("close")}</button>
    </div>
    <label class="qv-search">
      ${icon("search")}
      <input id="quickFilter" type="search" placeholder="${t("筛选字段")}" value="${esc(state.resultView.quickFilter)}" autocomplete="off" spellcheck="false">
    </label>
    <div class="qv-fields">
      ${fields.length ? fields.map(field => `
        <div class="qv-field ${field.column?.isPrimaryKey ? "pk" : ""}">
          <div class="qv-key">
            <span class="qv-name">${esc(columnName(field.column))}</span>
            ${field.column?.isPrimaryKey ? '<span class="pk-mark">PK</span>' : ""}
            ${columnType(field.column) ? `<em>${esc(columnType(field.column))}</em>` : ""}
            <span class="pane-spacer"></span>
            <button class="ibtn sm" type="button" data-action="copy-field" data-row="${rowIndex}" data-col="${field.index}" title="${t("复制字段值")}">${icon("copy")}</button>
          </div>
          <pre class="qv-value ${field.value === null || field.value === undefined ? "null" : ""}">${esc(detailValueText(field.value))}</pre>
        </div>`).join("") : `<div class="sec-empty">${t("没有匹配的字段")}</div>`}
    </div>`;
}

/** 重新计算筛选、排序、分页并刷新结果主体与分页条。 */
function renderResultTable() {
  const set = activeResultSet();
  const main = document.getElementById("resultMain");
  const foot = document.getElementById("resultFoot");
  if (!set || !main || !foot) { return; }

  const rows = filteredResultRows(set);
  const columns = visibleColumnIndexes(set);
  const pages = Math.max(1, Math.ceil(rows.length / state.resultView.pageSize));
  state.resultView.page = Math.min(Math.max(1, state.resultView.page), pages);
  const start = (state.resultView.page - 1) * state.resultView.pageSize;
  const pageRows = rows.slice(start, start + state.resultView.pageSize);

  if (!columns.length) {
    main.innerHTML = `<div class="result-empty"><b>${t("所有列已隐藏")}</b><span>${t("在“列”菜单中重新勾选需要展示的字段。")}</span></div>`;
  } else if (state.resultView.view === "json") {
    main.innerHTML = renderResultJson(set, columns, pageRows);
  } else {
    main.innerHTML = renderResultGrid(set, columns, pageRows);
  }
  renderQuickView(set);

  const total = rows.length;
  const from = total ? start + 1 : 0;
  const to = Math.min(start + state.resultView.pageSize, total);
  foot.innerHTML = `
    <span>${t("显示")} ${fmtNumber(from)}–${fmtNumber(to)} / ${fmtNumber(total)} ${t("行")}</span>
    ${state.resultView.view === "json" ? `<span class="muted">${t("JSON 视图按当前页展示")}</span>` : ""}
    <span class="pane-spacer"></span>
    <label class="foot-pick">${t("每页")}
      <select id="resultPageSize">
        ${[100, 500, 1000, 5000].map(size => `<option value="${size}" ${size === state.resultView.pageSize ? "selected" : ""}>${size}</option>`).join("")}
      </select>
    </label>
    <button class="ibtn sm" type="button" data-action="result-page" data-dir="prev" ${state.resultView.page <= 1 ? "disabled" : ""} title="${t("上一页")}">${icon("chevronRight", false)}</button>
    <span class="foot-page">${state.resultView.page} / ${pages}</span>
    <button class="ibtn sm" type="button" data-action="result-page" data-dir="next" ${state.resultView.page >= pages ? "disabled" : ""} title="${t("下一页")}">${icon("chevronRight")}</button>`;

  const count = document.getElementById("resultCount");
  if (count) {
    count.textContent = state.resultView.filter
      ? `${t("匹配")} ${fmtNumber(total)} ${t("行")}`
      : `${t("共")} ${fmtNumber(total)} ${t("行")}`;
  }

  // 编辑状态变化会改变工具栏按钮的可用性，重绘表格后同步刷新。
  const editSlot = document.getElementById("gridEditSlot");
  if (editSlot) { editSlot.innerHTML = renderGridEditBar(set); }

  if (state.resultView.editMode && state.resultView.editingCell) {
    const input = document.querySelector("input[data-action='cell-input']");
    if (input && document.activeElement !== input) {
      input.focus();
      input.select();
    }
  }
}

/**
 * 重绘结果表后恢复指定输入框的焦点与光标位置。
 *
 * 列筛选与行详情搜索都在输入过程中重绘结果，若不恢复焦点，连续输入
 * 会被中断。
 */
function rerenderResultWithFocus(selector, caret) {
  renderResultTable();
  const input = document.querySelector(selector);
  if (!input) { return; }
  input.focus();
  const position = Math.min(Number(caret) || 0, input.value.length);
  input.setSelectionRange(position, position);
}

/* ── 执行历史 ─────────────────────────────────────────────── */

/** 旧版本历史所在的 localStorage 键。 */
const LEGACY_HISTORY_KEY = "sqlens.history";

/** 读取旧版本 localStorage 历史，解析失败时返回空数组。 */
function readLegacyHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEGACY_HISTORY_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * 从 daemon 读取执行历史。
 *
 * 首次升级时若服务端没有历史而本地仍有旧记录，则整体迁移到服务端，
 * 成功后删除 localStorage 键，避免两处数据长期分叉。
 */
async function loadHistory() {
  const legacy = readLegacyHistory();
  try {
    const data = await api("/history");
    let items = Array.isArray(data?.history) ? data.history : [];
    if (!items.length && legacy.length) {
      const migrated = await api("/history", { method: "PUT", body: { history: legacy } });
      items = Array.isArray(migrated?.history) ? migrated.history : [];
    }
    state.history = items.slice(0, 500);
    if (legacy.length) {
      try { localStorage.removeItem(LEGACY_HISTORY_KEY); } catch { /* 存储不可用时忽略 */ }
    }
  } catch (error) {
    // 令牌失效不是历史读取失败，继续回退本地记录会掩盖会话问题。
    if (error instanceof UnauthorizedError) { throw error; }
    state.history = legacy.slice(0, 500);
  }
  if (state.consoleTab === "history") { renderHistory(); }
}

/**
 * 追加一条执行历史。
 *
 * 先更新内存并立即重绘，再异步写入 daemon；写入失败只提示一次，
 * 不影响查询结果展示。
 */
function pushHistory(entry) {
  const item = {
    id: `h-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    ...entry,
  };
  state.history.unshift(item);
  if (state.history.length > 500) { state.history.length = 500; }
  if (state.consoleTab === "history") { renderHistory(); }
  api("/history", { method: "POST", body: item })
    .then(data => {
      if (Array.isArray(data?.history)) { state.history = data.history.slice(0, 500); }
      if (state.consoleTab === "history") { renderHistory(); }
    })
    .catch(() => toast(t("执行历史保存失败"), "err"));
}

/** 清空服务端与内存中的执行历史。 */
async function clearHistory() {
  state.history = [];
  renderHistory();
  await api("/history", { method: "DELETE" });
}

/** 渲染执行历史列表。 */
function renderHistory() {
  showLegacyConsole();
  if (!state.history.length) {
    dom.legacyConsole.innerHTML = `
      <div class="logs-empty">
        ${icon("history")}
        <b>${t("暂无执行历史")}</b>
        <span>${t("每次执行 SQL 后会记录语句、耗时与结果行数。")}</span>
      </div>`;
    return;
  }
  dom.legacyConsole.innerHTML = `
    <div class="history-view">
      ${state.history.map(item => `
        <div class="history-row ${item.error ? "err" : ""}" data-action="history-load" data-id="${esc(item.id)}" tabindex="0" role="button" title="${t("载入到编辑器")}">
          <span class="history-time">${formatLogTime(item.at)}</span>
          <span class="history-main">
            <code class="history-sql">${esc(String(item.sql || "").replace(/\s+/g, " ").slice(0, 240))}</code>
            <span class="history-meta">
              <span>${esc(item.connection || "")}</span>
              ${item.database ? `<span>${esc(item.database)}</span>` : ""}
              <span>${item.error ? t("失败") : `${fmtNumber(item.rows)} ${t("行")}`}</span>
              <span>${fmtNumber(item.ms)} ms</span>
            </span>
            ${item.error ? `<span class="history-error">${esc(item.error)}</span>` : ""}
          </span>
          <span class="history-actions">
            <button class="ibtn" type="button" data-action="history-run" data-id="${esc(item.id)}" title="${t("重新执行")}">${icon("play", true)}</button>
            <button class="ibtn" type="button" data-action="history-copy" data-id="${esc(item.id)}" title="${t("复制 SQL")}">${icon("copy")}</button>
          </span>
        </div>`).join("")}
    </div>`;
}

/* ── 日志 ─────────────────────────────────────────────────── */

/** 添加一条日志并去重。 */
function addLog(entry) {
  if (!entry) { return; }
  const key = `${entry.timestamp}|${entry.type}|${entry.message}`;
  if (state.logs.some(item => `${item.timestamp}|${item.type}|${item.message}` === key)) { return; }
  state.logs.unshift(entry);
  if (state.logs.length > 500) { state.logs.pop(); }
  if (state.consoleTab === "logs") { renderLogs(); }
}

/** 渲染日志列表。 */
function renderLogs() {
  showLegacyConsole();
  if (!state.logs.length) {
    dom.legacyConsole.innerHTML = `<div class="logs-empty">${icon("empty")}<b>${t("暂无日志")}</b><span>${t("连接、查询与错误信息会显示在这里。")}</span></div>`;
    return;
  }
  dom.legacyConsole.innerHTML = `
    <div class="logs-view">
      ${state.logs.map(entry => {
        const type = String(entry.type || "info").toLowerCase();
        const cls = type === "error" ? "err" : type === "sql" ? "sql" : "";
        return `
          <div class="log-row ${cls}">
            <span class="log-time">${formatLogTime(entry.timestamp)}</span>
            <span class="log-type">${esc(type)}</span>
            <span class="log-msg">${esc(entry.message)}${entry.details ? `<pre class="log-detail">${esc(entry.details)}</pre>` : ""}</span>
            ${entry.executionTime != null ? `<span class="log-ms">${fmtNumber(entry.executionTime)}ms</span>` : ""}
          </div>`;
      }).join("")}
    </div>`;
}

/**
 * 处理页面令牌失效。
 *
 * 宿主重启或令牌文件重建后，旧页面无法再访问接口；此时停止日志轮询
 * 并提示用户从侧栏重新打开，避免每 3 秒一次的静默失败。
 */
function handleSessionExpired() {
  if (sessionExpired) { return; }
  sessionExpired = true;
  clearTimeout(logRetryTimer);
  state.logsController?.abort();
  state.logsController = null;
  // setStatus 在会话失效后会忽略后续写入，这里直接落到状态灯上。
  dom.globalDot.dataset.state = "err";
  dom.globalStatus.textContent = t("会话已失效");
  persistentNotice(t("页面令牌已失效，请从 novadesk 侧栏重新打开 Sqlens"), "err");
}

/** 建立日志流；断开后自动重连，令牌失效时不再重试。 */
async function connectLogs() {
  clearTimeout(logRetryTimer);
  state.logsController?.abort();
  state.logsController = new AbortController();
  try {
    const data = await api("/logs");
    state.logs = [];
    for (const entry of (data.logs || []).slice().reverse()) { addLog(entry); }
    await stream("/logs/stream", {
      signal: state.logsController.signal,
      onEvent: addLog,
    });
  } catch (error) {
    if (error?.name === "AbortError") { return; }
    // 令牌失效无法通过重试恢复：记录状态并停止重连。
    if (error instanceof UnauthorizedError) {
      handleSessionExpired();
      return;
    }
  }
  logRetryTimer = setTimeout(() => { void connectLogs(); }, 3000);
}

/** 清空服务端与本地的日志。 */
async function clearLogs() {
  await api("/logs", { method: "DELETE" });
  state.logs = [];
  renderLogs();
}

/* ── 收藏 SQL ─────────────────────────────────────────────── */

/** 读取与 sqlens-vscode 共用的收藏列表。 */
async function loadSavedQueries() {
  state.savedLoading = true;
  try {
    const data = await api("/saved-queries");
    state.savedQueries = data.groups || [];
  } finally {
    state.savedLoading = false;
    renderRail();
  }
}

/** 在已加载的收藏中查找一条查询。 */
function findSavedQuery(connectionId, name) {
  const group = state.savedQueries.find(item => item.connectionId === connectionId);
  return group?.queries.find(query => query.name === name) || null;
}

/** 把收藏 SQL 读取到编辑器，并尽量切换到它所属的连接。 */
async function openSavedQuery(connectionId, name) {
  const query = findSavedQuery(connectionId, name);
  if (!query) {
    toast(t("收藏 SQL 不存在，可能已被其他编辑器删除"), "err");
    await loadSavedQueries().catch(error => toast(error.message || String(error), "err"));
    return;
  }

  // 收藏 SQL 在独立页签中打开，保留当前正在编辑的内容。
  addEditorTab(query.sql, query.name);
  toast(`${t("已打开收藏「")}${query.name}${t("」")}`, "ok");

  const conn = state.connections.find(item => item.id === connectionId);
  if (!conn || conn.id === state.activeId) { return; }
  if (conn.connected) {
    await selectConnection(conn.id);
  } else {
    toast(`${t("该收藏属于「")}${conn.name}${t("」，运行前请先连接")}`, "");
  }
}

/** 用 SQL 开头几个词生成默认收藏名。 */
function defaultQueryName(sql) {
  const words = String(sql || "").trim().replace(/\s+/g, " ").split(" ").slice(0, 3).join(" ");
  return (words.length > 40 ? words.slice(0, 40) : words) || "query";
}

/** 把当前编辑器中的 SQL 保存为共享收藏。 */
function saveCurrentQuery() {
  const conn = activeConnection();
  if (!conn) { toast(t("请先选择连接"), "err"); return; }
  const sql = editor.getValue();
  if (!sql.trim()) { toast(t("当前没有可收藏的 SQL"), "err"); return; }

  openPrompt({
    title: t("收藏 SQL"),
    label: `${t("保存到「")}${conn.name}${t("」")}`,
    value: defaultQueryName(sql),
    placeholder: t("收藏名称"),
    confirmText: t("收藏"),
    onConfirm: async name => {
      const data = await api("/saved-queries", {
        method: "POST",
        body: { connectionId: conn.id, connectionName: conn.name, name, sql },
      });
      closeModal();
      state.sectionCollapsed.delete("saved");
      await loadSavedQueries().catch(error => toast(error.message || String(error), "err"));
      toast(`${t("已收藏「")}${data.query?.name || name}${t("」")}`, "ok");
    },
  });
}

/** 重命名一条收藏；同名文件由服务端拒绝覆盖。 */
function renameSavedQuery(connectionId, name) {
  openPrompt({
    title: t("重命名收藏"),
    label: t("收藏名称"),
    value: name,
    placeholder: t("收藏名称"),
    confirmText: t("保存"),
    onConfirm: async nextName => {
      if (nextName !== name) {
        await api(`/saved-queries/${encodeURIComponent(connectionId)}/${encodeURIComponent(name)}`, {
          method: "PATCH",
          body: { name: nextName },
        });
        toast(t("收藏已重命名"), "ok");
      }
      closeModal();
      await loadSavedQueries().catch(error => toast(error.message || String(error), "err"));
    },
  });
}

/** 删除一条收藏，删除前要求确认。 */
function deleteSavedQuery(connectionId, name) {
  openConfirm({
    title: t("删除收藏"),
    message: `${t("确定删除「")}${name}${t("」？共享收藏文件会一并删除。")}`,
    confirmText: t("删除"),
    onConfirm: async () => {
      await api(`/saved-queries/${encodeURIComponent(connectionId)}/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      closeModal();
      await loadSavedQueries().catch(error => toast(error.message || String(error), "err"));
      toast(t("收藏已删除"), "ok");
    },
  });
}

/**
 * 打开单行输入弹窗。
 *
 * @param {{title:string,label:string,value?:string,placeholder?:string,confirmText?:string,onConfirm:(value:string)=>Promise<void>}} options
 */
function openPrompt(options) {
  let busy = false;
  dom.modal.innerHTML = `
    <div class="modal-head">${esc(options.title)}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body">
      <label class="prompt-field">
        <span class="field-label">${esc(options.label || "")}</span>
        <input class="text-input" id="promptInput" type="text" value="${esc(options.value || "")}" placeholder="${esc(options.placeholder || "")}" autocomplete="off" spellcheck="false">
      </label>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn primary" type="button" id="promptConfirm">${esc(options.confirmText || t("确定"))}</button>
    </div>`;
  dom.modalScrim.hidden = false;

  const input = dom.modal.querySelector("#promptInput");
  const confirm = dom.modal.querySelector("#promptConfirm");
  const submit = async () => {
    if (busy) { return; }
    const value = input.value.trim();
    if (!value) { input.focus(); return; }
    busy = true;
    confirm.disabled = true;
    try {
      await options.onConfirm(value);
    } catch (error) {
      busy = false;
      confirm.disabled = false;
      toast(error.message || String(error), "err");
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
}

/**
 * 打开确认弹窗。
 *
 * @param {{title:string,message:string,confirmText?:string,onConfirm:()=>Promise<void>}} options
 */
function openConfirm(options) {
  let busy = false;
  dom.modal.innerHTML = `
    <div class="modal-head">${esc(options.title)}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body"><p class="modal-note">${esc(options.message)}</p></div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn danger" type="button" id="confirmAction">${esc(options.confirmText || t("确定"))}</button>
    </div>`;
  dom.modalScrim.hidden = false;

  const confirm = dom.modal.querySelector("#confirmAction");
  confirm.addEventListener("click", async () => {
    if (busy) { return; }
    busy = true;
    confirm.disabled = true;
    try {
      await options.onConfirm();
    } catch (error) {
      busy = false;
      confirm.disabled = false;
      toast(error.message || String(error), "err");
    }
  });
  confirm.focus();
}

/* ── 设置 ─────────────────────────────────────────────────── */

/** 打开设置弹窗。 */
async function openSettings() {
  let settings = state.settings;
  try {
    settings = await api("/settings");
  } catch (error) {
    toast(error.message || String(error), "err");
    return;
  }
  state.settings = settings;
  dom.modal.innerHTML = `
    <div class="modal-head">${t("设置")}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body">
      <p class="modal-note">${t("AI 工具默认只读；页面手动执行仍受安全模式约束。写语句默认关闭，预览类参数保存后立即作用于已打开的连接。")}</p>
      ${switchField("readOnly", t("AI 只读"), t("工具只允许执行 SELECT 等只读语句。"), settings.readOnly)}
      ${switchField("allowWrite", t("允许写语句"), t("允许工具执行 INSERT、UPDATE、DELETE；UPDATE/DELETE 必须带 WHERE。"), settings.allowWrite)}
      ${switchField("allowDdl", t("允许 DDL"), t("允许工具执行 CREATE、ALTER、DROP 等结构变更。"), settings.allowDdl)}
      ${switchField("maskSensitiveColumns", t("掩码敏感列"), t("工具结果中的密码、token 等列自动替换为掩码。"), settings.maskSensitiveColumns)}
      ${switchField("safeMode", t("页面安全模式"), t("页面执行写语句或结构变更前要求二次确认。"), settings.safeMode)}
      ${switchField("autoSaveQueries", t("自动收藏 SQL"), t("每次运行前把当前 SQL 写入收藏目录；同一连接下相同 SQL 不重复保存。"), settings.autoSaveQueries)}
      ${switchField("autoUppercaseKeywords", t("自动大写关键字"), t("输入空格、括号或逗号后，把刚输入的 SQL 关键字转为大写。"), settings.autoUppercaseKeywords)}
      ${numberField("maxRows", t("默认行数上限"), t("工具与查询的默认最大返回行数。"), settings.maxRows, 1)}
      ${numberField("timeoutMs", t("查询超时（毫秒）"), t("超过该时间后取消查询，最小 1000。"), settings.timeoutMs, 1000)}
      ${numberField("defaultRowsPerPage", t("结果每页行数"), t("结果表格默认每页展示的行数，最小 10。"), settings.defaultRowsPerPage, 10)}
      ${numberField("redisScanCount", t("Redis 扫描批量"), t("Redis 浏览键时每批 SCAN 的数量。"), settings.redisScanCount, 1)}
      ${numberField("redisMaxValuePreview", t("Redis 值预览字节"), t("Redis 字符串值在结果中最多展示的字节数。"), settings.redisMaxValuePreview, 0)}
      ${numberField("clickhouseStringMaxBytes", t("ClickHouse 字符串预览"), t("ClickHouse 字符串列最多展示的字节数。"), settings.clickhouseStringMaxBytes, 0)}
      ${arrayField("mcpAllowedConnections", t("AI 可用连接"), t("按连接 id 或名称限制 AI 访问；留空表示允许全部连接。"), settings.mcpAllowedConnections, t("例如 prod-mysql, 测试库"))}
      ${arrayField("mcpBlockedTables", t("AI 禁止表"), t("按裸表名或 schema.table 拦截 AI 查询；留空表示不限制。"), settings.mcpBlockedTables, t("例如 users, public.orders"))}
      <div class="path-list">
        <div>${t("连接文件：")}<b>~/.config/sqlens/connections.json</b></div>
        <div>${t("插件设置：")}<b>~/.config/novadesk/sqlens-page/</b></div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>${t("取消")}</button>
      <button class="btn primary" type="button" id="saveSettings">${t("保存")}</button>
    </div>`;
  dom.modalScrim.hidden = false;
  dom.modal.querySelector("#saveSettings").addEventListener("click", saveSettings);
}

/** 生成开关字段。 */
function switchField(key, label, desc, checked) {
  return `
    <div class="field">
      <div class="field-main">
        <div class="field-label">${esc(label)}</div>
        <div class="field-desc">${esc(desc)}</div>
      </div>
      <label class="switch"><input type="checkbox" data-key="${key}" ${checked ? "checked" : ""}><i></i></label>
    </div>`;
}

/** 生成数字字段。 */
function numberField(key, label, desc, value, min) {
  return `
    <div class="field">
      <div class="field-main">
        <div class="field-label">${esc(label)}</div>
        <div class="field-desc">${esc(desc)}</div>
      </div>
      <input class="num-input" type="number" data-key="${key}" min="${min}" value="${esc(value)}">
    </div>`;
}

/** 生成数组字段，支持逗号、中文逗号与换行分隔。 */
function arrayField(key, label, desc, values, placeholder) {
  return `
    <div class="field">
      <div class="field-main">
        <div class="field-label">${esc(label)}</div>
        <div class="field-desc">${esc(desc)}</div>
      </div>
      <textarea class="array-input" data-key="${key}" data-type="array" rows="2" placeholder="${esc(placeholder)}" spellcheck="false">${esc((values || []).join(", "))}</textarea>
    </div>`;
}

/** 把数组输入框的文本拆成去重后的字符串数组。 */
function parseArrayInput(value) {
  const seen = new Set();
  return String(value || "")
    .split(/[,，\n]/)
    .map(item => item.trim())
    .filter(item => {
      if (!item || seen.has(item)) { return false; }
      seen.add(item);
      return true;
    });
}

/** 保存设置并关闭弹窗。 */
async function saveSettings() {
  const next = {};
  for (const input of dom.modal.querySelectorAll("[data-key]")) {
    const key = input.dataset.key;
    if (input.type === "checkbox") {
      next[key] = input.checked;
    } else if (input.dataset.type === "array") {
      next[key] = parseArrayInput(input.value);
    } else {
      next[key] = Number(input.value);
    }
  }
  try {
    const data = await api("/settings", { method: "PUT", body: next });
    applySettings(data.settings);
    closeModal();
    toast(t("设置已保存"), "ok");
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/**
 * 把设置应用到当前页面。
 *
 * 编辑器关键字大写、结果分页与已加载的结果视图需要立即响应；
 * 其余参数由后端在查询或驱动读取时生效。
 */
function applySettings(settings) {
  state.settings = settings || state.settings;
  editor?.setAutoUppercase(Boolean(state.settings?.autoUppercaseKeywords));
  const pageSize = Number(state.settings?.defaultRowsPerPage);
  if (Number.isFinite(pageSize) && pageSize >= 10) {
    state.resultView.pageSize = pageSize;
    if (state.query.result) { renderResultTable(); }
  }
}

/** 关闭弹窗。 */
function closeModal() {
  dom.modalScrim.hidden = true;
  dom.modal.innerHTML = "";
  dom.modal.classList.remove("conn-modal", "import-modal", "wide");
}

/* ── 编辑器 ───────────────────────────────────────────────── */

/** 把代码插入编辑器。 */
function insertCode(code) {
  editor.insert(code);
  editor.focus();
  toast(t("已插入编辑器"));
}

/**
 * 预览表数据。
 *
 * 与源扩展一致，直接打开分页数据网格，并合并列元数据，使主键、自增、
 * 类型与注释能够参与编辑、DDL 与筛选。查询结果页签使用独立实例 id，
 * 表预览则按连接与表名复用，重复双击会刷新同一页签。
 */
async function previewTable(schema, table) {
  let conn = activeConnection();
  if (!conn) { toast(t("请先选择并连接数据库"), "err"); return; }
  if (!conn.connected) {
    try {
      await connectConnection(conn.id);
      conn = activeConnection();
    } catch (error) {
      toast(error.message || String(error), "err");
      return;
    }
  }
  if (!conn) { return; }

  const pageSize = Number(state.settings?.defaultRowsPerPage)
    || Number(dom.limitSelect.value)
    || 10;
  state.selectedTable = { schema, table };
  state.redis.current = null;
  state.query.error = "";
  state.query.sql = "";
  state.query.resultIndex = 0;
  dom.consoleMeta.textContent = t("加载中…");
  renderRail();

  try {
    const query = new URLSearchParams({ table });
    if (schema) { query.set("schema", schema); }
    const columnData = await api(`/connections/${encodeURIComponent(conn.id)}/columns?${query}`);
    const columnInfos = (columnData.columns || []).map(item =>
      typeof item === "string" ? { name: item, type: "" } : item);

    const response = await api("/grid/page", {
      method: "POST",
      body: {
        connectionId: conn.id,
        table,
        schema,
        page: 0,
        pageSize,
        sortStates: [],
        whereFilter: undefined,
        columnFilters: [],
        columns: columnInfos,
      },
    });

    const infoMap = new Map(columnInfos.map(column => [column.name, column]));
    const result = {
      ...response.result,
      columns: (response.result?.columns || []).map(column => {
        const info = infoMap.get(column.name);
        return info
          ? { ...column, ...info, type: info.type || column.type, rawType: info.rawType || info.type || column.rawType }
          : column;
      }),
    };

    state.query.result = result;
    state.query.sql = response.querySql || "";
    state.query.error = "";
    state.query.resultIndex = 0;
    state.query.useReact = true;
    state.query.reactKind = "dataGrid";
    const instanceId = `table-${conn.id}-${schema || ""}-${table}`;
    state.query.reactInstanceId = instanceId;
    resetResultView();
    state.consoleTab = "result";
    showReactQueryResult({
      instanceId,
      connectionId: conn.id,
      tableName: table,
      schemaName: schema,
      tabKind: "dataGrid",
      tabTitle: table,
      activate: true,
      data: result,
      pageSize,
      hasMore: Boolean(response.hasMore),
      querySql: response.querySql,
    });
    // 表预览首屏不等总数；后台统计失败时只保留未知，避免阻塞页面操作。
    void api("/grid/count", {
      method: "POST",
      body: {
        connectionId: conn.id,
        table,
        schema,
        columns: columnInfos,
      },
    }).then(count => {
      if (!Number.isFinite(Number(count.totalRows))) { return; }
      window.dispatchEvent(new CustomEvent("sqlens:total-rows", {
        detail: { instanceId, totalRows: Number(count.totalRows) },
      }));
    }).catch(error => {
      console.info("[sqlens] table count skipped", error?.message || error);
    });
    dom.consoleMeta.textContent = `${fmtNumber(result.rows?.length || 0)} ${t("行")}`;
    console.info("[sqlens] open table grid", schema, table, pageSize, response.hasMore);
    setConsoleTab("result");
  } catch (error) {
    state.query.useReact = false;
    state.query.reactInstanceId = "";
    state.query.result = null;
    state.query.error = error.message || String(error);
    dom.consoleMeta.textContent = t("加载失败");
    setConsoleTab("result");
    toast(state.query.error, "err");
  }
}

/* ── 结果复制与导出 ───────────────────────────────────────── */

/** 返回当前结果集中可见且经过筛选排序后的列名。 */
function outputColumns(set) {
  return visibleColumnIndexes(set).map(index => columnName(set.columns[index]));
}

/**
 * 返回当前结果集中可见且经过筛选排序后的二维数据。
 *
 * 列顺序严格跟随界面可见列，避免复制或导出时带出已隐藏字段。
 */
function outputRows(set) {
  const indexes = visibleColumnIndexes(set);
  return filteredResultRows(set).map(item => indexes.map(index => item.row[index]));
}

/** 把值转成便于复制或导出的纯文本；空值输出空串。 */
function outputText(value) {
  if (value === null || value === undefined) { return ""; }
  if (typeof value === "object") {
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

/** 按分隔符转义单元格，兼容逗号、制表符、引号与换行。 */
function delimitedCell(value, delimiter) {
  const text = outputText(value);
  return text.includes(delimiter) || /["\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

/** 生成 CSV 文本；header 为 false 时省略表头。 */
function serializeCsv(set, header = true) {
  const columns = outputColumns(set);
  const lines = header ? [columns.map(name => delimitedCell(name, ",")).join(",")] : [];
  for (const row of outputRows(set)) {
    lines.push(columns.map((_, index) => delimitedCell(row[index], ",")).join(","));
  }
  return lines.join("\r\n");
}

/** 生成 TSV 文本；header 为 false 时省略表头。 */
function serializeTsv(set, header = true) {
  const columns = outputColumns(set);
  const lines = header ? [columns.map(name => delimitedCell(name, "\t")).join("\t")] : [];
  for (const row of outputRows(set)) {
    lines.push(columns.map((_, index) => delimitedCell(row[index], "\t")).join("\t"));
  }
  return lines.join("\n");
}

/** 生成 JSON 文本，列名作为对象键；单行输出对象，多行输出数组。 */
function serializeJson(set) {
  const columns = outputColumns(set);
  const rows = outputRows(set).map(row => {
    const record = {};
    columns.forEach((name, index) => { record[name] = row[index] ?? null; });
    return record;
  });
  return JSON.stringify(rows.length === 1 ? rows[0] : rows, null, 2);
}

/** 把值格式化为 SQL 字面量。 */
function sqlLiteral(value) {
  if (value === null || value === undefined) { return "NULL"; }
  if (typeof value === "number" && Number.isFinite(value)) { return String(value); }
  if (typeof value === "boolean") { return value ? "TRUE" : "FALSE"; }
  if (typeof value === "object") {
    return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** 生成 INSERT 语句，表名优先使用左栏当前选中的表。 */
function serializeInsert(set) {
  const columns = outputColumns(set);
  const conn = activeConnection();
  const table = state.selectedTable
    ? qualifiedTable(state.selectedTable.table, state.selectedTable.schema)
    : "table_name";
  const columnList = columns.map(name => quoteIdent(name, conn?.type)).join(", ");
  return outputRows(set)
    .map(row => `INSERT INTO ${table} (${columnList}) VALUES (${columns.map((_, index) => sqlLiteral(row[index])).join(", ")});`)
    .join("\n");
}

/** 生成 XML 文本，列名转换为合法元素名。 */
function serializeXml(set) {
  const columns = outputColumns(set);
  const tags = columns.map(name => String(name || "column").replace(/[^\w.-]/g, "_").replace(/^([^A-Za-z_])/, "_$1"));
  const escapeXml = value => String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<results>",
    ...outputRows(set).map(row => `  <row>${tags.map((tag, index) => `<${tag}>${escapeXml(outputText(row[index]))}</${tag}>`).join("")}</row>`),
    "</results>",
  ].join("\n");
}

/** 生成带空值判断的等值条件，避免 NULL 使用等号。 */
function sqlEquals(column, value) {
  return value === null || value === undefined
    ? `${column} IS NULL`
    : `${column} = ${sqlLiteral(value)}`;
}

/**
 * 生成 UPDATE 语句。
 *
 * 优先使用结果集中的主键列作为 WHERE 条件；没有主键时退回第一列，
 * 并在语句前给出注释提示，提醒执行前核对定位条件。
 */
function serializeUpdate(set) {
  const indexes = visibleColumnIndexes(set);
  const columns = indexes.map(index => columnName(set.columns[index]));
  const conn = activeConnection();
  const table = state.selectedTable
    ? qualifiedTable(state.selectedTable.table, state.selectedTable.schema)
    : "table_name";
  const keyIndexes = indexes.filter(index => set.columns[index]?.isPrimaryKey);
  const keys = keyIndexes.length ? keyIndexes : indexes.slice(0, 1);
  const values = indexes.filter(index => !keys.includes(index));
  const keyNames = keys.map(index => quoteIdent(columnName(set.columns[index]), conn?.type));
  const hint = keyIndexes.length
    ? ""
    : t("-- 未识别主键，以下语句使用第一列作为定位条件，请执行前核对。") + "\n";
  return hint + outputRows(set).map(row => {
    const setList = values.map(index => {
      const position = indexes.indexOf(index);
      return `${quoteIdent(columnName(set.columns[index]), conn?.type)} = ${sqlLiteral(row[position])}`;
    });
    const where = keys.map(index => {
      const position = indexes.indexOf(index);
      return sqlEquals(quoteIdent(columnName(set.columns[index]), conn?.type), row[position]);
    });
    return `UPDATE ${table} SET ${setList.join(", ")} WHERE ${where.join(" AND ")};`;
  }).join("\n");
}

/** 按格式生成当前筛选结果的文本。 */
function serializeResult(format) {
  const set = activeResultSet();
  if (!set) { return ""; }
  if (format === "csv") { return serializeCsv(set, true); }
  if (format === "csv-noheader") { return serializeCsv(set, false); }
  if (format === "tsv") { return serializeTsv(set, true); }
  if (format === "tsv-noheader") { return serializeTsv(set, false); }
  if (format === "json") { return serializeJson(set); }
  if (format === "insert") { return serializeInsert(set); }
  if (format === "update") { return serializeUpdate(set); }
  if (format === "xml") { return serializeXml(set); }
  if (format === "sql") { return serializeInsert(set); }
  return serializeCsv(set, true);
}

/**
 * 把导出文本交给 daemon 写入下载目录。
 *
 * 宿主页面运行在受限 iframe 中，浏览器的 `<a download>` 可能被静默丢弃，
 * 页面无法确认文件是否生成；只有 daemon 返回真实路径后才能提示导出成功。
 */
async function saveExportFile(filename, content) {
  const response = await api("/export/results", {
    method: "POST",
    body: { filename, text: content },
  });
  return response?.export || {};
}

/** 复制当前筛选结果为指定格式。 */
async function copyResult(format) {
  const text = serializeResult(format);
  if (!text) { toast(t("没有可复制的结果"), "err"); return; }
  const label = {
    csv: "CSV",
    "csv-noheader": t("CSV（无表头）"),
    tsv: "TSV",
    "tsv-noheader": t("TSV（无表头）"),
    json: "JSON",
    xml: "XML",
    insert: "INSERT",
    update: "UPDATE",
  }[format] || t("结果");
  try {
    await writeClipboard(text, label);
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/** 导出当前筛选结果为文件。 */
async function exportResult(format) {
  const text = serializeResult(format);
  if (!text) { toast(t("没有可导出的结果"), "err"); return; }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
  const spec = {
    csv: [`sqlens-${stamp}.csv`, "text/csv"],
    tsv: [`sqlens-${stamp}.tsv`, "text/tab-separated-values"],
    json: [`sqlens-${stamp}.json`, "application/json"],
    xml: [`sqlens-${stamp}.xml`, "application/xml"],
    sql: [`sqlens-${stamp}.sql`, "text/plain"],
  }[format] || [`sqlens-${stamp}.csv`, "text/csv"];
  try {
    const file = await saveExportFile(spec[0], text);
    toast(`${t("已导出")} ${file.filename || spec[0]} ${t("到")} ${file.directory || t("下载目录")}`, "ok");
  } catch (error) {
    toast(error.message || String(error), "err");
  }
}

/* ── 拖拽布局 ─────────────────────────────────────────────── */

/** 绑定左侧与上下分隔条。 */
function wireSplitters() {
  const bind = (element, kind) => {
    element.addEventListener("pointerdown", event => {
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      const app = document.getElementById("app");
      const rect = app.getBoundingClientRect();
      const workbench = document.getElementById("workbench").getBoundingClientRect();
      document.body.classList.add(kind === "editor" ? "row-drag" : "col-drag");
      const move = moveEvent => {
        if (kind === "rail") {
          const width = Math.min(380, Math.max(200, moveEvent.clientX - rect.left));
          document.documentElement.style.setProperty("--rail-w", `${width}px`);
        } else {
          const height = Math.min(78, Math.max(24, ((moveEvent.clientY - workbench.top) / workbench.height) * 100));
          document.documentElement.style.setProperty("--editor-h", `${height}%`);
        }
      };
      const up = () => {
        document.body.classList.remove("col-drag", "row-drag");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        editor?.view.requestMeasure();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  };
  bind($("gutterLeft"), "rail");
  bind($("hsplit"), "editor");
  wireRailPaneSplitters();
  applyRailPaneSizes();
}

/**
 * 绑定左栏「连接 / Schema / 收藏」之间的横向分隔条。
 *
 * 拖动只调整相邻两块，其余块保持原高度；存在折叠块时直接跳过拖拽，
 * 双击分隔条恢复默认比例。
 */
function wireRailPaneSplitters() {
  const panes = [...dom.railStack.querySelectorAll(".rail-pane")];
  /**
   * 找到分隔条两侧最近的展开分区。
   *
   * 折叠分区保留固定标题高度，不参与剩余空间分配；当某个分隔条直接贴着折叠块时，
   * 退回到最近的两个展开块，保证折叠一个分区后仍可拖拽调整其余分区。
   */
  const resizablePair = index => {
    const openIndexes = panes
      .map((pane, paneIndex) => pane.classList.contains("is-collapsed") ? -1 : paneIndex)
      .filter(paneIndex => paneIndex >= 0);
    if (openIndexes.length < 2) { return null; }
    let before = [...openIndexes].reverse().find(paneIndex => paneIndex <= index);
    let after = openIndexes.find(paneIndex => paneIndex > index);
    if (before === undefined) {
      before = openIndexes[0];
      after = openIndexes[1];
    } else if (after === undefined) {
      before = openIndexes[openIndexes.length - 2];
      after = openIndexes[openIndexes.length - 1];
    }
    return [before, after];
  };
  dom.railStack.querySelectorAll(".rail-split").forEach((splitter, index) => {
    const before = panes[index];
    const after = panes[index + 1];
    if (!before || !after) { return; }

    /** 按像素增量调整相邻两块，超出最小高度时截断。 */
    const resize = (delta, heights, pair) => {
      const [left, right] = pair;
      const bounded = Math.max(
        RAIL_PANE_MIN_HEIGHT - heights[left],
        Math.min(heights[right] - RAIL_PANE_MIN_HEIGHT, delta),
      );
      const next = heights.slice();
      next[left] += bounded;
      next[right] -= bounded;
      setRailPaneSizesByHeight(next);
    };

    splitter.addEventListener("pointerdown", event => {
      const pair = resizablePair(index);
      if (!pair) { return; }
      event.preventDefault();
      splitter.setPointerCapture(event.pointerId);
      splitter.classList.add("drag");
      document.body.classList.add("row-drag");
      const startY = event.clientY;
      const startHeights = panes.map(pane => pane.getBoundingClientRect().height);
      const move = moveEvent => resize(moveEvent.clientY - startY, startHeights, pair);
      const up = () => {
        splitter.classList.remove("drag");
        document.body.classList.remove("row-drag");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        saveRailPaneSizes();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });

    // 双击恢复默认比例，便于用户快速回到初始布局。
    splitter.addEventListener("dblclick", () => {
      state.railPaneSizes = [...RAIL_PANE_DEFAULT_SIZES];
      applyRailPaneSizes();
      saveRailPaneSizes();
    });

    // 键盘上下箭头以 12 像素为步长调整，保留分隔条的无障碍操作。
    splitter.addEventListener("keydown", event => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") { return; }
      event.preventDefault();
      const pair = resizablePair(index);
      if (!pair) { return; }
      const heights = panes.map(pane => pane.getBoundingClientRect().height);
      resize(event.key === "ArrowUp" ? -12 : 12, heights, pair);
      saveRailPaneSizes();
    });
  });
}

/* ── 事件绑定 ─────────────────────────────────────────────── */

/** 绑定左侧栏的委托事件。 */
function wireRail() {
  dom.railStack.addEventListener("click", event => {
    const target = event.target.closest("[data-action]");
    if (!target) { return; }
    // 表名、字段名允许选中复制：若本次点击落在名称文本且已产生选区，
    // 不触发展开或插入，避免重绘把用户刚选中的文本清掉。
    const nameNode = event.target.closest(".tree-name.selectable");
    const selection = window.getSelection();
    if (nameNode && selection && !selection.isCollapsed
      && selection.toString().trim()
      && (selection.containsNode(nameNode, true) || nameNode.contains(selection.anchorNode))) {
      return;
    }
    const action = target.dataset.action;
    // 任何非表行点击都重置双击判定，避免跨目标误判为双击。
    if (action !== "select-table") { state.lastTableClick = null; }
    // 连接行同理，点击其他目标时清空上一次连接单击的时间戳。
    if (action !== "connection") { state.lastConnClick = null; }
    if (action === "toggle-database-menu") { openDatabaseMenu(target); return; }
    if (action === "choose-database") {
      closeDatabaseMenu();
      void switchDatabase(target.dataset.database);
      return;
    }
    if (action === "toggle-section") {
      const section = target.dataset.section;
      if (state.sectionCollapsed.has(section)) { state.sectionCollapsed.delete(section); }
      else { state.sectionCollapsed.add(section); }
      renderRail();
      return;
    }
    if (action === "toggle-group") {
      const group = target.dataset.group;
      if (state.groupCollapsed.has(group)) { state.groupCollapsed.delete(group); }
      else { state.groupCollapsed.add(group); }
      renderRail();
      return;
    }
    if (target.closest(".row-actions") || target.closest(".tree-actions")) { event.stopPropagation(); }
    if (action === "connection") {
      // 单击只选中并高亮当前连接，双击才建立连接或激活该连接。
      const connectionId = target.dataset.id;
      const now = Date.now();
      const last = state.lastConnClick;
      if (last && last.id === connectionId && now - last.at <= 400) {
        state.lastConnClick = null;
        state.selectedConnectionId = connectionId;
        console.log(`[sqlens] 双击连接 ${connectionId}`);
        void selectConnection(connectionId);
        return;
      }
      state.lastConnClick = { id: connectionId, at: now };
      state.selectedConnectionId = connectionId;
      renderRail();
      return;
    }
    if (action === "connect") { void connectConnection(target.dataset.id).catch(error => toast(error.message, "err")); return; }
    if (action === "disconnect") { void disconnectConnection(target.dataset.id).catch(error => toast(error.message, "err")); return; }
    if (action === "refresh-connections") { void loadConnections().then(() => toast(t("连接已刷新"), "ok")).catch(error => toast(error.message, "err")); return; }
    if (action === "add-connection") { void openConnectionForm({ mode: "create" }); return; }
    if (action === "edit-connection") { void openConnectionForm({ mode: "edit", id: target.dataset.id }); return; }
    if (action === "delete-connection") { deleteConnection(target.dataset.id); return; }
    if (action === "import-connections") { openImportConnections(); return; }
    if (action === "export-connections") { openExportConnections(); return; }
    if (action === "add-group") { createConnectionGroup(); return; }
    if (action === "copy-connection-uri") { void copyConnectionUri(target.dataset.id); return; }
    if (action === "refresh-saved-queries") { void loadSavedQueries().then(() => toast(t("收藏已刷新"), "ok")).catch(error => toast(error.message, "err")); return; }
    if (action === "open-saved-query") { void openSavedQuery(target.dataset.connectionId, target.dataset.name); return; }
    if (action === "rename-saved-query") { renameSavedQuery(target.dataset.connectionId, target.dataset.name); return; }
    if (action === "delete-saved-query") { deleteSavedQuery(target.dataset.connectionId, target.dataset.name); return; }
    if (action === "toggle-schema") { void toggleSchema(target.dataset.schema); return; }
    if (action === "toggle-table-group") { toggleTableGroup(target.dataset.schema, target.dataset.group); return; }
    if (action === "select-table") {
      // 表行的折叠箭头仍保持单击展开，其余区域单击只做选中。
      if (event.target.closest(".tree-caret")) {
        state.lastTableClick = null;
        void toggleTable(target.dataset.schema, target.dataset.table);
        return;
      }
      // 单击重绘会替换行节点，原生 dblclick 无法落在同一元素上，
      // 因此按“同一张表 + 时间阈值”在 click 中判定双击，命中时展开/折叠字段。
      const schema = target.dataset.schema;
      const table = target.dataset.table;
      const now = Date.now();
      const last = state.lastTableClick;
      if (last && last.schema === schema && last.table === table && now - last.at <= 400) {
        state.lastTableClick = null;
        console.log(`[sqlens] 双击切换表字段 ${schema}.${table}`);
        void toggleTable(schema, table);
        return;
      }
      state.lastTableClick = { schema, table, at: now };
      selectTable(target.dataset.schema, target.dataset.table);
      return;
    }
    if (action === "toggle-table") { void toggleTable(target.dataset.schema, target.dataset.table); return; }
    if (action === "table-menu") {
      event.stopPropagation();
      openTableMenu(target);
      return;
    }
    if (action === "toggle-redis-group") { void toggleRedisGroup(target.dataset.group); return; }
    if (action === "redis-key") { void openRedisKey(target.dataset.group, target.dataset.key, target.dataset.type); return; }
    if (action === "redis-more") {
      const group = target.dataset.group;
      const page = state.redis.page.get(group) || 0;
      void loadRedisKeys(group, page + 1).catch(error => toast(error.message, "err"));
      return;
    }
    if (action === "refresh-redis") {
      void loadRedisGroups().then(() => toast(t("Redis 键分组已刷新"), "ok")).catch(error => toast(error.message, "err"));
      return;
    }
    if (action === "create-table") { openCreateTable(); return; }
    if (action === "er-diagram") { void openErDiagram(); return; }
    if (action === "create-database") { openCreateDatabase(); return; }
    if (action === "insert-table") { editor.insert(qualifiedTable(target.dataset.table, target.dataset.schema)); editor.focus(); return; }
    if (action === "preview-table") { void previewTable(target.dataset.schema, target.dataset.table); return; }
  });

  dom.railStack.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") { return; }
    const target = event.target.closest("[data-action]");
    if (!target) { return; }
    event.preventDefault();
    // 键盘回车等同双击连接：直接连接或激活，避免只能选中却无法打开。
    if (target.dataset.action === "connection") {
      void selectConnection(target.dataset.id);
      return;
    }
    target.click();
  });

  // 左栏右键菜单：连接、分组、收藏、Schema、表与字段统一在此拦截。
  dom.railStack.addEventListener("contextmenu", openContextMenu);

  // 点击数据库菜单以外区域时收起菜单，避免下拉层遮挡结构树。
  document.addEventListener("click", event => {
    if (event.target.closest(".db-pick")) { return; }
    closeDatabaseMenu();
  });

  dom.railFilter.addEventListener("input", debounce(() => {
    state.filter = dom.railFilter.value.trim().toLowerCase();
    renderRail();
    // 全局筛选命中表名时补充加载尚未读取的 schema，避免搜索结果遗漏。
    const conn = activeConnection();
    if (state.filter && conn?.connected && !isRedisConnection(conn)) {
      for (const schema of state.schemas) {
        const name = schema.name || schema;
        if (!state.tables.has(name) && !state.schemaLoading.has(name)) {
          void loadTables(name).catch(error => toast(error.message || String(error), "err"));
        }
      }
    }
    void refreshRedisFilter();
  }, 120));

  $("btnRefreshConnections").addEventListener("click", () => {
    void loadConnections().then(() => toast(t("连接已刷新"), "ok")).catch(error => toast(error.message, "err"));
  });
  $("btnSettings").addEventListener("click", () => { void openSettings(); });
}

/** 绑定编辑器与控制台事件。 */
function wireWorkbench() {
  dom.editorDialect?.addEventListener("click", event => {
    const badge = event.target.closest("#syntaxBadge");
    if (!badge) { return; }
    event.stopPropagation();
    const help = document.querySelector(".syntax-help");
    if (help && help.dataset.badgeType === badge.dataset.type) {
      closeSyntaxHelp();
      return;
    }
    console.info(`[sqlens] 点击编辑器语法徽章：${badge.dataset.type}`);
    openSyntaxHelp(badge);
  });
  document.addEventListener("click", event => {
    if (event.target.closest(".syntax-help") || event.target.closest("#syntaxBadge")) { return; }
    closeSyntaxHelp();
  });
  // 编辑器页签：点击切换、关闭或新建；关闭按钮不触发页签切换。
  dom.editorTabs?.addEventListener("click", event => {
    const target = event.target.closest("[data-action]");
    if (!target) { return; }
    const action = target.dataset.action;
    if (action === "editor-tab") { selectEditorTab(target.dataset.tab); return; }
    if (action === "editor-tab-close") {
      event.stopPropagation();
      closeEditorTab(target.dataset.tab);
      return;
    }
    if (action === "editor-tab-add") { addEditorTab(); }
  });
  // 编辑器页签右键：接管浏览器默认菜单，提供批量关闭操作。
  dom.editorTabs?.addEventListener("contextmenu", openContextMenu);
  // 编辑器页签过多时，把纵向滚轮转换为横向滚动，避免末尾页签无法到达。
  dom.editorTabs?.addEventListener("wheel", event => {
    const host = dom.editorTabs;
    if (!host || host.scrollWidth <= host.clientWidth) { return; }
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) { return; }
    host.scrollLeft += event.deltaY;
    event.preventDefault();
  }, { passive: false });
  // 运行按钮与快捷键保持一致：有选区时只执行选区，否则执行光标所在语句。
  $("btnRun").addEventListener("click", () => { runSelectionOrStatement(); });
  $("btnExplain").addEventListener("click", () => { void explainQuery(); });
  $("btnCancel").addEventListener("click", () => { void cancelQuery(); });
  $("btnFormat").addEventListener("click", () => { editor.format(); });
  $("btnSaveQuery").addEventListener("click", () => { saveCurrentQuery(); });
  $("btnDashboard")?.addEventListener("click", () => { void openReactDashboard(); });
  $("btnMcp")?.addEventListener("click", () => { openMcpServer(); });
  $("btnAiActivity")?.addEventListener("click", () => { openAiActivity(); });

  // React 结果面板通过自定义事件与旧外壳通信：提示统一走旧 toast，
  // 结构变更后按 schema 重新拉取表列表，保证左栏与结果页签一致。
  window.addEventListener("sqlens:toast", event => {
    const detail = event.detail || {};
    if (!detail.message) { return; }
    toast(detail.message, detail.kind === "err" ? "err" : "ok");
  });
  // 图表与仪表盘由桥接层直接建立页签；收到事件后把结果区切到 React，
  // 否则旧页面仍停留在旧结果视图，新页签不可见。
  window.addEventListener("sqlens:show-results", event => {
    const kind = event.detail?.kind || "";
    state.query.useReact = true;
    state.query.reactKind = ["dashboard", "erDiagram", "mcp", "aiActivity"].includes(kind) ? kind : "chart";
    state.consoleTab = "result";
    showReactConsole();
    setConsoleTab("result");
    console.info("[sqlens] show react results", kind);
  });
  window.addEventListener("sqlens:schema-changed", event => {
    const detail = event.detail || {};
    const conn = activeConnection();
    if (!conn || (detail.connectionId && detail.connectionId !== conn.id)) { return; }
    const schema = detail.schemaName || state.currentDatabase || "";
    state.tables.delete(schema);
    state.columns.clear();
    renderRail();
    if (schema) {
      void loadTables(schema).catch(error => toast(error.message || String(error), "err"));
    }
    console.info("[sqlens] refresh schema after structure change", schema);
  });

  dom.limitSelect.addEventListener("change", () => { /* 行数上限在下次执行时生效 */ });
  $("btnClearConsole").addEventListener("click", () => {
    if (state.consoleTab === "logs") {
      void clearLogs().catch(error => toast(error.message, "err"));
      return;
    }
    if (state.consoleTab === "history") {
      void clearHistory().catch(error => toast(error.message, "err"));
      return;
    }
    clearReactResults();
    state.query.result = null;
    state.query.error = "";
    state.query.sql = "";
    state.query.useReact = false;
    state.query.reactInstanceId = "";
    state.query.reactKind = "";
    dom.consoleMeta.textContent = "";
    showLegacyConsole();
    renderResult();
  });
  dom.tabResult.addEventListener("click", () => { setConsoleTab("result"); });
  dom.tabHistory.addEventListener("click", () => { setConsoleTab("history"); });
  dom.tabLogs.addEventListener("click", () => { setConsoleTab("logs"); });

  dom.consoleBody.addEventListener("click", event => {
    const target = event.target.closest("[data-action]");
    if (!target) { return; }
    const action = target.dataset.action;
    if (action === "result-set") {
      state.query.resultIndex = Number(target.dataset.index) || 0;
      resetResultView();
      renderResult();
      return;
    }
    if (action === "result-menu") {
      const menu = target.dataset.menu;
      state.resultView.menu = state.resultView.menu === menu ? "" : menu;
      renderResult();
      // 阻止本次点击继续冒泡到 document，避免刚打开的菜单被立即关闭。
      event.stopPropagation();
      return;
    }
    if (action === "copy-sql") {
      void writeClipboard(state.query.sql || "", "SQL");
      return;
    }
    if (action === "show-all-columns") {
      state.resultView.hidden.clear();
      renderResultTable();
      return;
    }
    if (action === "copy-format") {
      state.resultView.menu = "";
      renderResult();
      void copyResult(target.dataset.format || "csv");
      return;
    }
    if (action === "export-format") {
      state.resultView.menu = "";
      renderResult();
      exportResult(target.dataset.format || "csv");
      return;
    }
    if (action === "toggle-filter-row") {
      state.resultView.filterRow = !state.resultView.filterRow;
      state.resultView.page = 1;
      target.classList.toggle("on", state.resultView.filterRow);
      renderResultTable();
      return;
    }
    if (action === "view-mode") {
      state.resultView.view = target.dataset.view === "json" ? "json" : "table";
      dom.consoleBody.querySelectorAll("[data-action='view-mode']").forEach(button => {
        button.classList.toggle("on", button.dataset.view === state.resultView.view);
      });
      renderResultTable();
      return;
    }
    if (action === "clear-column-filters") {
      state.resultView.columnFilters = {};
      state.resultView.page = 1;
      renderResult();
      return;
    }
    if (action === "sort-column") {
      const index = Number(target.dataset.index);
      toggleSortColumn(index, event.shiftKey);
      return;
    }
    if (action === "select-cell") {
      state.resultView.selected = {
        row: Number(target.dataset.row),
        col: Number(target.dataset.col),
      };
      dom.consoleBody.querySelectorAll("td.sel").forEach(cell => cell.classList.remove("sel"));
      target.classList.add("sel");
      if (state.resultView.editMode) {
        state.resultView.editingCell = {
          row: Number(target.dataset.row),
          col: Number(target.dataset.col),
        };
        renderResultTable();
      }
      return;
    }
    if (action === "toggle-grid-edit") {
      state.resultView.editMode = !state.resultView.editMode;
      state.resultView.editingCell = null;
      if (!state.resultView.editMode && hasGridChanges()) {
        toast(t("已退出编辑模式，未保存的修改仍保留"), "ok");
      }
      renderResultTable();
      return;
    }
    if (action === "add-grid-row") {
      const set = activeResultSet();
      if (set) { addGridRow(set); }
      return;
    }
    if (action === "delete-grid-row") {
      const set = activeResultSet();
      const selected = state.resultView.selected;
      if (!set || !selected) { toast(t("请先选中一行"), "err"); return; }
      toggleDeleteGridRow(set, selected.row);
      return;
    }
    if (action === "undo-grid") {
      undoGridEdit();
      return;
    }
    if (action === "redo-grid") {
      redoGridEdit();
      return;
    }
    if (action === "preview-grid") {
      void previewGridChanges();
      return;
    }
    if (action === "save-grid") {
      void saveGridChanges();
      return;
    }
    if (action === "discard-grid") {
      discardGridEdits();
      return;
    }
    if (action === "row-detail") {
      const index = Number(target.dataset.index);
      state.resultView.quickRow = state.resultView.quickRow === index ? null : index;
      renderResultTable();
      return;
    }
    if (action === "close-quick") {
      state.resultView.quickRow = null;
      renderResultTable();
      return;
    }
    if (action === "copy-row-json") {
      const set = activeResultSet();
      const rowIndex = Number(target.dataset.row);
      const item = set ? gridRowByIndex(set, rowIndex) : null;
      if (!item) { return; }
      const record = rowRecord(item.row, set, visibleColumnIndexes(set));
      void writeClipboard(JSON.stringify(record, null, 2), t("行 JSON"));
      return;
    }
    if (action === "copy-field") {
      const set = activeResultSet();
      const rowIndex = Number(target.dataset.row);
      const columnIndex = Number(target.dataset.col);
      const item = set ? gridRowByIndex(set, rowIndex) : null;
      if (!item) { return; }
      void writeClipboard(outputText(item.row[columnIndex]), t("字段值"));
      return;
    }
    if (action === "result-page") {
      const pages = Math.max(1, Math.ceil(filteredResultRows(activeResultSet() || { rows: [] }).length / state.resultView.pageSize));
      const next = state.resultView.page + (target.dataset.dir === "prev" ? -1 : 1);
      state.resultView.page = Math.min(Math.max(1, next), pages);
      renderResultTable();
      return;
    }
    if (action === "history-load") {
      const item = state.history.find(entry => entry.id === target.dataset.id);
      if (!item) { return; }
      editor.setValue(item.sql || "", true);
      editor.focus();
      setConsoleTab("result");
      return;
    }
    if (action === "history-run") {
      const item = state.history.find(entry => entry.id === target.dataset.id);
      if (item) { void runQuery(item.sql || ""); }
      return;
    }
    if (action === "history-copy") {
      const item = state.history.find(entry => entry.id === target.dataset.id);
      if (!item) { return; }
      void writeClipboard(item.sql || "", "SQL");
      return;
    }
  });

  // 结果筛选只刷新表格，输入框保持焦点。
  dom.consoleBody.addEventListener("input", event => {
    const action = event.target.dataset?.action;
    if (event.target.id === "resultFilter") {
      state.resultView.filter = event.target.value;
      state.resultView.page = 1;
      renderResultTable();
      return;
    }
    if (action === "filter-value") {
      const index = Number(event.target.dataset.index);
      const current = columnFilter(index, activeResultSet()?.columns?.[index]);
      state.resultView.columnFilters[index] = { ...current, value: event.target.value };
      state.resultView.page = 1;
      rerenderResultWithFocus(`[data-action='filter-value'][data-index='${index}']`, event.target.selectionStart);
      return;
    }
    if (event.target.id === "quickFilter") {
      state.resultView.quickFilter = event.target.value;
      rerenderResultWithFocus("#quickFilter", event.target.selectionStart);
    }
  });

  // 双击单元格进入编辑，仅在编辑模式开启时生效。
  dom.consoleBody.addEventListener("dblclick", event => {
    const cell = event.target.closest?.("td[data-action='select-cell']");
    if (!cell || !state.resultView.editMode) { return; }
    event.preventDefault();
    beginCellEdit(cell.dataset.row, cell.dataset.col);
  });

  // 单元格编辑框：回车提交、Esc 取消、Tab 提交并跳到相邻单元格。
  dom.consoleBody.addEventListener("keydown", event => {
    const input = event.target;
    if (input?.dataset?.action !== "cell-input") { return; }
    const set = activeResultSet();
    if (!set) { return; }
    if (event.key === "Enter") {
      event.preventDefault();
      commitEditingCell(set, input, 0);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      endCellEdit();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      commitEditingCell(set, input, event.shiftKey ? -1 : 1);
    }
  });

  // 失焦时提交；先清空 editingCell，避免提交触发的重绘再次进入这里。
  dom.consoleBody.addEventListener("focusout", event => {
    const input = event.target;
    if (input?.dataset?.action !== "cell-input") { return; }
    const cell = state.resultView.editingCell;
    if (!cell || cell.row !== Number(input.dataset.row) || cell.col !== Number(input.dataset.col)) { return; }
    const set = activeResultSet();
    if (!set) { return; }
    state.resultView.editingCell = null;
    commitCellEdit(set, cell.row, cell.col, parseCellInput(input.value, set.columns[cell.col]));
  });

  dom.consoleBody.addEventListener("change", event => {
    if (event.target.id === "resultPageSize") {
      state.resultView.pageSize = Number(event.target.value) || 100;
      state.resultView.page = 1;
      renderResultTable();
      return;
    }
    if (event.target.dataset.action === "filter-operator") {
      const index = Number(event.target.dataset.index);
      const current = columnFilter(index, activeResultSet()?.columns?.[index]);
      state.resultView.columnFilters[index] = { ...current, operator: event.target.value };
      state.resultView.page = 1;
      renderResultTable();
      return;
    }
    if (event.target.dataset.action === "toggle-column") {
      const index = Number(event.target.dataset.index);
      if (event.target.checked) { state.resultView.hidden.delete(index); }
      else { state.resultView.hidden.add(index); }
      renderResultTable();
    }
  });

  // 点击结果视图之外的区域时关闭结果菜单。
  document.addEventListener("click", event => {
    if (!state.resultView.menu) { return; }
    if (event.target.closest?.(".result-menu-anchor")) { return; }
    state.resultView.menu = "";
    renderResult();
  });
}

/** 打开当前结果行详情，按列名展示完整值。 */
function openRowDetail(rowIndex) {
  const set = activeResultSet();
  const item = set ? gridRowByIndex(set, rowIndex) : null;
  if (!item) { return; }
  const row = item.row;
  const fields = set.columns.map((column, index) => {
    const value = row[index];
    const text = value === null || value === undefined
      ? "NULL"
      : (typeof value === "object" ? JSON.stringify(value, null, 2) : String(value));
    return `
      <div class="detail-field">
        <span class="detail-key">${esc(columnName(column))}${columnType(column) ? `<em>${esc(columnType(column))}</em>` : ""}</span>
        <pre class="detail-value ${value === null || value === undefined ? "null" : ""}">${esc(text)}</pre>
      </div>`;
  }).join("");
  dom.modal.innerHTML = `
    <div class="modal-head">${item.status === "added" ? t("新增行") : `${t("行")} ${Number(rowIndex) + 1}`}
      <button class="ibtn" type="button" data-close title="${t("关闭")}">${icon("close")}</button>
    </div>
    <div class="modal-body"><div class="detail-grid">${fields}</div></div>`;
  dom.modalScrim.hidden = false;
}

/** 绑定弹窗关闭。 */
function wireModal() {
  dom.modalScrim.addEventListener("click", event => {
    // 所有弹窗都只允许显式关闭，点击遮罩不再关闭，避免误操作丢失填写内容。
    if (event.target.closest("[data-close]")) { closeModal(); return; }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !dom.modalScrim.hidden) { closeModal(); }
  });
}

/**
 * 绑定表操作菜单的关闭事件。
 *
 * 菜单挂在 body 上，左栏滚动、窗口缩放或点击空白处时都需要及时关闭，
 * 避免浮层停留在旧表位置。
 */
function wireTableMenu() {
  document.addEventListener("click", event => {
    if (!state.tableMenu) { return; }
    if (event.target.closest?.(".tree-menu")) { return; }
    closeTableMenu();
  });
  dom.railStack.addEventListener("scroll", closeTableMenu, { passive: true, capture: true });
  window.addEventListener("resize", closeTableMenu);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") { closeTableMenu(); }
  });
}

/* ── 启动 ─────────────────────────────────────────────────── */

/* ── SQL 补全 ─────────────────────────────────────────────── */

/** 补全用的表清单预加载任务；连接或数据库切换时重置。 */
let completionTableLoad = null;

/** 当前语句引用的表与别名；每次补全前重建。 */
let completionStatements = [];

/** 解析表别名时需要剔除的 SQL 关键字，避免把 FROM t WHERE 的 WHERE 当成别名。 */
const SQL_COMPLETION_KEYWORDS = new Set([
  "where", "group", "order", "having", "limit", "offset", "union", "join",
  "left", "right", "inner", "outer", "full", "cross", "on", "using", "set",
  "values", "select", "and", "or", "as", "returning", "window", "partition",
]);

/**
 * 读取并缓存指定 schema 的表清单，供补全使用。
 *
 * 与左栏的 loadTables 分开，避免补全预加载时反复重绘左栏。
 */
async function fetchTablesForCompletion(conn, schema) {
  const query = new URLSearchParams({ schema });
  const data = await api(`/connections/${encodeURIComponent(conn.id)}/tables?${query}`);
  state.tables.set(schema, (data.tables || []).map(item => typeof item === "string" ? { name: item } : item));
}

/**
 * 预加载当前连接全部 schema 的表清单。
 *
 * 首次触发补全时后台执行一次，完成后重绘左栏，后续补全直接读缓存。
 */
function ensureTablesForCompletion() {
  if (completionTableLoad) { return completionTableLoad; }
  const conn = activeConnection();
  if (!conn || !conn.connected || isRedisConnection(conn)) { return Promise.resolve(); }
  const pending = state.schemas
    .map(schema => schema.name || schema)
    .filter(name => name && !state.tables.has(name));
  if (!pending.length) {
    completionTableLoad = Promise.resolve();
    return completionTableLoad;
  }
  console.info("[sqlens] 预加载补全表清单", pending.length);
  completionTableLoad = Promise.allSettled(pending.map(name => fetchTablesForCompletion(conn, name)))
    .then(() => {
      if (activeConnection()?.id === conn.id) { renderRail(); }
    });
  return completionTableLoad;
}

/**
 * 读取指定表的字段，优先使用左栏缓存。
 *
 * 补全在表名后输入点时按需读取，避免一次性加载全部字段。
 */
async function ensureColumnsForCompletion(conn, schema, table) {
  const key = `${schema}\u0000${table}`;
  if (state.columns.has(key)) { return state.columns.get(key); }
  try {
    const query = new URLSearchParams({ table, schema });
    const data = await api(`/connections/${encodeURIComponent(conn.id)}/columns?${query}`);
    const columns = (data.columns || []).map(item => typeof item === "string" ? { name: item, type: "" } : item);
    state.columns.set(key, columns);
    return columns;
  } catch (error) {
    console.error("[sqlens] 补全字段加载失败", schema, table, error);
    return [];
  }
}

/**
 * 解析光标前的标识符链。
 *
 * 返回限定符数组与当前输入前缀，例如 `db.users.na` 得到
 * parts = ["db", "users"]、prefix = "na"。
 */
function parseCompletionPrefix(text, pos) {
  const before = text.slice(0, pos);
  const match = /([\w$`"]*(?:\.[\w$`"]*)*)$/.exec(before);
  const chain = match ? match[1] : "";
  const parts = chain.split(".");
  const prefix = parts.pop() ?? "";
  return { parts, prefix, from: pos - prefix.length };
}

/** 去掉标识符两侧的反引号或双引号。 */
function bareIdentifier(value) {
  return String(value || "").replace(/^[`"]|[`"]$/g, "");
}

/**
 * 按限定符查找表。
 *
 * 支持 `table`、`schema.table` 两种写法；未指定 schema 时遍历全部 schema。
 */
function findCompletionTable(parts, skipAlias = false) {
  const name = bareIdentifier(parts[parts.length - 1]);
  if (!name) { return null; }
  // 单段限定符可能是表别名（FROM t1 x WHERE x.），先按别名解析。
  if (parts.length === 1 && !skipAlias) {
    const aliasTarget = resolveAliasTable(name);
    if (aliasTarget) { return aliasTarget; }
  }
  const schemaName = parts.length >= 2 ? bareIdentifier(parts[parts.length - 2]) : "";
  const schemas = schemaName
    ? [schemaName]
    : state.schemas.map(schema => schema.name || schema);
  for (const schema of schemas) {
    const tables = state.tables.get(schema) || [];
    const hit = tables.find(table => String(table.name).toLowerCase() === name.toLowerCase());
    if (hit) { return { schema, table: hit.name }; }
  }
  return null;
}

/**
 * 按表别名查找语句中引用的表。
 *
 * 解析 `FROM 表 [AS] 别名`、`JOIN 表 [AS] 别名`，用于 `别名.` 触发的字段补全。
 */
function resolveAliasTable(alias) {
  const wanted = String(alias || "").toLowerCase();
  if (!wanted) { return null; }
  for (const statement of completionStatements) {
    for (const [aliasName, target] of statement.aliases) {
      if (aliasName === wanted) { return target; }
    }
  }
  return null;
}

/**
 * 为编辑器提供表名与字段补全。
 *
 * 无限定符时返回全部表与已缓存字段；`表.` 或 `schema.表.` 后只返回该表字段。
 */
async function provideSqlCompletions({ text, pos, tableOnly = false }) {
  const conn = activeConnection();
  if (!conn || !conn.connected || isRedisConnection(conn)) { return []; }
  // 表清单是表名、字段与别名补全的共同前提，首次触发时先等待加载完成。
  await ensureTablesForCompletion();
  // 每次补全前刷新当前语句的表与别名映射，供 `表.`、`别名.` 两种写法使用。
  await refreshCompletionStatements(text, pos);
  const { parts } = parseCompletionPrefix(text, pos);

  if (parts.length) {
    // 单段限定符可能直接是 schema 名（`mall.`），此时列出该 schema 的表。
    if (parts.length === 1) {
      const schemaName = bareIdentifier(parts[0]);
      const tables = state.tables.get(schemaName);
      if (tables && !resolveAliasTable(schemaName)) {
        return tables.map(table => ({
          label: table.name,
          type: "type",
          detail: schemaName,
          info: table.comment || "",
        }));
      }
    }
    let target = findCompletionTable(parts);
    if (!target) {
      // 表清单可能尚未加载，补载一次后再解析。
      await ensureTablesForCompletion();
      target = findCompletionTable(parts);
    }
    if (!target) { return []; }
    const columns = await ensureColumnsForCompletion(conn, target.schema, target.table);
    console.info("[sqlens] 补全字段", target.schema, target.table, columns.length);
    return columns.map(column => ({
      label: column.name,
      type: "property",
      detail: column.type || "",
      info: column.comment || "",
    }));
  }

  // 表名位置（FROM/JOIN 等子句之后）只给出表清单，不混入字段。
  if (tableOnly) {
    const tablesOnly = [];
    for (const [schema, tables] of state.tables) {
      for (const table of tables) {
        tablesOnly.push({
          label: table.name,
          type: "type",
          detail: schema,
          info: table.comment || "",
        });
      }
    }
    return tablesOnly.slice(0, 800);
  }

  // 当前语句 FROM / JOIN 引用的表优先补全字段，覆盖未在左栏展开的表。
  const statementTables = await resolveStatementTables(text, pos);
  for (const target of statementTables) {
    await ensureColumnsForCompletion(conn, target.schema, target.table);
  }

  const options = [];
  const seen = new Set();
  const statementKeys = new Set(statementTables.map(item => `${item.schema}\u0000${item.table}`));

  // 先放当前语句涉及表的字段，保证排序靠前。
  for (const [key, columns] of state.columns) {
    if (!statementKeys.has(key)) { continue; }
    const [schema, table] = key.split("\u0000");
    for (const column of columns) {
      const id = `column\u0000${schema}\u0000${table}\u0000${column.name}`;
      if (seen.has(id)) { continue; }
      seen.add(id);
      options.push({
        label: column.name,
        type: "property",
        detail: `${table}.${column.name}`,
        info: column.comment || "",
      });
    }
  }

  for (const [schema, tables] of state.tables) {
    for (const table of tables) {
      const key = `table\u0000${schema}\u0000${table.name}`;
      if (seen.has(key)) { continue; }
      seen.add(key);
      options.push({
        label: table.name,
        type: "type",
        detail: schema,
        info: table.comment || "",
      });
    }
  }
  for (const [key, columns] of state.columns) {
    if (statementKeys.has(key)) { continue; }
    const [schema, table] = key.split("\u0000");
    for (const column of columns) {
      const id = `column\u0000${schema}\u0000${table}\u0000${column.name}`;
      if (seen.has(id)) { continue; }
      seen.add(id);
      options.push({
        label: column.name,
        type: "property",
        detail: `${table}.${column.name}`,
        info: column.comment || "",
      });
    }
  }
  return options.slice(0, 800);
}

/**
 * 解析当前语句中 FROM / JOIN / UPDATE / INTO 引用的表。
 *
 * 只用于补全候选，解析失败时返回空数组，不影响其它补全来源。
 */
async function resolveStatementTables(text, pos) {
  const before = text.slice(0, pos);
  const after = text.slice(pos);
  const start = Math.max(before.lastIndexOf(";") + 1, 0);
  const endIndex = after.indexOf(";");
  const statement = text.slice(start, endIndex >= 0 ? pos + endIndex : text.length);
  const found = [];
  const seen = new Set();
  const pattern = /\b(?:from|join|update|into)\s+([`"\w$]+(?:\.[`"\w$]+)?)(?:\s+(?:as\s+)?([`"\w$]+))?/gi;
  let match;
  while ((match = pattern.exec(statement))) {
    const parts = match[1].split(".");
    // 解析表名时不查别名，避免别名与表名互相递归。
    let target = findCompletionTable(parts, true);
    if (!target) {
      await ensureTablesForCompletion();
      target = findCompletionTable(parts, true);
    }
    if (!target) { continue; }
    const aliasName = bareIdentifier(match[2] || "").toLowerCase();
    // 别名后紧跟关键字时（如 FROM t WHERE），正则会把关键字当成别名，这里剔除。
    const isKeyword = SQL_COMPLETION_KEYWORDS.has(aliasName);
    const key = `${target.schema}\u0000${target.table}`;
    let entry = found.find(item => `${item.schema}\u0000${item.table}` === key);
    if (!entry) {
      entry = { ...target, aliases: new Map() };
      found.push(entry);
      seen.add(key);
    }
    if (aliasName && !isKeyword) { entry.aliases.set(aliasName, target); }
  }
  return found;
}

/**
 * 重建当前语句的表与别名映射。
 *
 * `别名.` 补全依赖这份映射，每次补全前刷新，避免引用上一条语句的别名。
 */
async function refreshCompletionStatements(text, pos) {
  try {
    completionStatements = await resolveStatementTables(text, pos);
  } catch (error) {
    console.error("[sqlens] 解析补全语句失败", error);
    completionStatements = [];
  }
}

/** 初始化编辑器。 */
function initEditor() {
  const restored = restoreEditorTabs();
  state.editorTabs = restored.tabs;
  state.activeEditorTabId = restored.activeId;
  const active = activeEditorTab();
  const initialSql = isDefaultStatement(active?.sql) ? "" : (active?.sql || "");
  if (active && active.sql !== initialSql) { active.sql = initialSql; }
  editor = createEditor({
    parent: dom.editorHost,
    initial: initialSql,
    onChange: () => scheduleDraftSave(),
    onCursor: (line, column) => { dom.cursorPos.textContent = `${t("行")} ${line}${t("，")}${t("列")} ${column}`; },
    onRun: runSelectionOrStatement,
    onRunAll: () => { void runQuery(editor.getValue()); },
    completion: provideSqlCompletions,
  });
  editor.setPlaceholder(defaultNativeStatement(activeConnection()));
  renderEditorTabs();
}

/**
 * 执行当前选区；无选区时执行光标所在语句。
 *
 * 供编辑器快捷键、运行按钮与全局快捷键共用，避免三处逻辑分叉。
 */
function runSelectionOrStatement() {
  if (!editor) { return; }
  // 有选区时只执行选中内容；否则执行光标所在语句，且不覆盖编辑器全文。
  const selection = editor.getSelection();
  if (selection.trim()) {
    console.info("[sqlens] run shortcut: selection", selection.length);
    void runQuery(selection, { keepEditor: true });
    return;
  }
  const statement = editor.getStatementAtCursor();
  console.info("[sqlens] run shortcut: statement", Boolean(statement));
  void runQuery(statement || undefined, statement ? { keepEditor: true } : {});
}

/**
 * 绑定执行快捷键，并拦截页面刷新。
 *
 * novadesk 页面默认把 ⌘R / Ctrl+R 交给浏览器刷新，会丢失编辑现场；
 * 这里在捕获阶段拦截，改为执行选中 SQL。Shift 组合执行全部语句，
 * F5 同样拦截为执行，覆盖 Windows 常见习惯。
 */
function wireRunShortcuts() {
  window.addEventListener("keydown", event => {
    const key = event.key.toLowerCase();
    const runAll = event.shiftKey;
    const isRunKey = (event.metaKey || event.ctrlKey) && key === "r";
    const isF5 = event.key === "F5";
    if (!isRunKey && !isF5) { return; }
    // 无论是否执行，都必须阻止浏览器刷新。
    event.preventDefault();
    event.stopPropagation();
    // 弹窗或手动复制窗口打开时只拦截刷新，不触发查询。
    if (!dom.modalScrim.hidden || event.target.closest?.(".manual-copy-scrim")) {
      return;
    }
    console.info("[sqlens] run shortcut intercepted", event.key, event.shiftKey ? "all" : "selection");
    if (runAll) {
      void runQuery(editor.getValue());
    } else {
      runSelectionOrStatement();
    }
  }, true);
}

/**
 * 屏蔽没有自定义右键功能的区域的原生菜单。
 *
 * 自定义菜单会先调用 preventDefault 或 stopPropagation；本监听器只处理
 * 未被接管的场景。输入框、文本域、可编辑区域与链接仍保留原生菜单，
 * 便于复制、粘贴和打开链接。
 */
function wireNativeContextMenuGuard() {
  document.addEventListener("contextmenu", event => {
    if (event.defaultPrevented) { return; }
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, [contenteditable="true"], a[href]')) { return; }
    event.preventDefault();
    console.debug("[sqlens] 已禁用页面原生右键菜单");
  });
}

/** 初始化页面。 */
async function boot() {
  wireNativeContextMenuGuard();
  const initial = readInitialTheme();
  setLocale(initial.lang || localeFromHash());
  translateStaticShell();
  if (!initial.token) {
    toast(t("缺少页面令牌，请从 novadesk 侧栏重新打开"), "err");
    setStatus("err", t("未授权"));
    return;
  }
  setToken(initial.token);
  onUnauthorized(handleSessionExpired);
  // 令牌就绪后再订阅 AI 活动流：页面未打开活动页签时也能感知新的 agent
  // 调用，并自动打开页签展示记录。
  startReactActivityStream();
  if (!initial.theme) {
    applyTheme({ dark: window.matchMedia?.("(prefers-color-scheme: dark)").matches, tokens: initial.tokens });
  }
  listenTheme(theme => {
    applyTheme({ dark: theme.dark, tokens: theme.tokens });
    if (theme.lang) {
      setLocale(theme.lang);
      translateStaticShell();
    }
  });

  // 页面外壳由 index.html 内联渲染，编辑器容器在脚本执行时已经存在；
  // 仍需等待一次 DOM 就绪，保证后续查询能取到全部节点。
  await waitForWorkbench();
  initEditor();
  wireRunShortcuts();
  // 对话栏在编辑器就绪后初始化，生成结果需要直接落到当前页签。
  void initAssistant({
    getContext: assistantContext,
    insertCode: code => {
      if (editor) {
        editor.replaceSelection(code);
      } else {
        addEditorTab(code, t("AI 生成"));
      }
    },
    runCode: code => { void runQuery(code, { keepEditor: true }); },
    copyText: writeClipboard,
    toast,
    prompt: openPrompt,
    confirm: openConfirm,
    closeModal,
  }).catch(error => {
    console.error("[sqlens] AI 对话栏初始化失败", error);
    toast(error?.message || String(error), "err");
  });
  wireRail();
  wireTableMenu();
  wireWorkbench();
  wireModal();
  wireSplitters();
  // 历史读取失败不应阻断启动；令牌失效已由 handleSessionExpired 统一处置。
  await loadHistory().catch(() => undefined);
  if (sessionExpired) { return; }

  setStatus("run", t("加载中"));
  const results = await Promise.allSettled([loadConnections(), loadSavedQueries()]);
  if (sessionExpired) { return; }
  for (const result of results) {
    if (result.status === "rejected") { toast(result.reason?.message || String(result.reason), "err"); }
  }

  // daemon 可能保留了已打开的连接，刷新页面后需要补载数据库结构。
  if (!state.schemas.length && activeConnection()?.connected) {
    await loadDatabaseContext().catch(error => toast(error.message, "err"));
    if (sessionExpired) { return; }
  }

  if (state.settings === null) {
    api("/settings").then(settings => { state.settings = settings; }).catch(() => undefined);
  }
  void connectLogs();
  updateContext();
  renderConsole();
}

/**
 * 等待页面外壳可用的时机。
 *
 * 页面外壳由 index.html 内联渲染，不存在 React 工作台 ready 事件。
 * 文档仍在加载时等待 DOMContentLoaded，否则立即返回，避免启动流程挂起。
 */
function waitForWorkbench() {
  if (document.readyState !== "loading") { return Promise.resolve(); }
  return new Promise(resolve => {
    document.addEventListener("DOMContentLoaded", () => resolve(), { once: true });
  });
}

void boot();
