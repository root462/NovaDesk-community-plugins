# ZenMux Builder 自动额度预热设计

Date: 2026-12-04

## 目标

将 `novadesk-zenmux-platform` 中的 ZenMux Builder 额度预热从手动卡片按钮改为类似 NovaDesk 内置（Claude / Codex）的自动预热机制，支持：

1. **重置/空闲自动预热**：在 7 天或 5 小时窗口重置且尚未启动时，自动发送一条极短请求以启动滚动计时。
2. **每日定时预热**：在用户配置的一个或多个本地时间点（`HH:MM`）自动启动空闲的 5 小时窗口，并在临近定时点前 5 小时内暂缓自动重置预热。
3. **移除手动预热**：移除 `auth.action` 与用量卡片上的「额度预热」按钮。

## 宿主约束

- NovaDesk 仅对内置 Claude / Codex 账号提供原生自动预热，未向插件暴露 `auth.warmup` 钩子，因此自动预热需在插件内部完成。
- NovaDesk 的 `auth.options`（供应商编辑页 → 插件选项）仅支持布尔开关，改完即时生效、无需重启；时间列表通过插件的 JSON 配置（`package.json` 的 `novadesk.options` 模板，用户在 **插件 → 已安装 → Options** 中编辑，作为插件工厂函数的第二参数传入）提供。
- `input.directory` 为 NovaDesk 配置目录，其中 `plugin-auth.json` 保存插件登录凭证（主账号键为 `zenmux-builder`，多账号槽位为 `zenmux-builder#<slot>`）。
- 插件可通过 `novadesk.usage(provider, call)` 将预热请求上报至 NovaDesk 的请求日志与统计。

## 配置设计

### 1. 供应商编辑 → 插件选项（`auth.options`）

保留 `extra-usage`，新增两个默认关闭的开关（附带确认提示，支持中英文）：

| Key | 默认值 | 含义 |
| --- | --- | --- |
| `extra-usage` | `false` | 由 ZenMux 处理 Extra Usage（开启时禁止自动预热） |
| `auto-warmup-7d` | `false` | 自动预热 7 天窗口：窗口重置且尚未启动时自动发一条短请求 |
| `auto-warmup-5h` | `false` | 自动预热 5 小时窗口：窗口重置且尚未启动时自动发一条短请求 |

### 2. 插件 → 已安装 → Options（JSON）

在 `package.json` 的 `novadesk.options` 中提供默认模板：

```json
{
  "dailyWarmupTimes": []
}
```

- `dailyWarmupTimes`：24 小时制本地时间数组，如 `["06:00"]` 或 `["06:00", "18:00"]`。非法项被忽略并去重。
- 只要配置了合法时间点，即使 `auto-warmup-5h` 开关关闭，也会在设定时间点尝试启动空闲的 5 小时窗口（与 NovaDesk `warmup_daily.go` 一致）。

## 架构与模块划分

### 1. `src/warmup.mjs`（纯状态机 + 单次预热执行）

- **时间与每日调度（对齐 `warmup_daily.go`）**：
  - `parseDailyTimes(list)`：解析并归一化 `"HH:MM"` 时间点（00:00–23:59）。
  - `dayStart(times, now)` / `nextDayStart(times, now)`：按本机时区计算最近已过和下一个即将到来的定时点。
  - `startKey(date)`：格式 `"YYYY-MM-DD HH:MM"`，用于每个定时点每天最多触发一次的去重。
  - `dailyDue(times, lastDaily, cur, now)`：在 `dailySlack = 1 小时` 窗口内、未触发过该 `startKey` 且 5 小时窗口空闲时返回 `{ day, due: true }`。
  - `heldForDay(times, spanMs, now)`：若下一个定时点距离 `now` 小于 `spanMs`（5 小时），则暂缓重置预热。
  - `dayStartPassed(times, lastCheckMs, now)`：判断是否刚刚跨过定时点，便于轮询器及时唤醒。
- **窗口判定与状态迁移（对齐 `codex_warmup.go`）**：
  - 常量：`WARM_INTERVAL_MS = 5 * 60_000`、`WARM_SLACK_MS = 10 * 60_000`、`DAILY_SLACK_MS = 60 * 60_000`、`WARM_TRIES = 3`、`WARM_RETRY_MS = 15 * 60_000`、`WARM_RETRY_MAX_MS = 4 * 60 * 60_000`。
  - `inspectQuota(detail, now)`：校验 `account_status === "healthy"`、非 `free` 套餐、套餐未过期、两个窗口均有余量（`remaining_flows > 0` 且 `0 <= usage_percentage < 1`）；返回 5h/7d 窗口的标准化快照（`used`、`resetsAt`、`idle`）。
  - `warmDue(prev, seen, cur, now)`：判定窗口是否需要启动（首次见到即空闲、`pending` 失败待重试、已到 `retryAt`、用量回落、上次 `resetsAt` 已过或重置时间后移）。
  - `planAccountWarmup(prevWindows, detail, config, now)`：纯函数，结合 `warm5h` / `warm7d` / `dailyTimes` 计算：
    - 更新后的观测状态 `nextWindows`；
    - 是否需要发送预热请求 `shouldWarm` 及原因（`dailyKey`、目标窗口列表）。
    - 当距离下一个定时点 `< 5h` 时：5h 重置预热暂缓；若 5h 空闲，7d 重置预热也一并暂缓至定时点（避免提前把 5h 启动）。
- **单次预热执行（`executeWarmup`）**：
  - 预检查 `extraUsage()`、再次读取 `subscription/detail` 防止竞态；
  - 从套餐与可用模型交集中选取 `openai/gpt-5-nano` 或 `openai/gpt-5-mini`；
  - 发送 `POST /api/v1/responses`（`input: "Reply OK."`, `max_output_tokens: 32`, `store: false`, `stream: false`，20s 超时）；
  - 收到 402 立即报错不回退；
  - 无论成功或失败，通过 `novadesk.usage("zenmux-builder", { kind: "warmup", ... })` 上报；
  - 发送后复查 `subscription/detail`：若窗口已启动则更新 `resetsAt` 并清零失败/重试计数；若仍未启动则进入指数退避（15m → 30m → … → 4h）；若请求报错则累加 `failed`（最多连续 3 次，之后等下一次重置或定时点）。

### 2. `src/warmup-loop.mjs`（后台轮询、账号发现与状态持久化）

- **状态持久化**：读写 `path.join(directory, "zenmux-warmup.json")`，写入采用同目录临时文件 + `rename` 原子替换（`mode: 0o600`）。状态键使用 `accountKey`（如 `"zenmux-builder"`、`"zenmux-builder#2"`）加上 `platformKey` 的 SHA-256 短哈希，不落盘明文凭证。
- **账号发现**：只读 `path.join(directory, "plugin-auth.json")`（兼容缺失或解析失败时尝试 `.bak`），筛选 `key === "zenmux-builder" || key.startsWith("zenmux-builder#")` 且同时具有 `key` 和 `metadata.platformKey` 的条目。
- **轮询调度**：
  - 仅在配置开启了任一预热能力（`auto-warmup-7d` / `auto-warmup-5h` / 非空 `dailyWarmupTimes`）且 `extra-usage` 关闭时才发起查询与预热。
  - 使用每 1 分钟一次的 `.unref()` 轻量心跳（或精准计算的 `setTimeout().unref()`），每 5 分钟执行一次常规巡检；若刚跨过 `dailyWarmupTimes` 则立即执行，不漏过定时点。
  - 同时暴露 `onUsage(accountId, key, platformKey, detail)` 给 `auth.usage()`，在用户/NovaDesk 刷新用量时顺带触发一次非阻塞检查。
  - 按 `builderKey` 和 `platformKey` 双键加锁，防止同一账号并发重复发请求。

### 3. `index.mjs`、`package.json`、`README.md`

- `index.mjs`：
  - `ZenMuxBuilder(input = {}, pluginOptions = {})` 接收 `directory`、`novadesk` 与 `pluginOptions`。
  - `auth.options` 暴露 `extraUsageOption`、`autoWarmup7dOption`、`autoWarmup5hOption`。
  - 移除 `auth.action` 与 `usage.actions`。
  - `auth.usage()` 在读取 `subscription/detail` 后调用 `warmupController.observe(...)`（异步，不阻塞返回）。
- `package.json`：添加 `novadesk.options: { dailyWarmupTimes: [] }`，更新中英文 summary 与版本号 `0.2.0`。
- `README.md`：更新「Builder 额度预热」中英文章节，说明两个开关与 `dailyWarmupTimes` JSON 配置方式。

## 测试计划

在 `test/warmup.test.mjs` 中覆盖：
1. `auth.options` 暴露三个开关，移除 `auth.action` 与卡片按钮。
2. 状态机纯逻辑：`warmDue`（首次空闲、重置过期、提前重置用量回落、失败重试上限 3 次、未确认指数退避 15m → 4h）。
3. 每日定时：`dailyDue`（准点触发、1 小时内唤醒补发、超过 1 小时跳过、同一时间点不重复、多时间点支持）、`heldForDay`（定时点前 5 小时暂缓 5h 与同空闲的 7d）。
4. 安全护栏：`extra-usage` 开启时不预热、账号不健康/free/过期/无余量时不预热、402 不回退、双键并发防重。
5. 端到端集成：从临时目录 `plugin-auth.json` 发现多账号、持久化 `zenmux-warmup.json`（确认不含明文 Key）、通过 `novadesk.usage` 上报 `kind: "warmup"`、`auth.usage` 顺带触发不阻塞。
