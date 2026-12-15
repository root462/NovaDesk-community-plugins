# Search1API for NovaDesk

Search1API web search, news, agentic search, page retrieval, sitemap discovery,
and trending tools in [NovaDesk](https://usenovadesk.ai/), with browser OAuth and
API key sign-in, plus Search1API as a web search API in NovaDesk's settings. The source lives in this community repository and is published as
`@novadesk-community/tools-search1api`. It uses native fetch with no runtime
dependencies; request bodies and defaults match the original integration.

## Install

In NovaDesk, open **Plugins → Add plugin** and enter:

```text
@novadesk-community/tools-search1api
```

Or use the terminal:

```sh
novadesk plugin add @novadesk-community/tools-search1api
```

The package includes its TypeScript source and an `index.mjs` entry. NovaDesk's
Bun host loads it directly; installation and community packaging need no build.

## Sign in

### OAuth (recommended)

Choose **Search1API → Sign in to Search1API** in the plugin's sign-in controls,
or run:

```sh
novadesk plugin login search1api oauth
```

NovaDesk opens your browser. Sign in with your Search1API account and approve
access, then return to NovaDesk. The plugin uses a dynamically registered public
OAuth client, authorization code flow with PKCE S256, and a temporary loopback
callback. No client secret or Search1API CLI is required.

The client is registered once and saved, with its callback port, in
`search1api-oauth-client.json` next to `plugin-auth.json`; later sign-ins
reuse it. If that port is busy, or a sign-in with the saved client does not
finish, the plugin registers a new client. The authorization URL carries
`utm_source=novadesk` and API requests send `User-Agent: search1api-novadesk/<version>`,
so Search1API can tell sign-ups and usage that come from NovaDesk.

The browser must run on the same computer as NovaDesk. For a remote or container
installation, use an API key instead. The callback expires after five minutes.

NovaDesk saves access and refresh tokens in `plugin-auth.json` under its config
directory (`~/.config/novadesk`, or `$XDG_CONFIG_HOME/novadesk`) with file mode
`0600`. The plugin reads only its own `search1api` entry and saves refreshed
tokens through NovaDesk's `client.auth.set`; it does not maintain a second token
store. Tool calls refresh expiring tokens and retry once after an OAuth `401`.
Refreshes are serialized across simultaneous calls and NovaDesk processes.

Search1API appears as a sign-in entry with **no chat models**. It authenticates
the tools, not a model provider. One Search1API account is active at a time;
signing in again replaces it.

To remove the saved sign-in:

```sh
novadesk plugin logout search1api
```

This removes the local credentials. It does not revoke an authorization at the
authorization server or remove API keys configured separately below.

### API key

Choose **Search1API API key** in the same sign-in controls, or run:

```sh
novadesk plugin login search1api api
```

NovaDesk prompts privately for the key and saves it in its credential store.
Get a key at [s1.dev](https://s1.dev/?utm_source=novadesk&utm_medium=readme).

For automated deployments, the plugin also accepts an `apiKey` plugin option
in NovaDesk's options editor, or `SEARCH1API_API_KEY` in the environment of the
NovaDesk process. Precedence: plugin option → environment → NovaDesk sign-in.
An option or environment key overrides a saved OAuth account. `SEARCH1API_KEY`
and the CLI's `s1 login` session are not read.

`baseUrl` is an optional API base URL for a compatible deployment or local
testing. It defaults to `https://api.search1api.com`. HTTPS is required, except
for loopback test servers. OAuth discovery uses that API's protected-resource
metadata and validates the issuer and endpoints.

## Connect your agent

In **Settings → Plugins**, copy the plugin tools MCP address, then add it to
your agent's MCP configuration. The default address is:

```text
http://127.0.0.1:3425/mcp/novadesk/tools
```

For Claude Code:

```sh
claude mcp add --transport http novadesk-tools \
  http://127.0.0.1:3425/mcp/novadesk/tools
```

Other agents use the same Streamable HTTP endpoint. Use the address NovaDesk
shows if the port or host differs. Remote calls require a NovaDesk gateway key;
this is separate from your Search1API credential.

Installing the plugin does not write your agent's MCP configuration or replace
its built-in search tool. NovaDesk exposes tools from all enabled tool plugins
on this endpoint.

## Tools

NovaDesk prefixes each tool with the plugin name. Use the names reported by
your NovaDesk tools endpoint.

- `search`: web search, engine selection, site filters, date range and native
  pagination. Page selection works on engines that support it.
- `news`: news search with optional article content.
- `ask`: describe what to find; Search1API chooses engines and a time window
  and returns ranked results. Each completed call costs **5 credits**. It
  returns search results rather than a generated answer.
- `crawl`: retrieve readable page content.
- `sitemap`: discover site links.
- `trending`: GitHub or Hacker News trends.
- `send_feedback`: report a wrong or empty result, an unresolved error,
  mismatched docs or a missing capability to the Search1API team, through
  Search1API's `POST /feedback` API. It is free and needs a Search1API sign-in or API key. The report (message,
  intent, category, request id and model) goes only to Search1API, which stores
  it in its feedback inbox on [Agentback](https://agentback.app), a
  third-party host, linked to your Search1API account.

Search tool parameters follow the existing OpenCode integration. Search and news
preserve optional `published_date` and per-result `metadata`; Ask preserves
`intent`, `source`, `relevance`, and `errors`. Attribute Grokipedia results as
“Powered by xAI”. Results are returned as JSON text.

NovaDesk gives tools a 55-second deadline. Cancellation is forwarded to fetch.
Automatic request retries are disabled to keep calls within that deadline; OAuth
authentication is retried once after refreshing. Other upstream errors return
to the calling agent.

## Web search for every model

The plugin also adds **Search1API** to NovaDesk's own web search APIs, in
**Settings → Models → Web search**, after the built-in ones. NovaDesk uses it
when a model can't search the web itself, and orders, switches off or mixes it
like any other search API there.

It takes no separate key: it searches as the Search1API account you signed in
to above (OAuth or API key), which NovaDesk renews before each search. An
`apiKey` option or `SEARCH1API_API_KEY` is not used here: a search always
goes out as the account NovaDesk picked, so a refusal rests that account. Each search
is a Search1API `search` call on Google with up to the number of results
NovaDesk asks for, without page content. A refused request (401, 402, 429)
keeps its status, so NovaDesk rests the account for search and asks the next
search API.

It can read pages too. Under **Settings → Models → Web search → Advanced →
Read pages with**, pick Search1API, and a page an agent reads with NovaDesk's
`web_fetch` tool (or the chat page reads) is read by Search1API's `crawl`
endpoint, as the same account, instead of by NovaDesk's own download. Its URL
goes to Search1API, so NovaDesk hands on only a URL at a public address; one on
your computer or network is read by NovaDesk itself. When the read fails or
comes back empty, NovaDesk reads the page itself. A NovaDesk without Read pages
with in its settings keeps reading pages itself.

## Development

From this folder, on Node 24 or later (or Bun for the tests):

```sh
npm install --workspaces=false --ignore-scripts --package-lock=false
npm run lint
npm run typecheck
npm run build
npm test
npm pack --dry-run --ignore-scripts
```

The TypeScript build is a local verification artifact in `dist/`; the published
package contains the reviewed source. `lint` checks the entry syntax and runs
the strict TypeScript checks (including unused code and switch fallthrough).

From the repository root, run the same checks as community CI with a temporary
home, as documented in `.github/workflows/pr.yml`:

```sh
bun test
bun scripts/check.mjs
```

The fetch-stub tests replace every fetch with synthetic responses, covering
all six wire bodies, defaults, validation, safe errors, OAuth discovery,
refresh/retry limits and cancellation. Local loopback fixtures additionally
exercise PKCE browser callbacks, key precedence, concurrent refreshes and
logout without real accounts or paid API calls.

An optional integration test uses NovaDesk's actual Bun plugin host and the same
local fixture. It is outside the default test filename pattern:

```sh
NOVADESK_HOST_PATH=/path/to/novadesk/internal/plugin/host.js \
NOVADESK_BUN_PATH=/path/to/bun npm run test:novadesk
```

The migrated integration was verified against NovaDesk host revision
`261f482260da435ecfa35004649955a5a2f749e9`. Live-account OAuth consent still
requires manual verification on the machine running NovaDesk.

## Maintenance and license

Migrated from [Search1API for NovaDesk v0.1.0](https://github.com/superagents-lab/novadesk-search1api/tree/v0.1.0),
commit `89b9cd5fd1c1c105d603768c14404873d697941f`, under MIT. The original
Search1API copyright and license are retained in `LICENSE`.

This replaces the external-package listing proposed in
[#340](https://github.com/root462/NovaDesk-community-plugins/pull/340). Source changes
are reviewed here and published by `@novadesk-community` through this
repository's existing publishing workflow; see the root README. This package
does not publish from the original repository's release workflow.
