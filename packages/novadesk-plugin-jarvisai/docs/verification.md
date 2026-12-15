# 0.2.0 验证 / Verification

环境 / Environment: Node.js 22.22.1, NovaDesk 0.1.6444, Linux.

54 项离线测试通过：Responses、域名限制、额度、缓存、续期锁与账号校验、双账号独立每日记录、账号独立锁、旧版 uncertain 迁移、无 Key 创建/复用、分页、分组选择、并发登录、未知创建结果和重登录恢复、403/429、验证码、损坏记录。

54 offline tests pass: Responses/origin restrictions, usage/cache, renewal locks/identity, independent account ledgers/locks, legacy uncertain migration, key create/reuse, pagination/group choice, concurrent logins, unknown provisioning/reconciliation, 403/429, CAPTCHA and corrupt state.

检查真实 tarball，确保包含 index、icon、lib、README/LICENSE 和发布文档，不含旧发布目录、凭据或运行记录；在独立 HOME 下通过 NovaDesk CLI 安装并读取选项。

Check the actual tarball for entry/icon/lib/README/LICENSE/docs and exclusion of older releases, credentials and ledgers; install/read options through NovaDesk CLI under an isolated HOME.

旧版本已观察到真实账号额度和今天已签到读数，但不能证明签到由插件完成。0.2.0 新增的真实第二账号登录、创建 Key、自然过期续期及跨日后台签到尚未验收；桌面模型选择器未操作。

A prior version observed real allowance and already-claimed status, which does not establish the plugin performed that claim. New live second-account login, key creation, natural-expiry renewal and cross-day scheduling remain unverified; the desktop picker has not been exercised.

本文件记录发布前验证；实际发布状态见 GitHub Releases、npm 和社区登记。 / This is the pre-release verification record; consult GitHub Releases, npm and the community registry for publication status.
