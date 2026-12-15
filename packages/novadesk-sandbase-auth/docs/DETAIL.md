# SandBase 插件：实现说明

## 结构

- `index.ts` → `index.mjs`（`bun build index.ts --target=node --format=esm --outfile=index.mjs`）。改源码后必须重建，`main` 指向 mjs。
- `src/auth.ts`：`config` / `auth` / `provider.models` 三个钩子。
- `src/config.ts`：key 规范化、环境变量、base URL。
- `src/http.ts`：REST 调用与错误映射。
- `src/mcp.ts`：`/v1/mcp` 的 initialize 握手与 `tools/call`。

只返回 novadesk 会调用的钩子（`config`、`auth`、`provider.models`）。`tool` 钩子在 novadesk 里不会被调用，因此不实现。

## 数据来源

- **余额**：`GET /v1/account/balance` 的 `balance`。宿主 `reports.mjs` 用 `String(balance)` 作文案、`number(balance)` 作数值，字符串永远解析为 `null`，所以单位要写进 `balance` 字符串，否则面板只显示裸数字。
- **免费次数**：仅 MCP `sandbase_account` 返回 `free_api_quota`，REST 余额接口没有。
- **进度条分母**：余额 + 今日 `user_cost`（`/v1/account/history`，UTC 当天）。SandBase 没有充值总额字段，`credit_limit` 恒为 null。
- **模型**：只取 `type=llm`。

## 坑

- 余额窗口要带 `aside: true`，否则弹窗会再渲染一行裸 `balanceView`，与窗口内容重复。
- `/v1/mcp` 必须先 `initialize` 拿 `mcp-session-id`，后续 `tools/call` 带该头；缺头时服务端行为不稳定。
- `Accept` 需含 `application/json, text/event-stream`。
- 图标由运行时 `auth.icon` 提供（data URI），`package.json` 的 `novadesk.icon` 供 GitHub 卡片使用。改图标后要重建 bundle。
