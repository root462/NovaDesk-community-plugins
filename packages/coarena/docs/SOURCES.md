# 来源、版本与验证边界

调研日期：2026-11-14。此仓库独立于原monorepo，所需核心公开资料已归档到docs/reference。来源文件可能随时间变化，实施时应复核最新官方定义。

## 官方Coarena资料

| 来源 | 本地快照 | 用途 |
| --- | --- | --- |
| https://coarena.ai/docs | [docs-extracted.txt](reference/coarena/docs-extracted.txt) | Model API入门、免费额度、接口与SDK配置；网页文本提取，非原HTML |
| https://coarena.ai/for-agents.md | [for-agents.md](reference/coarena/for-agents.md) | 代理调用说明、Chat/Responses/Messages、Codex网页搜索限制 |
| https://coarena.ai/api/openapi.json | [openapi.json](reference/coarena/openapi.json) | OpenAPI 3.1.0，标题CoArena API，版本2026-11-02；鉴权、路由、scopes、错误与字段 |
| https://coarena.ai/api/v1/models | [models.json](reference/coarena/models.json) | 真实公开响应，共20模型；能力、限额、别名与零价格 |
| https://coarena.ai/account/api | 未保存账号页 | 用户创建Key的入口；不依赖浏览器自动化 |
| https://coarena.ai/llms.txt | 未保存 | 官方AI资料索引 |

公开页面与公开GET直接访问成功。`/limits`、`/key`、`/usage` 的200响应在当前OpenAPI中主要写在`responses.default.description`，并非可直接生成强类型客户端的完整JSON Schema。文档中的账号金额例子均为合成数据。

本仓库未使用真实Coarena Key，未验证受保护接口、推理内容、实际SSE、额度重置时间类型或提额流程。以上接口描述只表示官方契约，不表示已做账户实测。

## 社区插件参考

原仓库：https://github.com/novadesk-community/plugins

本次参考固定提交：`67532718612ec086606e0830b7a848b892aef672`。

本机检出路径为`/Users/mars-sea/Development/plugins`，当前本地主分支已fast-forward至该提交；新仓库运行不依赖该路径。原仓库的origin fork落后upstream，本次没有推送fork或删除远程分支。

已复制的文件与原路径：

| 本地快照 | 原仓库路径 |
| --- | --- |
| [river/index.mjs](reference/plugins/river/index.mjs) | packages/river/index.mjs |
| [river/opencode.mjs](reference/plugins/river/opencode.mjs) | packages/river/opencode.mjs |
| [river/opencode2.mjs](reference/plugins/river/opencode2.mjs) | packages/river/opencode2.mjs；与scripts/opencode2.mjs canonical adapter相同 |
| [river/package.json](reference/plugins/river/package.json) | packages/river/package.json |
| [river/index.test.mjs](reference/plugins/river/index.test.mjs) | packages/river/index.test.mjs |
| [river/README.md](reference/plugins/river/README.md) | packages/river/README.md |
| [check.mjs](reference/plugins/check.mjs) | scripts/check.mjs，阅读用，依赖monorepo文件不能在本仓库直接运行 |
| [LICENSE](reference/plugins/LICENSE) | LICENSE，MIT，2026 novadesk-community contributors |

可复核原始URL格式：`https://raw.githubusercontent.com/novadesk-community/plugins/67532718612ec086606e0830b7a848b892aef672/<原仓库路径>`。

River是API Key与简单provider最接近的完整工程样本；不是Coarena实现。其余额响应、错误字段、厂商模型和默认值不能套用Coarena。River README中的相对链接仍按原仓库语境理解，不保证在快照目录可跳转。

另调研了Factory / Open Design的多SDK路由、Cloudflare Workers AI的用量、Gumloop等简单认证方式，以及根README的包规范。它们提供辅助对照，关键首版实现不依赖这些未归档目录。

独立包不要求使用`@novadesk-community` scope；原仓库registry、dist分支和组织发布workflow是市场分发机制，不是插件运行契约。

## NovaDesk宿主契约

原仓库：https://github.com/yetone/novadesk

固定版本：`f1f34d624f473a1e3ab45d56c2464f7527fac565`。本次下载的两个文件已与该提交原始内容逐字节比对一致。

| 本地快照 | 原路径 | 用途 |
| --- | --- | --- |
| [provider-plugins.md](reference/novadesk/provider-plugins.md) | docs/subsystems/provider-plugins.md | 插件安装、发现、auth、provider、config与多协议说明 |
| [host.js](reference/novadesk/host.js) | internal/plugin/host.js | auth.usage调用与归一化，约3226–3328行；运行时模型归一化和provider加载 |
| [LICENSE](reference/novadesk/LICENSE) | LICENSE | MIT，2026 yetone |

逐行源码优先于本项目的简化说明。尤其注意：host对usage错误可能推断登录失效；非凭据错误宜明确返回`signIn:"kept"`，避免文案触发误判。host允许超额百分比大于100；本插件首版选择把对外进度clamp在0–100，同时保留原始amount，该选择属于本插件产品决策。

文档 https://usenovadesk.ai/docs/plugins 也用于安装方式交叉确认。NovaDesk / OpenCode CLI本次环境未安装，因此没有实机加载验证。OpenCode 2.x适配器是当前社区插件采用的桥接源码快照，不构成未来所有宿主版本的兼容保证。

## 归档完整性

[reference/SHA256SUMS](reference/SHA256SUMS) 记录每个归档文件的SHA-256，相对于docs/reference目录，不包括自身。它证明此交接版本的内容一致，不证明第三方服务器以后仍返回相同内容。

实施者可用Python hashlib或sha256sum复核。Coarena快照保留官方原内容 / 提取文本，未混入真实Key或私有账号响应。

## 许可与复用

- 社区插件源码保留其MIT许可证和归属。
- NovaDesk源码与文档保留其MIT许可证和归属。
- Coarena公开资料版权归原权利方；本仓库不另行授予MIT许可，不暗示已获得品牌或分发授权。公开API响应仅用于字段参考。
- 新实现与完整桥接使用根 [LICENSE](../LICENSE) 的 MIT 许可，package.json 与之保持一致；Coarena 元数据明确排除在该授权之外。

## 后续必须明确报告的验证空白

1. 实际Key scopes和真实limits响应；重置时间、缺失字段语义。
2. 所选SDK的reasoning_effort、图片、工具与SSE编码。
3. NovaDesk / OpenCode具体版本的加载、代理、模型合并与多账号隔离。
4. 非零价格单位、未知capabilities和未来模型分页。
5. npm包名可用性、远程仓库地址、是否上架社区市场。

这些空白不阻止从需求进入离线开发，但在获得证据前不能写成“已验证”。实施后的覆盖结果以 [VALIDATION.md](VALIDATION.md) 为准；SDK 的本地序列化已测不代表真实服务或宿主路径已测。

## 2026-11-14 实施复核与调整

- 重新公开 GET `https://coarena.ai/api/v1/models`，HTTP 200，20 条模型，`has_more:false`；重新 GET OpenAPI，HTTP 200，`info.version:2026-11-02`。未读取受保护接口，既有 `docs/reference` 快照保持不变。
- 读取 [OpenCode v2 Plugins](https://opencode.ai/docs/plugins/)：当前配置键为 `plugins`，接受本地目录，单文件路径会跳过；相对路径基于配置文件。读取 [OpenCode v1 Plugins](https://opencode.ai/v1/docs/plugins/)：npm 配置键为 `plugin`，可从 `.opencode/plugins/` 加载本地 `.js` / `.ts`。影响：交接文件中统一使用单数的示例仅适用于 v1，README 和实施计划已按版本修正；未改变插件 P0 范围。页面未给固定宿主版本，本次无真实 CLI。
- OpenCode 2 桥接继续以归档的完整 MIT 版本为基线：补上无 Key 的公共目录发现、启动等待首次发现、有效空目录替换、回退标记保留、凭据指纹与卸载取消；Request 分支改为流式转发并保留 init / 代理选项，避免 `req.text()` 缓冲。SDK package 标记保留快照版本 `2.0.41`；限额未知时的 128000 / 8192 仅为桥接默认。
- 使用开发依赖 `@ai-sdk/openai-compatible@2.0.41` 与本地合成 HTTP 验证 Chat、SSE、工具、多轮、图片、取消和错误；不解析或改写推理 SSE。宿主变体序列化仍缺证据，所以 `efforts` 仅作元数据，`variants:{}`。
- Bun 1.4.4 的 `new Request(url,{credentials:"omit"})` 返回 `credentials:"include"`，Node 24.22.3 则返回 `omit`。Bun 测试核对转发保持原 Request 的实际属性；Node 检查额外断言 `omit`、stream、init 覆盖与取消。此差异不被宣称为宿主代理兼容证明。

## 2026-11-14 图标与语言补充

- 从官网首页确认图标链接，公开 GET `https://coarena.ai/icon.svg?icon.0lfastlo0uy2w.svg`，原始字节保存为 `assets/coarena.svg`。通过 `auth.icon` 以内嵌 data URI 提交，保持导入与显示无需联网；官网标识仍归原权利方，不纳入插件 MIT 授权。
- 重新读取 `https://raw.githubusercontent.com/yetone/novadesk/master/internal/plugin/host.js`，与归档固定版本逐字节一致，SHA-256 为 `1d5ad0d2ff9c23739e79239d915e6f5921134cae170a451b8c8a820d6ec31589`。`iconOf` 接受 `auth.icon` 的图片 data URI；`methods` 支持 `labels`，`optionsOf` 支持开关的多语言标签；`usageOf` 仅传 `{signal}`，只复制卡片字符串，未传界面语言、未读取卡片多语言映射。
- 影响与调整：新增 `english_usage` 开关（默认关闭），卡片默认简体中文、可切英文；不声称自动跟随宿主语言。成功读取缓存独立于展示语言，切换时重新渲染，不额外读取接口；错误码及安全服务消息保留原文。此变更补充显示行为，不扩展推理协议或受保护操作范围。真实 NovaDesk 图标与开关渲染仍未验收。

## 2026-11-14 插件详情图标修正

- 用户截图显示插件详情头部采用默认拼图，但提供商等页面显示图标。公开读取 [NovaDesk market.go](https://github.com/yetone/novadesk/blob/master/internal/plugin/market.go) 与 [plugins.js](https://github.com/yetone/novadesk/blob/master/internal/gui/assets/plugins.js)：`InstalledIcon` 从安装目录的 `package.json.novadesk.icon` 读取；`ownIcon` 接受 https 或图片 data URI，长度不超过 `3 << 19`；`installedRow` 为详情传入 `e.icon`，`detail` 只从 `l.icon || l.npm?.icon` 取图，不从提供商回退，缺省绘制拼图。
- 影响与调整：先前仅设置 `auth.icon` 无法覆盖插件详情；补上 `novadesk.icon` 的相同内嵌 SVG，并以结构检查保证包元数据、认证 hook 与官网资源一致。不修改宿主或其他仓库；不依赖远程图片。源码用于核对行为，未复制进本仓库运行入口。

## 2026-11-14 分发授权与官方流程复核

- 用户明确要求创建 GitHub 仓库、npm 发布并向 NovaDesk 提交，覆盖此前默认不分发的边界；不改变真实推理或额度操作范围。实际结果单独记于 [DISTRIBUTION.md](DISTRIBUTION.md)。
- 公开读取 NovaDesk 社区 [README / The market](https://github.com/novadesk-community/plugins/blob/9bca17b5d22507d0a901e45002936367a0875b85/README.md#the-market) 与 [registry 校验器](https://github.com/novadesk-community/plugins/blob/9bca17b5d22507d0a901e45002936367a0875b85/scripts/registry.mjs)，确认独立 npm 包可仅以 registry 条目提交 PR，无需把实现迁入社区 monorepo。提供商条目省略 `kind`；`community` 徽章和替换内置订阅均不申请。
- 官方流程要求可安装的 npm 包；本次先发布 npm，再创建实际收录 PR。GitHub `novadesk-plugin` topic 的自动发现不等于 registry 审核通过，分别记录。
- 新增 GitHub CI 与持久化实际打包检查；首次源码推送后 Node 22 / 24 CI 均成功。发布认证由 npm 官方交互登录处理，未把 Token 或 Coarena Key 写入仓库。

## 2026-11-14 NovaDesk 收录政策反馈

- [维护者 yetone 在 PR #1122 的回复](https://github.com/novadesk-community/plugins/pull/1122#issuecomment-6871683565) 将 Coarena 定义为通过一个 Key 提供其他实验室模型的第三方中转服务，说明 registry 暂不直接收录此类提供商，未来将有相关合作方案，并关闭 PR。
- 影响：通用外部 npm 插件提交文档与 schema 校验通过，并不足以代表服务类别符合人工收录政策。以本次维护者的直接反馈为准，记录为“已提交、因政策关闭、未收录”。
- 调整：保留独立 GitHub / npm 分发及按名称安装；不重新打开 PR 或改换分类规避该政策。维护者明确确认 `novadesk plugin add coarena` 仍可使用；本次未进行真实宿主安装或推理验收。

## 2026-11-14 npm 可信发布复核

- 用户要求创建 GitHub npm 可信 CI 发布。完整阅读 [npm Trusted Publishers](https://docs.npmjs.com/trusted-publishers/) 官方页面，并复核本机 npm 12.2.2 的 `npm trust` 文档及 GitHub / list 命令实现。
- 当前官方要求 npm >=11.5.1、Node >=22.14、GitHub-hosted runner 及 job 的 `id-token: write`；workflow 字段仅填写文件名，repo、workflow、environment 大小写须匹配。新绑定默认 stage-only，独立直接发布须显式 `--allow-publish`。公开仓库与包可自动生成 provenance。
- 最新官方文档说明最多 10 个 trusted publishers；本机随 npm 附带的旧文档仍称最多一个，以最新官方文档为准。新绑定需在 2 天内首次成功发布，否则过期；首次成功后固定仓库身份。
- 调整：固定 `Mars-Sea/coarena`、`publish.yml`、`npm` 环境，稳定 GitHub Release 触发实际发布，manual 仅 dry-run。[首次实际 `0.1.1` CI 发布](https://github.com/Mars-Sea/coarena/actions/runs/43559393942) 已成功，公开 publisher 为 GitHub Actions / github，SLSA provenance 指向相同仓库、workflow、tag 和源码 SHA。具体结果记录于分发文档；不添加长期 npm token，不改变真实 Coarena 推理 / limits 验收范围。

## 2026-11-16 免费模型与 credits 规则

- 重新读取官方 [docs](https://coarena.ai/docs)、[for-agents](https://coarena.ai/for-agents.md)、[OpenAPI](https://coarena.ai/api/openapi.json)、公开 [models](https://coarena.ai/api/v1/models)。Python urllib 公开 GET 成功，未附带 Key；模型为 18 条、has_more:false。旧归档不改，新增 `reference/coarena/2026-11-16/models.json` 与相关 OpenAPI 契约摘录 `contracts.json`；OpenAPI info.version 仍为 2026-11-02。
- Chrome 当前账号模型页把 GPT-6 Luna、Gemini 3.8 Flash、DeepSeek V4.1 Flash 1017 标为 Free，其余需要 credits；用户提供的 402 报错列出同一名单。公开目录没有 free 字段且全部报价仍为 0，因此新增有来源日期的 `free-tier.json`，不能由 pricing=0 推断免费。未来明确布尔 free 优先；名单不会因目录自动刷新而自动增补。
- 官网 docs 仍写 22 模型、30 RPM；当前账号 How it's free 为 10 RPM、2 并发并明确每日 allowance。差异影响：目录数量和速率不能硬编码；免费仍有每日限制，credits 才无每日金额上限。宿主本次 UI 显示每日 1 USD 和 10 RPM，但不作为所有账号的默认值，不保存真实受保护响应。
- OpenAPI credits 成功对象在顶层，plan 为 free/paid/suspended，包含 balance_usd/held_usd/available_usd/free_daily_usd，支持任一 inference scope。更新 usage 读取源和套餐语义；不调用充值、自动充值、提额、反馈或推理，不新增协议。
- 重新下载 [NovaDesk host.js](https://raw.githubusercontent.com/yetone/novadesk/master/internal/plugin/host.js)，模型列表透传 `free:m.free===true`；usage 支持无总额钱包的窗口 balance。运行中 NovaDesk 0.1.4282 已按本地目录加载本仓库，经 off/on 重载后在 Coarena 设置页确认原生徽标及“只选免费”。没有修改旁边仓库或宿主源码。

## 2026-12-03 线上 `/credits` 404 与 Round 22 目录更新

- 公开 GET `https://coarena.ai/api/v1/models`（HTTP 200，24 模型，`has_more:false`）与 `https://coarena.ai/api/openapi.json`（HTTP 200，`info.version:2026-11-02`）；旧归档不改，新增 `reference/coarena/2026-12-03/models.json` 与 `contracts.json`，并增补 `SHA256SUMS`。
- 无真实 Key 探测 `https://coarena.ai/api/v1/limits`、`key`、`usage` 均到达鉴权层返回 `401 invalid_api_key`，而 `https://coarena.ai/api/v1/credits` 返回 `404 not_found`（`There is no Model API endpoint at /api/v1/credits`），与用户在 NovaDesk 额度卡片看到的报错完全一致。尽管 OpenAPI 仍记录 `/api/v1/credits`，以真实线上服务行为为准。
- 影响与调整：`usage.mjs` 对 `/credits` 的 `404 (not_found)` 优雅回退至 `/limits` 展示，其他错误与非法 200 仍严格报错；`models.mjs` 按 OpenAPI Round 22 明确的 USD/token 单位将 `pricing` 换算为 USD/1M tokens；按用户 2026-12-03 确认将 `ergo-1-0` 加入 `free-tier.json`（共 4 个免费模型）；重建 24 模型的 `models.bootstrap.json`。未读取真实凭据，未执行推理或发布操作。
