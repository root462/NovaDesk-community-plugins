# Publication plan — review only / 发布计划，仅供审阅

No commands in this file have been executed against a remote repository.
本文件中的远程写入命令均未执行；需取得正式发布确认后再运行。

## Proposed metadata / 拟用信息

- Repository: `novadesk-model-audit`
- Visibility: public, required for GitHub topic discovery. Confirm before creation.
- Description: `Compare model output distributions through NovaDesk with whichmodel MMD, verified routes, and optional alerts.`
- GitHub topics: `novadesk-plugin`, `novadesk`, `model-audit`, `mmd`, `llm`
- Initial version/tag: `0.1.0` / `v0.1.0`
- License: MIT
- npm: optional and unapproved. The unscoped name is a proposal; npm account/name ownership still needs confirmation.

## 1. GitHub publication / GitHub 发布

Run from this prepared repository **only after approval**. Confirm that the
authenticated GitHub account is the intended owner before the first write.

```powershell
$owner = gh api user --jq .login
$repo = "$owner/novadesk-model-audit"
git status --short
git log --format='%h %s'
gh repo create $repo --public --source . --remote origin --description 'Compare model output distributions through NovaDesk with whichmodel MMD, verified routes, and optional alerts.'
git push -u origin main
git tag v0.1.0
git push origin v0.1.0
gh repo edit $repo --add-topic novadesk-plugin --add-topic novadesk --add-topic model-audit --add-topic mmd --add-topic llm
```

The topic enables the **Unofficial, on GitHub** discovery route. Indexing/caching can
delay visibility; this does not imply registry review or endorsement.
topic 路径标记为未经审核，存在索引与缓存延迟，不等于社区 registry 收录。

## 2. Optional npm publication / 可选 npm 发布

Only if npm publication is separately approved and account/package ownership is
confirmed. `npm whoami` is a read-only check; authenticate manually if needed.

```powershell
npm whoami
npm view novadesk-model-audit name version repository
# If already owned by someone else, stop and choose an authorized scoped name.
# A 404 means no public package was found; it is not a reservation.
npm pkg delete private
# Set package.json name/repository to the approved values if they changed.
# Step 1 already published v0.1.0; publish changed npm metadata as v0.1.1.
npm version patch --no-git-tag-version
git add package.json
git commit -m 'Prepare approved npm publication'
git tag v0.1.1
git push origin main v0.1.1
npm pack --dry-run
npm publish --access public
npm view novadesk-model-audit dist-tags.latest repository
```

Do not publish to npm while `private:true` remains set. If npm metadata changes after
the first Git tag, use a new package version/tag for the changed artifact; never move
an already-published tag. The topic route can be used without npm.

## 3. Registry PR / 社区收录 PR

**Requires a usable npm latest first.** Confirm the final npm name in
`registry-entry.json`. The registry PR is a separate external action requiring approval.
以下会创建 fork 和 PR，必须等正式确认，不属于本轮已做工作。

```powershell
$release = (Get-Location).Path
$owner = gh api user --jq .login
$market = Join-Path (Split-Path $release -Parent) 'novadesk-plugins-submission'
gh repo fork novadesk-community/plugins --clone=false
git clone "https://github.com/$owner/plugins.git" $market
Set-Location $market
git remote add upstream https://github.com/novadesk-community/plugins.git
git fetch upstream main
git switch -c add-model-audit upstream/main
$registry = Get-Content registry.json -Raw | ConvertFrom-Json
$entry = Get-Content (Join-Path $release 'registry-entry.json') -Raw | ConvertFrom-Json
if ($registry.plugins.package -contains $entry.package) { throw 'Package is already listed; review an update instead.' }
$registry.plugins = @($registry.plugins) + @($entry)
$text = ($registry | ConvertTo-Json -Depth 100) + "`n"
[IO.File]::WriteAllText((Join-Path $PWD 'registry.json'), $text, [Text.UTF8Encoding]::new($false))
bun install
bun run check
git diff --check
git diff -- registry.json
# Restore upstream formatting and keep the diff to one entry before continuing.
git add registry.json
git commit -m 'List NovaDesk Model Audit'
git push -u origin add-model-audit
@'
Adds an independently maintained page plugin for configurable model-distribution comparisons.

- Uses the original pinned whichmodel MMD equality test.
- Verifies NovaDesk usage routes, exposes daily request caps and optional alerts.
- Requires Python 3.11+ and separately installed locked dependencies.
- Sends 500 model requests per configured pair per normal run.
- Automatic provider disabling is off by default.
- MIT licensed; README available in English and Chinese.

Validation: add the actual test results, npm latest URL, and port-check results before submitting.
'@ | Set-Content -LiteralPath model-audit-pr-body.md -Encoding utf8
gh pr create --repo novadesk-community/plugins --base main --head "$owner`:add-model-audit" --title 'List NovaDesk Model Audit' --body-file model-audit-pr-body.md
```

The monorepo's CI checks include npm availability and default port conflicts.
Do not treat this local draft as a passed upstream CI run. If the upstream default
branch changes, use its actual branch name. If the fork already exists, reuse it.

## Decisions still needed / 待确认事项

1. Confirm repository name and public visibility. A private repository will not be publicly discovered.
2. Choose GitHub-topic-only publication, or also npm plus the registry PR.
3. If npm is desired, confirm npm identity, available package name and publication ownership.
4. Confirm the initial `v0.1.0` release. Screenshots are not a universal listing requirement
   in the reviewed rules; a sanitized screenshot can be added later if desired.

No remote repository, push, tag publication, npm publication, issue or PR has been
performed during preparation. 本轮只准备本地材料，未做上述外部写操作。
