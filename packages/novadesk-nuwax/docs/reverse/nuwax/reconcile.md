# NuwaX 对账与排除清单

对账时间 2026-12-14。代码落点按 `D:\AI\novadesk\novadesk-nuwax` 当前文件行号。

## 1 结论对账

| 结论 | 代码落点 | 一致 | 处理 |
|---|---|---|---|
| 服务端基址 `https://agent.nuwax.com`，路径常量集中 | `package.json` `providers.nuwax.api`、`src/manifest.mjs`、`src/config.mjs` | 一致 | — |
| 鉴权 `Cookie: ticket=<JWT>` + `x-client-type: nuwax` | `src/http.mjs` `ticketHeader` | 一致 | — |
| `code:"4010"/"4011"` → 401 + `X-NovaDesk-Sign-In: expired` | `src/http.mjs` `classify`、`errorResponse` | 一致 | — |
| 额度类 → 402 + `kept`，限流 → 429，其它 4xxx → 400，5xxx → 502 | `src/http.mjs` `classify` | 一致 | 上游状态码不改写 |
| 模型目录 `POST /api/model/list`，以模型名（上游 `model` 字段）为键的对象 | `src/models.mjs` `listModels` | 一致 | 同名 `model` 多条时首条用裸名，其余 `${model}-${上游数字 id}`；键不许是纯数字；非数组下标 |
| 内置快照 + 有账号时实时刷新：有 ticket 先实时拉，失败/无账号回退模块缓存 → 静态快照 | `src/models.mjs` `listModels`、`src/catalog.mjs` | 一致 | 回退时设 `Symbol.for("novadesk.fellBack")` 与 `fellBackWhy`；实时目录为空按失败处理 |
| `api.id` 是上游数字 id 的字符串，不等于键 | `src/models.mjs` `modelEntry`、`src/catalog.mjs` | 一致 | 宿主按 Go `string` 解析 `models.apiId`，写数字直接报 `cannot unmarshal number`；出站 `body.model` 用它，`src/chat.mjs` 的 `Number(model)` 得到 `modelId` |
| `capabilities.toolcall` 恒 false | `src/models.mjs` `modelEntry`、`src/catalog.mjs` | 一致 | 云端智能体自己执行平台工具，插件不转发宿主 tools |
| `limit` 取 `maxContextTokens` / `maxTokens` | `src/models.mjs` `modelEntry` | 一致 | — |
| 能力取 `types` 数组与 `isReasonModel`，`cost` 作倍率 | `src/models.mjs` | 一致 | `reasoning` 取 `isReasonModel===1 \|\| types 含 Reasoning`：平台有 5 条 `types` 带 `Reasoning` 但 `isReasonModel` 为 0（294558、297861、1、23、298148），只读 `isReasonModel` 会漏标；`input.video` 取 `types` 含 `Video`。**不声明 `input.audio`**：宿主把「`input.audio` 为 true 且 `output.audio` 不为 true」判成语音转写，会改走 `/v1/audio/transcriptions`，聊天直接消失；298148 的 `Audio` 只记在这里。`type` 字段语义错乱，不读 |
| 嵌入模型 2 条不列 | `src/models.mjs` `isEmbeddingOnly` | 一致 | 平台无对外嵌入接口，见第 2 节 |
| 建会话 `POST /api/agent/conversation/create {agentId}`，agentId 取 `tenant/config.defaultAgentId` | `src/chat.mjs` `defaultAgentId`、`createConversation` | 一致 | — |
| 聊天 `POST /api/agent/conversation/chat`，SSE 帧 `MESSAGE`/`FINAL_RESULT`/`PROCESSING`/`HEART_BEAT`/`ERROR` | `src/chat.mjs` `eventsOf`、`applyEvent`、`failureOfEvent` | 一致 | — |
| 首帧 `ERROR` / `MESSAGE` `finishReason:"ERROR"` / `FINAL_RESULT` `data.success===false` 判失败：先预读事件，出现正文前就抛错，按真实状态码返回，不开 200 流 | `src/chat.mjs` `primeEvents`、`failureOfEvent`；`src/http.mjs` `classify` | 一致 | 2026-12-14 欠费实证：HTTP 200 + SSE 首帧 `MESSAGE` `finishReason:"ERROR"`，正文是 `模型执行异常…已欠费或周期性用量耗尽`；`MESSAGE` 的 `finishReason:"ERROR"` 不再要求 `finished:true` |
| `modelId` 原样透传，非数字交上游判定 | `src/chat.mjs` `modelIdOf` | 一致 | 不本地 400、不改写成默认模型 |
| 附件 `POST /api/file/upload` + `attachments[{fileKey,fileUrl,fileName,mimeType}]` | `src/chat.mjs` 媒体上传分支、`src/media.mjs` `uploadAttachments` | 一致 | 图片与视频都走同一个上传接口，单条消息 8 个媒体，图片单文件 10 MB、视频 50 MB；实测蓝色图片识别正确（文件名中性）。上传接口接受 `video/mp4`、`audio/wav`，但音频不入聊天：宿主收到 `input_audio` 部件即 400（原因见能力行） |
| 额度 `GET /api/credit/summary` → 四个积分窗口 | `src/quota.mjs` `POOLS` | 一致 | 窗口字段：`totalCredit`→总积分、`subscriptionCredit`→订阅积分、`purchaseCredit`→购买积分、`activityCredit`→活动积分；`manualCredit` 原生页面不展示，不出窗口 |
| 套餐 `GET /api/subscription/my` → `planName` | `src/quota.mjs` `subscriptionOf` | 一致 | 免费版 `endTime` 为 100 年后，不写 `until` |
| 系统提示词由平台下发，插件无注入点 | `package.json` `systemPrompt.source` | 一致 | 不设置首行 |
| 聊天请求不带 `Accept: application/json` | `src/http.mjs` `request` | 一致 | 带上时上游返回 200 + `code:"5000"`，实测对照 |
| `MESSAGE` 帧 `type:"THINK"` 是思考增量，`data.think` 为 null，思考文本在 `data.text` | `src/chat.mjs` `reasoningTextOf`、`applyEvent` | 一致 | 实测 modelId 298240 共 144 个 THINK 帧、149 个 CHAT 帧；294558 共 19 / 89 |

## 2 排除清单

| 项 | 数量 | 原因 |
|---|---|---|
| 嵌入模型 `GLM-Embedding-3`(294513)、`text-embedding-v4`(2) | 2 | 平台无对外嵌入接口，只有知识库内部 `/api/knowledge/document/doc/generateEmbeddings/`；无法实现 `/v1/embeddings` |
| `GET /api/model/providers` 的平台供应商目录 | 539 条 | 平台供应商全量目录，本账号不可选，不是 `provider.models` 来源 |

`provider.models` 条数 = 上游 `POST /api/model/list` 并集 − 嵌入 2 条。`src/catalog.mjs` 是 2026-12-14 实拉快照：15 行 − 嵌入 2 条 = **13 条**。同日 16:52 曾拉到 17 行（15 条）、16:57 16 行（14 条），上游正在滚动调整 Doubao 目录，所以快照条数会随时间变；有账号时按实时目录刷新，无需改代码。键取上游 `model` 字段：`qwen4-max`、`deepseek-v4-pro`、`glm-5.4`、`kimi-k3`、`doubao-seed-2-1-lite-260915` 等；`model` 重复的两组按模型名排序，首条用裸名、其余加 `-<上游数字 id>`，得到 `qwen3.7-plus`（297861）/`qwen3.7-plus-1`/`qwen3.7-plus-23` 与 `deepseek-v4.1-flash-1017`（294558）/`deepseek-v4.1-flash-1017-300431`，键里不出现纯数字。

## 3 模型可调用性实测（2026-12-14，本账号）

| id | name | model | ctx | out | types | rate | 可调用 |
|---|---|---|---|---|---|---|---|
| 300431 | DeepSeek-V4.1-Flash-ali | deepseek-v4.1-flash-1017 | 256000 | 128000 | Text+Reasoning+Image+Video | 0.6 | 通过 9.8s |
| 294558 | DeepSeek-V4.1-Flash | deepseek-v4.1-flash-1017 | 256000 | 128000 | Text+Reasoning+Image | 1.00 | 通过 7.7s |
| 300524 | Qwen4-Max | qwen4-max | 1000000 | 262144 | Text+Image+Video+Reasoning | 4.00 | 通过 53.3s |
| 298240 | DeepSeek V4 Pro | deepseek-v4-pro | 512000 | 384000 | Text+Reasoning | 4.39 | 通过 11.5s |
| 299490 | Qwen3.8-flash | qwen3.8-flash | 1000000 | 128000 | Text+Image+Video+Reasoning | 1.41 | 通过 14.7s |
| 299445 | GLM-5.3-Flash | GLM-5.3-Flash | 512000 | 128000 | Text+Image+Reasoning+Video | 3.14 | 通过 11.1s |
| 300522 | Kimi-K3.1-Pro | kimi-k3.1-pro | 1000000 | 1000000 | Text+Image+Reasoning | 8.10 | 通过 18.5s |
| 300523 | Kimi-K3 | kimi-k3 | 1000000 | 1000000 | Text+Image+Reasoning | 12.00 | 通过 18.0s |
| 297861 | Qwen3.7-Plus | qwen3.7-plus | 256000 | 32000 | Text+Image+Video+Reasoning | 5.53 | 通过 22.9s |
| 1 | Qwen3.7-Plus | qwen3.7-plus | 256000 | 32000 | Image+Text+Video+Reasoning | 5.53 | 通过 20.5s |
| 23 | Qwen3.7-Plus-VL | qwen3.7-plus | 64000 | 4096 | Image+Text+Reasoning+Video | 5.53 | 通过 11.3s |
| 298153 | Doubao-Seed-2.0-mini（已下架） | doubao-seed-2-0-mini-260428 | 256000 | 128000 | Text+Image+Audio+Video | 0.57 | 首测失败（沙箱 OOM），复测通过 9.3s；17:0x 上游下架 |
| 298148 | Doubao-Seed-2.1-lite | doubao-seed-2-1-lite-260915 | 256000 | 128000 | Text+Image+Audio+Video+Reasoning | 1.68 | 旧条目（2.0-lite，4.1s）实测通过；17:00 更名后未复测 |
| 298147 | Doubao-Seed-2.0-pro（已下架） | doubao-seed-2-0-pro-260215 | 256000 | 128000 | Text+Image+Video | 8.89 | 通过 26.3s；17:00 上游下架 |

- 两条 Doubao 首测失败原文：`Compute environment restarted due to out-of-memory, recovering automatically. Please retry later (restarted 1/2 times)`。复测两条均正常回答（mini 首字 9.3 s、lite 首字 4.1 s），判定为上游沙箱瞬时环境错误，当日 14 条对话模型均可调用。
- 2026-12-14 17:00 上游在滚动调整 Doubao 目录：298153 下架、298147 下架、298148 更名为 `Doubao-Seed-2.1-lite`（model `doubao-seed-2-1-lite-260915`，types 新增 Reasoning）。当前快照按 17:00 的实时结果生成，共 13 条。
- 推理模型的思考文本会混在正文增量里输出（如 `The user asks …2`），这是平台行为，插件不改写。

## 4 文案审计

| 文案 | 来源 |
|---|---|
| `所有账号已退出登录，请重新登录` | 宿主约定文案（skill 6.6） |
| `女娲 Nuwax 积分不足：<上游原文片段>` | 本地策略前缀 + 上游原文：额度类错误映射到 402，冒号后是上游原文（`errorResponse` 里截到 400 字符） |
| `模型执行异常，请重试。通常原因可能是您使用的模型服务已欠费或周期性用量耗尽。` | 上游原文（`MESSAGE` 帧 `finishReason:"ERROR"` 的 `text`）：命中 `QUOTA_PATTERN` 的「欠费」「用量耗尽」→ 402 + `X-NovaDesk-Sign-In: kept` |
| `您的积分已用完，请先增购积分` | 上游原文（直连上游的 403 额度错误）：命中「积分已用完」「请先增购」→ 402 |
| `女娲 Nuwax 请求参数不正确` | 本地策略：上游 4xxx 参数错误映射到 400 |
| `女娲 Nuwax 上游返回错误` / `网络连接失败` | 本地策略：5xx 与网络错误 |
| `本插件不提供该接口：<method> <path>` | 本地策略：未实现端点 |
| `登录窗口已关闭，请重新登录` | 本地策略：用户关窗 |
| `没有找到 Chromium 内核浏览器…` | 本地策略：浏览器未安装 |
| `本插件不支持音频输入：宿主会把声明 input.audio 的模型改道成语音转写，因此不对聊天模型声明音频能力` | 本地策略：`input_audio` / `audio_url` 部件直接 400，不发起上传 |
| 其余错误文案 | 上游原文（`code`/`message`）直出 |
