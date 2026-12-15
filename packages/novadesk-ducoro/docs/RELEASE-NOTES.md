Harden sync status reporting, backup and option validation, secret redaction, page-service lifecycle, and plugin UI responsiveness while expanding regression coverage.

## Changed

- Report `mcp`, `skills`, `connection`, and `models` as `pending` whenever operations are paused, blocked, conflicted, or incomplete, preserve retry schedules and full skill scans across scoped or superseded rounds, and parallelize skill pruning, bundle scanning, and preview fingerprinting.
- Enforce strict option allowlists and prototype-key checks, reject symlinked backups and skill artifacts, write page tokens and sync-lock owners atomically, and broaden secret redaction to `--api-key`, `--token`, `--key`, `--secret`, `--password`, `--flag=value`, and `--header` values.
- Apply HTTP header and request timeouts in the page service, enforce pending `restore-review.json` pauses on `api/operations` and `api/retry-failed`, require revision checks for snapshot rollbacks, validate backup IDs and checksums, prune older non-retained backups on import, and keep read-only backup exports outside the write lock.
- Reuse fresh inventory snapshots for previews and comparisons, poll live progress only while the progress panel is open with error backoff, display single-Bot `skillsScope` assignments in the plugin UI, improve keyboard focus preservation and High Contrast toggle styling, and support `--lang=<value>` in `diagnostics-cli.mjs`.

## Fixed

- Sync per-Bot `botModels` overrides even when no global default model is set, pass empty `--model` and `--models` flags when clearing connection models, handle missing or `null` manual capability references without throwing, clear stale `modelMigration` records on disconnect or disabled model sync, and compare nested `modelPreference` objects canonically.
- Honor `syncLibraryMcp: false` consistently, clean up unreferenced MCP credentials on revocation or Bot deletion, recover timed-out skill imports with unknown outcomes, avoid writing skill artifacts during `dryRun`, fix subagent recovery CLI invocation (`agent subagents`), prevent `keepExternal` account connector loops, and reject instruction text containing managed block markers.
- Restart in-flight verification when a newer sync finishes, clear cached verification after state backup restores, fix missing `route.models` and `ENOENT` subagent readback checks, ignore `.git` and `node_modules` with nanosecond mtime tracking in watch fallback, wait for in-flight listen/fallback work on stop, and fix Windows `rename` retries, hidden child processes, local-home normalization, and backup folder opening.
- Allow deleting corrupt state backups while preserving retention guards, clean stale `.journal.before-restore` files on restore, keep manual retries intact while operations are paused or unselected, sanitize `api/model-catalog` errors, and return `400` on malformed URLs and `409` on corrupt `restore-review.json`.
- Prevent non-configuration controls from marking settings dirty or overwriting drafts, isolate global busy states from independent actions and confirmation dialogs, cancel superseded Bot inspector and verification requests cleanly, recover from transient initial draft read failures, and update Bot model source labels and localized error messages accurately.

## Maintenance & Dependencies

- Expand automated regression, lifecycle, i18n, and page-service test coverage (`npm test` runs 88 tests).

## Installation & Upgrade

Stop the current plugin host before upgrading. Enter the reference below in **Plugins → Add a plugin**, then open **Ducoro** in the NovaDesk sidebar. You can also extract this release’s source archive and register the folder by absolute path.

```text
github:YE4IM/novadesk-ducoro#v0.4.13
```

Plugin registration, upgrade, and end-to-end sync were not run in this release environment.

## Full Changelog

- [Full Changelog](https://github.com/YE4IM/novadesk-ducoro/compare/v0.4.12...v0.4.13)

---

加强同步状态上报、备份与选项校验、密钥脱敏、页面服务生命周期和插件界面响应，同时扩充回归测试覆盖。

## 行为变更

- 当同步操作处于暂停、阻塞、冲突或未完成状态时，将 `mcp`、`skills`、`connection` 与 `models` 如实标记为 `pending`；跨局部或被取代的轮次保留重试计划与完整技能扫描，并并行执行技能清理、技能包扫描与预览指纹计算。
- 严格校验选项白名单与原型键，拒绝符号链接形式的备份和技能产物，以原子写入保存页面令牌与同步锁所有者信息，并将日志和命令的密钥脱敏扩展到 `--api-key`、`--token`、`--key`、`--secret`、`--password`、`--flag=value` 及 `--header` 参数值。
- 为页面服务增加 HTTP 请求头与请求超时控制，在存在待确认 `restore-review.json` 时同步拦截 `api/operations` 与 `api/retry-failed`，要求快照回滚提供修订号校验，校验备份 ID 与校验和，导入备份时清理旧的非保留条目，并将只读备份导出移出写锁。
- 在预览与对比中复用新鲜的清单快照，仅在展开进度面板时轮询实时进度并支持失败退避，在插件界面展示单 Bot `skillsScope` 分配状态，改善焦点保持与高对比度开关样式，并支持 `diagnostics-cli.mjs` 的 `--lang=<value>` 语法。

## 问题修复

- 在未设置全局默认模型时仍正常同步按 Bot 覆盖的 `botModels`，清空连接模型时显式传递空的 `--model` 与 `--models` 参数，处理缺失或为 `null` 的手动能力引用而不再抛错，在断开连接或关闭模型同步时清理过期的 `modelMigration` 记录，并以规范序列化比对嵌套 `modelPreference` 对象。
- 一致遵循 `syncLibraryMcp: false`，在撤销连接器或删除 Bot 时清理不再被引用的 MCP 凭证，在技能导入超时且结果未知时自动核对恢复，避免 `dryRun` 写入技能产物，修正子代理恢复命令（`agent subagents`），修复账户连接器 `keepExternal` 循环覆写，并拒绝包含托管标记的指令文本。
- 新一轮同步完成后自动重启进行中的读回核验，恢复状态备份后清除旧核验缓存，修复缺失 `route.models` 与子代理文件 `ENOENT` 的读回误判，在轮询回退中忽略 `.git` 和 `node_modules` 并使用纳秒时间戳，停止时等待进行中的监听与回退任务结束，并修复 Windows 下的 `rename` 重试、子进程隐藏、本地目录路径规范化及打开备份目录问题。
- 允许删除损坏的状态备份同时保留受保护条目校验，恢复备份时清理过期的 `.journal.before-restore` 文件，避免暂停或未选中的操作丢失手动重试记录，脱敏 `api/model-catalog` 错误信息，并对畸形 URL 返回 `400`、对损坏的 `restore-review.json` 返回 `409`。
- 防止搜索栏与查看类控件误将设置标为未保存或触发草稿写入，将全局忙碌态与独立按钮及确认对话框隔离，正确中止被新请求取代的 Bot 检查与核验任务，在初始草稿读取瞬态失败后支持写入恢复，并准确刷新 Bot 模型来源提示与本地化错误文案。

## 维护与依赖更新

- 扩充回归、引擎生命周期、本地化与页面服务自动化测试覆盖（`npm test` 共 88 项测试）。

## 安装与升级

升级前停止当前插件宿主。在 NovaDesk 的「插件 → 添加插件」输入下列引用，然后打开侧边栏的「Ducoro」。也可下载本页的源码归档，解压后登记目录的绝对路径。

```text
github:YE4IM/novadesk-ducoro#v0.4.13
```

本次发布环境未运行插件注册、升级和端到端同步。

## 完整变更日志

- [完整变更日志](https://github.com/YE4IM/novadesk-ducoro/compare/v0.4.12...v0.4.13)
