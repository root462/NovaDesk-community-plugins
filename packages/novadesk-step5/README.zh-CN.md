# Step Thesis for NovaDesk

非官方 NovaDesk 插件：固定连接 `https://co.air-outer.com/v1` 的 `step-5` 模型。登录分别填写模型 API Key 与用量查询专属 API Key，不需要手填模型名、Base URL 或额外提供商配置。

## 安装与登录

在 NovaDesk 的 **Plugins → Discover → GitHub** 中搜索 `novadesk-step5`，或运行：

```sh
novadesk plugin add github:sukuangllp/novadesk-step5
novadesk plugin login step5-airouter
```

第一栏粘贴原有的模型 API Key，第二栏粘贴用量查询专属 API Key。插件分别用 `GET /v1/models` 验证模型和 `GET /desk/v2/open/cost` 验证用量读取，然后以 OpenAI Chat Completions 提供 `step5-airouter/step-5`。

```sh
novadesk models
novadesk provider test step5-airouter step-5
novadesk quota step5-airouter
```

选择模型不会自动改变任何 Agent 的当前路由；在 Agents 页面按需选用 `Step 5`。

## 功能

- 固定 `step-5`，1,000,000 tokens 上下文和最高 64,000 tokens 输出。
- 文本、图片、视频输入；支持工具调用及 `minimal`、`low`、`medium`、`high`、`xhigh`、`max` 推理档位。
- 用量查询专属 Key 只访问 `https://co.air-outer.com/desk/v2/open/cost`，读取 `data.usage_summary`，模型 Key 不用于用量查询。
- 有限额度按服务端 `total`、`used` 和 `cost_currency` 显示真实已用金额、总额度、直接已用百分比及 `max(total - used, 0)` 剩余额度；`period_key` 作为额度窗口名称显示。
- `unlimited: true` 时显示“不限额”和已用金额，不虚构总额度、余额或使用百分比。
- 无论服务端余额是否可读，官方卡片始终显示“本地 API 用量”：只读 NovaDesk 自己的 `usage.jsonl`，按 NovaDesk 当前识别的输入、输出及缓存费率估算经过 NovaDesk 的 API 金额。0-token 连通性测试不计作实际调用。余额不可用时不再设置卡片级错误，以免错误提示遮住本地金额窗口。

本地金额不等于完整历史账单：它不覆盖其他软件、其他电脑或迁移前的调用，也不等于服务端扣款。本地累计读取失败时，卡片会说明用量日志暂不可读，不会把失败当成零用量。

真实总额度、消耗和动态扩容以 API 返回为准，不是根据先前邮件的 1,000 元人民币硬编码。`period_key` 只是统计周期标识，服务端未返回重置时间时，插件不编造有效期或到期日。

## 凭据与边界

- 模型 API Key 保存在 NovaDesk 的主凭据中，用量查询专属 API Key 保存在此账号的 `metadata.usageApiKey` 中，不写入本仓库、README 或错误消息。
- 插件只访问 `co.air-outer.com`，不经过作者或其他第三方服务器。
- v0.2.0 起需要补填用量查询专属 Key；旧的单 Key 登录在重新登录保存第二个 Key 前不能读取新额度接口。
- 当前费率来自 NovaDesk 的 `novadesk model price step5-airouter/step-5`：输入 $1 / 1M tokens，输出 $2.7 / 1M tokens，缓存读取 $0.1 / 1M tokens，缓存写入 $0。费率变化需要更新插件。
- 插件不会自动签到、创建或轮换 Key，也不会修改现有模型路由。

## 开发与测试

需要 Node.js 22 或更高版本，无第三方运行时依赖：

```sh
npm test
```

## 项目

- [English README](README.md)
- [更新、问题与建议](https://github.com/sukuangllp/novadesk-step5/issues)
- MIT 许可；余额接口的 New API 约定参考见 [NOTICE](NOTICE)。
