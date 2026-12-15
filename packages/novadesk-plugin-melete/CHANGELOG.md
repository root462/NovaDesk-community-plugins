# Changelog
## 0.3.4 — 2026.12.15

- Fix the "view original context" button on a card evidence so it opens the matching passage, and restore the missing citation-link and page-turner styling in the public plugin builds.

## 0.3.3 — 2026.12.15

- Review cards now open with a clear judgment instead of repeating the event; the concrete event becomes the first sentence of the body. A card expands in place to show why it happens, the evidence, and the full detail; the side drawer, footer citations/marks, and the crescent side accent are gone.
- The home page drops the Voices heading so the quotes start higher and fill the space; the Tools & environment appendix now sits just above the coverage details.
- Judgment labels and direction criteria now read in plain language ("What supports the judgment" / "Another explanation"); prompts ask for a neutral stance but an explicit conclusion when the evidence warrants it, and name AI the way the output language normally does.
- The waiting page now refreshes every 0.4 seconds, distinguishes scanning from reading, shows the active source-agent phase and per-source status, and labels organizing, synthesis, polishing, and saving.
- The homepage voices board now shows AI and friend cards in a near-even mix. The extra subtitle and add-card form are gone, and the cards fill the available height on wide screens.
- Time and model capsules now line up at the same width, all eight civilization compasses are more ornate, and dragging the top title area moves the DSH window again.
- Show live reading progress while local records are read. The count comes from local code and adds no model calls.
- Merge signed-in plugin providers from NovaDesk’s `plugin-providers.json` into the summary provider list alongside `providers.json`.

## 0.3.2 — 2026.12.12

- After interrupting a debrief, the panel reliably follows the next review you start.
- You can now interrupt a running debrief without saving a partial review and start again right away. When a debrief fails, safe diagnostic details (failing stage, HTTP status, or error code) appear under the friendly error message.
- On the home page, figures turn and flee as you follow them, then ease back when the pointer moves away.
- Thanks to @Clever530 for the original debrief cancellation and diagnostics implementation and tests.

## 0.3.1 — 2026.12.10

- Review references are checked against their source text before saving. The in-app changelog uses English if the selected translation is unavailable.
- Ensure the local exports directory exists before revealing or opening it, falling back to the exports directory if a target file was moved or removed.
- Add complete Korean (`한국어`) support across the interface, sidebar entry (`복기`), review prompts, 16-method catalog, offline interactive HTML export, and all 62 Voices entries.
- Add 9-language built-in changelogs (`CHANGELOG.md` + `changelog/<lang>.md`) that automatically match your active plugin language and fall back to English.
- Smooth the Sun/Moon sky orbit into a continuous arc with horizon fade-in/out, eliminating noon/midnight jumps and 6:00/18:00 hard cuts.
- Speed up review generation with memory-only short evidence references (`[E01]` + short anchor verification, backward compatible), shared prefix ordering across the three public domains for provider Prefix Cache (keeping Self-observation strictly user-only), and local incremental session digest caching (cleared on Delete All).

## 0.3.0 — 2026.12.09 Kairos Pro

- Review one selected source or combine DSH and Codex with isolated source reading and source-linked citations.
- Streamline the home screen with an interactive Time Capsule, Model Capsule for switching the summary provider, and the eight-civilization "Entering Time-Space" transition.
- Unify sharing and export into a single panel with "Export detailed interactive HTML", default-on Self-observation checkbox, and cross-platform folder reveal on Windows, macOS, and Linux.
- Quiet the background and align the default 75/25 Random civilization theme, three-layer About display, and built-in Changelog reader.
