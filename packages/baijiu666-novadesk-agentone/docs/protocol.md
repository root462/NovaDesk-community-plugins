# AgentOne 协议事实

来源：2026-11-29 对 `AgentOne_1.3.1_x64-setup.exe`（Tauri v2）的逆向与真机实测。

## 客户端与网关

- 前端资源（122 个 asset）从 exe 里 brotli 解出，登录逻辑在 `index-*.js`。
- 官方客户端对 `https://www.agent-one.dev` 用 better-auth，插件列表里有
  `@better-auth/device-authorization`。
- 客户端里的 provider id 是 `agent-one`。模型 id 带前缀 `agent-one.`。
- 网关是 `https://www.agent-one.dev/api/openai-compat/v1`（OpenAI 兼容，Bearer）。
- 实测 `/models` 是 Next.js 404，所以模型表只能静态写死。
- 客户端模型表硬编码一个条目：
  `mh["agent-one"].models.auto = { id: "agent-one-auto", name: "Default",
  limit: { context: 100000, output: 32000 } }`。

## 端点

```
POST /api/auth/device/code    { client_id: "agent-one-desktop" }
     → { device_code, user_code, verification_uri, verification_uri_complete,
         expires_in: 1800, interval: 5 }
POST /api/auth/device/token   { grant_type, device_code, client_id }
     → 400 {"error":"authorization_pending"} 直到用户确认，然后 200 { access_token }
GET  /api/auth/get-session    Bearer token
GET  /api/auth/customer/state Bearer token
```

- `grant_type` 是 RFC 8628 的 `urn:ietf:params:oauth:grant-type:device_code`。
  客户端里这个常量名是 `SO`。
- 客户端打开授权页的地址是 `https://www.agent-one.dev/device`。
- 设备码默认：`expires_in=1800`、`interval=5`。

## 模型行为

- `agent-one-auto` 是网关里的自动路由：请求被派给上游某个模型
  （实测被派到 `nvidia/nemotron-3.5-lightning-free`），响应里的 `model`
  字段是上游 id，不是 `agent-one-auto`。
- 每次请求扣 credits（实测 18+8 token 的调用扣 0.4 credits），不是免费模型。
- 客户端给它标 tool_call / attachment / reasoning，输入模态 text+image+file。
- cost 给 0 是因为计费在 credits，不是按 token 计价。
- 上游对未知模型回 400 `Model unavailable`；按 novadesk 语义应映射 404。

## 登录态

- 登录等价于一枚 better-auth session token：32 字符（160 位随机串），
  实测有效期 7 天。
- 客户端每次启动都会 `GET /api/auth/get-session`，better-auth 会顺延会话。
  所以只要桌面端还在用，本机导入拿到的 token 一直有效。
- better-auth 在会话不存在时也可能回 200 + null。
- 只有 `200` 且响应带 `user` 才算有效。`200` 加 `null` 视为失效。
- 站点不返回 `refresh_token`。桌面端启动时的会话顺延是唯一的续期来源。
- 归一化认这些输入：裸 token、JSON 字符串 `"abc"`、带引号/换行的粘贴、
  `{ access_token | token | key | value }` 形状的对象 JSON。

## 本机导入

- 前端 `Kp` 是钥匙串封装，走 Tauri 命令 `storage_get_item` / `storage_set_item`
  → Rust `src/keyring.rs`，service 用应用 identifier `dev.agent-one`。
- 存进去的 key 有两个，值完全相同（同一枚 session token 的 JSON 字符串）：
  `agent-one-web-auth-token`（登录态本体）与 `AGENT_ONE_API_KEY`（provider 配置）。
- Windows 实测（cmdkey /list）：
  `LegacyGeneric:target=agent-one-web-auth-token.dev.agent-one`，
  `LegacyGeneric:target=AGENT_ONE_API_KEY.dev.agent-one`。
  Windows 目标名是 `<user>.<service>`，blob 是 CredWriteW 写的 UTF-16LE，
  内容形如 `"<32 字符 token>"`（JSON 字符串）。
- macOS / Linux 用 keyring-rs 的对应后端：Keychain 的 generic-password
  （service = dev.agent-one、account = key）/ Secret Service（同样两个属性）。
- 安装包里还有 `com.agentone.app`，作为兜底 service。
- 只能走 P/Invoke：CredRead 拿到的是 DPAPI 解开后的明文 blob，纯 JS 无法解密。
  用 `-EncodedCommand` 传脚本（UTF-16LE base64），目标名走环境变量避免注入。
- macOS `security` 退出码 44 = item could not be found。
- Linux 依次尝试 Secret Service（secret-tool 的多组属性）与 kernel keyring（keyctl）。

## 额度

`GET /api/auth/customer/state` 返回 Polar 的 customer 结构。2026-11-29 实测（免费账号）：

```
active_subscriptions[0] = { status:"active", amount:0, currency:"usd",
                            recurring_interval:"month",
                            current_period_end:"2026-12-29T06:20:00.779466Z",
                            cancel_at_period_end:false }
active_meters[0]        = { consumed_units:0.4, credited_units:100, balance:99.6 }
```

- 免费档 100 credits/月，按自然月重置；每花一次都累加 `consumed_units`。
- 进度窗口必须有有限的 `used`；只有余额没有上限时给钱包窗口（`balance`），没有 meter 时不出窗口。
