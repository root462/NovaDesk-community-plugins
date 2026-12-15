# AGENTS.md — novadesk-Floatboat

## 这个仓库在干什么

把 Floatboat 桌面端背后的 New API 网关接进 novadesk。只有一个 provider：`floatboat`。

`index.mjs` 只做装配（`config` / `auth` / `provider` 三个钩子；`chat.headers` / `checkin` 故意不实现），实现全在 `src/`。

## 事实边界（改之前先看这一段）

| 结论 | 可信度 | 来源 |
|---|---|---|
| 登录页 `/desktop-sign-in?state=` | 实测 | 客户端 bundle + 实打 200 |
| 回跳走 `aoe://` 深链 | 实测（推断路径） | `isRegisteredDesktopDeepLinkScheme`、`handleOAuthCallback` |
| `POST /api/desktop/auth/exchange {code,state,deviceId}` | 实测 | 实打返回 `invalid or expired code` |
| `POST /api/desktop/auth/refresh {refresh_token}` | 实测 | 实打；`expires_in=900` |
| `GET /api/desktop/user/me` | 实测 | 实打 200，字段见 `docs/reverse/floatboat/protocol.md` |
| `POST /api/desktop/newapi/key` | 实测 | **必须 POST**，GET 会 405 |
| 网关 `newapi.aoe.chat` 吃 OpenAI 协议 | 实测 | `/v1/chat/completions` |
| 网关鉴权是 FBK1 加密 token | 实测 | 裸 `Bearer sk-` 会被注入维护提示，`Bearer fbk1...` 不会 |
| `POST /api/desktop/key-encryption/public-key` | 实测 | bundle + 实打；HMAC-SHA256 签名，响应是 AES-256-GCM 信封 |
| `/v1/models` 被上游关掉 | 实测 | 404 `feature_not_supported` |
| 模型目录 | 反编译实证 | 桌面端 0.7.2 常量表，21 条；见 `docs/reverse/floatboat/capabilities.md` |
| 积分只有余额 | 实测 | `credits.remainingCredits`，没有总量 |
| 两个账号被网关封禁 | 实测 | `newapiBanned=true`，聊天 403 `access_denied` |
| 本机导入 | 实测（仅 Windows） | `%APPDATA%\floatboat\.floatboat\app.db` 是 SQLCipher；DPAPI → 主密钥 → DB key → v2 token |

改数据前先确认自己在改哪一栏 —— **别把插件常量写成厂商限制**。

## 硬规则

- **不打印 secret**：`sk-`、`access_token`、`refresh_token`、`aoe://…?code=` 一律 redact。
- **不静默降级**：拿不到 key 就抛 401 / 明确错误，不要拿空 key 去打网关。
- **FBK1 失败不阻断聊天**：公钥接口失败或账号没有邮箱时回退裸 `Bearer sk-`。
- **不暴露签到入口**：新手积分是注册后的两笔一次性奖励，不是每日签到；不实现 `auth.checkin`。
- **续期失败要分类**：400/401/403 抛 `signIn="expired"`；网络/5xx 返回 `undefined`。
- **本机导入只读**：只读客户端的 `Local State` / `db-encryption-key.enc` / `app.db`。
- **请求不等本地超时**：聊天链路只跟随宿主 signal，不设自己的超时。
- **渠道元数据只在清单**：名称、官网、api、图标、UA、套餐都从 `package.json` 读，经 `src/manifest.mjs`。
- **模型表永远不能空**：`config` 钩子在未登录时也要有内容。
- **五个模态键必须显式写布尔**：省略 `image` ≠ 不支持图片。
- **改了代码必须 bump `version`**，否则命中 bun 缓存，重打包行为不变。

## 目录

```
index.mjs               三个钩子的装配
src/manifest.mjs        读清单，导出 provider 元数据与图标
src/config.mjs          PATHS、超时、FBK1 签名密钥
src/models.mjs          模型目录、别名、运行时拉取与缓存
src/http.mjs            fetch 封装（错误归一 / JSON Response）
src/desktop-api.mjs     floatboat.ai 桌面端接口与账号缓存
src/auth.mjs            登录编排（拼 state → 换 token → 补齐账号）
src/browser-login.mjs   深链截取（CDP），启动交给 browser-runtime
src/browser-runtime.mjs 统一浏览器运行时（跨插件同字节）
src/gateway.mjs         sk- key 管理 + 聊天转发
src/fbk1.mjs            官方 FBK1 加密鉴权（公钥缓存 / token 生成 / 裸 Bearer 回退）
src/usage.mjs           积分余额窗口
src/signup-credits.mjs  新手积分静默领取
src/client-import.mjs   从本机 Floatboat 客户端导入
src/bulk-import.mjs     批量账号文件解析
src/batch-login.mjs     批量浏览器登录编排
src/export-accounts.mjs 导出账号卡片动作
src/cache-key.mjs       稳定的 prompt_cache_key
scripts/check.mjs       20 项自检
```

## 文档

- [docs/reverse/floatboat/protocol.md](./docs/reverse/floatboat/protocol.md) —— 接口与鉴权
- [docs/reverse/floatboat/capabilities.md](./docs/reverse/floatboat/capabilities.md) —— 模型目录与对账
- [docs/parity.md](./docs/parity.md) —— 11 维对齐
- [docs/live-findings.md](./docs/live-findings.md) —— 实测记录
- [docs/api-map.md](./docs/api-map.md) —— 域名与本地存储索引

## 定义完成

- `node scripts/check.mjs` 绿
- `node scripts/smoke.mjs` 绿
- `node --test tests/*.test.mjs` 绿
- 新增的上游事实要能指出证据（日志行 / 实打返回 / bundle 里的字符串）
