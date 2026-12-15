# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

在 novadesk 里使用国内 AI 编程工具（WorkBuddy、MiniMax Code、Trae CN、Qoder CN）个人账号的个人用户，以及本插件的作者本人。典型场景：日常维护多个国内个人账号——导入/导出/切换账号、看余额与积分包、每日签到、给快过期的登录态续期、查用量。多个账号是常态（作者线上 27 个：WorkBuddy 13 / MiniMax Code 11 / Trae CN 2 / Qoder CN 1）。

## Product Purpose

把 novadesk 上各家 provider 的日常操作集中到一个插件、一个账号页：让用户看清每个账号的状态与积分，常用动作（签到 / 保活续期 / 导入导出）能一键或定时完成，不必手动跑 CLI 或在多个插件之间来回。成功 = 打开账号页几秒内看清"哪些账号可用、还剩多少积分、今天该做什么、谁的登录态快过期"，并能直接做完。

## Positioning

补位而非替代。供应商、登录、请求签名与余额接口由各家的社区插件提供（`@novadesk-community/opencode-workbuddy-auth`、`opencode-minimax-auth`、`opencode-trae-auth`、`opencode-qoder-auth`）；allkit 只补它们没有的部分（账号池、签到补位、保活续期、到期预警、用量趋势、导入导出、账号页），**不注册 provider、不接管登录**，因此不会和社区插件抢 provider id，也不会在供应商页多出"未登录"卡。

## Operating Context

- 运行在 novadesk 插件宿主内；账号登录态来自 novadesk 配置目录下的 `plugin-auth.json`（路径按 `NOVADESK_CONFIG_DIR` → `XDG_CONFIG_HOME/novadesk` → `~/.config/novadesk` 顺序解析）。
- 插件页是沙盒 iframe：**没有网络、不能弹窗**；数据来自插件加载时写的一份 `page/data.js` 只读快照，页面「刷新」按钮通过改 options 触发插件重载、重新生成快照。
- 服务的账号按 provider 分：WorkBuddy（含 `workbuddy-ai` 国际版）、MiniMax Code、Trae CN、Qoder CN。WorkBuddy 账号另有地区维度（大陆 / 港澳台 / 国际），判定见 `lib/region.mjs`。
- 依赖 novadesk 原生签到记录（`plugin-checkin.json`，键形如 `<provider>|<账号键>`）做补位判定；`workbuddy-checkin.json` 是旧的原生 WorkBuddy 账本。

## Capabilities and Constraints

能力：
- 账号池：导入 / 导出（wb-switch 格式）/ adopt（把孤儿账号键改回已装插件声明的 id）
- 每日签到：先看 novadesk 原生记录，没签过才补；可开关 + 时间。WorkBuddy 走 novadesk 原生调度，MiniMax Code / Trae CN / Qoder CN 支持「立即签到」手动补签（Trae 走官方 `checkin_credits` status/claim，Qoder 走每日 `campaigns` 领取）
- 自动保活：按各账号到期时间排期（带 ±抖动错峰），进入续期窗口前用**该账号本身**经 novadesk 网关发一个 1-token 请求触发上游刷新（带 `X-NovaDesk-Account` 钉住账号、戴对应客户端 UA，不耗额度）；保活条按账号计数显示「X 成功 / Y 失败」，失败账号标出脱敏原因，鉴权失效（token 被吊销）标「需重登」并停止重试，从未执行也预算出下次时间
- 到期预警：登录态与积分包快到期时列进体检摘要，阈值（默认 7 天，1–30 可调）页面可改
- 今日体检：登录态异常、今天签到失败或要验证码、保活失败的账号列出来，账号数旁挂红点，判定全部来自本地状态文件；摘要与红点随当前 provider 页签与区域（全部 / 国内 / 国际）切换，切到哪个 tab 就只看那一家
- 用量趋势：近 30 天每日消耗折线（7/30 天可切），按 provider 分开画；缺数据的日期断开不补零
- 账号导入/导出：WorkBuddy 走 wb-switch；MiniMax Code / Trae CN / Qoder CN 各用本 provider 的 JSON，导入先 dry-run 预览、落库前自动备份 `plugin-auth.json`
- 模型目录：`allkit_models` 直连读 `/v3/config`（只读，不调模型、不花积分）
- 官方用量：`allkit_usage`
- 跨 provider 只读工具：`allkit_accounts`（按 provider 列账号名、区域、套餐、余额、登录态到期与今日签到状态，不含令牌）、`allkit_quota`（按 provider 查额度明细与「读不到」的具体原因）
- 猫猫旅行：开关 + 间隔（默认 30 分钟），插件加载/请求时按间隔推进
- 成长任务：`allkit_growth action=task` 走进程内引擎流水线（接取→点亮→轮询→达标领奖）；可选 `autoTasks` 每日按北京时间自动跑一轮
- 账号页：按 provider 分页签，页签内再按区域（全部 / 国内 / 国际）切；卡片 / 紧凑两种密度；余额、积分包、健康、签到、今日统计、提醒、每账号 签到/保活/导入导出 按钮；排序、置顶、隐藏零余额、预警天数存 options

约束：
- 0.5.0 起**没有本地服务/端口**，全部在插件进程内跑
- ESM、零 npm 依赖、测试用 `node:test`
- 沙盒页不能联网，所有动作只能写进 options 由插件在加载/请求时消费
- 令牌（access/refresh）**绝不进页面快照**；含 token 的导出只在显式点「导出」时生成
- 保活的定位是「隔几天主动发一个最小请求」，与 novadesk 原生的「有请求才续」不是一回事，不互相替代

明确未决：
- `autoTasks` 默认关闭，由用户在面板里自行开启
- 国际版账号只做只读展示，不做国际版任务自动化

## Brand Commitments

- 名称：`allkit`
- 界面语言：中文
- 主色：WorkBuddy 品牌绿（约 `#0f9c78`，派生渐变 `#00cfa8 → #17be6b`）
- 令牌绝不进页面快照

## Evidence on Hand

- 仓库 `chenxiban/allkit`（gitee `yongjiachenAdvance/allkit`）：README、CHANGELOG、NOTICE、24 个测试文件；真实市场验证来自 GitHub issues（Windows 路径、Docker 路径、任务调度等）。
- 真实账号、余额、令牌仅存在于部署机上的 novadesk 配置目录，不得写入仓库、页面快照或对外传播。
- 没有对外 testimonials、客户案例、benchmark 数据；未来工作不得编造。

## Product Principles

1. 补位不越界：不接管登录/provider，不与社区插件冲突。
2. 安全优先：只读快照，令牌不落页面。
3. 常用动作要一键或定时，不逼用户跑 CLI。
4. 诚实显示：读不到就说原因（桌面登录 / API key / 登录异常），不假装成功。
5. 轻量：无守护进程、零依赖、单插件装完即用。

## Accessibility & Inclusion

中文为主要界面语言；颜色对比满足正文可读性；交互使用原生 `input`/`button`，键盘可达。
