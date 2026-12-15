# NovaDesk → Cursor++

[简体中文](README.md) · MIT License · No runtime dependencies

Synchronize models and routing groups from [NovaDesk](https://usenovadesk.ai) to [Cursor++](https://github.com/CometixSpace/CCursor), bringing one consistent `provider/model` catalog to Cursor.

## Features

- Synchronizes whenever the NovaDesk catalog changes, without polling or a background service.
- Supports Anthropic Messages, OpenAI Responses, and OpenAI Chat Completions.
- Carries model names, reasoning levels, context limits, output limits, and image input support.
- Preserves full NovaDesk model IDs, including routing groups.
- Uses a Cursor++-specific local gateway credential, never upstream provider API keys.

## Installation

Install NovaDesk, Cursor, and Cursor++ first. Enable the Cursor++ BYOK Server, which listens on `127.0.0.1:39831` by default. The plugin supports macOS, Windows, and Linux, writing to `~/.ccursor/providers.json` in the current user's home directory.

Find the plugin in **NovaDesk → Plugins → Discover → Unofficial**, or run:

```sh
novadesk plugin add github:teczt/novadesk-cursorpp
```

Once published to npm, it can also be installed with:

```sh
novadesk plugin add npm:novadesk-agent-cursorpp
```

Open **Agents → Cursor++** and set Provider to `novadesk`, or run:

```sh
novadesk cursorpp provider novadesk
```

Choose a model whose name starts with `novadesk/` in Cursor. Cursor++ normally reloads its configuration within two seconds; reopen the model menu if it does not refresh immediately.

## Configuration ownership

While connected, the plugin manages the entire **`providers` array** in `~/.ccursor/providers.json` (for example, `C:\Users\<username>\.ccursor\providers.json` on Windows), creating three providers:

| Provider ID | Protocol |
| --- | --- |
| `novadesk` | Anthropic `/v1/messages` |
| `novadesk-responses` | OpenAI `/v1/responses` |
| `novadesk-chat` | OpenAI `/v1/chat/completions`, including routing groups |

Other Cursor++ providers are not visible while connected and the array should not be edited manually at the same time. NovaDesk's Agent API cannot read and merge this array by provider ID.

**NovaDesk saves the original configuration before connecting and restores it when disconnected.** The plugin writes only the local NovaDesk gateway credential for Cursor++, not upstream provider keys.

Disconnect and restore your original providers:

```sh
novadesk cursorpp default
```

You can also turn off the NovaDesk Provider under **Agents → Cursor++**.

## Development

Node.js 20 or later is sufficient. There are no dependencies to install:

```sh
npm run check
npm test
```

To load a local checkout:

```sh
novadesk plugin add ./
novadesk cursorpp provider novadesk
```

`agent.js` declares the Agent and forwards its input. `cursorpp.mjs` performs pure data conversion without filesystem or network access. NovaDesk handles writes, catalog updates, and restoring the original configuration.

NovaDesk provides the plugin runtime, so users do not need to install Node.js. Node.js 20 is only needed to develop and test this repository.

## License

[MIT](LICENSE)
