# @novadesk-community/agent-kilo

[Kilo Code](https://kilo.ai) as a novadesk agent. novadesk has no setup of its own
for Kilo Code; with this plugin it is on novadesk's Agents page like the agents
novadesk ships with.

```sh
novadesk plugin add @novadesk-community/agent-kilo
```

Then pick one of novadesk's models in Kilo Code's row. Kilo Code is a fork of
OpenCode, so it reaches any OpenAI-compatible endpoint through a provider in
`~/.config/kilo/kilo.jsonc`, which novadesk writes:

```jsonc
{
  "provider": {
    "novadesk": {
      "name": "novadesk",
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "http://127.0.0.1:3425/v1",
        "apiKey": "novadesk-kilo"
      },
      "models": {
        "deepseek/deepseek-flash": {
          "name": "DeepSeek Flash",
          "tool_call": true,
          "limit": { "context": 1000000, "output": 393216 },
          "variants": {
            "high": { "reasoningEffort": "high" },
            "max": { "reasoningEffort": "max" }
          }
        }
      }
    }
  },
  "model": "novadesk/deepseek/deepseek-flash"
}
```

Kilo names a model `<provider>/<model>`, so novadesk's own id is written after the
`novadesk/` prefix. The provider, its address, its key and every model are written
because Kilo has no catalog of its own for a gateway: its model picker reads the
models listed under the provider. Your comments and other settings stay.
Requests use the Chat Completions API. Reasoning variants follow each model's
own levels, weakest first; models without levels have an empty variants set.
Image-capable models also declare image inputs and attachment support. Unknown
context windows are omitted from the configuration.
Picking Kilo's own model again, or switching it off, puts every key back as it
was. Restart Kilo after a change: it reads its settings when it starts.

The Library also reaches it: instructions go in `~/.config/kilo/AGENTS.md`, MCP
servers in `kilo.jsonc`'s `mcp` key, skills in `~/.config/kilo/skills`.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
