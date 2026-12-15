# 2026-12-09 真机实测（目录 / 图片 / 并发 / 会话）

账号：33***@qq.com（Free 套餐）。只记脱敏结论，无 token、密码、uid。

## 1. 登录

- `https://museai.im/login` 是两步式：第一步 `input#login-email-continue` + `#login-agreement` + `button[type=submit]`（Next）；第二步 `input#login-password` + 同一勾选框 + 同一提交按钮（Sign In）。
- 页面对「邮箱 + 给定密码」的真实提交两次都被拒（Turnstile token 已由页面取得并随请求发送）：

```http
POST /api/v2/auth/sessions
{"identity":"<email>","password":"<11 chars>","captcha_token":"<turnstile token>"}
HTTP/1.1 401
{"code":"USER_INVALID_CREDENTIALS","fields":null,"message":"Invalid email or password","result":"error"}
```

- `GET /api/v2/auth/human-verification` → 200 `{"data":{"enabled":true,"site_key":"0x4AAAAAAFR4Sb7AvkMmhFZI"},"result":"ok"}`。
- 结论：密码登录不可用，按规则停止重试、未绕过。最终登录态来自用户在 novadesk 里走插件「浏览器登录」（`src/browser.mjs`，一次性 profile + CDP）。

## 2. 模型目录（为什么只有 2 个）

`GET /api/v1/sessions/models?locale=zh-CN` → 只有 `data.models`、`data.default_basic`、`data.default_advanced`，无 `total` / `cursor` / `has_more`，共 **5** 个。
`limit=200`、`all=true`、`include_hidden=true`、`page=2`、`type=chat`、`category=basic|advanced`、`agent_id=…` 都返回同一 5 个；`/api/v1/models`、`/api/v1/agents/{id}/models`、`/api/v1/plans/models`、`/api/v1/subscription/models`、`/api/v2/sessions/models` 全 404。无分页、无第二目录。

| key | category | available | credit_usage_rate | supports_images |
|---|---|---|---|---|
| gpt-6.2-astra | advanced | false | 4 | true |
| gpt-6.2-sol | advanced | false | 1 | true |
| gpt-6.1-terra | advanced | false | 0.5 | true |
| gpt-6-luna | basic | true | 0.3 | true |
| deepseek-v4-1-flash | basic | true | 0.3 | true |

条目字段：`key`、`name`、`description`、`category`、`available`、`credit_usage_rate`、`is_new`、`supports_images`、`reasoning_efforts`、`default_reasoning_effort`；无 context / output。
`default_basic=deepseek-v4-1-flash`，`default_advanced=gpt-6.1-terra`。`GET /api/v1/agents` 的 `agent.model` 是 `{"provider":"azure","vendor":"openai","model":"gpt-6.1-sol"}`（该 id 不在目录）。

**为什么之前只有 2 个**：旧代码把 `available === false` 的 3 个 advanced 模型过滤掉了。现在全部列出，不可用标 `available:false` + `tag:"订阅门槛"`，不拦截请求（上游静默降级）。

## 3. 图片输入（64×64 纯红 PNG，问「这张图是什么颜色？只回答颜色词」）

请求形状同 `docs/REQUEST-CHAINS.md` §5：`content:[{type:"text"},{type:"image",image:{source:{data,media_type}}}]`。

| 请求 model_key | HTTP | 回答 | 答对 | credits | 上游实际模型 |
|---|---|---|---|---|---|
| gpt-6.2-astra | 200 | 红色 | 是 | 3 | deepseek-v4-1-flash-261017（降级） |
| gpt-6.2-sol | 200 | 红色 | 是 | 3 | deepseek-v4-1-flash-261017（降级） |
| gpt-6.1-terra | 200 | 白色 | 否 | 4 | deepseek-v4-1-flash-261017（降级） |
| gpt-6.1-sol | 200 | 红色 | 是 | 3 | deepseek-v4-1-flash-261017（降级） |
| gpt-6-luna | 200 | 红色 | 是 | 4 | gpt-6-luna |
| deepseek-v4-1-flash | 200 | 「没成功加载到这张图…看不到颜色」 | 否 | 8 | deepseek-v4-1-flash-261017 |

结论：`gpt-6-luna` 由本模型直接答对 → `input.image=true`；`deepseek-v4-1-flash` 直接请求忽略图片 → `false`（目录 `supports_images:true` 与实测冲突，以实测为准）；3 个 advanced 在 Free 被降级，未实测。扣费与 `session.idle.stats_delta.credits`、`/api/v1/credits/balance` 差值一致。

## 4. 并发阶梯（默认模型 deepseek-v4-1-flash，单字 prompt，每档 3 轮）

| 档位 | 成功/请求 | 平均延迟 | 结果 |
|---|---|---|---|
| 1 | 3/3 | 3824 ms | 全部成功 |
| 2 | 3/6 | 1617 ms | 每轮 1 成功 + 1 个 `CONCURRENT_SESSION_LIMIT_EXCEEDED` |
| 4 / 8 | 未测 | — | 第 2 档已失败，取前一档停止 |

```json
{"code":"CONCURRENT_SESSION_LIMIT_EXCEEDED","message":"Concurrent session limit reached","fields":{"current_concurrent_sessions":1,"max_concurrent_sessions":1,"max_concurrent_tasks":1}}
```

`GET /api/v1/subscription` 的 `quota`：`max_concurrent_sessions=1`、`max_concurrent_tasks=1`。上游确实按 1 限制，与接口值一致。清单不写 `maxConcurrency`；插件用每账号闸门按 quota 限流。

## 5. 会话与多轮

同一 session 两轮：第 1 轮 `content:[{type:"text",text:"我叫小明。请只回复：收到"}]` → 「收到」；第 2 轮只发 `content:[{type:"text",text:"我叫什么名字？只回答名字"}]` → 「小明」。
结论：上游按 `session_id` 保存历史；文本块里的 `role` 字段不被识别（会被当正文回显）。插件因此按历史前缀复用 session、只发新增 user 消息；历史改写或复用失败时新建并重发全文。
