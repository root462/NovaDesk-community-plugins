# novadesk-ccode

一个 novadesk provider 插件：把 **CCode**（`ccode.si`）账号以 `ccode/<model>` 的形式提供给所有
agent。支持多账号、区分 free/pro、在客户端按官网免费通道的规则限流，并带一张用量卡片。

> 状态：v0.1.0。44 项端到端检查在本地 `api.ccode.si` mock 上全部通过：流式对话、Anthropic
> Messages、突发请求的等待与放行、429 退避、502 重试、401 拦截、多账号轮询、用量卡片。
> 2026-12-03 已用真实免费密钥在线验证：经由 novadesk 网关的真实补全、SSE 流式与 Anthropic
> Messages 均正常，用量卡片读到账号自己的花费。

## 模型

实时目录来自 `GET /v1/models`（缓存 60 秒）。内置一份 2026-12-03 的快照，用于未登录状态和目录
故障时的兜底，并打上 `novadesk.fellBack` 标记。快照只包含 id、显示名和 free 标记；真实的上下文
窗口、输出上限和价格来自实时目录。

| 免费额度                   | 付费                  |
| -------------------------- | --------------------- |
| `glm-5.4-free`             | `glm-5.4`             |
| `glm-5.3-free`             | `glm-5.3`             |
| `glm-5.3-flash-free`       | `glm-5.3-flash`       |
| `deepseek-v4.1-flash-free` | `deepseek-v4.1-flash` |
| `kimi-k3.1-pro-free`       | `kimi-k3.1-pro`       |
| `qwen-4-max-free`          | `qwen-4-max`          |
| `qwen-3.8-max-free`        | `qwen-3.8-max`        |

免费版是**可消费额度，不是模型白名单**：免费密钥可以调用任意模型，花费会记进 `/v1/usage`。
插件保持所有模型可见，由服务端执行套餐判定。

上游自己的 `free: true` 表示「免费套餐可以调用」，并不表示免费：`glm-5.4-free` 的定价与
`glm-5.4` 完全相同。这些变体会带上 `free tier` 标记，而 novadesk 的零成本 `free` 标记对它们
一律为 false，因为每次调用都要从额度里扣钱。

`claude-*` 走 `@ai-sdk/anthropic` 到 `POST /v1/messages`，其余走
`@ai-sdk/openai-compatible` 到 `POST /v1/chat/completions`。

## 安装

```bash
novadesk plugin add ./novadesk-ccode                    # 本地目录
novadesk plugin add @top728272-oss/novadesk-ccode       # 发布后的 npm 包
```

应用内：**Plugins -> Add plugin**，粘贴目录路径或包名。

## 登录

`novadesk plugin login ccode` 提供一种方式：**粘贴 API 密钥**。密钥在 `https://ccode.si/keys`
创建。

密钥输入框支持**一次粘贴多把密钥**（每行一个，或用逗号分隔），备注输入框接受同样数量的列表。
每把密钥都会先经 `GET /v1/key` 校验再落盘；只要有一把失败，就一把都不写入，错误信息里给出失败
密钥的掩码前缀。重复运行登录可以继续添加账号；重复粘贴同一把密钥会原地更新，不会产生重复账号。

```
accounts.json
  acc_<hash>  main    sk-lg-...4f9c  free
  acc_<hash>  backup  sk-lg-...9xQp  free
```

密钥只保存在插件数据目录下的 `accounts.json`（默认 `~/.novadesk-ccode`，POSIX 上权限 `0600`，
Windows 上为 `%USERPROFILE%\.novadesk-ccode`）。密钥不会写日志、不会出现在 metadata 里，只展示
掩码后的前缀。

## 工作原理

1. **User-Agent 门禁。** 免费密钥的每个模型请求，如果 `User-Agent` 里不含 `Bun`，服务端一律
   返回 `403 permission_error / plan_required`。插件始终发送 `User-Agent: Bun/1.4.2`（官方
   CLI 的运行时），因此 free 和 pro 共用一条代码路径。
2. **请求装载器。** 传入的 URL 不作为来源信任：装载器把每个请求重建为
   `https://api.ccode.si/v1/<已知后缀>`（chat、messages、responses），保留查询串，注入
   `Authorization: Bearer`，并去掉请求体 `model` 里的一个可选 `vendor/` 前缀
   （`openai/gpt-5.1` 变成 `gpt-5.1`）。Anthropic 格式的请求在宿主没发时补上
   `anthropic-version: 2023-06-01`。
3. **按账号限流。** 首次派发时读取 `GET /v1/key`（缓存 5 分钟），套用账号真实的
   `rate_limits`：对请求起点做 1 分钟滑动窗口，再加一个从派发到流结束的并发信号量。pro 密钥
   完全按服务端返回的值执行，不硬编码免费档的数字。
4. **429 与 502。** 429 会让该账号的新派发冻结到 `retry-after`（没有该头时 61 秒），并把响应
   交回宿主。502 `api_error`（上游模型故障）最多重试两次，然后如实上报。
5. **401。** 给响应打上 `X-NovaDesk-Sign-In: expired`，不会偷偷换账号重试，避免一次逻辑请求烧掉
   两个账号。
6. **用量卡片。** 两次调用，缓存 60 秒：`GET /v1/key`（套餐、前缀、付费额度、充值余额、限流、
   消费上限、过期时间）和 `GET /v1/usage`（汇总加按日期/模型的明细）。免费账号的剩余额度按
   `$10 - 本月花费` 推导，因为 `/v1/key.credits` 只跟踪付费额度，免费档恒为 `0/0/0`。

## 限流与账号池

官网免费档是每账号每分钟 30 次请求、4 个并发。插件在装载器之下同时执行这两道闸门，因此突发
请求不会变成服务端的 429。限流只会分摊负载，不会抬高上限。

| `pool`        | 派发方式                                                |
| ------------- | ------------------------------------------------------- |
| `off`         | 始终使用默认账号（优先登录密钥，其次 `defaultAccount`） |
| `round-robin` | 每个请求轮换账号，每个账号仍受自己的限流器约束          |
| `least-used`  | 选空闲并发最多、其次空闲窗口最大的账号                  |

除非显式设置 `defaultAccount`，用量卡片始终描述你当前登录的那个账号。

## 用量卡片

每个账号一张卡片，对齐官网自己的数字：

- 套餐与掩码后的密钥前缀
- 免费额度（`$9.9999 of $10.00 left`，在下一个 UTC 月初重置）或付费额度
- 充值余额（密钥有时才显示）
- 今天 / 7 天 / 30 天花费
- 当前窗口内剩余的每分钟请求数及重置时间
- 空闲并发槽位
- 消费上限与密钥过期时间（密钥有上报时）

月度重置锚点近似为 UTC 自然月起点。官网展示的是首次使用起 30 天（`refills in
2027-01-02T10:20Z`），这是下文列出的待确认问题之一。

## 选项

`novadesk plugin options ccode '<json>'` 接受：

```json
{
  "lang": "auto",
  "defaultAccount": "",
  "pool": "off",
  "usageTtlSeconds": 60,
  "catalogTtlSeconds": 60,
  "debug": false
}
```

- `lang`：`auto`、`en` 或 `zh`，控制插件自身文案（默认跟随 `NOVADESK_LANG`）。
- `defaultAccount`：派发和用量卡片优先使用的账号备注或 id。
- `pool`：`off`、`round-robin` 或 `least-used`。
- `usageTtlSeconds` / `catalogTtlSeconds`：缓存时长，限制在 5..3600。
- `debug`：同时把插件日志打到 stderr。

未在选项编辑器里暴露的高级项：`baseOrigin`（把所有端点指向镜像或测试服务，同时决定凭据发往
哪里）、`dataDir`（账号文件目录，默认 `~/.novadesk-ccode`）、`freePoolUsd`（免费月度额度，默认
`10`）、`requestWindowMs` 与 `backoffMs`（限流窗口与 429 兜底时长），以及 `CCODE_HOME` 环境
变量。

## 脚本

```bash
npm test                 # 限流窗口计算与账号轮询
npm run e2e              # 针对本地 mock 的完整链路，产出 artifacts/e2e-*.json|md
npm run probe            # 本地账号概览（已掩码）
npm run probe -- --live  # 额外对每个账号调用 GET /v1/key 和 GET /v1/usage
```

`npm run e2e` 不需要网络也不需要密钥：它在 localhost 启动一个 `api.ccode.si` 的 mock，用真实
插件钩子跑完登录、目录、流式、限流、账号池和用量卡片。每次运行都会在 `artifacts/` 下写出 JSON
和 Markdown 两份产物。

## 限制

- 一个账号一把密钥。未实现控制台（Supabase）Cookie 接管，v1 只支持粘贴密钥。
- 免费额度的月度锚点是 UTC 自然月起点，可能与官网的"首次使用 + 30 天"相差几天。
- 免费额度上限是常量（`10` 美元），取自控制台；套餐变化时用 `freePoolUsd` 覆盖。
- `GET /v1/usage?days=` 按建议值处理：插件请求 30 天并在客户端过滤，因为无论传什么参数，服务端
  返回的都是同一个窗口。
- 内置目录快照没有真实的上下文窗口，它只是保证未登录或故障时模型列表不为空。

## 待确认

1. 429 的响应体结构，以及是否总会带 `retry-after`。限流器有则读取，没有则按 61 秒兜底。
2. `/v1/usage` 是否支持 `from`/`to` 参数以获取超过 30 天的窗口。
3. pro 套餐的 `rate_limits` 取值，以及 pro 密钥是否跳过 User-Agent 门禁。
4. 月度重置锚点：自然月还是首次使用 + 30 天。
5. pro 密钥是否会填充 `spend_cap` 与 `expires_at`，以及额度耗尽时 402 的具体响应体。

## 非官方互通声明

本插件通过公开 HTTP API 访问用户自己的 CCode 账号，与 CCode 官方无隶属关系，也未获其背书。
插件不转发任何密钥。详见 [NOTICE](./NOTICE)。

## 许可证

MIT，详见 [LICENSE](./LICENSE)。
