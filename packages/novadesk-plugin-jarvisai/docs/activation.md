# 本地接入 / Local activation

使用 NovaDesk CLI 安装插件；若已有同名 provider，保留其设置并核对宿主生成的插件 ID。已登录账号沿用 NovaDesk 凭据，不需为升级重新登录。不要直接改 NovaDesk 内部配置或重启 bridge。

Install through NovaDesk CLI. Preserve an existing same-ID provider and inspect the host-assigned plugin ID. Existing sign-ins keep their host credentials and do not need reauthentication for upgrade. Do not edit internal NovaDesk configuration or restart the bridge.

0.2.0 按需迁移旧 state.json 给原账号，原文件保留；新增账号使用单独文件。验证添加第二个账号不会覆盖原账号、用量分开、每日最多一次，并在移除和重新添加后保留防重。

0.2.0 lazily migrates legacy state.json only to its original account, leaving the old file intact. New accounts use separate files. Verify second-account addition preserves the first, allowance separation, once-daily claims and barriers across removal/re-addition.

API key 留空的登录可能创建一把 Key。先复用；只有确无可用 Key 且分组明确时创建。线上测试需用确实需要创建的授权账号，已有 Key 的账号不为测试额外创建。令牌只填 NovaDesk 隐藏字段。

Blank-key login can create a key: reuse first, create only if none is usable and the group is unambiguous. Live creation acceptance must use an authorized account actually needing one, without unnecessary creation for an existing-key account. Tokens go only into hidden NovaDesk fields.

最后核对账号额度和今日签到；今天已签到则只读确认，不重复提交。跨自然日后台调度需要后续观察。

Finally compare allowance and today's check-in. If already claimed, reconcile read-only without another POST. Cross-day scheduling requires later observation.
