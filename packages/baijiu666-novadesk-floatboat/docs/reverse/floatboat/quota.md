# Floatboat 额度（2026-12-09 实测）

## 接口原文

`GET https://floatboat.ai/api/desktop/user/me`，Bearer access token，两个账号都 200。完整响应见 `captures/quota-user-me.json`。

额度相关字段只有两个对象：

| 对象 | 键 | 值（账号 1 / 账号 2） |
|---|---|---|
| `credits` | `state` | `available` / `available` |
| | `remainingCredits` | 448 / 500 |
| | `canUseUnlimitedMode` | false / false |
| | `source` | `newapi` / `newapi` |
| | `refreshedAt` | 时间戳 |
| `billing` | `hasActiveSubscription` | false / false |
| | `membershipLevel` | `free` / `free` |
| | `sourceType` / `planCode` / `expiresAt` | null |
| | `subscription` / `giftCardMembership` | null |
| | `manualSubscription` | `{active:false,expiresAt:null}` |

`credits` 里没有 `total` / `limit` / `used` / `quota` / `balance`。`billing` 里没有套餐总额。账号顶层只有 `newapiUserId` 与 `newapiBanned`。

`GET /api/v1/users/me` 同样只给 `credits.remainingCredits`。

## 其他候选接口

| 接口 | 结果 |
|---|---|
| `POST /api/user/get-user-credits` | 200 `{"code":-1,"message":"no auth, please sign in"}`，要浏览器会话 cookie |
| `POST /api/user/get-user-info` | 同上 |
| `GET /v1/dashboard/billing/subscription`（New API） | `sk-` key 返回 403 `access_denied`（账号被封）；bearer 返回 401 |
| `GET /v1/dashboard/billing/usage` | 同上 |
| `GET /api/user/self`、`/api/user/quota`、`/api/user/dashboard` | `access token 无效`，要 New API 会话 token |
| `GET /api/desktop/user/credits`、`/api/desktop/billing`、`/api/desktop/subscription` | 404 |

`/v1/dashboard/billing/subscription` 是 New API 的标准额度口径（`hard_limit_usd` + `used`）。两个账号都被 `newapiBanned`，本轮**未核实**它是否返回总量。

## 桌面端怎么算

| 位置 | 读取的键 | 行为 |
|---|---|---|
| `mainRuntime-B-JpHot1.js` 的 `UserInfoService` | `user_id` / `email` / `name` / `avatar` / `quota_remaining`（或 `remainingCredits`） | 只缓存剩余值，写入 `cachedCreditBalance.remainingCredits` |
| `renderer/main_window/assets/index-DBiKYwrl.js` 的 `Qai` 组件 | `credits`、`creditsState`、`membershipLevel` | `new Intl.NumberFormat(...).format(credits)`，只显示一个数字；没有分母、没有百分比 |
| 桌面端 `/settings/credits` 路由 | `product-web` 的 `/zh/settings/credits` | 交给网页，网页用会话接口 `/api/user/get-user-credits` |

桌面端主进程没有 `hard_limit_usd`、`used_quota`、`total_quota`、`monthly` 额度常量。`monthly` 的两处命中是 cron 表达式 `@monthly`。

## 结论

接口只给余额，没有总量，也没有已用。桌面端同样只显示一个数字。

`src/usage.mjs` 用余额窗口（宿主 0.1.6037+ 原样显示 `balanceText`）：

```js
{ name: "积分", balance: 448, unit: "积分", balanceText: "448" }
```

`balanceText` 是纯数字文本，不用 `toLocaleString`；`remainingCredits` 是数字，若是带千分位的字符串先按 8.0 归一。余额为 0 也照样显示 `0`。接口没给余额时给文字窗口 `{ name: "积分", unit: "积分", display: "未提供额度数据" }`，不用 `aside` 冒充附加窗口。逐项对照见 `reconcile.md`。

不用固定下限。旧实现的 `limit = Math.max(500, credits)` 是伪造总量：500 只是新手两笔奖励（200 + 300）的合计，不是配额上限。余额正好 500 时旧进度条显示 `0 / 500`（0%），等于谎报「一点没用」；余额 448 显示 `52 / 500`（10%），分母同样没有依据。

将来若拿到真实总量（New API `quota` + `used_quota`，或 `dashboard/billing/subscription` 的 `hard_limit_usd`），按 skill 8.2 反推：

```js
{ name: "积分", amount: total - remaining, limit: total, used: Math.round(((total - remaining) / total) * 10000) / 100, unit: "积分" }
```
