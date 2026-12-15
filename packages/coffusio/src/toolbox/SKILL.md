# Coffusio Toolbox (ColdCoffee-derived MCP tools)

This optional stdio MCP server exposes the portable parts of ColdCoffee's built-in toolbox: bounded network inspection, local artifact analysis, reversible patch/diff helpers, and optional local IDA MCP forwarding. It is a separate process from the NovaDesk Gateway middleware; connect it as an MCP server to make these tools available.

## Scope and safety

- Work only on samples and targets the user owns or is explicitly authorized to assess.
- File tools are confined to the exact `--workspace` directory. Preserve source files; patch operations write a new output copy.
- Network tools are denied by default. Each hostname must be explicitly listed with `--allow-host`. Private, loopback, link-local, and reserved addresses are blocked unless the operator separately opts in with `--allow-private` for a controlled local test.
- Hostnames are resolved and the validated result is pinned for each request to reduce DNS-rebinding/SSRF risk. Redirects are not followed automatically; review every returned location before making another request. The HTTP `Host` header cannot be changed to escape the allowlisted scope.
- State-changing HTTP methods (including POST, PUT, PATCH, and DELETE) are blocked unless the server starts with `--allow-active`; do not enable this unless the requested test is explicitly authorized and scoped.
- IDA forwarding is hidden and disabled by default. `--enable-ida` enables only a loopback endpoint on port `13337`; calls to tools exposed by that local MCP server can have side effects, so inspect the available IDA tools and confirm each intended action.
- Do not use the tools to bypass licensing, DRM, account protections, anti-cheat, or access controls; steal credentials; exploit unapproved targets; or collect unrelated private data. The `match_hash` tool only compares a hash with a caller-supplied, bounded candidate list.

## Workflow and relay notes

- Long multi-step work can be planned with `plan_workflow`, run with
  `start_workflow`, catalogued with `list_workflows`, inspected with
  `task_status`/`list_tasks`, and controlled with `pause_task`, `resume_task`,
  or `cancel_task`. Steps must name advertised tools; custom workflows cannot
  call `relay_complete`.
- `relay_*` tools exist only when the operator configured
  `COFFUSIO_RELAY_BASE_URL`/`COFFUSIO_RELAY_API_KEY` and an allowlisted host.
  Every relay call sends the prompt to an external endpoint: say so, keep
  prompts minimal, and never pass secrets or unrelated personal data.

## Suggested workflows

### Authorized web review

1. Confirm the exact host and scope with the user; start the server with that hostname in `--allow-host`.
2. Begin with `resolve_host`, `inspect_http`, or a small `crawl_site` run. Keep concurrency and page limits low.
3. Use `find_paths`, `fuzz_http`, or `check_web` only against that allowlisted host and within explicit authorization. Avoid destructive requests and treat results as hypotheses, not proof.
4. Report request limits, status codes, evidence, false-positive caveats, and concrete remediation. Never claim a vulnerability from a heuristic alone.

### Local reverse engineering

1. Keep the supplied sample in the configured workspace; record its name, size, and hash before analysis.
2. Use `analyze_binary`, `search_bytes`, `decode_text`, and `diff_files` to establish facts before forming hypotheses.
3. If a byte patch is explicitly requested, use `patch_bytes` to create a separate output copy, then verify the changed offsets and compare the output. Do not overwrite the original.
4. Summarize format, architecture, sections, imports/strings, evidence, confidence, and unknowns. Avoid guidance that defeats licensing or security controls.

### Evidence and incident review

1. Preserve supplied logs or captures unchanged; note time zone, source, and collection limits.
2. This toolbox does not provide a dedicated PCAP or log parser. Use a host-provided tool only if it is actually exposed; otherwise analyze a small supplied excerpt manually and state that limitation.
3. Correlate observations into a bounded timeline; separate direct evidence from inferred attribution and identify gaps.

## Reporting

For any tool workflow, state the exact workspace/allowlisted host scope, actions run, files or requests touched, checks performed, and limitations. If a required host is not allowlisted or a private target is blocked, stop and ask the operator to reconfigure the server deliberately rather than trying another route.