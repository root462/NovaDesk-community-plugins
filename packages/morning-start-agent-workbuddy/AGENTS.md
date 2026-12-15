# AGENTS.md

给在这个仓库里改代码的 agent（和未来的我）看的。用户文档在 [README.md](README.md)。

## 这是什么

一个 novadesk **Agent 插件**：在 novadesk 的 Agents 页加一行 **WorkBuddy (NovaDesk)**，把这台机器上 novadesk 能提供的模型目录写进 WorkBuddy 的 `~/.workbuddy/models.json`，WorkBuddy 直接请求 novadesk 网关。

不是供应商插件，不做登录，也没有本地代理端口。

## 数据流（改代码前先记住这张图）

```
novadesk 的 Agent 插件机制
  workbuddy.agent.js  connect({ gateway, models, decisionModels })
        │                返回 { version, baseURL, gatewayKey, models:[{id,name,efforts,context,output,images}] }
        ▼
  ~/.workbuddy/novadesk-local.json        ← novadesk 写、novadesk 还原（开关关掉就没了）
        │
  index.mjs (Bun 宿主，每 5 秒)         ← novadesk 的插件宿主里跑，可以用 Node API
        │   src/entry.mjs  目录 → WorkBuddy 条目
        │   src/plan.mjs   合并 + 台账（纯函数，所有规则都在这里）
        ▼
  ~/.workbuddy/models.json              ← WorkBuddy 的文件，只改自己写过的条目
  ~/.workbuddy/novadesk-local-managed.json  ← 台账：我写了哪些 id、指纹是多少
  ~/.workbuddy/novadesk-local-status.json   ← 上次同步做了什么
```

## 铁律

1. **只改自己写过的条目。** 判断依据只有台账：没有台账记录的 id（novadesk 自带 WorkBuddy 行写的、用户手写的）一律跳过，即使 id 一样。`src/plan.mjs` 的 `skipped` 就是这件事。
2. **`workbuddy.agent.js` 跑在 moejs 里**：不能有 `fetch`、`setTimeout`、`process`、`Buffer`，只能 import 包内文件。要 Node 能力就放 `index.mjs` / `src/`。
3. **不覆盖读不懂的文件。** `models.json` 解析失败只报 `models_unreadable`。写文件一律「先读、重建、tmp + rename」，并在内容没变时不写。
4. **不打印密钥。** 连接文件里有 `gatewayKey`（就是 WorkBuddy 里的 `apiKey`）。日志、状态、测试失败信息里都不要整条打出来。
5. **不碰 novadesk 自带的 `workbuddy` 行。** 插件 id 是 `workbuddy-local`，两行写同一个文件靠第 1 条共存。
6. 描述符里**不要**加 `model` 键：这一行是开关，没有模型选择器，`connect()` 才会拿到全部 `models`。

## 关于 WorkBuddy 的事实（2026-11 在 5.11.3 上核对过，改字段前重新核对）

来源：`C:\APP\agent\WorkBuddy\resources\app.asar`（`node .tools/asar-scan.cjs` 那种做法已经不在了，用 `fs.readFileSync(asar,'latin1')` + `indexOf` 现扫）。

- 模型文件是 `~/.workbuddy/models.json`，是**一个条目数组**（`DesktopModelsRepo.readModelsFile` 也容忍 `{"models": [...]}`，那只是兼容读）。条目必须有 `id`。本插件**只写裸数组**；读到外壳时把里面的条目接着用，写回时变成数组。
- 校验规则 `isValidLocalCustomModel`：`name/vendor/url/apiKey` 字符串；`maxInputTokens/maxOutputTokens/temperature` 数字；`supportsToolCall/supportsImages/supportsReasoning/onlyReasoning/useCustomProtocol` 布尔；`reasoning` 对象。**不认识的字段不会被拒**，但别指望它被用上。
- 请求地址：`resolveChatCompletionsUrl` → `useCustomProtocol ? url : normalize(url)`，`normalize` 保证以 `/chat/completions` 结尾。所以 `url: "<网关>/v1"` + `useCustomProtocol: false` 就是对的。
- `apiKey` 对 loopback 地址不是必需的（`isLoopbackModelEndpoint`），但仍然写 novadesk 的 key，用量才记到这个 agent 名下。
- 模型条目里没有「支持工具」的信息，`supportsToolCall: true` 是默认判断。

## novadesk 带来的两个既有事实

- novadesk 0.1.4987 起**自带**一行 WorkBuddy（id `workbuddy`，配置同一个 `models.json`，写 `vendor: "novadesk"`、`url: <v1>/chat/completions`、`contextWindow`）。所以本插件是「同一件事的另一套条目格式 + 独立台账」，README 写了怎么二选一。
- 开关这一行在 CLI 上是 `novadesk workbuddy-local provider novadesk`；关掉是 `novadesk workbuddy-local default`。没有模型选择器，所以 `novadesk workbuddy-local <模型>` 什么也不做（只会打印 provider 未变）。

## novadesk 的契约对照（改字段或加行为前先过一遍）

novadesk 对 Agent 插件的约束来自它的文档（<https://usenovadesk.ai/docs/plugins#agents>）。逐条对应到这里：

| 契约 | 这里的做法 |
|---|---|
| 描述符跑在 moejs：单文件、只能 import 包内、**没有**定时器 / fetch / Node API | `workbuddy.agent.js` 只有常量、`agent`、`connect`，一个 import 都没有 |
| 不写 `model` 键 = 开关行、没有模型选择器，且**必须**有 `connect` | 没写 `model`；`connect({gateway, models})` 返回网关地址、这个 agent 的 key、整份目录 |
| `id` 不能占用 novadesk 自带的 agent（`workbuddy` 已被占用） | 用 `workbuddy-local` |
| Agent 的配置文件由 novadesk 写、由 novadesk 还原 | `config` 指向 novadesk 自己的 `~/.workbuddy/novadesk-local.json`，本插件**从不写它** |
| 需要定时器 / Node API 的部分放包的 Bun 主模块 | `index.mjs`（默认导出、`globalThis` 幂等）+ `src/*`，5 秒一次 |
| `library.mcp` 必须配 `mcpFormat`，否则插件不加载 | `mcp: ~/.workbuddy/mcp.json` + `mcpFormat: 'claude'` + `skills: ~/.workbuddy/skills` |
| 插件加载失败要在行里说明原因 | `startSync` 第一次 tick 在 try/catch 里；目录不可写只写日志，不会让加载失败（有测试） |
| 别人的内容不许覆盖 | 只写台账里的 id；写 `models.json` 前重新核对 mtime + size，规划期间被改过就放弃这一轮 |
| `files` 只发加载需要的，测试不发 | 清单里没有 `test/`、`AGENTS.md`；CI 会解包检查入口都在 |
| 每个改动都要过的门禁 | `bun test`、`novadesk_plugin_check --load`、`release.mjs`、沙箱 `plugin add` + 开关 |

**状态文件放哪**：`models.json` 是 WorkBuddy 的，只往里放模型条目；`novadesk-local.json`（连接）由 novadesk 管；台账 `novadesk-local-managed.json` 和状态 `novadesk-local-status.json` 也放在 `~/.workbuddy/`，用 `novadesk-local-` 前缀跟工作区里的两个文件区分——WorkBuddy 只读 `models.json`，其余不碰。这样所有路径都落在 `dir` 探测到的同一个目录里，代价是第三方应用目录里多了两个自己命名的 JSON。

**改中文文档别用 PowerShell 的 `Get-Content`/`Set-Content`**：PS 5.1 按 ANSI 读 UTF-8，写回就成双重编码（CHANGELOG 0.1.0 那段就是这么坏的，0.1.2 才修回来）。用编辑器、`node -e` 或 `edit` 工具。

## 改完必须跑的

```sh
bun test                                   # 29 个测试；plan.mjs 的每条规则都有用例
node ..\dsh-novadesk-creator\scripts\release.mjs .   # 检查 + registry 条目 + 发布步骤
```

沙箱里端到端（用自己的 HOME 和端口，不碰用户的 novadesk）：

```sh
node ..\dsh-novadesk-creator\scripts\sandbox.mjs create wb   # 第一次；沙箱要 bun，可从 %USERPROFILE%\.cache\novadesk\bun\<ver>\novadesk-bun.exe 拷到 <sandbox>\home\.cache\novadesk\bun\<pinned>\
node ..\dsh-novadesk-creator\scripts\sandbox.mjs install wb .
node ..\dsh-novadesk-creator\scripts\sandbox.mjs run wb -- workbuddy-local provider novadesk
node ..\dsh-novadesk-creator\scripts\sandbox.mjs list wb      # 宿主日志应出现 [workbuddy-local] connected · N offered
```

沙箱里 `~/.workbuddy/models.json` 是临时 home 里的，可以随便清。

装 git / npm 规格**不要**用 `sandbox.mjs install`：它把任何带 `/` 的参数当成本机路径解析。直接带沙箱环境变量调 novadesk：

```sh
$env:HOME='…\sandboxes\wb\home'; $env:NOVADESK_ADDR='127.0.0.1:3511'   # 以及 USERPROFILE / XDG_*
& 'C:\APP\agent\novadesk\novadesk.com' plugin add "github:owner/repo"
```

## 已发布的渠道（2026-11-28）

- npm：`0.1.0`（用 token 发的）和 `0.1.1`（**纯 OIDC**，`_npmUser` 是 `GitHub Actions`，带 provenance）。
- 仓库：<https://github.com/morning-start/novadesk-agent-workbuddy>，public，topic `novadesk-plugin`，Release `v0.1.0` / `v0.1.1`。
- **Trusted Publisher 已配**：GitHub Actions / `morning-start/novadesk-agent-workbuddy` / 工作流 `publish.yml` / 勾 Allow npm publish（dist-tag 没勾）。仓库里的 `NPM_TOKEN` secret **已删除**，publish.yml 现在恒走 OIDC。
- 改信任要 2FA：CLI 的 `npm trust` 用普通 token 会被拒（`Granular access tokens that bypass two-factor authentication may not perform this action`），要网页登录会话或网页 UI + 安全密钥。**CLI 注入的点击不算真实用户激活**，WebAuthn 那一下必须真人点。
- 验版本别只信本机 `npm view`：这台机器的 npm 走镜像/缓存，0.1.1 已上线时本地仍显示 0.1.0。用 registry 直查：`https://registry.npmjs.org/<包>/<版本>`（浏览器 `page.fetch` 或 `curl` 到 registry 的 JSON）。
- 三种安装都核验过：npm 包（沙箱 `plugin add npm:<包名>` → 加载 → 开开关同步出 3 条）、`github:…`、`npm pack` 产物解包安装。

## 发布

`novadesk_registry_entry` 生成的那一段就是 [registry-entry.json](registry-entry.json)；`summary.zh` 不在 package.json 里，所以跑 `release.mjs` 时用环境变量补上：

```sh
$env:NOVADESK_SUMMARY_ZH = '在 WorkBuddy 的模型菜单里用 novadesk 的模型：把模型目录写进 ~/.workbuddy/models.json，实时刷新，关掉即还原'
```

版本号只在 `package.json` 改，tag 用 `v<version>`；`.github/workflows/publish.yml` 会核对 tag、核对 `repository`、跑 `bun test`、再用 **OIDC** 发 npm。工作流里**没有**任何 token 分支：就算仓库里残留一个 `NPM_TOKEN` secret，它也只会打一行告警然后被忽略。trusted publisher 已在网页上配好，改它的字段（仓库 / 工作流名 / 权限）就要重新过一次安全密钥；**换包名也要重新配**（信任是 per-package 的）。

日常发版只有三步：

```sh
# 1. 改 package.json 的 version，补 CHANGELOG
git commit -am "Release x.y.z" && git push
# 2. tag 并推（网络不稳时重试几次，或加 -c http.version=HTTP/1.1）
git tag vx.y.z && git push origin vx.y.z
# 3. 对账（别信本机 npm view 的缓存，直接查 registry）
```

`npm view` 在本机可能滞后；以 `https://registry.npmjs.org/@morning-start%2Fagent-workbuddy/<版本>` 的 JSON 为准，看 `dist-tags.latest`、`_npmUser`（应为 `GitHub Actions`）和 `dist.attestations`（应存在）。

## 不要做

- 不要让这个插件去**替代** novadesk 自带的 WorkBuddy 行，也不要读写 novadesk 的自带 agent 配置；
- 不要往 `models.json` 里加 WorkBuddy 不认识的必填语义字段（比如猜 `contextWindow.supportedLengths`）；
- 不要在插件里记录用户对话或用例里的真实 key；
- 不要在没有实际跑过的平台上写「已验证」。