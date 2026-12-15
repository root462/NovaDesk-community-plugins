# novadesk-hindsight-tools

给 Hindsight 的工具轮次补上它不发的 `tools` 声明，让 novadesk 把模型写进正文的工具调用还原成真正的 `tool_calls`。

一个 [novadesk](https://usenovadesk.ai) 网关中间件：单文件，零依赖，只对 Hindsight 的请求生效。

[English](https://github.com/jojojonathan/novadesk-hindsight-tools/blob/main/README.md)

## 解决什么问题

Hindsight 的 reflect 让模型调用工具的方式是：把函数说明写进系统提示，要求模型按 JSON Schema 回复。它从不发 `tools`，因为原生工具调用不是它支持的每一家提供商都可靠。

DeepSeek 被要求“调用函数”时，偶尔会按自己的习惯把调用写成 DSML 标记文本：

```
<｜DSML｜ calls>
<｜DSML｜ invoke name="recall">
<｜DSML｜ parameter name="query" string="true">…</｜DSML｜ parameter>
…
```

这条链路上三方各差一步：

- **WorkBuddy 和 Trae 这两个订阅插件**把请求翻译成厂商协议时不带 `response_format`，所以 Hindsight 发的 `json_object` 约束到不了模型。
- **novadesk** 本来会把写进正文的调用还原成真正的 `tool_calls`（`internal/gateway/textcalls.go`），但只在请求带了 `tools` 时才做。
- **Hindsight** 只认 JSON 文本和真正的 `tool_calls`，不认这段文本，于是丢弃回复、整轮重发。

这个中间件补的是中间那一环：`tools` 声明。

## 怎么工作

中间件只处理 `agent=hindsight` 的 Chat 请求，且只动工具轮次。函数定义不内置，全部从请求里读。

- **函数长什么样**：系统提示末尾 `## Functions` 后面那段 JSON。那是 Hindsight 自己声明的列表，名称、描述和参数都在里面。
- **这一轮允许调哪些**：

| 轮次 | 怎么认出来 | 给哪些函数 |
|---|---|---|
| 自由轮次（模型自己挑下一步） | 请求末尾附的 schema，`properties.call.anyOf[].properties.name.enum`，在提示文本或 `response_format` 里 | schema 点名的函数 |
| 具名轮次（强制调某个函数） | 请求里的 *Call `X` now* | 只有 `X` |
| 收尾轮次（要最终答案） | 请求里的 *Stop retrieving. Call the `done` tool* | 只有 `done` |
| 其它调用（生成检索词、整理、写入等） | 没有函数列表，或对不上以上三种 | 不动 |

自由轮次读不到 schema 时，退回“声明的函数去掉 `done`”。Hindsight 为了让提示前缀可缓存，每一轮都在系统提示里声明全部函数（包括 `done`），但检索轮次不一定允许调它，所以不能照搬声明的列表。

补上 `tools` 之后，模型的回复有两种形态，Hindsight 都接得住：

- 照旧回 JSON 文本；
- 回真正的 `tool_calls`，Hindsight 的 `native_call_reply` 专门读这种回复。

模型仍然把调用写进正文时，由 novadesk 还原。中间件不设 `tool_choice`。

## 安装

按名字从 npm 安装：

```sh
novadesk plugin add novadesk-hindsight-tools
```

Docker 里是 `docker exec novadesk novadesk plugin add novadesk-hindsight-tools`。不用重启：按路径安装时实测，一秒内就在处理请求。

Discover 的搜索框只找登录类插件，搜不到它，按名字装就行。界面里填名字的地方在 Settings → Plugins → Discover 页的最底下（「已有想装的？」）。能访问 `raw.githubusercontent.com` 的网络下，它的卡片在 Discover →「Unofficial, on GitHub」区。

名字装不到的地方，同一个文件还有两条装法，2026-12-14 都试过：

- **从 GitHub 装**：`novadesk plugin add github:jojojonathan/novadesk-hindsight-tools`，和那张卡片做的事一样。它要求 novadesk 的镜像里带 `git`（官方 0.1.5560 镜像不带，bun 会报 `error: "git" is not installed`），且所在机器能连上 `github.com` 的 git 端点。
- **拷贝文件**，哪里都行：

  ```sh
  docker cp hindsight-tools.middleware.js novadesk:/config/hindsight-tools.middleware.js
  docker exec novadesk novadesk plugin add /config/hindsight-tools.middleware.js
  docker exec novadesk novadesk plugin
  ```

  最后一行应列出它：`gateway middleware  onRequest`。

  拷进去的文件不带图标和显示名：这两样 novadesk 是从包的 `package.json` 里读的。

`.tgz` 路径装不了。middleware-only 的包（没有 `main`、没有 `exports`）这样装会被当成 OpenCode 插件加载，报 `exports no OpenCode plugin function`。

管理插件时，`<spec>` 就是安装时用的那个：`novadesk-hindsight-tools`、`github:…`，或文件路径。

- **选项**：`novadesk plugin options <spec> '<json>'`；把 JSON 换成 `off` 就清除。
- **开关**：`novadesk plugin off <spec>` 关，`novadesk plugin on <spec>` 开。
- **删除**：`novadesk plugin rm <spec>`。
- **更新**：`novadesk plugin update` 给每个插件装最新版本。novadesk 不会自己更新它（默认只有 novadesk 社区的插件会自动更新），要让它自动更新就执行 `novadesk plugin autoupdate novadesk-hindsight-tools on`。拷贝方式装的，把新文件覆盖过去就行：文件一变，大约一秒内就会重新读取。

## 选项

选项写在 `plugins.json` 里这个插件的 `options` 下。每一项不设就是默认值，所以什么都不写也能用。

| 选项 | 默认 | 说明 |
|---|---|---|
| `agents` | `["hindsight"]` | 对哪些 novadesk agent 生效，按 agent id |
| `debug` | `false` | 为 `true` 时每改一个请求写一行日志 |
| `markers.free` | `Decide your next step: call exactly ONE of` | 自由轮次请求里的措辞 |
| `markers.closing` | *Stop retrieving. Call the `done` tool* | 收尾轮次请求里的措辞 |
| `markers.named` | *Call `{name}` now* | 具名轮次请求里的措辞，`{name}` 是函数名 |
| `markers.declarations` | `## Functions\n\nYou act by calling these functions:\n\n` | 系统提示里函数列表的标题 |

可以用 `novadesk plugin options <spec> '<json>'` 设置，也可以在「Plugins › Installed」里点它的 **Options** 按钮。改完大约一秒内生效，和安装一样。选项写错了形状时按默认值处理，不会让请求出错。

## 怎么确认它生效

1. **加载了**：`docker exec novadesk novadesk plugin` 里它显示 `gateway middleware  onRequest`，没有加载错误。
2. **在运行**：Settings → Plugins 会显示每个中间件的调用次数、耗时和失败。这要求 novadesk 内置的 **Gateway middleware** 插件是开着的，没人为关掉的话它一直是开的。
3. **命中了**：临时打开 `debug`，中间件每改一个请求，novadesk 的日志就多一行这样的记录（每分钟最多 60 行）：`middleware <name> [info]: hindsight-tools: free turn, offering search_mental_models, search_observations, recall`。
4. **有效果**：hindsight 日志里不再出现内容是 DSML 文本的解析失败。下面这条统计最近一天的次数：

   ```sh
   docker logs hindsight --since 24h 2>&1 | grep -A3 'JSON parse error' | grep -c DSML
   ```

## 验证情况

2026-12-14 对照 Hindsight 1.3.2 和 novadesk 0.1.5560 做了三层验证，前两层都过了：

- **单测**：中间件的 29 个，`npm test`。覆盖三种轮次、schema 的四个位置、agent 过滤、选项、畸形请求和 1 MB 长消息的耗时。
- **一次性网关**：用与线上同版本的 novadesk 镜像另起一个容器，上游换成固定返回“写进正文的调用”的假服务：

| 请求 | 没装中间件 | 装了中间件 |
|---|---|---|
| 自由轮次，上游回 DSML 文本 | 文本原样穿过 | 上游收到 3 个 `tools`，网关回 `tool_calls: recall` |
| 具名轮次 | — | 上游只收到 `search_observations`，网关回 `tool_calls: search_observations` |
| 收尾轮次，上游回 Hermes 格式文本 | 文本原样穿过 | 上游只收到 `done`，网关回 `tool_calls: done` |
| 同样的请求，调用方不是 hindsight | — | 不动，文本原样穿过 |

- **Hindsight 侧**：线上容器里 `tools_via_schema.py` 的校验和与 v1.3.2 源码一致。把网关回的那三种 `tool_calls` 分别交给 `native_call_reply`，读出的都是正确的 `{"call": {"name", "arguments"}}`。
- **对照 novadesk 0.1.6157 的源码**：它和 0.1.5560 之间，没有改动碰过正文工具调用的还原、钩子的接口、日志的格式，以及插件图标、名称、简介的限制；两份 README 在它的插件页里渲染结果相同。变化的只有钩子的时限放宽了。

**没有验证的部分：**

- **真实上游拿到 `tools` 之后的表现。** WorkBuddy、WorkBuddy AI、Trae CN 的模型是改走原生工具调用，还是照旧回 JSON 文本，没有测过。这要花真实账号的额度，需要单独做。
- **插件型 provider 上的还原。** 一次性网关用的是 novadesk 内置的 OpenAI 兼容 provider。novadesk 自己的测试 `TestPluginTextWrittenCall` 覆盖了插件型 provider，但我只读了那个测试，没有跑。
- **按名字从 npm 安装这个包。** 它从 2026-12-14 起在 npm 上。这条通道用一个社区中间件试过：同一个镜像里两秒装好；这个包自己按名字安装的过程，写下这段时还没有看过。
- **线上的安装步骤。** 验证时中间件文件是只读挂载进一次性容器的另一个路径；`docker cp` 加 `novadesk plugin add` 这一串没有在线上机器上实际走过。
- **插件行上的图标。** 只对照 novadesk 的源码和仿制的底板检查过，没在 novadesk 里实际看过。
- **对 reflect 耗时的影响**，以及装到线上网关之后的实际表现。

## 限制

- **依赖 Hindsight 的措辞。** Hindsight 升级后如果改了请求里的措辞或函数列表的标题，中间件会认不出工具轮次，表现为不动任何请求。升级后用 `debug` 看一眼还有没有命中。
- **只管 Chat API。** Hindsight 走的是 `/v1/chat/completions`；Responses、Messages 等不处理。
- **只解决 DSML 这一类。** 模型回 JSON 时多带尾巴、写到一半断掉、含控制字符，这几类不归它管。
- **不设 `tool_choice`。** 模型一次回多个调用时，Hindsight 只读第一个。

## 开发

```sh
npm test
npm run icon
```

`npm test` 是 `node --test`，需要 Node 18 及以上（只在 24 上跑过）。`npm run icon` 把 `icon.svg` 写进 `package.json` 的 `novadesk.icon`。

中间件跑在 novadesk 自带的 JS 引擎（moejs）里，不是 Bun 也不是 Node：

- 只能用标准 JavaScript：没有 `fetch`、定时器和 Node API；
- 只能 `import` 插件内的相邻文件，所以这个文件必须自包含；
- 钩子有时限，novadesk 0.1.6157 里是 15 秒（0.1.5560 及之前是 250 毫秒）；超时的钩子会被打断，请求照原样走。

`npm test` 还会按 novadesk 的限制检查插件行上显示的内容：图标（`novadesk.icon`：data URI 或 `https://` 地址，最大 1 MB）、名称（`novadesk.name`：一行，最多 80 字节）、各语言的简介（`novadesk.summary`：一行，最多 300 字节）。它也检查 `README.md` 和 `README.zh-CN.md` 的标题和代码块一致：中文界面下 novadesk 给读者看后者，其余情况看前者。插件页上的 README 只有文字、链接、代码、表格和列表，不显示图片和 HTML。

Hindsight 改了措辞时，改 `DEFAULTS.markers` 和 `test/fixtures.mjs`。对照的源码在 hindsight 仓库里：

- `hindsight-api-slim/hindsight_api/engine/reflect/tools_schema.py`：函数定义
- `…/providers/tools_via_schema.py`：函数声明、自由轮次的 schema、`native_call_reply`
- `…/engine/reflect/prompts.py`：收尾轮次的请求（`build_done_request_prompt`）

novadesk 这边看 `internal/gateway/textcalls.go` 和 `docs/subsystems/gateway-middleware.md`。
