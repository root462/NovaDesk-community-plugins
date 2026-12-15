# novadesk-agent-remio

Connect **Remio** (Desktop & CLI) to [NovaDesk](https://usenovadesk.ai)'s **Agents** page: pick any NovaDesk model or routing group for Remio, preserve your existing custom providers, and automatically restore Remio's original settings when you disconnect.

将 **Remio**（桌面端与 CLI）接入 [NovaDesk](https://usenovadesk.ai/zh/) 的 **Agent 页**：在 NovaDesk 中统一为 Remio 选择模型或路由组，保留你已有的自定义供应商，断开时自动完整还原 Remio 原有配置。

---

## Features / 功能特性

- **Native NovaDesk Agents page integration**：Adds a `Remio` row on NovaDesk's Agents page with model and reasoning effort selection (`novadesk remio`).
- **Non-destructive SQLite sync**：Maintains an isolated `NovaDesk` custom provider (`novadesk-gateway`) inside Remio's `remiodb`, leaving all user-defined custom providers untouched.
- **Full model catalog sync**：Optionally syncs NovaDesk's available models into Remio's `custom_models` table so you can switch models inside Remio as well.
- **Clean automatic rollback**：Creates a one-time backup at `~/.remio/novadesk-backup.json` before the first write and restores `model_setting`, `custom_provider_id`, and `llm_user_settings_v2` on disconnect.
- **Zero external dependencies**：Runs directly on NovaDesk's bundled `moejs` and `Bun` runtimes.

---

## Install / 安装

### Via NovaDesk UI / 在 NovaDesk 应用中安装

1. Open **Plugins → Discover → Unofficial · GitHub** and search for **Remio** (or `novadesk-agent-remio`), then click **Install**.
2. Or go to **Plugins → Add plugin** and enter `github:chen0518nan-prog/novadesk-agent-remio`.

### Via CLI / 命令行安装

```bash
novadesk plugin add github:chen0518nan-prog/novadesk-agent-remio
```

Then pick a model for Remio:

```bash
novadesk models remio
novadesk remio auto/auto
```

> **Note / 提示**
> - If Remio Desktop is already running and does not pick up the new model immediately, restart Remio or reopen **Preferences → AI Service**（重启 Remio 桌面端或重新打开「设置 → AI 服务」）.
> - Disconnect Remio (`novadesk remio default` or toggle it off on the Agents page) **before** uninstalling this plugin so your original Remio configuration is restored cleanly.

---

## Plugin Options / 插件选项

Configure in **Plugins → Installed → Remio → Options** or via CLI:

```bash
novadesk plugin options novadesk-agent-remio '{"remioDataDir":"","syncCatalog":true}'
```

| Option | Default | Description |
|---|---|---|
| `remioDataDir` | `""` | Optional custom Remio data directory. Leave empty to auto-detect (`~/Library/Application Support/remio` on macOS, `%APPDATA%/remio` on Windows, `~/.config/remio` on Linux). |
| `syncCatalog` | `true` | Sync NovaDesk's available model catalog into Remio's `NovaDesk` custom provider (`custom_models`). |

---

## How It Works / 工作原理

1. **`remio.agent.js` (`novadesk.agent`, runs in `moejs`)**：Registers `Remio` as an Agent in NovaDesk and writes/restores `~/.remio/novadesk-agent.json`.
2. **`index.mjs` (`main`, runs in NovaDesk's Bun host)**：Watches `~/.remio/novadesk-agent.json` and atomically reconciles it with Remio's active user `remiodb` (encrypting the gateway key with Remio's AES-256-CBC scheme and backing up/restoring previous settings via `~/.remio/novadesk-backup.json`).

---

## Development & Testing / 开发与测试

```bash
# Run unit tests
bun test

# Test in an isolated NovaDesk sandbox
sb=$(mktemp -d)
m() { env HOME="$sb" XDG_CONFIG_HOME="$sb/.config" XDG_CACHE_HOME="$sb/.cache" NOVADESK_ADDR=127.0.0.1:3499 novadesk "$@"; }
m plugin add . </dev/null
m plugin --json
m remio
```

## License

MIT
