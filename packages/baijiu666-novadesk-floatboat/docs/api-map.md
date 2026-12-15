# Floatboat 索引

逆向产物在 `docs/reverse/floatboat/`：

- [protocol.md](./reverse/floatboat/protocol.md) —— 接口、鉴权、本机客户端
- [capabilities.md](./reverse/floatboat/capabilities.md) —— 模型目录与对账
- [quota.md](./reverse/floatboat/quota.md) —— 额度字段与桌面端算法
- [endpoints.json](./reverse/floatboat/endpoints.json) —— 地址清单
- [captures/](./reverse/floatboat/captures/) —— 抓包样本

## 域名

| 用途 | 地址 |
|---|---|
| 官网 / 业务后端 | `https://floatboat.ai` |
| 模型网关 | `https://newapi.aoe.chat` |
| 安装包 | `https://release.aoe.chat` |

插件使用的地址只有两个：`website` 与 `api`，都在 `package.json`。

## 本地文件（只读）

| 路径 | 内容 |
|---|---|
| `%APPDATA%\floatboat\.floatboat\app.db` | SQLCipher，`user_auth` 存凭据 |
| `%APPDATA%\floatboat\.floatboat\db-encryption-key.enc` | DB key 密文 |
| `%APPDATA%\floatboat\Local State` | Chromium `os_crypt.encrypted_key` |
| `~/.config/novadesk/floatboat-device.json` | 插件生成的 deviceId |
