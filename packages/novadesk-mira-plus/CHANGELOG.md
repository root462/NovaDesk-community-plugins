# 更新记录

## 0.3.1 — 2026-12-11

- 清理仓库内的第三方署名与关联链接；保留功能代码。


## 0.3.0 — 2026-12-11

- 包名改为 `novadesk-mira-plus`，显示名 `Mira Plus`（GitHub 仓库同名）。


## 0.2.8 — 2026-12-11

- 插件与供应商显示名改为「Mira」。

- 插件图标改用 Mira 桌面安装包 Mira.exe 的 256px 官方图标（RT_ICON 提取，data URI）。


## 0.2.7 — 2026-12-11

- 补上插件图标（novadesk.icon，Mira 官方图形），卡片与发现页显示图标。


## 0.2.6 — 2026-12-11

- 修复登录页不回调：`loopback` 必须是 `http://127.0.0.1:<port>/callback/<20~64 位随机串>`（页面有正则校验），0.2.5 写成 `/callback` 会被判不合法而不跳回。

## 0.2.5 — 2026-12-11

- 修复「浏览器登录（GitHub/Google）」无法完成的问题：旧流程用 `/auth/oauth/<provider>/login` 把结果回送本机 loopback，服务端已不再接受；改为当前桌面客户端流程：
  `mira.pro/signin/app?client=cli&challenge&state&loopback&via=<provider>` → 浏览器登录 → `code` 回 loopback → `auth.mirasim.ai/auth/app-code/redeem (code + code_verifier)`。
- `code_verifier` 由插件本机生成（S256），不再依赖旧 OAuth 直回令牌。
- 设备名额确认（409 + ticket）自动接受；错误原文透出（如 `400 invalid sign-in code`）。
- 登录方式与提示保持中文：`浏览器登录` / `邮箱验证码登录`。

## 0.2.4 — 2026-12-10

- 移除「读取本机 Mira 桌面登录态（实验）」；登录方式改中文标签。

## 0.2.3 — 2026-12-10

- 仅保留防风控/客户端对齐增量（节流、429 退避、头清理、UA 对齐）。
