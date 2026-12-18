# @novadesk-community/opencode-workbuddy-auth

WorkBuddy（腾讯 CodeBuddy 旗下桌面智能体）的 NovaDesk / OpenCode 供应商插件，同时支持国内版与国际版两个套餐：

| Provider ID | 版本 | API 地址 |
| --- | --- | --- |
| `workbuddy` | WorkBuddy 国内版（CodeBuddy 套餐） | `https://copilot.tencent.com/v2` |
| `workbuddy-ai` | WorkBuddy AI 国际版 | `https://www.workbuddy.ai/v2` |

本包导出 `WorkBuddyAuthPlugin`（`workbuddy`）与 `WorkBuddyAIAuthPlugin`（`workbuddy-ai`）。

## 登录方式

- **浏览器登录（推荐）**：打开对应版本的腾讯登录页（与 WorkBuddy 桌面版相同），插件会自动轮询 WorkBuddy 获取令牌，最多等待 5 分钟，无需手动粘贴任何内容。
- **复用桌面版登录**：读取本机 WorkBuddy 桌面版已登录的账号文件，每次请求时重新读取，不修改原文件。支持 macOS、Windows、Linux 常见路径；WorkBuddy 5.6 及以上会加密登录文件，此方式会失败并提示改用浏览器登录。
- **API Key**：在对应版本的密钥页面（`https://www.workbuddy.cn/profile/keys` 或 `https://www.workbuddy.ai/profile/keys`）创建，以 `X-API-Key` 与 `Authorization: Bearer` 发送。API Key 不会自动续期，余额与可用模型以 `/v3/config` 返回为准。
- **从文件导入**：可导入 WorkBuddy 桌面版的 `workbuddy-desktop[-ai].info` 登录文件，或包含 `accessToken`/`refreshToken`（或下划线形式）的 JSON。导入后旧设备上的同一登录会被续期登出，请谨慎用于单机迁移。

登录令牌会自动续期：浏览器登录一般在到期前 1 分钟或剩余不足 10 天时刷新；WorkBuddy AI 登录在创建或续期后一年到期。若续期失败，会继续使用旧令牌直至过期，并在 `app.log` 记录警告。

自 0.2.72 起，若 WorkBuddy 明确表示续期已失效（12153、401 上的 `refresh token revoked` 或 `invalid_grant`），该账号会被标记并写入 `state.json`：其请求直接返回 401 且不发送，用量卡片与签到也会提示失效，重启 NovaDesk 后也不会再次尝试；重新登录（换新令牌）后标记清除。网络错误、超时、429 或 5xx 不会标记。

自 0.2.74 起，未发送的应答会附带说明：保留 WorkBuddy 首次拒绝时的原文，并追加 `first at <时间>; not sent to WorkBuddy`，便于在 NovaDesk 路由记录中区分重复拒绝与新的拒绝；首次拒绝本身不带该文字。

### 备份、同步与重装注意

每次续期都会消耗旧 refresh token 并签发新的，因此登录状态**不会**包含在 novadesk 的 Sync、自动备份或普通导出中。如需迁移到新电脑或重装，请先在旧电脑使用「设置 › 同步与备份 › 导出…」，勾选「包含登录信息：订阅账号与插件登录」并在高级选项勾选「把一次只能在一台电脑使用的登录移入文件」；导入只能在一台电脑上进行，且需在刷新令牌失效前完成（通常约 30 天）。

### 企业/团队账号

企业账号会携带 `X-Enterprise-Id` 与 `X-Tenant-Id` 请求头；云端托管企业账号按 WorkBuddy 的 `product.json` 路由到对应企业域名（`.sso.copilot.tencent.com`、`.copilot.qq.com`、`.sso.codebuddy.cn`），腾讯内部 iOA 域名保持 `copilot.tencent.com`。企业自定义模型会排在套餐模型之后显示。自 0.2.74 起，企业自定义模型还会从控制台接口 `GET /console/enterprises/{enterpriseId}/config/models` 读取（`/v3/config` 并非对所有企业都携带），并把其中的 `custom:` 条目追加到列表；该接口失败时保持套餐模型不变。

## 请求与模型

- 普通对话走 `<API>/chat/completions`，仅支持流式（WorkBuddy 不接受非流式请求）。
- **WorkBuddy 国内版的 Claude 模型**改走 Anthropic Messages API（`<endpoint>/v1/messages`，同样仅流式），支持更高思考强度（`output_config.effort`，含 `max`）；其他模型仍走 chat completions。国际版没有 Messages 路由。
- 模型列表优先读取 WorkBuddy `/v3/config`，读取失败时使用内置回退列表。支持上下文长度、最大输出、图片输入与思考等级（`reasoningEffort`）。
- 模型价格按倍率（如 `x0.29`）与限时优惠展示；`deepseek-v4.1-flash` 等免费模型可零扣费使用。
- 支持图片生成与视频生成（由 NovaDesk 网关构造请求，插件负责签名与发送）。
- 支持语音合成（`workbuddy-tts` → `/v1/audio/speech`）与语音转写（`workbuddy-transcribe` → `/v1/audio/transcriptions`），与 WorkBuddy 官方客户端使用相同接口。
- 推理签名（`extra_fields`）会在同一对话、账号与模型内随轮次回传；被服务端拒绝时会自动丢弃并重试。
- 自 0.2.73 起，转发前会先规范化不支持的消息内容片段，避免被 WorkBuddy 拒绝。
- 自 0.2.72 起，请求默认以 WorkBuddy 5.13.1（CLI 2.185.0）身份发送；macOS 上若存在 `/Applications/WorkBuddy.app`，国内版会优先使用本机应用版本。可通过环境变量 `WORKBUDDY_APP_VERSION`、`WORKBUDDY_CLI_VERSION`（国际版为 `WORKBUDDY_AI_APP_VERSION`、`WORKBUDDY_AI_CLI_VERSION`）显式覆盖，非版本号格式的值会被忽略。

### 仅使用免费模型

两个 Provider 在 NovaDesk 各自设置里都有「仅使用免费模型」开关（默认关闭）。开启后模型列表只保留当前免费模型，其他模型请求会返回 `404 model_not_found` 且不会发送，从而避免扣费；价格表读取失败时返回 `503`，不会冒险发送。

### 隐藏 DeepSeek Harness 名称

每个 Provider 默认开启「隐藏 DeepSeek Harness 名称」：从系统提示词和工具描述中去掉 DeepSeek Harness 的标识，降低 WorkBuddy 账号因客户端特征被风控/封禁的风险（是否能完全避免封号尚无定论）。

### 语音与转写

- `workbuddy-tts`：文本按句子切分为 ≤1000 字节发送，返回 16 kHz WAV（请求 `pcm` 时返回 24 kHz PCM16）；`mp3`/`opus`/`aac`/`flac` 实际也会返回 WAV。
- `workbuddy-transcribe`：上传音频文件，`response_format` 支持 `json` 或 `text`；不支持 `verbose_json`、`srt`、`vtt`。
- 开启「仅使用免费模型」后，语音模型不会列出，请求也会被拒绝。

## 额度与用量

- NovaDesk 用量卡片会显示套餐基础额度「Credits」、额外额度「Extra credits」（赠送、充值、活动积分等）以及「Total credits」；企业账号从企业用量接口读取。
- **DeepSeek V4.1 Flash 每日窗口**：该模型有独立的约 1 亿 token/账号/24 小时窗口（计入输入、缓存读取与输出）。国际版会根据本机 `usage.jsonl` 与路由日志估算用量，在卡片显示 `deepseek-v4.1-flash tokens (est.)`；国内版普通情况下只显示 WorkBuddy 明确返回的拒绝及重置时间，也可在 Provider 设置中开启「统计 deepseek-v4.1-flash 每日 token」按本机日志估算（默认关闭，仅适合只通过本机 NovaDesk 使用该账号的场景）。
- 每个模型的价格、上下文、输出上限与免费时段以 WorkBuddy 返回配置为准；遇到 429/额度限制时会按服务端给出的重置时间恢复。

## 每日签到

国内版与国际版均支持每日签到领取积分：在 NovaDesk「设置 › 用量 › 插件」中开启 WorkBuddy 签到开关后，每天可自动签到一次，也可点击「立即签到」。插件先查询活动状态，再按 WorkBuddy 返回的 1001/1002/1003 等结果更新为 `done`、`ineligible` 或 `inactive`。国际版自 WorkBuddy AI 5.12.5（2026-12-15）起支持同一签到接口（插件 0.2.71 起）。

## 常见问题

- **免费模型可用但积分模型报错**：请确认使用的是账号模型列表中的 API ID（例如 `glm-5.3-flash`，显示名是 `GLM-5.3-Flash`），并分别检查账号状态与路由详情。
- **WorkBuddy 5.6+ 桌面版提示加密无法读取**：这是桌面版加密登录文件所致，请改用浏览器登录同一账号；旧条目可在确认新账号模型正常后删除。
- **账号被 WorkBuddy 限制（如错误码 11140）**：属于服务端账户限制，需要按提示在 WorkBuddy 中提交反馈，反复登录或更换模型不会解除。
- **今日免费模型突然不可用**：可能是达到每日 token 窗口或账号侧限制，等待服务端给出的重置时间即可。

## 限制

OpenCode 插件 API 不支持在一个 Provider 下管理多个 WorkBuddy 账号；此能力仅在 NovaDesk 中可用。其他细节与排障说明可参考仓库内插件源码及测试。

## 许可

MIT License。仓库：[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins)
