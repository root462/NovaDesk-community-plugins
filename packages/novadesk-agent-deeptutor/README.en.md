[English](README.en.md) | [简体中文](README.md)

# DeepTutor · NovaDesk Agent

Lets DeepTutor use every model and routing group configured in NovaDesk, and syncs MCP servers assigned to DeepTutor in NovaDesk's Library. NovaDesk's Agent page does not know DeepTutor by default; once this plugin is installed it appears in the list.
Supports the **Open DeepTutor desktop app** (macOS / Windows) and the **CLI** (Windows / macOS / Linux), target **DeepTutor ≥ 1.7.0**.

---

## Features

- **Every model in one write**: the models and routing groups configured in NovaDesk are written into DeepTutor in a single pass, and are switched afterwards from DeepTutor's own model list without returning to NovaDesk.
- **The same configuration DeepTutor reads**: writes `model_catalog.json`, the file DeepTutor resolves its LLM route from. DeepTutor's source and startup are untouched.
- **Restored on disconnect**: original values are backed up per key, and disconnecting or uninstalling restores the configuration as it was before, leaving existing profiles intact.
- **Library MCP servers**: assign MCP servers to DeepTutor in NovaDesk's Library; the plugin translates them into DeepTutor's `mcp.json` without overwriting servers you added yourself.
- **Nothing else touched**: model sync leaves `embedding`, `search` and `setup.json` alone; MCP sync writes only `servers` in `mcp.json`.
- **Open DeepTutor desktop app**: no `DEEPTUTOR_HOME` required. On load the plugin links `~/.config/novadesk/deeptutor-home` to the desktop data folder (or `$DEEPTUTOR_HOME` for the CLI). NovaDesk detects and writes the real `model_catalog.json` through that link; disconnect restore stays NovaDesk's own. Direct installation persists no user environment and needs no NovaDesk restart just for detection.
- **Cross-platform**: one set of paths and commands across Windows, macOS and Linux.

---

### Installation

One command, from a terminal:

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/Emilia06120878/novadesk-agent-deeptutor/main/install.sh | sh
```

```powershell
# Windows
powershell -c "irm https://raw.githubusercontent.com/Emilia06120878/novadesk-agent-deeptutor/main/install.ps1 | iex"
```

Or add the repository from NovaDesk → **Plugins**:

```text
github:Emilia06120878/novadesk-agent-deeptutor
```

Or with the NovaDesk CLI: `novadesk plugin add github:Emilia06120878/novadesk-agent-deeptutor`

A standard desktop installation needs only the direct add above. For a custom CLI workspace, the repository scripts provide explicit overrides and a check-only mode:

```powershell
# Windows: -Workspace is optional; probe only, with no install or env write
.\install.ps1 -Workspace "<workspace>" -CheckOnly
```

```sh
# macOS / Linux: probe only, with no install or env write
NOVADESK_DEEPTUTOR_HOME="<workspace>" CHECK_ONLY=1 ./install.sh
```

Alternatively run `node tools/doctor.mjs --home "<workspace>"`. An existing explicit `DEEPTUTOR_HOME` always wins over desktop auto-discovery.

The installer persists `DEEPTUTOR_HOME` only for an explicit legacy CLI/custom workspace, where NovaDesk must restart to inherit it. For the standard desktop workspace it uses only the fixed link: no user environment write and no discovery-related restart.

---

## Install and first run

### Prerequisites

- **NovaDesk** installed, with the gateway answering on `127.0.0.1:3425`.
- **DeepTutor 1.7.0 or newer**, either:
  - **Open DeepTutor desktop app** (macOS / Windows): open it once and the plugin finds `~/Library/Application Support/Open DeepTutor/workspace` (Windows: `%LOCALAPPDATA%\Open DeepTutor\workspace`). No environment variable needed.
  - **CLI install**: `DEEPTUTOR_HOME` pointing at its runtime directory, set in **NovaDesk's process environment** (exporting it in a terminal is not inherited). When set, it wins over the desktop app.
- On load the plugin links `~/.config/novadesk/deeptutor-home` to that directory; NovaDesk detects and writes DeepTutor through the link.
- At least one model or routing group configured in NovaDesk, plus at least one MCP server in the Library if you want MCP tools.

### Steps

1. **Run the preflight check**: `node tools/doctor.mjs`. It discovers the DeepTutor directory, validates the version and the catalog, and shows the directory it found and the link's state.
2. **Install the plugin**: run the one-line installer above, or `novadesk plugin add github:Emilia06120878/novadesk-agent-deeptutor`. Then `novadesk ls` should list DeepTutor.
3. **Select a model in NovaDesk**: Agents page → **DeepTutor** → model.
4. **Switch models in DeepTutor**: open DeepTutor's own settings; the `NovaDesk` profile already lists every model.
5. **Assign MCP servers**: NovaDesk → Library → MCP, and assign the servers you need to **DeepTutor**; the plugin syncs them into DeepTutor's MCP registry.

> DeepTutor resolves its model route when a chat starts, so a new chat is enough. Restart Open DeepTutor for the desktop app, or `deeptutor serve` for a long-lived CLI process. MCP connections reload at startup or when settings are saved. The plugin neither starts nor stops that service.

---

## Commands

| Action | Command |
| :--- | :--- |
| **Preflight check** | `node tools/doctor.mjs` |
| **Install the plugin** | `curl -fsSL https://raw.githubusercontent.com/Emilia06120878/novadesk-agent-deeptutor/main/install.sh \| sh` |
| **Install without the script** | `novadesk plugin add github:Emilia06120878/novadesk-agent-deeptutor` |
| **List detected agents** | `novadesk ls` |
| **Show DeepTutor's takeover state** | `novadesk deeptutor` |
| **Disconnect and restore the config** | `novadesk deeptutor default` |
| **Remove the plugin** | `novadesk plugin rm novadesk-agent-deeptutor` |
| **Run the unit tests** | `npm test` |

---

## Architecture

```text
index.mjs on load
    │  $DEEPTUTOR_HOME, else Open DeepTutor's data folder
    ▼
~/.config/novadesk/deeptutor-home  →  the real workspace

NovaDesk Agent page
    │  model selected
    ▼
NovaDesk agent plugin deeptutor.agent.mjs
    │  receives the gateway and the model list
    ▼
writes three key paths (NovaDesk follows the link to the real file)
    ~/.config/novadesk/deeptutor-home/data/user/settings/model_catalog.json
      services.llm.profiles[]          ← every model NovaDesk provides
      services.llm.active_profile_id   ← llm-profile-novadesk
      services.llm.active_model_id     ← the model selected in NovaDesk
    │
    ▼
DeepTutor starts a chat
    │  active_profile_id → profile → active_model_id
    ▼
local NovaDesk gateway http://127.0.0.1:3425
    ▼
model provider
```

### Library MCP servers

NovaDesk has no native `mcpFormat` for DeepTutor's `servers` object, so the plugin uses the same bridge pattern as the Toonflow plugin:

```text
NovaDesk Library assignment
  → ~/.config/novadesk/deeptutor-mcp-bridge.json (claude / mcpServers)
  → index.mjs watches the bridge and translates it
  → <DeepTutor home>/data/user/settings/mcp.json (DeepTutor / servers)
```

Synced entries carry the `novadesk-deeptutor-` prefix. The plugin replaces or removes only entries with that prefix; manually added servers and DeepTutor-owned fields such as timeouts and tool allowlists are preserved. HTTP becomes `streamableHttp`, SSE stays `sse`, and command servers become `stdio`. See [docs/deeptutor-mcp.md](docs/deeptutor-mcp.md).

The resulting `services.llm` structure (abridged):

```json
{
  "services": {
    "llm": {
      "profiles": [
        {
          "id": "llm-profile-novadesk",
          "name": "NovaDesk",
          "binding": "custom",
          "base_url": "http://127.0.0.1:3425",
          "api_key": "novadesk-deeptutor",
          "api_format": "openai_chat",
          "models": [
            { "id": "group/acme-chat", "model": "group/acme-chat", "context_window": 128000 },
            { "id": "group/acme-reasoning-pro", "model": "group/acme-reasoning-pro", "context_window": 1048576 }
          ]
        }
      ],
      "active_profile_id": "llm-profile-novadesk",
      "active_model_id": "group/acme-chat"
    }
  }
}
```

---

## Notes

- When DeepTutor is not found (no `DEEPTUTOR_HOME`, desktop app never run) no link is made: the Agents page shows it as not detected and no DeepTutor configuration is created or modified. A stale link is removed without touching its former target.
- The plugin unlinks only the symbolic link or Windows junction itself, never the target recursively. If `~/.config/novadesk/deeptutor-home` is a real folder it is left alone.
- DeepTutor 1.7.0 or newer is required. On older versions the agent appears in the list but cannot be taken over, and `tools/doctor.mjs` reports the reason.
- A model switch takes effect on the next chat; restart Open DeepTutor on the desktop app, or `deeptutor serve` for a long-lived CLI process.
- DeepTutor does not watch `mcp.json`. After Library MCP assignments change, restart the desktop app or `deeptutor serve` to refresh live MCP connections.

---

## Troubleshooting

### `Invalid port: ':1]'` on a chat

This is an environment issue, not a plugin one. When `NO_PROXY` contains both `::1` and `[::1]`, httpx expands `[::1]` into `all://*[::1]`, fails to parse it, and DeepTutor raises the error while building the model connection:

```
httpx.InvalidURL: Invalid port: ':1]'
```

Drop `[::1]` from `NO_PROXY` and keep `::1`:

```text
NO_PROXY=192.0.2.10,198.51.100.1,.local,localhost,127.0.0.1,::1
```

### DeepTutor does not appear in NovaDesk

Open the desktop app once so `model_catalog.json` exists, or set `DEEPTUTOR_HOME` on NovaDesk's process. Then refresh the Agents page (or wait up to about 30 seconds). `node tools/doctor.mjs` prints the home it found and the link.

### A model switch does not take effect

DeepTutor resolves its model route when a chat starts. A new chat is enough; restart Open DeepTutor on the desktop app, or `deeptutor serve` for a long-lived CLI process.

### The model list is empty after takeover

No usable model is configured in NovaDesk yet. Add an account or a model in NovaDesk, then select a model again.

### MCP servers were assigned, but DeepTutor shows no new tools

Run `node tools/doctor.mjs --json` and check the bridge and `mcp.json` counts, and confirm the DeepTutor home and link it reports. DeepTutor does not watch the file; restart `deeptutor serve`, or save once in DeepTutor's MCP settings to trigger a reload.

---

## Repository layout

```text
index.mjs                     Bun plugin host: home link plus MCP sync
deeptutor.agent.mjs           moejs Agent descriptor and connect()
lib/constants.mjs             config paths, home link and atomic JSON writes
lib/home-paths.mjs            single source for desktop and catalog paths
lib/mcp-bridge.mjs            claude mcpServers → DeepTutor servers translation
package.json                  package metadata and the NovaDesk declaration
install.sh / install.ps1      one-line installer (macOS/Linux · Windows)
tools/doctor.mjs              preflight: discovery, version, model and MCP checks
test/                         Agent, bridge and plugin-host tests
test/fixtures/                sample configuration files
docs/agent-plugin-contract.md the NovaDesk agent plugin contract
docs/deeptutor-config.md      where DeepTutor keeps its model configuration
docs/deeptutor-mcp.md         DeepTutor's MCP registry and bridge format
```

---

## License

Released under the [MIT License](LICENSE).
