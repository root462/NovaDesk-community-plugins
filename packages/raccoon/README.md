# @novadesk-community/opencode-raccoon-auth

商汤小浣熊（SenseTime Raccoon，`xiaohuanxiong.com`）的 NovaDesk / OpenCode 供应商插件。

## 功能特性

- **多种登录方式**：
  1. 浏览器 OAuth 授权登录：确认授权后自动返回，无需安装官方桌面客户端，也无需输入短信验证码或粘贴网页地址。
  2. 手动回调 / Token 备用入口：粘贴 `office-raccoon://auth/callback?code=...` 完整回调链接，或 `access_token` / JSON；普通授权网页地址和单独授权码不能代替完整回调。
  3. 直接只读复用本机客户端实时登录态（客户端保存的 `auth.json`：新版在客户端配置目录下的 `agent/config/auth.json`，macOS 为 `~/Library/Application Support/office-raccoon`，Windows 为 `%USERPROFILE%\.office-raccoon`；旧版在 `~/.box-agent/config/auth.json`）。桌面端席位会把登录时读到的 token 保存在自己的账号记录里，因此不会拿到、也不会上报另一个账号的凭据或积分；一旦自己的 token 被拒或用尽，就提示重新登录（客户端自身的 refresh token 不会被使用）。
  4. 手机号 + 密码登录：只调用一次密码接口登录，仅保留 access token，不保存密码。商汤的密码登录不返回 refresh token，因此 access token 过期后需要重新登录。
- **Token 自动续期**：浏览器登录账号在过期前 5 分钟自动单飞刷新。
- **动态模型目录与积分倍率**：实时同步 `/api/web/llm/v2/model_catalog`，展示模型上下文、最大输出、视觉/思考能力、积分倍率与限免标识。
- **积分余额与套餐查询**：展示可用积分、未过期发放额度、每日积分过期时间与 Pro / Free 套餐状态。**每日池**（`Daily pool` 窗口，`daily_points`，每天 300 分、每份存 7 天）与其余窗口一样显示「已用 / 上限」。上限取收入账单中未过期每日发放面值之和，当天还未领取时为 6 笔（1,800）而非 7 笔；账单无法说明每日池时回退到厂商规则的 2,100。窗口附带下一次过期时间和届时作废的数量。账单不提供每笔剩余，按「先到期先扣」推算，余额留在最晚到期的发放里，已用完的跳过。每日池只作明细展示（`aside`），账号整体余量以旁边的聚合 Credits 窗口为准；Credits 同样携带最近过期时间和数量。积分余额接口返回 403 时改从 `setting_info` 读取可用积分，此时卡片只显示 Credits；套餐接口读不到时不显示套餐，而不是当作 Free。
- **每日积分改为手动领取**：自 2026-12-09 起小浣熊不再自动发放每日积分，需要在北京时间当天 24:00 前手动领取并完成人机验证（阿里云验证码）：在每日积分弹窗点「领取积分」，或在客户端 / 网页版（`https://xiaohuanxiong.com/work`）「资源用量 › 积分明细」点「每日积分领取」。插件不会代领，也从不替人完成验证码。签到读取 `setting_info` 里的 `daily_point_claim`：`claimable` 显示为**需要验证码**并说明领取位置，`claimed` 记为已签到。待领取时 NovaDesk 用量卡片上会出现「领取每日积分」按钮，点击会在浏览器打开 `https://xiaohuanxiong.com/work`，由小浣熊自己的网页弹出领取卡片并运行验证码。收入账单出现当天的 `daily_grant` 或到第二天后按钮消失。未改为手动领取的账号仍按下述方式签到。
- **每日签到与桌面端登录奖励**：支持 NovaDesk 每日自动签到（`+300` 积分/天，仅限小浣熊仍自动发放的账号）及首次桌面端 `+3000` 积分登录奖励领取。签到调用 `setting_info`，结果以收入账单为准：出现新的发放记为已领取，已有当天（北京时间）的 `daily_grant` 记为今日已签到，否则显示「今日每日积分未入账」，30 分钟后再查；账单读不到时记为失败并稍后重试，不会显示已签到。账单从 `/points/v2/bills`（`type=income`，按 `next_cursor` 逐页读取）获取；`/points/v1/bills` 对 OAuth 登录态返回 403，仅在 v2 拒绝时回退读取。
- **被临时限制的账号**：聊天请求被拒且错误码为 `200109`（HTTP 429，「检测到异常调用或非官方客户端访问，账号已临时限制使用……」）时，原样保留小浣熊的提示，并在错误中带上 3 小时后的 `resets_at` 与 `Retry-After: 10800`，NovaDesk 会让该账号休息 3 小时而非一分钟后再请求。限制在小浣熊服务端，无法提前解除；其他 429 原样返回。
- **桌面客户端请求头**：聊天请求携带小浣熊桌面客户端 1.3.0 的请求头（内置 agent 的 openai-python 2.8.0：`User-Agent: AsyncOpenAI/Python 2.8.0` 与 `X-Stainless-*`，以及客户端自身的 `x-client-name`、`x-client-platform`、`x-client-version`、`x-client-os-version`、`x-client-channel: official`），不带宿主或 agent 自己的请求头。
- **SSE 模型名重写**：将上游响应中的内部模型名重写为下游请求的 `model`，保证 Claude Code / Codex / OpenCode 等客户端兼容。
- **会话与轮次请求头**：每个聊天请求按桌面客户端方式携带会话 id（`X-RACCOON-Session-ID`）和轮次 id（`X-RACCOON-Turn-ID`）。宿主提供会话时直接使用；否则由账号与首条用户消息派生，使同一会话每一轮发送相同 id。
- **账号显示名**：使用账号自己的脱敏手机号（如 `138****8000`），每次令牌从 `/api/web/auth/v1/user_info` 读取一次。`accountId` 保持账号身份不变，NovaDesk 的账号名、代理、模型选择与 gateway key 列表都以它为准。

## 思考强度

商汤小浣熊不读取 OpenAI 的 `reasoning_effort`，而是读取私有字段 `raccoon_thinking_level`（`level_1` 至 `level_5`）。不同模型发布的档位不同，例如 `sn-qwen4-max` 只有 `level_1/3/5`，`sn-sensenova-6-8-flash-lite` 为 `level_1/2/4/5`。插件从模型目录的 `params.raccoon_thinking` 读取这些信息。

档位按编号对应；模型没有该档时**向上取最近的一档**，只有在最高处才回落到可用的最高档：

| 强度 | 档位 | effort |
|---|---|---|
| 最低 Minimal | `level_1` | `minimal` |
| 低 Low | `level_2` | `low` |
| 中 Medium | `level_3` | `medium` |
| 高 High | `level_4` | `high` |
| 最高 Max | `level_5` | `max` |
| 关闭 off | — | `off`（仅当模型 `can_disable`） |

在 `level_1/3/5` 模型上实际发送 `最低→1、低→3、中→3、高→5、最高→5`；在 `level_1/2/4/5` 上为 `1、2、4、4、5`。`reasoning_effort` 不会被转发，避免被厂商当作其他开关。

`off` 不是厂商识别的取值：它无法关闭默认思考的模型（实测 `sn-deepseek-v4-1-flash-1017` 传 `raccoon_thinking_level: "off"` 得到 452 个思考 token，不传字段为 409）。因此 `off` 不发送档位、交给模型默认值：目录默认 `off` 的模型（`sn-qwen4-max`、`sn-sensenova-6-8-flash-lite`）会不思考，而本来会思考的模型仍会思考。

### reasoning 别名兼容

在 chat-completions 路径（流式或非流式）上，对 `sn-sensenova-6-8-flash-lite`、`sn-sensenova-6-8-flash`、`sn-sensenova-6-8-flash-p` 这三个模型，当 `assistant` 消息同时带有 `reasoning` 和 `reasoning_content` 时，只删除 `reasoning`、保留 `reasoning_content`。单独的 `reasoning` 是真实思考文本，保持不变；user/tool 消息、其他模型和其他路径都原样通过。

## 浏览器回调和桌面席位

浏览器流程使用授权页的 `desktop_callback=loopback` 约定、随机 64 位十六进制 state 以及 `http://127.0.0.1:<port>/auth/callback`。监听器只接受匹配的主机、GET 路径和 state；无效回调不会打断等待中的登录。成功、拒绝授权、换取失败或超过十分钟期限会关闭监听。只有换取 code 成功后浏览器页面才显示成功，响应页面不包含 code 或 token，并禁用缓存。关闭或取消宿主界面不会通过 OpenCode 回调约定通知插件，因此被放弃的监听会在期限到期时失效。远程浏览器无法访问该机器回环地址时，NovaDesk 可以转发粘贴的最终回调地址，同时仍保留单独的手动方式。

桌面客户端同一时刻只登录一个账号，`auth.json` 中只保存该账号的 JWT。桌面席位因此会把登录时读取的 token 保存在自己的记录中，并用它发送每个请求；只读取客户端以获取同一账号更新的 token。如果客户端不再持有该账号，席位绝不会改用客户端当前账号的 token，而是继续使用自己的 token 直到被拒，然后提示重新登录，避免把用量计到不在席位名称中的账号上。添加席位时只读取客户端当时持有的账号。

注意：在桌面客户端登录第二个账号会**在厂商侧吊销第一个账号的会话**，第一个席位的 token 即使 `exp` 未到也会被拒绝，积分与签到接口会返回 `401 {"code":200003}`，刷新接口均返回 404。因此两个桌面席位实际是一个可用账号加一个等待重新登录的席位，而不是两个可用席位；若需要两个都能用的账号，请分别通过浏览器方式登录两次。

MIT License。仓库：[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins)
