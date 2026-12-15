LoongPass 1.0.8-beta.88

- 书生·端砚开放 8 个已实测的对话模型，包括 DeepSeek Flash、GLM-5.3、Kimi K3.1 Pro 和 Qwen3.8-27B。实际可用范围取决于密钥权限和上游限流。保留已有授权和发布选择，同名已发布模型可使用新来源。各型号消耗的墨点不同。
- 支持决策模型 `intern-decision-4b`。发布后在「使用模型」复制模型组 ID，供 NovaDesk 的 SystemOne 或 Decisions 接口调用。决策模型不参与聊天 Auto。
- 修复端砚在部分网络环境下漏报识图能力的问题。端砚同协议型号的开放范围可随官网签名目录更新。

**安装与升级**

在「设置 → 版本与更新」开启「接收 Beta 版更新」，点击「检查更新」。macOS 通用包支持 Apple Silicon 和 Intel，Windows x64 提供安装版和便携 ZIP。Windows 包暂无 Authenticode 发布者签名。
