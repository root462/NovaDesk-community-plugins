# `novadesk-token-heatmap` Design Spec

- **Date:** 2026-12-07
- **Repository (plugin):** `d:\Gemini\novadesk的token热力图` → `https://github.com/baihao2006/novadesk-token-heatmap` (public, MIT, topic `novadesk-plugin`)
- **Profile repository (user rollout):** `D:\github\baihao2006` → `https://github.com/baihao2006/baihao2006`
- **Target NovaDesk version:** `yetone/novadesk` v0.1.3605+ (Bun plugin host, Node.js 18+ also supported for standalone CLI)

---

## 1. Intent & Why

NovaDesk (`yetone/novadesk`) already shows an attractive 53-week lavender-blue token usage heatmap inside its local Usage page, pairing local gateway logs (`usage.jsonl`) with local coding agent sessions (Claude Code, Codex, etc.). That data lives strictly on the user's machine.

This project provides a **native, open-source NovaDesk plugin** that turns a user's real NovaDesk usage into dark & light SVG heatmaps, embeds cleanly in GitHub Profile `README.md`, and pushes updates automatically in the background whenever the user works through NovaDesk. On `baihao2006/baihao2006`, it directly replaces the existing Pac-Man commit history heatmap (Row 2) so visitors see real AI token activity seamlessly blended with the existing Bento dashboard.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Reusable native NovaDesk plugin:** Installable by any user via `novadesk plugin add github:baihao2006/novadesk-token-heatmap` (or local folder / npm), tagged `novadesk-plugin` on GitHub with keyword `novadesk-page` so NovaDesk Discover classifies it as a Page plugin rather than a Provider.
- **Exact NovaDesk data & visual parity:** Reuse `novadesk usage --csv all` so local paired sessions, deduplication, and pricing match NovaDesk's built-in Usage heatmap (`in + out + cache_read + cache_write`, excluding `rejected` and `probe`). Match NovaDesk's exact 53-week Monday-top calendar grid, `sessLevels` binning algorithm (proportional when `< 8` active days, quartile otherwise), month label spacing, and sRGB color-mix lavender-blue ramp (`22% / 45% / 70% / 100%`).
- **Dual theme & dual card presets:** Generate both `heatmap-dark.svg` and `heatmap-light.svg` for `<picture media="(prefers-color-scheme: ...)">`. Provide two presets:
  - `novadesk`: authentic NovaDesk native card styling (`#232327` dark / `#ffffff` light).
  - `bento`: matches `baihao2006/baihao2006`'s Linear Bento cards (`880px` width, `rx="12"`, `#0f131a` + `#262c36` border + subtle top sheen in dark; `#ffffff` + `#d8dee4` border in light; header accent bar + divider).
- **Privacy by default:** Main card shows the Token heatmap plus compact summary metadata (total tokens, active days, peak day tokens, last updated timestamp). Dollar cost (`$`), provider names, account emails, and model breakdowns are **never** exposed by default. All summary stats can be toggled off (`showSummary: false`), and optional extra `calls` / `cost` SVGs can be exported via configuration.
- **Zero-bloat, conflict-free GitHub sync:** Push all updated files atomically via the GitHub Git Data API to a **dedicated orphan branch** (default `novadesk-heatmap`, `parents: []`, force-updated ref). This keeps the branch at **1 commit forever**, never pollutes `main`, never inflates the user's GitHub contribution graph, and never collides with `baihao2006`'s hourly `bento.yml` workflow (which force-overwrites `output`).
- **Automatic near-real-time updates:** Event-driven `novadesk.hooks` (`onResponse`) with 2-minute debounce + 15-minute minimum cooldown, startup check, 60-minute fallback timer (captures direct non-gateway local agent sessions), content SHA-256 hash deduplication (no push when SVGs are unchanged), and manual one-click "Sync Now" bypassing cooldown.
- **Rich native in-NovaDesk UI:**
  - Sidebar Page (`novadesk.page` + loopback `127.0.0.1` HTTP service) with live dark/light SVG preview, one-click Sync Now, visual configuration form, copyable `<picture>` Markdown snippet, and recent sync logs.
  - Compact Usage-page panel (`novadesk.panels`, `slot: "usage"`) showing current target repo/branch, today's summary via `novadesk.read("usage:summary")`, copyable Markdown snippet, and pointer to the sidebar page.
- **Zero external runtime dependencies:** Pure standard JavaScript ESM running on both Bun (NovaDesk plugin host) and Node.js 18+ (standalone CLI).
- **Safe secret handling:** PAT stored outside public repos in a local file (`~/.config/novadesk/token-heatmap/secret.json`, mode `0600` on POSIX), never returned in plaintext to the browser UI (masked boolean/prefix only). Zero-config local fallback via `gh auth token`.
- **Clean user rollout:** Update `D:\github\baihao2006\README.md` Row 2 locally first, commit, push; install plugin into local NovaDesk and complete the first real sync.

### Non-Goals
- No interactive JS tabs inside GitHub `README.md` (GitHub strips scripts from Markdown/SVG).
- No hosted SaaS backend or external image proxy server.
- No modification to `D:\github\baihao2006\.github\workflows\bento.yml` (keep existing Pac-Man workflow intact as minimal diff so reverting is trivial).
- No hardcoded Gemini/Claude pixel pets inside the generic plugin (our call — keeps the open-source `bento` preset clean and broadly reusable; noted for user check).
- No publishing to the public npm registry in this iteration (hosted via GitHub repository).

### Anti-Goals
- Never hang or crash NovaDesk's plugin host (bounded port bind, timeouts on child processes and HTTP requests, `onResponse` strictly fire-and-forget / fail-open).
- Never leak account emails, session paths, prompts, cost, or GitHub PATs into generated SVGs, logs, committed files, or sandboxed browser APIs.
- Never spam GitHub commits on every LLM turn or let an auto-pushed branch grow unbounded.
- Never overwrite the user's `main` or `output` branches unless the user explicitly configures those names (and warn in UI/CLI if `branch === "main"` or `"master"`).

---

## 3. Constraints

1. **GitHub Markdown & Camo:** GitHub strips `<script>` from Markdown/SVG and proxies `raw.githubusercontent.com` images via Camo with ~5-minute cache TTL. Precomputed solid sRGB hex fills must be used (no CSS `color-mix()` in SVGs for universal renderer compatibility).
2. **Local-only data:** NovaDesk usage lives on the user's machine (`novadesk usage --csv all` scans ~55,750 paired rows in ~2s locally). Updates must be pushed outbound.
3. **Existing `bento.yml` workflow:** `baihao2006/baihao2006`'s hourly workflow pushes `./dist` to `output` with `force_orphan: true`, wiping any foreign files placed in `output`.
4. **NovaDesk plugin host lifecycle (`yetone/novadesk` v0.1.3605):**
   - `novadesk.page` static assets run in a sandboxed iframe (`sandbox="allow-scripts"`, `connect-src 'none'`). To talk to a local HTTP API, `novadesk.page.service` is used: `page/index.html` awaits `novadesk.ready` and navigates (`location.replace`) to `novadesk.service` (when served through `novadesk web`) or `http://127.0.0.1:<port>/` (desktop window).
   - `novadesk.page.service` responses are also sandboxed (`sandbox allow-scripts; frame-ancestors 'self'`) under `novadesk web`, so the loopback server must send an explicit `Content-Security-Policy` header with `'self'` (which NovaDesk's proxy expands to include full scheme+origin for WebKit compatibility).
   - When NovaDesk runs non-GUI CLI operations (`ServePages(false)`, e.g. `novadesk plugin update`), NovaDesk rewrites `options.port` via `novadesk.page.service.option`. The plugin must honor `options.port` and never block host startup on a busy port.
   - `novadesk.panels` (`slot: "usage"`) stay strictly sandboxed (`connect-src 'none'`), communicating only via `novadesk.options` and `novadesk.read("usage:summary")`.
   - When `main` is present alongside `novadesk.page`, `"novadesk-page"` must be included in `package.json` `keywords` so NovaDesk GitHub discovery classifies it as `page` instead of `provider`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Verdict |
|---|---|---|---|
| **A. `novadesk usage --csv all` + Git Data API orphan branch + zero-dep ESM** | Spawn `novadesk usage --csv all` (fallback to `usage.jsonl`), aggregate 53 weeks in pure JS, render dark/light SVGs with exact sRGB palette, push atomically via Git Data API (`parents: []`, single-commit orphan branch). | ~2s background CPU/IO per sync (mitigated by 2m debounce + 15m cooldown); depends on `novadesk` binary lookup (mitigated by `novadeskBin` option + auto-detect + `usage.jsonl` fallback). Exact 100% parity with NovaDesk's paired local sessions & pricing. | **Selected** (user choice) |
| **B. Direct `usage.jsonl` + custom local session scanners** | Parse `usage.jsonl` plus `~/.claude`, `~/.codex`, etc. directly in JS. | Faster (~200ms), no CLI spawn. Must duplicate and maintain every agent's log format, pairing logic, and pricing table; breaks whenever NovaDesk evolves. | Rejected |
| **C. Local temp `git worktree` / `clone` CLI push** | Maintain a scratch git folder and run `git commit --amend && git push --force`. | Avoids GitHub REST API code, but adds disk overhead, depends on host Git credential helpers/SSH, and is brittle under Windows locks and proxies. | Rejected |

---

## 5. Architecture & Module Design

### Repository Layout (`d:\Gemini\novadesk的token热力图`)
```text
novadesk-token-heatmap/
├── package.json            # NovaDesk manifest (main, hooks, page+service, panels, permissions, bin)
├── LICENSE                 # MIT
├── README.md               # English + Chinese setup & usage docs (with install & Markdown snippet)
├── docs/
│   └── superpowers/
│       └── specs/
│           └── 2026-12-07-novadesk-token-heatmap-design.md
├── src/
│   ├── index.mjs           # Plugin main entry (Bun host): starts loopback server + scheduler + startup sync
│   ├── hooks.mjs           # NovaDesk async gateway hook: onRequest (noop) + onResponse (notify scheduler)
│   ├── cli.mjs             # Standalone CLI: sync | render | status | snippet | set-token
│   ├── config.mjs          # Defaults, validation, config dir detection, secret.json & state.json I/O
│   ├── collector.mjs       # Runs `novadesk usage --csv all` (streaming parser) + `usage.jsonl` fallback
│   ├── aggregator.mjs      # 53-week Monday-top grid, sessLevels binning, summary stats, timezone handling
│   ├── renderer.mjs        # Pure SVG renderer: dark/light, `bento` & `novadesk` presets, zh/en, tokens/calls/cost
│   ├── publisher.mjs       # Auth chain (PAT → GITHUB_TOKEN → `gh auth token`) + GitHub Git Data API orphan push
│   ├── scheduler.mjs       # Singleton coordinator: 2m debounce, 15m cooldown, 60m timer, hash dedup, lock/retry
│   ├── server.mjs          # 127.0.0.1 HTTP server: UI HTML/CSS/JS + JSON API + live SVG preview + CSP
│   └── ui/                 # Assets served by server.mjs (sidebar live page)
│       ├── app.html
│       ├── app.css
│       └── app.js
├── page/                   # Static bootstrap iframe loaded by NovaDesk for `novadesk.page`
│   ├── index.html          # Awaits novadesk.ready, saves theme/lang/options, redirects to service URL
│   ├── boot.js
│   └── icon.svg            # Crisp monochrome heatmap grid sidebar icon
├── panel/                  # Static sandboxed panel for `slot: "usage"` (no network needed)
│   ├── index.html
│   ├── panel.css
│   └── panel.js            # Shows target repo/branch, today's usage:summary, copyable Markdown snippet
└── test/
    ├── aggregator.test.mjs # Monday alignment, sessLevels (<8 & >=8), rejection/probe filtering, cache toggle
    ├── collector.test.mjs  # Quoted CSV fields, escaped commas/newlines, usage.jsonl fallback
    ├── renderer.test.mjs   # SVG XML validity, exact sRGB hex colors, dark/light, bento/novadesk, zh/en, privacy
    ├── publisher.test.mjs  # Orphan commit Git Data API flow, empty repo fallback, auth priority, mock fetch
    └── scheduler.test.mjs  # Debounce, cooldown, force-sync bypass, hash dedup, single-flight lock
```

### Runtime Interaction & Verified `yetone/novadesk` Contracts (`v0.1.3605`)
1. **Manifest (`package.json`) & plugin classification:**
   - `"main": "./src/index.mjs"` exports `export const NovaDeskTokenHeatmapPlugin = async (_input, options) => { ...; return {}; }` (verified against `internal/plugin/testdata/pageservice/index.js`).
   - `"novadesk.hooks": "./src/hooks.mjs"` exports `export async function onRequest(body, ctx)` and `export async function onResponse(reply, ctx)` (verified against `internal/plugin/host.js:1709,1876`).
   - `"novadesk.page"`: `{ title, titles: { zh, "zh-TW", ja }, file: "page/index.html", icon: "page/icon.svg", service: { port: 37419, option: "port" } }`.
   - `"novadesk.panels"`: `[{ slot: "usage", file: "panel/index.html", title: "GitHub Heatmap Sync", titles: { zh: "GitHub 热力图同步" } }]`.
   - `"novadesk.permissions": ["usage:summary"]` (in NovaDesk, `permissions` only gates sandboxed `page`/`panel` bridge reads; Bun host code runs with full host privileges and needs no extra manifest permission strings to spawn `novadesk`/`gh`, read config files, bind `127.0.0.1`, or call `api.github.com`).
   - `"keywords": ["novadesk-plugin", "novadesk-page", "heatmap", "github-profile", "tokens"]` (`"novadesk-page"` ensures Discover classifies it as a Page plugin even with `main` present, per `internal/plugin/github_page_test.go`).
2. **Same-process Bun host & teardown (`host.js`):**
   - `main` and `novadesk.hooks` are both `import()`ed into the **same** `novadesk-bun` host process/JS realm, so they share a singleton coordinator on `globalThis.__novadeskTokenHeatmapRuntime` (lazy-initialized in `hooks.mjs` if a hook fires first).
   - NovaDesk does not require a custom dispose export (it terminates the Bun process on reload/shutdown); `index.mjs` listens for `SIGINT`/`SIGTERM` to close the HTTP server and clear timers, and calls `.unref?.()` on all `setTimeout`/`setInterval` handles so short-lived CLI commands (`ServePages(false)`) never hang on timers.
   - Recursion & child-process guard: whenever `collector.mjs` spawns `novadesk`, it sets `NOVADESK_TOKEN_HEATMAP_CHILD=1` in the child environment. `index.mjs` and `hooks.mjs` immediately no-op if `process.env.NOVADESK_TOKEN_HEATMAP_CHILD === "1"`.
   - Note on `ServePages(false)`: NovaDesk rewrites `options.port` via `novadesk.page.service.option = "port"` to a free ephemeral port during non-GUI CLI operations and terminates the host after listing/updating. Binding honors `options.port`; startup sync waits 5s with `.unref()` so short CLI invocations finish without running a sync. Cross-process file writes (`state.json`, `config.json`) use atomic temp-file + rename so concurrent CLI calls cannot corrupt JSON.
3. **NovaDesk config directory resolution (verified against `internal/appdir/appdir.go`):**
   - Check in order: `process.env.NOVADESK_CONFIG_DIR`, portable `data/` beside the resolved `novadesk` executable (when `usage.jsonl` or `.portable` exists there), `process.env.XDG_CONFIG_HOME ? join(XDG_CONFIG_HOME, "novadesk") : join(os.homedir(), ".config", "novadesk")` — on **all** platforms including Windows (`%USERPROFILE%\.config\novadesk`, verified locally at `C:\Users\l.lawlight\.config\novadesk`).
   - Plugin state directory: `<novadeskConfigDir>/token-heatmap/` holding `config.json`, `secret.json` (mode `0600` on POSIX), `state.json`, and last rendered `heatmap-*.svg`.
4. **Configuration layering & `usage` panel consistency:**
   - Default values `< stateDir/config.json < explicit CLI flags`. Whenever NovaDesk supplies `options` from `plugins.json` with a changed hash (tracked in `state.json`, excluding `port`), non-empty keys from `options` merge into `stateDir/config.json`.
   - `panel/panel.js` (`slot: "usage"`, strictly sandboxed with `connect-src 'none'`) uses `novadesk.read("usage:summary", { period: "today" })` (returns `{ period, since, calls, errors, input, output, cacheRead, ... }`) plus `novadesk.options.get()` / `novadesk.options.set()` to offer a compact **Today's Usage + Quick Target (`repo` / `branch` / `preset`) & Markdown Snippet** card. Changes saved in `panel/` go to `plugins.json` and automatically flow into `stateDir/config.json` on load. If `novadesk.options` has no `repo` yet (e.g., user configured solely in the sidebar page's `config.json`), the panel clearly displays a note prompting either quick entry or opening the sidebar「Token 热力图」tab (no broken empty URL snippet, no host-reload loop on every sidebar edit).
5. **Sandboxed `page/` bootstrap, `novadesk web` proxy & opaque-origin CSRF (verified against `internal/gui/pageservice.go` & `pagebridge.js`):**
   - `page/index.html` loads `_novadesk/bridge.js`, awaits `novadesk.ready` (`novadesk.theme` has `{ dark, lang, tokens, wall }`; `novadesk.service` is the relative proxy path under `novadesk web` or `""` in the desktop window). It **never** calls `localStorage`/`sessionStorage` (forbidden under `sandbox="allow-scripts"`). Instead it passes `?dark=1&lang=zh` via URL query string and calls `location.replace(base + query)`.
   - `novadesk web`'s reverse proxy strips `/_novadesk/plugin/<tok>/_novadesk/service/` before forwarding to `127.0.0.1:<port>` and forwards `Origin: null`. Therefore **all asset and API links in `app.html`/`app.js` MUST be relative** (`./app.css`, `./app.js`, `./api/config`, `./api/sync`, `./api/preview/dark.svg`).
   - `server.mjs` sends `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'` (NovaDesk's `serviceSelf()` rewrites `'self'` to include the full proxy scheme+origin for WebKit compatibility), omits `Access-Control-Allow-Origin` on `GET /` (so third-party tabs cannot read the HTML), validates `Host` is `127.0.0.1:<port>` or `localhost:<port>` (DNS-rebinding defense), and validates `Origin` is absent, `"null"`, or loopback.
   - To avoid CORS preflight `OPTIONS` rejections from opaque `Origin: null` frames, `app.js` sends JSON `POST` bodies with **`Content-Type: text/plain;charset=UTF-8`** (CORS simple request) containing a per-process random `_csrf` field injected into `app.html` (via `<meta name="hm-csrf" content="...">`). `server.mjs` verifies `_csrf` in constant time (`crypto.timingSafeEqual`) on every mutating `POST` route and also handles `OPTIONS` gracefully.
   - Secrets (`token` PAT) live exclusively in `<novadeskConfigDir>/token-heatmap/secret.json`, written only via `POST ./api/token` or CLI `set-token`, never returned raw in any `GET` response (only `{ configured, source: "secret" | "env" | "gh" | "none", hint }`).
   - Port busy behavior: NovaDesk provides no runtime callback to report a changed port back to `page/boot.js`, so `server.mjs` tries `options.port` (default `37419`) up to 5 times over 1s (covering fast host restarts), and if still held by an unrelated process, binds port `0` (so host startup never blocks; background hook sync still works normally) and logs the collision clearly. Users can override `port` in plugin options if another app occupies `37419`.

### Exact Configuration Schema (Defaults)
```json
{
  "enabled": true,
  "repo": "",
  "branch": "novadesk-heatmap",
  "dir": "",
  "preset": "bento",
  "lang": "zh",
  "title": "",
  "subtitle": "",
  "metrics": ["tokens"],
  "includeCache": true,
  "showSummary": true,
  "showUpdated": true,
  "showLegend": true,
  "weeks": 53,
  "debounceSeconds": 120,
  "minIntervalMinutes": 15,
  "fallbackIntervalMinutes": 60,
  "syncOnStart": true,
  "novadeskBin": "",
  "timezone": "local",
  "port": 37419,
  "forceOrphan": true,
  "allowForceProtectedBranch": false,
  "allowFallbackPublish": false,
  "writeBranchReadme": true
}
```
- **For `baihao2006` local rollout:** `repo: "baihao2006/baihao2006"`, `branch: "novadesk-heatmap"`, `preset: "bento"`, `lang: "zh"`, `metrics: ["tokens"]`, `includeCache: true`, `showSummary: true`, `showUpdated: true`, auth via `gh auth token` (zero manual PAT needed).
- Note on `novadesk.plugin` option `port`: honors `options.port` directly so `ServePages(false)` port relocation works cleanly. If `port` is already occupied on startup, retry briefly (up to 3 times / 600ms), then fall back to an ephemeral port (`0`) and log a warning rather than blocking host startup forever.

### Data Collection (`collector.mjs`) & Aggregation (`aggregator.mjs`)
- **Primary path:** Spawn `novadesk usage --csv all` with `NOVADESK_TOKEN_HEATMAP_CHILD=1` (locate binary from `config.novadeskBin`, then `process.env.PATH` / `novadesk` / `novadesk.com` / `novadesk.exe`, with 30s timeout and streaming RFC-4180 CSV parser to handle 50k–500k+ rows in low memory; skips any blank lines before the header row starting with `time,`).
- **Verified CSV columns & formats:**
  - `time`: RFC3339 string with offset (e.g. `2026-12-07T02:03:38+08:00`)
  - `input_tokens`, `output_tokens`, `cache_write_tokens`, `cache_read_tokens`: decimal integers (empty → `0`)
  - `cost_usd`: plain decimal float string (e.g. `0.375012`, strip optional `$` defensively, empty → `0`)
  - `provider`: string (empty when rejected before routing)
  - `status`: decimal integer (`0` for paired local log rows, HTTP status for gateway rows)
  - `source`: `""` (gateway), `"log"` (paired local agent session), `"probe"`, `"search"`
  - `rejected`: `"false"` / `"true"`
  - Each non-skipped row counts as `1` call (`calls += 1`).
- **Filtering (verified against `internal/usage/usage.go:416` & `heatmap.go`):**
  - Skip rows where `IsRejected` (`rejected` is `"true"`/`"1"`/`true`, OR `provider === ""` and `status >= 400`) or `IsProbe` (`source === "probe"`).
  - Compute tokens: `includeCache ? in + out + cache_read + cache_write : in + out`.
  - Bucket `time` into local calendar date `YYYY-MM-DD` (system timezone or configured IANA timezone via `Intl.DateTimeFormat('en-CA', { timeZone })`).
- **Fallback path (`usage.jsonl`) & publish safety gate:**
  - If `novadesk` executable is unavailable or exits non-zero, stream-read `<novadeskConfigDir>/usage.jsonl` (fields: `t` RFC3339 string, `provider` string, `in`/`out`/`cache_read`/`cache_write` integers, `source` string, `status` integer, optional `rejected` boolean, no cost field → `cost = 0`), applying the same `IsRejected` / `IsProbe` filter and marking `sourceMode: "jsonl-fallback"`.
  - **Degraded publish gate:** Because `usage.jsonl` lacks paired local agent sessions and USD cost, **automatic background syncs MUST abort (not publish)** on `jsonl-fallback` whenever `allowFallbackPublish` is `false` (default), logging a warning so a transient `novadesk` CLI timeout never overwrites a complete published heatmap with incomplete gateway-only data. Local preview (`GET ./api/preview/*`, CLI `render`) still works, and users can explicitly opt in with `allowFallbackPublish: true` or CLI `--allow-fallback`.
- **53-week range:** `since = today - ((today.getDay() + 6) % 7) - 7 * (weeks - 1)` (Monday first, `today` is the last cell).
- **Level binning (`sessLevels`, verified verbatim against `plugins/usage/page.js:5556`):**
  - `nz = values.filter(v => v > 0).sort((a, b) => a - b)`
  - If `nz.length === 0`: return `0` for every cell.
  - If `nz.length < 8`: `most = nz[nz.length - 1]`; return `v <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(4 * v / most - 1e-9)))`.
  - Else: `q(p) = nz[Math.min(nz.length - 1, Math.floor(p * nz.length))]`; `[a, b, c, top] = [q(0.25), q(0.5), q(0.75), nz[nz.length - 1]]` (`top` is the exact maximum non-zero value); return `v <= 0 ? 0 : v >= top ? 4 : v <= a ? 1 : v <= b ? 2 : v <= c ? 3 : 4`.
- **Summary stats:** `totalTokens`, `totalCalls`, `totalCost` (computed internally, **only** rendered if `metric === "cost"`), `activeDays`, `peakDayValue`, `peakDayDate`, `currentStreak`, `longestStreak`.

### SVG Rendering (`renderer.mjs`)
- **Canvas dimensions:** `width="880"`, crisp `viewBox="0 0 880 H"` (exact match to `baihao2006`'s `row1` / `row2` / `row3` Bento cards!).
  - 53 columns inside inner width (`~804px` after left weekday label rail `~32px` and `22px` horizontal padding): `cellSize = 12.2`, `gap = 2.9` → `53 * 12.2 + 52 * 2.9 = 797.4px`, `rx="2.6"`. Crisp, spacious, zero crowding!
  - Exact height: `bento` `~202px`, `novadesk` `~194px`.
- **Precomputed sRGB color palettes (`mix(accent, p, empty)` at `0 / 0.22 / 0.45 / 0.70 / 1.00`):**
  - `novadesk` dark: bg `#232327`, border `#333339`, empty `#2d2d33`, accent `#a5b4fc`, levels `["#2d2d33", "#474b5f", "#636a8e", "#818cc0", "#a5b4fc"]`, text `#ededf1`, muted `#9c9ca6`.
  - `novadesk` light: bg `#ffffff`, border `#e3e3e8`, empty `#ebebf0`, accent `#4f46e5`, levels `["#ebebf0", "#c9c7ee", "#a4a0eb", "#7e77e8", "#4f46e5"]`, text `#1c1c21`, muted `#85858d`.
  - `bento` dark: bg `#0f131a`, border `#262c36`, top sheen `#ffffff` @ `0.05`, divider `#21262d`, empty `#1b212c`, accent `#a5b4fc`, levels `["#1b212c", "#39415a", "#59638a", "#7c88bd", "#a5b4fc"]`, text `#f0f6fc`, muted `#8b949e`, faint `#656d76`.
  - `bento` light: bg `#ffffff`, border `#d8dee4`, divider `#eaeef2`, empty `#ebedf0`, accent `#4f46e5`, levels `["#ebedf0", "#c9c8ee", "#a4a2eb", "#7e78e8", "#4f46e5"]`, text `#111827`, muted `#57606a`, faint `#8c959f`.
- **Labels & layout:**
  - `bento` header: left `3×14 rx="1.5"` accent pill (`#a5b4fc` / `#4f46e5`), bold title (`Token 用量热力图` / `Token Usage Heatmap`), faint mono tag (`53W`), right-aligned compact summary pills when `showSummary: true` (e.g. `12.4B Tokens · 48 活跃天 · 峰值 892M/天`), followed by horizontal divider line (`y=46`).
  - `novadesk` header: left bold title (`用量热力图` / `Usage Heatmap`) + muted subtitle (`最近 53 周的每日用量` / `Daily usage over the last 53 weeks`), right-aligned compact summary pills when `showSummary: true` or static metric badge (`Token`).
  - Grid: Monday-on-top rows; weekday labels on rows 0, 2, 4, 6 (`周一 / 周三 / 周五 / 周日` in `zh`, `Mon / Wed / Fri / Sun` in `en`); month labels spaced with NovaDesk's exact rule (`wd === 0`, `w - prev.w >= 3`, skip first week if `day > 14`, skip last week).
  - Footer: left muted subtle signature + updated timestamp when `showUpdated: true` (e.g. `Powered by NovaDesk · 更新于 2026-12-07 01:55 UTC+8`); right `少 □□□□□ 多` (`Less □□□□□ More`) legend.
  - Native `<title>` tooltips on each day cell when viewed standalone (contains date + metric value, **never** cost when rendering token heatmap, and omitted/bucket-only when `showSummary: false` to honor strict privacy mode!).
- **Compact token number formatting:** `1.2K`, `34.5M`, `12.4B` (rounded cleanly with tabular mono font).
- **Hash stability for deduplication:** Compute `dataHash` from **aggregated grid data + layout/style config** (excluding the `updatedAt` wall-clock timestamp!) so if no new tokens were spent since the last sync, `updatedAt` alone will **not** trigger a useless push!

### GitHub Publishing (`publisher.mjs`)
- **Auth resolution order:**
  1. Saved PAT in `secret.json`
  2. `process.env.GITHUB_TOKEN` (or `process.env.GH_TOKEN`)
  3. `gh auth token` subprocess (5s timeout, cached in memory for 10 min, refreshed on 401)
- **Protected branch guardrail:** Hard-block `forceOrphan: true` whenever `branch` is `"main"`, `"master"`, or `"output"` (return explicit error refusing to wipe a default/workflow branch) unless `allowForceProtectedBranch: true` is explicitly set.
- **Uploaded files** (under optional normalized `dir` prefix on `branch`, stripping leading/trailing slashes):
  - Known plugin-owned SVG names: `heatmap-dark.svg`, `heatmap-light.svg`, `heatmap-calls-dark.svg`, `heatmap-calls-light.svg`, `heatmap-cost-dark.svg`, `heatmap-cost-light.svg`.
  - For default `metrics: ["tokens"]`: write `{prefix}heatmap-dark.svg`, `{prefix}heatmap-light.svg`.
  - When `"calls"` or `"cost"` is enabled: also write the corresponding `{prefix}heatmap-{metric}-{theme}.svg`.
  - When `writeBranchReadme: true`: write `{prefix}README.md` (i.e. inside `{dir}/README.md` when `dir` is non-empty, **never** overwriting a repo root `README.md` when `dir` is set; automatically skipped if `forceOrphan: false` and `dir` is empty so a shared branch's existing root `README.md` is never clobbered).
- **Atomic commit flow (Git Data API):**
  - **Orphan mode (`forceOrphan: true`, default — dedicated data branch like `novadesk-heatmap`):**
    1. `POST /repos/{owner}/{repo}/git/blobs` for each file (UTF-8 encoding).
    2. `POST /repos/{owner}/{repo}/git/trees` with `{ tree: [...] }` (no `base_tree` → clean orphan tree, stale files automatically pruned).
    3. `POST /repos/{owner}/{repo}/git/commits` with `{ message: "chore: update novadesk usage heatmap", tree: treeSha, parents: [] }`.
    4. `PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}` with `{ sha: commitSha, force: true }`. If `404`/`422` (branch does not exist yet), `POST /repos/{owner}/{repo}/git/refs` with `{ ref: "refs/heads/{branch}", sha: commitSha }`.
  - **Preserve/shared-branch mode (`forceOrphan: false`):**
    1. Read `GET /repos/{owner}/{repo}/git/ref/heads/{branch}` → `headSha`, then `GET /repos/{owner}/{repo}/git/commits/{headSha}` → `headTreeSha` (if branch does not exist yet, create cleanly with no `base_tree` and `parents: []`).
    2. Fetch existing entries under `dir` (via `GET /repos/{owner}/{repo}/git/trees/{headTreeSha}?recursive=1` if needed) to emit `{ path, mode: "100644", type: "blob", sha: null }` ONLY for stale **known plugin-owned** `heatmap-*.svg` paths inside `{prefix}` that were removed from `metrics`.
    3. `POST /repos/{owner}/{repo}/git/trees` with `{ base_tree: headTreeSha, tree: [...upserts, ...stalePluginDeletes] }` so every unrelated file on the branch stays intact.
    4. `POST /repos/{owner}/{repo}/git/commits` with `parents: [headSha]` and non-force `PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}` (`force: false`).
  - **Empty repository bootstrap:** If GitHub returns `409` (`Git Repository is empty`), create the branch with `PUT /repos/{owner}/{repo}/contents/{firstFile}` first, then retry the commit flow.
- **Network timeout:** 20s per GitHub request via `AbortSignal.timeout(20000)`. Errors are recorded in `state.json`'s rolling log (last 30 entries) with sanitized messages (tokens redacted).

### Scheduler & Hooks (`scheduler.mjs`, `hooks.mjs`)
- `onRequest(_body, _ctx)` returns `undefined` immediately (zero latency impact on gateway routing).
- `onResponse(_reply, _ctx)` calls `scheduler.notifyActivity()` synchronously (never awaits network or subprocess!) and returns immediately.
- `scheduler.notifyActivity()`:
  - If `!config.enabled || !config.repo`, no-op.
  - Resets debounce timer (`debounceSeconds`, default 120s).
  - When debounce fires, checks `elapsed = Date.now() - lastSyncAttemptMs`: if `< minIntervalMinutes * 60_000`, schedules at the remaining cooldown boundary instead of dropping the update!
- Single-flight mutex: if a sync is already running, mark `pendingAfterCurrent = true` rather than running overlapping spawns/pushes.
- Startup check: if `syncOnStart: true`, trigger a non-blocking check 5 seconds after host load (avoids competing with NovaDesk boot).
- Fallback interval: `setInterval(..., fallbackIntervalMinutes * 60_000)` with `.unref?.()` so CLI/test processes can exit cleanly.
- Manual `sync({ force: true })`: bypasses debounce, cooldown, AND hash dedup if `forceUpload: true` (default for "立即同步" button so users can re-push after changing settings or testing connection).

### Rollout to `D:\github\baihao2006\README.md`
Replace lines 19–25 (`row2-arcade-dark.svg` / `row2-arcade-light.svg`):
```html
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/baihao2006/baihao2006/novadesk-heatmap/heatmap-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/baihao2006/baihao2006/novadesk-heatmap/heatmap-light.svg">
    <img alt="NovaDesk token usage heatmap" src="https://raw.githubusercontent.com/baihao2006/baihao2006/novadesk-heatmap/heatmap-dark.svg" width="98%">
  </picture>
</p>
```
1. First run plugin sync so `novadesk-heatmap` branch exists with real SVGs (preventing a broken image window on the live profile!).
2. Edit `D:\github\baihao2006\README.md` locally, verify diff, `git commit`, `git push`.
3. Leave `bento.yml` untouched.

### Verification Plan
1. Unit tests (`node --test` / `bun test`) covering aggregator, CSV/JSONL collector, SVG renderer (exact colors, escaping, privacy), GitHub publisher (mocked HTTP, orphan ref creation & update, empty repo), and scheduler (debounce, cooldown, hash dedup, single-flight).
2. Real local smoke render against `baihao2006`'s live NovaDesk data (`55,750+` rows) + visual inspection of both `heatmap-dark.svg` and `heatmap-light.svg` (rendered/verified via browser screenshot or direct check).
3. Push `novadesk-token-heatmap` repo to `github.com/baihao2006/novadesk-token-heatmap` (public, MIT, topic `novadesk-plugin`).
4. Install into local NovaDesk (`novadesk plugin add github:baihao2006/novadesk-token-heatmap` — or verify plugin load via `novadesk plugin list` without errors!) and configure `repo: "baihao2006/baihao2006"`.
5. Run live sync → verify `novadesk-heatmap` branch on `baihao2006/baihao2006` contains `heatmap-dark.svg`, `heatmap-light.svg`, `README.md` in a single orphan commit, and raw URLs return HTTP 200 with valid SVG.
6. Update `D:\github\baihao2006\README.md`, commit, and push.

---

## 6. Builder Decisions (Marked as Our Call)
The following minor implementation choices were settled with sensible defaults and can be overridden before implementation:
1. **No pixel pets in generic `bento` preset:** Kept clean and reusable for all NovaDesk users (unlike the hardcoded Gemini/Claude pixel pets in `wrap_pacman.py`).
2. **Data-only hash deduplication:** `updatedAt` timestamp is excluded from the dedup hash so idle periods never cause redundant force-pushes.
3. **Config persistence layering:** UI edits save to `~/.config/novadesk/token-heatmap/config.json` (immediate effect without reloading NovaDesk's host); `novadesk plugin options` changes are also detected via signature hash and merged in.
4. **Loopback CSRF protection (opaque-origin safe):** Per-process random `_csrf` token embedded via `<meta>` in `server.mjs`'s served `app.html` and sent inside `Content-Type: text/plain;charset=UTF-8` JSON `POST` bodies (avoiding CORS preflight under `sandbox="allow-scripts"` `Origin: null`), plus `Host` / `Origin` checks.
5. **Default branch `README.md`:** Writes a short explanatory `{dir}/README.md` on the orphan `novadesk-heatmap` branch (toggleable via `writeBranchReadme`; automatically skipped on shared non-orphan root so an existing repo `README.md` is never clobbered).
6. **Tooltip privacy in minimal mode:** When `showSummary: false`, per-cell `<title>` tooltips omit exact token counts and show date/level only.
7. **Default loopback port:** `37419` (configurable via `port` option; retries briefly across fast restarts, then binds ephemeral port `0` if held by another app so NovaDesk startup never blocks).
8. **Plugin language fallback:** UI strings and card labels support `zh` and `en` (default `zh` for `baihao2006`).
9. **Protected branch hard-block:** `forceOrphan: true` refuses to wipe `main`, `master`, or `output` unless `allowForceProtectedBranch: true` is explicitly set; `forceOrphan: false` uses `base_tree` and only prunes known stale `heatmap-*.svg` files inside `dir`.
10. **Degraded fallback publish gate:** If `novadesk usage --csv all` fails transiently and falls back to `usage.jsonl` (missing local paired sessions & cost), automatic background sync aborts instead of overwriting the live published heatmap unless `allowFallbackPublish: true` (or CLI `--allow-fallback`) is set. Local preview still works.
