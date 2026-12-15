# Sqlens 后续实施计划

## 结论

当前基线为 `01a4d0d`，工作区干净。测试仪表盘已清空，`.gitignore` 已补充 `.playwright-cli/`，图表、仪表盘、ER 图与令牌失效修复均已验收。

后续工作按优先级排序：

1. P0 建表迁移到 React 页签。组件与 daemon 接口已就绪，只缺桥接层执行分支与页面入口切换。
2. P1 日志详情页签。改动集中在桥接层，可复用现有 `/logs` 数据。
3. P2 SQLite 图表数值识别。影响面小，但决定 SQLite 能否出图。
4. P3 MCP 配置页签（已完成）。只读状态与客户端配置复制已落地，不含注册智能体助手。
5. P4 AI 活动页签。依赖 MCP 事件流，排在 MCP 之后。

建议先完成 P0 与 P1，二者都在现有桥接层内闭环，可在一次构建内验收。P4 涉及运行时能力补齐，单独立项。

## P0 建表迁移到 React 页签

### 现状

- 组件 `webview-ui/src/panels/CreateTable/CreateTable.tsx` 已完整实现，挂载后发送 `ready`、`getDriverType`、`getTableList`，执行时发送 `executeCreateTable`，携带 `{ sql, tableName, schemaName }`。
- 桥接层 `web/src/panel-bridge.js` 已处理 `getDriverType`（约 1178 行）与 `getTableList`（约 1187 行），未处理 `executeCreateTable`。
- daemon 已有 `POST /connections/:id/tables/create`（`daemon/src/server.ts` 约 364 行），入参为 `{ table, schema, comment, columns }`，由 `tableAdmin.createTable` 生成并执行 DDL。
- 旧页面仍通过 `openCreateTable()`（`web/src/main.js` 约 2328 行）走弹窗与 `/tables/create` 接口，入口为 `data-action="create-table"`（约 604 行，事件在约 4965 行）。

### 目标

点击 Schema 区“新建表”后建立 `createTable` 页签，表单、索引、外键与 SQL 预览全部由 React 组件承担；建表成功后刷新 Schema 并激活页签，失败时保留页签并提示错误。旧弹窗保留为回退入口，直到新页签通过验收。

### 改动点

1. `web/src/panel-bridge.js`
   - 新增 `showCreateTable(payload)`，按 `create-table-${connectionId}-${schema}` 生成实例 id，写入 `kind: "createTable"`、`connectionId`、`schemaName`、`driverType`，随后 `emit` 带 `tabKind: "createTable"` 的建立消息并调用 `showResults("createTable")`。
   - 在 `ready` 分支增加 `kind === "createTable"` 的重放逻辑，保证页签重挂载后重新下发驱动类型与表列表。
   - 新增 `executeCreateTable(message)`：先调用 `/connections/:id/execute` 执行组件生成的 SQL（该接口经 `queries.runMultiple` 支持多语句 DDL），成功后调用 `notifySchemaChanged(connectionId, schemaName)`、发送成功提示，并按需 `emit` 关闭页签或保留当前页签；失败时 `emit` `error` 消息并保留表单内容。
   - 在消息分发中增加 `case "executeCreateTable"`。
   - 在 `window.__SQLENS_PANEL__` 与模块导出中暴露 `showCreateTable`。
2. `web/src/main.js`
   - 新增 `openCreateTableTab()`：校验连接、必要时自动连接、检查 `supportsRelationalTableAdmin`，然后设置 `state.query.useReact = true`、`state.query.reactKind = "createTable"`，调用 `showReactCreateTable` 并切换结果区。
   - `shouldUseReactResult()` 的 `reactKind` 白名单加入 `createTable`。
   - `data-action="create-table"` 改为调用新函数；旧 `openCreateTable()` 保留，供回退使用。
   - `sqlens:show-results` 事件的白名单同步加入 `createTable`。
3. `webview-ui/src/panels/CreateTable/CreateTable.tsx`
   - 监听 `error` 消息，在表单内展示失败原因。
   - 监听建表成功消息，展示“已创建”状态并允许继续建下一张表。
4. `README.md`
   - 更新“已知限制”，删除“`createTable` 仍使用旧页面弹窗”一条。

### 验收标准

- MySQL、PostgreSQL、SQLite 各建一张含主键、默认值、注释与索引的表，daemon 日志出现对应 DDL，Schema 树在 2 秒内出现新表。
- 重复点击“新建表”只激活同一连接与 schema 下的已有页签。
- 表名重复、类型非法、连接断开三类错误均停留在表单页签并给出可读提示。
- 关闭页签后再次打开，表单为初始状态。

### 风险

- 组件生成的 SQL 与 `tableAdmin.createTable` 生成的 SQL 可能存在差异，例如 MySQL 字符集与注释语法。执行路径统一走 `/execute` 可避免双份生成逻辑，但需要按驱动逐一比对生成结果。
- PostgreSQL 的 `COMMENT ON` 与索引语句为多语句，依赖 `runMultiple` 的顺序执行语义；SQLite 不支持 `COMMENT ON`，组件已按驱动分支处理，验收时需确认。

## P1 日志详情页签

### 现状

- 组件 `webview-ui/src/panels/LogDetail/LogDetailView.tsx` 监听 `logDetailData`，字段为 `{ time, type, message, executionTime, details }`。
- daemon `/logs` 返回 `{ logs: logger.getLogs().slice(0, 200) }`，`LogEntry` 为 `{ timestamp, type, message, details, executionTime }`（`daemon/src/core/utils/Logger.ts`）。
- 旧页面 `renderLogs()`（`web/src/main.js` 约 4131 行）在行内直接展开 `details`，长 SQL 会撑开日志列表。

### 目标

日志行支持点击打开详情页签，长 SQL 与错误堆栈在独立页签内查看与复制；同一日志重复点击只刷新同一页签。

### 改动点

1. `web/src/panel-bridge.js`
   - 新增 `showLogDetail(payload)`，使用固定实例 id `log-detail`，写入 `kind: "logDetail"` 与转换后的数据，`emit` 时带 `tabKind: "logDetail"`、`tabTitle`、`remount: true`。
   - 时间字段由 `timestamp` 转换为组件期望的 `time`，缺失时使用当前时间。
2. `web/src/main.js`
   - `renderLogs()` 为每条日志增加 `data-action="log-detail"` 与索引属性，点击时从 `state.logs` 取原始条目并调用桥接方法。
   - 结果区切换逻辑与 `sqlens:show-results` 白名单加入 `logDetail`。
3. `web/style.css`
   - 日志行增加可点击态与键盘焦点样式。

### 验收标准

- 点击普通日志、SQL 日志与错误日志，页签标题与内容正确，`executionTime` 仅在存在时展示。
- 连续点击不同日志，页签内容刷新且不堆叠新页签。
- 复制按钮输出格式为 `[时间] [类型] 消息`，附带耗时与详情。

### 风险

- 日志为内存数据，daemon 重启后历史日志不可回查；页签内只保证展示点击时的快照。

## P2 SQLite 图表数值识别

### 现状

- `daemon/src/core/drivers/SQLiteDriver.ts` 约 148 行把所有列固定为 `type: 'TEXT'`、`normalizedType: String`。
- `webview-ui/src/utils/chartSuggest.ts` 的 `isNumericColumn()` 只依据 `normalizedType` 与类型名正则判断，SQLite 结果无法被识别为度量列，`suggestChart()` 返回 `null`。

### 目标

保持驱动行为不变，在图表建议逻辑中按样本值兜底推断数值列，使 SQLite 查询结果可以直接出图。

### 改动点

1. `webview-ui/src/utils/chartSuggest.ts`
   - 新增 `looksNumeric(rows, columnIndex)`：跳过空值，样本非空行中可解析为有限数字的比例达到 80% 即判定为数值列。
   - `suggestChart()` 在 `numericColumnNames()` 为空时按样本推断度量列与维度列。
   - `ChartView` 的度量列下拉同步使用推断结果，避免建议出图后下拉为空。
2. `tests/chartSuggest.test.mjs`
   - 覆盖纯数值、数值字符串、混合列、全空列与单行样本。
   - 使用现有 `tests/helpers/ts-import.mjs` 导入 TS 模块，与 `erDiagram.test.mjs` 保持一致。

### 验收标准

- SQLite 执行 `select 1 as id, 'a' as name union all select 2, 'b'` 后可一键生成柱状图。
- MySQL、PostgreSQL 等已有类型信息的连接，图表建议结果不变。
- `npm test` 新增用例全部通过。

### 风险

- 以字符串存储的编号类字段（如订单号）可能被误判为度量列。80% 阈值与“跳过空值”只能降低概率，无法完全消除；可在后续版本增加列名黑名单（`id`、`code`、`no` 等）作为二次约束。

## P3 MCP 配置页签（已完成）

### 实现结果

- `daemon/src/services/mcpStatus.ts` 聚合运行状态、端点、脱敏令牌、写权限、行数上限、连接与表限制、工具清单。
- `daemon/src/server.ts` 提供 `GET /mcp/status` 与 `GET /mcp/config`；后者仅在用户显式复制配置时返回完整令牌。
- `web/src/panel-bridge.js` 处理 `mcpGetStatus`、`mcpCopyConfig` 等消息，并以固定实例 id `mcp-server` 打开页签。
- 页面保留运行状态、端点与令牌展示、复制配置、写权限说明；移除注册智能体助手、AI 活动、启停与自动批准。
- 插件启动后由 `lib/mcpServer.mjs` 在 `127.0.0.1:37421` 提供共享 MCP 端点，`lib/mcpRegistry.mjs` 自动把端点与令牌写入 novadesk Library 的 `sqlens` 条目，并与 `sqlens-vscode` 通过 `/health` 指纹互认保持整机单例。

### 验收标准

- 页签展示的工具数量与 `toolDefinitions()` 一致。
- 修改 `settings.json` 中的 `readOnly`、`maxRows`、`mcpAllowedConnections` 后刷新页面，页签同步更新。
- 页面不出现注册智能体助手入口，复制配置可得到完整端点与 bearer 令牌。
- `library.json` 中 `sqlens` 条目为 `http` 传输，指向 `http://127.0.0.1:37421/mcp`；两个产品同时运行时只存在一个监听进程，持有者退出后另一方在 5 秒内接管。

### 风险

- 若后续要求页面内真实启停 MCP，需要 novadesk 宿主提供生命周期接口；当前架构下 daemon 无权管理宿主进程，应在立项前与宿主侧确认。
- MCP 端点由插件进程持有，页面关闭后仍保持监听；这与页面服务的按需启动策略不同，用于保证 `library.json` 中的端点始终可用。

## P4 AI 活动页签

### 现状

- 组件 `webview-ui/src/panels/AiActivity/AiActivityView.tsx` 期望 `aiActivityData`（`entries`、`pending`），发送 `ready`、`aiActivityResult`、`openAiResultTab`、`clearAiActivity`。
- daemon 没有活动记录服务，源扩展通过 `postAiActivityData`（约 1001 行）与 `pushAiActivitySilently`（约 1166 行）在工具调用前后推送。

### 目标

记录 MCP 工具调用与页面内 AI 相关操作，形成可回看的活动列表；点击条目可打开对应结果页签。

### 改动点

1. `daemon/src/services/aiActivity.ts`
   - 内存环形缓冲，保留最近 200 条，字段为 `{ id, time, tool, connectionId, sql, status, durationMs, error }`。
2. `daemon/src/tools.ts`
   - 在工具执行入口记录开始与结束事件，失败时写入 `error`。
3. `daemon/src/server.ts`
   - 新增 `GET /ai-activity` 与 `DELETE /ai-activity`，并提供 SSE 推送。
4. `web/src/panel-bridge.js`
   - 处理 `ready`、`aiActivityResult`、`openAiResultTab`、`clearAiActivity`，新增 `showAiActivity()`。
5. `tests/aiActivity.test.mjs`
   - 覆盖成功、失败、并发与环形缓冲淘汰。

### 验收标准

- 调用任一 MCP 工具后，页签在 1 秒内出现记录，状态与耗时正确。
- 点击记录可打开对应 SQL 或结果页签。
- 清空后列表为空，daemon 重启后历史清空。

### 风险

- 活动数据仅存在内存，重启即丢失；如需持久化，应复用仪表盘的落盘方式并单独评估写入频率。

## 统一验收

每项任务完成后执行：

```bash
node build.mjs
npm run build:webview
npm test
npx tsc --noEmit
```

浏览器验收仅使用 Thorium：`/Applications/Thorium.app/Contents/MacOS/Thorium`。开发服务为 `npm run dev`，默认地址 `http://127.0.0.1:3488`。

构建产物 `web/app.js`、`daemon/dist/server.mjs`、`web/react-dist/` 不手工修改；`web/index.html` 中的 `gutterLeft` 必须原样保留。

## 排期建议

| 阶段 | 内容 | 预估 |
| --- | --- | --- |
| 第一周 | P0 建表页签、P1 日志详情 | 3 至 4 人日 |
| 第二周 | P2 SQLite 图表、P3 MCP 只读状态 | 2 至 3 人日 |
| 待定 | P4 AI 活动，依赖 MCP 生命周期确认 | 3 人日 |

