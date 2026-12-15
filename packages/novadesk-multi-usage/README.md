# novadesk-multi-usage

**English** | [简体中文](README.zh-CN.md)

Running separate [NovaDesk](https://github.com/yetone/novadesk) setups across a work laptop, home desktop, and headless Linux servers? View every machine's token usage, cache hit rate, and estimated cost in one dashboard — **no config merging, no backup passphrase, and no exposed local ports**.

Works out of the box with zero configuration for local usage across Claude Code, Codex, OpenCode, Antigravity, and Gemini CLI, complete with a headless CLI. Whenever you want to combine machines that do not share NovaDesk's built-in sync, connect a dedicated private GitHub repository in a minute: each device commits only sanitized daily aggregate counters, never prompts, responses, or credentials.

![Multi-Device Usage in NovaDesk showing a 7-day stacked bar chart with sample data](docs/images/overview-light.png)

> [!NOTE]
> NovaDesk's built-in sync (WebDAV / S3 / Azure / GitHub) only combines usage across devices that sync the **same** configuration. If all your devices already share one NovaDesk sync config, you can simply enable NovaDesk's built-in usage sync instead.

## Features

- **Zero-setup local dashboard**: Immediately displays local gateway usage and NovaDesk-discovered sessions (Claude Code, OpenCode, Codex, Antigravity) with hourly **Today** and daily **7d / 30d / All** charts.
- **Aggregates separate configs cleanly**: Each device publishes to its own folder in a private GitHub repo. Scheduled publishing runs independently of dashboard refreshes, and automatic pulls track freshness for each relay. Verified caches remain available offline. See [scheduled sync](docs/configuration.md#scheduled-sync).
- **Headless CLI**: Use `novadesk-multi-usage` from any terminal to configure settings, test relay permissions, sync snapshots, summarize usage, audit device identities, inspect diagnostics, and tail logs.
- **Optional diagnostic logging**: Disabled (`"off"`) by default so zero log directories or files are created until you enable it via Settings or CLI.
- **Privacy-first isolation**: Never reads NovaDesk backup passphrases or credentials, never writes to `~/.config/novadesk`, and stores tokens only in an env var or `0600` credentials file.

Hover over a time point or focus it with the keyboard to see totals and per-model tokens below the chart. The line chart marks that time with a thin guide.

## Installation

`novadesk-multi-usage` is registered in the official [NovaDesk plugin registry](https://github.com/novadesk-community/plugins) and published on npm.

- **NovaDesk Desktop / `novadesk web` (Recommended)**: Open **Plugins → Discover**, search for **Multi-Device Usage** (`novadesk-multi-usage`), and click **Install**.
- **NovaDesk CLI**:

  ```bash
  novadesk plugin add novadesk-multi-usage
  ```

- **GitHub or local checkout (optional)**:

  ```bash
  novadesk plugin add github:haoyuqi/novadesk-multi-usage
  # Or from a local clone:
  novadesk plugin add /path/to/novadesk-multi-usage
  ```

Open **Multi-Device Usage** (**多端用量**) in the NovaDesk sidebar — local usage loads automatically with no extra configuration.

## Multi-Device Aggregation Setup

To aggregate usage across machines running independent NovaDesk configurations:

1. Create a dedicated **Private** GitHub repository (an empty repo works; do not use a public repo or NovaDesk's own config sync repo).
2. Create a GitHub **Fine-grained PAT** scoped strictly to that repository (`Contents: Read and write` for publishing devices, or `Contents: Read-only` for viewer-only machines).
3. Open **Multi-Device Usage → Settings → Sync Repository**, enter the repository and PAT, click **Test connection**, and click **Save and sync**.

For step-by-step GitHub PAT instructions, Settings walkthrough, environment variables, headless `novadesk serve` setup, and troubleshooting, see the **[Configuration Guide](docs/configuration.md)**.

## Headless CLI

Manage headless `novadesk serve` nodes and run terminal workflows with Node 22+ or Bun:

```bash
novadesk-multi-usage status
novadesk-multi-usage config set repo owner/novadesk-usage-stats
printf '%s\n' "$GITHUB_PAT" | novadesk-multi-usage config set-token --stdin
novadesk-multi-usage test --require-write
novadesk-multi-usage sync --if-stale
novadesk-multi-usage doctor --strict
```

Diagnostic logging (`<dataDir>/logs/plugin.jsonl`) is **off** by default and can be toggled in **Settings → General → Logging** or via `novadesk-multi-usage config set logLevel info` and inspected with `novadesk-multi-usage logs`. `logs --follow` reads incrementally without replaying older history, and Settings keeps the dialog open with a reason when log retention is deferred. See the **[Headless CLI Reference](docs/cli.md)** for full commands, flags, exit codes, and `--json` contracts.

Each `config set` command saves only the setting you specify. Other settings can still inherit their values from NovaDesk plugin options.

## Privacy & Data Model

- **Strict NovaDesk boundary**: The service and hooks verify that plugin storage stays separate from NovaDesk’s host and configuration directories. Local credentials live only in `NOVADESK_MULTI_USAGE_GITHUB_TOKEN` or `0600` `<dataDir>/credentials.json`, and the plugin web UI binds strictly to `127.0.0.1`. See the [data directory rules](docs/configuration.md#data-directory-datadir).
- **Read-only gateway hooks**: NovaDesk invokes `hooks.mjs` on every gateway reply; the hook ignores the reply content completely and only schedules a debounced background usage sync.
- **Sanitized relay snapshots**: Only aggregate counters (`calls`, `errors`, `excludedForwarded`, `input`, `output`, `cacheRead`, `cacheWrite`, `cost`) and dimension labels (`model`, `agent`, `provider`) are committed per device — never prompts, responses, headers, keys, or IPs:

```text
devices/
└── <device-id>/
    ├── manifest.json   # device metadata, coverage window, and SHA-256 hash per month
    └── 2026-11.json    # sanitized daily and model/agent/provider aggregate counters
```

- **Token accounting**: Total tokens equal `input + output + cacheRead + cacheWrite`, cache hit rate matches NovaDesk (`cacheRead / (input + cacheRead + cacheWrite)`), and forwarded calls are deduplicated by default. See [Token accounting](docs/configuration.md#token-accounting) for details.

## Documentation

- [Configuration Guide](docs/configuration.md) — GitHub PAT setup, Settings UI, options, env vars, `<dataDir>` layout, and [Troubleshooting](docs/configuration.md#6-troubleshooting)
- [Headless CLI Reference](docs/cli.md) — Subcommands, exit codes, headless workflows, and `logs` usage
- [Code Map](https://github.com/haoyuqi/novadesk-multi-usage/blob/main/docs/code-map.md) — Modules, HTTP API routes, and runtime file paths
- [Code Standards](https://github.com/haoyuqi/novadesk-multi-usage/blob/main/docs/code-standards.md) — Architecture, security boundaries, and testing rules

Run the offline test suite in isolated temp directories:

```bash
HOME=$(mktemp -d) node --test test/*.test.mjs
HOME=$(mktemp -d) bun test test/
```

## License

Bundled vendor logos are trademarks of their respective owners, included for identification only.

MIT License — see [LICENSE](LICENSE).
