# agent-pig

`@novadesk-community/agent-pig` adds [PiG (Pi in Go)](https://github.com/MichaelKinsy/PiG) to NovaDesk. It supplies NovaDesk's endpoint and model catalog in `~/.pig/agent/models.json`, and the Agents row picks the model PiG starts on, as Pi's does: NovaDesk writes `defaultProvider: "novadesk"` and `defaultModel` in `~/.pig/agent/settings.json`, PiG's own startup default ([PiG's settings reference](https://github.com/MichaelKinsy/PiG/blob/main/docs/site/docs/settings.md)). This needs a NovaDesk with the Agent contract's `startup` field (v0.1.3008 or later); an older NovaDesk reads 0.1.1 as 0.1.0 was, connect-only, and you choose the model with `/model` in PiG.

The Agents row identifies PiG with the project's pixel-pig icon from its official site. The image is not bundled: NovaDesk references it by URL and keeps its own cache. This is an unofficial integration; PiG is a project by Michael Kinsy and is not affiliated with, or endorsing, NovaDesk.

## Installation

With a NovaDesk release that supports connect-only Agent plugins:

```sh
novadesk plugin add @novadesk-community/agent-pig
```

1. Open NovaDesk's Agents page and pick one of NovaDesk's models in **PiG**'s row. CLI equivalent: `novadesk pig model novadesk/<provider>/<model>`.
2. Start PiG: a new session starts on that model. `/model` in PiG still lists every NovaDesk model and switches among them; a model of NovaDesk's saved there keeps the row on NovaDesk, and one of another provider saved there is yours and is kept.
3. Turn off **PiG** in NovaDesk, or run `novadesk pig default`: `settings.json`'s `defaultProvider` and `defaultModel` go back to what you had (or are taken out where you had none), unless you saved another provider's model in PiG since, and the `novadesk` provider leaves `models.json`.

The plugin does not set thinking preferences or scoped models. An `enabledModels` scope that leaves the picked model out makes PiG start on the scope's first model instead (PiG's `coding/cli/startup_model.go`); add the NovaDesk model to it, or remove the scope, in PiG. A resumed session keeps the model it was saved with.

Disconnect the PiG agent before disabling or uninstalling the plugin; do not rely on removing a plugin to run the agent's disconnect flow.

## What it owns

NovaDesk manages **one complete object**, `providers.novadesk`, inside `models.json`, and the two keys `defaultProvider` and `defaultModel` inside `settings.json` (each kept aside before the first write and put back on disconnect, the rest of the file untouched):

| Field inside the managed object | Value |
| --- | --- |
| `name` | `NovaDesk` |
| `baseUrl` | The gateway's supplied `/v1` address |
| `apiKey` | The key supplied by NovaDesk for PiG; normally `novadesk-pig` on loopback |
| `api` | `openai-responses` |
| `models` | The catalog NovaDesk exposes to PiG |

NovaDesk stashes the previous object and restores it on **agent disconnect**. If no `novadesk` provider existed, the entire provider is removed. An empty top-level `providers` map or file can remain, but a provider object with no settings of its own must not.

Other provider IDs, unrelated top-level keys, and document comments outside the managed object stay in place, including changes made while connected. A pre-existing provider with the same `novadesk` ID is temporarily replaced and restored semantically on disconnect; its internal formatting/comments are not a byte-for-byte backup. While connected the entire `novadesk` object, including personal overrides there, is managed and refreshed by NovaDesk. Keep concurrently used manual services under a different provider ID.

The plugin does not change `auth.json` or PiG's credential precedence. A stored credential for the reserved `novadesk` ID can take precedence over the injected key; use a distinct ID for an independently configured manual service.

The plugin preserves catalog IDs (including slashes), names, image input capability, positive context/output limits, and supported Pi thinking levels. A known output limit is capped at the known context window, matching NovaDesk's Pi adapter. Unknown limits are omitted so PiG applies its own defaults. All models and routing groups use NovaDesk's Responses endpoint. PiG can carry reasoning items and their `encrypted_content` back on subsequent requests, including OpenAI reasoning and Claude signed thinking carried by NovaDesk. NovaDesk relays Responses where supported and translates for other upstream protocols; reasoning preservation depends on the selected provider. The public Agent hook does not provide a model's native protocol, prices, or a separate reasoning flag, so reasoning is advertised when `efforts` is nonempty.

It reads no credentials, installs no PiG extension, runs no daemon, and provides no Library integration. Requests use NovaDesk's supplied key, so usage can be attributed to `pig` without claiming Pi's User-Agent.

## Configuration paths

The shipped descriptor targets **the default PiG directory only**, `~/.pig/agent`. It does not automatically follow `PIG_CODING_AGENT_DIR`, `PIG_HOME`, `XDG_CONFIG_HOME`, or `PIG_USE_PI_DIRS=1`. The current public Agent contract offers one static config path (with `~`/`$VAR` expansion), not a conditional directory resolver. Do not turn this descriptor on when PiG uses a different directory.

For a custom directory, make a local copy of `pig.agent.js`, change `agent.config` and `agent.dir` to the actual selected PiG paths, and install that file with `novadesk plugin add /absolute/path/to/custom-pig.agent.js`. Install only one descriptor with id `pig`. Do not change PiG's directory layout for this plugin. In Pi sharing mode, editing a shared `models.json` also affects Pi; that is an explicit custom setup, not the default plugin behavior.

## Platform support

Configuration injection and restoration were tested on native Linux and Windows with NovaDesk 0.1.1294 and PiG 0.5.1+1.3.0.1402973a using an external real-binary harness (not shipped in this package): 8 end-to-end tests and 3 lifecycle tests per platform. They cover fresh connect/disconnect/reconnect with a real PiG parse afterwards, a pre-existing manually configured API-key service used before, during and after injection, and restoration of a prior same-name provider. On Windows the default path resolves to `%USERPROFILE%\.pig\agent\models.json`, including when the test workspace and home paths contain spaces.

NovaDesk owns native home expansion, path separators, command detection, file edits and restoration. The plugin has no platform branches or platform-specific dependencies. macOS and WSL have not been tested on real machines.

## Development

The runtime module is a single file, without imports, runtime dependencies or install hooks. `package.json` declares `novadesk.agent` and no `main`, following the [community Agent convention](https://github.com/root462/NovaDesk-community-plugins#agents) and [public contract](https://usenovadesk.ai/docs/plugins#agents).

From `packages/pig` in a checkout of the community plugins repository, run the included unit tests with Bun:

```sh
bun test pig.test.mjs
```

The repository's `scripts/check.mjs` skips Agent packages; `pig.test.mjs` checks this plugin's descriptor and `connect()` output. The published npm package excludes tests and research artifacts.

## 中文

这是 PiG 的适配插件。通过 `novadesk plugin add @novadesk-community/agent-pig` 安装后，在 NovaDesk 的 Agent 页 **PiG** 一行里直接选 NovaDesk 的模型，和 Pi 一样：NovaDesk 把 `~/.pig/agent/models.json` 里的 `providers.novadesk` 和 `settings.json` 里的 `defaultProvider`/`defaultModel` 写好，新开的 PiG 会话就从这个模型开始；PiG 里的 `/model` 仍可切换。需要支持 Agent 契约 `startup` 字段的 NovaDesk（v0.1.3008 及以后）；更早的 NovaDesk 把 0.1.1 当作 0.1.0，只能在 PiG 里用 `/model` 选。

插件不修改 `auth.json`，也不设置思考等级或模型范围。若 `enabledModels` 不包含所选模型，PiG 会从范围里的第一个模型启动。断开时 `settings.json` 的两个键还原为原值（若之后在 PiG 里保存了其他 provider 的模型，则保留你的选择）。断开时，原先有同名 provider 就恢复原对象，原先没有就移除整个 provider，避免空 provider 导致 PiG 解析失败。

其他 provider 和顶层设置不在托管范围内。若原先就手动配置了名为 `novadesk` 的 provider，它在接入期间会被替换，断开后恢复；接入期间对该区块的手写改动会被同步覆盖。需要同时使用的手动服务应使用其他 provider ID。插件不会修改既有凭证优先级。

默认仅支持 `~/.pig/agent`。使用环境变量改过目录或开启 Pi 共享目录的用户，需要先明确实际路径，再安装改过路径的本地描述文件。不要直接启用默认描述文件。

先断开 PiG，再禁用或卸载插件。已恢复的会话会沿用它保存时的模型。

## License

MIT.
