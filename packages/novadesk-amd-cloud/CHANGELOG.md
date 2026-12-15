# Changelog

## 0.1.1 - 2026-12-04

- International site (TokenLab): capture the server-side rate-limit headers (`x-ratelimit-*-user-budget-usd`) from every chat response — streaming and non-streaming — and persist them per account. The quota window now shows the **official remaining points** (includes usage made before the plugin was installed) with the period reset time; the local `usage.cost` estimate stays as a cross-check in the description.
- Fixed a rounding bug that zeroed out tiny percentages (`used` below 0.005%); percentages now keep 4 decimal places.
- Fixed `num(null)` coercion that could record a missing `remaining` header as 0.
- `labFetch` now resolves `input.url` when the host passes a `Request` object instead of a URL string.
- Model catalog caching with 60s TTL, shared in-flight refreshes, and Retry-After honoring (PR #1 by @Ethereal49).

## 0.1.0 - 2026-11-13

- Initial release of `novadesk-amd-cloud`.
- Adds two providers in one plugin: `amd-cloud` (AMD Radeon Cloud, CN) and `amd-cloud-lab` (AMD TokenLab, international).
- API key sign-in for both sites, live chat-model catalog fetch with static fallbacks, direct OpenAI-compatible chat completions.
- CN site: rolling 24h quota window via `/v1/usage` with pts display.
- International site: local point-consumption estimate from response `usage.cost`, profile-page guidance for authoritative balance and renewal.
- Zero runtime dependencies; Node test suite included.
