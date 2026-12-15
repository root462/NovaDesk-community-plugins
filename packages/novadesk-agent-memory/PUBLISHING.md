# Publishing `novadesk-agent-memory` to npm & NovaDesk Discover

This folder is structured as a standalone, marketplace-ready NovaDesk plugin combining asynchronous gateway hooks (`novadesk.hooks`) with Plugin MCP Tools (`main: "./index.mjs"`, served at `/mcp/novadesk/tools`), plus `novadesk.icon` and `novadesk.options`.

## 1. Publish to npm (Standalone Package Route)

You can publish either from the dedicated repository (`Masikomoore/novadesk-agent-memory`) or directly from `integrations/novadesk/`:

```bash
cd integrations/novadesk

# Preview exact tarball contents before publishing
npm pack --dry-run

# Publish public package to npm
npm publish --access public
```

After publishing, anyone can install it in NovaDesk with:

```bash
novadesk plugin add novadesk-agent-memory
```

## 2. Submit to NovaDesk's Official Discover List (`novadesk-community/plugins`)

1. Fork <https://github.com/novadesk-community/plugins>.
2. Append the entry from [`registry-entry.json`](./registry-entry.json) to `registry.json` under `"plugins"` (`"name": "agent-memory"`).
3. Preview your listing locally in NovaDesk before opening the PR:

   ```bash
   NOVADESK_PLUGIN_MARKET=file:///path/to/your-fork/registry.json novadesk
   ```

4. Open a PR to `novadesk-community/plugins`. NovaDesk refreshes `registry.json` every 6 hours and displays the plugin under **Settings → Plugins → Discover** as **`agent-memory`** with its `novadesk.icon` and bilingual summary.

## 3. GitHub `novadesk-plugin` Topic Auto-Discovery

Because `package.json` declares `"main": "./index.mjs"` and `index.mjs` is committed at repository root, tagging the standalone repository `Masikomoore/novadesk-agent-memory` with the `novadesk-plugin` GitHub topic automatically satisfies NovaDesk's `readTagged()` discovery check as well.
