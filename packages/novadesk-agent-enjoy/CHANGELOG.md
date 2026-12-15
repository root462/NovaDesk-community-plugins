# Changelog

## 0.1.1 — 2026-11-14

- Install through NovaDesk's Plugins page or `novadesk plugin add
  github:Emilia06120878/novadesk-agent-enjoy`; the separate install scripts
  are gone, the README covers it.
- The Enjoy logo ships inside package.json as a data URI; the assets
  folder is no longer needed.
- Docs use placeholder user ids instead of a real machine's.

## 0.1.0 — 2026-11-14

First release.

- Enjoy appears on NovaDesk's Agents page, and its provider switch takes it
  over.
- Every model NovaDesk offers is written into Enjoy's own model list, in
  Enjoy's own picker.
- Only two rows of Enjoy's `user_settings` table are written: `openai` and
  `gpt_engine`. Speech recognition, speech synthesis, existing chat members
  and existing conversations are left alone.
- Disconnecting, or removing the plugin, puts those two rows back as they
  were. Rows you changed yourself in Enjoy meanwhile are left alone.
- Writes are one transaction, and syncs run one at a time: a locked database
  is waited for, and a half-written bridge or state file never triggers a
  restore.
- `tools/doctor.mjs` checks the machine before and after: where Enjoy is,
  what it is configured to use now, and whether NovaDesk's gateway answers.
  Keys are redacted in its output; `--restore` follows the same rules as a
  disconnect.
- Works on Windows, macOS and Linux.
