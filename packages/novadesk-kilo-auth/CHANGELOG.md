# Changelog

## 0.5.4

Kilo 的身份头会写到别的插件的请求上。

novadesk 的插件宿主按「有没有 `chat.headers` 钩子」筛选插件，不按 provider 筛选
（`internal/plugin/host.js` 里的 `said`），所以每个插件的钩子都会在**所有**插件
provider 的请求上被调用。此前这个钩子不认领请求，于是装了 factory 之类的第二个
插件时，factory 发往 Factory API 的请求上会带上 `X-Title: Kilo Code`、
`HTTP-Referer: https://kilocode.ai`、`X-KILOCODE-EDITORNAME`、
`X-KILOCODE-MACHINEID`、`X-KILOCODE-TASKID` 和 `x-session-affinity`——
一个自称 droid CLI 的请求同时自称 Kilo Code，既是身份泄漏，也是「背后有个网关在
多路复用多家供应商」的指纹。

现在钩子先判断请求是不是发给自己的 provider（`kilo` 与 novadesk 改写后的
`kilo-plugin`），不是就什么都不写。宿主没给 provider 信息时仍按自己的请求处理，
不因为宿主版本变化把自己的身份头也丢掉。

测试 34 → 38 个。

## 0.5.3

登录提示给错了码。

`instructions` 让用户输入的是 `code`——那是轮询用的设备码，不是页面上要填的。
Kilo 这个响应的字段名是混的：`user_code` 是 snake_case，同一次响应里的
`verificationUrl` 和 `expiresIn` 是 camelCase，此前只读了 `code`。
verificationUrl 本身带着正确的码，直接点链接不受影响，手动输码的人会卡住。

现在优先用 `user_code`，读不到就只说打开链接，不给码。

## 0.5.2

被 Vercel 的边缘防护拦下时，登录改走直连。

Kilo 托管在 Vercel。出口 IP 被判定为 bot 时，Vercel 在边缘就回 403 和
`x-vercel-mitigated: deny`，请求根本到不了 Kilo 的应用层。novadesk 的插件宿主把
`globalThis.fetch` 换成了带代理的版本（`internal/plugin/host.js` 的
`globalProxy`），插件自己发起的请求绕不过它——provider 的 `proxy` 设置只作用于
novadesk 侧的 Fetch RPC，管不到 `authorize()` 里的这次 fetch。

- 新增 `kiloFetch`：先走宿主的 fetch，拿到 403 且带 `x-vercel-mitigated: deny`
  时，用 `node:https` 直连重试一次。直连只在边缘拦截时发生，代理通的环境行为不变。
- 只认 `x-vercel-mitigated: deny`。用户在 Kilo 页面拒绝授权同样是 403，没有这个头，
  仍按 denied 处理，不会误触发直连。
- `jsonFetch` 与 `pollDeviceAuth` 都改走 `kiloFetch`。

测试 30 → 34 个。

## 0.5.1

发布到 GitHub，作为 NovaDesk 插件可被搜索和安装。

- `repository.url` 从占位符换成真实地址。
- 补 `novadesk.summary`（中英文各一句）和 `novadesk.icon`（内嵌 Kilo 官方 192×192 图标），
  插件市场的卡片读的就是这两个字段。
- 补 `files` 白名单。`.machine-id` 只写在 `.gitignore` 里，打包不读它，
  白名单保证某台机器的安装标识不会跟着包发出去。
- README 补 GitHub 与 Plugins 页面两种安装方式，以及此前只写在 CHANGELOG 里的
  `byok-only` 选项。

## 0.5.0

模型元数据不再靠猜，改读上游声明。

- `reasoning` 和 `temperature` 改读 Kilo 的 `supported_parameters`。此前是
  `id.includes("gpt") || id.includes("codex")` 这种按名字猜的写法，把
  `gpt-4o-2024-11-20` 判成了 reasoning 模型——它的名字里有 gpt，但 Kilo 的
  参数表里没有 reasoning。harness 一旦给它设思考档位，上游就回
  `Unsupported parameter: 'reasoning.effort' is not supported with this model`。
- 最大输出改读 `top_provider.max_completion_tokens`。Kilo 顶层的
  `max_completion_tokens` 是 null，真值在 `top_provider` 下，此前一直报 0，
  只是 novadesk 自己从目录补的值恰好和真值一样（128000），所以没暴露。
- `temperature` 不再一律报 true，按上游的参数表来。

测试 28 → 30 个。

## 0.4.0

按订阅通道过滤模型目录。

- 新增 `byok-only` 选项（默认开）：只列 Kilo 目录里 `hasUserByokAvailable`
  为 true 的模型。385 个里只有 38 个是，其余的（gpt-6.x 的 -pro 系列、
  gpt-chat-latest、第三方厂商的模型等）请求过去只会得到
  402 Paid Model - Credits Required。选项关掉后全部列出。
- 修掉目录请求不带 token 的问题。匿名拿到的目录里根本没有
  `hasUserByokAvailable` 字段，不过滤也会漏，带上 token 才有完整信息。
  `provider.models()` 的第二个参数带账号的认证记录，用它取 token。
- 选项改为惰性读取。插件函数在 hooks 数组填完之前就执行，此刻读选项
  拿到的是 false，必须到 `models()` 里再读。
- 未登录时不过滤：那时没有订阅通道可言，滤了就什么都不剩。

## 0.3.0

对着 Kilo 自己的源码复核了 0.2.0，改掉两处错误，补上三个漏掉的 header。

修正：

- 网关地址退回 `https://ai-gateway.kilo.ai/api/v1`。0.2.0 改成的
  `api.kilo.ai/api/openrouter` 只是 token 里带自定义 URL 时的遗留路由
  （`packages/kilo-gateway/src/api/url.ts` 的 `resolveKiloOpenRouterBaseUrl`）；
  device-auth token 不带，真实客户端走的是前者。
- `x-kilocode-mode` 改用 agent 名。真实客户端发的是
  `input.agent.name.toLowerCase()`，不是固定值；现在从 novadesk 的
  `chat.headers` 钩子给的 `agent` 取。

新增：

- `X-KILOCODE-MACHINEID`：安装标识，按 `packages/kilo-telemetry/src/identity.ts`
  的做法持久化一个随机 UUID（不是硬件指纹），落在插件目录的 `.machine-id`，
  支持 `KILO_MACHINE_ID` 环境变量覆盖。
- `X-KILOCODE-PROJECTID`：按 `packages/opencode/src/kilocode/project-id.ts` 的
  优先级解析——`.kilo/config.json` → `.kilocode/config.json` →
  `git config --get remote.origin.url`，规整成最后一段、去掉 `.git`、最长 100 字符。
  工作目录取自 novadesk 的 `X-NovaDesk-Work-Dir`，解析不出就不发这个头。
- 出站前删掉全部 `X-NovaDesk-*`。host 自己会剥，但这些 header 经过插件的手转发，
  不能依赖宿主兜底。

会话 id 用 OpenCode 的算法是对的，已复核：`packages/opencode/src/session/llm/request.ts`
里 `X-KILOCODE-TASKID` 取的就是 `input.sessionID`，而 Kilo Code 是 OpenCode 的 fork，
这个 id 就是 `packages/schema/src/identifier.ts` 的形状。

测试从 16 个增加到 25 个。

## 0.2.0

请求按 Kilo CLI 的真实形态发出，上游看不出中转。

- 补齐 Kilo CLI 的客户端标识：`User-Agent: Kilo-Code/<版本>`、`HTTP-Referer`、
  `X-Title`、`X-KILOCODE-EDITORNAME`。此前 `User-Agent` 会把 novadesk 的版本号
  直接带给上游。
- 新增 `chat.headers` 钩子，按 novadesk 给的会话标识生成 OpenCode 形态的
  `ses_` id，写入 `x-kilocode-mode`、`X-KILOCODE-TASKID`、
  `x-session-affinity`、`X-Session-Id`。同一会话复用同一个 id，
  Gateway 按它做 prompt 缓存。
- 出站请求剥掉宿主给的 `x-api-key` / `x-goog-api-key` 占位凭据。
- 删除 `X-KILOCODE-ORGANIZATIONID`：它的判断条件依赖 accountId 含 "org"，
  而 accountId 存的是邮箱，该头从未发出过。
- 过期时间改读 token 自身的 `exp`。Kilo 的 device-auth token 有效期以年计，
  此前写死 365 天会让 novadesk 提前判定过期。
- 修掉 `config` 钩子里 `...previous` 覆盖 `models` 的问题。

## 0.1.0

- 初始实验性版本。
- 增加 Kilo device OAuth 登录。
- 增加 Kilo Gateway 模型目录读取。
- 增加 OAuth token 注入和基础账户状态读取。
