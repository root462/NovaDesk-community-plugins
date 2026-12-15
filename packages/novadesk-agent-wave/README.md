# novadesk-agent-wave

[Wave Terminal](https://www.waveterm.dev) as a [novadesk](https://usenovadesk.ai) agent. novadesk has no setup of its own for Wave; with this plugin Wave is on novadesk's Agents page like the agents novadesk ships with.

```
novadesk plugin add novadesk-agent-wave   # from npm
novadesk plugin add ./agent-wave        # or this folder, loaded where it is
```

Then pick one of novadesk's models in Wave's row. novadesk writes a `novadesk` mode into `~/.config/waveterm/waveai.json`:

```json
{
  "novadesk": {
    "display:name": "NovaDesk · Kimi K3",
    "display:order": 1,
    "display:icon": "crow",
    "ai:model": "<novadesk's model, e.g. tokenservice/kimi-k3>",
    "ai:endpoint": "http://127.0.0.1:3425/v1/chat/completions",
    "ai:apitype": "openai-chat",
    "ai:apitoken": "<Wave's own key, so Usage names it>",
    "ai:capabilities": ["tools"]
  }
}
```

Everything stays on localhost: Wave talks to novadesk's gateway directly, no cloud in between. Your other modes and the rest of the file stay untouched; picking Wave's own mode again, or switching the row off, removes exactly what novadesk wrote.

After connecting, select the **NovaDesk** mode once in Wave AI's mode dropdown, or make it the default:

```
wsh setconfig waveai:defaultmode=novadesk
```

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
