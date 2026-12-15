# Upstream sync, 2026-12-15

This continues the [2026-12-13 sync](2026-12-13-upstream-sync.md), merged as `ff3e7a2e`, and follows #112 (`e9fee47`), which added Cloudflare Workers AI and InkStone with three patches, #113, #114 and #115: the lock takes 62 files, 32 patches and seven packages. `main` is at `8e10246`. This revision moves the source lock to NovaDesk `7062cab3` and community plugins `3e921b61`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/3e5d6c017baca9132da41f349a7cca3a47e0c835...7062cab3c9d22e5bc9884b0334afad9021c2309f) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/14333e70beaad0eacdb4362d01c4363cdc41ff2e...3e921b61d4547715a3a64508b16ec87db6cbf40d)

The lock lists the same 32 ordered patches. All 32 were replayed from the last revision's sources onto the new ones. Fifteen are byte for byte what they were, and fifteen differ only in hunk offsets or index lines. Two differ in more:

| Patch | What changed |
| --- | --- |
| `checkin-status` | Only context lines: NovaDesk `52759ecb` extends the comment above `checkinOutcomes` and adds `action_required` to that line. The patch's own lines are unchanged. |
| `trae-enterprise-billing` | TRAE `0.2.73` puts a device switch into the chat's request loop (`chatDevice`, `flip`, a `device:` loop around each ask, `break fns` / `continue fns` in place of `break` / `continue`). The patch rewrites that loop so an enterprise seat stays on the enterprise console with no round loop and no 4245 fallback, so the switch was put into the rewritten loop: upstream's code two spaces further left, the three 4245 checks still left out, and the `device:` loop's closing brace beside the patch's own. |

Of the 82 lines upstream added to `trae/index.mjs`, the 30 outside the request loop are present as they are, 49 of the 52 inside it are present two spaces further left, and three are the lines of the 4245 consumer-fallback checks this patch removes on purpose. Every line upstream removed from a changed file is gone from the patched file.

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (two commits touch `internal/plugin/host.js`) | `52759ecb` (#9960): a plugin's check-in may answer `action_required`, for something only the user can finish on the vendor's page. The host passes that outcome through where it answered `failed` before, and tells plugins it does (`novadesk.checkinActionRequired`), so a plugin feature-detects before answering. `fd092301` (#10151): `resets.each[]` keeps each entry's `id` (trimmed; empty when longer than 200). | Taken as it is. No packaged plugin answers `action_required` at this revision, and the app reads none of `resets.each`. See the first item under “Left for Allen”. |
| TRAE `0.2.72` → `0.2.73` | `0.2.73` (#2437): a Trae CN sign-in stored with the 16-digit device id and 32-hex machine id that `0.2.71` stopped making chats as the device it signed in with. Once a 4011 answers, the same request is asked once more as a stable device made from it: the 15-digit id the daily check-in already derives from it, and a 64-hex machine id (the stored one if it is already 64 hex, else a SHA-256 of it with the account's uid). When that answers, later chats of the account in this run use it. A 1001 on the derived device is answered as the stored device's 4011, and that device is not asked again in this run. The stored sign-in is not rewritten; signing in again is what changes the device. Other refusals, other shapes and Trae Global are unchanged. | Taken as it is, inside LoongPass's enterprise-console loop: the retry stays on the seat's console, and no fallback to the consumer gateway returns. |
| InkStone `0.1.16` → `0.1.18` | `0.1.17` (#2423): an error raised from a vendor reply decodes HTML entities, drops `<script>`, `<style>` and tags from a reply that is a page, and masks the account's token or API key in each form a reply may carry it in (as JSON, URL-encoded, `+` for a space) as well as token-shaped runs. `0.1.18` (#2472): the check-in says `failed` with “InkStone console session expired …” when the console token it got is no longer fresh, instead of asking for the grant. | Taken as it is. The 0.1.18 lines are inside the check-in hook, which `inkstone-chat` keeps off `auth`; the app's sign-in failure text is its own fixed message and never quotes the vendor's reply. The masking now also covers the model catalogue reads the app makes with a key. |
| WorkBuddy `0.2.70` (README only) | `28fe122` (#2476): the README says each renewal spends the refresh token, so a copied sign-in stops working when either copy renews, and how novadesk's export with “move the sign-ins” carries them to another computer. | Documentation only. |
| MiniMax `0.2.20`, Loomy `0.1.18`, ZCode `0.1.84`, Cloudflare Workers AI `0.0.8` | Unchanged. | Unchanged. |
| `dsh-providers-hub` `ec190913` → `d0a857f9` | Seven commits: a `0.3.0-rc.2` release, a stable conversation header for CodeBuddy Flash with a switch to turn it off, `prompt_cache_key` per conversation, and TRAE notes. | Reference only since #107: no local adapter is packaged. |
| Bun, `lamp-guide` | Unchanged (Bun 1.4.5). | Unchanged. |

## Tests

- `test/native_trae_enterprise_billing.test.mjs`: a seat signed in with the old 16/32 device gets its 4011 (an HTTP error, a JSON answer or an error in the stream) asked once more as the derived 15/64 device and answered; the next chat uses that device at once. Every request stays on the enterprise console, nothing is saved, and the stored sign-in keeps its device. A 1001 on the derived device is answered as the stored 4011 (429, sign-in kept, Trae's words), and the next chat asks the stored device only. A current-shape seat is left as it is by `chatDevice`, and stays on its device after a 4011; an old-shape seat stays on its device after a 4008 and after a server error. The provider's fixture now records each chat's `x-device-id` and hands it to the console's reply.
- Removing any one of six pieces (the retry in each of the three refusal branches, remembering the derived device after an answer, forgetting it after a 1001, and switching device on a refusal that isn't 4011) fails at least one of the new cases and no other case. On `main`'s runtime the five cases that need the switch fail; the three that pin that nothing else switches pass there as well.

## Review checklist

- LobsterAI stays off. The eleven registry entries added upstream since the last revision are not packaged; the lock keeps the same seven packages.
- An assisted check-in (`辅助签到`) or reward claim (`辅助领取`) whose outcome is unknown is not re-sent automatically. A read-only status hook still returns before the claim.
- Receipts and balances remain separate; no patch beside `trae-enterprise-billing` changed.
- Domestic and international accounts stay isolated (`plugin-identity`, `workbuddy-desktop-identity`, `trae-enterprise-billing`, which keeps every request of an enterprise seat on the enterprise console, the device switch's retry included).
- User-facing wording remains within the “辅助签到 / assisted check-in” and “辅助领取” boundary; no UI copy changed.
- No quota, billing or limit computation of LoongPass's own changed.
- The packaged changes add no credential store, process launch, disk write or card action (`auth.action`). The device switch keeps its two sets in memory and derives the machine id with a hash of values the sign-in already holds.

## Community registry

Added since the last revision, none packaged, none declaring a check-in or a reward:

- `@novadesk-community/inferyard` (InferYard): models started by InferYard Studio, found through a local MCP server and routed to their local ports.
- `@ztxtech/novadesk-layer-guard` (Layer Guard) and `@novadesk-community/tools-winfetch` (WinFetch): tools. The first checks where a new file belongs; the second reads public HTTPS pages on Windows behind the system proxy switch.
- `@novadesk-community/page-coding-daily` (Coding Daily), `@novadesk-community/page-pelican-bench` (鹈鹕骑车试验场), `novadesk-routing-map` (Routing Map), `novadesk-fingerprint` (模型指纹检测 Fingerprint): pages. The pelican page's scheduled checks and the fingerprint page's tests spend provider quota.
- `novadesk-page-camofox-login` (Camofox Login): opens sign-in pages in a remote Camofox browser for a manual login.
- `novadesk-mihomo-proxy` (Mihomo 代理): a per-account proxy manager for Windows that downloads and runs mihomo.
- `novadesk-relay-pool` (Relay Pool): the user's own relays as one provider, one API key and endpoint per account.
- `novadesk-ujn-web` (UJN Web): Ji'nan University's campus models through its WebVPN, with a sign-in copied by hand from the browser.

Among the changed entries, `novadesk-models-price` was renamed from “Prices 价格” to “价格 (Models Price)”. No entry was removed. The candidates are as Allen's reviews left them (SCNet Connect and Plus, MusicBuddy); none was added or read here.

## Verification scope

Before the commit, on macOS: source lock verification and patch reversal (`tool/plugin_sources.py`, 62 files and 7 packages), the ESM syntax check across the patched JavaScript files and Bun native tests (`209 pass / 0 fail`) passed in the isolated clone using synthetic credentials and responses only. Full `scripts/upstream_sync.py verify` runs on the committed head before the pull request is merged.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not performed by this unattended sync. Besides pending real-account items from prior syncs that still apply, verify with real accounts: (1) a TRAE CN account signed in before plugin `0.2.71`, so with the 16-digit device id, whose chat Trae answers 4011: the same request is asked once more as the derived 15/64 device and answered when Trae takes it, later chats of that run use that device, the account's stored sign-in is unchanged, and signing in again is what changes the device; (2) a TRAE CN enterprise seat with such an old sign-in: both asks stay on the enterprise console; (3) a TRAE CN account signed in since `0.2.71`: its requests carry the device it signed in with, and a 4011 is answered as before.

## Left for Allen

- `action_required`: the host now passes this check-in outcome through, and `PluginRewards` treats an outcome outside its five definitive ones as a reply that could not be verified (`pending`, “Native check-in reply could not be verified”), which drops the plugin's message. No packaged plugin answers it today. When one does, the app needs a mapping first (as a status the user finishes on the vendor's page, standing for the day as `captcha` does); that is a wording and scheduling decision, so it is not made here.
- Whether TRAE `0.2.73`'s device switch is acceptable as upstream's default for old-shape accounts, now that it also runs inside LoongPass's enterprise-console loop.
