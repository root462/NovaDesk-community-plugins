---
name: novadesk-setup
description: Set up and manage novadesk (usenovadesk.ai) for what the user wants through its `novadesk` command — add a vendor's API key or a subscription, point Claude Code, Codex, OpenCode or another agent at a model, build and change routing groups with fallbacks and rules (by time of day, length, image, folder or compaction), install, sign in to and configure plugins, give other devices gateway keys with budgets, rename, price or turn off models, and give every agent the same MCP servers, instructions and web search. Use when the user asks to configure, set up, manage or change novadesk (配置 novadesk / 设置 novadesk / 管理 novadesk / 加供应商 / 调路由 / 配插件), or describes a setup in their own words ("use DeepSeek in Claude Code", "cheaper model during peak hours", "fall back to my relay when Claude runs out").
---

# Set novadesk up

[novadesk](https://usenovadesk.ai) puts every model the user has (subscriptions,
coding plans, API keys) behind one local gateway and points their agents
at it. Everything its app does has a `novadesk` command. Turn what the
user asks for into those commands, run them, and show what changed.

## Before anything

1. Find the command: `novadesk --version`. If it isn't found, the app can put
   it on the PATH (Settings › About › Command line › Add to PATH), or run the
   app's own program: `/Applications/novadesk.app/Contents/MacOS/novadesk` on a
   Mac, `%LOCALAPPDATA%\novadesk\novadesk.exe` on Windows.
2. Read what is there before changing it:

   ```sh
   novadesk ls            # the agents here, and the model each is on
   novadesk providers     # vendors and keys
   novadesk accounts      # signed-in subscriptions
   novadesk groups        # routing groups
   novadesk models        # novadesk's catalog before per-agent filters, as provider/model
   ```

3. Check the exact form of a command with `novadesk <command> --help` (or
   `novadesk help` for all of them). `-h` or `--help` anywhere only prints
   help and changes nothing. If a command or option below is refused as
   unknown, the user's novadesk is older: `novadesk update` installs the newest,
   after asking them.

## How to work

- Do what the user asked and nothing more. Don't change an agent, group or
  key they didn't mention.
- Ask first, saying exactly what will change, and wait for a yes:
  - before anything that removes or replaces (`rm`, `default`, `off`,
    `group add` with a name already in use, `provider models <id> <ids…>`,
    which replaces the list, `model disable`);
  - before changing what the user's other agents run on: another agent's
    model, a routing group an agent uses (`novadesk ls` shows which), a
    provider or plugin they reach, `visible`, or a Library change for
    several agents.
  Being asked to remove something is not the yes yet: look up what goes
  with it (its keys, the groups and agents that use it), tell the user, and
  ask. Adding something new that nothing uses yet needs no question.
- Before a larger setup, `novadesk save before-setup` keeps every agent's
  settings as a profile; `novadesk use before-setup` puts them back.
- After each change, show the result (`novadesk group <id>`, `novadesk <agent>`,
  `novadesk providers`) in a line or two, not the whole output.
- Use the commands, never edit novadesk's own files (`providers.json`,
  `library.json` and the rest): the commands check values, lock the files
  and write the agents' configs to match.
- An agent reads its model at start. After pointing one at a new model, tell
  the user to restart it; if it is the agent you are running in, the change
  takes effect in its next session.
- An API key goes on the command line as the user gave it. Don't repeat it
  back, and never write it into a file in a project.

## Models and keys

Model ids are `provider/model`, as `novadesk models` lists them (a bare model
id works when one provider serves it). A routing group is `group/<id>`.

```sh
novadesk presets                              # vendors novadesk knows: just add a key
novadesk provider add deepseek sk-…           # a preset; again adds a second one (deepseek-2)
novadesk provider add "My Relay" url=https://relay.example.com/v1 key=sk-…        # any OpenAI-compatible API
novadesk provider add "Own Claude" anthropic=https://gw.example.com key=sk-…      # an Anthropic-compatible one
novadesk provider add ollama url=http://127.0.0.1:11434/v1                        # a local model server
novadesk provider test <id>                   # send a tiny request to each endpoint
novadesk provider models <id>                 # fetch its model list again
novadesk provider models <id> model-a model-b # the models it serves, when the vendor has no list
novadesk provider fallback <id> <provider/model>…   # where requests go when it is out of quota or down
novadesk provider off|on <id>                 # stop using it, kept; or use it again
```

`novadesk provider --help` lists every `k=v` a custom vendor takes (headers,
balance endpoint, context length, user agent).

Subscriptions are signed in through the browser, by the user:

```sh
novadesk accounts add claude      # or codex, gemini, antigravity
novadesk accounts add copilot
novadesk plugin add <name>        # a community plugin's subscription (novadesk plugin --help)
novadesk plugin login <provider>
```

Start the sign-in and tell the user to finish it in the window that opens.
Never ask for, type or keep a password: the vendor's own page takes it.
To limit a subscription account: `novadesk provider account-cap <id> <account> 70`
(use up to 70% of each window), `novadesk provider rpm <id> 20`.

## Point an agent at a model

```sh
novadesk agents                         # every agent novadesk supports
novadesk models claude                  # what Claude Code can pick, and why others aren't
novadesk claude deepseek/deepseek-chat  # set its model (also: codex, gemini, opencode, pi, …)
novadesk codex effort high              # another field (novadesk codex --help lists them)
novadesk claude default                 # take novadesk out: back to what it had before
```

Subagents can have a model of their own. Set it here rather than asking the
lead agent to name a model each time, which it does only sometimes:

```sh
novadesk codex subagent_model deepseek/deepseek-chat   # every Codex subagent, whatever its lead asks for
novadesk codex subagent_model group/cheap              # or a routing group
novadesk codex subagent_model default                  # back to the lead's pick
novadesk codex subagent_effort low                     # their reasoning effort
novadesk claude subagent deepseek/deepseek-chat        # Claude Code's subagents
```

## Routing groups

A group is several models an agent picks as one. `routing=order` tries them
in order (the next when one can't answer); `smart` (default) prefers the
subscription renewing soonest; `usage`, `pace`, `rotate`, `weight` and
`manual` are in `novadesk group --help`.

```sh
novadesk group add "Opus anywhere" models=claude/claude-opus-5-5,openrouter/anthropic/claude-opus-5.5 routing=order
novadesk group set opus-anywhere models+=deepseek/deepseek-chat   # append; models-= drops one
novadesk group set opus-anywhere stays=session                    # keep a conversation on one account
novadesk group add free-pool models='openrouter/*:free' routing=order   # a pattern; quote it
novadesk group template                     # ready-made groups from the user's own models
novadesk claude group/opus-anywhere         # an agent uses the group
```

`group add` with a name already in use replaces that group; check
`novadesk groups` first. `novadesk group template <kind>` makes the group at
once, so list the kinds and ask before making one.

Rules decide which model a turn goes to first. The first rule that matches
wins; the group's other models stay behind it as fallbacks.

```sh
novadesk group rule add <group> use=<model> time=09:00-18:00 days=mon-fri tz=Asia/Shanghai   # peak hours elsewhere
novadesk group rule add <group> use=<model> time=09:00-18:00@Asia/Shanghai                   # the same zone, written after the hours
novadesk group rule add <group> pause=<model> time=22:00-08:00     # leave a model out overnight
novadesk group rule add <group> use=<model> tokens=200k            # long requests
novadesk group rule add <group> use=<model> images                 # requests with an image
novadesk group rule add <group> use=<model> compact                # an agent's compaction summary
novadesk group rule add <group> use=<model> folders=~/work/acme    # one project
novadesk group rule add <group> use=<model> agents=codex           # one agent
novadesk group rule add <group> use=<model> intent="a quick question" classifier=<small model>
novadesk group rule <group>             # the rules, numbered
novadesk group rule rm <group> <n>
novadesk group rule mv <group> <n> <to>
```

`<model>` must be one of the group's models. Without `tz=`, times are on
the clock of the computer novadesk runs on. `novadesk group rule --help` has
every condition.

## Other devices, people and budgets

Other computers and apps reach the gateway with a gateway key, once
Settings › Network and sharing › Share on local network is on.

```sh
novadesk gateway-key add laptop                 # prints the new key
novadesk gateway-key list
novadesk gateway-key limit <id> month --cost 20 # a budget in USD; day, week, month, 10d, 5h
novadesk gateway-key limit <id> add day --tokens 2m   # one more limit; every one must have room
novadesk gateway-key models <id> 'deepseek/*' group/daily   # only these models
novadesk gateway-key limit <id> off
```

A Claude, ChatGPT or other subscription is for its owner's own use. Never
set up a key that lets another person use one: hold any key you make for
someone else to API-key providers with `gateway-key models`.

## Models agents are shown

```sh
novadesk model name deepseek/deepseek-chat "DS Chat"   # the name it goes by everywhere
novadesk model disable '*preview*'                     # refused on every route; novadesk model enable undoes it
novadesk model price my-relay/gpt-x 1,4,0.1,1.25       # USD per 1M: input, output, cache read, cache write
novadesk model context my-relay/claude-opus-5-5 1m
novadesk model tier <provider/model> fast              # the vendor's fast tier for it (novadesk model tier --help)
novadesk visible zed deepseek,daily                    # an agent shown only these providers, families or groups
novadesk visible zed all
```

After changing model visibility, run `novadesk models <agent>` (for example,
`novadesk models codex`). Check the model's full id in the list of models
shown to that agent. The explanation below can name models it leaves out.
If the user wants the model in an open Codex chat, check that chat's
picker before saying it's selectable. If you can't see the picker, report
what novadesk lists and leave the desktop result unconfirmed.

## Plugins

Plugins add subscriptions (community sign-ins), OpenCode provider plugins,
pi packages and gateway middleware. novadesk's own features (Sessions,
Library, routing groups…) are built-in plugins.

```sh
novadesk plugin list                          # installed plugins, on or off
novadesk plugin add <name>                    # a community plugin by name, an npm package, github:owner/repo or a path
novadesk plugin login <provider> --no-open    # sign in to a provider it adds; prints the link for the user to open
novadesk plugin on|off <name>
novadesk plugin options <name>                # what it is handed; novadesk plugin options <name> '<json>' sets it
novadesk plugin update                        # the newest version of each
novadesk plugin autoupdate <name> on|off|default
novadesk plugin builtin                       # novadesk's built-in plugins; builtin on|off <id>
```

`plugin rm`, `plugin logout`, `plugin off`, `plugin builtin off` and
`plugin preset` take something away from every agent: ask first.

## Everything agents share

```sh
novadesk library                                       # what each agent is given
novadesk library mcp add context7 https://mcp.context7.com/mcp agents=claude,codex
novadesk library mcp add <name> <command> <args…>      # a stdio server
novadesk library instructions set notes.md             # instructions every agent reads (- for stdin)
novadesk library instructions agents claude,codex
novadesk library skill agents <skill> claude,codex     # skills are added from the app's Library › Market
novadesk search add tavily tvly-…                      # web search for models that can't search themselves
novadesk search add you                                # You.com, free with no key
```

## A novadesk on another computer

The `novadesk` command manages the novadesk on the computer it runs on. For a
novadesk elsewhere (a server, another machine on the network), use its
Management API, and only with a gateway key its owner made able to manage
it: on that computer, `novadesk gateway-key admin <id> local|any`, or the
key's menu › Advanced in the app. Never turn that on yourself, and keep the
key out of files and output.

```sh
B=http://<host>:3425/v1/novadesk/admin   # ask for the address; KEY is the user's
curl -s $B/providers -H "Authorization: Bearer $KEY"
curl -s $B/routing-groups -H "Authorization: Bearer $KEY"
curl -s $B/routing-groups/team -H "Authorization: Bearer $KEY"
curl -s -X POST $B/routing-groups/create -H "Authorization: Bearer $KEY" \
  -d '{"id":"team","name":"Team","members":["deepseek/deepseek-chat","glm/glm-5.3"]}'
curl -s -X POST $B/routing-groups/update -H "Authorization: Bearer $KEY" \
  -d '{"id":"team","members":["glm/glm-5.3","deepseek/deepseek-chat"]}'   # only the fields sent change
```

A member is `provider/model`, `provider/model#<account>` or `group/<id>`.
Saved keys and sign-ins are never served. The whole API is in
https://usenovadesk.ai/docs/remote.html#admin; the same ask-first rules hold.

## Running and keeping it

```sh
novadesk healthcheck                 # exit 0 when the gateway answers
novadesk daemon install              # a server: the gateway as a service, started at boot or login
novadesk web --lan                   # the app's window in a browser, for a machine without a desktop
novadesk backup <file>               # everything in one file, sealed with a passphrase; novadesk restore <file>
novadesk webdav on <address>         # the same setup on every computer (also s3, github)
novadesk usage 7d                    # what each agent, model and account used
novadesk quota                       # what is left of each subscription and key
```

## Don't

- Don't run `novadesk quota reset` (it spends one of a Codex account's resets),
  `novadesk library skill rm --all`, `novadesk group auto off`, `novadesk provider rm`,
  `novadesk accounts import` (it signs the other tool out) or
  `novadesk daemon install` unless the user asked for exactly that and said
  yes once you told them what it does.
- Don't sign the user in or out of anything, or switch the account an agent
  is signed in to, without asking.
- Don't run novadesk with sudo.
