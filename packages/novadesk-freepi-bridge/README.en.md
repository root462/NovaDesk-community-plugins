# novadesk-freepi-bridge

> Author: [duruoxian](https://github.com/duruoxian) · questions welcome in [Issues](https://github.com/duruoxian/freepi-novadesk-bridge/issues)

[简体中文](README.md) · **English**

Bring [FreePi](https://freepi.ai)'s free model allowance into [NovaDesk](https://usenovadesk.ai): install the plugin, then Claude Code, Codex, ZCode, opencode and the rest pick FreePi's models directly.

---

## Three steps to use it

### 1. Install Node.js 22.19+

Get the LTS from [nodejs.org](https://nodejs.org). **Restart NovaDesk afterwards**, so it can see `node.exe`.

### 2. Sign in to FreePi (once)

Open PowerShell / a terminal:

```powershell
npx -y free-pi-cli@latest
```

First run: accept the terms → sign in in the browser (GitHub / Google / email) → the terminal starts a chat. Then press `Ctrl+C`. The sign-in is kept in `~\.free-pi\agent\credentials.json`; you won't do this again.

### 3. Install this plugin in NovaDesk

1. NovaDesk → **Plugins** → **Discover**
2. Scroll to the bottom, **Have one in mind?**
3. Type: `novadesk-freepi-bridge`
4. Press **Install**, wait for "installed"
5. Switch to **Installed** and make sure it is **On**

> Don't use the search box — npm's search index lags on new packages. Typing the package name is the reliable way. `github:duruoxian/freepi-novadesk-bridge` works too.

Then open **Providers**: **FreePi is already there, signed in, with the account's free models**. No `novadesk provider add`, no key to paste — the plugin declares the provider and generates/keeps the local key itself.

### 4. Pick a model for your agent

- **ZCode**: NovaDesk → **Agent** → ZCode → `freepi/deepseek-v4.1-flash`; restart ZCode once and pick the same entry in its model list.
- **Claude Code / Codex / opencode**: the same Agent page, or `novadesk claude freepi/glm-5.3-flash`.

Send one message in the agent; if it answers, you're done.

---

## Verify

```bash
novadesk providers        # FreePi should be listed
novadesk provider freepi  # signed in, with models
novadesk provider test freepi   # sends one real request
```

## Requirements

| Dependency | Notes |
| --- | --- |
| Node.js ≥ 22.19 | `node -v` |
| NovaDesk | installed, settings page reachable |
| free-pi-cli | signed in: `npx -y free-pi-cli@latest` |
| an agent (optional) | ZCode, Claude Code, Codex, opencode… |

## Models

Only models inside the **daily free allowance** are listed by default (trust `novadesk provider freepi`; the list changes). Credit-only models are hidden and answer `403 model_requires_credits`. To list them too, set `FREEPI_BRIDGE_INCLUDE_PREMIUM=1` in the plugin's environment.

The free lane is **5 requests per hour per account** — tight for an agent. For real use, `/buy-credits`.

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `FREEPI_BRIDGE_PORT` | `18442` | Port the bridge listens on |
| `FREEPI_BASE_URL` | `https://api.freepi.ai` | Upstream base URL |
| `FREEPI_BRIDGE_MODELS` | empty | Comma-separated model ids; skips the automatic catalog |
| `FREEPI_BRIDGE_INCLUDE_PREMIUM` | empty | `1` lists credit-only models too |
| `FREEPI_BRIDGE_INCLUDE_DEFENSE` | empty | `1` lists models in the defense group |
| `FREEPI_BRIDGE_CREDENTIALS` | `~/.free-pi/agent/credentials.json` | Where the sign-in lives |
| `FREEPI_BRIDGE_KEY` | generated | Access key; when unset, read/generate `FREEPI_BRIDGE_KEY_FILE` |
| `FREEPI_BRIDGE_KEY_FILE` | `bridge.key` beside the log | Key file (mode 0600) |
| `FREEPI_BRIDGE_LOG` | `bridge.log` in the plugin data dir | Log file |

## Run it by hand (no plugin needed)

```bash
git clone https://github.com/duruoxian/freepi-novadesk-bridge
cd freepi-novadesk-bridge
node bridge.mjs
# the first run writes bridge.key; requests need Authorization: Bearer <that key>
```

Close the window and the bridge is gone — handy for debugging. To use it in NovaDesk, install the plugin: it sets up the provider and the key by itself.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| No FreePi under Providers | plugin is off | turn it on in Plugins, restart NovaDesk |
| `503 free-pi 未登录` from the bridge | free-pi-cli is not signed in | run `npx -y free-pi-cli@latest` once |
| `401 invalid or expired token` | sign-in expired | sign in again; the bridge picks the new token up by itself |
| `401 缺少或错误的访问密钥` | request has no bridge.key | toggle the plugin off and on; reinstall if it persists |
| `403 拒绝非回环 Host` / `拒绝带 Origin` | a browser page or reverse proxy is calling it | intended: only local NovaDesk may call it |
| `403 model_requires_credits` | that model needs credits | use a flash model |
| `403 image_input_not_allowed` | FreePi is text-only | drop images and attachments |
| `429 hourly_ceiling` | the free 5-requests-per-hour lane is spent | wait an hour, or `/buy-credits` |
| ZCode can't see freepi | ZCode reads its model list at start | restart ZCode; check the model is ticked under Providers |
| NovaDesk cannot reach 18442 | bridge is not running | make sure the plugin is on, or run `node bridge.mjs` |

## Notes and risks

- **Terms**: this bridge bypasses FreePi CLI's ads and harness and calls its API directly, which its terms forbid (§2, §6). Accounts may be moved to an abuse tier or banned; use at your own risk, and get FreePi's written permission before publishing or commercial use.
- **Data**: FreePi's terms say session traces are used for training and may be shared or sold.
- **Local key**: every route but `/health` needs `Authorization: Bearer <bridge.key>`, and non-loopback `Host` headers and any `Origin` are refused. Web pages and other local programs cannot spend your allowance. The key lives in `~/.config/novadesk/freepi/bridge.key` (0600).
- **Sign-in**: `~/.free-pi/agent/credentials.json` is password-equivalent; never commit or share it.

## License

MIT
