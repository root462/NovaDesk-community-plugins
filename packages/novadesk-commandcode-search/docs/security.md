# Audit and security boundaries

## Changes from the local prototype

| Finding | Resolution |
| --- | --- |
| Read-only host root exposed user-readable files outside home. | Empty-root bubblewrap mounts; only system runtime, dedicated CLI and run directory are visible. |
| Fixed directory-depth mounts could reveal home again. | Require the official npm entry layout and remap only `node_modules` to `/runtime/node_modules`. |
| Search limits existed only in a prompt. | Enforce request count/model/domain filters in the fetch adapter and reject unsupported caller options. |
| CLI could execute other tool calls. | Filter model-facing tool schemas and reject other returned tool calls before passing the generation to the CLI. |
| stderr truncation could reveal partial keys. | Do not return raw CLI stderr. |
| Per-chunk decoding damaged split UTF-8. | Collect bounded byte buffers, then decode once. |
| Killing Python skipped its cleanup. | Plugin host owns run-directory cleanup after child termination. |
| All successful queries were kept indefinitely. | Evidence retention is opt-in; temporary CLI state is always removed on normal host operation. |
| Custom fetch only supported URL plus init. | Normalize standard Request inputs and their signals. |
| Tool SSE omitted JSON input deltas. | Emit `input_json_delta` and match final usage semantics. |
| Human-readable result parsing depended on indentation. | Use structured search HTTP responses for source entries. |

## Remaining boundaries

The official CLI is trusted code and receives the account key. Its separately
installed directory must contain only the official CLI and its dependencies;
everything in that `node_modules` tree is readable inside the sandbox. Do not
point the plugin at a project dependency tree containing private packages.

System directories such as `/usr` are readable. Home directories, projects,
host `/run`, host `/tmp` and arbitrary mount points are not exposed. Network access
is retained for CommandCode and any configured HTTP proxy. The adapter enforces
policy on the official CLI's observed fetch routes; it is not a network firewall
and cannot contain a deliberately malicious replacement CLI.

Queries and search snippets go to CommandCode and its model/search services.
`stateDir` deliberately retains query/answer/snippet evidence and has no automatic
retention period. Omit it for normal operation; remove a configured directory
when its records are no longer needed. A force-killed plugin host can leave
temporary run files; permissions are private, but the files still require removal.

CLI and remote API changes must fail visibly and be revalidated. A response with
source URLs but no confirmed search is rejected. A completed search does not
establish factual correctness or good search relevance. The adapter reports an
answer based on snippets, not full downloaded pages.

## Verification scope

The pre-refactor local provider passed isolated and active NovaDesk live tests.
Those are evidence for the approach, not proof of this rewritten implementation.
The repository test suite makes no network requests and covers:

- request constraints and exact provider/auth hook shape;
- structured retrieval checks and JSON/SSE tool parameter reconstruction;
- split UTF-8 output, cancellation and suppression of child stderr;
- network policy with fake fetch responses;
- actual bubblewrap mounts, hidden host sentinel/environment, and cleanup with a fake CLI.

The official CLI 1.84.0 `--help` also starts in the new empty-root sandbox without
an account key. On 2026-10-18, the rewritten adapter passed one real request in
NovaDesk 0.1.1285 with separate HOME/XDG/DSH directories: HTTP 200, `isError=false`,
505 answer characters, one `/alpha/web-search` HTTP 200 with four source entries,
and explicit DeepSeek generation requests, in 12.633 seconds. The query asked for
the meaning of Python's `sys.version_info`. Active NovaDesk settings/providers and
the DSH routing file were byte-identical before and after. The existing active
installation has not been changed by preparing this repository.

After the final IO review, a second isolated run passed with HTTP 200,
`isError=false`, 231 answer characters, one search/two results and 11.448 seconds.
Node and Bun each pass all ten offline tests. The community hook checker passes.
Additional fixes include bounded/cancellable input and generation response
buffers, exact `params.model` checking, rejection of pnpm layouts, removal of
stale Content-Length on rewritten requests, and acceptance of recovered transient
generation failures when the final verified run succeeds.
