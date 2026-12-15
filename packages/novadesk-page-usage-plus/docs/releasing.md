# 发版（维护者）

> README 只放使用者关心的内容，这份是给维护自己的。

推 tag 就上线，中间没有人工批准。闸门只剩一道：CI 先跑测试，测试挂住就不发布。

安全边界靠三样东西，不是靠点确认：

- **OIDC 短期令牌** —— 仓库和 Actions 里不存任何 npm token，跑完即失效。
- **Sigstore 存证** —— `--provenance`，包页能看到它由哪个 commit、哪个工作流构建。
- **测试闸门** —— `node --test` 在工作流里发布之前，失败即停。

## 正常发版

```sh
node --test test/*.test.mjs   # 本地先过一遍（CI 还会再跑，TZ=UTC 也要过）
npm version patch             # 自动 commit + 注记 tag
git push --follow-tags        # → publish.yml → 直接发布
```

## 为什么不用「暂存 + 批准」

npm 的默认推荐是 `npm stage publish` 暂存 + 维护者用 2FA 批准，最安全，但每次发版都要人点一下。本仓库在 npm 侧的 trusted publisher 把 **Allowed actions** 勾了 `npm publish`，所以 CI 直接发。

想退回带人工批准的模式：

1. npm 包页 → **Settings** → **Trusted publishing** → 该连接里取消 `npm publish`，只留 `npm stage publish`
2. `publish.yml` 里 `npm publish --provenance` 改回 `npm stage publish --provenance`
3. 之后每次发版补一步批准（本机 npm 11.13 没有 `stage`，用 npx 拿新版）：

   ```sh
   npx -y npm@latest stage list
   npx -y npm@latest stage approve <stage-id>
   ```

## 三个坑

- `--follow-tags` **只推注记 tag**。`npm version` 生成的是注记 tag；手打 `git tag` 要加 `-a`，否则工作流不触发。
- 同一个版本号不能既暂存又发布。开了自动发布后，**先 reject 掉队列里的旧暂存版本**（`npm stage reject <id>`，或 npmjs.com 的 Staged Packages 页）——误批准一个旧暂存版本会把 `latest` 拉回那个旧版本。
- 已经发过的版本号不能再发，`npm publish` 会报 `cannot publish over the previously published versions`。改内容就 `npm version patch`。

## 测试要时区无关

CI 跑在 UTC。测试里不要写死 `+08:00` 的时间戳，用 `new Date(y, m, d, h)` 按本地时间构造，否则本机过、CI 挂（0.1.2 就是这么挂的）。本机可以先自检：

```sh
TZ=UTC node --test test/*.test.mjs
```

## 两种安装形态

- 开发：在仓库根目录 `novadesk plugin rm novadesk-page-usage-plus && novadesk plugin add "$PWD"`（改完 ⌘R 重载）
- 使用：`novadesk plugin rm novadesk-page-usage-plus && novadesk plugin add npm:novadesk-page-usage-plus`（`npm:` 前缀必需，短名会去社区 registry 解析）
