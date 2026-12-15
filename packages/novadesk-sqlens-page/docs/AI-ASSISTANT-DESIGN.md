# Sqlens AI 对话栏设计

## 结论

方案可行，且不改动 NovaDesk 核心。

Sqlens 以插件内声明的 agent 描述符接入 NovaDesk 模型网关，在 NovaDesk Agents 页面成为可配置的智能体；用户在该页面勾选允许接入 Sqlens 的模型后，网关按 agent key 限制可用模型，Sqlens 只读取到这部分模型。对话栏位于编辑器左侧，独立成栏，可折叠、可拖动；对话栏顶部提供历史会话列表，可切换已有会话，并自动恢复上次打开的会话；生成结果先预览，点击后插入编辑器；工具调用复用现有 MCP 执行链，轮次上限 100 次。

插件页面嵌在 NovaDesk 窗口内，没有地址栏，也不提供复制链接与对外分享。会话仅存本机，跨机器不恢复（已接受）。

## 一、Agent 接入

### 现状

NovaDesk 允许插件包在 `package.json` 的 `novadesk` 字段声明 `agent`，同时声明 `page` 与 `service`。已有先例 `novadesk-agent-trae`：`agent` 指向一个 ESM 模块，导出 `agent` 描述符与 `connect()`；`connect()` 接收 `{ gateway, models }`，返回包含 `baseURL`、`gatewayKey`、`models` 的连接配置。

网关按 agent key 限制模型：同一 `/v1/models` 接口，携带不同 agent 的 Authorization 返回不同模型集合。模型白名单由网关强制执行，前端只做展示适配。

### 目标

Sqlens 在 NovaDesk Agents 页面出现独立条目，可单独启用、选择模型；Sqlens 对话栏只展示该条目选中的模型。

### 实现

1. 根目录新增 `sqlens.agent.js`，导出：
   - `agent`：`id: 'sqlens'`、`name: 'Sqlens AI'`、`icon`（复用插件图标）、`dir: '~/.config/novadesk/sqlens-page'`、`config: '~/.config/novadesk/sqlens-page/agent.json'`、`format: 'json'`、`notice`（提示用户选择模型后重开对话栏）。
   - `connect({ gateway, models })`：校验 `gateway.v1` 与 `gateway.key`，返回 `{ version: 1, baseURL: gateway.v1, gatewayKey: gateway.key, models }`，模型字段裁剪为 `id`、`name`、`context`、`output`、`images`、`efforts`。
2. `package.json` 的 `novadesk` 字段增加 `"agent": "./sqlens.agent.js"`，与现有 `page` 并存；`files` 增加该文件，`build.mjs` 纳入产物校验。
3. `dir` 声明插件配置目录；daemon 启动时提前创建 `~/.config/novadesk/sqlens-page`，权限 0700，保证首次配置模型前目录已存在。
4. daemon 新增 `AssistantAgentService`：读取 `agent.json`，按文件 mtime 缓存，解析失败时返回未启用状态并打印日志。
5. 新增 `GET /assistant/config`，返回 `{ enabled, models, defaultModel, notice }`。**不返回 `gatewayKey`**，密钥只存在于进程内存。未启用或未选模型时返回 `enabled: false` 与提示文案 `notice`，不静默回退全量模型。
6. daemon 按 `agent.json` 的 mtime 重新读取配置；页面在窗口聚焦、切回标签页、30 秒轮询、展开模型下拉与发送前刷新 `/assistant/config`。NovaDesk Agents 页面调整模型授权后，对话栏自动更新，无需刷新页面或重启 daemon。

### 风险

- 单插件同时声明 `page` 与 `agent` 需要实现后实测。若 NovaDesk 只取其一，拆出极小伴随插件 `novadesk-sqlens-agent`，仅声明 `agent` 并依赖主插件，二者共用配置目录。
- agent 描述符在受限运行时执行，禁止在 `sqlens.agent.js` 中使用 Node API，文件读写全部放在 daemon。

## 二、会话恢复

### 目标

关闭页面或重启 NovaDesk 后，对话栏回到上次使用的会话；新建与切换会话不污染已有记录。

### 实现

1. 会话文件写入 `~/.config/novadesk/sqlens-page/conversations/<id>.json`，目录 0700，文件 0600。写入采用「临时文件 + `fs.rename`」原子替换，避免中断产生半截文件。
2. 会话内容包含：消息列表、模型 id、创建与更新时间、连接上下文（连接 id、名称、驱动类型、数据库、schema）。不保存数据库账号、密码与完整结果集。
3. 前端在 `localStorage` 的 `sqlens.assistant.session` 记录已落盘的当前会话 id；草稿状态不写入 id，切换或删除后同步更新。
4. 页面加载时若存在该 id，则 `GET /assistant/conversations/:id` 恢复；不存在或读取失败时进入本地草稿，不创建空会话文件。
5. 不新增 URL 参数，不改动现有 `t`、`theme`、`tokens`、`lang` 的解析逻辑。
6. 本机多个 NovaDesk 窗口共享同一份 `localStorage`，因此恢复的是同一个会话；这一行为与插件页只有单一入口一致。

### 清理

点击「新建会话」、删除当前会话或清空历史后，仅切换为本地草稿并清除当前会话记录；首次发送消息时才调用 `POST /assistant/conversations` 创建并落盘，避免持续产生空白会话。daemon 启动时清理早期版本遗留的默认空会话，仅删除标题为「新会话」且消息为空的记录；用户重命名过的空会话与已有消息的会话均保留。

## 三、历史会话列表

### 目标

在对话栏内切换已有会话，不离开当前页面。

### 实现

1. 对话栏顶部工具区放置「历史」按钮，点击在对话栏内展开列表层，再次点击或按 `Esc` 收起。
2. 列表项展示：标题、更新时间、消息条数、模型、连接名。标题取首条用户消息截断至 80 字，可由用户重命名。
3. 排序按 `updatedAt` 倒序，首屏取 50 条；滚动到底再按 50 条追加，避免一次读取全部文件。
4. 数据来源为 `GET /assistant/conversations`，只返回元信息，不返回消息体；打开具体会话时才读取 `GET /assistant/conversations/:id`。
5. 点击列表项：加载会话、回填消息与模型、更新 `localStorage` 中的当前会话 id、高亮当前项、收起列表。
6. 列表提供「新建会话」「重命名」「删除」「清空」四个操作。新建、删除当前会话或清空后均进入本地草稿，不立即生成空会话文件；删除其他会话不影响当前对话；清空需二次确认。
7. 列表为空时显示引导文案，提示直接输入问题即可开始。
8. 元信息读取采用目录扫描，按 `updatedAt` 排序后分页；不维护额外索引，避免索引与文件状态不一致。

### 边界

列表只反映本机会话文件，不跨机器同步，不参与 NovaDesk 其他 agent 的会话体系。

## 四、布局

### 目标

对话栏独立在编辑器左侧，可折叠、可拖动，不并入现有左栏页签。

### 实现

1. `web/index.html` 在编辑器区域外层增加 `.editor-row`，内部三列：`.assistant-pane`、`.assistant-resizer`、`.editor-pane`。
2. `web/style.css` 增加网格定义，对话栏默认宽度 320px，最小 260px，最大 560px；拖动条宽 4px，悬停高亮。
3. 折叠状态与宽度写入 `localStorage`，键名 `sqlens.assistant.width` 与 `sqlens.assistant.collapsed`。左侧栏顶部按钮组末尾提供 AI 对话图标，点击展开，再次点击折叠；折叠后对话栏宽度为 0，编辑器铺满工作区。
4. 对话栏、标题行与输入区背景统一取 `var(--card)`，与编辑器保持一致；编辑器整行底部绘制分隔线，对话栏下方不再缺线。
5. 结果控制台保持整行宽度，不随对话栏缩放；窄屏（宽度小于 1100px）自动折叠对话栏，顶部图标可临时展开。
6. MCP 配置与 AI 活动图标位于结果栏标题行右侧，置于清空按钮左侧；现有左栏结构、页签与查询流程不变。

## 五、对话与结果生成

### 对话能力

多轮对话、流式输出、停止生成、新建会话、切换模型。输入框、模型选择与发送按钮共用一个外框，聚焦时整框高亮；模型选择位于输入区左下角，以胶囊选择器呈现；发送与停止共用一个按钮，生成中显示「停止」。未连接数据库时发送按钮为灰色禁用态，Enter 发送同样拦截。发送时自动附带当前连接上下文：驱动类型、数据库、schema、当前语句或选区；不预塞整库结构，由模型按需调用工具。

### 输出约束

按当前连接类型约束生成格式，并在系统提示中明确：

| 驱动类型 | 生成格式 |
| --- | --- |
| MySQL / PostgreSQL / SQLite / MSSQL / ClickHouse | SQL，标准分号结尾 |
| Redis | `redis-cli` 命令，每行一条 |
| Elasticsearch | Kibana Console，首行 `METHOD /path`，空行后接 JSON |
| MongoDB | `mongosh` 语法 |

### 结果落地

1. 消息中的代码块渲染为代码卡片，按钮为「插入」「运行」「复制」；复制按钮带图标。
2. 点击「插入」后写入编辑器：存在选区时替换选区，否则插入光标处。`web/src/editor.js` 增加 `replaceSelection(text)`，内部复用现有 `insert()`，保留原有撤销栈。
3. 默认不自动插入，不自动执行。
4. 当前无可用编辑器页签时，「插入」自动新建页签并写入，不丢失生成结果。

## 六、工具调用

### 复用范围

复用 `daemon/src/tools.ts` 的 `toolDefinitions()` 与 `executeTool()`，不另建工具通道，保证与 MCP 行为一致。

### 白名单

基础工具始终允许：

`list_connections`、`list_databases`、`list_schemas`、`list_tables`、`search_schema`、`describe_table`、`table_stats`、`explain_query`、`run_query`。

`write_query` 是否向模型声明由当前 MCP 设置动态决定，不另设 AI 专属权限：

- `readOnly: true`：不声明 `write_query`。模型仍可生成写语句或 DDL 供用户预览，但不能通过工具执行。
- `readOnly: false` 且 `allowWrite: true`：允许 INSERT/UPDATE/DELETE；UPDATE/DELETE 仍必须带 WHERE。
- `readOnly: false` 且 `allowDdl: true`：允许 CREATE/ALTER 等 DDL，不要求同时开启 `allowWrite`。
- 开启写语句或 DDL 任一项时，向模型声明 `write_query`；两项均关闭时不声明。
- `DROP`、`TRUNCATE` 等危险语句始终拒绝，沿用 `SecurityGuard` 的统一校验。

### 约束

1. 工具轮次上限 100 次。达到上限后停止调用，提示「已达到工具调用上限」，并输出当前结论。工具标签超过两行时自动折叠，可展开查看全部。
2. `run_query` 仅用于结果验证；`write_query` 与 MCP 共用 `daemon/src/services/settings.ts` 的 `readOnly`、`allowWrite`、`allowDdl`、`maxRows`、`timeoutMs`，以及 `mcpAllowedConnections`、`mcpBlockedTables`。`readOnly` 优先，`allowWrite` 与 `allowDdl` 分别控制数据写入和结构变更。命中限制时返回 blocked，由模型改写语句，不绕过。
3. 回填模型的结果截断为列名、前 20 行与总行数；完整结果写入 AI 活动。
4. 每次工具调用记录 `AiActivityService`，`client` 标记为 `Sqlens AI`，包含工具名、连接、SQL、行数、耗时、成功状态与拦截原因。
5. 关键节点打印日志：对话开始、模型选择、工具调用、轮次计数、上游中断、错误。
6. 客户端断开时中止上游网关请求与后续工具调用。

## 七、接口与文件改动

### daemon

新增服务：

- `daemon/src/services/assistantAgent.ts`：读取 agent 配置与模型列表。
- `daemon/src/services/conversations.ts`：会话读写、原子落盘、权限控制。
- `daemon/src/services/assistant.ts`：系统提示、上下文拼装、网关流式调用、工具循环与轮次控制。

新增路由：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/assistant/config` | 返回启用状态、模型列表、默认模型 |
| POST | `/assistant/conversations` | 新建会话 |
| GET | `/assistant/conversations` | 列出会话元信息，支持分页 |
| GET | `/assistant/conversations/:id` | 读取单个会话 |
| PUT | `/assistant/conversations/:id` | 更新标题、模型与连接元信息 |
| DELETE | `/assistant/conversations/:id` | 删除会话 |
| POST | `/assistant/chat` | SSE 对话流 |

`GET /assistant/conversations` 返回 `{ total, items }`，其中 `items` 只包含会话元信息。SSE 事件统一为 `data: {"type":"delta"|"tool"|"notice"|"done"|"error", ...}`；`tool` 事件携带工具名、参数摘要与状态，供前端展示进度。

### 页面

- `web/index.html`：对话栏与拖动条结构。
- `web/style.css`：三列布局、折叠态、窄屏适配。
- `web/src/assistant.js`：新增，负责会话状态、历史列表、流式渲染、工具进度与插入动作。
- `web/src/main.js`：初始化对话栏、绑定当前连接上下文、响应插入。
- `web/src/editor.js`：增加 `replaceSelection`。
- `web/src/api.js`：无需改动，沿用现有页面令牌与 SSE 读取逻辑。

### 宿主

- `lib/host.mjs`：无需改动。

## 八、验收标准

1. NovaDesk Agents 页面出现 Sqlens 条目，勾选模型后 `GET /assistant/config` 只返回所选模型；未勾选时返回 `enabled: false` 与引导文案。
2. 新建会话后重新加载页面，恢复消息、模型与连接上下文；会话文件权限为 0600。
3. 历史列表按更新时间倒序展示，点击可切换会话；重命名、删除与清空立即生效；列表为空时显示引导文案。
4. MySQL、Redis、Elasticsearch、MongoDB 四类连接分别生成对应格式，代码块「插入」落位正确，选区替换与光标插入均可用。
5. 工具调用出现在 AI 活动，`client` 为 `Sqlens AI`；被 `mcpAllowedConnections` 或 `mcpBlockedTables` 拦截时显示 blocked。
6. 单次对话工具轮次不超过 100；达到上限后正常结束并给出提示。
7. 对话栏背景与编辑器一致；折叠、拖动、宽度记忆在刷新后保持；折叠后编辑器铺满工作区；左侧栏顶部图标状态同步；窄屏自动折叠；结果控制台布局不变。
8. 现有查询、MCP、设置与页签功能回归通过，`npm run build` 与 `npm test` 通过。

## 九、风险与边界

- 单插件同时声明 `page` 与 `agent` 尚未实测，回退方案为拆出伴随插件。
- 页面无地址栏，会话恢复依赖本机 `localStorage` 与本地会话文件，不提供跨窗口独立会话。
- 模型可能生成写语句或 DDL；是否可通过 `write_query` 执行完全跟随 MCP 的三个权限开关，AI 不额外放宽或收紧。
- 会话仅存本机，跨机器不恢复；不提供复制链接与对外分享。
- 插件页面嵌在 NovaDesk 窗口内，没有地址栏；不提供复制链接、分享路由或页面令牌透传。
- 模型与网关异常时需给出可读错误，不静默降级为全量模型或本地规则生成。

## 十、实施顺序

1. agent 描述符与 `AssistantAgentService`，打通 `/assistant/config`。
2. 会话存储与本机恢复。
3. 流式对话代理与模型选择。
4. 工具调用与轮次控制，接入 AI 活动。
5. 对话栏 UI、折叠拖动与插入动作。
6. 历史会话列表、重命名、删除与清空。
7. 构建、测试与手工验收。
