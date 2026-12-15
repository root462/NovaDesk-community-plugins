# registry.json 条目草稿（Pollinations）

版本：0.3.0
日期：2026-11-27
状态：PR 草稿准备中。包已发布到 npm（@sterra-mind/novadesk-pollinations@0.3.2），PR 描述见下方，待审核后合并。

## 条目

把下面的对象加入社区仓库 `registry.json` 的 `plugins` 数组（位置紧跟其他 Anthropic/OpenAI 兼容 provider 之后即可）：

```json
{
  "package": "@sterra-mind/novadesk-pollinations",
  "name": "Pollinations",
  "icon": "https://pollinations.ai/favicon.ico",
  "providers": ["pollinations"],
  "community": true,
  "summary": {
    "en": "Pollinations with a secret key or device-code sign-in: live OpenAI-compatible models, Pollen wallet balance, and usage. Rewards are claimed on the website.",
    "zh": "用密钥或设备码登录 Pollinations：动态发现 OpenAI 兼容模型，显示 Pollen 余额与用量。任务奖励需在网页领取。"
  }
}
```

## 说明

- 字段含义：`package` 是 npm 包名，`name` 是市场显示名，`icon` 是图标地址，`providers` 是它服务的 provider id 列表，`community:true` 标记为社区插件，`summary.en`/`summary.zh` 是英文和中文简介。
- 已有的 provider 列表里没有 `pollinations`，不会与现有渠道冲突。
- 图标地址使用 Pollinations 官网的 favicon。如果维护者要求图标放进仓库，请改用 `icon.svg` 文件并在 `package.json` 的 `novadesk.icon` 里同步。
- 这个包是一个新的 provider 渠道，PR 描述里要说明它与已有插件的差异：唯一一个接入 Polinations 统一 API 的 provider，提供 Pollen 钱包余额窗口和任务状态读取。

## PR 标题建议

```
Add Polinations provider plugin (npm @sterra-mind/novadesk-pollinations@0.3.2)
```

## PR 描述草稿

```
## Polinations Provider Plugin

A NovaDesk provider plugin for [Polinations](https://pollinations.ai) that enables sign-in via secret key (sk_) or device code, exposes live OpenAI-compatible text models, and shows Pollen wallet balance.

### Features
- **Sign-in methods**: Secret key (manual paste) or Device code (recommended for OAuth)
- **Model discovery**: Dynamically fetches OpenAI-compatible text models from gen.pollinations.ai/models
- **Pollen balance**: Shows total/Quest/paid balance in the quota card
- **Usage tracking**: Reports call history for the Usage page (paginated: 100 rows × 10 pages)

### How it differs from existing plugins
Polinations is a new channel — no other plugin provides access to its API. Unlike `opencode-*` plugins which focus on CLI integration, this plugin is a standard NovaDesk provider that works in the GUI and with `novadesk plugin add`.

### Technical notes
- **Free models**: Marked only when their pricing input/output/cache are all zero (not all 462 models are free; 138 have non-zero pricing).
- **Account ID**: Uses GitHub username from `/account/profile` as the account label, not the random device key name, so the GUI stays consistent across re-logins.
- **Quest rewards**: Completion is automatic server-side; rewards must be claimed on https://enter.pollinations.ai/quests (dashboard-only, no API).
- **Call cost**: Uses the upstream `cost_usd` field, which NovaDesk expects in USD.

### License
MIT — compatible with novadesk-community/plugins licensing.

---

*Version 0.3.2 fixes: accurate free=true per zero-pricing, stable account label, paginated calls history.*
