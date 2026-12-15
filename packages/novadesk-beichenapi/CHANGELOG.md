# Changelog

本项目的主要变更记录在此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

## 0.5.2 — 2026-11-28

### 修复

- `glm-5.3` / `glm-5.3-flash` / `kimi-k3` / `kimi-k3.1-pro` 现在声明图片输入：实测 `glm-5.3-flash` 与 `kimi-k3.1-pro` 各自对一张 1024px 图片正确答出「红色」，同族完整版按同一能力记录（`MODEL_INPUT` 增加 `^glm-5`、`^kimi-k3`）。
- `minimax-m3.1-flash` 仍未验证，继续不声明。

## 0.5.1 — 2026-11-28

### 修复

- **视觉得按模型判，不能按渠道判**：国产渠道原先一律标为不支持图片输入，导致 `deepseek-v4-pro` / `deepseek-v4.1-flash` 明明能识图（实测 1024px 图片可用，返回中准确描述图中内容）却不进入 NovaDesk 的识图模型选择器。现在 `scripts/sync-catalog.mjs` 新增 `MODEL_INPUT`，按模型家族补充该渠道之外的输入能力，目录里这两个模型带上 `in: ["image"]`。
- **视频品牌补齐**：实测视频分组提供的 `TTseadanco2.5-480/720`、`minimax-h3-original-768p`、`wan3.0-prime-1080p/720p` 此前被判为对话模型，现在与 `Seedance-*`、`wan3.0-video-*` 一样归为视频模型；`wanx` / `wan2` 的原有归类不受影响。

## 0.5.0 — 2026-11-28

### 新增

- `scripts/sync-catalog.mjs` 支持**交互向导**：不带任何参数运行（或 `npm run catalog`）即可在终端里选择输入方式——① 粘贴面板 token 自动请求接口、② 指定 JSON 文件、③ 直接粘贴 JSON（单独一行 `.` 结束）。生成前会打印各渠道模型数与相对现有目录的差异（新增/移除/变更），确认后才写入；差异为空时会再问一次。
- 新增 `--wizard` 强制走向导（管道里也能用），`--help` 输出用法。
- `--auth` 只接受裸 token 时自动补 `Bearer `。
- npm 脚本：`npm run catalog` 进入向导，`npm run catalog:check` 校验目录与样本一致。

### 修复

- 向导改用异步迭代器逐行读取，管道输入不再丢行。

## 0.4.1 — 2026-11-28

### 新增

- 渠道与分组的命名参与归类：名字里含 `生图`、`图像`、`绘图`、`image` 的渠道，其按 token 计费的模型归为生图；含 `视频`、`影片`、`video`、`t2v`、`i2v` 的归为视频。名字同时提到两类时不做猜测，仍以各模型自己的计费方式为准。生成的目录条目新增 `hint` 字段承载该判定。
- `--auth` 接受不带前缀的 token：只给 `eyJ...` 时自动补 `Bearer `。
- `--out` 指定输出路径，便于在不改动仓库目录的前提下试用。

## 0.4.0 — 2026-11-28

### 新增

- **模型目录由中转站数据生成**：新增 `scripts/sync-catalog.mjs`，接收中转站 `/api/v1/channels/available` 的返回（可直接用登录态拉取、读文件或从 stdin 管道），解析出每个渠道支持的模型、所属平台与计费方式，写出 `models.catalog.mjs`。插件据此判定模型是生图、视频还是对话，不再依赖任何手写的模型规则。
- 目录条目保留中转站写的原始 ID（例如 `GTA6`），查找键另用小写形式，不改写站长的命名。
- `npm run catalog:sync` / `npm run catalog:check`：重新生成与校验目录；`npm test` 内含一致性检查，目录与 `test/fixtures/channels.json` 不一致会失败。

### 变更

- 分类优先级调整为：**中转站目录 > 中转站运行时元数据 > 命名兜底 > 不表态**。目录未列、但分组仍在提供的模型（`grok-imagine-video-*`、`gpt-image-2.6-*`）才使用命名兜底。

## 0.3.1 — 2026-11-28

### 修复

- 识图家族改为按代号匹配，不再锁死版本：`gpt-6-astra`、`gpt-6.1-sol`、`gpt-6.2-astra`、`GTA6` 原先拿不到识图能力（旧规则只认到 `gpt-5`）；`grok-4.3`–`grok-4.7` 同理，`claude-opus-5-5`、`gemini-4-argon` 等新一代模型现在由前缀直接覆盖。
- 读取中转站自己声明的推理档位：Grok 分组返回的 `reasoningEfforts`（low/medium/high/xhigh）与 `supportsReasoningEffort` 此前被忽略，现在会转成模型的思考档位。

## 0.3.0 — 2026-11-28

### 新增

- 内置模型家族能力表：按模型 ID 归属的厂家家族，补齐中转站不提供的输入/输出能力。对话模型能否接收图片（Claude、Gemini、GPT-4o/4.1/5、o3/o4、Grok 3/4、Qwen-VL、GLM-V、豆包 vision、InternVL、LLaVA、Pixtral、Llama 4 等）、能否接收 PDF（Claude、Gemini）与音频（Gemini）；生图家族补充 Midjourney、Nano Banana、混元图像、MiniMax 图像、可灵图像；视频家族补充 Veo、可灵、Seedance、海螺、CogVideo、Pika、Luma、Runway。

### 修复

- 不再把模态能力一律写成 `false`：此前所有模型都被声明为「不能接收图片」，等于替上游否认了 Claude/Gemini/GPT-4o 等模型的识图能力。现在中转站若明确给出 `input_modalities` 则以它为准，否则才用家族表；两者都没有时保持中立，由 NovaDesk 自行补充。

## 0.2.0 — 2026-11-28

### 新增

- 视频模型自动归类：按 NovaDesk 官方规则（`FilmsID` 的 sora、`namesVideo` 的 video/t2v/i2v 单词，以及中转站若返回的 `output_modalities: ["video"]` / `type: video`）识别视频模型，声明 `capabilities.output.video`。NovaDesk 随即把它们从对话模型列表移出，列入供应商编辑器的「视频模型」，请求走 OpenAI 形状的 `POST /videos` 与 `GET /videos/<id>`，与本插件的生图归类同构。插件不维护任何模型白名单，规则与宿主保持对齐。

## 0.1.11 — 2026-11-28

### 变更

- 应用反馈回退 0.1.10：账号页与供应商行的用量标签恢复显示分组名（钱包余额分组仍经 `GET /v1/sub2api/billing?include=group` 取分组显示名）。

## 0.1.10 — 2026-11-28

### 变更

- 用量标签统一显示「已登录」（供应商行徽标与账号页 tag 同源），不再展示分组名或「钱包余额」；分组信息仍在 NovaDesk 的套餐与路由页可见。0.1.7 引入的 `/v1/sub2api/billing` 查询随之移除。

## 0.1.9 — 2026-11-28

### 修复

- 在 NovaDesk 里改过名的账号不再把自动生成的标识（域名 + key 尾号 + 指纹）留在名字旁边：插件只读 NovaDesk 自己记录的改名映射（providers.json 的 accountNames），把账号名同步成用户改的名字；未改名的账号保持原样。

## 0.1.8 — 2026-11-28

### 变更

- 用量上报不再携带自动生成的账号标识（域名 + key 尾号 + 指纹）：在 NovaDesk 里改过名的账号不会再把这串标识显示成次要说明；登录时填写过名字的账号仍上报该名字。

## 0.1.7 — 2026-11-28

### 变更

- 钱包余额分组的用量标签改为显示绑定的分组显示名（`GET /v1/sub2api/billing?include=group`），与订阅分组一致；查询失败、密钥未绑定分组或站点不支持该接口时保持原来的「钱包余额」标签。

## 0.1.6 — 2026-11-28

### 文档

- 在文档中注明插件基于 [sub2api-novadesk-plugin](https://github.com/FischelChern/sub2api-novadesk-plugin) 开发，并恢复 LICENSE 中对应的项目署名。

## 0.1.5 — 2026-11-28

### 文档

- 文档与源码说明不再提及插件的来源与底层实现，统一只描述对北辰 API 中转站的适配。

### 移除

- 删除 GitHub Actions 工作流（`.github/`），本项目不需要 CI。

## 0.1.4 — 2026-11-28

### 文档

- 说明图像模型为何同时出现在「模型」列表与「图像模型」列表：两者是同一份目录的两个视图，插件无法只在一处显示；并给出「取消勾选 + 仅所选」的推荐做法（不影响生图）。

## 0.1.3 — 2026-11-28

### 新增

- 明确多账号权限分流：每个账号独立上报自己的 `/v1/models` 结果，NovaDesk 只把模型请求发给模型列表里包含它的账号，对话模型与生图模型可分别落在不同账号。
- 新增两个测试：不同 key 的模型列表互不混合；某个账号目录查询失败时报错而不是返回共享列表（避免把请求路由到无权限账号）。

## 0.1.2 — 2026-11-28

### 修复

- 删除 `package.json` 中写死的 `novadesk.maxConcurrency: 8`。该字段是插件对 NovaDesk 声明的「每个账号同时接几个请求」，NovaDesk 会用它限制本地并发；北辰 API 的并发额度由账号自身（兑换页的「并发数」）决定，插件不应擅自声明，交给用户按账号设置。

## 0.1.1 — 2026-11-28

### 变更

- 内置端点收敛为 `https://api.beichenapi.com/v1`（暂不内置站点别名）。
- 插件图标更换为北辰官方 `logo.png`。

## 0.1.0 — 2026-11-28

首个版本。

### 新增

- 以 `beichenapi` 为 provider id 接入北辰 API，内置默认网关 `https://api.beichenapi.com` 与站点别名 `https://beichenapi.com`。
- 登录只需要 API key，不询问 Base URL；支持用 `options.url`、`options.baseURL`、`options.baseUrl` 为未保存地址的账号覆盖默认地址。
- 套餐、余额与用量展示：订阅套餐的日/周/月额度窗口、`quota_limited` key 的总额度与 5 小时/24 小时/7 天限速窗口、钱包余额。
- 完整模型目录：读取 `GET /v1/models` 并支持分页，保留当前 key 返回的全部有效模型 ID，账号之间严格隔离。
- 四种对话协议：`chat-completions`、`responses`、`anthropic`、`gemini`，支持自动识别、显式 `modelProtocols` 和自定义 `apiPaths`。
- 全局、站点、账号三层请求头，支持 `protocolHeaders` 以及大小写不敏感的覆盖顺序。
- 最多 8 个命名站点 provider；每个 API key 使用自己的地址、key 和请求头。
- 自动发现站点图标，作为 NovaDesk 的 provider 图标；图标请求不携带凭据、不跟随重定向。
- `gpt-image-2`、`gpt-image-2.5`、`gpt-image-2.5-flare`、`gpt-image-2.5-sunburst` 等图片模型按 NovaDesk 的 `DrawsID` / Images API 规则自动识别，显示在 NovaDesk 原生「图像生成」目录；本插件不提供 skill。
- 原样保留四种协议的 usage、缓存与流式事件，交由 NovaDesk 原生统计耗时、首响应、token、缓存命中率、输出速度和估算费用。
- 无运行时依赖，支持 Node.js 20+；提供 `npm run check`、`npm test`、`npm pack --dry-run`。
