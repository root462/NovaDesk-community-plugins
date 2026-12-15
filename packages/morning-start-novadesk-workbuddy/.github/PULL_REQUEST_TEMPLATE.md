## What this changes

<!-- One paragraph: what a user sees differently, not which lines moved. -->

## Checks

- [ ] `HOME=$(mktemp -d) bun test` passes, and new behaviour has a test
- [ ] `novadesk_plugin_check --load` (or the `ci` job) reports 0 fail, 0 warn
- [ ] `npm pack --dry-run` still ships 7 files: nothing from `tests/` or `scripts/`, and `src/index.mjs` is still one of them
- [ ] anything taken from `@novadesk-community/opencode-workbuddy-auth` is still byte-identical, or the edit is written down in `docs/UPSTREAM.md`
- [ ] no token, cookie, account email or sign-in link in the diff, a fixture or a screenshot
- [ ] a layout or `package.json` change: the provider ids (`workbuddy`, `workbuddy-ai`) and the data directory are untouched, or the break is called out above