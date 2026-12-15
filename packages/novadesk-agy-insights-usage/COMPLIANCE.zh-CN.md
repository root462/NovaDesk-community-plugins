# 合规与防封号规则

[English](./COMPLIANCE.md) | 简体中文

本仓库所有合规边界均在 [`compliance.mjs`](./compliance.mjs) 中以 `Object.freeze()` 写死，不接受任何运行期配置、环境变量或外部参数放宽，并由单元测试持续校验。

## 官方条款链接（供复查）

- **Google Antigravity Additional Terms of Service**：https://antigravity.google/terms
- **Google Terms of Service**：https://policies.google.com/terms
- **Google Privacy Policy**：https://policies.google.com/privacy
- **Google Antigravity 官方讨论区**：https://discuss.ai.google.dev/c/antigravity/64

> 复查日期：`2026-12-09`（对应 [`compliance.mjs`](./compliance.mjs) 中的 `TERMS_REFERENCES.reviewedDate`）。

### 原文关键条款（`https://antigravity.google/terms`）

> Do not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to:
> (a) using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software, tools, or services outside the official Antigravity runtime;
> (b) modifying or bypassing the Antigravity runtime, or repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend; or
> (c) sharing, pooling, or reselling individual entitlements across multiple users.
> However, running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode, or configuring it through supported customization and extension mechanisms (such as custom agents, MCP servers, skills, rules, hooks, plugins, or supported prompt extensions)—is permitted. Violations may result in suspension of your Antigravity access with an appeal path for re-enablement. This will have no impact on your broader Google account.

## 硬编码约束对照表

| 风险项 | 条款依据 | 代码硬编码约束 | 对应位置 |
| --- | --- | --- | --- |
| 提取/复用 OAuth Token | 条款 (a) | 零凭据触碰：不读取 `~/.gemini`、系统钥匙串（Keychain/DPAPI）、OAuth token 文件或凭据环境变量；本地缓存仅存用量百分比与时间戳 | [`usage.mjs`](./usage.mjs) |
| 模型代理 / 推理转发 | 条款 (b) | 纯只读：`models` 与 `auth.loader()` 永远返回冻结空对象 `{}` | [`compliance.mjs`](./compliance.mjs), [`index.mjs`](./index.mjs) |
| 绕过官方 CLI / 直连私有接口 | 条款 (b) | 仅通过 `execFile(..., ["usage", "--json"], { shell: false })` 调用本机未修改的官方 `agy` CLI，零私有 HTTP 请求 | [`compliance.mjs`](./compliance.mjs), [`usage.mjs`](./usage.mjs) |
| 账号共享 / 额度池化 | 条款 (c) | 仅查询本机默认 `agy` CLI，不做多账号池化或共享 | [`index.mjs`](./index.mjs), [`usage.mjs`](./usage.mjs) |
| 高频轮询滥用 | 反滥用条款 | 强制 **120 秒** 最小刷新间隔、并发去重与 `120s -> 240s -> 480s -> 600s` 失败指数退避 | [`compliance.mjs`](./compliance.mjs), [`usage.mjs`](./usage.mjs) |
