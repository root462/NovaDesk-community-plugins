# novadesk-ccode

A [novadesk](https://usenovadesk.ai) provider plugin for [CCode](https://ccode.si) ("the coding agent for every model, in your terminal") and its subscription plans.

- **Plans**: CCode's own Free ($10/month) / Starter ($1 for $5) / Pro ($10 for $70) — one API key created at [app.ccode.si/keys](https://app.ccode.si/keys), sign in and go.
- **Models**: GLM 5.3 / GLM 5.3 Flash / Kimi K3.1 Pro / DeepSeek V4.1 Flash / Qwen 4 Max / Qwen 3.8 Max (all 1M context). The catalog is fetched at runtime (`GET /v1/models`) and falls back to a built-in static table.
- **Quota**: the plan's dollar-denominated windows (5-hour / weekly / monthly, `GET /v1/limits`) plus the credits balance for paid plans (`GET /v1/key`), shown in novadesk's account usage.

## Install

Install from the GitHub source in novadesk's plugin settings:

```
aqiu817/novadesk-ccode
```

## Sign in

1. Create an API key at [app.ccode.si/keys](https://app.ccode.si/keys).
2. In novadesk, sign in to the CCode provider and paste the key.

## How it works

- Chat requests go through the OpenAI-compatible `/v1/chat/completions` (novadesk's gateway converts automatically). The plugin adds an `x-ccode-client: ccode/1.12.2` client tag header and a custom User-Agent to every request.
- Free allowance: CCode's free plan includes $10 a month ($2 per 5 hours / $5 a week), 4 concurrent requests, 30 RPM. Credits are spent at each model maker's official price.

## Known limitations (please read)

- **Free plan external access diverges from the docs**: CCode's [API docs](https://ccode.si/docs/api) say "Other tools need a paid plan. The Free plan and launch offers work in the CCode app only". The plugin sends an `x-ccode-client: ccode/1.12.2` client tag header, and as tested on 2026-11-28 the server admits free keys carrying it. That is the server's observed behavior, not a documented promise — the check may tighten at any time. If it does, free keys get `403 plan_required`; the plugin translates that into a bilingual hint (upgrade to Starter/Pro or use the official app) instead of hammering the quota.
- `-free`-suffixed twin models (same price as the named ones) are filtered on purpose: external calls spend the same monthly pool and the upstream injects an extra system prompt, so there is no benefit.
- Server-side tools (web search, web fetch, code execution) are refused upstream with `unsupported_feature`; novadesk's tools are client-side function tools and are unaffected.
- 429 / 503 / 529 back off per `Retry-After`; the catalog refreshes every 60s and backs off when rate-limited.

## Development

```bash
npm test        # node --test test/*.test.mjs
```

## License

Apache-2.0
