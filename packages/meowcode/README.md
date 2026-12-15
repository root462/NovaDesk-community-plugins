# @novadesk-community/agent-meowcode

[MeowCode](https://github.com/MuLiuSaMa/MeowCode) as a novadesk agent.

Pick one of novadesk's models in the MeowCode row. novadesk writes a file of its
own, `%APPDATA%\MeowCode\agent\novadesk.json`, and leaves your `settings.json`
alone:

```json
{
  "novadeskKey": "novadesk-meowcode",
  "providerId": "novadesk/deepseek/pro",
  "providers": [
    {
      "id": "novadesk/deepseek/pro",
      "name": "NovaDesk",
      "baseUrl": "http://127.0.0.1:3425/v1",
      "model": "deepseek/pro",
      "protocol": "openai-chat-completions",
      "authStyle": "none",
      "extraHeaders": { "Authorization": "Bearer novadesk-meowcode" },
      "enabled": true
    }
  ]
}
```

MeowCode 1.3 and later reads that file as an overlay when it starts: every
novadesk model shows up in MeowCode's own model list as the NovaDesk provider,
beside the providers you set up yourself, and the model picked in the row is
the one MeowCode starts on. Your own providers, keys and settings are left as
they are — MeowCode never writes the overlay, and writing settings from
MeowCode never writes novadesk's models into `settings.json`.

MeowCode reads the overlay at start-up only: **restart MeowCode** after
connecting, after switching MeowCode's model in the row, or after switching
novadesk off. The NovaDesk group in MeowCode's settings is read-only, since its
models come from novadesk; their enabled state and reasoning effort are kept in
MeowCode across restarts.

MeowCode keeps only loopback gateway addresses (`127.0.0.1`, `localhost`,
`[::1]`) from the overlay. If novadesk writes another address — a gateway shared
on the LAN, say — those records are left out and no novadesk models appear.

Switching novadesk off clears the keys it wrote; MeowCode ignores the empty file
and, after a restart, is back on your own providers. Disconnect MeowCode
before uninstalling novadesk.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).
