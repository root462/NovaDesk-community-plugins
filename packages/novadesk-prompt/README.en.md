# novadesk-prompt · Prompt Studio

[简体中文](README.md) | **English**

A visual **Prompt Studio** gateway middleware for [NovaDesk](https://usenovadesk.ai). Built around a preset-based architecture, it supports targeted provider/model/agent filtering, multi-role message orchestration, and bidirectional fine-grained regex rewriting—complete with a zero-dependency bilingual (Chinese / English) configuration UI across **Anthropic**, **OpenAI Chat**, **OpenAI Responses**, and **Google Gemini** protocols.

## Screenshot

![Prompt Studio — English UI](docs/preview-en.png)

## Key Features

### 1. Preset Management & Live Master Switch

- **Live Master Switch** (`enabled`): Toggle the entire plugin on or off from the top bar with immediate effect, independent from Save / Discard. When disabled, all requests and responses pass through untouched with zero overhead.
- **Single Active Preset** (`active_preset` + `presets`): Switch, create, rename, duplicate, and delete presets from a clean dropdown bar — only the active preset takes effect at a time.
- **Import & Export Presets**: Export the active preset or all presets as `.json` (download or one-click copy). Import supports file picker, drag-and-drop, and paste, auto-detecting Prompt Studio presets/bundles, legacy rule configs, and standard chat-completion preset JSON (`prompts`, `prompt_order`, and `extensions.regex_scripts`).

### 2. Targeting Scope: Global / Custom

- **Global Mode** (`scope_mode: "global"`): Applies the active preset to all requests passing through NovaDesk, collapsed to a single compact bar.
- **Custom Mode** (`scope_mode: "custom"`): Optional filters (empty matches all; filled conditions combine with AND; preserved when switching back to Global):
  - **Provider IDs** (`providers`): Filtered in `onProvider` against `ctx.provider.id` (case-insensitive, supports `*` wildcards, isolated per fallback candidate). Auto-lists configured NovaDesk providers.
  - **Model Prefixes** (`models`): Matches full model IDs, any segment after `/`, and `*` wildcards.
  - **Client Agents** (`agents`): One-click quick pick for 21 mainstream agents plus custom input.

### 3. Prompt Configuration & Resizable Editor Modal

- **Simple Mode** (`advanced: false`): Compact system prompt entry with 4 existing-system strategies (`append`, `prepend`, `keep`, `replace`).
- **Advanced Orchestration** (`advanced: true`): Fixed-grid aligned compact prompt list (name, role badge, character count, toggle switch, drag-and-drop reorder, up/down, duplicate, delete, bilingual quick template) supporting `original_system`, `system`, `user`, `assistant`, and `original` markers.
- **Dedicated Editor Modal**: Click **Edit** (or any row) to open a resizable and maximizable editor with **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`), integrated **Find & Replace** (`Ctrl+F` / `Ctrl+H`, Case Sensitive `Aa`, RegExp `.*`, Next/Prev, Replace, Replace All), Select All, Copy, Trim Whitespace, Clear, and live Line/Column/Char/Token stats.

### 4. Bidirectional Regex Replacements & Live Tester

- Compact list rows showing direction badge, name, scope badge, and pattern preview with drag-and-drop reordering and inline toggles.
- Click **Edit** to open the resizable Regex Editor modal with direction (`request`, `response`, `both`), scope (`all`, `original`, `custom`, `targets`), target entry chips (`original_system`, `original`, `original_user`, `original_assistant`, `custom_system`, `block:<id>`, `response_text`, `response_thinking`), flags (`g` / `i` / `m` / `s` / `u`), Find & Replace on replacement text, and a **Live Regex Tester**.
- Supports both non-streaming (`onResponse`) and streaming SSE (`onEvent`) responses while tracking the winning fallback provider.

### 5. Performance & Backwards Compatibility

- WeakMap-cached preset normalization and pre-compiled `RegExp`/wildcard matchers in the middleware.
- Compact DOM list rendering (`DocumentFragment`), debounced dirty/preview updates, and a live 64 KB NovaDesk options size indicator.
- 100% backwards compatible with official flat `system-prompt` options and legacy `rules: [...]` configs.

## Installation

Install directly in NovaDesk from **Plugins › Discover** (search `novadesk-prompt`, `Prompt Studio`, or `提示词工作室`), or via CLI:

```bash
# Install from GitHub
novadesk plugin add https://github.com/foamcold/novadesk-prompt

# Or install from a local folder
novadesk plugin add /path/to/novadesk-prompt
```

## Configuration Example

```json
{
  "enabled": true,
  "active_preset": "coding",
  "presets": [
    {
      "id": "coding",
      "name": "Coding Assistant",
      "scope_mode": "custom",
      "providers": ["my-relay"],
      "agents": ["claude", "pi"],
      "advanced": true,
      "blocks": [
        { "id": "orig-sys", "role": "original_system", "enabled": true },
        { "id": "blk-sys", "role": "system", "name": "Style Rules", "content": "Be concise and accurate.", "enabled": true },
        { "id": "blk-u1", "role": "user", "name": "User Ack", "content": "Confirm you understand the instructions above.", "enabled": true },
        { "id": "blk-a1", "role": "assistant", "name": "Assistant Ack", "content": "Understood. I will follow the instructions precisely.", "enabled": true },
        { "id": "orig-msg", "role": "original", "enabled": true }
      ],
      "regexes": [
        {
          "id": "rx-1",
          "name": "Redact API keys",
          "enabled": true,
          "pattern": "sk-[A-Za-z0-9]{16,}",
          "flags": "g",
          "replacement": "[REDACTED]",
          "direction": "request",
          "scope": "targets",
          "targets": ["original_user"]
        }
      ]
    }
  ]
}
```

## Protocol Mapping

| Protocol | System Prompt Area | Conversation Area | Notes |
| --- | --- | --- | --- |
| **OpenAI Chat** | Leading `system` / `developer` messages | Remaining `messages` | Preserves original `developer` roles and array `content`; mid-conversation `system` blocks stay in place in Advanced Mode |
| **Anthropic** | Top-level `system` | `messages` | Preserves existing `system` arrays and `cache_control`; all enabled `system` blocks combine in relative order |
| **OpenAI Responses** | Top-level `instructions` | `input` | Leading `system` blocks merge into `instructions`; mid-conversation `system` blocks stay in `input`; string `input` auto-wraps to array |
| **Google Gemini** | `systemInstruction` / `system_instruction` | `contents` | Preserves original key casing and `parts`; `assistant` blocks map to `{ role: "model", parts: [{ text }] }` |

## Running Tests

```bash
npm test
```

## Acknowledgements

- Built upon the foundation and configuration compatibility of the official [NovaDesk](https://usenovadesk.ai) community plugin `@novadesk-community/middleware-system-prompt`.
- Thanks to the NovaDesk team and community contributors for the gateway and plugin ecosystem.
- Thanks to the [LINUX DO](https://linux.do) community for discussions and support.

## License

[MIT](LICENSE)
