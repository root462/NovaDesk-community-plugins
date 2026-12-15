# novadesk-agent-mycode

A [novadesk](https://usenovadesk.ai) **agent plugin** for
[MYCode](https://github.com/MCapricorns/mycode). It adds MYCode to novadesk's
Agents page and writes the gateway binding into `~/.mycode/settings.json`, so
MYCode runs every turn through novadesk.

## Install

```sh
novadesk plugin add github:MCapricorns/novadesk-mycode
```

Or open **Plugins → Add a plugin** in the novadesk app and paste the same
`github:MCapricorns/novadesk-mycode` value.

Then open **Agents**, pick **MYCode**, and pick a model. MYCode reloads the
gateway binding when settings change. Start a new task to use the selected model.

Remove it with `novadesk plugin rm novadesk-agent-mycode`; that disconnects MYCode
and restores the keys it had before.

## What novadesk writes

| Key | Value |
| --- | --- |
| `novadesk.enabled` | `true` while novadesk serves the model |
| `novadesk.baseUrl` | the gateway, ending in `/v1` (`http://127.0.0.1:3425/v1`) |
| `novadesk.apiKey` | the gateway key novadesk issued for MYCode |
| `novadesk.model` | the model picked in novadesk (`provider/model`) |

NovaDesk writes the four paths in place. Switching the row off restores their
previous values and removes any of the four keys it originally added.

## About `settings.json`

MYCode reads the file as a **strict** document:

- MYCode imports a fresh gateway binding and adds `formatVersion`, `kind` and
  `revision`. NovaDesk preserves those fields when editing an existing document.
- Keys MYCode's build does not know — `providers`, `web` from older versions —
  make the file read as damaged. MYCode then repairs it on the next start:
  the previous bytes are kept beside it as `settings.json.broken-<nanos>` and
  everything it still understands (including the whole `novadesk` block) is
  salvaged into the rewritten file. The retired keys are dropped.
- MYCode owns the file's permissions (owner-only, protected DACL on Windows).
  An external editor that replaces the file wholesale changes the ACL; MYCode
  re-protects the file when it next republishes, without losing the `novadesk`
  block.

## What novadesk's Library writes

Because the plugin declares `library`, MYCode also accepts novadesk's Library:

| Library item | File |
| --- | --- |
| Instructions / rules | `~/.mycode/AGENTS.md` |
| MCP servers | `~/.mycode/mcp.json` (`{"mcpServers": {…}}`) |
| Skills | `~/.mycode/skills/<name>/SKILL.md` |

That is how web search reaches the model: novadesk adds its `anysearch` MCP
server, and MYCode has no built-in search of its own.

## How novadesk finds it

The repository is tagged
[`novadesk-plugin`](https://github.com/topics/novadesk-plugin), which puts it under
**Plugins → Discover → Unofficial**, and `package.json` at the root says what
it is:

```json
{
  "name": "novadesk-agent-mycode",
  "novadesk": {
    "agent": "./agent.js",
    "icon": "data:image/svg+xml;base64,…"
  }
}
```

- `novadesk.agent` names the module whose `agent` export describes MYCode.
- `novadesk.icon` is the card's picture, a `data:image/…` URI or an `https://`
  URL; `icon.svg` here is the same mark, taken from MYCode's own logo.
- There is no `main` and no `exports`: an agent-only package, so novadesk lists
  it under Agents instead of as a provider plugin, and `agent.js` is what it
  loads. (Published to npm from here, the same fields would still apply.)

The agent row's picture comes from `icon` in `agent.js` itself, which is the
same data URI, so the row has it without novadesk's market having answered yet.

## Requirements

- MYCode on `PATH` as `mycode-desktop`, or the default `~/.mycode` directory from its first run.
- novadesk running: the app, `novadesk tray`, or `novadesk serve`.
- The adapter uses the agent plugin API verified with NovaDesk `v0.1.4845`. [Agent plugin documentation](https://usenovadesk.ai/docs/plugins#agents)

## Development

Run `npm test` to check the executable name and gateway binding contract.

## Layout

```text
agent.js        the agent declaration and connect()
icon.svg        MYCode's mark, as the source of the inlined data URI
package.json    "novadesk": { "agent": "./agent.js", "icon": "data:image/…" }
LICENSE         Apache-2.0
```

## License

Apache-2.0. See [LICENSE](LICENSE).
