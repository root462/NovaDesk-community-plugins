# 0.3.10 historical acceptance and current Runtime connection

The 0.3.10 release corrected the public installation entry and checked the installed plugin page in an isolated NovaDesk profile. Those observations describe that release; they do not validate the current Runtime migration tracked by risense-ai/respire#218.

## Current connection

The plugin vendors `respire-runtime-client.mjs` and calls Runtime `/v1/*` JSON endpoints directly. No command process is used for memory access. Foreground agents connect to Runtime `/mcp` for memory tools; background archival uses RuntimeClient.

Leave `runtimeUrl` empty for local discovery using `RSRS_DATA_DIR` (default `~/.rsrs`), `runtime/endpoint.json` and `/v1/health`. Local Bearer discovery uses `RSRS_RPC_TOKEN` or `runtime/token`. An explicit loopback URL uses only `RESPIRE_NOVADESK_RUNTIME_TOKEN` from the NovaDesk startup environment and never reads local credentials or owner secrets. Keep credentials out of page options and task records.

Status comes from `/v1/health`; recall, show, create and update use `/v1/memories/recall`, `/v1/memories/{id}`, `POST /v1/memories` and `PATCH /v1/memories/{id}`. Policy and configuration use `/v1/prompt` and `/v1/agent-config`. Diary reads use GET `/v1/diary/search` and `/v1/diary/fragment` with bounded query parameters. `/v1/query-log` requires a fresh owner handshake lease and therefore local discovery. Mutations pin and recheck `expected_scope`; authentication, scope and HTTP failures stop the operation, and uncertain writes are never automatically retried.

Follow README.md for current connection requirements; saving page options alone does not establish connectivity or archival acceptance.

## Historical verification and limits

The user confirmed that the main plugin had been intentionally removed and must remain removed. No main installation was restored. A separate isolated NovaDesk profile was used for the subsequent page checks.

Three-OS preflight [41209081530](https://github.com/risense-ai/respire-novadesk/actions/runs/41209081530), repeated Release/OIDC [41209389261](https://github.com/risense-ai/respire-novadesk/actions/runs/41209389261) and community compatibility [41209322240](https://github.com/risense-ai/respire-novadesk/actions/runs/41209322240) passed for the historical release. Public plugin latest was 0.3.10 at that time. Independent npm installation verified one registry signature and one attestation; NovaDesk's isolated installation matched all 33 packaged files against v0.3.10 blobs.

The installed page rendered the first-use heading, installation links, a status check and the plugin icon/name. No page options, account, Runtime or main-provider configuration were changed. Native desktop rendering was not tested. These static checks did not repeat the earlier live read/store suite and do not prove the new transport works against a running Runtime.

The historical registry correction also verified a migration notice on all 71 legacy core versions. The internal dependency was retained; no package was unpublished, transferred or republished by that correction. Registry warnings do not provide an automatic redirect. Community review and merge remained independent of upstream publication.
