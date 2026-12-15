# WorkRally NovaDesk 供应商插件 — 交付说明

## 这是什么

`opencode-workrally-auth`：novadesk / OpenCode 的供应商插件，把 WorkRally 桌面端的内置对话模型（混元 Hy4、DeepSeek-V4.1-Flash、豆包 Seed 2.0-lite、GLM-5.3、MiniMax M3/M4）作为供应商 `workrally` 提供给所有 Agent。供应商 id 为 `workrally`，模型写作 `workrally/<模型 id>`，例如 `workrally/deepseek-v4.1-flash-official`。插件唯一登录方式是浏览器登录，按需求没有做 API Key 方式。

## 上游 API（本次调研结论）

调研对象为本机安装的 WorkRally 桌面端 0.9.25（`D:\WorkRally\resources\app.asar`，解包后读 `.vite/build/main.js` 与 `env-init.js`）。

| 用途 | 端点 | 鉴权 |
| --- | --- | --- |
| 对话 | `POST https://workrally.qq.com/api/llmproxy/chat/completions` | `Cookie: <桌面登录级 Cookie>` **与** `Authorization: Bearer rally-proxy`（固定字面量） |
| 模型清单 | `GET /api/wuji/desktopModels` | 同上 |
| 账号信息 | `GET /zenstudio/api/user` | 同上 |
| 登录页 | `https://workrally.qq.com/ps-login?source=client` | — |
| 登录回调 | `/zenstudio/api/tviLoginCallback`（**响应本身不带 Set-Cookie**，登录态由前端随后写入） | — |

关键事实：

- 桌面端的对话调用**没有任何 API Key**：`rally-proxy` 是写死的字面量，真正的账号凭据就是登录 Cookie。这正是本插件只做浏览器登录的依据。
- **真实登录 Cookie** 是 `zaccesstoken`（354 字符的令牌）、`zuid`（用户 id）、`zdeviceid`（设备 id），各带一个 `.sig` 签名；`_qimei_*` / `pgv_*` / `koa:sess` 只加载页面就有，**不能**用来判断登录。
- 登录通过 novadesk 的标准两步 OAuth 完成：`authorize` 只给说明（**不返回 `url`**，否则 novadesk 会用默认浏览器多开一个读不到 Cookie 的窗口），真正的浏览器登录与凭据返回都在 `callback()` 里；凭据以 `refresh` / `access` + `expires: 0` 保存，novadesk 不会尝试续期。
- CDP 读 Cookie 必须**浏览器级**（`Storage.getCookies`）：启动时页面往往还没导航，附着的 session 可能取不到 Cookie。
- `request()` 的 axios 实例没有 Cookie 拦截器，这说明 `llmproxy` 的鉴权走的是 Electron session 自动附带的本域 Cookie。插件用自己的 `Cookie` 头发送同一个值。
- 请求体会被 Venus 拦截器改写（`resolveBuiltinRequest` / `venusWrapBody`），插件按同样的规则补齐 `project_id`、`session_id`、`run_id`、`agent_id`、`source` 与按模型家族的 `extra_params`，并做温度、`top_p`、`tool_choice`、`max_completion_tokens`、`cache_control`、Gemini schema 的规范化。细节见 README。
- 另一条 `/zenstudio/api/mcp`（`zmcp_` API Key）只暴露生图/生视频/音频/3D/MCP 工具，没有 chat，本插件不使用它。

## 目录

```
index.mjs            插件入口（config / auth / provider / chat.headers / _internal）
lib/config.mjs       供应商常量、内置模型回退清单、登录 Cookie 名单、超时与缓存参数
lib/cookies.mjs      Cookie 解析、账号序列化、登录完成判定（含 strict 模式）
lib/login.mjs        Edge/Chrome + CDP 浏览器登录（临时 profile、Cookie 轮询、清理）
lib/models.mjs       desktopModels → NovaDesk 模型映射与按账号缓存
lib/request.mjs      Venus 请求体包裹、header 构造、模型家族与推理档规则
lib/errors.mjs       401/403 分类（expired / kept）与错误体
test/                 5 个测试文件、80 项测试
scripts/check.mjs     按 novadesk 方式加载并校验钩子
scripts/diagnose-login.mjs 独立登录诊断，打印 Cookie 名（不打印值）
scripts/probe-user.mjs     用给定 Cookie 探测 /zenstudio/api/user
scripts/try.ps1       在独立 HOME 的沙箱里试加载
README.md             安装、登录、模型、协议、排错、维护
```

## 本机验收记录

| 项目 | 结果 |
| --- | --- |
| `bun test` | 80 项全部通过 |
| `bun scripts/check.mjs` | 通过；入口只导出一个插件函数 |
| 真实浏览器登录 | 已跑通：打开 Edge → 扫码 → 读到 `zaccesstoken` / `zuid` / `zdeviceid` → 校验账号 → 自动关闭并清理临时 profile |
| `novadesk plugin login workrally` | 通过：`✓ signed in to WorkRally · its models are workrally/<model>` |
| `novadesk provider test workrally` | 通过：`✓ chat 3406 ms · hy4-flash` |
| novadesk 内置调试端 | 目录与 git 两种安装方式均可加载 |


## 你需要做的三件事

1. `cd "E:\aiwork\插件\github\WorkRally"`；
2. 在 novadesk 里添加这个目录（或 `novadesk plugin add "<本目录>"`）；
3. 点 `workrally` 那一行的登录按钮，在弹出的那个浏览器窗口里扫码登录。

登录后即可在 Claude Code / Codex 等 Agent 里使用 `workrally/hy4`、`workrally/deepseek-v4.1-flash-official` 等模型。如果账号在设置里点了「重新登录」，用同样方式再登录一次即可。

## 已知限制

- **无额度接口**：WorkRally 的积分只在它自己的桌面端显示，插件不会编造额度窗口。账号卡片会显示组织名、账号名和可用模型数量，该窗口标为 `aside`，不参与路由判断。
- **登录态就是 Cookie**：WorkRally 没有 refresh token；Cookie 失效时插件会通过 `X-NovaDesk-Sign-In: expired` 通知 novadesk 标记账号，重新登录即可恢复。
- **协议未公开**：若 WorkRally 改版导致登录或对话失效，按 README「维护」一节的路径重新核对（解包 app.asar，搜索 `api/llmproxy` / `desktopModels` / `tviLoginCallback` / `VenusStreamInterceptor`）。
- **不覆盖范围**：生图、生视频、音频、3D、画布、知识库这些 MCP 能力不在本插件内（它们走另一套 `zmcp_` 鉴权，且不是对话模型）。