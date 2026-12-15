# @novadesk-community/agent-wave

[Wave Terminal](https://waveterm.dev) as a novadesk agent. novadesk has no setup of
its own for Wave; with this plugin it is on novadesk's Agents page like the agents
novadesk ships with.

```sh
novadesk plugin add @novadesk-community/agent-wave
```

Then pick one of novadesk's models in Wave's row. novadesk writes one mode,
`novadesk`, into `~/.config/waveterm/waveai.json`:

```json
{
  "novadesk": {
    "display:name": "NovaDesk · GLM-5.3-Flash",
    "ai:model": "v2ex/glm-5.3-flash",
    "ai:endpoint": "http://127.0.0.1:3425/v1/chat/completions",
    "ai:apitype": "openai-chat",
    "ai:apitoken": "novadesk-wave",
    "ai:capabilities": ["tools"]
  }
}
```

Your other modes and settings stay. Picking a model of your own again, or
switching Wave off, takes the `novadesk` mode out entirely and puts your
settings back as they were. Wave watches its config directory, so the mode
shows up in the dropdown right away — pick **NovaDesk** there to use it (or set
`"waveai:defaultmode": "novadesk"` in `~/.config/waveterm/settings.json`).

Wave reads its AI modes from `~/.config/waveterm` by default; on another setup
it may use `$XDG_CONFIG_HOME/waveterm`, `$WAVETERM_CONFIG_HOME` or the legacy
`~/.waveterm/config`. This plugin targets the default `~/.config/waveterm`.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
