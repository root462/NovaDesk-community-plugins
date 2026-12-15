# Changelog

## 0.1.0 - 2026-12-03

### Security

- Plugin options are read from the switches the manifest declares. `baseOrigin` and `dataDir` are
  code-level seams only, so a config handed to the plugin cannot point the API key at another host
  or move `accounts.json` somewhere it gets committed.
- Upstream calls refuse redirects, and the loader pins every request to the configured origin
  instead of trusting the incoming URL.
- A failed credential write removes its temporary file instead of leaving a copy behind.

### Added

- Provider `ccode` exposing `ccode/<model>` from `https://api.ccode.si/v1`, with the runtime
  `User-Agent: Bun/1.4.2` the free tier requires and a loader that rebuilds every request against
  the fixed origin instead of trusting the incoming URL.
- Multi-account store in `accounts.json` under `~/.novadesk-ccode` (`0600` on POSIX), with
  hash-derived account ids, in-place updates on re-add, unique labels, and masked prefixes
  everywhere outside the file.
- Paste-key login that accepts several keys in one prompt, validates each with `GET /v1/key`
  before writing, and stores nothing when any key fails.
- Per-account limits discovered from `GET /v1/key` (cached 5 minutes): a 1 minute sliding window
  over request starts plus a concurrency semaphore held from dispatch to stream end.
- 429 handling with `retry-after` (61 second fallback) and a two-retry policy for 502
  `api_error` upstream outages.
- Account pooling: `off`, `round-robin` and `least-used`, each account still gated by its own
  limiter.
- Usage card merging `GET /v1/key` and `GET /v1/usage`: free pool derived as
  `$10 - spend this month`, paid credits, top-ups, spend today/7d/30d, live rpm and slot windows,
  spend cap and key expiry, and the remaining pool as the card's balance.
- Catalog from `GET /v1/models` with a 60 second cache, reasoning efforts exposed as variants,
  per-model `cost` read from `pricing`, a `free tier` tag on the free-plan variants,
  `claude-*` routed to `@ai-sdk/anthropic`, and a 2026-12-03 snapshot fallback stamped with
  `novadesk.fellBack`.
- End-to-end harness against a local mock of `api.ccode.si` covering login, catalog, streaming,
  Anthropic Messages, window and slot bursts, 429 backoff, 502 retry, 401 guard, round-robin
  rotation and both usage cards, writing JSON and Markdown artifacts.
- Limiter window math and pool rotation unit tests.
- Plugin icon redrawn from the site's own mark: the 16x12 pixel ghost in `#7b6cf6` with an
  `#ada5ff` highlight, taken from `ccode.si/favicon.svg` and the site header.
