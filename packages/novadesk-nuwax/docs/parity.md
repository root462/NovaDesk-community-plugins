# 原生行为对齐（女娲 Nuwax 3.3.0 桌面端与站点）

结论只用四值：已对齐 / 不适用 / 宿主限制 / 未对齐。证据按本仓库当前行号，协议结论见 `docs/reverse/nuwax/`。

| 维度 | 桌面端行为 | 插件行为 | 差距 | 结论 | 证据 |
|---|---|---|---|---|---|
| 会话生命周期 | 一段对话固定一个云端会话 | novadesk `sessionID` → 云端 `conversationId`，映射落盘到 `<配置目录>/novadesk/nuwax-sessions.json`（单文件 500 条，按 `at` 最旧淘汰；上游报会话不存在时删该条并重建） | 无 | 已对齐 | `src/chat.mjs` `conversationKey`、`conversationOf`、`rememberConversation`、`forgetConversation`；`protocol.md` §5 |
| 流式中发消息 | 桌面端同一会话内可继续输入 | 平台无 steer / queue / 中断接口，插件不支持发消息中追加 | 平台限制，插件不实现中断 | 未对齐 | `protocol.md` §5 请求体字段全集没有 steer 类字段；`/chat/stop/{id}` 是停止整轮，见本行下方「未用到」 |
| 会话标题 | 桌面端可改会话标题 | 插件只做聊天，宿主不管标题 | 无 | 不适用 | 宿主契约：标题由宿主管理 |
| 历史与上下文 | 桌面端每轮把会话历史放在服务端 | 同会话只发增量；新会话把历史压成文本（末 20000 字符）随首条消息发；超出上下文交上游报错，不在本地裁剪 | 映射缺失或被淘汰时才靠压缩历史近似续聊 | 已对齐 | `src/chat.mjs` `historyText`；`tests/properties.test.mjs` P4 |
| 附件 | 桌面端可传图片与文件 | 图片与视频 `POST /api/file/upload` 后随 `attachments` 送上游；音频部件 400 拒绝（见模型目录行）；PDF / Office 被宿主 Chat 协议拍平成占位文本 | 文件内容宿主不传给插件 | 宿主限制 | `src/media.mjs` `contentParts`、`uploadAttachments`；`protocol.md` §5 |
| thinking | 桌面端展示流式思考 | `MESSAGE` 帧 `type:"THINK"` 的增量映射到 `reasoning_content` | 无 | 已对齐 | `src/chat.mjs` `reasoningTextOf`、`applyEvent`；`reconcile.md` §1 |
| 模型目录 | 桌面端读 `/api/model/list` | 内置快照（13 条）+ 有账号时实时刷新，回退缓存再回退快照；键取上游 `model` 字段（重名首条裸名、其余加 `-<数字 id>`），`api.id` 为数字字符串；`reasoning` 取 `isReasonModel===1` 或 `types` 含 `Reasoning`；`input` 声明 text/image/video | 快照需随上游大改时重新生成；宿主 `MODALITIES` 有 text/image/audio/video/pdf 五种，但插件只声明 text/image/video——`input.audio` 会把聊天判成语音转写并改道 `/v1/audio/transcriptions`，平台也没声明 pdf | 已对齐 | `src/models.mjs` `listModels`/`buildCatalog`、`src/catalog.mjs`；`reconcile.md` §1、§2 |
| 额度 | 桌面端显示积分与套餐 | `credit/summary` 四个积分窗口 + `subscription/my` 套餐名 | `manualCredit` 原生页面不展示，不出窗口 | 已对齐 | `src/quota.mjs:5` `POOLS`、`:25` `subscriptionOf`；`protocol.md` §6、§7 |
| 错误与重试 | 桌面端按错误码提示 | 上游状态码与原文原样返回，401/402 带 `X-NovaDesk-Sign-In`，不自动重试；首帧错误（`ERROR` / `finishReason:"ERROR"` / `FINAL_RESULT success=false`）在开流前判失败，按真实状态码返回 | 不重试是为避免双倍扣费 | 已对齐 | `src/chat.mjs` `primeEvents`、`failureOfEvent`；`src/http.mjs` `classify`、`errorResponse`；`reconcile.md` §1、§4 |
| 会话管理 | 桌面端可新建、改名、删除、置顶 | 插件不实现改名、删除、置顶 | 无 | 不适用 | 宿主只透传 `sessionID` |
| 未用到的网关方法 | 桌面端用于续流、停止、授权 | 插件不调用：`/api/agent/conversation/delete/{id}`、`/chat/stop/{id}`、`/chat/permission-request/response`、`/chat/sub/{id}`、`/message/list` | 无 | 不适用 | `protocol.md` §5「删除会话」「重连续流」；`docs/reverse/nuwax/endpoints.json` 同名 path 条目 |

`capabilities.toolcall` 恒为 `false`：云端智能体自己执行平台工具，宿主 tools 不会被转发（`protocol.md` §5 无可传 tools 的字段）。
