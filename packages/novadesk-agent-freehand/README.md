# FreeHand for NovaDesk

Unofficial, configuration-only integration. Not affiliated with Microsoft or with NovaDesk. The FreeHand icon is from [Microsoft’s upstream project](https://github.com/microsoft/FreeHand/blob/main/src/freehand/web/favicon.svg), shown to identify compatibility. It is not covered by the adapter’s MIT license.

## Install

Requires a version of NovaDesk supporting third-party Agent plugins and an existing Freehand installation. With NovaDesk running locally, run `novadesk plugin add github:FengYinYH/novadesk-agent-freehand#v0.1.1`. Then select a model in **Agents → Freehand** and start a new conversation using `novadesk freehand run`, or use `novadesk freehand run web` for the browser interface. Existing sessions keep their settings. A desktop app started independently does not inherit the wrapper's gateway environment. The adapter uses the default `~/.freehand` configuration location.

The adapter does not add a subscription, ask for a vendor credential, or grant new model entitlements. NovaDesk supplies its own gateway key at launch; model requests are subject to your configured provider's terms and limits. Freehand's gateway sends GPT to Responses, Claude to Messages and Gemini to Chat Completions based on model ID. Use **Agents → Freehand → Default** to restore your previous settings before removing the plugin.

Freehand is alpha and executes shell commands with your current permissions without sandboxing or per-command approval. Test in an isolated environment with a disposable work copy and limited credentials. The adapter does not provide a sandbox. 

- [NovaDesk Agent plugin specification](https://usenovadesk.ai/docs/zh/plugins#agents)
- [Freehand supported gateway configuration](https://github.com/microsoft/FreeHand/blob/main/docs/gateway.md)
- [Freehand security model](https://github.com/microsoft/FreeHand/blob/main/docs/security.md)
