# novadesk-antigravity-quota-readonly

[![Tests](https://github.com/DiYi1999/novadesk-antigravity-quota-readonly/actions/workflows/test.yml/badge.svg)](https://github.com/DiYi1999/novadesk-antigravity-quota-readonly/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **[English](README.md)** | **[简体中文](README.zh-CN.md)**

将 **Google Antigravity** 剩余额度原生展示在 **NovaDesk 的「用量」总览页与系统托盘** 中，与 ChatGPT、Claude 等并排显示。支持 CLI 和桌面端。——readonly 守护您的账号安全：**不涉及任何模型反代、不接触 Google 账号凭据、不进行任何后台 `agy /usage` 高频查询**。

<!-- 截取 NovaDesk「用量」页效果图保存至 assets/preview.png 后，取消下面一行的注释即可在主页展示： -->
<!-- ![NovaDesk 用量页效果图](assets/preview.png) -->

---

## 核心说明

### 1. 用途
将 Antigravity (`agy`) 的各模型池剩余配额（5 小时 / 周额度、剩余百分比与重置倒计时）**直接显示在 NovaDesk 原生的「用量」界面与托盘卡片中**，让你在一个面板里统一查看所有 AI 订阅用量，无需来回切终端或单独开网页。

### 2. 背景
Google Gemini 与 Antigravity 严禁通过反代等方式将订阅模型转发给 Codex、Claude Code 等第三方工具使用。即使你只打算看剩余额度、完全不反代对话，第三方插件若复用 Google OAuth 凭据或通过后台高频轮询 `agy /usage`（`agy -p /usage`），同样可能触发自动风控机制，导致账号被误伤封禁。

### 3. 核心特色（以账号安全为最高优先级）
- **本地额度快照**来自官方 CLI `statusLine` 或受支持的桌面扩展。**不涉及模型反代，不接触 Google 账号凭据，不在后台轮询 `agy /usage`，保护 Antigravity 账号安全。**
- **可选 WebDAV 多端同步**。在供应商页点击「启用WebDAV多端同步」，各设备填写同一个已存在的 WebDAV 文件夹。每台设备都能上传新快照，并在卡片刷新时从 WebDAV 读取。桌面端上传需要 NovaDesk 插件宿主运行。
- **原生融入 NovaDesk「用量」页**：直接以 NovaDesk 原生环形进度条呈现，与其他供应商订阅并排展示，支持托盘快捷查看。
- **零模型暴露**：向 NovaDesk 声明暴露 `0` 个模型（`models: {}`）并在 `loader.fetch` 层显式拒绝一切请求，绝不混入任何 Agent 的模型选择器。
- **兼容已有 HUD 和保护隐私**。启用前保存原有 `statusLine` 值，原本启用的 HUD 可以继续运行。快照只保存额度和选定的用量指标，省略邮箱、会话标识和标题、记录文件路径及工作区路径。

### 4. 安装并选择采集方式

在 **NovaDesk → 插件** 中安装 `github:DiYi1999/novadesk-antigravity-quota-readonly`，然后到 **供应商 → antigravity-quota-readonly** 选择采集方式。

| 使用方式 | 仅在本机查看 | 同时开启 WebDAV 多端同步 |
| --- | --- | --- |
| agy CLI | **我主要使用CLI，激活用量卡片** | **我主要使用CLI，且开启WebDAV多端同步** |
| 桌面端等 | **我使用桌面端等，激活用量卡片** | **我使用桌面端等，且开启WebDAV多端同步** |
| 两者都用 | **我同时使用CLI和桌面端等，激活卡片** | **我同时使用CLI和桌面端等，且开启WebDAV多端同步** |

- **CLI。** 选择含 CLI 的模式前，请关闭正在运行的 `agy` 会话。激活时会配置 `statusLine`，并保留原有状态栏。打开新的 `agy` 交互会话并正常使用，即可生成快照。若一直没有数据，卡片会区分钩子尚未运行、没有可用额度和本地写入失败。`/statusline help` 可查看帮助，直接输入 `/statusline` 会切换状态栏开关。
- **桌面端。** 按指南安装任意一个受支持的扩展，并打开其额度面板，让它保存首份快照。[Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools)、[agy-max](https://github.com/wangbingnan136/agy-max)、[Antigravity Usage Monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor)、[Antigravity Context Viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer)。使用 Context Viewer 时，请开启逐轮额度统计并完成一轮对话。点击继续时 NovaDesk 会检查扩展。插件宿主运行期间会监听扩展文件。尚无快照或账号存在歧义时，卡片会显示提示。
- **WebDAV。** 填写已存在的 WebDAV 入口（例如 `https://dav.example.com/dav/`）、用户名、密码及补查间隔（分钟，默认 2）。插件会创建或复用入口下的 `antigravity-quota/` 子目录，也可直接填该子目录。已有配置沿用原保存位置。同一 Antigravity 账号的各设备应使用同一保存位置。私有 IPv4 的 HTTP 地址需要选择 **允许内网 IPv4 使用 HTTP**，用户名和密码会以未加密的方式传输。每台设备均可上传其所选来源的新快照，也可读取同步结果。卡片显示最新读数，WebDAV 读取失败时会标明是否回退到本地快照。

要更换来源或关闭 WebDAV，回到供应商页面重新选择模式，设置成功后生效。旧账号在主动切换模式前沿用原有行为。切换到仅桌面端时会停用本插件的 CLI 钩子，选择左列的本机模式会关闭 WebDAV。

**我要指定快照保存路径** 独立于采集模式。可以填本地文件夹或 JSON 文件的绝对路径，也可以填 `local` 恢复默认位置。填写文件夹时，插件会沿用或创建其中的 `quota-cache.json`。该设置指定本插件的写入位置，桌面扩展的源文件仍保存在各自目录。

**我要卸载插件，恢复agy设置** 和用量卡片上的恢复按钮执行同一项 CLI 清理。详见下方的**恢复设置并移除插件**。

卡片按钮需要 NovaDesk `0.1.5169` 或更新版本。若旧版 NovaDesk 的供应商页无法读取原账号，请先打开已有用量卡片，以便保留模式和 WebDAV 配置。也可从本地仓库运行 `npm run uninstall-hook` 恢复钩子。

Windows 上，`agy` 通过 `cmd /c` 运行一个 `.cmd` 启动器，再启动 Node.js 或 Bun。安装自检通过后才写入 `agy` 设置。本地盘路径可包含中文和空格。配置阶段会拒绝包含 `%` 或 `!` 的路径。

支持本地化字段的 NovaDesk 会按界面语言显示提示、入口和卡片操作。用量详情和默认文案跟随系统语言。中文系统使用简体中文，其余语言使用英文。

### 5. 技术手段

#### agy CLI

完全摒弃“模型反代”与“定时轮询 `agy /usage`”，将**数据采集**与**NovaDesk 展示**彻底解耦为纯本地被动链路：

```text
日常在官方 `agy` CLI 中正常对话
        │  （官方 `statusLine` 钩子顺手推送，0 额外上游请求）
        ▼
bin/statusline-tee.mjs  ──►  脱敏后原子写入本地 JSON 缓存
                                      │
                                      │  （纯读本机文件：0 网络请求、0 子进程启动）
                                      ▼
NovaDesk 原生用量页 & 托盘  ◄──  零模型只读供应商（`antigravity-quota-readonly`）
```

- **仅通过官方 `statusLine` 钩子被动采集**：日常正常使用官方 `agy` 对话时，`agy` 自身生命周期会通过标准输入把当前配额状态推给 `bin/statusline-tee.mjs`，脚本剥离隐私字段后原子写入本地缓存，不产生任何额外网络请求。
- **NovaDesk 侧只读本地文件**。刷新读取本地快照和钩子状态，向 Google 发起的请求和启动的 `agy` 子进程均为零。
- **可选手动导入（Option C）**：若很久未在终端使用 `agy`，可由你自己在终端手动跑一次官方命令并将输出管道导入本地缓存，全程无第三方代调争议。

#### Antigravity 桌面端

| 来源 | `~/.gemini/antigravity/` 下的本地文件 | 显示数据 |
| --- | --- | --- |
| Agy Powertools | `plugin_data/agy-powertools/quota-snapshots.json` | 已保存的额度窗口 |
| agy-max | `plugin_data/agy-max/quota-samples.json` | 各额度窗口最近一次保存的采样。未保存采样的窗口可能缺失。 |
| Antigravity Usage Monitor | `sidecar_data/usage-monitor/panel/data/account_quota_history.json` | 各账号最后保存的额度快照。也会检查旧版的 `sidecar_data/usage-monitor/data/` 和显式指定的 `USAGE_MONITOR_DATA_DIR`。 |
| Antigravity Context Viewer | 状态目录中的 `task_quota_history_v1.json` | 后备来源，显示各额度窗口最近一次保存的实测值。 |

卡片标注来源和采集时间。多个来源确认属于同一账号时显示最新记录，不拼接额度窗口。账号冲突或来源无法关联时会提示原因。读取器只读源文件，不将邮箱或凭据传给 NovaDesk。CLI 和桌面缓存各自独立。

---

## 与传统插件对比

| 维度 / 风险面 | 传统反代或轮询插件 | `novadesk-antigravity-quota-readonly` |
| :--- | :--- | :--- |
| 模型反代 / 转发 | 是（向网关注册模型） | **否（暴露 `0` 模型，显式阻断 `fetch`）** |
| 接触 Google OAuth 凭据 | 通常需要 | **否（仅本地占位标签激活卡片）** |
| 后台轮询 `agy /usage` | 是（存在风控误伤风险） | **否（NovaDesk 侧 `0` 子进程调用）** |
| NovaDesk 侧网络请求 | 有 | **本机模式只读文件。开启同步时连接用户配置的 WebDAV 服务器。** |
| NovaDesk 用量页和托盘 | 取决于插件 | **原生额度窗口、重置时间和 NovaDesk 记录的历史走势** |

---

## 用量卡片显示什么

- 订阅档位、快照采集时间，以及每个可用额度窗口的剩余百分比或数量、可识别的周期长度、重置时间。超过重置时间后会标明旧快照并等待更新。额度走势由 NovaDesk 根据读取的百分比积累。
- 本地快照精简显示采集时间和当前模型。官方输入提供数据时，卡片也会展示最近调用的输入和输出 token，以及 CLI 报告的会话成本。会话成本与订阅额度分别展示。

## 可选的命令行配置和手动导入

如果使用本地仓库，可以运行 `npm run setup` 启用、`npm run doctor` 自检，或 `npm run uninstall-hook` 恢复。也可以在终端主动导入一次快照。

```bash
# agy >= 1.5.22
agy usage --output-format json | node bin/setup.mjs import

# 旧版 agy
agy -p "/usage" --output-format json | node bin/setup.mjs import
```

## 恢复设置并移除插件

移除本插件不会卸载桌面扩展或删除它们的数据。

关闭运行中的 `agy`，在供应商页点击 **我要卸载插件，恢复agy设置**，或在用量卡片点击 **停用并恢复agy设置（移除此插件前点击此处）**。确认恢复结果后再从 NovaDesk 移除。恢复会保留用户后来修改的其他设置和后来换用的 HUD。若 `statusLine` 仍指向采集脚本，但开关或间距等已被修改，插件会提示冲突并保留恢复记录。可先切换为自己的 HUD 来保留当前设置，或撤销与采集脚本相关的修改后重试。

如果忘记停用就移除了插件，在同一台机器、同一系统用户下重新安装，可从供应商页或用量卡片恢复，前提是本地恢复记录完整。NovaDesk 的原生「移除」不会执行恢复。

- **钩子与恢复记录**。Windows 为 `%LOCALAPPDATA%\novadesk-antigravity-quota-readonly\hook`。macOS 和 Linux 为 `~/.local/share/novadesk-antigravity-quota-readonly/hook`，设置了 `$XDG_DATA_HOME` 时使用对应目录。
- **额度快照**。Windows 为 `%LOCALAPPDATA%\novadesk-antigravity-quota-readonly\quota-cache.json`。macOS 和 Linux 为 `~/.cache/novadesk-antigravity-quota-readonly/quota-cache.json`，设置了 `$XDG_CACHE_HOME` 时使用对应目录。恢复后可按需删除快照。

## 开源协议

MIT © [DiYi1999](https://github.com/DiYi1999)
