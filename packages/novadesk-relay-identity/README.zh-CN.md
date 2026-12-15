# novadesk-relay-identity

[English](README.md) | 中文

给 novadesk 用的一个**供应商插件**：面向“只放行官方 coding CLI、否则返回 `401 unauthorized client detected`”的中转（不针对某一家）。它让用户**自己选择**请求要以哪个客户端身份发出，或者填自己的请求头；**默认不伪造**。

> 官方插件说明：https://usenovadesk.ai/docs/zh/plugins

## 它解决什么

有些中转只接受官方 coding CLI 的客户端指纹。novadesk 默认的 User-Agent（以及它按 agent 转发的头）会被拒：

```json
{"error":{"message":"unauthorized client detected, contact support for assistance …"},"type":"unauthorized_client_error"}
```

这个插件把中转变成一个 novadesk 供应商（id 是 `relay-identity`），登录用 API key，并在每个请求上按你的选择补一组头。它适合：

- 只是想给某个中转换一个**可接受的客户端身份**；
- 想试不同身份，而不改 novadesk 源码或手写 `providers.json`；
- 想用完全自定义的头，自己控制。

## 风险：请先读这一段

**冒充厂商自己的 CLI 可能违反中转/厂商的服务条款，并导致账号被封。** 这是本插件存在的唯一理由，也是它默认关闭的原因：

- `identity: "none"` 是默认值，只发 novadesk 自己的身份，不伪造；
- `identity: "claude-code"` **高风险**：伪装成 Claude 官方 CLI，正是审查里明确说“不能收、有封号风险”的那类；选择它代表你接受这个风险；
- `codex`、`opencode`、`cline`、`kilo`、`roocode`、`crush` 同样是伪装成别的客户端，并非“安全选项”，只是风险由你和对应中转的条款决定；
- `identity: "custom"` 由你自己填头，后果自负。

插件**不能保证**一定通过：中转还可能看请求体、TLS、其它头或账号行为；本插件只设置列出的 HTTP 头。它也**不会**隐藏你在做什么：README、选项和插件说明都写明了这是伪造身份。

## 它不解决什么：跨资源 400

跨资源的 Responses 400（`The requested item was created under a different Azure OpenAI resource`）**不在这里可靠地解决**，原因是结构性的：

- novadesk 对插件供应商不做 Responses 历史保留（`prevKeeps` 对 `PluginProvider()` 直接返回 false），插件拿到的就是客户端原始请求：`previous_response_id` 加上仅本轮的新输入（增量），不是完整对话；
- 插件要在自己的 `fetch` 里修，就得自己维护“response id → 完整历史”的缓存，并在 400 时重写请求体、拼回完整历史；
- 这会重新序列化整个 JSON（工具 schema 里的大整数等可能被改写），缓存也会随插件宿主重启丢失，且只能覆盖插件启用之后新开的对话。

这类“整段历史重发”属于 novadesk 核心的 `responsesState`（另一个分支），插件只负责请求身份。若你运行的 novadesk 已包含该修复，请不要在插件里重复实现。

## 安装

```sh
# 文件夹就地加载，不需要发布到 npm
novadesk plugin add /path/to/novadesk-relay-identity

# 配置上游与身份（baseURL 必填；identity 默认 none，即不伪造）
# 注意：这里要用插件包名 novadesk-relay-identity，不是供应商 id relay-identity
novadesk plugin options novadesk-relay-identity '{
  "baseURL": "https://relay.example/v1",
  "api": "responses",
  "identity": "none"
}'

novadesk plugin login relay-identity
```

`baseURL` 是必填的：第一次 `plugin add` 时还没配置，插件会显示加载失败（原因会写明缺 `baseURL`）；设置 options 后宿主会自动重载，供应商即可用。

之后 agent 用 `relay-identity/<model>` 访问。模型列表会在登录后从 `{baseURL}/models` 拉取。

## 选项

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `baseURL` | **必填** | 上游基地址（你的中转的 API 地址；不带结尾 `/` 也行） |
| `api` | `responses` | `responses` / `chat` / `anthropic`，决定 AI SDK 包和请求路径 |
| `identity` | `none` | `none`、`claude-code`、`codex`、`opencode`、`cline`、`kilo`、`roocode`、`crush`、`custom` |
| `headers` | `{}` | 额外请求头；已知身份会被这些逐个覆盖，`custom` 时必须有至少一个 |
| `models` | 自动拉取 | 字符串数组或 `{id: 显示名}`；中转没有 `/models` 时用它兜底 |
| `modelsPath` | `/models` | 模型列表路径 |
| `name` / `label` | 内置 | 供应商显示名 / 登录 key 的标题 |

### 身份示例

```sh
# 不伪造（默认）
novadesk plugin options novadesk-relay-identity '{"identity":"none"}'

# 高风险：装成 Claude Code（可能封号）
novadesk plugin options novadesk-relay-identity '{"identity":"claude-code"}'

# 自定义：完全自己控制
novadesk plugin options novadesk-relay-identity '{
  "identity": "custom",
  "headers": {
    "User-Agent": "MyClient/1.0",
    "X-My-Client": "yes"
  }
}'
```

不认识的 `identity` 或 `custom` 但没给 `headers` 会直接报错，不会静默退化成 `none`。

## 身份对照

| `identity` | 发送的头 | 说明 |
| --- | --- | --- |
| `none` | 不额外加 | 默认，novadesk 自己的身份 |
| `claude-code` | `User-Agent: claude-cli/… (external, cli)`、`x-app: cli` | **高风险** |
| `codex` | `User-Agent: codex_cli_rs/…`、`originator: codex_cli_rs` | 冒充 |
| `opencode` | `User-Agent: opencode/latest/…/cli`、`X-Opencode-Client: cli` | 冒充 |
| `cline` | Cline 的一套头（`X-CLIENT-TYPE`、`X-CLIENT-VERSION` 等） | 冒充 |
| `kilo` / `roocode` / `crush` | 各自的 User-Agent | 冒充 |
| `custom` | 完全用你的 `headers` | 你自己负责 |

版本号是参考值；厂商更新客户端后请自行调整。

## 隐私与安全边界

- 不写日志、不埋点、没有运行时依赖；请求内容只发给你配置的 `baseURL`（以及它同源的模型列表路径）。
- `baseURL` 必须是 `https`（本机 `localhost` / `127.0.0.1` / `::1` 可用 http），且不允许把账号密码写进 URL、不允许带 query 或 fragment。
- 重定向只跟随**同源**的；跨源重定向原样返回，不会把 `Authorization` / `x-api-key` / 身份头带到另一个主机。
- `options.headers` 会拒绝 `Host`、`Content-Length`、`Connection`、`Cookie` 等连接控制头；入站的 `cookie`、`host`、`proxy-authorization` 会先剥掉再发。
- API key 由 novadesk 的登录存储保存，插件只在请求时读取、不写日志；模型列表请求也只带 key 和身份头。
- 插件运行在 novadesk 的插件宿主里、具有宿主权限；只安装你信得过的插件代码（这条对所有 novadesk 插件都适用）。

## 测试

不需要 novadesk、Bun 或真实账号：

```sh
node --test test/plugin.test.mjs
```

测试覆盖：配置声明、三种 `api` 的 npm 选择、身份头、`custom` 覆盖、`none` 不伪造、未知身份报错、模型列表映射，以及安全边界（baseURL 必须 https、不含凭据/query/fragment、modelsPath 只能是路径、禁止的连接头、跨源重定向不跟随但同源会跟随、入站 cookie/host/proxy-authorization 会被剥掉）。

## 兼容性

按 novadesk 的 OpenCode v1 插件接口写；同时也能在 OpenCode 里用（`auth`、`config`、`provider`、`loader` 钩子）。身份里的版本号是参考值，厂商更新客户端后请自行调整。

已在本地开发构建的 novadesk 上用隔离 `HOME` 验证：`plugin add` 能加载、`plugin options` 能改供应商名与身份、非法 `identity` 会在加载时给出明确错误。