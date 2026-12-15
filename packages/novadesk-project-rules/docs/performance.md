# Root-only discovery performance

## Scope

Entry discovery checks only `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` directly in the project root. It does not enumerate the root or recurse into subdirectories. References from those entries still use the existing bounded graph traversal, project-boundary checks, and safe file inspection. Parent-directory project discovery is unchanged.

The root is resolved, checked to be a directory, and checked for read/search access before the three fixed metadata probes. Absent entries produce a complete empty result. Root failures reject; entry metadata permission failures produce a partial result; cancellation remains partial even during the last probe. A discovered entry link is not permission to read its target: graph resolution still enforces containment and independent-project boundaries.

Each catalog refresh also caches project-root resolution by normalized source path, including failures. The cache is discarded after that refresh, so subsequent refreshes can observe filesystem changes. Source provenance and latest activity are still merged. The array of known project roots is constructed once per refresh, not once per project.

## Measured comparison

Measured on Windows with Node.js 22.18.0 on 2026-11-27, before and after the implementation in the same session. The anonymous, self-created fixture contained one root entry, 200 unrelated directories, and 10,000 unrelated empty text files. Both versions returned the same single entry and a complete result. Fixture creation and cleanup are excluded from timings; no user project was modified or its paths/content recorded.

| Measurement | Recursive baseline | Root-only |
| --- | ---: | ---: |
| Scan time, run 1 | 84.24 ms | 0.98 ms |
| Scan time, run 2 | 71.50 ms | 0.47 ms |
| Scan time, run 3 | 61.54 ms | 0.36 ms |
| Median | 71.50 ms | 0.47 ms |
| `opendir` calls per scan | 201 | 0 |
| Enumerated directory entries | 10,201 | 0 |
| `lstat` calls per scan | 203 | 4 |
| `realpath` calls per scan | 1 | 1 |
| `access` calls per scan | 0 | 1 |

The observed median scan improvement is approximately 152 times for this fixture, not a universal latency guarantee. The stable regression requirement is constant entry-discovery I/O: one root metadata probe, one root access check, and three fixed entry metadata probes, independent of unrelated project size. Graph content reads and parent-project discovery are separate costs and are not included in this comparison.

The catalog regression fixture supplies 20 records for one source path: successful root-resolution checks decrease from 20 to 1 per refresh. A failed-resolution fixture similarly decreases from 8 to 1. A second refresh resolves again rather than reusing stale results.

A separate read-only refresh using the already authorized real NovaDesk metadata completed in 1,538 ms, returning 94 projects, including 10 with root rules. Sessions reported limited coverage; Library and configured parent sources were available. State used an in-memory store and no project file was changed. This is one post-change observation, not a before/after real-project comparison: no equivalent pre-change timing was measured, and the earlier UI timeout is not a numerical baseline. No user paths or content are retained here.

## Reproduction

Run `node --test --test-concurrency=1 tests/performance/root-scan.test.mjs tests/projects/catalog.test.mjs tests/rules/graph.test.mjs`.

The performance test prints the measured scan duration and instrumented filesystem counts, asserts fixed I/O rather than fragile timing thresholds, and removes its anonymous fixture. Tests also cover inaccessible/non-directory roots, entry metadata errors, early/late cancellation, external entry links, reference budgets, and refresh-scoped cache invalidation. No diagnostic logs or filesystem snapshots are retained.
