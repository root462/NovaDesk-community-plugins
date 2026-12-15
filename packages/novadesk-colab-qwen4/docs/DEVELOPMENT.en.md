# Developer & Handoff Guide (`novadesk-colab-qwen4`)

[中文](DEVELOPMENT.md) | [English](DEVELOPMENT.en.md)

> [!WARNING]
> **Work-In-Progress (WIP)**
>
> This repository is currently a **Work-In-Progress (WIP)**. **ONLY Google OAuth PKCE account sign-in (and Colab CU balance querying) has been tested on a live server.** All other features — including **Colab G4 provisioning, `boot_qwen4.py` CUDA 13.4 / Infernix compilation & inference, Google Drive caching, SSH `--proxy-mode` tunneling, stream-aware idle auto-shutdown, multi-account concurrency, and SGLang fallback** — are **completely untested in live runs**. This document captures verified upstream internals and the handoff checklist for completing live validation.

---

## 1. Repository Layout

| File | Responsibility |
| --- | --- |
| `package.json` | NovaDesk / OpenCode v1 plugin manifest (`main`, `exports["."]`, `exports["./server"]`, `novadesk.options`, `novadesk.maxConcurrency`, `novadesk.maxAccounts`), zero npm dependencies |
| `index.ts` | Sole `export default { id: "colab-qwen4", server }` entrypoint; wires `config`, `auth.methods`, `auth.refresh`, `auth.loader`, `auth.usage`, singular `auth.action`, `auth.options`, `auth.same`, request body sanitization, and leak-proof `ReadableStream` wrapping |
| `types.ts` | Exact NovaDesk `0.1.5910` OpenCode v1 hook interfaces, Colab API endpoint constants, `HttpStatusError`, `SignInExpiredError` |
| `config.ts` | `resolveConfig()` (14+ options with `~` expansion and `colab` binary auto-discovery), `AsyncSemaphore`, `proxyFetch()`, XSSI stripper, shell quoting |
| `accounts.ts` | Deterministic `xdgSlug` / `sessionName` (`qwen4-<hash8>`), atomic persistent `ports.json` (`18081+`), per-account isolated dirs (`config/`, `data/`, `home/` with `.config/colab-cli` symlink, `0600` `adc.json`, `sessions.json`, `runtime-state.json`), `buildColabEnv()` |
| `oauth.ts` | Dynamic `resolveColabOAuthClient()` (zero hardcoded secrets), RFC 7636 `S256` PKCE + `state` `createAuthorizeSession()`, `extractAuthCode()`, native `fetch` token exchange/refresh, native Colab REST `fetchCcuInfo()` & `fetchAssignments()` |
| `colab.ts` | Dual semaphores (`colabControlSemaphore(2)` & `colabBootExecSemaphore(2)`), `colabNewG4` (no `--high-mem`), `colabUploadBootScript` (with SSH stdin fallback), `colabDriveMount` (with SSH `/content/drive/MyDrive` check), `colabSshExec` & `spawnLocalTunnel` (`ProxyCommand`, `ControlMaster=no`, no `--rm`, `--force` retry on HTTP 429, local session-entry guard), `BOOT_EVENT:` parser |
| `runtime.ts` | `RuntimeManager`: per-account singleton `bootPromise`, `slotLock`-serialized `reserveSlot()` (`maxActiveG4` + LRU `auto_evict_idle`), `ensureReady` <-> `startWarmup` <-> `releaseAccount` serialization, `hasRemoteVm` tracking, stream-aware idle timer, 30s watchdog, Bun host recycle recovery |
| `boot_qwen4.py` | Remote Colab G4 bootstrapper (stdlib-only top-level imports, Python 3.10+): hardware diagnostics, CUDA `>= 13.4` install + `libcudart.so.13*` Drive caching, Infernix `main` build + Issue #100 guard, `infernix-serve --help` flag verification, 41.44 GiB HF/Drive weight sync, detached launch + `/health` wait, automatic SGLang fallback |

---

## 2. Verified NovaDesk `0.1.5910` Plugin Host Internals

Verified against `yetone/novadesk` (`main`) `internal/plugin/host.js`, `internal/plugin/host.go`, `internal/plugin/providers.go`, `internal/provider/plugin_*.go`, and live Bun `1.4.5` host:

1. **Export rule (`host.js:servers`)**: Export **ONLY** `export default { id, server }`. Otherwise `host.js` treats *every* exported function in the entry file as a separate plugin factory.
2. **Card actions (`host.js:actionsOf`, `internal/provider/plugin_action.go`)**:
   - Hook name on `auth` is **SINGULAR `auth.action`** (NOT `auth.actions`); buttons are returned in `auth.usage(...).actions` only when `input.novadesk?.cardActions === true`.
   - Limits: max **4** actions, `id` matches `/^[a-z0-9_-]{1,40}$/`, `label` <= 40 chars, `confirm` <= 300 chars, `message` <= 300 chars.
   - **Hard 2-minute timeout**: `RunPluginAction` times out after `2 * time.Minute` and immediately triggers `RefreshUsage` (30s). Therefore `init-drive-cache` MUST return immediately and run asynchronously in the background.
3. **Options split (`internal/cli/plugin_options_cli_test.go`, `host.js:optionsOf`)**:
   - `auth.options` are **boolean-only** UI toggles stored in `settings.json` (`pluginOptions`) and hot-read via `input.novadesk?.option(provider, key)`.
   - Numeric/string configuration lives in `plugins.json` (`options`, templated by `package.json -> novadesk.options`) and is passed as the 2nd argument to `server(input, rawOptions)`.
4. **Refresh & keep-alive (`host.js:renewLocked`, `internal/provider/plugin_keepalive.go`)**:
   - Throwing `SignInExpiredError` (`signIn: "expired"`) marks the account lapsed and halts retries until re-login.
   - Non-auth HTTP 401 from local Infernix MUST include `X-NovaDesk-Sign-In: kept` so NovaDesk does not mark Google OAuth expired.
5. **Timeouts & host process tree (`internal/plugin/host.go`)**:
   - `plugin.Fetch` allows `bodyIdleWait = 30 minutes` on BOTH response headers and inter-chunk gaps.
   - `auth.usage` timeout: **20s** (never spawn Python inside `usage`).
   - `host.js` runs in an isolated process tree (`output.StartTree`); all child SSH tunnels terminate when the host recycles, and `runtime-state.json` enables clean reattachment or idle stop on the new host.

---

## 3. Verified `google-colab-cli` Details

1. **Dynamic OAuth client resolution (`oauth.ts:resolveColabOAuthClient`)**:
   - Precedence: (1) `oauthClientId`/`oauthClientSecret` or env -> (2) `~/.colab-cli-oauth-config.json` -> (3) bundled `colab_cli/oauth_config.json` from the installed `google-colab-cli` package.
   - Google enforces **RFC 7636 `S256` PKCE** on `https://sdk.cloud.google.com/applicationdefaultauthcode.html` (otherwise `Error 400: redirect_uri_mismatch`).
2. **Headless multi-account isolation (`--auth adc`)**:
   - Uses `--auth adc` + `GOOGLE_APPLICATION_CREDENTIALS=<acct>/adc.json` + `HOME=<acct>/home` (symlinked `.config/colab-cli`) + `--config <acct>/sessions.json` + explicit `-i <sshKeyPath>`.
3. **Critical CLI caveats**:
   - **NEVER pass `--high-mem` with `--gpu G4`**; **NEVER pass `--rm` on `ssh --proxy-mode`**.
   - Guard `--proxy-mode` with `hasLocalSessionEntry()` so it never auto-creates an unwanted CPU runtime.
   - Verify `colab drivemount` via SSH `test -d /content/drive/MyDrive` (workaround for PR #343 exit-0 bug).

---

## 4. Local Sanity Verification

```bash
python3 -B -m py_compile boot_qwen4.py
python3 boot_qwen4.py --help
bun -e "import p from './index.ts'; console.log('OK', p.id, typeof p.server)"
```

---

## 5. Live G4 Acceptance & Benchmark Checklist (Pending)

Once a paid Colab account with `currentBalance > 0` and `"G4"` in `eligibleGpus` is signed in:

1. **Cold & Warm Start Validation**: Trigger `init-drive-cache` or first chat request; record cold start vs warm start times; confirm `nvidia-smi` shows 96GB RTX PRO 6000 with zero CPU offload.
2. **Inference & Quality Benchmarks** (`POST http://127.0.0.1:3425/v1/chat/completions`, `colab-qwen4/qwen4-35b-a3b`): strict JSON, Python coding/tool calls, Chinese `reasoning_effort: "high"` (TTFT & tok/s), and multimodal `image_url` vision.
3. **Multi-Account Isolation & Concurrency**: Sign in >= 2 paid accounts; verify `ports.json` isolation, `bootPromise` deduplication, and `maxActiveG4` eviction.
4. **Stream-Aware Idle Auto-Shutdown & Card Actions**: Verify `activeStreams` returns to `0` on EOF/disconnect, `idleTimeoutSec` stops the VM, and `release-g4` stops it immediately.
