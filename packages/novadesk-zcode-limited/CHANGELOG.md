# Changelog

## 0.1.1

- 由 GitHub Actions 以 npm trusted publishing（OIDC）发布，附带 provenance；插件行为与 0.1.0 相同，用于验证 CI 可信发布流程。

## 0.1.0

首个版本。

- 网关中间件 `mw.middleware.js`：`onAccount` 在路由选中 zcode 订阅账号时返回 `{skip: true}`，请求改试下一个账号或供应商，账号不进入故障休息；`onRequest` 拒绝显式 `zcode/<模型>`（含裸 `zcode`）的请求，403 并说明原因与关闭开关的位置。
- 时段：每周一至周五 14:00–18:00（UTC+8），含 14:00、不含 18:00；固定偏移计算，不依赖本机时区。
- 开关「高峰期禁用」默认关闭；在 设置 › 插件 的面板勾选，或 `novadesk plugin options zcode-limited '{"peakEnabled": true}'`。
- `panel/`：设置面板，含开关、当前时段状态与保存反馈。
- 10 个 `node --test` 单元测试：时段边界、星期过滤、开关默认关、两个钩子、模型名解析、moejs 兼容性（无 import / 无定时器 / 无 fetch）。
- CI 与 npm 可信发布（OIDC trusted publishing，provenance）。
