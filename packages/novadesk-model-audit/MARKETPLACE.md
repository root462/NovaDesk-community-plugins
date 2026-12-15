# NovaDesk Discover 提交规则

独立维护的 `novadesk-model-audit` 可走两条路径。公开 GitHub 仓库加 `novadesk-plugin` **仓库 topic**，进入 Discover → Unofficial, on GitHub，由程序索引并标记无人审核。若希望被社区 registry 收录，先让 npm 包可用，再向 `novadesk-community/plugins` 提交 registry PR。独立包合并后可通过 Plugins 搜索按名称、摘要或发布者找到，官方文档称分类专区展示的是社区自有包。

## Registry PR

官方文档原文：“To be listed, open a pull request adding an entry”。社区 README 原文：“A package whose source is outside `packages/` is listed only once it is on npm”。`on-npm` 对新增或改动的外部条目检查 npm 的 `latest` 指向实际存在的版本。未发布或查询结果未知均不能通过。CI 还运行仓库测试及校验，并在新增或改动外部条目等条件下比较默认监听端口。仓内包走另一套发布链，评审完成即可合并，合并后由版本变动触发发布，可先从带 sha512 校验的 GitHub `dist` 分支安装。这个例外适用于仓内包。 [官方文档](https://usenovadesk.ai/docs/plugins#publish) · [社区 README](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/README.md#the-market) · [PR workflow](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/.github/workflows/pr.yml) · [npm 与端口检查](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/scripts/listed.mjs)

| 字段 | 依据 |
| --- | --- |
| `package` | 必填，唯一、符合校验器的 npm 包名，最多 214 字符。 |
| `name` | 必填，非空展示名。 |
| `summary.en`、`summary.zh` | 两项均必填且非空，可附其他语言字符串。 |
| `kind` | 校验器允许 `middleware`、`hooks`、`agent`、`tools`、`page`。本包按页面填 `page`，provider 条目省略。 |
| `providers` | 有登录能力的 provider 填其 ID 数组，页面省略。若填写，必须为非空字符串数组。 |
| `icon` | 可选，可用内置图标名、HTTPS URL 或 `data:image/`。 |
| `community`、`replaces` | 可选，分别为布尔值和非空订阅 ID。独立页面草稿省略两项。 |
| `version`、`license`、`repository`、`screenshots` | 均不在条目字段白名单内。顶层 registry 的 `version` 固定为数字 `1`。插件自身版本放在 `package.json`。 |

`listed.mjs` 保留了读取条目 `version` 的分支，但实际 PR 同时跑字段白名单校验，条目里应省略该字段。外部页面实例可在当前 registry 查 `novadesk-vane` 与 `novadesk-agy-usage`。README 另规定重复 provider 渠道要在 PR、包 README 和双语摘要写明实质差异，这条针对已有登录渠道。 [字段校验器](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/scripts/registry.mjs) · [CI 检查入口](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/scripts/check.mjs) · [registry.json](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/registry.json) · [重复渠道规则](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/README.md#one-channel-already-listed)

### 推荐条目草稿

```json
{
  "package": "novadesk-model-audit",
  "name": "模型一致性巡检",
  "kind": "page",
  "summary": {
    "en": "A NovaDesk dashboard for model consistency audits, backed by a local Python audit runner.",
    "zh": "在 NovaDesk 中查看模型一致性巡检，巡检由本机 Python 程序执行。"
  }
}
```

草稿按发布目录的 manifest 拟定。包名为 `novadesk-model-audit`，当前 manifest 版本为 `0.1.0`，声明 `novadesk.page`，并已带 `novadesk-page` keyword。提交前以实际公开 npm 包名和已发布版本为准。

## GitHub topic 自动发现

官方文档写道：“A repository tagged `novadesk-plugin` on GitHub is shown under Plugins → Discover → Unofficial, on GitHub, the most starred first, marked as reviewed by no one.” 仓库需要公开可索引，默认分支根目录需要可解析的 `package.json` 和合规包名。索引搜索条件包含 `archived:false fork:false`，并排除社区仓库自身。npm 里的 `keywords: ["novadesk-plugin"]` 与 GitHub 仓库 topic 是两个设置。含 `main` 的页面包通过 `novadesk.page.file` 加 `novadesk-page` keyword 被识别为页面。 [官网说明](https://usenovadesk.ai/docs/plugins#publish) · [客户端索引与分类](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/github.go) · [目录构建脚本](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/scripts/tagged.mjs)

官方文档原文：“Published to npm with `repository` naming the repository, it is installed from npm; otherwise from the repository as it stands”。具体实现从根 manifest 取得包名，读 npm `latest`，要求其版本非空且 `repository` 与该 GitHub 仓库匹配，才选择 npm 和 npm 的版本。否则使用 `github:OWNER/REPO`，通常要求解析到的入口在默认分支上可读。仅发布时才构建且未提交的入口可能被剔除。即使匹配 npm，当 npm manifest 缺 `main` 和 `exports` 时仍可能检查仓库的相应入口。发布草稿 manifest 已填写拟用的 `repository`；正式发布时须与最终公开仓库一致。GitHub 安装更新按 ref 所指提交，npm 安装按包版本。 [安装分流与入口判定](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/github.go) · [官方文档源码](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/site/public/docs/plugins.html)

当前源码先请求社区 workflow 生成的 `dist/tagged.json`，失败再搜索 GitHub。workflow 在每小时第 7、37 分运行。官网称直接查询 GitHub 最多每十分钟一次，因此 topic 生效时间还可能取决于目录生成与缓存。registry 则是官网所述最多每六小时重新抓取，并有内置副本。Topic 的自动元数据检查与 registry 的 PR 流程各有独立入口，topic 的卡片保留未经审核标识。 [客户端目录读取](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/catalog.go) · [回退逻辑](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/github.go) · [目录 workflow](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/.github/workflows/tagged.yml) · [registry 缓存](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/market.go)

## README、许可证和截图

官方原文：“A plugin’s page in novadesk shows its npm README. Say what it signs in to, how, where the sign-in is kept, and which models it has.” 这是针对 provider 的内容指引。本页面的 README 宜写清用途、本地服务、运行依赖、用户触发的操作和数据流。GitHub topic 详情也可读默认分支 README。所查 registry 校验和 topic 接纳逻辑未见 README 或截图作为通用准入门槛。截图可用于 README 演示，`icon` 是单独的卡片字段。 [官网说明](https://usenovadesk.ai/docs/plugins#publish) · [GitHub README 读取](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/github.go) · [registry 字段校验](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/scripts/registry.mjs)

GitHub 卡片优先显示 GitHub 从 `LICENSE` 识别的 SPDX，缺失或 `NOASSERTION` 时回退到 `package.json#license`。npm 显示包 manifest 的许可证。社区仓库本身使用 MIT，README 对仓内 OpenCode provider 包给出 MIT 约定。本包当前 manifest 声明 MIT，公开交付宜附相应许可证文本并保留适用的第三方声明。所查规则未将 MIT 或某个其他许可证列为所有外部条目或 topic 的通用技术门槛。 [社区 README](https://github.com/novadesk-community/plugins/blob/35a8bc9165d98460ddc7d215648692f2c168398e/README.md) · [GitHub 许可证逻辑](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/github.go) · [npm 元数据](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/internal/plugin/market.go)

## 所查提交

- `novadesk-community/plugins` · [35a8bc9165d98460ddc7d215648692f2c168398e](https://github.com/novadesk-community/plugins/commit/35a8bc9165d98460ddc7d215648692f2c168398e)
- `yetone/novadesk` · [9b5082f62f46d07c32bae0bcbed7e539ad9dfad8](https://github.com/yetone/novadesk/commit/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8)，含 [官网插件页源码](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/site/public/docs/plugins.html) 和 [provider 所有权文档](https://github.com/yetone/novadesk/blob/9b5082f62f46d07c32bae0bcbed7e539ad9dfad8/docs/subsystems/provider-plugins.md)。

证据来自 GitHub CLI 只读读取的公开源码和文档。未做实时 npm 可用性、端口冲突、安装或 Discover 展示验收。
