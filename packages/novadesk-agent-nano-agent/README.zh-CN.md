# NovaDesk 的 nano-agent 插件

在 NovaDesk 的 Agents 页面选择 nano-agent 的默认模型。需要已安装支持逐模型协议与 Responses 的 nano-agent。已在 NovaDesk 0.1.6343 验证。

```sh
novadesk plugin add github:mizy/novadesk-agent-nano-agent
novadesk models nano-agent
```

在 Agents → nano-agent 选择模型，也可以执行 `novadesk nano-agent <提供商/模型>`。重启 nano-agent 后生效。命令行指定的模型和恢复的会话可能覆盖启动模型。

NovaDesk 管理 `~/.nano-agent.yaml` 的 `model` 和 `modelProfiles.novadesk-gateway`。后者含明文网关 key，请将文件权限设为 0600。已有的 `novadesk` profile 独立保留。卸载前先用 `novadesk nano-agent disconnect` 恢复原配置。

## 固定账号

从本机网关 `GET /v1/novadesk/accounts?provider=codex` 取得账号的 pin。将示例中的 pin 和模型换成实际值，在仓库中运行下列命令，将输出追加到 YAML 的 `modelProfiles` 下。示例默认端口为 3425。

```sh
node examples/accounts.mjs demo codex/EXAMPLE gpt-6.2-sol
```

将受账号和模型限制的 gateway key 放入示例指定的环境变量，再执行 `nano-agent --model demo-gpt-6.2-sol`。请求头指定路由，权限由网关 key 控制。可在 NovaDesk Usage 核对实际账号。插件不会创建 key 或导入登录凭据，断开时保留自建别名。

Library 可按需写入默认数据目录 `~/.nano-agent` 下的 `AGENTS.md`、`skills/extra` 及 `mcp.json`。MCP 采用 Claude 格式，先检查服务来源，再用 `nano-agent mcp tools <server>` 查看工具或用 `nano-agent mcp call <server> <tool> [json]` 调用。

本地开发运行 `npm test` 和 `novadesk plugin add "$PWD"`。许可证为 MIT。
