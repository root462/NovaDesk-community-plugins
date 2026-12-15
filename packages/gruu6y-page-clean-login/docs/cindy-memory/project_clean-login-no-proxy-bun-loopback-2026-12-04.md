# 本机 NO_PROXY 让 Bun 绕过显式 loopback 代理（2026-12-04 实测）

## 现象与结论

合并机（Windows, qhl）环境变量 `NO_PROXY=127.0.0.1,localhost,::1` 会让 **Bun 的 `fetch` 对 loopback 目标完全不走代理，即使调用方显式传了 `proxy:` 选项**。后果：仓库全量测试里 `local-proxy-bridge` 的两个 SOCKS5 用例失败——客户端没连上测试用的代理端口而是直连，看起来像产品 bug，实为环境问题。

**修法（本地跑全量测试/merge-release 时）**：unset `NO_PROXY`（其它 proxy 环境变量保留），全量套件即 **1564 pass / 0 fail**（v0.3.5 合并验收实测）。

## 为什么记

- 这不是代码缺陷，**不要**为它放宽或改写 `test/proxy-*` 断言。
- merge-release.mjs 的全量测试阶段在这台机器上会因为这条假失败而停住（v0.3.5 合并时被停了两次才定位到根因）。finisher / 合并方跑脚本前先 `unset NO_PROXY` 或在新 shell 里清掉它。
- 若未来 CI 自托管 runner 搬回 Windows，同样要在 runner 环境里注意这条。

来源：PR #160 合并收尾评论（run notes），2026-12-04。
