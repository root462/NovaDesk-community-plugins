# 载荷目录（payloads/）

本目录存放**可被中间件投递的系统提示词载荷**。每个载荷是一个 Markdown 文件，正文
就是最终要注入到请求里的那段文本，文件头用 frontmatter 标注元数据。

## 本目录默认由 sync-pack 从提示词仓库同步

`payloads/` 里的载荷**默认来自提示词仓库**
[hangong-prompt-pack](../hangong-prompt-pack)（或你锁定的任何 fork），由
`scripts/sync-pack.mjs` 镜像进来：

```bash
# 首次：记录来源并拉取（git url 或本地路径）
node scripts/sync-pack.mjs ../hangong-prompt-pack

# 之后：不带参数，默认拉取锁定来源的最新版
node scripts/sync-pack.mjs

# pack 里已不存在的载荷要清掉时才加 --prune
node scripts/sync-pack.mjs --prune
```

sync 的规则：

- **只增改不删除。** 你在本目录自建的载荷（不在 `pack.lock.json` 里）任何情况下
  都不会被 sync 清掉，`--prune` 也不会——`--prune` 只删「上次同步进来、这次 pack
  里已经没有」的文件。
- 镜像保留分类子目录：pack 的 `categories/workspace/team-conventions.md`
  → 这里的 `payloads/workspace/team-conventions.md`。
- 同步来源、pack 版本、每份载荷的 sha256 记录在根目录 `pack.lock.json`。
- sync 完自动跑 `scripts/build-payloads.mjs` 重新生成载荷表。

当然也可以完全不用 sync，把本目录当普通的手写载荷目录用。

## 文件格式

```markdown
---
id: workspace/team-conventions
name: 团队协作约定
source: https://example.com/original-author 或 "自写，2026-01"
license: MIT
---

这里是正文。从分隔线之后的第一行开始，到文件末尾，逐字作为注入内容。
正文是纯文本 / Markdown，不做任何模板替换。
```

### frontmatter 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | **= 相对本目录的路径去掉 `.md`**（如 `workspace/team-conventions`；顶层文件就是文件名）。构建校验 id 与路径一致，不一致直接失败。这是 `options.selected` 里写的值。 |
| `name` | 是 | 下拉列表里显示的名字，可含中文和空格。 |
| `source` | 是 | 来源。URL、作者名或「自写」+ 日期。**不允许留空**，构建会直接失败。 |
| `license` | 是 | 许可证标识（`MIT`、`CC-BY-4.0`、`Apache-2.0`、`public-domain`、`self-authored` 等）。**不允许留空**。 |

### 目录与 id

- 支持分类子目录（`payloads/workspace/team-conventions.md`），id 带斜杠
  （`workspace/team-conventions`），中间件查表走同一套 `hasOwnProperty` 逻辑，
  原型链安全不受影响。
- 目录名 / 文件名只允许小写字母、数字、`. _ -`（每一级单独校验）。

字段值不要加引号以外的修饰；`key: value` 单行即可。正文里可以随意使用 `---`，
只有文件**开头**的第一个 frontmatter 块会被解析。

### 来源标注要求

1. `source` 与 `license` 是必填项，构建脚本会校验，缺任何一个都构建失败。
2. 转载他人文本必须能说清出处与授权；拿不到授权的文本不要放进本目录。
3. 如果你改写了别人的载荷，在 `source` 里写清「基于 X（链接）改写」，`license` 沿用
   原许可或注明新许可。
4. **不要**把来源不明的文本、付费内容、或你不确定授权状态的文本放进来。

## 构建

```bash
node scripts/build-payloads.mjs
```

递归扫描 `payloads/**/*.md`（含分类子目录），生成两个产物：

| 产物 | 用途 |
|---|---|
| `hangong-payloads.js` | 中间件 import 的载荷表（`PAYLOADS` + `PAYLOAD_META`，含 sha256） |
| `page/payloads.js` | 控制台下拉用的轻量清单（只有 id / name / 字数和上限常量，不含正文） |

两个产物都是**提交进仓库**的：网关运行时（moejs）没有 fs、没有 fetch，只能相对 import
包内文件。改完 md 记得重新构建并一起提交。

## 自定义载荷（无需写文件）

控制台页面在 `sandbox="allow-scripts"` 的 iframe 里，不能读写文件。所以页面里新增的
载荷走 `options.custom`：

```json
"custom": [{ "id": "mine", "name": "我的约定", "text": "……" }]
```

它们在 `options.selected` 里用 `custom:` 前缀选中，写作 `custom:mine`，与内置载荷的
id 命名空间隔离。上限见 `hangong-payloads.js` 的 `LIMITS`（单条 200K 字符、总数 20 条），
超限整条拒绝并提示，不静默截断。
