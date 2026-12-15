# Bundled sources

- Pi `e456b5e5da54effd788ba16e93c68b6835f8879a` for OAuth, the model catalog, and the Interactions API. [Source](https://github.com/earendil-works/pi/commit/e456b5e5da54effd788ba16e93c68b6835f8879a)
- NovaDesk `v0.1.6037` for Anthropic Messages conversion and the OAuth callback page. [Source](https://github.com/yetone/novadesk/tree/v0.1.6037)

Run `npm ci --ignore-scripts` in the Pi checkout, then run `bun run build:vendor /path/to/pi /path/to/novadesk` from the plugin root. Use `bun test` to verify the bundle.
