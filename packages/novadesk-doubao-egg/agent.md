<!-- SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# agent.md — 部署与自动签到运行手册

> 项目：`novadesk-doubao-egg`（Doubao Work Egg）
> 版本：`0.0.1`
> 源码基线：`main @ v0.0.1`（2026-12-11）
> 本文件面向部署代理与运维人员。命令按“可直接复制”编写；含空格的路径一律加引号。文档与代码冲突时，以代码为准，冲突清单见第 12 节。

## 0. 一页结论

- 运行形态有两种：**NovaDesk 宿主插件**（入口 `index.mjs`）与 **独立网关**（入口 `launcher.mjs`）。
- 只做模型转发：Node.js `>=22` 即可，无 npm 运行依赖、无 sidecar、无外部服务。
- 要做**自动签到**：额外需要 **可执行的无头 Chromium**，以及已登录豆包账号的 Cookie（会话中必须含 `sessionid`）。
- 自动签到不是系统 cron：调度器运行在网关进程内，每 25 秒 tick 一次，按 `Asia/Shanghai` 时区的 `scheduler.time`（默认 `09:30`）执行；**网关进程必须常驻**。
- 无图形界面的服务器：在有浏览器的机器上完成账号登录并导出 `doubao-accounts-*.json`，再导入目标机；签到本身用无头 Chromium，不需要桌面。
- 验收基线：`npm test` 为 146/146、`npm run check` 退出码 0、`node launcher.mjs doctor` 能输出 Node 与浏览器信息。

## 1. 组件与目录

| 路径 | 作用 |
|---|---|
| `index.mjs` | NovaDesk 插件入口；只导出插件函数，辅助函数留在 `src/` |
| `src/plugin.mjs` | 插件生命周期、网关单例、`dataDir` 解析、面板启动 |
| `launcher.mjs` | 独立网关启动器：`start` / `stop` / `status` / `doctor` / `migrate-legacy` / `secure-cloud` |
| `native/gateway.mjs` | 内嵌 HTTP 网关；`modelPort=43861`、`panelPort=43862`；25 秒定时器在这里 |
| `native/services.mjs` | 账号、签到、额度、Key、调度等业务服务 |
| `native/checkin-browser.mjs` | 无头 Chromium 真签到（CDP 驱动） |
| `native/store.mjs` | 加密库 `native-vault.json` + `native-vault.key` |
| `public/` | 完整管理面板（独立端口提供） |
| `page/` | NovaDesk 沙箱入口卡（只显示面板地址） |
| `docs/cloud-deploy.md` | 插件模式云端反代说明 |
| `docs/cloud/README.md` | 独立网关模式云端说明 |

### 1.1 两种形态对比

| 项目 | 形态 A：NovaDesk 插件 | 形态 B：独立网关 |
|---|---|---|
| 入口 | `index.mjs` | `launcher.mjs` |
| 启动方式 | NovaDesk 加载插件，`config` 钩子启动面板 | `node launcher.mjs start` 或 `start.sh` / `start.cmd` / `start.command` |
| 模型端口 | 不起对外模型端口（`panelOnly=true`，聊天由宿主进程内转发） | `DW_UPSTREAM_PORT`，默认 `43861` |
| 面板端口 | 默认 `43862`，冲突时在插件内向上探测 | `DW_PANEL_PORT`，默认 `43862` |
| 数据目录 | 默认 `~/.config/novadesk/doubaoegg` | `DW_STATE_DIR` 或 `DW_RUNTIME_ROOT/state`，否则项目下 `.local/state` |
| 适用 | 安卓 NovaDesk / 桌面 NovaDesk 宿主 | Linux 服务器、Windows 服务、macOS 常驻、Docker/裸机 |

## 2. 部署前置

### 2.1 通用前置

- Node.js `>=22`（`package.json` 的 `engines.node` 已声明）。
- 磁盘可写目录，用于加密库、临时浏览器 profile、日志。
- 只有“添加账号”的图形登录需要桌面浏览器；**自动签到只需要 Chromium 可执行文件**。

检查：

```bash
node -v
node -e "console.log(process.platform, process.arch)"
```

### 2.2 自动签到额外前置：Chromium

`native/checkin-browser.mjs` 按以下顺序探测可执行文件：

1. `DW_CHROME_BIN`
2. `DW_EDGE_BIN`
3. `$PREFIX/bin/chromium-browser`
4. `/data/data/com.termux/files/usr/bin/chromium-browser`
5. `/data/data/com.termux/files/usr/bin/chromium`
6. `platform.mjs` 的 `browserCandidates()`：Windows 的 Chrome/Edge 默认路径、macOS 的 `/Applications` 与 `~/Applications`、Linux 的 `google-chrome` / `chromium` / `microsoft-edge`
7. `/usr/bin/chromium`、`/usr/bin/chromium-browser`、`/usr/bin/google-chrome`（兜底）

> 显式设置的 `DW_CHROME_BIN` / `DW_EDGE_BIN` 永远排在最前；Windows/macOS 即使不设置也能命中标准安装路径。

#### Android / Termux

```bash
pkg update
pkg install -y nodejs chromium
node -v
command -v chromium-browser
```

#### Debian / Ubuntu

```bash
sudo apt-get update
sudo apt-get install -y chromium
# 如发行版 Node 低于 22，使用 NodeSource：
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v
```

#### RHEL / Fedora

```bash
sudo dnf install -y chromium nodejs npm
node -v
```

#### macOS

```bash
brew install node
brew install --cask chromium
# 或复用 Google Chrome：
export DW_CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

#### Windows（PowerShell）

```powershell
winget install OpenJS.NodeJS.LTS
# Chrome/Edge 已安装时，显式指定绝对路径：
$env:DW_CHROME_BIN = "C:\Program Files\Google\Chrome\Application\chrome.exe"
# 永久写入当前用户环境变量：
setx DW_CHROME_BIN "C:\Program Files\Google\Chrome\Application\chrome.exe"
node -v
```

验证探测结果：

```bash
node -e "import('./native/checkin-browser.mjs').then(m=>{const p=m.findChromium();console.log(JSON.stringify({chromium:p}));process.exit(p?0:2)})"
```

输出 `{"chromium":"<路径>"}` 且退出码 0 才算就绪；输出 `null` 时，签到会返回 `unavailable`。

## 3. 形态 A：NovaDesk 插件部署

### 3.1 安装

```sh
novadesk plugin add github:ksmord/novadesk-doubao-egg
```

或本地目录：

```sh
novadesk plugin add /storage/emulated/0/M/novadesk-doubao-egg
```

安装后，在 NovaDesk 供应商列表添加 **Doubao Work Egg**。供应商页只挂 provider，不提供账号添加，也不需要填写 Key：`auth.methods` 为 `keyless`，宿主直接读取面板账号。

账号一律在面板 `http://127.0.0.1:43862`「账号」页添加（浏览器登录 / 粘贴 Cookie / 导入 `doubao-accounts-*.json`）。仅当绕开 NovaDesk 直连 `http://127.0.0.1:43861/v1` 时，才在面板「密钥」页签发 `sk-de-` Key 放进 `Authorization`。

### 3.2 数据目录

- 默认：`~/.config/novadesk/doubaoegg`（`os.homedir()` 下）。
- `dataDir` 可以是绝对路径，但**不能位于 `/sdcard` 或 `/storage/emulated/...`**：Android FUSE 无法设置 0600/0700，`store.mjs` 的 `assertPrivate` 二次启动会失败；`resolveDataDir()` 会显式拒绝这类路径。
- 旧版迁移：见 `install.md` 的 `scripts/migrate-keys.mjs` 与 `dataDir` 迁移说明。

### 3.3 自动签到前置

在插件宿主机上安装 Chromium；插件会把 `findChromium()` 的结果作为 `chromeBin` 注入网关。

## 4. 形态 B：独立网关部署

### 4.1 直接运行

```bash
cd "/opt/novadesk-doubao-egg"
node launcher.mjs doctor
node launcher.mjs start
node launcher.mjs status
node launcher.mjs stop
```

也可用仓库自带脚本：

```bash
./start.sh      # Linux
./stop.sh
./start.command # macOS
./stop.command
start.cmd       # Windows
stop.cmd
```

默认地址：

- 管理面板：`http://127.0.0.1:43862`
- 模型 API：`http://127.0.0.1:43861/v1`

端口修改：`DW_PANEL_PORT` / `DW_UPSTREAM_PORT`，两者必须不同且在 `1024–65535`。

### 4.2 Linux systemd

`/etc/systemd/system/novadesk-doubao-egg.service`：

```ini
[Unit]
Description=novadesk-doubao-egg gateway
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=novadesk
Group=novadesk
WorkingDirectory=/opt/novadesk-doubao-egg
Environment=DW_RUNTIME_ROOT=/var/lib/novadesk-doubao-egg
Environment=DW_CHROME_BIN=/usr/bin/chromium
ExecStart=/usr/bin/node /opt/novadesk-doubao-egg/launcher.mjs start
ExecStop=/usr/bin/node /opt/novadesk-doubao-egg/launcher.mjs stop
Restart=on-failure
RestartSec=5
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

安装与启动：

```bash
sudo useradd --system --home /var/lib/novadesk-doubao-egg --shell /usr/sbin/nologin novadesk
sudo mkdir -p /var/lib/novadesk-doubao-egg
sudo chown -R novadesk:novadesk /var/lib/novadesk-doubao-egg
sudo systemctl daemon-reload
sudo systemctl enable --now novadesk-doubao-egg
sudo systemctl status novadesk-doubao-egg --no-pager
```

### 4.3 Windows 服务（NSSM）

```powershell
nssm install NovaDeskDoubaoEgg "C:\Program Files\nodejs\node.exe" "C:\opt\novadesk-doubao-egg\launcher.mjs" start
nssm set NovaDeskDoubaoEgg AppDirectory "C:\opt\novadesk-doubao-egg"
nssm set NovaDeskDoubaoEgg AppEnvironmentExtra "DW_RUNTIME_ROOT=C:\ProgramData\novadesk-doubao-egg" "DW_CHROME_BIN=C:\Program Files\Google\Chrome\Application\chrome.exe"
nssm set NovaDeskDoubaoEgg Start SERVICE_AUTO_START
nssm start NovaDeskDoubaoEgg
```

没有 NSSM 时可用任务计划程序，但需保证进程常驻、登录用户有权限访问状态目录。

### 4.4 macOS launchd

`~/Library/LaunchAgents/com.novadesk.doubaoegg.plist`：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.novadesk.doubaoegg</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/opt/novadesk-doubao-egg/launcher.mjs</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key><string>/opt/novadesk-doubao-egg</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>DW_RUNTIME_ROOT</key><string>/Users/Shared/novadesk-doubao-egg</string>
    <key>DW_CHROME_BIN</key><string>/Applications/Google Chrome.app/Contents/MacOS/Google Chrome</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/Users/Shared/novadesk-doubao-egg/stdout.log</string>
  <key>StandardErrorPath</key><string>/Users/Shared/novadesk-doubao-egg/stderr.log</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.novadesk.doubaoegg.plist
launchctl kickstart -k gui/$(id -u)/com.novadesk.doubaoegg
```

### 4.5 Docker

`Dockerfile`：

```dockerfile
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . /app

ENV DW_RUNTIME_ROOT=/data \
    DW_CHROME_BIN=/usr/bin/chromium \
    DW_PANEL_PORT=43862 \
    DW_UPSTREAM_PORT=43861

VOLUME ["/data"]
EXPOSE 43862 43861

CMD ["node", "launcher.mjs", "start"]
```

构建与运行：

```bash
docker build -t novadesk-doubao-egg:0.0.1 .
docker run -d --name novadesk-doubao-egg \
  -p 127.0.0.1:43862:43862 \
  -p 127.0.0.1:43861:43861 \
  -v "novadesk-doubao-egg-data:/data" \
  --restart unless-stopped \
  novadesk-doubao-egg:0.0.1
docker logs --tail 100 novadesk-doubao-egg
```

说明：容器内以 root 运行时，`--no-sandbox` 已由 `native/checkin-browser.mjs` 传给 Chromium；状态目录必须挂卷，否则重建容器会丢失 `native-vault.key`；端口只映射到宿主机回环，公网入口仍走反代。


## 5. 自动签到专项部署

### 5.1 必须部署的组件清单

| 组件 | 是否必须 | 说明 |
|---|---|---|
| Node.js `>=22` | 必须 | 运行网关与签到流程 |
| 无头 Chromium | 必须 | 真实点击活动页；未安装时状态为 `unavailable` |
| 豆包账号会话 Cookie | 必须 | 至少包含 `sessionid`；否则状态为 `auth` |
| 常驻网关进程 | 必须 | 调度器每 25 秒 tick；进程停止则不会签到 |
| 持久化状态目录 | 必须 | `native-vault.json` + `native-vault.key`，两者必须一起备份 |
| 面板访问 | 建议 | 用于登录、导入、手动触发与状态核对 |

### 5.2 账号导入

#### 有图形界面（推荐首次登录）

1. 打开面板 `http://127.0.0.1:43862`。
2. 进入「账号」页，选择浏览器登录或粘贴 Cookie。
3. 登录完成后，账号状态变为 `ready`。

#### 无图形界面的服务器

在另一台有浏览器的机器上登录并导出：

- 面板「备份」→ 导出账号，必须显式确认包含登录资料；导出格式为 `doubao-work-accounts/v1`、版本 3，单份 1–20 个账号。
- 文件名建议 `doubao-accounts-<日期>.json`；该模式已被 `.gitignore` 忽略。

在目标机导入是**两步**：先 `preview` 拿 `token`，再 `import` 提交 `token` 与 `duplicates` 策略。`/api/backup/import` 不接受直接上传备份文件。

```bash
# 第一步：预览，返回 token / total / duplicates / accounts
curl -s -X POST http://127.0.0.1:43862/api/backup/preview \
  -H 'Content-Type: application/json' \
  -H 'X-Doubao-Panel: 1' \
  -H 'Origin: http://127.0.0.1:43862' \
  --data-binary @"/path/to/doubao-accounts-YYYYMMDD.json"

# 第二步：把上一步返回的 token 填进来；duplicates 取 skip 或 update
curl -s -X POST http://127.0.0.1:43862/api/backup/import \
  -H 'Content-Type: application/json' \
  -H 'X-Doubao-Panel: 1' \
  -H 'Origin: http://127.0.0.1:43862' \
  -d '{"token":"<preview-token>","duplicates":"skip"}'
```

预览有效期 10 分钟（`expiresAt = now() + 600000`），过期需重新预览。导入后的账号初始状态为 `needs_login`，需要调用 `/api/accounts/verify-import` 逐号核验（请求体 `{"id":"<account-id>"}`）；`duplicates=update` 也不会覆盖已完成身份验证的账号，这类账号会被跳过。

### 5.3 调度开启

在面板「自动签到」页：

1. 打开「每日计划」总开关；
2. 设置时间（`HH:MM`，北京时间）；
3. 对每个需要自动签到的账号打开「自动签到」。

对应 API：

```bash
# 开启全局计划，默认 09:30
curl -s -X POST http://127.0.0.1:43862/api/schedule \
  -H 'Content-Type: application/json' \
  -H 'X-Doubao-Panel: 1' \
  -H 'Origin: http://127.0.0.1:43862' \
  -d '{"enabled":true,"time":"09:30"}'

# 开启单账号自动签到
curl -s -X POST http://127.0.0.1:43862/api/auto \
  -H 'Content-Type: application/json' \
  -H 'X-Doubao-Panel: 1' \
  -H 'Origin: http://127.0.0.1:43862' \
  -d '{"id":"<account-id>","enabled":true}'
```

### 5.4 调度语义（代码口径）

- 默认调度：`{enabled:false, time:'09:30', attempted:{}}`。
- tick 间隔：`setInterval(..., 25000)`，即 25 秒。
- 自动触发条件：`a.auto && scheduler.enabled && time >= scheduler.time && attempted[a.id]?.day !== day`。
- 时区：`Asia/Shanghai`，`dayTime()` 使用 `Intl.DateTimeFormat`。
- 同日幂等：点击前持久写入 `claimedToday=true` / `reserved=true`；同一天不会二次点击。
- 复查：`pending` 后至少 `RECHECK_MS=3*60_000`（3 分钟）复查一次；`RECHECK_LIMIT=1`，复查仍未落账转 `abnormal`，之后只接受手动重试。
- `recheck` 只读详情，不重复 claim。
- 进程在计划时间之后启动也会补跑（`time >= scheduler.time`），因此重启不会错过当天。

### 5.5 签到状态语义

| 状态 | 含义 | 是否已领取 |
|---|---|---|
| `claimed` | 已捕获回执且 `checked_in === true` | 是 |
| `done` | 卡片无按钮或详情已确认 | 是 |
| `pending` | 点击后未捕获回执，或复查时仍可签 | 待确认，仅一次自动复查 |
| `abnormal` | 复查一次后仍未确认，已停自动任务 | 待确认，仅手动重试 |
| `inactive` | 无签到卡片 / 无此活动 | 否 |
| `ineligible` | 有任务但未满足条件 | 否 |
| `failed` | 回执明确失败 | 否 |
| `auth` | Cookie 缺 `sessionid` 或已失效 | 否 |
| `unavailable` | 未找到 Chromium | 否 |
| `error` | 执行期异常 | 否 |

### 5.6 手动触发与验收

```bash
# 查看快照
curl -s http://127.0.0.1:43862/api/snapshot -H 'X-Doubao-Panel: 1' | head -c 1000

# 手动签到（把 <account-id> 换成快照里的账号 id）
curl -s -X POST http://127.0.0.1:43862/api/checkin \
  -H 'Content-Type: application/json' \
  -H 'X-Doubao-Panel: 1' \
  -H 'Origin: http://127.0.0.1:43862' \
  -d '{"id":"<account-id>"}'
```

通过判据：返回 `status` 为 `claimed` 或 `done`；快照中该账号 `checked=true` 或 `attempt` 更新。若为 `unavailable`，先修 Chromium；若为 `auth`，先重导 Cookie。

## 6. 云端 / 反向代理

### 6.1 插件模式

环境变量：

```bash
export DOUBAO_EGG_PUBLIC_ORIGIN=https://egg.example.com
export DOUBAO_EGG_PROXY_TOKEN=$(openssl rand -base64 48 | tr -d '/+=' | head -c 64)
```

约束（代码强制）：

- `PUBLIC_ORIGIN` 必须是纯 `https://` Origin，不含路径、query、hash、userinfo。
- `PROXY_TOKEN` 必须 48–128 位，字符集 `[A-Za-z0-9_-]`。
- 两者必须同时给。
- 反向代理必须同时覆盖 `Host`、`Origin`、`X-Doubao-Egg-Token`；缺 token 返回 403。

nginx 示例见 `docs/cloud-deploy.md` 第 3 节。

### 6.2 独立网关模式

环境变量：

```bash
export DW_PUBLIC_ORIGIN=https://egg.example.com
export DW_PROXY_TOKEN_FILE=/etc/novadesk/proxy-token
export DW_STATE_DIR=/var/lib/novadesk-doubao-egg/state
```

`DW_PROXY_TOKEN_FILE` 内容为 48–128 位 URL 安全随机字符，文件权限 0600。

### 6.3 云端限制

- 云端模式强制监听 `127.0.0.1`，公网 TLS 由反代终止。
- 面板准入同时校验 `Host`、`X-Doubao-Egg-Token` 和来源 IP 为回环。
- 云端服务器不需要图形浏览器：本机登录后导出账号 JSON，云端面板导入并核验。

## 7. 环境变量总表

| 变量 | 形态 | 默认 | 说明 |
|---|---|---|---|
| `DW_RUNTIME_ROOT` | 独立 | 项目下 `.local` | 运行根目录，内含 `state/` 与 `tmp/` |
| `DW_STATE_DIR` | 独立 | `$DW_RUNTIME_ROOT/state` | 加密库目录 |
| `DW_PANEL_PORT` | 独立 | `43862` | 面板端口 |
| `DW_UPSTREAM_PORT` | 独立 | `43861` | 模型 API 端口 |
| `DW_CHROME_BIN` | 两种 | 按探测列表 | Chromium/Chrome/Edge 可执行文件绝对路径 |
| `DW_EDGE_BIN` | 两种 | 无 | Edge 可执行文件绝对路径；登录与签到共用 |
| `DW_PUBLIC_ORIGIN` | 独立 | 无 | 云端公开 HTTPS Origin |
| `DW_PROXY_TOKEN_FILE` | 独立 | 无 | 反代 token 文件路径 |
| `DW_CLOUD_CONFIG` | 独立 | `.cloud-target.json` | 本机云端连接配置 |
| `DW_BROWSER_BRIDGE` | Android proot | `/repo` | 浏览器桥接目录 |
| `DOUBAO_EGG_PUBLIC_ORIGIN` | 插件 | 无 | 插件模式云端 Origin |
| `DOUBAO_EGG_PROXY_TOKEN` | 插件 | 无 | 插件模式反代 token |
| `DOUBAO_EGG_BIND_HOST` | 插件 | 无 | 仅本地模式可用的绑定地址 |

## 8. 状态、备份与恢复

独立网关默认状态目录：项目下 `.local/state`；文件：

- `native-vault.json`：加密后的账号、Key、调度、记录。
- `native-vault.key`：加密密钥，**必须与 `native-vault.json` 一起备份**。
- `launcher.lock` / `launcher-control.json`：运行锁与控制信息。

权限：Unix 为 `0700` 目录、`0600` 文件；Windows 使用当前用户与 SYSTEM 的受限 ACL。库上限 2 MB、账号上限 200、Key 上限 256。

备份示例：

```bash
tar -czf "novadesk-doubao-egg-state-$(date +%Y%m%d-%H%M%S).tar.gz" \
  -C "/var/lib/novadesk-doubao-egg" state
```

恢复时先停进程，原样还原 `state` 目录，再启动并核对 `/api/snapshot`。

## 9. 部署验收清单

```bash
cd "/opt/novadesk-doubao-egg"
node -v                 # >= v22
npm test                # 期望 146/146
npm run check           # 期望退出码 0
node launcher.mjs doctor
node -e "import('./native/checkin-browser.mjs').then(m=>{const p=m.findChromium();console.log(JSON.stringify({chromium:p}));process.exit(p?0:2)})"
node launcher.mjs start
node launcher.mjs status
curl -s http://127.0.0.1:43862/api/snapshot -H 'X-Doubao-Panel: 1' | head -c 500
```

全部通过后，再打开面板确认：账号为 `ready`、调度开关为开、目标账号 `auto=true`。

## 10. 升级与回滚

1. 停进程：`node launcher.mjs stop`。
2. 备份状态目录（见第 8 节）。
3. 替换代码树，但排除 `.git`、`.local`、`native-vault.*`、`.browser_result`、`.backup`。
4. 运行 `npm test` 与 `npm run check`。
5. 启动并核对 `/api/snapshot`。
6. 回滚：换回旧代码树，恢复同一份 `state` 备份；不要只恢复 `native-vault.json` 而漏掉 `native-vault.key`。

> 部署副本如果出现“工作树内容新于自身 git HEAD”的状态，禁止执行 `git checkout`、`git stash`、`git reset`，否则会把已同步的新内容打回旧提交。

## 11. 源码清洗状态（2026-12-11 第二轮）

第一轮（提交 `c0c43a9`）清掉死资源与过时验收记录；第二轮把“工程一致性尾巴”逐项收口：

| 检查项 | 结果 | 证据 |
|---|---|---|
| 提交基线 | `c0c43a948ac8d3a7163fc895000655673abeeb11` 删除 8 张截图 + `docs/validation-v02.md`（9 文件、30 行删除） | 【实测】`git show --stat c0c43a9` |
| 死引用 | `docs/screenshots` / `validation-v02` 引用为 0 | 【实测】grep |
| 重复文件 / 空文件 | 按 sha256 分组重复数 0、空文件 0 | 【实测】 |
| 明文密钥模式 | `sk-*`、私钥、AKIA 等命中 0 | 【实测】grep |
| npm 打包 | `package.json.files` 补入 `launcher.mjs`、`start.*`、`stop.*`、`scripts/`、`test/`、`SECURITY.md`、`THIRD_PARTY_NOTICES.md`、`docs/`；`npm pack --dry-run` 共 114 文件 | 【实测】 |
| npm 脚本 | 补 `start` / `stop` / `status` / `doctor` / `secure-cloud`，与 `docs/platforms.md` 一致 | 【实测】 |
| 图标 | 由 `assets/icon.svg` 用无头 Chromium 渲染出 `assets/icon.png`（128×128 RGB）；`registry-entry.json` 指向真实存在的 PNG | 【实测】 |
| 浏览器探测 | `findChromium()` 复用 `platform.mjs` 的 `browserCandidates()`，覆盖 Windows/macOS 默认 Chrome/Edge 路径，并支持 `DW_EDGE_BIN` | 【实测】 |
| 文档令牌头 | `docs/cloud/README.md` 改为代码实际校验的 `X-Doubao-Egg-Token` | 【实测】 |
| 脚本权限 | `start.sh` / `stop.sh` / `start.command` / `stop.command` / `scripts/browser_bridge.sh` 提交模式改为 `100755` | 【实测】`git ls-files -s` |
| 一致性测试 | 新增 `test/package-consistency.test.mjs`（6 条），锁住 files/scripts/图标/版本号/文档头/浏览器优先级 | 【实测】 |
| 测试 | `npm test` 146/146；`npm run check` 退出 0 | 【实测】 |

## 12. 已知差异与排障

| 现象 | 原因 | 处理 |
|---|---|---|
| 签到 `unavailable` | `findChromium()` 返回 `null` | 安装 Chromium 或设置 `DW_CHROME_BIN` / `DW_EDGE_BIN` |
| 签到 `auth` | 会话 Cookie 缺 `sessionid` | 重新登录或导入含完整 Cookie 的账号 JSON |
| 签到 `pending` 后转 `abnormal` | 3 分钟复查一次仍未落账 | 面板手动重试；确认账号是否需要验证码 |
| 面板 403「只接受受信任的面板入口」 | `Host` / `Origin` / `X-Doubao-Egg-Token` 不匹配 | 按反代配置逐项对齐，Host 和 Origin 大小写敏感 |
| `docs/HANDOFF-doubao-checkin-20261210.md` 标注 `PAUSED` | 该档为 2026-12-10 交接快照；当前代码已实现浏览器签到 | 以当前代码与本文件为准，或更新交接档状态 |
| `npm start` / `npm stop` / `npm run doctor` | 已补齐对应 npm 脚本 | 仍可直接用 `node launcher.mjs <action>` |

## 13. 安全边界

- 面板与模型端口默认只监听 `127.0.0.1`，不要直接暴露到公网。
- 云端必须由反代终止 TLS，并覆盖 `Host`、`Origin`、`X-Doubao-Egg-Token`。
- `native-vault.key` 与 `native-vault.json` 同等级敏感；账号 JSON 含登录会话，禁止提交到 git。
- 状态目录不要放在 `/sdcard`、`/storage/emulated` 或任何共享目录。
- 升级前先备份状态目录；回滚时成对恢复密钥与密文库。
