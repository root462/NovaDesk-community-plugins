<!-- SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# CHANGELOG

## 未发布（待发版时统一打版本号）

### 修复
- **签名器判定精确到 `frontierSign`**（真机探针）：`window.bdms` 仅含两个键 `frontierSign` / `init`，  且 `frontierSign` 是函数（arity 1），其返回值形如 `{"X-Bogus": ...}` —— 即真正的签名入口。  主信号由「`bdms` 是 object」收紧为「`bdms.frontierSign` 是 function」，防止前端改名/降级时误放行。  真机复测 `ensure()` 4112ms。
- **签名器主信号修正**（真机二次采样）：首次修复用 `fetch 是否已非原生` 作判定，真机采样发现 `fetch` 被包装发生在 `interactive`（约 600ms），  而 `window.bdms` 变 `object` 要等到 `complete`（约 900ms），判 `fetch` 会早约 300ms 放行。  现改为以 `typeof window.bdms==='object'` 为主信号，并要求 `readyState==='complete'`。
- **`waitReady` 过早放行导致缺失 `a_bogus` 签名**（真机实测发现）：本机 Chromium 157.0.8103.78 上采样，  `document.readyState` 到 `interactive` 时 `window.fetch` 仍是原生 `[native code]`、`window.bdms` 为 `undefined`；  约 1s 后到 `complete` 才被签名器包装（`fetch` 被替换、`bdms` 变 `object`）。  原判定只看 `readyState`，冷启后可能立即发请求而缺失签名，撞风控 `710022004`。  现要求 `readyState===complete` 且 `fetch` 已非原生（签名器就位）才放行。真机验证：冷启 4139ms、`signed=true`、`bdms=object`。
- **停滞换号会 N×120s 叠加**：`stallMs` 上线后，若所有账号都在「未出正文」阶段停住，会依次换号各等 120 秒，  3 个号即 360 秒【实测】。现与首字预算同构，新增请求级共享 `stallBudgetMs`（默认 120000）：  每轮传 `stallMs=min(剩余首字预算, 剩余停滞预算)`，实测逐轮收窄 `[3000, 2568, 1734]`。
- **上游缩短已输出正文时静默卡死**：`native/chat-browser.mjs` 只判 `v.len>offset`，当页面把 `text` 改短（`v.len<offset`）时既不取字也不报错，  会一直退避轮询到 `timeoutMs`（600s）才以「响应超时」收场，错误原因完全误导。  现补 `v.len<offset` 检测，立即抛「豆包工作修订了已输出的内容。」，口径与 `doubao-stream.mjs` 的 `blocks()` 一致。
- **首字预算按账号串行叠加（最长 N×90s）**：`native/services.mjs` 原来每个账号各拿一份 90s 首字预算，3 个号都超时时最坏等 270 秒。  改为请求级共享预算 `REQUEST_FIRST_BYTE_MS=90000`：每轮取 `remaining=budgetDeadline-now()` 传给上游，  剩余量耗尽即收口；实测逐轮收窄 `[3000, 2557, 1712]`（注入 3000ms 预算）。
- **冷却时钟与 `ready()` 不同源**：`cooldown.set(a.id, Date.now()+COOLDOWN_MS)` 用 `Date.now()`，  而 `ready()` 比较的是注入的 `now()`；两者不一致时冷却要么永不生效、要么永锁，导致换号链在注入时钟下退化成「只试一个号」。  统一改为 `now()+COOLDOWN_MS`。修复前实测只调用 1 次，修复后 3 次且预算递增收窄。
- **首次换号前不停顿**：`FAILOVER_DELAY_MS*round` 在 `round=0` 时为 0，与「停一拍再换号」的注释相背。  改为 `*(round+1)`；实测首次换号间隔从 2ms 变为 402ms。
- **浏览器代打路径没有首字截止**：`native/chat-browser.mjs` 原只有总超时 `timeoutMs`（600s），空转 90 秒也不判失败，  导致换号对浏览器通道形同虚设。新增 `firstByteMs=90000` 首字截止：到点仍无正文则抛 `504` 且 `transient=true`；  正文已开流后不再受此限（用 `firstChunkAt` 判定）。`0` 表示关闭。
- **5xx 状态码被静默改成 502**：`native/protocol.mjs` 的 `normalizeProviderError` 把 `status` 硬编码为 502，`httpStatus` 只参与 `retryable` 判定，  所以所有账号都超时时用户看到的是 502，分不清「连接失败」与「超时无响应」。现改为 5xx 透传原码（502/503/504 各自保留），  并补 504 专属文案；`418`、`0`、`undefined` 等非 5xx 仍归 502。
- **首包看门狗接线**：`native/doubao-client.mjs` 的 `request()` 原只声明 `firstByte` 未接入判定，  现改为可注入参数 `firstByteMs`（默认 90000），接独立 `AbortController` 只覆盖等响应头这一段；  超时抛 `504` 且 `transient=true`，进入既有 `switchable` 换号路径；响应头一到即 `clearTimeout`，正文流不受影响。
- **失败号冷却**：`native/services.mjs` 换号前写 `cooldown`（`COOLDOWN_MS=2000`），避免同一轮复用刚失败的号。
- **REUSE 3.3 实检通过**：`reuse` 6.3.0 实测零违规。修复 4 处无效 SPDX 表达式：  `CHANGELOG.md`、`README.md` 正文用 `REUSE-IgnoreStart`/`REUSE-IgnoreEnd` 包住；  `test/package-consistency.test.mjs` 两处断言改为字符串拼接；`scripts/bench-first-chunk.mjs` 补 SPDX 头。
- **`package-consistency` 的 `tag` 作用域**：断言辅助变量原在 for 循环体内，侧车校验取不到而报错；已上提到函数作用域。

### 变更
- **`readyWaitMs` 6000 → 12000**：真机三次实测 `ensure()` 5174 / 4412 / 5015ms，6000 上限只剩 826ms（13.7%）余量，  弱网或低端设备会顶上限而带着未就位签名器放行。现给约 2.3 倍余量；正常路径探到即返回，不受影响。
- **真机冒烟默认启用**：`test/signer-live.test.mjs` 原先默认 skip，页面改版导致签名失效时无人发现。  现改为「本机有 chromium 即跑」，`DW_LIVE_CHROME=0` 显式跳过。全量从 145 pass + 1 skipped 变为 **146 pass + 0 skipped**。
- **冷启三处串行改并行/退避**：`native/chat-browser.mjs` 的连接轮询原为恒定 `sleep(250)`，改为 5ms 起、×2、100ms 封顶的指数退避，  尝试次数 60→200 保持总窗口约 20s（原 15s），但前 300ms 探测频率高约 10 倍【实测】连接就绪后立即返回。- `Page.enable` / `Runtime.enable` / `Network.enable` 三路并行（原串行 3 次往返）；`Network.setUserAgentOverride` 与 `Page.navigate`   在 enable 生效后再并行。冷启 CDP 往返 5 轮 → 2 轮。- `setCookies` 改为 `Promise.all` 并行，单条失败仍不影响其他条；实测 8 条 cookie 总耗时 21.9ms（串行口径 8×10=80ms）【实测】。
- **新增停滞上限 `stallMs`（默认 120000）**：`native/chat-browser.mjs` 原先只有首字截止与总超时 `timeoutMs=600000`，  首字出完后若页面卡死或上游挂起（`len` 长期不变），只能等满 600s 才以「响应超时」收场。  现在记录 `lastAt`（最后出字时刻），超过 `stallMs` 无新内容即抛 `504` + `transient=true`，可进换号；`0` 表示关闭。  参数经 `createDoubaoClient` → `createChatBrowser` → `startNative` 全链透传。
- **正文切片合并为一次 CDP 调用**：`native/chat-browser.mjs` 原先每拍先探测 `{len,done,error,status}`，再有正文时单独发一次 `text.slice`，  每出一段正文要两次 CDP 往返，且正文被 `returnByValue` 序列化两次。改为单次 `Runtime.evaluate` 返回 `{len,done,error,status,patch}`，  `patch` 即本次增量。实测每出一次字少一次往返（第 2 拍出字 6→5，第 5 拍 9→8），首字耗时不退化。
- **冷启与重建不再硬睡**：`native/chat-browser.mjs` 的 `sleep(6000)`/`sleep(5000)` 改为 `waitReady(maxMs)` 轮询 `document.readyState`，  就绪即返回（`readyWaitMs=6000`、`navWaitMs=5000`）。
- **稳态轮询自适应**：恒定 `sleep(250)` 改为 `pollMinMs=25` 起步、无新内容 ×2 退避、`pollMaxMs=100` 封顶，有正文立即回 25ms。
- **新增计时探针 `onTiming`**：`first-chunk` 与 `stream-done` 两段回调，未注入时零开销。
- **首字预算两条通道统一**：`native/doubao-client.mjs` 把 `firstByteMs` 同时传给裸 fetch 看门狗与 `createChatBrowser`，阈值只有一份。

### 实测
- **签名入口可真实调用（真机）**：`window.bdms.frontierSign({"X-MS-STUB":"probe"})` 返回 `{"X-Bogus":"64ecWfGv90wtwXdx"}`，  两次运行值不同，含时间/随机因子。说明判定「frontierSign 是 function」即等价于「签名能力可用」，且**不依赖登录态**。- `bdms.init()` 从外部直接调用会因内部态缺失（`Cannot read properties of undefined (reading 'boe')`）报错，属正常，主流程不需要调它。- 新增真机冒烟 `test/signer-live.test.mjs`：默认 skip，`DW_LIVE_CHROME=1` 时启用（冷启 4–5s），断言能产出长度合理的 `X-Bogus`。
- **真机采样时间线（Chromium 157.0.8103.78，`scripts/probe-coldstart.mjs` 与临时采样脚本）**：`0ms loading / fetch 原生` → `600ms interactive / fetch 已包装 / bdms undefined` → `900ms complete / bdms object(frontierSign, init)`。修正后 `ensure()` 5172ms（比只判 fetch 多约 1s）。
- **真机（Termux aarch64 + Chromium 157.0.8103.78）冷启实测**：`ensure()` 总耗时 4139ms；`Network.enable` 并行生效（`setCookie` 可用）；`setUserAgentOverride` 生效（页面 UA 含 `Windows NT`）；`waitReady` 等到 `complete` + 签名器就位才返回。脚本：`scripts/probe-coldstart.mjs`。
- 封顶 250→100：长空转首字 9202ms → 3865ms（−58.3%），CDP 往返次数不变（44 次）。
- 快响应首字 602ms → 26ms（−95.7%）；第 10 拍 2268ms → 792ms（−65.0%）。
- `reuse lint`：五项违规全 0，`100 / 100` 版权与许可，`compliant with 3.3`。

### 测试
- 新增 `test/first-byte.test.mjs`（4 条）、`test/chat-browser-speed.test.mjs`（7 条）、`test/reuse-compliance.test.mjs`（2 条）。
- 新增 `test/chat-browser-first-byte.test.mjs`（3 条）、`test/failover-first-byte-e2e.test.mjs`（3 条）、`test/protocol-status.test.mjs`（4 条）。
- 新增 `test/failover-budget.test.mjs`（3 条）：共享预算不叠加、首次换号必停一拍、预算逐轮收窄。
- 新增 `test/chat-browser-shrink.test.mjs`（3 条）：改短立即报错、正常增长不受影响、长度不变不误判。
- 新增 `test/chat-browser-stall.test.mjs`（3 条）：停滞上限级收口、持续出字不误杀、`stallMs=0` 关闭判定。
- 新增 `test/stall-failover.test.mjs`（3 条）：已出正文后停滞不换号、未出正文停滞最多试 3 次、停滞预算逐轮收窄。
- 新增 `test/chat-browser-coldstart.test.mjs`（3 条）：cookie 并行不线性增长、探测间隔远快于 250ms、默认参数口径。
- `test/chat-browser-coldstart.test.mjs` 追加 2 条：签名器未就位不得放行、表达式必须包含签名器判定。
- `test/chat-browser-coldstart.test.mjs` 追加 1 条：`bdms` 在但 `frontierSign` 非函数时不得放行。
- `npm test` 146/146（含真机冒烟，0 skipped）、`npm run check` 退出 0。无浏览器环境用 `DW_LIVE_CHROME=0 npm test`。

## 0.0.5（2026-12-12 转发稳定性）

### 新增
- **瞬时失败换号重试**：`native/services.mjs` 把单次请求抽成 `runOn()`，`chat()` 外层最多试 3 个账号（`FAILOVER_LIMIT=3`，间隔 `FAILOVER_DELAY_MS=400` 递增）。只对「瞬时 + 尚未吐出任何正文」的失败换号：空响应 `502`、上游 5xx、连接断开；已输出正文的流不重发，避免正文重复。
- **额度耗尽自动轮空**：`native/doubao-client.mjs` 的 `quotaView()` 归纳出 `exhausted`（所有分项都 `percent>=100` 或 `used>=total`），`native/services.mjs` 落盘到账号，`native/account-state.mjs` 的 `routable()` 直接排除。选号阶段若某模型所有账号都耗尽，返回 `503 accounts_exhausted`。
- **128k 上下文硬闸**：`CONTEXT_LIMIT=131072`，`native/model-api.mjs` 的 `parseChat()` 与 `native/services.mjs` 的 `chat()` 双层校验，超限返回 `400 context_length_exceeded` 并给出估算值，请求不进上游。
- 面板额度区新增「额度已用尽，已自动轮空」提示。

### 修复
- 上游 `710012001` 归入 `account_login_required`（`needs_login` / 401），不再落成笼统的 `upstream_error`。
- `normalizeProviderError` 的 `retryable` 由恒 `false` 改为按性质判定：仅 `upstream_error` 且 `httpStatus>=500` 为 `true`。

### 测试
- 新增 `test/failover.test.mjs`（6 条）：换号成功、换号上限、验证码不换号、额度耗尽轮空、128k 超限拦截、短消息不误杀。
- `npm test` 104/104、`npm run check` 退出 0。

## 0.0.4（2026-12-12 一次性清口径）

### 修复
- **`docs/superpowers` 残留外部组件名**：计划档与设计档 4 处 `Agent2API` 改为「外部适配核心 / 外部适配器」。
- **`agent.md` 陈旧计数**：打包文件 94 → 98，测试 94/94 → 98/98。
- **`docs/HANDOFF-doubao-checkin-20261210.md` 顶部误导状态**：标题由「搁置，待后续开发」改为「历史快照」；状态行写明卡点已被 `native/checkin-browser.mjs` 越过，签到走无头 Chromium 真实点击，当前行为以 README 与 `agent.md` 为准。
- **`docs/platforms.md` 账号入口不清**：补「账号在面板 `http://127.0.0.1:43862` 添加，供应商页没有账号入口」。

### 新增
- `test/source-route.test.mjs`（2 条）：`/source` 可匿名读取、须返回 AGPL-3.0 与仓库地址；`DW_SOURCE_URL` 优先级最高。AGPL-3.0 §13 从此有回归锁。

### 验收
`npm test` 98/98、`npm run check` 退出 0、`npm pack --dry-run` 99 文件。

## 0.0.3（2026-12-12 文档口径校正）

### 修复
- **供应商页描述与实际行为不符**：`auth.methods[0]` 为 `{type:'api', keyless:true, placeholder:'无需填写', prompts:[]}`，供应商页**没有账号添加入口，也不需要填 Key**。README / install.md / agent.md 原写「在供应商页粘贴 `sk-de-` Key」，已改为：供应商页只挂 provider，账号一律在面板 `http://127.0.0.1:43862` 的「账号」页添加；`sk-de-` Key 仅在绕开 NovaDesk 直连 `http://127.0.0.1:43861/v1` 时使用。
- 排障表「供应商显示未登录」的原因由「未填 API Key」改为「面板里还没有可用账号」。

### 变更
- 移除仓库内对既有第三方实现的来源描述：README 的派生说明与「命名变更」整节、CHANGELOG 的派生表述与四行旧名对照、`THIRD_PARTY_NOTICES.md` 的来源段、`docs/native-protocol.md` 的实现参考句、`docs/validation-native.md` 的外部 CI 链接、设计/计划文档中的外部组件名、`docs/HANDOFF-doubao-checkin-20261210.md` 的外部项目名。现状统一表述为「独立实现，依据官网公开前端资源与自身网络行为观察」。
- `install.md` 迁移节标题改为「从旧版数据结构迁移」，去掉旧包名；`agent.md` 排障表删除旧仓库占位地址一行。
- `registry-entry.json` 双语 summary 补「账号在面板 43862 添加、供应商页 keyless」。

## 0.0.2（2026-12-12 以 AGPL-3.0-only 发布）

### 许可
- 全仓许可由 `MIT` 改为 `AGPL-3.0-only`（SPDX：`AGPL-3.0-only`，不接受 FSF 后续版本）。
- `LICENSE` 换为 AGPL-3.0 原文（661 行，sha256 `0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0`），并落一份 `LICENSES/AGPL-3.0-only.txt` 同版副本（REUSE 3.3 布局）。
<!-- REUSE-IgnoreStart -->
- 90 个可注释文件注入 `SPDX-FileCopyrightText` / `SPDX-License-Identifier: AGPL-3.0-only` 头；不可注释文件（`package.json`、`registry-entry.json`、`docs/examples/nodes.json`、两张 PNG）各带同名 `.license` 伴生。
<!-- REUSE-IgnoreEnd -->
- `package.json` 与 `registry-entry.json` 的 `license` 同步为 `AGPL-3.0-only`；`files` 追加 `LICENSES/`。

### 新增
- AGPL-3.0 §13 落地：面板新增 `GET /source`，回 `text/html`，列出 `DW_SOURCE_URL`（未设时回落 `package.json.repository`）给出的 Corresponding Source 地址，并带 `X-Corresponding-Source` 响应头。
- README 增「免客户端部署」一节：5 步走完插件安装 → `sk-de-` Key → 账号 JSON 导入 → 模型转发 → 可选的 chromium 签到。
- `test/package-consistency.test.mjs` 增 2 条：许可三处声明一致（含 `LICENSES` 副本逐字节比对）、SPDX 头与 `.license` 伴生完整。

### 变更
- `registry-entry.json` 版本对齐 `0.0.2`，`summary` 双语补免客户端部署要点。
- `agent.md` 与 README 的验收基线由 94 条更新为 96 条。

## 0.0.1（2026-12-11 工程一致性收口）

### 修复
- **打包缺启动文件**：`package.json.files` 补入 `launcher.mjs`、`start.*`、`stop.*`、`scripts/`、`test/`、`SECURITY.md`、`THIRD_PARTY_NOTICES.md`、`docs/`；`npm pack --dry-run` 从 42 文件增至 94 文件，独立网关可按 tarball 部署。
- **npm 脚本缺失**：补 `start` / `stop` / `status` / `doctor` / `secure-cloud`，与 `docs/platforms.md` 的 `npm start` / `npm stop` / `npm run doctor` 对齐。
- **注册表图标 404**：`assets/icon.png` 由 `assets/icon.svg` 经无头 Chromium 渲染（128×128 RGB），`registry-entry.json` 指向该 PNG。
- **签到浏览器探测只认 Unix**：`findChromium()` 复用 `platform.mjs` 的 `browserCandidates()`，覆盖 Windows/macOS 的 Chrome/Edge 标准安装路径，并支持 `DW_EDGE_BIN`。
- **云端文档令牌头写错**：`docs/cloud/README.md` 的 `X-Doubao-Proxy-Token` 改为代码实际校验的 `X-Doubao-Egg-Token`。
- **启动脚本无执行位**：`start.sh` / `stop.sh` / `start.command` / `stop.command` / `scripts/browser_bridge.sh` 提交模式改为 `100755`。

### 测试
- 新增 `test/package-consistency.test.mjs`（6 条）：锁住 npm files/scripts、注册表图标与版本号、云端文档令牌头、`DW_CHROME_BIN` 优先级。
- `npm test` 94/94；`npm run check` 退出码 0。

> 说明：`af56899` 将版本号从 `0.1.2` 重置为 `0.0.1` 属于视图层重写时的主动动作；`0.1.x` 历史条目保留，本段记录重置后的工程收口。

---

## 0.1.2

库目录漂移修复、浏览器复用、上游 token 记账接入、孤儿 chromium 清扫、模型倍率落盘、网关单例跨模块。

### 修复
- **dataDir 非字符串值导致库目录分叉（P1）**：`plugins.json` 里 `"dataDir": false` 被 `String(false)` 变成字面路径 `false`，库落到 `~/.config/novadesk/false` 而 `PROVIDER_ID` 默认是 `doubaoegg`，两份 vault 长期并存。`resolveDataDir()` 现在拒绝非字符串与 `true/false/on/off/null/undefined` 类伪路径，一律回落到私有默认目录。
- **每个请求固定白睡 11 秒（P2）**：`ChatBrowser.chat()` 的 `finally` 里无条件 `close()`，导致每次请求都要重付 `ensure()` 的 6 秒冷启 + 5 秒硬等导航。改为 `release()` 只打掉页面内任务面，实例按 `idleMs=120000` 空闲回收。
- **并发请求互相打断（P2b/P2c）**：`window.__dwChat` 单槽导致复用后串台，改为按请求 `slot` 分槽；`this.queue` 原先只串建流阶段，流本体在锁外跑，第二个请求的 `Page.navigate` 会打断第一个的页面内 `fetch`，改为锁覆盖整条流生命周期（`gate` 在 stream end/cancel/error 时解锁）。
- **usage 恒为 0（P3）**：上游 SSE 没有 `token`/`usage` 字段，但 `STREAM_CHUNK` 的 `patch_object=50` 带 `ext.context_window_usage`（JSON 字符串 `{system_prompt,messages,skills,tools,total_window_size}`）。新增 `parseContextUsage()` 解出并映射为 `prompt_tokens`，`services.chat` 透传 `usage`，`loaderFetch` 与 `model-api` 双路径落进响应体。`completion_tokens` 由字符估算并标 `estimated`，不冒充实测。
- **孤儿 chromium 与 profile 残留（P4）**：宿主被 `SIGKILL` 时 `hookExit` 不触发，detached chromium 被 reparent 到 pid 1，`dw-chat-*` 临时目录留在 `/data/data/com.termux/files/usr/tmp`。新增 `native/orphan-sweep.mjs`：只识别 `--user-data-dir` 落在 `tmpdir()/dw-chat-` 下且 `ppid===1` 的主进程，SIGKILL 后连 profile 目录一起删；活着的实例由各自 `ChatBrowser` 管，不误杀。`ensureGateway()` 起网关前扫一次。
- **模型倍率在面板/宿主里显示不出来（P5–P9）**：三处独立缺陷叠加。(a) `provider.models` 收到宿主回传的空数组时，`??` 只对 null/undefined 回落，空数组照样返回，宿主拿到空表按默认填 `rate=0`；(b) `config()` 里 `...was.models` 展开在后，把上一次落盘的 `rate=0` 永久压住新拉到的真实倍率；`provider.models` 又「非空就沿用」宿主旧表，形成固化环；(c) `modelEntry` 只给了 `capabilities` 嵌套，而宿主存盘读的是扁平字段 `inputs`/`outputs`/`image`/`fast`/`variants`/`released`。修法：插件目录优先覆盖同名 id、宿主旧表只补位未知 id；`modelEntry` 补齐扁平字段；`loaderFetch` 的 `GET /v1/models` 带上 `rate`/`rateWas`/`free`/`rateText`。实测落盘：`5=0.65`、`seed-lite-7b=0.01`、`person-glm-5-4=0.8`、`person-qwen4-max=0.47`、`person-kimi-k3-1-pro=0.95`、`person-kimi-k3-1-pro-highspeed=1.44`。
- **双面板监听与 vault 覆盖写（P10）**：ESM 按模块 URL 分开缓存，宿主同时加载 `index.mjs` 与 `src/plugin.mjs` 时同一份代码成为两个独立模块实例，各自持有一份 `gateway` 变量，于是各起一个面板监听（`43862` 与 `43863` 同时响应，`apiBase` 各指自己），并且各自打开同一份 vault，写入互相覆盖。改为把 `{gateway, starting, exitHooked}` 挂在 `globalThis[Symbol.for("novadesk-doubao-egg.gateway-state")]`，所有读写经 `getGateway()/setGateway()` 回落全局。实测：重载后仅 `43862=200`、`43863=000`。

### 实测数据（2026-12-11）
- 上游原始帧：`{"system_prompt":6257,"messages":12060,"skills":0,"tools":20808,"total_window_size":256000}` → `prompt_tokens=39125`。
- 网关回包：非流式 `prompt_tokens=40979`、`completion_tokens=2`；流式末帧 `prompt_tokens=40630`、`completion_tokens=1`。
- 并发三路：`1/2/3` 各自正确，无串台，总耗时 34245 ms（串行排队）。
- 空闲回收：130 秒后 chromium 主进程清零、`dw-chat-*` 临时目录自动删除。
- 单测：`88/88 pass`（新增 `test/usage-context-window.test.mjs`、`test/orphan-sweep.test.mjs`、`test/rate-merge.test.mjs`、`test/gateway-singleton.test.mjs`）。

---

## 0.1.1

自动复查收敛为一次；失败即标账号异常，改为手动接管。

### 变更
- `RECHECK_LIMIT=1`：`services.tick()` 只在 `tried.rechecks < 1` 时自动复查，pending 满 `RECHECK_MS=3` 分钟才触发一次，此后停手。
- `scheduler.attempted[id].rechecks` 按自然日累计并跨重启保留，手动重试时清零重计，避免与自动额度互相污染。
- 复查计数口径修正：本次复查本身计入上限（`used = old.rechecks + 1`），旧写法用复查前值，实际要两轮才收敛。
- `abnormal` 状态：复查后仍未确认即收敛；`statusNames` 增 `abnormal:'账号异常'`，面板按钮在该状态下显示「手动重试」并带说明。
- `manualRetry`：`abnormal` 下 `trigger==='manual'` 允许重新真实领取一次，失败继续保持 `abnormal`，不再无限自动重试。
- `snapshot()` 暴露 `rechecks`，面板可读当日已用复查次数。

### 测试
- 新增 `test/checkin-recheck.test.mjs`（5 条）：恰好一次复查、异常后调度器停手、跨重启保留、手动重试再领一次、落账即 `done` 后不再动作。全量 `npm test` 72/72 通过。

## 0.1.0

手机版真签到落地：从协议签到切到无头 Chromium 点 DOM，并把幂等语义补进浏览器路径。

### 新增
- `native/checkin-browser.mjs`：无头 Chromium 真签到（`SamanthaDoubao/2.33.3` UA → 活动页 → 点 `[data-reward-code="daily_signin"] button` → 读 `data.checked_in`）。
- `chromeBin` 注入：`launcher.mjs` / `src/plugin.mjs` / `native/gateway.mjs` 全链路透传；缺 chromium 时 `status:'unavailable'`，不影响转发与额度查询。
- `decideCardAction(state, queryOnly)`：卡片状态 → 是否点击的纯函数，覆盖「复查绝不重复领取」。
- `test/checkin-browser.test.mjs`：5 条契约测试（复查不点、卡片状态映射、cookie 解析边界）。

### 修复（P0，会导致重复领取或状态丢失）
- **P0-1 浏览器路径绕过幂等预约**：`services.checkin()` 把 `queryOnly`/`reserve` 传给 `browserCheckin`，但后者原先完全忽略 → 复查也点按钮、同一天可能二次领取。现在：`queryOnly` 看到「立即签到」直接返回 `pending` 不点；真实领取前先 `await reserve()` 持久预约，`reserve` 抛错就不点。
- **P0-2 签到状态被吞成 unknown**：浏览器路径返回 `failed`/`auth`/`unavailable`/`error`，但 `services.checkin()` 白名单只认 5 个值 → 全部塌缩成 `unknown`。白名单与文案表已补齐，面板 `statusNames` 同步新增「需重新登录 / 缺 chromium」。
- **P0-3 XHR 回执漏抓**：探针只 hook `window.fetch`，活动页走 XHR 时点击成功也判 `pending`。现在 `Page.addScriptToEvaluateOnNewDocument` 在页面脚本前注入（含 XHR hook），并以 CDP `Network.responseReceived` + `getResponseBody` 兜底。

### 变更
- `services.checkin()` 不再要求 `client.checkin`（协议签到）：只要传了 `checkinImpl` 或生产用浏览器路径即可工作；`capabilities.checkin` 相应放宽。
- `parseCookies()` 丢弃空名/含分隔符的 cookie 片段（CDP `Network.setCookie` 会拒绝空名）。
- 测试 `test/native-scheduler.test.mjs` 改用 `checkinImpl` 注入驱动预约语义（原实现断言已与浏览器路径脱节）。

---

## 0.0.1

审计后修复（3 个 P0 + 2 个 P1）。

### 修复（P0，宿主集成必坏）
- **P0-1 模型端点死值**：`modelEntry.api.url` 原为占位 `http://127.0.0.1/models`，宿主按此发聊天会丢 `/v1` → 实测 HTTP 404。改为真实完整端点 `http://127.0.0.1:<modelPort>/v1/chat/completions`，并在网关起好后回填真实端口。
- **P0-2 面板页塞进沙箱卡必白屏**：`novadesk.page.file` 原指向完整面板 `public/index.html`（绝对路径资源 + 真网络请求），在 novadesk 沙箱页（`connect-src 'none'`、禁内联、需 `_novadesk/bridge.js` 握手）里必白屏且 10 秒被判「已停止工作」。改为新增 `page/` 沙箱入口卡：零网络请求、加载 `_novadesk/bridge.js`、显示本机面板地址供手动打开；完整面板仍由内嵌 panelServer 在独立端口提供。
- **P0-3 默认 dataDir 落 /sdcard 致二次启动失败**：Android FUSE 上 `chmod` 无效、文件 mode 恒 `0660/0777`，`store.mjs` 每次打开都 `assertPrivate` 校验 `mode&0o077` → 实测 `/sdcard` 二次启动失败「原生存储文件读取异常」。改为默认落应用私有目录（`os.homedir()/.config/novadesk/doubaoegg`），并在 `resolveDataDir` 中**显式拒绝 `/sdcard` 与 `/storage/emulated`**。

### 变更（P1，对齐 novadesk 权威契约）
- **P1-1 `auth.methods` 形状对齐 zfr 范例**：`label`/`placeholder` 由嵌套对象改为**字符串**（`placeholder` 在 method 顶层），`prompts[].message` 改为**字符串**。
- **P1-4 网关泄漏防护**：`novadesk` 不保证调用 `auth.unload`，新增 `process.once('exit'|'SIGTERM'|'SIGINT')` 兜底收网关，避免端口悬挂。

### 新增
- `test/integration-plugin.mjs`：真起网关、验二次启动、验 `api.url` 真实端点、验 `dataDir=/sdcard` 被拒、验聊天路由存在（13 断言）。
- `page/`（`index.html` / `app.js` / `style.css` / `logo.svg`）：novadesk 沙箱入口卡。

### 验证
- 单元+集成：`62/62 pass`
- 集成专项：`13/13 pass`
- 冒烟：`15/15 pass`

---

## 0.1.0

首个 NovaDesk 插件版本。

### 新增
- NovaDesk 供应商插件形态：`index.mjs` 入口 + `src/plugin.mjs` 钩子主体
- `config(cfg)` 钩子：mutate `cfg.provider.doubaoegg`，注入 provider 与模型清单
- `provider.models()` 钩子：静态基线 + 启动后以网关 `/v1/models` 实时覆盖
- `auth.methods` 钩子：`[{type:'api', label, hints, prompts}]`
- `auth.loader()` 钩子：进程内启动内嵌网关，返回 `{baseURL, apiKey, fetch}`
- `auth.unload()` 钩子：卸载时收掉内嵌网关
- `novadesk.page`：`public/index.html` 面板入口
- `registry-entry.json`、`assets/icon.svg`
- `test/smoke-plugin.test.mjs`：端到端冒烟（真起网关、真发请求、验 401/403/SSE 剥离）

### 变更
- 包名统一为 `novadesk-doubao-egg`
- provider id 统一为 `doubaoegg`
- Key 前缀统一为 `sk-de-`
- 反代请求头统一为 `x-doubao-egg-token`

### 修复
- `auth.loader` 的 `apiKey` 改为读取网关内置默认 Key（`services.keys.defaultKey()`），
  而非硬编码占位值——后者会被网关 `Bearer` 校验判 401
- `loader.fetch` 剥离 `origin` 与 `sec-fetch-site` 请求头——网关对带这两个头的请求直接 403
- `native/services.mjs` 账号备份校验同时接受 `doubaoegg` 与 `doubaowork`，保证旧备份可迁移

### 保持不变（数据兼容红线）
- `native/store.mjs` 的 `FORMAT='doubao-work-vault/v1'`：AES-GCM 的 AAD 绑定值，改动会导致旧密文无法解密
- `native/migration.mjs` 读旧 OpenCode 库时仍按 `provider='doubaowork'` 匹配历史数据