# Wisp Science Agent for NovaDesk

Package: `@hoptoper/novadesk-agent-wisp-science`. This is an Agent plugin; provider authentication stays in NovaDesk. No `plugin login` is needed for this package.

Requires a Wisp Science build that reads `~/.config/wisp-science/novadesk.json` (see the repository README); older released builds ignore this file.

Install:

```sh
novadesk plugin add @hoptoper/novadesk-agent-wisp-science
```

NovaDesk detects Wisp Science by the `wisp-science` command on PATH, or by `~/.config/wisp-science/novadesk.json` once connected. The plugin creates no files. NovaDesk's plugin API cannot yet declare a desktop app's install location ([yetone/novadesk#4206](https://github.com/yetone/novadesk/issues/4206)), so with only the desktop app installed, connect once from the CLI as shown below; the Agent page lists Wisp Science after that. `0.1.0-alpha.2` created an empty `~/.config/wisp-science` folder on load; later versions no longer use it for detection, and you can remove it if it is unused.

For local development, from the repository root:

```sh
novadesk plugin add ./packages/agent-wisp-science
novadesk wisp-science novadesk/<provider>/<model>
novadesk wisp-science default
```

The plugin writes `baseURL`, `apiKey`, `model`, and a `modelInfo` snapshot (ID, context capacity, output limit, supported reasoning efforts; only values NovaDesk knows) to `~/.config/wisp-science/novadesk.json`. The same home-relative path is used on macOS, Linux, and Windows (`%USERPROFILE%/.config/wisp-science/novadesk.json`); `XDG_CONFIG_HOME` and the app's ordinary settings directory do not relocate this integration file. NovaDesk restores the previous values on disconnect and preserves unrelated keys. A new file may remain as `{}` after disconnect; readers must treat that as inactive.

Restart Wisp Science after connecting, changing models, or disconnecting. 接入、切换模型或断开后请重启 Wisp Science。

With a matching Wisp Science build, `modelInfo` supplies the context capacity, the output limit, and the reasoning levels offered in the app. Reasoning effort is set inside Wisp Science per conversation, from the composer's effort menu; the default is medium, then high, then the first listed level, and an unsupported choice falls back to that default. Unknown levels leave the provider default. The snapshot is used only when its `id` matches `model`. Restart Wisp Science after switching models.

Full contract and development instructions: [novadesk-agents](https://github.com/xuzhougeng/novadesk-agents).
