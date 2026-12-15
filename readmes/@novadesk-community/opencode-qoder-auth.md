# @novadesk-community/opencode-qoder-auth

Qoder 与千问办公（QwenWork）的 NovaDesk / OpenCode 供应商插件，统一接入 Qoder 国际版、Qoder 中国版、Qoder 团队版、千问办公公有云与企业版。

| Provider ID | 站点 / 版本 | 登录账号 |
| --- | --- | --- |
| `qoder` | qoder.com（国际版） | Google、GitHub 或邮箱 |
| `qoder-cn` | qoder.cn（Qoder 中国版） | 阿里云账号或手机号 |
| `qoder-team` | qoder.com.cn（Qoder 团队版） | 团队成员：手机、邮箱或组织 SSO |
| `qwenwork` | gateway.qwenwork.cn（千问办公公有云） | 手机号或邮箱 |
| `qwenwork-enterprise` | 企业自有域名（千问办公企业旗舰版） | 邮箱验证码或企业 SSO |

对应插件导出：`QoderAuthPlugin`、`QoderCNAuthPlugin`、`QoderTeamAuthPlugin`、`QwenWorkAuthPlugin`、`QwenWorkEnterpriseAuthPlugin`。

## 登录方式

- **Qoder 浏览器登录（设备码流程）**
  - 使用与 Qoder 桌面客户端相同的流程：打开 `qoder.com` 账号页面，插件轮询授权状态，最长等待 15 分钟。
  - 登录完成后自动换取任务令牌，并读取账号邮箱、昵称与企业组织信息。
- **Qoder PAT 登录**
  - 在对应站点的账号集成页面创建 Personal Access Token，直接换取任务令牌。
  - PAT 最长有效约一年，失效前会自动使用保存的 PAT 重新换取任务令牌。
- **Qoder 中国版**
  - 使用 `qoder.cn` 独立设备登录流程，账号体系与国际版完全独立。
  - 若 `qoder.cn` 不返回任务令牌，会按中国版 CLI 的方式直接使用设备令牌签名并自动续期。
- **Qoder 中国版企业 VPC**
  - 输入 VPC 实例名称或 `*.vpc.qoder.com.cn` 地址后，登录、模型、聊天、用量与签到均走企业实例专属域名。
  - 账号以 `<email> (<实例名>)` 命名，与公开站点账号分开保存。
- **Qoder 中国版企业专属域**
  - 适配 Qoder IDE 1.38 的企业专属域登录规则，支持自有域名的 Qoder CN 2.0 与 Lingma 1.0 专属域。
  - Lingma 1.0 专属域会读取本机 Qoder CN IDE 的登录缓存（`SharedClientCache`），并跟随 IDE 自动续期；可在对应平台用 `QODERCN_COSY_HOME` 指定目录。
- **Qoder 团队版**
  - 使用 `qoder.com.cn` 团队登录页，与 `qoder.cn` 共享接口和协议。
  - 账号信息会保留所属组织，以 `<email> · <组织名>` 展示，同一个人可同时拥有个人版与团队版账号。
- **千问办公（QwenWork）**
  - 支持公有云与「千问办公企业旗舰版」；企业版要求输入管理员后台所在域名（或使用 `QWENWORK_ENT_DOMAIN` 环境变量预设）。
  - 使用桌面端设备码流程与自身 `qwork` 场景；账号按手机号或邮箱展示，企业版账号附带企业域名。
  - 千问办公不支持 PAT，也不支持每日签到。

## 令牌与刷新

- 任务令牌会在到期前 10 分钟（NovaDesk）或 5 分钟（OpenCode）自动刷新；刷新令牌只使用一次，同一时刻只允许一个刷新任务。
- 请求遇到 401/403「Login expired」时会自动用最新令牌重试一次；五分钟内刚刷新过的令牌不会反复刷新。
- 中国版若使用设备令牌直接聊天，则在到期或请求被拒绝时通过设备令牌刷新接口续期；续期被拒绝时提示重新登录。
- 登录令牌、设备令牌、机器标识保存在 OpenCode 的 `auth.json` 或 NovaDesk 的 `plugin-auth.json` 中。

## 模型与请求

- 模型列表来自账号自身的 `/algo/api/v2/model/list`，优先保留 `app` 场景启用的模型，并补充只有 `chat` 场景仍保留的旧模型。
- 自动排除 `auto` 与 `default` 这类由 Qoder 内部路由的条目。
- 根据 `thinking_config` 读取思考等级，根据 `context_config` 读取最大上下文窗口；未提供窗口信息时使用 `max_input_tokens`。
- 所有模型统一以 OpenAI 兼容的 Chat Completions 形式提供，并明确标注是否支持图片输入。
- 请求会按 Qoder 客户端格式构造 `model_config`，支持 JSON 与 SSE 流式返回；响应中会返回模型对应的显示名称。
- 已兼容 Qoder 对 `max_tokens` 上限的拒绝，会自动按服务端提示的上限重试并记住新上限。
- 请求被拒绝、余额不足、登录失效与队列等待等错误会按 Qoder 原始错误语义返回。

## 队列与额度

- 遇到 Qoder `10605`（`RESOURCE_LIMIT` / `serviceAvailable` / `isQueued`）时按 Qoder 客户端方式轮询队列状态并等待，流式请求最长可等待 1 小时。
- 流式请求等待期间会发送 SSE 保活注释，避免 NovaDesk / Codex 等客户端因长时间无响应而超时断开。
- 当 NovaDesk 标注还有备选账号或 Provider 时，遇到排队会立即返回 503 让请求切换到下一个，而不是一直等待。
- 等待结束或取消时会通知 Qoder 释放队列租约，避免占用队列配额。
- 免费额度：每日签到获得的积分、额外购买的积分包都视为免费额度，可在 NovaDesk 中优先消耗；套餐自身额度不计为免费。
- 专属积分包（如 SOTA Exclusive Credits、QBot Exclusive Credits）会作为独立额度窗口展示，仅用于指定模型或 Agent，用尽不会影响账号整体状态。
- 额度用完后仍可使用 Qoder 的免费模型；模型列表中 0 倍率的模型不会被视为已耗尽额度。

## 账号与显示名称

- 手机号登录的账号按脱敏手机号显示（如 `138****8000`），不会显示内部 UUID 或合成邮箱。
- 团队版账号名称后附带组织名；同一账号的 `accountId` 在整个生命周期内保持不变，登录与续期不会改变已保存的账号设置、代理、模型选择和配额设置。
- 使用 Qoder 原生设备身份（`runtime-info`）时只用于每日签到与活动请求，不会写入账号凭据文件。

## 每日签到

- NovaDesk 开启 Qoder / Qoder CN 签到开关后，可通过 `auth.checkin` 每天领取一次积分（通常为 100 Credits/天）。
- 每日活动按北京时间 10:00 重置；插件会读取服务端返回的 `until`，在次日 10:00 左右自动补签，不依赖本机时区。
- 国际版需要本机安装 Qoder 桌面版或登录过 Qoder CLI，以读取其 `runtime-info` 原生设备身份；中国版需要 Qoder CN 桌面版或 CLI。
- 可通过 `QODER_RUNTIME_INFO` / `QODERCN_RUNTIME_INFO` 指定 `runtime-info` 可执行文件路径；没有设备身份时国际版会返回不符合条件，不会伪造设备标识。
- 自 2026-11-19 起免费版（体验版）账号不再获得每日积分；插件会根据账号套餐返回对应提示。
- 签到结果状态包括：`claimed`（领取成功）、`done`（今日已领取）、`inactive`（当前无可用活动）、`ineligible`（账号或设备不符合条件）、`failed`（请求失败，稍后重试）。
- 千问办公不支持每日签到。

## 许可

本插件的协议实现（接口、COSY 封装、请求编解码与设备登录流程）参考并基于 CLIProxyAPI 的 Qoder 支持，其 MIT 许可保存在仓库的 `LICENSE-CLIProxyAPI` 文件中。

MIT License。仓库：[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins)
