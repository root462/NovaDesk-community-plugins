# novadesk-save-xingchi-100

[English](README.md)

在星驰 GPT 接近 100 轮限制前触发 Codex 原生压缩，让压缩请求使用专门的模型，压缩完成后的第一条普通请求就恢复主模型，日常使用不需要手动切换模型。

插件保留通用配置能力，**默认关闭**；只有配置中的客户端、协议和完整模型 ID 同时匹配才生效。已实测的组合是 **Codex + Responses**，其他客户端、协议和供应商需要单独验证。

当前 `0.1.0` 通过 GitHub 源码分发，尚未发布到 npm。此前候选包名为 `novadesk-context-guard`，本仓库已统一使用 `novadesk-save-xingchi-100`。

## 两轮真实会话验收

**2026-11-26，Asia/Shanghai**，用本仓库插件替换旧定制插件后，在**同一个真实 Codex 会话**连续完成两次自动压缩，请求实际经过星驰和 Command Code：

| 轮次 | 原生压缩完成时间 | 压缩请求 | 压缩后第一条普通请求 | 含第一条在内的连续普通请求 |
| --- | --- | --- | --- | --- |
| 第一轮 | 19:19:37.724 | Command Code / DeepSeek V4.1 Flash，HTTP 200 | 直接星驰 / GPT-6.1 Sol，单次尝试，HTTP 200 | 连续 12 条全部直达星驰 |
| 第二轮 | 19:35:05.768 | Command Code / DeepSeek V4.1 Flash，HTTP 200 | 直接星驰 / GPT-6.1 Sol，单次尝试，HTTP 200 | 连续 14 条全部直达星驰 |

两轮均在守卫计数 **90/90** 时触发，压缩后建立新窗口重新计数。全程没有手动切模型、手动 `/compact`、降低阈值或注入历史。守卫还会按助手/工具历史保守校正，90 不等于 90 次用户发言或 90 条已完成 HTTP 请求。

其他来源的隔离证据为精确匹配、测试和配置未变，没有对其他来源额外进行实网验收。环境、详细数据与未验证边界见 [验证记录](docs/VERIFICATION.md)。

## 快速安装与配置

### 1. 准备客户端与模型 ID

- NovaDesk 需要支持异步请求 hook 和网关中间件。实测宿主为 macOS 上的 NovaDesk `0.1.4526` / Bun `1.4.4`；这是观察到的版本，不代表已确定最低版本。
- Codex 已通过 Responses 接入 NovaDesk。主模型和压缩模型应已能在 NovaDesk 中正常使用；压缩模型需要容纳压缩前的完整会话。
- 在 NovaDesk 模型列表或 `novadesk models` 中找到自己的完整模型 ID。下面的 `api`、`commandcode` 都是示例提供方 ID，不是安装后自动存在的名称。

| 用途 | 本文示例 | 需要替换的内容 |
| --- | --- | --- |
| 主模型 | `api/gpt-6.1-sol` | 受轮次限制来源的完整模型 ID |
| 压缩模型 / 可选兜底模型 | `commandcode/deepseek/deepseek-v4.1-flash` | 自己可用、上下文容量足够的压缩模型 |
| 专用路由组 | 存储 ID 为 `xingchi-gpt`；客户端 ID 为 `group/xingchi-gpt` | 只供该来源使用的路由组 |

下文终端示例使用 POSIX shell，并假设 `novadesk` 已加入 `PATH`。提示找不到命令时，可使用 NovaDesk 界面或本机可执行文件的实际路径。Windows 执行尚未验证。

### 2. 安装 GitHub 插件

在 NovaDesk 插件页面添加 `github:Moonofweisheng/novadesk-save-xingchi-100`，或运行：

```sh
novadesk plugin add github:Moonofweisheng/novadesk-save-xingchi-100
```

插件显示为 **Save Xingchi 100**。安装不等于启用。迁移前先备份配置，并关闭同一模型上的旧轮次保护插件，避免两套插件同时计数或改写请求；保留其他插件。

本地开发可改用目录安装：

```sh
git clone https://github.com/Moonofweisheng/novadesk-save-xingchi-100.git
cd novadesk-save-xingchi-100
novadesk plugin add "$PWD"
```

### 3. 建立专用路由组

下面用于**新建**路由组，运行前先替换两个模型 ID：

```sh
novadesk group add xingchi-gpt \
  models=api/gpt-6.1-sol,commandcode/deepseek/deepseek-v4.1-flash \
  routing=order stays=turn
novadesk group set xingchi-gpt context=256000 compact=200000
novadesk group rule add xingchi-gpt \
  use=commandcode/deepseek/deepseek-v4.1-flash compact
novadesk group xingchi-gpt
```

`group add` 可能替换已有同名组。如果已经存在，先查看，再只修改需要的设置或规则，不要重复执行 `add`。界面中的等价设置是：主模型排第一、顺序路由、按轮保持（turn），增加一条指向压缩模型的 `compact` 规则。需要压缩后立即恢复主模型时，避免整会话固定或 drain 路由。

[路由组 JSON 示例](examples/xingchi.routing-group.json) 展示的是存储对象：`id` 填 `xingchi-gpt`，**不带** `group/`；Codex 和插件 `models` 才填写 `group/xingchi-gpt`。不要用这个单组对象覆盖整个提供方配置。

### 4. 保存插件 Options

在 **插件 → 已安装 → Save Xingchi 100 → Options** 中保存以下对象，并替换自己的路由组及兜底模型 ID：

```json
{
  "enabled": true,
  "agents": ["codex"],
  "protocols": ["responses"],
  "models": ["group/xingchi-gpt"],
  "roundLimit": 90,
  "overflowAt": 95,
  "overflowModel": "commandcode/deepseek/deepseek-v4.1-flash",
  "contextWindowTokens": 256000,
  "compactionRatio": 0.95
}
```

也可以从终端保存：

```sh
novadesk plugin options github:Moonofweisheng/novadesk-save-xingchi-100 '{"enabled":true,"agents":["codex"],"protocols":["responses"],"models":["group/xingchi-gpt"],"roundLimit":90,"overflowAt":95,"overflowModel":"commandcode/deepseek/deepseek-v4.1-flash","contextWindowTokens":256000,"compactionRatio":0.95}'
```

终端中的插件标识以 `novadesk plugin list` 显示的安装来源为准；本地目录安装使用目录路径。只修改本插件的 Options，不要用示例覆盖整个 `plugins.json`，也不要在 Options 填 API Key。完整配置文件见 [星驰示例](examples/xingchi.options.json) 和 [通用示例](examples/options.json)。

### 5. 在 Codex 中首次选择路由组

通过 NovaDesk/Codex 将会话模型设为 `group/xingchi-gpt`，压缩模型保持**会话所用的模型**，让压缩请求经过路由组的 `compact` 规则。如果组或上下文设置未出现在客户端，重新加载客户端及模型列表。首次选择完成后，后续压缩与恢复无需手动切模型。

插件不会创建路由组、选择客户端模型或修改全局压缩模型。仅保护某个来源时，`models` 只填该来源的专用路由组；另一个来源下即使有同名 GPT，也不会匹配 `group/xingchi-gpt`。

## 参数说明

| 配置 | 含义 |
| --- | --- |
| `enabled` | 默认 `false`，需要主动开启 |
| `models` | 客户端实际发送的完整模型 ID；默认空，精确匹配，不接受通配符。列表内模型共用这套策略 |
| `agents` / `protocols` | 默认只处理 `codex` / `responses`，其他客户端和协议需独立适配验证 |
| `roundLimit` | 达到此守卫计数后，通过成功回复请求客户端原生压缩；默认 90 |
| `overflowAt` / `overflowModel` | 已接近供应商上限时临时用兜底模型传递压缩信号；阈值自动不低于 `roundLimit`，模型默认空，表示不用兜底。需填写可用且容量足够的模型 |
| `contextWindowTokens` | 该客户端/模型配置的上下文容量；默认 0，未设置时不启用 |
| `compactionRatio` | 计算压缩信号使用的比例，默认 0.95；计算结果必须高于客户端当前生效的自动压缩阈值 |
| `summaryPreamble` / `compactionPrompt` | 默认使用 Codex 摘要前缀和压缩提示词；只有适配其他已验证版本时才需要调整 |

组里的 `compact=200000` 是 **token 阈值**，不能保证 100 轮前触发；独立的 `roundLimit=90` 负责在计数达到时发出压缩信号。示例信号为 `floor(256000 × 0.95) + 1 = 243201`。实测客户端有效预算为 243200，第二轮实际输入只有 93936 tokens，也触发了自动压缩。请以当前客户端实际生效的阈值为准；阈值高于信号时可能无法触发。上下文参数应在目标组配置，避免调整其他模型的全局限制。

计数包含客户端发来的失败尝试和工具续接；同一次请求在 NovaDesk 内部的供应商重试不逐次计数。助手/工具历史校正可能让压缩提前触发，因此守卫计数不等于 HTTP 请求数或用户发言数。应在供应商真实上限前留余量。压缩请求不计数，原生压缩产生新窗口后重新计数。

## 检查是否生效

```sh
novadesk plugin list --json
novadesk plugin options github:Moonofweisheng/novadesk-save-xingchi-100
novadesk group xingchi-gpt
```

确认异步计数 hook 和中间件均已加载且无错误。在 NovaDesk 的用量/路由页按**同一会话**查看：

1. 阈值前普通请求使用主模型。
2. 守卫信号触发客户端**原生自动压缩**；压缩请求为 `compact=true`，实际使用压缩模型。
3. 压缩完成后的**第一条**普通请求为 `compact=false`，直接使用主模型，没有先访问兜底模型；再观察至少 5 条普通请求，并重复第二轮。
4. 新窗口重新计数，其他模型 ID 不在本插件配置范围内。

真实验收应保持实际阈值并连续发送真实请求；仅手动 `/compact`、降低模拟阈值或注入历史，不能证明自动恢复有效。原始路由日志的顶层 `provider` 可能仍是逻辑来源，判断实际执行方要看 **`served` 和 `tries`**。

## 常见问题

| 现象 | 检查方法 |
| --- | --- |
| 装了但没效果 | 检查 `enabled: true`、完整 `models` 非空、`contextWindowTokens > 0`，以及 hook 和中间件是否同时加载 |
| 计数到了却不压缩 | 对照当前客户端实际阈值与信号计算值；重新加载未生效的模型设置，检查客户端用量事件。仅设置 200K token 阈值不能限制轮次 |
| 压缩后仍留在 DeepSeek | 查看第一条恢复请求的 `compact`、`served`、`tries`；检查重复旧插件、路由/保持策略，以及当前 Codex 摘要格式是否仍被支持。未适配验证前保留默认提示词设置 |
| 安装时窗口已接近上限 | 配置可用且容量足够的 `overflowModel`；不要清空计数把旧窗口伪装成新窗口。必须有成功回复才能传递压缩信号 |
| 想用于其他来源 | 创建该来源专用组，替换完整 ID 和阈值，再单独验收；不要直接把所有 GPT 模型加入保护列表 |

## 数据与停用

状态保存在 `$XDG_CONFIG_HOME/novadesk/plugins/context-guard/state.json`；未设置 XDG 时为 `~/.config/novadesk/plugins/context-guard/state.json`。本插件只保存 SHA-256 窗口键、计数、初始校正值和时间，最多 512 个窗口，不会持久化提示词、回复或 API Key。单个 Bun host 内串行写入；多网关进程共用状态目录尚未验证。

把 `enabled` 改为 `false` 或关闭插件即可停止。移除 GitHub 安装可使用 NovaDesk 插件界面或 `novadesk plugin rm github:Moonofweisheng/novadesk-save-xingchi-100`。终端操作的插件标识以 `novadesk plugin list` 显示的安装来源为准，本地目录安装使用目录路径。启用本插件前，先关闭同一模型上的旧轮次保护插件。

## 工作方式与兼容边界

1. 异步请求 hook 按客户端、协议、模型和上下文窗口持久化计数，用助手/工具历史做保守校正。
2. 达到 `roundLimit` 后，中间件在成功回复中把客户端看到的 `usage.total_tokens` 提高到自动压缩阈值之上。真实输入、输出字段和 NovaDesk 记录的用量保持原值；客户端累计 token 显示可能包含提高后的控制值。
3. Codex 执行原生压缩，NovaDesk 的 `compact` 规则选择压缩模型。
4. 恢复请求的已知摘要前缀中若引用了压缩指令，只在路由判断时临时转义，发给供应商前恢复原文，避免被误判为又一次压缩。真正的压缩请求不会被转义。新窗口重新计数。

除开头两轮真实验收外，`0.1.0` 已通过 15 项单元测试，以及 NovaDesk `0.1.4526` / Bun `1.4.4` 独立配置下的 19 项本地模拟上游检查。模拟检查覆盖流式/JSON 信号、两次窗口切换后的第一条恢复、兜底、新窗口计数和不匹配模型/客户端；这些模拟证据与真实供应商结果分别记录。

这是针对 Codex 当前用量字段和摘要格式的兼容方案，不是所有客户端通用的压缩 API。其他操作系统、客户端/协议、供应商、多个网关进程共享状态，以及升级/回滚流程尚未完成独立实测。完整记录见 [验证说明](docs/VERIFICATION.md)。

开发命令和可复现宿主脚本见 [英文说明](README.md#development)，公开分发步骤见 [发布说明](docs/PUBLISHING.zh-CN.md)。

NovaDesk 上游说明：[插件安装与 Options](https://usenovadesk.ai/docs/plugins)、[路由规则](https://usenovadesk.ai/docs/intent)。宿主版本不同时，可先核对 `novadesk group --help` 和 `novadesk group rule help`。
