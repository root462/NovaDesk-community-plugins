---
title: 'Tier 4 审计判据改为 head 仓库归属 + 微信告警废弃（2026-12-02）'
description: >-
  2026-12-02 流程体检修复：Tier 4 外部 PR 审计判据从 cindy-default/* 分支名前缀改为 head.repo.full_name 仓库归属（防 fork 借名伪装），
  微信 notify.mjs 告警链路废弃改走 schedule_notify_current_run 桌面通知；上游监控断裂未修
type: project
updatedAt: '2026-12-02T15:40:00Z'
---

## 背景：2026-12-02 流程体检发现的问题

1. **上游监控断裂（未修，搁置）**：Camoufox 上游监控任务（schedule id `6bbccb5f-6cd3-45cd-95a6-89cd9da85b45`）与脚本 `scripts/schedule-checks/watch-camoufox-release.mjs`、基线 `scripts/schedule-checks/camoufox-watch-state.json` 已物理删除。上游 2026-11-22 发布 v159.0-beta.43（含 WebRTC 不泄漏代理真实 IP 修复），插件仍 pin `lib/browser-environment.mjs` 的 `BROWSER_VERSION = "158.0.1-beta.41"`，10 天无人处理。主人本次明确不动上游监控。
2. **微信告警链路断裂**：`~/.gemini/config/sidecars/clean-login-maintainer/` 已删除，`notify.mjs` 不存在，PR #150 的 Tier 4 审计摘要当时只能 GitHub 留痕、微信推送失败。主人决定不恢复微信链路。
3. **Tier 4 审计旁路**：原规则按 `head.ref` 分支名前缀 `cindy-default/` 放行自研 PR；PR #150（外部 fork `Ryzquo/novadesk-clean-login`）借用了 `cindy-default/webkit-sandbox-csp` 分支名，按字面规则可跳过审计，当时靠执行器自行判断兜住。

## 已生效的修复

- **Tier 4 判据改为仓库归属**：`pull_request.head.repo.full_name !== "Gruu6y/novadesk-clean-login"` 即外部 PR 一律进 Tier 4 审计，无论分支名；执行器须用 `gh pr view <N> --json headRepository,headRepositoryOwner` 复核，不只信载荷分支名。同仓库自研 PR 不进审计。
- **通知改走桌面**：异常告警与 Tier 4 审计摘要统一用 `schedule_notify_current_run`（自动化 `notify.desktop=true`），正文第一行注明「Cindy 执行器（clean-login 巡检）」；成功静默。微信双向指令与 `notify.mjs` 单向告警（含 24h contextToken / pending-alerts 补发）整体废弃、不再恢复。
- 同步位置：Cindy 自动化 schedule `ebc2599c-7242-408f-87e0-7695165c6f25` 的 prompt（第一步硬门槛第 4 条、Tier 4、异常通知节）、`docs/auto-maintainer.md`、`docs/cindy-memory/project_clean-login-auto-maintainer-singleline-2026-11-28.md`。

## 遗留（未动）

- 上游 Camoufox 版本监控空缺，v159.0-beta.43 升级未评估（含 WebRTC 代理 IP 泄漏修复）。
- 仓库残留：8 个 `.cindy-worktrees` worktree、7 个 `cindy/sched-*` 本地分支、temp 分支 `cl-merge-release-150`；两份 handoff 文档（`docs/handoff-browser-update.md`、`docs/handoff-install-source-mismatch.md`）接收方是已退出的 agy；`docs/ui-layout-redesign-demo.html` 未跟踪。
