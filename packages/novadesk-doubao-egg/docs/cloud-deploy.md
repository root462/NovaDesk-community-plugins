<!-- SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# 云端部署（反向代理模式）

本插件默认只监听 `127.0.0.1`，且面板准入要求请求头 `Host` 与 `X-Doubao-Egg-Token` 同时匹配。
要让远程用户访问，必须由反向代理终止 TLS 并注入这两个头。

## 1. 两种运行模式

| 模式 | 触发条件 | 监听地址 | 准入判定 |
|---|---|---|---|
| 本地 | 未设 `DOUBAO_EGG_PUBLIC_ORIGIN` | `127.0.0.1` | `Host === 127.0.0.1:<port>` |
| 云端 | 设了 `DOUBAO_EGG_PUBLIC_ORIGIN` | **强制** `127.0.0.1` | `Host === <域名>` 且 `X-Doubao-Egg-Token` 匹配 且来源 IP 为回环 |

云端模式不会把端口暴露到公网。TLS 由反代负责，插件只信任反代转来的请求。

## 2. 环境变量

```bash
export DOUBAO_EGG_PUBLIC_ORIGIN=https://egg.example.com
export DOUBAO_EGG_PROXY_TOKEN=$(openssl rand -base64 48 | tr -d '/+=' | head -c 64)
# 可选，仅本地模式生效；云端模式忽略
# export DOUBAO_EGG_BIND_HOST=
```

约束（代码强制校验，不满足直接抛错）：

- `PUBLIC_ORIGIN` 必须是**纯 Origin**：`https://`；不含路径、query、hash、userinfo。`http://` 会被拒。
- `PROXY_TOKEN` 必须 **48–128 位**，字符集 `[A-Za-z0-9_-]`。
- 二者必须**同时给**。只给 token 会报「云端反代凭据需要配套 HTTPS 地址」。

## 3. nginx

```nginx
server {
  listen 443 ssl http2;
  server_name egg.example.com;
  ssl_certificate     /etc/ssl/fullchain.pem;
  ssl_certificate_key /etc/ssl/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:43862;
    proxy_http_version 1.1;

    # 三项必须与环境变量逐字一致
    proxy_set_header Host                egg.example.com;
    proxy_set_header Origin              https://egg.example.com;
    proxy_set_header X-Doubao-Egg-Token  <PROXY_TOKEN 的值>;

    # SSE 聊天必需
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

- `Host` 与 `Origin` **大小写敏感**，必须与 `PUBLIC_ORIGIN` 完全一致。
- 缺少 `X-Doubao-Egg-Token` → 403「只接受受信任的面板入口」。

## 4. 验收

```bash
# 应当 200
curl -sI https://egg.example.com/

# 应当 403（验证 token 生效）
curl -sI https://egg.example.com/ -H 'X-Doubao-Egg-Token: wrong'

# 应当返回 JSON
curl -s https://egg.example.com/api/snapshot -H 'X-Doubao-Panel: 1' | head -c 200
```

> 注意：**不要用 Node 的 `fetch` 验证**。undici 按规范禁止覆盖 `Host`，会强制使用 URL 主机名，导致误判 403。用 `curl -H 'Host: ...'` 或 `http.request`。

## 5. 云端模式的限制

- **不能在服务器上登录取 Cookie**。`loginStatus()` 在云端返回空浏览器列表，`/api/login` 直接 409。
  流程只能是：本机登录 → 导出账号备份 → 云端 `/api/backup/import` 导入。
- **`/api/cloud/sync` 仅本地可用**（云端 409）。
- 面板 `dataDir` 内的 vault 是加密的（`doubao-work-vault/v1`），换机需连同 `native-vault.key` 一起迁移。

## 6. 常见故障

| 现象 | 原因 | 处置 |
|---|---|---|
| 502 / 连不上 | 面板未启动 | 查宿主日志有无 `doubaoegg panel up on load` |
| 403「只接受受信任的面板入口」 | `Host` 或 token 不匹配 | 核对三项头与 env 逐字一致 |
| 403「面板请求验证失败」 | 缺 `X-Doubao-Panel: 1`，或 `Origin` 不匹配 | 补头；`Origin` 必须等于 `PUBLIC_ORIGIN` |
| 端口顺延到 43863 | 43862 被占 | 释放旧进程；或改用固定 `panelPort` |
| 面板空账号 | 云端库未导入 | 走「本机导出 → 云端导入」 |
