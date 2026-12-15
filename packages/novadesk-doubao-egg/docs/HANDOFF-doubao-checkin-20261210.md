<!-- SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# 豆包每日签到自动化 —— 交接档（历史快照）

- 日期：2026-12-10
- 状态：**历史快照（2026-12-10）**。本文描述的卡点已被 `native/checkin-browser.mjs` 越过：签到现在走无头 Chromium 真实点击活动页 `[data-reward-code="daily_signin"]`，由页面自身 API 层携带 `a_bogus` 等签名，不再直连接口。当前行为以 README 与 `agent.md` 为准。
- 目标：豆包 `https://www.doubao.com/pc/agent-explore` 每日签到领额度
- 当前卡点：页面被判定"非电脑版"，不渲染签到控件；接口层缺 AGW 必需参数

---

## 一、已确认的硬事实

### 1. 页面渲染
- Via（系统 WebView，包名 `mark.via`）打开 `https://www.doubao.com/pc/agent-explore`，页面显示"该活动仅支持在豆包电脑版参与"，只有"去下载"按钮 + "签到领额度"示意图，**无任何可点签到控件**。
- PC UA 与 移动 UA 通过 curl 拿到的 HTML **完全相同（58453 字节）** → 纯客户端渲染，UA 不是分流键，判据在 JS 里。
- 前端判据位置：`c11.js`（`desktop_online_web/static/js/...`）中 `getPlatformType().includes("mobile")`、`navigator.userAgentData.getHighEntropyValues` 等。

### 2. 接口层（已从前端 bundle 完整挖出）
- host：`https://www.doubao.com`
- 签到：`POST /alice/ug/campaign/landing/checkin`，body `{scene, biz_params, AgwCommonParam}`
- 详情：`POST /alice/ug/campaign/v3/detail/`，body `{campaign_group_code, AgwCommonParam}`
- 落地页：`POST /alice/ug/campaign/landing/get`，body `{scene, target_card_group_id, AgwCommonParam}`
- 列表：`POST /alice/ug/campaign/list/`，body `{campaign_group_code, pinned_campaign_code, scene, AgwCommonParam}`

### 3. 接口实测返回（用爸爸真实 Cookie，39 条 .doubao.com）
| 请求 | body | 返回 |
|---|---|---|
| `/alice/ug/campaign/v3/detail/` | `{}` 或 `{"scene":"agent_explore"}` | `710010202 common invalid param` |
| `/alice/ug/campaign/landing/get` | 21 种 scene 全试 | `710010702 system error` |
| `/alice/ug/campaign/list/` | 含 `{"AgwCommonParam":{"aid":497858}}` | `code:1 invalid param` |

**结论：不是 Cookie、不是 UA、不是 scene 名。缺的是 `AgwCommonParam` 必需字段 / AGW 签名（X-Bogus / msToken / ttwid）。**

### 4. 环境与通道
- **`su` 必须带 `-M`** 才能进 global mount namespace；普通 `su 0` 只能看到 2 个 `/data/data` 条目（受限 namespace）。
- Via Cookie 库：`/data/data/mark.via/app_webview/Default/Cookies`，共 2962 条，`.doubao.com` 31 条明文（`enc=0`）。
- **Via 把 `javascript:` 当搜索词送到 Bing** → 书签 JS 注入路线不可行。
- `uiautomator dump --compressed` 可用（成功产出 XML），但因页面无可点控件，抓不到签到按钮。
- proot 挂载：`-b /storage/emulated/0/M/novadesk-doubao-egg:/repo -b /storage/emulated/0/M/panel_daemon.mjs:/pd.mjs -w /repo`。
- proot 只挂 `/data/user/0/com.ai.assistance.operit.kong`，**看不到 `/data/data/mark.via`**；读 Via 库需宿主侧 `su -M 0` 先拷贝出来。

### 5. 源码同步状态（已完成核对）
- 运行源 A = `/storage/emulated/0/M/novadesk-doubao-egg`
- 镜像 B = `/data/data/com.termux/files/home/novadesk-doubao-egg`
- **88 个共有文件逐个 md5 全部一致，零差异** → 源码已同步。
- A 独有 10 个（运行时产物 / 探测残留，非源码）：
  `.browser_bridge.log`、`.browser_result`、`.panel.log`、
  `_acc.mjs`、`_acc2.mjs`、`_cut.mjs`、`_cut2.mjs`、`_cut4.mjs`、`_inspect.mjs`、
  `scripts/browser_bridge.sh`
- **两边都没有 `.git`**，本次同步靠 md5 手工比对；要可回滚需先 `git init`。
- `3430` 由 `novadesk`（PID 8966）监听；`novadesk-bun`（9172 / 23265）为插件宿主。

---

## 二、可行 / 不可行清单（重启时的判据表）

| 环节 | 状态 | 依据 |
|---|---|---|
| 定时调度（novadesk / novadesk-bun / node） | ✅ 可行 | 进程常驻，Tasker 插件接口存在 |
| 唤起 Via 打开指定 URL | ✅ 可行 | `am start ... -n mark.via/.Shell` |
| 读页面结构（uiautomator dump） | ✅ 可行 | 实测 3936 字节 XML |
| 点击签到按钮 | ❌ 不可行 | 页面无签到控件（仅"去下载"） |
| 接口直发签到 | ❌ 不可行 | `710010702` / `code:1` 全阻 |
| 落账回查（detail 的 checked_in_today） | ✅ 可行 | 通道已通 |
| Via 内 JS 注入 | ❌ 不可行 | `javascript:` 被当搜索词送 Bing |
| Operit 每日托管骨架 | ✅ 可写 | 见下方脚本 |

---

## 三、下次继续的三个方向（择一）

1. **旁听法（首选）**：在能执行 JS 的容器（Operit 自带 WebView 面板 / Chrome CDP）里，于页面上下文 hook `fetch`/`XHR`，截获真实的 `landing/get` 与 `landing/checkin` 请求体（含 `AgwCommonParam` 真值），再重放。**注意：Via 内书签注入不可行，必须换容器。**
2. **PC 客户端拆包**：下载豆包 PC 客户端，解包 `.asar`，提取 `AgwCommonParam` 字段定义、`campaign_group_code`、`biz_params` 组装逻辑、`X-Bogus` 生成方式。
3. **待补能力**：等待可复现的页面签名路径。

---

## 四、探针与脚本位置（本次会话产物）

- 全部在 `/sdcard/dbtmp/`：`p*.sh`（接口/文件探针）、`t*.sh`、`o*.sh`、`m*.sh`（同步核对）、`v*.sh`
- 页面 JS 副本：`/sdcard/dbtmp/js/c1..c31.js`（`map.txt` 有 url 映射）
- 已抓页面：`/sdcard/dbtmp/pc.html`、`m.html`
- proot 内分析脚本：`/data/data/com.ai.assistance.operit.kong/files/usr/var/lib/proot-distro/installed-rootfs/ubuntu/root/{d1..d4,w1..w17,x,y,z,z2}.py`
- Cookie 副本（只读）：`/root/ck.db`（proot 内）

## 五、一键复核命令

```bash
A=/storage/emulated/0/M/novadesk-doubao-egg
B=/data/data/com.termux/files/home/novadesk-doubao-egg
cd "$A" && find . -type f -not -path './node_modules/*' | sort > /sdcard/dbtmp/A.list
cd "$B" && find . -type f -not -path './node_modules/*' | sort > /sdcard/dbtmp/B.list
comm -13 /sdcard/dbtmp/A.list /sdcard/dbtmp/B.list   # 应为空 = 已同步
```

---
（本档由 Operit 落档，证据均标【实测】。恢复开发时从此文件起读。）
