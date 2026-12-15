# antigravity-acp-auth

[English](./README.md)

走**官方 `agy acp` 通道**的 Google Antigravity 提供商插件（OpenCode v1 插件契约，**novadesk** / **Astra** 通用）。

请求链路：

`客户端 -> novadesk / Astra -> 插件 loader.fetch -> liftgate (/v1/responses) -> agy acp -> Google`

不碰任何逆向私有接口，ACP 通信、TLS 与底层执行全部留在官方 `agy` 进程与本地 `liftgate` 网关内部。

## 特性

- **多账号 OAuth 隔离**：支持浏览器 OAuth 一键登录与粘贴回调地址兜底，自动在 `~/.antigravity-acp/accounts/<email>/` 下生成独立的 `agy` 文件凭据与包装脚本（Windows 下通过 `WSL_DISTRO_NAME=Ubuntu` + `--gemini-dir` 强制走文件凭据模式，避免多账号写入同一 Windows 凭据管理器条目互相覆盖）。
- **按账号自动拉起 `liftgate`**：为每个账号自动分配独立本地端口（从 `8787` 起），按需拉起对应 `liftgate` 实例。
- **双端真实额度合并（`auth.usage`）**：并发查询 `daily-cloudcode-pa.googleapis.com` 与 `cloudcode-pa.googleapis.com` 的 `retrieveUserQuotaSummary` 及 `loadCodeAssist`，合并真实消耗并展示套餐名、5 小时窗口、周额度与 `Gemini 4 Argon` 独立分组。
- **实时模型目录**：从 `liftgate /v1/models` 实时拉取当前账号可用模型，失败时回退内置清单。
- **高级手动接入**：支持直接填写已运行的 `liftgate` 地址。

## 前置条件

1. **官方 Antigravity CLI（`agy`）**
   - 安装 `agy` 并确保位于默认安装目录或 `PATH`（或通过环境变量 `AGY_BIN` 指定可执行文件路径）。
   - Windows PowerShell 示例：
     ```powershell
     irm https://antigravity.google/cli/install.ps1 | iex
     ```
2. **liftgate 网关（`acking-you/antigravity-gateway`）**
   - 从上游原版仓库 [antigravity-gateway](https://github.com/acking-you/antigravity-gateway) 构建（`cargo build --release`），将 `liftgate` 放到 `PATH`、`~/.antigravity-acp/bin/`、`~/.cargo/bin/`，或通过环境变量 `LIFTGATE_BIN` 指定路径。
   - *Windows GNU 构建提示*：建议在纯 ASCII 路径下构建，并将 MinGW-w64 的 `bin/` 目录置于 `PATH` 最前。

## 安装

```bash
# Astra
astra plugin add github:yanamianna0501/antigravity-acp-auth

# novadesk
novadesk plugin add github:yanamianna0501/antigravity-acp-auth
```

## 环境变量

| 变量名 | 说明 |
| --- | --- |
| `AGY_BIN` | 自定义 `agy` 可执行文件路径 |
| `LIFTGATE_BIN` | 自定义 `liftgate` 可执行文件路径 |

## 登录与多账号

在 Astra / novadesk 账户页支持三种接入方式：

1. **浏览器 OAuth 授权（推荐）**：选择 `Antigravity (ACP · Google 账号浏览器授权)`，自动完成 Google OAuth，写入隔离凭据并启动对应端口的 `liftgate` 实例。
2. **粘贴回调地址**：选择 `Antigravity (ACP · 粘贴授权回调地址)`，适用于无法访问本地回环回调端口的环境。
3. **手动指定已有 `liftgate` 地址（高级）**：填写已运行的 `liftgate` 地址（如 `http://127.0.0.1:8787/v1`）与可选 `accountLabel`。

模型以 `antigravity-acp/<模型 id>` 形式展示，例如 `antigravity-acp/gemini-3.8-flash-high`、`antigravity-acp/claude-opus-5-5-medium`。

## 排错

| 现象 | 处理 |
| --- | --- |
| 报「连不上 liftgate」 | 确认 `liftgate` 路径可被找到（`LIFTGATE_BIN` 或 `PATH`），并检查 `curl http://127.0.0.1:8787/healthz` |
| 请求 401 / 登录失效 | 在 novadesk / Astra 中重新授权该账号（手动模式下可重新运行 `agy acp --login`） |
| 模型列表只有兜底清单 | 检查 `curl http://127.0.0.1:8787/v1/models` 及 `agy` 登录状态 |

## 开源归属与许可

- 本插件代码采用 [MIT License](./LICENSE) 开源。
- 本插件桥接上游未修改的 [acking-you/antigravity-gateway](https://github.com/acking-you/antigravity-gateway)（`liftgate`，`MIT OR Apache-2.0`）与官方 `agy` CLI，仓库本身不打包第三方源码或二进制文件，详见 [NOTICE.md](./NOTICE.md)。
