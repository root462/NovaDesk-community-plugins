# MuseWork 请求链路全表

> 2026-11-15 真机实测。`BASE = https://museai.im`。
> 每个链路都标了代码位置（`src/` 下的文件）和触发时机。

## 0. 总览

```
novadesk 宿主
   │  ① /v1/models             → provider.models()   → GET  /api/v1/sessions/models
   │  ② /v1/chat/completions   → loader.fetch()      → GET  /api/v1/agents
   │                                                   POST /api/v1/sessions
   │                                                   POST /api/v1/chat/completions (SSE)
   │                                                   POST /api/v1/sessions/{id}/delete
   │  ③ /v1/images/generations → loader.fetch()      → GET  /api/v1/agents
   │                                                   POST /api/v1/sessions
   │                                                   POST /api/v1/chat/completions (SSE，取 reply 图片工件)
   │                                                   POST /api/v1/sessions/{id}/delete
   │  ④ /v1/novadesk/quotas      → auth.usage()        → GET  /api/v1/credits/balance
   │                                                   GET  /api/v1/subscription
   └─ 登录/续期                → auth.methods/refresh → POST /api/v2/auth/sessions（插件不调用）
                                                       POST /api/v1/auth/tokens/refresh
                                                       GET  /api/v1/users/self
```

## 1. 本地链路（不联网）

| 读取 | 文件 | 用途 | 代码 |
|---|---|---|---|
| 设备身份 | `~/.config/novadesk/musework-device.json` | 生成/复用 `X-Device-ID` | `src/device.mjs` |
| 当前账号 | 用户目录 `.musa/active-account.json` | 取 `localScopeId` / `accountId` | `src/auth.mjs` `readLocalAccounts` |
| 账号清单 | 每个候选目录下的 `accounts.json` | 枚举全部账号、跳过 `signedOutAt` | 同上 |
| 登录态 | `.musa/users/<sha256("musa-browser-v1\0"+uid)>/auth-token.json` | `access_token` / `refresh_token` / `expires_at` | 同上 |
| 平台兼容 | Windows `%APPDATA%`/`%LOCALAPPDATA%\MuseWork`、macOS `~/Library/Application Support/MuseWork`、Linux `$XDG_CONFIG_HOME/MuseWork` | Electron 标准 userData 兜底 | `src/device.mjs` `localAppHomes` |
| 旧布局兜底 | `.musa/auth-token.json`、`.musa/users/*/auth-token.json` | 同上 | 同上 |
| 路径覆盖 | `NOVADESK_MUSEWORK_HOME`（单目录）、`NOVADESK_MUSEWORK_USER_HOME`（测试/多用户） | 不设置时用当前用户目录 | `src/device.mjs` |

## 2. 登录链路（二选一）

### 2A. 从本机导入（零输入，支持多账号）

```
扫描 .musa + 各平台 Electron 数据目录
读 active-account.json → localScopeId（当前账号优先）
读 accounts.json → 全部未登出账号
读 users/<hash>/auth-token.json（目录扫描兜底）
  └─ 若 access_token 过期且带 refresh_token：
       POST /api/v1/auth/tokens/refresh
GET  /api/v1/users/self        （校验并取显示名）
→ {type:"success", access, refresh, expires, accountId, uid, metadata}
```

每次点「从本机导入」导入下一个账号；全部导入后再点会提示。

### 2B. 浏览器登录（打开 museai.im）

插件用 `src/browser-runtime.mjs` 启动临时 Chromium profile（`--remote-debugging-port=0`、`--user-data-dir=<tmp>`、
`--disable-blink-features=AutomationControlled`、`--exclude-switches=enable-automation`、`--new-window`），打开 `https://museai.im/chat`。
每 1.5 秒 `GET http://127.0.0.1:<port>/json/list`：端口连续 3 次不可达，或 page 目标连续 3 次为 0，判定用户关窗并结束等待。
启动器进程退出不作为失败判据；只要 `DevToolsActivePort` 出现就继续。登录态优先走浏览器级 CDP：

```js
// ① 浏览器级 WebSocket（/json/version），不 attach 页面、不碰 Runtime 域
Storage.getCookies {} → 找 domain 为 museai.im 的 refresh_token（HttpOnly）
  → POST /api/v1/auth/tokens/refresh 换 access_token

// ② 拿不到 cookie 才回退：页面 Runtime.evaluate 读 localStorage.musa_auth
JSON.stringify({ auth: localStorage.getItem("musa_auth"), uid: localStorage.getItem("musa_uid") })
```

拿到 `access_token` 后 `GET /api/v1/users/self` 校验并组装登录态；`refresh_token` 一起存，
用于续期。`stop()` 在成功、失败、取消、用户关窗四条路径删除临时 profile，不碰用户日常浏览器配置。
可用 `NOVADESK_MUSEWORK_BROWSER` 指定浏览器 exe。

> 协议层等价于 `POST /api/v2/auth/sessions {identity,password[,captcha_token]}`，
> 但插件不碰密码——验证码 / 风控 / OAuth 全交给官方页面。
>
> ⚠ Turnstile 是**风险评分**制：同一出口 IP 连续挑战可能一直不过（实测有时 2s 出 token、
> 有时 35s 超时）。失败时页面显示「人机验证未完成，请重试」，**再点一次「登录」**即可重新发起；
> 持续失败就改用「从本机导入」。

## 3. 续期链路

```http
POST /api/v1/auth/tokens/refresh
Content-Type: application/json
X-Device-Type: desktop
X-Device-ID: <device.id>
Cookie: refresh_token=<refresh_token>
```

```json
{"data":{"access_token":"eyJ…","expires_in":31536000},"result":"ok"}
```

- 旧的 access_token 立即失效（**实测**：之后再用旧 token 会 `USER_INVALID_TOKEN`）。
- refresh_token 不轮转；若响应带了新的 `Set-Cookie: refresh_token` 则采纳。
- 触发：`expires - now < refreshLead`（剩余寿命的一半，最少 1 分钟、最多 24 小时）。
- 多账号：`refreshLead` 按最近 30 分钟活跃账号里**最短**的剩余寿命计算，避免长 token 账号掩盖即将过期的账号。
- 401 → `throw Object.assign(new Error(...), {signIn:"expired"})`；其它错误保持旧 token。

## 4. 模型目录链路

```http
GET /api/v1/sessions/models?locale=zh-CN
Authorization: Bearer <access_token>
X-Device-Type: desktop
X-Device-ID: <device.id>
```

```json
{"data":{
  "models":[{
    "key":"gpt-6-astra","name":"GPT-6 Astra","description":"…","category":"advanced",
    "available":false,"credit_usage_rate":5,"supports_images":true,"is_new":false,
    "reasoning_efforts":["low","medium","high","extra_high","max"],
    "default_reasoning_effort":"medium"
  }],
  "default_basic":"deepseek-v4-1-flash",
  "default_advanced":"gpt-6.1-terra"
},"result":"ok"}
```

插件处理：

- 目录里的模型**全部列出**（2026-12-09 真机 5 个）。`available === false` 的标 `available:false` + `tag:"订阅门槛"`，请求照常发出，由上游静默降级到 `default_basic`（见 `docs/MODEL-FINGERPRINT.md`）。
- 响应没有分页字段；`limit` / `all` / `include_hidden` / `page` / `type` / `category` / `agent_id` 都返回同一批模型。
- 成功缓存 10 分钟（`catalogCache`）；目录故障缓存静态兜底 60 秒，避免每个请求重复等待。
- 目录没有 `context_window` / `max_output_tokens` 字段。插件读取这些字段与常见别名；缺失时用同族保守值
  `context 128000` / `output 8192`。保守值未实测到该档。
- `capabilities.input.image`：目录字段 `supports_images` 为 true，但逐模型以实测为准（`docs/reverse/2026-12-09-live-probe.md`）：
  `gpt-6-luna` 实测答对纯红图 → true；`deepseek-v4-1-flash` 实测忽略图片 → false（代码里 `IMAGE_INPUT_UNSUPPORTED` 覆盖目录字段）；
  3 个 advanced 模型在 Free 套餐下被降级到默认模型，无法实测，保留目录字段并标「未实测」。
- `capabilities.attachment` 固定 `false`：宿主 Chat 协议把文件拍平成占位文本，只有图片走 `image_url`。
- `capabilities.toolcall` 固定 `false`：工具由上游执行，插件不接收客户端工具调用。
- `free` 固定 `false`：目录没有免费模型字段；`rate` 来自 `credit_usage_rate`。

## 5. 对话链路（一次 `/v1/chat/completions` 的完整序列）

```http
GET /api/v1/agents?specialty=all
Authorization: Bearer <access_token>
X-Device-Type: desktop
X-Device-ID: <device.id>
```

```json
{"data":{"agents":[{
  "agent_id":"<agent_id>","name":"MuBear","agent_status":"active",
  "channels":[{"channel_id":"<channel_id>","channel_type":"web"}]
}]},"result":"ok"}
```

→ 取 `agent_id` + 第一个 `channel_type:"web"` 的 `channel_id`（缓存 5 分钟）。

```http
POST /api/v1/sessions
Authorization: Bearer <access_token>
X-Device-Type: desktop
X-Device-ID: <device.id>
Content-Type: application/json

{"agent_id":"…","channel_id":"…","model_key":"deepseek-v4-1-flash","reasoning_effort":"medium"}
```

```json
{"data":{"session_id":"121392…","channel_id":"…","agent_id":"…","title":"Untitled","model_key":"deepseek-v4-1-flash"},"result":"ok"}
```

> 注意：`model_key` 不可用时服务端返回空串，`GET /sessions/{id}/model-selection` 会显示降级后的真实模型。

```http
POST /api/v1/chat/completions
Authorization: Bearer <access_token>
X-Device-Type: desktop
X-Device-ID: <device.id>
Content-Type: application/json
Accept: text/event-stream

{
  "session_id":"…","channel_id":"…","agent_id":"…",
  "content":[
    {"id":"text-1","type":"text","text":"【用户】\n你好"},
    {"id":"image-2","type":"image","image":{"source":{"data":"<base64>","media_type":"image/png"},"title":"image"}}
  ],
  "subscribe_stream":true,
  "model_key":"deepseek-v4-1-flash",
  "reasoning_effort":"medium",
  "user_timezone":"Asia/Shanghai"
}
```

图片限制：单张 data URL 解码后 ≤ 8 MiB，单轮图片总量 ≤ 16 MiB，远程图片 URL ≤ 8192 字符。

SSE 事件序列（真机）：

```
event:user.content        {"content":[…],"question":"…","session_id":"…"}
event:run.start           {"group_id":"…","run_id":"…"}
event:turn.start          {"group_id":"…","id":"…","parent_id":"…","payload":{}}
event:component.start     {"component_type":"reasoning","id":"…","parent_id":"…","payload":{}}
event:component.content   {"component_type":"reasoning","id":"…","payload":{"delta":"…"}}
event:component.start     {"component_type":"reply","id":"…","payload":{}}
event:component.content   {"component_type":"reply","id":"…","payload":{"content_delta":"Hi"}}
event:component.start     {"component_type":"model_request","id":"model:…","payload":{}}
event:component.end       {"component_type":"model_request","payload":{"model_timing":{"model":"deepseek-v4-1-flash-261017","first_token_ms":961,"status":"ok",…}}}
event:component.end       {"component_type":"reply","payload":{"content":"Hi","type":"text"}}
event:turn.end            {"component_type":"AGENT_TURN","id":"…"}
event:run.end             {"group_id":"…","run_id":"…"}
event:session.idle        {"session_id":"…","stats_delta":{"credits":3,…}}
event:error               {"code":"BAD_REQUEST","message":"…"}   ← 出错时
```

插件翻译：

- `reply` 的 `payload.content_delta` → OpenAI `delta.content`
- `reasoning` 的 `payload.delta` → `delta.reasoning_content`
- `component.end(reply)` 的 `payload.content` 只在没有增量时兜底
- `tool_call`：工具由服务端执行，不转成 OpenAI `tool_calls`；`tool_name`、`payload.content` 与 `payload.response` 摘要写进 `reasoning_content`，`finish_reason` 保持 `stop`。
  `component.end(tool_call)` 的 `payload.tool_call` 是上游自己的工具（实测只有 `mcp` / `browser`），同一 payload 已带 `response`（服务端执行结果）。
  客户端 `tools` / `tool_choice` 不被上游解析（2026-12-09 实测：四种形状都忽略，非法类型也 200），插件不转发宿主 tools，见 `docs/reverse/2026-12-09-tools-probe.md`。
- `model_request` / `summary`：不往外发
- `session.idle` → finish chunk + `data: [DONE]`；此前 EOF 视为断流并报错
- `error` → 错误帧 `{"error":{message,type,code,status}}`（HTTP 200 已定）

多轮：`session_id` 在上游保存历史（2026-12-09 实测：同一 session 第二轮不带历史仍能答出上一轮的名字）。
插件按「历史消息哈希前缀」复用 session：命中时只发新增的 user 消息，历史被改写或复用失败时新建 session 并重发全文；
会话池 15 分钟空闲、最多 32 个，淘汰时删上游 session。文本块里带 `role` 等未知字段不被识别，不要用块字段表达角色。

```http
POST /api/v1/sessions/{session_id}/delete
Authorization: Bearer <access_token>
X-Device-Type: desktop
X-Device-ID: <device.id>
```

每轮结束（成功 / 失败 / 取消）都删；删除失败吞掉。客户端取消响应流时会额外 abort 本轮的 `AbortSignal`（`turnController`），让上游 fetch 立即断开，避免模型继续跑完扣积分。

## 6. 额度链路

```http
GET /api/v1/credits/balance
GET /api/v1/subscription
```

```json
// balance
{"data":[
  {"credit_type":"daily","total_credits":100,"remaining_credits":75},
  {"credit_type":"bonus","total_credits":250,"remaining_credits":250}
],"result":"ok"}

// subscription
{"data":{"tier_label":"Free","plan_tier":"free","subscription_status":"",
  "quota":{"daily_credits":100,"max_concurrent_tasks":1,"max_concurrent_sessions":1,
           "max_files_per_upload":3,"max_assistant_seats":1}},"result":"ok"}
```

卡片（`src/usage.mjs`，按 skill 8.2 判定表逐窗口判）：

- 主窗口 `name = unit = 积分`：把有总量的池汇总成一条进度条（`amount = Σ(total-remaining)`、`limit = Σtotal`、`used = amount/limit*100`）；没有总量时给余额窗口 `{ balance: Σremaining, balanceText: 纯数字 }`；一个数值都没有时给文字窗口「未提供额度数据」。
- 池窗口：`daily` → `每日刷新积分`，`bonus` → `奖励余额`，`monthly` → `每月积分余额`，未知类型用原始类型名。有总量画条；无总量有剩余给余额窗口；都没有给文字窗口（「无可用额度」/「未提供额度数据」）。池窗口都带 `pool: "积分"`，不写 `aside`：`/api/v1/credits/balance` 只返回各类型 `total_credits` 与 `remaining_credits`，仓内与实测都没有「某个池耗尽会停账号」的证据，按 skill 8.4 第 9 条保守处理；主窗口不写 `pool`（宿主会把 pool 加在名称前，写了会显示成「积分 · 积分」）。
- 画条窗口不给 `display`；`balanceText` 是纯数字，不用千分位与 `toLocaleString`；缺失值不写 0，也不显示 100% 已用。
- `daily` 带 `resetsAt = 北京时间次日 00:00`；`monthly` 带 `current_period_end`。`plan = tier_label`。缓存 60 秒。

## 7. 宿主侧（NovaDesk → 插件）

| 请求 | 插件入口 | 说明 |
|---|---|---|
| `GET /v1/models` | `provider.models()` + `loader.fetch` | 返回 OpenAI model 列表 |
| `GET /v1/models/{id}` | `loader.fetch` | 返回单个模型；不存在/不可用 → 404 |
| `POST /v1/chat/completions` | `loader.fetch` | 只实现这些和 `/models`，其它 501 |
| `GET /v1/novadesk/quotas` | `auth.usage()` | 积分窗口 |

## 8. 重试 / 并发链路

| 情况 | 行为 |
|---|---|
| `CONCURRENT_SESSION_LIMIT_EXCEEDED`（HTTP 200 + SSE error） | **每账号一个**闸门（`src/semaphore.mjs`，按 JWT uid/账号分桶，limit 优先 `max_concurrent_sessions`，缺失时回退 `max_concurrent_tasks`）。宿主契约里 `maxConcurrency` 是每账号并发，取活跃账号中的最大限额；`maxAccounts` 取活跃账号数。还没发正文时 1s/2s 退避重试，最多 3 次 |
| 并发上限来源 | `GET /api/v1/subscription` 的 `quota.max_concurrent_sessions`。2026-12-09 实测：1 档 3/3 成功（平均 3.8 秒），2 档每轮 1 成功 + 1 个 `CONCURRENT_SESSION_LIMIT_EXCEEDED`（fields 明示 `max_concurrent_sessions=1`），按规则取前一档停止；清单不写 `maxConcurrency`，由每账号闸门限流 |
| 流静默 | 不设本地超时，只跟随宿主 signal。上游一直不返回时保持等待；用户取消立即 abort fetch 并删除会话 |
| 下游慢 | 输出队列满时暂停读取上游，避免整段回答堆在内存；不设本地超时，继续读取后恢复 |
| `401` / `USER_INVALID_TOKEN` | 标记 `session_expired`，宿主换号或要求重登 |
| `402` / 额度用尽 | 原样返回 402，带 `X-NovaDesk-Sign-In: kept`（账号有效，只是没额度） |
| 5xx | 原样透传（502/503），宿主换号 |
| 客户端 abort | 立即 abort 上游 fetch、取消上游流；后台删会话完成后才释放账号闸门；取消后不再重试 |

## 10. 测试脚本额外用的请求

| 脚本 | 额外请求 |
|---|---|
| `scripts/probe.mjs` | 无（走插件自身链路） |
| `scripts/fingerprint.mjs` | `GET /api/v1/credits/ledger?page=1&page_size=5` 看 `resource_details[].model` |
| 指纹取证（一次性） | `GET /api/v1/sessions/{id}/model-selection` 看真实 `model_key` |

## 11. 出站请求头与设备标识

桌面端 chat stream service 的请求头顺序：

```
config.headers（默认空）
→ X-Device-Type: desktop
→ X-Device-ID
→ X-Environment-ID
→ X-Language
→ X-Timezone
→ Accept: text/event-stream
```

- 2026-11-15 实测：缺任何一个都不影响鉴权。插件仍按这个顺序发，减少风控差异。
- 插件只发 `X-Device-Type: desktop` 与 `X-Device-ID`。
- `X-Device-ID` 为空时不发。

设备标识：

- 桌面端 `config.json` 的 `device.id` 是 6 位字母数字，实测 `ZAXfJF`。
- 服务端只把它当「同一个客户端」的标记，不校验格式。
- 插件自己生成并持久化一份，文件是 `~/.config/novadesk/musework-device.json`，权限 0600。
- 同一台机器每次登录必须用同一个设备 ID。换设备会影响会话归属与风控画像。
- 旧版本曾写入主机名与用户名。读取时保留 `id`，清掉这些机器 PII。

## 12. 错误映射

上游错误体形如 `{"code":"BAD_REQUEST","message":"Invalid request. Please check your input."}`，或 `{"code":"USER_INVALID_TOKEN","message":"Invalid or expired token. Please sign in again"}`。

业务码到 HTTP 状态：

| 业务码 | 状态 |
|---|---|
| `INVALID_TOKEN`、`TOKEN_EXPIRED`、`SESSION_EXPIRED`、`UNAUTHORIZED`、`LOGIN_REQUIRED`、`INVALID_CREDENTIALS`、`WRONG_PASSWORD` | 401 |
| `ACCOUNT_BANNED`、`ACCOUNT_DISABLED`、`FORBIDDEN`、`PERMISSION_DENIED`、`NO_PERMISSION`、`PLAN_REQUIRED`、`SUBSCRIPTION_REQUIRED` | 403 |
| `INSUFFICIENT_CREDITS`、`QUOTA_EXHAUSTED`、`BALANCE_NOT_ENOUGH` | 402 |
| `MODEL_NOT_FOUND`、`NO_SUCH_MODEL`、`MODEL_UNAVAILABLE` | 404 |
| `CONCURRENT*`、`CONFLICT*`、`ALREADY_EXISTS` | 409 |
| `TOO_MANY_REQUESTS`、`RATE_LIMIT*`、`THROTTL*` | 429 |
| `TIMEOUT`、`DEADLINE_EXCEEDED` | 504 |
| `BAD_REQUEST`、`INVALID_ARGUMENT`、`INVALID_REQUEST`、`VALIDATION`、`AUDIT`、`CONTENT` | 400（上游声明 422 时保留 422） |
| `INTERNAL`、`UNAVAILABLE`、`SERVICE_ERROR`、`SERVER_ERROR` | 503 |
| 其他 | 502 |

规则：

- 通用 `NOT_FOUND`（会话或资源不存在）不是「模型不存在」。落到 502，避免宿主只搁置模型。
- 端点 404（API 改路径）也改成 502。
- 403 是套餐或账号状态，不是登录失效。插件原样给宿主，不触发换号或续期。
- `FEATURE_DISABLED` 这类 401 不是登录失效。插件按业务码判断，不看 HTTP 状态。
- 非登录问题的 401/403/402 带 `X-NovaDesk-Sign-In: kept`，让宿主保留账号。
- 有业务码时以业务码为准。没有业务码时才看原文里的 `Please sign in again` 等字样。

## 13. 生图链路（对话里的 generate_image 工具）

上游没有独立的图片模型：生图是对话里的服务端工具。真实序列（2026-12-09 实测）：

```
POST /api/v1/sessions            {"agent_id","channel_id","model_key":"gpt-6-luna","reasoning_effort":"low"}   ← reasoning_effort 必填，缺了 400 BAD_REQUEST
POST /api/v1/chat/completions    content:[{type:"text",text:"生成一张 512x512 的红色圆形图片"}]（SSE）
  component.end(tool_call, tool_name:"read")           ← 读 /share/skills/**/image-generation/SKILL.md、gallery.md、craft.md
  component.end(tool_call, tool_name:"generate_image") ← args: prompt/aspect/size/output_path；response: {status:"success",path,media_type,width,height}
  component.end(reply)                                 ← payload 就是图片工件：
      {"type":"image","media_type":"image/png","summary":"…","size":199077,
       "url":"https://assets.muse.ing/…?X-Amz-…&X-Amz-Expires=604800","thumbnail_url":"…"}
POST /api/v1/sessions/{id}/delete
```

插件处理：

- `src/images.mjs` 的 `generateImages` 按上面序列跑一次（或 `n` 次），只认 `component.end(reply)` 里
  `type:"image"` 或 `media_type` 以 `image/` 开头、且带 `url`/`thumbnail_url` 的工件；返回 OpenAI images 形状
  `{created,data:[{url,revised_prompt}]}`（宿主自己重新托管图片，不需要 base64）。
- `index.mjs`：loader 支持 `POST /v1/images/generations` 与 `POST /v1/images/edits`。编辑 = 先把参考图传到
  `POST /api/v1/workspace/files/upload?agent_id=<id>`（multipart：`file`、`path=uploads/<i>.<ext>`），
  再把同一张图随 `content` 发出，模型会自己用 `ref:"/home/user/workspace/uploads/<i>.<ext>"`。
- 目录里额外列出 `gpt-image-2`（`output.image:true`、`output.text:false`、`tag:"10积分/张"`），只加在实时目录，不进静态兜底。
  宿主按 id 命中 `DrawsID` + npm `@ai-sdk/openai-compatible` 才把它放进「图像生成」选择器。
- chat 里选到 `gpt-image-2` 返回 400，并提示改用 `/v1/images/generations`。
- chat 回复里出现图片工件时，`src/translate.mjs` 把它转成 markdown `![摘要](url)`，`finish_reason` 仍为 `stop`。
- 尺寸只能靠 prompt 提要求：上游 `generate_image` 实际用 1K（1024×1024）；宿主侧会按请求尺寸再缩放。
- 尺寸：`size` 只有 1K/2K/4K（1024²、2048²、2176²），精确像素靠 `size`+`aspect`，宿主会再缩放。
- 单张 10–12 积分（1K≈10，2K/4K≈12），耗时 30–55 秒（编辑更慢，实测 47–147 秒）；上游并发仍是每账号 1。
