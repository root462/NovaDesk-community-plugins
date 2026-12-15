# Headless CLI Reference

**English** | [简体中文](cli.zh-CN.md)

[← Back to README](../README.md) · [Configuration Guide →](configuration.md)

The `novadesk-multi-usage` CLI provides headless configuration, relay testing, syncing, usage reporting, device identity auditing, log inspection, and read-only diagnostics without requiring the web UI. It shares the same isolated [data directory (`<dataDir>`)](configuration.md#data-directory-datadir), cross-process locks, and strict NovaDesk boundaries as the plugin service and gateway hooks.

## 1. Invocation

Run with Node 22+ or Bun:

```bash
# Directly from a cloned or installed plugin directory
node /path/to/novadesk-multi-usage/bin/cli.mjs <command> [options]
bun /path/to/novadesk-multi-usage/bin/cli.mjs <command> [options]

# Or via the linked binary when available on PATH
novadesk-multi-usage <command> [options]
```

Print built-in help or version information at any time:

```bash
novadesk-multi-usage --help
novadesk-multi-usage <command> --help
novadesk-multi-usage --version
```

## 2. Global options, output contract, and exit codes

### Global options

| Flag | Alias | Type | Description |
| --- | --- | --- | --- |
| `--json` | | boolean | Emit one sanitized JSON document on stdout (`stderr` remains empty on JSON errors). |
| `--data-dir <path>` | | string | Override the plugin `<dataDir>` (mirrors `NOVADESK_MULTI_USAGE_DATA_DIR` / `options.dataDir`). |
| `--novadesk-config-dir <path>` | | string | Override the read-only NovaDesk config directory (mirrors `NOVADESK_CONFIG_DIR`). |
| `--no-color` | | boolean | Disable ANSI styling in terminal output (also honors `NO_COLOR`). |
| `--version` | `-v` | boolean | Print package version (`--json`: `{"ok":true,"version":"..."}`) and exit `0`. |
| `--help` | `-h` | boolean | Show top-level or subcommand help in plain text and exit `0`. |

### Output separation

- **Human mode**: normal output goes to `stdout`; command failures and diagnostics errors go to `stderr`.
- **JSON mode (`--json`)**: writes a single valid JSON object to `stdout` (`{ "ok": false, "code", "message" }` on errors) and leaves `stderr` empty (`--help` always prints human help text).
- All error messages and outputs run through `sanitizeCliOutput()` to redact GitHub PATs, `Authorization` / `X-Multi-Usage-Token` headers, and URL userinfo credentials.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success (`--help`, `--version`, healthy `doctor` run, or clean `devices audit`). |
| `1` | Runtime, filesystem security, network, sync, partial-write, or permission error (including `--require-write` check failure). |
| `2` | Invalid command, option, positional arguments, conflicting flags, unsupported/secret config key, TTY stdin, or token input `> 4096` bytes. |
| `3` | Findings present on `devices audit --fail-on-findings`, or `doctor` reported any `fail` check (or any `warn` check when `--strict` is set). |

## 3. Commands

| Command | Mode | Purpose |
| --- | --- | --- |
| `status` | Read-only | Inspect config summary, logging config, device identity, sync timestamps, and daemon health |
| `sync` | Mutating | Pull local NovaDesk usage, publish snapshots, and/or pull remote devices |
| `test` | Read-only | Verify private repository visibility, branch reachability, and token permissions |
| `summary` | Read-only unless `--local-sync` | Show combined and per-device token usage summaries |
| `config` | Read-only (`get`) / Mutating (`set`, `set-token`, `clear-token`) | Read or update `config.json` and `0600` `credentials.json` |
| `devices` | Read-only | List devices or audit identity splits and overlapping ledgers |
| `logs` | Read-only unless `--clear` | View, filter, tail, or clear structured JSONL logs |
| `doctor` | Read-only | Run storage, permission, lock, logging, and health diagnostics |

### `status` (read-only)

Inspect plugin configuration metadata, effective logging configuration (`logging` object), resolved device identity, identity-split state, sync timestamps, and loopback service health (`/api/health` with a 1000 ms timeout and no redirects). The `service` object reports `running`, `port`, and the plugin `version` served by the health endpoint (legacy `pluginVersion` responses are accepted):

```bash
novadesk-multi-usage status
novadesk-multi-usage status --json
```

Read-only guarantee: does not create missing `<dataDir>` or `state.json` files (`deviceId: null`, `source: "uninitialized"` if neither `usage-computer.json` nor `fallbackDeviceId` exists).

### `sync`

Trigger local ingestion from NovaDesk, remote publishing, and/or remote pulling:

```bash
# Full refresh: ingest local + push (if enabled) + pull remote
novadesk-multi-usage sync

# Common headless cron/systemd pattern: ingest + push + pull only when stale
novadesk-multi-usage sync --if-stale

# Phase-specific modes (mutually exclusive)
novadesk-multi-usage sync --local-only
novadesk-multi-usage sync --push-only [--force]
novadesk-multi-usage sync --pull-only [--if-stale]
```

Notes:
- `--local-only`, `--push-only`, and `--pull-only` are mutually exclusive (combining them exits `2`).
- Invalid combinations (`--local-only` with `--if-stale` or `--force`, `--push-only` with `--if-stale`, `--pull-only` with `--force`) are rejected with exit `2`.
- `--pull-only` performs zero local NovaDesk ingestion. With `--if-stale`, it uses the active relay's own `autoSyncIntervalMin` cooldown and skips remote requests while fresh, in Manual mode (`0`), or when unconfigured. CLI and dashboard pulls sharing a data directory are serialized.

### `test` (read-only)

Verify dedicated private repository metadata, branch reachability, and token permissions without modifying `state.json`:

```bash
# Verify currently saved config + token
novadesk-multi-usage test

# Test candidate values and fail unless the token has push permission
printf '%s\n' "$TOKEN" | novadesk-multi-usage test \
  --repo owner/novadesk-usage-stats \
  --branch main \
  --prefix devices \
  --token-stdin \
  --require-write
```

### `summary`

Render aggregated token usage across local and cached remote devices:

```bash
novadesk-multi-usage summary [today|7d|30d|all] [--device <id|all>] [--breakdown agents|models|providers] [--local-sync]
```

Examples:

```bash
# Read-only cached summary for last 30 days broken down by model
novadesk-multi-usage summary 30d --breakdown models --json

# Pull latest local NovaDesk rows first, then display Today summary
novadesk-multi-usage summary today --local-sync
```

Notes:
- Default range is `7d`; default device filter is `all`.
- JSON output includes `summary.trend.points[].models` entries of `{ name, totalTokens, calls, cost }` keyed by model ID. Today uses local hourly detail. Other ranges use daily snapshots from the selected devices.
- Without `--local-sync`, `summary` is strictly read-only and never creates missing `<dataDir>` or `state.json`.
- With `--local-sync`, if local ingestion fails, the command exits `1` (emitting any available last-good cached summary in the JSON error payload).

### `config`

Inspect and update `<dataDir>/config.json` settings and `0600` `<dataDir>/credentials.json` credentials safely:

```bash
# Read non-sensitive configuration view (never exposes raw GitHub PATs)
novadesk-multi-usage config get
novadesk-multi-usage config get repo

# Update non-sensitive settings (serialized via <dataDir>/.config.lock)
novadesk-multi-usage config set repo owner/novadesk-usage-stats
novadesk-multi-usage config set deviceName "Build Server"
novadesk-multi-usage config set pushEnabled true
novadesk-multi-usage config set autoSyncIntervalMin 15
novadesk-multi-usage config set modelPalette '{"light":["#1e40af","#b45309","#047857","#be185d"],"dark":["#93c5fd","#fcd34d","#6ee7b7","#f9a8d4"]}'

# Store GitHub PAT strictly from piped non-TTY stdin
printf '%s\n' "$GITHUB_PAT" | novadesk-multi-usage config set-token --stdin

# Remove stored credentials.json
novadesk-multi-usage config clear-token
```

Readable keys for `config get <key>`: `port`, `deviceName`, `lang`, `modelPalette`, `repo`, `branch`, `prefix`, `pushEnabled`, `pushIntervalSec`, `autoSyncIntervalMin`, `filterForwarded`, `logLevel`, `effectiveLogLevel`, `logLevelSource`, `logMaxSizeMb`, `logMaxFiles`, `logFilePath`, `deviceId`, `tokenConfigured`, `tokenSource`, `tokenHint`.

`config set` saves the requested key in `<dataDir>/config.json` and preserves other existing overrides. Keys absent from the file continue to inherit NovaDesk plugin options when the NovaDesk service loads the configuration. The standalone CLI resolves its output using the file and built-in defaults.

Writable keys for `config set <key> <value>`:
- **Strings**: `deviceName`, `lang` (`auto|en|zh`), `repo`, `branch`, `prefix`, `logLevel` (`off|error|warn|info|debug`)
- **Booleans** (`true|1|false|0`): `pushEnabled`, `filterForwarded`
- **Integers**: `port` (`1024–65535`), `pushIntervalSec` (`30–86400`), `autoSyncIntervalMin` (`0|3|15|30|60`), `logMaxSizeMb` (`1|2|5|10`), `logMaxFiles` (`1|3|5|10`)
- **JSON**. Set `modelPalette` with a JSON object containing `light` and `dark` arrays of the same length with four or seven `#RRGGBB` colors each. Pass `null` to restore the default palette. Reload the dashboard after setting it.

Passing `githubToken` or unknown keys to `config get`/`config set`, passing a raw token argument to `config set-token`, piping from an interactive TTY, or exceeding 4096 stdin bytes all exit `2`. Setting `logMaxSizeMb` or `logMaxFiles` immediately applies only the new limit and includes retention status in `--json`. Config writes can append a `cli.command` debug entry when enabled and space is available. Appending this entry never rotates or prunes existing logs. Read-only commands write zero log lines.

### `devices`

Inspect local/cached devices and audit potential duplicate device identities:

```bash
# List local and cached remote devices (read-only)
novadesk-multi-usage devices list
novadesk-multi-usage devices list --json

# Audit cached devices (or fetch directly from GitHub relay with --fetch)
novadesk-multi-usage devices audit
novadesk-multi-usage devices audit --fetch --fail-on-findings --json
```

`devices audit` reports:
- `identity_mismatch`: when active NovaDesk identity (`usage-computer.json`) differs from persisted `fallbackDeviceId` or `pushedTargets[<target>].deviceId`.
- `aggregate_day_match`: two devices share canonical daily totals on a calendar day.
- `local_ledger_prefix_match`: local `local-months/<YYYY-MM>.json` `seq`-ordered rows prove an older fallback snapshot is an exact prefix of the local ledger day. The check applies `filterForwarded` before aggregating the single candidate prefix identified by the older snapshot's call count.
- `partial_overlap`: overlapping dates between two devices without an exact match or local-ledger prefix proof.

With `--fetch`, the CLI pins additional remote reads to the commit SHA when the authoritative listing supplies one. Each fetched month is verified against the SHA-256 in its manifest before comparison.

### `doctor` (read-only)

Run offline storage, security, and loopback health diagnostics:

```bash
novadesk-multi-usage doctor
novadesk-multi-usage doctor --strict --json
```

Checks performed:
- `platform_trust` — verifies non-symlinked trusted ancestors and strict isolation outside NovaDesk config directories (warns on Windows where POSIX handle/ancestor guarantees are unavailable; when `fail`, includes structured `reason`/`mode` details, skips `<dataDir>` reads, and exits `3`).
- `legacy_storage` — emitted as `warn` when a trusted fallback `<dataDir>` is active while an unimported legacy `~/.local/share/novadesk-multi-usage` directory exists under an untrusted parent.
- `config_integrity`, `state_integrity` — strict JSON and handle verification.
- `credentials` — verifies `0600` permissions on POSIX and warns if missing (`GITHUB_TOKEN_MISSING`).
- `identity` — verifies `usage-computer.json` safely and detects `fallbackDeviceId` vs NovaDesk ID mismatches.
- `novadesk_gateway` — resolves loopback gateway address (`NOVADESK_ADDR` / `settings.json`).
- `local_ledger` — validates local `local-months/*.json` files.
- `remote_cache` — verifies cached remote device snapshots.
- `service_health` — probes `http://127.0.0.1:<port>/api/health` and reports the served plugin version.
- `locks` — inspects `<dataDir>` for dead-owner locks, stale locks, unreadable locks, or orphaned `.tmp.*` / `.reclaim.*` artifacts.
- `logging` — validates effective log config, `NOVADESK_MULTI_USAGE_LOG_FILE` / `NOVADESK_MULTI_USAGE_LOG_LEVEL` overrides, owner binding, and stuck `<logFile>.lock*` artifacts in the log directory.

### `logs`

Read, tail, or clear structured redacted JSONL plugin logs (disabled by default until `logLevel` or `NOVADESK_MULTI_USAGE_LOG_LEVEL` is set):

```bash
# Show up to 200 recent log lines (formatted text, or raw JSONL with --raw)
novadesk-multi-usage logs
novadesk-multi-usage logs --limit 50 --level info --json
novadesk-multi-usage logs --raw

# Follow new log lines cleanly until interrupted
novadesk-multi-usage logs --follow

# Clear active and rotated archive files (safe even if config.json is unreadable)
novadesk-multi-usage logs --clear
```

Notes:
- `--limit <1-500>` defaults to `200`; `--level` accepts `error`, `warn`, `info`, or `debug` (passing `off` exits `2`).
- `--clear` cannot be combined with `--follow`, `--raw`, `--limit`, or `--level` (exits `2`).
- Read-only `logs` invocations never create missing log directories or emit `cli.command` entries.
- `--follow` seeds its position from the same bounded 500-entry window used by every poll and prints only the requested `--limit` tail of that window, so a narrower `--limit` never replays older history. Events already outside the retained window, or removed by rotation or `--clear`, may not be reported; follow does not claim a stronger guarantee.
- A read that overlaps rotation, replacement, or truncation retries within fixed scan/response budgets. If every bounded attempt remains unstable, `logs --json` reports empty `entries`, `truncated: true`, and `unstable: true`; follow keeps its previous position and waits for the next stable poll instead of replaying history. If the initial seed itself stays unstable, the first stable poll becomes the seed and prints only the requested tail.
- For a [custom log path](configuration.md#environment-variables), an existing active file or numbered archive requires a matching owner marker. If ownership cannot be verified, `logs` reports `LOG_TARGET_OWNER_CONFLICT` and leaves the files intact.

## 4. Common headless workflows

### Initial setup on a headless Linux host

```bash
novadesk-multi-usage config set repo owner/novadesk-usage-stats
novadesk-multi-usage config set deviceName "headless-node-1"
printf '%s\n' "$GITHUB_PAT" | novadesk-multi-usage config set-token --stdin
novadesk-multi-usage test --require-write
novadesk-multi-usage sync
```

### Periodic sync timer / cron

```bash
novadesk-multi-usage sync --if-stale
```

### CI / health monitoring

```bash
novadesk-multi-usage doctor --strict --json
```

### Diagnostic logging

```bash
novadesk-multi-usage config set logLevel debug
novadesk-multi-usage logs --follow
novadesk-multi-usage logs --clear
```

## 5. Security & isolation boundaries

- **Zero writes to NovaDesk config**: Before opening plugin files, the CLI rejects a data directory inside an active or default NovaDesk configuration root, and rejects a NovaDesk root inside reserved plugin storage such as `local-months/` or `remote-cache/`. Both failures report `DATA_DIR_INSIDE_NOVADESK`.
- **No symlinked paths or FIFOs**: ancestor directories and verified reads reject symlinks, hardlinked files (`nlink !== 1`), non-regular files (such as FIFOs via non-blocking opens), and group/world-writable paths on POSIX.
- **No PATs in argv or stdout errors**: secrets are accepted only from non-TTY stdin (`<= 4096` bytes), `NOVADESK_MULTI_USAGE_GITHUB_TOKEN`, or `0600` `credentials.json`, and are redacted across output and errors.
- **Atomic cross-process config updates**: `config set`, `config set-token`, and `config clear-token` share `<dataDir>/.config.lock` with `POST /api/config` and roll back credential changes if writing `config.json` fails.
