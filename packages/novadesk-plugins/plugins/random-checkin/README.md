# 随机签到（novadesk-random-checkin）

按渠道 / 账号在每天的时间区间内**随机时刻**自动签到，替代 NovaDesk 内置的统一签到（默认 09:04 全体一起打）。

## 功能

- **分账号随机区间**：账号 > 渠道 > 全局默认，三级继承；当天在区间内随机取一刻签到，错过区间记「错过」，不在区间外补签。
- **隐藏无法签到的账号**：一键折叠 novadesk 不支持签到的账号；也可单独隐藏任意一行。
- **临时增加签到**：活动期间给某个账号临时开启签到（可设区间、截止日、备注），到期自动失效。
- **动态状态**：今天真的签到过才显示「已签到 09:12」，过零点自动回到「未签到」。服务端说没有可领的显示「无可领取」，没有签到插件显示「无签到插件」。
- **记录归档**：按天归档最近 30 天签到记录，页面下方可查。

## 安装

随仓库一起装（推荐）：

```bash
novadesk plugin add github:Helix3781/novadesk-plugins
```

或只装这一个子插件（本地路径）：

```bash
novadesk plugin add /path/to/novadesk-plugins/plugins/random-checkin
```

> NovaDesk 安装 GitHub 插件走 `bun add`，bun 不支持 git 依赖的子目录
> （`github:owner/repo#path` 一律 404），所以「一个仓库一个插件」是能被装上的，
> 多插件则各自独立安装。

## 配置与数据位置

| 内容 | 路径 |
| --- | --- |
| 配置 | `~/.config/novadesk/novadesk-random-checkin/config.json` |
| 状态 / 签到记录 | `~/.config/novadesk/novadesk-random-checkin/state.json` |
| 本地服务 | `http://127.0.0.1:3495`（端口可在插件 option 里改） |

## 用到的 novadesk 接口

| 用途 | 接口 |
| --- | --- |
| 列出可签到渠道 | `GET /api/usage/checkins/off` |
| 触发签到 | `POST /api/usage/plugin-checkin` |
| 读已登录账号 | 本机 `~/.config/novadesk/plugin-auth.json` |
| 渠道是否支持签到 | 本机 `~/.config/novadesk/settings.json` → `pluginCheckins` |
| 历史签到记录 | 本机 `~/.config/novadesk/plugin-checkin.json` |

鉴权走 Settings › Network and sharing › Browser access 的 `k=`，存在 `~/.config/novadesk/web-page.json`。

## 注意

- NovaDesk 内置的统一签到（`checkinAt`）建议保持关闭，避免和本插件的随机时刻重复请求。
- **不要用 `POST /api/settings` 改 `pluginCheckins`**：该接口会整份覆盖 settings 并丢字段（实测 38 键掉到 28 键）。本插件的「临时增加签到」因此绕过 novadesk 开关，直接调用 `plugin-checkin`。

## 许可

MIT
