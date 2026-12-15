# Horon for novadesk

Horon as a [novadesk](https://usenovadesk.ai) agent. novadesk has no setup of its own
for Horon; with this plugin Horon is on novadesk's Agents page like the agents
novadesk ships with: pick one of novadesk's models in its row, and tick Horon for
the Library's instructions, MCP servers and skills.

## Install

In novadesk, open Plugins and type this into "Have one in mind?", then Install:

```text
github:horon-ai/novadesk-horon-agent
```

Or from a terminal:

```sh
novadesk plugin add github:horon-ai/novadesk-horon-agent
novadesk horon group/my-plans        # or pick the model on the Agents page
novadesk plugin rm horon             # to take it out again
```

The plugin is listed as Horon. It also shows under Plugins → Discover →
Unofficial, on GitHub. The source lives in
[horon-ai/agent](https://github.com/horon-ai/agent/tree/dev/packages/novadesk-plugins/agent-horon);
[horon-ai/novadesk-horon-agent](https://github.com/horon-ai/novadesk-horon-agent)
is a copy that every change on `dev` updates, because novadesk installs a plugin
from a repository's root only.

## What novadesk writes

Picking a model writes a `novadesk-plugin` profile into `~/.horon/config.toml` and
makes it the default:

```toml
[provider]
default_provider = "novadesk-plugin"
default_model = "group/my-plans"

[providers.novadesk-plugin]
type = "openai-compatible"
base_url = "http://127.0.0.1:3425/v1"
api_key = "novadesk-horon"
session_header = "x-session-affinity"
default_model = "group/my-plans"
models = [{ id = "group/my-plans", reasoning = true, context_window = 1048576, input = ["text", "image"] }]
```

- The profile speaks Chat Completions; novadesk's gateway translates it for every
  vendor, the way it does for omp.
- `api_key` is Horon's own gateway key, so Usage counts Horon's requests under
  Horon. `session_header` lets novadesk keep one upstream conversation per Horon
  session.
- `models` lists every model novadesk offers Horon, so `/model` in Horon can
  switch between them: the context window when novadesk knows it, image input
  for models that read images, and `/effort` for models with reasoning levels.
- The Effort field on the row sets the level the gateway asks when Horon names
  none.

Your other profiles, comments and settings stay, a `[providers.novadesk]` you
wrote by hand included: the plugin's profile has a name of its own because
novadesk cannot rewrite a profile whose models are `[[…models]]` tables. Picking
Horon's own model again, or switching it off, puts every key back as it was and
takes `[providers.novadesk-plugin]` out. Horon reads `config.toml` when a session
starts: start a new session after a change.

## The Library

| Item | Where Horon reads it |
| --- | --- |
| Instructions | `~/.horon/RULES.md`, between novadesk's marker lines; Horon applies this file to every session |
| MCP servers | `~/.horon/mcp.json`, under `mcpServers`, beside your own |
| Skills | `~/.horon/skills/<name>`, linked from the Library |

## Limits

- The plugin edits `~/.horon` only. A `HORON_HOME` elsewhere is not followed.
- A running `horon serve` keeps the sessions it has open; new sessions use the
  new model.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
