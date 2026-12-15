[Simplified Chinese](README.md) | [English](README.en.md)

# Bruno · NovaDesk Agent

Connect **Bruno 4.x AI** to NovaDesk's OpenAI-compatible gateway and model list.

After installation, **Bruno** appears on NovaDesk's **Agents** page. Pick a model and the plugin writes NovaDesk's endpoint, full model list, default chat model, and autocomplete model into Bruno's real `preferences.json`. Disconnecting restores only the fields the plugin took over; Bruno's source is never modified.

- Supported: **Bruno 4.x**, tested end to end with **Bruno 4.4.0 on Windows**.
- Platforms: Windows, macOS, and Linux.
- Architecture reference: [zonsunny/novadesk-agent-dbx](https://github.com/zonsunny/novadesk-agent-dbx) (MIT).

> Bruno has no third-party desktop extension API. This project therefore uses the NovaDesk Agent Plugin model: NovaDesk supplies the Agents UI and model selection, and the plugin safely merges settings into Bruno.

## Features

- **Writes the real configuration**: updates `ai.openaiCompatibleEndpoints`, `ai.providers`, `ai.defaultModel`, and `ai.autocomplete.model` in Bruno's `preferences.json`.
- **Owns one endpoint only**: uses the fixed `id=novadesk`; other OpenAI-compatible endpoints, providers, model toggles, and keys are preserved.
- **Syncs every model**: mirrors NovaDesk's current model list into Bruno and preserves existing internal UUIDs across refreshes.
- **Chat and autocomplete ready**: sets the selected NovaDesk model as both Bruno's default chat model and autocomplete model.
- **Clean restore**: snapshots the relevant AI settings before the first takeover and restores them on disconnect.
- **No API-key handling**: does not read or write Bruno's `ai-keys.json`; intended for a local, keyless NovaDesk gateway.
- **Cross-platform**: detects Bruno's user-data directory on Windows, macOS, and Linux.
- **Safe writes**: creates a one-time backup, uses atomic replacement, and retries transient Windows file locks.

## Requirements

- **NovaDesk** installed, with the default local gateway `http://127.0.0.1:3425/v1` reachable.
- **Bruno 4.x** installed and started at least once so `preferences.json` exists.
- At least one model available in NovaDesk.
- The local NovaDesk gateway must not require an API key that Bruno has to supply. If gateway authentication, TLS, or mTLS is enabled, verify that Bruno can reach the address directly.
- Node.js ≥ 22.5 is **only** needed for diagnostics, tests, and source development. The plugin runs in NovaDesk's bundled Bun host.

## Install

### NovaDesk CLI (recommended)

```bash
novadesk plugin add github:d0ngyu/novadesk-agent-bruno
```

### NovaDesk Plugins page

Add this in NovaDesk → **Plugins**:

```text
github:d0ngyu/novadesk-agent-bruno
```

### One-line installers

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/d0ngyu/novadesk-agent-bruno/main/install.sh | sh
```

```powershell
# Windows
powershell -c "irm https://raw.githubusercontent.com/d0ngyu/novadesk-agent-bruno/main/install.ps1 | iex"
```

### From source

```bash
git clone https://github.com/d0ngyu/novadesk-agent-bruno.git
cd novadesk-agent-bruno
novadesk plugin add /absolute/path/to/novadesk-agent-bruno
```

After installation, open or restart NovaDesk. The plugin creates the Bruno detection link:

```text
~/.config/novadesk/bruno-home -> Bruno user-data directory
```

Run this command; **Bruno** should now be listed:

```bash
novadesk ls
```

## Quick Start

1. **Quit Bruno completely.** Bruno caches AI settings and can overwrite the file with its in-memory state when it exits.
2. Select a model in NovaDesk → **Agents → Bruno**, or use the CLI:

   ```bash
   novadesk models bruno
   novadesk bruno <model>
   ```

3. Wait about **2 seconds** for the plugin to write Bruno's preferences.
4. Start Bruno and open **Preferences → AI → Configuration**. Confirm that:
   - AI Features is enabled;
   - the **NovaDesk** endpoint is enabled;
   - its model list comes from NovaDesk;
   - the default and autocomplete models match the selected NovaDesk model.

When switching models, quit Bruno first, choose the new model, wait about 2 seconds, then reopen Bruno.

## Disconnect and Restore

**Quit Bruno completely**, then run:

```bash
novadesk bruno default
```

Wait about 2 seconds for the restore, then reopen Bruno.

On disconnect the plugin:

- removes or restores the endpoint with `id=novadesk`;
- restores the previous `openai-compatible:novadesk` provider;
- restores the previous default/autocomplete model when it still points at a plugin-owned model;
- turns AI features back off only if the plugin enabled them;
- cleans up model toggles it changed and removes its state file.

NovaDesk may leave an empty selection stub (`{"gateway":{}}`); the plugin treats it as disconnected.

## Update and Uninstall

### Update

```bash
novadesk plugin update
```

You can also re-run the install command. Restart NovaDesk after updating.

### Uninstall

> **Do not remove the plugin first.** Disconnect and let the restore finish, otherwise the NovaDesk endpoint may remain in Bruno.

1. Quit Bruno completely.
2. Run `novadesk bruno default`.
3. Wait about 2 seconds and confirm Bruno's AI settings were restored.
4. Remove the plugin:

   ```bash
   novadesk plugin rm novadesk-agent-bruno
   ```

5. Optionally remove historical backups under `~/.config/novadesk/bruno-backups/`.

## Commands

| Action | Command |
| :--- | :--- |
| Install | `novadesk plugin add github:d0ngyu/novadesk-agent-bruno` |
| Update | `novadesk plugin update` |
| List detected agents | `novadesk ls` |
| List Bruno's available models | `novadesk models bruno` |
| Show Bruno's current model | `novadesk bruno` |
| Set Bruno's model | `novadesk bruno <model>` |
| Disconnect and restore | `novadesk bruno default` |
| Remove plugin | `novadesk plugin rm novadesk-agent-bruno` |

## How It Works

```text
index.mjs (NovaDesk Bun plugin host)
    │  finds Bruno's user-data directory and maintains
    │  ~/.config/novadesk/bruno-home -> <Bruno userData>
    ▼
NovaDesk Agents → Bruno → pick model
    │
    ▼
bruno.agent.mjs (NovaDesk agent sandbox, JSON only)
    │  gateway.url / gateway.key / model / models
    ▼
~/.config/novadesk/bruno-agent.json
    │
    ▼
index.mjs (~2s poll)
    │  merges only the plugin-owned endpoint/provider/model fields
    ▼
Bruno preferences.json
  ai.enabled = true
  ai.openaiCompatibleEndpoints[] += {
    id: "novadesk",
    name: "NovaDesk",
    baseURL: "http://127.0.0.1:3425/v1",
    models: [...]
  }
  ai.providers["openai-compatible:novadesk"].enabled = true
  ai.defaultModel = <selected NovaDesk model>
  ai.autocomplete.model = <selected NovaDesk model>
    │
    ▼
Restart Bruno to reload preferences
    ▼
NovaDesk local gateway http://127.0.0.1:3425/v1
```

Bruno caches AI settings at startup, so it must be restarted after the plugin writes the file.

## Data Paths

| Platform | Bruno user data |
| :--- | :--- |
| Windows | `%APPDATA%\bruno` |
| macOS | `~/Library/Application Support/bruno` |
| Linux | `$XDG_CONFIG_HOME/bruno` (default `~/.config/bruno`) |

If Bruno uses a custom data directory, set the environment variable for the **NovaDesk process**, not only in a terminal after NovaDesk is already running.

```bash
# macOS / Linux
export BRUNO_DATA_DIR=/path/to/bruno-user-data
```

```powershell
# Windows PowerShell
$env:BRUNO_DATA_DIR = 'C:\path\to\bruno-user-data'
```

`ELECTRON_USER_DATA_PATH` is also accepted for Bruno development builds. Restart NovaDesk from the same environment after changing either variable.

## Troubleshooting

- **Bruno is missing from `novadesk ls`**: start Bruno once and confirm `preferences.json` exists; open or restart NovaDesk so the plugin can create `~/.config/novadesk/bruno-home`.
- **NovaDesk is not visible in Bruno**: quit and restart Bruno; it reads AI settings only at startup.
- **Settings are overwritten after selecting a model**: quit Bruno before selecting, wait about 2 seconds, then reopen it.
- **The NovaDesk endpoint is disabled**: select the model again in NovaDesk; the plugin re-enables its provider.
- **The gateway uses another port**: the plugin uses the gateway address supplied by NovaDesk Agents; no manual endpoint edit is required.
- **The gateway requires an API key**: this version does not write NovaDesk credentials into Bruno; use a local keyless gateway.
- **Source diagnostics**: from the repository, run `node tools/doctor.mjs`; add `--json` for detailed output.
- **Manual recovery**: inspect the newest `preferences.json` under `~/.config/novadesk/bruno-backups/`. Prefer `novadesk bruno default` for a normal restore.
- **Do not run multiple NovaDesk instances**: concurrent hosts can poll and write the same Bruno configuration.

## Security

- The plugin modifies only Bruno's `preferences.json`.
- It does not touch collections, environment files, or Git.
- It does not read or write Bruno's `ai-keys.json`.
- A backup is created before the first write; updates use temporary files and atomic replacement.
- When NovaDesk listens only on localhost, requests do not leave the machine.

## Development

```bash
git clone https://github.com/d0ngyu/novadesk-agent-bruno.git
cd novadesk-agent-bruno
npm test
npm run check
node tools/doctor.mjs
```

Tests cover cross-platform paths, JSON merging and idempotence, model UUID preservation, disconnect restore, malformed configuration protection, empty selection stubs, and both NovaDesk selection formats.

Key files:

| File | Purpose |
| :--- | :--- |
| `bruno.agent.mjs` | Declares the NovaDesk Agent and builds the model-selection JSON |
| `index.mjs` | NovaDesk Bun plugin host; polls and syncs Bruno preferences |
| `lib/bruno-store.mjs` | Parses, merges, and restores Bruno AI settings |
| `lib/paths.mjs` | Cross-platform paths, detection links, backups, atomic writes |
| `tools/doctor.mjs` | Read-only environment diagnostics |
| `test/` | Automated tests |

## Credits and License

The NovaDesk Agent Plugin architecture is based on [zonsunny/novadesk-agent-dbx](https://github.com/zonsunny/novadesk-agent-dbx), adapted for Bruno's `preferences.json`.

MIT. Bruno's name and icon belong to the Bruno project; the icon is taken from the official Bruno repository (MIT).
