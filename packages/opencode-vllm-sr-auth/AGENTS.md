# AGENTS.md

Provider plugin for [novadesk](https://usenovadesk.ai) / OpenCode: signs in to [vLLM-SR](https://app.vllm-sr.ai) (free System Duo: System One decision models plus the System Two chat router) and turns it into provider `vllm-sr`. Protocol reference: <https://app.vllm-sr.ai/docs>.

## The one rule that breaks the plugin

`index.mjs` must export **only** the plugin function (`VllmSrAuthPlugin`). novadesk calls every function exported from the entry module as a plugin. Put helpers in module-local constants, or on `export const _internal` for tests.

## Two systems, one decide switch

- The provider keeps `decide: true` — novadesk's docs: without it, `decides` has no effect and **every** model is used for chat. The per-model `decides: true` flag is what makes a model a hidden classifier; the System Two chat models (`vllm-sr/auto` and `vllm-sr/norn-1`, one pool under two names) omit it and stay visible.
- System One models get a one-token output budget; the System Two models get a real one and `tool_call: true`, and their context window is 1,048,576 tokens (the 131072 cap is System One's per-request input limit, not System Two's).
- `npm: "@ai-sdk/openai-compatible"` serves both: the upstream speaks OpenAI Chat Completions on `/v1/chat/completions` (System Two) and novadesk posts decisions to `{baseURL}/systemone` (System One).

## Model ids: map keys are the upstream ids, prefix included

A model map's key (config hook and models hook) is what novadesk sends to the upstream as the `model` field — verbatim. These upstream ids carry the `vllm-sr/` prefix, so the keys must too (`vllm-sr/auto`, not `auto`); bare keys send bare names and the upstream answers 404. The agent-facing id becomes `vllm-sr/<key>`, so `vllm-sr/auto` shows as `vllm-sr/vllm-sr/auto` in agent model lists — cosmetic, correct on the wire.

## Developing against the real novadesk

- The folder is loaded in place (`novadesk plugin add <path>`); nothing is installed. Every `novadesk` CLI command loads the current folder contents, so edits apply on the next command. In the app, toggle the plugin off/on.
- To test without touching the real novadesk (logins, config), run novadesk in the persistent sandbox — see "Sign-in flow tests" below for the setup.
- Host errors and `console.log` from the plugin appear as `plugin: …` lines; the `page-chat` lines on every command are unrelated noise from another plugin.

## Sign-in flow tests: mock the vLLM-SR API first

Key creation is rate-limited per network address (429 `key_creation_limited`, `Retry-After: 3600`) and the challenge endpoint also has a per-minute cap. **Never run a sign-in flow test against the real `app.vllm-sr.ai`** — it burns the key-creation quota for the hour. Always:

1. Start the mock: `node test/mock.mjs` (127.0.0.1:3497; difficulty 8, so the PoW is instant).
2. Use the persistent sandbox `/tmp/opencode/novadesk-sb`, never a fresh `mktemp -d` per test: a new HOME makes novadesk re-download bun and the plugin-host (76 MB, and it can time out). Set it up once, then reuse:
   ```sh
   export HOME=/tmp/opencode/novadesk-sb XDG_CONFIG_HOME=/tmp/opencode/novadesk-sb/.config XDG_CACHE_HOME=/tmp/opencode/novadesk-sb/.cache NOVADESK_ADDR=127.0.0.1:3499
   mkdir -p /tmp/opencode/novadesk-sb/plug
   cp index.mjs package.json /tmp/opencode/novadesk-sb/plug/
   sed -i 's#const BASE = "https://app.vllm-sr.ai"#const BASE = "http://127.0.0.1:3497"#' /tmp/opencode/novadesk-sb/plug/index.mjs
   node test/mock.mjs &
   novadesk plugin add /tmp/opencode/novadesk-sb/plug </dev/null
   ```
   After edits, refresh the copy (`cp … && novadesk plugin rm … && novadesk plugin add …`) or just re-add: the CLI loads the folder contents on every command. If a novadesk command hangs with no output, a stale plugin-host from a killed run is the usual cause: `pkill -f novadesk-bu[n]` and retry.
3. Exercise the flows (`novadesk plugin login vllm-sr …`, `novadesk quota`, `novadesk plugin --json`), then kill the mock. Leaving the sandbox in place is fine — it is gitignored territory under /tmp and makes the next run instant.

Operational traps learned the hard way:

- **Always wrap novadesk commands in `timeout`** (say `timeout 60`). Commands that wait for interactive input (`novadesk plugin login`, `novadesk models`) sit forever with stdin redirected, and a bun download that cannot reach GitHub does the same — an exit code of 0 with no output means the command never really ran.
- **If the sandbox lost its bun cache** (novadesk wants to re-download bun and hangs on GitHub), copy it back from the real HOME instead: `mkdir -p $XDG_CACHE_HOME/novadesk/bun/1.4.2 && cp ~/.cache/novadesk/bun/1.4.2/novadesk-bun $XDG_CACHE_HOME/novadesk/bun/1.4.2/` (plus `~/.cache/novadesk/bun/install-cache` if present).
- `pkill -f 'test/mock.mjs'` kills the calling shell too (the pattern matches the shell's own command line) — use `pkill -f 'mock[.]mjs'`.

The mock validates the proof of work the same way the real API does (leading zero bits of SHA-256 ≥ difficulty), so a passing run means the logic is right, not just that a call happened. Its usage endpoints return deliberately lopsided numbers (requests nearly spent, tokens barely touched) so a `used` bug shows in `novadesk quota` at once, and its `/v1/chat/completions` and `/v1/systemone` echo the received model id — `novadesk provider test vllm-sr` after any model-map change proves the wire format. Real-API calls are only for one-shot verifications the user asks for.

## Sign-in and identity

- Sign-in state lives in novadesk's `plugin-auth.json`, keyed by provider id `vllm-sr` — not by the plugin path. Moving/renaming the folder is safe, but re-register it: `novadesk plugin rm <old-path> && novadesk plugin add <new-path>`.
- `auth.usage` reads both systems: `/api/keys/self/usage` (System One, `quota.models[]` per model) and `/pt/api/keys/self/usage` (System Two, flat `quota` for the pool behind `vllm-sr/auto` — a different shape and endpoint, the `/pt/` prefix is System Two's, not an old-key thing). Each model has a request budget and a token budget; `used` is the larger share of the two — many small requests fill the request budget first. Format user-facing numbers with `toLocaleString("en-US")` (thousands separators) — keep this convention in any new display string.
- Errors meant to flag a dead sign-in must carry `signIn: "expired"`; a plain 401 from `fetch` also marks the account.

## Display-name and metadata facts (verified against novadesk source)

- A locally-added folder plugin's display name comes from `package.json` `novadesk.name` (one line, ≤80 bytes); without it, it is the folder name. `novadesk.name` only applies to plugins the community `registry.json` does not list — the registry's name wins there. The `novadesk` object also supports `icon` (https URL or data URI, ≤1 MB) and `maxConcurrency`; provider-level extras (`website`, `keys`) go in the `config` hook's provider object, not `package.json`.
- An auth method of `type: "api"` with `keyless: true` skips novadesk's key input box: novadesk runs the method's `authorize` at once (see zen-free in the community plugins). A plain `type: "api"` method always prompts for a key first, even with an `authorize`.
- `keywords` must keep `opencode` + `opencode-plugin` + vendor for npm search to find it; keep `files` in sync (README.md is shown as the plugin's detail page).
