# 用量速览Pro · 设计与调研记录

> 目标：在 novadesk 左侧栏加一个页面，一次看全 **模型 / Agent / 供应商（含每把 key） / 账号 / 搜索渠道（含每把 key） / 生图 / MCP** 在今天、7 天、30 天内的用量。
> 基线：`@novadesk-community/page-usage`（纯页面插件，只读 `usage:summary`）。本项目在它的视觉与代码组织上扩展。

## 1. 调研结论：novadesk 页面插件的边界

| 事实 | 出处 | 影响 |
|---|---|---|
| 页面能申请的读只有三个：`usage:summary`、`usage:day`、`providers:list` | `internal/plugin/page.go` 的 `PageReads` | 拿不到「按 kind / 按 key」的明细 |
| `usage:day` 只给「某天 → 每个 agent → 每个模型（带 provider 名）」 | `internal/usageapi/day.go` | 没有 kind 维度：搜索、MCP、生图分不出来 |
| 页面沙盒是 `sandbox="allow-scripts"`，CSP `connect-src 'none'` | `internal/gui/pluginpage.go` 的 `pagePolicy` | 页面里 **不能 fetch/XHR/WebSocket**，连自己的服务也探测不了 |
| 页面唯一能做的联网动作是「把自身导航到别处」 | 官方文档 Pages 一节；`@novadesk-community/page-chat` 的 `page/boot.js` 注释 | 带路页 → 跳到本地服务，真界面由服务提供 |
| `novadesk.page.service {port, option}` + 宿主 `server()` 起 HTTP 服务 | `internal/gui/pageservice.go`、`packages/chat/index.mjs` | 本地服务模式是官方支持的正路 |
| 带 `main` 的包（非「纯页面」）打开页面时宿主会被预热 | `pluginpage.go` 的 `hosted: !only`、`pageHost` | 服务在页面打开前已经起来了 |
| 沙盒 frame 的 origin 是 opaque，WebKit 不认 `'self'` | 文档原文 + `pageservice.go` 注释 | 服务自己的页面必须用 **完整源**（`http://127.0.0.1:<port>`）写 CSP |
| 网关 HTTP API 与 GUI 用同一套 JSON | `internal/usageapi/usageapi.go` 注释 | 本地服务可以直接问网关，不必解析内部文件 |

结论：**纯页面插件做不到需求**。要「按 key / 按类目」的明细，必须走「带路页 + 宿主本地服务」这条官方支持的路。

## 2. 方案

```
novadesk 窗口
 └─ iframe（带路页 page/index.html + boot.js）
      │  读到 novadesk.theme / novadesk.options / novadesk.service
      │  立即 location.replace(服务地址)      ← 页面唯一被允许的联网动作
      ▼
   本机服务 127.0.0.1:3486（宿主 index.mjs → lib/server.mjs）
      ├─ GET /            真界面（ui/index.html + app.js + style.css）
      ├─ GET /api/data?period=today|7d|30d
      └─ 数据来源：
           ① novadesk 网关 HTTP API（与窗口「用量」页同源）
           ② 本机账本 ~/.config/novadesk/usage.jsonl（只取生图，见 §3.3）
           ③ 本机配置 ~/.config/novadesk/providers.json（搜索渠道与 key 清单）
```

### 为什么数据不一次性从账本算

账本 `usage.jsonl` **有重复行**：同一 `route_id` 会写多条（重试/多段）。实测近 7 天 `kind=web_search` 有 2081 行，但只有 1273 个 `route_id`；网关接口同期是 1454 次。以账本计数会虚高，且账本 **没有 cost 字段**（费用是读的时候按价格表算的）。所以计数与费用一律以网关 API 为准，账本只补 API 拿不到的那一项（生图）。

## 3. 数据契约

### 3.1 网关 API（每周期 1 + 2×N 次请求）

| 端点 | 用途 | 实测 |
|---|---|---|
| `GET /v1/novadesk/usage?period=today\|7d\|30d` | 总量、时序 `series`、`models[]`、`providers[]`、`providerKeys[]`、`agents[]` | 3–12 ms |
| `GET /v1/novadesk/usage/requests?period=…&purpose=kind:web_search&limit=500&offset=N` | 搜索明细（含 `providerKeyId` / `providerKeyName` / `ms` / `status` / `t`） | ~0.4 s / 500 行 |
| `GET /v1/novadesk/usage/requests?period=…&purpose=kind:mcp&limit=500&offset=N` | MCP 工具调用（`host`=服务器、`req`=工具名） | ~0.24 s / 500 行 |

- `purpose` 的取值来自 `internal/usage/purpose.go`：`kind:web_search`、`kind:mcp`、`kind:vision`、`unmarked`…
- 接口 `limit` 上限 500，需翻页；30 天搜索 2448 行 ≈ 5 页。
- 网关地址取自 `~/.config/novadesk/gateway.json` 的 `addr`（默认 `127.0.0.1:3425`），不写死端口。

### 3.2 搜索渠道与 key

- 用量侧：API 行里的 `providerKeyName`（已脱敏，如 `keen…e38c`）+ `req`（渠道名，如 `Keenable (novadesk-websearch)`）。
- 配置侧：`providers.json` 的 `searches[]`（`{vendor, key}`，`key` 可能是逗号分隔的多把）→ 用来列出**配置了但一次没用过**的渠道与 key。
- 服务端脱敏后再下发，页面永远拿不到完整 key。

### 3.3 生图

API 没有 `operation` 过滤参数，`generate_content` 的行落在 `purpose=unmarked`（4.7 万行），翻页不可行。账本里 `operation=generate_content` 的行 **无重复**（724 行 / 724 个 route_id），因此生图单独走账本：次数、模型分布、失败、平均耗时、按天。

## 4. 接口（服务 → 页面）

```jsonc
GET /api/data?period=today
{
  "ok": true, "generatedAt": "…", "period": "today", "since": "…", "bucket": "hour",
  "totals": { "calls": 2082, "errors": 8, "input": 0, "output": 0, "cacheRead": 0, "cost": 122.08, "unpriced": 14 },
  "series": [{ "label": "15", "calls": 96, "cost": 3.2 }],
  "counts": { "search": 205, "mcp": 563, "image": 392 },
  "models":   [{ "name": "gpt-6.2-astra", "provider": "codex", "providerName": "ChatGPT", "calls": 863, "input": 0, "output": 0, "cost": 116.6, "errors": 2 }],
  "providers":[{ "id": "aj", "name": "Aj 生图", "calls": 203, "errors": 189, "cost": 0, "keys": 1 }],
  "search": { "total": 205,
              "channels": [{ "id": "novadesk-websearch:keenable", "name": "Keenable",
                             "keys": [{ "key": "keen…e38c", "calls": 166, "failed": 0, "avgMs": 1257, "last": "…" }] }],
              "configured": [{ "id": "tavily", "name": "Tavily", "keys": ["tvly-…5LAT", "tvly-…JUHh"] }] },
  "mcp":    { "total": 563, "servers": [{ "host": "novadesk-web-search", "calls": 147, "failed": 0, "tools": [{ "name": "web_search", "calls": 147, "failed": 0, "avgMs": 1571 }] }] },
  "image":  { "total": 392, "failed": 3, "models": [{ "model": "gpt-image-2.6", "calls": 380, "failed": 2, "avgMs": 36000 }], "daily": [{ "date": "2026-12-04", "calls": 392 }] },
  "warnings": []
}
```

### 3.4 三个后加的维度

| 维度 | 做法 | 为什么这么做 |
|---|---|---|
| 账号层（供应商 → 账号 → 模型） | `summary.accounts` 给账号层；`summary.models` 的 `host` 字段是账号名，按它把模型挂到账号下；供应商只有一个账号时，无 `host` 的模型也归给它；只有按量付费 key 的供应商用 `providerKeys` 当第二层（显示 `#keyId`） | 网关是按「供应商 + 账号 + 模型」拆行的，直接合并会丢账号；按 host 归并后与账号合计逐一对得上（今天 12 个账号差值为 0） |
| Tavily 官方额度 | 服务端用 `providers.json` 里的原始 key 调 `GET https://api.tavily.com/usage`，按 novadesk `readTavilyUsage` 的规则解析（key 自身 limit 优先，其次账号 plan_limit，再次不限量）；失败就是「读不到」，不当 0；5 分钟缓存 | 这是唯一能知道「这把 key 用了多少额度」的地方，页面只拿脱敏后的尾巴与用量 |
| 搜索按天/按小时迷你柱 | 搜索明细行按 `t` 分桶，今天按小时、7/30 天按天，空桶补 0 | 只画有数据的桶会让「空档」看起来像没统计 |

### 3.5 Agent 维度

网关的 `summary.agents` 已经按 agent 汇总好（id、名字、调用、token、费用、错误），直接用，不再按 agent 过滤拉明细——6 个 agent 就是 6 次聚合查询，30 天量级下每次约 0.3 秒，不值得。表格默认按费用排，因为问题是「谁在花钱」。

### 3.6 视觉层次

- 分组行（渠道 / 供应商 / 服务器）做成浅色横带 + 圆点，比正文重一档，扫一眼能分段。
- 每张表标一个主指标（费用类表是费用，搜索/生图/MCP 是次数）：主指标加粗回正文色，其余数字压灰后一档。
- 数字列 `width: 1%` + 右对齐：列宽只占内容，一串数字在右侧成一条竖线，视线不用横穿半屏。
- 未使用/未标注的 key 整行降到 55% 透明。

## 5. 界面

- 头部：标题 + 周期切换（今天 / 7 天 / 30 天）+ 刷新时刻；样式沿用 page-usage 的 `--novadesk-*` 变量。
- 第一行四个磁贴：调用、错误率、Token、费用。
- 第二行三个类目卡：搜索、MCP、生图（数字来自 API 计数 / 账本），点击切到对应页签。
- 时序柱状图：`series`（今天按小时、7/30 天按天）。
- 页签：模型 / 供应商 / 账号 / 搜索 / 生图 / MCP，各自一张表；搜索表按渠道分组、列出每把 key 与「配置了但没用过」的 key（置灰），上面还有 Tavily 额度与搜索趋势两张卡；账号表按供应商分组，点开一行看它的模型。
- 只读、无写操作；60 秒自动刷新，页面隐藏时不刷。

## 6. 风险与取舍

| 风险 | 处理 |
|---|---|
| 沙盒 origin 为 opaque，`'self'` 在 WebKit 不生效 | 服务下发的 CSP 与 CORS 都用完整源 `http://127.0.0.1:<port>` |
| 别的网站读本机服务 | 只允许 `Origin` 为空（本页/直开）或 `null`（沙盒 frame）的请求，其余 403 |
| 端口被占 | 默认 3486，可在插件选项里改；等于网关端口时服务拒绝启动；宿主交接靠认领文件 |
| 网关没起来 / 版本老 | 返回可降级的 JSON + `warnings`，页面显示提示条而不是白屏 |
| 账本很大（41 MB / 5.8 万行） | 只挑 `operation=generate_content`，按 mtime+size 缓存解析结果 |
| key 泄漏 | 服务端脱敏（首 4 + … + 末 4），页面只拿脱敏值 |
| novadesk web（浏览器另一台机器） | `novadesk.service` 有值时跳它；没有就跳 127.0.0.1 |

## 7. 验证

1. `node --test test/` —— 聚合与脱敏的纯函数单测。
2. `node lib/server.mjs --port 3486` 起服务，`curl /api/data?period=today|7d|30d` 校验数字与窗口「用量」页一致。
3. 浏览器打开 `http://127.0.0.1:3486/?lang=zh&theme=light` 看渲染（真界面与 novadesk 内一致）。
4. `novadesk plugin add <目录>` 装进 novadesk，确认左侧栏出现「用量速览Pro」且页面能加载。

## 8. 发布前的一次性准备（2026-12-04）

- 许可证：`LICENSE`（MIT，含 novadesk-community 的版权行）与 `NOTICE`（写明哪些文件改自 page-usage）。
- 清单：去掉 `private`，补 `files` / `repository` / `homepage` / `bugs` / `author`，默认端口从 3488 换成 3486（避开常见占用）。
- README 重写：七个页签、数据来源、隐私边界（读什么、不读什么、发到哪）、端口与刷新、已知限制。
- 自检：`npm pack --dry-run` 确认包内含 `index.mjs`、`lib/`、`page/`、`ui/`、README、LICENSE、NOTICE；`npm publish` 未执行（需要所有者登录 npm）。
