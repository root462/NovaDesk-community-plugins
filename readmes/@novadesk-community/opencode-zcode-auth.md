# @novadesk-community/opencode-zcode-auth

ZCode 是面向 NovaDesk / OpenCode 的 GLM 订阅供应商插件，按照 ZCode 官方客户端的方式登录并调用 Z.ai 与智谱的 GLM 模型。支持国际站 Z.ai、国内站 BigModel（智谱）、团队席位、免费 Start Plan 以及 ZCode 赠送活动套餐。

| Provider ID | 说明 |
| --- | --- |
| `zcode` | Z.ai GLM Coding Plan、BigModel（智谱）GLM Coding Plan、ZCode Start Plan、团队套餐与赠送活动 |

本包导出 `ZCodeAuthPlugin`。

## 登录方式

- **ZCode: Z.ai GLM Coding Plan / ZCode: BigModel（智谱）GLM Coding Plan**
  - 通过 `zcode.z.ai` 打开与 ZCode 相同的浏览器登录流程，插件自动轮询直到完成，无需手动粘贴。
  - 自动从账号默认项目读取或创建 `zcode-api-key`，请求发往 `api.z.ai/api/anthropic` 或 `open.bigmodel.cn/api/anthropic`。
  - 若站点禁止复制密钥明文，插件会按 ZCode 4.0 的方式保存密钥位置，并通过短期项目访问令牌继续调用。
  - 账号没有独立套餐时，会查找团队套餐席位；若仍不可用，则回退到 ZCode 免费 **Start Plan**。
- **ZCode: Z.ai 国内 GLM Coding Plan**
  - 对应 ZCode 3.18 及以上的国内登录流程（`zchat.z.ai`），与 `chat.z.ai` 账号相互独立。
  - 通过绑定的 BigModel 账号读取 `zcode-api-key` 或团队席位；未绑定时使用 Start Plan。
- **ZCode: 团队 GLM Coding Plan**
  - 适用于同时拥有个人套餐与团队席位的账号，会询问站点并读取团队项目的 `zcode-team-api-key`。
  - 作为独立账号保存为 `<email> (team)`，可与个人套餐同时使用；同时读取个人赠送套餐及其 `-Trial` 模型。
- **ZCode 客户端登录**
  - 读取本机 ZCode 桌面版已登录账号；每次请求会重新读取 `~/.zcode/v2` 中的凭据，跟随 ZCode 的续期、切换账号或团队套餐。
  - 只读取与登录账号一致的凭据，不会把一个账号的凭据用于另一个账号。
  - ZCode 3.18 及以上会用系统钥匙串加密凭据；仅添加登录时读取一次该密钥，并随登录状态保存。
  - 读取失败或密钥被拒绝时，会提示重新添加该登录方式。
- **GLM Coding Plan API Key**
  - 直接粘贴 `<id>.<secret>` 密钥，并选择对应站点。
  - API Key 只能使用 GLM Coding Plan；ZCode 的赠送活动与 Start Plan 需要 ZCode 会话，仅使用 API Key 的账号无法列出 `-Trial` 模型。
  - 被拒绝（1113）的密钥会暂停请求十分钟，避免重复触发风控。

## 请求路由与免费额度优先

- 每次请求前会检查账号当前套餐，每 10 分钟以及每次读取用量卡片时刷新。
- 有 GLM Coding Plan 时，请求默认走 Coding Plan；若赠送活动提供同一模型的额度，会额外列出 `<model>-Trial` 条目。
- **免费额度优先（freeFirst）**：默认开启。普通模型会先消耗账号当前有效的赠送/活动额度，不足或不可用时再回退到 Coding Plan。可在 NovaDesk 的 Provider 编辑器 → Plugin options 中关闭。
- 赠送活动的 `-Trial` 模型始终只消耗赠送额度，不会回退到 Coding Plan；余额耗尽时返回 429。
- 赠送活动余额每 10 分钟刷新，提前判断是否还有可用额度；失败时尽量回退到 Coding Plan。

## 并发与限流

- 默认并发为 `3`（`maxConcurrency: 3`），可由 NovaDesk 的账号或 Provider 并发设置覆盖。
- 收到 3008/3009/3010 并发限制时，会按 1 秒、2 秒间隔自动重试；仍失败则返回 429。
- **Start Plan** 每个账号最多约 3 个并发请求，无法被 NovaDesk 队列覆盖时会由插件内部排队；同一台电脑所有账号合计最多 6 个 Start Plan 并发。
- 请求排队最长 2 分钟，超时会返回说明原因的 429。
- 连续并发拒绝会自动收窄该账号并发；触发 zcode.z.ai 的 405 防火墙限制时，Start Plan 会暂停三分钟（整个插件进程共享），Coding Plan 不受影响。

## 模型

模型列表优先读取 ZCode 官方配置（来自 `zcode.z.ai` 发布版本或本机较新的 ZCode 安装），缓存 10 分钟；读取失败时使用内置回退列表：

| 模型 | 上下文 | 输出上限 | 思考等级 |
| --- | --- | --- | --- |
| GLM-5.3 | 1M | 128K | low, high, max |
| GLM-5.3-Flash | 1M | 128K | low, high, max |
| GLM-5.2 | 1M | 128K | none, high, max |
| GLM-5-Turbo | 200K | 64K | none, high |

- ZCode Start Plan 包含上述除 GLM-5.3 之外的模型；仅使用赠送套餐的账号只列出当前余额中实际可用的模型。
- 有效赠送套餐中的模型会以 `<model>-Trial` 形式追加显示，便于明确选择消耗赠送额度。
- 多个赠送套餐同时提供同一模型时，由服务端选择实际扣减的套餐，用量卡片会合并展示。

## 用量卡片

- 同时拥有 Coding Plan 与赠送套餐的账号会分别显示两者的额度窗口：先显示 Coding Plan 周期窗口，再显示各赠送套餐及其模型、到期时间。
- 赠送套餐按模型名称优先展示（如 `GLM-5.1-Trial · Start Plan`），避免与 Coding Plan 混淆。
- 支持读取套餐重置次数（5 小时窗口与每周窗口）与剩余次数，仅展示，不会自动使用重置。
- 尚未开始的赠送套餐会显示开始时间；需在 ZCode 客户端中领取的套餐也会在卡片中提示。
- 只有 API Key 或 ZCode 会话过期的账号会提示需要重新使用 ZCode 登录，才能读取赠送套餐与 `-Trial` 模型。

## 每日领取

- 在 NovaDesk「设置 › 每日签到」中开启 ZCode 后，每天为每个账号自动领取 ZCode 赠送套餐，也可通过 `novadesk accounts checkin` 立即触发。
- 插件会定时检查 ZCode 活动 Feed，按服务端返回结果更新为已领取、已领取过、不符合条件、暂无活动或失败。
- 若 ZCode 客户端要求验证码校验，插件不会尝试绕过，会提示在 ZCode 客户端中手动领取。
- 领取结果按北京时间分日保存；遇到 429 会按服务端 `Retry-After` 或指数退避暂停该账号的领取。

## 登录数据与安全

- 登录信息保存在 OpenCode 的 `auth.json` 或 NovaDesk 的 `plugin-auth.json` 中，键名为 `zcode`。
- 浏览器登录保存为 OAuth 条目；手动粘贴的 API Key 保存为 API 条目，并记录所属站点。
- 插件不会写入 ZCode 自身的凭据存储；只有选择「ZCode 客户端登录」时才只读访问。
- 可选的 `computer` 字段用于让 Start Plan 请求模拟指定平台环境，通常无需手动设置。

## 注意事项

- Start Plan 的会话令牌无法刷新，过期后需要重新使用 ZCode 登录。
- 赠送套餐的 `-Trial` 模型需要有效的 ZCode 会话；仅粘贴 API Key 的账号无法获取。
- 遇到 405 风控或账号并发受限时，可等待限制解除或降低并发后重试。
- 遇到登录、模型或扣费异常时，请附带错误信息前往仓库反馈。

## 许可

MIT License。仓库：[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins)
