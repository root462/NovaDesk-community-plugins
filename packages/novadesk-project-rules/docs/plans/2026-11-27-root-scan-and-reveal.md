# Root-only discovery and Explorer reveal

Approved by the user on 2026-11-27: only root AGENTS.md/CLAUDE.md/GEMINI.md initiate the graph; follow their explicit Markdown references without walking unrelated directories. Ignore bare filenames in code spans instead of blacklisting names such as brief.md globally. Add a current-file Explorer reveal action. Continue in the existing isolated feature worktree; no commits, archive, real project edits or forced app restarts.

## Contract first

Review `contracts/workspace.openapi.yaml` and `contracts/workspace-protocol.md` before implementing POST `/projects/{projectId}/documents/{documentId}/reveal`. Require existing authentication, an empty JSON object and a known available graph node. Resolve/revalidate the target within its project before requesting Windows Explorer. No arbitrary paths, commands, URLs, missing-file creation or automatic retry. A successful response confirms process dispatch only, not that a visible Explorer window was observed. Tests inject a revealer and never launch a real desktop window.

## Implementation and tests

1. `src/rules/entry-scan.mjs`, `src/projects/catalog.mjs`, `tests/rules/graph.test.mjs`, `tests/projects/catalog.test.mjs`: first demonstrate root-only behavior and bounded filesystem work, replace recursive entry discovery with exactly three direct entry probes, preserve root failure/cancellation truthfulness and reuse root resolution for repeated identical source directories within one refresh. Existing graph budgets and explicit reference boundaries remain intact. Parent-directory discovery remains a separately configured operation.
2. `src/rules/references.mjs`, `tests/rules/references.test.mjs`: first fail on `brief.md`/`state.md` bare code spans; require slash/backslash directory information for code-span paths. Preserve explicit @ references and Markdown links, including bare link targets and explicitly linked templates. No filename blacklist.
3. `src/files/reveal-document.mjs`, `src/server/documents-api.mjs`, `src/server/workspace.mjs`, `tests/files/reveal.test.mjs`, `tests/integration/reveal.test.mjs`: implement the reviewed reveal endpoint and a fixed Explorer executable/argument-array launcher with shell disabled; reject unsupported platforms, unavailable/outside/deleted/non-file targets and nonempty request bodies. Inject process launch for exact-argument and failure tests.
4. `page/editor.js`, `page/workspace.html`, `page/styles.css`, `tests/e2e/reveal.test.mjs`, `tests/e2e/navigation.test.mjs`: current-file button, disable during launch and for unknown/missing targets, no write/draft state changes and no automatic retry. Update nested-only entry expectations to the approved root-only scope. Retain source-line, dirty-buffer and stale-response protection.
5. Measure root entry scan before and after on identical bounded fixtures and the provided read-only project. Record elapsed values and filesystem operation counts without persisting user paths/content. Run all tests, contract and strict OpenSpec validation; update README/safety/verification docs and package 0.1.3 in the existing release directory. Preserve live readiness files.

## Acceptance

- No root entry means a complete empty graph regardless of unrelated directory size; referenced nested Markdown still resolves, unrelated nested entry files do not.
- Natural-language bare code filenames do not become missing root files; explicit docs/templates/brief.md remains managed.
- Explorer requests are token-protected and node-scoped, preserve editing buffers, and never read/execute project scripts or expose a general shell API.
- Native Console/CSP and actual Explorer-window observation are not inferred from headless or mocked launcher tests.
