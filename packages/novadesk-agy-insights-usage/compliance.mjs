// Hardcoded compliance policy for Google Antigravity Additional Terms of Service.
// Every value here is frozen so neither runtime options nor callers can weaken it.

export const TERMS_REFERENCES = Object.freeze({
  antigravityAdditionalTerms: "https://antigravity.google/terms",
  googleUniversalTerms: "https://policies.google.com/terms",
  googlePrivacyPolicy: "https://policies.google.com/privacy",
  antigravityCommunity: "https://discuss.ai.google.dev/c/antigravity/64",
  reviewedDate: "2026-12-09",
});

export const COMPLIANCE = Object.freeze({
  providerId: "agy-usage",
  providerName: "Antigravity",
  // Non-secret sentinel stored in NovaDesk's plugin-auth slot only to activate the Overview card.
  localSentinelKey: "local-agy-cli-readonly",
  // Only the unmodified official `agy` binary with fixed read-only flags is ever executed.
  allowedBinaryName: "agy",
  allowedArgs: Object.freeze(["usage", "--json"]),
  // Hard floor between official CLI invocations (2 minutes) to prevent polling abuse
  // even when NovaDesk Overview auto-refresh is set to 5 seconds.
  minRefreshIntervalMs: 120_000,
  errorBackoffBaseMs: 120_000,
  errorBackoffMaxMs: 600_000,
  execTimeoutMs: 15_000,
  maxStdoutBytes: 512 * 1024,
  // Read-only usage plugin: zero models exposed, zero inference proxying.
  emptyModels: Object.freeze({}),
  emptyLoaderConfig: Object.freeze({}),
});
