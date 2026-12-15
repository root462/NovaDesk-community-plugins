# 实测记录（2026-11-20，本机真实账号）

> 方法：从本机 Floatboat 桌面端 `%APPDATA%\floatboat\.floatboat\app.db` 解出真实凭据，
> 直接打上游接口 + 通过本机 novadesk 0.1.4445 实测。**全部是实测，没有推断。**
> 账号：user@example.com（free，无订阅）。

## 一、凭据是怎么拿到的（不用用户重新登录）

桌面端把登录态存在 SQLCipher 加密的 `app.db` 里，链路是三层：

```
Chromium Local State.os_crypt.encrypted_key
  ──DPAPI(CurrentUser)──► 32 字节主密钥
  ──AES-256-GCM──► 解 .floatboat/db-encryption-key.enc（v10 格式）→ SQLCipher 的 key（64 hex）
  ──SQLCipher──► 打开 app.db
       ├─ user_auth 表：access_token / refresh_token / api_key（v2:nonce:tag:ct，AES-256-GCM）
       └─ db_metadata.credential_master_key_v1（v10 格式）
            ──主密钥 AES-256-GCM──► 44 字符 base64 → 32 字节凭据密钥
                 ──解 v2:──► 明文：JWT access_token、refresh_token、sk- api_key
```

所以插件**可以**做到「从本机客户端导入」，不用弹浏览器。0.1.7 已实现：
用 `@7mind.io/sqlcipher-wasm` 读 `app.db`（WASM，无原生编译），不修改客户端文件。

## 二、user/me 的真实字段

`GET /api/desktop/user/me` 返回 `{code:0,data:{...}}`，data 下：

- `id / name / email / image / isAdmin / canUseUnlimitedMode / newapiUserId`
- **`credits`**：`{state:"available", remainingCredits:195, canUseUnlimitedMode:false, source:"newapi", refreshedAt}`
- **`billing`**：`{hasActiveSubscription:false, membershipLevel:"free", planCode:null, expiresAt:null,...}`

⚠ 之前按 `creditBalance` 猜是错的，真实是 `credits`。已修。
`credits.source="newapi"` 说明**积分就是 New API 的 quota**。

## 三、模型可用性（13 个全扫）

| 模型 | 实测 | 说明 |
|---|---|---|
| lite | 503 upstream_busy | 免费档，但当前上游忙 |
| deepseek-v4.1-flash | 503 upstream_busy | 同上 |
| deepseek-v4-pro | 200 可用 | reasoning 模型（reasoning_tokens） |
| gemini-3.8-flash | 200 可用 | |
| gemini-4-hydrogen | 200「exclusive to Pro」 | **Pro 专属** |
| gemini-4-argon | 200「exclusive to Pro」 | **Pro 专属** |
| gemini-4-neon | 200 可用 | |
| gemini-4-carbon | 200 可用 | |
| gpt-6.2-sol | 200 可用 | reasoning |
| gpt-6.1-sol | 200 可用 | reasoning |
| gpt-6.2-astra | 200 可用 | |
| gpt-6-astra | 200「exclusive to Pro」 | **Pro 专属** |
| claude-sonnet-5.5 | 200「exclusive to Pro」 | **Pro 专属** |

## 四、积分消耗（用户最关心的问题）

用「前后各查一次 `credits.remainingCredits`」的方式实测：

| 调用 | before | after | delta | 说明 |
|---|---|---|---|---|
| gpt-6.1-sol（26 tokens） | 186 | 185 | **1** | 按 token 扣 |
| deepseek-v4-pro（28 tokens） | 185 | 184 | **1** | 按 token 扣 |
| gemini-4-argon（Pro 专属） | 184 | 184 | **0** | 没真正调用模型，只回提示 |
| lite（upstream_busy） | 184 | 184 | **0** | 请求失败，不扣 |

**结论：能用的模型都按 token 扣积分，没有「免费用」的通道。**
不扣分只有两种情况，都意味着**没用上模型**：① Pro 专属被拒之门外；② 上游 busy 失败。

## 五、接入 novadesk 实测

- `novadesk plugin list` → `floatboat (Floatboat, 13 models) signed in as user@example.com` ✓
- 重启后 `GET 127.0.0.1:3425/v1/models` → 出现全部 13 个 `floatboat/*` ✓
- `POST 127.0.0.1:3425/v1/chat/completions`（model=`floatboat/gpt-6.1-sol`）
  → 问「1+1等于几」回答「2」，usage 正常 ✓

## 六、两个上游现象（不是插件 bug）

1. **content 末尾被注入维护提示**：每次响应都带
   `### 💡 Tip: Your current client version will soon stop receiving maintenance...`。
   **根因不是版本落后，也不是少了普通请求头**：网关按 Authorization 方案识别客户端。
   官方桌面端发 FBK1 加密 token（`Bearer fbk1.<header>.<encKey>.<iv>.<ciphertext>.<tag>`，
   token 里带 `appVersion` / `email`）；裸 `Bearer sk-` 会被当成非官方客户端。
   2026-11-23 实测：同一条 `gpt-6.2-sol` 请求，裸 Bearer 带提示；改走 FBK1 后返回纯 `OK`，
   流式 / 非流式都不再注入。
   实现见 `src/fbk1.mjs`（0.1.9）：先 `POST /api/desktop/key-encryption/public-key`
   取 RSA 公钥（请求 HMAC-SHA256 签名 + 响应 AES-256-GCM 信封），每个请求用
   RSA-OAEP(SHA-256) 包 CEK、AES-256-GCM 加密 60 秒 token；公钥缓存，失败回退裸 Bearer。
   只有 sk- key、没有邮箱的账号仍走裸 Bearer，会继续看到这条提示。
   2026-11-23 复查 `release.aoe.chat/latest.yml` / `latest-mac.yml`：最新稳定版仍是 **0.6.7**
   （releaseDate 2026-11-19），插件 UA 也已经是 0.6.7。
2. **access_token 只有 15 分钟**（refresh 返回 `expires_in=900`）。
   novadesk 靠 `auth.refresh` 自动续期；对话本身只用 sk- key，token 过期不影响已发的对话。

## 七、新手积分（2026-11-21，新账号）

`GET /api/v1/users/me/newapi/signup-credits/claim`（与领取同路径）返回：

```json
{
  "campaignKey": "...",
  "stepKey": "day_1",
  "status": "granted",
  "claimable": false,
  "amount": 200,
  "mode": "automatic",
  "startsAt": "...",
  "endsAt": "...",
  "title": "...",
  "message": "..."
}
```

- 首日 200 自动到账（`mode=automatic`，`status=granted`）；
- 次日 300 按**注册满 24 小时**开放（不是自然日）：`endsAt` 之前 `claimable=false`；
- `POST` 同路径、body `{}` 即可领取，**不需要 `day` 参数**（早期 `day=1|2` 的推断作废）。

## 八、长会话与 prompt 缓存（2026-11-23）

- 给 `/v1/chat/completions` 带 `prompt_cache_key` 后，`deepseek-v4-pro`、`gpt-6.2-sol`、
  `gemini-4-neon`、`claude-sonnet-5.5` 均返回 200（后两者是 Pro 专属提示文本），
  网关不会因为未知字段 400。
- `deepseek-v4.1-flash` 当时上游 503 `upstream_busy`，没能复测；它的 context 1,048,563 来自路由组实测记录
  （1,048,563 token 通过、1,048,576 被成员 `CodeArts` 400 拒），不是本插件探测。
- 402 是 newapi 按 `prompt + max_tokens` 的上限成本预授权、余额不够时的拒绝；插件不再自己换号重试，
  交给宿主轮换，并返回可执行提示（压缩会话 / 换长上下文模型 / 领积分）。

## 九、2026-12-09 复查（桌面端 0.7.2）

- 最新桌面端是 **0.7.2**（`release.aoe.chat/Floatboat-Setup-0.7.2-x64.exe`），插件 UA 与 `appVersion` 已同步 0.7.2。
- `/v1/models` 仍是 404 `feature_not_supported`；`/api/models` 需要 New API 会话 access token，`sk-` key 报「access token 无效」；`/api/pricing` 被 nginx 挡成 404；`/api/config/get-configs` 没有模型目录。
- 因此目录以桌面端常量表为准：21 条（20 个上游 id + `auto`），见 `docs/reverse/floatboat/capabilities.md`。旧表 13 条里有 3 个错 id。
- 账号库两个 floatboat 账号都被网关标记 `newapiBanned: true`，`/v1/chat/completions` 一律 403 `access_denied`，本轮无法实测模型能力与输出上限。
