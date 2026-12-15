# Upstream sync, 2026-12-08

This continues from `main` at 1.0.4 stable build 82 (`f85102f`). The source lock moves to NovaDesk `463fb0b0` and community plugins `c8598905`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/dd466e33be0a7097e6557bf89687497d503ef4e0...463fb0b028b34c7b3c0df468e2d0d668834797ad) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/ff3fef8ed31caa387a55254eae6f3e5009a1c9f8...c859890512703fb45358acf143f0304d12fb2bd3)

The lock lists the same 32 ordered patches. All 32 were replayed from the last revision's sources onto the new ones. Thirteen are byte-for-byte the same, ten differ only in hunk positions or index lines, and five also in the context lines Git chose (`account-profile`, `checkin-status`, `community-rewards`, `workbuddy-renewal`, and the build-only `browser-authorization-timeout`). Four differ in what they change:

| Patch | What changed |
| --- | --- |
| `host-api-identity` | The host's `save` and `apiKey` take `again`, the account a sign-in was started for. The patch's scoped API identity follows it as the last parameters, at both signatures and at the patch's one call. |
| `zcode-binding` | The same `again` comes before the patch's `expected`, the saved grant a targeted reauthorization must land on. A targeted sign-in still skips the account matching. |
| `zcode-device-ownership` | The patch settles a sign-in inside its write (`matchingAccount` under `setAuth`), where the host settles it after saving (`settle`). The host's `settle` now asks the plugin which two sign-ins are one account (`auth.same`), keeps the account a sign-in was started for first, and removes accounts that were added twice before. The patch's matching rule takes the three: what the plugin says comes first (one it says is the same account matches however each is named; two it says are different never match), the existing account's id is kept for a renamed or plugin-identified one, and every other account the plugin says is the same one is removed with an `auth` event, as a removal is told of. |
| `workbuddy-desktop-identity` | No textual conflict. The patch's own comparison by uid and domain was named `sameAccount`, the name WorkBuddy 0.2.61 gives the implementation of `auth.same`; declared twice, the plugin did not load. The patch's helper is `sameUidAndDomain`. |

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (98 commits; two touch `internal/plugin/host.js`) | A plugin may say which two of its sign-ins are one account (`auth.same(a, b)`: true, false, or undefined to leave it to the host's rules). A sign-in lands on the account the plugin says it is, however that account is named now, keeping its id; other accounts the plugin says are the same one are removed, each told of with an `auth` event. `authorize` and `apiKey` take `again`, the account a sign-in was started for ("Sign in again" on its row), which is kept when the sign-in is that account. Plugins are told `chatSearches: true`, so a plugin whose only API is chat completions may pass a client's web search on. | The matching rule moves into the patch's own transaction (above). LoongPass's desktop sends no `again`; the targeted ZCode reauthorization and the scoped API identity behave as before. No packaged plugin sets `searches` on `chatSearches`. |
| WorkBuddy 0.2.56 | Declares `auth.same`: one uid and one enterprise is one account, whatever each is named by (a nickname, or the phone it falls back to). It speaks only for an account's own sign-in, not a desktop or key grant, and leaves a sign-in without a uid or enterprise to the host. | A WorkBuddy sign-in in LoongPass lands on the account it is, so an account the vendor renamed is not added a second time, and one added twice before is removed from the account list at the next sign-in. A person's personal and team seats stay two accounts. The two WorkBuddy sites are separate providers and never match each other. |
| WorkBuddy 0.2.57 | The free window's ledger is read once for every account and read on from where it stopped, giving the thread back as it goes; a read under way is shared. | Taken as is. The window's count (`freeWindowOf`) is unchanged, and `test/native_workbuddy_usage.test.mjs` asserts its absolute tokens from routing refusals and from a ledger that is read on. |
| WorkBuddy 0.2.58, 0.2.60 | WorkBuddy AI's GLM-5.4 and GLM-5.3-Flash take images when the config says so; GLM-5.3 and GLM-5.2 stay without them. The package README says so. | Taken as is. |
| WorkBuddy 0.2.59 | An assisted check-in whose request got no answer is thrown for the host's caller, instead of answered `failed`; a reply WorkBuddy sent is still the day's `failed`. | No change to the app's code. A thrown hook and a `failed` answer were already recorded the same way: the claim stays pending with the outcome failed, is never counted claimed and is not sent again on its own. The message is now LoongPass's own ("Check-in result awaiting confirmation") where it was the plugin's. |
| WorkBuddy 0.2.61 | A model the site says is offline (code 11166) is kept per site in the state file and left out of that site's lists for a week, or until a request for it is answered again; the request is answered as a model not found, so a routing group asks its next member. | The record goes to `workbuddy-state.json` in the private runtime directory, the file LoongPass already names. A model WorkBuddy says is offline leaves the account's model list in LoongPass too. |
| MiniMax 0.2.13 | A test fixture is stamped before the request. No packaged file changed. | Unchanged. |
| ZCode 0.1.80, Loomy 0.1.14, TRAE 0.2.65 | Unchanged. | Unchanged. |
| AStudio 0.2.7, BAILU 0.6.4, CodeArts 0.3.33 (the local adapter's references) | Unchanged; the selected lines read the same. | Unchanged. Local package 1.2.1. |

## Community registry

- Added, none packaged: Dia (`dia-bridge`: unofficial, through Dia's private protocol, "account at your own risk", email SSO or refresh token); Doubao Work (Task) (`novadesk-doubao`: the cloud sandbox as models; one sign-in reads the desktop app's cookie store); Today AI (`novadesk-plugin-today`: the China and international sites with browser sign-in and a quota breakdown); Yi Agent (an agent); and the pages Lamplighter 点灯人, Vane and 模型费率. None of the seven declares a sign-in or a daily reward, so none is an account channel; the two provider entries would be for Allen's periodic review, not for this sync.
- Changed, none packaged: Cursor 0.2.73 to 0.2.75, Kiro 0.1.54 and 0.1.55, Grok Build 0.2.16, agy-cli 0.1.227 to 0.1.231, agy-tui 0.1.41, Mistral Vibe 0.1.9 and 0.1.10, Day Card 0.3.7 and 0.3.8, Agnes Code 0.3.2 and 0.3.3 (a provider whose assisted check-in grant it polls), Catpaw 0.2.9, mClaw 0.5.7, Opendesign 0.1.21, Raccoon 0.1.24, Service Tier 0.2.0, Session Title 0.2.1, Window Warmup 0.1.10 and 0.1.11, Usage Board 0.2.2, and the déjà-vu summary and Multi-Device Usage's icon.

## Tests

- `test/native_identity.test.mjs`: the host, started as LoongPass starts it, asks a plugin which sign-ins are one account. For a plugin that says so by uid and enterprise, a sign-in lands on the account added twice before, the other copy is removed and told of with an `auth` event, a sign-in renamed by its vendor lands on the same account and keeps its id, and the same person's other enterprise stays apart. For a plugin that says nothing, the renamed sign-in is added as before. Against the previous host the same test fails with two accounts. The harness takes further synthetic providers and collects `auth` events.
- `test/native_workbuddy_usage.test.mjs`: the free window read from a ledger that was read on equals the whole ledger's. Two accounts read 4000 and 2000 tokens, then 4500 and 2250 once calls were appended, from one read of the file's end and one read on; the percentages and the reset time are the cap's and the window's.
- `test/native_workbuddy_state.test.mjs`: after WorkBuddy refuses a model as offline, the record is in the file LoongPass names (still 0600, nothing in the data or home directory's own places) and the model has left the list. The first test's setup is shared by the two.

## Review checklist

- LobsterAI stays off. The seven registry entries added upstream are not packaged; the lock names the same six packages.
- A claim whose outcome is unknown is not sent again. WorkBuddy's no-answer check-in is recorded as it was: pending, failed, never claimed.
- Receipts and balances stay apart. No receipt or balance field changed.
- Domestic and international accounts stay isolated. `plugin-identity` and the TRAE enterprise billing patch are unchanged in substance. The new matching rule works within one provider, and asks the plugin, which compares uid and enterprise.
- No quota, billing or limit computation changed. The free window's amount is still the sum of the window's rows, asserted by absolute value from a ledger read whole and read on.
- The WorkBuddy state file holds a random salt, digests, model names and now the offline marks with their times, and LoongPass keeps it in its private runtime directory.
- The ZCode key-store read stays out of the installed runtime: the vendored plugin has no `osKey`, `nApiKeyring`, `find-generic-password` or `ZCode Credential Encryption`.
- No card action was added: WorkBuddy 0.2.61 declares none, and the bridge still exposes none.

## Verification scope

Before the commit, on macOS: source lock and patch reversal, a parse of every JavaScript file of the patched runtime, and the native tests (198 with the ledger case) passed in the development clone. The analyzer, the Flutter tests and the Python and Swift checks run in the merge gate on the committed head; its result is on the pull request. Synthetic credentials and responses only.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not done by this sync: the items the 2026-12-05 to 2026-12-07 records listed, and besides them a WorkBuddy account the vendor renamed (a nickname that became a phone number) whose next sign-in in LoongPass lands on the existing account, with one added twice before leaving the account list; a WorkBuddy model the site says is offline leaving the account's model list, with its mark in `workbuddy-state.json`; an image request to GLM-5.4 or GLM-5.3-Flash on WorkBuddy AI; a WorkBuddy assisted check-in whose request gets no answer, recorded as pending with LoongPass's message; and a busy account's free window after the ledger's read on.
