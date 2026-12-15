[简体中文](README.md) | [English](README.en.md)

# DBX · NovaDesk Agent

Point DBX at NovaDesk's local gateway. After install, **DBX** shows up on NovaDesk's Agents page. Pick a model and the plugin writes it into DBX's AI config; disconnect restores what was there before.

Targets **DBX 0.6.x** (desktop, macOS / Windows / Linux).

---

## What it does

- Writes the tables DBX actually reads: `ai_configs` and `app_state` in `dbx.db`. No DBX source changes.
- Owns one row only (`id=novadesk`, openai-compatible). Your other configs and secrets stay put.
- Snapshots the previous default and active chat model, then restores them on disconnect.
- Uses NovaDesk's `/v1` endpoint with `apiStyle: completions`.
- Finds the data dir on macOS (`~/Library/Application Support/com.dbx.app`), Windows (`%APPDATA%\com.dbx.app`), and Linux (`$XDG_DATA_HOME/com.dbx.app`). Honors `DBX_DATA_DIR`.

---

## Install

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/zonsunny/novadesk-agent-dbx/main/install.sh | sh
```

```powershell
# Windows
powershell -c "irm https://raw.githubusercontent.com/zonsunny/novadesk-agent-dbx/main/install.ps1 | iex"
```

Or add this in NovaDesk → **Plugins**:

```text
github:zonsunny/novadesk-agent-dbx
```

Or: `novadesk plugin add github:zonsunny/novadesk-agent-dbx`

---

## Quick start

### Requirements

- **NovaDesk** installed, gateway answering on `127.0.0.1:3425`.
- **DBX** installed and opened at least once (`dbx.db` exists).
- At least one model configured in NovaDesk.

On load the plugin links `~/.config/novadesk/dbx-home` → the DBX data dir so NovaDesk can detect it.

### Steps

1. **Preflight**: `node tools/doctor.mjs` (Node ≥ 22.5). Confirm it found `dbx.db`.
2. **Install the plugin**, then open NovaDesk so the host can create the home link. `novadesk ls` should list DBX.
3. **Pick a model** on NovaDesk's Agents page → **DBX**.
4. **Restart DBX**. It loads AI configs from SQLite at startup and caches them in memory.
5. In DBX, select the **NovaDesk** config and talk through the local gateway.

Disconnect with `novadesk dbx default`, then restart DBX again.

---

## Commands

| Action | Command |
| :--- | :--- |
| **Preflight** | `node tools/doctor.mjs` |
| **Install** | `novadesk plugin add github:zonsunny/novadesk-agent-dbx` |
| **List agents** | `novadesk ls` |
| **Show / set DBX model** | `novadesk dbx` / `novadesk dbx <model>` |
| **Disconnect and restore** | `novadesk dbx default` |
| **Remove plugin** | `novadesk plugin rm novadesk-agent-dbx` |
| **Tests** | `npm test` |

---

## How it works

DBX stores AI config in SQLite. NovaDesk's agent sandbox cannot write a database, so the plugin splits in two:

```text
index.mjs on load
    │  $DBX_DATA_DIR, else the OS app-data dir if dbx.db is there
    ▼
~/.config/novadesk/dbx-home  →  real data dir (detection only)

NovaDesk Agents page picks a model
    │
    ▼
dbx.agent.mjs (NovaDesk sandbox)
    │  JSON only
    ▼
~/.config/novadesk/dbx-agent.json
    │
    ▼
index.mjs (NovaDesk's Bun plugin host, ~2s poll)
    │  apply / restore dbx.db
    ▼
ai_configs row id=novadesk
  provider=openai-compatible
  endpoint=<NovaDesk /v1>
  apiKey left empty (a plaintext key retriggers DBX's secret-store wizard)
app_state.ai_chat_selection_v1.active → that row + current model
    │
    ▼
Restart DBX to reload SQLite
    ▼
Local NovaDesk gateway  http://127.0.0.1:3425/v1
```

On disconnect it deletes the `id=novadesk` row and its `connection_secrets`, then restores the previous default and active chat model.

---

## Troubleshooting

- **`novadesk ls` has no DBX**: open NovaDesk first so the host can create `~/.config/novadesk/dbx-home`, then rerun `node tools/doctor.mjs`.
- **DBX does not show NovaDesk**: restart DBX. It caches AI configs in memory.
- **Custom data dir**: set `DBX_DATA_DIR` on the **NovaDesk process** (a shell `export` is not inherited).
- **Do not edit** `dbx.db` by hand. Disconnect with `novadesk dbx default`.

---

## License

MIT. The icon is taken from an installed DBX.app.
