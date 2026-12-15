# Contributing

Small, focused fixes and reproducible bug reports are welcome. Explain the user-visible problem and expected result before proposing a large change.

Use Node.js 22 and Windows x64 for the Codex integration. The repository has no npm dependencies; do not add a lockfile or install dependencies just to run the existing checks.

~~~sh
npm run check
npm test
~~~

For UI or launcher changes, also describe the manual scenario you exercised in NovaDesk and the Codex Store version used. Keep checks focused on affected behavior. Never commit generated connection credentials, local themes, logs, runtime binaries, or personal diagnostics. Retain upstream license notices and document deliberate changes to vendored behavior.

Pull requests should state the problem, resulting behavior, relevant checks, and compatibility limitations. Do not include private paths, tokens, conversation contents, or unredacted screenshots.

Maintainers: commit the release version and contents first, then run `node scripts/package-release.mjs` on Windows x64. The tool packages committed HEAD, verifies/prepares the pinned runtime with `scripts/ensure-node.ps1`, validates offline extraction, and writes two ZIPs plus SHA256SUMS beside the repository. The source ZIP excludes local runtime and generated state; the offline ZIP adds only verified node.exe and its LICENSE. Review release assets before publishing them. Do not package a working directory by hand.
