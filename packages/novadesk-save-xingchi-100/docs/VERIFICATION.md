# 验证记录

验证日期：2026-11-26（Asia/Shanghai）。包：`novadesk-save-xingchi-100@0.1.0`。通过 GitHub 源码分发，尚未发布 npm。已替换本机旧定制插件，并在同一真实 Codex 会话中完成两次连续自动压缩及恢复验收。

## 源码、打包与隔离宿主检查

| 层次 | 结果 | 说明 |
| --- | --- | --- |
| 源码语法与单元测试 | 15/15 通过 | 精确范围、默认关闭、计数持久化与并发、压缩排除、自定义提示词、摘要原文恢复、无 hook 兜底、私有标记移除和两次窗口切换 |
| 打包内容 | 白名单检查通过 | 仅包含源码、测试、验证脚本、双语文档、示例和许可证；不含状态、运行证据、测试 HOME 或真实配置 |
| 打包后单元测试 | 15/15 通过 | 从实际 tarball 解压后运行，未使用源码目录的测试文件 |
| 实际 NovaDesk 插件加载 | 通过 | NovaDesk 0.1.4526，Bun 1.4.4，macOS；识别异步请求 hook 和 onRequest/onProvider/onEvent/onResponse，无加载错误 |
| 隔离 NovaDesk + 本地模拟上游 | 19/19 通过 | JSON 与 SSE 信号、两次压缩请求路由、新窗口第一条恢复、后续请求、溢出兜底、其他模型和客户端 |
| 用量记录 | 19/19 保留真实值 | 客户端收到的控制值可为 901；NovaDesk usage.jsonl 中每条均为真实输入 10 / 输出 2，HTTP 200 |

隔离验证脚本构造请求、摘要和窗口 ID，以小阈值检查行为；这些 19 项检查没有运行真实 Codex，也没有向真实供应商发请求。它们与下文真实会话验收分别记账。

## 两轮真实 Codex 自动压缩

### 环境和不变条件

- 使用本仓库 GitHub 插件 `github:Moonofweisheng/novadesk-save-xingchi-100`，版本 `0.1.0`，运行源码提交 `4b074cfaa316a696701116cc7f18289b3581b9ad`。文档后续修订不改变这次受测源码版本。
- macOS，NovaDesk `0.1.4526`，Bun `1.4.4`；客户端为 Codex，协议 Responses。
- 旧 `xingchi-round-guard@1.0.1` 已从插件登记移除并保留本地备份；新安装的源码与本仓库逐文件哈希一致。旧版自身的测试不计入以下结果。
- 同一个真实会话持续使用 `group/xingchi-gpt`。普通请求主模型为星驰 `api/gpt-6.1-sol`；`compact=true` 指向 `commandcode/deepseek/deepseek-v4.1-flash`。
- 插件只匹配 `codex` / `responses` / `group/xingchi-gpt`；roundLimit=90、overflowAt=95、contextWindowTokens=256000、compactionRatio=0.95。路由组使用 order / turn，context=256000、compact=200000。
- 全程未手动切模型、未执行手动 `/compact`、未降低阈值、未注入历史或改写守卫状态。两轮通过真实网络请求和工具续接推进。

### 实际结果

下表时间均为 2026-11-26，Asia/Shanghai；连续普通请求数**包含压缩后第一条**。

| 项目 | 第一轮 | 第二轮 |
| --- | --- | --- |
| 触发时守卫计数 | 90/90 | 90/90 |
| 触发前实际输入 | 125148 tokens | 93936 tokens |
| 发给客户端的 total_tokens 控制值 | 243201 | 243201 |
| 客户端记录的有效预算 | 243200 | 243200 |
| 自动压缩请求时间 | 19:19:21.014437 | 19:34:47.071769 |
| 压缩实际执行方 | Command Code / DeepSeek V4.1 Flash，单次尝试，HTTP 200 | Command Code / DeepSeek V4.1 Flash，单次尝试，HTTP 200 |
| 新增原生 compacted 事件时间 | 19:19:37.724 | 19:35:05.768 |
| 第一条普通恢复请求时间 | 19:19:37.768904 | 19:35:05.812412 |
| 第一条恢复的实际执行方 | 直接星驰 / GPT-6.1 Sol，单次 api 尝试，HTTP 200 | 直接星驰 / GPT-6.1 Sol，单次 api 尝试，HTTP 200 |
| 连续普通请求验收 | 12 条全部直接星驰、单次尝试、HTTP 200 | 14 条全部直接星驰、单次尝试、HTTP 200 |
| 新窗口 | 重新建立，bootstrap=0 | 重新建立，观测到 requests=1、bootstrap=0 |

第二轮没有出现“压缩后第一条还先走 DeepSeek”的问题；第一条和其后 13 条普通请求均直接使用星驰。客户端会话事件和 NovaDesk 实际路由顺序已交叉核对，未用其他并发会话的计数或压缩事件作证明。

守卫计数是 `max(previous.requests, historyReplies(body)) + 1`。首次接管第一轮已有真实历史时，初始校正值为 10；不是人工注入历史。第二轮新窗口初始校正值为 0，两次压缩之间可见 82 条已完成普通路由记录。因此 **90/90 不等于 90 条完成的 HTTP 请求**，也不等于用户发言次数；工具历史校正会保守提前保护。

这两轮证明轮次保护可以在实际上下文未到 200K 时触发原生压缩；单独设置 200K token 阈值不能提供同样的轮次保证。触发信号依赖当前 Codex 读取的用量字段和有效阈值，新版本或新配置需重新核对。

### 来源隔离和证据处理

- 替换插件时，提供方配置和全局设置的 SHA-256 未变；其他 5 个插件登记及顺序未变。
- 第二轮开始与结束时，`providers.json`、`settings.json`、`plugins.json` 三项 SHA-256 全部一致。
- 实际安装源码使用完整模型 ID 精确匹配；不匹配模型和客户端另有单元测试及隔离模拟覆盖。没有为本次验收额外向其他来源发送实网请求，不能把它写成其他供应商实测通过。
- 本机保留两轮各自的脱敏验证汇总、连续观测、路由日志和 Codex 原生事件。原始日志包含会话内容或本机路径，不提交到公开仓库；本文公开的是核对后的结果，不包含密钥、账号、会话正文或个人目录。

## 复现

```sh
npm run check
npm run pack:check
NOVADESK_VERIFY_BINARY=/absolute/path/to/novadesk \
NOVADESK_VERIFY_BUN=/absolute/path/to/bun \
npm run verify:novadesk
```

宿主检查会重新打包，从实际包中运行单元测试，然后在隔离配置下启动 NovaDesk 和本机模拟上游。结果写入仓库旁的 `novadesk-save-xingchi-100-validation/`，不会进入仓库或 npm 包。报告与日志属于本地验证产物，不应原样公开，因为其中可能包含本机绝对路径。

## 尚未验证

Windows、Linux、其他客户端/协议、多个网关进程共用状态、其他供应商，以及升级/回滚流程均未完成独立实测。GitHub Actions 文件代表检查配置，实际运行状态应以 Actions 页面为准，不能替代真实 NovaDesk 宿主或 Codex 会话验收。

新使用者应按 [中文 README](../README.zh-CN.md#快速安装与配置) 或 [English README](../README.md#quick-start) 配置自己的专用组，核对客户端阈值，并在同一会话复验两次自动压缩及第一条恢复请求。
