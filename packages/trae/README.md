# @novadesk-community/opencode-trae-auth

两个供应商，一个包：**Trae CN**（trae.cn，字节跳动的 AI IDE，供应商
id `trae-cn`）和 **Trae Global**（trae.ai，国际部署，
供应商 id `trae-global`）。各自用自己的 Trae 账户登录，与
IDE 的做法一致，并发出自己的模型请求。免费档同样可用。

二者是相互独立的服务——域名不同、客户端目录不同、模型列表几乎不重叠——
因此是两个供应商而不是一个设置项。它们共用一套实现：请求、流式传输和
工具调用的机制是同一份代码，每个区域只是 `index.mjs` 中的一张表（主机、
客户端、版本、用量页面、回退模型、错误码）。
对该机制的修复会同时覆盖两者。

| 供应商 id | 登录到 | 端点 |
|---|---|---|
| `trae-cn` | Trae CN（trae.cn） | `api.trae.cn`、`trae-api-cn.mchost.guru` |
| `trae-global` | Trae 国际版（trae.ai） | `growsg-normal.trae.ai`、`coresg-normal.trae.ai`（SG）/ `coreva-normal.trae.ai`（US） |

> **实验性（两者均是）。** CN 协议是根据两个开源中转项目
> [wangqi233/trae2api](https://github.com/wangqi233/trae2api)
> 和 [autumnsentiment/Trae2api-cn](https://github.com/autumnsentiment/Trae2api-cn)
> 推导出来的，国际版则来自同样这些项目的区域表。二者都尚未在此处用真实账户
> 运行过：Trae CN 完全没试过，Trae Global 只在一个 SG 区域的 Free 账户上试过——
> 没有 Pro，也没有美国账户。付费账户的行为（某个套餐列出哪些模型、
> 其额度显示什么）按界面结构实现，并未在真实账户上确认。如果出现问题，
> 请开 issue 并附上 novadesk 显示的错误。

## 登录

个人账户通过 **Trae CN 账户（浏览器）** 或 **Trae
Global 账户（浏览器）** 登录；企业席位有其自己的方式（见下方
企业账户）。插件会打开该区域的授权页面
（`www.trae.cn/authorization` 或 `www.trae.ai/authorization`，IDE 客户端
`ono9krqynydwx5`）。在那里登录并允许登录；随后页面会把浏览器送回
`http://127.0.0.1:<port>/authorize` 上的回调——它不接受
其他类型的回调。回调携带该账户的 Cloud-IDE-JWT、
refresh token 和账户信息。不需要粘贴任何内容回来。

一个区域的账户不能登录另一个区域：trae.cn 的账户
不是 trae.ai 的。

登录时，插件会为该账户创建设备并将其告知
授权页面：`device_id` 和 `machine_id`（Trae CN 为 64 位十六进制，Trae Global
为 32 位十六进制）。之后每个请求都发送同一个设备。中转项目观察到，
如果每次都是新设备，请求会被丢弃。自 0.2.71 起，Trae CN 的 `device_id` 是
15 位数字，即客户端设备服务注册的形态，
配 64 位十六进制 machine id；Trae Global 则保持 19 位数字和 32 位十六进制。
在 0.2.71 之前，插件生成 16 位 id 和 32 位十六进制 machine id
（0.2.16 之前为 19/32），Trae CN 的模型主机会以 4011（显示为 429）回应这些请求，
而同一账户在官方应用中却能正常工作。2026-12-11 的一次受控对照——
同一账户、同一小时、无客户端——显示新的 15/64 登录对
`llm_utils_chat` 返回 200，而新的 16/32 登录在两个主机上、
明文和加密请求下都返回 4011，因此**不需要安装 Trae 客户端**。
不过形态并非唯一决定因素：在另一个账户
（plugins#2409）上，新的 15/64 登录同样返回 4011，试过的每个设备都是如此，
而官方应用在同一分钟内有响应；在同一台机器上，一些 16/32 auth
持续可用，另一些却被拒绝（#2358）。
插件此时会说什么见“错误”一节。以旧
16/32 形态保存的 auth 保持原样，因为续期绑定于它，且
不会被登出，从而不会中断仍能工作的旧 auth。它的
聊天使用该已保存设备发起。模型主机以
4011 回应后，同一请求会再用由它生成的稳定 15 位 id 和
64 位十六进制 machine id 发起一次；一旦该设备得到回应，该账户之后的聊天便使用
该设备。如果它返回 1001，则按已保存设备的
4011 处理，之后的聊天使用已保存设备，不再以那种方式询问。
重新登录才会更换 token 所签发给的设备。
在所有设备上都被拒绝的账户保持不变（plugins#2409）。
每日签到使用 15 位 id（设备本身已是 15 位则用设备本身，否则由它生成一个；
见每日签到）。

### 企业（SaaS）账户

每个供应商都有第二种方式：**Trae CN 企业账户（浏览器）** 或
**Trae Global 企业账户（浏览器）**，自 0.2.46 起。它用相同的参数和
回调打开该区域企业控制台自己的授权页面
（`console.enterprise.trae.cn/authorization` 或
`console.enterprise.trae.ai/authorization`）。在那里，席位用其 TRAE 企业邮箱和
密码、Doubao/Feishu 标签页或公司的 SSO 登录。自 2026 年 11 月起，
trae.cn 自己的页面会把未登录的浏览器送到 Doubao/Feishu 账户
登录（accounts.doubao.com），而该入口无法到达企业席位，
因此企业账户在那里重新登录不会被识别（@yalifesign
在 X 上）。控制台的页面回调携带 `userJwt`、`userInfo`、
`refreshToken` 和 `host`（其 Api 主机），如下方所述读取；未指明
主机的回调按控制台席位处理。这些是从控制台页面代码中读出的；
**尚未用真实企业席位试过**。

自 0.2.10 起，授权页面也提供 Trae 的企业（SaaS / SSO）
登录；此前插件会要求页面隐藏它（`hide_saas_login`），所以
企业订阅只能以个人账户登录。登录为账户指明的、位于 Trae
自有域名（`trae.cn`、`trae.ai`、`mchost.guru`）上的 https 主机会被保留：
不同于消费级站点自身（`www`、`api`、`grow…`）的模型主机接管该账户的模型
请求，回调指明的 token 主机（`authHost`）接管其
续期。其他任何主机都会被忽略并使用消费级主机，与个人账户
相同，保持不变。账户的 tenant 和 login-type
字段随登录一起保存；不会发送它们。

**尚未用真实企业账户试过。** 企业登录会返回哪些主机和字段
尚不清楚；如果你的不工作，请开 issue 并附上登录页面显示的内容。

后来观察到一次企业登录把
`console.enterprise.trae.cn` 指为账户的主机，其用量从
该控制台读取（见“用量”）。tenant 和 login-type 字段仍会
保存，且从不发送。

这样的席位在该控制台上聊天，聊天会记入席位池。并非
每个租户的控制台都接受聊天：返回 4245 的会标记该
账户，此后它改在消费级网关上聊天，后者接受
同样的登录但花费登录本身的额度（#1127、#1155）。

国际部署也有企业控制台，位于
`console.enterprise.trae.ai`，同样在那里进行读取——
**未验证**，见“用量”。

### 国际区域

Trae Global 有两个部署。登录中的 `AIRegion`（或诸如 `api-us-east.trae.ai`
的美国 auth 主机）选择美国部署；其他任何值都使用 SG
部署。美国账户的模型请求发往 `coreva-normal.trae.ai`，其
用量页面发往 `api-us-east.trae.ai`；SG 账户使用
`coresg-normal.trae.ai` 和 `api-sg-central.trae.ai`。无需任何
配置：区域随已保存的登录一起携带。

## 请求

聊天补全（`@ai-sdk/openai-compatible`）会被转换为 IDE
agent 的 `POST https://trae-api-cn.mchost.guru/api/agent/v3/llm_utils_chat`：

- **请求：**
  - 消息以 `{role, content: [{type: "text", text}]}` 形式发送。
  - 模型作为 `config_name` 和 `model` 发送，并在函数列表为它指明
    `__dev` 模型时，将其作为 `model_name` 发送。
  - 所用的函数是模型列表中含有该模型的函数，且优先选第一个为它指明
    `__dev` 模型的函数（顺序为 `chat_v3`，经典 IDE；
    `solo_work_lite`，SOLO 的 Work 模式；`solo_agent`，TRAE agent；
    `solo_agent_lite`；`solo_coder`，SOLO 的 coder 名册；`builder_v3`，
    Trae IDE 的 Builder；`builder`，其默认 agent）。如果 Trae 返回
    4001、4023 或 1005，插件会依次尝试其他函数一次，并记住
    哪个可用。
  - `session_id` 是对话的 id，正如 IDE 为每个对话保留一个：
    优先使用 novadesk（或 OpenCode）给请求命名的会话，否则使用聊天的
    第一条用户消息（后续每一轮都会重复它），再加上
    发起请求所用的账户。Trae 按它来统计对话，所以
    每个请求都新建一个会话会让一个需要多步的用户发送（返回
    工具结果、重试、换另一个函数回答）各自算作一个
    独立对话——用量详情里出现多行，且都没有
    标题。同一个对话由两个账户回答（novadesk 在其中故障转移或
    轮换）时，会被命名两次、算作两个对话，这样 Trae
    就不会把某个账户的对话读成另一个账户的；代价是该对话的两半
    失去各自的单行记录。该 id 是加盐哈希，因此不包含生成它的
    文字信息；盐是本机自己的，生成一次保存在
    `~/.config/novadesk/trae-session-salt`
    （`NOVADESK_TRAE_SESSION_SALT` 可以指定另一个文件），这样 novadesk 重启插件
    （任何更新时）后，对话仍保持其 `session_id`。如果该文件无法
    读取或创建，则每次插件运行都有各自的盐，与 0.2.32 之前一样。
    `request_id` 是每个请求自己的，每次都新生成。
- **请求头：** TRAE SOLO CN 0.1.69 的（`x-ide-version`/`x-app-version`
  为 0.1.69，版本码 20260917；Trae 只向足够新的客户端提供
  某些模型）：`Authorization: Cloud-IDE-JWT …`、`X-Cloudide-Token`、
  `x-app-id`、设备请求头和 `x-uid`。只有 Trae CN
  IDE 的列表才有的模型会以该 IDE（3.4.30，20261201；见下文）的身份询问。
- **回答：** Trae 始终以它自己的 SSE 事件回答：
  - `output` 给出 `response`/`content` 和 `reasoning_content`/`reasoning`。
    位于 `message`、`delta` 或无名称事件下的文本也属于回答。
  - `token_usage`、`done` 和 `error` 标记用量、结束和失败。
    `token_usage` 所说的提示缓存读写
    （`cache_read_input_tokens`、`cache_creation_input_tokens`）会以
    这些名称继续向上传递，`reasoning_tokens` 则作为
    `completion_tokens_details.reasoning_tokens`。DeepSeek 的
    `prompt_cache_hit_tokens` 和 `cached_tokens` 也按缓存读取读取。
    完全不提缓存计数的 `token_usage` 会带上
    `novadesk_cache_unknown: true` 向上传递，让 novadesk 将缓存显示为未知，
    而不是 0% 未命中（0.2.26）。读 0 写 0 的同样如此：
    Trae 在以缓存价格计费这一轮时也会这样回答（0.2.31）。
  - 回答之后，插件读取 Trae 的商业会话用量
    （`/api/v1/commercial/get_session_usage`）。该记录属于
    对话（因为 `session_id` 如上所述），它汇总
    所有轮次的费用和缓存读取，因此某一轮只报告自己那一份：
    当前记录减去该对话上次读取的记录。还没有基线的
    轮次——该对话在此处的第一轮，或者为每个请求指定独立
    会话的调用方——当记录中只有该轮自己的提示和回复时
    按原样报告；记录中还有其他内容的则属于整个对话，
    只作为之后轮次的基线。尚未越过该基线的记录可能仍在
    写入——它已经包含之前的轮次——因此会在等待时间内再次读取；
    记录始终不动的轮次不报告任何内容，没有 `credit` 也没有 `cached_tokens`，
    而不是虚假的 0，下一轮的那份则覆盖两者。它的 `credits_by_source`
    （字符串，因为 `credits_float` 会把小额费用舍入为 0）会作为
    `usage.credit`（以及 `usage.credits`）放在响应上：novadesk 的账本读取
    单数的 `credit`，与 kiro 报告的一致（yetone/novadesk#4328），而其
    `extra_info.cache_read_token` 在 `token_usage` 未指明缓存读取时填充
    `cached_tokens`（0.2.58）。流式明确给出的缓存计数优先；
    被拒绝或失败的查询不改变回答。主机为设置了 `TRAE_USAGE_API_HOST`
    时的该值，否则为该区域自己的主机——并且 Trae CN 是唯一
    有此主机的区域：Trae Global 的商业主机未知
    （`api5-normal.trae.ai` 无法解析），因此其轮次完全不读结算，
    而不是去询问一个从不回应的高主机。读取有自己的超时（2 秒），
    回答结束时只在允许的等待时间内等待它：
    流式 400 毫秒，其结束不能被结算缓慢的记录拖延；
    响应体 2.5 秒，不会提前关闭任何内容。通过自身端点询问的企业模型（0.2.53）是
    租户自己的服务，Trae 不为其记账：它的用量来自该
    端点自身，不读取结算。
    同一对话的两个并发请求（在正文旁请求的标题、子代理）都从同一最后一次
    读取开始读记录，因此较早轮次的那份可能被两者都计入；
    Trae 自己的总数仍然正确，读取也不串行化，因为否则某一轮会
    等待在另一轮的读取后面。
    `done` 的 `finish_reason` 为 `length`/`max_tokens` 时映射为 OpenAI 的 `length`。
  - 队列事件会被忽略。
  - 写入文本中的 `{"reasoning_content": …}` 对象属于推理内容，
    而 Trae 重复发送的推理内容只发送一次。

  插件把这些转换为 OpenAI 流或单个响应体。失败的回复
  （`error` 事件，或 Trae 的流中断）以错误和 `[DONE]` 结束，
  不带 finish。
- **工具：**
  - 工具以原生形式放在 `tools` 中，`parameters` 为 JSON 字符串。
    过去的调用按 Trae 当时的形式还原：一条携带它的 assistant
    `tool_calls` 消息（每个调用为
    `{id, type: "function", function_call: {name, arguments}}`）以及紧随其后
    回答它的一条 `tool` 消息。Trae 会对这样的历史返回原生调用；
    如果反而要求它以文本形式给出调用——用系统提示
    描述一个 `<tool_call>` 块，把更早的调用写成一个块——
    模型会以块的形式写出，而流中被截断的块会变成
    错误（plugins#38）。Trae 不接受连续两条相同角色的消息，
    所以 assistant 轮次的文本会折叠进其后的调用轮次，
    连续的调用轮次会合并为一个 `tool_calls` 列表。
  - 对于 Kimi（Moonshot）模型，工具 schema 会先改写为
    Moonshot 的 "moonshot flavored json schema"，因为 Trae 拒绝它们时
    4027 "tool call failed" 会引用它：没有 `type` 的 `enum` 或 `const`
    会被补上其值对应的类型，与 `type` 并存的 `$ref` 以及与
    `anyOf` 并存的 `type` 按 Kimi 接受的形式书写（与 kimi-work 的规则相同）。
    请求自身的工具不会被改动，Kimi 原样接受的 schema 保持
    逐字节不变。其他模型的工具按原样发送。
  - 没有名称的调用会被丢弃，回答它的 `tool` 结果也一并丢弃：
    Trae 要求名称，而空的 `tool_calls` 列表配上一个未指名
    任何调用的结果不是它能接受的轮次。
  - 没有文本的结果以 `(no output)` 发送（只有图片时为 `(the result's image
    follows)`）：当结果的文本为空时，Trae 会以 4027 拒绝整个请求，
    把调用轮次视为未回答（在 Trae CN 上实测，#251）。回答历史中
    没有发送的调用的结果，会以文本形式放入 `user` 轮次返回。
  - 不对 Trae 指明任何工具的请求（未发送，或 `tool_choice:
    "none"`，例如摘要）会像以前一样把过去的调用和结果作为文本
    发送：原生轮次的每次实际运行都携带工具。
  - GLM 还会写它自己的模板，`<tool_call>name<arg_key>k</arg_key>
    <arg_value>v</arg_value></tool_call>`（字符串按原样保留，其他
    类型按 JSON 读取），有时还会把整个调用写进原生调用的
    名称中；两者都被读作调用。名称中含有 GLM 标签包装且服务在调用中途停止的情况——
    `{"name":"bash",
    "arguments":{"command</arg_key><arg_value>ls</arg_value>`——也会被读取：
    标签是服务自身的交接，因此它们之间的内容是
    模型的文本（未转义的引号按字面引号读取，值内的
    逗号保留，字段的结束标签在值之前结束该值），而
    原生调用确实携带的字段会与名称文本填充的字段并存。
    名称所指的工具请求中不存在，或无法从中读取任何字段的，会按原样继续，
    与任何其他未知工具一样。
  - 模型写错的块也会被读取：所有引号都被转义
    （`{\"name\":…}`）、字符串中的引号或反斜杠未转义、
    把名称写成属性的开头（`<tool_call name="bash">` 配
    `<parameter name="k">v</parameter>`），或者流结束时没有 `</tool_call>`
    但 JSON 完整。仍然无法读取或被截断的块绝不会作为回答发送出去：
    回复以错误结束（无流时为 502），以便网关重试
    （plugins#38）。反引号或代码围栏中的 `<tool_call>` 是文本。
  - Kimi 和 MiMo 有时会用它们训练时的标签写出调用：
    Qwen 的 `<function=name><parameter=k>v</parameter></function>`（裸形式或
    位于 `<tool_call>` 内），或 Anthropic 的 `<function_calls>` 包裹一个或
    多个 `<invoke name="…"><parameter name="k">v</parameter></invoke>`。
    每一种都被读作调用，参数值除非工具 schema 指定为 string 否则按 JSON 读取，
    被截断的同样按上述规则报错。这些
    标签只对请求声明过的工具读取；对其他任何工具，或在
    反引号、代码围栏中，它们保持为文本。
  - 任一来源的调用都会变成 OpenAI `tool_calls`。名称与
    请求的工具仅大小写或标点不同（`Read`）时，按请求中的名称（`read`）
    继续；其他情况按原样继续，以便 agent 可以说
    该工具不存在。
  - Trae 要求回答调用的消息紧跟该调用：并行调用的
    结果以连续的 `tool` 消息发出，中间不能有任何内容，
    否则靠后的调用会丢失其回答（11148）。
  - 图片：Trae 的列表把每个模型标记为 `multimodal` true 或 false
    （Doubao-Seed 模型、Kimi K3 和 K2.6、Qwen 3.7 Plus 和 MiniMax M3 接受
    图片；GLM-5 和 DeepSeek V4 不接受）。标记为 true 的模型会被列为
    接受图片，发给它的图片会作为 OpenAI `image_url` 分片伴随文本
    放入消息内容，正如 TRAE 自己的 agent 发送图片那样（plugins#161）。
    标记为 false 的模型会在其位置收到
    "[an image, which this model can't see]"。尚未读取列表的模型会发送图片，
    除非回退列表表明它不接受任何图片。
    工具结果的图片会放在整串结果之后的 `user` 消息中，
    而不是 `tool` 轮次中：在实际端点上实测，`tool` 轮次中的
    `image_url` 分片能到达 Kimi K2.6，但到不了
    Doubao-Seed（它对一张红色图片回答 "Blue"/"Black"），而
    user 轮次的放置两者都能读到。同一轮次的结果保持
    连续——中间不能插入任何内容（11148）——因此图片
    要等到最后一个结果之后。

模型列表来自账户自身，从
`/api/ide/v1/batch_get_detail_param` 获取：一次询问所有函数的列表，正如
TRAE SOLO CN 的做法（批量请求未返回任何内容或只返回空列表时，改用
`/api/ide/v1/get_detail_param`，一次一个函数）。自 2026-12-03
起，Trae Global 的 `get_detail_param` 对每个函数都返回空列表，
所以一次读取中两者都没有给出模型，应视为读取失败，而不是
账户没有模型（0.2.64，plugins#1928）：保留上次成功返回的列表，
并告知 novadesk 当前未读取到列表，以便它保留自己的列表。
这些列表会合并：SOLO 和
TRAE agent 列出 `chat_v3` 没有的模型（deepseek-v4.1-flash 属于 TRAE
agent，`solo_agent`），而 SOLO 的 coder 名册列出其他聊天
函数都没有的模型（`glm-5v-turbo`、`kimi-k2.5`、`minimax-m2.7`、
`qwen-3.6-plus`，各自通过 `solo_coder` 回答）。Trae IDE 自己的列表也会被询问
（0.2.63）：`builder_v3`，即其模型选择器在 SOLO 之外
显示的列表，以及 `builder`，其默认 agent 的列表，正如 Trae CN 3.4.24
在 `chat_v3` 和 `solo_agent` 旁询问它们那样。此前，仅在 IDE 那里
提供的模型（其选择器里的免费模型、Discord 报告中的 Kuka）不会被
列出。它们最后询问，因此 SOLO 也列出的模型保留其
函数。Trae CN 还会只向 3.4.x IDE 列出某些模型（0.2.67，
plugins#2241：`Kuka-T`、`deepseek-v4.1-flash-350K` 到 `-500K`、
`glm-5.3_advisor`、`search_agent_dpsk_v4.1_flash`，全都在 `solo_agent` 中），
因此个人 Trae CN 账户的批量请求会立刻以 IDE 3.4.30 的身份再问一次
（只有四个版本头不同）。只由那次回答给出的模型会被添加，
并且也以该 IDE 身份询问，因为 Trae 对它们像对 SOLO 一样回答 4001；
SOLO 列出的每个模型保留 SOLO 的条目和身份。
那次询问失败只会损失它的模型。回退列表未指明、且在线表读取前
被询问的模型，会先读取列表。被排除的是
IDE 的辅助功能（`usage` 不为 `chat_completion`：summary、fast_apply……）、
关闭的配置以及自定义模型槽位。企业自己的内置模型
（`config_source` 2，Trae CN 选择器中的 "Enterprise-builtin"）自 0.2.41 起
会被列出（#1258），除非管理员关闭了其中一个（`status` false）；
个人自定义模型（`config_source` 3）不会，因为其密钥只在
用户的 IDE 中。与企业模型的聊天会在请求体顶层携带 `config_source`
2、`is_custom_model` true，以及其 `model_detail_list` 条目的
`model_name` 和 `provider`（优先 `__dev` 条目，否则第一个），
正如 Trae CN 3.4.20 自己的 `llm_utils_chat` 请求所做的（0.2.43；0.2.41
把它们放在 `user_message_context.model_info` 下，企业席位在每个函数上都收到
4001 "the param is invalid"；0.2.42 从配置中读取 `provider`，而 Trae 的列表
未携带它，未发送 `model_name`，收到
4023 "something went wrong"）——**尚未用真实企业席位验证**。
如果企业模型的 `config_name` 也是 Trae 预设的（Trae CN 把
`kimi-k3.1-pro` 同时列为两者，租户的那个在 `aliyuncs` 上），它会列为
`<provider>//<config_name>`，与控制台书写一致
（`aliyuncs//kimi-k3.1-pro`），但仍以其裸 `config_name` 加 `config_source` 2
询问；预设保留裸 id。0.2.59 之前两者都使用裸 id，预设的条目胜出，
导致企业模型无法询问（#1605）。没有预设与之同名的企业模型
保留 `config_name` 作为其 id，也响应 `<provider>//<config_name>`。
被拒绝聊天的错误会指明模型、尝试过的函数和主机，在账户列表中没有该模型时
说明这一点，并指出预设的企业孪生模型。

在 Trae CN 上，账户只会列出其套餐拥有的模型（0.2.61）。
Trae 的列表向每个账户列出所有模型，每个条目的
`display_contact_config` 指明可以使用它的套餐
（`access.data.identity_list`：Free 0、Pro 1、Pro+ 2、Ultra 3、Trial 4、
Lite 5、Express 100），Trae 的 IDE 会把其余项变灰；如果仍然询问，
Trae 会回答 1005 并带 `extra` `{"plan":N}`（Lite 账户询问
Kimi-K3.1-Pro，plan 5）。账户套餐按 trae.cn 自身站点的读取方式，从
积分页面的包（`ide_user_ent_usage`）读取：取每个未隐藏且
`product_type` 属于套餐（Express 100、Ultra 6、Pro+ 4、Pro 1、Lite 8、Free 0）
的包，最高的优先，然后取开始时间最新的；没有任何包时为 Free，
而额外购买的包（2、3、5、7、9）不计入。若模型的
身份列表不含该套餐，则从该账户的列表中排除，其 Max 一并排除。
无法读取页面，或条目不指明任何身份时，不排除任何内容；
不读取企业席位的套餐，且企业模型永远不会被排除。如果 Trae 仍以套餐为由
拒绝某个模型，则从该账户列表中排除它 6 小时，或直到读取到其套餐
另有变化（#1501 的 glm-5.4）。Trae Global 的计费是另一个页面、
套餐也是另一张表，因此其列表照旧完整提供。
**尚未在每个套餐的真实账户上试过。**

上下文是模型列表中 `context_window_tokens.max`；对于在基础条目上
实测能服务超过其 `dev` 预算提示的模型
（yetone/novadesk#5809 及其后续中的测量，全部在 Trae CN 上；这些模型列在 `WIDENED` 中，
Trae Global 的保留 `dev`），否则为 `dev`；`dev` 是 Trae 自己的 agent 询问时
使用的预算，对具备该证据的模型，超过它的请求会被服务而不是被拒绝。
输出为 `__dev` 模型的 `max_tokens`（自 0.2.44 起为企业模型自身详情的值）。
该 `max_tokens` 会随每次聊天发送：agent 的限制被约束在它之内，
且当 agent 未指定时也会发送，正如 Trae 自己的客户端随每个模型发送模型的
`max_tokens`：不指定时询问，
企业席位的回复恰好停在 2000 个输出 token（0.2.43）。
在 0.2.44 中即使请求 `max_tokens` 4096 仍然如此，所以自 0.2.45 起，
企业模型的限制还会放入 `enterprise_custom_hyper_params`
（`max_tokens`、详情中的 `prompt_max_tokens`、`multimodal`），这正是 Trae
CN 3.4.22 自己 agent 任务放置它的位置——从二进制文件中读出，**尚未用真实
企业席位验证**。如果 Trae 在耗尽允许的全部 token 后以 "stop"（或无原因）
结束回复——即发送的 `max_tokens`，或企业模型的 2000——则以
`finish_reason: "length"` 结束，让 agent 知道它被截断了。Trae 的
`completion_tokens` 统计推理内容，而 `max_tokens` 并不限制推理，所以自 0.2.54 起，
只有当计数恰好等于该限制，或除去其推理后的内容达到了限制时，
回复才被视为在 `max_tokens` 处被截断（plugins#1503：GLM-5.3 对
`max_tokens` 16 的整个 "OK"，共 55 个 token 其中 52 个是推理，曾以 `length` 发出）。
自 0.2.48 起，被截断的回复中若有工具调用被切（其
参数不是完整 JSON），则不会作为调用发送：回复以
`length` 结束并带上调用前的文本（plugins#1366，在 2000 处切开的调用曾
作为 `tool_calls` 发出，agent 就停在那里）。截断回复中的完整调用
仍作为调用发出；流式会保留参数不完整的调用直到结束。
Trae CN 3.4.22 自己的 llm_utils_chat 请求不携带任何解除 2000 限制的字段，
所以自 0.2.49 起，企业模型的回复若被 Trae 恰好在 2000 处截断、写了文本且
没有完整调用，则会接着询问：再次发送同样的请求、会话和函数，
把当前文本作为 assistant 轮次，随后附上简短的继续指令让它从停止处继续，
以 agent 剩余的限制作为 `max_tokens`。这些回答合并为一个回复发出，
无论是响应体还是流，用量相加，结尾取最后一个回答的。
被截断的调用被排除，由下一个回答写出。问询会在得到完整调用、
达到 agent 的限制、经过 16 个回答，或下一次询问失败（回复随即以 `length`
截断结束）时停止。只有推理内容的截断回复，或前面什么都没写的调用，
不会接着询问。自 0.2.50 起，如果后续回答被 Trae 截断在模型的
推理或调用中、没有自己的文本，也会接着询问，基于更早回答写出的文本
（被要求继续的推理模型会先再次推理，其第 2 轮在 2000 处截断时是
7683 字符的推理），连续此类回答最多 3 个。当下一次询问在等待时，
流在 2 秒无内容发送后会收到一条 SSE 注释（`: keepalive`），
以免 agent 把暂停当成流已死亡；使用
`NOVADESK_TRAE_DEBUG=1` 时，每次后续询问的行会说明其 `round=` 和
`wait_ms=`。**尚未用真实企业席位验证**，
也未验证模型从停止处继续的流畅程度。

自 0.2.53 起，企业自定义模型的详情若带有可用的
`custom_config`（provider `custom_openai_compatible`、`status` true、
`auth_type` 0、有 `ak`，且 `base_url` 以 `/chat/completions` 结尾），则完全不
通过 `llm_utils_chat` 询问：其聊天直接发往该
`base_url`，正如 Trae CN 3.4.22 自己的客户端发送的那样（plugins#1366，
报告者的抓包：在同一模型上 8274 和 12182 个输出 token 且 `stop`，
而 `llm_utils_chat` 会在 2000 处截断）。该请求携带
`Authorization: Bearer <ak>`、`X-Model-Provider`、`User-Agent: hertz`，
详情的 `model_name` 作为 `model`，agent 的 `max_tokens` 被约束在
详情值内（未指定时用详情值），消息和工具按 agent 发送的原样，
并始终是带用量的流；工具调用以 OpenAI 形式返回。
如果端点无法到达、返回错误状态、不是流或不是补全，或在写入任何内容前失败，
则请求照旧通过 `llm_utils_chat`；那里的 401 或 403
会让该模型保持在 `llm_utils_chat` 上，直到其列表给出另一个 `ak`。
任何其他 `auth_type`，或缺少某个字段，也使用 `llm_utils_chat`。
**尚未在真实企业席位上试过。** 带有 `__max` 模型且
`context_window_tokens.max` 更大的模型，会再次列为它的 Max，
`<id>-max`（"… (Max)"），使用该窗口和 `__max` 模型的
`max_tokens`；两者可能来自不同函数的列表（chat_v3
可以命名 `__max` 模型，而 SOLO 列表提供窗口）。它通过指明 `__max` 模型的函数
询问它，设置 `max_tokens`，并把 `user_message_context.model_info.prompt_max_tokens`
设为窗口减去它，与 Max 模式的做法一致。各列表不必在模型的*名称*上一致：
chat_v3 把 deepseek-v4.1-flash 叫做 "DeepSeek-V4-Flash 正式版"（它曾叫
DeepSeek-V4-Flash-Official），而 SOLO 列表叫它
"DeepSeek-V4.1-Flash"（yetone/novadesk#681）。Trae 的用量页面按
提供服务时所用列表的名称记账，因此插件采用模型大多数列表
给出的名称——也就是 Trae 自己客户端被服务时使用的名称——并通过携带该名称的
列表询问该模型及其 Max。Trae 在 2026-10-09 重命名了其官方条目，
留下的各列表大多一致的名称成了区分错误命名条目的唯一依据。

推理：模型会推理，账户列表的每个条目说明它接受哪些级别——
其 `reasoning_effort_config`，包含选项（`light`、`high`、`extra_high`）
和默认值。请求接受与 `reasoning_effort` 相同的名称，因此
agent 选择的级别会按 Trae 的拼写发送：插件为每个模型提供其自身的级别作为
`variants`（`light`/`high`/`extra_high` 对应 `low`/`high`/`xhigh`；
条目指明 `medium` 和 `max` 时保留其名称）。最高级别为 `extra_high`
且未指明 `max` 的模型——TRAE CN 的 DeepSeek-V4.1-Flash、
GLM-5.3 和 Kimi-K3，在 Trae 应用中为轻/高/极高——也会提供 `max`，发送为
`extra_high`（与 `xhigh` 一样）：极高就是该模型的最大值，因此在 novadesk
的 routing group 中，它能与有 max 的成员一起把范围设到 max，而设为 max 的组会向它发送
`extra_high`。条目明确写出 Trae 自己的 `max` 时会保留它，
`extra_high` 作为 `xhigh`。插件对模型未指明的级别，
或对条目未指明任何级别的模型，不发送任何内容——
Trae 随后按其自身默认值服务它。条目指明的级别若此映射
无法拼写，则不提供任何级别，而不是发送一个 Trae 会拒绝的级别。
为列表尚未指名的模型请求级别时会读取列表，
且该读取结果会记住五分钟，无论是否产生条目：失败或未指明该模型的列表
只会花费一次读取，而不是每个请求一次。
（Trae 的列表端点较慢时，一次读取最多花费两个 20 秒超时，而聊天本身无需列表
即可回答。）进行中的读取会被共享而不是跳过：一起到达的请求——
对话第一轮旁的标题请求、子代理——共用同一次读取，都看到它指明的结果，
因此这样询问的 Max 仍以其基础模型的名称发送，而不是 agent 自己的
`-max` id。宿主的目录刷新也共用同一次读取，因此刷新和请求不会询问两次。
请求的读取会吞掉过期（聊天仍可回答）；目录的刷新会抛出它，
因此已失效的账户仍会被标记——即使刷新只是搭上请求发起的读取，
这也是失效信息随读取记录传递而不是从中抛出的原因。宿主的刷新是严格的，
因此它会重新读取，而不是提供缓存的失效：重新登录会被重新询问，
而不是再次被告知账户已失效。

为模型保留的条目就是请求所经由的条目，也就是请求被约束于其级别的条目，
因此各列表在模型级别上的分歧很重要：例如 `computer_use_subagent` 在
`solo_agent` 和 `solo_agent_lite` 中指明为 `light`/`high`，在 `solo_work_lite` 中
则未指明任何级别。选择条目的三个信号——其 `__dev`
模型、不携带另一个模型的名称、携带各列表一致的名称——先做决定；
三项都并列的条目中，保留指明了级别的条目，这样 Trae 以级别服务的模型
就不会被未指明级别的兄弟条目剥夺级别。

它列出的每个模型还会在其 `capabilities` 中声明它会推理
（`reasoning: true`，以及 `toolcall`、`temperature`、`attachment` 和
输入输出模态），回退列表自身的能力在其有条目处保留：novadesk
对插件列出的模型只读取 `capabilities.reasoning`，
没有它的模型会显示为不推理（0.2.4）。

当没有任何列表可读时，插件使用该区域自己的回退列表。已知 Trae CN 的
`chat_v3` 服务 GLM-5.2、GLM-5、Kimi K2.6、Qwen 3.7 Plus、
DeepSeek V4 Pro 和 DeepSeek V4 Flash；Trae Global 的服务 GPT-5.4、
Gemini 3 Flash、Kimi K2.5、MiniMax M2 和 DeepSeek V3.2。在线列表会替换其中任一个。

### 当询问未变成回答时

未变成回答的询问会再次询问，最多三次
（0.2.74）。这包括 fetch 在到达 Trae 之前抛出异常（无路由、
连接重置、socket 在其下方关闭）、Trae 自己的边缘返回
502/503/504，或回答的流在头部等待期间一直沉默，
尚未写出第一个事件。三者都不是关于账户或模型的明确表态；
三者都会在 Trae 一侧来去。询问之间的等待
为 400 毫秒和 1200 毫秒，带少量抖动，以免遇到同一次失败的两个 agent
在同一毫秒同时回来；agent 取消轮次会提前中止等待。

重试的询问是同一请求——相同 `session_id`、相同工具、相同
图片——因此 Trae 把这些尝试读作一个对话。这就是为什么再次询问
而不是从头开始：每次尝试都新建 `session_id` 正是 Trae 用量详情中
多出来的行，也是其速率限制针对该账户计数的原因。429 绝不重试：
那是账户自身的速率限制，而反复撞击它正是造成那一串 4011 的原因，
插件会把它报告为长期拒绝而不是短期拒绝。

流已经写出第一个事件的询问绝不重试。从那时起
agent 正在读取一个回答，第二份副本就相当于回答两次——也让 Trae
对一轮计费两次——而半个回复后接一个完整回复比中断更糟。
该时间点后的中断会像失败的回复一样，以错误和
`[DONE]` 结束流。

两个等待限制一个保持打开但内容为空的响应体，否则就是永不结束的
轮次：`NOVADESK_TRAE_STREAM_HEAD_MS`（300000）用于
回答开始，`NOVADESK_TRAE_STREAM_IDLE_MS`（120000）用于开始后事件之间的间隔。
回答开始的等待是两个该长度的等待，一个接一个：
先是响应头（针对请求本身，因为对响应体的读取看不到永远不会到来的响应头；
截断回复的下一次询问也受此约束），然后是第一个事件。响应头等待在响应头
到达的那一刻结束——其中较早的 `token_usage` 之后，回答仍以同样的长度再次等待，
因此已经开始写入的响应体不会被用于从未到达的响应头的计时器切断。
只有什么都还没读到就耗尽的等待才会重试：事件之后耗尽的等待——
例如单独的 `token_usage`，第一次读取已越过它——会以 "the answer
stopped" 结束该轮；回答开始后的中断则照旧结束。
耗尽的等待会释放连接。设为 0 会关闭任一等待，回答随后照旧
读到其自身结束。`NOVADESK_TRAE_ASK_TRIES`（3）限制询问次数；
1 表示关闭重试。使用 `NOVADESK_TRAE_DEBUG=1` 时，每次重试询问的行
会说明前一次的结果。

## 续期

Trae CN（自 0.2.3 起）按客户端的方式续期 JWT，并绑定
账户的设备：

- **位置：** `POST api.trae.cn/trae/api/v3/oauth/ExchangeToken`，携带
  refresh token、设备（`DeviceInfo`：其 id、machine id 和公钥）
  以及一个 `DeviceProof`。
- **设备密钥：** 每个账户在登录时（或在 0.2.3 之前登录的账户首次续期时）
  生成的一对 ECDSA P-256 密钥，随登录一起保存。
- **证明：** 对
  `POST\n/trae/api/v3/oauth/ExchangeToken\n{ClientID}\n{RefreshToken}\n{Timestamp}\n{Nonce}`
  的 ECDSA-SHA256 签名（base64）。
- **以谁的身份：** 先是 TRAE SOLO CN（`en1oxy7wnw8j9n`、`SOLO_PC`），然后是
  Trae CN 的 IDE（`ono9krqynydwx5`、`IDE_PC`）。
- **refresh token：** 保留；此续期不消耗它。

登录页面给出的 token 会立即以这种方式续期。当 Trae
拒绝设备绑定的续期时，插件按 0.2.3 之前的方式续期。

Trae Global 以及作为回退的 Trae CN，在该区域的 auth 主机的
`/cloudide/api/v3/trae/oauth/ExchangeToken` 续期（`api.trae.cn`、
`growsg-normal.trae.ai`）。在那里 Trae 每次都会签发新的 refresh token
并消耗旧的，因此同一时间只运行一次续期。

novadesk 在 JWT 结束前十分钟通过 `auth.refresh` 续期（`refreshLead`）。
每个请求也会为 OpenCode 在结束前两分钟检查它。

**refresh token 自身的结束时间（0.2.68）。** 恰好在 JWT 的
14 天期限处失效，既可能是 refresh token 更早结束，也同样可能是另一个客户端的
续期结束了该 refresh token——后者只有在 novadesk 第一次在 JWT 结束时续期
才显现。因此现在从回调（`refreshExpireAt`）和续期的回答
（`RefreshExpireAt`）读取登录的 refresh token 结束时间，随登录保存
（`refreshExpiresAt`）；如果它先到期，即使访问 token 仍有数天，
请求也会在此之前续期。提前量是一天（`REFRESH_LEAD_MS`），
但绝不超过上次续期给出的寿命的一半，因此寿命不到一天的
refresh token 会在其中点续期，而不是每个请求都续期。该提前量也随登录保存
（`refreshLead`），这样第二个 novadesk 进程或重启会在同一时间点续期，
而不是在第一次请求时再多续一次。
续期会给出新的一对，因此其结束时间前移，不会立刻再次续期。
设备绑定的续期（Trae CN 自身的）保留 refresh token，因此其结束时间
无法前移：一旦已因该结束时间续期过，该 token 就不再因同一个
结束时间到期（`refreshEndSettled`，像 `refreshLead` 一样随登录保存），
否则每个请求都会续期直到它过去。新 token，或更晚的结束时间，会
清除它——包括通过 novadesk 自身的续期，因为 `auth.refresh` 总是发送该标志。
回答的结束时间不在未来时按未知（`0`）读取，与缺失相同，
这样过去的时间不会导致每个请求都续期。仅因
refresh token 结束时间而到期、在 JWT 仍有寿命时被拒绝的续期，
会用该 JWT 服务请求，不再浪费被拒绝的 token：
登录提示留给 JWT 自身的结束时间，与以前一样。该功能发布后，
报告者保存的 `refreshExpiresAt` 与 JWT 的 `exp` 对照即可
确定是哪一种情况（plugins#2247）。

以下情况下账户会被标记为需要重新登录：

- refresh token 被拒绝；
- 请求返回 401，或返回表示登录失效的错误码：
  两个区域为 1001，Trae Global 还有 20101。

当 Trae 续期 token 时，会让其他客户端退出该账户。因此
IDE 可能在 novadesk 续期后要求你重新登录。

## 错误

| Trae 的回答 | agent 收到的内容 |
| --- | --- |
| 401 / 错误码 1001（两者）、20101（Global） | 401，并将账户标记为需要重新登录 |
| 错误码 4008 / 1005 / 4011（配额、套餐、速率限制；两者） | 429 |
| Trae CN 的 4011，账户的每个请求连续 30 分钟且中间无回答，或 30 分钟后首个请求且期间未询问（0.2.72） | 429，说明持续时间、这不是短期速率限制，以及其他人发现的情况（应用可用，重新登录无济于事；plugins#2409），带 `Retry-After: 1800`；在此之前是 Trae 的原话和 `(code 4011)` |
| 任何函数返回指明套餐的错误码 1005（`extra` `{"plan":2}`） | 403 "the model … is not available to this account's plan"，指明账户的套餐、模型所属的套餐、该套餐拥有的至多六个模型、错误码、模型和尝试过的函数；该模型从该账户的列表中排除 |
| 其他任何情况 | Trae 的消息和错误码，以 502 或 Trae 自身的状态返回 |

### 查看实际发送的内容

在环境中设置 `NOVADESK_TRAE_DEBUG=1` 启动 novadesk，每次聊天
请求会向 novadesk 的日志写入两到三行（`app.log`，以及
novadesk 以 `novadesk serve` 运行时的终端或 `docker logs`）：

- `trae debug: request <id> POST <url> <body>`：插件发给
  Trae 的 `llm_utils_chat` 的请求体，包括 `max_tokens` 和
  `enterprise_custom_hyper_params`。每条消息只写其角色和长度，每个工具只写其
  名称；携带登录信息的请求头从不写入。
- `trae debug: request <id> answered <status> <content-type>`。
- `trae debug: reply <id> trae_finish=… usage=… calls=… finish_sent=…`：
  Trae 给出的 finish（`""` 表示 Trae 的 "stop" 或无），其用量，
  Trae 给出的调用，当有 N 个调用被截断且未发送时的 `cut_calls=N`，
  以及发送给 agent 的 finish。

通过自身端点询问的企业模型（0.2.53）会写入
`trae debug: request <id> POST <base_url> direct ak_chars=<n> <body>`：
只写 `ak` 的长度，绝不写 `ak`。其他任何请求都发往
Trae，其云端再询问企业模型的网关，所以该请求体不在 novadesk 的
日志中。

## 用量

novadesk 的用量卡片显示账户的套餐和额度，来自
该区域计费所用的页面：

**Trae CN** —— 积分页面：

- **来源：** `api.trae.cn/trae/api/v2/pay/ide_user_ent_usage`。
- **汇总内容：** 每个权益包的 `credits_limit`（-1 表示
  无限）以及该包已使用的量。
- **显示内容：** 一个 Credits 窗口：已使用积分占各包
  总量的份额，novadesk 会像
  WorkBuddy 那样显示已用或剩余。
- **免费积分（自 0.2.70 起）：** 当有剩余积分的有效包是
  免费获得时，窗口显示 `free`：Trae 未对其收费
  （`charge_amount` 0，如每月 每月登录赠送 的包和每次 签到奖励
  奖励），且它不是任何付费套餐自己的包。优先消耗免费额度的
  novadesk 组，无论账户套餐如何，都会优先消耗该账户。

**Trae CN，企业（SaaS）账户** —— Trae 的企业控制台，
以人民币而非消费级页面统计的积分计费。控制台的回调以裸形式指明其主机
（`console.enterprise.trae.cn`）；自 0.2.54 起按 https 读取，
未指明可用主机的企业登录保留其控制台。此前保存为无主机的席位
（其 token 的 scope 为 `saas`，位于顶层，或自 0.2.55 起位于 `data` 下）
按控制台席位读取，无需重新登录（plugins#1516）：

- **来源：** 额度用 `console.enterprise.trae.cn/trae/gtm/tob/api/v1/config/get_personal_quota`，
  花费用 `…/get_user_model_usage`，两者都是 POST
  空请求体；周期用 `…/get_personal_core_data` 的 `ResetTime`；
  第二行则用上面的消费级积分页面。
- **汇总内容：** 以人民币计的席位池（`seat_pool_currency_quota`；
  控制台的按量付费哨兵值表示无限制），以及各模型自身的
  `total_cost_currency` 求和——控制台不提供自己的总计。控制台
  对空请求体返回当前周期的花费，即席位池重置的依据；真实账户的求和与其
  用量页面一致。只计入账户自己的席位：管理员的回答会携带租户中的
  每个席位。
- **显示内容：** 一个席位用量窗口，`¥used / ¥total` 及份额，
  在控制台指明周期结束时重置，接着是消费级页面额度的
  Credits 窗口，标记为 `aside`。花费页面失败时，该行显示
  `? / ¥total`，而不是看起来像没有花费。
- **哪些账户：** 登录把 `console.enterprise.trae.cn` 指为
  账户主机。个人账户，以及用量页面无任何回答的账户，照旧读取。
- **为何两者兼有：** 消费级页面也会回应企业账户，
  给出一个积分额度，而实际调用实测并未动用它——两次
  通过 novadesk 的调用使控制台的花费各增加 ￥0.0002，积分保持在 4700 中的 4.4。
  请求花费的是席位池，所以积分行是 `aside`：novadesk 显示它但不据此
  路由。尚不清楚积分是否是席位池耗尽后的后备——没有
  账户耗尽其席位池来验证。积分页面或周期获取失败时，
  席位池仍然显示。

**Trae Global** —— 美元计费的权益：

- **来源：** `POST api-sg-central.trae.ai/trae/api/v1/pay/user_current_entitlement_list`
  （美国账户询问 `api-us-east.trae.ai`）。
- **汇总内容：** 包的美元额度
  （`basic_usage_limit` 加 `bonus_usage_limit`）以及各自已用
  （`basic_usage_amount`、`bonus_usage_amount`）。
- **显示内容：** 一个 Dollar Usage 窗口，已用美元占
  额度的比例，在包结束时重置。

**Trae Global，企业（SaaS）账户** —— 国际部署自己的
企业控制台，以美元计费：

- **来源：** 额度用 `console.enterprise.trae.ai/trae/gtm/tob/api/v1/config/get_personal_quota`，
  花费用 `…/get_user_model_usage`，周期用
  `…/get_personal_core_data`，都是 POST 空请求体——
  与 Trae CN 控制台的三个页面相同。
- **汇总内容：** 席位池（`seat_pool_currency_quota`；控制台的
  按量付费哨兵值表示无限制）以及各模型自身的
  `total_cost_currency` 求和。
- **显示内容：** 一个席位用量窗口，`$used / $total` 及份额，
  在控制台指明周期结束时重置。国际区域
  没有消费级积分页面，因此没有第二行。
- **哪些账户：** 登录把 `console.enterprise.trae.ai` 指为
  账户主机。其他任何账户照旧读取。

**未验证。** 没有可用的国际企业账户来试，
且 `console.enterprise.trae.ai` 对另一个区域的 token 回答
请先登录——与它对完全无 token 的回答相同，因此也无法知道
它是拒绝该 token 还是需要自己的控制台会话。路径和字段
是国际控制台自身构建中读出的，其中与 Trae CN 控制台一样命名了
`seat_pool_currency_quota`、模型的 `total_cost_currency`
和 `ResetTime`；此类账户的控制台是否会有回答则未知。上面的
Trae CN 路径是真实账户上运行过的。

由于这一点未知，该控制台不允许标记登录：
它的 401 报告为读取错误，账户保持登录状态，
而 Trae CN 的控制台——实测接受 IDE 自己的 token——则会标记。
若某个需要自身会话的控制台否则会把每个国际企业账户标记为过期，
且重新登录也无法清除。

携带错误码的 200 会显示为 Trae 自己的消息，而不是
空回答。

## 每日签到

Trae CN 会为每日签到（每日签到）发放积分；Trae Global 没有
这样的页面，所以仅限 CN。novadesk 可以为每个账户每天点击一次
（在设置中，或用量卡片上的开关），
通过 `auth.checkin`：领取后状态显示今天的已签到则为 `claimed`；
此前已显示则为 `done`；页面被禁用则为 `inactive`；领取回答 9095
（此设备今天已签到）或 9074（Trae 未为此账户的设备接受）
或在回读仍显示今天未签到时回答 code 0 则为 `ineligible`；
登录被拒绝或任何未得到结果的回答则为 `failed`，
会在当天稍后重试。`ineligible` 是当天的答案：
novadesk 直到明天都不再询问该账户，只读取其
状态。
它通过此插件的 fetch 询问 Trae CN 自己的页面，
以该账户的身份发送，如同 Trae CN 的 IDE
（3.3.104）发送：其 Cloud-IDE-JWT（接近结束时先续期），
其设备（`x-device-id`、`x-device-brand`、`x-device-type`、
`x-os-version`、`x-app-version`）以及客户端的 User-Agent（TRAE SOLO
CN 的 Electron 外壳）。自 0.2.1 起：Bun 自身的 User-Agent 和聊天的
请求头每次都会得到 9074 「当前参与用户太多，请稍后再试」
（yetone/novadesk#808）。自 0.2.3 起 JWT 也绑定到设备（见
续期）：在 `/cloudide/…` 续期的 JWT 不携带设备，
即使使用客户端请求头，领取也会得到 9074。

- **状态：** `POST api.trae.cn/trae/api/v2/ug/checkin_credits/status`，
  请求体 `{"req_source":1}`（novadesk 的 `{}` 会以它发送）：`enable`、
  `checked_in`、`credits`。
- **领取：** `POST api.trae.cn/trae/api/v2/ug/checkin_credits/claim`，
  同上，仅在其开启且今天未签到时发送。
- **当本机有 Trae CN 自己的客户端时使用的设备（0.2.14）：**
  本机 Trae CN 桌面客户端所登录的账户，用客户端自己的设备签到，
  即 Trae 设备服务注册的那个：
  `x-device-id` 是客户端 `globalStorage/storage.json` 中键
  `iCubeAuthInfo://icube-dc:<id>` 的 id，
  `x-device-type` 和 `x-os-version` 是本机的，且不发送
  `x-device-brand`。账户通过客户端登录中的 `userId` 匹配
  （`iCubeAuthInfo://icube.cloudide`，纯 JSON 或客户端的固定编解码器，
  与 dingminhua/dsh-connect-trae 的读取方式一致）。该文件
  只被读取：不会写入其中任何内容，也绝不使用客户端的 token。
  在一个账户上，客户端的领取通过了，而插件用自己设备的领取得到 9074
  （yetone/novadesk#808，#1920）；该请求头是否是改变结果的因素尚未在真实账户上
  试过。其他每个账户保留自己的设备，无法读取或解析、
  或没有单一设备的文件不会改变任何东西。
- **读取每个配置文件（0.2.21）：** 一台机器可以保存多个
  Trae CN 客户端配置文件——IDE 的和 TRAE SOLO CN 的各自写入
  自己的 `storage.json`，各自指明该配置文件登录的账户，
  及该账户的设备。因此会读取每个配置文件，以该账户登录的那个用其设备
  回答，这样两个账户可以分别在真实客户端的设备上签到。此前只读取
  第一个配置文件并由它决定所有账户：第二个账户自己的配置文件从未被看到，
  而一个以别人登录的配置文件（或一个无法解析的文件）会掩盖它之后的所有配置文件。
  未以该账户登录、或未指明单一
  设备的配置文件会被跳过，而不是结束搜索。文件：macOS
  `~/Library/Application Support/Trae CN/…` 和 `…/TRAE SOLO CN/…`，Windows
  `%APPDATA%\Trae CN\…`、`…\TRAE SOLO CN\…`（或 `trae-cn`），Linux
  `~/.config/trae-cn/…`、`…/Trae CN/…`、`…/TRAE SOLO CN/…`。IDE 的
  文件夹已在真实安装中见过（macOS 和 Windows）；TRAE SOLO
  CN 的名称及其 `iCubeAuthInfo://` 键按其读取方式当作同一区域同一客户端的写入，
  尚未用真实文件核对——若不同则无害，因为不存在的文件夹或
  未命名的键只会不被读取。以自身 `--user-data-dir` 启动的客户端
  不会被找到：没有可读取的列表。
- **其他每个账户的设备（0.2.16，自 0.2.30 起为 15 位数字）：**
  自己的设备 id，采用 Trae CN 接受的形态。Trae CN 对插件 19 位 id 的领取
  回答 9074，而同一账户和 token 在 16 位 id 上被接受（root462/NovaDesk-community-plugins#194）。
  2026-11-05 它也对 16 位数字回答 9074（plugins#709）：使用插件自己的
  请求头和请求体，相同 token 和账户，相隔数秒，
  账户自己的 16 位 id 得到 9074，而 15 位 id——甚至是什么都没注册过的随机
  id——被接受——在三个账户上，来自两个 ISP 的两台机器，
  使用 wild-work 的请求头时同样如此。因此自 0.2.30 起，
  每个账户都用由其自身设备 id 和 uid 生成的 15 位 id 签到（已是 15 位的原样使用）：
  每天同一个 id，从不轮换，绝不以 0 开头，也不是其他账户的。其聊天
  请求和续期保留登录时使用的设备（自 0.2.71 起为 15 位数字和
  64 位十六进制；自 0.2.16 起为 16/32；此前为 19/32）：没有测量表明那里要求另一个设备，
  且设备被绑定进续期的登录。
- **返回内容：** Trae 的回答原样返回。401 或 code 1001 会把
  账户标记为需要重新登录。Code 9095 表示此设备今天已签到，
  对当天有效。Code 9074 表示 Trae 未接受此账户设备的领取：
  其自己的话说池子繁忙，但两次测量并不支持——
  同一账户、token 和请求头在 16 位 id 上被接受，而 19 位 id 得到 9074
  （plugins#194），并且在 2026-10-23 同一账户和请求头
  在 Trae 从未见过的设备 id 上被接受，而该账户自己的 id 回答
  9074。消息会说明这一点，且不会引导人们去 Trae CN 的应用，
  因为问题不在那里。把该账户登录到本机的 Trae CN 客户端
  是观察到能改变 9074 的唯一情况，但尚未在真实账户上试过，
  所以消息中不提它；当领取已经使用了客户端的设备时也不提，
  因为那只会让用户去做他们已经做过的事。账户自己的设备
  从不轮换：9095 是当天的答案，而 9074 会得到下面那一次
  额外领取，仅使用由 uid 生成的 id，之后不再有任何尝试。
  任何账户都不会被给予另一个账户的设备或自己客户端的设备，
  除非有客户端以该账户登录。
- **本机无客户端时的 9074 会再领取一次（0.2.29）：**
  本机没有 Trae CN 客户端以之登录的账户，在 9074 后会立刻再领取一次，
  使用检查 Trae CN 账户的工具在无客户端时发送的请求：
  luckymiaow/trae-mate 的（MIT），正如 iJetLi/dsh-providers-hub 也发送的那样。
  请求体 `{}`，`x-user-region: CN`，User-Agent `VSCode 1.107.1 (TRAE SOLO CN)`，
  其 market、LSCBD 和 session 请求头，以及仅由 uid 生成的 15 位设备 id
  （trae-mate 的 `device_map.rs`），不带任何 IDE 设备请求头。
  在 plugins#722 上，此插件领取得到 9074 的账户通过 providers-hub 每天签到成功；
  在 plugins#709 上，同样发送请求体 `{}`、`x-user-region: CN` 和 15 位 id 的
  wild-work，每次领取都一次通过，所以其 8 秒重试从未运行：
  等待不是改变 9074 的原因。plugins#709 的二分随后发现 id 的长度
  才是决定因素（16 被拒绝，15 被接受，请求头和请求体无影响），
  并且自 0.2.30 起第一次领取就使用 15 位数字（见上）。此请求
  作为回退保留，因为它没有用 16 位 id 测量过，且只发送一次：
  第二次 9074 就是当天的答案，其他任何错误码都不再领取，
  领取已经使用了其自身客户端设备的账户也不适用。
  尚未在真实 Trae CN 账户上试过。
- **指明使用哪个设备（0.2.25）：** 9074 或 9095 消息末尾会写明领取使用的
  设备：本机以该账户登录的 Trae CN 客户端的设备，或 novadesk 为该账户
  自己的设备，并说明找到了多少个客户端配置文件，以及没有一个是该账户登录的。
  如果另一个以其他账户登录的配置文件也拥有某个客户端设备，也会说明：
  两个账户在同一个设备上签到，而 Trae 每天只接受一次。
  不指明任何 uid 或设备 id。在 plugins#436 上，两个账户共用一台机器，
  其两个配置文件（`Trae CN`、`TRAE SOLO CN`）都属于第一个账户；
  第一个签到成功，第二个得到 9074，需要手动运行 `clientDevice` 才能解释。
  以自身 `--user-data-dir` 启动的配置文件不会被读取，也没有理由读取：
  2026-10-29，TRAE CN 3.4.4（Windows 11）在这样一个文件夹中保留了第二个账户的
  登录，但给了它与默认文件夹相同的设备 id，客户端自身对该账户
  显示「本设备今日已签到」。签到按设备计数，所以一台机器上只有第一个
  签到的账户得到当天的积分；其他账户的用量、模型和请求不受影响
  （plugins#436，以不计划处理关闭）。
- **领取的 code 0 不是答案（0.2.22）：** Trae 对什么都没登记成功的领取
  回答 code 0，所以每次领取后都回读状态，只有当天确实已签到才报告为
  `claimed`。自 0.2.22 起，未签到的就是 `ineligible`——当天的答案，
  而不是要重试的 `failed`：`failed` 会以退避方式在当天余下时间
  重试，每次重试都是一次领取，对于 Trae 一直回答 code 0 的账户，
  会把一天一次领取变成许多次，而比领取滞后一步的状态会读作
  未签到并再次领取。当天不会再次领取；只读取状态，
  因此赶上来的滞后仍会报告为 `done`。领取授予的积分是其 `credits`，
  或仅指明它时的 `extra_credits`；Trae CN 的领取通常两者都不指明
  （`{"code":0,"message":"success"}`），此时回读的 `credits`
  就是积分。两者绝不相加：状态在 `credits` 旁携带
  `extra_credits`（真实账户上为 100 和 100），而当天发放 100。

只有 `api.trae.cn` 的 `/trae/api/` 页面这样发送；
其他任何不是聊天请求的 URL 仍会被拒绝（400）。需要 0.1.4 或更高版本。
