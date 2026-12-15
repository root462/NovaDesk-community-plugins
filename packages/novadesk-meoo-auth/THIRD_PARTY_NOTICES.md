# 第三方声明（THIRD_PARTY_NOTICES）

本项目包含或衍生自下列第三方代码，均按其原始 MIT 许可证分发。

## 1. @fish-under-sea/opencode-meoo-auth & FISH-DOCK-Plugins PR #35

- 来源：https://github.com/Fish-under-sea/opencode-meoo-auth
- 关联 PR：https://github.com/Fish-under-sea/FISH-DOCK-Plugins/pull/35（作者：Chensy / elysia395，维护：Fish-under-sea）
- 许可证：MIT
- 使用方式：核心 OAuth(PKCE) 链路、控制面接口封装、模型规格表与探测、积分窗口统计、请求体 1 MiB 自动瘦身与轮换刷新保护均衍生自该项目。

## 2. q1094/novadesk-meoo-auth

- 来源：https://github.com/q1094/novadesk-meoo-auth
- 许可证：MIT
- 使用方式：本地回环回调页上的交互式多项目选择器（`renderProjectPicker` 及 POST 选项目继续取 AK 逻辑）衍生自该分支。

## 3. dsh-meoo-connect

- 来源：https://github.com/2239058652/dsh-meoo-connect
- 上游基线：sangonomiya249/dsh-meoo `cf77e92`（独立维护衍生版）
- 许可证：MIT（原始版权归 sangonomiya249 及 dsh-meoo-connect 作者所有）
- 使用方式：`index.mjs` 中的 Meoo OAuth(PKCE) 流程、控制面（身份/项目/云服务 AK）、网关模型目录解析、兜底模型清单、CLI 请求头等逻辑由该项目的 `index.js` 移植而来，并适配 NovaDesk/OpenCode 的 provider 插件契约（`auth.loader` / `provider.models` / `methods`）。

## 4. novadesk-community/plugins 的 opencode2.mjs 适配层

- 来源：https://github.com/novadesk-community/plugins（`scripts/opencode2.mjs`）
- 许可证：MIT
- 使用方式：`opencode2.mjs` 为 OpenCode 2.x 适配层，按该仓库约定整份保持字节一致复制。

MIT 许可证全文见本项目 `LICENSE` 与上述上游仓库。
