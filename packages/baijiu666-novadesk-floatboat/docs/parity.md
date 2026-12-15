# 与 Floatboat 桌面端 0.7.2 的行为对齐

| 维度 | 桌面端 | 插件 | 差距 | 结论 |
|---|---|---|---|---|
| 会话生命周期 | 每会话一个 `workspaceId`/`sessionId` 元数据 | 无状态转发，`sessionId` 只用于 FBK1 | 上游不按会话计费 | 不适用 |
| 流式中发消息 | 走 agent 队列 | 宿主透传 | 无 | 宿主限制 |
| 会话标题 | 桌面端自己生成 | 不实现 | 无 | 不适用 |
| 历史与上下文 | 按 1M 窗口压缩 | 发全文，超限由上游报错 | 不做本地压缩 | 未对齐（宿主负责） |
| 附件 | 图片 `image_url`，文件走工具 | 图片透传，文件被宿主拍平 | 文件内容到不了上游 | 宿主限制 |
| thinking | 推理模型返回 `reasoning_tokens` | 原样转发事件 | 无 | 已对齐 |
| 模型目录 | 21 条常量表，可被远端策略覆盖 | 21 条内置表 + 运行时 `/v1/models` 刷新 | 上游无目录接口 | 已对齐（同源） |
| 额度 | `credits.remainingCredits` 只有余额，无总量（`quota.md`） | 余额窗口 `积分 448`（`balance` + 纯数字 `balanceText`）；无余额时「未提供额度数据」 | 桌面端也只显示数字 | 已对齐 |
| 错误与重试 | 401 续期，402 提示充值 | 同上，401 重取 key；403 原样 | 无 | 已对齐 |
| 并发 | 未公开每账号上限 | 不声明 `maxConcurrency` | 无依据，未写，宿主用默认值 | 宿主限制 |
| 会话管理 | 新建/改名/删除 | 不实现 | 无 | 不适用 |
| 未用到的网关方法 | `POST /v1/messages` | 返回 501 | 只做 OpenAI 协议 | 未对齐（宿主只用 chat） |

## 未实测

- `limit.output`：32,768 为保守值，账号封禁测不到 `completion_tokens`。
- `toolcall`：按桌面端统一工具层推断，未测 `TOOL_CALL_START`。
- 视觉：按 `textOnlyModels` 判定，未发图片实测。

## 性能（2026-12-09，本机）

| 段 | 数值 | 来源 |
|---|---|---|
| `config` 钩子（21 条模型建表） | p50 0.031 ms，p95 0.051 ms（300 次） | 本机 bench，`FloatboatPlugin().config()` |
| 目录命中缓存 | 0 次网络请求 | `tests/models.test.mjs`「10 分钟内命中缓存」 |
| 额度 60 秒内重复查 | 0 次网络请求 | `fetchUserCached` |
| 聊天链路本地开销 | 仅 FBK1 公钥（缓存到过期前 2 分钟）与 key 缓存 | `src/gateway.mjs` |

不可压缩：上游推理时间、网关 RTT。

## 生图能力（2026-12-09 核查）

结论：无生图能力。

- 桌面端常量表 21 条（`mainRuntime-B-JpHot1.js` 的 `DEFAULT_MODEL_MULTIPLIERS` 等），全部文本模型；客户端没有生图页面或图片模型。
- `GET /v1/models` 404 `feature_not_supported`；`GET /api/models` 需要 New API 会话 access token。
- 实测 `POST https://newapi.aoe.chat/v1/images/generations`：`gpt-image-2`、`seedream-4`、`dall-e-3` 全部 403 `access_denied`；同一 key 的 `/v1/chat/completions` 也 403（含 fbk1 与裸 Bearer 两种头），说明拒绝在 key/账号级，无法据此区分是否有图片通道。客户端目录没有图像模型，插件不提供生图。
