# @novadesk-community/agent-aider

[Aider](https://aider.chat) as a novadesk agent. novadesk has no setup of its own
for Aider; with this plugin it is on novadesk's Agents page like the agents
novadesk ships with.

```sh
novadesk plugin add @novadesk-community/agent-aider
```

Then pick one of novadesk's models in Aider's row. novadesk writes into
`~/.aider.conf.yml`:

```yaml
model: openai/deepseek/deepseek-flash   # novadesk's model, through litellm's openai/ prefix
openai-api-base: http://127.0.0.1:3425/v1
openai-api-key: novadesk-aider            # Aider's own key, so Usage names it
show-model-warnings: false
```

Your comments and other settings stay. Picking Aider's own model again, or
switching it off, puts every key back as it was. Restart Aider after a change:
it reads its settings when it starts.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
