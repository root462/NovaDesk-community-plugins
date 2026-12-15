# Upstream sync, 2026-12-10

This continues from `main` at `5d1f0a49`. The source lock moves to NovaDesk `ab33f789` and community plugins `b45f77d0`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/56485e0a72ba48ecacece039447202e61e25a18d...ab33f789c11c2909a75ab0b49032b03a34eeaae4) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/3cc0a35e3d686dc940cd0a00baf865e8add21ba6...b45f77d05383e70d11e05716bb4d80cd998f11a1)

The lock lists the same 32 ordered patches. All 32 were replayed from the last revision's sources onto the new ones. Eleven are byte-for-byte the same, twelve differ only in hunk offsets or index lines, and six also in surrounding context lines Git chose (`community-rewards`, `host-claim-receipt`, `host-usage`, `workbuddy-desktop-identity`, `workbuddy-renewal`, and `zcode-device-ownership`). Three differ in substance:

| Patch | What changed |
| --- | --- |
| `checkin-status` | NovaDesk `815201e4` wraps the check-in hook call in `try`/`catch` and sends a `signIn` event when the result or the thrown error names one (`expired`, `kept`, `renewed`); `746d095a` holds the check-in message to 300 characters. The patch's `{ expectedScope }` argument now sits inside that call, and its "an absent credit is unknown, never 0" line sits above the truncated message. `zcode-device-ownership` and `host-claim-receipt`, which add to the same function, needed only their context refreshed. |
| `credit-ledger` | MiniMax added `onCredits`, `requestModel` and `namingModel` to the `_internal` test exports; the patch's `expiryLedger` is inserted beside them. |
| `trae-enterprise-billing` | TRAE `0.2.67` passes `askAs` (the client a model is asked as) to both `ideHeaders` calls inside the request loop this patch rewrites without the consumer-gateway fallback. Git merged the first call's de-indented line without `askAs`; both calls now carry it, checked by test. |

Every line upstream added to the ten changed files is present in the patched files, and every line upstream removed is gone, except the lines the patches rewrite on purpose (the three above).

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (173 commits; five touch `internal/plugin/host.js`) | `815201e4`: an assisted check-in whose result or error names a `signIn` sends it as a `signIn` event, so an expired sign-in is marked. `746d095a`: a check-in's `message` is held to 300 characters. `988406b`: the usage hook may take `usageCmdOnly` (agy-cli) and answer `{ notRead: true }`. `7e9e7d5`, `7ba8026`: a usage window may carry `balanceText` and `marker` (display only). | Taken as is. The desktop already listens for `signIn` events and refreshes account state; the new emitters have the same shape. `notRead`, `balanceText` and `marker` are not read by the desktop. None of the packaged plugins takes `usageCmdOnly`. |
| MiniMax `0.2.15` → `0.2.18` | `0.2.16`–`0.2.17` (`bc711790`, `8624b9e9`): beside an M Plan with credits left, a plan window used 98% or more is marked `credits: true, aside: true` (`onCredits`), because MiniMax deducts the credits pack after the plan's limit; a 2056 plan-limit refusal names the request's model. `0.2.18` (`5e374a98`): lists `MiniMax-Speech` and `MiniMax-Transcribe` for speech synthesis and transcription; a video download passes on only its type and name. | **Behavior to confirm before release.** The desktop counts a window for quota only when it is not `aside`, so an M Plan account whose plan window reaches 98% while credits are left now stays available and its requests go on to the credits. Before this change such an account stopped at 100% of the plan window and the credits were not spent through LoongPass. This follows the vendor's billing rule and NovaDesk's own routing; no desktop rule was added. In the account panel the window at 98% or more is shown with the “参考额度” label, which is imprecise for a window that continues on credits. The new audio models are kept out of model discovery (below). |
| TRAE `0.2.65` → `0.2.67` | `0.2.66` (`ca8c41bd`): error 4011 goes out as a 429 (a rate limit, rested briefly) instead of a 502. `0.2.67` (`8a6241b`): a personal Trae CN account's list is asked a second time as the Trae CN IDE `3.4.30`; models only that list names are listed and asked as the IDE (as SOLO they answer 4001). | Taken as is. An enterprise seat keeps asking only as its own client and on the enterprise console, as `trae-enterprise-billing` requires; the plan restriction (`planRestrictedModels`) also covers a model only the IDE's list names. A personal account's list now costs two `batch_get_detail_param` reads. |
| WorkBuddy `0.2.64` → `0.2.65` | `87fed156`: a refresh token WorkBuddy turned away (`12153`) is not spent again (`refusedRefresh`); a request whose access token was refused with it is answered as signed out without sending its chat; an empty 550 is asked about at the billing API and read as the 401 it stands for. | Taken as is. A refused token is rejected before the renewal lock is entered, so the slot-identity guard of `workbuddy-desktop-identity` is not reached; the account that replaced the slot is neither adopted nor overwritten either way. |
| ZCode `0.1.80`, Loomy `0.1.14` | Unchanged. | Unchanged. |
| AStudio `0.2.7`, BAILU `0.6.4`, CodeArts `0.3.35` (local adapter references) | Unchanged (no commit in the range). | Unchanged; the selected `sourceLines` did not move. Local package remains `community-accounts@1.2.1`. |
| `dsh-providers-hub` (`e4dea39` → `bf4eb33`, reference submodule) | Reference only: scheduler, qurwork, monkeycode and usage-badge fixes. | No LoongPass adapter change required. |

## App-side change

`supportedNativeModel` in `lib/plugin_model_catalog.dart` kept out models whose outputs include `video`. It now also keeps out a model that is said to give neither text nor an image: MiniMax `0.2.18`'s `MiniMax-Speech` (output `audio`) and `MiniMax-Transcribe` (no output). Neither has been verified through a LoongPass grant, and like video their requests need a model and SDK context native polling has not been verified to carry. A model whose outputs were never said is kept, as before; image models are kept, as before. `runtime/README.md` states the widened rule.

## Community registry

Added, none packaged:

- `novadesk-scnet-connect` (SCNet Connect, provider `scnet`, external repository): the registry entry declares SMS sign-in, API key or local client key, free `SCNet-Max` token balances and **a daily assisted check-in**. This is a candidate for the periodic deep review: its source, license, official authorization path, receipt and any restriction on third-party use have not been reviewed here.
- `novadesk-ccode` (CCode, provider `ccode`, external repository): API-key access to CCode's subscription. The entry itself says the free plan is for the CCode app only per its docs and that the client tag it sends may be tightened. It declares no assisted check-in or reward, so it is not a candidate.
- AGY Quota (`novadesk-agy-usage`, page), AGY Switcher (`novadesk-agy-switcher`, page; switches accounts through the OS key chain), Fix Tool Args (middleware), Fleet (page), MCP Tools (page), WorkBee (agent), and gpt 降智指纹批检 (`novadesk-plugin-model-trace-batch`, page; sends extra model requests): no reward, not packaged.

## Tests

- `test/native_trae_enterprise_billing.test.mjs`: the free-plan test now expects a personal Trae CN account's list to be read as `0.1.69` and as the IDE `3.4.30`, then the usage page. A new case lists a model only the IDE's list names and one such model the plan restricts: both are subject to `planRestrictedModels`, the IDE-only model is asked with `x-app-version: 3.4.30` and `glm-5` with `0.1.69`. Removing `askAs` from the first ask fails the case.
- `test/native_workbuddy_renewal.test.mjs`: a refresh token refused with `12153` is spent once; after the failed renewal's hold has elapsed and the slot holds another account, the lock is not entered again, nothing is saved and the other account's tokens are not taken. Removing the refused-token shortcut fails the case with the slot-identity guard's `account changed`.
- `test/native_checkin_status.test.mjs`: through the real `host.js`, a 400-character check-in message is returned with 300 characters; a result naming `signIn: "expired"` and a hook throwing with `signIn: "kept"` each send a `signIn` event. An absent credit is still unknown, never 0.
- `test/native_usage.test.mjs`: `onCredits` by exact values. With 75 of 100 credits left, a plan window at 98% is marked `credits: true, aside: true`, one at 97.99% is not, and an already aside window is left as it is; with no credits left a window at 100% is not marked; without a plan the credits window is the account's own.
- `test/plugin_model_catalog_test.dart`: models with outputs `audio`, said to give nothing, or `video` stay out of discovery while text, image and unsaid models are kept; with the plan window marked aside and credits left the account's quota status is `unknown` (no counted window) or `available` (another plan window at 40%) and the binding stays available, while a plan window at 100% with no credits left is `exhausted` and its binding is not. Against the previous discovery rule the first case fails.

## Review checklist

- LobsterAI stays off. The nine registry entries added upstream are not packaged; the lock keeps the same six packages. SCNet Connect is left for Allen's deep review.
- An assisted check-in (`辅助签到`) or reward claim (`辅助领取`) whose outcome is unknown is not re-sent automatically; no check-in state machine or retry behavior changed. The `expectedScope` binding and the read-only `checkinStatus` are intact.
- Receipts and balances remain separate; no receipt or balance schema changed. A check-in message is now at most 300 characters.
- Domestic and international accounts stay isolated (`plugin-identity`, `workbuddy-desktop-identity`, and `trae-enterprise-billing` remain intact).
- User-facing wording remains within the “辅助签到 / assisted check-in” and “辅助领取” boundary; no UI copy changed.
- Quota, billing, and limit regressions are asserted by exact absolute values: `onCredits` at 98% / 97.99% / 100% with 25 of 100 credits used, and the desktop quota status for the same windows.
- No new credential store or unexpected disk write path was introduced by the packaged changes. The ZCode key-store read remains blocked from the installed runtime (`osKey`, `nApiKeyring`, `find-generic-password`, and `ZCode Credential Encryption` have zero matches in `runtime/vendor/`).
- No new card action (`auth.action`) was introduced or exposed on the bridge.

## Verification scope

Before the commit, on macOS: source lock verification and patch reversal (`tool/plugin_sources.py`, 42 files and 6 packages), ESM syntax check across all patched JavaScript files, Bun native tests (`206 pass / 0 fail`), and Flutter tests (`499 pass / 0 fail`) all passed in the isolated clone using synthetic credentials and responses only. Full `scripts/upstream_sync.py verify` (including `flutter analyze`, Python checks, and Swift checks) runs on the committed head before opening and merging the pull request.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not performed by this unattended sync. Besides pending real-account items from prior syncs, verify with real accounts: (1) a MiniMax M Plan account with credits left whose plan window passes 98%: the account stays available and its requests continue on the credits, which spends the credits pack; confirm this is the wanted behavior before release; (2) the same account in the account panel, where the plan window at 98% or more carries the “参考额度” label; (3) a personal Trae CN account listing and calling a model only the Trae CN IDE lists (asked as IDE `3.4.30`); (4) a WorkBuddy account whose refresh token WorkBuddy revoked (`12153`) being answered as signed out without its chat being sent again; (5) an assisted check-in that finds the sign-in expired marking the account for sign-in again; and (6) items from the 2026-12-04 to 2026-12-09 syncs.
