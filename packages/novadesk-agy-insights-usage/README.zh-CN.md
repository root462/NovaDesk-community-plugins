# novadesk-agy-insights-usage

[English](./README.md) | 简体中文

极简、纯只读的 NovaDesk 插件，直接在 **观测 → 用量 → 概览** 中展示本机 Google Antigravity (`agy`) 额度卡片。

所有 Google Antigravity 合规与防封号边界均写死在代码中，详见 [COMPLIANCE.zh-CN.md](./COMPLIANCE.zh-CN.md)（含官方条款原文与链接）。

## 特性

- **原生概览卡片**：直接复用 NovaDesk 概览区展示进度条、已用/剩余切换、重置倒计时、配速估算与剩余额度走势图。
- **合规规则写死**：
  - 仅执行本机未修改的官方 `agy usage --json`（`shell: false`）。
  - 零凭据触碰、零模型暴露（`models: {}`）、零推理代理（`loader: () => ({})`）。
  - 强制 **120 秒** 最小刷新下限、并发请求去重与失败指数退避（最高 10 分钟）。
- **零第三方依赖**：仅使用 Node.js 内置模块。

## 前置条件

本机已安装并登录官方 `agy` CLI，且执行以下命令可正常返回 JSON：

```bash
agy usage --json
```

## 安装与启用

1. 从 GitHub 安装（或在 NovaDesk 桌面端 **插件 → 发现 → 非官方（GitHub）** 搜索 `novadesk-agy-insights-usage`）：

   ```bash
   novadesk plugin add github:toxicgozen/novadesk-agy-insights-usage
   ```

2. 激活一次只读本地卡片：

   ```bash
   novadesk plugin login agy-usage
   ```

   或在 NovaDesk 桌面端进入 **模型 → 供应商 → Antigravity** 点击连接。

3. 打开 **观测 → 用量 → 概览** 即可查看 Antigravity 卡片。

## 测试

```bash
npm test
```

## 许可

MIT
