# 社区新渠道的积分与签到评估

核对日期为 2026 年 12 月 5 日（北京时间）。对象是 NovaDesk 社区插件注册表在 12 月 4–5 日同步里新增的 15 个条目（`e5618eb` → `0b79514`）。此次没有可用于接受新渠道授权的个人账号；各插件的授权方式、积分与签到能力读自其公开源码，秒悟的接口事实读自厂商官方页面的前端脚本。协议核对、本地测试和真实账号验收各有独立的验收范围。

## 结论

| 候选 | 积分与签到 | 结论 |
| --- | --- | --- |
| 秒悟 Meoo | 官网每日首次登录赠送积分，7 天有效 | 已接入：官网登录、积分与到期批次、辅助领取每日登录积分 |
| JoyClaw（京东 JoyAI） | 每日首次唤醒送 10,000 积分，当天有效；限时活动 | 未接入，理由见下 |
| DevEco Code | 只读取 IDE 内置模型的积分余额，没有签到奖励 | 不接入 |
| Qoder · 千问办公 | 新增 Qoder CN、Qoder CN Teams 与千问办公的登录，只读余额，没有签到奖励 | 不接入；Qoder 已从账号应用退役 |
| 其余 11 个 | Squeeze、Session Title 是中间件；Quota HUD、NovaDesk Council、ProxyLane 是页面；FreeHand 是智能体；ElevenLabs、SubQ、sparkDash、LiteLLM 是 API Key 或自建服务接入；Qwen Token Plan (Cookie) 只读取用量 | 与积分、签到无关，未做接入评估 |

应用的准则是按实际奖励价值决定维护范围：没有值得维护的签到奖励的产品不登记为应用，不为凑平台数量保留空功能。

## 秒悟 Meoo

### 官方规则

- 定价页：“所有用户每日首次登录系统，均可免费获赠积分，FREE/Lite/Pro/Max用户分别可获赠500/1,000/1,500/2,000积分。”[订阅套餐与积分说明](http://docs.meoo.com/pricing)
- 常见问题：“每日登录赠送积分的有效期是7天，若未在过期前使用，将自动清零且不可恢复。”[常见问题](http://docs.meoo.com/faq)
- 积分是平台内对话与生成服务的计量单位，在秒悟内使用。本版不接入秒悟的模型调用。

### 接口事实

以下读自 meoo.com 当日加载的官方前端脚本（`g.alicdn.com/meoo/meoo-web/0.0.132`，`bootstrapApp.js` 与账户页），与社区实现 [`packages/meoo`](https://github.com/novadesk-community/plugins/tree/0b79514d4dcc8d6e0739c4991f87dcabce80fb76/packages/meoo) 及 [`meoo2api` 的签到实现](https://github.com/LazyBonesLZY/meoo2api/blob/e0183ac/internal/checkin/checkin.go) 相互对照。没有复制它们的代码。

| 用途 | 请求 | 事实 |
| --- | --- | --- |
| 账号 | `GET /api/v1/user/me` | 返回 `user_id`、`username`、`email`、`edition`、`tenant`；未登录时 `data` 为空或 `need_login` 为真 |
| 积分 | `GET /api/mc/entitlement/get` | `userPointInfo.account.availableBalance` 是余额；`activeGrants[]` 按来源列出批次，每个批次给 `remainingAmount` 与北京时间 `expiresDate` |
| 当日流水 | `POST /api/mc/pontos/ledger/list-and-summary` | 按 `direction`、`type` 与起止时间筛选；记录带 `ledgerNo`、`gmtCreate`、`type`、`typeName`、`amount`，`LOGIN_GRANT` 即“登录赠送” |
| 每日登录积分 | `GET /api/mc/entitlement/init` | 产品页启动时发出的请求，重试到 `initialized` 为真；`dailyLoginGranted` 与 `dailyLoginGrantAmount` 说明本次是否发放 |

`dailyLoginSkipReason: "ALREADY_GRANTED_TODAY"` 出自社区实现记录的真实回复，官方脚本里没有这个字段名；应用把它当作“今天已发放”的回执之一。与官方页面一致，积分、流水与领取接口的回复只有在明确 `success: false` 时才按失败处理；其中 `NEED_LOGIN` 与 `LOGIN_INVALID` 表示登录态已失效。

### 在 LoongPass 里

| LoongPass 能做什么 | 怎么做 |
| --- | --- |
| 官网登录 | 在应用创建的浏览器配置里打开 meoo.com，由用户在官方页面登录；浏览器保留官方会话 |
| 查余额与到期批次 | 读取 `entitlement/get`。余额作为账号积分，各来源（登录赠送、订阅积分、购买积分、活动奖励、补偿积分）分别成窗，每个批次的剩余量与到期时间进入到期时间线 |
| 核对当日状态 | 只读当日的 `LOGIN_GRANT` 流水：有记录即已领取，没有即可领取 |
| 辅助领取 | 用户点击后发出产品页启动时的同一个请求，再读一次当日流水。流水出现记录时按流水金额记为已领取；回复说本次发放而流水尚未出现时按回复金额记；回复 `ALREADY_GRANTED_TODAY` 记为已领取；三者都没有时记为失败并保留记录 |
| 只读不触发 | 账号读取打开的是一份 JSON 文档，不加载产品页；产品页的启动请求才会申请当日积分 |

### 已知限制

- 用户协议 3.3.2 第（1）项：“您不得自行或允许、协助任何人通过非我们开发、授权的第三方软件、插件、外挂、系统，登录或使用本软件及服务、或进行自动化操作……”[秒悟用户协议](http://docs.meoo.com/legal/terms-of-service)。公开渠道没有搜到秒悟因第三方工具限制账号的反馈，这只能说明目前没有公开记录。
- 团队版与企业版账号的积分走另一组接口并需要租户请求头，本版没有核验；这类账号的余额与状态会显示为暂时无法核对。
- 积分明细的时间按北京时间解释。厂商若改变“每日”的时区或流水的字段，核对会退回“状态不可用”，不会猜测领取结果。
- 邀请奖励、订阅与购买积分只作为余额的一部分显示，不参与领取。

## 未接入的候选

| 来源 | 一手记录与判断 |
| --- | --- |
| JoyClaw（京东 JoyAI） | 身份、换取密钥、积分与签到全部依赖 `ptKey`，即京东账号的登录态，取自本机 JoyClaw 客户端的状态文件或由用户粘贴；没有面向第三方的官方授权窗口。签到是向 `joyclaw-api.jd.com` 发出桌面客户端的“每日首次唤醒”上报，设备号由账号推算，并非真实客户端。“每天送 10,000 积分”出自第三方帖子的限时活动，[积分商城](https://joyagent.jd.com/pl/points-mall) 只给出消耗参考，没有找到官方的完整规则与截止日期。插件 12 月 3 日发布，当前 0.1.2，许可为 AGPL-3.0。[npm 包](https://www.npmjs.com/package/novadesk-joyclaw-auth/v/0.1.2) · [活动帖子](https://jike.info/topic/56328/)。出现官方授权方式、可长期核对的规则且不再需要京东登录态时重新评估。 |
| DevEco Code | 只读取 `codeGenie/credit/query` 的积分余额或小时、周、月额度，没有每日奖励。插件说明写明“尚未用真实华为账号试过”，并要求本机安装 DevEco Code、同意产品协议后才能登录。[插件说明](https://github.com/novadesk-community/plugins/tree/0b79514d4dcc8d6e0739c4991f87dcabce80fb76/packages/deveco) |
| Qoder · 千问办公 | 同一个包新增 Qoder CN、Qoder CN Teams 与千问办公的登录，只读取余额。Qoder 国内版与海外版已按 11 月 29 日的记录退役；千问办公由手机号、邮箱或企业单点登录，没有签到奖励。 |

## 版本验收

`test/native_community_rewards.test.mjs` 覆盖：余额与各来源分窗、每个批次的北京时间到期换算、欠费与已用完的来源不成窗；读取与状态核对不发出领取请求；当日只有其他类型奖励时仍是可领取；领取后按流水金额记为已领取；回复已发放、未发放与流水滞后三种情况；登录态失效与页面结构改变的区别。`test/native_host_usage.test.mjs` 核对原生宿主在登录前登记 `meoo`。源锁校验确认本地包的每个文件都在清单内。用例只用合成回复。

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not done by this change: 在 LoongPass 里用个人秒悟账号完成官网登录，核对账号身份、余额和各来源批次与官网“积分用量”页一致；在当日尚未登录官网时点击辅助签到，核对官网流水新增一条“登录赠送”且金额与套餐档一致；当日已领取时核对状态显示已领取；重复点击不再发出第二次发放；隔日再次核对；会话过期后应用提示重新登录。
