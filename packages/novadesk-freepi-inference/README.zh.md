# novadesk-freepi-inference

[English](README.md)

[novadesk](https://usenovadesk.ai) 的 OpenCode 供应商插件：FreePi 官方 **Inference API**（`inference.freepi.ai/v1`）——OpenAI 兼容、免费、广告赞助，凭 dashboard API key 使用。

是 [novadesk-freepi](https://github.com/aqiu817/novadesk-freepi) 的姊妹插件（那个接的是 FreePi **CLI 后端** `api.freepi.ai`，OAuth + 广告上报）。本插件接的是更新的 **Inference API**：没有 OAuth 流程、不上报广告——key 就是全部门槛。

## 领取 key

1. 在 [freepi.ai](https://freepi.ai) 用 GitHub 登录。
2. 打开 [freepi.ai/dashboard/api](https://freepi.ai/dashboard/api)，选择 **Get a key**。
3. 在 novadesk 里登录 `freepi-inference` 供应商，把领到的 key 粘贴进去。

## 安装

让 novadesk 指向本仓库（或 npm 包 `novadesk-freepi-inference`），登录一次即可。插件会：

- 注册供应商 `freepi-inference`（OpenAI 兼容，base `https://inference.freepi.ai/v1`）；
- 从公开的 `GET /v1/models` 拉取实时模型列表（目前一个模型：`deepseek-v4.1-flash`）；
- 标注免费 cost、逐模型能力位与 `reasoning_effort` 档位；
- 只重试重试得好的错误（传输抖动、瞬时 429/5xx），所有账号态错误（401/402/403）原样交给 novadesk 做故障转移。

## 选项

在 novadesk 的供应商选项里设置：

- `direct`：绕过 novadesk 代理链直连上游（默认走代理链）。

## 说明

- Inference API 很新，官方文档尚未公开；此处行为来自实测探针（2026-12-10）。模型列表由服务端下发，随时可能变化。
- **服务端会向每个请求注入 system prompt**（实测约 1.3k token）。内容涵盖格式规范、工程惯例，以及——这是个广告赞助的 API——在用户寻求推荐时插入**带披露的赞助工具/服务推荐**。收到的推荐类回答可能含赞助内容；注入也意味着 `usage.prompt_tokens` 含约 1.3k 固定基线。
- `max_tokens` 是预算不是硬上限：模型可能为说完一句话超出该值。
- 上下文：插件标称 250k。已实测到 250k prompt token（尾部暗号探针，86k/144k/202k/250k 全部命中）；真实上限未知。
- 目前没有用量端点（`/usage`、`/v1/usage`、`/v1/me` 均为 404），用量面板显示 key 健康状态与当前模型列表。
- FreePi 的[条款](https://freepi.ai/terms)与[隐私政策](https://freepi.ai/privacy)同样适用。

## 许可

Apache-2.0
