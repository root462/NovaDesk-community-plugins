# Upstream sync, 2026-12-09

This continues from `main` at `44cd1b39`. The source lock moves to NovaDesk `56485e0a` and community plugins `3cc0a35e`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/463fb0b028b34c7b3c0df468e2d0d668834797ad...56485e0a72ba48ecacece039447202e61e25a18d) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/c859890512703fb45358acf143f0304d12fb2bd3...3cc0a35e3d686dc940cd0a00baf865e8add21ba6)

The lock lists the same 32 ordered patches. All 32 were replayed from the last revision's sources onto the new ones. Twelve are byte-for-byte the same, fourteen differ only in hunk offsets or index lines, and four also in surrounding context lines Git chose (`host-auth-snapshot`, `workbuddy-renewal`, `zcode-device-ownership`, and `community-rewards`). Two differ in substance:

| Patch | What changed |
| --- | --- |
| `personal-plan-hours` | Textual conflict in `runtime/vendor/novadesk/host.js` where NovaDesk `455717c6` records `replyURL = res.url` immediately after `fetch(...)` in `fetchAs`. Resolved by keeping the patch's `inScope(...)` closing `}))` directly above `replyURL = res.url`. |
| `workbuddy-desktop-identity` | No textual conflict. WorkBuddy `0.2.62`–`0.2.63` added an in-request renewal path inside `renew()` that re-reads the stored native slot under `client.auth.lock` and adopts a newer `stored.refresh`. Extended the patch's slot-identity guard (`sameUidAndDomain` / desktop check) to `renew()`'s `inLock` callback, excluding `spentHere(stored.refresh)` so an unsaved renewal that moved the same account's domain can still continue, and throwing `{ accountChanged: true }` (propagated out of `fresh()` and `reissued()`) so a replacement account in the same native slot can neither have its tokens adopted into another identity nor be overwritten by a renewal. |

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (98 commits; four touch `internal/plugin/host.js`) | `38d812b5`: after `changeAuth` writes `plugin-auth.json`, updates `authSeen` with the freshly written map (`mtimeMs: -1`) so a temporarily refused read (for example a scanner lock on Windows) falls back to the written token instead of a spent one. `e9c2f7e6`: adds `client.auth.lock({ path: { id } }, fn)` backed by reentrant `underRenewLock(key, fn)` (`AsyncLocalStorage` `renewHeld`, counted in `tellRenewing()` as `renewing.size + renewLocking`, shared with `renewLocked`), preventing concurrent hosts from double-spending single-use refresh tokens. `f47ec79e`: attaches loaded plugin module paths (`withFiles`) to `init` replies for path plugins. `455717c6`: in `fetchAs`, captures `replyURL = res.url` and wraps mid-stream socket closes through `closedSaid(..., true)` to name the host that cut the reply. | Taken as is, with `personal-plan-hours` reconciled at `fetchAs`. `client.auth.lock` resolves the multi-account key via `keyFor(id)` (`scope.getStore()`), preserving account isolation across LoongPass's multi-account slots. |
| MiniMax `0.2.13` → `0.2.15` | `0.2.14`: in-request token renewal runs inside `inLock(client, accountID, ...)` (`client.auth.lock`), re-reading stored auth under the renewal lock to adopt another host's rotation instead of double-spending the refresh token. `0.2.15`: adds `VERIFIED_LIMITS["MiniMax-M4"] = { context: 1048536, output: 262144 }` over the advertised `400000 / 128000` model config. | Taken as is. Tested end-to-end through `host.js` (`client.auth.lock` concurrent rotation without `/oauth2/token`) and through `MiniMaxCodeAuthPlugin` (`MiniMax-M4` absolute context/output limits). |
| WorkBuddy `0.2.61` → `0.2.64` | `0.2.62`: in-request token renewal runs inside `inLock(client, site, ...)` (`client.auth.lock`). `0.2.63`: skips adopting a stored refresh token this host already spent (`spentHere` checking `unsavedSignIns` and `renewed`). `0.2.64`: adds `keptSaid(site, client, e, early)` emitting a `warn` log through `client.app.log` (without token values) when a failed renewal keeps the current access token. | Taken as is, plus the `workbuddy-desktop-identity` guard inside `renew()`'s `inLock` callback so a replacement account in the same native slot is rejected with `account changed` instead of having its tokens adopted or overwritten. |
| CodeArts `0.3.33` → `0.3.35` (referenced by local package `community-accounts@1.2.1`) | `0.3.34`: in-request renewal under `client.auth.lock`. `0.3.35`: adds signed CLI identity headers (`client-profile.mjs`) and per-turn `ses_`/`msg_` IDs. | The lines selected by `sourceLines` for `runtime/vendor/community-models/codearts.mjs` are unchanged in content; only their line ranges and `sourceSha256` in `runtime/upstream.lock.json` moved. LoongPass's local web-console check-in adapter (`runtime/providers/community/codearts.mjs`) and direct signed model access (`model-access.mjs`) are unaffected. Local package remains `1.2.1`. |
| ZCode `0.1.80`, Loomy `0.1.14`, TRAE `0.2.65` | Unchanged. | Unchanged. |
| AStudio `0.2.7`, BAILU `0.6.4` (local adapter references) | Unchanged. | Unchanged. |
| `dsh-providers-hub` (`58b9452` → `e4dea39`, reference submodule) | Added QuWork OpenAI-compatible model gateway (`llm_token`, `refreshable: false`, 402 rotation) and an RPC shutdown fix. | LoongPass's local `quwork.mjs` is an account-only browser console adapter (assisted check-in and points balance); no model gateway change is required for this sync. |

## Community registry

- Added, none packaged: Billing & Account Map (`@novadesk-community/page-account-map`, `kind: "page"`) and NovaDesk Mobile 移动端操控 (`novadesk-plugin-mobile`, `kind: "page"`, read-only usage page for a paired phone). Neither declares assisted check-in or daily rewards, so neither is packaged.
- Changed, none packaged: Cursor `0.2.76`–`0.2.78`, agy-cli `0.1.232`–`0.1.233`, agy-tui `0.1.42`–`0.1.44`, Qoder `0.2.92`–`0.2.94`, Kimi Work `0.1.19`–`0.1.20`, Inkstone `0.1.13`, Devin `0.1.53`, Zen Free `0.1.34`, Factory `0.1.66`–`0.1.67`, CommandCode `0.1.30`, Zed `0.1.21`, GCP AI `0.2.8`, Nous `0.1.5`, SenseNova `0.2.8`, Cline `0.1.18`, Model Pricing `1.1.0`, and the `novadesk-doubao` registry rename.

## Tests

- `test/native_usage.test.mjs`: asserts that `MiniMaxCodeAuthPlugin` overrides advertised `MiniMax-M4` limits (`400000` / `128000`) with exact verified limits `{ context: 1048536, output: 262144 }`.
- `test/native_host_auth.test.mjs`: starts the real `host.js` with a reentrant `client.auth.lock` fixture and the real MiniMax plugin; verifies nested `client.auth.lock` does not deadlock, `renewing` counts transition `1 -> 0`, and a MiniMax 401 triggers in-request renewal under `.renew-*.lock` that adopts a concurrent peer's rotated token without calling `/oauth2/token`.
- `test/native_workbuddy_renewal.test.mjs`: verifies WorkBuddy's `inLock` renewal adopts a same-account peer rotation with zero refresh calls, rejects a replacement UID, domain, or desktop grant in the same slot with `account changed` and zero writes/fetches, continues renewing when an unsaved renewal by the same host moved the account's domain while the stored slot still holds the spent refresh token, and logs a token-free `warn` event via `keptSaid` through `host.js` when an ahead renewal fails with HTTP 503 while keeping the live access token.

## Review checklist

- LobsterAI stays off. The two registry entries added upstream are page plugins without rewards and are not packaged; the lock keeps the same six packages.
- An assisted check-in (`辅助签到`) or reward claim (`辅助领取`) whose outcome is unknown is not re-sent automatically; no check-in state machine or retry behavior changed.
- Receipts and balances remain separate; no receipt or balance schema changed.
- Domestic and international accounts stay isolated (`plugin-identity`, `workbuddy-desktop-identity`, and `trae-enterprise-billing` remain intact; `client.auth.lock` scopes locks by full multi-account key).
- User-facing wording remains within the “辅助签到 / assisted check-in” and “辅助领取” boundary; no UI copy changed.
- Quota, billing, and limit regressions are asserted by exact absolute values, including `MiniMax-M4` (`context: 1048536`, `output: 262144`) and all existing credit/token ledger tests.
- No new credential store or unexpected disk write paths were introduced. The ZCode key-store read remains blocked from the installed runtime (`osKey`, `nApiKeyring`, `find-generic-password`, and `ZCode Credential Encryption` have zero matches in `runtime/vendor/`).
- No new card action (`auth.action`) was introduced or exposed on the bridge.

## Verification scope

Before the commit, on macOS: source lock verification and patch reversal (`tool/plugin_sources.py`), ESM syntax check across all 24 patched JavaScript files, Bun native tests (`203 pass / 0 fail`), and Flutter tests (`497 pass / 0 fail`) all passed in the isolated clone using synthetic credentials and responses only. Full `scripts/upstream_sync.py verify` (including `flutter analyze`, Python checks, and Swift checks) runs on the committed head before opening and merging the pull request.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not performed by this unattended sync: besides pending real-account items from prior syncs, verify with real accounts: (1) a MiniMax account displaying `MiniMax-M4` with the verified 1,048,536 context / 262,144 output limits; (2) concurrent in-request renewal under `client.auth.lock` on WorkBuddy and MiniMax without triggering `invalid_grant` / `12153` sign-out; (3) WorkBuddy ahead-renewal failure logging a warning in host logs while keeping the active access token; and (4) a mid-stream dropped reply naming the upstream host in the error message.
