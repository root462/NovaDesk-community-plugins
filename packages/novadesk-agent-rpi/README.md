# novadesk-agent-rpi

将 [pi-rust（rpi）](https://github.com/bigfish1913/pi-rust) 接入 [NovaDesk](https://github.com/yetone/novadesk)，支持模型同步、默认模型选择和断开恢复。

## 安装

在 NovaDesk 插件中心的 GitHub 区域搜索 `novadesk-agent-rpi`，或运行：

```bash
novadesk plugin add github:onenewcode/novadesk-agent-rpi
```

## 使用

在 NovaDesk 的 Agent 页面选择 **pi-rust (rpi)** 和模型，然后重启 rpi 或开启新会话。选择默认配置即可断开并恢复。

## 开发

需要 Node.js 22.18+（22.x）或 24+。

```bash
npm ci
npm run check
```
