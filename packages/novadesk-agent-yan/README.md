# NovaDesk Agent for Yan Agent

NovaDesk Agent adapter for **Yan Agent on Windows**. This is a NovaDesk plugin, not a Yan native plugin.

## Requirements

- NovaDesk with third-party Agent plugin support.
- A Yan build containing the version-1 `novadesk.json` runtime integration. An older installed Yan 1.8.0 build may not contain it; installing this adapter does not upgrade Yan.
- Standard Windows data directory: `%APPDATA%/yan-agent/YanData`.

## Install in NovaDesk

```sh
novadesk plugin add https://github.com/666-gy/novadesk-agent-yan
```

Alternatively clone this repository and use `novadesk plugin add "<absolute repository directory>"`.
Choose Yan Agent in NovaDesk's Agents page and select a model, then start a new run in Yan.
The `package.json` declares `novadesk.agent`; `yan.agent.js` exports `agent` and `connect` with no Node APIs or dependencies.
The repository name follows the `novadesk-agent-<agent>` convention; plugin loading depends on the manifest and exports, not the repository name alone.

## Behaviour and safety

NovaDesk writes only `%APPDATA%/yan-agent/YanData/novadesk.json`, not Yan's main `config.json`.
Yan snapshots that file at run admission. Existing runs do not hot-switch.
Full model IDs, including multi-part route/group IDs, are retained. Model metadata controls image input, reasoning and context; unknown groups are not assumed multimodal.
Only the OpenAI-compatible NovaDesk gateway is used; NovaDesk handles upstream protocol conversion.

Disconnect using NovaDesk to restore its field backups. To explicitly disable the override, delete `novadesk.json` or set `enabled:false`; subsequent runs use Yan's original selection.
If a prior active NovaDesk configuration was backed up, disconnect may restore that prior override.
Malformed active configuration blocks new runs with a redacted error.
Side Chat keeps its independent model selection; Yan settings continue to show the original configuration.

The dedicated gateway key is plaintext in the NovaDesk-owned file. Do not commit it, paste it into issues, or share it. Custom userData paths require changing `agent.dir` and `agent.config`.
No image/video role bindings, Skill/MCP synchronization or automated installation is included.

## Validation status

The parent Yan integration passed 47 focused tests, including 5 NovaDesk-specific tests, and relevant syntax checks.
Real NovaDesk discovery, embedded runtime execution, backup restoration and streaming/tool-call traffic have **not** been end-to-end verified.
No plugin was installed and no real credentials or paid model were used during publication.

Official references: [Agent plugin protocol](https://usenovadesk.ai/docs/plugins#agents) · [Kilo example](https://github.com/novadesk-community/plugins/blob/main/packages/kilo/kilo.agent.js).

Yan-native companion: [NovaDesk-for-Yan-Agent](https://github.com/666-gy/YanPlugin-novadesk-for-yan-agent).
