# reina-novadesk

[中文](README.zh-CN.md)

[Reina](https://github.com/Reina-Agent/Reina) as a [NovaDesk](https://usenovadesk.ai) agent. Reina appears on NovaDesk's
Agents page beside Claude Code and Codex: pick its model and effort there (or with
`novadesk reina <provider/model>`), and NovaDesk's Library gives it shared
instructions, MCP servers and skills. Disconnecting puts Reina's own settings back.

## Install

```bash
novadesk plugin add npm:reina-novadesk
# or straight from GitHub (always tracks main on `novadesk plugin update`):
novadesk plugin add github:Reina-Agent/reina-novadesk
```

NovaDesk lists Reina once `~/.reina` exists (Reina has run once) or `reina` is on
your PATH (including WSL distros). Reina itself is on its
[releases page](https://github.com/Reina-Agent/Reina/releases/latest).

## Use

```bash
novadesk reina deepseek/deepseek-v4-pro   # pick a model
novadesk reina effort high                # pick a reasoning effort
novadesk reina                            # what it uses now
novadesk reina disconnect                 # back to Reina's own model
```

New Reina sessions use the model picked (Reina Desktop watches `~/.reina/config.json`
and picks up the change live). A session already open keeps the model it started with.

## What it writes

Only keys under `model` in `~/.reina/config.json`. NovaDesk keeps each key's
earlier value and restores it on disconnect; keys that weren't there are removed.

| Key | Value |
| --- | --- |
| `model.model` | the model picked in NovaDesk |
| `model.provider` | matched to the model's primary native endpoint (`anthropic-messages`, `openai-responses`, or `openai-chat`) |
| `model.baseUrl` | NovaDesk's gateway (`…` for `anthropic-messages`, `…/v1` for OpenAI endpoints) |
| `model.apiKey` | Reina's own NovaDesk key, so usage is counted as Reina's |
| `model.contextWindowTokens` | the model's window, or `null` when NovaDesk doesn't know it (clears any stale value) |
| `model.maxOutputTokens` | the model's reply limit, or `null` when NovaDesk doesn't know it (clears any stale value) |
| `model.reasoningLevels` | the model's effort levels mapped to Reina's tiers, or `null` when unknown |
| `model.reasoningDialect` | `openai` for `openai-chat`, `null` for native Anthropic / Responses |
| `model.authMode` | `null`: clears any previous provider's auth mode |
| `model.headers` | `{}`: the previous provider's headers could carry its credentials |

Everything else, including your local `reasoningEffort`, stays as it was.

## Library

| Library item | Where Reina gets it |
| --- | --- |
| Instructions | `~/.reina/rules.md`, between `novadesk:begin` / `novadesk:end` markers. Your own rules around them stay. |
| MCP servers | `~/.reina/mcp.json`, under `mcpServers` (Claude's shape) beside your own `servers`. |
| Skills | `~/.reina/skills`, Reina's own global skill folder (independent of `~/.claude/skills` and `~/.agents/skills`). |

## Limits

- **Project config.** A project's own `.reina/config.json` with a `model` still
  wins inside that project.
- **Title and compaction models.** `titleModel` and `compactionModel` are merged
  over the session model. One that names only a `model` is then asked of
  NovaDesk's gateway, so it has to be a model NovaDesk offers, or set its own
  `baseUrl` and `apiKey`.
- **`REINA_CONFIG_HOME`.** The plugin always uses `~/.reina`.

## Develop

```bash
novadesk plugin add .    # this folder in place of npm's copy
npm test               # unit tests, no novadesk needed
npm run e2e            # installs this folder into a throwaway novadesk and checks every step
scripts/sandbox.sh …   # any novadesk command, in that sandbox
npm run build:icon     # after changing assets/icon.png
```

`scripts/sandbox.sh` gives novadesk its own `HOME` in `.sandbox/` and a clean
environment, so trying the plugin never touches your real agents, keys or the
novadesk you have running. The e2e run sends nothing off this computer.

The agent module runs in NovaDesk's moejs engine: no Node APIs, no timers, only
imports from inside this package, and a one-second limit to load and to
connect. The icon is therefore inlined in `icon.js`.

## License

AGPL-3.0-only, as Reina.
