<div align="center">

# novadesk-checkin-relay-probe

<p>
  <a href="README.md">简体中文</a> · <a href="README.en.md"><b>English</b></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Status-On--Demand%20%7C%20%E6%8C%89%E9%9C%80%E7%BB%B4%E6%8A%A4-d29922?style=flat-square" alt="Status: On-Demand" />
  <img src="https://img.shields.io/badge/Version-v1.2.2-1f6feb?style=flat-square" alt="Version v1.2.2" />
  <img src="https://img.shields.io/badge/NovaDesk-2.4.0%2B-339933?style=flat-square" alt="NovaDesk 2.4.0+" />
  <img src="https://img.shields.io/badge/License-MIT-6e7681?style=flat-square" alt="License MIT" />
</p>

<p><b>Check-in &amp; Relay Probe — Unified NovaDesk Page Plugin</b><br/>
A dual-tab NovaDesk page plugin combining multi-vendor daily check-in and relay behavioral fingerprint probing in a single npm-maintained package.</p>

</div>

> [!NOTE]
> **Maintenance Status: On-Demand** — Feature-complete and maintained on demand (bug fixes and community PRs). For flagship projects, visit [Fish-under-sea](https://github.com/Fish-under-sea).

---

## ✨ Dual-Tab Overview

Published as `@fish-under-sea/novadesk-checkin-relay-probe`, this package merges the built-in **Check-in** and **Relay Probe** pages under a lightweight tab shell and bridge relay while keeping both pages' original scripts, icons, and styles intact:

| Tab | Capabilities | Host Permissions / Calls |
| :--- | :--- | :--- |
| **Check-in** | Shows per-provider accounts, today's earned points, and streaks; per-provider/account toggles, manual check-in trigger, and pre-installed plugin branding toggle | Reads `checkin:state`; calls `checkin:set-provider`, `checkin:set-account`, `checkin:run`, `checkin:refresh`, `brand:status`, `brand:set` |
| **Relay Probe** | Accepts a relay Base URL and API Key; asks NovaDesk core to run three behavioral fingerprint probes (signature replay, token count reconciliation, cross-generation tokenizer) and reports a three-tier verdict | Calls `relay:view`, `relay:save`, `relay:start`, `relay:status`, `relay:stop`, `novadesk:open-external` |

- **Daily points display**: SenseTime Raccoon accounts display **400 pts** per check-in to match actual credited rewards (`DAILY_FIXED` in `page/checkin/view.js`); all other providers display the value reported by `checkin:state` (or *Not reported* when absent).
- **Strict sandbox**: Host CSP enforces `connect-src 'none'`; the page makes zero direct network calls and delegates all actions through `novadesk.call`.

---

## 🪟 Liquid Glass Support (NovaDesk 2.4.0+)

Both sub-pages and the tab shell implement NovaDesk 2.4.0+ Liquid Glass hooks (`docs/developers/liquid-glass-hooks.md`):

- Background fill and blur bind to `--novadesk-glass-<region>-fill` and `--novadesk-glass-<region>-blur`, toggled via `html[data-novadesk-glass]` injected by `_novadesk/bridge.js` and relayed into child frames.
- Cards (`.vendor`, `.look`, `.card`), shell background, and tab bar use the **content** region; buttons and switches use **control**; child frame `html`/`body` stay transparent to avoid double-stacking layers.
- Preserves a 1px gradient highlight border at `fill=0`, and falls back cleanly to solid backgrounds when glass is disabled, on older hosts, without `backdrop-filter`, or under `prefers-reduced-transparency` / `forced-colors`.

---

## 🧩 Architecture & Why Iframes

```text
page/
├── index.html      Tab bar + two child iframes
├── app.js          Tab switching, lazy loading, and bridge relay entry
├── relay.js        Pure message-relay logic between child frames and NovaDesk host (unit-tested)
├── style.css       Tab bar & frame layout using --novadesk-* theme tokens
├── icon.png / svg  Sidebar & plugin-list icons
├── checkin/        Check-in page (preserved verbatim)
└── relay/          Relay probe page (preserved verbatim)
```

Because each sub-page assumes it owns the full document (global DOM IDs and standalone stylesheets), each runs in its own `<iframe>`. Child `_novadesk/bridge.js` instances talk to `parent`, while `relay.js` remaps message IDs to/from the NovaDesk host, broadcasts theme and visibility updates to both frames, and forwards `size` / `error` events appropriately.

---

## 📦 Host Requirements & Installation

### Host Requirements (FISH Dock bundled NovaDesk `v0.1.3140+fish.24`+)

1. Plugin page CSP `frame-src` allows loading iframes from its own plugin directory.
2. `_novadesk/bridge.js` is served at any subpath depth (`checkin/`, `relay/`).
3. All 12 methods in `novadesk.calls` are allowlisted in host `PageCalls` (`checkin:*` ×5, `relay:*` ×5, `brand:*` ×2, `novadesk:open-external`).

### Installation

- **NovaDesk Plugins UI**: Add plugin `@fish-under-sea/novadesk-checkin-relay-probe`.
- **Bundled via FISH Dock**: Dock writes `@fish-under-sea/novadesk-checkin-relay-probe@latest` to NovaDesk's `plugins.json`, so NovaDesk's built-in updater installs and upgrades new versions directly from npm without waiting for a Dock release.

---

## 🧪 Testing

```bash
node --test --test-isolation=none "test/*.test.mjs"
node --test --test-isolation=none "page/relay/app.test.mjs"
```

- `test/relay.test.mjs` — shell bridge-relay unit tests
- `test/checkin-view.test.mjs` — check-in view unit tests
- `page/relay/app.test.mjs` — relay probe page unit tests

---

## 📄 License

[MIT](LICENSE) — Page code and icons originate from FISH Dock's built-in NovaDesk components by the same author.
