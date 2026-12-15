# opencode-codely-auth

Codely (Tuanjie Cowork, 团结 Codely) subscriptions in [novadesk](https://usenovadesk.ai) and OpenCode.

Unofficial. It reads the session token Codely's desktop app keeps on this computer, exchanges it for a LiteLLM key, and signs each chat request the way Codely's CLI does.

[简体中文](README.md) | **English**

## Install

```sh
novadesk plugin add git+https://github.com/futureYYY/codely-novadesk-plugin.git#main
# or from a checkout
novadesk plugin add /path/to/codely-novadesk-plugin
```

Requires the Codely CLI on `PATH` (the Codely desktop app installs it). If it is elsewhere, set `CODELY_CLI` to its binary.

## Compatibility

Tested with Codely CLI `1.0.0-release.76.819c700`, novadesk `0.1.5085`, on Windows.

- Every user signs in with **their own** Codely account; the repository carries no credentials.
- The Codely desktop app must be installed and signed in; its CLI must be on `PATH` (the installer adds it).
- If Codely keeps its sign-in somewhere else, set `CODELY_SETTINGS` to that file, or use **Codely session token** and paste `ContinueAccessToken`.
- If the CLI is not on `PATH`, set `CODELY_CLI` to `codely.exe` / `codely`, or `CODELY_SIGNING_KEY` to the 64-hex constant from it.
- A different backend: set `CODELY_WEB` and `CODELY_API`.
- macOS / Linux are untested; the same `~/.codely/cowork-settings.json` is assumed, otherwise paste the token.
- If Codely changes its signing scheme, the plugin needs an update.

## Sign in

```sh
novadesk plugin login codely
```

Choose **Import from Codely on this computer** (reads `~/.codely/cowork-settings.json`), or paste `ContinueAccessToken` with **Codely session token**.

## Models

Whatever the account's `/v1/models` lists; today:

- `codely/codely-basic` — Basic (DeepSeek-V4.1-Flash)
- `codely/codely-core` — Core
- `codely/codely-flash` — Flash
- `codely/codely-air` — Air
- `codely/codely-vl` — VL

> Basic, Flash and Air are aliases of DeepSeek-V4.1-Flash at different rates; the plugin uses the short names so they no longer look identical in a picker.

## Daily check-in

Codely's check-in goes through the Codely client running on this computer (`controlPlane/initUosPointsCheckIn` / `checkInUosPoints`). With the Codely check-in switch on under novadesk's Settings → Usage → Plugins, it runs daily:

- Codely must be running; otherwise the hook reports `inactive` (opening Codely checks in by itself);
- `control plane returned no snapshot` means Codely's hubcore did not get its cloud token: restart Codely; its UOS client ignores the system proxy, so an intranet setup may need extra network configuration;
- Observed: +300 credits per day; the month's progress (X/30 days) and milestone rewards follow the Codely client.

## How it works

1. `GET https://codely.tuanjie.cn/api/api-token/cli-api-key` with the session token → `sk-…` LiteLLM key.
2. `GET https://codely-litellm.tuanjie.cn/v1/models`.
3. `POST https://codely-litellm.tuanjie.cn/v1/chat/completions` with:

```
X-Codely-Signature: v1.<unix-seconds>.<base64url hmac>
```

The HMAC chain matches Codely's CLI:

```
material   = HMAC-SHA256(K, "codely-signing-v1")
signingKey = HMAC-SHA256(material, cli_api_key)
signature  = base64url(HMAC-SHA256(signingKey, "v1\n<path>\n<ts>"))
```

The body's `litellm_session_id` / `metadata.session_id` must be a UUID and `metadata.litellm_conversation_id` carries the same millisecond timestamp as `<ts>`. The plugin fills all three when the client does not.

## Notes

- Not affiliated with Tuanjie / Unity China.
- The signing constant `K` is **not shipped in this repository**. The plugin reads it from the installed Codely CLI (on `PATH`, or `CODELY_CLI`), or from `CODELY_SIGNING_KEY`. If Codely rotates it, a current CLI keeps working; an old one stops.
- Using a subscription outside Codely's client may violate its terms; use an account you can afford to lose.
- The session token lasts until its JWT expiry; re-import it when it expires.
- No tokens are stored in this repository; novadesk keeps the imported sign-in in its own plugin auth store.

## License

MIT
