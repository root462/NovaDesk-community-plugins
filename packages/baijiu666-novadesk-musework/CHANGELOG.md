# CHANGELOG

## 0.1.8 — 2026-12-12 池窗口去掉 aside

- 额度池窗口不再写 `aside: true`。`/api/v1/credits/balance` 只返回各 `credit_type` 的 `total_credits` 与 `remaining_credits`；仓内文档与实测都没有「单个池耗尽会停账号」的证据，按 skill 8.4 第 9 条保守处理，不把可能阻断的窗口标成附属。池窗口仍带 `pool: "积分"` 标同组，主窗口不写 `pool`。
- 测试：`tests/usage-quota.test.mjs` 与 `tests/mount.test.mjs` 断言池窗口不带 `aside`。
- 文档：`docs/parity.md` 额度行与 `docs/REQUEST-CHAINS.md` 池窗口段写明无证据与保守处理。

### 验证

- `node --test` 全绿
- `node scripts/check.mjs` 全绿

## 0.1.7 — 2026-12-12 真机实测、按协议重写与额度判定表

### 模型目录（skill 4.4 全量枚举）

- 真机目录 `GET /api/v1/sessions/models?locale=zh-CN` 返回 5 个模型，无分页字段；`limit` / `all` / `include_hidden` / `page` / `type` / `category` / `agent_id` 都返回同一批。
- 不再过滤 `available:false`：5 个全部列出；不可用的 3 个 advanced 模型标 `available:false` 与 `tag:"订阅门槛"`。之前只显示 2 个，就是因为旧代码过滤了它们。
- 静态兜底清单换成真实 id：gpt-6.2-astra、gpt-6.2-sol、gpt-6.1-terra、gpt-6-luna、deepseek-v4-1-flash（旧的 gpt-6-astra / gpt-6.1-sol 已不在目录）。
- 删除「目录没有可用模型返回 403 plan_required」「Free 套餐付费模型 403」两处拦截：请求一律发给上游，由上游降级。

### 图片能力（skill 4.4 第 17 条）

- `gpt-6-luna` 发 64×64 纯红 PNG 答对「红色」（直接由本模型回答）→ `input.image: true`。
- `deepseek-v4-1-flash` 直接请求时回答「没成功加载到这张图」→ `input.image: false`；目录字段 `supports_images:true` 与实测冲突，以实测为准（`IMAGE_INPUT_UNSUPPORTED`）。
- 3 个 advanced 模型在 Free 套餐下被降级到 deepseek，无法实测，保留目录字段并标「未实测」。

### 并发

- 默认模型 1/2/4/8 阶梯：1 档 3/3 成功、平均 3824 ms；2 档每轮 1 成功 + 1 个 `CONCURRENT_SESSION_LIMIT_EXCEEDED`；按规则取前一档，4/8 未测。
- 上游错误 fields 明示 `max_concurrent_sessions:1`，与 `GET /api/v1/subscription` 的 quota 一致：上游确实按 1 限制。
- 清单不写 `maxConcurrency`（实测上限 1，达不到写清单的条件）；插件用每账号闸门按 quota 限流。

### 会话与 chat 请求

- 实测同一 `session_id` 内第二轮不带历史仍能答出上一轮内容：上游按会话保存历史。
- 改为按「历史消息哈希前缀」复用 session，只发新增的 user 消息；历史被改写或复用失败时新建 session 并重发全文。会话池 15 分钟空闲、最多 32 个，淘汰时删上游 session。
- 删除旧的「每轮新建会话 + 把多轮合并成一段文本」逻辑。文本块的 `role` 字段不被上游识别（实测被当正文回显），不再尝试用块字段表达角色。

### 工具调用（skill 4.4 第 17 条）

- 实测上游**不支持客户端 tools**：OpenAI 形状 + `tool_choice:"auto"`、AG-UI 扁平形状、强制指定函数、放到建会话请求里，四种都 HTTP 200 但被忽略；`tools:"not-an-array"` 这种非法类型也 200，说明服务端根本不解析该字段。
- 上游自己有服务端工具（实测 `mcp`、`browser`），以 `component_type:"tool_call"` 事件返回，`component.end` 的 `payload.tool_call` 是 OpenAI 形状且同 payload 带 `response`（`timing.source=server_tool_execute`）。
- 结论：`capabilities.toolcall` 保持 `false`。插件不转发宿主 `tools`（转发只会被丢弃），也不把服务端工具事件伪装成 OpenAI `tool_calls`；工具过程仍写进 `reasoning_content`，`finish_reason` 保持 `stop`。证据见 `docs/reverse/2026-12-09-tools-probe.md`。

### 生图补测（编辑 / 尺寸 / 扣费 / 图片模型清单）

- 编辑：直接发图会引用不存在的 `uploads/0.png` 并静默退回文生图；先 `POST /api/v1/workspace/files/upload?agent_id=…`（`path=uploads/<i>.<ext>`）再发同一张图即可用 `ref` 编辑。loader 的 `/v1/images/edits` 因此改为可用（multipart 或 JSON），与 generations 共用 `serveImage`。
- 尺寸：`size` 只有 1K/2K/4K；实测 1K→1024²、2K→2048²、4K→2176²；「1536x1024」→ 2K + 3:2 → 2048×1360。
- 扣费：不是恒 10。1K 约 10、2K/4K 约 12、编辑 1K 约 11；单次 10–12 积分。
- 图片模型清单：上游目录只有 5 个对话模型，`/api/v1/images/*` 全 404，前端只有 `generate_image`（生成/编辑）与 `image_search`（搜图），没有视频/音频工具。因此仍只暴露一个 `gpt-image-2`。
- 图像模型 `capabilities.input.image` 改为 true（支持参考图）；`tag` 改为 `10-12积分/张`。证据：`docs/reverse/2026-12-09-imagegen-extra.md`。
- 真机：插件 loader 编辑 200（146.6 s、1024²）；宿主 `novadesk tool generate_image --reference_images …` 产出绿色圆形 1024²。

### 生图（skill 4.4 图片生成类型）

- 实测：对话里发「生成一张 512x512 的红色圆形图片」，上游先读内置 image-generation 技能，再调服务端工具 `generate_image`，最后用 `component.end` + `component_type:"reply"` 返回图片工件（`type:"image"`、`url`、`thumbnail_url`、`media_type`、`summary`）。URL 是 7 天预签名地址，没有 base64、没有独立图片事件。单张约 10 积分，30–55 秒。
- 目录额外列出图像模型 `gpt-image-2`（`output.image:true`、`output.text:false`、`tag:"10积分/张"`），只加在实时目录，不进静态兜底；宿主按 `DrawsID` + npm `@ai-sdk/openai-compatible` 放进「图像生成」选择器。
- 新增 `src/images.mjs`：建会话 → 发 prompt → 解析 SSE 图片工件 → 返回 OpenAI images 形状 `{created,data:[{url,revised_prompt}]}`，`n` 逐张生成。
- loader 支持 `POST /v1/images/generations`；`/v1/images/edits` 返回 400；chat 选到 `gpt-image-2` 返回 400 指向生图接口。
- chat 回复里的图片工件在 `src/translate.mjs` 转成 markdown `![摘要](url)`，`finish_reason` 仍为 `stop`。
- 协议细节：`POST /api/v1/sessions` 缺 `reasoning_effort` 会 400 BAD_REQUEST，生图链路固定带 `"low"`。
- 证据：`docs/reverse/2026-12-09-imagegen-probe.md`。
- 真机：插件 loader 200（53.7 s，URL 为 image/png 1024×1024）；`novadesk tool generate_image --model musework/gpt-image-2` 成功产出 512×512 PNG。

### 额度卡片（skill §8.2 判定表）

- 主窗口「总余额」改名「积分」（`unit` 也是「积分」）：有总量时汇总画条（`amount = Σ(total-remaining)`、`limit = Σtotal`）；没有总量时给余额窗口 `{ balance: Σremaining, balanceText: 纯数字 }`；一个数值都没有时给文字窗口「未提供额度数据」。
- 修掉「总量为 0 或缺失时只给 `{ name, display }`」：现在给 `balance` / `balanceText` / `unit`，宿主按剩余显示，不再当没有额度的纯文字窗口参与比较。
- 修掉「`total_credits` / `remaining_credits` 缺失按 0」：不再用 `|| 0`、`?? 0` 补缺；缺失走判定表，不显示 100% 已用。
- 四条同单位「积分」窗口改为：主窗口 + 三个 `aside` 池窗口；池窗口写 `pool: "积分"`，主窗口不写（宿主会把 pool 加在名称前，主窗口写了会显示成「积分 · 积分」）。
- 画条窗口不再带 `display`；`balanceText` 用纯数字，不用 `toLocaleString`；`used > 0` 时给 `marker`。

### 浏览器登录

- 浏览器登录已统一走 `src/browser-runtime.mjs`（一次性 profile、CDP、关窗连续 3 次探测），未改。

### 文档

- 新增 `docs/reverse/2026-12-09-live-probe.md`（目录 / 图片 / 并发 / 会话实测，脱敏）。
- 更新 `docs/REQUEST-CHAINS.md`（目录、图片能力、并发、会话、额度卡片）、`docs/parity.md`、`README.md`。

### 验证

- `node --test`：207 pass / 0 fail。
- `node scripts/check.mjs`：全部通过。
- `novadesk quota musework --json`：见交付记录。

## 0.1.6 — 2026-12-09

对齐 novadesk-plugin-dev skill 的审计项。

### 命名

- `novadesk.name` 从 `novadesk-MuseWork` 改为官方名 `MuseWork`，与 `providers.musework.name` 一致。
- `registry-entry.json` 的 `name`、两条 `summary` 与 README 标题同步。

### 额度

- 没有总量的池改用文字窗口 `{ name, display }`，`display` 为千分位纯数字，不再给 `balance`。
- 总余额无总量时窗口名为 `积分`；有总量时保留进度条。
- 去掉 `limit: 0` 的空进度条（`zeroAsBar`）。
- 402 额度用尽带 `X-NovaDesk-Sign-In: kept`，账号不再被标成登录失效。

### 模型

- `limit` 从空对象改为 `{ context, output }`：先读目录的 `context_window` / `max_output_tokens` 及别名，缺失时用同族保守值 128000 / 8192（未实测到该档）。
- `capabilities.attachment`、顶层 `attachment` 从 `vision` 改为 `false`。宿主只透传图片，文件附件内容不到上游。
- `capabilities.input.image` 继续取目录字段 `supports_images`（2026-11-15 真机目录为 true）。

### 浏览器登录

- 删除第二套浏览器发现逻辑。`findBrowser` 只包装共享 `src/browser-runtime.mjs` 的 `findChromiumBrowser`。
- 启动、参数、taskkill、profile 清理全部交给 `launchChromiumLoginWindow`；插件只做 CDP 读登录态。
- 不再用启动器退出码判失败；只认 `DevToolsActivePort` 与调试端口。
- 轮询同时探测窗口：端口连续 3 次不可达或 page 目标连续 3 次为 0 即结束，返回「登录窗口已关闭，请重新登录」。
- 临时 profile 在成功、失败、取消、关窗四条路径由 `stop()` 删除。

### 超时

- 删除模型请求的本地超时：流静默 120 秒、连接 30 秒、客户端 5 分钟不读。只跟随宿主 signal。

### 并发

- 删除清单里的 `maxConcurrency: 1`。每账号上限只来自 `GET /api/v1/subscription` 的 `quota.max_concurrent_sessions`。
- 1→2→4→8 阶梯未实测：本机唯一 MuseWork 账号已登出（`~/.musa/accounts.json` 标记 `signedOutAt`），没有可用凭据。

### 验证

- `node --test "tests/**/*.test.mjs"`：166 pass / 0 fail（含 3 条属性测试，每条 500 例）。
- `node scripts/check.mjs`：全部通过。
- `novadesk plugin list`：本机未安装 MuseWork，未做宿主冒烟。
- 图片实测、`novadesk quota`、`scripts/fingerprint.mjs` 需要有效登录态，本轮未执行。
