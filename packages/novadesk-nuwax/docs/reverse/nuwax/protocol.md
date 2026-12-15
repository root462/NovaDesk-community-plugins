# NuwaX 3.3.0 协议结论

材料：`C:\Program Files\Nuwax`（Electron 3.3.0，`app.asar` 已解包到 `D:\AI\novadesk\.tmp\nuwax\asar`）、`resources/nuwax-dist`（站点前端 chunk）、本机 `%APPDATA%\Nuwax`、`%USERPROFILE%\.nuwax`。
证据等级：抓包实证（本机 ticket 实际请求）/ 反编译实证（文件:行号）/ 推断。

服务端基址 `https://agent.nuwax.com`（`dist/main/main.js:133` `DEFAULT_SERVER_HOST`）。所有业务接口同域。

## 1 鉴权

| 项 | 结论 | 证据 |
|---|---|---|
| 凭据 | HTTP Cookie `ticket=<JWT>`；同一 JWT 也接受 `Authorization: Bearer` | 抓包实证 |
| JWT | HS256，164 字符，`{jti:uid, sub:手机号, iat, exp}`，7 天；无 refresh | 抓包实证 |
| 必需头 | `Cookie: ticket=…`、`x-client-type: nuwax` | 抓包实证 |
| 未登录 | HTTP **200** + body `{"code":"4010","message":"Not signed in or session expired."}`；`4011` 同类 | 抓包实证 |
| 业务错误 | HTTP 200 + `code`：`0000` 成功；`4000` 参数错；`4010/4011` 登录失效；`4040` 路径不存在；`5000` 服务错 | 抓包实证 |
| 本机存储 | SQLite `%USERPROFILE%\.nuwax\nuwaX.db` 表 `settings`，键 `nuwax.ticket.https://agent.nuwax.com`（明文 JWT）、`auth.account_id="uid:<uid>"` | 实证（本机读取） |

## 2 登录

| 方式 | 请求 | 响应/产物 | 证据 |
|---|---|---|---|
| 验证码·发码 | `POST /api/user/code/send` `{type:"LOGIN_OR_REGISTER", phone|email}` | 无 | 反编译 |
| 验证码·登录 | `POST /api/user/codeLogin` `{code, phoneOrEmail}` | `data.token`（JWT） | 反编译 |
| 密码 | `POST /api/user/passwordLogin` `{phoneOrEmail, password}` | `data.token` | 反编译 |
| 扫码·建场景 | `POST /api/user/qrcode/create` `{}` | `data:{sceneId, pollToken, qrContent, expireSeconds:120}`；`qrContent=https://agent.nuwax.com/qrlogin/<sceneId>` | 抓包实证 |
| 扫码·轮询 | `GET /api/user/qrcode/status?sceneId=&pollToken=` | `data.status` ∈ `WAITING|SCANNED|CONFIRMED|EXPIRED`；CONFIRMED 时 `data.token` 为 JWT | 抓包实证（WAITING） |
| 扫码页 | `GET https://agent.nuwax.com/qrlogin/<sceneId>` | 200 HTML（SPA，展示二维码） | 抓包实证 |
| 登录页 | `GET https://agent.nuwax.com/login` | 200 | 抓包实证 |
| 第三方 IdP | `GET /api/auth/idp/list` | 本租户 `{"items":[],"autoRedirectIdpId":null}` → 无按钮 | 抓包实证 |

扫码轮询间隔 2000ms（`p__Login__index` `Ve=2e3`）。

## 3 账号

`GET /api/user/getLoginInfo` → `data`：`id`(数字)、`uid`(字符串，稳定 id)、`userName`、`nickName`、`avatar`、`phone`、`email`、`status`、`role`。
显示名取 `nickName || userName`；稳定 id 取 `uid`。`auth.user_info.id` 是设备配置 ID（6200），不是账号 ID。

## 4 模型目录

`POST /api/model/list` body `{current:1, pageSize:100}` → `data` 数组 15 条（2026-12-14 18:0x 实拉，`scope:Tenant`；上游在滚动调整 Doubao 目录，条数随时间变，见 `reconcile.md` §2）。分页参数被忽略，总是返回全部。

| 字段 | 含义 |
|---|---|
| `id` | 数字模型 id，聊天请求 `modelId` 用的就是这个（必须 Long） |
| `name` | 显示名 |
| `model` | 上游真实模型名（`deepseek-v4.1-flash-1017` 等），同一 `model` 可有多条 id |
| `types` | `Text` / `Reasoning` / `Image` / `Video` / `Audio` / `TextEmbedding` |
| `isReasonModel` | 1 = 推理模型 |
| `functionCall` | `StreamCallSupported` 等 |
| `maxContextTokens` / `maxTokens` | 上下文上限 / 输出上限 |
| `cost` | 倍率（前端标签「倍率」，`PC.Pages.SpaceLibrary.CreateModel.cost`） |
| `tag` | 动态促销标签（`限时折扣（阿里）`），不写进清单 |
| `apiProtocol` | `Anthropic` / `OpenAI` |
| `dimension` | 仅嵌入模型 |

15 条 = 13 条对话/多模态 + 2 条嵌入（`GLM-Embedding-3` id 294513、`text-embedding-v4` id 2）。嵌入无对外接口（仅 `/api/knowledge/...` 内部使用），不列。

`GET /api/model/providers` 是平台供应商全量目录（15 provider / 539 条），不是本账号可用模型，不列。

## 5 聊天（云端智能体会话）

链路：`POST /api/agent/conversation/create` 建会话 → `POST /api/agent/conversation/chat` 发消息，返回 `text/event-stream`。桌面端同链路（站点前端 → 云后端）。

| 步骤 | 请求 | 说明 |
|---|---|---|
| 默认智能体 | `GET /api/tenant/config` → `defaultAgentId:44` | 抓包实证 |
| 建会话 | `POST /api/agent/conversation/create` `{agentId:44}` | 返回 `data.id`（数字，聊天用）与 `data.uid` |
| 发消息 | `POST /api/agent/conversation/chat` `{conversationId, message, modelId, agentMode:"yolo", debug:false}` | `modelId` 为数字模型 id；`agentMode` 取 `yolo`（自动执行）或 `ask`（逐步确认），前端默认 `yolo`（`4476.575e05aa.async.js` `Cn=sa??"yolo"`） |
| 删除会话 | `/api/agent/conversation/delete/{id}` | 反编译实证 |
| 重连续流 | `GET {chat}/sub/{conversationId}` | 未用 |

请求体字段全集取自站点前端 `210.888edac0.async.js:24066`：`{conversationId, variableParams, message, attachments, debug, selectedComponents, sandboxId, skillIds, selectedDocs, modelId, agentMode}`。

### SSE 帧

每帧 `data:{...}`，`eventType` 取：

| eventType | 内容 |
|---|---|
| `MESSAGE` | `data.text` 为**增量**文本；`data.think` 为增量思考；`data.finished` + `data.finishReason`（`ENDTURN`）表示该条消息结束 |
| `FINAL_RESULT` | `data.success`、`data.promptTokens`、`data.completionTokens`、`data.totalTokens`、`data.outputText` |
| `PROCESSING` | 工具/沙箱步骤，`data.type`（`SandboxStart` 等）、`data.status` |
| `HEART_BEAT` | 心跳，忽略（约 10s 一次） |
| `ERROR` | `data.error` 文案；`{message cannot be left blank.}` 等 |

首字延迟实测 14.9s（新会话）/ 9.3s（同会话第二轮，`FINAL_RESULT` startTime→endTime）；一轮 prompt 约 12082 token（平台智能体系统提示词 + 工具）。扣费流水备注形如 `[女娲][DeepSeek V4 Pro(deepseek-v4-pro)]`，可据此核对 `modelId` 是否生效。

`modelId` 传字符串返回 `4000 JSON parse error: Cannot deserialize value of type java.lang.Long`。不传时用租户默认 `294558`。

### 不可用的直连通道（记录，避免重试）

| 通道 | 结果 | 证据 |
|---|---|---|
| `POST https://nuwax-api.nuwao.com/api/proxy/model/v1/messages` + 用户 OpenApi key `ak-…` | 500 `{"error":{"message":"null"}}` | 抓包实证 |
| 同上 + `ticket`（x-api-key / Bearer / Cookie） | 403 `Invalid API Key` | 抓包实证 |
| `POST /api/proxy/model/v1/messages`（agent 域） | 403 `Invalid API Key` | 抓包实证 |
| `POST /api/temp/chat/completions` | 需要 `chatKey`（公开分享页 `chat-temp/:chatKey` 专用） | 抓包实证 |

模型网关的 `ak-` 是平台按会话下发的一次性密钥（`model_provider.api_key`，只出现在桌面端日志），账号静态材料里取不到。

## 6 额度

`GET /api/credit/summary` → `{totalCredit, subscriptionCredit, purchaseCredit, activityCredit, manualCredit, dailyGiftCredit}`。单位积分；`/api/tenant/config` `creditExchangeRate:1000`（1000 积分 = ¥1）。

`GET /api/credit/batches?pageNum=1&pageSize=5` → 批次：`creditType`、`totalAmount`、`usedAmount`、`remainAmount`、`expireTime`、`remark`。
实测：每日赠 1000（当天 23:59:59 过期）、注册赠 3000（30 天）。`totalCredit = subscription + purchase + activity + manual`（实测成立）。

`GET /api/credit/flows?pageNum=1&pageSize=N` → 扣费流水，`remark` 含模型名。

## 7 套餐

`GET /api/subscription/system/plans` → 免费版 0/`FOREVER`/0 积分；进阶版 19.9、高阶版 49.9、旗舰版 99.9、至尊版 199.9（`MONTH`，积分 20000/50000/100000/200000）。`callLimitCount:-1`（前端只展示，推断不限）。
`GET /api/subscription/my` → `subscriptions[0]`：`planId`、`planName`、`period`、`startTime`、`endTime`、`status`；`currentSubscription` 为 null（不能用它判断有无套餐）。

## 8 用量

`GET /api/user/metric/usage` → `todayTokenUsage{limit:"不限",usage}`、各类新建配额（workspace 10、agent 30、pageApp 20、userApp 5、kb 10、table 30、task 30）、`kb` 存储 10GB、sandbox 内存 8GB。
`GET /api/bill/resource-stat/my-summary` → token 与积分汇总（`totalInputTokens`、`totalOutputTokens`、`totalCreditAmount`、`totalAmount`）。

## 9 已下线 / 不列清单

| 项 | 原因 |
|---|---|
| 2 条嵌入模型（294513、2） | 平台无对外嵌入接口，只有知识库内部 `/api/knowledge/...` |
| `/api/model/providers` 的 539 条 | 平台供应商目录，本账号不可选 |

## 10 首行

聊天走云端智能体会话，`message` 之外没有 system 注入点；平台自带约 12082 token 的智能体提示词（含「女娲」身份）。桌面端 `claude-code` 引擎的首行是 `You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK.`（`claude.exe` 二进制），但插件不经过该引擎，不设置首行。
