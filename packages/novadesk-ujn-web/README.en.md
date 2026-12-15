# <img src="docs/logo.svg" width="28" height="28" align="top" alt="" /> novadesk-ujn-web

[中文](README.md)

![NovaDesk Plugin](https://img.shields.io/badge/NovaDesk-Plugin-1E5AA8)
![Node](https://img.shields.io/badge/node-%3E%3D22-0C7A43)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![License](https://img.shields.io/badge/license-MIT-blue)

## What it is

A [NovaDesk](https://github.com/yetone/novadesk) provider plugin that brings Ji'nan University's campus models (ChatUJN: DeepSeek / GLM / Qwen) into NovaDesk through the university's WebVPN.

- **Unofficial**: not affiliated with Ji'nan University or with NovaDesk.
- **Text only**: the campus models accept text input only, no images.
- **Sign in by hand**: the plugin opens the campus portal's app list, you complete the university single sign-on in your own Chrome and open ChatUJN, then put one request's URL, its `Cookie` request header and its token into three fields. The plugin does no browser automation, stores no campus password, and starts no local server.
- **Chinese by default**: sign-in steps, errors and the account card are shown in Chinese unless NovaDesk's language is set to English.

## Install

```bash
# During development: install from the GitHub repository
novadesk plugin add github:userzbb/novadesk-ujn-web

# Once published to npm
novadesk plugin add novadesk-ujn-web

# Install from a local directory (repo root = plugin root)
novadesk plugin add ./
```

## Sign in (three fields, one thing each)

In NovaDesk's **Providers → UJN Web** pick "用 Chrome 登录校园账号 / Sign in with your campus account in Chrome"; the plugin opens the campus portal's app list. Sign in, then take three things from **one** request to `…/api/…` — its **Request URL**, **everything after the colon** of its **Cookie:** line, and (when it has one) the string after **Authorization: Bearer**.

1. The page the plugin just opened is the campus portal's app list (`http://one.ujn.edu.cn/up/view?m=up#act=up/appstore/applist`, through the WebVPN's fixed address). Complete the university single sign-on as usual (captcha / second factor included), then **click ChatUJN in the list** to open it and stay on its chat page.
2. On that page press **F12** (**⌥⌘I** on macOS) → **Network** → filter **Fetch/XHR** → **reload the page** (if no `/api/` request shows up, send a message on the page first, then reload).
3. Click a request whose URL starts with `https://webvpn.ujn.edu.cn/https/…/api/` (for example `…/api/models` or `…/api/chat/completions`) → **Headers** → **Request Headers**.
4. Paste one thing into each of the three fields, **in any order**:

| Field | What to paste |
|---|---|
| ① Request URL | the request's URL (**Request URL** at the top of Headers, or right-click the request → Copy → Copy URL). Can be left blank when signing in to an account again: the address is the same for everyone, so the plugin reuses the saved one |
| ② Cookie | **everything after the colon** of the **Cookie:** line (one long line of `name=value; name=value; …`). Not one cookie out of it, not a single row from Application › Cookies, and not the `Set-Cookie` response header |
| ③ Token | the string after `Authorization: Bearer` (a long value starting with `eyJ`); leave blank when the Cookie already has `token=` — or when signing in to an account again, since an account's token does not change and the plugin reuses the saved one while updating the Cookie |

Each field says the same in its own label, and a wrong value is refused on the spot (a URL that is not on the campus WebVPN, one without `/api/` in its path, or one without the query marker). The Cookie and the token are password fields, so the host keeps them out of the account's metadata.

The URL must be on the campus WebVPN (it starts with `https://webvpn.ujn.edu.cn`), contain `/api/` in its path and carry one query marker (like `?vpn-…`). The plugin accepts nothing else, so the campus session is never sent anywhere else. Its only built-in campus address is the fixed portal app-list entry (`entryURL`); the ChatUJN upstream (base URL and query marker) comes from the URL you paste.

The URL never carries the token — it is in one of these two places only. What you copy must contain the **campus access session**, and the **sign-in token** in one of them (with neither, the paste is refused and the plugin says so):

| Name | What it is for | Looks like |
|---|---|---|
| `wengine_vpn_ticketwebvpn_ujn_edu_cn` | the WebVPN access session (in the Cookie); without it you are sent back to the login page | a random string |
| `token` | the ChatUJN sign-in token; without it you get 403 `Not authenticated`. It is `token=…` in the **Cookie**, or the request header **`Authorization: Bearer …`** | a long string starting with `eyJ` |

When the token is not in the Cookie (many `/api/` requests are like that): paste the string after `Bearer` into field ③; if that header is nowhere to be found, find `token` under DevTools → **Application › Cookies** and paste its value into field ③.

Notes:

- Copy it from a request of the **campus page** only, not from another site.
- After copying, **do not sign out of the campus account in your browser**: signing out invalidates this sign-in at once.
- The whole sign-in is limited to **10 minutes**; on timeout or cancel no half-finished account is left behind and you can start over.

Before the account is created, the session is verified with a real request (reading the campus model list). If the pasted data is incomplete, already expired, or the campus service is unreachable, the plugin says which part is missing and how to get it again, and creates no account.

## Models

- The model list is **fetched live from the campus side** (`GET /api/models`), never hard-coded; after the campus side adds, removes or renames a model, a refresh shows it — no plugin update needed.
- The context length comes from the campus side (`max_model_len`); when the campus side does not provide one, the `contextLimit` plugin option is used as a fallback.
- **No image input**: a request containing images is rejected explicitly ("该模型不支持图片输入").
- Model ids are passed through exactly as the campus side reports them (they may contain `/`, e.g. `/models/Qwen3.8-Flash-Next`). **Do not append suffixes such as `[1M]` to a model id** — the campus side answers 400.

## Plugin options

Advanced options live in NovaDesk's plugin configuration:

```bash
novadesk plugin options novadesk-ujn-web '{"requestTimeoutMs":570000}'
```

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `webvpnOrigin` | string | `https://webvpn.ujn.edu.cn` | The WebVPN origin a pasted request URL must belong to (override when the university moves its gateway) |
| `entryURL` | string | `http://one.ujn.edu.cn/up/view?m=up#act=up/appstore/applist` | Campus portal app-list page opened on sign-in |
| `requestTimeoutMs` | number | `570000` | Timeout of a single upstream request |
| `contextLimit` | number | `262144` | Context length when the upstream gives no `max_model_len` |
| `outputLimit` | number | `8192` | Output limit |
| `modelCacheMs` | number | `600000` | Model list cache duration |

An unknown key makes the plugin throw at startup.

In addition, the UJN Web provider page in NovaDesk has a boolean switch `allow-tools` (on by default, under Plugin options below the models); when it is off, the plugin rejects requests that carry tools. From a terminal: `novadesk plugin options novadesk-ujn-web '{"allow-tools": true}'`.

## Account card

The card shows only the **identity** and the **status**:

- OK
- Sign-in required
- Rate limited (campus side 429)
- Unreachable (campus network or WebVPN not reachable)

The campus side provides no quota or usage data, so the card shows **no quota or usage numbers at all**. Whether a session is still valid is decided by the actual request result, never by a local timer.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Expires right after sign-in | The request headers were copied from a window that was not signed in | Copy again after signing in; make sure the request is one sent to `.../api/...` |
| Constant 403 `Not authenticated` | Token missing / rejected | Make sure the pasted text contains `token=`; if needed provide it explicitly as `{"cookie":…,"token":…}` |
| 302 redirect to login | WebVPN session Cookie missing / expired | Sign in on the campus page again and copy again |
| 500 + login page HTML | Application-level session is dead | Same as above, sign in again |
| 400 `Model not found` | The model was removed / renamed | Refresh the model list |
| 400 `System message must be at the beginning.` | Qwen-family model + a system message that is not first | Switch to a deepseek/GLM model, or adjust the client |
| Cannot connect / 500 | A system proxy intercepts `.ujn.edu.cn` | Add `.ujn.edu.cn` to `NO_PROXY` |

## Security notes

<details>
<summary>Where session data lives, and what the plugin does and does not do</summary>

- The campus session (WebVPN Cookie string + ChatUJN sign-in token) is **kept on this machine only**: `<novadesk config directory>/ujn-web/sessions/` (directory `0700`, files `0600`, written as temp file + rename).
- The NovaDesk account stores **only an opaque local id** that cannot authenticate against the campus side; session credentials never leave the machine, are never uploaded to any third party, and no host other than the campus origin is contacted.
- No browser automation, no reading of local browser data or browser profiles, no campus password asked for or stored.
- No local server, no listening port, no spawned process.
- No campus-side sign-out call, and no modifying, rotating or monopolising of the session — **your campus session in the browser is never invalidated**.
- Session contents are never logged, never put into error messages, never printed through `console.*`.
- After the plugin is removed from NovaDesk, all session files are deleted on the next load; after you sign the account out the session file is no longer used and is cleaned up automatically within 30 days (30 days unused).

</details>

## Development

Zero npm dependencies; runtime code imports `node:*` builtins only; Node ≥ 22.

```bash
npm test            # node --test test/*.test.mjs
npm run check       # node scripts/check-guardrails.mjs
npm pack --dry-run  # confirm the files allow-list is closed
```

Repository invariants and the "subsystem → verification" map are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
