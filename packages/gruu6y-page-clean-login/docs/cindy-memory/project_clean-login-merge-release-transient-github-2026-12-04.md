# merge-release 幂等续跑与瞬时 GitHub 错误（2026-12-04 实测）

## 结论

`scripts/merge-release.mjs` 的版本分配与发布流程可以安全续跑；在 `wait-for-ci` 阶段遇到本机代理的
`CONNECT tunnel failed, response 502` 或 GitHub API 的 `Bad Gateway` 时，先重新读取 PR/branch/check 状态，
确认没有冲突或并发推送，再用同一条命令续跑。脚本会以远端 branch ref 为准，版本行已经是目标版本时复用现有 head，
不会叠加空提交；不得为了越过门禁而 force-push、手动合并旧 head 或改宽测试。

## 为什么记

2026-12-04 PR #163（最终版本 0.3.6）中，本机 HTTPS proxy 间歇 502 让 merge-release 两次在 `wait-for-ci` 停止；
每次重新读取 `gh pr view` / `gh api .../check-runs` / `git ls-remote` 后续跑同一命令，最终正常完成合并、annotated tag
与 publish。`test (macos-latest)` 有一次一直 queued、15 分钟后被 GitHub 标成 cancelled，重跑失败项
`gh run rerun <run-id> --failed` 后通过；这类 queued/cancelled 没有代码日志，不等于测试失败，但仍须拿到绿色 check
后才能继续。merge-release 输出 `STOPPED` 时不要猜状态或改走手动合并；上述动作都是先核对状态、再做幂等重试/重跑。

相关既有环境坑见 `project_clean-login-no-proxy-bun-loopback-2026-12-04.md`：本地全量测试仍要 unset `NO_PROXY`，
但不要用改断言来掩盖代理问题。
