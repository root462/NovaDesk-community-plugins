# 0.2.0 设计 / Design

原生 NovaDesk provider，ID jarvisai-to；重名时宿主可能展示 jarvisai-to-plugin。复用宿主账号存储、所选账号 getAuth、续期锁、模型目录、额度和签到调度。

Native provider jarvisai-to, possibly displayed as jarvisai-to-plugin when IDs conflict. Reuse host credential storage, selected-account getAuth, renewal locks, catalog, usage and scheduler.

| 接口 / Endpoint | 用途 / Purpose |
| --- | --- |
| GET /api/v1/auth/me | 身份与余额 / Identity and wallet |
| GET /perks/api/status | 签到日期、状态、Astra 额度 / Site day, status, Astra |
| POST /perks/api/checkin | 每账号每日最多一次 / At most once per account daily |
| POST /api/v1/auth/refresh | 所选账号锁下续期 / Renewal under host account lock |
| GET /api/v1/keys | 已有 Key 分页 / Existing key pages |
| GET /api/v1/groups/available | 可用分组 / Eligible groups |
| POST /api/v1/keys | 仅登录时按需创建 / Sign-in-only provisioning |
| GET /v1/models | 模型目录 / Model catalog |
| POST /v1/responses | 用户模型请求 / User model request |

每个服务器用户 ID 的哈希对应独立文件与锁。旧 state.json 保留并按 accountHash 迁移，损坏拒绝重置。缓存按身份与凭据哈希隔离；续期锁返回不同用户身份时拒绝继续。

Each server user-ID hash has an independent ledger and lock. Preserve and migrate legacy state.json by accountHash; reject corrupt state instead of resetting it. Cache by identity and credential hash; refuse renewal if the lock returns a different user's record.

签到：读状态验证身份 → 账号锁 → 检查今日记录 → 写入并 fsync pending → 单次 POST → done/uncertain。不明确时当天不重复提交。

Check-in: validate status/identity → account lock → inspect today → persist/fsync pending → one POST → done/uncertain. Never repeat an ambiguous submission that day.

Key：验证身份 → 账号锁 → 完整分页列表与 OpenAI 分组 → 复用同组已有 Key → 必要时指定分组 → 持久化 pending → 单次创建。未知结果下次先查列表，无法确认则停。有效 Key 遮罩、分组不明确或分页不完整时不创建。

Keys: verify identity → account lock → complete bounded pages and OpenAI groups → reuse an existing group key → choose group when necessary → persist pending → create once. Re-read after uncertainty and stop if unresolved. Do not create when keys are masked, groups ambiguous or pages incomplete.

与星驰一致的部分是宿主多账号卡片、各账号额度/续期/签到与 Key 复用及按需创建；没有实现浏览器捕获登录、自动开箱、身份改写、多组多 Key 路由或历史压缩。

Shared with Xingchi: host account cards, per-account allowance/renewal/check-in, and key reuse/provisioning. No browser capture, box opening, identity rewriting, multi-group multi-key routing or history compaction.

接口来源：JarvisAI 首页公开前端 KeysView/AppLayout/groups 模块的读取、创建 name/group_id 和分组字段；/perks/ 签到代码；/guide/ 模型目录。真实多账号和创建 Key 仍需线上验收，测试不等于线上成功。

Sources: JarvisAI public frontend KeysView/AppLayout/groups modules (reads, name/group_id creation payload, group fields), /perks/ check-in code and /guide/ catalog. Live multi-account/key creation acceptance remains pending; tests do not establish live success.
