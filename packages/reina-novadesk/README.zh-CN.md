# reina-novadesk

[English](README.md)

把 [Reina](https://github.com/Reina-Agent/Reina) 接入 [NovaDesk](https://usenovadesk.ai)。装上后，Reina 会和 Claude Code、Codex 一起出现在
NovaDesk 的 Agents 页面：在那里给它选模型和推理强度（也可以用 `novadesk reina <provider/model>` / `novadesk reina effort <level>`），NovaDesk 的
Library 会把共享指令、MCP 服务器和技能交给它。断开连接后，Reina 原来的设置会完整还原。

## 安装

```bash
novadesk plugin add npm:reina-novadesk
# 或直接从 GitHub 安装（运行 `novadesk plugin update` 即可跟踪 main 更新）：
novadesk plugin add github:Reina-Agent/reina-novadesk
```

只要 `~/.reina` 存在（Reina 运行过一次），或者 `reina` 在 PATH 上（含 WSL），NovaDesk 就会列出 Reina。
Reina 本身在它的[发行页](https://github.com/Reina-Agent/Reina/releases/latest)下载。

## 使用

```bash
novadesk reina deepseek/deepseek-v4-pro   # 选模型
novadesk reina effort high                # 选推理强度
novadesk reina                            # 查看当前模型
novadesk reina disconnect                 # 换回 Reina 自己的模型
```

新开的 Reina 会话使用选中的模型（Reina 桌面端会实时监听 `~/.reina/config.json` 变化），已打开的会话保持原模型。

## 写入的内容

只写 `~/.reina/config.json` 里 `model` 下的几个键。NovaDesk 会记下每个键原来的值，断开时逐个还原；
原来没有的键会删掉。

| 键 | 值 |
| --- | --- |
| `model.model` | 在 NovaDesk 里选的模型 |
| `model.provider` | 按模型的主原生端点自动选择（`anthropic-messages`、`openai-responses` 或 `openai-chat`） |
| `model.baseUrl` | NovaDesk 网关地址（`anthropic-messages` 用根地址，OpenAI 协议用 `…/v1`） |
| `model.apiKey` | Reina 在 NovaDesk 的专属 key，用量记在 Reina 名下 |
| `model.contextWindowTokens` | 模型的上下文窗口；NovaDesk 不知道时写 `null` 清掉旧值 |
| `model.maxOutputTokens` | 模型单次回复上限；NovaDesk 不知道时写 `null` 清掉旧值 |
| `model.reasoningLevels` | 映射后的推理强度档位；未知时写 `null` |
| `model.reasoningDialect` | `openai-chat` 写 `openai`，原生 Anthropic / Responses 写 `null` |
| `model.authMode` | `null`：清掉上一个 provider 的认证方式 |
| `model.headers` | `{}`：上一个 provider 的自定义请求头可能带着它的凭据 |

其他设置（包括本地 `reasoningEffort`）保持不变。

## Library

| Library 内容 | Reina 从哪里拿到 |
| --- | --- |
| 指令 | `~/.reina/rules.md` 里 `novadesk:begin` / `novadesk:end` 标记之间。你自己写的规则保留在标记外。 |
| MCP 服务器 | `~/.reina/mcp.json` 的 `mcpServers`（Claude 格式），和你自己的 `servers` 并存。 |
| 技能 | `~/.reina/skills`（Reina 专属全局技能目录，与 `~/.claude/skills`、`~/.agents/skills` 互不干扰）。 |

## 限制

- **项目配置。** 某个项目自己的 `.reina/config.json` 如果写了 `model`，在那个项目里仍以它为准。
- **标题和压缩模型。** `titleModel`、`compactionModel` 是叠加在会话模型上的。如果只写了 `model`，
  请求会发给 NovaDesk 网关，所以必须是 NovaDesk 提供的模型，或者给它们单独写 `baseUrl` 和 `apiKey`。
- **`REINA_CONFIG_HOME`。** 插件固定使用 `~/.reina`。

## 开发

```bash
novadesk plugin add .    # 用本目录代替 npm 上的版本
npm test               # 单元测试，不需要 novadesk
npm run e2e            # 把本目录装进一次性的 novadesk 沙箱，逐步检查
scripts/sandbox.sh …   # 在同一个沙箱里跑任意 novadesk 命令
npm run build:icon     # 改了 assets/icon.png 之后
```

`scripts/sandbox.sh` 会给 novadesk 一个位于 `.sandbox/` 的独立 `HOME` 和干净的环境变量，试插件时不会碰到
你真实的 agent、密钥或正在运行的 novadesk。e2e 不会向本机以外发送任何请求。

agent 模块跑在 NovaDesk 的 moejs 引擎里：没有 Node API、没有定时器、只能 import 本包内的文件，加载和
connect 各有 1 秒上限。所以图标是内联在 `icon.js` 里的。

## 许可证

AGPL-3.0-only，与 Reina 相同。
