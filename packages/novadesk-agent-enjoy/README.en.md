[简体中文](README.md) | [English](README.en.md)

# Enjoy · NovaDesk Agent

Put Enjoy on NovaDesk's Agents page and hand Enjoy NovaDesk's models, so you can
pick one of NovaDesk's models as the model behind Enjoy.

Works on **Windows / macOS / Linux**, for **Enjoy ≥ 0.7.0**.

---

## What it does

- **Enjoy shows up on NovaDesk's Agents page.** Once the plugin is installed,
  Enjoy is a row in NovaDesk's Agents list; flip its switch and NovaDesk takes
  it over.
- **Every model at once.** The models and routing groups you have in NovaDesk
  are written into Enjoy in one go, so you can switch between them in
  Enjoy's own model picker without going back to NovaDesk.
- **Nothing else is touched.** Only two rows of Enjoy's `user_settings`
  table change: `openai` and `gpt_engine`. Speech recognition, speech
  synthesis, your existing chat members and your existing conversations are
  left alone.
- **Disconnect puts it back.** The previous values of every key are kept and
  restored when you disconnect or remove the plugin, so your EnjoyAI setup
  survives a round trip. Only rows that still hold what the plugin wrote are
  restored: a setting you changed yourself in Enjoy meanwhile is yours, and
  is left alone.
- **Cross-platform.** The same paths and commands on Windows, macOS and
  Linux.

---

## Install

Add the repository in NovaDesk → **Plugins**:

```text
github:Emilia06120878/novadesk-agent-enjoy
```

Or with the NovaDesk CLI:

```bash
novadesk plugin add github:Emilia06120878/novadesk-agent-enjoy
```

---

## Getting started

### What you need

- **NovaDesk** installed, its gateway answering on `127.0.0.1:3425`.
- **Enjoy 0.7.0 or newer** installed and signed in (the sign-in decides
  which database is the live one).
- At least one usable model or routing group in NovaDesk.

### Steps

1. **Run the doctor**: `node tools/doctor.mjs`. It finds Enjoy on this
   machine, says where its database is, prints the current model settings
   and checks that the gateway answers.
2. **Install the plugin**: run one of the commands above, or
   `novadesk plugin add github:Emilia06120878/novadesk-agent-enjoy`.
3. **Take it over in NovaDesk**: Agents page → **Enjoy** → set the provider to
   `novadesk`.
4. **Restart Enjoy** (important): Enjoy reads its settings when it starts,
   so an Enjoy that is already open needs one restart to see the models.
5. **Pick a model in Enjoy**: Settings → **Default AI engine** → engine
   **OpenAI**, and the model dropdown now holds NovaDesk's models. Each chat
   agent can pick one too.

> If Enjoy says it needs an OpenAI API key, ignore it — the plugin has
> already filled one in. Save the settings and it is there.

---

## Commands

| What | How |
| :--- | :--- |
| **Check before installing** | `node tools/doctor.mjs` |
| **Check, machine-readable** | `node tools/doctor.mjs --json` |
| **Put the settings back** | `node tools/doctor.mjs --restore` |
| **Install the plugin** | `novadesk plugin add github:Emilia06120878/novadesk-agent-enjoy` |
| **List the detected agents** | `novadesk ls` |
| **See Enjoy's state** | `novadesk enjoy` |
| **Disconnect and restore** | `novadesk enjoy provider default` |
| **Remove the plugin** | `novadesk plugin rm novadesk-agent-enjoy` |
| **Run the tests** | `npm test` |

---

## How it works

```text
NovaDesk's Agents page
    │  set the provider to novadesk
    ▼
NovaDesk agent plugin enjoy.agent.mjs
    │  works out the keys to write, in NovaDesk's moejs sandbox
    ▼
NovaDesk writes the bridge file
  ~/.config/novadesk/enjoy-novadesk.json
    │  the gateway's address, the gateway's key, NovaDesk's model list
    ▼
index.mjs (the Bun plugin host)
    │  watches the bridge file → translates → writes Enjoy's database
    ▼
Enjoy's user_settings table
  openai      = {key, baseUrl, models: "group/gp-glm5.3,group/gp-kimi-k3.1-pro,…"}
  gpt_engine  = {name: "openai", models: {default, lookup, translate, analyze, extractStory}}
    │
    ▼
Enjoy's settings and chats → NovaDesk's models in its own model picker
```

### Why there is a bridge file

A NovaDesk agent plugin can only have NovaDesk write **one file**, and Enjoy's
model configuration lives in a SQLite database. The bridge file is the one
channel that carries NovaDesk's model list to something allowed to write the
database. The same shape is already at work in
[`novadesk-agent-deeptutor`](https://github.com/Emilia06120878/novadesk-agent-deeptutor)
and [`novadesk-agent-toonflow`](https://github.com/Emilia06120878/novadesk-agent-toonflow).

### How Enjoy is found

The first of these that fits wins:

1. The `ENJOY_DATABASE` environment variable, naming the database file.
2. Enjoy's own settings file, `%APPDATA%\Enjoy\settings.json`. It says where
   the library is and which user is signed in, and the database is at
   `<library>\<user id>\enjoy_database.sqlite`. **This is the reliable one.**
3. The `LIBRARY_PATH` environment variable, and the usual places such as
   `Documents\EnjoyLibrary`.

### What is written

Two rows of the `user_settings` table, and nothing else:

| key | content |
| :--- | :--- |
| `openai` | `{key: "novadesk-enjoy", baseUrl: "http://127.0.0.1:3425/v1", models: "<model ids, comma separated>"}` |
| `gpt_engine` | `{name: "openai", models: {default, lookup, translate, analyze, extractStory}}` |

Every model named in `gpt_engine.models` has to be one NovaDesk offers: the
old value was EnjoyAI's `gpt-4o`, which the gateway does not have, so it
becomes the first model of NovaDesk's list.

**Left alone**: `stt_engine` (speech recognition), `tts_config` (speech
synthesis), and the `chat_members` / `chat_agents` / `conversations` tables.

---

## Things to know

- **Enjoy needs one restart** to read the new model settings. It reads
  `user_settings` when it starts.
- **Your existing chat members and conversations are not changed.** Each
  chat member keeps its own engine and model, and the plugin does not touch
  them. Change them one by one in the chat's settings; a **new** member
  picks up the global default, which is NovaDesk's model.
- **Speech recognition and synthesis stay as they were.** If you switch
  speech recognition to OpenAI yourself, it will ask NovaDesk's gateway for
  `/v1/audio/transcriptions`, and the gateway has no `whisper-1`.
- The plugin only writes two rows in Enjoy's database. It does not change
  Enjoy's files, and it does not change how Enjoy starts, so upgrading Enjoy
  is unaffected.
- If Enjoy is running while the plugin writes, it waits a moment (up to
  five seconds) rather than fighting for the lock. Closing Enjoy before you
  take over is the surest way.

---

## Questions

### Enjoy is not on NovaDesk's Agents page

The plugin is not installed, or NovaDesk has not reloaded it. Turn the plugin
off and on again in NovaDesk, then run `novadesk ls` and look for Enjoy.

### It is connected, but Enjoy's model dropdown still shows the old models

Enjoy needs a restart. The list in Settings → Default AI engine is read when
it starts.

### Enjoy says it needs an OpenAI API key

That is what it says before the plugin is connected. The `openai` row the
plugin writes already has a key; open the settings page again and it is
there. Save it once.

### Chatting says the model does not exist

The model you picked is not a chat model on NovaDesk's gateway (an image or a
video model, say). Pick a text model in Enjoy's dropdown instead.

### I want everything back the way it was

```bash
novadesk enjoy provider default
```

Removing the plugin disconnects and restores it as well. You can also do it
by hand with `node tools/doctor.mjs --restore`. Either way, only rows that
still hold the plugin's values are restored — a setting you changed yourself
in Enjoy is never overwritten.

### Enjoy is installed somewhere else and the plugin cannot find it

Point the `ENJOY_DATABASE` environment variable at the database file:

```bash
ENJOY_DATABASE="D:\Apps\EnjoyLibrary\<your user id>\enjoy_database.sqlite" node tools/doctor.mjs
```

---

## Layout

```text
enjoy.agent.mjs           the moejs agent descriptor and connect()
index.mjs                 the Bun plugin host: finds Enjoy, watches the bridge, writes the database
lib/constants.mjs         paths, environment expansion, atomic JSON writes
lib/discovery.mjs         finds Enjoy on this machine
lib/bridge.mjs            translates the bridge file into Enjoy's settings
lib/settings.mjs          reads and writes user_settings (node:sqlite, bun:sqlite as fallback)
package.json              the package and its NovaDesk plugin declaration
tools/doctor.mjs          the preflight check: Enjoy, the database, the settings, the gateway
test/                     tests for the descriptor, the translation, the discovery, the database and the round trip
docs/enjoy-config.md      where Enjoy's configuration really lives (with source evidence)
docs/agent-plugin-contract.md  NovaDesk's agent plugin contract
```

---

## License

[MIT](LICENSE).
