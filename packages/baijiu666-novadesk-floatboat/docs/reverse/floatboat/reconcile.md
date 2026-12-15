# floatboat 额度对账

结论 / 代码落点 / 一致或不一致 / 处理。

| 结论 | 代码落点 | 一致或不一致 | 处理 |
|---|---|---|---|
| 主源是 `GET /api/desktop/user/me` 的 `credits.remainingCredits`（`credits.source = "newapi"`）；`billing` 只给套餐与到期 | `src/desktop-api.mjs#fetchUser`、`src/usage.mjs#buildUsage` | 一致 | 其它接口（`/api/user/get-user-credits` 要会话 cookie、`/v1/dashboard/billing/*` 对 bearer 401/403）只作核对，不并联出窗口 |
| `credits` 里没有 `total` / `limit` / `used` / `quota`，桌面端也只显示一个数字 | `docs/reverse/floatboat/quota.md` | 一致 | 只用余额窗口；不设假总量 |
| 余额为 0 也照样出余额窗口显示 `0` | `src/usage.mjs#buildUsage` | 一致 | 8.2 第 1 行「余额 0 就显示 0」 |
| 接口没给余额（缺失或归一失败）时给「未提供额度数据」文字窗口 | `src/usage.mjs#buildUsage` | 不一致 → 已改 | 旧实现给 `aside: true` + 「上游没有返回余额」；文案不在判定表内，也把文字窗口当成附加窗口 |
| 余额接受字符串与千分位：先剥货币符号、千分位、空白，`k` / `M` 默认 1024 进制；非有限数按缺失 | `src/usage.mjs#creditAmountOf` | 不一致 → 已改 | 旧实现只接受 `number`，`"448"` 会被判成没有余额；`desktop-api` 的 `numberOrNull` 只处理纯数字字符串 |
| `balanceText` 是纯数字文本，整数不带小数，不用 `toLocaleString` | `src/usage.mjs#creditText` | 不一致 → 已改 | 旧实现 `toLocaleString("en-US")` 输出 `12,996`；8.4 第 7 条禁止 |
| 单位词：接口没有 `unit`，`name` 与 `unit` 都用桌面端与文档的「积分」 | `src/usage.mjs#CREDIT_WINDOW_NAME` / `CREDIT_UNIT` | 一致 | 8.1：接口无此字段时按文档原文 |
| 没有总量与已用，不出 `used` / `limit` / `marker` | `src/usage.mjs#buildUsage` | 一致 | 8.2 第 1 行；不伪造进度条 |
