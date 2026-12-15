# Live tests — skipped by default, never in CI

Live tests need a real Muse account and a real NovaDesk gateway. They are
NOT run by `bun test` and NOT run in CI.

Rules:

- Never use a main / primary account for a live test. Use a spare account.
- Never run a live test from a shared or unattended machine.
- To run one, set `MUSE_LIVE_TEST=1` explicitly and follow the steps in
  `live.test.ts`. The test file itself skips unless that variable is set.

What a live test covers (manual checklist, not automated by default):

1. `novadesk plugin add ./novadesk-muse-serve-auth` in a sandbox HOME.
2. Serve mode: start the official `muse serve` process, set
   `serveBaseURL` via `novadesk plugin options`, then
   `novadesk provider test muse`.
3. `novadesk quota` shows plan / user / windows only when Meta reports them.
4. In Codex, pick `muse/muse-spark-1.3`, start a new session, and send
   one small coding request; confirm the reply and that the session id
   is stable across turns.
