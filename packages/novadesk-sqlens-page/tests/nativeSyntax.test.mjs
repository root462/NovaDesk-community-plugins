import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";

/** 读取页面源码，验证官方语法样例常量与 UI 入口。 */
function mainSource() {
  return readFileSync(new URL("../web/src/main.js", import.meta.url), "utf8");
}

/** 读取 AI 对话栏源码，验证连接状态与提示条联动。 */
function assistantSource() {
  return readFileSync(new URL("../web/src/assistant.js", import.meta.url), "utf8");
}

/** 读取结果网格源码，验证列宽拖拽入口。 */
function dataGridSource() {
  return readFileSync(new URL("../webview-ui/src/panels/DataGrid/DataGrid.tsx", import.meta.url), "utf8");
}

/** 读取指定页面源码，用于校验导出通道。 */
function sourceOf(relativePath) {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");
}

/**
 * 递归收集页面源码文件，用于全量扫描导出入口。
 *
 * 只覆盖页面侧 `.js/.ts/.tsx/.jsx` 源文件，构建产物与依赖目录不参与扫描。
 */
function collectPageSources(relativeDir) {
  const root = new URL(`../${relativeDir}/`, import.meta.url);
  const files = [];
  /** 深度遍历目录，按扩展名收集页面源码。 */
  const walk = dirUrl => {
    for (const entry of readdirSync(dirUrl, { withFileTypes: true })) {
      const childUrl = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, dirUrl);
      if (entry.isDirectory()) {
        walk(childUrl);
      } else if (/\.(js|ts|tsx|jsx)$/.test(entry.name)) {
        files.push(childUrl);
      }
    }
  };
  walk(root);
  return files;
}

/**
 * 页面导出必须统一走 daemon 写盘。
 *
 * 宿主页面位于受限 iframe，`<a download>` 与 `createObjectURL` 会被静默
 * 丢弃，表现为点击无响应；这里锁定源码，防止新增导出入口再次回退。
 */
test("页面导出统一走 daemon 写盘", () => {
  const files = [
    ...collectPageSources("web/src"),
    ...collectPageSources("webview-ui/src"),
  ];
  assert.ok(files.length > 30, "应扫描到全部页面源码");
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /createObjectURL|\.download\s*=/, `${file.pathname} 不应使用浏览器原生下载`);
  }
  assert.match(sourceOf("web/src/main.js"), /saveExportFile\(result\.filename, result\.content\)/);
  assert.match(sourceOf("web/src/panel-bridge.js"), /saveImageFile\(message\.data\?\.fileName/);
});

/** 查询结果列宽支持鼠标拖动并持久化。 */
test("查询结果列宽支持鼠标拖动", () => {
  const source = dataGridSource();
  assert.match(source, /columnWidths\?: Record<string, number>/);
  assert.match(source, /const startColumnResize/);
  assert.match(source, /className="column-resize-handle"/);
  assert.match(source, /columnWidthStyles\[i\]/);
  assert.match(source, /columnWidthStyles\[ci\]/);
});

/** Redis 示例必须保持 redis-cli 原生命令语法。 */
test("Redis 语法样例使用原生命令", () => {
  const source = mainSource();
  assert.match(source, /NATIVE_SYNTAX_EXAMPLES/);
  for (const command of ["PING", "SET user:1001", "HSET user:1001", "RPUSH", "SADD", "ZADD", "XADD", "EXPIRE", "SCAN 0 MATCH", "HGETALL", "LRANGE", "SMEMBERS", "ZRANGE", "XINFO STREAM"]) {
    assert.ok(source.includes(command), `缺少 Redis 命令：${command}`);
  }
});

/** Elasticsearch 示例必须保持 Kibana Console 的 METHOD /path 与 JSON 格式。 */
test("Elasticsearch 语法样例使用 Console 请求格式", () => {
  const source = mainSource();
  for (const request of ["GET /_cat/indices?v", "PUT /my-index", "PUT /my-index/_doc/1001", "POST /_bulk", "GET /my-index/_search", "POST /my-index/_search", "GET /my-index/_mapping", "GET /my-index/_count"]) {
    assert.ok(source.includes(request), `缺少 ES 请求：${request}`);
  }
  assert.ok(!/SELECT .* FROM .*elasticsearch/i.test(source));
});

/** 右下角类型标识渲染为品牌图标，并提供点击样例入口。 */
test("编辑器类型标识渲染为语法徽章", () => {
  const source = mainSource();
  assert.match(source, /editorSyntaxBadge/);
  assert.match(source, /syntax-badge/);
  assert.match(source, /openSyntaxHelp/);
  assert.match(source, /data-syntax-insert/);
});

/** 没有官方样例的数据源只展示灰色图标，不可触发浮层。 */
test("无样例类型展示灰色禁用徽章", () => {
  const source = mainSource();
  assert.match(source, /hasSyntaxHelp/);
  assert.match(source, /syntax-badge disabled/);
  assert.match(source, /db-\$\{type\}-grey\.svg/);
});

/** Redis 键浏览与查询执行必须复用 React 数据网格和页签标题。 */
test("Redis 键浏览复用 React 数据网格", () => {
  const source = mainSource();
  assert.match(source, /async function openRedisKey/);
  assert.match(source, /state\.query\.reactKind = "dataGrid"/);
  assert.match(source, /showReactQueryResult\(\{/);
  assert.match(source, /tabTitle: key/);
  assert.match(source, /schemaName: group/);
});

/** Redis 与 Elasticsearch 的编辑器默认语句必须使用官方原生入口。 */
test("Redis 与 Elasticsearch 默认语句使用原生命令", () => {
  const source = mainSource();
  assert.match(source, /function defaultNativeStatement/);
  assert.match(source, /if \(type === "redis"\) \{ return "PING"; \}/);
  assert.match(source, /if \(type === "elasticsearch"\) \{ return "GET \/_cat\/indices\?v"; \}/);
  assert.match(source, /function isDefaultStatement/);
});

/** MongoDB 与 ClickHouse 的样例必须沿用各自官方命令行与 SQL 语法。 */
test("MongoDB 与 ClickHouse 语法样例使用原生命令", () => {
  const source = mainSource();
  for (const command of [
    "use test",
    "db.users.find({}).limit(10)",
    "db.users.aggregate([{ $match: { active: true } }, { $limit: 10 }])",
    "db.users.insertOne({ name: \\\"alice\\\", age: 24 })",
    "db.users.updateOne({ name: \\\"alice\\\" }, { $set: { age: 25 } })",
    "db.users.deleteMany({ active: false })",
  ]) {
    assert.ok(source.includes(command), `缺少 MongoDB 命令：${command}`);
  }
  for (const statement of [
    "SHOW DATABASES",
    "SHOW TABLES",
    "SHOW CREATE TABLE my_table",
    "DESCRIBE TABLE my_table",
    "SELECT * FROM my_table LIMIT 10",
    "SELECT count() FROM my_table",
    "INSERT INTO my_table (name, age) VALUES ('alice', 24)",
  ]) {
    assert.ok(source.includes(statement), `缺少 ClickHouse 语句：${statement}`);
  }
});

/** 主页面连接弹窗必须按数据库类型展示专属参数。 */
test("主页面连接表单区分数据库类型字段", () => {
  const source = mainSource();
  assert.match(source, /function readConnectionOptions/);
  for (const key of ["redisMode", "redisNodes", "redisSentinelName", "connectionString", "authSource", "cloudId", "apiKey"]) {
    assert.ok(source.includes(`"${key}"`), `缺少连接表单字段：${key}`);
  }
  for (const key of ["chTls", "mssqlAuth"]) {
    assert.ok(source.includes(`data-field="${key}"`), `缺少连接表单字段：${key}`);
  }
  assert.match(source, /conn-\$\{key\}/);
});

/** Redis 两种入口必须共享原生网格上下文，保存后不得回退到 SQL 分页。 */
test("Redis 编辑保存走原生网格回读", () => {
  const main = mainSource();
  const bridge = readFileSync(new URL("../web/src/panel-bridge.js", import.meta.url), "utf8");
  const grid = readFileSync(new URL("../daemon/src/services/grid.ts", import.meta.url), "utf8");
  assert.match(main, /function redisGridTargetFromCommand/);
  assert.match(main, /driverType: conn\.type/);
  assert.match(bridge, /String\(context\.driverType \|\| ""\)\.toLowerCase\(\) === "redis"/);
  assert.match(grid, /isRedisGridRequest/);
  assert.match(grid, /redisPage/);
});

/** 编辑器页签右键必须提供批量关闭操作，避免触发浏览器默认菜单。 */
test("编辑器页签右键提供批量关闭菜单", () => {
  const source = mainSource();
  assert.match(source, /target\.closest\("\.editor-tab"\)/);
  assert.match(source, /menuEntry\("close-other-editor-tabs", t\("关闭其他"\)/);
  assert.match(source, /menuEntry\("close-all-editor-tabs", t\("关闭全部"\)\)/);
  assert.match(source, /dom\.editorTabs\?\.addEventListener\("contextmenu", openContextMenu\)/);
  assert.match(source, /function closeOtherEditorTabs/);
  assert.match(source, /function closeAllEditorTabs/);
});

/** 没有自定义菜单的区域必须屏蔽浏览器原生右键菜单。 */
test("空白区域屏蔽原生右键菜单", () => {
  const source = mainSource();
  assert.match(source, /function wireNativeContextMenuGuard/);
  assert.match(source, /document\.addEventListener\("contextmenu"/);
  assert.match(source, /event\.defaultPrevented/);
  assert.match(source, /input, textarea, \[contenteditable="true"\], a\[href\]/);
  assert.match(source, /wireNativeContextMenuGuard\(\);/);
});

/** 连接恢复后必须清除上一次发送留下的未连接提示。 */
test("连接恢复后清除未连接提示", () => {
  const source = assistantSource();
  assert.match(source, /function connectionNotice\(\)/);
  assert.match(source, /return t\("请先连接数据库后再发送"\)/);
  assert.match(source, /if \(connected && els\.notice\.textContent === connectionNotice\(\)\)/);
  assert.match(source, /showNotice\(connectionNotice\(\)\)/);
});

/** AI 会话必须等到首次发送时才创建，避免持续产生空白会话。 */
test("AI 空会话延迟到首次发送时创建", () => {
  const source = assistantSource();
  assert.match(source, /function startDraftConversation\(\)/);
  assert.match(source, /writeStorage\(SESSION_KEY, ""\)/);
  assert.match(source, /if \(!state\.conversation\?\.id\) \{\s*await createConversation\(\)/);
  assert.match(source, /startDraftConversation\(\);\s*toggleHistory\(false\)/);
});

/** 沙箱宿主会拦截表单提交，发送按钮必须直接调用发送逻辑。 */
test("发送按钮直接触发发送，不依赖表单提交", () => {
  const html = sourceOf("web/index.html");
  const source = assistantSource();
  assert.match(html, /id="btnAssistantSend" type="button"/);
  assert.match(source, /function requestSend\(\)/);
  assert.match(source, /void sendMessage\(\)\.catch\(error => \{[\s\S]*?showNotice\(error\?\.message/);
  assert.match(source, /els\.send\.addEventListener\("click", event => \{[\s\S]*?requestSend\(\);/);
  assert.match(source, /els\.input\.addEventListener\("keydown", event => \{[\s\S]*?requestSend\(\);/);
});
