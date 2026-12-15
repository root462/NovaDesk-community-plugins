# novadesk-portkey-azure

[novadesk](https://github.com/yetone/novadesk) 的供应商插件：通过 [Portkey](https://portkey.ai) 使用 Azure OpenAI。插件内部运行 [`@ai-sdk/azure`](https://www.npmjs.com/package/@ai-sdk/azure)，经 Portkey 的透传路由调用 Azure 的 **v1 Responses API**。novadesk（经 pi 包桥接）和 [pi](https://github.com/earendil-works/pi) 都能用。

供应商 id 是 **`portkey-azure`**。

English documentation: [README.md](./README.md)

## 请求怎么走

```
POST {网关}/v1/v1/responses?api-version=preview
  → https://{资源名}.openai.azure.com/openai/v1/responses?api-version=preview
```

Portkey 去掉网关地址里的 `/v1`，剩下的路径原样转给 provider 绑定的 Azure 资源，并用 provider 里保存的 Azure 凭据认证。用哪个 deployment 由请求里的 `model` 决定，这是 Azure v1 API 自己的规则。这是真透传：Portkey 不解析请求体，也不替你选 deployment。请求只带 Portkey 的头，Portkey key 放在 `x-portkey-api-key` 里，不发 `api-key`，也不发 `Authorization`。

## 功能

- 原生使用 Azure OpenAI 的 Responses API：推理摘要以 thinking 流式输出；**加密推理会回放到下一轮**（`store: false`，Azure 那边不留数据）。经过 novadesk 的 Anthropic 桥接也不会丢。
- 推理强度按模型设置，从 `low` 到 `max`。"关闭思考"时，有 `none` 的模型用 `none`（如 gpt-6-luna），没有的就用该模型最低的档位（如 gpt-6.1-sol，它不接受 `none` 和 `minimal`）。
- Azure 的自动缓存：缓存读取都会计入并按价格计费，较新的模型还会单独报告缓存写入，同样计入。
- 文本、图片、流式工具调用和工具结果都支持，工具结果可以带图片，失败的工具也能回传。
- 登录只问网关、provider slug、API key 和选填的名称。Azure 的资源、deployment 和凭据都在 Portkey 的 provider 里，不用在这里填。
- 模型列表就是 provider 下的 deployment，只保留能对话的。
- 报错会说明是谁拒绝的、为什么：deployment 不存在、被 Azure 内容过滤拦下、模型拒答、Portkey 预算或 scope 不足、组织只允许用保存好的 provider 或配置、被护栏拦截。报错里不会出现 Azure 资源名，每条都带 Portkey trace id。
- `429`、`408`、`5xx` 会在同一账号上重试，这样缓存还能接着用。

## 登录前

在 Portkey 的 **Model Catalog → Add Provider** 里添加 **Azure OpenAI**，填好资源、deployment 和凭据（API key，或 Entra ID / 托管身份）。每个 deployment 的 alias 就是插件里显示和发送的模型 id。资源需要支持 Azure 的 v1 API。

## 安装与登录

```sh
novadesk plugin add @jack-yang/novadesk-portkey-azure
```

登录（Providers 页，或 `novadesk plugin login portkey-azure`）要填四项：

1. **网关地址**：以 `/v1` 结尾，留空就是 `https://api.portkey.ai/v1`。
2. **Provider slug**：形如 `@your-azure-provider`。
3. **API key**：Portkey key。
4. **账号名称**（选填）。

```sh
novadesk codex portkey-azure/gpt-6.1-sol
```

## 配置

有两个开关，对所有账号生效。优先级：novadesk 的 **Options** 高于配置文件，配置文件高于默认值。

- `log`（默认 `false`）：是否允许 Portkey 保存请求和响应的内容。关闭时，每个请求都带 `x-portkey-debug: false`；token、成本和延迟照常记录。
- `retry`（默认 `2`，可选 `0`–`5`）：遇到 `429`、`408` 或 `5xx` 时，在同一账号上再试几次。两次之间先等 1 秒，再等 2 秒。会遵守 Retry-After，但如果它要求等一分钟以上就不等，直接返回。

配置文件 `~/.config/novadesk/portkey-azure/config.json` 里还可以写：

- `configId`：作为 `x-portkey-config` 发送。
- `headers`：额外的非机密请求头。
- `models`：额外的 deployment id，会一直显示在列表里。

配置文件里不能写机密。

## 模型

`models.json` 里的名称、上下文长度、推理档位和价格（美元/百万 token）取自 pi 自带的 Azure 目录。插件实际列出的是 provider 下真有的 deployment。目录里没有的 deployment，按模型系列给默认值：gpt-6 推理档位从 `low` 到 `max`，gpt-5.x 能推理但不能关掉，`*-chat` 不推理。embedding、realtime、图片、视频、语音这类 deployment 不列出。

## 开发

```sh
bun install --ignore-scripts
bun run check
NOVADESK_SOURCE_DIR=/tmp/novadesk bun test test/novadesk.test.ts
bun scripts/live.ts   # 实测，读取 .env（见 .env.example）；输出里的网关和 key 会打码
```

Portkey 和 Azure 在这条路由上的具体行为、每条结论的出处和实测结果，见 [docs/portkey-reference.md](docs/portkey-reference.md)。

## 致谢

账号处理、配置分层和机密防护沿用 [novadesk-portkey-bedrock](https://github.com/yangwudong/novadesk-portkey-bedrock) 和 [novadesk-portkey-vertex](https://github.com/yangwudong/novadesk-portkey-vertex)。

## 许可

MIT
