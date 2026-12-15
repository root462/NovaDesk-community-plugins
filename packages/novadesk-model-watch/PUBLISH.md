# 发布记录（维护者备忘）

## 状态

| 渠道 | 状态 |
|---|---|
| npm | ✅ 已发布 `novadesk-model-watch@0.1.0`（dist-tag latest）— https://www.npmjs.com/package/novadesk-model-watch |
| GitHub topic 法 | ✅ 仓库带 `novadesk-plugin` topic → `插件 → 发现 → Unofficial` |
| 推荐列表（registry PR） | ⏳ 已提 PR 待审核 — https://github.com/novadesk-community/plugins/pull/1192 |
| 本机安装 | 仍是本地 `path` 插件（`~/AI Shared/repo/novadesk-bridge/novadesk-plugin`），跑的是开发副本 |

## 已遇到的两个坑（复现时直接照做）

1. **403 需要绕过 2FA 的 token**
   账户开了 2FA 后，普通 token 发布会报
   `403 Two-factor authentication or granular access token with bypass 2fa enabled is required`。
   做法：npmjs.com → Access Tokens → 新建 **Granular Access Token**，勾选
   **Bypass two-factor authentication (2FA)**，权限选 `Read and write (publish and stage)`，
   包范围 `All packages`，把生成的 token 写进 `~/.npmrc`：
   `//registry.npmjs.org/:_authToken=...`
   注意这类 token 会在 **2027 年 1 月**被 npm 收回（官方逐步取消「无 2FA 直发」），
   之后改用 Trusted Publishing（OIDC）或 `npm stage publish` + 网页批准。

2. **首次发布会先落地 `0.0.0-stage` 占位版本**
   真正版本先进暂存区，日志只说 "Your package is being processed"；
   此时再 `npm publish` 会报 `409 Cannot publish over previously staged version "0.1.0"`。
   暂存版本几分钟内自动转正，用
   `curl -s https://registry.npmjs.org/<包名> | python3 -c "import sys,json;print(json.load(sys.stdin)['dist-tags'])"`
   确认 `latest` 已指向真实版本。`npm view` 有缓存，别用它判断。

## registry PR 的做法

社区仓库**不接收源码，只接收条目**（外部独立维护的包也一样，
参考 `novadesk-search-mix`、`@guotree/novadesk-websearch`、`@openviking/novadesk-plugin`）：

1. `registry.json` 的 `plugins` 数组追加一条：`package` / `name` / `kind` / `community` / `icon` / `summary.{en,zh}`。
   - gateway hooks 类插件在 registry 里统一写 `"kind": "middleware"`（`gateway-notify`、`hooks-mail-watch` 都如此），**不是** `"hooks"`。
   - 追加时注意上一条末尾没有逗号，要自己补。
2. `README.md` 的 **Gateway hooks** 表格加一行（外部包用 GitHub 链接，参考 OpenViking / deja-vu）。
3. 本地用官方校验器自查，应为 0 问题：
   ```bash
   node --input-type=module -e '
   import fs from "node:fs"; import { registryProblems } from "./scripts/registry.mjs"
   console.log(registryProblems(fs.readFileSync("registry.json","utf8")).length)'
   ```
4. 提 PR。合并后 novadesk 每几小时拉一次 registry。

## 后续维护

- 本地 `novadesk-plugin/` 是开发副本，`publish/novadesk-model-watch/` 是发布副本，改代码要两边同步。
- 发新版本：`npm version patch && npm publish --registry=https://registry.npmjs.org`。
- 第三方插件 `page-agent-office` 的 `EPERM /bin/ps` 补丁在包升级后会被覆盖，与本包无关。
- 讨论/求助：Discord https://discord.gg/vGSnD3ZKQF
