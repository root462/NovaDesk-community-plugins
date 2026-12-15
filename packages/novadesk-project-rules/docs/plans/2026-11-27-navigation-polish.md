# Implementation plan: directory navigation polish

The user approved these interaction changes on 2026-11-27. Keep the existing isolated feature worktree and single-file editor. Do not commit, archive, change real NovaDesk settings, or edit user projects.

## Requirements

- On project selection, open the first readable root entry in AGENTS/CLAUDE/GEMINI order, otherwise the first readable nested entry. Refresh never replaces an active selection or buffer.
- Present managed documents once in their actual relative directory hierarchy. Show leaf names, collapsible folders, entry badges and missing internal targets. Do not include unrelated files or fabricate external/template paths as directories.
- Offer a collapsed, inline association section for the current node: incoming/outgoing references, source paths/lines and statuses. Navigation uses the same save/discard/cancel protection. Source links focus their line.
- Replace the large scan paragraph with a quiet footer disclosure. Keep incomplete results truthful and give bounded reason codes, without error dumps or filesystem content.
- Recognize Unity projects by actual root directories before excluding their generated root Library/Temp/Obj/Logs trees. Ordinary projects keep directories of those names.

## Steps

1. Contract first, low risk: add optional bounded Graph `issues` codes in `contracts/workspace.openapi.yaml` and document semantics in `contracts/workspace-protocol.md`; obtain read-only contract review before backend changes.
2. Pure navigation model, low risk: `page/navigation.js` builds path hierarchy, chooses defaults and derives association lists from existing nodes/edges. Unit tests in `tests/ui/navigation.test.mjs` first fail, then cover deduplication, invalid/external exclusions, missing paths, ordering and links.
3. Frontend, medium risk: `page/rules.js` renders collapsible directories and compact scan details; `page/relations.js` renders incoming/outgoing buttons using textContent. `page/workspace.html`, `page/styles.css` and `page/editor.js` integrate default opening, selection-generation checks, inline disclosure and line focus. Keep action locks and drafts unchanged.
4. Backend, medium risk, depends on 1: `src/rules/entry-scan.mjs` and `src/rules/graph.mjs` return unique reason codes and skip generated Unity directories only after root detection. `tests/rules/graph.test.mjs` covers budgets, cancellation and Unity/non-Unity behavior before implementation.
5. Browser regression, medium risk: add `tests/e2e/navigation.test.mjs` for default loading, unique directory rows, associations, missing creation, line navigation, cancel protection and compact partial status. Update existing assertions only when presentation changed; keep all previous behavior checks.
6. Delivery, low risk: update approved OpenSpec requirements, README and verification records; run full coverage, contract/strict spec validation and package checks. Publish 0.1.2 to the existing release directory only after verification. Never delete live runtime readiness records.

## Acceptance

- Real filesystem fixtures and headless Chrome prove all new behaviors without touching user projects.
- No additional permanent column, tabs, reference-tree mode, arbitrary path endpoint or broader read/write permissions.
- Native Console/CSP capture remains the existing outstanding acceptance item; browser evidence does not close it.
