# Upstream sync, 2026-12-04

The daily upstream sync. The app pins NovaDesk at `0fb773a` and the community plugin checkout at `5cd8d52`. The lock covers 42 source files, 31 ordered patches, five complete packages and the local account package; the package check reverses every local patch before comparing the original source hashes. [Host changes](https://github.com/yetone/novadesk/compare/c81a3639ff447a6f2bf2c831983d221c25ec3366...0fb773a176ee72af8d4dfe981ef1f8289c8fe429) · [Community changes](https://github.com/novadesk-community/plugins/compare/e5618ebb6b66e36532be41baa61283fe764e242c...5cd8d52e353958ad0491d49b5cbc05a8904fadce)

Of the 31 patches, 22 differ from the previous revision only in hunk positions, and five more changed only in the context lines Git chose around them. Four were composed again where upstream had rewritten the code they sit in:

| Patch | What changed |
| --- | --- |
| `workbuddy-desktop-identity` | The guard that stops recovery when another account holds the native slot now sits inside upstream's settle loop, so it is checked on each read of the store. |
| `host-account-catalog` | Account admission is composed with the host's new listing options (`only`, `with`, `ask`, `refresh`) and its per-account generations. |
| `credit-ledger` | MiniMax's test exports carry `expiryLedger` beside upstream's `settleMs`. |
| `app-model-plan-availability` | The plan-restricted list is attached to upstream's `listed`, so it is carried when the read fell back as well. |

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (334 commits) | Model info is rebuilt for the account whose sign-in changed, not for every account; requests that arrive while one is built share it. A renewal whose save fails is logged. Each model row carries the IDs it was listed by before (`former`). A listing takes `only`, `with`, `ask` and `refresh`; the usage hook takes `asked`. | `former` is an additive field of the pinned host's rows; the bridge test compares the rows in full with it. The bridge does not send the new options. |
| MiniMax 0.2.12 | A renewed sign-in is saved with three tries; one that fails is saved again at the account's next use. A refresh token MiniMax turned away as spent waits for another process's save before the account is signed out. | Taken as is. |
| WorkBuddy 0.2.52 | The same renewal save retries and settle waits. Models whose names alike are told apart by the ID the others start with. | The 7-day renewal through the host stays. The replacement-account guard is kept, see the patch table above. |
| TRAE 0.2.64 | The IDE's Builder lists (`builder_v3`, `builder`) are asked beside SOLO's. A read that fails, or answers no list, falls back to the last list that answered and tells the host. Renewal saves are retried. | A fallback list keeps carrying the account's plan-restricted models. |
| CodeArts source 0.3.33 | Adds a sign-in that reads the CodeArts Desktop app's stored session on Windows, where its key is sealed with DPAPI. | Not taken. The 13 selected sections (endpoints, limits, model parsing, image metadata, request signing) are unchanged word for word; only their line numbers moved. The CodeArts model method keeps using the caller's temporary credentials. |
| Loomy 0.1.13, ZCode 0.1.76 | Unchanged. | Unchanged. |

The new CodeArts Desktop sign-in would import another application's cipher-protected credentials, which `runtime/README.md` rules out. It lies outside the selected lines, so no LoongPass code reads it.

## Tests

- `test/native_bridge.test.mjs`: the rows of the pinned host carry `former`, an empty list, for each model. The rows are still compared in full.
- `test/native_trae_enterprise_billing.test.mjs`: a Pro account's list leaves out a model only a Pro+ account may use and reports it as plan-restricted. When a later read answers no list, the last list stands, marked `novadesk.fellBack`, with the plan-restricted list still attached.

## Review checklist

- LobsterAI stays off. The nine registry entries added upstream are not packaged, and nothing in this sync changes which packages the lock names.
- A claim whose outcome is unknown is not sent again. `host-claim-receipt`, `community-rewards` and the status reads differ from the previous revision only in hunk positions.
- Receipts and balances stay apart. `host-claim-receipt` and `credit-ledger` keep their scope; the latter changes only in MiniMax's test exports.
- Domestic and international accounts stay isolated. `plugin-identity`, `zcode-device-ownership` and the TRAE enterprise billing patch are unchanged in substance, and their corpora pass on the new sources.
- No user-facing copy changed.
- This sync changes no quota, billing or limit computation of LoongPass's own. The absolute-value corpora for usage, the credit ledger and TRAE enterprise billing pass on the new sources, and the new TRAE case asserts exact model IDs.

## Verification scope

Local runs on macOS before the commit: source lock and patch reversal, Flutter tests (477), native tests (188) and the analyzer passed, and so did every Swift and Python check but the two that inspect the processes of the current user, which failed because of what else was running on the machine (see below). The merge gate repeats the whole set on the committed head; its result is on the pull request. Synthetic credentials and responses only.

Real-account acceptance is pending and was not done by this sync: a TRAE account whose list read fails keeping its last list and its plan-restricted models in the desktop account snapshot; the new TRAE Builder lists on a live account; a renewed WorkBuddy, MiniMax or TRAE sign-in whose first save fails being saved at the account's next use; one account's re-sign-in leaving the other accounts' model listings as they were.

## Observation outside this sync

The Swift process-inspection checks (`workbuddy_process_checks`, `codex_process_checks`) read the start arguments of every process of the current user and fail as soon as one of them was started with a relative executable path. During this sync another task's `.venv/bin/python` process made both fail for as long as it ran. Nothing in this sync touches that code; the app's stopped-client detection has the same dependency on what else is running.
