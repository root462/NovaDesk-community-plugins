# Sqlens 页面对齐：完成情况与后续计划

## 结论

图表与仪表盘已对齐完成，可在页面内正常使用：

1. 数据网格可打开图表页签，支持柱状图、折线图与饼图，维度与数值可切换，可导出 PNG；重复点击只刷新同一页签。
2. 图表与查询结果均可加入仪表盘；仪表盘按卡片逐条取数，单卡片失败不影响其他卡片，支持刷新与移除，配置落盘到 `~/.config/novadesk/sqlens-page/dashboards.json`。
3. 编辑器头部新增“仪表盘”入口，仪表盘使用固定页签，重复打开只激活已有页签。
4. Schema 操作区新增“ER 图”入口，关系型连接可按当前数据库或 schema 生成实体关系图，展示主键、外键与表间连线，支持复制图片与导出 PNG；重复打开只刷新同一页签。
5. 令牌失效问题已修复并回归验证：失效后停止日志轮询、状态灯置错并常驻提示，不再周期性 `401`。

完整构建、`npm run build:webview`、`npm test`（97 项）与 `npx tsc --noEmit` 均通过。

## 故障根因与修复

### 根因

- 页面令牌由 `lib/host.mjs` 生成并写入 `~/.config/novadesk/sqlens-page/page-token`。
- 宿主重启或令牌文件被重建后，旧页面内存中的令牌失效。
- 旧逻辑对 `/api/logs` 做固定 3 秒重连，收到 `401` 后继续重试。控制台曾连续出现 147 条 `/api/logs 401`，页面没有可见提示。
- 由于日志流持续失败，状态灯与结果区无法更新，用户感知为“任务跑挂了”。

### 修复内容

- `web/src/api.js`
  - 新增 `UnauthorizedError`，区分“令牌失效”和普通网络错误。
  - 新增 `onUnauthorized(handler)`，在 `api()` 与 `stream()` 收到 `401` 时通知页面外壳。
  - `401` 直接抛出不可重试错误，避免调用方继续轮询。
- `web/src/main.js`
  - 新增 `sessionExpired` 状态与 `handleSessionExpired()`。
  - 失效后停止日志轮询、中断日志流、状态灯置为 `err`，显示常驻提示“页面令牌已失效，请从 novadesk 侧栏重新打开 Sqlens”。
  - `setStatus()` 在会话失效后忽略后续写入，避免启动回调覆盖错误状态。
  - `loadHistory()` 遇 `UnauthorizedError` 时重新抛出，不再回退本地历史掩盖问题。
  - `boot()` 在关键异步步骤后检查 `sessionExpired` 并提前返回。
- `web/style.css`
  - 新增 `.toast.sticky { pointer-events: auto; }`，常驻提示可交互。

### 已验证

- 失效令牌页面：状态显示“会话已失效”，状态灯为 `err`，仅一条常驻提示；控制台只出现一次 `/api/history 401`，12 秒内没有 `/api/logs` 周期重试。
- 有效令牌页面：SQLite 连接执行 `SELECT id, username FROM lgw_users LIMIT 5;` 成功，结果面板显示 1 行 `id=1`、`username=root`。
- `npm test`：82 项全部通过，耗时约 3.29 秒。
- 构建通过：`daemon/dist/server.mjs` 358.4 KB，`web/app.js` 1.2 MB。

## 当前对齐状态

### 已对齐

`webview-ui/src` 与 `sqlens-vscode/webview-ui/src` 的面板文件基本一致，差异主要是 `ready` 时序：当前实现先订阅 `onMessage`，再发送 `ready`，可以避免首次挂载丢失回放消息。

已核对的面板：

- `PanelHost`
- `DataGrid`
- `StructureView`
- `CreateTable`
- `SchemaPanel`
- `McpServer`
- `ConnectionForm`
- `QueryPlan`
- `ExecutionResult`
- `QuickView`
- `Chart`
- `Dashboard`
- `ERDiagram`
- `LogDetail`
- `AiActivity`
- `useVsCode`

已实测：

- 真实 `dataGrid` 查询与竖向视图切换。
- `queryPlan`、`structureView`、`execResult`。

### 页签支持与入口

`webview-ui/src/components/PanelHost.tsx` 已支持以下 `tabKind`：

`dataGrid | structureView | createTable | erDiagram | quickView | queryPlan | logDetail | aiActivity | mcp | chart | dashboard | execResult`

`web/src/panel-bridge.js` 主动产生的消息包括：

- `dataGrid`
- `execResult`
- `queryPlan`
- `structureView`
- `chart`
- `dashboard`
- `erDiagram`

其余页签的情况：

| 页签 | React 组件 | 桥接层生产者 | 页面入口 | 结论 |
| --- | --- | --- | --- | --- |
| `createTable` | 已有 | 无 | 旧页面已有建表弹窗，左栏 `data-action="create-table"` 已接入 | 需要决定是否迁移到 React 页签 |
| `erDiagram` | 已有 | `erDiagramData` | 左栏 Schema 操作区 `data-action="er-diagram"` | 已完成 |
| `quickView` | 已有 | 无 | DataGrid 内部已有 Quick View 侧栏 | 独立页签暂非必要 |
| `chart` | 已有 | `chartData` / `chartState` / `saveImage` | DataGrid `visualizeResult` | 已完成 |
| `dashboard` | 已有 | `dashboardData` | 头部 `btnDashboard` 与 `addToDashboard` | 已完成 |
| `mcp` | 已有 | `mcpStatus` | 左栏 MCP 配置入口 | 已完成 |
| `logDetail` | 已有 | 无 | 源扩展由日志详情触发 | 需确认本期范围 |
| `aiActivity` | 已有 | 无 | 源扩展由 AI 活动触发 | 需确认本期范围 |

## 实现细节：图表与仪表盘

### 图表

React 侧 `ChartView` 已实现：

- 接收 `chartData` 后调用 `suggestChart()`。
- 配置变化时发送 `{ type: 'chartState', data: { config } }`。
- 点击“添加到仪表盘”时发送 `{ type: 'addToDashboard' }`。
- 支持柱状图、折线图、饼图，以及维度与数值切换。

源扩展行为：

- 每个数据网格页签对应一个图表页签：`chart-${gridInstanceId}`。
- 标题为 `Chart · ${tableName}` 或 `Chart`。
- 图表页签收到 `ready` 后，宿主回发：

```js
{
  type: 'chartData',
  instanceId: chartId,
  tabKind: 'chart',
  tabTitle: title,
  data: { columns, rows, tableName, querySql },
}
```

- 重复点击“可视化”时刷新同一个图表页签，不堆叠新页签。

当前 `panel-bridge.js` 的 `visualizeResult`、`chartState`、`addToDashboard` 与 `ready` 图表重放均已实现，验收通过。

### 仪表盘

React 侧 `DashboardView` 已实现：

- 发送 `ready`。
- 发送 `dashboardRefresh`。
- 发送 `dashboardRemoveWidget`，携带 `widgetId`。
- 期望接收：

```js
{
  type: 'dashboardData',
  instanceId,
  tabKind: 'dashboard',
  tabTitle: 'Dashboard',
  data: {
    dashboard: Dashboard | null,
    results: Record<widgetId, {
      columns: ColumnHeader[],
      rows: unknown[][],
      error?: string,
    }>,
  },
}
```

源扩展行为：

- 有多个仪表盘时用 QuickPick 选择，或新建仪表盘。
- 添加 widget 时写入：

```ts
{
  title: tableName || (chartConfig ? 'Chart' : 'Query'),
  connectionId,
  sql,
  kind: chartConfig ? chartConfig.kind : 'table',
  x: chartConfig?.x,
  y: chartConfig?.y,
}
```

- 刷新时逐个执行 widget 的 SQL，失败则写入 `error`。
- 仪表盘存储为 `dashboards.json`，只保存查询和展示配置，不保存数据。

当前 daemon 已提供 `/dashboards` 系列接口，桥接层已完成仪表盘选择、追加、刷新与移除。

## 实现细节：ER 图

### daemon 扫描服务

新增 `daemon/src/services/erDiagram.ts`，提供 `ERDiagramService.load(connectionId, schema?)`：

- 支持 `mysql`、`mariadb`、`postgresql`、`sqlite` 与 `mssql`；其他驱动返回“不支持 ER 图，请选择关系型数据库连接”。
- PostgreSQL 与 SQL Server 未指定范围时逐 schema 扫描，指定时只扫描目标 schema；MySQL/MariaDB 使用当前数据库，SQLite 使用 `main`。
- 每张表读取列与外键，列标记 `isPrimaryKey` 与 `foreignKey`，外键保留本地列、目标表与目标列。
- 单表读取失败时整体失败，错误信息带 `schema.table` 前缀；开始、完成与失败均记录日志。

### 接口与桥接

daemon 新增接口：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/connections/:id/er-diagram?schema=` | 返回 `{ tables, driverType, schema }` |

桥接层 `web/src/panel-bridge.js` 新增 `showErDiagram` 与 `loadErDiagram`：

- 页签实例 id 为 `er-diagram-${connectionId}-${schema || "all"}`，同一连接与范围重复打开只刷新已有页签。
- 面板发送 `ready` 后按连接与范围请求接口，成功回发 `erDiagramData`，失败回发 `error`，文案为“加载 ER 图失败：…”。
- `saveImage` 统一请求 `/export/results`，由 daemon 写入下载目录，导出文件名为 `er-diagram.png`。

页面入口位于左栏 Schema 操作区，按钮为 `data-action="er-diagram"`。MySQL/MariaDB 取当前数据库，PostgreSQL/SQL Server 仅在恰好展开一个 schema 时限定范围，其余情况扫描连接整体。

### 验收结果

- 本机 MySQL `mall` 库渲染 26 张表，页签标题“ER 图 · mall”，表框、列与主键标记正常。
- 临时库 `er_diagram_test` 含 `users`、`orders`、`items` 三张表与两条外键，ER 图渲染 3 张表、2 条连线，连线方向正确。
- 重复点击 ER 图按钮，页签数量保持 3 个，当前页签仍为 3 张表与 2 条连线。
- 点击“导出 PNG”由 daemon 写入 `er-diagram.png`，页面提示真实路径。
- SQLite `llm-gateway.db` 渲染 9 张表；该库未声明外键，因此没有连线。
- `node --test tests/erDiagram.test.mjs` 6 项通过；`npm test` 97 项通过；`npx tsc --noEmit` 与构建均通过。

## 已实施的五个阶段

### 阶段一：daemon 仪表盘持久化

新增 `daemon/src/services/dashboard.ts`，参考 `sqlens-vscode/src/core/analytics/DashboardStore.ts`。

数据结构：

```ts
interface DashboardWidget {
  id: string;
  title: string;
  connectionId: string;
  sql: string;
  kind: 'table' | 'bar' | 'line' | 'pie';
  x?: string;
  y?: string[];
}

interface Dashboard {
  id: string;
  name: string;
  widgets: DashboardWidget[];
}
```

存储要求：

- 文件路径：`~/.config/novadesk/sqlens-page/dashboards.json`。
- 兼容 `SQLENS_PAGE_CONFIG` 测试覆盖。
- 内容为 `{ version: 1, dashboards: [...] }`。
- 临时文件写入后 `rename`，权限 `0600`。
- 文件损坏或缺失时返回空列表，不阻断页面启动。

在 `daemon/src/server.ts` 增加接口：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/dashboards` | 列出仪表盘 |
| `POST` | `/dashboards` | 新建仪表盘，body 为 `{ name }` |
| `POST` | `/dashboards/:id/widgets` | 添加 widget |
| `DELETE` | `/dashboards/:id/widgets/:widgetId` | 删除 widget |

验收：

- 新建仪表盘后文件立即落盘。
- 重复添加 widget 不覆盖已有内容。
- 删除 widget 后刷新页面仍然生效。
- 单元测试覆盖创建、追加、删除、损坏文件回退。

### 阶段二：桥接层补齐图表

修改 `web/src/panel-bridge.js`：

1. `visualizeResult`
   - 从实例上下文读取 `columns`、`rows`、`tableName`、`querySql`、`connectionId`。
   - 没有结果时提示“当前结果没有可可视化的数据”。
   - 生成固定实例 id `chart-${instanceId}`。
   - 保存图表元数据，供添加到仪表盘使用。
   - 发送带 `tabKind: 'chart'` 与 `tabTitle` 的消息，必要时带 `remount: true`。
2. `chartState`
   - 按图表实例保存 `config`。
   - 不广播给其他面板。
3. `ready`
   - 图表实例重新挂载时回放 `chartData`，数据取自已保存的上下文。
4. 关闭页签
   - 删除图表实例上下文与配置，避免内存泄漏。

验收：

- 数据网格点击“可视化”打开图表页签。
- 再次点击只刷新同一页签。
- 切换图表类型、维度、数值后图表立即更新。
- 关闭图表页签后重新打开，仍能拿到最新结果。

### 阶段三：桥接层补齐仪表盘

修改 `web/src/panel-bridge.js`：

1. `addToDashboard`
   - 解析来源页签：数据网格取 `querySql` 与 `connectionId`，图表取图表元数据与 `chartState`。
   - 没有 SQL 或连接时提示“当前页签没有可添加的查询”。
   - 读取 `/dashboards`。
   - 弹出轻量选择层：已有仪表盘列表 + “新建仪表盘”。
   - 新建时输入名称，调用 `POST /dashboards`。
   - 调用 `POST /dashboards/:id/widgets`。
   - 成功后提示“已添加到仪表盘”。
2. `dashboardRefresh`
   - 读取仪表盘列表，确定当前仪表盘。
   - 逐个调用 `/query` 执行 widget SQL，限制返回行数。
   - 单个 widget 失败只写 `error`，不阻断其他卡片。
   - 回发 `dashboardData`。
3. `dashboardRemoveWidget`
   - 调用删除接口，然后重新刷新。
4. `ready`
   - 仪表盘实例重新挂载时重新执行 `dashboardRefresh`。

交互要求：

- 中文文案，避免使用 `window.prompt` 承担复杂交互。
- 弹层可用现有 `modal` 样式，但不要复用会关闭整个页面的逻辑。
- 仪表盘固定实例 id 使用 `dashboard`，重复打开只激活已有页签。

验收：

- 图表页签可添加到仪表盘。
- 数据网格页签可添加为表格卡片。
- 仪表盘展示表格与图表卡片。
- 刷新按钮重新执行全部 widget。
- 删除卡片后立即消失，刷新页面后仍保持删除状态。
- 单个连接断开时仅该卡片显示错误，其他卡片正常。

### 阶段四：入口与文档

1. 编辑器头部新增“仪表盘”按钮（id 为 `btnDashboard`），点击后打开固定 `dashboard` 页签。
2. `createTable` 保留旧页面弹窗，React 页签迁移列为后续可选项。
3. `quickView`、`logDetail`、`aiActivity` 记录为后续能力，不阻塞当前范围。
4. `README.md` 已补充图表与仪表盘能力、`dashboards.json` 数据位置与令牌失效行为，并移除“暂未实现结果图表、仪表盘”的说明。

### 阶段五：ER 图

1. 新增 `ERDiagramService` 与 `GET /connections/:id/er-diagram` 接口。
2. 桥接层补齐页签创建、`ready` 重放、数据回发与错误处理。
3. Schema 操作区新增“ER 图”入口，按连接类型确定扫描范围。
4. 新增 `tests/erDiagram.test.mjs`，覆盖多 schema、指定 schema、MySQL 单库、空库、非关系型拒绝与单表失败。
5. `README.md` 与本文档同步 ER 图能力、限制与验收结果。
6. 补齐 `--vscode-editorGroupHeader-tabsBackground` 映射，并让导出画布从 `.console-react` 读取主题变量，表头与导出图均与页面浅色主题一致。实测本机 MySQL `mall` 库渲染 26 张表，表头背景为 `rgb(249, 249, 251)`、文字为 `rgb(28, 28, 33)`，对比度正常；导出的 `er-diagram.png` 使用同一浅色配色，表名与列名清晰可读。

## 实现细节：MCP 自动注册与跨产品单例

### 目标

插件启动后自动把 MCP 服务写入 novadesk Library，并与 `sqlens-vscode` 保持整机单例：两个产品共用 `127.0.0.1:37421` 与共享令牌，任一时刻只有一个进程真正监听。

### 共享约定

- 端口固定为 `37421`，可用 `SQLENS_MCP_PORT` 覆盖；令牌存放在 `~/.config/sqlens/mcp-token`，权限 `0600`，可用 `SQLENS_MCP_TOKEN_FILE` 覆盖。
- `/health` 返回 `{ ok, server: "sqlens-mcp", token, port, owner, tools }`，其中 `token` 为共享令牌的 SHA-256 前 16 位指纹，不含原始令牌。
- `/mcp` 仅接受 `POST` 并要求 `Authorization: Bearer <共享令牌>`，按无状态 Streamable HTTP 处理 `initialize`、`notifications/*`、`ping`、`tools/list`、`tools/call` 与批量请求。

### 单例与接管

- 启动时先扫描配置端口起 10 个端口，命中同令牌的 `sqlens-mcp` 即接管端点，不再重复监听。
- 端口被陌生服务占用时不顺延端口，只按 2 秒间隔重试，避免整机出现第二个 MCP 服务；这一点与旧扩展的端口顺延策略不同，属于刻意收敛。
- 接管方每 5 秒探测被接管端点，对方退出后重新绑定端口，`library.json` 中的端点无需变更。
- 关闭流程新增 `starting`、`closing` 两个 Promise：`start()` 在每次 `await` 后复查 `stopped`，`listen()` 回调若已进入关闭流程立即 `close()`，`close()` 等待进行中的启动结束后再释放监听，可重复调用且不会遗留端口。

### Library 注册

- `lib/mcpRegistry.mjs` 读取 `~/.config/novadesk/library.json`，更新或新增 `name` 为 `sqlens` 的条目，写入 `transport: "http"`、`url` 与 `headers.Authorization`，保留其他字段与助手列表。
- 同步 `applied[agent].mcp`，保证已启用的助手能拿到该条目；内容无变化时不重写文件，写入使用同目录临时文件加 `rename` 的原子方式，权限 `0600`。
- 注册时清理 `novadesk-sqlens`、`sqlens-novadesk` 两个历史条目，避免同名工具重复下发。
- `lib/host.mjs` 的 `publishMcp(info)` 在首次监听成功或接管成功后触发注册；MCP 服务独立于页面端口启动，页面被接管时仍由本实例维护端点。

### 验证结果

- `tests/mcpServer.test.mjs` 覆盖健康检查、令牌与方法校验、JSON-RPC 协议、同令牌接管、持有者退出后接管、异令牌不接管。
- `tests/mcpRegistry.test.mjs` 覆盖新增、更新、历史条目清理、内容不变不重写。
- `tests/mcpStatus.test.mjs` 校验 daemon 端点默认值为 `37421`。
- `npm test` 共 112 项全部通过；`node build.mjs`、`npm run build:webview`、`npx tsc --noEmit` 无错误。
- 实测同时启动两个开发实例时，后启动者日志输出「MCP 端口 37421 已有同令牌服务，直接复用」；终止持有者后，`/health` 在 5 秒内恢复，`tools/list` 返回 11 个工具。
- 测试全程使用临时 `SQLENS_LIBRARY_FILE`，真实 `~/.config/novadesk/library.json` 无差异。

## 验收与命令

每次修改源码后执行：

```bash
node build.mjs
npm run build:webview
npm test
npx tsc --noEmit
```

构建产物说明：

- `web/app.js`、`daemon/dist/server.mjs`、`web/react-dist/` 为构建产物，不手改。
- `web/index.html` 中 `#gutter` 占位符 `gutterLeft` 必须原样保留。

浏览器验收：

- 仅使用 Thorium：`/Applications/Thorium.app/Contents/MacOS/Thorium`。
- 不使用 Chrome、Chromium 或 Playwright 自带浏览器。
- 开发服务：`npm run dev`，默认地址 `http://127.0.0.1:3488`。
- 失效令牌页可用于回归：`http://127.0.0.1:3488/app/#t=deadbeefdeadbeefdeadbeefdeadbeef`。

## 约束

- 仅使用 `apply_patch` 修改源码。
- 不提交 git，不创建分支。
- 保留原有注释；每个方法写方法注释；关键位置打印日志。
- 不可删除的 DOM id：
  `btnCancel btnRun consoleBody consoleMeta cursorPos editorDialect editorHost editorTarget globalDot globalStatus legacyConsole limitSelect modal modalScrim railConnections railFilter railMeta railSaved railSchema railStack reactResultsRoot tabHistory tabLogs tabResult toasts`
- 桥接层另用 `btnSaveQuery`。
- 不安装 LibreOffice。
- 文档与界面文案使用书面语，结论先行，篇幅克制。

## 后续可选项

以下能力不影响当前验收，按需要单独立项：

1. 建表迁移：`createTable` 页签组件已就绪，当前仍使用旧页面弹窗。
2. `logDetail`、`aiActivity` 页签：源扩展由运行时事件触发，需先确定页面内的触发场景。
3. SQLite 图表：驱动将所有列映射为 `TEXT`，`chartSuggest` 无法识别数值列；如需 SQLite 出图，可在建议逻辑中按样本值推断，驱动行为保持不变。

具体改动点、验收标准与排期见 `docs/ROADMAP.md`。

新会话启动提示：

> 继续 `novadesk-sqlens-page` 仓库的后续工作。先读 `docs/ALIGNMENT-HANDOFF.md` 和 `README.md`；令牌失效、图表、仪表盘与 ER 图均已完成并验收，不要重复排查。修改源码后运行 `node build.mjs`、`npm run build:webview`、`npm test`、`npx tsc --noEmit`，并用 Thorium 实测。不要提交 git，不要创建分支，不要使用 Thorium 以外的浏览器。

## 关键文件索引

- `web/src/panel-bridge.js`：React 面板与旧页面外壳的桥接层，负责结果、图表与仪表盘消息。
- `web/src/api.js`：页面 API 客户端与令牌失效处理。
- `web/src/main.js`：页面启动、查询、历史、日志与状态管理。
- `daemon/src/server.ts`：daemon 路由入口。
- `daemon/src/services/`：连接、查询、结构、历史等服务。
- `daemon/src/services/erDiagram.ts`：ER 图扫描、schema 范围与外键映射。
- `tests/erDiagram.test.mjs`：ER 图扫描与错误处理测试。
- `webview-ui/src/components/PanelHost.tsx`：页签宿主与消息分发。
- `webview-ui/src/panels/Chart/ChartView.tsx`：图表协议与交互。
- `webview-ui/src/panels/Dashboard/DashboardView.tsx`：仪表盘协议与交互。
- `sqlens-vscode/src/extension.ts`：源扩展的图表、仪表盘与页签行为参考。
- `sqlens-vscode/src/core/analytics/DashboardStore.ts`：仪表盘存储参考实现。
