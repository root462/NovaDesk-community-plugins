# Contributing

Thanks for helping. Bug reports, fixes and small features are all welcome.

## Workflow

1. Fork the repo and create a branch from `main`.
2. Make your change and add or update tests in `test/`.
3. Run `bun test`. All tests must pass.
4. Open a pull request and fill in the template. CI runs the tests on Linux, Windows and macOS; a PR can only be merged when CI is green.

Every change, including the maintainer's own, goes through a pull request.

## Ground rules

- **No real data.** Never commit real machine ids, machine or host names, domains, account names, repo names or tokens, not in code, tests, fixtures, screenshots or commit messages. Use placeholders such as `box-a` or `<owner>/<repo>`.
- **No hard-coded hosts, ids or repos.** Everything machine-specific comes from plugin options or the data dir.
- **Tokens stay out of options and logs.** Credentials are read from `credentials.json` or the environment, and redacted everywhere they could be printed.
- **The page works without script.** It is rendered on the server and works in a sandboxed frame; every interaction is a link or a GET form. The only script is the inline helper in `src/nav.mjs` (scroll position, loading skeleton, form submit), pinned by hash in the CSP; it must not fetch, use storage or the history API, and nothing may depend on it.
- **No new runtime dependencies** without discussing it in an issue first.
- Keep README.md and README.zh-CN.md in step when behaviour or options change.

## Versions and releases

The version is written in one place, `package.json`; the plugin reads it from there. Versions follow [Semantic Versioning](https://semver.org/), `MAJOR.MINOR.PATCH`:

| Change | Bump | Example |
|---|---|---|
| Fix, style, speed; nothing to learn or set up | PATCH, 0.4.0 → 0.4.1 | uneven heatmap rows, slow tab switches |
| New feature, tab or option | MINOR, 0.4.x → 0.5.0 | a new tab, a new chart |
| Options or archived data need a manual step | MINOR before 1.0, MAJOR after; say **Action needed** in the changelog | renamed option, new archive format |

- Every pull request that changes what ships (`index.mjs`, `hooks.mjs`, `page/`, `src/`) bumps the version in that PR and adds an entry to both `CHANGELOG.md` and `CHANGELOG.zh-CN.md`. Pull requests that only touch docs, tests or CI do not bump it. CI checks this.
- A version once released is never reused or changed.
- To release, the maintainer tags the merge commit on `main` with `vX.Y.Z`. The `release` workflow runs the tests, publishes that version to npm with provenance, and creates the GitHub release from the changelog entry.
- 1.0.0 comes when the plugin is feature-complete and in steady use.

## Commits

Short imperative subject (`Lock: take over a stale lock`), body explaining why if it is not obvious. One logical change per PR.

## Security issues

Do not open a public issue. See [SECURITY.md](SECURITY.md).
