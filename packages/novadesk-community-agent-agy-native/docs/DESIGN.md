# 设计与实现

本文面向想了解或修改插件的人。使用说明见 [README](../README.md)。

## 组成

| 文件 | 运行在哪 | 作用 |
| --- | --- | --- |
| `agent.js` | novadesk 主进程（moejs） | 在 Agents 页加一行开关。打开时，把网关地址、这一行的 key 和 novadesk 提供给这一行的模型写进 `~/.config/novadesk/agy-native.json`。 |
| `index.mjs`、`lib/supervisor.mjs` | novadesk 的插件宿主（Bun） | 看护进程。这一行开着时，保证本地端点在运行、shell 配置块已写入；关掉时删掉配置块。 |
| `daemon.mjs`、`lib/proxy.mjs` | 独立进程（novadesk 自带的 Bun） | 本地 Cloud Code 端点，即 Antigravity 语言服务通过 `CLOUD_CODE_URL` 改连的地址。 |
| `lib/models.mjs` | 端点 | 把 novadesk 的模型整理成条目族和条目 id。 |
| `lib/catalog.mjs` | 端点 | 在 Google 的模型目录里追加条目。 |
| `lib/placeholders.mjs` | 端点 | 占位枚举编号的分配和保存。 |
| `lib/flags.mjs` | 端点 | 改写 Orchestrator 名单和开关刷新的路由。 |
| `lib/gemini.mjs` | 端点 | Cloud Code 请求与 novadesk Gemini 接口之间的转换。 |
| `lib/signatures.mjs` | 端点 | 推理签名的保管与还原。 |
| `lib/handover.mjs` | 端点、看护进程 | 新旧端点交接时用的锁文件。 |
| `lib/shell.mjs` | 看护进程 | shell 配置块的写入与移除（macOS / Linux）。 |
| `lib/winenv.mjs` | 看护进程 | Windows 用户级 `CLOUD_CODE_URL` 环境变量的自动同步与清理。 |
| `lib/launcher.mjs` | 看护进程 | 自动探测并一键重启官方 Antigravity 桌面端。 |
| `page/` | novadesk 侧边栏页（沙箱） | 提供状态概览、自定义路径与「一键重启生效」按钮；通过 `novadesk.options.set` 与看护进程联动。 |
| `lib/upstream.mjs` | 端点 | 基于 `fetch` 的上游请求；在 Bun 下支持 HTTP 代理。 |

## 改道

Antigravity 的语言服务（App 里的 `language_server`，以及 `agy`）会读取环境变量 `CLOUD_CODE_URL`，用它替换 Cloud Code 地址。日志里会出现：

```
Overriding CloudCodeServerURL via CLOUD_CODE_URL environment variable
```

App 每次启动语言服务，都会读一遍登录 shell 的环境（`$SHELL -ilc env`，同时设置 `ANTIGRAVITY_RESOLVING_ENVIRONMENT=1`），并把读到的环境合并给语言服务。所以只要在 shell 配置文件里写入下面这一段，就能改道，不需要修改 App：

```sh
# >>> novadesk agy-native >>>
if command -v curl >/dev/null 2>&1 && curl -fsS -m 1 -o /dev/null http://127.0.0.1:47390/__agy-native/health 2>/dev/null; then
  export CLOUD_CODE_URL=http://127.0.0.1:47390
fi
# <<< novadesk agy-native <<<
```

这一段只在端点在线时才导出变量；端点不在时，Antigravity 直连 Google。`shell: "app"` 会额外加上 `ANTIGRAVITY_RESOLVING_ENVIRONMENT` 判断，只对 App 生效。

## 端点：透传和三处改写

端点只监听 127.0.0.1。请求一律原样转发给 `https://daily-cloudcode-pa.googleapis.com`（请求头里的 Google 令牌也照样带上），只有三处例外：

1. **`v1internal:fetchAvailableModels`**：在 Google 返回的目录里追加 novadesk 的条目（见[模型条目](#模型条目)）。
2. **`v1internal:listExperiments`**：改写其中两个实验开关（见 [Orchestrator](#orchestrator)）。
3. **`v1internal:streamGenerateContent` / `generateContent` 且 `model` 是 novadesk 条目**：不发给 Google，交给 novadesk 处理（见[生成请求](#生成请求)）。

日志里，发往 Google 的每个生成请求只记录请求类型和模型 id，不记录内容。

### 只服务本机的 Antigravity

网页也能访问 127.0.0.1。如果不设防，打开一个专门针对这个端口的网页，就能借端点调用 novadesk 的模型，消耗你的额度。所以 0.1.9 起，端点先看请求是谁发的（`callerRefusal`），下面三种一律回 403：

- **Host 的主机名不是 `127.0.0.1`、`localhost` 或 `[::1]`**：用 DNS 重绑定把自己的域名指到 127.0.0.1 的网页，发来的 Host 是它自己的域名。
- **带 `Origin`**：浏览器发的每个 POST 都带。
- **带 `Sec-Fetch-Site`**：Chrome、Firefox、Safari 给每个请求都加。

`Sec-Fetch-Mode` 不作为依据，因为 Node 的 fetch 自己就会加上它。同一种来源被拒，日志只记一行。管理接口的令牌改用 `timingSafeEqual` 比较。

这几条规则的依据，是 2026-11-29 的实测：

- agy 1.5.20 经一个记录端口发出 9 个请求（`loadCodeAssist`、`fetchAvailableModels`、`listExperiments` 等）。它们只带 host、user-agent、content-length、authorization、content-type、accept-encoding 这几个头，host 取自 `CLOUD_CODE_URL`，也就是 `127.0.0.1:端口`。
- Node 24 和 Bun 1.4.5 的 fetch 都不带 `Origin`。
- Antigravity 里只有语言服务器和两个 Helper 进程的环境里有 `CLOUD_CODE_URL`。观察期间，连到端点的只有语言服务器和插件自己。

## 模型条目

- **id**：`novadesk-<provider>-<model>`；有推理档位的模型，每个档位一个条目，id 为 `<组 id>-<档位>`。两个模型的 id 撞名时，后一个按 novadesk 模型 id 加一段短哈希，保证结果稳定。
- **枚举**：每个条目要声明一个语言服务认得的模型枚举，运行时才知道的模型只能用占位枚举 `MODEL_PLACEHOLDER_M0`–`M1650`（2.36.0 和 agy 1.5.20 都是这 1651 个，中间没有空号）。分配方式见[占位编号](#占位编号)。
- **档位**：写进 `groupedModels`（`supportedThinkingLevels`），这样模型选择器会显示档位子菜单。默认档位取 `high`，没有 `high` 就取中间那档。
- **排序**：novadesk 条目追加到名为 Recommended 的排序（没有就用第一个排序）的第一组末尾，选择器只显示这一组。目录里没有排序时不新造，选择器这时会列出全部模型。
- **不覆盖官方**：和官方 id 重名的 novadesk 条目直接跳过。
- **窗口**：`maxTokens` 取 novadesk 报告的上下文窗口；`maxOutputTokens` 取 novadesk 报告的最大输出，不超过窗口的一半。
- **`apiProvider`**：默认 `API_PROVIDER_OPENAI_RESPONSES_VERTEX`，原因见下文。

### 占位编号

会话选中的模型、Orchestrator 设置里保存的模型（如 `orchestratorExecutorModel = MODEL_PLACEHOLDER_M1220`），存的都是枚举值，不是条目 id。所以一个条目的编号一旦分出去，就不能再变。

- **范围**：M1000–M1650。Google 自己的条目目前用的是 M18–M681（2026-11-29）。
- **绑定**：条目 id 第一次出现时分到一个编号，存进 `placeholders.json`，之后一直沿用。暂时不在列表里的条目也保留编号，等它回来时还是原来那个。
- **起点**：新条目从 id 的 FNV-1a 哈希对应的编号开始找，往后取第一个空号。这样各条目散布在整个范围里，不会挤在开头；新条目分到哪个编号，主要看它自己的 id，而不是它前面已经有多少条目。
- **让位**：Google 的条目用上了某个编号时，占着它的 novadesk 条目换一个新编号，其他条目不动。
- **回收**：范围用满时，从这次没出现的条目里，挑最久没出现过的那个，收回它的编号。
- **迁移**：0.1.6 及更早的版本把绑定存在 `slots.json` 里。`placeholders.json` 不存在时读一次 `slots.json`，原有绑定原样保留，之后就不再读它。

### 为什么不受 256K 上限约束

语言服务在 `utils.GetCheckpointConfig` 里计算压缩点，规则是 `maxTokens − max(maxOutputTokens, 40000)`。只有 `apiProvider` 为 `GOOGLE_VERTEX`、`GOOGLE_GEMINI`、`ANTHROPIC_VERTEX` 的条目，会再和 256000 取最小值；这个结论来自对 2.36.0 的反汇编。

实测，声明 `maxTokens = 1,000,000`、`maxOutputTokens = 32768`，并让模型上报不同的 prompt token 数：

| apiProvider | 上报 30 万 | 上报 90 万 | 上报 97 万 |
| --- | --- | --- | --- |
| `GOOGLE_GEMINI` | 压缩 | | |
| `GOOGLE_EVERGREEN`、`OPENAI_VERTEX`、`OPENAI_RESPONSES_VERTEX` | 不压缩 | | |
| `OPENAI_RESPONSES_VERTEX` | | 不压缩 | 压缩（阈值 96 万） |

另外两点：

- 四种 `apiProvider` 下，语言服务发出的请求结构相同。
- 语言服务以模型上报的 `usageMetadata` 为准来决定压缩，所以端点会把 novadesk 返回的用量原样转回去。

## 生成请求

- **只取 Gemini 字段**：只保留内层请求里的 Gemini 字段（`contents`、`systemInstruction`、`tools`、`toolConfig`、`generationConfig`、`safetySettings`）。Cloud Code 包装（`project`、`labels`、`sessionId`）和语言服务的请求头都不往下传。
- **推理档位**：先去掉语言服务按目录推出来的 `thinkingConfig`。条目带档位时，改写成 `{thinkingLevel: <档位>, includeThoughts: true}`，novadesk 会把它映射成对应的推理强度；没有档位的条目就按模型默认。
- **工具参数里的整数**：Cloud Code 请求是 protobuf JSON 格式，工具参数里的 int64 字段（`maxItems`、`minLength` 等）会写成字符串。Google 能接受，OpenAI 兼容的服务商会拒绝，所以端点先把它们转成数字。
- **会话粘性**：带上 `X-NovaDesk-Session: agy-<sessionId>`，让同一个会话尽量落在同一个账号上，保留提示缓存。
- **发往 novadesk**：请求发到 `<网关>/v1beta/models/<provider/model>:streamGenerateContent?alt=sse`，并带上这一行的 agent key，这样用量会记在这一行名下。
- **回包**：每个分块包成 `data: {"response": <分块>}`。novadesk 报错时，返回 400 `FAILED_PRECONDITION`，避免语言服务重试一个已经计费的请求。

### 推理签名

novadesk 模型在工具调用上附带的 `thoughtSignature` 只有 novadesk 认得。语言服务会把它留在会话里，会话中途切到 Google 模型时就会发给 Google。因此：

- **回给语言服务时**：每个工具调用的签名都换成 Google 文档里给外来历史用的占位值 `skip_thought_signature_validator`，原本没有签名的工具调用也加上，这样切到 Google 模型时 Google 能接受这段历史。真实签名存进 `signature-vault.json`。
- **怎么找回**：每个签名存两份键，一份是工具调用的 id，一份是调用名和参数的 SHA-256。参数先按键名排序再序列化，所以语言服务改变参数里键的顺序也不影响查找。
- **历史再发回 novadesk 时**：占位值换回真实签名；找不到的直接去掉，不把占位值发给 novadesk。不是占位值的签名不动。
- **容量**：最多 5000 条，超过 30 天的删掉。
- 目前实测的 novadesk 模型（DeepSeek、GPT）都不在工具调用上返回签名，这时只是加上占位值，发回 novadesk 前再去掉。

## Orchestrator

### 候选名单

Orchestrator 设置页和模型选择器里的 Orchestrator 子菜单，用同一个过滤条件：

```js
new Set(roles.orchestrators /* 或 executors */).has(modelId.replace(/-(low|medium|high|xhigh|max)$/, ""))
```

`roles` 来自实验开关 `orchestrator-model-roles`。这是 Google 在 `listExperiments` 里下发的一段 JSON：

```json
{"orchestrators": ["gemini-4-neon", "gemini-4-carbon", "gemini-4-argon", "claude-opus-5-5"],
 "executors": ["gemini-4-hydrogen", "claude-sonnet-5-5"]}
```

端点把 novadesk 的组 id 和全部条目 id 追加到两份名单末尾（`orchestrator: "executors"` 时只加到执行名单）。条目 id 必须全部加入，因为 `-ultra`、`-none` 这类后缀不会被上面的正则去掉。Google 原有的条目排在前面，所以默认选中的仍是 Google 的模型。

### 保持开关刷新走 Cloud Code

同一个响应里还有 `use-aicode-mendel: true`。语言服务读到后，日志里会出现：

```
UseAICodeMendel routing switch changed: false -> true
```

此后它改从 `aicode.googleapis.com` 刷新开关，那条路不受 `CLOUD_CODE_URL` 影响。下一次刷新时，名单就被换回 Google 的原样。

端点因此把这个开关改为 false。语言服务大约每分钟通过 Cloud Code 刷新一次开关，每次都会被端点改写。

### 编排与执行的交接

Antigravity 的 Orchestrator 不会另起并行的子代理，而是在同一个会话里分阶段进行：

1. 编排模型在计划模式里调研、出计划。
2. 编排模型调用 `exit_plan_mode`。
3. 执行模型在同一个会话里按计划动手，所以执行回合的输入是整段会话的上下文。
4. 执行完毕，交回编排模型检查。

## 生命周期

- **看护进程**：随 novadesk 的插件宿主启动。之后每 30 秒，以及 `agy-native.json` 变化时，检查一次：
  - 这一行开着：确保端点版本、选项都和当前一致，并写入 shell 配置块；
  - 这一行关着：删掉 shell 配置块。
- **端点**：作为独立进程（`detached`）运行，插件宿主重启不会带走它。同一端口只允许一个实例：后启动的实例发现端口被本插件占着、而占用者没在交接，就直接退出。
- **升级（交接）**：看护进程发现端点版本比自己旧，或选项变了，就让它把端口交给新端点。整个过程不打断请求：
  1. 看护进程向旧端点发 `POST /__agy-native/handover`（需要 `control.token`），再启动新端点。
  2. 新端点发现端口被一个正在交接的端点占着，就建 `successor.lock`，写上自己的 pid 和版本，每秒刷新一次修改时间；然后每 50 毫秒试一次端口。同一时间只有一个新端点在等，多出来的会退出。
  3. 旧端点照常服务。手上没有 Antigravity 的请求（不算插件自己的健康检查等管理请求）、而且锁是新鲜的（5 秒内刷新过，进程还在）的那一刻，它关闭监听并退出。
  4. 新端点随即拿到端口。测试里，从旧端点退出到新端点接手只隔了 17 毫秒。
  - 新端点没起来（比如新代码一启动就出错）时，旧端点会一直服务下去，Antigravity 不会因此连不上 Google。
  - 如果 30 分钟里始终有请求在进行，旧端点到时照样让位，免得一条不结束的连接永远挡住升级。
  - 版本比自己新的端点不动，避免还没重启的旧宿主把它降级。
  - 0.1.8 之前的端点不会交接。看护进程对它们仍用 `/__agy-native/exit` 让它立即退出，再启动新的。
- **退出**：这一行关掉后，端点空闲满 10 分钟会自行退出。之前已经启动的语言服务还在用它时，它会继续服务。
- **热加载**：novadesk 会热加载本地文件夹插件。只改代码时，宿主会重新加载看护进程，但端点不会重启；版本号变了才会换端点。所以修改端点代码后，要提升 `package.json` 里的版本号。

## 文件

| 路径 | 内容 |
| --- | --- |
| `~/.config/novadesk/agy-native.json` | novadesk 写入：`enabled`、`gatewayUrl`、`gatewayKey`、`models` |
| `~/.config/novadesk/agy-native/options.json` | 看护进程写入的选项，端点启动时读取 |
| `~/.config/novadesk/agy-native/daemon.log` | 端点日志，本地时间，超过 2 MB 后轮转 |
| `~/.config/novadesk/agy-native/placeholders.json` | 条目 id 与占位枚举编号的绑定，以及每个条目最近出现的日期 |
| `~/.config/novadesk/agy-native/signature-vault.json` | 推理签名 |
| `~/.config/novadesk/agy-native/slots.json` | 0.1.6 及更早版本的编号表；迁入 `placeholders.json` 后不再使用，可以删掉 |
| `~/.config/novadesk/agy-native/control.token` | 管理接口令牌 |
| `~/.config/novadesk/agy-native/successor.lock` | 交接期间才有：等着接手的新端点的 pid 和版本 |
| `~/.config/novadesk/agy-native/backups/` | shell 配置文件首次修改前的备份 |

## 开发

```sh
npm test                                         # node --test
~/.cache/novadesk/bun/1.4.5/novadesk-bun test test/  # 用 novadesk 自带的 Bun 跑同一套测试
AGY_NATIVE_ECHO=1 node daemon.mjs                # 手动运行端点，日志同时输出到终端
```

- `AGY_NATIVE_STATE`、`AGY_NATIVE_DATA`、`AGY_NATIVE_PORT` 可以把端点的文件和端口改到别处。
- 测试里用本地起的假 Google 和假 novadesk 跑完整链路，不连外网。
- 对着真实的语言服务验收时，在另一个端口起一个测试端点，再用 `CLOUD_CODE_URL=http://127.0.0.1:<端口> agy models` 看目录。agy 现在把登录信息存在钥匙串里，而钥匙串的查找路径跟着 `HOME` 走，所以不能换一个临时 `HOME` 来隔离 agy。
- 生成请求可以不经过语言服务，直接向测试端点 POST `v1internal:streamGenerateContent?alt=sse`：novadesk 的条目不需要 Google 令牌。

## 来源

灵感来自 [AGY Lab](https://github.com/Fanch-hui/agy-lab)，代码是本项目自己写的。哪些想法来自它、两者的做法有什么不同，见 [NOTICE.md](../NOTICE.md)。
