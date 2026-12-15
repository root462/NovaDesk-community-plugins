# Compliance Policy

English | [简体中文](./COMPLIANCE.zh-CN.md)

Every compliance boundary in this repository is hardcoded and frozen with `Object.freeze()` in [`compliance.mjs`](./compliance.mjs). No runtime option, environment variable, or caller can weaken these guards, and unit tests assert them on every run.

## Official Terms References

- **Google Antigravity Additional Terms of Service**: https://antigravity.google/terms
- **Google Terms of Service**: https://policies.google.com/terms
- **Google Privacy Policy**: https://policies.google.com/privacy
- **Google Antigravity Community**: https://discuss.ai.google.dev/c/antigravity/64

> Last reviewed: `2026-12-09` (`TERMS_REFERENCES.reviewedDate` in [`compliance.mjs`](./compliance.mjs)).

### Relevant Clause (`https://antigravity.google/terms`)

> Do not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to:
> (a) using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software, tools, or services outside the official Antigravity runtime;
> (b) modifying or bypassing the Antigravity runtime, or repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend; or
> (c) sharing, pooling, or reselling individual entitlements across multiple users.
> However, running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode, or configuring it through supported customization and extension mechanisms (such as custom agents, MCP servers, skills, rules, hooks, plugins, or supported prompt extensions)—is permitted. Violations may result in suspension of your Antigravity access with an appeal path for re-enablement. This will have no impact on your broader Google account.

## Hardcoded Enforcement

| Risk | Terms Basis | Hardcoded Guard | Source |
| --- | --- | --- | --- |
| Credential / OAuth token extraction | Clause (a) | Zero credential access: never reads `~/.gemini`, Keychain/DPAPI, OAuth token files, or token env vars. Cache stores only usage percentages and timestamps. | [`usage.mjs`](./usage.mjs) |
| Model proxying / inference backend | Clause (b) | Read-only only: `models` and `auth.loader()` always return frozen `{}`. | [`compliance.mjs`](./compliance.mjs), [`index.mjs`](./index.mjs) |
| Runtime bypass or private endpoints | Clause (b) | Executes only `execFile(..., ["usage", "--json"], { shell: false })` against the unmodified local `agy` binary. Zero direct HTTP calls. | [`compliance.mjs`](./compliance.mjs), [`usage.mjs`](./usage.mjs) |
| Account sharing / pooling | Clause (c) | Single local default `agy` CLI only; no multi-account pooling or sharing. | [`index.mjs`](./index.mjs), [`usage.mjs`](./usage.mjs) |
| Polling abuse | Anti-abuse clause | Hard **120s** minimum refresh interval, single in-flight deduplication, and `120s -> 240s -> 480s -> 600s` failure backoff. | [`compliance.mjs`](./compliance.mjs), [`usage.mjs`](./usage.mjs) |
