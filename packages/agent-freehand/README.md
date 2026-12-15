# @novadesk-community/agent-freehand

[FreeHand](https://github.com/microsoft/FreeHand) (`freehand`) as a novadesk
agent. novadesk has no setup of its own for FreeHand; with this plugin it is on
novadesk's Agents page like the agents novadesk ships with.

```sh
novadesk plugin add @novadesk-community/agent-freehand
```

Then pick one of novadesk's models in FreeHand's row. novadesk writes into
`~/.freehand/config.json`:

```json
{
  "model": "provider/model",
  "context_window": 200000,
  "gateway": {
    "api_base": "http://127.0.0.1:3425/v1",
    "api_key_env": "NOVADESK_GATEWAY_KEY"
  },
  "active_connection": "novadesk",
  "connections": {
    "novadesk": { "name": "novadesk", "config": { "model": "provider/model", "context_window": 200000, "gateway": { "...": "the same two keys" } } }
  }
}
```

FreeHand keeps the top level as its active connection and copies it into
that connection's profile whenever it writes the file. So novadesk is a
connection of its own while FreeHand is on one of novadesk's models, beside
yours: your profiles never take novadesk's gateway in, and switching to one of
them inside FreeHand leaves novadesk's.

`context_window` is written when the selected model reports a known positive
context window so FreeHand's context meter works out of the box (and omitted
otherwise). Note that a top-level `context_window` also overrides FreeHand's
own lookup if you switch models with `/model` inside FreeHand until novadesk
updates the config again.

FreeHand's gateway route points every model at one OpenAI-compatible service.
The model name picks the API: Responses for most models, Messages for ids with
`claude-`, and Chat Completions for ids with `gemini-`. novadesk's gateway serves
all three.

The gateway's key comes from the environment variable named by
`gateway.api_key_env`. FreeHand's Anthropic provider refuses to send without
one, so models whose id contains `claude-` need it. While FreeHand is on one of
novadesk's models, novadesk puts a function named `freehand` in your shells: it
runs `novadesk freehand run`, which starts freehand with `NOVADESK_GATEWAY_KEY` set
to the agent's own key. Standalone commands and flags (`login`, `logout`, `gc`,
`update`, `--version`, `--help`, `-h`) bypass the wrapper via `launch.plain`.
Started outside a shell (its desktop app, an IDE, a
script), freehand doesn't have the variable. Save the key once with FreeHand's
own command, which keeps it in `~/.freehand/auth.json` (only your account can
read it) and uses it whenever the variable isn't set:

```sh
freehand login --key-env NOVADESK_GATEWAY_KEY
```

and give it the key FreeHand's row shows after `NOVADESK_GATEWAY_KEY=`. Ids without `claude-` use Responses or Chat Completions
and work without it against novadesk's loopback gateway. No secret is written
into `config.json`.

novadesk writes the two gateway keys in place, so your other `gateway` members
and every other setting stay. Picking FreeHand's own model again, or switching
it off, puts back what each key held before, your `model` and
`active_connection` included, takes novadesk's connection out, and takes the
shell function away. Restart freehand after a change: it reads the file when
a session starts.

Library gives FreeHand the shared instructions in `~/.freehand/AGENTS.md`,
the skills in `~/.freehand/skills/`, and MCP servers under `mcp_servers` in
`~/.freehand/config.json`, beside the model and the gateway keys. Writing MCP
servers needs novadesk 0.1.5530 or later. Servers you add with `freehand mcp
add` stay.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
