# Camouflage (NovaDesk Camouflage)

[![GitHub](https://img.shields.io/badge/GitHub-zrtzrt%2Fnovadesk--camouflage-blue?logo=github)](https://github.com/zrtzrt/novadesk-camouflage)
[![npm](https://img.shields.io/npm/v/novadesk-camouflage?color=red&logo=npm)](https://www.npmjs.com/package/novadesk-camouflage)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)

A decoupled **Prompt Camouflage & Feature Shielding Middleware and UI Panel (Page & Gateway Middleware)** designed specifically for [NovaDesk](https://github.com/yetone/novadesk).

Automatically appends required camouflage prompts when routing to configured providers, and scrubs proprietary client prompt signatures when requests originate from configured local clients.

<p align="center">
  <img src="docs/images/screenshot.png" alt="NovaDesk Camouflage Preview" width="720" />
</p>

---

## ⚠️ Important Disclaimer & Risk Notice

> [!CAUTION]
> **This plugin ONLY modifies prompt text (System Prompts, Messages) at the Application Layer.**
>
> **Please be aware: Model providers still have numerous lower-level network and behavioral fingerprinting methods to identify non-official client requests, including but not limited to:**
> 1. **TLS / Transport Layer Fingerprints (JA3 / JA4 / ClientHello)**: Official clients (built on specific Electron, Chromium, Node, or Go BoringSSL builds) exhibit immutable cipher suite orders, TLS extensions, ALPN sequences, and curves that proxy middlewares cannot replicate.
> 2. **HTTP/2 Protocol Stack Signatures**: SETTINGS frame ordering, WINDOW_UPDATE mechanics, and HPACK header compression tables determined directly by the client's network stack.
> 3. **HTTP Header Ordering and Casing**: Differences in client header ordering, missing proprietary authentication headers, or contradictions between header claims and underlying TLS handshakes.
> 4. **Behavioral & Interaction Fingerprints**: Token streaming consumption intervals, heartbeat latencies, and predictable tool-calling structures.
>
> **Using this plugin does NOT guarantee exemption from provider rate limits, account risk control, or bans. All consequences resulting from usage are assumed entirely by the user at their own risk. This project is intended solely for research and personal technical exploration. Please respect each model provider's Terms of Service.**

---

## 🌟 Key Features

* **Decoupled Architecture**:
  * **Provider Rules**: Automatically prepend tailored instructions, role prompts, and formatting constraints to requests destined for specific providers.
  * **Client Rules**: Automatically filter out or replace identifying system prompt tokens from specified local clients (e.g., DeepSeek Harness, Antigravity).
* **Native NovaDesk Styling**:
  * Seamless light/dark theme adaptation via official design tokens;
  * Full i18n support (English, Simplified Chinese, Traditional Chinese, Japanese);
  * Only displays locally detected, active agents.
* **One-Click Real Session Extraction**:
  * Load actual session transcripts from local agents;
  * Highlight any text slice with your mouse to instantly create filtering rules.
* **Real-time Interception History**:
  * Inspect side-by-side Before/After diffs of modified system prompts;
  * View true upstream provider routes and rule hit statistics.

---

## 📦 Installation

### Method 1: NovaDesk Plugin Marketplace (Recommended)
Search for `camouflage` or `伪装` in NovaDesk under **Plugins -> Discover**, and click Install.

### Method 2: Via GitHub
Run in your terminal:
```bash
novadesk plugin add github:zrtzrt/novadesk-camouflage
```

### Method 3: Via npm
Run in your terminal:
```bash
novadesk plugin add novadesk-camouflage
```

---

## 🔐 Local Data & Privacy

Provider/account/session data shown in the panel is generated **locally** and is never published with the npm package:

- `page/real-*.js` in the published package are empty placeholders; real accounts are masked before writing (`ab***@example.com`, `138****8000`, `张***`).
- The package includes built-in reference session templates (`page/builtin-sessions.js`, free of PII); real local sessions in `REAL_SESSIONS` take precedence and override them, while built-in templates serve as a fallback when no local sessions exist. The package also ships `page/builtin-sessions.js` with built-in reference session templates, so the Client/Provider → Extract Content dropdown still works when local `REAL_SESSIONS` is empty; real local sessions always take precedence.
- Opening the camouflage page makes NovaDesk's page host (`main: host.cjs`) start and supervise `daemon.mjs` automatically. On startup the daemon loads out-of-package persisted history, scans all candidate log files (including `*.log`) to **backfill** existing `[CAMOUFLAGE_RECORD]` entries (falling back to `usage.jsonl` when no log records exist), then keeps syncing new entries every 1.5s — no manual command is needed. `node scripts/sync-once.mjs` remains only as an optional diagnostic/manual one-shot (also run by `postinstall` for npm/bun installs; `novadesk plugin add` uses `--ignore-scripts`, but no manual run is required because opening the page backfills automatically). Set `NOVADESK_CAMOUFLAGE_DAEMON_DISABLE=1` to disable the daemon.
- **Out-of-package persistence**: History is persisted in `<dataDir>/history.json` outside the plugin package (`NOVADESK_CAMOUFLAGE_DATA_DIR` first, otherwise `<configDir>/camouflage`, defaulting to `~/.config/novadesk/camouflage/history.json`), while `page/history-data.js` is only a rendered cache for the UI. Updating or reinstalling the plugin preserves history; to clear all persisted history, run `rm -rf ~/.config/novadesk/camouflage` (or your `NOVADESK_CAMOUFLAGE_DATA_DIR`).
- The middleware (`index.js`) runs inside NovaDesk's sandbox without `fs`/`process`, and may not import `node:` built-ins, so generation happens outside the middleware.

### 📍 Automatic NovaDesk Path Detection (Including Containers)

History entries come primarily from `[CAMOUFLAGE_RECORD]` lines across all NovaDesk log candidates (`app.log` and `*.log` in candidate log directories); when no new log records are found in a round, `usage.jsonl` is used as a metadata-only fallback (`source="usage"`). `daemon.mjs` and `scripts/sync-once.mjs` resolve paths in this order:

1. **Environment overrides (highest priority)**: `NOVADESK_CAMOUFLAGE_DATA_DIR` (out-of-package history dir), `NOVADESK_LOG_PATH` (full path to `app.log`), `NOVADESK_CONFIG_DIR`, `NOVADESK_CACHE_DIR`; `NOVADESK_BIN` can point to the novadesk executable.
2. **NovaDesk CLI**: `novadesk log --path` for the log path, and the `files:` / `cache:` lines of `novadesk data` for the config and cache folders.
3. **NovaDesk appdir fallback**: config is `$XDG_CONFIG_HOME/novadesk` (absolute only) else `~/.config/novadesk`; cache is `$XDG_CACHE_HOME/novadesk` (absolute only) else `~/.cache/novadesk`. Log scanning covers `<configDir>/logs/*.log`, `$XDG_STATE_HOME/novadesk/*.log`, `~/Library/Logs/novadesk/*.log`, `~/.local/state/novadesk/*.log`, and `%LOCALAPPDATA%\novadesk\logs` on Windows.

Container/non-macOS notes: the image may not have `$HOME/Library/Logs/novadesk`, and a manually created `app.log` may be empty. All candidate logs and `*.log` files are scanned automatically, with `usage.jsonl` fallback when no body logs exist. You can also run `novadesk log --path` inside the container and set `NOVADESK_BIN=/path/to/novadesk` or `NOVADESK_LOG_PATH=/path/to/app.log`. Optional diagnostic: `node scripts/sync-once.mjs` prints the resolved paths and performs a manual one-shot backfill, for example:

```text
[novadesk-camouflage] data: /root/.config/novadesk/camouflage (history.json entries=12)
[novadesk-camouflage] log: /data/novadesk/app.log (exists=yes, records=12)
[novadesk-camouflage] usage fallback: 0 entries
```

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
