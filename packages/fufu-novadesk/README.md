# fufu-novadesk

A [NovaDesk](https://usenovadesk.ai) **connect-only agent plugin** for **[FuFuCode](https://github.com/iron-water/FuFuCode)** (covering both **FuFuCode Desktop App** and **FUI**, which share the same FUMO core and root `settings.json`).

NovaDesk's Agents page and CLI use this plugin to connect FuFuCode to your NovaDesk gateway, keep its model catalog synced, and optionally manage the default thinking level — while letting you switch models freely inside FuFuCode without losing NovaDesk's connected status.

## Install

From NovaDesk **Plugins → Discover → Unofficial · GitHub**, or:

```powershell
novadesk plugin add github:iron-water/fufu-novadesk
```

Then turn **FuFuCode** on in NovaDesk's Agents page (or via CLI):

```powershell
novadesk fufucode novadesk
# aliases also work:
novadesk fui novadesk
novadesk fufu novadesk
novadesk fumo novadesk
```

Start FuFuCode Desktop App or `fui` normally and pick any NovaDesk model inside FuFuCode.

## Package

- Plugin name: `fufu-novadesk`
- Agent id: `fufucode`
- Display name: `FuFuCode`
- Aliases: `fui`, `fufu`, `fumo`, `fufucode-app`
- Detection: `bin: "fufucode"` and `dir: "$LOCALAPPDATA/FuFuCode"` (detects Desktop App and FUI installations alike)
- Windows config: `$LOCALAPPDATA/FuFuCode/settings.json`
- Format: `json`
- Mode: connect-only (`agent.model` intentionally omitted so switching models inside FuFuCode never causes NovaDesk to mark FuFuCode as disconnected)
- Settings: `thinking` (`thinkingLevel`: `off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max` / `ultra` / `persistent`)
- NovaDesk manifest: `"novadesk": { "agent": "./fufucode.agent.js" }`

`connect()` writes `endpoint` with:

- `version`: `1`, so a newly created FuFuCode settings file is not read as its legacy v0 format
- `providerName`: `NovaDesk`
- `baseUrl`: `gateway.v1`
- `apiKeyEnvironmentVariable`: `NOVADESK_API_KEY`
- `models`: every NovaDesk model id offered to FuFuCode
- `api`: `openai-completions`

`connect()` intentionally omits `selectedModel` and `endpoint.modelId`, so NovaDesk catalog refreshes never overwrite the model you picked inside FuFuCode.

The plugin has no launch wrapper and never writes API keys into `settings.json`. Start FuFuCode Desktop App or `fui` normally: both read the shared `settings.json`; when it points at a same-machine loopback NovaDesk gateway and no explicit `NOVADESK_API_KEY` is stored, FuFuCode uses NovaDesk's documented local gateway key (`novadesk-fufucode`) so usage from both App and FUI is attributed to `fufucode` without shell wrappers or environment injection.

## Windows limitation

The config path intentionally uses `$LOCALAPPDATA/FuFuCode/settings.json`, as required for the Windows FuFuCode installation. It does not follow:

- non-Windows FuFuCode data roots;
- `FUFUCODE_DATA_ROOT`;
- `--app-data` / `--data-root` overrides;
- FUI's presentation-only `<data root>/fui/settings.json`.

In those cases, adapt the plugin for the actual root or set the Windows root to `%LOCALAPPDATA%\FuFuCode`.

Remote NovaDesk gateways still require a real key in Windows Credential Manager or in `NOVADESK_API_KEY`; the local fallback is never sent to a non-loopback endpoint.

## Test

From this directory:

```powershell
node --test
```

The package is self-contained and has no npm dependencies.
