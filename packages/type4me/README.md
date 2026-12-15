# @novadesk-community/agent-type4me

[Type4Me](https://github.com/joewongjc/type4me), a macOS voice input app, as a
novadesk agent. With this plugin Type4Me is on novadesk's Agents page like the
agents novadesk ships with: pick one of novadesk's models for its LLM
post-processing in Type4Me's row.

```sh
novadesk plugin add @novadesk-community/agent-type4me
```

Until it is on npm, install it from GitHub:

```sh
novadesk plugin add github:kchen0x/novadesk-agent-type4me
```

Then pick one of novadesk's models in Type4Me's row, or
`novadesk type4me novadesk/deepseek/deepseek-flash`. novadesk writes into
`~/Library/Application Support/Type4Me/novadesk-agent.json`:

```json
{
  "model": "deepseek/deepseek-flash",
  "baseURL": "http://127.0.0.1:3425/v1",
  "apiKey": "novadesk-…"
}
```

In Type4Me, choose **NovaDesk (Local Gateway)** under Settings › Models and set
it as the default. Type4Me reads the file before each dictation, so a new model
takes effect on the next one, with no restart.

- Type4Me and Type4Me Dev share that folder: one plugin covers both.
- Picking a model in Type4Me's own settings changes it in novadesk too (Type4Me
  runs `novadesk type4me novadesk/<model>`). Type4Me never changes `baseURL` or
  `apiKey`.
- Switching Type4Me off in novadesk removes the three keys; Type4Me then talks to
  novadesk directly, with the model picked in Type4Me.

Type4Me works with novadesk without this plugin too, listing novadesk's models
itself. The plugin adds Type4Me to novadesk's Agents page, menu bar and profiles.

How agent plugins work: [usenovadesk.ai/docs/plugins#agents](https://usenovadesk.ai/docs/plugins#agents).

## Develop

The source lives at [kchen0x/novadesk-agent-type4me](https://github.com/kchen0x/novadesk-agent-type4me)
and is copied to `packages/type4me` in
[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins).

```sh
bun test                                # what connect returns
novadesk plugin add ./type4me.agent.js    # try it on your own novadesk
```

`agent.config` must match `NovaDeskAgentFile.defaultURL` in Type4Me.
