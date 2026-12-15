# @novadesk-community/agent-agy

[Antigravity CLI](https://antigravity.google) (`agy`) as a novadesk agent.

```sh
novadesk plugin add @novadesk-community/agent-agy
```

Pick one of novadesk's models in the Antigravity CLI row. novadesk writes a file
of its own, `~/.gemini/antigravity-cli/novadesk-settings.json`, and leaves
your `settings.json` alone:

```json
{
  "model": "novadesk/deepseek/pro",
  "modelProvider": "gemini",
  "customModelsConfig": {
    "customModels": {
      "novadesk/deepseek/pro": { "apiProvider": "API_PROVIDER_GOOGLE_GEMINI", "modelName": "deepseek/pro" }
    }
  }
}
```

A model with two or more thinking levels agy takes (low, medium, high,
xhigh, max) is listed once more per level, `novadesk/<model>:<level>` with
that `thinkingLevel`: agy's `/effort` turns every custom model away, so the
level is picked in agy's `/model` (or `--model novadesk/<model>:high`). The
model without a level asks the effort set on novadesk's Agents row.

Your own custom models from `settings.json` are carried in beside novadesk's.
agy takes the address and key of a Gemini endpoint only from how it is
started, so novadesk adds a function `agy` to your shells' profiles: it runs
`novadesk agy run`, which starts the agy on your PATH with `GEMINI_API_KEY`,
`GOOGLE_GEMINI_BASE_URL`, `--settings novadesk-settings.json` and `--model`
while its model is one of novadesk's, and as it is otherwise.
`agy remote-control` always runs as it is, on your Google sign-in.
`novadesk agy env` prints what it starts agy with.

Picking agy's own model again, or switching it off, takes
`novadesk-settings.json` and the function away. agy in a WSL distro is set up
the same way, from Windows.

This plugin takes the place of the Antigravity CLI novadesk shipped with: what
that one set up is handed over as it is.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
