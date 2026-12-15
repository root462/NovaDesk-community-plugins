# 社区渠道的辅助签到与免费模型核验

核对日期为 2026 年 11 月 28–29 日（北京时间）。表中“公开实录”均为原作者的账号观察。此次没有可用于接受新渠道授权的个人账号。下列历史流水、当期运营规则、LoongPass 本地测试各有独立的验收范围。

## 本版账号与权益

| 来源 | LoongPass 能做什么 | 免费资格与到账证据 |
| --- | --- | --- |
| 讯飞 AStudio | 官网授权，分池查询积分，辅助领取每日登录奖励。在当日入账流水中匹配“每日登录赠送”，已有流水时直接显示已领。 | 11 月 9 日两户分别从 7,900 到 8,000、1,100 到 1,200，每户增加 100 积分。现有账号仍需有开放的每日奖励。[官方计费](https://agent.xfyun.cn/studio-guide/pricing) · [两户实录](https://github.com/novadesk-community/plugins/pull/883) |
| 百度搭子 DuMate | 在百度智能云官网授权。查余额时关闭登录赠分，用户辅助领取后重新读取发放状态和累计赠分的变化。 | 免费个人档当期每日 500 积分。10 月 21 日实录 1,500 − 1,000 = 500。11 月 28 日社区记录显示成功，未写当日金额。[官方计费](https://cloud.baidu.com/doc/Dumate/s/nmnevrk0l) · [单户账目](https://github.com/thintsing/agent-checkin/blob/4ca1cb897524e86ef26c419f99b73c1a142c84de/HANDOFF.md#L958-L970) · [11 月记录](https://github.com/thintsing/agent-checkin/blob/4ca1cb897524e86ef26c419f99b73c1a142c84de/HANDOFF.md#L36-L42) |
| WPS 灵犀 | 官网授权、查智点、辅助领取当天的每日任务；单独读取该任务的状态和奖励数额。 | 免费档讨论中贴出四笔各 100 智点的账单。11 月 26 日另一位标准版用户贴出单笔 200，取决于连续天数。首次任务和月度额度分别计算。[免费用户账单](https://forum.wps.cn/topic/100785) · [11 月 26 日账单](https://forum.wps.cn/topic/102690) · [插件实现](https://github.com/KevinFX-code/novadesk-wps-lingxi/blob/8ae0735ef70e4dd4a7f985611b4b08ff2e060548/index.mjs#L2728-L2757) |
| Codely 团结引擎 | 在团结引擎确认 LoongPass 的设备授权，查询算力积分和月度任务。完成后回读阶段状态，以直接回执或本次新增完成阶段的实际数额记账。 | 10 月 20 日实录完成第 20 阶段，奖励 300 算力积分。本版已现场取得官方设备授权地址。每日金额由当月活动确定。[官方任务](https://codely-docs.tuanjie.cn/subscription/points-tasks/) · [实录与字段](https://github.com/iJetLi/dsh-providers-hub/blob/a30d34770135e8753fe391a8ef1da48448ba0bcf/src/codely-credits.ts#L211-L230) |
| MonkeyCode 国内版、国际版 | 两个地区使用各自官网登录和钱包。在账号详情的官方窗口完成人工验证后，读取对应地区的当日结果。钱包按 1,000 个最小单位折算 1 积分。 | 两站的每日活动显示 100 积分。国内普通用户此前的“每日个人 Token 额度”于 11 月 11 日取消。没有取得本次两地个人新流水。[国内积分指南](https://monkeycode.docs.baizhi.cloud/node/019d963c-425a-7c49-8126-d5308fd61cdc) · [权益变更](https://monkeycode.docs.baizhi.cloud/node/01a012e5-d949-76db-96d0-b9cf63283026) · [国内站](https://monkeycode-ai.com/) · [国际站](https://monkeycode-ai.net/) |
| 白鹿编码 | 官网登录、读取编码 Credits 和通用 API Tokens 两个钱包；用户在官方窗口完成编码签到后核对当天状态。 | 官网页面显示每日 3,500 编码 Credits。协议定向 Tokens 属另一活动，本版只确认编码活动。接口未给实际增量时只记“已领”。[官网钱包](https://bailucode.com/dashboard/) · [上游实现及评审](https://github.com/novadesk-community/plugins/pull/1586) |
| 华为云码道国内版 | 在华为云官网授权，查询积分包和 WEB 渠道投放的每日活动。用户在官方窗口完成领取后，核对当天相同活动实例的完成状态。 | 11 月 28 日起分批升级，积分制个人体验版权益为日领 50，当日有效。11 月 27 日存量记录早于切换，本次未取得新档单户入账。实际活动号和金额以个人账号为准。[当前规则](https://support.huaweicloud.com/offers-codeartsagent/codeartsagent_offers_0004.html) · [升级公告](https://www.huaweicloud.com/notice/20261120184415441.html) · [历史账号记录](https://github.com/iJetLi/dsh-providers-hub/issues/187) |
| QuWork | 在运营方账号控制台登录。分列可用、永久和限时积分；辅助领取后核对当日状态和本次发放额。若官方要求先绑定微信，在账号中显示原因。 | 官网标明当期日签 100 积分、注册另送 1,000。公开页面与运营方接口均已核实。未取得本次单户入账。[产品官网](https://www.quwork.cn/) · [运营方控制台](https://llm.rrzu.com/login) · [社区实现](https://github.com/Practice019/novadesk-quwork/tree/9eb81b7d38438fc71e53270c9be17880265042ba) |
| 七牛云 Conatus Free | 用本人的官方 AI API Key 读取此密钥当日用量，向 NovaDesk 提供官方目录中的 `qiniu/conatus-free`。账号下的所有密钥共享活动额度。 | 已实名且未充值为每日 1 亿 Tokens，输入和输出合计。官方写明该模型只能消耗活动免费额度。现场目录列出 1,000,000 上下文和 128,000 最大输出，本次没有执行推理或读取个人用量。活动至 12 月 31 日。[运营方活动与 API](https://www.qiniu.com/ai/free-models/conatus-2026) · [官方在线目录](https://api.qnaigc.com/v1/models) |

本版新增来源中，七牛提供模型连接。上述九个地区或产品的奖励在原平台使用。WPS 智点、白鹿编码 Credits、算力积分及 API Tokens 按回执保留原单位。对只出具状态的上游，界面可显示“已领取”，数量保持未知。

## 账号限制与排除项

| 来源 | 一手记录与判断 |
| --- | --- |
| 天翼 TeleAgent | 插件作者在两个账号上见到模型通道返回 `40109`，积分页面仍能访问。可以确认模型通道被限制，记录未证明整号永久停用。已排除。[作者协议记录](https://github.com/anbulang/opencode-teleagent-auth/blob/main/docs/PROTOCOL.md#L239-L251) |
| 超级麦吉 / MagiCrew | 有国内与国际账号的实际封禁反馈，另有插件维护者停维说明。已排除。[国内与国际报告](https://github.com/iJetLi/dsh-providers-hub/issues/172) · [另一份报告](https://github.com/iJetLi/dsh-providers-hub/issues/176) · [停维公告](https://github.com/MYCF711/novadesk-magicrew-auth/blob/4c9fca98f6e8bec91c63559e9aaec36252cb6af7/README.md#L3-L31) |
| 网易有道龙虾 LobsterAI | 当事人在 NovaDesk 插件仓报告使用后被封。账号收到的提示明确列出插件转接及额度共享，警告再次异常可能永久停用。继续排除。[用户原帖](https://github.com/novadesk-community/plugins/issues/1433) |
| 科搭 Codar | 插件维护者记录了账号受限和凭据只支持官方客户端两种返回。材料不能判定每例的触发原因或持续时间。本版排除。[维护者记录](https://github.com/MisonL/novadesk-plugin-codar/blob/2651dbcb4ce50ada3411e59a136f01fb1a267cf3/README.md#L73-L76) |
| WPS 灵犀、Accio | WPS 帖内有人称被封，附件显示模型请求 400，另有用户反馈官网仍可用。Accio 的用户记录是第三方面板 403。两者都缺少将整号封禁归因于 NovaDesk 的证据。WPS 本版仅接账号与奖励。[WPS 讨论](https://github.com/KevinFX-code/novadesk-wps-lingxi/issues/22#issuecomment-6944667131) · [Accio 记录](https://github.com/iJetLi/dsh-providers-hub/issues/77) |
| WorkBuddy | 已有渠道，社区确有使用插件后账号受限的个案。公开记录没有给出普遍封禁率。[用户报告](https://github.com/novadesk-community/plugins/issues/339) |

小浣熊 11 月 25 日起要求用户点击并完成验证。能核实的三笔各 300 是 11 月 16 日的旧流程。华为果办有单户 50/50 的日赠池记录，官方领取和账本在独立桌面客户端；本版缺少能将其当前官方账号和本次发放对应起来的接入。两者均未注册为应用。[小浣熊现行规则](https://doc.xiaohuanxiong.com/zh-hans/saas-user/user_manual/office_app/points_rules.html) · [小浣熊历史流水](https://github.com/iJetLi/dsh-providers-hub/blob/a30d34770135e8753fe391a8ef1da48448ba0bcf/docs/agent-notes/providers-loomy-raccoon-minimax.md#L737-L749) · [果办积分入口](https://support.huaweicloud.com/qs-officeace/officeace_01_0003.html) · [果办用户记录](https://github.com/novadesk-community/plugins/issues/1247#issuecomment-7062007253)

其他社区候选中，卡扣 AI 能核实网页日奖配置，Trustoken 有注册时长、客户端与领取时段要求，星驰有用户的站内额度记录。三者都缺少本次可核对的免费个人账号领取链路。百智云有十二户显示已签但钱包为零的用户反馈。FiimeOPC 会把内容发布到公开留言墙。通用签到插件的资格和金额取决于所配置的服务站点。这些渠道均未新增入口。[卡扣活动配置](https://kakouai.com/api/v1/client/checkin/reward?versionId=web) · [Trustoken 活动](https://www.trustoken.cn/activity-center) · [星驰用户记录](https://linux.do/t/topic/3205916) · [百智云实录](https://github.com/MYCF711/novadesk-monkeycode/issues/13) · [FiimeOPC 插件](https://github.com/MYCF711/novadesk-opc-auth) · [通用插件](https://github.com/awsl404/novadesk-api-checkin)

Qoder 国内与国际的普通免费体验账号从 11 月 19 日 10:00 起失去每日 100 Credits。符合条件的个人试用、订阅或会员卡仍按上游活动判断。应用按真实活动状态隐藏关闭的领取按钮，到下次检查时间重新查询。旧奖励各自沿用原有效期。[国内规则](https://docs.qoder.cn/zh/events/100credits) · [国际规则](https://docs.qoder.com/zh/events/100credits) · [社区当日观察](https://github.com/thintsing/agent-checkin/blob/4ca1cb897524e86ef26c419f99b73c1a142c84de/HANDOFF.md#L36-L42)

## 版本验收

在 Apple Silicon 上使用实际安装的 Chrome、隔离的账号目录和本地测试账本，验证了官方窗口交互所用的浏览器链路。相同账号重启后能读取当日记录，重复点击只有一次领取请求，另一个账号或过期活动不会提交。关闭人工验证窗口后，程序仍须读到当前账号有开放活动，并由用户再点击才能重开。白鹿样例的余额为 259.5 编码 Credits 和 38,000 API Tokens，MonkeyCode 的 101,250 个最小单位为 101.25 积分。原生宿主实际加载了发布包的十个 provider，并用隔离密钥和模拟官方目录走过七牛的登录、账号绑定和模型发现。合成请求覆盖免费模型的标准流式转发，以及阻止请求正文选择其他型号、改用其他接口或跟随重定向。用例及账本均保存在测试源码中。[浏览器用例](../../test/native_community_browser.test.mjs) · [账号与金额用例](../../test/native_community_rewards.test.mjs) · [领取事务用例](../../test/plugin_rewards_test.dart)

上述测试没有使用个人生产账号或调用计费 API。官网文案、未登录接口响应、领取按钮与历史社区账本各自只能证明对应环节。这里列出的新渠道尚无这版 LoongPass 在个人生产账号下完成授权、辅助领取及官方到账的全链路实录。桌面构建和发布窗口检查的运行结果可在对应版本的发布工作流中查看。[桌面发布工作流](https://github.com/SailingLoong/LoongPass/actions/workflows/macos-beta.yml)
