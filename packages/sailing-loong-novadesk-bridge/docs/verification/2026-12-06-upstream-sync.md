# Upstream sync, 2026-12-06

This continues from `main` at 1.0.4-beta.81 (`9ef170c`). The source lock moves to NovaDesk `13920a43` and community plugins `2b104ec`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/6d959fc374e9a4ef4534cddf0401eaa004c93061...13920a43034f9ed613d0d57ae9c5d79247985508) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/0b79514d4dcc8d6e0739c4991f87dcabce80fb76...2b104ecd2735b2c553618efa5c07b49e57d20980)

The lock lists the same 32 ordered patches. All 32 were replayed from the last revision's sources onto the new ones. Twenty-nine differ only in hunk positions or index lines, two also in the context lines Git chose (`plugin-identity`, and the build-only `zcode-browser-authorization`), and one was composed again:

| Patch | What changed |
| --- | --- |
| `zcode-desktop-owner` | Upstream carries a stored `computer` through the state it rebuilds from the desktop's own sign-in (`...(s.computer ? { computer: s.computer } : {})`). The patch rebuilds that state from the verified desktop owner; the passthrough stands beside it. Nothing in this build writes a `computer`. |

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (166 commits; one touches `internal/plugin/host.js`) | Once a plugin's fetch has answered, a read of the reply's body (`text`, `json`, `arrayBuffer`, `bytes`, `blob`, `formData`, and a clone's) that fails with a closed connection gets the host's own words for it — "… closed the connection partway through its reply" — where it said only Bun's "ECONNRESET: The socket connection was closed unexpectedly". A stream read off `res.body` is left as it is. Only the message changes; the error's `code` is kept. | Taken as is. A usage or reward read whose reply is cut fails as it did before, and the desktop shows it as not read now; no reading becomes a zero. No LoongPass patch touches `hop`, `closedSaid` or `bodySaid`. |
| ZCode 0.1.79 (0.1.78 and its three follow-ups) | A Start Plan request is dressed as ZCode 4.x sends it: the environment, the desktop text and the powered-by line (`account:<site>-start-plan/<model>`) ride in the meta user turn before the agent's first message, and the system keeps three blocks whose third holds the dynamic behavior, the session guidance, context management, finishing work, the memory notes and the agent's own text. The request names the sign-in's device in `X-Device-Mid`, as its other requests do. A state may carry a `computer` (`platform`, `arch`, `osVersion`, `language`, `timezone`), whole or not at all, that the Start Plan headers, the prompt's platform and OS lines, the day in the first turn and the marketing touch then follow; nothing in the plugin writes one. | Taken as is. A LoongPass grant never carries a `computer`: the desktop sign-in that keeps one is not in this build, so every request keeps naming this computer, and LoongPass's `rewardContext` hook keeps reporting this computer's platform, language and timezone beside the bound device. `personal-plan-hours` acts in the host's `fetch` on the two Coding Plan origins, not on the Start Plan path, and is unchanged. |
| BAILU 0.6.4 | The sign-in prompts say which method asks for the cookie and where the API key page is. | The 27 lines the lock selects from this file (30 and 95–120) neither moved nor changed; only the file's digest is new. |
| MiniMax 0.2.12, TRAE 0.2.65 | `nonet.mjs`, a helper of the packages' own tests, imports the repository's `scripts/loopback.mjs`. | Not in the lock's file lists and not loaded at runtime. |
| WorkBuddy 0.2.54, Loomy 0.1.14 | Unchanged. | Unchanged. |

## Community registry

- Added: `middleware-service-tier` 0.1.1 (Service Tier), gateway middleware that passes, filters, blocks or forces `service_tier` on the Chat and Responses requests novadesk routes, for Sub2API. It has no sign-in, balance or reward, is not an account channel and is not packaged.
- The Providers Hub adapter, which is not packaged, adds QwenWork (Intl): a device-flow sign-in and three model tiers, balance only, as the [2026-12-05 record](2026-12-05-community-channels.md) read Qoder · 千问办公.
- AutoClaw 0.2.38 and 0.2.39: the credit lapse comes from the server's expiring batches, and a sign-in may paste an access token. AutoClaw stays the candidate the workspace's record lists; no integration is decided here.

## Tests

- `test/native_zcode_response.test.mjs`: a Start Plan request for a synthetic grant names the grant's device in `X-Device-Mid`, sends the model without `-Trial`, keeps three system blocks, puts the environment, the desktop context, `account:zai-start-plan/GLM-5.3-Flash` and the date in the first user turn, and leaves the agent's turn second. The capture keeps each request's headers.

## Review checklist

- LobsterAI stays off. The one registry entry added upstream is not packaged, and nothing in this sync changes which packages the lock names.
- A claim whose outcome is unknown is not sent again. `host-claim-receipt`, `community-rewards` and `checkin-status` differ from the last revision only in hunk positions.
- Receipts and balances stay apart. `host-claim-receipt` and `credit-ledger` keep their scope.
- Domestic and international accounts stay isolated. `plugin-identity`, `zcode-device-ownership` and the TRAE enterprise billing patch are unchanged in substance, and a Start Plan request's `X-Device-Mid` is the bound device.
- No quota, billing or limit computation changed. No user-facing copy changed.
- The ZCode key-store read stays out of the installed runtime: the vendored plugin has no `osKey`, `nApiKeyring`, `find-generic-password` or `ZCode Credential Encryption`.

## Verification scope

Before the commit, on macOS: source lock and patch reversal, the Flutter tests, the native tests, the analyzer and the Python checks passed, and so did the test above. The Swift checks stopped at process inspection: it reads every process of this user and refuses while one was started by a relative path, here another task's `.venv/bin/python`. The merge gate repeats the whole set on the committed head, those checks included, and keeps its evidence; its result is on the pull request. Synthetic credentials and responses only.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not done by this sync: the items the 2026-12-05 revisions listed, and besides them a Start Plan request that zcode.z.ai answers with the ZCode 4.x body (no 405 or 3012), the device in its `X-Device-Mid` matching the device the official sign-in keeps, and a usage or reward read whose reply is cut partway shown by the desktop as not read now.
