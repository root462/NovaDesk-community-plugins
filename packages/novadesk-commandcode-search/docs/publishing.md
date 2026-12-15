# Publishing and community submission

Checked against the live official documentation on 2026-10-18.

## Independent repository

NovaDesk accepts a local folder, npm package or Git repository. This repository has
`package.json` and its runnable entry at the root, with no build step.

The public repository is [wanglz111/novadesk-commandcode-search](https://github.com/wanglz111/novadesk-commandcode-search),
with the GitHub topic **`novadesk-plugin`**.
NovaDesk discovers it under **Plugins -> Discover -> Unofficial, on GitHub**,
normally within ten minutes. This is an unreviewed listing, not community approval.
Forks and archived repositories are excluded. Do not claim the community npm scope.

The repository URL is recorded in `package.json.repository`. Users can install
from GitHub or a checkout before npm publication. The code has passed two isolated live NovaDesk tests; broader
platform coverage and upstream review are still pending.

## Independent npm package

Check ownership/availability of `novadesk-commandcode-search` on npm before using
that name. It is a proposed name, not reserved by this repository.

```sh
npm test
npm pack --dry-run
npm publish --access public
```

Publish under a name you own, with your own npm credentials and 2FA. The keywords
include `opencode` and `provider`/`opencode-plugin` so NovaDesk's npm search can find
it. GitHub discovery prefers npm installation once the npm package's `repository`
points to that GitHub repository. Publish only the files in `package.json.files`;
no CLI, credentials, logs or local evidence belongs in the tarball.

## novadesk-community/plugins

For a reviewed community package:

1. Add the package at `packages/commandcode-search/` in a fork of the community
   repository, including its tests. Use the provider-package naming convention:
   `@novadesk-community/opencode-commandcode-search-auth`.
2. Update `repository` to the community repository and its package directory.
   Keep provider id `commandcode-search`, separate from the existing chat provider.
3. Add a provider entry to `registry.json`. A draft follows.
4. Add a row to the repository README and run `bun test` and
   `bun scripts/check.mjs commandcode-search` in its sandbox HOME.
5. Open a PR describing the separate CLI requirement, Linux-only support, API
   stability limits, isolation and test results. Inclusion is subject to review.

```json
{
  "package": "@novadesk-community/opencode-commandcode-search-auth",
  "name": "CommandCode DeepSeek Search",
  "providers": ["commandcode-search"],
  "community": true,
  "summary": {
    "en": "DeepSeek web search through your CommandCode plan. Requires Linux, bubblewrap and the official CLI.",
    "zh": "通过 CommandCode 套餐使用 DeepSeek 联网搜索；需要 Linux、bubblewrap 和官方 CLI。"
  }
}
```

A merged version bump on community `main` runs its release workflow. It packs
tarballs to `dist`, with SHA-512 values in `index.json`. NovaDesk >=0.1.1243 can use
that distribution when npm lacks a community version. The community npm
organization's owner handles first publication and trusted-publisher setup;
contributors do not need access to that organization to submit a PR.

This repository has no npm/GitHub credentials or automatic publish workflow.

## References

- [Official plugin contract and publishing](https://usenovadesk.ai/docs/plugins#publish)
- [Hosted search provider hook](https://usenovadesk.ai/docs/plugins#searches)
- [Community contribution and market instructions](https://github.com/novadesk-community/plugins#the-market)
- [Community package conventions](https://github.com/novadesk-community/plugins#writing-a-package)
- [PR checks](https://github.com/novadesk-community/plugins/blob/main/.github/workflows/pr.yml)
- [Publishing workflow](https://github.com/novadesk-community/plugins/blob/main/.github/workflows/publish.yml)
