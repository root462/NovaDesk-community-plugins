<p align="center">
  <img src="https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/page/icon.svg" width="96" alt="额度悬浮窗图标" />
</p>
<h1 align="center">额度悬浮窗 · Quota HUD</h1>
<p align="center">把每个 NovaDesk 账号的额度、用量与余额周期放在桌面和 Claude Code 状态栏里。</p>
<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/English-Read_in_English-blue?style=for-the-badge" alt="English" /></a>
</p>
<p align="center">
  <img src="https://img.shields.io/npm/v/novadesk-quota-hud?style=flat-square&label=version&color=blue" alt="npm 版本" />
  <img src="https://img.shields.io/npm/dm/novadesk-quota-hud?style=flat-square&label=downloads%2Fmonth" alt="npm 每月下载" />
  <img src="https://img.shields.io/npm/dt/novadesk-quota-hud?style=flat-square&label=total%20downloads" alt="npm 总下载" />
  <img src="https://img.shields.io/npm/l/novadesk-quota-hud?style=flat-square&label=license" alt="MIT" />
</p>
<p align="center">
  <img src="https://img.shields.io/badge/novadesk-插件-blueviolet?style=flat-square" alt="NovaDesk 插件" />
  <img src="https://img.shields.io/badge/语言-English_·_简体中文_·_繁體中文_·_日本語_·_Deutsch-green?style=flat-square" alt="五种界面语言" />
</p>

> 把 NovaDesk 已经拿到的额度变成桌面悬浮窗和 Claude Code 状态栏：五种样式、透明度实时可调、读数时间诚实可见，界面跟随 NovaDesk 的语言。

[![Quota HUD demo](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/videos/novadesk-quota-hud-zh-CN.gif)](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/videos/novadesk-quota-hud-zh-CN.mp4)

**[观看中文演示](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/videos/novadesk-quota-hud-zh-CN.mp4)** · [English demo](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/videos/novadesk-quota-hud-en.mp4)

## 10 秒了解

1. **让额度一直可见。** 一个小悬浮窗显示每个 NovaDesk 账号的订阅或 Key 余额用了多少、多久后重置，以及读数是否新鲜。
2. **同样的数字放进 Claude Code。** 追加到状态栏、只替换原 HUD 的额度片段、从零创建状态栏，或恢复原配置。
3. **按你的习惯来。** 五种样式、两个透明度滑块、每个列表独立的账号选择与排序，再加右键菜单——都不需要离开桌面。

![五种悬浮样式](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/floating-styles.png)

## 功能

| 能力 | 说明 |
| --- | --- |
| 五种悬浮样式 | **卡片**、**玻璃**、**紧凑**、**列表**、**数值**。数值样式不显示标签，只显示百分比，并按周期固定颜色（5 小时 / 周 / 月 / 日）。样式与窗口位置会记住。 |
| 独立透明度 | 背景与内容透明度分别调节；拖动滑块时悬浮窗实时变化，不必重启。 |
| 右键菜单 | **打开 NovaDesk**（已运行时切到前台，未运行时启动并进入插件页）、**刷新数据**、**退出**。 |
| 双击快捷操作 | 双击账号行刷新数据；双击账号 logo 打开 NovaDesk。单击仍然是切换 NovaDesk 原生菜单栏面板。 |
| 设置页 | 打开/关闭悬浮窗、查看真实运行状态、选样式、设读取间隔、选账号与排序，以及管理 Claude Code 状态栏。 |
| 账号状态感知 | 自动过滤已停用的服务商、Key、登录和订阅插件；新增账号可以自动纳入。 |
| 今日 Token | 可选：在每个账号的额度后显示今天已用的 Token 总数（输入 + 输出），格式如 `389M`、`3.98M`、`39.8M`、`1.91B`。可在设置里开关。 |
| 关于本机 | 设置页展示插件版本、服务与网关端口、安装/状态目录、运行环境、系统、语言和状态栏模式，并可一键复制诊断信息。 |
| 诚实的读数 | 旧读数、未知时间、刷新失败、离线回退都会明确标记并带上时间，不会伪装成新鲜数据。 |
| 自动刷新 | 当最新读数早于所选间隔（5/10/15/30 分钟或关闭）时，请 NovaDesk 去刷新服务商数据；最多每分钟一次，且不会在另一次刷新进行时叠加。 |
| Claude Code 状态栏 | 追加额度、只替换可识别的额度片段并保留 HUD 其余内容、创建新状态栏，或恢复原配置；网关不可达时回退到最近一次成功读取。 |
| 跟随 NovaDesk 语言 | 悬浮窗、设置页、启动器和原生右键菜单都跟随 NovaDesk 的语言设置：English、简体中文、繁體中文、日本語、Deutsch。 |

### 给 OpenCode 用户

这是一个 **NovaDesk 页面插件**，不是 OpenCode 插件。npm 元数据里带了 OpenCode 关键字，只是方便在 npm 搜索额度工具时找到它；实际运行在 NovaDesk 里：从 NovaDesk 的插件页安装，然后在侧边栏打开 **额度悬浮窗**。Claude Code 状态栏是可选的。

## 环境要求

- 本机运行 [NovaDesk](https://usenovadesk.ai)，且至少有一个会报告额度或余额的账号。
- Claude Code 可选，只有状态栏功能需要。

设置页与 Claude Code 状态栏在 NovaDesk 支持的任何系统上都能用；悬浮窗目前是 macOS 原生 helper，其他系统仍可使用同一个设置页。

## 安装

### 从 NovaDesk 插件市场

打开 **NovaDesk → 插件**，搜索 **Quota HUD**，在 **Pages / 页面** 分类里安装。然后在侧边栏打开 **额度悬浮窗**。

### 从 npm

```sh
novadesk plugin add novadesk-quota-hud
```

包名：[`novadesk-quota-hud`](https://www.npmjs.com/package/novadesk-quota-hud)。更新：`novadesk plugin update`。

## 第一次使用

1. 在 NovaDesk 侧边栏打开 **额度悬浮窗**，进入设置页。
2. 选择要显示的账号、顺序和样式。
3. 点 **打开悬浮窗**（按钮文字跟随 NovaDesk 的语言）。窗口出现后可以拖到任意位置。
4. 需要的话，在同一页配置 Claude Code 状态栏。

在 macOS 上窗口由内容决定大小，不能拖边缩放，所以五种样式都不会出现滚动条。拖动是移动位置，位置会保存。

## 悬浮窗操作

| 操作 | 结果 |
| --- | --- |
| 单击账号行 | 切换 NovaDesk 原生菜单栏面板（等价于 `novadesk panel`）。 |
| 双击账号行 | 立即刷新数据。 |
| 双击账号 logo | 打开 NovaDesk：已运行只切前台，未运行则启动并进入插件页。 |
| 右键任意位置 | 打开 NovaDesk / 刷新额度 / 退出。 |
| 拖动 | 移动窗口，位置会自动记住。 |

数值样式的颜色按周期固定，而不是按列：5 小时蓝色、周紫色、月橙色、日绿色，其他粉色。

## 设置页

设置页由插件自己提供（`http://127.0.0.1:3483/settings`），并嵌入 NovaDesk 的插件页。

- **悬浮窗**：开关、真实运行状态、样式、读取间隔、自动刷新、背景与内容透明度。
- **显示的账号**：选账号与顺序；**自动显示全部账号** 会把新账号也纳入。
- **状态栏**：勾选账号、用 ↑/↓ 排序、保存草稿，然后追加 / 替换 / 创建 / 恢复。

![设置页](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/settings.png)

## Claude Code 状态栏

三种用法：

- **追加** —— 保留原状态栏，在末尾加上所选额度。
- **替换额度部分** —— 保留原 HUD 的模型、上下文等内容，只替换能识别的额度片段。
- **创建** —— 当前没有其他状态栏命令时，创建一个只显示所选 NovaDesk 额度的状态栏。

**恢复** 会把插件改动前的配置放回去。

状态栏用 1.1 秒预算读取 NovaDesk 网关，与选中的原命令并行执行；网关不可达时回退到最近一次成功读取，而不是导出时的旧快照。成功刷新过的读数不会被丢掉。

## 隐私与安全

- **只监听本机。** 服务监听 `127.0.0.1:3483`（可用插件 `port` 选项改端口）。所有 `/api/*` 与 `/control/*` 都要 per-process token，只有插件自己的页面能从 HTML 里拿到；非 JSON 请求体返回 `415`，并校验 Host/Origin。
- **不自己访问服务商。** 额度数字来自本机 NovaDesk 网关；唯一的对外动作是请 NovaDesk 去刷新它自己的服务商轮询。
- **生命周期有边界。** 服务跟踪加载它的 NovaDesk 宿主，宿主重启时平滑交接，没有宿主就退出；卸载或停用插件会关闭窗口并释放端口。
- **本地状态。** 设置与状态栏导出记录在 `~/.local/state/novadesk-quota-hud`（`0700`）。NovaDesk 自己的配置只读 `~/.config/novadesk`，不会被改写。

## 语言

界面跟随 **NovaDesk → 设置 → 语言**（`system` 按 Mac 的语言解析）：

| NovaDesk 语言 | 界面 |
| --- | --- |
| English | English |
| 简体中文 | 简体中文 |
| 繁體中文 | 繁體中文 |
| 日本語 | 日本語 |
| Deutsch | Deutsch |

悬浮窗、设置页、浏览器启动器和原生右键菜单使用同一语言。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 市场里搜不到 | 市场列表缓存最长 6 小时。重启 NovaDesk，或删掉 `~/.cache/novadesk/plugin-market.json` 后重开插件页。 |
| 「控制凭证已失效」 | 服务重启过，重新加载插件页；悬浮窗会自己重连。 |
| 窗口跑到屏幕外 | 删除 `~/.local/state/novadesk-quota-hud/float-window.json` 后重新打开。 |
| 3483 被占用 | 在 NovaDesk 的插件设置里把 `port` 改到空闲端口。 |
| 状态栏数字不更新 | 额度只和 NovaDesk 上次轮询一样新；点「刷新数据」或开启自动刷新。 |

## 开发

- 运行时：Bun（NovaDesk 插件宿主）；测试需要 Node.js ≥ 18。
- 测试：`TOKEN_HUD_SOURCE=/path/to/token-hud node --test test/*.test.mjs`，覆盖服务、状态、额度、状态栏与原生 helper。
- 架构、威胁模型与审计记录：[docs/architecture.md](https://raw.githubusercontent.com/biedongbin/novadesk-quota-hud/main/docs/architecture.md)。

## 版本说明

- [更新日志](CHANGELOG.md) —— 按版本整理的用户可见变化。
- [Releases](https://github.com/biedongbin/novadesk-quota-hud/releases) —— 当前版本与下载。

## 致谢

- [NovaDesk](https://usenovadesk.ai) —— 服务商生态、本地网关与插件宿主。
- [Claude Code](https://claude.com/claude-code) —— 状态栏集成。
- [CCS](https://github.com/biedongbin/claude-code-session-manager) —— README 结构与演示视频思路。
- [Linux.do](https://linux.do) —— 社区讨论与项目分享。

## 许可证

MIT。第三方素材保留其各自的许可证与声明。
