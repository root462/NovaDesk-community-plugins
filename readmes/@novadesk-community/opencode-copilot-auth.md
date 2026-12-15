# GitHub Copilot

GitHub Copilot 的 NovaDesk / OpenCode 供应商插件，支持 GitHub.com 与 GitHub Enterprise（含 GHE.com）。在 NovaDesk 中还会显示账号的高级请求或积分额度：已用、剩余、套餐包含额度以及重置时间。插件不会更改订阅，也不会开启付费超额使用。

登录与请求实现参考自 [`opencode-copilot-auth` 0.0.12](https://www.npmjs.com/package/opencode-copilot-auth)（[源码](https://github.com/anomalyco/opencode-copilot-auth)），沿用其 MIT 许可并保存在 `LICENSE` 中。插件保留设备码流程、请求签名、initiator 检测与视觉请求头，客户端版本与 NovaDesk 内置 Copilot 实现一致；不依赖其他已安装插件或本地文件。

## 安装与登录

```sh
novadesk plugin add @novadesk-community/opencode-copilot-auth
novadesk plugin login github-copilot
```

选择 GitHub.com 或 GitHub Enterprise；Enterprise 需要填写自己的 GitHub 主机，例如 `company.ghe.com`。在浏览器中完成 GitHub 设备授权。主机地址必须是 HTTPS 源，不能包含凭据、路径、查询字符串或自定义端口。与上游插件一致，Enterprise 的 API 与推理主机为 `api.<host>` 和 `copilot-api.<host>`；端点布局不同的部署不在支持范围内。

OpenCode 用户可在 `opencode.json` 的 `plugin` 中加入 `@novadesk-community/opencode-copilot-auth`，然后运行 `opencode auth login`。

两种部署的 provider id 均为 `github-copilot`。GitHub OAuth 令牌保存在宿主认证存储的 `refresh` 字段，短期 Copilot 令牌保存在 `access` 字段并带 `expires`。在 NovaDesk 中对应 `plugin-auth.json`，由宿主按所选账号隔离，包括额外的 `#slot` 账号。Enterprise 登录会在令牌续期时保留 `enterpriseUrl`。模型来自宿主现有的 `github-copilot` 目录。

如果 NovaDesk 中已安装原版 `opencode-copilot-auth`，可以保留它，并明确选择由哪个插件服务现有 provider：

```sh
novadesk plugin use @novadesk-community/opencode-copilot-auth github-copilot
```

共享 provider id 让新插件复用已有登录与模型选择；不会从 NovaDesk 单独的内置 `copilot` provider 或旧版 `github-copilot-enterprise` 认证条目自动迁移。

## 额度显示

NovaDesk 会独立于模型请求调用 `auth.usage(getAuth, provider)`。插件使用 GitHub OAuth 令牌（**不是**短期推理令牌）读取 `api.github.com` 或账号 `api.<enterpriseUrl>` 上的 `GET /copilot_internal/user`。读取额度不会续期或持久化任何令牌。如果推理令牌交换本身返回 401，请求会以 `signIn: "expired"` 失败并由 NovaDesk 提示重新登录；其他失败则保留账号留待下次请求处理。OpenCode 会忽略 NovaDesk 的这个额外钩子。

- 只读取 `chat`、`completions` 与 `premium_interactions` 快照；未知的额度类型不会阻塞聊天模型路由。
- 快照计数支持数字或数字字符串。带小数的 `quota_remaining` 优先于取整的旧字段 `remaining`；缺少规范字段时回退到 `remaining`。已用量等于权益额度减去剩余额度。组织池的 `credits_used` 没有按席位分摊的分母，绝不被权益额度相除。没有剩余计数或百分比时，有限席位的使用率视为未知。
- 已知快照金额时由金额决定百分比；否则使用 `percent_remaining` 给出百分比，不会凭空编造绝对余额。
- `quota_reset_at`、`quota_reset_date_utc` 与 `quota_reset_date` 提供重置时间；只有日期的值表示 UTC 午夜。也支持旧版免费套餐的月度计数。
- `has_quota: false` 不会隐藏可用或已耗尽的席位。权益为零表示不包含额度。已耗尽的 premium 池可能返回 `unlimited: true, has_quota: false`；此时显示为 100% 已用，而不是无限。
- 无限聊天与补全额度显示为 `Unlimited`，而不是 `0 / 0`。具有可读 `credits_used` 的无限 premium 积分池会把用量作为信息展示（`aside`），不会编造席位上限或百分比。补全额度不会阻塞聊天模型路由。对于有限 premium 额度，只有厂商允许超额使用的未管理席位才作为信息展示（`aside`）；Business 与 Enterprise 耗尽仍会阻塞，与 NovaDesk 原生 Copilot 实现一致。插件绝不更改超额使用权限，也不会把单独的超额计数加到包含额度中。
- 空、格式错误或无法获取的额度数据视为未知，而不是零用量。只有明确的 HTTP 401 才标记登录过期。网络错误、限流、403 与服务器错误保留登录状态。GitHub 成功响应会清除过期标记，因为读取额度使用的 OAuth 令牌正是续期推理令牌的令牌（空闲账号推理令牌过期，见 #618）。错误消息中不包含任何响应体或令牌。额度请求设有超时并拒绝重定向。

GitHub 的额度端点是内部接口，可能发生变化。组织可能不会向席位暴露所有余额；缺失数据不会被估算为预算。

## 网络与凭据范围

新增网络操作为读取 `GET /copilot_internal/user`。它只把账号的 GitHub OAuth 令牌发送到 `https://api.github.com`；Enterprise 登录则发送到 `https://api.<enterpriseUrl>`。只填写你组织信任的 GitHub 主机：HTTPS 校验并不证明域名归属。额度请求拒绝重定向，且不发送提示词、模型请求、本地文件或推理令牌。

继承的设备码流程会把公开的 OAuth client id 与设备码发送到所选 GitHub 主机的 `/login/device/code` 与 `/login/oauth/access_token`。推理令牌续期会把 OAuth 令牌发送到该账号 API 主机的 `/copilot_internal/v2/token`。模型请求使用 Copilot 推理令牌访问 `https://api.githubcopilot.com` 或 Enterprise 的 `https://copilot-api.<enterpriseUrl>`。这些操作与读取额度相互独立。

插件通过宿主的 `getAuth` 获取凭据，不扫描凭据文件、钥匙串或 agent 配置。只有现有推理令牌续期会调用 `client.auth.set`。不新增依赖、安装脚本、遥测、中转或账号迁移。

请求签名会保留宿主提供的请求头（包括 `Content-Type`、`Accept` 与 `chat.headers`），支持 `Headers` 对象、普通对象或元组。它会替换 authorization，并以大小写不敏感的方式移除 `x-api-key`。如果宿主不再返回 OAuth 凭据，请求会原样通过，不再进行 Copilot 签名。

## 测试

```sh
(
  verification_home=$(mktemp -d) || exit
  trap 'rm -rf "$verification_home"' EXIT
  HOME="$verification_home" bun test packages/copilot
)
bun scripts/check.mjs copilot
```

测试使用合成账号、模拟厂商响应与本地回环 HTTP 服务器：覆盖公开与 Enterprise 设备流程、令牌刷新、发出请求的头与请求体、非 OAuth 透传、小数积分、旧版请求、无限额度、组织池积分、重置时间、未知额度类型与读取失败。不会读取真实认证文件，也不会消耗 Copilot 额度。额度读取测试还会使用过期的推理令牌，并断言只发出一次 OAuth 额度请求、不持久化认证状态且输入凭据保持不变。真实推理与 Enterprise 访问仍需用真实账号单独验证；这些离线测试不代表厂商的认可。

MIT License。仓库：[root462/NovaDesk-community-plugins](https://github.com/root462/NovaDesk-community-plugins)
