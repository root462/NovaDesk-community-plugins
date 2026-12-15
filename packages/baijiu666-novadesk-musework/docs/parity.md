# MuseWork 原生行为对齐

结论取值：已对齐 / 不适用 / 宿主限制 / 未对齐 / 未实测。证据见 `docs/reverse/2026-12-09-live-probe.md`（2026-12-09 真机）。

| 维度 | 桌面端行为 | 插件行为 | 结论 |
|---|---|---|---|
| 会话生命周期 | 一个对话一个会话，历史由 `session_id` 保存（实测） | 按历史前缀复用 session，只发增量 user 消息；历史改写或复用失败时新建并重发全文；15 分钟空闲 / 最多 32 个（`src/chat.mjs`） | 已对齐 |
| 流式中发消息 | 支持 steer / queue（未核实） | 一次请求一轮，不能中途发消息 | 不适用：宿主每请求一轮 |
| 会话标题 | 客户端生成标题 | 不读写标题 | 不适用：插件直接聊天，宿主不管标题 |
| 历史与上下文 | 服务端保存会话历史 | 不再把多轮合并成一段文本；文本块不支持 `role` 字段（实测会被回显） | 已对齐 |
| 附件 | 支持文件上传（未核实） | 只透传图片；文件被宿主拍平（`src/chat.mjs`） | 宿主限制 |
| thinking | 思考增量 | `reasoning` 事件写 `reasoning_content`（`src/translate.mjs`） | 已对齐 |
| 模型目录 | 目录返回 5 个模型（3 个 Free 不可用），带 rate / supports_images / reasoning_efforts | 全部列出，不可用标 `available:false` + `tag:"订阅门槛"`；`context/output` 用保守值 128000/8192（未实测到该档） | 部分未实测 |
| 图片输入 | 图片随 content 块发送 | `gpt-6-luna` 实测可读图（true）；`deepseek-v4-1-flash` 实测忽略图片（false，`IMAGE_INPUT_UNSUPPORTED`）；3 个 advanced 模型 Free 套餐被降级，未实测 | 逐模型实测 |
| 并发 | 上游 `max_concurrent_sessions=1`（实测） | 每账号闸门按 `quota.max_concurrent_sessions` 限流；清单不写 `maxConcurrency`（实测上限 1） | 已对齐 |
| 工具调用 | 工具来自上游自己的页面 / MCP 目录，`session.idle.stats_delta.tool_calls` 计数服务端工具 | 不转发宿主 `tools`（上游忽略）；服务端工具事件写进 `reasoning_content`，不伪装成 OpenAI `tool_calls`；`capabilities.toolcall=false`（实测） | 上游限制 |
| 生图 | 对话里调 `generate_image`，`component.end(reply)` 返回图片工件（signed URL，7 天）；编辑用 `ref` 指向 `workspace/uploads/<i>` | 目录额外列出 `gpt-image-2`；loader 支持 `/v1/images/generations` 与 `/v1/images/edits`（先上传参考图）；chat 图片工件转 markdown | 已对齐（1K/2K/4K，单张 10–12 积分） |
| 额度 | 积分池与套餐 | 按 8.2 判定表逐窗口判：有总量画条；无总量有剩余给余额窗口（`balance` + 纯数字 `balanceText`）；都缺失给文字窗口。池窗口写 `pool: "积分"`，不写 `aside`（仓内与实测都没有「池耗尽不停账号」的证据，按 8.4 第 9 条保守处理）；主窗口不写 `pool`（`src/usage.mjs`） | 已对齐 |
| 错误与重试 | 业务错误码 | 业务码映射状态码；并发冲突最多重试 3 次；402 带 kept（`src/errors.mjs`） | 已对齐 |
| 会话管理 | 新建、改名、删除、置顶 | 只管理自己建的会话（复用池淘汰时删除） | 不适用 |
| 未用到的网关方法 | `/sessions/{id}/model-selection`、`/credits/ledger` | 只在 `scripts/fingerprint.mjs` 使用 | 不适用 |
