# Changelog

## 0.1.4 — 2026-12-09

按 registry 二审（yetone）收窄 403 改写：

- 只有错误体 `code` 精确等于 `plan_required` 时才改写成双语提示；非 JSON 的 403（WAF/Cloudflare 页等）原样透传——此前按 chat 路径兜底改写，会误导付费用户去升级 plan。
- 25/25 单测（透传测试改用 Request 对象输入 + HTML 错误体，覆盖新行为）。

## 0.1.3 — 2026-12-09

自查补漏（registry PR 审查后续）：

- `package.json` 的 description/keywords/novadesk.summary 同步订阅口径（description 与 summary.zh 还写着 "aggregated gateway/聚合网关"，en/zh summary 都补上 free plan 边界的如实说明）。
- loader 的 403 fallback 兼容 Request 对象：URL 提取改 `input.url ?? String(input)`（`String(Request)` 得 `[object Request]`，amd-cloud 同款坑）。
- 补 CI（node 20/22/24 + bun smoke，对齐自家插件惯例）。
- 25/25 单测（新增 Request 对象 403 fallback 测试）。

## 0.1.2 — 2026-12-09

按 registry 审查（yetone）修正：

- **余额窗口语义修正**（`keyToNovaDesk`）：novadesk 的 `used` = 已用百分比、`amount` = 已用金额；此前错写成"剩余份额/剩余金额"，付费账号会显示成反的（routing 读这两个数）。
- **403 `plan_required` 翻译真正实装**（loader fetch）：此前 README 声称有但代码里没接；现在 free key 被 403 时改写成双语提示（`res.clone()` 读 code，非 plan_required 的 403 与 401 原样透传，body 不被消费）。
- **口径对齐**：README/注释/描述改称 CCode 的订阅（其自家 CLI + Free/Starter/Pro plan），不再称"聚合网关"；免费外部调用是实测弱门（`x-ccode-client` 头）而非文档承诺，已如实写明。
- **窗口名与错误双语化**（"5-hour / 5 小时池" 等），英文用户不再看到纯中文。
- `USER_AGENT` 从 package.json 取版本（修掉 0.1.1 打着 0.1.0 UA 的漂移）。
- 24/24 单测（新增 403 翻译与透传回归测试）。

## 0.1.1 — 2026-12-09

- 图标换成 CCode 官方 favicon（紫色像素爱心眼睛，来自 ccode.si/favicon.svg），内联为 data URI——市场爬虫只读 package.json，相对路径会显示灰块。

## 0.1.0 — 2026-11-28

首次发布。

- 供应商 `ccode`：API key 登录（app.ccode.si/keys），free / Starter / Pro 全 plan 通用。
- 每只请求补 `x-ccode-client: ccode/1.12.2` 客户端标识头（free plan 外部调用的服务端门槛，付费 key 带上无害）。
- 模型目录运行时拉取（60s 缓存 + Retry-After 退避），过滤 `-free` 孪生条目；失败回落静态表（6 个免费 plan 模型）。
- 用量窗口：`GET /v1/limits` 的 5 小时/周/月三档美元池 + `GET /v1/key` 的付费 credits 余额；`403 plan_required` 翻译成友好提示。
- 22 个单测全绿（fixture 为 2026-11-28 free key 真机实录）。
