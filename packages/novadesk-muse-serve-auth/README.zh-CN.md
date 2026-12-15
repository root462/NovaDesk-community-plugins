# novadesk-muse-serve-auth

给 NovaDesk 和 OpenCode 用的 Muse (Meta) 提供方插件，是对已审查的
`novadesk-muse-auth`（v0.1.13）做的差异化、可维护版本。

**状态：骨架 / 草稿（v0.1.0）。** 形状、钩子和守卫已实现并通过离线
mock 测试。device-code / cli-import / 直接模式的 mint 环节在骨架里
有意没有接通真实 Meta 端点——见下文“哪些是桩”。导入这份代码不会
发起任何登录或真实 API 调用。

## 它是干什么的

- 把 Muse 的模型通过 NovaDesk 本地网关（`http://127.0.0.1:3425/v1`）
  提供给 NovaDesk 管理的每个 agent（包括 Codex）使用。
- 模型：`muse-wonder-1.0`、`muse-wonder-full-1.0`、
  `muse-spark-1.3` / `1.2` / `1.1`，从活目录
  （`src/models/models.json`）读取，不是写死的注册表。
- Codex 优先路由：日常改代码用 Spark，规划 / 重构用 Wonder，带
  推理强度映射。
- 用量可观测：`auth.usage` 在 Meta 上报时才给出 5 小时和每周两个
  窗口；未知的值直接省略，绝不编造。
- 多账号加载、刷新、故障转移，走 NovaDesk 自身的钩子。

## 登录方式（合规双模式）

| 模式 | 默认？ | 做法 |
| --- | --- | --- |
| `serve` | **是** | 认证留在官方 Muse CLI 里。用户自己跑官方 `muse serve` 进程，在配置里给一个本机回环地址（`serveBaseURL`）。这里不 mint token，不用 client id，不伪造指纹。 |
| `device-code` | 否 | 通用 RFC 8628 设备码流程，端点全部由用户配置。骨架里没有接通 mint。 |
| `cli-import` | 否 | 导入 CLIProxyAPI 的 DCA token（`dca:…`）。裸 API key 会被拒绝——没有 DCA token 就没法 mint 下一个 key。骨架里没有接通 mint。 |
| `direct` | 否 | 仅限明确知情同意。用 Muse CLI 自己的 OAuth 客户端直接调 Meta，绕开官方 CLI。 |

### 服务条款风险（直接模式使用前必读）

Meta 条款称 Muse Code 订阅仅供 Muse Code CLI 使用。直接模式可能
导致 403（`client_attestation_denied`）或账号处理，优先用 serve
模式。`-contributor` 模型默认隐藏：它们走 Meta 的 Contributor
通道，数据可能被用于训练，别把不想被训练的代码走这条线。

## 安装

```bash
novadesk plugin add ./novadesk-muse-serve-auth
# 发布后：
novadesk plugin add novadesk-muse-serve-auth
```

登录（推荐 serve 模式）：

```bash
novadesk plugin options novadesk-muse-serve-auth '{"serveBaseURL": "http://127.0.0.1:<port>"}'
novadesk plugin login muse
novadesk provider test muse
novadesk quota
```

`serveBaseURL` 请先对照官方 Muse CLI 文档核实，骨架里不猜端口和路径。

给 Codex 选模型：

```bash
novadesk codex muse/muse-spark-1.3
```

然后完全退出 Codex 桌面版（或 CLI 会话），重开并开新会话。

## 钩子（NovaDesk / OpenCode v1 形态）

`config`、`auth`（methods、loader、usage、refresh）、
`provider.models`、`chat.headers`。NovaDesk 文档里没有 `auth.load`
这个钩子——骨架 spec 里的“auth.load”是内部的已存认证加载器
（`src/auth/load.ts`），不是钩子。自定义 fetch 只允许
`https://api.meta.ai/v1/responses`（serve 模式下再加用户配置的
本机回环 serve 地址），其他目的地在读 token 之前就拒绝。会话
身份复用 NovaDesk `chat.headers` 里同一段对话不变的 sessionID，
而不是每请求生成一个新 UUID。

错误分级：只有真正的 401 才标记登录过期。“模型没权限”
（403/404）绝不映射成 401；429 和 5xx 可重试。

## 哪些已实现，哪些是桩

已实现并经 mock 测试：插件形态、模型目录 + 校验 + 漂移报告、
Codex 路由、会话复用、fetch 白名单、错误分级、用量合并
（未知 = 省略）、登录守卫（知情同意、本机回环 serve 地址、
DCA 校验）、serve 模式校验、钩子检查脚本。

是桩（有意为之，遇到会给明确报错而不是猜）：

- device-code / cli-import / 直接模式的 mint：不编造 mint 请求
  格式。先用 `novadesk plugin options` 配好 `deviceCodeUrl`、
  `tokenUrl`、`clientId`、`mintUrl`，再对照 Muse CLI /
  CLIProxyAPI 文档核实 mint 请求格式后启用。
- 活目录：Meta 没有为这个 API 提供实时模型列表。
  `src/models/sync.ts` 只做校验和漂移报告，`syncFromRemote()`
  会主动拒绝。更新快照请从 Muse CLI / CLIProxyAPI 的发布说明来。
- `muse serve` 端点发现：用户必须自己给 `serveBaseURL`，
  不猜端口和路径。

## 开发

```bash
bun test            # mock 测试（离线，无网络）
bun scripts/check.mjs
bun run models:validate
bunx tsc --noEmit   # 类型检查（需要 typescript，见 devDependencies）
```

沙箱测试见 `test/sandbox/README.md`；活测见
`test/live/README.md`——默认跳过、不进 CI、不用主力账号。

## 上架目标

进 novadesk-community 的 `registry.json` 推荐列表，或做成
`@novadesk-community/opencode-<name>-auth` 社区包（自动更新、无运行
时依赖、通过 `bun scripts/check.mjs`）。keywords 是 `opencode`、
`opencode-plugin`、`muse`，NovaDesk 插件搜索能找到它。

## 许可

MIT，见 `LICENSE`。按 NovaDesk 插件文档和骨架 spec 写的 clean-room
代码，没有复制 `novadesk-muse-auth` 的代码。
