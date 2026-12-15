# Repository Guidelines

## Project Structure

This is a dependency-free NovaDesk provider plugin for **Beichen API (北辰 API)**, the relay station at <https://beichenapi.com>. It is developed based on [sub2api-novadesk-plugin](https://github.com/FischelChern/sub2api-novadesk-plugin). It uses Node.js 20+ and native JavaScript ES modules.

- `index.mjs`: the only plugin entry point. It contains account authentication, built-in and configured site addresses, four-protocol request routing, model discovery and image-model classification, usage/plan conversion, request headers and automatic icon discovery.
- `test/plugin.test.mjs`: authentication, account naming, request headers, protocol identity, request-body compatibility, usage mapping and loopback HTTP integration.
- `test/discovery.test.mjs`: paginated model catalogs, model metadata, query caching, error recovery and multi-account isolation.
- `test/protocols.test.mjs`: protocol selection, aliases, custom API paths, built-in endpoints and the `examples/options.json` fixture.
- `test/speeds.test.mjs`: reasoning levels, service tiers, native fast parameters and legacy speed-ID migration.
- `test/metrics.test.mjs`: JSON/SSE usage and cache fields, pricing overrides and streaming passthrough.
- `test/icons.test.mjs`: site icon discovery, caching, limits and credential isolation.
- `test/package.test.mjs`: published package metadata, icon asset and MIT license attribution.
- `test/version.test.mjs`: the commit hook that increments the patch version.
- `README.md` / `README.en.md`: Chinese and English user documentation; keep both synchronized when behavior changes.
- `AGENTS.md`: this file.
- `CHANGELOG.md`: release notes.
- `examples/options.json`: advanced options example loaded by `test/protocols.test.mjs`. Keep it key-free, and every `sites[]` entry must include a valid `baseURL` because the test loads each site as `BeichenApiSiteN`.
- `image.png`: project icon asset (official Beichen logo).
- `scripts/bump-version.mjs`, `.githooks/pre-commit`: automatic patch-version bump for commits.

## Provider Contract

- Provider ID: `beichenapi`; display name: `北辰 API`.
- Built-in endpoint: `https://api.beichenapi.com/v1` (the root is `https://api.beichenapi.com`; protocol paths are appended by `DEFAULT_PATHS`).
- The default endpoint needs no sign-in Base URL prompt. `options.url`, `options.baseURL` or `options.baseUrl` may override the default for accounts without a saved address.
- Four protocols: `chat-completions` (`/v1/chat/completions`), `responses` (`/v1/responses`), `anthropic` (`/v1/messages`) and `gemini` (`/v1beta`). Keep `DEFAULT_PATHS` and `PROTOCOLS` aligned with the SDK packages they name.
- Up to eight optional `sites` entries become independent providers through `BeichenApiSite1`–`BeichenApiSite8`. Site IDs cannot equal `beichenapi`.

## Coding Style

Match the existing `.mjs` files: two-space indentation, double-quoted strings, and no statement-ending semicolons. Use `camelCase` for helpers and variables, uppercase constants, and the established `BeichenApiPlugin` / `BeichenApiSiteN` export names. Prefer native Node and Web APIs over dependencies. No formatter or linter is configured.

**Do not declare `maxConcurrency`.** NovaDesk treats it as a local cap on simultaneous requests per account (auth hook, else `package.json` `novadesk.maxConcurrency`). 北辰 API enforces the account's own quota, so the plugin leaves it unset and lets users set it in NovaDesk if they want a local limit.

**Export only plugin functions.** NovaDesk treats every exported function as a provider plugin. Keep helpers private and preserve the pooled provider plus the eight optional site exports; do not add utility exports.

## Model Capability Rules

A relay lists bare ids, so capabilities come from three places, in this order: the relay's own `input_modalities` when it gives one, the plugin's **family tables** (`VISION_MODELS_RE`, `PDF_MODELS_RE`, `AUDIO_MODELS_RE`, `IMAGE_FAMILY_RE`, `VIDEO_FAMILY_RE`), and nothing at all.

- **Never write an ability the model doesn't have.** An omitted flag means "the vendor didn't say" and lets NovaDesk fill it from models.dev; an explicit `false` is the plugin *denying* it. Both are wrong answers the user sees as a broken screenshot or a 400.
- Key the tables by **family prefix**, never by single model ids: vendors ship versions faster than a plugin releases (`gpt-6.2-astra` must fit a rule written for `gpt-6`).
- Read what the relay declares before guessing: `input_modalities`, `reasoningEfforts` (xAI's shape), `output_modalities`, `type`.
- When NovaDesk's own rules change (`DrawsID`, `ImagesAPI`, `FilmsID`, `namesVideo` in `internal/catalog/catalog.go`), update `IMAGES_API_KEYWORDS` and `VIDEO_WORD_RE` with them.
- `tests/image-models.test.mjs` holds the precedence: relay modalities beat the table, the table beats silence.

## Image Model Rules

Image-model classification follows NovaDesk's Images API keyword list plus explicit image metadata:

- `imagesAPIModelId` uses NovaDesk's own Images API keyword list (`internal/catalog/catalog.go`): `gpt-image`, `chatgpt-image`, `dall-e`, `imagen`, `imagine`, `qwen-image`, `wanx`, `wan2`, `seedream`, `cogview`, `flux`, `stable-diffusion`, `sdxl`, `kolors`, `hidream`, `sensenova-u1`, `hy-image`, `h3-image`. Keep this list aligned with the host rather than adding generic words such as `image` alone.
- `CHAT_IMAGE_RE` keeps chat-response image families, currently `gemini-*-image` and `gpt-5-image`, out of the image-generation catalog.
- `imageAPIModel` also honors explicit metadata: `type` of `image`, `image.batch.model` or `image_generation`; `output_modalities` containing `image` but not `text`; or `capabilities.output.image === true`.
- Video models (IDs containing `video`, `t2v`, `i2v` or `sora`) are never image models. Image models must expose exactly one output modality: `output.text = false` and `output.image = true`, with reasoning, tool calls and temperature disabled and variants cleared. They may accept an input image for edits.
- Do not synthesize image model IDs (for example `*-fast` variants) and do not ship a skill. Beichen API serves `gpt-image-*` through the OpenAI Images API; NovaDesk's native image-generation UI consumes the catalog entries.
- Update the classification only together with tests when NovaDesk's host-side rules change.
- Image models inevitably appear in BOTH the provider catalog and NovaDesk's image-model list. This is NovaDesk's design: `pluginCatalog` keeps anything whose outputs include text/image/video, and `Drawers()` derives the image list from that same catalog. Never try to hide image models from the catalog to clean up the chat list — that also removes them from `Drawers()` and breaks image generation. Documented for users in both READMEs.

## Per-account model routing

The plugin reports each account's own `/v1/models` result; NovaDesk stores it per account and only routes a model to accounts that list it. Keep it that way: never merge account model lists, never fall back to another account's catalog, and never return a shared list for a specific account (see `models()`, `catalogKey`, and the per-scope caches). A failed query must surface as an error rather than a broad list, because a broad list makes NovaDesk route models to an account that cannot serve them.

## Build, Test and Development Commands

No dependency installation, compilation or standalone development server is required.

- `npm run check`: syntax-check `index.mjs`.
- `npm test`: run the suite through Node's built-in test runner.
- `npm pack --dry-run`: inspect package contents without creating a release archive.
- `npm run hooks:install`: enable the repository's automatic patch version bump in a clone.
- `novadesk plugin add "$PWD"`: register this local directory in an installed NovaDesk client.
- `novadesk plugin login beichenapi`: configure an account for manual integration testing.

## Testing Guidelines

Use `node:test`, `node:assert/strict` and test-scoped fetch mocks. Add descriptive `test("behavior", ...)` cases in the matching `test/*.test.mjs` file for behavior changes, covering failure paths and account isolation alongside success cases. No numeric coverage threshold is configured. Loopback tests may explicitly skip when local listening is prohibited. Live NovaDesk/Beichen API verification stays separate; never require real credentials in automated tests.

## Commit and Pull Request Guidelines

Use concise Chinese commit subjects describing one focused change. Every commit must increase `package.json`'s version; enable `.githooks/pre-commit` with `npm run hooks:install` before committing. The hook increments the patch version relative to HEAD unless a higher version is already staged, and refuses unstaged package changes. Do not skip the hook or create a separate version-only commit for an ordinary change. Pull requests should explain behavior changes, link relevant issues, list validation commands and results, and update both READMEs plus `CHANGELOG.md` where appropriate.

## Security and Configuration

Never commit API keys, real endpoints with embedded credentials or sensitive headers. Preserve case-insensitive header precedence (global < site < account), account credential isolation, same-origin destination validation and redirect rejection. Validation errors and diagnostics must not expose header values or gateway response bodies. Use HTTPS for production sites.
