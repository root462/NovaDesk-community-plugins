# novadesk-hud-plugin

NovaDesk HUD 的 NovaDesk 插件：在 NovaDesk 启动时看护 Windows 桌面悬浮窗，并提供一个状态页面和五个工具。

- **页面**：NovaDesk 侧栏「插件 → NovaDesk HUD」，显示运行状态、实时速率、今日 Token/费用、缓存命中率与并发，可直接启停、重启和改运行时配置。
- **工具**：`hud_status`、`hud_start`、`hud_stop`、`hud_restart`、`hud_config`。
- **只读网关**：只读取 NovaDesk 的 trace、requests、usage、concurrency 四类接口，从不修改 providers、路由组、额度或 keys。

## Requirements（Windows only）

- **本插件只支持 Windows**：悬浮窗本体是 Electron 桌面应用，只有 Windows 能跑。其它平台仍可安装插件并使用页面与工具，但不会拉起悬浮窗；普通加载不写设置文件，保存设置时仍会写入该平台的配置目录（macOS `~/Library/Application Support/novadesk-hud/settings.json`，Linux `$XDG_CONFIG_HOME/novadesk-hud/settings.json` 或 `~/.config/novadesk-hud/settings.json`，Windows `%APPDATA%\novadesk-hud\settings.json`）。
- **本 npm 包里没有悬浮窗**：340×150 置顶悬浮窗是**单独的 Electron 应用**，需要你自行从仓库源码构建，本包不含预编译 exe。
- **没有窗口时插件仍然可用**：页面、实时读数与五个工具照常工作；状态里的 `exe` 一栏会显示「未找到 HUD 可执行文件」，`hud_start` 会返回明确的「未找到」错误。

### 自己构建悬浮窗

在仓库根目录（<https://github.com/WMM321/novadesk-hud>）：

```powershell
npm install
npm run build
```

产物默认在 `%TEMP%\novadesk-hud-dist\win-unpacked\NovaDesk HUD.exe`（可用 `NOVADESK_HUD_OUTPUT` 覆盖输出目录）。

### 配置 exe 路径

查找顺序（README、错误文案与代码一致）：

1. 插件选项 `exePath`（显式配置，优先级最高）
2. 环境变量 `NOVADESK_HUD_EXE`
3. `%LOCALAPPDATA%\Programs\novadesk-hud\NovaDesk HUD.exe`

```powershell
novadesk plugin options <插件稳定目录的绝对路径> --json --set exePath="C:\path\to\NovaDesk HUD.exe"
```

三项都找不到时插件只记一条日志，不影响 NovaDesk 启动。

## 页面服务的安全边界

- 每个服务进程生成一个随机令牌，页面 HTML 内联携带（`<meta name="novadesk-hud-token">`）。
- 所有 `/api/*` 请求都必须带自定义头 `x-novadesk-hud-token`，缺失或不匹配返回 403；页面 HTML 本身永不带 CORS 头，跨站网页读不到令牌。
- CSP 的 `frame-ancestors` 只允许 `'self'`、`wails:` 与 `http://wails.localhost`，外部网页无法把页面嵌进 iframe。
- 服务只绑定回环地址，并校验 Host 头（防 DNS rebinding）；POST 仍要求 `application/json`。
- `novadesk web` 下页面由 NovaDesk 反代到 `_novadesk/service/`，自定义头会随请求转发，API 仍是同源调用。

## 安装

```powershell
novadesk plugin add novadesk-hud-plugin
```

或从本仓库的 `plugin/` 目录本地安装（`add` 支持相对路径，其余子命令要绝对路径）：

```powershell
novadesk plugin add .\plugin
```

首次使用前先按上面的「自己构建悬浮窗」准备好可执行文件，或直接安装使用页面与工具。

## 选项

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 是否看护启动 |
| `exePath` | `""` | HUD exe 路径（优先级最高的查找方式），空则按优先级查找 |
| `respawnSeconds` | `30` | 心跳复查间隔 |
| `staleSeconds` | `90` | 心跳过期阈值 |
| `controlPort` | `3500` | 页面与控制服务端口（仅绑定 127.0.0.1） |
| `opacity` / `alwaysOnTop` / `clickThrough` | `0.9` / `true` / `false` | HUD 初值 |
| `width` / `height` | `340` / `150` | HUD 初值 |
| `rateView` | `5req` | 次级速率口径：`5m` / `10m` / `today` / `5req` / `10req` |

## 行为说明

- 插件宿主启动时读取 `%APPDATA%\novadesk-hud\alive` 心跳（Windows）；新鲜且 pid 存活就不重复拉起，否则用 `explorer.exe` detached 启动，使其独立于插件宿主。
- 非 Windows 平台不启动看护；普通加载不写设置文件，但通过页面或 `hud_config` 保存设置时会写入该平台的配置目录（macOS `~/Library/Application Support/novadesk-hud/settings.json`，Linux `$XDG_CONFIG_HOME/novadesk-hud/settings.json` 或 `~/.config/novadesk-hud/settings.json`），页面与工具照常可用。
- `hud_stop` 是协作式停止：写控制文件让 HUD 自己退出，不强杀进程。
- 页面主题跟随 NovaDesk：bridge 把 `theme`/`lang` 与主题 token 传给本地服务，服务端只接受白名单 token；keep-alive 下切换主题后需重新打开插件页。
- 停用插件只停止看护与页面服务，不会结束已经在运行的 HUD。
- 托盘「退出」只在本次插件宿主生命周期内生效；宿主重启后会按心跳重新判断。

MIT License。
