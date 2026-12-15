# Insights for novadesk

English | [简体中文](README.zh-CN.md)

<p align="center"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/hero-en.webp" alt="Insights for novadesk: the Overview, an AI change waiting for confirmation, and the phone layout" width="100%"></p>

Insights is a page plugin for [novadesk](https://usenovadesk.ai), the local gateway that pools model subscriptions and accounts for coding agents such as Claude Code and Codex. It shows where your requests, tokens and money go, which accounts are close to their limits, and what is failing and why. Its AI assistant answers questions about all of it. The page sits under Plugins in novadesk's sidebar, in the desktop window and in `novadesk web`.

## Install

Requires novadesk 0.1.2836 or later.

```sh
novadesk plugin add novadesk-insights
```

If the plugin is off, turn it on in novadesk's Plugins page.

## What you get

- **Overview**: what needs you now, followed by today's usage, accounts, failures and sessions on one page.
- **Usage**: requests, tokens, cost and failures for any range up to 366 days, compared with the previous period, and this month's spend projected to its end.
- **Analysis**: a pivot table of any two dimensions, such as gateway key, model, provider, account, agent, project folder, day or hour.
- **Requests & sessions**: the costliest sessions and their conversations, single requests, and live traffic with each routing decision.
- **Accounts & limits**: every account's quota windows, resets and cooldowns, with a forecast of when it runs out.
- **Failures & retries**: failures grouped by cause, each one saying whether you need to act.
- **AI assistant**: ask in plain words. It reads usage, logs, sessions and configuration, and, once you allow it in Settings (`webTools`), searches the web. A change to novadesk's configuration shows up as a card and runs only after you confirm it. On any data view, Cmd+K (Ctrl+K) opens it in a floating window that sees what the view shows.

Right-clicking a provider or an agent in novadesk opens Insights filtered to it. The interface follows novadesk's language, English or Simplified Chinese.

## Screenshots

<table>
<tr><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/overview-en.webp" alt="Overview"><br><b>Overview</b></td><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/usage-en.webp" alt="Usage"><br><b>Usage</b></td></tr>
<tr><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/analysis-en.webp" alt="Analysis"><br><b>Analysis</b></td><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/requests-en.webp" alt="Requests &amp; sessions"><br><b>Requests &amp; sessions</b></td></tr>
<tr><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/accounts-en.webp" alt="Accounts &amp; limits"><br><b>Accounts &amp; limits</b></td><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/ai-en.webp" alt="AI assistant"><br><b>AI assistant</b></td></tr>
<tr><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/overview-dark-en.webp" alt="Dark theme"><br><b>Dark theme</b></td><td width="50%" valign="top" align="center"><img src="https://raw.githubusercontent.com/vika2603/novadesk-insights/main/docs/screenshots/phone-en.webp" width="200" alt="On a phone"><br><b>On a phone</b></td></tr>
</table>

## Settings

Use the Settings button at the top right of the page, or the plugin's options in novadesk (Plugins › Installed › Insights › Options).

| Option             | Default | Meaning                                                                                              |
| ------------------ | ------- | ---------------------------------------------------------------------------------------------------- |
| `key`              | empty   | A novadesk admin gateway key. It is needed for gateway-key limits and account groups.                  |
| `url`              | empty   | The address of a novadesk on another computer. Empty means the local novadesk.                           |
| `aiModel`          | empty   | The AI assistant's default model. Empty means Insights picks one.                                    |
| `showConversation` | `true`  | Whether a session shows its conversation; `false` shows only its requests.                           |
| `autoCompact`      | `true`  | Whether a long AI chat is summarised as it nears the model's window; `false` drops its oldest turns. |
| `webTools`         | `false` | Whether the AI assistant may search the web and read web pages.                                      |
| `port`             | `4311`  | The port of the plugin's local service (plugin options only).                                        |

To create an admin key for the local novadesk (novadesk prints the key once):

```sh
novadesk gateway-key add "insights"
novadesk gateway-key admin <id> local
novadesk gateway-key models <id> none
```

Without an admin key, the assistant makes its changes through the local `novadesk` command. For a novadesk on another computer, the key needs admin scope `any` and no model, account or budget limits.

## Privacy

- Insights keeps a copy of novadesk's request records, up to 366 days, on this computer: in `~/Library/Caches/novadesk-insights/` on macOS and `~/.cache/novadesk-insights/` elsewhere.
- It reads a session's conversation only when you or the assistant open that session, and never from a novadesk on another computer.
- The AI assistant runs only when you send it a message. It sends the conversation, a text snapshot of the view it was opened on and the data its tools read to the model you choose, through novadesk's gateway. For novadesk's release notes and commits it reads `usenovadesk.ai` and `api.github.com`.
- Web search and reading web pages are off until you turn them on in Settings (`webTools`). When on, the search words and addresses the assistant writes leave this computer. A guard refuses ones that hold a key, an account's email or a long passage copied from a session, but it does not stop other data, such as folder, key or account names, figures, or session text that is short or reworded.
- Nothing in novadesk changes until you confirm a change, which then goes through novadesk's own API or `novadesk` command. Insights writes no novadesk file itself; its own settings are in `~/.config/novadesk/novadesk-insights/config.json`.

## Troubleshooting

- **The page says the service is not responding**: another program may hold port 4311 (`lsof -nP -iTCP:4311 -sTCP:LISTEN`). Set another `port` in the plugin options, or turn the plugin off and on.
- **Gateway key limits ask for a key**: create an admin key as shown above and enter it in Settings.
- **"Failed to read usage from novadesk"**: check that novadesk is running and that `url`, if set, is reachable.

How the service reads and counts novadesk's records, its security, every option, and more fixes are in the [reference](docs/reference.md).

## Development

Needs Node.js 26 or later and pnpm.

```sh
pnpm install
pnpm run build        # dist/, which novadesk loads
pnpm run check        # lint, typecheck, build and unit tests
pnpm run test:e2e     # browser tests in a local headless Chrome
pnpm run screenshots  # the pictures in docs/screenshots, from demo data
```

To install a checkout, run `novadesk plugin add ./novadesk-insights` after building it. The layout, translations, CI and releases are described in the [reference](docs/reference.md#development).

## License

MIT. See [LICENSE](LICENSE).
