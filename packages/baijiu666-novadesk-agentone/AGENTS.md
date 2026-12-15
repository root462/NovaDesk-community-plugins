# AGENTS.md —— novadesk-AgentOne

AgentOne（`agent-one.dev`）的 novadesk provider。协议全部逆向自
`AgentOne_1.3.1_x64-setup.exe`（Tauri v2 release 1.3.1）并真机验证。

## 命令

```bash
node --test tests/*.test.mjs   # 53 个单测，不联网
node scripts/check.mjs         # 合规自查
node scripts/smoke-live.mjs    # 真机冒烟：读本机钥匙串 → get-session → 额度（不花 credits）
```

## 逆向路径（重来时照着走）

1. `7z x AgentOne_1.3.1_x64-setup.exe` —— NSIS，里面只有一个 `AgentOne.exe`（42.7 MB）。
2. Tauri v2 的前端资源是**逐条 brotli 压缩**存在 `.rdata` 里的。字符串扫不到前端文案就是因为它被压过。
   解法：在 `.rdata` 里找一张 `(ptr, len)` 的 16 字节记录表，每两条是一组
   「`/assets/xxx.js` 路径 + 压缩后的字节」，把整张表走完就有 122 个资源，逐条
   `brotliDecompressSync` 即可（`agentone-reverse/tools/` 里的脚本）。
3. 登录逻辑在解出来的 `index-*.js`：`xO="agent-one-web-auth-token"`、`SO="urn:ietf:params:oauth:grant-type:device_code"`、
   `vu=na({baseURL:"https://www.agent-one.dev", ...})`（better-auth + device-authorization 插件）、
   `Kp` 是 keyring 封装（Tauri 命令 `storage_get_item`/`storage_set_item`）。

## 协议事实（2026-11-29 实测）

| 事项 | 值 |
|---|---|
| 站点 / 网关 | `https://www.agent-one.dev` · `…/api/openai-compat/v1`（OpenAI 兼容） |
| 鉴权 | `Authorization: Bearer <32 位 session token>`；只要这一个头，不需要客户端指纹头 |
| 设备码 | `POST /api/auth/device/code {client_id:"agent-one-desktop"}` → `device_code / user_code / verification_uri_complete / expires_in:1800 / interval:5` |
| 换 token | `POST /api/auth/device/token {grant_type, device_code, client_id}`；未确认时 `400 {"error":"authorization_pending"}`，确认后 `200 {access_token}` |
| 授权页 | `https://www.agent-one.dev/device?user_code=…` |
| 会话 | `GET /api/auth/get-session` → `{session:{expiresAt}, user:{id,email,name}}`；7 天有效，桌面端每次启动会顺延 |
| 额度 | `GET /api/auth/customer/state`（Polar）→ `active_subscriptions[0]` + `active_meters[0]{consumed_units, credited_units, balance}` |
| 模型 | 只有 `agent-one-auto`（客户端静态表：context 100000 / output 32000 / tool_call / attachment / reasoning）。`/v1/models` 是 Next.js 404，没有目录接口 |
| 计费 | 每次调用扣 credits（实测 18+8 token 一次扣 0.4）；免费档 100 credits/月，按 `current_period_end` 重置 |

## 本机导入（钥匙串）

桌面端把同一枚 token 写进两个 key，值一样：

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows | 凭据管理器 generic credential，target `<key>.dev.agent-one`，blob 是 UTF-16LE 的 `"<token>"` | **实测**（`cmdkey /list` 能看到 `LegacyGeneric:target=agent-one-web-auth-token.dev.agent-one`） |
| macOS | Keychain generic password：service `dev.agent-one`、account `<key>` | 按 keyring-rs 约定实现，未在真机验证 |
| Linux | Secret Service（`secret-tool`，属性 `service`+`username` 等几种组合）→ 退 `keyctl`（kernel keyring） | 按 keyring-rs 约定实现，未在真机验证 |

`key` 依次试 `agent-one-web-auth-token`、`AGENT_ONE_API_KEY`；service 试 `dev.agent-one`、`com.agentone.app`。
Windows 必须走 P/Invoke `CredRead`（blob 是 DPAPI 解出来的明文，纯 JS 解不了），用
`powershell -EncodedCommand` 传脚本、目标名走环境变量。
Linux 上 keyring 不可用时，用户可写 `$XDG_CONFIG_HOME/agentone/token` 或设 `NOVADESK_AGENTONE_TOKEN`。

## 五条不能改坏的规则

1. **不伪造 refresh**：AgentOne 没有 refresh_token。续期只有一条路 —— 重读本机钥匙串，且必须是同一个 `uid`。
2. **模型只有一个**：多出来的 id 一律 404（`model_not_found`），别让宿主拿错 id 去打上游。
3. **不给假窗口**：没有 `active_meters` 时不出额度窗口 —— 没有余额、没有上限的行只是空标签。
   有余额但没有上限时给钱包窗口（`balance` + `unit`），宿主会让它参与路由。
   进度窗口照旧必须有有限 `used`，也别在同一张卡片里再单列 `balance`（余额 = 总量 − 已用，会重复成两行）。
4. **5xx 不算登录失败**：设备码轮询里网关抖动要继续等，只有 4xx 的原话、`access_denied`、`expired_token` 才是失败。
5. **不落盘 token**：token 只走 novadesk 的账号存储；日志/测试/文档里只打长度与前缀。

## 与官方客户端的关系

官方客户端是闭源的（`AgentOne-Dev/agent-one-public` 已迁到 `agent-one.dev/github`，只剩 README）。
本插件不注入它的系统提示词、不改它的请求体，只做「登录 + OpenAI 兼容转发 + 额度展示」。
页面路由 `/api/openai-compat/v1` 是公开的 OpenAI 兼容面，按 Bearer 鉴权。

## 维护

- 上游改版后先跑 `node scripts/smoke-live.mjs`：`import → login → usage` 三段都过再看对话。
- 本仓库被 novadesk 以 **path 方式加载**时，运行目录只读：改动请在 `.worktrees/<tag>` 里做，
  写完再合并 —— 边写边触发 host 重启会让账号 401。
- 细节见 `.secrets`-free：任何真实 token 都不进仓库。
