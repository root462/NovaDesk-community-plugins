[中文](./README.md)

<!-- banner -->

# novadesk-systalyze

<a href="https://github.com/zszwnes/novadesk-systalyze"><img src="https://img.shields.io/badge/Star-on%20GitHub-f5c518?style=for-the-badge&logo=github" alt="Star on GitHub" height="48"></a>

[Systalyze](https://systalyze.com) (`https://inference.systalyze.com/v1`) as a provider in [novadesk](https://github.com/yetone/novadesk):
its 10 models ship with capabilities and prices, so one sign-in is enough to use them from novadesk, Codex and OpenCode.
Usage shows on the account row, in `novadesk quota`, and in the gateway's `/v1/novadesk/quotas`: paste a console
session and you get the **official balance and real billing**; leave it out and the plugin estimates from novadesk's own ledger.

- **Models**: all 10 of `GET /v1/models` are preset in `models.mjs`, with context and output limits, vision, reasoning, the `low`/`medium`/`high` effort levels, and a reference price per million tokens. At runtime the real endpoint still wins: new models appear on their own, and when the endpoint is down the preset table comes back.
- **API shape**: everything goes through `/v1/chat/completions` (`@ai-sdk/openai-compatible`). The vendor also serves `/v1/responses` and `/v1/messages`, but chat completions is the one shape that works for all 10 models, so there is no per-model API split.
- **Usage (official)**: paste a `console.systalyze.com` session cookie when signing in (optional) and the card carries two rows — **Balance** (left / granted, with a real percentage) and **Today's spend** (USD, tokens, calls).
- **Usage (estimate)**: without a console session it falls back to novadesk's `usage.jsonl` and reports today's tokens and estimated cost only. Set a daily budget in the options and that window becomes a real percentage window, which novadesk's router steers around.

The card is deliberately just those two rows: 7 days / 30 days / per model are statistics novadesk works out from its own
ledger, so the plugin doesn't repeat them and doesn't fill the card up.

## Where usage comes from

**The inference endpoint has no quota API.** It exposes four endpoints: `/v1/models`, `/v1/chat/completions`, `/v1/responses`, `/v1/messages`.
All of the following answer 404 `{"error":{"message":"unknown route"}}`:

`/v1/usage`, `/v1/me`, `/v1/balance`, `/v1/credits`, `/v1/quota`, `/v1/subscription`,
`/v1/account`, `/v1/key`, `/v1/user`, `/v1/keys/me`, `/v1/limits/me`, `/v1/rate-limits`,
`/v1/whoami`, `/v1/profile`, `/v1/plan`, `/v1/stats`, `/v1/billing`, `/v1/spend`,
`/v1/dashboard/billing/*`, `/openapi.json`, `/docs`, `/swagger.json`.

No response header carries a quota or a balance either (only Cloudflare's), so novadesk's built-in
`balance=/v1/usage` does not apply to a custom provider.

**The balance lives on the console API.** `console.systalyze.com` is **a separate login system** (better-auth): an
inference key against its `/api/v1/me` gets `401 {"error":{"code":"API401"}}`, but it accepts its own session cookie
`__Secure-better-auth.session_token` (the one in F12 › Application › Cookies; that single cookie is enough).
The plugin reads:

| Request | What you get |
|---|---|
| `GET /api/v1/me` | email, `activeTenantId`, `activeProjectId` |
| `GET /api/v1/tenants/<tenant>/billing` | `balance.availableMicroUsd` (remaining, micro-USD) |
| `GET /api/v1/tenants/<tenant>/billing/grants` | top-ups and grants; their sum is the granted credit |
| `GET /api/v1/projects/<project>/inference-usage?groupBy=day\|model` | real calls, tokens, `chargeMicroUsd` |

So there are two paths and the plugin picks one:

1. **Session present → official numbers** (recommended). Two windows: the balance ("how much is left / out of how
   much", with a real percentage) and today's spend (USD, tokens, calls). Correct across clients and machines.
2. **No session → estimate from the local ledger.** It reads `~/.config/novadesk/usage.jsonl`, keeps rows whose
   `provider` is `systalyze` / `systalyze-plugin` or whose `host` is `inference.systalyze.com`, sums today's
   tokens and prices them; `kind:"model_list"` probe rows are skipped. No extra permission, no network call — but
   **other clients (curl, other tools) are not counted here**, and the prices are estimates.

An expired session (401) never breaks the output: the plugin falls back to the estimate and puts the reason in
`novadesk quota`'s `error`.

## Install

In the novadesk app: **Plugins › Discover › Unofficial plugins · GitHub**, search `systalyze`.

Or from the command line (this repo carries the `novadesk-plugin` topic):

```sh
novadesk plugin add github:zszwnes/novadesk-systalyze
```

Or from a checkout:

```sh
novadesk plugin add ./
```

## Sign in

```sh
novadesk plugin login systalyze
```

It asks for two things, then for the `stlzi_` key:

1. **Account name** (optional) — left empty, the account shows as `key …last4`.
2. **Console session cookie** (optional) — paste it to get the official balance. Three forms are accepted:
   - a full cookie header: `__Secure-better-auth.session_token=…; other=…`
   - just the value (about 79 chars, starting with `s.`)
   - just `__Secure-better-auth.session_token=…`

    Where to get it: sign in to [console.systalyze.com](https://console.systalyze.com) → F12 → Application →
    Cookies → `https://console.systalyze.com` → `__Secure-better-auth.session_token` → copy the Value.
    It is **a login credential**, on par with a password: it is stored only in this machine's
    `~/.config/novadesk/plugin-auth.json` under `metadata.console`, and the plugin sends it only to
    `console.systalyze.com`. Sessions last about 7 days; sign in again when it expires.

Leaving it empty is fine — you can add the `consoleSession` option later, or just run
`novadesk plugin login systalyze` again.

```sh
novadesk provider test systalyze  # one tiny real chat request
novadesk quota systalyze          # the usage windows
novadesk models | grep systalyze  # the models
```

## Models

All 10 models of `GET /v1/models` are preset in `models.mjs`; the fields come from probing the real endpoint:

| Model | context | output | vision | price $/M (in / out / cache read) |
|---|---|---|---|---|
| `deepseek-ai/DeepSeek-V4.1-Flash-1017` | 1,048,576 | 384,000 | ✓ | 0.30 / 1.20 / 0.006 |
| `deepseek-ai/DeepSeek-V4-Flash-0731` | 1,048,576 | 384,000 | — | 0.14 / 0.28 / 0.03 |
| `deepseek-ai/DeepSeek-V4-Pro-0813` | 1,048,576 | 384,000 | — | 1.32 / 3.96 / 0.13 |
| `zai-org/GLM-5.3` | 1,048,576 | 262,144 | — | 1.40 / 4.40 / 0.26 |
| `zai-org/GLM-5.3-Flash` | 1,048,576 | 262,144 | ✓ | 0.15 / 0.50 / 0.03 |
| `zai-org/GLM-5.2` | 1,048,576 | 262,144 | — | 1.40 / 4.40 / 0.26 |
| `moonshotai/Kimi-K3` | 1,048,576 | 131,072 | ✓ | 3.00 / 15.00 / 0.30 |
| `Qwen/Qwen3.8-27B` | 262,144 | 131,072 | ✓ | 0.40 / 3.00 / 0.04 |
| `google/gemma-4-26B-A4B-it` | 131,072 | 32,768 | ✓ | 0.13 / 0.40 / 0.05 |
| `meta-models/Muse-Glimmer-30B` | 131,072 | 32,768 | ✓ | 0.20 / 0.60 / 0.03 |

- All of them take tool calls and reason; the effort levels are `low` / `medium` / `high` (probing showed
  `reasoning_effort` also accepts `minimal`/`xhigh`/`max`, but the plugin keeps the common subset).
- The prices are **an estimate from public upstream list prices** — the vendor publishes none. Edit `cost` in
  `models.mjs` to change them.
- At runtime the real `GET /v1/models` list wins; a model it doesn't know gets `genericModel()`'s conservative
  defaults, and when the endpoint is down the preset table comes back with a `novadesk.fellBack` mark so novadesk
  doesn't cache it for long.

## Usage windows

**Two rows, whichever path is taken.**

**With a console session (official):**

| Window | Contents | Shape |
|---|---|---|
| Balance | `$50.9706 available · used $0.0294 / $51.0000` | percentage (`unit: usd`, `limit` = granted credit) |
| Today (official) | `$0.0294 · 21K tokens · 282 calls` | `aside`, USD |

**Without a session (local estimate):**

| Window | Contents |
|---|---|
| Today (local estimate) | today's tokens, calls and estimated cost |

Both are `aside` windows — **they show usage, they never stop you from using the key**. In the estimate path, giving
a daily budget turns the today window into a real percentage window (`unit: usd`) and novadesk's router starts
steering around an account that is over it.

```sh
novadesk plugin options novadesk-systalyze '{"budgetDaily":1}'
```

Budgets only affect the estimate path; on the official path the limit is the real granted credit.

> **Why today's spend has no `N%`**: novadesk only draws a percentage when a window carries `amount` or `limit`;
> otherwise it prints `display` verbatim. Today's spend has no cap, so the plugin leaves `amount` and `limit` out —
> adding them gets you a `0%` prefix that can never move. The balance window does have a real cap (the granted
> credit), so it keeps `amount`/`limit`/`used`, and that percentage is real.

## Options

| Option | Default | Meaning |
|---|---|---|
| `consoleSession` | `""` | Console session cookie. Given, the plugin reads the official balance and real billing; empty, it estimates from the local ledger. The one typed at sign-in is stored in the account's `metadata.console` and this option wins over it (handy for sharing one session across accounts, or topping it up without signing in again) |
| `localUsage` | `true` | Off: show no estimate windows. It does **not** affect the official path |
| `budgetDaily` | `0` | Daily budget in USD, estimate path only. `>0` turns the today window into a percentage one |

## Layout

| File | What it does |
|---|---|
| `package.json` | Plugin metadata; `novadesk.icon` is the site's own `console.systalyze.com/favicon.svg` (161×161, adapts to dark mode), used on the discovery card and the installed row |
| `index.mjs` | The plugin: `config` / `auth`(methods, loader, usage) / `provider.models` / `chat.headers`; helpers hang off `_internal` (every function an entry file exports is called as a plugin) |
| `models.mjs` | The preset capabilities and prices of the 10 models |
| `console-usage.mjs` | Official numbers: normalises the session cookie, reads `/me`, `/billing`, `/billing/grants`, `/inference-usage?groupBy=day` (no per-model request), cached for 60 seconds |
| `usage-store.mjs` | Reads `usage.jsonl`, sums per window, prices it (parsed rows cached by size+mtime) |
| `test/smoke.mjs` | Offline smoke test; `REAL_KEY=stlzi_… node test/smoke.mjs` adds a check against the real endpoint |
| `test/seed-usage.mjs` | Puts a few synthetic rows in a sandbox's `usage.jsonl`, so the windows have numbers |
| `e2e.sh` | Manual check: this checkout in a real novadesk, in a sandbox |

## Development

```sh
npm test                          # offline smoke test, no network, no key
REAL_KEY=stlzi_… npm test         # adds a check against the real endpoint (10 models)
```

Manual check with a real novadesk (sandbox in `.e2e/`, your own config untouched):

```sh
SYSTALYZE_KEY=stlzi_… ./e2e.sh          # add the plugin, sign in, list models, one real request
SEED=1 SYSTALYZE_KEY=stlzi_… ./e2e.sh   # also puts a few synthetic rows in the sandbox ledger
SYSTALYZE_KEY=stlzi_… SYSTALYZE_CONSEC="$(cat cookie.txt)" ./e2e.sh   # sign in with a console session too
```

A sandbox ledger starts empty, so without `SEED=1` all three windows read `0 tokens · 0 calls`.

Release steps: [RELEASE.md](./RELEASE.md).

## Known behaviour

- When a provider the user configured by hand already has the id, novadesk renames the plugin's provider to
  `systalyze-plugin`; the usage sum counts both ids and the host name.
- Occasional `503 {"error":{"message":"the model \`X\` is unavailable"}}` (seen once each on GLM-5.3 and Kimi-K3) —
  retry. An invalid `reasoning_effort` also shows up as a 503 rather than a 400.
- The reasoning field isn't uniform: `deepseek-*` uses `message.reasoning_content`, the rest use
  `message.reasoning`; the gateway converts, and the plugin declares `interleaved.field` per model.
- Failed requests (`status >= 400`) count as calls and are reported in the windows' `error`, but cost nothing.
- The official path caches console responses for 60 seconds (at most one `/me`, `/billing`, `/billing/grants`
  and `/inference-usage` call per minute). A session lasts about 7 days; once it expires the reason shows up in
  `novadesk quota`'s `error` and the plugin falls back to the estimate instead of failing.

## License

MIT