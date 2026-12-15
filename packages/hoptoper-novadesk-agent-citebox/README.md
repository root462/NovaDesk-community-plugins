# CiteBox Agent for NovaDesk

Package: `@hoptoper/novadesk-agent-citebox`. This is an Agent plugin; provider authentication stays in NovaDesk. No `plugin login` is needed for this package.

Requires a CiteBox build that reads `~/.config/citebox/novadesk.json` (see the repository README); older released builds ignore this file.

Install:

```sh
novadesk plugin add @hoptoper/novadesk-agent-citebox
```

NovaDesk detects CiteBox by the `citebox` command on PATH, or by `~/.config/citebox/novadesk.json` once connected. The plugin creates no files. NovaDesk's plugin API cannot yet declare a desktop app's install location ([yetone/novadesk#4206](https://github.com/yetone/novadesk/issues/4206)), so with only the desktop app installed, connect once from the CLI as shown below; the Agent page lists CiteBox after that. `0.1.0-alpha.2` created an empty `~/.config/citebox` folder on load; later versions no longer use it for detection, and you can remove it if it is unused.

For local development, from the repository root:

```sh
novadesk plugin add ./packages/agent-citebox
novadesk citebox novadesk/<provider>/<model>
novadesk citebox default
```

The plugin writes `baseURL`, `apiKey`, `model`, and a `modelInfo` snapshot (ID, context capacity, output limit, supported reasoning efforts; only values NovaDesk knows) to `~/.config/citebox/novadesk.json`. The same home-relative path is used on macOS, Linux, and Windows (`%USERPROFILE%/.config/citebox/novadesk.json`); `XDG_CONFIG_HOME` and the app's ordinary settings directory do not relocate this integration file. NovaDesk restores the previous values on disconnect and preserves unrelated keys. A new file may remain as `{}` after disconnect; readers must treat that as inactive.

CiteBox reads changes before the next operation. CiteBox 会在下一次操作时读取连接、模型切换或断开。

With a matching CiteBox build, `modelInfo` supplies the output limit and the reasoning levels offered in the app. Reasoning effort is set inside CiteBox, in the NovaDesk panel under Settings → Model Configuration; the choice is stored apart from your personal model settings and takes effect on the next operation. The default is medium, then high, then the first listed level, and a choice the current model does not support falls back to that default. Unknown levels leave the provider default. The snapshot is used only when its `id` matches `model`.

Full contract and development instructions: [novadesk-agents](https://github.com/xuzhougeng/novadesk-agents).
