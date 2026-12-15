<h1 align="center">⚡ NovaDesk Antigravity Effort</h1>

<p align="center">
  Dynamically override reasoning effort / thinking levels for Antigravity & Gemini models at the NovaDesk gateway layer.
</p>

<p align="center">
  <a href="https://usenovadesk.ai/"><img alt="NovaDesk Middleware" src="https://img.shields.io/badge/NovaDesk-Gateway_Middleware-111827?style=flat-square" /></a>
  <a href="https://github.com/yetone/novadesk/issues/4838"><img alt="Issue Fix" src="https://img.shields.io/badge/Fix-Issue_%234838-008080?style=flat-square" /></a>
  <a href="https://nodejs.org/"><img alt="Node / Bun" src="https://img.shields.io/badge/Runtime-moejs%20%2F%20Bun-3776AB?style=flat-square" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-yellow?style=flat-square" /></a>
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

> [!IMPORTANT]
> **This plugin resolves the issue where Antigravity as an agent cannot adjust reasoning effort in the current version of NovaDesk (tracked in NovaDesk Issue [#4838](https://github.com/yetone/novadesk/issues/4838)).**
> 
> Because Antigravity is marked with `NoNames: true` in NovaDesk, UI-level model name mapping and effort overrides are ignored by Antigravity, defaulting to `low` thinking effort (~1000 tokens). This gateway middleware intercepts incoming requests and injects the user-selected reasoning effort (`low`, `medium`, or `high`) directly before routing.

---

## Why It Is Needed

| Comparison | Stock NovaDesk + Antigravity | With novadesk-antigravity-effort |
| --- | --- | --- |
| **Problem** | Antigravity model names are hardcoded; NovaDesk UI effort settings do not take effect, sticking at `low` | Bypasses hardcoded restrictions and enables full control over reasoning effort |
| **Method** | Await upstream refactoring in NovaDesk core | Injects standard reasoning and thinking parameters via ultra-fast moejs runtime (< 1 µs) |
| **Outcome** | Shallow thinking budget (~1k tokens), suboptimal for complex tasks | Full `high` thinking capability (1.0 effort), customizable via NovaDesk GUI |
| **Performance Overhead** | None | Under 1 microsecond per request, zero network latency |
| **Control** | No GUI adjustment possible | Configurable via NovaDesk plugin settings panel or CLI |

---

## Installation

### Method 1: NovaDesk Desktop GUI (Recommended)

1. Open **NovaDesk Desktop**, go to **Plugins** in the sidebar.
2. Select **Discover → Unofficial Plugins · GitHub**.
3. Search for `novadesk-antigravity-effort`, click **Add** and enable it.

### Method 2: NovaDesk CLI

```bash
novadesk plugin add github:MDX-Tom/novadesk-antigravity-effort
```

### Method 3: Local Development Folder

```bash
git clone https://github.com/MDX-Tom/novadesk-antigravity-effort.git
novadesk plugin add ./novadesk-antigravity-effort
```

---

## Configuration Options

Configure options directly in the NovaDesk UI under **Plugins → Installed → Antigravity Effort Gating → Options**:

```json
{
  "enabled": true,
  "effort": "high",
  "applyTo": ["gemini", "flash", "antigravity"]
}
```

Or via CLI:

```bash
# Set reasoning effort to high
novadesk plugin options novadesk-antigravity-effort '{"effort": "high"}'

# Set reasoning effort to medium
novadesk plugin options novadesk-antigravity-effort '{"effort": "medium"}'

# Disable override temporarily
novadesk plugin options novadesk-antigravity-effort '{"effort": "off"}'

# Reset to defaults
novadesk plugin options novadesk-antigravity-effort off
```

---

## License

[MIT](LICENSE)
