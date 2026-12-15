<p align="center"><img src="page/card.svg" width="96" alt=""></p>

# 多机长期用量 · Fleet Usage History

一个 [novadesk](https://usenovadesk.ai) 插件：把每台电脑的逐条用量**永久保存**（不受 novadesk 同步 90 天的限制），在一个页面里看全部电脑。

[![npm](https://img.shields.io/npm/v/novadesk-fleet-history?style=flat-square)](https://www.npmjs.com/package/novadesk-fleet-history) ![license MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square) ![novadesk plugin](https://img.shields.io/badge/novadesk-plugin-555?style=flat-square) ![macOS](https://img.shields.io/badge/macOS-000?style=flat-square&logo=apple) ![Windows](https://img.shields.io/badge/Windows-0078D4?style=flat-square) ![Linux](https://img.shields.io/badge/Linux-FCC624?style=flat-square&logo=linux&logoColor=black) ![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)

[三步开始](#三步开始) · [令牌](#令牌) · [页面内容](#页面内容) · [常见问题](#常见问题) · [English](https://github.com/LoganSelfCoder/novadesk-fleet-history/blob/main/README.md)

## 它能做什么

- **永久保存**：novadesk 自带的多机同步只保留约 90 天。本插件从每台电脑的第一次调用开始，逐条存进你自己的**私有** GitHub 仓库，之后每 10 分钟追加一次。
- **一处看全部电脑**：和 novadesk 自带的用量页一样，分「概览 / 请求 / 会话」三个页签。有一年的每日热力图，也能按电脑、Agent、模型、供应商细分；时间范围从「今天」到「全部」，也可以自定义。
- **不重复、不漏算**：同一次调用经过同步或网关转发会留下好几份记录，插件只算一次，并记到发起调用的那台电脑名下。
- **掉线提醒**：哪台电脑超过 6 小时没上报，会在页面上标出来。
- **数据只在你手里**：数据只放在你自己的仓库里，没有第三方服务器。令牌存在插件数据目录的文件里，不留在 novadesk 的选项中，在日志和页面里都会打码。

只有一台电脑也有用：把角色设成「两者都是」，本机的用量历史就不会过 90 天被丢掉。

## 三步开始

1. **每台电脑装插件**：在 novadesk 的「插件 → 发现」里搜「Fleet Usage History」，点「安装」。也可以用命令行：`novadesk plugin add novadesk-fleet-history`。
2. **准备仓库和令牌**：在 GitHub 新建一个**私有**仓库（空仓库就行），再建一个细粒度令牌，只给这个仓库 *Contents 读写* 权限。在每台电脑的设置页粘贴令牌（见[令牌](#令牌)）。
3. **在页面上选角色**：打开 novadesk 侧栏里的「多机长期用量」，第一次会出现设置页。
   - 平时用来看统计的那台：两项都勾，即「把本机用量上传到归档仓库」和「在本机查看全部电脑的用量」。
   - 其他电脑：只勾「把本机用量上传到归档仓库」。
   - 每台都填同一个归档仓库（`owner/name`），也可以给电脑起个好认的名字。把令牌粘贴到「GitHub 令牌」里。保存后，下一页会显示令牌有没有找到。

第一次上报会补齐这台电脑的全部历史，几分钟后统计页就能看到数据。之后随时可以点页面上的「设置」回来换角色。

## 两种角色

- **reporter（上报端，每台电脑装）**：读取本机自己的全部用量记录（`computer=this`，可以追溯到第一次调用），原样写进私有仓库。每天一个文件：`archive/<电脑id>/<年>/<日期>.jsonl`，另有一个 `meta.json`。
- **aggregator（汇总端，你用来看统计的那台）**：从仓库导入有变化的文件，加上本机的同步数据，存进 SQLite，去重后显示在插件页面上。

一台电脑可以设成 `both`（两者都是）。每次切换角色都会写进日志，并记录在数据目录的 `role.json` 里。

## 令牌

在 GitHub 建一个细粒度 PAT，只给归档仓库 *Contents 读写* 权限（只看统计、不上报的电脑给只读就够），然后粘贴到插件设置页（⚙ 设置）的「GitHub 令牌」里。novadesk 用明文保存插件选项，所以令牌只在选项里过一下：插件启动时把它移进数据目录下的 `credentials.json`，设置页随即把选项里的令牌清掉。也可以自己写这个文件：

```json
{ "githubToken": "<令牌>" }
```

| 系统 | 数据目录 |
|---|---|
| macOS / Linux | `~/.local/share/novadesk-fleet-history`（设置了 `$XDG_DATA_HOME` 的话放在它下面） |
| Windows | `%LOCALAPPDATA%\novadesk-fleet-history` |

数据目录可以用环境变量 `NOVADESK_FLEET_HISTORY_DATA_DIR` 或 `dataDir` 选项改掉，令牌也可以改用环境变量 `NOVADESK_FLEET_HISTORY_GITHUB_TOKEN` 提供。在 macOS/Linux 上记得 `chmod 600`。插件页面会显示令牌有没有找到，以及文件应该放在哪里。

## 页面内容

- **概览**：顶部是上报路线图（每台电脑 → 仓库 → 本机归档，正在上报的连线上有喜鹊飞过），下面是总量、每日费用图、最近 53 周的每日热力图（可切换 Token、请求、费用），以及按电脑、Agent、模型、供应商的明细。每台电脑会显示首次和最近一次调用、最近一次上报时间，超过 `staleHours` 没上报就标 `STALE`。
- **请求**：每次调用一行，最新的在前，有耗时、首字时间和状态。可以只看失败的，也可以按模型、供应商、Agent、会话搜索，下面附各模型的速度。
- **会话**：按会话 id 汇总，可以按 Token、费用、调用数或最近时间排序，点一个会话就跳到它的全部请求。

电脑、Agent、模型筛选对三个页签都生效。鼠标悬停、点按或长按柱子和热力图格子，可以看当天详情。手机上页签在最上方，请求和会话以卡片显示。语言默认跟随 novadesk，也可以在设置页固定为 English、简体中文或繁體中文。

## 常见问题

**同一次调用会不会算好几次？** 不会。同一次调用最多会有三份记录：发起电脑自己的、novadesk 同步过来的副本、转发网关记下的副本（带 `via`）。插件按 `response_id` 去重，没有的话用 `rid`，再没有就用记录内容拼成的标识。页面底部的 Diagnostics 一行列出了原始记录数和去重后的调用数。

**经网关转发的调用记在谁名下？** 记在发起调用的那台电脑名下。每台上报端会把本机主机名写进自己的 `meta.json`，汇总端靠它自动对上，不用配置；和 `deviceName` 相同也能对上，`.local` 后缀会忽略。仍然对不上的，可以在汇总端用 `hostAliases`（如 `{"客户端主机名": "Mac"}`）指定。对不上任何电脑的主机名（通常是别人在用你的网关）单独列在 **Colleagues（同事）** 一栏。

**能不能不用 GitHub？** 不填 `repo` 也能运行：上报端只在本机留一份副本（`reporter.db`），汇总端只显示本机的同步数据。

**仓库里存了什么？** 原始用量记录：模型、token 数、费用、耗时和各种 id。**请务必保持私有**。仓库里的文件不会被删除；某天的文件只在内容变了时才重写；提交会分批（每批最多 100 个文件、25 MB），分支被别人推过时会自动重试。

**电脑名字从哪来？** 从 novadesk 配置目录里的 `usage-computer.json` 读取（只读）。这个文件不存在时，插件会生成一个随机 id 存进自己的数据目录。设了 `deviceName` 就用它显示。

## 手动填选项

不用设置页的话，也可以在 novadesk 里直接填插件选项（下面是占位符）：

```json
{
  "role": "reporter",
  "repo": "<owner>/<私有归档仓库>",
  "branch": "main",
  "prefix": "archive",
  "deviceName": "<可选：显示名称>",
  "intervalMinutes": 10,
  "staleHours": 6,
  "port": 18795,
  "timeZone": "<可选：按哪个时区分天，如 Asia/Shanghai>",
  "language": "<可选：en | zh | zh-TW；留空跟随 novadesk>",
  "hostAliases": { "<客户端主机名>": "<deviceName>" }
}
```

汇总端把 `role` 填成 `"aggregator"` 或 `"both"`。

## 技术细节

插件页面跑在沙箱框架里，前面常常还有访问代理（例如 Cloudflare Access）。这种环境下页面内的 `fetch` 请求和 ES module 脚本都不可靠，所以：

- 启动页（`page/boot.js`）只用一个普通脚本，把框架跳转到插件自己的本机服务（只监听 `127.0.0.1`，不认其他 Host）。
- 服务端直接生成完整页面，CSS 和 SVG 图表都写在页面里。时间范围、筛选和「Sync now」都是带参数的普通链接，不靠脚本也能用。
- 页面只带一段很小的内嵌脚本（`src/nav.mjs`，页面安全策略按哈希放行；不发请求、不用存储、不碰浏览历史），只负责让切换更顺：
  - 换页后回到原来的滚动位置。
  - 等待新页面时，内容先变成骨架卡片，novadesk 的小喜鹊在上面跳。喜鹊跟随 novadesk 的设置：关闭「加载时的喜鹊」或开启「减少动画」时不出现。
  - 搜索框和日期表单由它拼成链接再提交，因为 Windows 版 novadesk 的沙箱会丢掉真正的表单提交。

没有 npm 依赖，只用 Bun 和 Node 自带模块（`bun:sqlite`、`fetch`、`node:*`）。

## 开发

所有改动都通过 Pull Request 提交，规则见 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要公开发 issue。

```sh
bun test   # 用进程内模拟的用量接口和 GitHub 接口，不访问网络
```

## 致谢与许可

插件结构和启动页的做法参考了 haoyuqi 的 MIT 社区插件 *novadesk-multi-usage*。本插件使用 MIT 许可。
