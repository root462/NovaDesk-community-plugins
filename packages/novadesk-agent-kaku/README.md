<p align="center"><img src="./assets/icon.png" width="128" alt="Kaku"></p>

# novadesk-agent-kaku

English | [简体中文](./README.zh-CN.md)

A [NovaDesk](https://usenovadesk.ai) plugin for [Kaku](https://github.com/tw93/Kaku) Assistant. It does two things:

1. **Points Kaku at the NovaDesk gateway.** It writes the gateway's `base_url` and API key into Kaku's `~/.config/kaku/assistant.toml`.
2. **Gives each Kaku role its own NovaDesk routing group.** Kaku uses different models for different jobs. The plugin binds each role to a group, and NovaDesk picks the model inside that group.

When you disconnect, your original Kaku config is restored byte for byte.

## How routing works

Routing happens in two layers.

**Layer 1: the plugin binds Kaku's roles to groups.**

| Kaku role | Used for | Field in `assistant.toml` | Plugin option |
| --- | --- | --- | --- |
| Simple | `#` commands, command fixes, light chat | `model` | `simple` (required) |
| Deep | `Cmd+L` overlay, `k` chat, tool calls | `chat_model` | `deep` (required) |
| Memory | Memory curation. Uses Deep if not set | `memory_curator_model` | `memory` (optional) |

**Layer 2: NovaDesk picks a model inside each group.**

A group is a list of member models plus a routing strategy (`smart`, `order`, `cheap`, `fast`, `weight`, and others). For every request, NovaDesk chooses a member using that strategy, falls back to the next one when a model is out of quota or down, and can apply intent rules ("a multi-step coding task" goes to a strong model, "a quick question" goes to a cheap one). Intent rules look only at the latest user message. During a tool-call round trip, NovaDesk keeps the turn on the model it already picked.

The plugin never classifies requests itself. All model choice lives in your NovaDesk groups, so you change routing with `novadesk group` commands, not by editing the plugin.

## Install with an AI agent

Paste this prompt into Grok Build, Codex, Claude Code, or any coding agent running on your computer:

```text
Install the Kaku plugin for NovaDesk on this computer. Read https://raw.githubusercontent.com/shlroland/novadesk-agent-kaku/main/INSTALL_FOR_AGENTS.md and follow every step. Ask me which models I want for Kaku's Simple and Deep roles before creating the groups, and never print any API key.
```

The agent backs up your Kaku config, installs the plugin, sets up the routing groups with you, connects Kaku, and checks which model answers. To do it by hand, follow the steps below.

## Requirements

- macOS (or Linux) with NovaDesk running. NovaDesk brings its own Bun runtime, so you don't need to install Bun.
- Kaku installed, with `~/.config/kaku/assistant.toml` present.

On macOS the `novadesk` command lives inside the app and is usually not on your `PATH`:

```sh
alias novadesk=/Applications/NovaDesk.app/Contents/MacOS/novadesk
```

The commands below assume this alias.

## Usage

### 1. Install the plugin

```sh
git clone https://github.com/shlroland/novadesk-agent-kaku.git ~/novadesk-agent-kaku
novadesk plugin add ~/novadesk-agent-kaku
```

`dist/` is committed, so there is no build step.

### 2. Pick or create groups

List the groups you already have:

```sh
novadesk groups
```

Each line shows the group's id, its strategy, and its members. Inspect one group with `novadesk group <id>`.

To create dedicated groups for Kaku (replace the model ids with ones you have; `novadesk models` lists them):

```sh
novadesk group add "Kaku simple" models=provider/cheap-model,provider/backup-model routing=order
novadesk group add "Kaku deep"   models=provider/strong-model,provider/backup-model routing=smart

# Optional: route by what the user asked
novadesk group rule add kaku-deep use=provider/strong-model intent="a multi-step coding task" classifier=provider/small-fast-model
novadesk group rule add kaku-deep use=provider/cheap-model  intent="a quick question"
```

A group named `"Kaku simple"` gets the id `kaku-simple`, and you refer to it as `group/kaku-simple`. A plain `provider/model` also works if you don't want routing for a role.

### 3. Set the plugin options

```sh
novadesk plugin options ~/novadesk-agent-kaku '{
  "simple": "group/kaku-simple",
  "deep":   "group/kaku-deep",
  "memory": ""
}'
```

| Option | Meaning |
| --- | --- |
| `simple` | Required. Written to `model`. |
| `deep` | Required. Written to `chat_model`. |
| `memory` | Optional. Empty means `memory_curator_model` is left alone. |
| `configPath` | Optional. Path to a different `assistant.toml`. Defaults to `$XDG_CONFIG_HOME/kaku/assistant.toml` or `~/.config/kaku/assistant.toml`. |

The plugin refuses to write anything if `simple` or `deep` is empty.

### 4. Connect

Turn on the **Kaku** switch on NovaDesk's Agents page, or run:

```sh
novadesk kaku novadesk
```

Then **reopen** Kaku's `Cmd+L` overlay or send a new `#` command. Kaku reads its config when the overlay opens and when each `#` task starts, so an overlay that is already open keeps the old settings.

After connecting, `assistant.toml` looks like this (comments and other keys are kept):

```toml
model = "group/kaku-simple"
chat_model = "group/kaku-deep"
base_url = "http://127.0.0.1:3425/v1"
api_key = "<this agent's NovaDesk gateway key>"
auth_type = "api_key"
```

### 5. See which model actually answered

- **Group setup:** `novadesk groups` and `novadesk group <id>` show members, strategy, and rules.
- **Each request:** NovaDesk's usage view (and `GET /v1/novadesk/usage/requests` on the gateway) lists every Kaku request with the group it asked for and the model that served it.
- **Raw check:** a gateway response carries `X-NovaDesk-Model` and `X-NovaDesk-Provider` headers.

### 6. Change routing

- To change which models a role can use, edit the group with `novadesk group set <id> ...` or add rules. No plugin change is needed and it takes effect on the next request.
- To point a role at a different group, update the plugin options, then turn the Kaku switch off and on again.

### 7. Disconnect

Turn the Kaku switch off, or run:

```sh
novadesk kaku default
```

Every field the plugin changed goes back to its original value, and keys that didn't exist before are removed. If you edited one of those fields yourself while connected, your edit is kept and reported as a conflict.

Always disconnect before removing the plugin. If NovaDesk was force-quit while connected, re-enable the plugin or run `bun ./bin/novadesk-kaku.mjs restore` from the plugin folder.

## What the plugin touches

While connected it writes `base_url`, `api_key`, `auth_type`, `model`, `chat_model`, and `memory_curator_model` (only if `memory` is set). It removes the legacy `fast_model` key, which would otherwise override Simple, and puts it back on disconnect.

It never touches `enabled`, `api_mode`, `web_search_provider`, `web_search_api_key`, `chat_model_choices`, `custom_headers`, or any other key.

The original values, including your previous `api_key`, are kept in `~/.config/novadesk-agent-kaku/state.json` (mode `0600`) until you disconnect. Logs never print key values.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Kaku still uses the old model | Reopen the `Cmd+L` overlay; an open overlay doesn't reload. |
| Nothing changed in `assistant.toml` | `novadesk kaku` should say `provider novadesk`, and `simple`/`deep` must both be set. |
| A group never uses one member | `novadesk groups` marks members that can't be served, for example when their provider is turned off. |

## How it works

`agent.js` runs inside NovaDesk as the agent definition. It has no model field, so the Agents page shows it as a connection switch. When connected it writes the gateway URL and key to `~/.config/novadesk-agent-kaku/bridge.json`.

`dist/index.js` runs in NovaDesk's Bun plugin host. It watches that bridge file and patches only the needed keys in `assistant.toml`, preserving comments and layout. This split exists because NovaDesk's agent writer can't edit TOML.

## Development

```sh
bun install
bun run typecheck
bun test
bun run build                                # regenerates dist/
NOVADESK_BIN=$(which novadesk) node scripts/integration-smoke.mjs   # end-to-end test against a mock upstream
```

## License

MIT

The Kaku logo is from [tw93/Kaku](https://github.com/tw93/Kaku) (MIT).

## Releasing

Releases are automatic. Bump `version` in `package.json` in a pull request; when it's merged into `main`, the [Publish workflow](.github/workflows/publish.yml) runs the checks, publishes to npm through npm Trusted Publishing, and creates a GitHub release `v<version>`. A push that doesn't change the version publishes nothing.
