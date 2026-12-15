# Floatboat 协议（桌面端 0.7.2）

## 域名

| 用途 | 地址 |
|---|---|
| 官网 / 业务后端 | `https://floatboat.ai` |
| 模型网关（New API） | `https://newapi.aoe.chat` |
| 安装包 | `https://release.aoe.chat` |

## 登录与续期

| 请求 | 说明 |
|---|---|
| `GET https://floatboat.ai/desktop-sign-in?state=<uuid>` | 登录页，实测 200 |
| 回跳 `aoe://...?code=...&state=...` | 深链，桌面端注册；`dsagent:` 同样识别（反编译实证） |
| `POST /api/desktop/auth/exchange {code,state,deviceId}` | 换 token，返回 `access_token`/`refresh_token`/`expires_in` |
| `POST /api/desktop/auth/refresh {refresh_token}` | 续期，`expires_in=900`（抓包实证） |

`access_token` 只有 15 分钟。插件按 `expires - 5min` 续期。

## 账号与积分

`GET /api/desktop/user/me`（Bearer access token）返回 `data`：

| 字段 | 含义 |
|---|---|
| `id` / `name` / `email` | 账号 |
| `newapiUserId` | 网关用户 id |
| `newapiBanned` | 网关封禁标记 |
| `credits.remainingCredits` | 剩余积分；**只有余额，没有总量** |
| `billing.membershipLevel` | `free` / `lite` / `plus` / `pro` / `max` |
| `billing.hasActiveSubscription` / `expiresAt` | 订阅状态与到期 |

积分领取：`GET|POST /api/v1/users/me/newapi/signup-credits/claim`。GET 查状态，POST body `{}` 领取。首日 200、次日 300 按注册满 24 小时开放。

## 网关 key 与鉴权

| 请求 | 说明 |
|---|---|
| `POST /api/desktop/newapi/key` | 换 `sk-` key。必须 POST，GET 返回 405 |
| `POST /api/desktop/key-encryption/public-key` | 取 FBK1 公钥。HMAC-SHA256 签名请求，响应是 AES-256-GCM 信封 |

FBK1 token 形如 `Bearer fbk1.<header>.<encKey>.<iv>.<ciphertext>.<tag>`，60 秒有效，payload 带 `rawApiKey`、`email`、`appVersion`、`sessionId`。裸 `Bearer sk-` 会被网关注入维护提示。取公钥失败或账号没有邮箱时回退裸 Bearer。

## 模型网关

| 请求 | 结果 |
|---|---|
| `POST /v1/chat/completions` | OpenAI 协议；SSE 或 JSON 原样转发 |
| `POST /v1/messages` | Anthropic 协议（插件不实现） |
| `GET /v1/models` | 404 `feature_not_supported`（抓包实证） |

模型目录没有接口，见 `capabilities.md`。

## 错误码

| 上游 | 插件 |
|---|---|
| 401 | 先换 key 重试；仍 401 返回 401 + `x-novadesk-sign-in: expired` |
| 402 | 402 `insufficient_quota`，附上游原文 |
| 403 `access_denied`（账号被封） | 原样 403 |
| 429 / 5xx | 原样返回，交给宿主换账号 |

## 本机客户端

`%APPDATA%\floatboat\.floatboat\app.db` 是 SQLCipher。密钥链：`Local State` 的 `os_crypt.encrypted_key` → DPAPI → `db-encryption-key.enc` → SQLCipher key → `user_auth` 表。插件只读，不修改。

## 证据

- 安装包 `Floatboat-Setup-0.7.2-x64.exe`（`resources/app.asar` → `.vite/build/mainRuntime-B-JpHot1.js`）
- 抓包：本目录 `captures/`
