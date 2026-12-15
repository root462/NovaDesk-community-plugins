# Changelog

## 0.2.0 — 2026-11-28

- **包名改成 `@morning-start/agent-workbuddy`**：novadesk 的插件检查要求包名是 `@author/name`（裸名说不清是谁的，发布之后也没法改名）。安装命令因此变成 `novadesk plugin add npm:@morning-start/agent-workbuddy`；旧的 `novadesk-agent-workbuddy` 已标记 deprecated，请改装新包。
- `models.json` 写前重新核对 mtime + size：WorkBuddy 在同步规划期间自己写过这个文件时，这一轮放弃写入，下一轮重新规划（不再可能覆盖应用刚写的内容）。`novadesk-workbuddy restore` 同理，被改过就报 `busy` 让你再来一次。
- 插件加载更稳：数据目录不可写（比如 `~/.workbuddy` 是个文件）时只记日志，不会让插件加载失败。
- 测试 29 个（新增并发写保护、`applyPlan` 正向写入、坏目录加载 3 条）。
- 修好 CHANGELOG 0.1.0 那段的编码（之前被 PowerShell 写成双重编码）。

## 0.1.1 — 2026-11-28

- `bin` 写成 npm 自己会规整成的形式（`cli.mjs`，不再带 `./`），发布时不再有 auto-correct 警告。
- README 的安装说明换成 `npm:` 前缀，并说明为什么（novadesk 会先读社区插件列表，读不到就直接失败）。
- 发布改走 npm **Trusted Publisher（OIDC）**：仓库不再保存 `NPM_TOKEN`，版本照旧带 provenance。
- 内容与 0.1.0 相同，没有行为变化。

## 0.1.0 — 2026-11-28

第一个版本。

- novadesk 的 Agents 页新增 **WorkBuddy (NovaDesk)** 一行：打开即把 novadesk 提供的模型与路由组写进 `~/.workbuddy/models.json`，关掉即撤回。
- 条目按 WorkBuddy 5.11.3 自己的字段规则生成：`vendor: "Custom"`、网关 `/v1` 地址 + `useCustomProtocol: false`、`supportsToolCall/Images/Reasoning`、`reasoning.supportedEfforts`（`none` 折成 `canDisableThinking`）、`maxInputTokens/maxOutputTokens`。
- 台账 `~/.workbuddy/novadesk-local-managed.json`：只改自己写过的条目；novadesk 自带 WorkBuddy 行写的、用户手写的一律跳过；在 WorkBuddy 里手改过的条目保留用户的版本并放弃所有权。
- 每 5 秒同步一次；模型或网关密钥变化即时更新；`models.json` 永远写成条目数组（读到 `{"models": […]}` 这种外壳时先把条目读进来，写回时规整成数组）；解析失败只报状态、不覆盖（容忍 UTF-8 BOM）。
- Library 接入：MCP 服务器写进 `~/.workbuddy/mcp.json`（claude 格式），技能进 `~/.workbuddy/skills`。
- `novadesk-workbuddy setup|status|models|sync|restore` 命令。
- 26 个单元测试，含临时 home 的端到端同步；在隔离的 novadesk 沙箱里验证过打开、同步、关掉的完整回路。