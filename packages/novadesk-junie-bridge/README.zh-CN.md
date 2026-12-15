# novadesk-junie-bridge

[English](README.md) | [简体中文](README.zh-CN.md)

零第三方依赖的 JetBrains Junie 桥接工具，同时提供 **NovaDesk 插件**与**独立本地多协议 HTTP 网关**两种形态，完整支持**免费版（`junie-lite`）**与**付费版 JetBrains AI 订阅**。

## 免费版与付费版全支持

| 订阅档位 | 许可代码 | 可用模型 | 额度与状态显示 |
|---|---|---|---|
| 免费版（无需付费会员） | `GZL`（Grazie Lite）、`AIF`（AI Free） | `junie-lite`（走免费档协议头映射至 `gpt-6-luna`） | 自动识别为 `Grazie Lite` / `Free tier (junie-lite)`，无误报错 |
| 付费版（AI Pro / AI Ultimate / AI Enterprise / Trial / Junie EAP） | `AIP`、`AIPU`、`AIE`、`TRIAL`、`JUNP` | 自动动态发现 OpenAI、Anthropic、Google、xAI Grok 全量可用付费模型，并保留 `junie-lite` | 自动识别真实许可档位并实时显示剩余 `credits` 余额 |

旧版纯免费桥接插件会对所有请求强制附带 `X-Forced-License-Free: 2`，导致付费订阅账号无法调用付费多厂商模型或读取真实 `credits` 余额。`novadesk-junie-bridge` 按模型与订阅自动分流：

- 付费模型发送 `X-Accept-Release-License: true` 与 `X-Accept-EAP-License: true`，直接消费账号当前的 JetBrains AI 订阅额度。
- `junie-lite` 固定走免费档请求头（`X-Forced-License-Free: 2`、`X-Accept-Release-License: false`、`X-Accept-EAP-License: false`），并自动剥离免费上游不支持的采样参数（`temperature`、`top_p`、`stop`）。
- 状态查询（`/auth/test`）先按标准付费许可探测，当账号无有效付费订阅时自动回退执行一次免费档探测，免费版和付费版开箱即用，无需手动切换模式。

## 三大使用方式

### 1. 安装为 NovaDesk 插件（推荐）

通过 GitHub 直接安装：

```bash
novadesk plugin add github:Rick-Hlp/novadesk-junie-bridge
```

如果你之前安装过 `novadesk-junie-auth`，建议先停用或移除旧插件（两者均注册 `junie` 提供商 ID）：

```bash
novadesk plugin off novadesk-junie-auth
# 或直接卸载
novadesk plugin rm novadesk-junie-auth
```

在 NovaDesk 内（执行 `novadesk plugin login junie` 或在桌面端添加账号）支持四种登录方式：

1. 从本机 Junie CLI 导入登录态（macOS Keychain 只读读取）。
2. 浏览器 PKCE 登录 JetBrains 账号（跨平台通用）。
3. Junie API key（`perm-*`）。
4. Refresh token（`oW66...` / `fHx...`）。

在 NovaDesk 中的核心特性：

- **按请求模型名动态转发。** 不会将 Junie 锁死到单一模型，严格按调用方传入的 `junie/<model-id>` 转发到对应厂商上游。
- **自动匹配原生协议。** 按厂商分别为发现的模型注册 `@ai-sdk/openai`、`@ai-sdk/anthropic`、`@ai-sdk/google` 协议。
- **实时余额展示。** 付费账号在 NovaDesk 用量页显示真实套餐名（如 `AI Pro`、`AI Ultimate`、`AI Enterprise`）和实时 `credits` 余额；免费账号显示 `Grazie Lite` 免费档状态。

### 2. 经 NovaDesk 接入 Mira（Mirasim）、Claude Code、Codex 等客户端

插件在 NovaDesk 启用后，下游客户端可以直接通过 NovaDesk 统一网关（默认 `http://127.0.0.1:3425`）按需调用全部 `junie/*` 模型：

- **Mira（Mirasim）。** 在 NovaDesk 中同时启用 `novadesk-mirasim`（`github:SammySnake-d/novadesk-mirasim-harness-bridge`）后，所有动态发现的 `junie/*` 模型会自动同步至 Mira，可直接在会话或助手配置中选用。
- **Claude Code 经 NovaDesk 转发。** 使用 `novadesk claude <model>` 或将 `ANTHROPIC_BASE_URL` 指向 NovaDesk 网关，启动时可直接指定 `--model junie/claude-sonnet-5-5`、`--model junie/gpt-6.2-sol`、`--model junie/gemini-3.8-flash`、`--model junie/grok-4.7` 或 `--model junie/junie-lite`，会话中也可随时用 `/model` 跨厂商切换。
- **Codex / OpenCode / OpenAI 兼容客户端。** 将 Base URL 指向 NovaDesk 网关 `/v1` 并传入 `junie/<model-id>`，由 NovaDesk 统一路由与协议转换。

### 3. 独立本地多协议 HTTP 网关（`junie-bridge` CLI）

无需安装 NovaDesk，克隆仓库后即可直接用 Node.js >= 20 或 Bun 启动（零第三方运行时依赖，无需 `npm install`）：

```bash
git clone https://github.com/Rick-Hlp/novadesk-junie-bridge.git
cd novadesk-junie-bridge

# 查询当前 JetBrains 订阅档位与剩余 credits
node ./bin/junie-bridge.mjs --status

# 拉取 4 大厂商动态模型列表 + junie-lite
node ./bin/junie-bridge.mjs --models

# 启动本地多协议网关（默认监听 127.0.0.1:4141）
node ./bin/junie-bridge.mjs --port 4141
```

如需为本地网关开启访问鉴权：

```bash
JUNIE_BRIDGE_KEY="your-local-secret" node ./bin/junie-bridge.mjs --port 4141
```

启用 `JUNIE_BRIDGE_KEY`（或 `--key`）后，除 `GET /health` 外的所有端点均校验密钥，支持 `Authorization: Bearer <key>`、`x-api-key`、`x-goog-api-key` 和查询参数 `?key=<key>`。

#### 命令行参数

```text
--host <host>      监听地址（默认 127.0.0.1，环境变量 HOST）
--port <port>      监听端口（默认 4141，环境变量 PORT）
--proxy <url|off>  上游代理地址，传 off 可强制直连
--key <secret>     可选本地网关访问密钥（环境变量 JUNIE_BRIDGE_KEY）
--status           查询当前 JetBrains 订阅档位与剩余 credits 后退出
--models           拉取全厂商动态模型列表 + junie-lite 后退出
-h, --help         显示帮助信息
```

#### 暴露端点

| 端点 | 用途 |
|---|---|
| `GET /health` | 健康检查（不返回任何凭据） |
| `GET /status` | 账号摘要、订阅档位与实时 credits 余额 |
| `GET /v1/models`（别名 `/models`） | OpenAI 格式全量模型列表（加 `?refresh=1` 强制跳过 10 分钟缓存） |
| `POST /v1/chat/completions`（别名 `/chat/completions`） | 统一 OpenAI Chat Completions 接口，自动桥接 OpenAI / Anthropic / Google / Grok / `junie-lite`（支持 SSE 流式、工具调用、推理内容与图片输入） |
| `POST /v1/responses`（别名 `/responses`） | OpenAI / Grok / `junie-lite` 原生 Responses API |
| `POST /v1/messages`（别名 `/messages`） | Anthropic Messages 原生透传（同时支持 `/v1/messages/count_tokens` 与 `/messages/count_tokens`） |
| `POST /v1beta/models/:model:generateContent` | Gemini 原生透传（同时支持 `:streamGenerateContent`、`:countTokens` 与 `/v1beta1/...` 路径） |

#### 独立网关客户端接入示例

```bash
# 1. Claude Code 走 Anthropic 原生协议
ANTHROPIC_BASE_URL="http://127.0.0.1:4141" \
ANTHROPIC_AUTH_TOKEN="local" \
claude --model claude-sonnet-5-5

# 2. Codex / OpenAI SDK 走 Responses 或 Chat Completions
OPENAI_BASE_URL="http://127.0.0.1:4141/v1" \
OPENAI_API_KEY="local" \
codex -m gpt-6.1-terra

# 3. curl 快速验证（付费模型或免费档 junie-lite）
curl -s http://127.0.0.1:4141/status
curl -s http://127.0.0.1:4141/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"junie-lite","messages":[{"role":"user","content":"ping"}],"max_tokens":32}'
```

## 前置条件与配置

### 运行环境

- Node.js >= 20.0.0（推荐 22+）或 Bun。
- 无任何第三方运行时依赖。

### 登录凭据读取方式

- **NovaDesk 插件模式：** 全平台（macOS / Linux / Windows）均可使用浏览器 PKCE 登录、Junie API key（`perm-*`）或 Refresh token；在 macOS 上还支持一键导入本机 `junie` CLI 保存在系统钥匙串（Keychain `junie-cli`）中的登录态（只读读取）。
- **独立网关 / CLI 模式：** 通过 macOS 钥匙串（`security find-generic-password -s junie-cli`）读取本机 `junie` CLI 登录态，并内置单飞锁自动刷新过期的 OAuth token。运行独立网关前请先使用官方 `junie` CLI 完成一次登录。

### 代理环境变量与优先级

未配置任何代理环境变量时默认**直接连接**上游。如果当前网络环境需要通过代理访问 JetBrains AI 上游（例如直连返回 HTTP 403 的地区），代理按以下优先级解析：

1. 显式传入的 CLI 参数（`--proxy http://127.0.0.1:8080`）或 NovaDesk 插件选项 `options.proxy`。
2. `JUNIE_BRIDGE_PROXY`
3. `JUNIE_REQUEST_PROXY`
4. `JUNIE_PROXY`
5. `NOVADESK_HTTPS_PROXY` / `NOVADESK_HTTP_PROXY` / `NOVADESK_ALL_PROXY`（兼容大小写，NovaDesk 宿主会自动从系统代理注入）。
6. `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY`（兼容大小写）。
7. 均未设置时直连。

传入 `--proxy off` 或设置 `JUNIE_BRIDGE_PROXY=off`（也支持 `none`、`direct`、`false`）可在已有系统代理环境变量时强制直连。本地回环地址（`localhost`、`127.0.0.1`、`::1`）始终跳过代理。

## 测试

```bash
npm test
```

## 常见问题

**上游返回 HTTP 403。**
JetBrains AI 上游存在地区访问限制。请通过 `HTTPS_PROXY` / `JUNIE_BRIDGE_PROXY` 设置支持地区的 HTTP 代理，或在 NovaDesk 中启用系统代理。

**免费账号调用付费模型提示 402 或 403。**
未开通付费 JetBrains AI 订阅的免费账号可使用 `junie-lite`；调用多厂商付费模型（`claude-*`、`gpt-*`、`gemini-*`、`grok-*`）需要有效的 JetBrains AI Pro、AI Ultimate、AI Enterprise、Trial 或 Junie EAP 订阅及可用额度。

**Token 刷新失败，提示 `invalid_grant` 或 401。**
说明 JetBrains OAuth refresh token 已过期或失效。插件模式下执行 `novadesk plugin login junie` 重新授权；独立网关模式下重新登录一次本机 `junie` CLI 即可。

**与 `novadesk-junie-auth` 同时启用产生冲突。**
两个插件均声明提供商 ID `junie`，请在 NovaDesk 中停用或卸载 `novadesk-junie-auth`（`novadesk plugin off novadesk-junie-auth`）。

## 免责说明

本项目为非官方社区桥接工具，与 JetBrains 无隶属或官方合作关系。使用 JetBrains AI / Junie 服务须遵守 JetBrains 服务条款、对应订阅许可范围及所在地区可用性规定。

## 开源协议

[MIT](LICENSE)
