# Changelog

## 0.1.1（2026-12-14）

修四类问题：错误映射、插件侧延迟、能力声明、媒体转发。

### 改了什么

| 项 | 内容 |
|---|---|
| 首帧错误 | 上游首帧即错（`MESSAGE` 的 `finishReason:"ERROR"`、`ERROR`、`FINAL_RESULT.success:false`）时不再先开 200 流，直接返回错误状态与 JSON |
| 额度映射 | 「欠费」「用量耗尽」「积分已用完」「请先增购」映射 `402` + `X-NovaDesk-Sign-In: kept`，文案保留上游原文 |
| 延迟 | 缓存 `agentId`；会话映射落盘 `~/.config/novadesk/nuwax-sessions.json`（上限 500，原子写），宿主重载后复用云端会话 |
| 能力 | `reasoning` 取 `isReasonModel===1 || types 含 Reasoning`；`input.video` 取 `types 含 Video`；聊天模型不声明 `input.audio`（宿主会改道转写） |
| 媒体 | 图片与视频都走 `/api/file/upload` 进 `attachments`；音频部件返回明确 400；视频上限 50 MB |

### 怎么验证

| 验证 | 证据 |
|---|---|
| 测试 | `npm test` → tests 107 · pass 107 · fail 0 |
| 自检 | `node scripts/check.mjs` → 通过 21 · 失败 0（第 19 项校验 `input.video` 与「不得出现 `input.audio`」） |
| 首帧错误 | mock 上游首帧报错 → `status 402`、`x-novadesk-sign-in: kept`、`content-type: application/json` |
| 真机 402 | 欠费账号 `provider test nuwax qwen4-max` → `402 · 女娲 Nuwax 积分不足：模型执行异常…已欠费或周期性用量耗尽。` |
| 提速 | mock 上游：冷启动 39 ms（tenant/config + create + chat）、同会话第二次 0 ms、新进程 1 ms（命中落盘映射，无 create） |
| 能力 | `src/catalog.mjs` 13 条 `reasoning` 全为 true、9 条 `input.video=true`、无任何 `input.audio` |
| 视频转发 | mock 抓到上传 `video-01.mp4` 2973 B `video/mp4`，聊天体 `attachments[0].mimeType = video/mp4` |

### 已知限制

- 真机视频/音频端到端未验证：账号欠费，所有上游请求返回 402。
- `agentId` 只做进程内缓存，上游改默认智能体需重启插件。

## 0.1.0（2026-12-14）

新增女娲 Nuwax 渠道（`nuwax`）。

### 改了什么

| 项 | 内容 |
|---|---|
| 登录 | 浏览器登录（自启一次性 profile，CDP 读 `ticket`，关窗即结束）、从本机导入（`~/.nuwax/nuwax.db`） |
| 模型 | 内置快照（13 条，来自 `POST /api/model/list` 实拉）+ 有账号时实时刷新，以模型名为键，剔除 2 条嵌入；`api.id` 为上游数字 id 的字符串 |
| 聊天 | 建云端会话（`agentId` 取租户默认）后经 SSE 对话，流式与非流式都实现，`modelId` 原样透传 |
| 图片 | `POST /api/file/upload` 上传后随 `attachments` 送上游 |
| 额度 | `credit/summary` 四个积分窗口 + `subscription/my` 套餐名 |
| 导出 | 账号卡片导出按钮，沿用共享 `export-accounts.mjs` |

模型 id 改为上游模型名：键取 `/api/model/list` 的 `model` 字段（`qwen4-max`、`deepseek-v4-pro`、`glm-5.4`、`kimi-k3`、`doubao-seed-2-1-lite-260915`），不再用 `300524` 这类数字；同一 `model` 多条时首条裸名，其余加 `-<上游数字 id>`（`qwen3.7-plus`/`qwen3.7-plus-1`/`qwen3.7-plus-23`、`deepseek-v4.1-flash-1017`/`deepseek-v4.1-flash-1017-300431`）。`api.id` 仍是数字字符串，与键不同，宿主用它当 `body.model`。登录入口同时减为两个：浏览器登录（登录页里覆盖密码、验证码、扫码）和从本机导入。

### 怎么验证

| 验证 | 命令 / 证据 |
|---|---|
| 钩子形状 | `node -e "import('./index.mjs')…"` 输出 `[ 'nuwax' ]` 与两种登录 label（`浏览器登录`、`从本机导入`） |
| 模型目录 | 本机 ticket 调 `POST /api/model/list`，实拉 15 行 − 嵌入 2 条 = 13 条，键为上游 `model`（`qwen4-max`、`deepseek-v4-pro`、`glm-5.4`、`kimi-k3`、`doubao-seed-2-1-lite-260915`，重名两组为 `qwen3.7-plus`/`-1`/`-23`、`deepseek-v4.1-flash-1017`/`-300431`）；`src/catalog.mjs` 由 `.tmp/tools/gen-nuwax-catalog.mjs` 生成 |
| 模型目录回退 | 无账号时 `listModels({})` 返回内置快照并带 `Symbol.for("novadesk.fellBack")`；沙箱 `novadesk provider show nuwax` 输出 `models 13 exposed of 13 · fetched just now`，列出 `nuwax/deepseek-v4-pro`、`nuwax/qwen4-max`… |
| 宿主链路模型 id | 沙箱 `novadesk provider show nuwax` 模型行显示 `nuwax/qwen4-max  Qwen4 Max`，不是数字 |
| `api.id` 透传 | 同版本插件指向本地 mock 上游（`package.json` 的 `api` 改成 `http://127.0.0.1:3487`），沙箱 `novadesk provider test nuwax qwen4-max` → `✓ chat 30 ms · qwen4-max`，mock 抓到 `{"conversationId":777001,"message":"hi","modelId":"300524",…}`；`novadesk provider test nuwax qwen3.7-plus-1` → `✓ chat 25 ms`，抓到 `"modelId":"1"`。键 `qwen4-max`/`qwen3.7-plus-1` 分别映射到 `api.id` `300524`/`1` |
| 真上游对话 | `novadesk provider test nuwax qwen4-max` → 本账号 `GET /api/credit/summary` 返回 `totalCredit -67.05`，上游回 `403 您的积分已用完，请先增购积分`（同样失败的还有 `deepseek-v4.1-flash-1017` 回 402 积分不足）；直连上游 `modelId 294558` 对照复现同一文案，确认与本次改动无关 |
| 聊天 | 插件链路流式实测（改动前，17:04 扣费流水 `[女娲][DeepSeek-V4.1-Flash(deepseek-v4.1-flash-1017)]`）：`text/event-stream`，首字 10.2 s，`usage {12083, 68, 12151}` |
| 非流式 | 13.3 s，返回 `chat.completion`，历史前缀路径走通 |
| 图片 | 64×64 纯蓝 PNG（文件名 `img-01.png`）→ 回答「蓝色」；纯红 PNG → 回答「红色」 |
| 额度 | 四个窗口来自 `credit/summary` 实测值（如 `1338.53 = 0+0+1338.53+0`；本次核对时 `-67.05 = 0+0+0+0` 另计） |
| 测试 | `npm test` 88 项全绿；`node scripts/check.mjs` 21 项全 OK |
| 登录 | 从本机导入返回 `accountId=baijiu`、`uid=1797235431`；浏览器窗口启动、CDP 读 cookie、关窗、超时四条路径均回收，profile 残留 0 |

### 已知限制

- 每轮由云端智能体执行，首字 9–15 秒，平台提示词约 12000 token/轮。
- 会话映射在进程内，宿主重载后重建并压缩历史（上限 20000 字符）。
- 宿主 Chat 协议不传文件内容，只有图片可上传。
- 内置快照是 2026-12-14 的实拉结果（13 条）；上游在滚动调整目录（298153、298147 已下架，298148 更名 `Doubao-Seed-2.1-lite`），有账号时以实时目录为准。
- `Doubao-Seed-2.0-mini` / `-lite` 曾实测被上游沙箱 OOM 拒绝，复测通过；298148 更名后未复测。
