# ![Sail Research 图标](./icon.png) Sail Research for NovaDesk

[English](./README.md) · 简体中文

在 NovaDesk 里用自己的 Sail API Key 调用 Kimi、DeepSeek、GLM 等模型。插件负责提交和轮询 Sail 的 Flex 后台任务，让通常只会发送一次请求、等待一次回复的聊天客户端也能使用 Flex。

[Sail Research 官网](https://www.sailresearch.com/) · [控制台](https://app.sailresearch.com/) · [官方文档](https://docs.sailresearch.com/) · [模型与价格](https://docs.sailresearch.com/pricing)

## 和自定义供应商有什么区别？

如果只想调用 Sail 的前台聊天接口，在 NovaDesk 的自定义供应商里填写兼容地址和 API Key 就可以。这个插件适合以下用法：

- **用 Flex 跑可以等的任务。** 插件逐条提交后台 Responses 请求，用返回的 ID 查询进度，再把结果交给客户端。开启流式输出时，正文会在 Sail 完成任务后以流式事件回放，因此看到第一个字之前可能要等一段时间。
- **给同一模型指定不同档位。** 例如，把 Kimi 的 ASAP 和 Flex 分别加到路由组，交互对话选 ASAP，后台任务选 Flex。两个成员共用同一套 Sail 凭据，插件会把所选档位写进发给 Sail 的请求。
- **在 NovaDesk 里看余额走势。** 插件查询 Sail 余额，由 NovaDesk 根据历次采样绘图。Sail 返回组织或账号标识时，插件把标识交给 NovaDesk，用于归并同一账号的多个 Key。

## 模型价格

NovaDesk 的模型目录可以显示 Sail 公布的输入、缓存命中输入和输出单价，单位为美元／百万 token。固定档位的条目显示对应档位的价格，普通模型显示设置中默认档位的价格。仅支持 Flex 的模型始终显示 Flex 价格。

在 NovaDesk 0.1.5629 上测试 Kimi K3.1 Pro 时，请求账本正确记录了实际档位，但相同 token 用量的 ASAP、Balanced 和 Flex 请求显示了相同的预估费用。请求中指定档位和直接选择固定档位模型都有此现象。实际扣费以 Sail 账单为准。

## 安装

先在 Sail 控制台创建 API Key，再执行以下命令，在 NovaDesk 的登录提示中输入 Key。

```sh
novadesk plugin add 'github:Toby-Shi-cloud/novadesk-sail-research#v1.0.2'
novadesk plugin login sail-research
```

## 选择服务档位

供应商设置里的初始档位是 **Flex**。选择普通模型时，请求里的 `service_tier` 优先；省略或传 `auto` 时使用设置值，传 `default` 时使用 ASAP。Qwen3.6-35B-A3B 仅支持 Flex。

要固定档位，在模型选择器里选带 ASAP、Balanced 或 Flex 前缀的条目。固定档位优先于请求和设置。例如，下面的路由组包含同一个 Kimi 模型的两个档位：

```sh
novadesk group add sail-mix models=sail-research/moonshotai/Kimi-K3.1-Pro:asap,sail-research/moonshotai/Kimi-K3.1-Pro:flex
```

## 安全与数据处理

**Flex 要求在 Sail 保存响应。** 为了按 ID 取回结果，插件会发送 `background: true` 和 `store: true`，即使客户端显式传了 `store: false`。如果你的数据要求禁止服务端保存响应，请避开 Flex，包括默认设置下的普通模型。ASAP 和 Balanced 会透传 `store: false`；实际数据保留规则由 Sail 决定。

插件从 NovaDesk 的凭据接口取得当前账号的 API Key，用它向 `https://api.sailresearch.com` 发送推理请求和余额查询。推理请求包含客户端交给模型的消息、附件内容和工具参数（如有）。插件拒绝 HTTP 重定向，源码中没有遥测上报，也没有自行把 Key 或对话写入文件的逻辑。NovaDesk 自身的凭据保存和请求历史由宿主管理。

[请求转发与档位处理](./provider.js) · [认证与余额查询](./api.js) · [协议转换中间件](./storage.middleware.js) · [MIT 许可证](./LICENSE)
