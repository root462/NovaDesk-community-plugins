# NovaDesk Floatball · 桌面悬浮球

**[NovaDesk](https://usenovadesk.ai/) 的 Windows 社区插件**，在桌面上查看套餐额度、模型用量和实时路由。NovaDesk 管理插件的启停和设置，Electron 绘制置顶悬浮球与磨砂面板。

A community plugin for NovaDesk on Windows. Hover over the floating meter to see allowances, usage and live routing.

![路由动画预览，使用示例数据](docs/route-demo.gif)

*动图使用示例数据。插件运行时从 NovaDesk 网关接收路由事件。*

## 安装

准备 Windows、Git、Node.js 22.12 或更高版本、npm 和 [NovaDesk](https://usenovadesk.ai/)。请在 PowerShell 中运行 `novadesk status`，确认本机 NovaDesk 网关已经启动。建议使用 Windows 11 22H2 或以上版本，并开启系统透明效果。

安装插件只需在 PowerShell 执行以下命令。

```powershell
novadesk plugin add github:A11en4z/novadesk-floatball
```

NovaDesk 管理插件及依赖。首次启动时 Electron 会下载桌面运行时，请保持网络连接。插件名称为 **悬浮球 / Floatball**。

## 使用

| 操作 | 效果 |
| --- | --- |
| 悬停 1 秒 | 展开面板。鼠标离开悬浮球和面板约 0.25 秒后自动收起 |
| 面板右上角「简约」或「完整」 | 切换并记住显示模式。简约面板宽 320 像素，高度随套餐数量从 180 像素增至 236 像素，每个账户取已用比例最高的周期，默认展示已用比例最高的五个账户及距重置时间，同时显示今日用量、缓存命中率和路由状态 |
| 单击悬浮球 | 手动展开或收起。单击展开时，鼠标移开后面板保持可见 |
| 右键 → 额度显示 | 悬浮球、简约卡片和完整额度页共用已用或剩余设置，圆环和进度条同步切换 |
| 右键 → 套餐多选 | 分别勾选悬浮球和简约卡片显示的套餐。悬浮球选一个固定显示，选多个每 5 秒轮播。简约卡片可选 1 至 5 个，也可选择「自动前五」。保存后重启仍生效 |
| 在球上滚动滚轮 | 切换上一个或下一个套餐。固定模式下记住新选择，轮播模式下 5 秒后继续 |
| 在面板内移动鼠标 | 悬停和点击展开均支持倾斜。完整版的套餐、用量和路由卡片分别跟随鼠标，简约版整体跟随。透视距离 800px，最大倾角 12°，移出后 0.4 秒回正。系统开启减少动态效果时立即回正。 |
| 拖动悬浮球 | 移动并记住位置 |
| 在面板底部切换白色或黑色，或右键选择外观 | 同步切换球体和面板，重启后恢复选择 |
| 打开 NovaDesk 的悬浮球设置页 | 调整球体大小、球体不透明度、面板底色透明度和额度刷新间隔 |

悬浮球默认每 5 秒轮播一个套餐。图标表示品牌，数字角标表示同品牌内的账户序号。每个套餐默认显示已用比例最高的有效周期。**额度**页可切换已用和剩余比例。**用量**页提供今天、近 7 天和近 30 天的请求量、Token、错误数和预估费用。**路由**页显示路由组和请求流向，支持展开组内成员和暂停动画。

简约模式的今日缓存命中率等于缓存读取量除以可统计的输入总量（普通输入 + 缓存读取 + 缓存写入 − 缓存情况未知的输入）。无可统计输入时显示「—」。

面板底色透明度默认为 85%，可在 0% 到 95% 之间调节。数值越高，底色越透。文字、图标和额度数字保持不透明。Windows 控制底层磨砂效果。

白色和黑色外观共用磨砂玻璃卡片。面板底色透明度单独控制背景，文字和额度读数保持不透明。

## 更新和卸载

在 NovaDesk 的插件管理页更新悬浮球。执行 `novadesk plugin rm github:A11en4z/novadesk-floatball` 可卸载插件。

## 数据与排查

插件读取本机 NovaDesk 的网关地址、进程和插件设置。悬浮球向配置的网关请求额度与用量，调用 `novadesk groups` 读取路由组。简约模式或路由页打开时，插件读取应用和供应商名称，并订阅路由事件。关闭面板或切换到完整版的其他页签会停止订阅。

若插件已启用但悬浮球没有出现，请检查 `novadesk status`、`novadesk plugin`、Node.js 版本和 Electron 下载网络。开发者可在源码目录执行 `npm ci` 和 `npm start` 单独调试窗口。

`npm run selftest` 会读取当前网关并在 `AIWorkSpace/screens/` 保存本地截图。截图可能包含账号、余额、套餐和路由信息。公开反馈问题时请先遮盖敏感信息。

## 项目说明

本项目是独立维护的社区插件。NovaDesk 标志、相关界面样式及图标素材取自 [NovaDesk](https://github.com/yetone/novadesk/tree/v0.1.6366/internal/gui/assets)，相应许可见 [NovaDesk-LICENSE.txt](renderer/NovaDesk-LICENSE.txt)。各品牌名称和标志归相应权利人所有。

