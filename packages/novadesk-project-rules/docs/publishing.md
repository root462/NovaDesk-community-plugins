# GitHub and NovaDesk Discover

Checked against the official implementation on 2026-11-27. The owner approved the public `liangddyy/novadesk-project-rules` repository and MIT license. Only GitHub topic discovery is selected: do not submit a community-registry PR or publish to npm. Repository creation, push, topic assignment, Actions and actual Discover appearance are separate states and must each be verified rather than inferred from this document.

## Selected route

### GitHub-discovered, unreviewed

1. Use the **public, non-fork, non-archived** [liangddyy/novadesk-project-rules](https://github.com/liangddyy/novadesk-project-rules) GitHub repository. If the owner/name changes, update `repository`, `homepage` and `bugs` in `package.json` first.
2. Commit and push the repository root, not just the original planning baseline and not the hidden `.worktrees/` folder. On the default branch, the root `package.json`, its `main: index.mjs` and `page/index.html` must all exist.
3. Set the **GitHub repository topic** `novadesk-plugin` in the repository's About settings. This is a GitHub setting; adding an npm keyword is not equivalent.
4. Keep both npm keywords `novadesk-plugin` and **`novadesk-page`**. The latter classifies a page with its own `main` runtime as a page instead of another plugin kind. The existing entry modules need no build step.
5. Wait for GitHub indexing and NovaDesk's cached discovery to update, then inspect the GitHub/unreviewed section of Plugins → Discover. The current implementation caches complete results for about ten minutes; network/indexing failures can delay listing. Topic assignment does not guarantee immediate display or official endorsement.
6. Check the installation from a clean, isolated NovaDesk configuration. The GitHub installation command is:

   ```powershell
   novadesk plugin add github:liangddyy/novadesk-project-rules
   ```

An npm release is not required for this route. The package's `private: true` blocks accidental npm publishing, not GitHub installation or topic discovery. A private **GitHub repository**, however, is not included by public topic discovery.

Git installation uses NovaDesk's `bun add --ignore-scripts` flow. Keep runtime packages as ordinary pinned `dependencies`; a `bundledDependencies` declaration without actual Git-tracked bundles causes Bun to skip their installation. No install/prepare build script may be required. Before pushing, run `npm run check:install` with Bun available (or `BUN_BIN` set). It installs a temporary Git snapshot into an independent consumer, not into the user's NovaDesk configuration. Version 0.1.5 also resolves browser assets through ESM package resolution so shared/hoisted dependencies work. Its tarball is not a standalone dependency bundle.

## No community submission

The community's curated list is separate from GitHub discovery. The owner explicitly chose not to submit a PR to [novadesk-community/plugins](https://github.com/novadesk-community/plugins). No registry entry, organization-scoped package or endorsement is needed for the selected topic route.

Do not rename the installed package to `@novadesk-community/...` or claim community ownership, official review or endorsement.

## License and npm protection

The plugin is licensed under [MIT](../LICENSE), as approved by the owner. npm publication remains blocked with `private: true` because the selected distribution is GitHub. Do not remove that protection or publish to npm without separate approval. Dependency licenses in [third-party notices](../THIRD_PARTY_NOTICES.md) remain separate.

## Local Git handoff

The existing baseline commit is preserved, with the complete implementation and public-facing files at the main repository root. Commit the reviewed staged implementation and MIT grant before pushing; no history rewrite or force push is required. The existing hidden worktree/live installation remains ignored and untouched.

The default branch can be chosen when publishing; Discover reads the repository's declared default branch and does not require it to be named `main`. The verification workflow supports pushes and pull requests without hardcoding a branch name.

## Before declaring publication successful

- Verify the repository is public, not a fork/archive, with the intended default branch and topic.
- Verify a fresh checkout contains root source/manifest and installs dependencies from its lockfile.
- Run tests, contract validation and package inspection. Inspect source staged for GitHub separately from the runtime tarball.
- Never push `.test-artifacts`, real project rules, local configuration, tokens, runtime readiness, `node_modules`, `release` copies or tarballs.
- Verify the approved MIT file is present and both manifest and lockfile identify MIT; preserve dependency license files.
- After pushing, check the actual GitHub Actions result and actual Discover card; local tests and metadata alone do not prove either.
- Native Console/CSP and real Explorer-window acceptance are still outstanding as documented in [acceptance](acceptance.md). Do not describe the release as having passed every native gate.

## Official references

- [NovaDesk plugin reference](https://usenovadesk.ai/docs/plugins)
- [GitHub discovery implementation](https://github.com/yetone/novadesk/blob/main/internal/plugin/github.go): topic, default-branch manifest/entry, page keyword, fork/archive filters and caching.
- [Community README: market and publishing](https://github.com/novadesk-community/plugins#the-market)
- [Community registry](https://github.com/novadesk-community/plugins/blob/main/registry.json)
