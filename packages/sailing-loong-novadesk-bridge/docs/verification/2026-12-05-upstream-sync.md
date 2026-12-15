# Upstream sync, 2026-12-05

This continues the [2026-12-04 sync](2026-12-04-upstream-sync.md), which stayed open as its pull request: its adaptation was made against NovaDesk `0fb773a` and the community plugin checkout at `5cd8d52`, while `main` went on to 1.0.4-beta.80 and upstream moved again. This revision merges `main` and moves the source lock to NovaDesk `6d959fc` and community plugins `0b79514d`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/0fb773a176ee72af8d4dfe981ef1f8289c8fe429...6d959fc374e9a4ef4534cddf0401eaa004c93061) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/5cd8d52e353958ad0491d49b5cbc05a8904fadce...0b79514d4dcc8d6e0739c4991f87dcabce80fb76)

The lock now lists 32 ordered patches: the 31 of the last revision and `personal-plan-hours`, which `main` added in the meantime as the last one. All 32 were replayed from the last revision's sources onto the new ones. Two are byte-identical in body, 28 differ only in hunk positions or in the context lines Git chose, and two changed a line of their own. Four places were composed again where a patch and upstream changed the same lines:

| Patch | What changed |
| --- | --- |
| `usage-precision` | Upstream reads an enterprise seat pool counted in tokens before the one counted in money. LoongPass's exact quantities keep applying to the money pool: a pool of zero is still a window with its limit. |
| `zcode-browser-authorization` (build only) | Upstream exports three more names for its tests. The export still goes without `osKeys`, the desktop key-store read, which this patch keeps out of the file. |
| `app-model-plan-availability` | The plan-restricted list is read off the hook result that the host now also passes through `hooked`. |
| `browser-authorization-timeout` (build only) | WorkBuddy's sign-in wait is one object now (poll, total, ask, unanswered). The desktop's deadline is the wait's total, as `SIGN_IN_MS` was. |

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host | A search entry may read a page (a `read` request). A model given by a provider's models hook gets the capabilities filled in from `reasoning`, `attachment` and `modalities` where its capabilities say nothing of them. A provider's info and rows carry `passthrough`. | The five packaged suppliers and the local model adapters already state `capabilities` in full, so the fill adds nothing to them; the video exclusion, which reads `outputs`, is unchanged. `passthrough` and `read` are additive and the bridge uses neither. |
| ZCode 0.1.77 | A project key whose secret BigModel refuses to copy (403) is served by a short-lived project access token instead, renewed two minutes before it ends, as ZCode 4.0 does. Such a grant keeps where the key is and no key. A key the plugin makes is made for the coding plan (`usageScene` 1). | Taken as is. LoongPass's binding rests on the realm, the UID and the device, not on the key, so a grant of that shape still binds. No key-store read was added. |
| WorkBuddy 0.2.54 | Each check of a browser sign-in is bounded to 15 seconds; three checks in a row without an answer end the sign-in, naming the host and a proxy; five minutes of “not yet” says the page never finished it. The sign-in takes the host's abort signal. | The desktop's deadline is the wait's total. |
| TRAE 0.2.65 | An enterprise tenant of a token-billed product (TeamStarter, TeamGroup, TeamFlagship, PrivateEnt, as `GetUserInfo` names the product) has its seat pool read in tokens. An unread product is read in money, as before. | Taken as is. Exact quantities apply to the token window too. No quota, billing or limit computation of LoongPass's own changed. |
| Loomy 0.1.14 | Model and image requests carry what Loomy 2.0's own client sends: its name and version, the kernel, a trace id, a turn id, a device id made from the account's, and the purpose of a draw. | Taken as is. It is upstream's request shape; whether Loomy accepts it is for real-account acceptance. |
| MiniMax 0.2.12, CodeArts source 0.3.33 | Unchanged since the last revision. | Unchanged. |
| `main`, 1.0.4-beta.80 | `personal-plan-hours` refuses new ZCode Coding Plan requests after the plan's deadline, as the last patch on the host. | Replayed last, as on `main`. Its lines apply unchanged. |

## Tests

- `test/native_usage.test.mjs`: an enterprise seat of a token-billed product. `seat_pool_token_quota` 5000 is a pool of 50,000,000 tokens; the seat's own use is 1,234,567 tokens and the other seat's 9,000,000 is not counted; 48,765,433 are left and 2.47 percent is used. The credits page stays beside it in CN, a pool of no limit draws no seat window, and a tenant billed in money, or one whose product went unread, keeps its money pool.
- `test/native_zcode_binding.test.mjs`: a grant that keeps the key's location and no key still gives its account's device binding and reward context.

## Review checklist

- LobsterAI stays off. The 14 registry entries added upstream are not packaged, and nothing in this sync changes which packages the lock names.
- A claim whose outcome is unknown is not sent again. `host-claim-receipt`, `community-rewards` and the status reads differ from the last revision only in hunk positions.
- Receipts and balances stay apart. `host-claim-receipt` and `credit-ledger` keep their scope.
- Domestic and international accounts stay isolated. `plugin-identity`, `zcode-device-ownership` and the TRAE enterprise billing patch are unchanged in substance. A ZCode project token is asked for on the grant's own site.
- No user-facing copy changed.
- The one quota reading that changed is TRAE's enterprise seat pool, a native usage fact now read in tokens for the tenants whose product says so. Its corpus asserts exact token amounts, and the money corpus still passes.

## Verification scope

Before the commit, on macOS: source lock and patch reversal, the Flutter tests, the native tests, the analyzer and the Swift and Python checks passed, and so did the two tests above. The merge gate repeats the whole set on the committed head and keeps its evidence; its result is on the pull request. Synthetic credentials and responses only.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not done by this sync: the items the 2026-12-04 revision listed, and besides them a ZCode account whose key secret BigModel refuses to copy, served by its project token; a WorkBuddy browser sign-in behind a proxy that holds the request; an enterprise TRAE account on a token-billed product showing its seat pool in tokens; Loomy chat and image requests answered with the client headers on them.
