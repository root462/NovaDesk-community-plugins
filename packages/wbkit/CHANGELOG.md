# 更新记录

## v0.5.12

**新增：删除账号（工具 + 页面）**

- 新增 `wbkit_pool --action delete`：按账号键精确删，或按完整 uid 删（同一 uid 跨 `workbuddy` / `codebuddy` 两套前缀一起清）。`uid` 在 delete 里是完整匹配，不做前缀模糊匹配，避免误删
- 删除同时清理 `workbuddy-pool/state.json`、`wbkit-checkin.json`、`actions.json`、`tasks-accounts.json` 里记着它的条目，`history.json` 保留；`plugin-auth.json` 写入前自动留 `.pool.bak` 备份，删后宿主自动重启刷新账号列表
- 页面账号卡动作行最右、紧凑行展开区「登录态」那行加「删除」按钮：两段确认（点一下变「确认删除」，4 秒内再点才生效，超时复原），提交后宿主自动重启
- 修：`lib/actions.mjs` 的签到即时回写因 `STATE_FILE` 未导入一直没生效（被 `try/catch` 静默吞掉）
- README 截图按当前版面重拍（含删除按钮）
- 测试 83 条（新增 `test/remove.test.mjs` 6 条：精确删除、跨前缀同 uid、不模糊匹配、缺参数、状态清理、页面 pendingDelete 去重）

## v0.5.11

**修：国际版账号积分余额恒显示 100 / 100**

- 修：`lib/quota.mjs` 的 `summarise()` 与逐包 `detail` 取的是资源包**总量**字段 `CapacityRemain` / `CapacitySize` / `CapacityUsed`，而国际版（`www.workbuddy.ai`）的消耗只记在**本期周期**字段 `CycleCapacity*` 上、`CapacityRemain` 恒等于总量。结果账号页永远显示 `100 / 100`、used 0。现在改走 `CycleCapacity*Precise → CycleCapacity* → Capacity*Precise → Capacity*` 优先取值，与 `lib/engine/credits.mjs` 的 `parsePackageAccount` 同口径（含三量互补、0 视为有效读数），派生的合计与 `asUsage` 窗口显示同步修正
- 国内版两类字段同步扣减，结果保持不变
- 测试 77 条（`test/quota.test.mjs` 新增 4 条：国际版周期读数、取值优先级、三量互补、国内版不变）

## v0.5.10

**修：签到状态读不到、成长「已完成」与状态点打架**

- 修：novadesk auth 插件（或 novadesk 原生签到）已经签过，wbkit 页面却看不到。原因是快照顶层的 `checkin.accounts` 只读 wbkit 自己的 state 文件，那份可能停在几天前；行级记录其实已经识别到今天。现在顶层会把行级记录合并进来（同一账号以行级为准），并丢掉非今天的旧账
- 每日签到卡片现在列出每个账号的签到状态（已签到 / 未签到 + 时间），副标题显示「今天已签 N/M」，不用再点开账号详情才能确认
- 修：成长任务跑过一次后按钮变「已完成」，但紧凑行状态点还是橙色。两处用了不同判定（按钮看 `lastAction.ok`，状态点看 `done === total`）。现在统一走一个 `growthState()`，按钮和状态点同源
- 修：`需本人完成`（manual / unforgeable）的任务永远做不完，却被算进完成度，导致「已完成」永远到不了。现在完成度只按插件能自动做的任务算（`autoDone / autoTotal`），manual 单独计数
- 任务进度表同步改成 `autoDone/autoTotal`，「未完成」列会标出哪些需本人去做，表下加一行说明
- 测试 73 条

## v0.5.9

- 修：刷新按钮的转圈一直转，用户没点也在转。`.spin` 的 `display: inline-block` 盖掉了 `hidden` 自带的 `display: none`，补一条 `.spin[hidden] { display: none }`
- 账号池可以超过 5 个了（@domain1354 贡献，#10）：之前「只支持 5 个」不是宿主限制，是 wbkit 自己的 drop 逻辑——`importRecords` 把「这次清单里没有的、之前 wbkit 导入的账号」一律当已消失清掉，分次加账号时每加一批就顶掉上一批，总数被锁在最后一批。现在增量导入只加/更新不删；整包替换时显式传 `prune=true` 才清理清单外的旧账号（`wbkit_pool --prune`）
- 探活改成并发（上限 5 并行）：20 个账号导入不再顶到插件 20 秒加载上限
- 导入成功且有新增账号时，插件自动重启一次，novadesk 立刻认到新账号、进路由
- 测试 73 条（新增 `test/importer-prune.test.mjs` 2 条：增量不删 / 整包才清）

## v0.5.8

- 刷新按钮加了加载态：细环 spinner + 文案变「刷新中…」，点击期间按钮置灰不可重复点。环的颜色跟着按钮文字走（`currentColor`），深浅主题都不用单独调
- 折叠行的 4 个状态点（健康 / 签到 / 成长 / 旅行）悬停出提示，替代原来要等一秒的原生 `title`。纯 CSS 实现，无 JS、无依赖
- `.rows` 去掉 `overflow: hidden`（否则提示浮层会被裁掉），首尾行自己带圆角，视觉不变

## v0.5.7

**修：宿主新建的账号（只有令牌、没有 `uid`）签到与旅行状态互相覆盖**

- 状态键改成「有 `uid` 用 `uid`，没有就用账号键」：签到（`lib/schedule.mjs`）、猫猫旅行（`lib/pet.mjs`）、单账号动作与自动成长任务（`lib/actions.mjs`）三处一致。之前这些账号全挤在同一个空键上，一条记录盖掉另一条，页面上只显示得出来一个
- 状态记录补 `key` 字段，快照与页面按 `key` 对齐账号列表：账号本身的 `uid` 也是空的，只按 `uid` / 昵称对不上（或串到别的账号），现在按 `key` 对，昵称照旧映射
- 老记录不用迁移：键仍是 `uid`、记录里没有 `key` 时照旧按 `uid` 对齐
- 测试 71 条（新增 `test/state-key.test.mjs` 6 条：状态键回退、两条记录不再互相覆盖、快照按 `key` 对齐）

## v0.5.6

- 修：签到加了积分、刷新快照后余额还是旧的。页面原来优先用引擎缓存 `credits.json` 覆盖实时结果，而这份缓存在 0.5.0 去掉守护进程后就不再更新。现在**实时接口优先**，缓存只在实时读不到时兜底
- 积分包明细不再只取前 4 个：余额、明细合计、到期时间三者一致（实测三个账号 `余额 == 明细合计`）

## v0.5.5

- 修：原生插件/插件钩子已经签到成功，wbkit 页面却显示未签到——原因是内置记录里有一条旧日期，优先命中后把「今天」的记录挡住了。现在按日期取今天的一条，旧记录直接跳过

## v0.5.4

- 折叠行旅行状态点：`已达上限` 与 `旅行中` 一样显示绿色，和按钮的完成态一致；只有还能旅行时才显示灰色

## v0.5.3

**修：顶部「最近作废」信息不全**

- 顶部第三格原来只显示到期时间，现在补上「N 天后 · 账号 · X 积分」，能直接看出是哪个账号、多少积分要到期
- 积分包截断的修复（v0.5.2）保留
- 测试 65 条

## v0.5.2

**修：账号积分包信息不全**

- 快照不再只截前 20 个积分包，改成全部带上：之前超过 20 个包的账号会少包，余额与明细对不上（例如 21 个包的账号只显示 20 个、少 100 积分）
- 卡片与展开区仍只展示前几个，但底层数据完整，余额、积分包明细、快到期时间三者一致
- 测试 65 条

## v0.5.1

**页面细节打磨 + 两处部署问题修复**

- 紧凑视图：一行一账号，四个状态点（健康 / 签到 / 成长 / 旅行，按状态变色）；余额下方是「剩余/总量」进度条，末段按积分包到期时间上色（≤2 天橙、≤10 天绿橙）；点击整行展开详情
- 展开详情：左栏登录态 + 积分包明细，右栏签到 / 成长 / 猫猫旅行三块标题右侧直接给状态或动作（已签到 / 旅行中 / 已达上限 / 成长），签到不再单列时间
- 导入 / 导出：三个按钮一行（导入到 novadesk、导出到 wb-switch、展开），导入导出信息一行；「清理」改为「已删除 N 个旧账号（本次导入里没有的）」，导出显示完整路径
- 页面最大宽度 1200px，卡片一行三张；卡片区块标题「近期作废」纠正为「积分包 · 前 5」
- 成长任务自动跑加防风控：到点随机推迟 0–5 分钟，账号之间随机间隔 4–10 秒；面板时间控件与签到 / 旅行对齐
- 修复签到 ±3 分钟抖动的状态引用错误（会抛 ReferenceError，且抖动不落盘）
- 修复 Docker 下配置目录找错：HOME 为 `/config/home` 时找不到真实的 `/config/novadesk`（issue #4）
- 并入 Windows 上 `page/data.js` 写不出的修复（`URL.pathname` → `fileURLToPath`，issue #1 / #2 / PR #3）
- README 重写并补充截图（`docs/`，账号名已脱敏）
- 测试 65 条全绿

## v0.5.0

**去掉常驻本地服务/任务看板，全部进程内 + 面板快照**

- 删除 `service/`（daemon+看板）与 `novadesk.page.service`、`wbkit_tasks` 工具、`service`/`servicePort` 选项；不再占端口、不起后台进程
- `wbkit_models` 改为**直连**（进程内读登录态、打 `/v3/config`），不依赖服务
- 面板新增只读区块：后台排程、今日统计、提醒（积分/登录快到期、需本人完成的任务）、**任务进度**（刷新时拉任务树算完成/进行中/待接）、最近执行历史；积分包显示前 5、总数另记
- 顶部「刷新」按钮：改 options → 重载插件重生成快照 → 整页重载（含余额与任务进度）
- 旅行仍在面板定时：开关 + 间隔（默认 30 分钟），插件加载/请求时推进
- `wbkit_growth action=task` 仍是进程内引擎流水线，并把结果追加到历史（面板读）
- 测试 60 条全绿

## v0.3.1

- 账号页认识社区插件的三种登录（`lib/view.mjs`）：浏览器登录照常显示余额与积分包；桌面登录态与 API Key 也会列出来（分别显示账号名 / `API key ·尾四位`），但不再去打余额接口、不再显示成「读取失败」，而是写清为什么读不到
- 快照新增 `kind` 字段（`oauth` / `desktop` / `api` / `none`）；API Key 除尾四位外一个字节都不进页面
- 测试 50 条

## v0.3.0

**修：wbkit 导入的账号现在能被 `opencode-workbuddy-auth` 认到**
- 账号键按 novadesk 的实际规则落：第一个账号用裸键 `workbuddy`（默认账号），其余 `workbuddy#<后缀>`；前缀一律用已装社区插件声明的 id（`lib/keys.mjs`）
- 新增 `lib/adopt.mjs`：插件加载时自动把孤儿键（`codebuddy#…`）搬到 `workbuddy` / `workbuddy-ai`，只改键名、token 一字不动、幂等；有宿主 `client` 时走 `auth.set`/`auth.remove`，novadesk 不重启也能看到账号
- 搬家时顺带把 `workbuddy-pool/state.json`、`wbkit-checkin.json`、`wbkit-transfer.json` 里的账号键一起改，余额/签到记录不会变孤儿
- 导出改为按「域或 id」认账号，不再只认 `workbuddy*` 前缀；同一份导出里的重复 uid 只导一次
- `wbkit_pool --action adopt` 保留，输出会说明是经宿主即时生效还是需要重启
- 修：状态文件目录不存在时导入报 ENOENT（新机器上第一次导入），现在自己建目录
- 测试 49 条（新增账号键规则、孤儿键搬家、导入后能被 `workBuddyAccounts` 认到）

## v0.2.4

- 新增 `wbkit_pool --action adopt`：novadesk 改名后账号可能挂在一个没有插件声明的 id 上（`codebuddy#…`），供应商因此显示未登录；这条命令把账号键改回**已装插件真正声明的 id**（`workbuddy` / `workbuddy-ai`），摘要不变
- `servedIds()`：检测本机装的是哪个社区插件，导入/改名都以它声明的 id 为准，不再跟着 store 里可能已经没人认的前缀跑
- 测试 36 条

## v0.2.3

- 导入不再「看起来没反应」：同一 uid 已在 store 里就沿用它的摘要、只换 provider 前缀，页面显示「新增 X · 改名 Y · 清理 Z」；全是老账号时直接说「已是最新（N 个账号都在）」
- `added` 只统计真正新增的账号；导出到不可写路径时返回错误而不是抛异常
- 导出的关键修复：novadesk 改名后重复导入不会再把旧键删掉重建，账号键从此稳定

## v0.2.2

- 推 `v*` 标签由 GitHub Actions 自动建 Release，正文取本文件里同名那一段（`.github/workflows/release.yml`）
- 版本号只做一次发版演练，功能与 v0.2.1 相同

## v0.2.1

**修：novadesk 0.1.1993 改名后页面 0 账号**
- 账号识别改为「provider id 或域命中」：`workbuddy` / `workbuddy-ai` / `codebuddy` / `codebuddy-ai` 都认，国际版按 `-ai` 或 `.ai` 域判断
- 页面 0 账号时隐藏签到/旅行卡片，签到行只保留还存在的账号
- 导入时探测 store 里实际在用的那套 id 再落库，novadesk 再改名也不会导进没人认的键
- `region` / `health` 兜底：状态文件缺新键时按 provider 判国内、能读出余额即 `ok`

**新：导入 / 导出账号**
- 页面上粘贴 wb-switch 导出的整份 JSON 即可导入（数组 / `{accounts:[…]}` / 单对象都认，同 uid 只留活得最久的一份，账号名用昵称）
- 「导出 wb-switch 格式」写成 `~/.config/novadesk/wbkit-export-<时间>.json`，与 wb-switch 导出同构，换机器与备份可用；页面只显示文件名与条数
- 命令行：`wbkit_pool --action export|import|list|check`

## v0.2.0

- 去掉对 `opencode-workbuddy-auth` 的 vendor：供应商、登录、余额交回社区插件，本插件只做补位
- 入口只导出一个插件函数（`tool` + `chat.headers`），不再注册 `provider` / `auth`
- 签到自己调 `daily-checkin`，并先看 novadesk 原生签到记录，签过不发请求

## v0.1.0

首个版本：账号池导入、余额与积分包、签到、猫猫旅行、成长计划、官方用量、账号页。
