# Verification map

## macOS compatibility — 0.1.6

On macOS 26.6.2 with Node.js 25.8.1, the final full coverage run passed 131 of 132 tests, with zero failures/cancellations and one explicitly skipped Windows-native ACL test. Coverage across reported files is 97.44% lines, 89.90% branches and 93.21% functions; Windows-only helper branches are not exercised on this machine. Existing unknown-create and changed-parent safety cases now run on both supported platforms.

New coverage includes system/user app-bundle CLI discovery, APFS/HFS+ qualification and failed/network-type probes, real macOS owner/group/mode/extended ACL and xattr retention, shortened BOM/CRLF replacement, permission-change rejection, Finder literal arguments and timeout, API/browser reveal guards and one-write Cmd+S saving. A coverage run exposed a fixture race between post-create graph refresh and injected external modification; the browser test now awaits that graph response before injecting the conflict, and the final full run passes.

OpenAPI validation, the 61-file package check and strict `macos-compatibility` OpenSpec validation passed. The clean Git installation smoke passed under NovaDesk-managed Bun 1.4.2, including actual create/save and both vendor modules. PATH Bun 1.2.18 failed Git dependency resolution and was not changed. CI YAML parses with Windows/macOS runners; no remote CI result is claimed. Native macOS WebView, Console/CSP and visible Finder acceptance remain outstanding; see [acceptance](acceptance.md).

## Historical verification

Some of the planned narrow test filenames were consolidated into domain suites rather than duplicated. The behavior is not deferred:

| Tasks | Actual suites |
| --- | --- |
| 1.1–1.4 | `tests/scaffold.test.mjs`, `tests/server/*.test.mjs`, `tests/ui/boot.test.mjs` |
| 1.5 | Initial native gate in `docs/compatibility.md` |
| 2.1–2.3 | `tests/files/path-policy.test.mjs`, `tests/files/read-document.test.mjs`, `tests/integration/safety.test.mjs` |
| 3.1–3.3 | `tests/projects/sources.test.mjs`, `tests/projects/catalog.test.mjs`, `tests/projects/discovery.test.mjs` |
| 3.4, 4.4 | `tests/integration/workspace.test.mjs`, `tests/integration/safety.test.mjs`, browser race tests |
| 4.1–4.3, 8.3, 9.1–9.2 | `tests/rules/graph.test.mjs`, `tests/rules/references.test.mjs`, `tests/performance/root-scan.test.mjs` (root-only entry probes supersede recursive/Unity exclusions; explicit-reference graph, boundaries, budgets and diagnostics) |
| 5.1–5.4 | `tests/files/writes.test.mjs`, `tests/files/acl.test.mjs`, both integration suites, `tests/e2e/races.test.mjs` |
| 6.1–6.4, 7.1 | `tests/ui/editor-state.test.mjs`, `tests/e2e/workspace.test.mjs`, `tests/e2e/races.test.mjs` |
| 8.1–8.2 | `tests/ui/navigation.test.mjs`, `tests/e2e/navigation.test.mjs`: default entry, directory deduplication/folding, relations, source-line focus, cancel/refresh protection and initial-refresh race |
| 9.2 | `tests/projects/catalog.test.mjs`: refresh-local repeated-directory root-resolution cache, failed resolution reuse and next-refresh invalidation |
| 9.3–9.4 | `tests/files/reveal.test.mjs`, `tests/integration/reveal.test.mjs`, `tests/e2e/reveal.test.mjs`: fake Explorer dispatch/quoting, authorization/body checks, live Git/catalog/logical/physical boundaries, failure/pending-click handling and dirty-buffer preservation |
| 10.1–10.3 | `tests/server/auth.test.mjs`, `tests/e2e/reconnect.test.mjs`: sanitized valid-source 401 CORS, rejected Host/Origin, repeated opaque-frame switching and same-port backend replacement, clean/dirty recovery, unknown-write locks, stale creation confirmations and unreadable bodies |
| 7.2 | Native evidence and outstanding scenarios in `docs/acceptance.md`; automated sandbox tests do not substitute for unperformed native actions |

The E2E suite uses a fresh headless system Chrome. A dedicated `iframe sandbox="allow-scripts"` case covers opaque-origin module CORS, epoch-header exposure and confirmation dialogs without granting form permissions. All project fixtures are disposable; original user projects are never used as write fixtures. Native NovaDesk has its own isolated Library/HOME; browser profile isolation is explicitly not claimed where the host ignored its environment override.

## Latest automated verification

### 0.1.5 Git installation dependencies

Using NovaDesk-managed Bun 1.4.5, an independent consumer installed published commit `51b8eb9` with `bun add --ignore-scripts`: only the plugin was installed and importing it failed with missing `marked`, matching the reported error. A new manifest regression, hoisted browser fixture and clean local-Git installation smoke all failed before the fix (bundle assertion, vendor HTTP 500 and missing installed dependency respectively).

Version 0.1.5 removes the unfulfilled bundle declarations and resolves the two fixed vendor routes using ESM package resolution. The fresh full coverage run passed 126/126 with no failures, cancellations or skips (all-files coverage including tests: 99.35% lines, 93.02% branches, 90.33% functions). OpenAPI validation passed. The separate clean-Git Bun smoke passed: four packages installed with scripts disabled, successful plugin import, bootstrap and both browser ESM modules; the hoisted Chrome fixture also passed Markdown rendering and preview sanitization, including an independent review rerun. A fresh `npm ci --ignore-scripts` with TLS verification enabled passed. The 61-file dry-run package contains no development/private paths or bundled dependencies; CI YAML parses and includes the new installation gate.

These are local checks, not verification of a newly pushed GitHub commit or the real NovaDesk installation. Earlier extracted-tarball checks below describe historical bundled releases and did not cover Git installation; they do not establish that the previous Git distribution worked.

### Windows runner fixture paths

The first real GitHub Actions run exposed a test-fixture portability issue: Windows supplied a short-name temporary path while the service correctly returned its canonical path, causing 28 path comparisons/mock matches to fail. The fixture helper now resolves the temporary parent before creating or recording cleanup targets. A filesystem-alias regression failed before this correction and passed afterward; it changes no production behavior. The fresh local full run passed 124/124 with no failures, cancellations or skips (all-files coverage including tests: 99.34% lines, 92.97% branches, 90.57% functions). An independent review verified the controlled junction cleanup and mock restoration. The next remote run must still be read before claiming CI success.

### Approved MIT and GitHub topic publication

After the owner approved MIT and GitHub topic discovery without a community PR, the fresh main-root run passed 123/123 tests with zero failures, cancellations or skips. The all-files report (including test modules) showed 99.37% lines, 93.09% branches and 90.52% functions. The added MIT regression first failed against `UNLICENSED`, then passed with the license file, matching manifest/lockfile and retained npm-publication protection. Contract and strict OpenSpec validation passed. The 102-file dry-run tarball includes the MIT grant and required dependency notices, with no private/development paths. Independent review found no publication blocker.

These are local release checks. Remote repository creation, commit push, topic assignment, Actions results and actual Discover appearance must be checked separately; none is proved merely by this record. No community submission PR or npm publication is part of the approved route.

### GitHub preparation

On 2026-11-27, the main repository root passed a fresh `npm ci --ignore-scripts` with official npm tarball URLs and TLS verification enabled, followed by 122/122 tests with no failures, cancellations or skips. The latest all-files coverage report (including test modules) showed 99.33% lines, 92.80% branches and 90.50% functions. The new manifest-classification regression first failed on the missing `novadesk-page` keyword, then passed after the discovery metadata was added. Contract and strict OpenSpec validation passed.

The staged Git index was separately exported without `.git`, hidden worktrees, dependencies or runtime state. Its clean dependency install, two scaffold/discovery checks and OpenAPI validation passed. Its 101-file runtime tarball contained the required dependency licenses and linked public docs, with no test, CI, OpenSpec, planning, private-state or readiness files. The extracted tarball imported and served its HTML and both vendor modules without another npm install. The Windows CI YAML parses and grants read-only permissions without publishing; actual GitHub Actions and actual Discover listing remain unverified until a remote is created and pushed.

Public acceptance/compatibility notes were anonymized. Both repository-content reviewers passed the preparation after the offline-doc whitelist correction. Original history and the active local installation were preserved; no commit, push, remote creation, npm publication or license grant was performed.

### Previous 0.1.4 verification

For version 0.1.4 on 2026-11-27, `node --test --test-concurrency=1 --experimental-test-coverage` passed 121/121 with no failures, cancellations or skips in approximately 55.65 seconds. The all-files report (including test modules) showed 99.33% lines, 93.01% branches and 90.49% functions. OpenAPI and strict OpenSpec validation passed. Both code/security reviewers independently passed the nine authentication/recovery tests after the creation-confirmation and body-read refinements.

Six sandbox recovery cases cover 12 project switches followed by same-port backend replacement, explicit clean reload, dirty cancel/discard, unknown-write lock with one POST, creation-confirmation invalidation with zero POSTs, unreadable JSON body with no replay, and confirmed creation with a failed graph refresh. The test replacement closes its own server then all its connections to model abrupt host death; graceful close had otherwise waited on Chrome connections. No forceful connection close was added to production or applied to the user's host. These are browser/fixture observations, not native Console/CSP acceptance.

The extracted 0.1.4 release separately passed a NovaDesk-managed Bun 1.4.5 smoke using a disposable project and ephemeral port: graph read, same-port host replacement, readable old-token 401/epoch with opaque-origin CORS, foreign-origin rejection without CORS, private bootstrap, fresh-token recovery and current reconnect assets. Fixture contents stayed unchanged. Packaging contained 102 files, zero forbidden files and zero source/release hash differences; four live readiness records were preserved. No user app restart was invoked.

### Previous 0.1.3 verification

On 2026-11-27, `node --test --test-concurrency=1 --experimental-test-coverage` passed 114/114 tests, with zero failures or skips: the Node all-files report (including test modules) showed 99.39% lines, 92.68% branches and 90.41% functions. The OpenAPI contract and strict OpenSpec change validation also passed. This includes prior identity, safe-write, mixed-source and navigation regressions, plus root-only fixed-I/O entry discovery, refresh-local resolution caching, bare-code-filename filtering, and Explorer helper/API/browser flows. Both reviewers independently passed the nine helper/API tests after the stale-graph child-project boundary fix. No automated test launched a real Explorer window.

The extracted 0.1.3 release passed a separate NovaDesk-managed Bun 1.4.5 smoke on an ephemeral port with disposable fixtures: root-only empty discovery, ignored bare filename plus explicit nested references (three available nodes), authenticated document read/reveal, current HTML/editor/vendor assets and unchanged fixture content. Exactly one mocked reveal was dispatched; no real Explorer launched and no user metadata was queried. Earlier packaged-reader verification under the same runtime returned exact bigint inode/nanosecond timestamps without exposing them through the API. Package inspection found 101 files, zero forbidden test/state/runtime/log files and zero source-to-release hash mismatches; live readiness files in the installed directory were preserved.

Production dependency audit against the npm registry returned zero known vulnerabilities. The configured package mirror did not support the audit endpoint (HTTP 405), so the successful check used an explicit registry override with TLS certificate verification enabled; no user npm configuration was changed. An audit is time-specific dependency evidence, not a claim that the plugin has no security defects.
