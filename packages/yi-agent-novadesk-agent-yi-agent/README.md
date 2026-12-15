# @yi-agent/novadesk-agent-yi-agent

A [NovaDesk](https://usenovadesk.ai) agent plugin that connects
[Yi Agent](https://github.com/YichenGong/yi-agent) to NovaDesk's gateway.

Install it with:

```bash
novadesk plugin add @yi-agent/novadesk-agent-yi-agent
```

Then find **Yi Agent** on NovaDesk's Agents page, pick one of NovaDesk's models in
its row, and the plugin writes that model into Yi Agent's config. Switch it off
and everything goes back to how you had it.

## What it does

Yi Agent keeps its user-managed model catalog and active pointers in
`~/.yi-agent/models.json` and merges read-only entries from a sibling
`~/.yi-agent/novadesk.models.json` overlay. While the agent is connected, NovaDesk
keeps the two files strictly separated:

| File & field | Value written while connected |
| --- | --- |
| `novadesk.models.json` → `models[].name` | `novadesk/` + the NovaDesk model id (e.g. `novadesk/anthropic/claude-sonnet-4-5`) |
| `novadesk.models.json` → `models[].provider` | `openai` |
| `novadesk.models.json` → `models[].api_url` | `gateway.v1` (the gateway's OpenAI-compatible `/v1` root) |
| `novadesk.models.json` → `models[].api_key` | the key NovaDesk assigned to Yi Agent |
| `novadesk.models.json` → `models[].model` | the NovaDesk model id, passed through unchanged |
| `novadesk.models.json` → `models[].api_style` | `"responses"` when NovaDesk reports `/v1/responses` in `native_endpoints`, otherwise `"chat"` |
| `novadesk.models.json` → `models[].context_length` | filled in when NovaDesk reports a valid positive context length |
| `novadesk.models.json` → `models[].reasoning_capabilities` | filled for the entry's active channel (`responses` or `chat`) when NovaDesk reports non-empty supported `efforts` |
| `models.json` → `default_model` | written by NovaDesk's `startup` config as `novadesk/` + the selected model id (backed up and restored on disconnect unless you switch to your own model inside Yi Agent) |

The gateway translates requests to whatever API each model speaks, so Yi Agent
talks to every NovaDesk model through its OpenAI-compatible `/v1` gateway, using
`/v1/responses` only for models that speak Responses natively and `/v1/chat/completions`
otherwise to avoid unnecessary protocol translation.

## Things to know

- **Two icons, two sources.** NovaDesk's *Installed* list draws a plugin's logo
  from `package.json`'s `novadesk.icon`; the *Agents* page draws each agent's row
  icon from the agent module's own exported `icon` field and does not fall back
  to `novadesk.icon`. Both point at the same PNG here, so the two rows match — keep
  them in sync if you ever change the artwork (the tests compare them).

- **Your own models in `models.json` stay untouched.** NovaDesk writes its
  directory into the dedicated `~/.yi-agent/novadesk.models.json` overlay and
  never overwrites `models` in `~/.yi-agent/models.json`. Models you already
  had — or add in Yi Agent Settings while connected — remain visible beside
  NovaDesk's `novadesk/...` entries and survive every model switch, catalog sync,
  and disconnect. If a user entry and a NovaDesk entry share the exact same
  `name`, the user entry in `models.json` takes precedence.
- **`subagent_model` and `subagent_role_models` remain user-owned.** Because
  your own entries stay in `models.json` while connected, existing
  `subagent_model` and per-role `subagent_role_models` (`explore`, `plan`,
  `coding`, `review`, `chore`) never become dangling references and are not
  overwritten by this plugin. You can also point `subagent_model` or any role
  override at a `novadesk/...` entry inside Yi Agent Settings or TUI.
  Note: NovaDesk's agent-plugin schema (`agentplug.Desc`) currently exposes only a
  single primary model selector per plugin — it does not yet support extra
  plugin-defined fields for `subagent_model` or per-role `subagent_role_models`
  in NovaDesk's Agent detail UI.
- **Switching to your own model inside Yi Agent.** Because this plugin uses
  NovaDesk's `startup` field on `~/.yi-agent/models.json`, if you switch
  `default_model` to one of your own models inside Yi Agent while connected,
  NovaDesk keeps `novadesk.models.json` synced without overwriting your
  `default_model` (and leaves your `default_model` alone on disconnect).
- **Reasoning effort capabilities are only written when known.** When NovaDesk
  reports a non-empty `efforts` list for a model, the plugin seeds
  `reasoning_capabilities.<channel>.supported` so Yi Agent's picker shows the
  right tiers immediately without probing. When NovaDesk reports `efforts: []`,
  the field is omitted (leaving capability unknown) so Yi Agent does not treat
  an uncatalogued model as supporting zero tiers.
- **Path: a custom `YI_AGENT_HOME` is not supported.** The config paths are
  fixed at `~/.yi-agent/novadesk.models.json` and `~/.yi-agent/models.json`. Yi
  Agent also reads `YI_AGENT_HOME`, but this plugin does not: it declares the
  literal `~/.yi-agent/...` paths, so setting `YI_AGENT_HOME` for both programs
  does not help — a Yi Agent started with it reads `$YI_AGENT_HOME/models.json`
  and `$YI_AGENT_HOME/novadesk.models.json` and never sees what NovaDesk writes.
  Declaring `$YI_AGENT_HOME/...` instead is not an option either: NovaDesk expands
  a `$VAR` in a declared path, and an unset variable expands to an empty string,
  which would leave NovaDesk writing `/novadesk.models.json`. Use the default
  location, or leave this plugin off.
- **Desktop reloads `novadesk.models.json` and `models.json` lazily; a running TUI
  does not.** Yi Agent Desktop watches both files and re-reads them
  automatically for new or resumed threads, subagent spawns, and when you open
  the model picker; already-open Desktop threads keep their active model until
  you switch models in the picker or start a new thread. Yi Agent's TUI reads
  the catalog at startup and re-reads it only when you switch the model with
  `/model`. After connecting, switching models, or disconnecting in NovaDesk, a
  TUI that was already running keeps using the old model — restart it, or run
  `/model default` to pick up the change.
- **Known limitation (technical debt): NovaDesk's "Provider in model names" setting has no effect yet.**
  NovaDesk passes each model's formatted display name in `model.name`, but Yi Agent's
  `ModelEntry` currently has no separate `display_name` field — `models[].name` is
  both the lookup key (referenced by `default_model` as `novadesk/<id>`) and the UI
  label, so the plugin cannot substitute `model.name` into `models[].name`. In
  addition, NovaDesk's agent-plugin schema (`agentplug.Desc`) does not yet expose a
  `noNames` flag for plugins to annotate NovaDesk's model-name controls in
  Settings, Routing, and provider settings with a notice that the setting does
  not affect Yi Agent.
  Once Yi Agent adds a `display_name` field on `ModelEntry` (and renders it in
  Desktop/TUI pickers), wire `display_name: model.name` in `toEntry()` to enable
  this setting end-to-end.

## Development

```bash
cd integrations/novadesk-agent-yi-agent
npm test            # node --test tests/agent.test.mjs
```

The plugin entry (`yi-agent.agent.js`) runs in NovaDesk's restricted agent
runtime (not Node.js and not Bun): it has no dependencies, no Node APIs, and no
I/O. The tests exercise the pure mapping directly, plus a simulation of
NovaDesk's two-file `config` + `startup` write protocol (backup → write → sync →
restore) covering: no existing config, preserving user entries/edits made while
connected, preserving `subagent_model` and `subagent_role_models`, switching
back to a user model inside Yi Agent (`Beside` semantics), model add/remove,
repeated `connect()`, disconnect restoration, and unusable model metadata.

## Publishing

This package is versioned independently of Yi Agent. To publish a new version:

```bash
cd integrations/novadesk-agent-yi-agent
npm version patch   # or minor / major
git push            # CI publishes the new version when it lands on main
```

CI (`.github/workflows/novadesk-agent-yi-agent.yml`) publishes only when the version
actually changed — an already-published version is skipped, so re-merging
without bumping doesn't republish. You can also publish by hand:

```bash
cd integrations/novadesk-agent-yi-agent
npm publish --access public
```

Community-market listing is separate from npm publication and is not
automatic; see
[novadesk-community/plugins](https://github.com/novadesk-community/plugins) for how
to request listing if you want it.
