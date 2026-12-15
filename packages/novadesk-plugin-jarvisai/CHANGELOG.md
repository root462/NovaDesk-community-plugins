# 变更记录 / Changelog

## 0.2.0 — 2026-12-14 预览 / Preview

本版尚未完成真实第二账号和自动创建 Key 验收。 / Live second-account and key-creation acceptance is pending.

- 多账号：独立签到文件/锁、额度缓存，使用 NovaDesk 原生账号管理；保留并按身份迁移旧记录。
- Multiple accounts: separate ledgers/locks and caches, native host management, identity-scoped legacy migration.
- 可选 API key：分页读取已有 Key，同组稳定选择，无可用 Key 时在登录中创建；支持指定分组与关闭创建。
- Optional API key: paginated discovery, deterministic reuse within a group, sign-in provisioning when absent, explicit group choice and creation switch.
- 持久化创建结果，超时或未知回执不盲目重复；不增加后台 Key 写入。
- Durable provisioning receipts prevent blind retries after unknown outcomes; no background key writes.
- 发布文档、社区登记草案、CI、源码忽略规则和元数据检查。
- Publication docs, registry draft, CI, source ignore rules and metadata validation.

## 0.1.1 — 本地 / Local

网站 Logo；API key 可选但仅复用已有唯一 Key。 / Website Logo; optional API-key input with reuse only.

## 0.1.0 — 本地 / Local

Responses、单账号签到、额度与续期。 / Responses, single-account check-in, allowance and renewal.
