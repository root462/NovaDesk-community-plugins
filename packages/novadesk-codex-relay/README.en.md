# novadesk-codex-relay

A [novadesk](https://github.com/yetone/novadesk) plugin that reuses the **ChatGPT / Codex
subscription already signed in to novadesk**, and sends that provider's requests to a
third-party Codex gateway (the `openai_base_url` kind of relay), such as
`https://codex-relay.oaifree.com/backend-api/codex`.

The built-in `codex` subscription keeps working exactly as before. This plugin is a
second provider beside it — `codex-relay/<model>` — using the same sign-in and the
same account, without touching either.

[中文说明](README.md)

## What it does, and what it deliberately does not

| | |
|---|---|
| Reads | `$CODEX_HOME/auth.json` (`/config/.codex/auth.json` in the container) — **borrows the access token only** |
| Writes | Nothing. It never refreshes and never rewrites `auth.json` |
| Changes | Only the upstream address. Request body, headers and the streamed reply pass through unchanged; no protocol translation |
| Leaves alone | Refresh-token rotation — novadesk's built-in Codex account and the Codex CLI own that |

**Why it does not refresh.** A Codex refresh token is spent once. novadesk serialises
renewals behind a file lock (`codexMu`); a second party refreshing would spend the token
early and sign both sides out. So the plugin re-reads `auth.json` on every request —
after novadesk renews in the background, the plugin simply sees the new token.

## Install

```bash
novadesk plugin add github:dgqyushen/novadesk-codex-relay
novadesk plugin login codex-relay     # no input needed: borrows novadesk's Codex sign-in
```

Requirement: novadesk already has a Codex subscription signed in
(`novadesk providers` shows `codex` as `signed in`).

The repository carries the `novadesk-plugin` topic, so it also shows on novadesk's
Plugins page.

## Configure the upstream

```bash
novadesk plugin options novadesk-codex-relay '{"baseURL":"https://codex-relay.oaifree.com/backend-api/codex"}'
```

(`plugin options` finds a plugin by package name or full spec; `codex-relay` is the
provider id it serves, which `plugin login` and `provider models` take.)

| Key | Default | Meaning |
|---|---|---|
| `baseURL` | `https://codex-relay.oaifree.com/backend-api/codex` | The relay's base, up to the `/backend-api/codex` level |
| `codexVersion` | `0.172.0` | The `version` header sent upstream. The backend gates models by it; too old answers `400 requires a newer version of Codex` |

No reinstall is needed: `novadesk plugin options` restarts the plugin host.

## Use

```bash
novadesk provider models codex-relay      # the upstream's model list
novadesk codex codex-relay/gpt-5.6-sol    # Codex runs on this provider
```

Any agent can pick `codex-relay/<model>`, beside the built-in `codex/<model>`.

## Proving the relay is in effect

A request goes to `baseURL` + the path (`/responses`, `/models`, `/wham/usage`).
Point `baseURL` at a local fake upstream: it receives the request and answers with its
own content, which proves the traffic was redirected rather than sent to the official
backend.

## Limits

- Responses protocol only (`@ai-sdk/openai`). The upstream must speak Codex's Responses API.
- If the relay wants its own key rather than a ChatGPT token, this plugin is the wrong tool:
  it only borrows the official sign-in.
- When the access token has expired and novadesk has not renewed it, the upstream answers 401
  and the account is marked as needing a new sign-in. Sign the Codex subscription in again.
- One account per provider: the official sign-in. For several accounts, keep separate
  `CODEX_HOME` folders; the plugin takes the first unexpired one in order.

## Files

| File | Role |
|---|---|
| `index.mjs` | The plugin: provider, auth, and the redirecting `fetch` |
| `opencode.mjs` | Exports the plugin function (the host loads `main`) |
| `opencode2.mjs` | OpenCode 2.x `{id, setup}` face; unused here, kept as a no-op |
| `package.json` | `main`, `exports`, and the `novadesk.options` defaults |

## License

MIT
