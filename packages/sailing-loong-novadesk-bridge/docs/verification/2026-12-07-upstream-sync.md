# Upstream sync, 2026-12-07

This continues from `main` at 1.0.4-beta.81 (`f449b8fc`). The source lock moves to NovaDesk `dd466e33` and community plugins `ff3fef8e`. [Host changes since the last revision](https://github.com/yetone/novadesk/compare/13920a43034f9ed613d0d57ae9c5d79247985508...dd466e33be0a7097e6557bf89687497d503ef4e0) · [Community changes since the last revision](https://github.com/novadesk-community/plugins/compare/2b104ecd2735b2c553618efa5c07b49e57d20980...ff3fef8ed31caa387a55254eae6f3e5009a1c9f8)

The lock lists the same 32 ordered patches. All 32 were replayed from the last revision's sources onto the new ones. Twenty-six differ only in hunk positions or index lines, four also in the context lines Git chose (`checkin-status`, `zcode-empty-activity-balance`, `app-model-plan-availability`, `provider-model-access`), and two differ only on the `_internal` export line they touch, which now carries upstream's new names (`credit-ledger`, and the build-only `zcode-browser-authorization`). Four patches met a conflict, each resolved beside the code upstream added there:

| Patch | What changed |
| --- | --- |
| `zcode-empty-activity-balance` | ZCode 0.1.80 put `cardFailed` before `startUsage`'s comment and releases its 1113 hold after the plain usage card. The patch keeps a gift-only account's empty read successful, and the release stands after the card as upstream wrote it. |
| `credit-ledger` | MiniMax 0.2.13 reads reset cards in the usage hook. The patch's dated credit batches are observed and returned beside them, and the export line names both. |
| `zcode-browser-authorization` | The export line gains ZCode's no-plan hold and spelling helpers; `osKeys` stays out. |
| `app-model-plan-availability` | The host lets a plugin state why a model list fell back. The patch's plan-restricted names follow those lines. |

## Upstream changes and the app

| Source | Upstream change | In the app |
| --- | --- | --- |
| NovaDesk host (150 commits; one touches `internal/plugin/host.js`) | `x-novadesk-parent-subagent` is stripped from a plugin's fetch with the other `x-novadesk-*` headers. A plugin's package config may name its site, an absolute https URL carried to the provider row. A model list that fell back takes the plugin's own reason when it gives one beside the mark. A usage card's actions may carry their label and confirmation in the window's other languages, and an action's result its message. | Taken as is. None of the five packaged plugins or LoongPass's local adapter names a site or a list reason. |
| ZCode 0.1.80 | A model's id is spelled as the catalog spells it: the plugin's table first, else ZCode's config as read last, else as it came. A `-Trial` entry for a model the table lacks (GLM-5.4) is `GLM-5.4-Trial`, where a bucket's lowercased name went as it came. A sign-in that is a key alone (no ZCode session, not a team seat), refused 1113 for having no coding plan, is held for ten minutes: its requests are answered with the refusal as the vendor gave it, `Retry-After` saying when ZCode is asked again, and none is sent. A usage card that reads a plan releases the hold. The hold lives in the process's memory, keyed by the key. A usage read that fails with a "coding plan" refusal says `NO_PLAN_KEY`. | Taken as is. The hold reaches only a key-alone grant, and a Start Plan or team account is never held. LoongPass's `rewardContext` hook and `personal-plan-hours` are unchanged. |
| MiniMax 0.2.13 | An M Plan's reset cards (重置卡) are listed on the usage read (`GET /backend/account/reset_card/list`, up to five pages of twenty, in the console's own time limit) as `resets: {count, until, each}`; a list that can't be read shows none and leaves the card alone. The reading names a *Use a reset* action, which the host runs only on the user's click: it uses the card that runs out first (`POST /backend/account/reset_card/use`). A used card starts the plan's 5-hour, weekly and video-day limits again; it adds no credits and can't be undone. | The usage read now lists reset cards for an M Plan account; it is a read. The desktop reads neither `resets` nor `actions`. LoongPass never sends the host's `action` request, and the bridge, which the external novadesk loads, has no `auth.action`, so a card action can't be run through LoongPass (`test/native_bridge.test.mjs`). A reset is not a reward and nothing is integrated for it. |
| WorkBuddy 0.2.55 | What a run learned of a chat's bytes is kept for the next: the salt the conversation ids are made with, and per site the system prompts sent moved or with a comma (as SHA-256 digests) and the models given a reply after tool results. A conversation then goes on after a restart in the bytes its prompt cache holds. The file is the user's alone (0600), written whole through a rename; by default it is `opencode-workbuddy-auth/state.json` under the data directory, where an OpenCode or novadesk run of the same plugin keeps its own. `OPENCODE_WORKBUDDY_STATE` names another file. | Taken as is, with the file named by LoongPass: `PluginRuntime.start` passes `OPENCODE_WORKBUDDY_STATE` as `workbuddy-state.json` in the private runtime directory, beside `plugin-auth.json`, so no other host's run reads or writes it. The file holds no credential. Tests set `NODE_ENV=test`, under which the plugin keeps no file. |
| AStudio 0.2.7 (the local adapter's reference) | After completing the daily reward dialog, the assisted check-in reads the day's credit ledger every 800 ms, up to four more times, and stops as soon as the grant lands; the completion is sent once. | The lock's 40 selected lines moved down by two and read the same. LoongPass's own adapter (`providers/community/astudio.mjs`) completed the dialog and read the ledger once, so a grant that landed a moment later was reported failed. It now reads up to five times, 800 ms apart, with the completion still sent once; a grant that never lands is still failed and stays for the next status read to settle. Local package 1.2.0 → 1.2.1. |
| Loomy 0.1.14, TRAE 0.2.65 | Unchanged. | Unchanged. |

## Community registry

- Added: `novadesk-insights` (Insights 洞察), a page with a local service and an AI assistant for usage analytics over novadesk's own records. It has no sign-in, balance or reward, is not an account channel and is not packaged.
- Changed, none packaged: AutoClaw 0.2.40 (a 401 or 403 whose sign-in holds passes AutoClaw's own words), Cursor 0.2.72, Mistral Vibe 0.1.8, Qwen Token Plan (Cookie), Day Card 0.3.6, the agy-tui and agy-cli agents, and the `novadesk-setup` skill. AutoClaw stays the candidate the workspace's record lists; no integration is decided here.

## Tests

- `test/native_workbuddy_state.test.mjs` (new): the pinned WorkBuddy plugin, started as the host starts it, with `OPENCODE_WORKBUDDY_STATE` naming a file, writes only that file (0600, a 32-digit salt, no sites) and nothing in the data or home directory's own places; a second run goes on with the same salt.
- `test/plugin_runtime_test.dart`: the host that `PluginRuntime.start` starts sees `OPENCODE_WORKBUDDY_STATE` as `workbuddy-state.json` in its private directory.
- `test/native_community_rewards.test.mjs`: AStudio's claim settles as claimed when the day's grant lands on the third ledger read after the completion, which is sent once; an empty ledger is read five times before the claim is called failed.
- `test/native_bridge.test.mjs`: the bridge exposes no card action.

## Review checklist

- LobsterAI stays off. The one registry entry added upstream is a page and is not packaged; the lock names the same six packages.
- A claim whose outcome is unknown is not sent again. AStudio's completion is still sent once; only the ledger reads repeat. MiniMax's reset cards are read and never used.
- Receipts and balances stay apart. AStudio's claim settles on the day's ledger entry as before. MiniMax's `resets` is neither a balance nor a receipt, and the desktop doesn't read it.
- Domestic and international accounts stay isolated. `plugin-identity`, `zcode-device-ownership` and the TRAE enterprise billing patch are unchanged in substance. ZCode's hold is keyed by the key of a key-alone grant and lives in one process's memory.
- No quota, billing or limit computation changed. A MiniMax reset starts plan limits again; LoongPass neither shows nor uses one. No user-facing copy changed.
- The WorkBuddy state file holds a random salt, digests of system prompts and model names, and LoongPass keeps it in its private runtime directory.
- The ZCode key-store read stays out of the installed runtime: the vendored plugin has no `osKey`, `nApiKeyring`, `find-generic-password` or `ZCode Credential Encryption`.

## Verification scope

Before the commit, on macOS: source lock and patch reversal, the native tests, the analyzer, the Flutter tests and the Python and Swift checks up to process inspection passed. Process inspection reads every process of this user and refused while one was started by a relative path, here another task's `.venv/bin/python`; the checks after it did not run before the commit. The merge gate repeats the whole set on the committed head in a window where no such process runs, and keeps its evidence; its result is on the pull request. Synthetic credentials and responses only.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not done by this sync: the items the 2026-12-05 and 2026-12-06 records listed, and besides them an AStudio assisted check-in whose day's grant lands on a later ledger read (claimed with the ledger's amount and expiry, the completion sent once); a WorkBuddy conversation that goes on in its cached bytes after LoongPass restarts, with `workbuddy-state.json` in the private runtime directory and none under the user's home; a key-alone ZCode account without a coding plan whose later requests are answered without a round trip after one 1113 refusal and asked again once a usage read finds a plan; a `-Trial` entry for a model the plugin's table lacks, spelled as ZCode's config spells it; and an M Plan's MiniMax usage read listing its reset cards.
