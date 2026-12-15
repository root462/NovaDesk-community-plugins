# Floatboat 模型目录（桌面端 0.7.2）

## 结论

上游没有可用的模型目录接口。目录以桌面端安装包里的官方常量表为准。

| 候选来源 | 结果 | 证据等级 | 证据 |
|---|---|---|---|
| `GET /v1/models` | 404 `feature_not_supported` | 抓包实证 | `captures/models-404.txt` |
| `GET /api/models`（New API） | 需 New API 会话 access token；`sk-` key 回「access token 无效」 | 抓包实证 | `captures/newapi-models-401.txt` |
| `GET /api/pricing` | nginx 404 | 抓包实证 | `captures/pricing-404.txt` |
| `POST /api/config/get-configs` | 只有下载地址与活动配置，无模型目录 | 抓包实证 | `captures/config-keys.txt` |
| 桌面端常量表 | 21 条，含倍率与上下文 | 反编译实证 | `mainRuntime-B-JpHot1.js` 的 `DEFAULT_MODEL_MULTIPLIERS` / `DEFAULT_MODEL_CONTEXT_WINDOWS` / `DEFAULT_MODEL_ALIASES` / `DEFAULT_TEXT_ONLY_MODELS` |

桌面端把这些常量当默认值，可被 feature flag 的 `agent-routing-policy` 覆盖。该远端配置没有对客户端开放的 HTTP 入口（`captures/config-keys.txt`）。

## 对账

上游总数：21
内置目录条数：21
禁用条数：4

21 = 20 个上游模型 id + `auto`。

| # | 上游 id | 显示名 | 倍率 | 上下文 | 视觉 | 状态 |
|---|---|---|---|---|---|---|
| 1 | auto | Auto | 0.1 | 1M | 否 | 可用 |
| 2 | deepseek-flash | DeepSeek-v4.1-flash | 0.1 | 1M | 否 | 可用 |
| 3 | deepseek-v4-pro | DeepSeek-v4-pro | 0.3 | 1M | 否 | 可用 |
| 4 | gemini-3.8-flash | Gemini-3.8-flash | 0.25 | 1M | 是 | 可用 |
| 5 | gemini-3.1-pro-preview | Gemini-3.1-pro | 0.8 | 1M | 是 | 可用 |
| 6 | gemini-4-hydrogen | Gemini-4-hydrogen | 0.6 | 1M | 是 | 需 Pro |
| 7 | gemini-4-argon | Gemini-4-argon | 0.8 | 1M | 是 | 需 Pro |
| 8 | gemini-4-neon | Gemini-4-neon | 1 | 1M | 是 | 可用 |
| 9 | gemini-4-carbon | Gemini-4-carbon | 1.5 | 1M | 是 | 可用 |
| 10 | gpt-6.2-sol | GPT-6.2-sol | 0.8 | 1M | 是 | 可用 |
| 11 | gpt-6.1-sol | GPT-6.1-sol | 0.8 | 1M | 是 | 可用 |
| 12 | gpt-6.2-astra | GPT-6.2-astra | 3.2 | 1M | 是 | 可用 |
| 13 | gpt-6-astra | GPT-6-astra | 4 | 1M | 是 | 需 Pro |
| 14 | claude-fable-5 | Claude-fable-5 | 4 | 1M | 是 | 可用 |
| 15 | claude-opus-5-5 | Claude-opus-5.5 | 1.6 | 1M | 是 | 可用 |
| 16 | claude-sonnet-5-5 | Claude-sonnet-5.5 | 0.8 | 1M | 是 | 需 Pro |
| 17 | claude-opus-4-6 | Claude-opus-4.6 | 2 | 1M | 是 | 可用 |
| 18 | kimi-k3 | Kimi-k3 | 1 | 1M | 是 | 可用 |
| 19 | doubao-seed-evolving | Doubao-Seed-Evolving | 1 | 1M | 是 | 可用 |
| 20 | grok-4.6 | Grok-4.6 | 0.7 | 1M | 是 | 可用 |
| 21 | grok-4.7 | Grok-4.7 | 0.7 | 1M | 是 | 可用 |

排除项：无。本地模型：无。

## 名称

显示名取 `DEFAULT_MODEL_ALIASES`，与桌面端模型选择器一致。`deepseek-flash` 的显示名是 `DeepSeek-v4.1-flash`，id 不是 `deepseek-v4.1-flash`。

旧 id 映射写进 `MODEL_ALIASES`：`lite`/`default` → `auto`，`deepseek-v4.1-flash`/`deepseek-v4-flash` → `deepseek-flash`，`claude-sonnet-5.5` → `claude-sonnet-5-5`，`claude-opus-5.5` → `claude-opus-5-5`，`claude-opus-4.6` → `claude-opus-4-6`，`gemini-3.1-pro` → `gemini-3.1-pro-preview`。

## 上下文与输出

- 上下文：桌面端 `DEFAULT_MODEL_CONTEXT_WINDOWS` 对 21 条全部给 1,000,000。没有多档，取该值。
- 输出：声明为 32,768。**未实测**：两个账号都被上游标记 `newapiBanned`，`POST /v1/chat/completions` 一律 403 `access_denied`（`captures/chat-403.txt`），拿不到 `usage.completion_tokens`。桌面端只为 `claude-fable-5` / `claude-opus-4-6` 预留 128K 输出上下文，未写成 `limit.output`。

## 能力

- 视觉：按桌面端 `textOnlyModels`。该表列出 `deepseek-v4-pro`、`deepseek-flash`、`auto`，其余判为支持图片输入。**未实测**（账号被封，发不了图片请求）。
- 工具：全部填 `toolcall: true`，依据是桌面端所有模型经同一工具层调用（`nativeCapabilities` / 工具目录快照）。**未实测** `TOOL_CALL_START`。
- 附件：宿主 Chat 协议把文件拍平成占位文本，插件不声称支持。

## 需 Pro 的四个模型

`gemini-4-hydrogen`、`gemini-4-argon`、`gpt-6-astra`、`claude-sonnet-5-5`。实测证据：2026-11-20 free 账号各返 200，正文是 `exclusive to Pro`（`docs/live-findings.md` 三节）。插件标 `disabled: true`。

## 运行时刷新

`provider.models` 先按登录账号打 `GET /v1/models`。上游给列表就按上游 id 建表，未收录的 id 也列出（名称=id）。成功缓存 10 分钟。

失败时抛错，宿主日志出现 `provider.models: 上游模型目录不可用：HTTP 404 …`，模型由 `config` 返回的内置目录提供。

不要改回设 `Symbol.for("novadesk.fellBack")`：实测宿主在 `fellBack` 为真时保留旧列表，即使插件已经换成新目录。2026-12-09 从 13 条升到 21 条时，#13 一直不刷新，就是这个标记造成的（`captures/models-404.txt`）。
