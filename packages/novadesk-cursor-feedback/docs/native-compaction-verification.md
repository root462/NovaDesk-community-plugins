# Cursor 原请求内压缩与 Think 选择验证

验证日期：2026-11-12。安装的 Cursor 版本：3.29.15。修改仅安装在本机，未发布。

## 实际机制

Cursor 客户端将 `/summarize` 与 `/compact` 识别为命令，调用 `triggerManualSummarization`。界面在 Agent 正在工作时拒绝手动命令；其通常路径通过新的 `executeTurn` 执行 `SummarizeAction`，不能据此承诺保留原请求。

原生协议另有当前连接上的 `AgentClientMessage.conversation_action`（字段 4）。`ConversationAction.summarize_action` 为字段 4，`resume_action` 为字段 2。运行时在当前阶段结束后依次处理排队动作，再发送 `TurnEnded`。插件使用这条路径，排入摘要及携带原工具定义的续接动作，不发送新的 `AgentRunRequest`。

本机证据来自：

- `/Applications/Cursor.app/Contents/Resources/app/out/vs/workbench/workbench.desktop.main.js`：命令入口、消息定义、手动摘要入口。
- `/Applications/Cursor.app/Contents/Resources/app/extensions/cursor-local-agent-runtime/dist/main.js`：`Ske` 摘要处理器及排队动作循环。
- `/tmp/cursor-native-summarize/client-evidence.txt`、`runtime-evidence.txt`：本轮提取的相关片段。

## 实测结果

每行是独立测试，不能把所有测试合计说成只付一次费用。账单按实际 conversation ID 和开始时间匹配，按 usageEventId 去重；下表是官方记录的观测值，不是永久结算保证。

| 测试 | 原生 Run | 传输绑定次数 | 工具回传 | 反馈 | 压缩 | 官方事件数 | requestsCosts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Think，不压缩对照 | `014e09393850a9ceace7eb96` | 1 | 1 | complete | 0 | 1 | 2 |
| Think，原生摘要后续接 | `e5657c8af3958cf7693a05ce` | 1 | 2 | continue → complete | 1 | 1 | 2 |
| Think，插件自动触发路径 | `0b40c1ff9060bafb259d234e` | 1 | 2 | continue → complete | 1 | 1 | 2 |
| 桌面端非 Think | `17daf3fea4971c0893ee3d10` | 单一 Run | 2 | continue → complete | 未触发 | 1 | 1 |

两次成功压缩测试均收到原生 `summary_started`、成功的 `summary_completed`、`summary`，随后执行 `probe_echo AFTER_SUMMARY`，完成反馈后返回 `AFTER_SUMMARY_DONE`。测试中未重建 Run，传输对象保持相同。

自动触发测试在独立测试进程内注入 160000/200000 的压力读数，验证生产反馈分支；实际摘要、模型执行、工具回传与账单均为真实请求。没有为该测试填充 160K token，也没有把这项测试说成桌面端真实大上下文压力测试。生产阈值为原生检查点报告的 80%，未降低。

桌面端确认模型菜单同时显示 Think 和非 Think。选择非 Think 后实际发往 Cursor 的模型为 `claude-4.6-opus-high`；两次只读文件工具和两次反馈完成，界面显示“已完成”，仅一个 Run。Think 实际模型为 `claude-4.6-opus-high-thinking`。

官方记录后续复查仍为：三个 Think 测试各一条事件、成本 2。报告：`/tmp/cursor-native-summarize/report-baseline.json`、`report-resume2.json`、`report-automatic.json`、`billing-recheck.json`。

## 自动验证与边界

213 项自动测试通过，涵盖继续任务且达到压力阈值时触发、低压力不触发、complete/needs_user 不触发、重复请求不重复排队、压缩失败不重建，以及模型选择的 thinking 参数固定。

自动压缩发生在反馈决策为 continue 的安全阶段。原生检查点没有用量信息时不猜测压力。上游断线、反馈停止、用户取消或宿主重启仍可结束请求；这些限制不能靠摘要命令消除。Harness 自己的自动压缩继续关闭，避免改写客户端工具历史。

## 单 Agent 插件重启后的桌面压力实测

2026-11-12 21:24 重载插件，随后在 DeepSeek Harness 桌面新建独立会话 `cfb12551-3b3b-4b2f-a73b-2cac6ed76570`。仅安装插件文件并重载插件选项，未更改 Harness 配置；配置 SHA256 前后均为 `a090b68b4a52d1372e48b267700110749ca4e43c809593de76772d4e1d9b1267`。

测试真实读取 20 个随机文本文件，每个 129 行，文件之间顺序回传，每两个文件进行一次自动反馈。没有注入压力读数或降低压缩阈值。桌面显示“已完成，用时 8 分 26 秒”，输出 `SINGLE_AGENT_DESKTOP_DONE`。

- 唯一 Run：`0f2ef8927fa714ee1b057738`，实际模型 `claude-4.6-opus-high`（非 Think）。
- 20 次 read 调用、20 次结果回传，全部调用 ID 属于该 Run；没有委派工具调用或子 Agent 创建事件。
- 10 轮 feedback，最终 complete；评审模型为已配置的 `codex/gpt-6.1-sol`，其调用独立于 Cursor 请求计费。
- 第 14 个文件后排队原生摘要；日志记录同 Run 的两次 `compaction-completed`（21:34:07、21:35:13）。插件只排队一次摘要，不能把两次完成事件都归因于插件主动触发。压缩后继续执行剩余读取并结束；最终摘要续接重复输出了一次完成总结，没有重复读文件或新增 Run。
- 只有一次 run-opened。结束后官方账单匹配结果为一条事件、requestsCosts = 1，无额外 Cursor 请求。
- 证据：`/tmp/cursor-single-agent-desktop/report.json`、`events.jsonl`、`run.log`、`billing-snapshots.jsonl`。

这证明本次桌面执行路径通过，不代表任意时长与网络条件下永不结束。这轮测试当时没有覆盖超过十分钟的 Harness 定期时间上下文；该问题的后续修复和长时验证见下节。禁止委派已在插件端过滤 subagent、subagent_fork、workflow、send_message，并经原生工具目录测试验证；不会取消重启前已有的其他会话子任务。

## Harness 十分钟时间消息续接修复

Harness 将定期时间快照追加在工具结果后，旧实现只识别末尾工具结果，因而把此请求归类为 historical native calls。在桌面端不提供会话选择键时，旧实现会打开第二个 Run。修复限定于自动反馈插件路径：识别完整三行时间快照，验证前面的原生工具批次及完整历史，在原工具结果中附上带标注的时间原文，并保留客户端原始历史用于下一步校验。时间信息没有被丢弃，也没有作为新的 AgentRunRequest 提交。

回归测试使用真实时间快照格式和空会话选择键。临时副本移除修复后出现两个 run-opened，断言 `Expected length: 1 / Received length: 2`；恢复后通过。另验证重传不重复提交、变更时间的重传被拒绝、后续历史仍能继续、原 owner 丢失时不重开、文本数组形式、初始时间快照与真正新用户回合。完整套件 217 项通过，0 失败。证据 `/tmp/cursor-time-exact-red.log`、`/tmp/cursor-time-green.log`、`/tmp/cursor-time-full.log`。

首轮长时桌面测试（会话 `30375fde-8a86-4171-a279-9402cf2da0b0`，Run `0d3280e6adbfe768942adfe7`）被宿主重启中断，不能算通过：2026-11-12 21:47:54 NovaDesk 自动将 WorkBuddy 插件从 0.2.30 更新到 0.2.31，重启共享宿主；21:47:59 返回 owner unavailable 409，没有自动重建。此前为 24 次工具结果、5 次反馈，官方一条事件成本 1。此限制发生在插件进程之外，本次没有更改 NovaDesk 更新设置或 Harness。

第二轮桌面测试已通过，2026-11-12 21:49:32 至 22:03:10，界面显示“已完成，用时 13 分 38 秒”（事件时间 818.351 秒）。会话 `6466ee12-fcbb-48a8-b7e1-52e5d0e8f0d5`，唯一 Run `ba2b8e0b98443c772142b6fc`，实际模型 `claude-4.6-opus-high`（非 Think）。

- 24 个压力文件全部按 129 行读取，另读取计时脚本一次；25 次脚本调用（初始化及步骤 1–24）。总计 50 次工具调用与回传，全部同一 Run。
- 最后计时结果为 724.22 秒；12 轮 feedback，最终 complete。没有委派工具调用或子 Agent 事件。
- 21:57:03 排队压缩，21:58:35 和 22:03:01 记录同一 Run 的两次原生压缩完成事件；只有一次插件主动排队。压缩后的工具继续正常执行。
- Harness 在第 43 步真实注入时间消息，距初始时间快照 617.253 秒（10 分 17 秒）。21:59:49 插件记录 time-context-resumed，原 owner 不变，随后又完成 8 次工具调用以及后续反馈。模型在桌面回复中明确引用了更新后的时刻，证明时间内容没有被丢弃。
- 只有一次 run-opened；结束后官方匹配记录仍为一条事件、requestsCosts = 1、无 token 计费事件。失败首轮与成功第二轮是两个独立测试，各有一条计费记录，不能将整次调试过程描述成合计一次收费。
- Harness 配置 SHA256 前后相同，仍为 `a090b68b4a52d1372e48b267700110749ca4e43c809593de76772d4e1d9b1267`。仅插件实现和文档被修改，修复已加载在本机，未发布。

结构化证据保存在 [time-context-desktop-verification.json](time-context-desktop-verification.json)；原始会话和观察快照位于 `/tmp/cursor-time-desktop-2/`。原 Run 仍依赖其宿主存活，外部自动更新或重启共享宿主的限制没有在本次插件修改中消除。
