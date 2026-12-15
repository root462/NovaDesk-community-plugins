# NovaDesk 插件开发指南（开发者参考）

> 从 `maki-agent` 插件的实际开发过程中提炼。涵盖 novadesk 插件的 API、各类型插件的写法、约定、文件布局、发布流程，以及编写 agent 类型插件时对接外部 CLI agent 的通用模式。

参考来源：novadesk 官方文档 `https://usenovadesk.ai/docs/plugins`，社区仓库 `novadesk-community/plugins`（本地克隆：`/Users/poorjack/CodeRepos/novadesk-plugins`），以及 maki 源码（`/Users/poorjack/CodeRepos/maki`）。

---

## 1. 插件模型总览

NovaDesk 插件建立在 **OpenCode 的插件 API**之上，并扩展了 `novadesk` 专属的对象和钩子。

- 插件是 **npm 包**，TypeScript/JavaScript（ESM，`.mjs`/`.js`/`.ts`）。
- 所有插件运行在**同一个 Bun 进程**里；`console.log` 被重定向到 stderr 并记录。
- 插件**没有** `activate`/`deactivate` 生命周期钩子。添加、移除、更新或切换插件会**重启宿主进程**。`config` 钩子在宿主 `init` 时运行，其他所有调用都等它。
- **没有命令/快捷键/slash 命令的注册 API**，**没有查看会话历史的插件 API**，**没有通用的"注册 skill"的插件 API**。这些要通过各自的类型（agent 的 `library`、page 的 bridge）间接实现。
- 核心原则：**每个模块导出的函数都会被当作插件调用**，另外任何导出的 `{ server }` 对象也是。**不要导出辅助函数**——需要时包成 `export const _internal = { … }`。

### 模块入口解析顺序
novadesk 按 OpenCode 的顺序找服务端入口：
1. `exports["./server"]`
2. `main`
3. `exports["."]`（或字符串形式的 `exports`）
4. 否则 `index.ts/tsx/js/mjs/cjs`
5. 单个文件路径则直接加载该文件

### 插件函数签名
```js
async (input, options) => hooks
```
- **`input`**：`{ client, project, directory, worktree, serverUrl, $, experimental_workspace }`，外加 novadesk 的 `input.novadesk.*`。
- **`options`**：`plugins.json` 里该入口的 `options`，否则 `undefined`。
- **返回的 `hooks`**：OpenCode 钩子，实际用到的只有 `config`、`auth`、`provider`、`"chat.headers"`、`tool`；`event`/`chat.params` **不会**被调用。

### `input` 里可用的对象
- `client.auth.set` / `.remove`、`client.auth.lock({ path: { id } }, fn)`
- `client.app.log`、`client.tui.showToast`、`client.config.get`
- 其他 `client.*`：返回 `{ data: undefined }`
- `directory`、`worktree`：novadesk 的配置目录，用来放文件
- `project`：`{ id: "novadesk", worktree }`
- `$`：Bun 的 shell
- `serverUrl`：占位符，背后没有真实的 OpenCode 服务器
- **novadesk 专属**：`input.novadesk.option`、`.options`、`.load`、`.tag`、`input.novadesk.account(provider)`、`novadesk.cardActions`

### 宿主协议（插件如何与 novadesk 核心通信）
宿主向插件 stdin 写 `{id, method, params}`，每行一条 JSON；插件回 `{id, result}` 或 `{id, error: {message}}`。

**方法**：`init`（加载插件、跑 `config` 钩子，其他调用都等它）、`providers`、`prompt`/`validate`、`authorize`/`callback`/`apiKey`、`load`、`fetch`（流式：`head`→`chunk`(base64)→`result:null`，用 `{method:"abort"}` 取消）、`usage`/`check`、`import`/`take`/`signOut`/`reload`。

**宿主事件**（宿主→插件）：`log`、`toast`、`auth`、`signIn`。

---

## 2. `package.json` 清单

```json
{
  "name": "@novadesk-community/<kind-prefix>-<name>",
  "version": "0.1.0",
  "description": "...",
  "type": "module",
  "main": "./index.mjs",
  "files": ["...", "README.md", "LICENSE"],
  "keywords": ["novadesk", "..."],
  "license": "MIT",
  "repository": { "type": "git", "url": "git+https://github.com/novadesk-community/plugins.git", "directory": "packages/<name>" },
  "novadesk": {
    "agent": "./x.agent.js",        // 能力指针，见下
    "page": { ... },
    "options": { ... }              // 建议的默认选项
  }
}
```

**`novadesk` 对象字段**（OpenCode 会忽略，仅 novadesk 用）：
- 能力指针：`novadesk.hooks`、`novadesk.middleware`、`novadesk.gateway`、`novadesk.agent`、`novadesk.page`、`novadesk.panels`、`novadesk.actions`
- 元信息：`novadesk.icon`、`novadesk.name`、`novadesk.summary`、`novadesk.maxConcurrency`(1–1000)、`novadesk.privacyModels`
- `novadesk.options`：建议的默认选项

**命名约定**：npm scope `@novadesk-community/`，类型前缀：
- `opencode-<name>-auth`（provider/认证/订阅）
- `middleware-<name>`、`tools-<name>`、`page-<name>`、`gateway-<name>`、`agent-<name>`

---

## 3. 四种 OpenCode 钩子

### `config` —— 声明 provider + 默认模型
```js
config: async (cfg) => {
  cfg.provider ??= {}
  cfg.provider["acme"] ??= {
    name: "Acme",
    npm: "@ai-sdk/anthropic",   // AI SDK 包
    api: "https://…",            // base URL
    models: {
      "acme-large": { id, name, limit: { context, output }, reasoning, tool_call, modalities, cost, variants }
    }
  }
}
```
- 用 `??=` 保留用户已有配置。
- **API 映射由 `npm` 决定**：`@ai-sdk/anthropic`→`/messages`；`@ai-sdk/openai`/`azure`→`/responses`；`@ai-sdk/google`→`/models/<id>:streamGenerateContent?alt=sse`；`@ai-sdk/github-copilot`→`/responses` 或 `/chat/completions`；其他→`/chat/completions`。
- **base URL 顺序**：loader `baseURL` → 模型 `provider.api` → provider `api` → AI SDK 默认。
- **novadesk 专属模型字段**：`free: true`（只有这个标志让模型免费）、`rate`/`rateWas`（倍数计费）、`tag`（≤16 字符纯文本，如 `"1M context"`、`"vision"`）、`serviceTiers`（如 `["priority","ultrafast"]`）。

### `auth` —— 订阅/登录
```js
auth: {
  provider,                        // provider id
  methods: {
    type: "api", label, placeholder
    // 或 { type: "oauth", label, async authorize(inputs) { ... } }
  },
  async loader(getAuth, provider) { return { baseURL, apiKey, headers, fetch } },
  refresh?, refreshLead?,          // refreshLead 默认 5*60*1000
  checkin?, action?, icon?, maxConcurrency?
}
```
- `authorize()` 返回 `{ type: "success", key, metadata? }` 或 `{ type: "failed", error? }`。
- **订阅/频道的机制**：就是 `auth` 钩子（一个 provider = 一个订阅账号），配合 `ctx.event.subscribe({ types })` 异步迭代器监听 `credential.switched` / `credential.updated` 事件。文档没有独立的"订阅注册 API"。

### `"chat.headers"` —— 按请求加头
```js
"chat.headers": async (input, output) => {
  if (input.model.providerID === "acme") output.headers["x-acme-session"] = input.sessionID
}
```
- `input.sessionID` 是 novadesk 的会话 id，跨轮次稳定。

### `tool` —— MCP 工具
插件暴露的 `tool` 钩子会被组装成 novadesk 的 MCP 服务器，地址 `/mcp/novadesk/tools`，工具名变成 `<plugin>_<tool>`。约束：55 秒限制，用 `ctx.abort` 取消。

---

## 4. novadesk 专属能力

### 网关钩子（`"novadesk": { "hooks": "./hooks.js" }`）
模块导出命名异步钩子：
- `onRequest(body, ctx)` —— 每个 agent 请求一次，在 JS 网关中间件之前。`ctx` 含 `protocol`、`model`、`stream`、`path`、`agent`、`caller`、`key`（只含 id/name，不含密钥）、`session`、`cwd`、`query`、`options`、`signal`。
- `onResponse(reply, ctx)`、`onSignIn(event, ctx)`。
- 超时默认每钩 1 秒，`gatewayTimeoutMs` 接受 100–30000。

### 中间件（`"novadesk": { "middleware": "./mw.js" }` 或 `*.middleware.js`）
导出 `onRequest`、`onAccount`、`onProvider`、`onEvent`、`onResponse`，以及 `export const events = [...]`。运行在 **moejs**（单文件、不 import 外部依赖）。`ctx.state` 是每请求的，`ctx.options` 是插件选项。

### 路由策略与用量行（`"novadesk": { "gateway": "./gw.js" }` 或 `*.gateway.js`）
- `strategies[name]` → 路由名 `<plugin>/<name>`，签名 `(pool, seats, options)` 或带 `order` 的对象。5 秒超时。
- `onUsage(row, options)` —— 每个请求结束后拿到用量行（provider、account、key、model、tokens、ms、ttftMs、status、cost），**绝不**含请求体/提示词/错误文本。

### 运行时模型元数据
- `input.novadesk.load(provider, loads)` —— `loads` 是 模型 id→百分比(0–100)或 `null`。每次调用算 5 分钟，之后变未知。可加 `{ account }` 按账户。防御性访问：`input.novadesk?.load?.(...)`。
- `input.novadesk.tag(provider, tags)` —— 模型 id→标签串（清洗后 ≤16 字符）。

---

## 5. UI：Page（页面）

```json
"novadesk": {
  "page": {
    "title": "Usage glance",
    "titles": { "zh": "用量速览", "zh-TW": "…", "ja": "…", "de": "…" },
    "file": "page/index.html",
    "icon": "page/icon.svg",
    "service": { "port": 3498, "option": "servicePort" },
    "replaces": "usage"            // 可选，替换内置页：library/sessions/routing/usage
  },
  "permissions": ["usage:summary"],
  "options": { "servicePort": 3498 }
}
```

- 页面是 `page/` 目录下的 HTML/CSS/JS，运行在**沙箱 iframe** 里。
- novadesk 会为每个页面附带一个桥接脚本：`<script src="_novadesk/bridge.js"></script>`。

**页面侧 `novadesk` 桥接 API**：
- `await novadesk.ready` —— 窗口响应后 resolve（主题已绘制）。
- `novadesk.theme`、`novadesk.onTheme(fn)` —— `{ dark, lang, tokens }`。
- `novadesk.read(name, params)` —— **需要权限**的读取（必须在 `novadesk.permissions` 声明）。只有两个 key：`usage:summary`（`period`: `today|7d|30d`）和 `providers:list`。**不提供密钥、账户、登录或请求体。**
- `novadesk.options.get()` / `.set(o)` —— 插件自己的选项，`set` 每秒最多一次。
- `novadesk.openPlugin(name)` —— 打开某 npm 包的安装面板（不安装）。老版本没有，用 `typeof` 特性检测。
- `novadesk.onAction(({ id, provider }) => …)` —— 菜单动作处理。

**带 host part 的页面**（本地服务模式，推荐用于需要跑进程/读文件的页面）：
页面运行在 `connect-src 'none'` 的沙箱里，**不能 fetch/XHR/WebSocket**，唯一的网络动作是**导航自身**。典型模式（见 `kimi-desktop`、`maki-agent`）：
1. `page/index.html` 是一个极简 boot 壳，加载 `page/boot.js`。
2. `boot.js` 从 `window.novadesk.options.get()` 读端口，从 `window.novadesk.service`（novadesk web 提供的代理 URL）或 `http://127.0.0.1:<port>` 取服务地址，带上 `theme`、`lang`、`uiOrigin`，然后 `location.replace(service.href)` 导航过去。
3. `index.mjs`（host part，OpenCode v1 形式 `export default { id, server }`）启动一个 `127.0.0.1` 上的本地服务。
4. 服务既返回完整 app（`app.html`/`app.js`），又提供 `/api/*` JSON。服务校验 `Origin`/`?uiOrigin`，再把它放进响应的 `Connect-CSP` 头（`connect-src 'self' <origin>`），因为不透明 iframe 不能用 `connect-src 'self'`。
5. 服务里用 `node:http` 的 `createServer`，**不要用 `fetch`**（Node 的 fetch 会加 `Sec-Fetch-Mode`，被 novadesk 当作浏览器请求而拒绝；需要 loopback 请求时用 `node:http` 的 `request`）。

### Panels（面板）
```json
"novadesk": { "panels": [
  { "slot": "provider", "file": "ui/notes.html", "title": "Notes" },
  { "slot": "usage", "file": "ui/spend.html", "title": "Top models today" }
] }
```
可用 slot：`agents`、`usage`、`settings`、`provider`。

### Menu actions
```json
"novadesk": { "actions": [
  { "id": "check", "menu": "provider", "title": "Check balance", "titles": { "zh": "查余额" } }
] }
```
`menu` 是 `"provider"` 或 `"agent"`。在页面里用 `novadesk.onAction` 处理。

---

## 6. UI：Agent 插件（对接外部 agent）

这是"让 novadesk 支持某个 CLI agent"的核心模式，也是 `maki-agent` 的实现方式。

```json
"novadesk": { "agent": "./x.agent.js", "icon": "..." }
```

`x.agent.js` 导出：

### `agent` 对象（完整字段）
| 字段 | 说明 |
| --- | --- |
| `id` | 小写字母、数字、`.`、`_`、`-`；与 novadesk 内置 id 冲突会被拒绝（插件只新增，不替换） |
| `name` | 显示名 |
| `icon` | 图标名 / `https://` URL / `data:` URL |
| `bin` | `PATH` 上的命令，标记安装 |
| `dir` | 该 agent 的目录，标记安装 |
| `config` | novadesk 编辑的文件；支持 `~`/`$VAR` 展开；不存在则创建 |
| `format` | `json` / `yaml` / `toml` / `env` |
| `model` | 文件里的**点号路径**，指定模型写在哪；若 agent 自己选模型则省略 |
| `startup` | 当模型在另一个文件里时，替代 `model`；自带 `config`/`format`/`model`/`keys` |
| `prefix` | 写在 novadesk 模型 id 前面的前缀（如 `novadesk/`、`openai/`）；id 本身是 `<provider>/<model>` |
| `launch` | `{ env: { ... {key}/{url}/{v1} 占位 }, model: 标志名, args: { "--flag": "{config}" }, plain: [...] }` |
| `base` | 当 `config` 通过 `launch.args` 传递时，agent 自己的设置文件 |
| `merge` | json `config` 时，`connect` 把 novadesk 的成员**合并**进去的键路径（保留用户自己的） |
| `effort` | `true` 给 agent 提供 Effort 字段 |
| `wsl` | `true` 在 WSL 发行版中列出 |
| `aliases` | `novadesk <name>` 接受的其他名字 |
| `library` | `{ instructions, mcp, mcpFormat, skills }`——见下 |
| `notice` | 模型变更后说的话 |
| `ua` | 用量统计用的 User-Agent 词 |

### `library` 对象（把 novadesk 的 Library 接到该 agent 上）
| 字段 | 说明 |
| --- | --- |
| `instructions` | 该 agent 读指令的文件路径（如 `~/.agent/AGENTS.md`、`init.lua`） |
| `mcp` | 该 agent 的 MCP 配置文件路径 |
| `mcpFormat` | MCP 配置格式：`claude` / `opencode` / `kimi` / `freehand` / `maki` |
| `skills` | **一个 `SKILL.md` 文件夹的目录**（如 `~/.agent/skills`） |

### `connect(input)`（可为 async）
返回要**连同模型一起写**的其他键（按键路径）。输入：`gateway`（`{ url, v1, key }`）、`model`、`models`、`decisionModels`、`agent`（`{ id, config }`）。
- 没有 `connect` 的插件只写模型；novadesk 的模型变化时会再次调用 `connect`。
- **密钥处理**：网关 key 通常**不写进文件**，而是通过 `launch.env` 用环境变量传入（如 `NOVADESK_API_KEY: "{key}"`），provider 的 `api_key_env` 指向该变量。

### `own({ config, base, model })`（可选）
返回 `{ value, model, direct }` 列表；`value` 作为模型写入，`direct` 是它去往的供应商。

### 对接外部 CLI agent 的通用套路（以 maki-agent 为例）
外部 CLI agent 往往有自己独立的配置体系（如 maki 用 `providers.toml` + 状态文件），**novadesk 的 `config` 只写一个桥接 JSON**，真正的翻译由插件 host part 完成：
1. agent descriptor 的 `config` 指向一个 novadesk 编辑的 **bridge JSON**（`~/.config/<agent>/novadesk-agent.json`），`model` 指向 JSON 里的 `"model"` 键，`connect` 返回的键路径写到 JSON 里。
2. host part（`index.mjs`）启动时（或每次同步时）读 bridge JSON，**翻译成该 agent 自己的文件**——写模型到它的状态文件，写 provider 到它的配置文件，**保留用户已有的其他配置**。
3. `bin`/`dir`/`launch` 让 novadesk 能启动该 agent 并把网关 key/模型传进去。
4. 页面通过本地服务调用该 agent 的 CLI（`agent session list/export`、`agent models`）并读它的文件来展示会话和用量。

---

## 7. Skill

- **skill 不是通过 package.json 注册的**，而是 `SKILL.md` 文件，放在 `skills/<name>/SKILL.md`，送到 novadesk 的 Library › Market › Skills，可用 `npx skills add novadesk-community/plugins --skill <name>` 安装。
- frontmatter 是**严格 YAML**，必须有 `name` 和 `description`（`description` 长度 > 20，测试见 `scripts/skills.test.mjs`）。
- 一个插件包也可以附带一个 `SKILL.md`（在 `files` 里列出）。
- agent 插件通过 `library.skills` 指向 skill 目录，**没有**通用的"注册 skill"插件 API。

---

## 8. 文件布局约定

社区仓库参考布局，每个插件一个 `packages/<name>/` 目录：

- **Provider/auth**：`package.json`（`@novadesk-community/opencode-<name>-auth`、`"type":"module"`、`"main":"./index.mjs"`）+ `index.mjs`（导出一个异步插件函数，带 `auth`/`config`/`provider`/`checkin` 钩子）+ `README.md`。
- **Middleware**：`"novadesk": {"middleware":"./<name>.middleware.js","options":{…}}`（无 `main`）+ `<name>.middleware.js` + `cases.json`。
- **Routing**：`"novadesk": {"gateway":"./<name>.gateway.js"}` + `<name>.gateway.js` + `strategies.json`。
- **Tools**：`@novadesk-community/tools-<name>`、`"main":"./index.mjs"`、返回 `tool` 钩子。
- **Pages**：`@novadesk-community/page-<name>`、无 `main`、`"novadesk":{"page":{…},"permissions":[…],"options":{…}}`；页面文件在 `page/`。可选 host part 用 `main` + `export default {id, server}`。
- **Gateway hooks**：`@novadesk-community/gateway-<name>`、`"novadesk":{"hooks":"./<name>.hooks.mjs"}`。
- **Agents**：`@novadesk-community/agent-<name>`、`"novadesk":{"agent":"./<name>.agent.js"}`。

文件命名约定：页面在 `page/`，面板在 `ui/`，钩子文件为 `*.middleware.js`、`*.gateway.js`、`*.agent.js`、`*.hooks.mjs`。

**一个包可以组合多种能力**（如 `agent` + `page`，见 `kimi-desktop`、`maki-agent`），只要在 `novadesk` 里同时声明 `agent` 和 `page`。

---

## 9. 测试与检查

**两个测试运行器**（都在仓库根）：
- **Bun test**：根目录 `bun test` 跑所有 `*.test.mjs`。用 `import { test, expect } from "bun:test"`。
- **Node 内置测试**：部分包用 `node --test`，如 `import { test } from "node:test"` + `import assert from "node:assert/strict"`。
- **Vitest**：仅 `agent-console` 用（有自己的 npm 依赖，在 `bunfig.toml` 里被排除）。

**仓库级形状检查**：`bun scripts/check.mjs`（由 `scripts/check.test.mjs` 验证）。它跳过 middleware/gateway/agent/hooks 包（它们没有 OpenCode 插件，由各自的测试检查），加载 tools/auth 包的 `main`/`index.mjs` 检查返回的钩子形状。还校验 `registry.json`（通过 `registry.mjs`）和端口声明（`portProblems`、`undeclaredPortProblems`）。

**关键端口规则**（`scripts/registry.mjs`）：
- 包监听的端口必须在 `package.json` 声明：`novadesk.page.service.port`、`novadesk.page.service.option` 对应的 `novadesk.options` 键，或任何**以 `port` 结尾**的顶层 option。
- 代码里作为常量设置的端口（`DEFAULT_PORT`、`SETTINGS_PORT`、`NAME = 3488` 等）必须被声明，否则 `undeclaredPortProblems` 报错。
- **两个包声明同一个端口会冲突**（`portProblems`）。**添加新插件前先检查端口是否被占用**（如 `maki-agent` 发现 3496 已被 `page-harnessweight` 占用，改用 3498）。

**手动试**：`NOVADESK=/path/to/novadesk scripts/try.sh <name>` 在沙箱 HOME（`.sandbox/<name>`）里运行，不碰真实的 novadesk/登录。

**没有 bun 也能开发**：插件源码用纯 ESM，`node --test` 能跑大部分逻辑测试；本地服务可用 `node:http` 直接起，`fetch` 或 `node:http` 都能测。

---

## 10. 注册与发布

### `registry.json`（市场列表）
`{"version": 1, "plugins": [...]}`。novadesk 每隔几小时拉取。**加插件就是开 PR 加一条 entry。**

**允许字段**（精确列表）：`package, name, icon, providers, community, replaces, kind, summary`。
- `package`：匹配 npm `pkgName` 模式，≤214 字符，唯一。
- `name`：显示名。
- `kind`：`middleware, hooks, agent, tools, page` 之一（provider-auth entry 没有 `kind`）。
- `community`：布尔。
- `icon`：`https://` URL 或 `data:image/` URI。
- `providers`：非空的 provider id 列表。
- `summary`：必须 `{"en": ..., "zh": ...}`。
- 整个文件上限 1 MB（novadesk 的拉取限制）。

entry 示例（agent）：
```json
{
  "package": "@novadesk-community/agent-maki",
  "name": "Maki",
  "kind": "agent",
  "community": true,
  "summary": { "en": "...", "zh": "..." }
}
```

### 发布
- **dist 分支**（`scripts/dist.mjs`）：每个版本 `npm pack --ignore-scripts` 成 `tgz/<file>` 加 `index.json`（记录每个 tarball 的 sha512）。novadesk 0.1.1243+ 在 npm 没有该版本时从 dist 安装。"新插件审完即可合并，不等 npm。"
- **npm**（`scripts/publish.sh`）：遍历 `packages/*/`，跳过已发布的版本，`npm publish --access public`（CI 用 OIDC trusted publishing）。包的首个版本不能用 trusted publishing（需 owner 2FA + `npm trust github <pkg> --file publish.yml --repo novadesk-community/plugins --allow-publish`），在此之前由 dist 提供。

### 安装来源
- 文件夹：`novadesk plugin add ./packages/<name>`
- npm：`novadesk plugin add <package>[@version]`
- Git：`github:owner/repo[#ref]`、`git+https://…`、`owner/repo`
- 单文件：文件路径
- 链接：`novadesk://plugin?name=<package-name>`

### 状态（在 `~/.config/novadesk`）
`plugins.json`（`{"plugins":[{"spec","off"?,"options"?}],"config"?}`）、`plugins/`（已安装的插件文件）、`plugin-auth.json`（登录，权限 600）、`plugin-providers.json`（provider/模型缓存）。

---

## 11. 常用命令

- `novadesk plugin`、`novadesk plugin login`、`novadesk provider test`、`novadesk quota`
- `bun test`、`bun scripts/check.mjs [<name>]`
- 改代码后重载：终端里一条 `novadesk` 命令会原样加载文件夹；应用里在 Plugins 里开关插件。

---

## 12. 关键约定速查

1. **每个导出都是插件**——辅助函数用 `_internal` 包起来。
2. **`??=` 保留用户配置**，不要覆盖用户已有的 provider/设置。
3. **密钥不进文件**——用 `launch.env` 传环境变量，provider 用 `api_key_env` 指向它。
4. **页面沙箱不能 fetch**——用本地服务模式（boot 壳导航到 `127.0.0.1` 服务），服务用 `node:http` 起。
5. **声明所有监听端口**——用 `novadesk.page.service` 或以 `port` 结尾的 option，且**不与其他包冲突**。
6. **zero 运行时依赖**——Bun/Node 的 `fetch`、`crypto`、`fs` 通常够用；`node:http`/`child_process` 用于本地服务和调 CLI。
7. **对接外部 agent**：novadesk 只写一个 bridge JSON，host part 翻译成该 agent 的配置文件，保留用户已有配置。
8. **无生命周期钩子**——改插件即重启宿主，不要装信号处理器、不要终止共享进程。
9. **`registry.json` 加 entry** 才能出现在市场，`summary` 必须中英双语。
