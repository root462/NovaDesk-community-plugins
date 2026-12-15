# @novadesk-community/page-day-card

在 [NovaDesk](https://github.com/root462/NovaDesk) 窗口中添加一个「每日用量卡」页面，把一天（或最近 7 天、30 天、全部）的 AI 用量打印成一张小票（Daily AI Statement）。

## 功能

- 显示当天按 API 价格计算的费用、连续使用天数、请求数、错误数、与之前日均值的倍数。
- 列出每个 Agent 及其使用的模型、图标和费用。
- 统计当天的输入、输出 token 与缓存命中率。
- 小票底部注明设计灵感来自 [nowdex](https://nowdex.app)。
- **背景**：可选择无背景（仅纸张，导出透明 PNG）、青色、15 种图案（格子、坐标纸、牛皮纸、蓝晒、青海波、宣纸等）、4 张风景照片，或自己的图片（选择、拖入或粘贴，角上的 × 可删除）。边距可调，照片还可调节模糊和压暗。选择会保存在插件选项中。
- **复制图片**把卡片复制到剪贴板，**保存 PNG** 保存到下载文件夹。
- 左上角开关可在**日 / 周 / 月 / 全部**之间切换；周或月的卡片会显示周期、有调用的天数以及其中一天的费用，代替连续天数与日均倍数。可用箭头（按整周或整月步进）或日期菜单选择更早的日期，或周/月结束的日期。
- 卡片以工具栏下方可用空间尽量大显示，一整天可在一屏内看完；复制或保存的图片为完整尺寸。按住 Ctrl 或 ⌘ 滚动鼠标滚轮、双指缩放或双击可放大查看长卡片，并可滚动或拖动；再次双击或缩回即可显示完整卡片。

## 安装

在 NovaDesk 的 **插件 › 发现** 中安装，或执行：

```sh
novadesk plugin add @novadesk-community/page-day-card
```

安装后会在侧栏「插件」下出现一个标签页：**每日用量卡**（标题跟随窗口语言：Day card、每日用量卡、1日の使用量カード、Tageskarte），在应用内与 `novadesk web` 中均可使用。

需要支持 `usage:day` 读取与 `novadesk.image` 的 NovaDesk 版本（见 `engines.novadesk`）。旧版 NovaDesk 会拒绝该读取，页面会提示更新；不支持周、月、全部跨度（`usage:day` 的 `from`）的版本只显示日视图，切换到其他跨度时会提示更新。

## 读取范围

插件只读取它在 `package.json` 中声明的权限 `usage:day`（`novadesk.permissions`）：某天（或某段跨度）的总量、每个 Agent 与模型的用量、此前有调用的日期，以及各 Agent 与供应商的图标。不会读取任何密钥、账号、会话或提示词。

与其他插件页面一样，它在没有网络（`connect-src 'none'`）且禁止内联脚本的沙盒 frame 中运行。卡片在 canvas 上绘制，浅色与深色主题下一致，PNG 通过 `_novadesk/bridge.js` 交给 NovaDesk。在 `novadesk web` 中由浏览器自行复制或下载。

## 文件

- `page/index.html`、`page/style.css`：页面。
- `page/view.js`：卡片文案，支持 English、简体中文、繁體中文、日本語、Deutsch，不依赖 DOM，测试会加载它。
- `page/app.js`：通过 bridge 读取数据、绘制卡片、复制与保存，并每分钟刷新当天数据。
- `page/backgrounds.js`：在 canvas 上绘制的背景，以及允许保存的选择。
- `page/bg/`：4 张照片及其缩略图，以 JPEG 数据形式保存在页面需要时加载的脚本中。frame 从 URL 加载图片会污染 canvas，导致卡片无法复制或保存。
- `page/fonts.js`：小票字体，[JetBrains Mono](https://www.jetbrains.com/lp/mono/) 2.304 的子集，以 woff2 数据形式内嵌（`page/fonts.LICENSE.txt`，SIL OFL 1.1）。frame 无法获取字体文件，因此页面通过 `FontFace` 加载这些字节。

## 测试

```sh
bun test packages/day-card
```

MIT License。仓库：[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins)
