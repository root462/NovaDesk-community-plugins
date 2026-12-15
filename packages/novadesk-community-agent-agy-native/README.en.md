# Antigravity · native + novadesk

[简体中文](README.md) | English

`@novadesk-community/agent-agy-native` is a [novadesk](https://github.com/yetone/novadesk) plugin that adds novadesk's models to Antigravity's own model list, in the desktop app and in `agy` in the terminal.

- Antigravity stays signed in to Google, and none of Google's models go away.
- novadesk's models come after Google's. You can pick them in the model picker, and the Orchestrator can use them as its orchestrator or executor model.
- The app is not modified or re-signed; turn the plugin off and everything is as before.

## Who it's for

- You use Antigravity, have other models in novadesk (API keys, subscriptions, routing groups), and want to use them in Antigravity.
- You have tried novadesk's built-in Antigravity integration (gateway mode) but want to keep your Google sign-in. In gateway mode Antigravity no longer talks to Google, so Google's own models and account features such as `/boost` and `/teamwork` go away.
- You want long conversations compacted at the model's real context window instead of at 256K.

Supports macOS and Windows. macOS is verified end to end; Windows is verified for Antigravity and `agy` — switching the row on automatically manages the per-user `CLOUD_CODE_URL` environment variable (and removes it when switched off), and novadesk's **Antigravity** sidebar page provides a one-click restart button. Linux takes the same route as macOS but hasn't been tested end to end. See [Things to know](#things-to-know).

If you mind Google being able to tell your client from the stock one, this plugin is not for you. The differences are also under [Things to know](#things-to-know).

## Quick start

Requirements: macOS or Windows, with Antigravity and novadesk installed and novadesk running. Tested with Antigravity 2.36.0, agy 1.5.20 and novadesk 0.1.5070.

1. If the built-in **Antigravity** row on novadesk's **Agents** page is on, turn it off.
2. Install the plugin from **Plugins › Discover** (search **Antigravity · native + novadesk**), or via CLI (if `novadesk` is not on PATH, use `/Applications/novadesk.app/Contents/MacOS/novadesk` on macOS or `%LOCALAPPDATA%\Programs\novadesk\novadesk.com` on Windows):

   ```sh
   novadesk plugin add @novadesk-community/agent-agy-native
   ```

   You can also add a local checkout directly with `novadesk plugin add <local path>`.

3. On the **Agents** page, turn on **Antigravity · native + novadesk** (environment injection is managed automatically once the local endpoint is up).
4. Restart Antigravity — either click **Restart** on novadesk's **Antigravity** sidebar page (which closes any running window and relaunches it) or restart the stock app normally; for `agy`, open a new terminal.
5. Open Antigravity's model picker: novadesk's models come after Google's, tagged `novadesk`. In a terminal, `agy models` lists them and `agy --model novadesk-…` picks one.

**To change which models are added**: tick them in the row's model list filter on the Agents page, then restart Antigravity.

**To see which model each turn went to**:

```sh
tail -f ~/.config/novadesk/agy-native/daemon.log
```

## Features

- **Added, not replaced**: Google's catalogue entries stay as they are, and novadesk's come after them, tagged `novadesk`. A model with reasoning levels gets a level submenu, as Gemini does.
- **All of novadesk behind it**: requests for novadesk's models are served by novadesk's gateway, so every provider, subscription and routing group novadesk supports works, and its failover, usage tracking and privacy redaction apply as usual. Chat, tool calls and reasoning levels have been tested; image input has not been tested on its own.
- **Compaction at the real window**: a novadesk model is compacted at its own context window, not at the 256K cap Antigravity puts on Google-hosted models. A model with a 922K window and 128K of output, for example, is compacted at about 790K tokens.
- **Orchestrator**: a novadesk model can be the orchestrator model or the executor model, and can be mixed with Google's: Gemini plans, say, and a novadesk model carries the plan out.
- **`agy` in the terminal too**.
- **No change to the app**: Antigravity is not modified or re-signed, and it keeps updating itself. Turn the row off and Antigravity goes straight to Google again.
- **Low upkeep**: the local endpoint is a process of its own, so a restart of novadesk's plugin host doesn't take it down, and after a plugin update it is replaced by the new version without cutting off requests in flight.

### Options

Set them with `novadesk plugin options @novadesk-community/agent-agy-native '{…}'`, or with Options on the plugin page.

| Option | Default | Description |
| --- | --- | --- |
| `port` | `47390` | Port of the local endpoint, which listens on 127.0.0.1 only. |
| `shell` | `all` | `all`: export `CLOUD_CODE_URL` for both the app and new terminals (macOS/Linux shell profiles, Windows per-user env); `app`: macOS/Linux app-only; `off`: do not touch shell profiles or Windows user env. |
| `maxEntries` | `120` | The most entries to add; each reasoning level counts as one. |
| `orchestrator` | `both` | The Orchestrator roles novadesk models can take: `both` (orchestrator and executor), `executors` (executor only), or `off` (neither; flag polls are then no longer kept on Cloud Code, see below). |
| `upstream` | `https://daily-cloudcode-pa.googleapis.com` | Google's Cloud Code address. |
| `proxy` | empty | HTTP proxy for the connection to Google; when empty, `HTTPS_PROXY` is used. |
| `apiProvider` | `API_PROVIDER_OPENAI_RESPONSES_VERTEX` | The apiProvider the added entries declare. A Google one brings the 256K cap back. |
| `appPath` | empty | Custom path to the Antigravity executable (for portable or non-default installs); auto-detected when empty. |

How it works, in detail: [docs/DESIGN.md](docs/DESIGN.md) (in Chinese).

## Things to know

- **Platforms**: macOS (Apple Silicon) and Windows are verified. On Windows, turning the row on automatically sets and broadcasts the per-user `CLOUD_CODE_URL` environment variable, and turning it off (or setting `shell: "off"`) removes it cleanly; novadesk's **Antigravity** sidebar page also provides a one-click restart button. Linux takes the same route as macOS but hasn't been tested end to end.
- **An undocumented mechanism**: the rerouting relies on `CLOUD_CODE_URL`, an environment variable Antigravity's language server honors. Google doesn't document it, and a later version may drop it. If that happens, the plugin just stops having an effect; Antigravity itself keeps working.
- **Not together with gateway mode**: while novadesk's built-in Antigravity row (gateway mode) is on, Antigravity doesn't talk to Google, so there is no Google catalogue to add to.
- **It changes your shell profile**:
  - When the row is turned on, the plugin writes a marked block into your login shell's profile (`~/.zshrc` for zsh). The block exports `CLOUD_CODE_URL` only while the local endpoint is up.
  - Before the first change, the original file is backed up to `~/.config/novadesk/agy-native/backups/`.
  - When the row is turned off, the block is taken out.
  - If you'd rather the plugin left your shell profile alone, set `shell` to `off` and set `CLOUD_CODE_URL` yourself.
- **Changes take a restart**: after turning the row on or off, or changing the models it adds, restart Antigravity; for `agy`, open a new terminal.
- **All of Antigravity's Google traffic goes through the local endpoint**: every request passes `127.0.0.1:47390`. While the row is on and novadesk is running, the plugin starts the endpoint again whenever it exits. Until it is back, an Antigravity that is already running can't reach Google; restarting Antigravity connects it to Google directly.
- **Updating the plugin** (`novadesk plugin update`): the new version's endpoint starts first and takes over only once the old one has no request in flight, so a running task isn't cut off. If requests never stop for 30 minutes, the old endpoint makes way anyway, and whatever is still running then is cut off.
- **The Orchestrator trade-off**: the configuration Google sends makes Antigravity move its flag polls to the new AICode service. That route doesn't pass the local endpoint, and a few minutes later novadesk's models drop out of the Orchestrator's candidate lists. To keep them there, the plugin sets `use-aicode-mendel` to false, so flag polls stay on Cloud Code. Google can see this difference. If you don't use the Orchestrator, set `orchestrator` to `off`.
- **Account risk**: the requests that reach Google are Antigravity's own, passed on unchanged, apart from the flag above. But when one conversation mixes models, Google sees turns its models didn't write (see [Privacy](#privacy)). So there is no guarantee your use won't be noticed or limited. Whether to use the plugin, and whether that fits the terms of service, is your call.
- **A limit on entries**: by default at most 120 entries are added. Also, novadesk gives this row only some of its models by default; you can change that on the Agents page.

## Privacy

**Requests for novadesk's models** go to novadesk only, and novadesk sends them on to the provider you set up. They don't pass Google and don't carry your Google token. novadesk's privacy redaction applies to them if you have it on.

**Requests for Google's models** pass the local endpoint to Google unchanged; the endpoint doesn't log their content.

**What still goes to Google**: both of these come from Antigravity itself, not from this plugin.

- When you switch back to a Google model in a conversation, the whole history goes to Google, novadesk's turns included.
- Antigravity's safety check (Gemini Flash Lite) sends excerpts of the last few steps, and it also writes the checkpoint summaries of long conversations.

**Files kept on your machine**:

| Path | Contents |
| --- | --- |
| `~/.config/novadesk/agy-native.json` | Written by novadesk: on or off, the gateway address, this row's key and its model list |
| `~/.config/novadesk/agy-native/daemon.log` | The endpoint's log: which model each turn went to, how long it took and its token counts; no request headers or content |
| `~/.config/novadesk/agy-native/placeholders.json` | The placeholder number of each novadesk entry, so a saved model setting still names the same model after a restart |
| `~/.config/novadesk/agy-native/signature-vault.json` | The reasoning signatures novadesk's models put on tool calls; at most 5000, kept for 30 days |
| `~/.config/novadesk/agy-native/backups/` | Backups of shell profiles from before their first change |

**Local only**: the endpoint listens on `127.0.0.1` only and serves only Antigravity and agy on this computer. It refuses a request whose Host isn't `127.0.0.1` or `localhost`, and one that carries `Origin` or `Sec-Fetch-Site`, as a browser's requests do, so a web page can't use novadesk's models through it. Its control routes also need a local token.

## License

[MIT](LICENSE).

- Inspired by [AGY Lab](https://github.com/Fanch-hui/agy-lab): put a local endpoint between the language server and Google, add entries to the model catalogue, and serve those entries' generation requests. No AGY Lab code is used.
- The two go about it differently. AGY Lab rebuilds and re-signs a copy of the app, and patches the language server and the UI. This project leaves the app alone: `CLOUD_CODE_URL` reroutes it, the entries' `apiProvider` keeps them clear of the 256K cap, a flag puts them on the Orchestrator's lists, and novadesk serves the models. See [NOTICE.md](NOTICE.md).
- The plugin icon is Antigravity's logo, taken from the icons novadesk ships (MIT); the logo itself is Google's.
- Antigravity, agy and Google Cloud Code are Google's products. This project is not affiliated with Google, with novadesk's authors, or with AGY Lab.
