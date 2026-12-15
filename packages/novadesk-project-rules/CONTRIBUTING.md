# Development

The repository root is the source and future Git submission entry point. A fresh checkout must have `package.json`, `index.mjs`, `src/` and `page/` directly at its root; no build output is required to import the plugin.

## Prerequisites and checks

- Windows with a local fixed NTFS test directory, or macOS with a local APFS/HFS+ test directory for write tests.
- Node.js 22.18.0 and npm; browser regressions use installed Google Chrome in a separate headless profile.
- NovaDesk is not required for the automated fixture suites. Native acceptance is a separate activity.

```sh
npm ci --ignore-scripts --registry=https://registry.npmjs.org/
npm run check:contract
npm run test:coverage
npm run check:install
npm run check:package
```

The GitHub workflow covers Windows and macOS and installs Chrome only on its disposable runners. Do not install/replace a contributor's browser automatically. If Chrome is absent locally, arrange its installation separately before running the browser suites. CI has no npm publication, GitHub release, repository-write or production-deployment step. Check the actual Actions run for the commit being released; local verification is not evidence that a remote run passed.

`check:install` requires Git and Bun on PATH, or `BUN_BIN` pointing to NovaDesk's managed Bun executable. It copies tracked working-tree files to a temporary Git repository, commits only that disposable fixture, and installs it into a separate temporary consumer with `bun add --ignore-scripts`. Runtime dependencies must be downloaded normally; do not declare `bundledDependencies` without committing actual bundles. The smoke imports the installed plugin and checks bootstrap and both browser ESM modules under Bun. The regular browser suite separately verifies a hoisted installation and sanitized preview. Neither check uses the real NovaDesk configuration. A tarball extraction alone is not a complete installation; its ordinary dependencies still need installing.

On this macOS validation machine, PATH Bun 1.2.18 cannot resolve the disposable Git installation. Use NovaDesk's managed Bun instead, for example `BUN_BIN="$HOME/.cache/novadesk/bun/1.4.2/novadesk-bun" npm run check:install` when that executable exists. The smoke also creates and saves an anonymous rule document under Bun to verify native filesystem support. Do not upgrade or replace the user's global Bun automatically.

Tests create and clean up exact anonymous fixture paths. Do not use a discovered project or a real NovaDesk configuration as a write fixture. Never commit `page/runtime-*.js`, `.test-artifacts/`, `release/`, dependencies, environment files or plugin state. Keep a failed/incomplete native check unverified rather than substituting browser evidence.

## Git and local installation

An existing hidden worktree and its ignored `release/project-rules` directory may still back a local NovaDesk installation. They are intentionally preserved during repository preparation. They are not part of the GitHub repository and should not become a second development source. Continue edits at the repository root. Do not delete the old worktree while NovaDesk still points to it; switching or uninstalling that local installation is a separate explicit step.

Inspect `git diff --cached` before committing. Keep changes scoped and never rewrite published history or publish npm packages implicitly. The owner-approved publication route is a public GitHub repository with the `novadesk-plugin` topic, without a community-registry submission PR. The project uses [MIT](LICENSE); publication details are in [publishing](docs/publishing.md).
