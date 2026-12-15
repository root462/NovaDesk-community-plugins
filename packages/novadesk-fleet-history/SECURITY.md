# Security policy

This plugin handles a GitHub token and per-call usage data, so leaks matter.

## Reporting

Please **do not** open a public issue. Report privately through GitHub: **Security → Report a vulnerability** on this repository. Include what you found, how to reproduce it and what it exposes.

You should get a first reply within a week. Fixes are released as a new version and credited in the release notes unless you prefer otherwise.

## In scope

- Tokens or usage data leaking into logs, errors, the page, or the archive repo
- Writing outside the plugin's data dir
- Injection through options, query strings or archived rows into the page

## If your token leaked

Revoke it on GitHub right away, create a new fine-grained token limited to the archive repo, and replace `credentials.json` on each machine.
