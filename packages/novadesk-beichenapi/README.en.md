[中文](./README.md)

# novadesk-beichenapi

A [NovaDesk](https://usenovadesk.ai) provider plugin for [Beichen API](https://beichenapi.com) (北辰 API). After installing the plugin, NovaDesk shows the plan, balance, usage and full model catalog of the current API key, and sends requests through one of four chat protocols selected per model or per site.

The plugin currently has this built-in endpoint, so sign-in never asks for a Base URL:

- `https://api.beichenapi.com/v1`: the API gateway, serving `/v1/chat/completions`, `/v1/responses`, `/v1/messages` and `/v1beta`

The project uses NovaDesk's provider plugin interface. It has no runtime dependencies and needs no build step; Node.js >= 20 is required.

> This plugin ships **no skill**. Beichen API's `gpt-image-*` image models are exposed directly through NovaDesk's native image-generation catalog. See [Image models and skills](#image-models-and-skills).

## Features

- **Plan and usage**: reads `GET /v1/usage` and shows the subscription name, expiry and daily/weekly/monthly quota windows, or the key quota and 5-hour/24-hour/7-day rate-limit windows of a `quota_limited` key.
- **Balance**: balance-billed groups show the wallet balance, including a zero balance; the plan tag shows the bound group's display name (queried through `GET /v1/sub2api/billing?include=group`, falling back to the plain wallet tag when unavailable).
- **Full model catalog**: reads `GET /v1/models` and keeps every valid model ID returned for the current key, with pagination. Namespaced, non-chat and unfamiliar models are listed too.
- **Four protocols**: Chat Completions, Responses, Messages and native Gemini, selected per model or per site.
- **Headers**: global, site and account header layers merged case-insensitively, plus protocol-specific headers for Codex and Claude.
- **Multiple accounts and sites**: every API key is an independent account; up to eight named site providers can also be configured.
- **No concurrency cap from the plugin**: the plugin declares no `maxConcurrency`; the account's own concurrency quota on 北辰 API applies. Set a limit in NovaDesk's provider settings if you want one locally.
- **Automatic icons**: discovers the provider icon from the site's `<link rel="icon">`, `apple-touch-icon` or `favicon.ico`; no manual image URL is needed.
- **Native metrics**: preserves usage, cache and streaming events of all four protocols so NovaDesk can report latency, time to first response, tokens, cache hit rate, output speed and estimated cost.

## Model capabilities

The relay's `/v1/models` names ids and nothing else: no modalities, no vendor. So classification comes **entirely from the station's own channels page** (`GET /api/v1/channels/available`), which lists every channel, its platforms' models and how each is billed: `billing_mode: "image"` is a model billed per image, anything else is billed per token — a chat model. A script captures that reply into [`models.catalog.mjs`](./models.catalog.mjs):

| Field | What the reply says |
|---|---|
| `makes` | The billing mode: `image` makes images, `text` chats, `video` makes videos |
| `in` | The channel's vendor abilities: CC → images + PDFs, Gemini → images + PDFs + audio, Grok / OpenAI / 生图 → images, the domestic channels (GM1, GM2) → text only |
| `channel` / `platform` | The channel it is served on and its platform |
| `hint` | The purpose a channel or group names itself (`生图`, `视频`): a per-token channel that calls itself an image or video line classifies its models that way |

**Precedence: the station's catalogue > the station's runtime metadata > naming fallback > saying nothing.**

- A model in the catalogue is classified by the catalogue, even where its name suggests another kind
- A model the catalogue doesn't list but a group still serves (`grok-imagine-video-*`, `gpt-image-2.6-*`) falls back to NovaDesk's naming rules
- With neither, the plugin decides nothing and leaves it to NovaDesk

**Reasoning levels come from the relay too**: the `reasoningEfforts` a Grok key's list declares (low / medium / high / xhigh) become NovaDesk's efforts directly.

### Updating the model catalogue

Regenerate when the station's channels change — **no code change needed**. The easiest way is to **run it with no arguments** and answer the prompts:

```sh
node scripts/sync-catalog.mjs      # or: npm run catalog
```

The wizard asks how to get the reply (① a panel token, fetched for you; ② a JSON file; ③ pasting JSON), then prints each channel's model count and what changes against the committed catalogue (added / removed / changed) before writing anything. Flags skip the wizard:

```sh
# 1) fetch it with a panel sign-in (copy the Authorization header from DevTools;
#    the token alone is enough — "Bearer " is added when missing)
node scripts/sync-catalog.mjs --auth "eyJ..."

# 2) or from a saved reply
node scripts/sync-catalog.mjs --file channels.json

# 3) or from stdin
curl -s -H "Authorization: Bearer eyJ..." https://api.beichenapi.com/api/v1/channels/available \
  | node scripts/sync-catalog.mjs --stdin
```

The script writes `models.catalog.mjs` (marked generated — **do not edit by hand**) and reports each channel's model count and billing kinds. The only hand-kept thing is `CHANNEL_INPUT` in `scripts/sync-catalog.mjs` — **one line per channel**, not per model; an unknown channel is reported so it can be added.

`npm run catalog:check` verifies the committed catalogue against `test/fixtures/channels.json`; `npm test` runs that check too.

**Channel and group names count too**: a channel or group named with `生图` / `image` / `draw` classifies its per-token models as image makers, one named with `视频` / `video` / `t2v` / `i2v` as video makers. A name mentioning both decides nothing and leaves each model to its billing mode.

Precedence is **the relay's own `input_modalities` > the family table > saying nothing**. With neither, the plugin doesn't decide for the model — NovaDesk fills it in. So a Claude is never wrongly denied its screenshots, and an id nobody knows is never forced into a family. The rules are prefix-keyed, so a vendor's new generation (`claude-opus-6`, `gemini-5-*`, `gpt-7-*`) needs no plugin change.

## Video models

Models whose ids carry `sora` or the standalone words `video`, `t2v` or `i2v` (such as `grok-imagine-video-1.5-preview`), and models the relay itself declares as video (`output_modalities` containing `video`, or `type: video`), are marked as video models (`capabilities.output.video`). NovaDesk then keeps them out of the agents' chat lists, lists them under the provider editor's "Video models", and asks them at the OpenAI-shaped `POST /videos` and `GET /videos/<id>` from its native video-generation entry.

The rules are NovaDesk's own `FilmsID` (sora) and `namesVideo` (the words video/t2v/i2v); the plugin keeps no model allowlist, so a relay's new upstream or new video model needs no plugin change. A model naming both `video` and `image` is a video model and never lands in the image catalog.

## Image models and skills

Image models are returned by `GET /v1/models` together with the rest of the catalog. The plugin classifies them with NovaDesk's Images API keyword list and explicit image metadata and marks them as image-output models (`capabilities.output.image = true`). After sign-in, open **NovaDesk Settings → Image Generation** to see the image models available to the current key, for example:

- `gpt-image-2`
- `gpt-image-2.5`
- `gpt-image-2.5-flare`
- `gpt-image-2.5-sunburst`

The rule uses NovaDesk's own Images API keyword list: a model ID containing `gpt-image`, `chatgpt-image`, `dall-e`, `imagen`, `imagine`, `qwen-image`, `wanx`, `wan2`, `seedream`, `cogview`, `flux`, `stable-diffusion`, `sdxl`, `kolors`, `hidream`, `sensenova-u1`, `hy-image` or `h3-image` is treated as an image model. `gemini-*-image` and `gpt-5-image` return images inside a chat response, so they stay in the chat catalog rather than the image-generation catalog. A `GET /v1/models` entry is also recognized when its name has no keyword but `output_modalities` contains only `image` (or `type` is `image`, `image.batch.model` or `image_generation`). Video models (names containing `video`, `t2v`, `i2v` or `sora`) never enter the image-generation catalog. Image models declare no reasoning levels, tool calls or text output, and the plugin never invents `-fast` or other synthetic model IDs.

### Why image models also appear in the model list

NovaDesk's model list (the provider catalog) and its image-model list are **two views of the same catalog**, not two independent switches:

- Every model a plugin returns enters the catalog (`pluginCatalog` in `internal/provider/plugins.go`). The only filter drops models whose outputs say none of text, image or video. Image models declare `outputs: ["image"]`, so they always enter the catalog.
- The image-model list is derived from that same catalog by `Drawers()` (`internal/gateway/draw.go`), which applies the `DrawsID` / `ImagesAPI` rules.

The plugin therefore cannot make an image model appear only under image models: removing it from the catalog also removes it from `Drawers()`, which breaks image generation. NovaDesk's built-in subscriptions (such as `minimax-code/MiniMax-Image`) and community plugins (`sensenova` deliberately adds image-only models to the catalog) behave the same way; this is NovaDesk's current design trade-off.

**Recommended**: untick the image models in the model list and switch the view to "Only picked". Unticking only removes them from the agents' chat model list (`Exposed()` filters by picks) and **does not affect image generation**, because `Drawers()` reads the full catalog rather than the picks.

**This plugin provides no skill and requires no skill installation.** Image models are shown and invoked entirely by NovaDesk's native image-generation UI; the plugin only supplies the current key's catalog and image capabilities to NovaDesk and does not change NovaDesk's model selection or connection settings.

## Installation

Install from this repository (local directory):

```sh
git clone https://github.com/geekMus/novadesk-beichenapi.git
cd novadesk-beichenapi
novadesk plugin add "$PWD"
```

If the project is already on disk, run this in the project directory:

```sh
novadesk plugin add "$PWD"
```

On Windows, pass the actual path, for example `novadesk plugin add "D:/path/to/novadesk-beichenapi"`.

Reload or restart NovaDesk after installation. The package is not published to npm; install it from a local clone or GitHub checkout.

## Sign-in

```sh
novadesk plugin login beichenapi
```

The sign-in form asks only for an **API key**. The default endpoint is built in as `https://api.beichenapi.com/v1`; no Base URL, protocol, account name or extra headers are requested. The plugin queries the model catalog and usage with that key, and models appear in NovaDesk as `beichenapi/<model>`.

Every API key becomes an independent account. Multiple accounts may belong to the same site or different sites, and their keys, addresses and headers never mix.

### Overriding the default address

To connect an account to a different Beichen API deployment, set a default address in the plugin options:

```json
{"url": "https://api.beichenapi.com"}
```

`url`, `baseURL` and `baseUrl` are equivalent, with `url` taking precedence over `baseURL`. The value is only a default for accounts that have no saved site address; it never overrides an address already stored on an account. A deployment path prefix is supported, and the address may end in `/v1` or `/v1beta`.

### Named sites

To expose different groups as separate providers, configure `options.sites` (at most eight entries):

```json
{
  "sites": [
    {
      "id": "backup",
      "name": "Beichen backup site",
      "baseURL": "https://api.beichenapi.com",
      "protocol": "auto"
    }
  ]
}
```

Then sign in with `novadesk plugin login backup`; models appear as `backup/<model>`. A site `id` accepts lower-case letters, digits, `-` and `_`, must start with a letter or digit, is at most 40 characters, must be unique and cannot use the reserved value `beichenapi`. When omitted, it is derived from the host. The site address is fixed for that provider and does not change per account.

## Protocol support

The plugin covers the following four chat protocols. A vendor category is not a protocol, and the same model may be offered through different protocols by different sites.

| Model / vendor category | `protocol` value | Default endpoint |
| --- | --- | --- |
| DeepSeek, Kimi, GLM, Qwen, MiniMax, Grok and other compatible models | `chat-completions` (alias `openai-compatible`) | `/v1/chat/completions` |
| OpenAI GPT / Codex | `responses` (alias `openai`) | `/v1/responses` |
| Anthropic Claude | `anthropic` (alias `messages`) | `/v1/messages`, plus `/v1/messages/count_tokens` |
| Native Google Gemini | `gemini` (alias `google`) | `/v1beta/models/{model}:generateContent` / `:streamGenerateContent` |

The default `protocol: "auto"` recognizes Claude, GPT and Gemini from the model name (including prefixed names such as `anthropic/`, `openai/` and `google/`); everything else uses Chat Completions. Custom aliases may not be detected automatically, so use `modelProtocols` to specify them exactly:

```json
{
  "protocol": "auto",
  "modelProtocols": {
    "my-claude-alias": "anthropic",
    "my-gpt-alias": "responses",
    "my-gemini-alias": "gemini",
    "my-domestic-alias": "chat-completions"
  }
}
```

Custom deployment paths can be set through `apiPaths`. Values are site-relative paths without the final `messages`, `responses` or similar operation name:

```json
{
  "apiPaths": {
    "anthropic": "/antigravity/v1",
    "responses": "/openai/v1",
    "chat-completions": "/compatible/v1",
    "gemini": "/antigravity/v1beta"
  }
}
```

Protocols and paths merge across global, site and account `metadata` layers; unconfigured protocols keep their default paths. Catalog and usage queries still use `/v1/models` and `/v1/usage` at the site root.

## Configuration examples

Normal use only needs installation and sign-in; everything below is optional and intended for advanced setups. Paste the JSON into NovaDesk's plugin-options editor, or use `novadesk plugin options novadesk-beichenapi '<JSON>'` from the command line. A complete loadable example is in [examples/options.json](./examples/options.json).

### Global headers

```json
{
  "url": "https://api.beichenapi.com",
  "headers": {
    "X-Client": "novadesk-beichenapi",
    "X-Request-Source": "novadesk"
  }
}
```

Headers apply to usage, model discovery and inference requests. Omit them when not needed.

### Protocol-specific headers

```json
{
  "protocolHeaders": {
    "codex": { "originator": "codex_cli_rs" },
    "claude": { "anthropic-beta": "interleaved-thinking-2025-05-14" }
  }
}
```

`codex` aliases `responses` and `claude` aliases `anthropic`. These headers are attached only to inference requests, never to usage or model-discovery queries.

### Model filters, names and overrides

```json
{
  "modelNames": {
    "custom-vision": "My vision model"
  },
  "modelOverrides": {
    "custom-vision": {
      "limit": { "context": 128000, "output": 8192 },
      "capabilities": {
        "attachment": true,
        "toolcall": true,
        "input": { "image": true }
      }
    }
  },
  "excludeModels": ["unused-model"]
}
```

`modelNames` changes display names only, not the upstream model ID. `includeModels` / `excludeModels` match complete model IDs exactly and replace their layer; `modelOverrides` merges deeply but cannot change model identity, API addresses or account credentials. Overrides only apply to models the current key can already query; they never grant permissions.

### Header precedence and limits

Headers merge as **global `headers` < site `sites[].headers` < account `metadata.headers`**. Names are case-insensitive, later layers replace earlier values, and only names missing from the caller's request are filled. Authentication and transport headers such as `Authorization`, `X-API-Key`, `X-Goog-API-Key`, `Host`, `Content-Length`, `Connection` and `Transfer-Encoding` cannot be configured through extra headers; the plugin always uses the current account's API key. Header values must be strings without line breaks or NUL, and validation errors never echo the values.

### Query cache and diagnostics

```json
{
  "diagnostics": false,
  "query": {
    "timeoutMs": 15000,
    "effortsTimeoutMs": 15000,
    "modelsTtlMs": 60000,
    "usageTtlMs": 5000,
    "effortsTtlMs": 300000,
    "maxResponseBytes": 4194304
  }
}
```

`timeoutMs` and `effortsTimeoutMs` accept 1–60000 milliseconds; TTL values accept 0–3600000 milliseconds; `maxResponseBytes` accepts 1 byte through 64 MiB. `diagnostics: true` emits fixed event names, protocols, timings, counts and HTTP statuses, never account names, model names, site URLs, request/response bodies or header values.

## Plan, balance and usage

The plugin reads `GET /v1/usage` and maps the modes Beichen API returns:

| Mode | What NovaDesk shows |
| --- | --- |
| Subscription group | Plan name, expiry and configured daily/weekly/monthly quota windows |
| `quota_limited` | Key quota, 5-hour/24-hour/7-day rate-limit windows and key expiry |
| Balance group | Plan name and wallet balance (including zero) |

- Only the current key's group is shown; purchasable plans and admin endpoints are not queried.
- Reset times prefer the server's `daily_reset_at` / `weekly_reset_at` / `monthly_reset_at`. Without a weekly reset time the window falls back to start + 7 days; daily and monthly resets are never guessed.
- A balance has no time window, so it is displayed as a balance and does not participate in NovaDesk's usage-window routing.
- A 401 marks the account as requiring sign-in; a failed catalog query raises an error instead of falling back to another key, the host catalog or an old list.

## Model catalog and multiple accounts

Every sign-in adds one API key as an independent NovaDesk account. The plugin queries `GET /v1/models` with that key inside the account scope and keeps every valid model ID by default, including namespaced, non-chat and unfamiliar models.

- Supported pagination: a plain `data` list, `has_more` / `last_id` cursors, and `next` URLs. Pagination may only reach the same account's `/v1/models`; failures or oversized responses raise an error instead of returning a truncated list.
- Catalogs are isolated per key: models listed only for key A are sent by A, and after NovaDesk selects an account the request uses that account's own address, key and headers.
- A failed refresh never falls back to the host catalog, another account's catalog or an expired list. An ordinary catalog error briefly blocks that account's existing model sends and clears after a successful refresh.

## Per-account model routing

API keys in different groups may have different models. One account may only serve chat models while another only serves image models. The plugin queries `GET /v1/models` per account and hands each result to NovaDesk, which stores it per account (`accounts[].models` in `plugin-providers.json`). As a result:

- NovaDesk only sends a model's request to an account whose model list actually contains it; no manual switching is needed;
- chat models land on the chat account and image models on the image account automatically;
- an account that does not list a model is never asked for it, avoiding `404 model_not_found`.

Prerequisites:

- Each account's model list must have been fetched successfully at least once. If an account's `/v1/models` query failed, NovaDesk treats it as serving everything and may route requests to it incorrectly. Click "Refetch models" in NovaDesk's provider page to confirm both accounts' lists.
- When two accounts both serve a model, NovaDesk's routing strategy (order, usage, weight…) picks one; the plugin does not interfere.

## Automatic icons

With a configured site address, the plugin reads the home page's `<link rel="icon">` / `apple-touch-icon` while loading configuration and falls back to `favicon.ico` under the deployment prefix and at the origin root. An account discovers its icon in the background when its model list first loads, without blocking the catalog.

- Separate site providers have separate icons; the pooled `beichenapi` provider uses the first account whose models are loaded during this plugin instance, so later accounts cannot overwrite it.
- Icons reach NovaDesk as `data:image/…` URIs (PNG, JPEG, GIF, WebP, ICO, SVG); no downloaded files are written into the repository or package.
- Home-page and icon requests carry no API key, custom headers or cookies, contact only the configured origin, and never follow redirects or external CDNs.
- Each lookup shares a three-second timeout, a 512 KiB page limit and a 1 MiB image limit. Successes cache for one hour, failures for five minutes, and a failed refresh keeps the last icon without affecting models, usage or inference.

## Security boundaries

- Inference requests may only go to the same origin and configured protocol paths (including deployment prefixes) of the account's site. Redirects are rejected so keys and extra headers cannot be forwarded elsewhere.
- Site addresses reject URL usernames, passwords, query strings and fragments; use HTTPS in production.
- Extra headers are sent literally, with no environment-variable expansion or templating. Never commit secrets or write them into shell commands that record history.
- Header parsing, query errors and diagnostic logs never echo keys or header values.

## Development and tests

No dependency installation, compilation or development server is required:

```sh
npm run check       # node --check index.mjs
npm test            # Node's built-in test runner
npm pack --dry-run  # inspect the package contents
```

Tests need no API key, npm dependencies or Docker. They cover the four protocols, catalog pagination, header precedence and account isolation, plan/balance parsing, image-model classification and built-in endpoints, icon discovery, error and cache boundaries. Local tests are not a live Beichen API integration test.

Run `npm run hooks:install` once in a clone to enable the automatic patch-version bump in `.githooks/pre-commit`. Every commit should increase `package.json`'s version; use concise Chinese commit subjects.

## Publishing to GitHub (main branch)

The repository is <https://github.com/geekMus/novadesk-beichenapi>, and its default branch is `main`. First push:

```sh
git add -A
git commit -m "feat: Beichen API NovaDesk provider"
git branch -M main
git remote add origin git@github.com:geekMus/novadesk-beichenapi.git
git push -u origin main
```

For the `0.1.0` release, create a tag and GitHub Release from `main`:

```sh
git tag v0.1.0
git push origin v0.1.0
```

The package is not published to npm. GitHub users can clone the repository, or download the source and run `novadesk plugin add "$PWD"` in the project directory.

## License

This project is licensed under the MIT License; see [LICENSE](./LICENSE). `image.png` is the project icon asset, using the official Beichen logo for branding only.

This plugin is developed based on [sub2api-novadesk-plugin](https://github.com/FischelChern/sub2api-novadesk-plugin). Thanks to the original authors and contributors.
