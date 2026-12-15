# Workspace protocol v0.1.0

This document is normative together with `workspace.openapi.yaml`. It is a local contract, not a remotely hosted API. The service is private to the installed plugin.

## Bootstrap and authorization

- `GET /` serves HTML containing inert meta values `rules-token`, `rules-epoch` and `rules-api` (`./api/v1/`). HTML has `Cache-Control: no-store`, no CORS, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` and a restrictive CSP. No token appears in URL, static files, options or logs. Scripts/styles are local assets, not user Markdown.
- Bind only `127.0.0.1`. Accepted Host values are exactly `127.0.0.1:<actual-port>` and `localhost:<actual-port>`. A NovaDesk service proxy rewrites Host to the local service Host; never trust arbitrary forwarded Host headers.
- Accept absent Origin, literal `null`, or the service's exact HTTP origins. Reject all others, including foreign origins on OPTIONS. Every API request additionally needs the correct timing-safely compared `x-rules-token`. OPTIONS may omit token but never returns content or authorizes a later request.
- API CORS reflects only a validated Origin, with `Vary: Origin` and the exact token/content-type headers. No wildcard or credentialed cross-origin responses. `Origin: null` alone never grants access. GET HTML is not cross-origin readable. Static assets contain no credentials.
- Validate Host/Origin before assigning any CORS headers, then assign API CORS before token validation. Valid-source 401 errors must expose their sanitized error and epoch to the sandbox, otherwise a cached page after host replacement sees only a browser CORS/fetch failure. Invalid Host/Origin errors and bootstrap HTML never receive CORS. This ordering does not authorize content access without a token.
- Static launcher uses `novadesk.service` if supplied; desktop loopback fallback is allowed only for a known local host. A remote launcher without a proxy address stops with an actionable message. The service renders assets/API URLs relative to its page so NovaDesk Web proxy prefixes remain intact. Desktop is the first validated target.
- CSP trusts only the service's explicit loopback origins and `'self'` (which NovaDesk's service proxy can expand under its own guard). A navigation query parameter never authorizes an external script, style or connection source. The launcher does not pass an externally chosen CSP origin.
- Before navigation, the launcher reads a NovaDesk-served `runtime-<configured-port>.js` public readiness record with cache busting. The plugin initializer writes `ready: true` only after binding that port successfully, and writes false when startup fails. A missing/mismatched/not-ready record prevents navigation and shows a retryable startup error. Records are per-port so transient CLI hosts cannot replace desktop-port readiness, contain no API token, and are excluded from published packages. This is a startup/port-ownership guard, not authentication against a malicious local process racing after the check.
- Only public script/style/vendor resources may reflect a validated Origin to permit service-page ESM imports in an opaque sandbox. Bootstrap HTML still never permits cross-origin reads, and every API call still needs its token.
- Validated-origin API CORS exposes only `x-rules-epoch`, so the opaque-origin WebView can verify the backend instance. Without that explicit exposure the browser hides the header, even on successful requests. Dialog confirmations close via DOM event handlers and do not require sandbox form-submission permission.
- A readiness file whose contents already match is not rewritten. This is required for local-directory plugins: rewriting identical readiness during initialization triggers NovaDesk's source watcher and causes self-restarting hosts.

## Resource authorization and confirmation

- Project IDs must belong to the confirmed catalog, not to a path provided by the browser. Unknown IDs return `not-found`; ignored projects cannot be operated on.
- Document IDs must belong to that project's current graph. Only safe, available, project-internal Markdown nodes can be read or saved. External, invalid and unrelated targets are rejected even if the browser knows a path or another project's ID.
- `create-reference` is allowed only for an identified missing internal Markdown node whose server-produced `createPlan.allowed` is true. Its plan includes the fully resolved target and every missing ancestor directory. UI shows this plan before explicit confirmation; backend must revalidate on submission.
- `create-entry` is the sole exception to requiring a previously discovered target: it can create exactly one of the three enum filenames at the confirmed project root, not arbitrary paths. UI shows `<project-root>/<entryName>` and no missing directories. If another process creates the target first, revalidate and open it without overwriting.

## Operation identity and outcome

- IDs are scoped to the backend epoch. Within that epoch, matching ID plus identical normalized request plus same project returns the same operation without executing twice. Different payload/project for the same ID returns `409 operation-id-reused`.
- Keep operations for the entire backend epoch. Do not evict pending or terminal records; after 1000 operations refuse new IDs with `429 capacity` until the next backend instance. Reads of existing records still work.
- `pending` has no result/error and means execution may still write. `succeeded` requires the read-back `Document`. `failed` requires an error code/message and means this operation did not commit a write (it makes no assertion about independent external edits). `unknown` requires `save-result-unknown` and means a commit may have occurred or its verification could not be completed; it is not a safe-to-retry failure.
- A failed request, 401, 404 `unknown-operation`, lost token, different epoch, or a read of old contents never proves an earlier write failed. Client retains its single buffer and locks input/navigation/retry while awaiting pending or unknown outcomes. It polls only the original operation on the original epoch. If that epoch cannot be reached or outcome remains unknown, show the uncertainty and keep contents available for selection/copy; do not automatically unlock or retry.
- First version has no automatic reconciliation across backend restart: it cannot prove termination of the old executor from the new epoch alone. Recovery requires explicit user-controlled reopen after saving/copying the buffer and external verification; the UI must not claim that this preserves an unsaved draft. No draft is persisted.
- All API responses include `x-rules-epoch` for stale-backend detection. A response for an old editor generation cannot affect a newly selected file. Saving and unknown states lock input, preventing a newer text revision being falsely marked clean.
- Read/session or transport failures may offer explicit reload of the current bootstrap page to obtain a new session. Do not fetch bootstrap credentials cross-origin, automatically replay requests or discard dirty contents. A dirty editor requires a default-cancel, explicit discard confirmation; saving/unknown and active creation block reload, checked again after asynchronous confirmation. This UI action never reconciles an uncertain write. Incomplete/unreadable response bodies also trigger the connection-recovery notice without proving nonexecution.

## Stable errors and limits

| HTTP | Stable codes | Client behavior |
| --- | --- | --- |
| 400 | invalid-json, invalid-request | Show validation error, no write |
| 401 | unauthorized | Stop authenticated operation; never infer write failure |
| 403 | forbidden, outside-project, unsafe-path | Do not offer read/write fallback |
| 404 | not-found, unknown-operation | Missing record is not a failed write |
| 409 | version-conflict, identity-changed, busy, operation-id-reused | Preserve buffer; no force-save or automatic merge |
| 413 | limit | Show explicit resource limit, not empty/missing |
| 415 | unsupported-media-type | Send JSON only |
| 422 | validation | Show invalid fields |
| 429 | capacity | No blind retry |
| 500 | io-error, internal, save-result-unknown | Preserve buffer; unknown remains locked |
| 503 | unavailable, unsupported, unsupported-platform, reveal-failed, reveal-unconfirmed | Show source/readonly or sanitized reveal reason; no automatic reveal retry |

Operation failure uses the same code vocabulary. No raw stacks, command output, credentials or file contents in error messages. Catalogs contain at most 2000 projects, graphs 512 nodes/2048 edges, documents 1 MiB UTF-8 bytes, graph total reads 16 MiB, and all JSON responses 16 MiB. Strings representing filesystem paths are bounded to 4096 characters, raw reference snippets to 1024. Per-source and graph truncation must be explicit. Sources use `limited`; graph uses `partial`; catalog overflow also sets `warning`. Times are RFC3339 or an empty string, not epoch numbers or fabricated timestamps.
# Navigation scan diagnostics

Graph responses may include `issues`, a unique array of at most ten public reason codes: `entry-limit`, `directory-depth`, `directory-access`, `cancelled`, `document-size`, `graph-nodes`, `graph-edges`, `reference-depth`, `graph-bytes`, `document-access`. These are bounded explanations of incomplete scanning/expansion, not raw errors, paths or document contents. Any nonempty issues array requires `partial: true`; partial remains authoritative for older clients and servers. Clients must handle a missing issues field using a generic incomplete-scan explanation. Already discovered nodes retain their individual readability states. This additive field changes neither authentication nor document scope, limits or write capabilities.
# Explorer reveal

POST `/projects/{projectId}/documents/{documentId}/reveal` requires the same token, Host, Origin and JSON rules as other API routes, with exactly an empty JSON object. Only available nodes from a known, nonignored project are eligible. Revalidate the existing ordinary file's real path and project boundary immediately before dispatch. Reject missing, external, invalid, limited or inaccessible graph nodes; no arbitrary path, program or URI may be supplied. Windows and macOS are supported; other platforms return 503, invalid payloads 422, unsafe targets 403, missing targets 404 and launch errors a sanitized 503. Windows uses the fixed Explorer executable with its select option and separately encoded absolute path argument. macOS uses `/usr/bin/open` with `-R` and the absolute file path as separate arguments. Both disable shell execution. No project command executes, no files change, no automatic retry occurs. `{requested:true}` confirms dispatch only; it is not proof of a visible window, and a lost response is not proof that dispatch did not occur. Concurrent repeated clicks are disabled by the client without locking or discarding its editing buffer.
